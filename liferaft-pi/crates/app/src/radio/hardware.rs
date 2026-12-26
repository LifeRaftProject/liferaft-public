//! What the radio part needs from USB. There are two of these: the real one
//! in `usb.rs` and one made of nothing, for the preview and the tests.

use liferaft_core::radio::Chip;
use liferaft_core::radios::{Sockets, Trouble};
use liferaft_core::uf2::Sectors;
use std::io;
use std::path::PathBuf;
use std::time::Duration;

/// Something in a USB socket that has a serial line or a small drive.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Plugged {
    /// The socket, such as "1-1.2". It stays the same while a radio restarts.
    pub at: String,
    pub maker: u16,
    pub kind: u16,
    pub serial: Option<String>,
    /// What it calls itself.
    pub name: String,
    pub line: Option<PathBuf>,
    pub drive: Option<PathBuf>,
    /// Goes up each time something appears in a socket.
    pub turn: u32,
}

impl Plugged {
    /// Makers whose chips are in LoRa radios. Anything else may be a printer
    /// or a scale, and is only asked who it is when the owner says so.
    pub fn likely(&self) -> bool {
        by_radio_maker(self.maker)
    }

    /// A chip that only turns USB into a serial line. The radio's own chip is
    /// behind it, and doesn't show in USB.
    pub fn bridge(&self) -> bool {
        is_bridge(self.maker)
    }

    /// USB that an ESP32 brings along itself. It works in the loader too.
    pub fn built_in(&self) -> bool {
        self.maker == 0x303A && self.name.contains("JTAG")
    }
}

fn is_bridge(maker: u16) -> bool {
    matches!(maker, 0x10C4 | 0x1A86 | 0x0403)
}

/// Whether the chips of this maker are in LoRa radios.
pub fn by_radio_maker(maker: u16) -> bool {
    is_bridge(maker) || matches!(maker, 0x303A | 0x239A | 0x2886 | 0x2E8A | 0x1915 | 0x2341)
}

/// An open serial line.
pub trait Port: Send {
    /// What has come in, after waiting for it at most this long. Empty means
    /// silence.
    fn hear(&mut self, wait: Duration) -> io::Result<Vec<u8>>;
    fn say(&mut self, bytes: &[u8]) -> io::Result<()>;
}

/// The small drive of a radio.
pub trait Drive: Sectors + Send {
    fn write(&mut self, first: u32, bytes: &[u8]) -> io::Result<()>;
}

/// What the loader inside an ESP32 knows about its chip.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Look {
    pub chip: Chip,
    pub flash: u64,
    /// Megabytes of extra memory in the chip, where that can be seen.
    pub psram: Option<u32>,
    /// A number that no other chip has.
    pub id: String,
}

/// The loader inside an ESP32.
pub trait Loader: Send {
    fn look(&mut self) -> Result<Look, Trouble>;
    /// Reads a piece of the memory twice and compares.
    fn read(&mut self, at: u32, bytes: u32) -> Result<Vec<u8>, Trouble>;
    fn erase(&mut self) -> Result<(), Trouble>;
    /// Writes, and lets the chip check what it has. Says how much of it is
    /// done, from 0 to 1.
    fn write(&mut self, at: u32, bytes: &[u8], done: &mut dyn FnMut(f32)) -> Result<(), Trouble>;
    /// Starts the software on it.
    fn leave(&mut self);
}

/// How to get into the loader of an ESP32.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Enter {
    /// Restarts the chip over the serial line.
    Restart,
    /// It is in there already.
    Already,
}

pub trait Hardware: Send + Sync {
    /// How long to wait where a real radio needs a second.
    fn second(&self) -> Duration {
        Duration::from_secs(1)
    }
    fn plugged(&self) -> Vec<Plugged>;
    /// What is on USB beside that, for somebody whose radio doesn't show up.
    fn sockets(&self) -> Sockets;
    fn line(&self, what: &Plugged) -> io::Result<Box<dyn Port>>;
    /// Opens the line at a speed that nobody uses, 1200 baud. Many radios take
    /// that as a sign to restart into their loader.
    fn touch(&self, what: &Plugged) -> io::Result<()>;
    fn drive(&self, what: &Plugged) -> io::Result<Box<dyn Drive>>;
    fn loader(&self, what: &Plugged, enter: Enter) -> Result<Box<dyn Loader>, Trouble>;
}
