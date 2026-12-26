//! The loader inside every ESP32, which reads and writes all of its memory.
//! The language for it comes from the library `espflash`.

use super::hardware::{Enter, Loader, Look, Plugged};
use super::usb;
use espflash::connection::{Connection, ResetAfterOperation, ResetBeforeOperation};
use espflash::flasher::Flasher;
use espflash::image_format::Segment;
use espflash::target::efuse::{esp32, esp32s3};
use espflash::target::{Chip as Esp, ProgressCallbacks};
use liferaft_core::radio::{Chip, Stop};
use liferaft_core::radios::Trouble;
use md5::{Digest, Md5};
use serialport::UsbPortInfo;
use std::path::{Path, PathBuf};

/// How fast to talk to a chip behind a serial chip, the best first. The USB
/// of the chip itself doesn't care.
const SPEEDS: [u32; 3] = [921_600, 460_800, 115_200];
/// The first piece of memory, to see whether a speed works.
const TRY: u32 = 0x8000;
/// The number of the USB unit inside these chips.
const OWN_USB: u16 = 0x1001;

pub struct Esp32 {
    flasher: Flasher,
    scratch: PathBuf,
}

/// The reason goes to the log. The owner sees a sentence.
fn trouble(kind: Trouble) -> impl Fn(espflash::Error) -> Trouble {
    move |e| {
        eprintln!("the loader of a radio: {}", whole(&e));
        kind
    }
}

/// An error with all that is behind it.
fn whole(error: &dyn std::error::Error) -> String {
    let mut text = error.to_string();
    let mut next = error.source();
    while let Some(e) = next {
        text += &format!(": {e}");
        next = e.source();
    }
    text
}

/// Opens the loader. `speed` says which speed to begin with. If the chip gets
/// lost at that one, it moves on, also for the next time.
pub fn open(what: &Plugged, enter: Enter, scratch: &Path, speed: &mut usize) -> Result<Box<dyn Loader>, Trouble> {
    let speeds = if what.bridge() { SPEEDS } else { [115_200; 3] };
    loop {
        match connect(what, enter, speeds[*speed], scratch) {
            Ok(loader) => return Ok(Box::new(loader)),
            Err(Trouble::Reading) if *speed + 1 < speeds.len() => {
                *speed += 1;
                if enter == Enter::Already {
                    // It stays lost until its owner has restarted it.
                    return Err(Trouble::Reading);
                }
            }
            Err(e) => return Err(e),
        }
    }
}

/// `NoLoader` if there is no answer at all, `Reading` if the chip was there
/// and got lost.
fn connect(what: &Plugged, enter: Enter, speed: u32, scratch: &Path) -> Result<Esp32, Trouble> {
    let path = what.line.as_ref().ok_or(Trouble::Unplugged)?;
    let port = usb::serial(path, 115_200).map_err(|e| {
        eprintln!("the line to a radio: {e}");
        Trouble::NoLoader
    })?;
    // Other USB devices use the same number as the one inside the chip. That
    // one needs signs of its own, so the name decides.
    let pid = if what.built_in() { OWN_USB } else { 0 };
    let info = UsbPortInfo { vid: what.maker, pid, serial_number: None, manufacturer: None, product: None };
    let before = match enter {
        Enter::Restart => ResetBeforeOperation::DefaultReset,
        Enter::Already => ResetBeforeOperation::NoReset,
    };
    let open = |port, before| Connection::new(port, info.clone(), ResetAfterOperation::NoResetNoStub, before, 115_200);
    // First the loader as it is in the chip.
    let mut plain = open(port, before);
    plain.begin().map_err(trouble(Trouble::NoLoader))?;
    let lost = trouble(Trouble::Reading);
    let chip = plain.detect_chip(false).map_err(&lost)?;
    if locked(&mut plain, chip)? {
        return Err(Trouble::Locked);
    }
    calm(&mut plain, chip).map_err(&lost)?;
    // Then with the helper that the library loads into it.
    let connection = open(plain.into_serial(), ResetBeforeOperation::NoReset);
    let faster = Some(speed).filter(|s| *s > 115_200);
    let flasher = Flasher::connect(connection, true, true, false, Some(chip), faster).map_err(&lost)?;
    let mut loader = Esp32 { flasher, scratch: scratch.into() };
    let mut works = loader.arrives();
    if works.is_err() && faster.is_some() && enter == Enter::Already {
        // Perhaps it still hears this. Then nobody has to restart it.
        works = loader.flasher.change_baud(115_200).map_err(&lost).and_then(|()| loader.arrives());
    }
    works.map(|()| loader)
}

/// A chip that only runs software signed by its maker, or that scrambles its
/// memory, would never start again after a change.
fn locked(connection: &mut Connection, chip: Esp) -> Result<bool, Trouble> {
    match chip {
        Esp::Esp32 => {
            let mut fuse = |field| chip.read_efuse_le::<u32>(connection, field).map_err(trouble(Trouble::Reading));
            // Each time the scrambling is switched on or off, one more goes.
            let scrambled = fuse(esp32::FLASH_CRYPT_CNT)?.count_ones() % 2 == 1;
            Ok(scrambled || fuse(esp32::ABS_DONE_0)? != 0 || fuse(esp32::ABS_DONE_1)? != 0)
        }
        Esp::Esp32s3 | Esp::Esp32c3 | Esp::Esp32c6 => {
            // These say it themselves: signed software only, or only a few
            // orders.
            let about = connection.security_info(false).map_err(trouble(Trouble::Reading))?;
            Ok(about.flags & 0b101 != 0 || about.flash_crypt_cnt.count_ones() % 2 == 1)
        }
        other => Err(foreign(other)),
    }
}

/// Two watchdogs restart the chip when its software falls silent. Sent into
/// its loader over its own USB, it doesn't stop them, and saving its memory
/// takes minutes. The library stops one of them, and only before it writes.
/// Espressif's own tool stops both first, like this (esptool 5.3.1).
fn calm(connection: &mut Connection, chip: Esp) -> Result<(), espflash::Error> {
    const KEY: u32 = 0x50D8_3AA1;
    let (first, lock, second, second_lock, second_key, by_itself) = match chip {
        Esp::Esp32s3 => (0x6000_8098, 0x6000_80B0, 0x6000_80B4, 0x6000_80B8, 0x8F1D_312A, 1 << 31),
        Esp::Esp32c3 => (0x6000_8090, 0x6000_80A8, 0x6000_80AC, 0x6000_80B0, 0x8F1D_312A, 1 << 31),
        Esp::Esp32c6 => (0x600B_1C00, 0x600B_1C18, 0x600B_1C1C, 0x600B_1C20, KEY, 1 << 18),
        _ => return Ok(()),
    };
    if connection.usb_pid() != OWN_USB {
        return Ok(());
    }
    connection.write_reg(lock, KEY, None)?;
    connection.write_reg(first, 0, None)?;
    connection.write_reg(lock, 0, None)?;
    connection.write_reg(second_lock, second_key, None)?;
    connection.write_reg(second, by_itself, Some(by_itself))?;
    connection.write_reg(second_lock, 0, None)
}

impl Esp32 {
    /// Whether a word and then a larger piece get through.
    fn arrives(&mut self) -> Result<(), Trouble> {
        self.flasher.connection().read_reg(0x4000_1000).map_err(trouble(Trouble::Reading))?;
        self.read(0, TRY).map(|_| ())
    }

    fn checksum(&mut self, at: u32, bytes: u32) -> Result<[u8; 16], Trouble> {
        self.flasher.checksum_md5(at, bytes).map(u128::to_be_bytes).map_err(trouble(Trouble::Reading))
    }
}

fn foreign(chip: Esp) -> Trouble {
    eprintln!("there is no radio software for the {chip}");
    Trouble::Stop(Stop::WrongBoard)
}

fn md5(bytes: &[u8]) -> [u8; 16] {
    Md5::digest(bytes).into()
}

impl Loader for Esp32 {
    fn look(&mut self) -> Result<Look, Trouble> {
        let bad = trouble(Trouble::Reading);
        let chip = match self.flasher.chip() {
            Esp::Esp32 => Chip::Esp32,
            Esp::Esp32s3 => Chip::Esp32s3,
            Esp::Esp32c3 => Chip::Esp32c3,
            Esp::Esp32c6 => Chip::Esp32c6,
            other => return Err(foreign(other)),
        };
        let flash = self.flasher.flash_detect().map_err(&bad)?.ok_or(Trouble::Reading)?.size();
        let same = self.flasher.chip();
        let connection = self.flasher.connection();
        let id = same.mac_address(connection).map_err(&bad)?;
        let psram = match same {
            Esp::Esp32s3 => {
                let low = same.read_efuse_le::<u32>(connection, esp32s3::PSRAM_CAP).map_err(&bad)?;
                let high = same.read_efuse_le::<u32>(connection, esp32s3::PSRAM_CAP_3).map_err(&bad)?;
                match high << 2 | low {
                    1 => Some(8),
                    2 => Some(2),
                    3 => Some(16),
                    4 => Some(4),
                    _ => Some(0),
                }
            }
            _ => None,
        };
        Ok(Look { chip, flash: flash.into(), psram, id })
    }

    fn read(&mut self, at: u32, bytes: u32) -> Result<Vec<u8>, Trouble> {
        let sum = self.checksum(at, bytes)?;
        // Most of the memory is empty, and that doesn't have to travel.
        let empty = vec![0xFF; bytes as usize];
        if md5(&empty) == sum {
            return Ok(empty);
        }
        let file = self.scratch.join("piece");
        for _ in 0..3 {
            let done = self.flasher.read_flash(at, bytes, 0x1000, 64, file.clone());
            let piece = std::fs::read(&file).unwrap_or_default();
            let _ = std::fs::remove_file(&file);
            match done {
                Ok(()) if md5(&piece) == sum => return Ok(piece),
                Ok(()) => eprintln!("two readings of a radio differ"),
                Err(e) => eprintln!("the loader of a radio: {}", whole(&e)),
            }
        }
        Err(Trouble::Reading)
    }

    fn erase(&mut self) -> Result<(), Trouble> {
        self.flasher.erase_flash().map_err(trouble(Trouble::Writing))
    }

    fn write(&mut self, at: u32, bytes: &[u8], done: &mut dyn FnMut(f32)) -> Result<(), Trouble> {
        let mut progress = Progress { total: 1, done };
        let mut padded = bytes.to_vec();
        padded.resize(bytes.len().next_multiple_of(4), 0xFF);
        self.flasher
            .write_bins_to_flash(&[Segment::new(at, &padded)], &mut progress)
            .map_err(trouble(Trouble::Writing))?;
        // The library checks as well. This doesn't depend on it.
        if self.checksum(at, padded.len() as u32)? == md5(&padded) { Ok(()) } else { Err(Trouble::Writing) }
    }

    fn leave(&mut self) {
        let chip = self.flasher.chip();
        let connection = self.flasher.connection();
        if chip == Esp::Esp32s3 {
            // Set when the software was asked to restart into the loader. The
            // chip would come back here.
            let _ = connection.write_reg(0x6000_812C, 0, Some(1));
        }
        let own_usb = connection.usb_pid() == OWN_USB || chip.is_using_usb_otg(connection).unwrap_or(false);
        let result = if own_usb && chip.can_rtc_wdt_reset(connection).unwrap_or(false) {
            chip.rtc_wdt_reset(connection)
        } else {
            connection.reset()
        };
        if let Err(e) = result {
            eprintln!("a radio may need its reset button: {}", whole(&e));
        }
    }
}

struct Progress<'a> {
    total: usize,
    done: &'a mut dyn FnMut(f32),
}

impl ProgressCallbacks for Progress<'_> {
    fn init(&mut self, _: u32, total: usize) {
        self.total = total.max(1);
    }
    fn update(&mut self, current: usize) {
        (self.done)((current as f32 / self.total as f32).min(1.0));
    }
    fn verifying(&mut self) {}
    fn finish(&mut self, _: bool) {
        (self.done)(1.0);
    }
}
