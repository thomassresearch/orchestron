use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use midir::{Ignore, MidiInput, MidiInputConnection, MidiInputPort};

use crate::capture::{Capture, TimestampResolver};
use crate::protocol::HostMidiDeviceRef;

#[derive(Debug, thiserror::Error)]
pub enum PlatformError {
    #[error("failed to initialize MIDI input backend: {0}")]
    Init(String),
    #[error("failed to enumerate MIDI ports: {0}")]
    Enumerate(String),
    #[error("failed to connect MIDI input '{device_name}': {detail}")]
    Connect { device_name: String, detail: String },
}

pub struct MidiDiscovery {
    capture: Capture,
    connections: HashMap<String, MidiInputConnection<TimestampResolver>>,
}

fn input(name: &str) -> Result<MidiInput, PlatformError> {
    let mut input = MidiInput::new(name).map_err(|err| PlatformError::Init(err.to_string()))?;
    input.ignore(Ignore::None);
    Ok(input)
}

impl MidiDiscovery {
    pub fn new(capture: Capture) -> Self {
        Self { capture, connections: HashMap::new() }
    }

    pub fn rescan(&mut self, host_id: &str) -> Result<Vec<HostMidiDeviceRef>, PlatformError> {
        let probe = input("Orchestron Host MIDI Inventory")?;
        let mut live = HashSet::new();
        let mut devices = Vec::new();
        for port in probe.ports() {
            let name = probe.port_name(&port)
                .map_err(|err| PlatformError::Enumerate(err.to_string()))?;
            let device = HostMidiDeviceRef::new(host_id, port.id(), name);
            if !self.connections.contains_key(&device.id) {
                let connection = connect_input(&port, &device, self.capture.clone())?;
                self.connections.insert(device.id.clone(), connection);
            }
            live.insert(device.id.clone());
            devices.push(device);
        }
        self.connections.retain(|id, _| live.contains(id));
        devices.sort_by(|a, b| a.id.cmp(&b.id));
        Ok(devices)
    }
}

fn connect_input(
    port: &MidiInputPort,
    device: &HostMidiDeviceRef,
    capture: Capture,
) -> Result<MidiInputConnection<TimestampResolver>, PlatformError> {
    let device_id: Arc<str> = Arc::from(device.id.as_str());
    input("Orchestron Host MIDI Input")?
        .connect(
            port,
            &format!("Orchestron {}", device.name),
            move |stamp_us, message, resolver| {
                capture.push(&device_id, message, stamp_us, resolver);
            },
            TimestampResolver::default(),
        )
        .map_err(|err| PlatformError::Connect {
            device_name: device.name.clone(),
            detail: err.to_string(),
        })
}
