use super::*;
use std::sync::Arc;

use crate::capture::TimestampResolver;

#[test]
fn selectors_survive_duplicate_display_names_and_renames() {
    let device = |key: &str, name: &str| HostMidiDeviceRef::new("host", key.into(), name.into());
    let first = device("port:1", "Keyboard");
    assert_eq!(first.id, device("port:1", "New name").id);
    assert_ne!(first.id, device("port:2", "Keyboard").id);
    assert_eq!(first.selector, "port:1");
}

#[test]
fn backend_errors_are_actionable() {
    let payload = r#"{"type":"engine_error","detail":"bad inventory"}"#;
    let error = decode(Some(Ok(Message::Text(payload.to_owned())))).unwrap_err();
    assert!(error.to_string().contains("bad inventory"));
}

#[tokio::test]
async fn inventory_requires_acknowledgement() {
    use tokio::net::TcpListener;
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let peer = tokio::spawn(async move {
        let (tcp, _) = listener.accept().await.unwrap();
        let mut socket = tokio_tungstenite::accept_async(tcp).await.unwrap();
        socket.next().await.unwrap().unwrap();
        socket.close(None).await.unwrap();
    });
    let (mut client, _) = connect_async(format!("ws://{address}/")).await.unwrap();
    assert!(publish_inventory(&mut client, "test", &[]).await.is_err());
    peer.await.unwrap();
}

/// Launched by backend/tools/check_host_midi_bridge.py against a disposable Orchestron server.
#[tokio::test]
#[ignore = "needs the Python contract test server"]
async fn python_backend() -> Result<(), BridgeError> {
    let address = std::env::var("ORCHESTRON_TEST_HOST_MIDI_WS").unwrap();
    let bound = std::env::var("ORCHESTRON_TEST_BOUND").unwrap();
    let config = Config::parse_from(["test", "--backend-ws", &address, "--token", "test-host-token"]);
    let host = "test-rig";
    let mut socket = connect(&config, host).await?;
    publish_inventory(&mut socket, host, &[]).await?;
    let device = HostMidiDeviceRef::new(host, "port:7".into(), "Test Keys".into());
    publish_inventory(&mut socket, host, std::slice::from_ref(&device)).await?;
    timeout(IO_TIMEOUT, async {
        while !std::path::Path::new(&bound).exists() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }).await.expect("Python did not bind the device");
    sync_clock(&mut socket).await?;
    let (capture, mut input) = capture::channel(8);
    let id = Arc::from(device.id.as_str());
    let mut clock = TimestampResolver::default();
    for message in [
        &[0x90, 60, 100][..], &[0xf8], &[0xc0, 3], &[0xb0, 74, 50],
        &[0x80, 60, 0], &[0xb0, 64, 127], &[0x90, 62, 90],
    ] {
        capture.push(&id, message, 1, &mut clock);
    }
    let mut pending = Vec::new();
    for _ in 0..5 {
        pending.push(timeout(IO_TIMEOUT, input.recv()).await.unwrap().unwrap());
    }
    assert_eq!(pending.len(), 5);
    flush(&mut socket, &mut pending).await?;
    for _ in 0..50 {
        capture.push(&id, &[0x80, 62, 0], 2, &mut clock);
    }
    let dropped = input.discard_overflow(&mut pending);
    assert_eq!(dropped, 50);
    recover_overflow(&mut socket, host, dropped).await?;
    let error = publish_inventory(&mut socket, host, &[device.clone(), device]).await.unwrap_err();
    assert!(error.to_string().contains("Duplicate host MIDI device ID"));
    socket.close(None).await?;
    Ok(())
}
