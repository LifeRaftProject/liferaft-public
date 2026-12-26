//! The real device: a Raspberry Pi with NetworkManager, nftables and dnsmasq.
//!
//! Settings are the ones that version 1 used, because they are known to work
//! on this Pi. Everything is done with the system's own programs, each with a
//! time limit, and nothing here is ever built from text that a guest sent.

use crate::parts::DRIVE;
use crate::{facts, web};
use liferaft_core::control::{Device, Power, Timekeeper};
use liferaft_core::health::{Battery, Health, Supply};
use liferaft_core::lang::Lang;
use liferaft_core::net::{AccessPoint, Adapter, Crowd, Fault, Iface, Plan, Security, System, Zone};
use liferaft_core::spare::{Drive, View};
use liferaft_core::{label, logbook, rescue};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::{Read, Write};
use std::os::unix::fs::{FileExt, OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};

const PROFILES: &str = "/run/NetworkManager/system-connections";

pub struct Pi {
    /// For files that are gone after a restart.
    run: PathBuf,
    /// The part of the card that holds the library.
    data: PathBuf,
    /// The programs that hand out addresses.
    dhcp: BTreeMap<Zone, (Iface, Child)>,
    /// Which chips can run a network. This never changes.
    hotspot: BTreeMap<String, bool>,
    /// Phones in each network at the last look.
    phones: BTreeMap<Zone, u32>,
    /// Radios that have counted their phones before.
    counts: BTreeSet<String>,
    /// Somebody else reads the USB drive, because a broken one can hang.
    reading: Option<Receiver<Option<Vec<u8>>>>,
}

/// Runs a program and returns what it wrote. A program that hangs is stopped.
pub fn run(program: &str, args: &[&str], limit: u64) -> Result<String, Fault> {
    let failed = |why: String| Fault(format!("{program} {}: {why}", args.first().unwrap_or(&"")));
    let mut child = Command::new(program)
        .args(args)
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| failed(e.to_string()))?;
    fn collect(from: Option<impl Read + Send + 'static>) -> std::thread::JoinHandle<String> {
        std::thread::spawn(move || {
            let mut text = Vec::new();
            let _ = from.map(|f| f.take(1 << 20).read_to_end(&mut text));
            String::from_utf8_lossy(&text).into_owned()
        })
    }
    let (out, err) = (collect(child.stdout.take()), collect(child.stderr.take()));
    let deadline = Instant::now() + Duration::from_secs(limit);
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(10)),
            _ => {
                let _ = child.kill();
                // One that waits for a broken driver doesn't even end now.
                std::thread::spawn(move || child.wait());
                return Err(failed("it took too long".into()));
            }
        }
    };
    let (out, err) = (out.join().unwrap_or_default(), err.join().unwrap_or_default());
    if status.success() { Ok(out) } else { Err(failed(err.lines().next().unwrap_or("it failed").to_string())) }
}

pub fn read(path: impl AsRef<Path>) -> Option<String> {
    fs::read_to_string(path).ok().map(|t| t.trim().to_string())
}

pub fn names(dir: &str) -> Vec<String> {
    let entries = fs::read_dir(dir).into_iter().flatten().flatten();
    let mut names: Vec<String> = entries.filter_map(|e| e.file_name().into_string().ok()).collect();
    names.sort();
    names
}

/// A file that only this program can read, for keys.
fn write_private(path: &Path, text: &str) -> Result<(), Fault> {
    let failed = |e: std::io::Error| Fault(format!("{}: {e}", path.display()));
    let _ = fs::remove_file(path);
    let mut file = fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(path).map_err(failed)?;
    file.write_all(text.as_bytes()).map_err(failed)
}

/// Whether `iw dev NAME info` describes a network that is on the air.
fn on_air(info: &str, zone: Zone) -> bool {
    let mut lines = info.lines().map(str::trim);
    lines.clone().any(|l| l == "type AP") && lines.any(|l| l.strip_prefix("ssid ") == Some(zone.ssid()))
}

/// Finds the connection of a device in `nmcli -t -f DEVICE,CONNECTION device`.
fn connection<'a>(list: &'a str, iface: &str) -> Option<&'a str> {
    list.lines().filter_map(|l| l.split_once(':')).find(|(d, _)| *d == iface).map(|(_, c)| c)
}

impl Pi {
    pub fn new(run_folder: &Path, data: &Path) -> Pi {
        // A clock chip knows the time from before the power cut.
        if let Some(chip) = chip_time()
            && (chip - now()).abs() > 2
        {
            let _ = set_clock(chip);
        }
        Pi {
            run: run_folder.into(),
            data: data.into(),
            dhcp: BTreeMap::new(),
            hotspot: BTreeMap::new(),
            phones: BTreeMap::new(),
            counts: BTreeSet::new(),
            reading: None,
        }
    }

    fn can_run_a_network(&mut self, phy: &str) -> bool {
        if let Some(known) = self.hotspot.get(phy) {
            return *known;
        }
        let Ok(info) = run("iw", &["phy", phy, "info"], 10) else { return false };
        let able = info.lines().any(|l| l.trim() == "* AP");
        self.hotspot.insert(phy.into(), able);
        able
    }

    /// Counts the phones in a network. That question goes all the way to the
    /// chip, so a chip whose own program hangs gives itself away here, while
    /// the system still says that the network is on.
    fn answers(&mut self, zone: Zone, iface: &str) -> bool {
        for wait in [0, 1, 2] {
            std::thread::sleep(Duration::from_secs(wait));
            if let Ok(list) = run("iw", &["dev", iface, "station", "dump"], 5) {
                let phones = list.lines().filter(|l| l.starts_with("Station ")).count();
                self.phones.insert(zone, phones as u32);
                self.counts.insert(iface.into());
                return true;
            }
        }
        self.phones.remove(&zone);
        // One that never could tell isn't broken.
        !self.counts.contains(iface)
    }

    fn stop_dhcp(&mut self, zone: Zone) {
        if let Some((_, mut child)) = self.dhcp.remove(&zone) {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    fn start(&mut self, ap: &AccessPoint) -> Result<(), Fault> {
        // After a radio has vanished, this one still holds the address that the
        // next one needs.
        self.stop_dhcp(ap.zone);
        let (name, iface) = (ap.zone.connection(), ap.iface.to_string());
        let subnet = format!("{}/24", Zone::address(ap.zone)).replace(".1/24", ".0/24");
        let routes = run("ip", &["-4", "route", "show", &subnet], 5)?;
        if routes.lines().any(|l| !l.contains(&format!("dev {iface}"))) {
            return Err(Fault(format!(
                "Another network already uses the addresses {subnet}. Unplug that cable first."
            )));
        }
        fs::create_dir_all(PROFILES).map_err(|e| Fault(e.to_string()))?;
        let profile = format!("{PROFILES}/{name}.nmconnection");
        write_private(Path::new(&profile), &ap.keyfile(&uuid()))?;
        run("nmcli", &["connection", "load", &profile], 10)?;
        // Make sure that the settings are what was asked for before anything
        // goes on the air.
        let kept = |field: &str| run("nmcli", &["-g", field, "connection", "show", name], 10);
        if !kept("802-11-wireless.ap-isolation")?.starts_with('1') {
            return Err(Fault("This system can't keep phones apart from each other.".into()));
        }
        let key = kept("802-11-wireless-security.key-mgmt")?;
        if key.trim() != if ap.security == Security::Open { "" } else { "wpa-psk" } {
            return Err(Fault("The Wi-Fi security isn't what was chosen.".into()));
        }
        let _ = run("nmcli", &["radio", "wifi", "on"], 10);
        run("nmcli", &["--wait", "45", "connection", "up", name, "ifname", &iface], 50)?;
        let conf = self.run.join(format!("{name}.conf"));
        write_private(&conf, &ap.dnsmasq())?;
        let child = Command::new("dnsmasq")
            .arg("--keep-in-foreground")
            .arg(format!("--conf-file={}", conf.display()))
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .spawn()
            .map_err(|e| Fault(format!("dnsmasq: {e}")))?;
        self.dhcp.insert(ap.zone, (ap.iface.clone(), child));
        // It checks its settings and takes its ports before it goes on.
        std::thread::sleep(Duration::from_millis(400));
        if self.running(ap.zone) { Ok(()) } else { Err(Fault("The Wi-Fi started but isn't working.".into())) }
    }
}

fn uuid() -> String {
    let h = liferaft_core::hex(&liferaft_core::random::<16>());
    format!("{}-{}-4{}-a{}-{}", &h[..8], &h[8..12], &h[13..16], &h[17..20], &h[20..])
}

impl System for Pi {
    fn adapters(&mut self) -> Result<Vec<Adapter>, Fault> {
        let list = run("nmcli", &["-t", "-f", "DEVICE,CONNECTION", "device"], 20)?;
        let mut found = Vec::new();
        for name in names("/sys/class/net") {
            let Ok(phy) = fs::canonicalize(format!("/sys/class/net/{name}/phy80211")) else { continue };
            let (Some(iface), Some(phy)) = (Iface::new(&name), phy.file_name().and_then(|p| p.to_str())) else {
                continue;
            };
            let ours = [Zone::Owner, Zone::Guest].map(Zone::connection);
            let free = connection(&list, &name).is_none_or(|c| c.is_empty() || c == "--" || ours.contains(&c));
            found.push(Adapter { iface, phy: phy.into(), hotspot: self.can_run_a_network(phy), free });
        }
        Ok(found)
    }

    fn firewall(&mut self, plan: &Plan) -> Result<(), Fault> {
        let path = self.run.join("firewall.nft");
        write_private(&path, &plan.firewall())?;
        run("nft", &["-f", &path.to_string_lossy()], 10).map(drop)
    }

    fn up(&mut self, ap: &AccessPoint) -> Result<(), Fault> {
        let result = self.start(ap);
        if let Err(why) = &result {
            eprintln!("{} did not start: {}", ap.zone.ssid(), why.0);
            let _ = self.down(ap.zone);
        }
        result
    }

    fn down(&mut self, zone: Zone) -> Result<(), Fault> {
        self.stop_dhcp(zone);
        let name = zone.connection();
        // Fails when it wasn't there, which is just as good.
        let _ = run("nmcli", &["--wait", "10", "connection", "delete", name], 15);
        let _ = fs::remove_file(format!("{PROFILES}/{name}.nmconnection"));
        // The radio itself goes quiet a moment later.
        let deadline = Instant::now() + Duration::from_secs(10);
        while run("iw", &["dev"], 5)?.lines().any(|l| l.trim().strip_prefix("ssid ") == Some(zone.ssid())) {
            if Instant::now() > deadline {
                return Err(Fault(format!("The network {} could not be switched off.", zone.ssid())));
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        Ok(())
    }

    fn running(&mut self, zone: Zone) -> bool {
        let Some((iface, child)) = self.dhcp.get_mut(&zone) else { return false };
        let alive = matches!(child.try_wait(), Ok(None));
        let iface = iface.to_string();
        alive
            && run("iw", &["dev", &iface, "info"], 5).is_ok_and(|info| on_air(&info, zone))
            && self.answers(zone, &iface)
    }

    /// The system says "up" for a network that phones can join, and for nothing
    /// less.
    fn steady(&mut self, zone: Zone) -> bool {
        let Some((iface, child)) = self.dhcp.get_mut(&zone) else { return false };
        let state = read(format!("/sys/class/net/{iface}/operstate"));
        matches!(child.try_wait(), Ok(None)) && state.is_some_and(|s| s == "up")
    }

    fn crowd(&mut self, zone: Zone) -> Option<Crowd> {
        let (iface, _) = self.dhcp.get(&zone)?;
        let driver = fs::read_link(format!("/sys/class/net/{iface}/device/driver"));
        // The Pi's own chip, with the program that the card image has for it.
        let most = driver.is_ok_and(|d| d.ends_with("brcmfmac")).then_some(19);
        Some(Crowd { now: *self.phones.get(&zone)?, most })
    }

    /// Another service does it, because this one may not touch the drivers.
    fn revive(&mut self) -> Result<(), Fault> {
        // Chips can come back under each other's names.
        self.hotspot.clear();
        run("systemctl", &["--no-block", "start", "liferaft-wifi.service"], 10).map(drop)
    }
}

impl Drop for Pi {
    fn drop(&mut self) {
        self.stop_dhcp(Zone::Guest);
        self.stop_dhcp(Zone::Owner);
    }
}

pub fn now() -> i64 {
    jiff::Timestamp::now().as_second()
}

/// What the clock chip says. The chip knows when its battery ran out, and then
/// this is `None`.
fn chip_time() -> Option<i64> {
    read("/sys/class/rtc/rtc0/since_epoch")?.parse().ok()
}

fn set_clock(seconds: i64) -> Result<(), Fault> {
    let time = rustix::time::Timespec { tv_sec: seconds, tv_nsec: 0 };
    rustix::time::clock_settime(rustix::time::ClockId::Realtime, time).map_err(|e| Fault(format!("clock: {e}")))
}

/// Everything about the device that can be measured without changing it.
pub fn measure(data: &Path) -> Health {
    let heat = read("/sys/class/thermal/thermal_zone0/temp").and_then(|t| t.parse::<f64>().ok()).map(|t| t / 1000.0);
    let bits = read("/sys/devices/platform/soc/soc:firmware/get_throttled").or_else(|| {
        run("vcgencmd", &["get_throttled"], 3).ok().and_then(|t| Some(t.trim().rsplit_once("0x")?.1.to_string()))
    });
    let supply = bits.and_then(|t| u32::from_str_radix(t.trim_start_matches("0x"), 16).ok()).map(Supply::from_bits);
    let storage = rustix::fs::statvfs(data).ok().map(|s| (s.f_bavail * s.f_frsize, s.f_blocks * s.f_frsize));
    let faults = names("/sys/fs/ext4").into_iter().filter_map(|d| read(format!("/sys/fs/ext4/{d}/errors_count")));
    let card_faults = faults.filter_map(|n| n.parse::<u64>().ok()).reduce(|a, b| a + b);
    Health { heat, supply, battery: battery("/sys/class/power_supply"), storage, card_faults, stopped: vec![] }
}

/// The other parts, by the name of their service and in words.
pub const PARTS: [(&str, &str); 4] = [
    ("liferaft-guest", "The guest page"),
    ("liferaft-owner", "The dashboard"),
    ("liferaft-radio", "The part for LoRa radios"),
    ("liferaft-screen", "The text screen"),
];

/// This program itself.
const ITSELF: (&str, &str) = ("liferaft-control", "The part for Wi-Fi and power");

/// One property of each part.
fn property<'a>(name: &'a str, of: impl Iterator<Item = &'a str>) -> Vec<String> {
    // It fails when one of them isn't running, but still answers.
    let args: Vec<&str> = ["show", "-p", name, "--value"].into_iter().chain(of).collect();
    let said = run("systemctl", &args, 10).unwrap_or_default();
    said.lines().filter(|l| !l.is_empty()).map(str::to_string).collect()
}

fn stopped() -> Vec<String> {
    let states = property("ActiveState", PARTS.iter().map(|p| p.0));
    PARTS.iter().zip(states).filter(|(_, state)| *state != "active").map(|(part, _)| part.1.to_string()).collect()
}

/// The parts without a single running program. The system keeps count of that
/// by itself, so this takes no work.
fn gone(services: &Path) -> Vec<String> {
    let there = |unit: &str| {
        let events = read(services.join(format!("{unit}.service/cgroup.events"))).unwrap_or_default();
        events.lines().any(|l| l == "populated 1")
    };
    PARTS.iter().filter(|(unit, _)| !there(unit)).map(|part| part.1.to_string()).collect()
}

fn battery(folder: &str) -> Option<Battery> {
    names(folder).into_iter().find_map(|name| {
        let value = |file: &str| read(format!("{folder}/{name}/{file}"));
        // A wireless keyboard has a battery too, but it isn't this one.
        if value("type")? != "Battery" || value("scope").is_some_and(|s| s == "Device") {
            return None;
        }
        let charging = matches!(value("status")?.as_str(), "Charging" | "Full" | "Not charging");
        Some(Battery { percent: value("capacity")?.parse::<u8>().ok()?.min(100), charging })
    })
}

impl Device for Pi {
    fn health(&mut self, closely: bool) -> Health {
        let stopped = if closely { stopped() } else { gone(Path::new("/sys/fs/cgroup/system.slice")) };
        Health { stopped, ..measure(&self.data) }
    }

    fn time(&mut self) -> i64 {
        now()
    }

    fn timekeeper(&mut self) -> Timekeeper {
        Timekeeper { chip: chip_time(), internet: Path::new("/run/systemd/timesync/synchronized").exists() }
    }

    fn set_time(&mut self, seconds: i64) -> Result<(), Fault> {
        set_clock(seconds)
    }

    fn keep_time(&mut self) {
        if Path::new("/dev/rtc0").exists()
            && let Err(e) = run("busybox", &["hwclock", "--systohc", "--utc"], 10)
        {
            eprintln!("the clock chip: {e}");
        }
    }

    /// Slows the processor down and turns the lights off. The screen goes dark
    /// by itself after ten minutes, with or without this.
    fn save_power(&mut self, on: bool) -> Result<(), Fault> {
        let governor = if on { "powersave" } else { "ondemand" };
        for policy in names("/sys/devices/system/cpu/cpufreq") {
            let _ = fs::write(format!("/sys/devices/system/cpu/cpufreq/{policy}/scaling_governor"), governor);
        }
        // A screen that nobody has touched goes dark after 1 minute instead of 10.
        let _ = fs::write("/dev/tty1", if on { "\x1b[9;1]" } else { "\x1b[9;10]" });
        for (light, usual) in [("ACT", "mmc0"), ("PWR", "default-on")] {
            let _ = fs::write(format!("/sys/class/leds/{light}/trigger"), if on { "none" } else { usual });
            if on {
                let _ = fs::write(format!("/sys/class/leds/{light}/brightness"), "0");
            }
        }
        Ok(())
    }

    fn power(&mut self, to: Power) -> Result<(), Fault> {
        let what = if to == Power::Restart { "reboot" } else { "poweroff" };
        run("systemctl", &["--no-block", what], 10).map(drop)
    }

    fn maintenance(&mut self, keys: &[String]) -> Result<(), Fault> {
        let unit = "liferaft-maintenance.service";
        // Who the door is for was decided when the system was built.
        let name = read("/etc/ssh/authorized_name").ok_or(Fault("this system has no maintenance door".into()))?;
        let path = Path::new("/run/liferaft-maintenance").join(name);
        if keys.is_empty() {
            let _ = fs::remove_file(&path);
            return run("systemctl", &["stop", unit], 30).map(drop);
        }
        let failed = |e: std::io::Error| Fault(e.to_string());
        fs::write(&path, keys.join("\n") + "\n").map_err(failed)?;
        fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).map_err(failed)?;
        run("systemctl", &["--no-block", "start", unit], 30)?;
        // "Open" on the dashboard means open. While the hub is starting this
        // may have to wait for its turn, so it isn't waited for any longer.
        let until = Instant::now() + Duration::from_secs(5);
        while run("systemctl", &["is-active", unit], 5).is_err() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(200));
        }
        Ok(())
    }

    fn doorstep(&mut self) -> Vec<String> {
        let name = read("/etc/ssh/authorized_name").unwrap_or_default();
        let list = run("ip", &["-4", "-o", "address", "show", "up"], 5).unwrap_or_default();
        cables(&list).iter().map(|address| format!("{name}@{address}")).collect()
    }

    fn spares(&mut self) -> View {
        crate::spare::view(&self.data)
    }

    fn make_spare(&mut self, drive: &Drive) -> Result<(), Fault> {
        crate::spare::begin(drive)
    }

    fn stop_spare(&mut self) -> Result<(), Fault> {
        crate::spare::stop()
    }

    fn falls(&mut self) -> Vec<(String, u32)> {
        let parts = || PARTS.iter().chain([&ITSELF]);
        let counts = property("NRestarts", parts().map(|p| p.0));
        parts().zip(counts).filter_map(|(part, n)| Some((part.1.to_string(), n.parse().ok()?))).collect()
    }

    fn last_words(&mut self, part: &str) -> String {
        let unit = PARTS.iter().chain([&ITSELF]).find(|p| p.1 == part);
        unit.map(|p| facts::last_words(p.0)).unwrap_or_default()
    }

    fn facts(&mut self) -> String {
        let label = boot_part().and_then(|part| read_label(&part)).filter(label::complains);
        facts::collect(&self.data, label.as_ref().map(|l| &l.1[..]))
    }

    fn label(&mut self) -> Option<label::State> {
        read_label(&boot_part()?).map(|l| l.0)
    }

    fn write_label(&mut self, state: label::State, words: &str, sure: bool) -> Result<(), Fault> {
        let gone = || Fault("it isn't where it was".into());
        let part = boot_part().ok_or_else(gone)?;
        let old = read_label(&part).ok_or_else(gone)?;
        // This part has no texts, so it only takes the clock from the setup.
        web::settle_by(&self.data.join("share"));
        let now = web::local(jiff::Timestamp::now());
        let clock = if sure { "" } else { ", by the hub's own clock, which nobody has checked" };
        let when = format!("{}, {}{clock}", web::day(now.date(), Lang::En), web::clock(now.time(), Lang::En));
        let words = format!("{}\n\n{words}", when.replace('\u{a0}', " "));
        let facts = || logbook::without_names(&facts::collect(&self.data, None));
        write_label(&part, state, &label::next(state, &words, &old, facts)).map_err(|e| Fault(e.to_string()))
    }

    fn stick(&mut self, name: &str) -> Option<Vec<u8>> {
        if self.reading.is_none() {
            if !mounted(&read("/proc/self/mounts")?, DRIVE) {
                return None;
            }
            let path = Path::new(DRIVE).join(name);
            let (send, file) = mpsc::channel();
            std::thread::spawn(move || send.send(small_file(&path)));
            self.reading = Some(file);
        }
        let file = self.reading.as_ref()?.recv_timeout(Duration::from_secs(2));
        if file != Err(RecvTimeoutError::Timeout) {
            self.reading = None;
        }
        file.ok().flatten()
    }
}

/// Whether something is opened at a folder, out of `/proc/self/mounts`.
fn mounted(list: &str, folder: &str) -> bool {
    list.lines().any(|l| l.split(' ').nth(1) == Some(folder))
}

/// The start of a file. Anything that isn't a file counts as not there.
fn small_file(path: &Path) -> Option<Vec<u8>> {
    let flags = rustix::fs::OFlags::NONBLOCK.bits() as i32;
    let file = fs::OpenOptions::new().read(true).custom_flags(flags).open(path).ok()?;
    let mut found = Vec::new();
    file.metadata().ok().filter(fs::Metadata::is_file)?;
    file.take(rescue::LONGEST).read_to_end(&mut found).ok()?;
    Some(found)
}

/// The part of the card that the Pi starts from.
fn boot_part() -> Option<PathBuf> {
    let disk = crate::spare::own_disk()?;
    let number = if disk.ends_with(|c: char| c.is_ascii_digit()) { "p1" } else { "1" };
    Some(Path::new("/dev").join(disk + number))
}

/// The text file on it that any computer can read.
fn read_label(part: &Path) -> Option<(label::State, String)> {
    let mut page = vec![0; label::SIZE];
    fs::File::open(part).ok()?.read_exact_at(&mut page, label::AT).ok()?;
    label::read(&page)
}

/// Nothing else of that part is ever written, not even its list of files.
fn write_label(part: &Path, state: label::State, text: &str) -> std::io::Result<()> {
    let file = fs::OpenOptions::new().write(true).open(part)?;
    file.write_all_at(&label::page(state, text), label::AT)?;
    file.sync_all()
}

/// The addresses at the network cable, out of `ip -4 -o address`.
fn cables(list: &str) -> Vec<&str> {
    list.lines()
        .filter_map(|line| {
            let mut words = line.split_ascii_whitespace().skip(1);
            let (name, _, address) = (words.next()?, words.next()?, words.next()?);
            let cable = ["eth", "en", "usb"].iter().any(|kind| name.starts_with(kind));
            address.split('/').next().filter(|_| cable)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_text_file_on_the_boot_part_is_written() {
        let dir = tempfile::tempdir().unwrap();
        let part = dir.path().join("part");
        let around = |f: &fs::File| {
            let mut bytes = [vec![0; 4096], vec![0; 4096]];
            f.read_exact_at(&mut bytes[0], label::AT - 4096).unwrap();
            f.read_exact_at(&mut bytes[1], label::AT + label::SIZE as u64).unwrap();
            bytes.concat()
        };
        let file = fs::File::create_new(&part).unwrap();
        file.write_all_at(&vec![7; label::SIZE + 8192], label::AT - 4096).unwrap();
        assert!(read_label(&part).is_none(), "something else is there");
        file.write_all_at(&label::new(), label::AT).unwrap();
        assert_eq!(read_label(&part).unwrap().0, label::State::New);

        write_label(&part, label::State::Fine, "Somebody came.").unwrap();
        assert_eq!(read_label(&part), Some((label::State::Fine, "Somebody came.".into())));
        let file = fs::File::open(&part).unwrap();
        assert!(around(&file).iter().all(|b| *b == 7));
        assert_eq!(file.metadata().unwrap().len(), label::AT + label::SIZE as u64 + 4096);
        assert!(read_label(&dir.path().join("none")).is_none());
    }

    #[test]
    fn programs_that_hang_are_stopped() {
        assert_eq!(run("echo", &["hello"], 5).unwrap(), "hello\n");
        let started = Instant::now();
        assert!(run("sleep", &["30"], 1).unwrap_err().0.contains("too long"));
        assert!(started.elapsed() < Duration::from_secs(5));
        assert!(run("ls", &["/no/such/place"], 5).unwrap_err().0.contains("No such file"));
        assert!(run("no-such-program", &[], 5).is_err());
        // More than a pipe holds.
        assert_eq!(run("head", &["-c", "300000", "/dev/zero"], 5).unwrap().len(), 300_000);
    }

    #[test]
    fn a_network_counts_only_when_it_is_on_the_air() {
        let on = "Interface wlan0\n\tifindex 3\n\tssid Life Raft Guest\n\ttype AP\n\tchannel 6 (2437 MHz)\n";
        assert!(on_air(on, Zone::Guest) && !on_air(on, Zone::Owner));
        assert!(!on_air("Interface wlan0\n\tssid Life Raft Guest\n\ttype managed\n", Zone::Guest));
        assert!(!on_air("Interface wlan0\n\ttype AP\n", Zone::Guest));
        let list = "eth0:Wired connection 1\nwlan0:liferaft-owner\nwlan1:\nlo:lo\n";
        assert_eq!(connection(list, "wlan0"), Some("liferaft-owner"));
        assert_eq!((connection(list, "wlan1"), connection(list, "wlan2")), (Some(""), None));
    }

    #[test]
    fn the_door_is_at_the_cable() {
        let list = "1: lo    inet 127.0.0.1/8 scope host lo\\       valid_lft forever preferred_lft forever\n\
            2: eth0    inet 192.168.1.23/24 brd 192.168.1.255 scope global dynamic noprefixroute eth0\\       valid_lft 86\n\
            3: wlan0    inet 192.168.51.1/24 brd 192.168.51.255 scope global noprefixroute wlan0\\       valid_lft forever\n";
        assert_eq!(cables(list), ["192.168.1.23"]);
        assert!(cables("").is_empty() && cables("odd\n\n2: eth0").is_empty());
    }

    #[test]
    fn a_part_without_programs_is_gone() {
        let dir = tempfile::tempdir().unwrap();
        for (unit, count) in [("liferaft-guest", 1), ("liferaft-owner", 0)] {
            fs::create_dir(dir.path().join(format!("{unit}.service"))).unwrap();
            let events = format!("populated {count}\nfrozen 0\n");
            fs::write(dir.path().join(format!("{unit}.service/cgroup.events")), events).unwrap();
        }
        assert_eq!(gone(dir.path()), ["The dashboard", "The part for LoRa radios", "The text screen"]);
    }

    #[test]
    fn a_keyboard_battery_is_not_the_hubs() {
        let dir = tempfile::tempdir().unwrap();
        let put = |name: &str, files: &[(&str, &str)]| {
            fs::create_dir(dir.path().join(name)).unwrap();
            files.iter().for_each(|(f, t)| fs::write(dir.path().join(name).join(f), format!("{t}\n")).unwrap());
        };
        put("ac", &[("type", "Mains"), ("online", "1")]);
        put("aaa-keyboard", &[("type", "Battery"), ("scope", "Device"), ("capacity", "5"), ("status", "Discharging")]);
        assert_eq!(battery(dir.path().to_str().unwrap()), None);
        put("battery", &[("type", "Battery"), ("capacity", "71"), ("status", "Discharging")]);
        assert_eq!(battery(dir.path().to_str().unwrap()), Some(Battery { percent: 71, charging: false }));
    }

    #[test]
    fn a_file_on_the_usb_drive_is_read_with_care() {
        let list = "/dev/sda1 /run/media vfat ro,nosuid 0 0\n/dev/sda2 /run/media/other ext4 rw 0 0\n";
        assert!(mounted(list, DRIVE) && !mounted(list, "/run") && !mounted("", DRIVE));
        let dir = tempfile::tempdir().unwrap();
        let at = |name: &str| dir.path().join(name);
        fs::write(at("small"), "a letter").unwrap();
        fs::write(at("large"), vec![b'x'; 9000]).unwrap();
        fs::create_dir(at("folder")).unwrap();
        run("mkfifo", &[at("pipe").to_str().unwrap()], 5).unwrap();
        assert_eq!(small_file(&at("small")).unwrap(), b"a letter");
        assert_eq!(small_file(&at("large")).unwrap().len() as u64, rescue::LONGEST);
        for name in ["folder", "pipe", "nothing"] {
            assert_eq!(small_file(&at(name)), None, "{name}");
        }
    }

    #[test]
    fn made_up_ids_have_the_right_shape() {
        let id = uuid();
        assert_eq!(id.len(), 36);
        assert_eq!(id.split('-').map(str::len).collect::<Vec<_>>(), [8, 4, 4, 4, 12]);
        assert_ne!(id, uuid());
    }
}
