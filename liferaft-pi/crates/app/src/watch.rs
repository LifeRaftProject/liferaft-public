//! Tells systemd that a part is up and still working.
//!
//! Each part proves that it works before it says so: a website by asking
//! itself for a page, the device part by finishing its round. When the sign of
//! life stops, systemd starts the part again, and if systemd itself hangs, the
//! Pi's own watchdog restarts the whole device.

use std::os::linux::net::SocketAddrExt;
use std::os::unix::net::{SocketAddr, UnixDatagram};
use std::time::Duration;

/// Does nothing when the program wasn't started by systemd.
pub struct Watch {
    to: Option<SocketAddr>,
    every: Option<Duration>,
}

impl Watch {
    pub fn from_systemd() -> Watch {
        let text = |name: &str| std::env::var(name).ok();
        let limit = text("WATCHDOG_USEC").and_then(|t| t.parse().ok()).map(Duration::from_micros);
        Watch::new(text("NOTIFY_SOCKET").as_deref(), limit)
    }

    fn new(socket: Option<&str>, limit: Option<Duration>) -> Watch {
        let address = socket.and_then(|s| match s.strip_prefix('@') {
            Some(name) => SocketAddr::from_abstract_name(name).ok(),
            None => SocketAddr::from_pathname(s).ok(),
        });
        // Three chances before the time is up.
        Watch { to: address, every: limit.map(|l| l / 3) }
    }

    /// How often a sign of life is due.
    pub fn every(&self) -> Option<Duration> {
        self.every
    }

    fn say(&self, text: &str) {
        if let Some(to) = &self.to
            && let Ok(socket) = UnixDatagram::unbound()
        {
            let _ = socket.send_to_addr(text.as_bytes(), to);
        }
    }

    pub fn ready(&self) {
        self.say("READY=1");
    }

    pub fn alive(&self) {
        self.say("WATCHDOG=1");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn systemd_hears_both_signs() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notify");
        let systemd = UnixDatagram::bind(&path).unwrap();
        let watch = Watch::new(path.to_str(), Some(Duration::from_secs(30)));
        assert_eq!(watch.every(), Some(Duration::from_secs(10)));
        watch.ready();
        watch.alive();
        let hear = || {
            let mut text = [0; 64];
            let n = systemd.recv(&mut text).unwrap();
            String::from_utf8_lossy(&text[..n]).into_owned()
        };
        assert_eq!([hear(), hear()], ["READY=1", "WATCHDOG=1"]);
        // Started by hand: nobody listens, and that is fine.
        let alone = Watch::new(None, None);
        alone.ready();
        assert!(alone.every().is_none());
    }
}
