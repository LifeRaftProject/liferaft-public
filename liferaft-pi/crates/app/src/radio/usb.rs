//! USB on a real device: what is plugged in, the serial lines and the drives.
//! Everything comes from the files of the kernel in `/sys` and `/dev`.

use super::hardware::{Drive, Enter, Hardware, Loader, Plugged, Port, by_radio_maker};
use super::loader;
use liferaft_core::radios::{Sockets, Trouble};
use liferaft_core::uf2::{SECTOR, Sectors};
use rustix::fs::{Mode, OFlags};
use serialport::{SerialPort, TTYPort};
use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{self, ErrorKind, Read, Write};
use std::os::unix::fs::FileExt;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Drives of radios are pretend ones, and small. Memory sticks and cards have
/// many more sectors than this, and are never touched.
const LARGEST_DRIVE: u64 = 300_000;

pub struct Usb {
    devices: PathBuf,
    names: PathBuf,
    /// For pieces of memory on their way.
    scratch: PathBuf,
    /// The speed that works for the loader of an ESP32, for each socket.
    speeds: Mutex<BTreeMap<String, usize>>,
}

impl Usb {
    pub fn new(scratch: &Path) -> Usb {
        Usb {
            devices: "/sys/bus/usb/devices".into(),
            names: "/dev".into(),
            scratch: scratch.into(),
            speeds: Mutex::default(),
        }
    }

    fn read(&self, path: &Path) -> Option<Plugged> {
        let at = path.file_name()?.to_str()?;
        // Sockets on the board itself, and parts of a device.
        if at.starts_with("usb") || at.contains(':') {
            return None;
        }
        let text = |name: &str| fs::read_to_string(path.join(name)).ok().map(|t| t.trim().to_string());
        let hex = |name: &str| u16::from_str_radix(&text(name)?, 16).ok();
        let parts: Vec<PathBuf> = inside(path).filter(|p| name(p).starts_with(&format!("{at}:"))).collect();
        let lines = parts.iter().flat_map(|p| {
            // Either right there or one folder further down.
            let deeper = inside(p).filter(|p| name(p).starts_with("ttyUSB"));
            deeper.chain([p.clone()]).flat_map(|p| inside(&p.join("tty"))).map(|p| name(&p)).collect::<Vec<_>>()
        });
        let disks = parts.iter().flat_map(|p| {
            let hosts = inside(p).filter(|p| name(p).starts_with("host"));
            let targets = hosts.flat_map(|h| inside(&h)).filter(|p| name(p).starts_with("target"));
            targets.flat_map(|t| inside(&t)).flat_map(|d| inside(&d.join("block"))).collect::<Vec<_>>()
        });
        let small = |disk: &PathBuf| {
            let sectors = fs::read_to_string(disk.join("size")).ok().and_then(|t| t.trim().parse::<u64>().ok());
            sectors.is_some_and(|s| (1..=LARGEST_DRIVE).contains(&s))
        };
        let line = lines.min().map(|n| self.names.join(n));
        let drive = disks.filter(small).min().map(|d| self.names.join(name(&d)));
        if line.is_none() && drive.is_none() {
            return None;
        }
        Some(Plugged {
            at: at.into(),
            maker: hex("idVendor")?,
            kind: hex("idProduct")?,
            serial: text("serial").filter(|s| !s.is_empty()),
            name: words(path),
            line,
            drive,
            turn: text("devnum").and_then(|n| n.parse().ok()).unwrap_or(0),
        })
    }
}

/// What a device calls itself.
fn words(path: &Path) -> String {
    let text = |name: &str| fs::read_to_string(path.join(name)).unwrap_or_default().trim().to_string();
    let words = [text("manufacturer"), text("product")].into_iter().filter(|t| !t.is_empty()).collect::<Vec<_>>();
    words.join(" ").chars().filter(|c| !c.is_control()).take(80).collect()
}

fn name(path: &Path) -> String {
    path.file_name().unwrap_or_default().to_string_lossy().into_owned()
}

fn inside(folder: &Path) -> impl Iterator<Item = PathBuf> + use<> {
    fs::read_dir(folder).into_iter().flatten().flatten().map(|e| e.path())
}

/// The kernel shows a device a moment before its file may be opened.
fn patiently<T>(mut open: impl FnMut() -> io::Result<T>) -> io::Result<T> {
    let until = Instant::now() + Duration::from_secs(3);
    loop {
        match open() {
            Err(e)
                if matches!(e.kind(), ErrorKind::PermissionDenied | ErrorKind::NotFound) && Instant::now() < until =>
            {
                std::thread::sleep(Duration::from_millis(100));
            }
            other => return other,
        }
    }
}

pub fn serial(path: &Path, baud: u32) -> io::Result<TTYPort> {
    let path = path.to_str().ok_or(ErrorKind::InvalidInput)?;
    let open = || serialport::new(path, baud).timeout(Duration::from_secs(3)).open_native().map_err(io::Error::from);
    patiently(open)
}

/// Why a line didn't open, as the system itself says it. The library for lines
/// has the same words for a line that is gone and one that is in use.
fn reason(path: &Path, why: io::Error) -> io::Error {
    let flags = OFlags::RDWR | OFlags::NONBLOCK | OFlags::NOCTTY | OFlags::CLOEXEC;
    match rustix::fs::open(path, flags, Mode::empty()) {
        Err(e) => e.into(),
        // It is there, so somebody holds it with the other kind of lock.
        Ok(_) if why.kind() == ErrorKind::NotFound => ErrorKind::ResourceBusy.into(),
        Ok(_) => why,
    }
}

impl Hardware for Usb {
    fn plugged(&self) -> Vec<Plugged> {
        let mut all: Vec<_> = inside(&self.devices).filter_map(|p| self.read(&p)).collect();
        all.sort_by(|a, b| a.at.cmp(&b.at));
        all
    }

    fn sockets(&self) -> Sockets {
        let mut all = Sockets::default();
        // Fast devices use other wires of the same sockets.
        let mut fast = 0;
        let mut devices: Vec<_> = inside(&self.devices).collect();
        devices.sort();
        for path in devices {
            let at = name(&path);
            if at.contains(':') {
                continue;
            }
            let text = |name: &str| fs::read_to_string(path.join(name)).unwrap_or_default().trim().to_string();
            let board = at.starts_with("usb");
            if !board && text("bDeviceClass") != "09" {
                if self.read(&path).is_none() {
                    let name = words(&path);
                    let name = if name.is_empty() { "something without a name".into() } else { name };
                    let maker = u16::from_str_radix(&text("idVendor"), 16).unwrap_or(0);
                    // A keyboard says so in one of its parts.
                    let keys = inside(&path)
                        .any(|p| fs::read_to_string(p.join("bInterfaceClass")).is_ok_and(|class| class.trim() == "03"));
                    let list = if by_radio_maker(maker) && !keys { &mut all.lineless } else { &mut all.others };
                    list.push(name);
                }
                fast += usize::from(!at.contains('.') && text("speed").parse::<f32>().is_ok_and(|s| s >= 5000.0));
                continue;
            }
            // `1-1:1.0/1-1-port3`, and for the board's own chip `1-0:1.0/usb1-port1`.
            let parts = inside(&path).filter(|p| name(p).ends_with(":1.0"));
            for port in parts.flat_map(|p| inside(&p)).filter(|p| name(p).starts_with(&format!("{at}-port"))) {
                let text = |name: &str| fs::read_to_string(port.join(name)).unwrap_or_default().trim().to_string();
                all.overloads += text("over_current_count").parse::<usize>().unwrap_or(0);
                match text("state").as_str() {
                    // Behind the board's own chip is the hub with the sockets.
                    "not attached" => all.empty += usize::from(!board),
                    "" | "configured" | "suspended" => {}
                    _ => all.stuck += 1,
                }
            }
        }
        all.empty = all.empty.saturating_sub(fast);
        all
    }

    fn line(&self, what: &Plugged) -> io::Result<Box<dyn Port>> {
        let path = what.line.as_ref().ok_or(ErrorKind::NotFound)?;
        Ok(Box::new(Serial(serial(path, liferaft_core::mesh::BAUD).map_err(|why| reason(path, why))?)))
    }

    fn touch(&self, what: &Plugged) -> io::Result<()> {
        let mut port = serial(what.line.as_ref().ok_or(ErrorKind::NotFound)?, 1200)?;
        // The radio may be gone before this arrives. That is the point.
        let _ = port.write_data_terminal_ready(false);
        std::thread::sleep(Duration::from_millis(100));
        Ok(())
    }

    fn drive(&self, what: &Plugged) -> io::Result<Box<dyn Drive>> {
        let path = what.drive.as_ref().ok_or(ErrorKind::NotFound)?;
        Ok(Box::new(patiently(|| Disk::open(path))?))
    }

    fn loader(&self, what: &Plugged, enter: Enter) -> Result<Box<dyn Loader>, Trouble> {
        let speeds = || self.speeds.lock().unwrap_or_else(|e| e.into_inner());
        let mut speed = speeds().get(&what.at).copied().unwrap_or(0);
        let loader = loader::open(what, enter, &self.scratch, &mut speed);
        speeds().insert(what.at.clone(), speed);
        loader
    }
}

struct Serial(TTYPort);

impl Port for Serial {
    fn hear(&mut self, wait: Duration) -> io::Result<Vec<u8>> {
        self.0.set_timeout(wait)?;
        let mut bytes = vec![0; 4096];
        match self.0.read(&mut bytes) {
            // Pulled out.
            Ok(0) => Err(ErrorKind::UnexpectedEof.into()),
            Ok(n) => {
                bytes.truncate(n);
                Ok(bytes)
            }
            Err(e) if matches!(e.kind(), ErrorKind::TimedOut | ErrorKind::Interrupted) => Ok(vec![]),
            Err(e) => Err(e),
        }
    }

    fn say(&mut self, bytes: &[u8]) -> io::Result<()> {
        self.0.set_timeout(Duration::from_secs(3))?;
        self.0.write_all(bytes)?;
        self.0.flush()
    }
}

/// Reads and writes past the memory that the kernel keeps for disks. What a
/// radio shows changes by itself, and nothing old may be sent to it.
struct Disk(File);

/// Such disks need memory that starts at a round number.
const ROUND: usize = 4096;

impl Disk {
    fn open(path: &Path) -> io::Result<Disk> {
        // EXCL refuses if anything uses the drive already.
        let flags = OFlags::RDWR | OFlags::DIRECT | OFlags::EXCL | OFlags::CLOEXEC;
        Ok(Disk(File::from(rustix::fs::open(path, flags, Mode::empty())?)))
    }
}

/// Memory for `bytes`, and where in it they start.
fn round(bytes: usize) -> (Vec<u8>, usize) {
    let memory = vec![0u8; bytes + ROUND];
    let start = memory.as_ptr().align_offset(ROUND);
    (memory, start)
}

impl Sectors for Disk {
    fn read(&mut self, first: u32, many: u32) -> io::Result<Vec<u8>> {
        let bytes = many as usize * SECTOR;
        let (mut memory, start) = round(bytes);
        self.0.read_exact_at(&mut memory[start..start + bytes], u64::from(first) * SECTOR as u64)?;
        Ok(memory[start..start + bytes].to_vec())
    }
}

impl Drive for Disk {
    fn write(&mut self, first: u32, bytes: &[u8]) -> io::Result<()> {
        let (mut memory, start) = round(bytes.len());
        memory[start..start + bytes.len()].copy_from_slice(bytes);
        self.0.write_all_at(&memory[start..start + bytes.len()], u64::from(first) * SECTOR as u64)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put(root: &Path, path: &str, text: &str) {
        let path = root.join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, format!("{text}\n")).unwrap();
    }

    fn device(root: &Path, at: &str, maker: &str, kind: &str, product: &str) {
        for (file, text) in
            [("idVendor", maker), ("idProduct", kind), ("product", product), ("devnum", "7"), ("serial", "ABC")]
        {
            put(root, &format!("{at}/{file}"), text);
        }
    }

    #[test]
    fn radios_are_found_in_the_files_of_the_kernel() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        put(root, "usb1/idVendor", "1d6b");
        // An ESP32 with USB of its own, one behind a serial chip, and a radio
        // that shows its drive.
        device(root, "1-1.1", "303a", "1001", "USB JTAG/serial debug unit");
        put(root, "1-1.1/1-1.1:1.0/tty/ttyACM1/dev", "166:1");
        device(root, "1-1.2", "10c4", "ea60", "CP2102 USB to UART Bridge Controller");
        put(root, "1-1.2/1-1.2:1.0/ttyUSB0/tty/ttyUSB0/dev", "188:0");
        device(root, "1-1.3", "239a", "0029", "Feather");
        put(root, "1-1.3/1-1.3:1.0/tty/ttyACM0/dev", "166:0");
        put(root, "1-1.3/1-1.3:1.2/host0/target0:0:0/0:0:0:0/block/sda/size", "65801");
        // A memory stick and a keyboard are none of our business.
        device(root, "1-1.4", "0781", "5567", "Cruzer");
        put(root, "1-1.4/1-1.4:1.0/host1/target1:0:0/1:0:0:0/block/sdb/size", "31266816");
        device(root, "1-1", "2109", "3431", "USB2.0 Hub");

        let usb = Usb { devices: root.into(), names: "/dev".into(), scratch: root.into(), speeds: Mutex::default() };
        let all = usb.plugged();
        let short: Vec<_> = all
            .iter()
            .map(|p| {
                let file =
                    |p: &Option<PathBuf>| p.as_ref().map(|p| p.to_str().unwrap().to_string()).unwrap_or_default();
                (p.at.as_str(), file(&p.line), file(&p.drive))
            })
            .collect();
        assert_eq!(
            short,
            [
                ("1-1.1", "/dev/ttyACM1".into(), String::new()),
                ("1-1.2", "/dev/ttyUSB0".into(), String::new()),
                ("1-1.3", "/dev/ttyACM0".into(), "/dev/sda".into()),
            ]
        );
        assert!(all[0].built_in() && !all[0].bridge() && all[1].bridge());
        assert!(all.iter().all(Plugged::likely));
        assert_eq!((all[0].maker, all[0].turn, all[0].serial.as_deref()), (0x303A, 7, Some("ABC")));
    }

    /// As on the real Pi of December 24, whose radio had a cable without data.
    #[test]
    fn empty_sockets_are_told_from_silent_radios() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let port = |at: &str, state: &str, many: &str| {
            put(root, &format!("{at}/state"), state);
            put(root, &format!("{at}/over_current_count"), many);
        };
        put(root, "usb1/bDeviceClass", "09");
        port("usb1/1-0:1.0/usb1-port1", "configured", "0");
        put(root, "usb2/bDeviceClass", "09");
        for n in 1..=4 {
            port(&format!("usb2/2-0:1.0/usb2-port{n}"), "not attached", "0");
            port(&format!("1-1/1-1:1.0/1-1-port{n}"), if n == 1 { "configured" } else { "not attached" }, "0");
        }
        device(root, "1-1", "2109", "3431", "USB2.0 Hub");
        put(root, "1-1/bDeviceClass", "09");
        device(root, "1-1.1", "045e", "0800", "Nano Transceiver v2.0");
        put(root, "1-1.1/manufacturer", "Microsoft");
        put(root, "1-1.1/speed", "12");
        let usb = Usb { devices: root.into(), names: "/dev".into(), scratch: root.into(), speeds: Mutex::default() };
        assert_eq!(usb.plugged(), []);
        let keyboard = vec!["Microsoft Nano Transceiver v2.0".to_string()];
        assert_eq!(usb.sockets(), Sockets { empty: 3, others: keyboard.clone(), ..Sockets::default() });

        // Something with a bad cable, and one that took too much power.
        port("1-1/1-1:1.0/1-1-port2", "default", "0");
        port("1-1/1-1:1.0/1-1-port3", "not attached", "2");
        let bad = Sockets { empty: 2, stuck: 1, overloads: 2, others: keyboard.clone(), lineless: vec![] };
        assert_eq!(usb.sockets(), bad);

        // A radio isn't among the others, and a fast drive sits in a socket that looks empty for slow ones.
        port("1-1/1-1:1.0/1-1-port2", "configured", "0");
        device(root, "1-1.2", "303a", "1001", "USB JTAG/serial debug unit");
        put(root, "1-1.2/1-1.2:1.0/tty/ttyACM0/dev", "166:0");
        device(root, "2-1", "0781", "5588", "Extreme");
        put(root, "2-1/speed", "5000");
        port("usb2/2-0:1.0/usb2-port1", "configured", "0");
        let sockets = usb.sockets();
        assert_eq!((usb.plugged().len(), sockets.empty, sockets.stuck), (1, 1, 0));
        assert_eq!(sockets.others, [&keyboard[0], "Extreme"]);

        // A chip as in a radio, and no line. A keyboard may have the same one.
        device(root, "1-1.3", "239a", "8029", "Feather nRF52840");
        put(root, "1-1.3/1-1.3:1.0/bInterfaceClass", "ff");
        assert_eq!(usb.sockets().lineless, ["Feather nRF52840"]);
        put(root, "1-1.3/1-1.3:1.1/bInterfaceClass", "03\n");
        let sockets = usb.sockets();
        assert_eq!((sockets.lineless.len(), sockets.others.len()), (0, 3));
    }

    /// The library for lines says the same about a line that is gone and one
    /// that somebody else has.
    #[test]
    fn a_line_that_does_not_open_says_why() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let line = dir.path().join("ttyUSB0");
        let said = |kind: ErrorKind| reason(&line, kind.into()).kind();
        assert_eq!(said(ErrorKind::NotFound), ErrorKind::NotFound, "it isn't there");
        fs::write(&line, "").unwrap();
        assert_eq!(said(ErrorKind::NotFound), ErrorKind::ResourceBusy, "it is there, and somebody has it");
        assert_eq!(said(ErrorKind::InvalidInput), ErrorKind::InvalidInput, "for a reason of its own");
        fs::set_permissions(&line, fs::Permissions::from_mode(0o0)).unwrap();
        // Root may open everything.
        if fs::File::open(&line).is_err() {
            assert_eq!(said(ErrorKind::Other), ErrorKind::PermissionDenied);
        }
    }

    #[test]
    fn a_line_carries_bytes_both_ways() {
        let (mut far, near) = TTYPort::pair().unwrap();
        let mut near = Serial(near);
        assert_eq!(near.hear(Duration::from_millis(20)).unwrap(), b"", "silence is no fault");
        far.write_all(b"\x94\xC3\x00\x01\x0A").unwrap();
        assert_eq!(near.hear(Duration::from_secs(2)).unwrap(), b"\x94\xC3\x00\x01\x0A");
        near.say(b"\r\n\x03").unwrap();
        let mut got = [0; 3];
        far.read_exact(&mut got).unwrap();
        assert_eq!(&got, b"\r\n\x03", "nothing is changed on the way");
        drop(far);
        assert!(near.hear(Duration::from_secs(2)).is_err(), "pulled out");
    }

    #[test]
    fn disks_are_read_and_written_in_sectors() {
        let dir = tempfile::tempdir_in(std::env::var_os("CARGO_TARGET_DIR").unwrap_or("/var/tmp".into())).unwrap();
        let path = dir.path().join("disk");
        fs::write(&path, [vec![1; SECTOR], vec![2; SECTOR * 9]].concat()).unwrap();
        let mut disk = Disk::open(&path).unwrap();
        assert_eq!(disk.read(1, 2).unwrap(), vec![2; SECTOR * 2]);
        disk.write(2, &[7; SECTOR]).unwrap();
        assert_eq!(
            disk.read(0, 4).unwrap(),
            [vec![1; SECTOR], vec![2; SECTOR], vec![7; SECTOR], vec![2; SECTOR]].concat()
        );
        assert!(disk.read(9, 5).is_err(), "behind the end");
    }
}
