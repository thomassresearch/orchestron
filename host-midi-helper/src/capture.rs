use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::Instant;

use tokio::sync::mpsc;

use crate::protocol::HostMidiEvent;

pub const CAPACITY: usize = 2048;

pub fn monotonic_now_ns() -> u64 {
    static START: OnceLock<Instant> = OnceLock::new();
    let start = START.get_or_init(Instant::now);
    start.elapsed().as_nanos().min(u128::from(u64::MAX)) as u64
}

// midir timestamps are microseconds from an opaque per-connection origin.
// Preserve inter-event timing and anchor the first event to the sync clock.
#[derive(Default)]
pub struct TimestampResolver {
    anchor: Option<(u64, u64)>,
    last: u64,
}

impl TimestampResolver {
    fn resolve(&mut self, stamp_us: u64, now: u64) -> u64 {
        let (stamp, time) = *self.anchor.get_or_insert((stamp_us, now));
        let mapped = time.saturating_add(stamp_us.saturating_sub(stamp).saturating_mul(1_000));
        if stamp_us == 0 || stamp_us < stamp || mapped < self.last || mapped > now {
            self.anchor = (stamp_us != 0).then_some((stamp_us, now));
            self.last = now;
        } else {
            self.last = mapped;
        }
        self.last
    }
}

#[derive(Clone)]
pub struct Capture {
    sender: mpsc::Sender<(u64, HostMidiEvent)>,
    dropped: Arc<AtomicU64>,
    epoch: Arc<AtomicU64>,
}

pub struct Input {
    events: mpsc::Receiver<(u64, HostMidiEvent)>,
    dropped: Arc<AtomicU64>,
    epoch: Arc<AtomicU64>,
}

pub fn channel(capacity: usize) -> (Capture, Input) {
    let (sender, events) = mpsc::channel(capacity);
    let dropped = Arc::new(AtomicU64::new(0));
    let epoch = Arc::new(AtomicU64::new(0));
    (
        Capture { sender, dropped: dropped.clone(), epoch: epoch.clone() },
        Input { events, dropped, epoch },
    )
}

impl Capture {
    pub fn push(&self, id: &Arc<str>, message: &[u8], stamp_us: u64, resolver: &mut TimestampResolver) {
        let epoch = self.epoch.load(Ordering::Acquire);
        let Ok(midi) = <[u8; 3]>::try_from(message) else { return };
        if !matches!(midi[0] & 0xf0, 0x80 | 0x90 | 0xb0) || midi[1] > 127 || midi[2] > 127 {
            return;
        }
        // Never wait or allocate a message buffer in the MIDI callback.
        let event = HostMidiEvent {
            device_id: id.clone(),
            midi,
            timestamp_ns: resolver.resolve(stamp_us, monotonic_now_ns()),
        };
        if self.dropped.load(Ordering::Acquire) != 0 || self.sender.try_send((epoch, event)).is_err() {
            self.dropped.fetch_add(1, Ordering::AcqRel);
        }
    }
}

impl Input {
    pub async fn recv(&mut self) -> Option<HostMidiEvent> {
        // A callback may have been preempted between reading the drop count
        // and try_send. Never deliver its old note after a host reset.
        while let Some((epoch, event)) = self.events.recv().await {
            if epoch == self.epoch.load(Ordering::Acquire) {
                return Some(event);
            }
        }
        None
    }

    pub fn discard_overflow(&mut self, pending: &mut Vec<HostMidiEvent>) -> u64 {
        if self.dropped.load(Ordering::Acquire) == 0 {
            return 0;
        }
        // A note-off or pedal release may have been lost. Discard stale messages
        // before accepting another batch and reset only this host's source.
        let mut discarded = pending.len() as u64;
        pending.clear();
        while self.events.try_recv().is_ok() {
            discarded += 1;
        }
        self.epoch.fetch_add(1, Ordering::AcqRel);
        discarded + self.dropped.swap(0, Ordering::AcqRel)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn late_port_uses_sync_epoch_and_recovers_from_driver_clock_reset() {
        let mut resolver = TimestampResolver::default();
        let late = 15_000_000_000;
        assert_eq!(resolver.resolve(9_000_000_000, late), late);
        assert_eq!(resolver.resolve(9_000_000_150, late + 200_000), late + 150_000);
        assert_eq!(resolver.resolve(10, late + 500_000), late + 500_000);
        assert_eq!(resolver.resolve(0, late + 800_000), late + 800_000);
    }

    #[tokio::test]
    async fn stalled_consumer_bounds_events_and_discards_the_entire_stale_batch() {
        let (capture, mut input) = channel(2);
        let id = Arc::from("keys");
        let mut clock = TimestampResolver::default();
        for message in [&[0xf8][..], &[0xc0, 7], &[0xe0, 0, 1], &[0x90, 128, 10]] {
            capture.push(&id, message, 1, &mut clock);
        }
        assert_eq!(input.events.len(), 0);
        capture.push(&id, &[0x90, 60, 99], 1, &mut clock);
        let mut pending = vec![input.recv().await.unwrap()];
        for stamp in 2..=1000 {
            capture.push(&id, &[0x80, 60, 0], stamp, &mut clock);
        }
        assert_eq!(input.events.len(), 2);
        assert_eq!(input.discard_overflow(&mut pending), 1000);
        assert!(pending.is_empty() && input.events.is_empty());
        assert_eq!(input.discard_overflow(&mut pending), 0);
        capture.sender.try_send((0, HostMidiEvent {
            device_id: id.clone(), midi: [0x90, 64, 99], timestamp_ns: 12,
        })).unwrap();
        capture.push(&id, &[0xb0, 64, 0], 1001, &mut clock);
        assert_eq!(input.recv().await.unwrap().midi, [0xb0, 64, 0]);
    }
}
