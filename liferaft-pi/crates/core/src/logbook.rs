//! What happened to the hub, in plain words, across restarts and power cuts.
//!
//! The system's own journal is only in memory. That spares the card and leaves
//! no trace of guests, but it is gone after every start, together with the
//! reason for it. This short list stays on the card instead. It never holds a
//! password, a message, or anything about a phone.

use crate::keep;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// The oldest entries go when there are more than that.
const MOST: usize = 150;
/// The same thing again within so many seconds is counted, not repeated.
const AGAIN: i64 = 6 * 3600;
/// Something that keeps happening is saved at most this often.
const SAVE_EVERY: i64 = 600;
/// Characters of what a program said about it.
const LONGEST: usize = 400;

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Entry {
    /// Seconds since 1970, by the clock that the hub had then.
    pub at: i64,
    /// Something or somebody had checked that clock.
    pub sure: bool,
    /// Not how it should be.
    pub bad: bool,
    pub text: String,
    /// What a program said about it, for whoever looks into it.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub detail: String,
    /// How often it happened since then, and when it did last.
    pub times: u32,
    pub last: i64,
}

/// How a start of the hub came about.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Start {
    /// The system's own name for it. A part that starts again finds the same.
    pub id: String,
    /// The card wasn't put away properly before.
    pub cut: bool,
    /// What became of the part of the card with everything on it: "good",
    /// "repaired", "emptied" when nothing was left after the repair, or
    /// "lost" when it can't be used at all.
    pub data: String,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Saved {
    start: String,
    /// The hub was told to go off or to restart.
    told: bool,
    version: String,
    /// How often each part had to be started again since the start.
    falls: BTreeMap<String, u32>,
    entries: Vec<Entry>,
}

#[derive(Default)]
pub struct Logbook {
    path: PathBuf,
    saved: Saved,
    /// Entries before this one are from earlier starts.
    first: usize,
    waiting: bool,
    saved_at: i64,
}

impl Logbook {
    /// Opens it, and writes down how this start came about. `seen` is the last
    /// moment that the hub is known to have been on.
    pub fn open(folder: &Path, start: Option<&Start>, version: &str, now: i64, seen: i64) -> Logbook {
        let path = folder.join("logbook.json");
        let saved: Saved = keep::load_json(&path).ok().and_then(|f| f.into_option()).unwrap_or_default();
        let mut book = Logbook { first: saved.entries.len(), path, saved, waiting: false, saved_at: 0 };
        let Some(start) = start else { return book };
        if start.id == book.saved.start {
            // The entries of this start begin with the start itself.
            let begins = |e: &Entry| e.text.starts_with("The hub started") || e.text.starts_with("The hub is on");
            book.first = book.saved.entries.iter().rposition(begins).unwrap_or(book.first);
            return book;
        }
        let first = book.saved.entries.is_empty();
        let told = std::mem::take(&mut book.saved.told);
        book.saved.falls.clear();
        book.saved.start.clone_from(&start.id);
        let (bad, text) = match () {
            () if first => (false, "The hub started for the first time.".into()),
            () if told => (false, "The hub started again, as it was told to.".into()),
            () if start.cut => (true, CUT.into()),
            () => (false, "The hub started.".into()),
        };
        // The clock may be wrong by now, so this says when it still was right.
        let detail = if start.cut && !told && seen > 0 { format!("{SEEN}{seen}") } else { String::new() };
        book.add(now, false, bad, text, detail);
        match start.data.as_str() {
            "repaired" => book.add(
                now,
                false,
                true,
                "The memory card had some damage, and the hub repaired it.".into(),
                String::new(),
            ),
            "emptied" => book.add(
                now,
                false,
                true,
                "The memory card was damaged, and your library and settings on it are gone. The hub runs with the most important guides only. Use your spare card, or write this one again."
                    .into(),
                String::new(),
            ),
            "lost" => book.add(
                now,
                false,
                true,
                "The part of the memory card with your library and settings can't be read. The hub runs with the most important guides only."
                    .into(),
                String::new(),
            ),
            _ => {}
        }
        if !first && book.saved.version != version {
            book.add(now, false, false, format!("Life Raft {version} runs now."), String::new());
        }
        book.saved.version = version.into();
        book.save(now);
        book
    }

    fn add(&mut self, at: i64, sure: bool, bad: bool, text: String, detail: String) {
        self.saved.entries.push(Entry { at, sure, bad, text, detail, times: 1, last: at });
    }

    /// Writes something down. The same thing again soon only counts up.
    pub fn write(&mut self, at: i64, sure: bool, bad: bool, text: &str, detail: &str) {
        let detail: String = without_names(detail).chars().take(LONGEST).collect();
        let first = self.first.min(self.saved.entries.len());
        let same = |e: &&mut Entry| e.text == text && (0..AGAIN).contains(&(at - e.last));
        if let Some(before) = self.saved.entries[first..].iter_mut().rev().find(same) {
            before.times += 1;
            before.last = at;
            if !detail.is_empty() {
                before.detail = detail;
            }
            self.waiting = true;
            return self.settle(at);
        }
        self.add(at, sure, bad, text.into(), detail);
        let extra = self.saved.entries.len().saturating_sub(MOST);
        self.saved.entries.drain(..extra);
        self.first = self.first.saturating_sub(extra);
        self.save(at);
    }

    /// Call every now and then. Saves what was only counted so far.
    pub fn settle(&mut self, now: i64) {
        if self.waiting && !(0..SAVE_EVERY).contains(&(now - self.saved_at)) {
            self.save(now);
        }
    }

    /// Whether the hub was told to go off or to restart, so that the next start
    /// isn't taken for the end of a power cut.
    pub fn told_to_end(&mut self, told: bool, now: i64) {
        self.saved.told = told;
        self.save(now);
    }

    /// How often a part was started again since the last time this was asked.
    pub fn fell(&mut self, part: &str, times: u32) -> bool {
        let before = self.saved.falls.insert(part.into(), times).unwrap_or(0);
        times > before
    }

    fn unsure(&mut self) -> impl Iterator<Item = &mut Entry> {
        let first = self.first.min(self.saved.entries.len());
        self.saved.entries[first..].iter_mut().filter(|e| !e.sure)
    }

    /// The clock was set. What happened since the start happened at another
    /// time than the clock said then.
    pub fn clock_moved(&mut self, by: i64) {
        for entry in self.unsure() {
            entry.at += by;
            entry.last += by;
        }
    }

    /// From now on the times are known to be right.
    pub fn clock_checked(&mut self, now: i64) {
        let unsure = self.unsure().map(|e| e.sure = true).count();
        if unsure > 0 {
            self.save(now);
        }
    }

    pub fn has(&self, text: &str) -> bool {
        self.saved.entries.iter().any(|e| e.text == text)
    }

    fn save(&mut self, now: i64) {
        self.waiting = false;
        self.saved_at = now;
        if let Err(e) = keep::save_json(&self.path, &self.saved, true) {
            eprintln!("the logbook could not be saved: {e}");
        }
    }

    /// The oldest first.
    pub fn entries(&self) -> &[Entry] {
        &self.saved.entries
    }

    /// How this start came about.
    pub fn began(&self) -> Began {
        let cut = self.saved.entries.get(self.first).filter(|e| e.text == CUT);
        Began { id: self.saved.start.clone(), cut: cut.is_some(), seen: cut.and_then(Entry::seen) }
    }
}

/// A start of the hub, for somebody who wasn't there.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Began {
    /// No two starts have the same.
    pub id: String,
    /// Its power had gone away, or it had frozen.
    pub cut: bool,
    /// When it was last known to be on before that, to the hour.
    pub seen: Option<i64>,
}

const CUT: &str = "The hub started after a power cut, or after it had frozen.";
const SEEN: &str = "last seen ";

impl Entry {
    /// When the hub was last known to be on before its power went away.
    pub fn seen(&self) -> Option<i64> {
        self.detail.strip_prefix(SEEN)?.parse().ok()
    }
}

/// Takes out what tells one device from another: the addresses of Wi-Fi and
/// Bluetooth chips, and serial numbers.
pub fn without_names(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for (i, line) in text.lines().enumerate() {
        if i > 0 {
            out.push('\n');
        }
        if let Some((before, _)) = line.split_once("SerialNumber: ") {
            out.push_str(before);
            out.push_str("SerialNumber: (hidden)");
            continue;
        }
        let ends = |c: char| !(c.is_ascii_alphanumeric() || matches!(c, ':' | '-' | '.' | '%'));
        let mut rest = line;
        while !rest.is_empty() {
            let end = rest.find(ends).unwrap_or(rest.len());
            let (word, more) = rest.split_at(end);
            out.push_str(&hidden(word));
            let next = more.chars().next().map_or(0, char::len_utf8);
            out.push_str(&more[..next]);
            rest = &more[next..];
        }
    }
    out
}

fn hidden(word: &str) -> std::borrow::Cow<'_, str> {
    // One from the internet names the household. "::1" is any computer itself.
    let bare = word.split('%').next().unwrap_or_default().trim_end_matches([':', '.']);
    let is_name = |a: std::net::Ipv6Addr| !a.is_loopback() && !a.is_unspecified();
    if bare.parse().is_ok_and(is_name) {
        return "(address)".into();
    }
    // Six pairs of digits, perhaps with a colon or a full stop at the end.
    let bytes = word.as_bytes();
    let pairs = |b: &[u8]| {
        b.len() == 17
            && b.iter()
                .enumerate()
                .all(|(i, c)| if i % 3 == 2 { matches!(c, b':' | b'-') } else { c.is_ascii_hexdigit() })
    };
    let found = (0..bytes.len().saturating_sub(16)).find(|at| {
        let free = |i: Option<usize>| i.and_then(|i| bytes.get(i)).is_none_or(|c| !c.is_ascii_hexdigit());
        pairs(&bytes[*at..at + 17]) && free(at.checked_sub(1)) && free(Some(at + 17))
    });
    match found {
        Some(at) => format!("{}(address){}", &word[..at], &word[at + 17..]).into(),
        None => word.into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOON: i64 = 1_798_131_600;

    fn start(id: &str, cut: bool, data: &str) -> Option<Start> {
        Some(Start { id: id.into(), cut, data: data.into() })
    }

    fn texts(book: &Logbook) -> Vec<&str> {
        book.entries().iter().map(|e| e.text.as_str()).collect()
    }

    #[test]
    fn every_start_says_how_it_came_about() {
        let dir = tempfile::tempdir().unwrap();
        let open =
            |id, cut, data, now| Logbook::open(dir.path(), start(id, cut, data).as_ref(), "2.0.0", now, NOON - 60);
        let mut book = open("a", false, "good", NOON);
        assert_eq!(texts(&book), ["The hub started for the first time."]);
        book.told_to_end(true, NOON + 10);
        let book = open("b", false, "good", NOON + 60);
        assert!(!book.entries()[1].bad && book.entries()[1].text.contains("as it was told"));
        let book = open("c", true, "repaired", NOON + 100);
        let last = &book.entries()[2..];
        assert!(last[0].bad && last[0].text.contains("after a power cut") && last[0].seen() == Some(NOON - 60));
        assert!(last[1].text.contains("repaired"));
        let after_a_cut = Began { id: "c".into(), cut: true, seen: Some(NOON - 60) };
        assert_eq!(book.began(), after_a_cut);
        for (what, words) in [("emptied", "are gone"), ("lost", "can't be read")] {
            let dir = tempfile::tempdir().unwrap();
            let book = Logbook::open(dir.path(), start("e", true, what).as_ref(), "2.0.0", NOON, 0);
            assert!(book.entries()[1].bad && book.entries()[1].text.contains(words), "{what}");
        }
        // Only a part of the hub started again.
        let book = open("c", true, "repaired", NOON + 200);
        assert_eq!((book.entries().len(), book.began()), (4, after_a_cut));
        let book = Logbook::open(dir.path(), start("d", false, "good").as_ref(), "2.0.1", NOON + 300, 0);
        assert_eq!(texts(&book)[4..], ["The hub started.", "Life Raft 2.0.1 runs now."]);
        assert_eq!(book.began(), Began { id: "d".into(), ..Began::default() });
        // The preview has no starts.
        assert_eq!(Logbook::open(dir.path(), None, "2.0.1", NOON, 0).entries().len(), 6);
    }

    #[test]
    fn the_same_thing_again_only_counts() {
        let dir = tempfile::tempdir().unwrap();
        let open = || Logbook::open(dir.path(), start("a", false, "good").as_ref(), "2.0.0", NOON, 0);
        let mut book = open();
        for i in 0..100 {
            book.write(NOON + i * 60, true, true, "It fell over.", "why");
        }
        book.write(NOON + 7000, true, false, "Something else.", "");
        let entry = &book.entries()[1];
        assert_eq!((entry.times, entry.last, book.entries().len()), (100, NOON + 99 * 60, 3));
        assert_eq!(open().entries()[1].times, 100, "it is on the card too");
        book.write(NOON + 7000 + AGAIN, true, true, "It fell over.", "");
        assert_eq!(book.entries().len(), 4, "that was long ago");
        for i in 0..400 {
            book.write(NOON + 100_000 + i, true, false, &format!("Number {i}."), "");
        }
        assert_eq!(book.entries().len(), MOST);
        assert_eq!(texts(&book).last(), Some(&"Number 399."));
    }

    #[test]
    fn the_right_time_counts_for_everything_since_the_start() {
        let dir = tempfile::tempdir().unwrap();
        let mut book = Logbook::open(dir.path(), start("a", false, "good").as_ref(), "2.0.0", NOON, 0);
        book.write(NOON + 5, true, false, "Old.", "");
        let mut book = Logbook::open(dir.path(), start("b", true, "good").as_ref(), "2.0.0", NOON + 20, NOON);
        book.write(NOON + 30, false, false, "New.", "");
        book.clock_moved(9000);
        book.clock_checked(NOON + 9040);
        let times: Vec<i64> = book.entries().iter().map(|e| e.at - NOON).collect();
        assert_eq!(times, [0, 5, 9020, 9030]);
        assert!(!book.entries()[0].sure && book.entries()[3].sure);
        // The part that writes this starts again, and the clock is set once more.
        let mut book = Logbook::open(dir.path(), start("b", true, "good").as_ref(), "2.0.0", NOON + 9050, NOON);
        book.write(NOON + 9060, false, false, "Newer.", "");
        book.clock_moved(-60);
        assert_eq!(book.entries().last().unwrap().at, NOON + 9000);
        assert!(book.fell("The dashboard", 2) && !book.fell("The dashboard", 2) && !book.fell("The screen", 0));
        assert_eq!(book.entries()[1].at, NOON + 5);
    }

    #[test]
    fn nothing_points_at_a_single_device() {
        let said = "wlan0: AP-STA-CONNECTED 3c:22:fb:01:9a:0f auth_alg=open\nusb 1-1.2: SerialNumber: 48CA4301AABB\nip fe80::3e22:fbff:fe01:9a0f/64 dev eth0 [B8-27-EB-12-34-56]. At 12:34:56 all was well, 1-1.2:1.0 too";
        let clean = without_names(said);
        assert_eq!(
            clean,
            "wlan0: AP-STA-CONNECTED (address) auth_alg=open\nusb 1-1.2: SerialNumber: (hidden)\nip (address)/64 dev eth0 [(address)]. At 12:34:56 all was well, 1-1.2:1.0 too"
        );
        assert_eq!(without_names("mac=3c:22:fb:01:9a:0f:"), "mac=(address):");
        assert_eq!(
            without_names(
                "eth0 UP 192.168.1.20/24 2001:db8:52b1:d300::1f4/64 fd12::7, books on [::1]:8092 at 03:11:59"
            ),
            "eth0 UP 192.168.1.20/24 (address)/64 (address), books on [::1]:8092 at 03:11:59"
        );
        assert_eq!(without_names("no names, só ñ 你好 — fine"), "no names, só ñ 你好 — fine");
        let dir = tempfile::tempdir().unwrap();
        let mut book = Logbook::open(dir.path(), None, "2.0.0", NOON, 0);
        book.write(NOON, true, true, "Oops.", &format!("from 3c:22:fb:01:9a:0f {}", "x".repeat(900)));
        assert!(
            book.entries()[0].detail.starts_with("from (address) xxx") && book.entries()[0].detail.len() == LONGEST
        );
    }
}
