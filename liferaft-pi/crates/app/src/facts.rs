//! What the device part puts into a problem report.
//!
//! Only what helps to find out why something doesn't work: versions, drivers,
//! storage, and what the hub's own programs said since the start. No list of
//! phones and no requests. Passwords never get into the journal, and
//! addresses that point at a single device are taken out afterwards.

use crate::pi::{names, read, run};
use std::fmt::Write;
use std::path::Path;
use std::time::{Duration, Instant};

/// One answer of the device part can't be longer than 256 KB.
const LONGEST: usize = 190_000;

/// For everything together. The hub does nothing else meanwhile.
const PATIENCE: Duration = Duration::from_secs(40);

/// The parts whose words go into a report. The maintenance door isn't among
/// them, because its words say who came from where.
const SPEAKERS: [&str; 12] = [
    "liferaft-control",
    "liferaft-owner",
    "liferaft-guest",
    "liferaft-radio",
    "liferaft-screen",
    "liferaft-spare",
    "liferaft-trial",
    "liferaft-wifi",
    "NetworkManager",
    "wpa_supplicant",
    "nftables",
    "systemd-timesyncd",
];

struct Paper {
    text: String,
    end: Instant,
}

impl Paper {
    fn title(&mut self, title: &str) {
        let _ = write!(self.text, "\n== {title}\n");
    }

    fn line(&mut self, name: &str, value: Option<String>) {
        if let Some(value) = value {
            let _ = writeln!(self.text, "{name}: {}", value.trim_end_matches('\0'));
        }
    }

    /// What a program says, or why it doesn't.
    fn ask(&mut self, program: &str, args: &[&str]) {
        let _ = writeln!(self.text, "$ {program} {}", args.join(" "));
        let said = self.said(program, args);
        self.text.push_str(&clip(&said, 60, 20));
    }

    fn said(&self, program: &str, args: &[&str]) -> String {
        if Instant::now() > self.end {
            return "(left out, the other questions took too long)\n".into();
        }
        run(program, args, 8).unwrap_or_else(|why| format!("({why})\n"))
    }

    /// The first and the last lines of the journal since the start.
    fn journal(&mut self, of: &[&str], first: usize, last: usize) {
        let ask = |lines: &str| {
            let usual = ["-b", "--no-pager", "--no-hostname", "-q", "-o", "short-monotonic", "-n", lines];
            self.said("journalctl", &[&usual, of].concat())
        };
        let newest = ask(&(first + last).to_string());
        let text = if newest.lines().count() < first + last {
            clip(&newest, first + last, 0)
        } else {
            let skipped = newest.lines().skip(first).fold(String::new(), |t, l| t + l + "\n");
            clip(&ask(&format!("+{first}")), first, 0) + "(...)\n" + &clip(&skipped, last, 0)
        };
        self.text.push_str(&text);
    }
}

/// The beginning and the end of a long text, in lines that aren't too long.
fn clip(text: &str, first: usize, last: usize) -> String {
    let lines: Vec<&str> = text.lines().collect();
    let gone = lines.len().saturating_sub(first + last);
    let mut out = String::new();
    for (i, line) in lines.iter().enumerate() {
        if gone > 0 && i == first {
            let _ = writeln!(out, "({gone} more lines)");
        }
        if i < first || i >= first + gone {
            out.extend(line.chars().take(300));
            out.push('\n');
        }
    }
    out
}

/// Numbers that the start-up program of the board left for the system.
fn numbers(folder: &str) -> Vec<String> {
    let number = |name: &String| {
        let bytes = std::fs::read(format!("{folder}/{name}")).ok()?;
        let whole = <[u8; 4]>::try_from(&bytes[..]).ok().map(u32::from_be_bytes)?;
        Some(format!("{name}={whole:#x}"))
    };
    names(folder).iter().filter_map(number).collect()
}

/// Everything there is to know about the device, for somebody who looks into
/// a problem. `label` is what the text file on the card says about an earlier
/// one, because the journal of that start is gone.
pub fn collect(data: &std::path::Path, label: Option<&str>) -> String {
    let mut p = Paper { text: String::new(), end: Instant::now() + PATIENCE };
    p.title("Device");
    p.line("board", read("/proc/device-tree/model"));
    p.line("kernel", read("/proc/version"));
    p.line("start", read("/run/liferaft-start").map(|t| t.replace('\n', ", ")));
    p.line("start line", read("/proc/cmdline"));
    p.line("seconds since the start", read("/proc/uptime"));
    p.line("load", read("/proc/loadavg"));
    p.line("start-up program", Some(numbers("/proc/device-tree/chosen/bootloader").join(", ")));
    p.line("clock chip", read("/sys/class/rtc/rtc0/name"));
    let memory = read("/proc/meminfo").unwrap_or_default();
    let wanted = ["MemTotal", "MemAvailable", "Shmem:", "SwapTotal", "SwapFree"];
    memory.lines().filter(|l| wanted.iter().any(|w| l.starts_with(w))).for_each(|l| p.text += &format!("{l}\n"));
    for question in ["bootloader_version", "version", "get_throttled", "measure_temp", "measure_volts"] {
        p.ask("vcgencmd", &[question]);
    }

    p.title("Memory card");
    for name in ["name", "manfid", "oemid", "date", "hwrev", "fwrev"] {
        p.line(name, read(format!("/sys/block/mmcblk0/device/{name}")));
    }
    p.ask("df", &["-h"]);
    p.line("what the check at the start found", read("/run/liferaft-fsck").map(|t| format!("\n{}", clip(&t, 20, 20))));
    let system = names(&data.join("system").to_string_lossy());
    p.line("updates", Some(system.join(", ")));

    p.title("Parts");
    let show = ["show", "-p", "Id,ActiveState,SubState,NRestarts,ExecMainStatus,MemoryCurrent,CPUUsageNSec"];
    let said = p.said("systemctl", &[&show, &SPEAKERS[..10]].concat());
    said.split("\n\n").for_each(|part| p.text += &format!("{}\n", part.trim().replace('\n', " ")));
    p.ask("systemctl", &["--failed", "--no-legend", "--no-pager"]);
    p.ask("systemd-analyze", &["time"]);
    // Everything but the threads of the system itself.
    p.ask("ps", &["--ppid", "2", "-p", "2", "--deselect", "-o", "rss,time,comm", "--sort=-rss"]);

    p.title("USB");
    p.ask("lsusb", &[]);
    p.ask("lsusb", &["-t"]);
    let lines = names("/dev").into_iter().filter(|n| n.starts_with("ttyUSB") || n.starts_with("ttyACM"));
    p.line("serial lines", Some(lines.collect::<Vec<_>>().join(", ")));
    // What each socket says about itself tells an empty one, or a cable that
    // only carries power, from a radio that doesn't answer.
    p.text += &usb_sockets(Path::new("/sys/bus/usb/devices"));

    p.title("Networks");
    for iface in names("/sys/class/net") {
        let link = |what: &str| {
            let target = std::fs::read_link(format!("/sys/class/net/{iface}/device/{what}")).ok()?;
            Some(target.file_name()?.to_string_lossy().into_owned())
        };
        let state = read(format!("/sys/class/net/{iface}/operstate")).unwrap_or_default();
        let from = [link("driver"), link("subsystem")].into_iter().flatten().collect::<Vec<_>>().join(", ");
        let _ = writeln!(p.text, "{iface}: {state} {from}");
    }
    let program = std::fs::read_link("/etc/alternatives/cyfmac43455-sdio.bin").ok();
    p.line("program for the Pi's own Wi-Fi", program.map(|t| t.display().to_string()));
    p.ask("iw", &["dev"]);
    p.ask("iw", &["reg", "get"]);
    p.ask("nmcli", &["-t", "-f", "DEVICE,TYPE,STATE,CONNECTION", "device"]);
    p.ask("ip", &["-br", "address"]);
    p.ask("rfkill", &[]);
    p.ask("nft", &["list", "tables"]);

    p.title("What the hub's programs said since the start");
    let units: Vec<&str> = SPEAKERS.iter().flat_map(|unit| ["-u", unit]).collect();
    p.journal(&units, 150, 450);
    p.title("What the system said since the start");
    p.journal(&["-k"], 450, 200);
    if let Some(label) = label {
        p.title("What the text file on the card says about earlier trouble");
        p.text += &clip(label, 120, 480);
    }
    let mut end = p.text.len().min(LONGEST);
    while !p.text.is_char_boundary(end) {
        end -= 1;
    }
    p.text.truncate(end);
    p.text
}

/// The last thing that a part said before it stopped, without what the system
/// says each time, and without what the programs say that it runs.
pub fn last_words(unit: &str) -> String {
    let args = ["-b", "--no-pager", "-q", "-o", "cat", "-n", "30", "-u", unit, "-t", "liferaft", "-t", "systemd"];
    words(&run("journalctl", &args, 8).unwrap_or_default())
}

fn words(said: &str) -> String {
    let usual = |l: &str| {
        ["Started ", "Starting ", "Stopped ", "Stopping "].iter().any(|w| l.starts_with(w))
            || ["Scheduled restart job", "Consumed ", "Failed with result"].iter().any(|w| l.contains(w))
    };
    let lines: Vec<&str> = said.lines().map(str::trim).filter(|l| !l.is_empty() && !usual(l)).collect();
    lines[lines.len().saturating_sub(4)..].join(" | ")
}

/// Every USB socket with what it says about itself.
fn usb_sockets(devices: &Path) -> String {
    let inside = |path: &Path| {
        let mut all: Vec<_> = std::fs::read_dir(path).into_iter().flatten().flatten().map(|e| e.path()).collect();
        all.sort();
        all
    };
    let parts = inside(devices).into_iter().filter(|p| p.to_string_lossy().ends_with(":1.0"));
    let mut text = String::new();
    for port in parts.flat_map(|p| inside(&p)) {
        let name = port.file_name().unwrap_or_default().to_string_lossy().into_owned();
        let Ok(state) = std::fs::read_to_string(port.join("state")) else { continue };
        let most = std::fs::read_to_string(port.join("over_current_count")).unwrap_or_default();
        let _ = writeln!(text, "{name}: {}, too much power {} times", state.trim(), most.trim());
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn long_texts_lose_their_middle() {
        assert_eq!(clip("a\nb\nc\nd\ne\n", 2, 1), "a\nb\n(2 more lines)\ne\n");
        assert_eq!(clip("a\nb\nc", 2, 1), "a\nb\nc\n");
        assert_eq!(clip("a\nb\nc\nd", 2, 0), "a\nb\n(2 more lines)\n");
        assert_eq!(clip("", 2, 1), "");
        assert_eq!(clip(&"ñ".repeat(900), 2, 1).chars().count(), 301);
    }

    #[test]
    fn a_part_is_quoted_without_the_usual_lines() {
        let said = "Started liferaft-owner.service - Life Raft: the dashboard.\nthread 'main' panicked at src/x.rs:7:\noh no\n\nliferaft-owner.service: Main process exited, code=exited, status=101/n/a\nliferaft-owner.service: Failed with result 'exit-code'.\nliferaft-owner.service: Scheduled restart job, restart counter is at 1.\nStarting liferaft-owner.service - Life Raft: the dashboard...\nStarted liferaft-owner.service - Life Raft: the dashboard.\n";
        assert_eq!(
            words(said),
            "thread 'main' panicked at src/x.rs:7: | oh no | liferaft-owner.service: Main process exited, code=exited, status=101/n/a"
        );
        assert_eq!(words(""), "");
    }

    #[test]
    fn the_report_says_what_each_usb_socket_sees() {
        let dir = tempfile::tempdir().unwrap();
        for (port, state) in [("1-1:1.0/1-1-port1", "configured"), ("1-1:1.0/1-1-port2", "not attached")] {
            let at = dir.path().join(port);
            std::fs::create_dir_all(&at).unwrap();
            std::fs::write(at.join("state"), format!("{state}\n")).unwrap();
            std::fs::write(at.join("over_current_count"), "0\n").unwrap();
        }
        let want = "1-1-port1: configured, too much power 0 times\n1-1-port2: not attached, too much power 0 times\n";
        assert_eq!(usb_sockets(dir.path()), want);
    }

    /// Most of it isn't there on a computer, and that must not matter.
    #[test]
    fn a_report_comes_from_any_device() {
        let dir = tempfile::tempdir().unwrap();
        let text = collect(dir.path(), Some("The Wi-Fi wasn't on."));
        for title in ["Device", "Memory card", "Parts", "USB", "Networks"] {
            assert!(text.contains(&format!("\n== {title}\n")), "{text}");
        }
        assert!(text.contains("MemTotal") && text.contains("$ df -h\nFilesystem"), "{text}");
        assert!(text.len() <= LONGEST);
    }
}
