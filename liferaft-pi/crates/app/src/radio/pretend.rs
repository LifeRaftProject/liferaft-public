//! A USB hub made of nothing, with radios in it. The preview shows them, and
//! the tests pull their plugs at the worst moments.
//!
//! Each radio has a memory like a real one. What it does after a start follows
//! from what is in there, so wrong bytes in the wrong place show up as a radio
//! that says nothing.

use super::hardware::{Drive, Enter, Hardware, Loader, Look, Plugged, Port};
use super::rom::{By, Kind, Next, Rom};
use liferaft_core::companion::{Pretend as Companion, PretendRepeater};
use liferaft_core::mesh::{self, Pretend as Meshtastic};
use liferaft_core::places::{NOWHERE, Spot};
use liferaft_core::radio::{Chip, Firmware, Image, Library, Role, Way};
use liferaft_core::radios::{Job, Link, Press, Sockets, Step, Trouble, View};
use liferaft_core::uf2::{self, SECTOR, Sectors};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::{self, ErrorKind};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

/// What can be made to go wrong.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(not(test), allow(dead_code))]
pub enum Fault {
    /// The chip can't be restarted into its loader from here.
    ByHandOnly,
    /// The chip only takes software from its maker.
    Locked,
    /// After this many bytes from the memory, reading fails.
    ReadStops(u32),
    /// After this many bytes, writing fails, once.
    WriteStops(u32),
    /// Pulled out after this many bytes were written.
    PulledWhileWriting(u32),
    /// One byte arrives wrong.
    WrongByte,
    /// The new software doesn't start.
    Dead,
    /// The system doesn't let anybody open its line.
    Denied,
    /// Something else is using its line.
    Taken,
    /// It says this over the line, and nothing else.
    Says(&'static str),
}

/// What runs on a radio, and what it remembers.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub enum Software {
    Meshtastic(Meshtastic),
    Companion(Companion),
    Repeater(PretendRepeater),
    /// Says nothing over the line.
    Quiet,
}

impl Software {
    fn talk(&mut self, bytes: &[u8]) -> Vec<u8> {
        match self {
            Software::Meshtastic(r) => r.talk(bytes),
            Software::Companion(r) => r.talk(bytes),
            Software::Repeater(r) => r.talk(bytes),
            Software::Quiet => vec![],
        }
    }

    /// Alex writes to this radio alone.
    fn alone(&mut self, text: &str, time: u32) -> Vec<u8> {
        match self {
            Software::Meshtastic(r) => r.receive_alone(text, time),
            Software::Companion(r) => r.receive_alone(text, time),
            Software::Repeater(_) | Software::Quiet => vec![],
        }
    }

    /// Takes the wish to start again, if there is one.
    fn restarts(&mut self) -> bool {
        let wish = match self {
            Software::Meshtastic(r) => &mut r.restart,
            Software::Companion(r) => &mut r.restart,
            Software::Repeater(r) => &mut r.restart,
            Software::Quiet => return false,
        };
        std::mem::take(wish)
    }
}

/// Where a radio is right now.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Mode {
    Running,
    Loader,
    Drive,
    /// Clears itself out as soon as somebody listens.
    Erasing,
    /// The loader of an nRF52840 without its drive. Only the reset button
    /// leads out of it.
    Stuck,
}

struct Radio {
    plugged: Plugged,
    chip: Chip,
    flash: u32,
    psram: Option<u32>,
    id: String,
    memory: Vec<u8>,
    mode: Mode,
    software: Software,
    /// Goes to whoever listens.
    out: Vec<u8>,
    /// The texts in there, and those that somebody has taken from it.
    waiting: Vec<String>,
    told: Vec<String>,
    /// How many texts Alex has answered.
    answered: usize,
    faults: Vec<Fault>,
    /// It isn't there until then, because it is starting.
    back: Instant,
    pulled: bool,
    written: u32,
    blocks: BTreeMap<u32, u32>,
    /// What is being written is the program that clears it out.
    clears: bool,
    /// How an ESP32 got into its loader, and what answers there once somebody
    /// speaks to it over the line.
    by: By,
    rom: Option<Box<Rom>>,
    /// The two extra wires of its line, and what the USB unit inside the chip
    /// remembers of them.
    wires: (bool, bool),
    wanted: bool,
    /// When a watchdog restarts it, and into what.
    due: Option<(Instant, Mode)>,
}

/// Where the pretend software keeps what it remembers: far behind any program.
const OWN: u32 = 64 * 1024;
const SOFT_DEVICE: &str = "7.3.0";

struct Inner {
    radios: BTreeMap<String, Radio>,
    images: Vec<Known>,
    erase: Vec<Vec<u8>>,
}

/// A program from the library, to recognise it in a memory. Most of them can
/// be told apart by how they start.
struct Known {
    image: Image,
    at: u32,
    start: Vec<u8>,
    library: Arc<Library>,
}

impl Known {
    fn runs_in(&self, memory: &[u8]) -> bool {
        let chip = self.image.chip;
        let at = self.at.wrapping_sub(base(chip)) as usize;
        if !memory.get(at..).is_some_and(|m| m.starts_with(&self.start)) {
            return false;
        }
        // Half a program doesn't start. So each file has to be there to the
        // last byte.
        self.image.parts.iter().all(|part| {
            let Ok(bytes) = self.library.read(part) else { return false };
            match chip.way() {
                Way::Loader => memory.get(part.at as usize..).is_some_and(|m| m.starts_with(&bytes)),
                Way::Drive => {
                    let mut now = memory.to_vec();
                    bytes.as_chunks::<SECTOR>().0.iter().for_each(|b| pour(&mut now, chip, b));
                    now == memory
                }
            }
        })
    }
}

#[derive(Clone)]
pub struct Pretend {
    inner: Arc<Mutex<Inner>>,
    second: Duration,
}

const START: usize = 1024;

impl Pretend {
    pub fn new(library: Library, second: Duration) -> Pretend {
        let library = Arc::new(library);
        let known = |image: &Image| {
            let part = image.parts.iter().max_by_key(|p| p.bytes)?;
            // On an ESP32 the program follows the tables.
            let part = image.parts.iter().find(|p| p.at == 0x10000).unwrap_or(part);
            let bytes = library.start_of(part, START * 2 + SECTOR)?;
            let start = match image.chip.way() {
                Way::Loader => bytes[..START.min(bytes.len())].to_vec(),
                Way::Drive => {
                    bytes.as_chunks::<SECTOR>().0.iter().flat_map(|b| b[32..288].to_vec()).take(START).collect()
                }
            };
            Some(Known { image: image.clone(), at: part.at, start, library: Arc::clone(&library) })
        };
        let images = library.images.iter().filter_map(known).collect();
        let erase = library.erase.iter().filter_map(|e| library.start_of(e.parts.first()?, SECTOR)).collect();
        let inner = Inner { radios: BTreeMap::new(), images, erase };
        Pretend { inner: Arc::new(Mutex::new(inner)), second }
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let Inner { radios, images, .. } = &mut *inner;
        let now = Instant::now();
        for radio in radios.values_mut() {
            if let Some((_, mode)) = radio.due.take_if(|(at, _)| *at <= now) {
                radio.start(mode, images, self.second);
            }
        }
        inner
    }

    /// The part for radios on a hub that has none.
    #[cfg(test)]
    pub fn nothing(folder: &std::path::Path) -> Arc<super::Radios> {
        let usb = Pretend::new(Library::default(), Duration::from_millis(1));
        let voice = super::air::Voice::new(folder).unwrap();
        Arc::new(super::Radios::open(Box::new(usb), None, folder, Box::new(|_| None), voice, || 0).unwrap())
    }

    /// Plugs in a radio with software from the library on it.
    pub fn plug(&self, at: &str, usb: (u16, u16, &str), library: &Library, image: &str, software: Software) {
        let image = library.image(image).expect("software from the library");
        let chip = image.chip;
        let flash = if chip.way() == Way::Loader { image.flash.unwrap_or(4 << 20) as u32 } else { 1 << 20 };
        let mut memory = vec![0xFF; flash as usize];
        for part in &image.parts {
            let bytes = library.read(part).expect("a whole file");
            match chip.way() {
                Way::Loader => memory[part.at as usize..][..bytes.len()].copy_from_slice(&bytes),
                Way::Drive => bytes.as_chunks::<SECTOR>().0.iter().for_each(|b| pour(&mut memory, chip, b)),
            }
        }
        let number = at.bytes().fold(7u64, |n, b| n.wrapping_mul(0x0100_0000_01B3) ^ u64::from(b));
        let psram = library.boards.get(&image.board).and_then(|b| b.psram);
        let mut radio = Radio {
            plugged: Plugged {
                at: at.into(),
                maker: usb.0,
                kind: usb.1,
                serial: Some(format!("{number:016X}")),
                name: usb.2.into(),
                line: None,
                drive: None,
                turn: 1,
            },
            chip,
            flash,
            psram: psram.or((chip == Chip::Esp32s3).then_some(0)),
            id: format!(
                "{:02x}:{:02x}:{:02x}:{:02x}:{:02x}:{:02x}",
                0x24,
                0x6F,
                0x28,
                number as u8,
                (number >> 8) as u8,
                (number >> 16) as u8
            ),
            memory,
            mode: Mode::Running,
            software,
            out: vec![],
            waiting: vec![],
            told: vec![],
            answered: 0,
            faults: vec![],
            back: Instant::now(),
            pulled: false,
            written: 0,
            blocks: BTreeMap::new(),
            clears: false,
            by: By::Hand,
            rom: None,
            wires: (false, false),
            wanted: false,
            due: None,
        };
        radio.remember();
        let mut inner = self.lock();
        let Inner { radios, images, .. } = &mut *inner;
        radio.start(Mode::Running, images, self.second);
        radios.insert(at.into(), radio);
    }

    /// Something with a serial line that isn't a radio.
    pub fn plug_gadget(&self, at: &str, usb: (u16, u16, &str)) {
        let gadget = Radio {
            plugged: Plugged {
                at: at.into(),
                maker: usb.0,
                kind: usb.1,
                serial: None,
                name: usb.2.into(),
                line: None,
                drive: None,
                turn: 1,
            },
            chip: Chip::Esp32,
            flash: 0,
            psram: None,
            id: String::new(),
            memory: vec![],
            mode: Mode::Running,
            software: Software::Quiet,
            out: vec![],
            waiting: vec![],
            told: vec![],
            answered: 0,
            faults: vec![Fault::ByHandOnly],
            back: Instant::now(),
            pulled: false,
            written: 0,
            blocks: BTreeMap::new(),
            clears: false,
            by: By::Hand,
            rom: None,
            wires: (false, false),
            wanted: false,
            due: None,
        };
        self.lock().radios.insert(at.into(), gadget);
    }

    #[cfg(test)]
    pub fn unplug(&self, at: &str) {
        if let Some(radio) = self.lock().radios.get_mut(at) {
            radio.pulled = true;
        }
    }

    /// The world around a preview: somebody presses the buttons that the
    /// dashboard asks for, and people send messages now and then.
    pub fn live(&self, view: &View, rounds: u32) {
        const TEXTS: [&str; 3] = [
            "Water at Colby school until 6 pm. Bring containers.",
            "The bridge is open again.",
            "Anyone near the library with a phone charger?",
        ];
        if let Some(Job { step: Step::Press(press), end: None, radio, .. }) = &view.job
            && rounds.is_multiple_of(4)
        {
            self.press(radio, *press);
        }
        let now = u32::try_from(jiff::Timestamp::now().as_second()).unwrap_or(0);
        for radio in view.radios.iter().filter(|r| r.link == Link::Open) {
            // Alex answers whoever writes to them.
            self.reply(&radio.at, now);
            if rounds.is_multiple_of(40) {
                self.receive(&radio.at, 0, TEXTS[(rounds / 40) as usize % TEXTS.len()], now);
            }
        }
    }

    /// Alex answers the texts that came in for them alone.
    fn reply(&self, at: &str, now: u32) {
        let mut inner = self.lock();
        let Some(radio) = inner.radios.get_mut(at) else { return };
        let told = match &radio.software {
            Software::Meshtastic(r) => r.told.iter().filter(|t| t.0 == mesh::ALEX).map(|t| t.1.clone()).collect(),
            Software::Companion(r) => r.told.iter().filter(|t| t.0.starts_with("Alex")).map(|t| t.2.clone()).collect(),
            _ => vec![],
        };
        if let Some(text) = told.get(radio.answered..).and_then(<[String]>::last) {
            radio.answered = told.len();
            let answer = match text.split_once(':').map_or("", |(who, _)| who) {
                "Life Raft asks" | "Life Raft asks again" => "1 all good here, the power is back".to_string(),
                "Life Raft pregunta" | "Life Raft pregunta otra vez" => "1 todo bien, ya hay luz".to_string(),
                // Nobody answers what the hub says by itself.
                "Life Raft" => return,
                // A question to a hub comes back as it is, so that the hub's
                // own answers can be tried without anybody else.
                _ if text.starts_with(['?', '¿']) => text.clone(),
                _ => format!("Got it: {}", text.chars().take(60).collect::<String>()),
            };
            let bytes = radio.software.alone(&answer, now);
            radio.out.extend(bytes);
        }
    }

    /// The software on a radio does something by itself.
    #[cfg(test)]
    pub fn happen(&self, at: &str, change: impl FnOnce(&mut Software) -> Vec<u8>) {
        let mut inner = self.lock();
        let radio = inner.radios.get_mut(at).unwrap();
        let bytes = change(&mut radio.software);
        radio.out.extend(bytes);
    }

    /// What a person's hands can do.
    pub fn press(&self, at: &str, press: Press) {
        let second = self.second;
        let mut inner = self.lock();
        let Inner { radios, images, .. } = &mut *inner;
        let Some(radio) = radios.get_mut(at) else { return };
        let mode = match press {
            Press::HoldBoot if radio.chip.way() == Way::Loader && !radio.memory.is_empty() => Mode::Loader,
            Press::ResetTwice if radio.chip == Chip::Nrf52840 => Mode::Drive,
            Press::HoldBootsel if radio.chip != Chip::Nrf52840 && radio.chip.way() == Way::Drive => Mode::Drive,
            _ => Mode::Running,
        };
        radio.pulled = false;
        radio.by = By::Hand;
        radio.start(mode, images, second);
    }

    /// The two extra wires of a serial line change, DTR and RTS. With them, a
    /// computer can restart an ESP32 into its loader. The chip stays plugged
    /// in meanwhile.
    pub fn wires(&self, at: &str, now: (bool, bool)) {
        let mut inner = self.lock();
        let Inner { radios, images, .. } = &mut *inner;
        let Some(radio) = radios.get_mut(at).filter(|r| r.chip.way() == Way::Loader && !r.away()) else { return };
        let before = std::mem::replace(&mut radio.wires, now);
        if radio.has(Fault::ByHandOnly) || radio.memory.is_empty() {
            return;
        }
        let restarts = if radio.plugged.built_in() {
            // The unit inside the chip takes them as orders.
            match now {
                (false, false) => radio.wanted = false,
                (true, false) => radio.wanted = true,
                _ => {}
            }
            now == (false, true) && before != now
        } else {
            // One holds the chip still, the other one its first pin. Together
            // they do nothing.
            radio.wanted = now == (true, false);
            before == (false, true) && now != before
        };
        if restarts {
            radio.by = By::Line;
            let mode = if radio.wanted { Mode::Loader } else { Mode::Running };
            radio.wake(mode, images);
        }
    }

    /// How fast its loader talks, once somebody has set that.
    #[cfg(test)]
    pub fn speed(&self, at: &str) -> Option<u32> {
        self.lock().radios.get(at)?.rom.as_ref()?.speed
    }

    /// A message arrives over the air. While its loader is in charge or it
    /// starts again, a radio is deaf, so nobody ever hears of that one.
    pub fn receive(&self, at: &str, channel: u8, text: &str, time: u32) {
        let mut inner = self.lock();
        let Some(radio) = inner.radios.get_mut(at).filter(|r| r.mode == Mode::Running && !r.away()) else { return };
        let bytes = match &mut radio.software {
            Software::Meshtastic(_) => Meshtastic::receive(channel.into(), text, time),
            Software::Companion(r) => r.receive(channel, text, time),
            _ => return,
        };
        radio.out.extend(bytes);
        radio.waiting.push(text.into());
    }

    /// The texts that have left this radio for the hub.
    #[cfg(test)]
    pub fn told(&self, at: &str) -> Vec<String> {
        self.lock().radios[at].told.clone()
    }

    /// Alex writes to this radio alone.
    pub fn receive_alone(&self, at: &str, text: &str, time: u32) {
        if let Some(radio) = self.lock().radios.get_mut(at) {
            let bytes = radio.software.alone(text, time);
            radio.out.extend(bytes);
        }
    }

    #[cfg(test)]
    pub fn fail(&self, at: &str, fault: Fault) {
        self.lock().radios.get_mut(at).unwrap().faults.push(fault);
    }

    /// Its line opens again.
    #[cfg(test)]
    pub fn lock_free(&self, at: &str) {
        self.lock().radios.get_mut(at).unwrap().faults.clear();
    }

    /// Another chip of the same kind.
    #[cfg(test)]
    pub fn renumber(&self, at: &str, id: &str) {
        self.lock().radios.get_mut(at).unwrap().id = id.into();
    }

    #[cfg(test)]
    pub fn software(&self, at: &str) -> Software {
        self.lock().radios[at].software.clone()
    }

    /// Every byte that it keeps without power.
    pub fn memory(&self, at: &str) -> Vec<u8> {
        self.lock().radios.get(at).map(|r| r.memory.clone()).unwrap_or_default()
    }

    fn with<T>(&self, at: &str, turn: u32, work: impl FnOnce(&mut Radio, &[Known]) -> io::Result<T>) -> io::Result<T> {
        let mut inner = self.lock();
        let Inner { radios, images, .. } = &mut *inner;
        let radio = radios.get_mut(at).ok_or(ErrorKind::NotFound)?;
        // Whoever had it open before a restart holds a dead line.
        if radio.away() || radio.plugged.turn != turn {
            return Err(ErrorKind::BrokenPipe.into());
        }
        work(radio, images)
    }
}

/// Three things in USB sockets, to try the dashboard with. Somebody presses
/// their buttons a few seconds after the dashboard asks for it. The people they
/// hear are around the middle of the map, if there is one.
pub fn for_preview(library: Option<Library>, middle: Option<Spot>) -> Pretend {
    let middle = middle.unwrap_or(NOWHERE);
    let second = Duration::from_millis(700);
    let Some(library) = library else { return Pretend::new(Library::default(), second) };
    let pretend = Pretend::new(library.clone(), second);
    let used = Meshtastic::used("heltec-v4", "2.7.26", 0x4300_1234).around(middle);
    let radios = [
        (
            "1-1.1",
            (0x303A, 0x1001, "Espressif USB JTAG/serial debug unit"),
            "heltec-wifi-lora-32-v4",
            Software::Meshtastic(used),
        ),
        (
            "1-1.2",
            (0x2886, 0x8059, "Seeed Studio Solar Node"),
            "seeed-sensecap-solar-node",
            Software::Companion(Companion::used("SenseCap Solar", "v1.19.0", 5).named("Solar node").around(middle)),
        ),
    ];
    for (at, usb, board, software) in radios {
        let fits = |i: &&Image| match software {
            Software::Meshtastic(_) => i.role == Role::Node,
            _ => i.role == Role::CompanionUsb,
        };
        if let Some(image) = library.images.iter().filter(|i| i.board == board).find(fits) {
            pretend.plug(at, usb, &library, &image.key, software);
        }
    }
    pretend.plug_gadget("1-1.3", (0x067B, 0x2303, "Prolific USB-Serial Controller"));
    pretend
}

/// Where the memory of a chip starts.
fn base(chip: Chip) -> u32 {
    if matches!(chip, Chip::Rp2040 | Chip::Rp2350) { 0x1000_0000 } else { 0 }
}

/// Takes one block of a file into the memory, like the loader does.
fn pour(memory: &mut [u8], chip: Chip, block: &[u8]) {
    let at = u32::from_le_bytes([block[12], block[13], block[14], block[15]]).wrapping_sub(base(chip)) as usize;
    if let Some(place) = memory.get_mut(at..at.saturating_add(256)) {
        place.copy_from_slice(&block[32..288]);
    }
}

impl Radio {
    fn away(&self) -> bool {
        self.pulled || Instant::now() < self.back
    }

    fn has(&self, fault: Fault) -> bool {
        self.faults.contains(&fault)
    }

    /// Puts what the software knows where it survives a restart.
    fn remember(&mut self) {
        let Some(from) = self.memory.len().checked_sub(OWN as usize) else { return };
        let text = serde_json::to_vec(&self.software).unwrap_or_default();
        self.memory[from..].fill(0xFF);
        if self.software != Software::Quiet {
            self.memory[from..][..text.len()].copy_from_slice(&text);
        }
    }

    /// Disappears for a moment, and comes back as something new.
    fn start(&mut self, mode: Mode, images: &[Known], second: Duration) {
        self.plugged.turn += 1;
        self.back = Instant::now() + second;
        self.wires = (false, false);
        self.wanted = false;
        self.due = None;
        self.wake(mode, images);
    }

    /// Starts whatever is in the memory.
    fn wake(&mut self, mode: Mode, images: &[Known]) {
        self.mode = mode;
        self.out.clear();
        self.waiting.clear();
        self.blocks.clear();
        self.rom = None;
        if self.memory.is_empty() || mode != Mode::Running {
            return;
        }
        let here = |k: &&Known| k.image.chip == self.chip && k.runs_in(&self.memory);
        let on_it = images.iter().find(here).map(|k| &k.image).filter(|_| !self.has(Fault::Dead));
        let kept = &self.memory[self.memory.len() - OWN as usize..];
        let kept = kept.iter().position(|b| *b == 0xFF).and_then(|end| serde_json::from_slice(&kept[..end]).ok());
        let number = self.id.bytes().fold(3u8, |n, b| n.wrapping_mul(31) ^ b);
        let version = |i: &Image| match i.firmware {
            Firmware::Meshtastic => i.version.clone(),
            // This is how MeshCore writes it.
            Firmware::MeshCore => format!("v{}", i.version),
        };
        self.software = match (on_it, kept) {
            (None, _) => Software::Quiet,
            // Settings of the same kind of software stay. Others don't fit.
            (Some(i), Some(Software::Meshtastic(mut old))) if i.firmware == Firmware::Meshtastic => {
                (old.env, old.version) = (i.env.clone(), version(i));
                Software::Meshtastic(old)
            }
            (Some(i), Some(Software::Companion(mut old))) if i.role == Role::CompanionUsb => {
                old.version = version(i);
                Software::Companion(old)
            }
            (Some(i), Some(Software::Repeater(mut old))) if matches!(i.role, Role::Repeater | Role::RoomServer) => {
                old.version = version(i);
                Software::Repeater(old)
            }
            (Some(i), _) => match i.role {
                Role::Node => {
                    Software::Meshtastic(Meshtastic::fresh(&i.env, &version(i), 0x4300_0000 | u32::from(number)))
                }
                Role::CompanionUsb => Software::Companion(Companion::fresh(&i.env, &version(i), number)),
                Role::Repeater | Role::RoomServer => {
                    Software::Repeater(PretendRepeater::fresh(&i.env, &version(i), number))
                }
                Role::CompanionBluetooth => Software::Quiet,
            },
        };
        self.remember();
    }

    /// The files on its drive.
    fn drive(&self) -> Vec<u8> {
        let (info, program) = if self.chip == Chip::Nrf52840 {
            let info = format!(
                "UF2 Bootloader 0.9.2 lib/nrfx (v2.0.0)\r\nModel: Pretend\r\nBoard-ID: nRF52840-Pretend\r\nSoftDevice: S140 {SOFT_DEVICE}\r\n"
            );
            let end = self.memory.len() - OWN as usize;
            let used = self.memory[..end].iter().rposition(|b| *b != 0xFF).map_or(0, |n| n + 1);
            (info, uf2::make(0xADA5_2840, 0x1000, &self.memory[0x1000..used.max(0x1001).next_multiple_of(256)]))
        } else {
            let board = if self.chip == Chip::Rp2040 { "RPI-RP2" } else { "RP2350" };
            (format!("UF2 Bootloader v3.0\r\nModel: Raspberry Pi RP2\r\nBoard-ID: {board}\r\n"), vec![])
        };
        let mut files = vec![("INFO_UF2.TXT", info.as_bytes())];
        if !program.is_empty() {
            files.push(("CURRENT.UF2", program.as_slice()));
        }
        uf2::pretend_drive(&files)
    }

    /// Its loader hears something.
    fn instruct(&mut self, bytes: &[u8]) -> io::Result<()> {
        let mut rom = self.rom.take().unwrap_or_else(|| {
            let kind = Kind {
                chip: self.chip,
                flash: self.flash,
                psram: self.psram,
                id: self.id.clone(),
                locked: self.has(Fault::Locked),
                own_usb: self.plugged.built_in(),
            };
            Box::new(Rom::new(kind, self.by))
        });
        let said = rom.hear(bytes, &mut self.memory);
        let (wrote, next) = (std::mem::take(&mut rom.wrote), rom.next);
        self.rom = Some(rom);
        // Where writing goes wrong, no answer comes.
        self.written(wrote)?;
        self.out.extend(said);
        let into = match next {
            Next::Stays => return Ok(()),
            Next::Runs => Mode::Running,
            Next::Loader => Mode::Loader,
        };
        // Its last answer still gets out.
        self.due = Some((Instant::now() + Duration::from_millis(15), into));
        Ok(())
    }

    /// Counts what is written, and lets it go wrong where it should.
    fn written(&mut self, bytes: u32) -> io::Result<()> {
        self.written += bytes;
        let now = self.written;
        if let Some(i) = self.faults.iter().position(|f| matches!(f, Fault::WriteStops(n) if now > *n)) {
            self.faults.remove(i);
            return Err(ErrorKind::Other.into());
        }
        if let Some(i) = self.faults.iter().position(|f| matches!(f, Fault::PulledWhileWriting(n) if now > *n)) {
            self.faults.remove(i);
            self.pulled = true;
            return Err(ErrorKind::BrokenPipe.into());
        }
        Ok(())
    }
}

impl Hardware for Pretend {
    fn second(&self) -> Duration {
        self.second
    }

    fn plugged(&self) -> Vec<Plugged> {
        let inner = self.lock();
        let there = inner.radios.values().filter(|r| !r.away());
        there
            .map(|r| {
                let mut plugged = r.plugged.clone();
                let file = |kind: &str| Some(format!("/pretend/{kind}{}", plugged.at).into());
                (plugged.line, plugged.drive) = match r.mode {
                    Mode::Drive if r.chip != Chip::Nrf52840 => (None, file("disk")),
                    Mode::Drive => (file("line"), file("disk")),
                    _ => (file("line"), None),
                };
                if r.mode == Mode::Drive {
                    // The loader writes the same number backwards.
                    plugged.serial = plugged.serial.map(|s| s.chars().rev().collect());
                }
                plugged
            })
            .collect()
    }

    fn sockets(&self) -> Sockets {
        let there = self.plugged().len();
        Sockets { empty: 3_usize.saturating_sub(there), others: vec!["Pretend Keyboard".into()], ..Sockets::default() }
    }

    fn line(&self, what: &Plugged) -> io::Result<Box<dyn Port>> {
        self.with(&what.at, what.turn, |r, _| {
            for fault in &r.faults {
                match fault {
                    Fault::Denied => return Err(ErrorKind::PermissionDenied.into()),
                    Fault::Taken => return Err(ErrorKind::ResourceBusy.into()),
                    Fault::Says(words) => {
                        r.software = Software::Quiet;
                        r.out = words.as_bytes().to_vec();
                    }
                    _ => {}
                }
            }
            if r.mode == Mode::Erasing {
                let from = r.memory.len() - OWN as usize;
                r.memory[from..].fill(0xFF);
                r.out = b"Formatting... Done\r\n".to_vec();
            }
            Ok(())
        })?;
        Ok(Box::new(Line { pretend: self.clone(), at: what.at.clone(), turn: what.turn }))
    }

    fn touch(&self, what: &Plugged) -> io::Result<()> {
        let second = self.second;
        self.with(&what.at, what.turn, |r, images| {
            if !r.has(Fault::ByHandOnly) {
                match r.chip {
                    // Its loader opens, but without the drive.
                    Chip::Nrf52840 => r.start(Mode::Stuck, images, second),
                    Chip::Rp2040 | Chip::Rp2350 => r.start(Mode::Drive, images, second),
                    _ if !what.bridge() => {
                        r.by = By::Software;
                        r.start(Mode::Loader, images, second);
                    }
                    _ => {}
                }
            }
            Ok(())
        })
    }

    fn drive(&self, what: &Plugged) -> io::Result<Box<dyn Drive>> {
        let disk = self.with(&what.at, what.turn, |r, _| match r.mode {
            Mode::Drive => Ok(r.drive()),
            _ => Err(ErrorKind::NotFound.into()),
        })?;
        Ok(Box::new(Disk { pretend: self.clone(), at: what.at.clone(), turn: what.turn, disk }))
    }

    fn loader(&self, what: &Plugged, enter: Enter) -> Result<Box<dyn Loader>, Trouble> {
        let gone = |_| Trouble::Unplugged;
        self.with(&what.at, what.turn, |r, _| {
            if r.has(Fault::Locked) {
                return Ok(Err(Trouble::Locked));
            }
            let restarts = enter == Enter::Restart && !r.has(Fault::ByHandOnly) && r.chip.way() == Way::Loader;
            if restarts {
                r.by = By::Line;
                r.wake(Mode::Loader, &[]);
            }
            Ok(if r.mode == Mode::Loader { Ok(()) } else { Err(Trouble::NoLoader) })
        })
        .map_err(gone)??;
        Ok(Box::new(Chips { pretend: self.clone(), at: what.at.clone(), turn: what.turn, read: 0 }))
    }
}

struct Line {
    pretend: Pretend,
    at: String,
    turn: u32,
}

impl Port for Line {
    fn hear(&mut self, wait: Duration) -> io::Result<Vec<u8>> {
        let until = Instant::now() + wait;
        loop {
            let take = |r: &mut Radio, _: &[Known]| {
                let texts = std::mem::take(&mut r.waiting);
                r.told.extend(texts);
                Ok(std::mem::take(&mut r.out))
            };
            let bytes = self.pretend.with(&self.at, self.turn, take)?;
            if !bytes.is_empty() || Instant::now() >= until {
                return Ok(bytes);
            }
            std::thread::sleep(wait.min(Duration::from_millis(1)));
        }
    }

    fn say(&mut self, bytes: &[u8]) -> io::Result<()> {
        let second = self.pretend.second;
        self.pretend.with(&self.at, self.turn, |r, images| {
            match r.mode {
                Mode::Running => {}
                Mode::Loader => return r.instruct(bytes),
                _ => return Ok(()),
            }
            let out = r.software.talk(bytes);
            r.out.extend(out);
            r.remember();
            if let Software::Meshtastic(m) = &mut r.software
                && std::mem::take(&mut m.drive)
                && r.chip.way() == Way::Drive
            {
                r.remember();
                r.start(Mode::Drive, images, second);
            } else if r.software.restarts() {
                r.remember();
                r.start(Mode::Running, images, second);
            }
            Ok(())
        })
    }
}

struct Disk {
    pretend: Pretend,
    at: String,
    turn: u32,
    disk: Vec<u8>,
}

impl Sectors for Disk {
    fn read(&mut self, first: u32, many: u32) -> io::Result<Vec<u8>> {
        self.pretend.with(&self.at, self.turn, |r, _| {
            let limit = r.faults.iter().find_map(|f| if let Fault::ReadStops(n) = f { Some(*n) } else { None });
            r.written += many * SECTOR as u32;
            if limit.is_some_and(|n| r.written > n) { Err(ErrorKind::Other.into()) } else { Ok(()) }
        })?;
        let from = first as usize * SECTOR;
        self.disk.get(from..from + many as usize * SECTOR).map(<[u8]>::to_vec).ok_or(ErrorKind::UnexpectedEof.into())
    }
}

impl Drive for Disk {
    fn write(&mut self, _: u32, bytes: &[u8]) -> io::Result<()> {
        let second = self.pretend.second;
        let mut inner = self.pretend.lock();
        let Inner { radios, images, erase } = &mut *inner;
        let radio = radios.get_mut(&self.at).ok_or(ErrorKind::NotFound)?;
        if radio.away() || radio.plugged.turn != self.turn {
            return Err(ErrorKind::BrokenPipe.into());
        }
        for block in bytes.as_chunks::<SECTOR>().0 {
            // What fills up the last piece is no block.
            if block[..4] != [0x55, 0x46, 0x32, 0x0A] {
                continue;
            }
            radio.written(SECTOR as u32)?;
            let word = |at: usize| u32::from_le_bytes([block[at], block[at + 1], block[at + 2], block[at + 3]]);
            if Some(word(28)) != radio.chip.family() {
                continue;
            }
            radio.clears |= erase.iter().any(|e| e == block);
            pour(&mut radio.memory, radio.chip, block);
            radio.blocks.insert(word(20), word(24));
            if radio.blocks.len() as u32 == word(24) {
                let mode = if std::mem::take(&mut radio.clears) { Mode::Erasing } else { Mode::Running };
                radio.start(mode, images, second);
                // The computer hears nothing more about this last piece.
                return Err(ErrorKind::BrokenPipe.into());
            }
        }
        Ok(())
    }
}

struct Chips {
    pretend: Pretend,
    at: String,
    turn: u32,
    read: u32,
}

impl Chips {
    fn with<T>(&self, work: impl FnOnce(&mut Radio) -> io::Result<T>, other: Trouble) -> Result<T, Trouble> {
        let in_loader =
            |r: &mut Radio| if r.mode == Mode::Loader { work(r) } else { Err(ErrorKind::BrokenPipe.into()) };
        self.pretend.with(&self.at, self.turn, |r, _| in_loader(r)).map_err(|_| other)
    }
}

impl Loader for Chips {
    fn look(&mut self) -> Result<Look, Trouble> {
        let look = |r: &mut Radio| Ok(Look { chip: r.chip, flash: r.flash.into(), psram: r.psram, id: r.id.clone() });
        self.with(look, Trouble::Reading)
    }

    fn read(&mut self, at: u32, bytes: u32) -> Result<Vec<u8>, Trouble> {
        self.read += bytes;
        let total = self.read;
        let read = |r: &mut Radio| {
            if r.faults.iter().any(|f| matches!(f, Fault::ReadStops(n) if total > *n)) {
                return Err(ErrorKind::Other.into());
            }
            Ok(r.memory[at as usize..][..bytes as usize].to_vec())
        };
        self.with(read, Trouble::Reading)
    }

    fn erase(&mut self) -> Result<(), Trouble> {
        self.with(
            |r| {
                r.memory.fill(0xFF);
                Ok(())
            },
            Trouble::Writing,
        )
    }

    fn write(&mut self, at: u32, bytes: &[u8], done: &mut dyn FnMut(f32)) -> Result<(), Trouble> {
        let write = |r: &mut Radio| {
            for (i, piece) in bytes.chunks(0x4000).enumerate() {
                r.written(piece.len() as u32)?;
                r.memory[at as usize + i * 0x4000..][..piece.len()].copy_from_slice(piece);
            }
            if let Some(i) = r.faults.iter().position(|f| *f == Fault::WrongByte) {
                r.faults.remove(i);
                return Err(ErrorKind::InvalidData.into());
            }
            Ok(())
        };
        self.with(write, Trouble::Writing)?;
        done(1.0);
        Ok(())
    }

    fn leave(&mut self) {
        let second = self.pretend.second;
        let _ = self.pretend.with(&self.at, self.turn, |r, images| {
            r.start(Mode::Running, images, second);
            Ok(())
        });
    }
}
