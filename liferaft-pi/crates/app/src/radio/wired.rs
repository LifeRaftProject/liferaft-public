//! Pretend radios at real serial lines, for the tests. What speaks to the
//! loader of an ESP32 is the same code as for a real one, down to each byte.
//! Such a line has no extra wires, so only hands can restart the chip.

use super::hardware::{Drive, Enter, Hardware, Loader, Plugged, Port};
use super::pretend::Pretend;
use super::usb::Usb;
use liferaft_core::radios::{Sockets, Trouble};
use serialport::{SerialPort, TTYPort};
use std::collections::BTreeMap;
use std::io::{self, ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

pub struct Wired {
    radios: Pretend,
    usb: Usb,
    scratch: PathBuf,
    /// The lines that are laid: for which turn, and where.
    lines: Mutex<BTreeMap<String, (u32, PathBuf)>>,
    /// The fastest speed that arrives in one piece.
    pub fastest: Arc<AtomicU32>,
}

impl Wired {
    pub fn new(radios: Pretend, scratch: &Path) -> Wired {
        let fastest = Arc::new(AtomicU32::new(u32::MAX));
        Wired { radios, usb: Usb::new(scratch), scratch: scratch.into(), lines: Mutex::default(), fastest }
    }

    fn lay(&self, what: &Plugged) -> PathBuf {
        let (far, near) = TTYPort::pair().unwrap();
        // Another test may get the number of this line when the radio is gone.
        // The name is only for this one, and goes first.
        let path = self.scratch.join(format!("line-{}", liferaft_core::hex(&liferaft_core::random::<8>())));
        std::os::unix::fs::symlink(near.name().unwrap(), &path).unwrap();
        let port = self.radios.line(what).unwrap();
        let (radios, at, fastest) = (self.radios.clone(), what.at.clone(), Arc::clone(&self.fastest));
        let name = path.clone();
        std::thread::spawn(move || {
            let mut far = far;
            carry(&mut far, port, || radios.speed(&at), &fastest);
            let _ = std::fs::remove_file(name);
        });
        path
    }
}

/// Carries bytes both ways until the radio restarts.
fn carry(far: &mut TTYPort, mut port: Box<dyn Port>, chip: impl Fn() -> Option<u32>, fastest: &AtomicU32) {
    let mut bytes = [0; 4096];
    loop {
        // The loader starts to talk at a new speed after it has said so.
        let theirs = chip().unwrap_or(115_200);
        let arrives =
            |far: &TTYPort| far.baud_rate().is_ok_and(|ours| ours == theirs && ours <= fastest.load(Ordering::Relaxed));
        let garble = |bytes: &mut [u8]| bytes.iter_mut().for_each(|b| *b ^= 0x5A);
        far.set_timeout(Duration::from_millis(1)).unwrap();
        match far.read(&mut bytes) {
            Ok(n) if n > 0 => {
                if !arrives(far) {
                    garble(&mut bytes[..n]);
                }
                if port.say(&bytes[..n]).is_err() {
                    return;
                }
            }
            Err(e) if e.kind() == ErrorKind::TimedOut => {}
            // Nobody has the other end open.
            _ => std::thread::sleep(Duration::from_millis(1)),
        }
        match port.hear(Duration::ZERO) {
            Ok(mut said) if !said.is_empty() => {
                if !arrives(far) {
                    garble(&mut said);
                }
                far.set_timeout(Duration::from_secs(2)).unwrap();
                let _ = far.write_all(&said);
            }
            Ok(_) => {}
            Err(_) => return,
        }
    }
}

impl Hardware for Wired {
    fn second(&self) -> Duration {
        self.radios.second()
    }

    fn plugged(&self) -> Vec<Plugged> {
        let mut lines = self.lines.lock().unwrap();
        let mut all = self.radios.plugged();
        for what in all.iter_mut().filter(|w| w.line.is_some()) {
            if lines.get(&what.at).is_none_or(|(turn, _)| *turn != what.turn) {
                let path = self.lay(what);
                lines.insert(what.at.clone(), (what.turn, path));
            }
            what.line = lines.get(&what.at).map(|(_, path)| path.clone());
        }
        all
    }

    fn sockets(&self) -> Sockets {
        self.radios.sockets()
    }

    fn line(&self, what: &Plugged) -> io::Result<Box<dyn Port>> {
        self.usb.line(what)
    }

    fn touch(&self, what: &Plugged) -> io::Result<()> {
        self.radios.touch(what)
    }

    fn drive(&self, what: &Plugged) -> io::Result<Box<dyn Drive>> {
        self.radios.drive(what)
    }

    fn loader(&self, what: &Plugged, enter: Enter) -> Result<Box<dyn Loader>, Trouble> {
        self.usb.loader(what, enter)
    }
}
