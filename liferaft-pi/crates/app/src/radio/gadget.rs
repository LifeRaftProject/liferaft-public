//! Puts a pretend radio into a USB socket, as far as the computer can tell.
//!
//! The kernel can play both ends of a USB cable without any hardware (usbip's
//! `vhci` and `vudc`). So on the pretend Pi, the hub meets real serial lines
//! and real drives, with nothing behind them.

use super::hardware::{Drive, Hardware, Plugged, Port};
use super::pretend::{Pretend, Software};
use super::usb;
use crate::{Args, Outcome};
use liferaft_core::companion::{Pretend as Companion, PretendRepeater};
use liferaft_core::mesh::Pretend as Meshtastic;
use liferaft_core::radio::{Library, Role, Way};
use liferaft_core::radios::Press;
use liferaft_core::uf2::{SECTOR, WRITE_AT};
use serialport::TTYPort;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::os::fd::AsRawFd;
use std::os::unix::fs::FileExt;
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, channel};
use std::time::{Duration, Instant};

const RADIO: &str = "/sys/kernel/config/usb_gadget/radio";
const RADIO_END: &str = "/sys/devices/platform/usbip-vudc.0/usbip_sockfd";
const HUB_END: &str = "/sys/devices/platform/vhci_hcd.0";
/// Lists everything that goes over USB.
const TRAFFIC: &str = "/sys/kernel/debug/usb/usbmon/0u";
/// Its name among the pretend radios.
const AT: &str = "radio";

/// Plays one radio until it is stopped. What a person does goes into files in
/// the folder: `press` for its buttons, `air` for a message on its channel,
/// `ask` for one to this radio alone, `sum` to have a look at its memory.
pub fn run(args: &Args) -> Outcome {
    let library = Library::open(&args.need("--firmware")?)?;
    let key = args.value("--software").ok_or("--software KEY is missing")?;
    let image = library.image(&key).ok_or("no such software in the library")?.clone();
    let software = match image.role {
        Role::Node => Software::Meshtastic(Meshtastic::used(&image.env, "2.7.20", 0x4300_1234)),
        Role::CompanionUsb => Software::Companion(Companion::used(&image.env, "v1.17.0", 5)),
        Role::Repeater | Role::RoomServer => Software::Repeater(PretendRepeater::fresh(&image.env, "v1.17.0", 5)),
        Role::CompanionBluetooth => Software::Quiet,
    };
    let folder = args.need("--state")?;
    fs::create_dir_all(&folder)?;
    let radio = Pretend::new(library.clone(), Duration::from_secs(1));
    let (usb, press) = match image.chip.way() {
        Way::Loader => ((0x303A, 0x1001, "USB JTAG/serial debug unit"), Press::HoldBoot),
        Way::Drive => ((0x2886, 0x8059, "Pretend Solar Node"), Press::ResetTwice),
    };
    radio.plug(AT, usb, &library, &key, software);
    let wires = wires();
    let mut cable: Option<Cable> = None;
    loop {
        hands(&radio, &folder, press);
        wires.try_iter().for_each(|now| radio.wires(AT, now));
        let now = radio.plugged().pop();
        if cable.as_ref().map(|c| c.turn) != now.as_ref().map(|p| p.turn) {
            // What was there has to be gone before the next thing can come.
            drop(cable.take());
            if let Some(what) = &now {
                println!("{}", if what.drive.is_some() { "shows its drive" } else { "runs" });
                cable = Some(Cable::plug(&radio, what, &folder)?);
            }
        }
        match &mut cable {
            Some(cable) => cable.work(),
            None => std::thread::sleep(Duration::from_millis(50)),
        }
    }
}

/// What the hub does with the two extra wires of the line. This end of the
/// pretend cable isn't told, so it comes from the list of the traffic.
fn wires() -> Receiver<(bool, bool)> {
    let (tell, changes) = channel();
    match File::open(TRAFFIC) {
        Err(e) => println!("nobody can see the extra wires: {TRAFFIC}: {e}"),
        Ok(list) => {
            std::thread::spawn(move || {
                for line in BufReader::new(list).lines().map_while(Result::ok) {
                    let words: Vec<&str> = line.split_whitespace().collect();
                    let [_, _, "S", _, "s", "21", "22", value, ..] = words[..] else { continue };
                    let value = u16::from_str_radix(value, 16).unwrap_or(0);
                    if tell.send((value & 1 != 0, value & 2 != 0)).is_err() {
                        return;
                    }
                }
            });
        }
    }
    changes
}

fn hands(radio: &Pretend, folder: &Path, press: Press) {
    let taken = |name: &str| {
        let text = fs::read_to_string(folder.join(name)).ok()?;
        fs::remove_file(folder.join(name)).ok().map(|()| text)
    };
    if taken("press").is_some() {
        println!("somebody presses its buttons: {press:?}");
        radio.press(AT, press);
    }
    if taken("sum").is_some() {
        let sum = liferaft_core::hex(&Sha256::digest(radio.memory(AT)));
        let _ = fs::write(folder.join("sum-is"), sum);
    }
    let now = u32::try_from(crate::pi::now()).unwrap_or(0);
    if let Some(text) = taken("air") {
        radio.receive(AT, 0, text.trim(), now);
    }
    if let Some(text) = taken("ask") {
        radio.receive_alone(AT, text.trim(), now);
    }
}

/// A cable between the hub and the radio, while the radio stays what it is.
struct Cable {
    turn: u32,
    line: Option<(TTYPort, Box<dyn Port>)>,
    drive: Option<Pages>,
}

/// The drive as a file. The kernel writes into it what the hub sends.
struct Pages {
    file: File,
    drive: Box<dyn Drive>,
    next: u32,
}

/// The kernel needs a moment after some of these steps.
fn put(path: impl AsRef<Path>, text: &str) -> io::Result<()> {
    let until = Instant::now() + Duration::from_secs(5);
    loop {
        match fs::write(&path, text) {
            Err(_) if Instant::now() < until => std::thread::sleep(Duration::from_millis(50)),
            Err(e) => return Err(io::Error::new(e.kind(), format!("{}: {e}", path.as_ref().display()))),
            Ok(()) => return Ok(()),
        }
    }
}

impl Cable {
    fn plug(radio: &Pretend, what: &Plugged, folder: &Path) -> io::Result<Cable> {
        let place = Path::new(RADIO);
        fs::create_dir_all(place.join("strings/0x409"))?;
        fs::create_dir_all(place.join("configs/c.1"))?;
        put(place.join("idVendor"), &format!("{:#06x}", what.maker))?;
        put(place.join("idProduct"), &format!("{:#06x}", what.kind))?;
        put(place.join("strings/0x409/product"), &what.name)?;
        put(place.join("strings/0x409/serialnumber"), what.serial.as_deref().unwrap_or_default())?;
        let part = |name: &str| -> io::Result<PathBuf> {
            let part = place.join("functions").join(name);
            fs::create_dir(&part)?;
            Ok(part)
        };
        let join = |part: &Path| {
            std::os::unix::fs::symlink(part, place.join("configs/c.1").join(part.file_name().unwrap_or_default()))
        };
        let (mut line, mut drive) = (None, None);
        if what.line.is_some() {
            let part = part("acm.line")?;
            join(&part)?;
            let number = fs::read_to_string(part.join("port_num"))?;
            let tty = usb::serial(Path::new(&format!("/dev/ttyGS{}", number.trim())), 115_200)?;
            line = Some((tty, radio.line(what)?));
        }
        if what.drive.is_some() {
            let mut disk = radio.drive(what)?;
            let image = folder.join("drive");
            fs::write(&image, disk.read(0, 65801)?)?;
            let part = part("mass_storage.drive")?;
            put(part.join("lun.0/removable"), "1")?;
            put(part.join("lun.0/file"), &image.to_string_lossy())?;
            join(&part)?;
            drive = Some(Pages { file: File::open(image)?, drive: disk, next: WRITE_AT });
        }
        put(place.join("UDC"), "usbip-vudc.0")?;
        // The radio's end can still send an answer to something that was asked
        // before it was unplugged. Then the hub's end hangs up at once.
        for _ in 0..5 {
            let (hub, radio) = UnixStream::pair()?;
            put(RADIO_END, &radio.as_raw_fd().to_string())?;
            put(Path::new(HUB_END).join("attach"), &format!("0 {} 65538 3", hub.as_raw_fd()))?;
            if Self::holds() {
                return Ok(Cable { turn: what.turn, line, drive });
            }
            println!("the pretend cable came loose, so it is plugged in again");
        }
        Err(io::Error::other("the pretend cable doesn't hold"))
    }

    /// Whether the hub has given the radio an address.
    fn holds() -> bool {
        let until = Instant::now() + Duration::from_secs(10);
        while Instant::now() < until {
            std::thread::sleep(Duration::from_millis(100));
            let ports = fs::read_to_string(Path::new(HUB_END).join("status")).unwrap_or_default();
            let first = ports.lines().find(|l| l.starts_with("hs") && l.split_whitespace().nth(1) == Some("0000"));
            match first.and_then(|l| l.split_whitespace().nth(2)) {
                Some("006") => return true,
                Some("004") => return false,
                _ => {}
            }
        }
        false
    }

    /// Carries what there is to carry. Whatever fails here, the radio is about
    /// to become something else.
    fn work(&mut self) {
        let wait = Duration::from_millis(20);
        if let Some((tty, port)) = &mut self.line {
            let mut bytes = [0; 4096];
            let _ = serialport::SerialPort::set_timeout(tty, wait);
            if let Ok(n) = tty.read(&mut bytes)
                && n > 0
            {
                let _ = port.say(&bytes[..n]);
            }
            if let Ok(said) = port.hear(Duration::ZERO)
                && !said.is_empty()
            {
                let _ = serialport::SerialPort::set_timeout(tty, Duration::from_secs(2));
                let _ = tty.write_all(&said);
            }
        }
        if let Some(pages) = &mut self.drive
            && !pages.pour()
        {
            std::thread::sleep(wait);
        }
    }
}

impl Pages {
    /// Hands on the blocks that have arrived in one piece.
    fn pour(&mut self) -> bool {
        let mut bytes = vec![0; 256 * SECTOR];
        let Ok(n) = self.file.read_at(&mut bytes, u64::from(self.next) * SECTOR as u64) else { return false };
        let whole = |s: &&[u8; SECTOR]| s[..4] == *b"UF2\n" && s[508..] == [0x30, 0x6F, 0xB1, 0x0A];
        let many = bytes[..n].as_chunks::<SECTOR>().0.iter().take_while(whole).count();
        if many > 0 {
            let from = self.next;
            self.next += many as u32;
            let _ = self.drive.write(from, &bytes[..many * SECTOR]);
        }
        many > 0
    }
}

impl Drop for Cable {
    fn drop(&mut self) {
        let place = Path::new(RADIO);
        let _ = put(Path::new(HUB_END).join("detach"), "0");
        let _ = put(place.join("UDC"), "\n");
        // The kernel waits for the end of these before it lets go.
        (self.line, self.drive) = (None, None);
        for part in ["acm.line", "mass_storage.drive"] {
            let _ = fs::remove_file(place.join("configs/c.1").join(part));
            let _ = fs::remove_dir(place.join("functions").join(part));
        }
    }
}
