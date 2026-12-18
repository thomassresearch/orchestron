use std::sync::Arc;

use serde::Serialize;
use sha1::{Digest, Sha1};

pub const VERSION: u32 = 1;
pub const MAX_BATCH: usize = 512;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct HostMidiDeviceRef {
    pub id: String,
    pub name: String,
    pub selector: String,
    pub host_id: String,
    pub backend: &'static str,
    pub timestamp_quality: &'static str,
}

impl HostMidiDeviceRef {
    pub fn new(host_id: &str, selector: String, name: String) -> Self {
        // Opaque native selectors (notably Windows interface paths) can
        // exceed the event ID limit. This digest is only a stable identifier.
        let mut digest = Sha1::new();
        digest.update((host_id.len() as u64).to_le_bytes());
        digest.update(host_id.as_bytes());
        digest.update(selector.as_bytes());
        let id = format!("host:{:x}", digest.finalize());
        Self {
            id,
            name,
            selector,
            host_id: host_id.to_owned(),
            backend: "host_bridge",
            timestamp_quality: if cfg!(any(target_os = "macos", target_os = "linux")) {
                "authoritative"
            } else {
                "best_effort"
            },
        }
    }
}

#[derive(Debug, Serialize)]
pub struct HostMidiEvent {
    pub device_id: Arc<str>,
    pub midi: [u8; 3],
    pub timestamp_ns: u64,
}

#[derive(Debug, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Request<'a> {
    RegisterHost {
        host_id: &'a str,
        host_name: &'a str,
        protocol_version: u32,
    },
    ClockSync {
        client_monotonic_ns: u64,
    },
    DeviceInventory {
        devices: &'a [HostMidiDeviceRef],
    },
    MidiEvents {
        events: &'a [HostMidiEvent],
    },
    InputOverflow {
        dropped_events: u64,
    },
}
