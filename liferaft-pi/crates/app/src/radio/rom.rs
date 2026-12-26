//! The loader inside a pretend ESP32: the chip's end of the line. It answers
//! what comes in the way a chip does, so that the tests can send the real
//! thing in `loader.rs` over a real serial line.
//!
//! Espressif describes the language:
//! https://docs.espressif.com/projects/esptool/en/latest/esp32s3/advanced-topics/serial-protocol.html
//! Two things are from memory: a greeting gets eight answers, and the answer
//! to a new speed still comes at the old one.

use espflash::target::Chip as Esp;
use espflash::target::efuse::{EfuseField, esp32, esp32c3, esp32c6, esp32s3};
use liferaft_core::radio::Chip;
use md5::{Digest, Md5};
use miniz_oxide::inflate::stream::{InflateState, inflate};
use miniz_oxide::{DataFormat, MZError, MZFlush};
use std::collections::BTreeMap;

const SECTOR: usize = 4096;
/// Opens the settings of the watchdogs.
const KEY: u32 = 0x50D8_3AA1;
/// The largest piece of its memory that it sends at once.
const LARGEST_PIECE: u32 = 4096;

// Why something can't be done, in the chip's own numbers.
const NOT_KNOWN: u8 = 0x05;
const BAD_SUM: u8 = 0xC1;
const BAD_LENGTH: u8 = 0xC0;
const NO_FLASH: u8 = 0xC4;
const NOT_WRITING: u8 = 0xC6;
const BAD_PACKING: u8 = 0xC7;
const TOO_LITTLE: u8 = 0xC9;

/// How a chip got into its loader.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum By {
    /// Somebody held its button while it started.
    Hand,
    /// Its own software was asked for it.
    Software,
    /// The computer asked the USB unit inside the chip.
    Line,
}

/// What a chip is like.
pub struct Kind {
    pub chip: Chip,
    pub flash: u32,
    pub psram: Option<u32>,
    pub id: String,
    pub locked: bool,
    /// It has USB of its own. Then its watchdogs go on in the loader.
    pub own_usb: bool,
}

/// What happens to the chip after an answer.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Next {
    #[default]
    Stays,
    /// It restarts, and runs what is in its memory.
    Runs,
    /// It restarts, and is back in its loader.
    Loader,
}

pub struct Rom {
    chip: Esp,
    kind: Kind,
    registers: BTreeMap<u32, u32>,
    /// A small program that the computer loads into the chip and starts. It
    /// knows more orders than the loader itself.
    helper: bool,
    loading: Option<Loading>,
    loaded: usize,
    /// What has arrived of the next order.
    frame: Vec<u8>,
    escaped: bool,
    attached: bool,
    writing: Option<Writing>,
    reading: Option<Reading>,
    /// Bits in a second, once somebody has greeted it.
    pub speed: Option<u32>,
    /// Bytes until a watchdog restarts it.
    patience: usize,
    /// Somebody has set a watchdog, to be restarted by it.
    fuse: bool,
    /// Bytes written since somebody last looked.
    pub wrote: u32,
    pub next: Next,
}

/// The helper on its way into the chip.
struct Loading {
    left: usize,
    turn: u32,
}

/// New bytes on their way into the memory.
struct Writing {
    next: usize,
    end: usize,
    /// Everything before this has been cleared for them.
    cleared: usize,
    turn: u32,
    packed: Option<Box<InflateState>>,
}

/// Bytes on their way out of the memory.
struct Reading {
    at: u32,
    size: u32,
    piece: u32,
    /// How much may be on its way.
    most: u32,
    sent: u32,
    arrived: u32,
    sum: Md5,
}

type Said = Result<(u32, Vec<u8>), u8>;

const DONE: Said = Ok((0, vec![]));

impl Rom {
    pub fn new(kind: Kind, by: By) -> Rom {
        let chip = match kind.chip {
            Chip::Esp32c3 => Esp::Esp32c3,
            Chip::Esp32c6 => Esp::Esp32c6,
            Chip::Esp32s3 => Esp::Esp32s3,
            _ => Esp::Esp32,
        };
        let patience = if kind.own_usb { 300_000 } else { usize::MAX };
        let mut rom = Rom {
            chip,
            registers: BTreeMap::new(),
            helper: false,
            loading: None,
            loaded: 0,
            frame: vec![],
            escaped: false,
            attached: false,
            writing: None,
            reading: None,
            speed: None,
            patience,
            fuse: false,
            wrote: 0,
            next: Next::Stays,
            kind,
        };
        rom.burn_fuses();
        if chip == Esp::Esp32s3 {
            // What its first pin was like at the start, and whether its
            // software has asked for the loader.
            rom.registers.insert(0x6000_4038, u32::from(by != By::Hand) << 3);
            rom.registers.insert(0x6000_812C, u32::from(by == By::Software));
        }
        if chip == Esp::Esp32 {
            // Only this one is told apart by what is in this place.
            rom.registers.insert(0x4000_1000, 0x00F0_1D83);
        }
        if let Some(first) = chip.wdt_config0() {
            rom.registers.insert(first, 1 << 31);
        }
        rom
    }

    /// What its maker has written into it for good.
    fn burn_fuses(&mut self) {
        let bytes: Vec<u32> = self.kind.id.split(':').map(|b| u32::from_str_radix(b, 16).unwrap_or(0)).collect();
        let number = bytes.iter().fold(0u64, |n, b| n << 8 | u64::from(*b));
        let (low, high) = (number as u32, (number >> 32) as u32);
        let locked = u32::from(self.kind.locked);
        // How the chip writes down its extra memory.
        let extra = match self.kind.psram {
            Some(8) => 1,
            Some(2) => 2,
            Some(16) => 3,
            Some(4) => 4,
            _ => 0,
        };
        let fuses: Vec<(EfuseField, u32)> = match self.chip {
            Esp::Esp32 => vec![(esp32::MAC0, low), (esp32::MAC1, high), (esp32::ABS_DONE_0, locked)],
            Esp::Esp32c3 => vec![(esp32c3::MAC0, low), (esp32c3::MAC1, high)],
            Esp::Esp32c6 => vec![(esp32c6::MAC0, low), (esp32c6::MAC1, high)],
            _ => vec![
                (esp32s3::MAC0, low),
                (esp32s3::MAC1, high),
                (esp32s3::PSRAM_CAP, extra & 3),
                (esp32s3::PSRAM_CAP_3, extra >> 2),
            ],
        };
        for (field, value) in fuses {
            let blocks = match self.chip {
                Esp::Esp32 => [0x3FF5_A000, 0x3FF5_A038],
                Esp::Esp32c3 => [0x6000_882C, 0x6000_8844],
                Esp::Esp32c6 => [0x600B_082C, 0x600B_0844],
                _ => [0x6000_702C, 0x6000_7044],
            };
            let word = blocks[field.block as usize] + field.bit_start / 32 * 4;
            *self.registers.entry(word).or_default() |= value << (field.bit_start % 32);
        }
    }

    /// Takes what comes in over the line, and says what goes back.
    pub fn hear(&mut self, bytes: &[u8], memory: &mut [u8]) -> Vec<u8> {
        let mut out = Vec::new();
        for byte in bytes {
            if self.next != Next::Stays {
                break;
            }
            match (*byte, std::mem::take(&mut self.escaped)) {
                (0xC0, _) => {
                    let frame = std::mem::take(&mut self.frame);
                    if !frame.is_empty() {
                        self.take(&frame, memory, &mut out);
                    }
                }
                (0xDB, false) => self.escaped = true,
                (0xDC, true) => self.frame.push(0xC0),
                (0xDD, true) => self.frame.push(0xDB),
                (b, _) => self.frame.push(b),
            }
        }
        if self.hungry() {
            self.patience = self.patience.saturating_sub(bytes.len() + out.len());
            if self.patience == 0 {
                out.clear();
                self.bite();
            }
        }
        out
    }

    /// Whether a watchdog still counts.
    fn hungry(&self) -> bool {
        let get = |at: u32| self.registers.get(&at).copied().unwrap_or(0);
        let first = self.chip.wdt_config0().is_some_and(|at| get(at) >> 31 == 1);
        let second = match self.chip {
            Esp::Esp32s3 => get(0x6000_80B4) >> 31 == 0,
            Esp::Esp32c3 => get(0x6000_80AC) >> 31 == 0,
            Esp::Esp32c6 => get(0x600B_1C1C) >> 18 & 1 == 0,
            _ => false,
        };
        self.kind.own_usb && (first || second)
    }

    fn bite(&mut self) {
        let asked = self.chip == Esp::Esp32s3 && self.registers.get(&0x6000_812C).is_some_and(|v| v & 1 == 1);
        self.next = if asked { Next::Loader } else { Next::Runs };
    }

    fn take(&mut self, frame: &[u8], memory: &mut [u8], out: &mut Vec<u8>) {
        if let Some(reading) = &mut self.reading {
            // While it sends its memory, it only hears how much has arrived.
            match frame.try_into().map(u32::from_le_bytes) {
                Ok(many) => reading.arrived = many,
                Err(_) => self.reading = None,
            }
            self.send(memory, out);
            return;
        }
        let [0, order, a, b, sum, 0, 0, 0, data @ ..] = frame else { return };
        let long = usize::from(u16::from_le_bytes([*a, *b])) == data.len();
        let burns = self.fuse;
        let said = if long { self.obey(*order, *sum, data, memory, out) } else { Err(BAD_LENGTH) };
        self.answer(*order, said, out);
        if burns {
            self.bite();
        }
        match order {
            // The helper runs now, and says so.
            0x06 if self.helper && self.loaded > 0 => {
                self.loaded = 0;
                wrap(b"OHAI", out);
            }
            0xD2 => self.send(memory, out),
            _ => {}
        }
    }

    fn answer(&self, order: u8, said: Said, out: &mut Vec<u8>) {
        let (value, mut data, state) = match said {
            Ok((value, data)) => (value, data, [0, 0]),
            Err(why) => (0, vec![], [1, why]),
        };
        data.extend(state);
        if !self.helper || (order == 0x06 && self.loaded > 0) {
            data.extend([0, 0]);
        }
        let mut frame = vec![1, order];
        frame.extend((data.len() as u16).to_le_bytes());
        frame.extend(value.to_le_bytes());
        frame.extend(data);
        wrap(&frame, out);
    }

    fn obey(&mut self, order: u8, sum: u8, data: &[u8], memory: &mut [u8], out: &mut Vec<u8>) -> Said {
        let words: Vec<u32> = data.as_chunks::<4>().0.iter().map(|w| u32::from_le_bytes(*w)).collect();
        match (order, words.as_slice()) {
            // A greeting.
            (0x08, [0x2012_0707, rest @ ..]) if rest.len() == 8 && rest.iter().all(|w| *w == 0x5555_5555) => {
                let value = if self.helper { 0 } else { 0x2012_0707 };
                (0..7).for_each(|_| self.answer(order, Ok((value, vec![])), out));
                Ok((value, vec![]))
            }
            (0x0A, [at]) => Ok((self.registers.get(at).copied().unwrap_or(0), vec![])),
            (0x09, [at, value, mask, _]) => {
                self.register(*at, *value, *mask);
                DONE
            }
            // Which chip it is, and whether its maker has locked it. The
            // first ESP32 doesn't know this question.
            (0x14, []) if self.chip != Esp::Esp32 => {
                let mut about = u32::from(self.kind.locked).to_le_bytes().to_vec();
                about.extend([0; 8]);
                let number: u32 = match self.chip {
                    Esp::Esp32c3 => 5,
                    Esp::Esp32c6 => 13,
                    _ => 9,
                };
                about.extend(number.to_le_bytes());
                about.extend([0; 4]);
                Ok((0, about))
            }
            // The helper.
            (0x05, [size, _, _, _]) if self.loading.as_ref().is_none_or(|l| l.left == 0) => {
                self.loading = Some(Loading { left: *size as usize, turn: 0 });
                DONE
            }
            (0x07, _) => {
                let (turn, bytes) = parcel(data, sum)?;
                let loading = self.loading.as_mut().ok_or(NOT_KNOWN)?;
                if turn != loading.turn || bytes.len() > loading.left.next_multiple_of(4) {
                    return Err(BAD_LENGTH);
                }
                loading.turn += 1;
                loading.left = loading.left.saturating_sub(bytes.len());
                self.loaded += bytes.len();
                DONE
            }
            (0x06, [0, start]) if *start != 0 && self.loading.take().is_some_and(|l| l.left == 0) => {
                self.helper = true;
                DONE
            }
            // The pins of the memory chip.
            (0x0D, pins) if pins.len() == if self.helper { 1 } else { 2 } => {
                self.attached = true;
                DONE
            }
            (0x0B, [_, size, _, _, _, _]) if *size == self.kind.flash => DONE,
            (0x0F, [new, old]) => {
                let now = if self.helper { self.speed.unwrap_or(115_200) } else { 0 };
                if *old != now {
                    return Err(NOT_KNOWN);
                }
                self.speed = Some(*new);
                DONE
            }
            _ if self.helper && self.attached => self.flash(order, sum, data, &words, memory),
            _ if self.helper => Err(NO_FLASH),
            // The loader itself can write too, but nobody asks it to.
            _ => Err(NOT_KNOWN),
        }
    }

    /// What only the helper can do.
    fn flash(&mut self, order: u8, sum: u8, data: &[u8], words: &[u32], memory: &mut [u8]) -> Said {
        let inside = |at: u32, size: u32| (at as usize).checked_add(size as usize).is_some_and(|e| e <= memory.len());
        match (order, words) {
            (0x13, [at, size, 0, 0]) if inside(*at, *size) => {
                Ok((0, Md5::digest(&memory[*at as usize..][..*size as usize]).to_vec()))
            }
            (0xD0, []) => {
                memory.fill(0xFF);
                DONE
            }
            (0xD1, [at, size]) if inside(*at, *size) && (at | size).is_multiple_of(SECTOR as u32) => {
                memory[*at as usize..][..*size as usize].fill(0xFF);
                DONE
            }
            (0xD2, [at, size, piece, most]) if inside(*at, *size) && (1..=LARGEST_PIECE).contains(piece) => {
                let (at, size, piece, most) = (*at, *size, *piece, *most);
                self.reading = Some(Reading { at, size, piece, most, sent: 0, arrived: 0, sum: Md5::new() });
                DONE
            }
            (0x02 | 0x10, [size, _, _, at, ..]) if inside(*at, *size) => {
                let next = *at as usize;
                self.writing = Some(Writing {
                    next,
                    end: next + *size as usize,
                    cleared: next / SECTOR * SECTOR,
                    turn: 0,
                    packed: (order == 0x10).then(|| InflateState::new_boxed(DataFormat::Zlib)),
                });
                DONE
            }
            (0x03 | 0x11, _) => {
                let (turn, bytes) = parcel(data, sum)?;
                let writing = self.writing.as_mut().filter(|w| w.packed.is_some() == (order == 0x11));
                let writing = writing.ok_or(NOT_WRITING)?;
                if turn != writing.turn {
                    return Err(BAD_LENGTH);
                }
                writing.turn += 1;
                let before = writing.next;
                writing.add(bytes, memory)?;
                self.wrote += (writing.next - before) as u32;
                DONE
            }
            (0x04 | 0x12, [stays]) => {
                if self.writing.take().is_some_and(|w| w.packed.is_some() && w.next < w.end) {
                    return Err(TOO_LITTLE);
                }
                if *stays == 0 {
                    self.bite();
                }
                DONE
            }
            (0xD3, []) => {
                self.bite();
                DONE
            }
            _ => Err(0xFF),
        }
    }

    fn register(&mut self, at: u32, value: u32, mask: u32) {
        let old = self.registers.get(&at).copied().unwrap_or(0);
        let now = old & !mask | value & mask;
        self.registers.insert(at, now);
        let spi = self.chip.spi_registers();
        if at == spi.cmd() && now >> 18 & 1 == 1 {
            // An order to the memory chip itself. This one asks who it is.
            let asks = self.registers.get(&spi.usr2()).is_some_and(|v| v & 0xFF == 0x9F);
            let size = self.kind.flash.ilog2();
            let who = if asks && self.attached { size << 16 | 0x40C8 } else { 0x00FF_FFFF };
            self.registers.insert(spi.w0(), who);
            self.registers.insert(at, 0);
        }
        let open = self.chip.wdt_wprotect().is_some_and(|lock| self.registers.get(&lock) == Some(&KEY));
        if self.chip.wdt_config0() == Some(at) {
            if !open {
                self.registers.insert(at, old);
            } else if now >> 31 == 1 {
                self.fuse = true;
            }
        }
    }

    /// Sends pieces of its memory, as many as the computer takes at once.
    fn send(&mut self, memory: &[u8], out: &mut Vec<u8>) {
        let Some(r) = &mut self.reading else { return };
        while r.sent < r.size && r.sent.saturating_sub(r.arrived) < r.most {
            let many = r.piece.min(r.size - r.sent);
            let piece = &memory[(r.at + r.sent) as usize..][..many as usize];
            r.sum.update(piece);
            wrap(piece, out);
            r.sent += many;
        }
        if r.arrived >= r.size
            && let Some(done) = self.reading.take()
        {
            wrap(&done.sum.finalize(), out);
        }
    }
}

impl Writing {
    fn add(&mut self, bytes: &[u8], memory: &mut [u8]) -> Result<(), u8> {
        let Some(mut packed) = self.packed.take() else {
            // The last piece is filled up with something.
            let many = bytes.len().min(self.end - self.next);
            self.put(&bytes[..many], memory);
            return Ok(());
        };
        let (mut rest, mut plain) = (bytes, vec![0; 32 * 1024]);
        loop {
            let step = inflate(&mut packed, rest, &mut plain, MZFlush::None);
            rest = &rest[step.bytes_consumed..];
            if step.bytes_written > self.end - self.next {
                return Err(BAD_PACKING);
            }
            self.put(&plain[..step.bytes_written], memory);
            match step.status {
                Ok(_) if step.bytes_written == 0 || (rest.is_empty() && step.bytes_written < plain.len()) => break,
                Ok(_) => {}
                Err(MZError::Buf) => break,
                Err(_) => return Err(BAD_PACKING),
            }
        }
        self.packed = Some(packed);
        Ok(())
    }

    /// Memory like this can only turn ones into zeros. So what is there has
    /// to be cleared first.
    fn put(&mut self, bytes: &[u8], memory: &mut [u8]) {
        let end = self.next + bytes.len();
        while self.cleared < end {
            memory[self.cleared..][..SECTOR].fill(0xFF);
            self.cleared += SECTOR;
        }
        memory[self.next..end].iter_mut().zip(bytes).for_each(|(place, new)| *place &= new);
        self.next = end;
    }
}

/// The bytes of a parcel and its number, if they are all there.
fn parcel(data: &[u8], sum: u8) -> Result<(u32, &[u8]), u8> {
    let Some((head, bytes)) = data.split_at_checked(16) else { return Err(BAD_LENGTH) };
    let word = |i: usize| u32::from_le_bytes([head[i], head[i + 1], head[i + 2], head[i + 3]]);
    if word(0) as usize != bytes.len() {
        return Err(BAD_LENGTH);
    }
    if bytes.iter().fold(0xEF, |all, b| all ^ b) != sum {
        return Err(BAD_SUM);
    }
    Ok((word(4), bytes))
}

/// Puts the mark for its beginning and end around a message.
fn wrap(message: &[u8], out: &mut Vec<u8>) {
    out.push(0xC0);
    for byte in message {
        match byte {
            0xC0 => out.extend([0xDB, 0xDC]),
            0xDB => out.extend([0xDB, 0xDD]),
            b => out.push(*b),
        }
    }
    out.push(0xC0);
}
