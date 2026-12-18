mod capture;
mod config;
mod platform;
mod protocol;

use std::time::Duration;

use clap::Parser;
use futures_util::{SinkExt, StreamExt};
use http::header::AUTHORIZATION;
use serde_json::Value;
use tokio::net::TcpStream;
use tokio::time::{interval, timeout, MissedTickBehavior};
use tokio_tungstenite::tungstenite::{self, client::IntoClientRequest, Message};
use tokio_tungstenite::{connect_async, MaybeTlsStream, WebSocketStream};
use tracing::{info, warn};
use tracing_subscriber::EnvFilter;

use crate::capture::monotonic_now_ns;
use crate::config::Config;
use crate::platform::{MidiDiscovery, PlatformError};
use crate::protocol::{HostMidiDeviceRef, HostMidiEvent, Request, MAX_BATCH, VERSION};

type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;
const IO_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Debug, thiserror::Error)]
enum BridgeError {
    #[error("invalid host MIDI authorization header")]
    Authorization,
    #[error("websocket IO failed: {0}")]
    WebSocket(#[from] tungstenite::Error),
    #[error("invalid JSON: {0}")]
    Json(#[from] serde_json::Error),
    #[error("MIDI backend failed: {0}")]
    Platform(#[from] PlatformError),
    #[error("host MIDI protocol: {0}")]
    Protocol(String),
    #[error("timed out waiting for {0}")]
    Timeout(&'static str),
}

#[tokio::main]
async fn main() {
    let config = Config::parse();
    let filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new(config.log_filter.clone()));
    tracing_subscriber::fmt()
        .with_env_filter(filter)
        .with_target(false)
        .compact()
        .init();
    if let Err(err) = run(config).await {
        tracing::error!("{err}");
        std::process::exit(1);
    }
}

async fn connect(config: &Config, host_id: &str) -> Result<Socket, BridgeError> {
    if config.protocol_version != VERSION {
        return Err(BridgeError::Protocol(format!("expected protocol version {VERSION}")));
    }
    let mut request = config.backend_ws.as_str().into_client_request()?;
    let header = format!("Bearer {}", config.token)
        .parse()
        .map_err(|_| BridgeError::Authorization)?;
    request.headers_mut().insert(AUTHORIZATION, header);
    let (mut socket, _) = timeout(IO_TIMEOUT, connect_async(request))
        .await
        .map_err(|_| BridgeError::Timeout("WebSocket connection"))??;
    send(&mut socket, Request::RegisterHost {
        host_id,
        host_name: &config.resolved_host_name(),
        protocol_version: VERSION,
    }).await?;
    let ack = expect_ack(&mut socket, "host_registered", host_id).await?;
    if ack["protocol_version"] != VERSION {
        return Err(BridgeError::Protocol("unsupported server version".to_owned()));
    }
    sync_clock(&mut socket).await?;
    Ok(socket)
}

async fn run(config: Config) -> Result<(), BridgeError> {
    let host_id = config.resolved_host_id();
    let mut socket = connect(&config, &host_id).await?;
    let (sender, mut input) = capture::channel(capture::CAPACITY);
    let mut discovery = MidiDiscovery::new(sender);
    let mut inventory = discovery.rescan(&host_id)?;
    publish_inventory(&mut socket, &host_id, &inventory).await?;

    let timer = |ms| {
        let mut timer = interval(Duration::from_millis(ms));
        timer.set_missed_tick_behavior(MissedTickBehavior::Skip);
        timer
    };
    let mut clock_sync = timer(config.clock_sync_interval_ms.max(1));
    let mut scan = timer(config.scan_interval_ms.max(250));
    let mut batch = timer(config.batch_interval_ms.max(1));
    let limit = config.max_batch_size.clamp(1, MAX_BATCH);
    let mut pending = Vec::with_capacity(limit);

    loop {
        let lost = input.discard_overflow(&mut pending);
        if lost > 0 {
            recover_overflow(&mut socket, &host_id, lost).await?;
            continue;
        }
        tokio::select! {
            _ = tokio::signal::ctrl_c() => break,
            message = socket.next() => {
                if let Some(response) = decode(message)? {
                    if response["type"] != "clock_sync" {
                        return Err(BridgeError::Protocol("unexpected response".to_owned()));
                    }
                }
            }
            _ = clock_sync.tick() => sync_clock(&mut socket).await?,
            _ = scan.tick() => {
                let rescanned = discovery.rescan(&host_id)?;
                if rescanned != inventory {
                    inventory = rescanned;
                    publish_inventory(&mut socket, &host_id, &inventory).await?;
                }
            }
            _ = batch.tick(), if !pending.is_empty() => flush(&mut socket, &mut pending).await?,
            event = input.recv() => {
                let Some(event) = event else { break };
                pending.push(event);
                if pending.len() >= limit {
                    flush(&mut socket, &mut pending).await?;
                }
            }
        }
    }
    socket.close(None).await?;
    Ok(())
}

async fn recover_overflow(socket: &mut Socket, host_id: &str, dropped: u64) -> Result<(), BridgeError> {
    warn!(dropped, "MIDI input overflow, releasing this host's active notes");
    send(socket, Request::InputOverflow { dropped_events: dropped }).await?;
    expect_ack(socket, "host_input_reset", host_id).await?;
    Ok(())
}

async fn publish_inventory(
    socket: &mut Socket,
    host_id: &str,
    devices: &[HostMidiDeviceRef],
) -> Result<(), BridgeError> {
    send(socket, Request::DeviceInventory { devices }).await?;
    let ack = expect_ack(socket, "device_inventory_ack", host_id).await?;
    if ack["device_count"] != devices.len() {
        return Err(BridgeError::Protocol("inventory count mismatch".to_owned()));
    }
    info!(device_count = devices.len(), "MIDI inventory acknowledged");
    Ok(())
}

fn decode(message: Option<Result<Message, tungstenite::Error>>) -> Result<Option<Value>, BridgeError> {
    match message.transpose()? {
        Some(Message::Text(text)) => {
            let payload: Value = serde_json::from_str(&text)?;
            if payload["type"] == "engine_error" {
                return Err(BridgeError::Protocol(payload["detail"].to_string()));
            }
            Ok(Some(payload))
        }
        Some(Message::Ping(_) | Message::Pong(_)) => Ok(None),
        _ => Err(BridgeError::Protocol("unexpected frame or disconnect".to_owned())),
    }
}

async fn expect_ack(
    socket: &mut Socket,
    kind: &'static str,
    host_id: &str,
) -> Result<Value, BridgeError> {
    timeout(IO_TIMEOUT, async {
        loop {
            let Some(payload) = decode(socket.next().await)? else { continue };
            if payload["type"] == "clock_sync" {
                continue;
            }
            if payload["type"] == kind && payload["host_id"] == host_id {
                return Ok(payload);
            }
            return Err(BridgeError::Protocol(format!("expected {kind}")));
        }
    }).await.map_err(|_| BridgeError::Timeout(kind))?
}

async fn sync_clock(socket: &mut Socket) -> Result<(), BridgeError> {
    send(socket, Request::ClockSync { client_monotonic_ns: monotonic_now_ns() }).await
}

async fn flush(socket: &mut Socket, pending: &mut Vec<HostMidiEvent>) -> Result<(), BridgeError> {
    send(socket, Request::MidiEvents { events: pending }).await?;
    pending.clear();
    Ok(())
}

async fn send(socket: &mut Socket, value: Request<'_>) -> Result<(), BridgeError> {
    let payload = serde_json::to_string(&value)?;
    timeout(IO_TIMEOUT, socket.send(Message::Text(payload)))
        .await
        .map_err(|_| BridgeError::Timeout("WebSocket write"))??;
    Ok(())
}

#[cfg(test)]
mod tests;
