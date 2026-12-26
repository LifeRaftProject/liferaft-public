//! A spare card: a second card with everything on it, ready to take the place
//! of the first one when that wears out, breaks or gets lost.
//!
//! The hub makes it while it goes on working. The boot files and the system on
//! a card never change, so they are copied as they are. The data part gets a
//! file system that fits the new card, and then every file. All of it is read
//! again and compared. The table that makes a card out of it comes last, so a
//! card that was only half made is never taken for a good one.

use serde::{Deserialize, Serialize};
use std::io;
use std::path::Path;

/// A card or a drive that is plugged in, besides the one the hub runs from.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Drive {
    /// What the system calls it, such as "sda".
    pub at: String,
    /// What it calls itself.
    pub name: String,
    pub size: u64,
    pub holds: Holds,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "what", rename_all = "kebab-case")]
pub enum Holds {
    /// Nothing that this hub can see.
    Nothing,
    /// A spare that this hub has made, and when. `None` if it was brought up to
    /// date and that never came to an end.
    Spare {
        made: Option<i64>,
    },
    Something,
    /// The little switch on its side is on.
    Locked,
}

/// The size that is printed on a card, such as "64 GB".
pub fn printed(size: u64) -> String {
    format!("{} GB", (size + 500_000_000) / 1_000_000_000)
}

impl Drive {
    /// What the owner has to type before anything on it is erased. The size
    /// makes them look twice at which card it is.
    pub fn typed(&self) -> Option<String> {
        match self.holds {
            Holds::Spare { .. } => None,
            Holds::Nothing | Holds::Something | Holds::Locked => Some(format!("ERASE {}", printed(self.size))),
        }
    }
}

/// What somebody has asked for.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Order {
    pub at: String,
    /// Another card in the same reader has another size, most of the time.
    pub size: u64,
}

impl Order {
    /// The name goes into the path of a device, so it can't be just anything.
    pub fn is_sound(&self) -> bool {
        (3..=12).contains(&self.at.len()) && self.at.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Step {
    Preparing,
    System,
    Library,
    Checking,
    Finishing,
}

/// How far a spare card is.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Making {
    pub name: String,
    pub size: u64,
    pub step: Step,
    /// Bytes of this step.
    pub done: u64,
    pub total: u64,
    /// Seconds that this step has taken so far.
    pub took: u64,
    pub end: Option<End>,
}

impl Making {
    pub fn begin(name: &str, size: u64) -> Making {
        Making { name: name.into(), size, step: Step::Preparing, done: 0, total: 0, took: 0, end: None }
    }

    /// Goes on a bit, for the preview and for tests.
    pub fn pretend(&mut self) {
        self.took += 10;
        self.done += self.total / 4;
        if self.end.is_some() || self.done < self.total {
            return;
        }
        let (step, total) = match self.step {
            Step::Preparing => (Step::System, 460_000_000),
            Step::System => (Step::Library, 12_000_000_000),
            Step::Library => (Step::Checking, 12_460_000_000),
            Step::Checking => (Step::Finishing, 0),
            Step::Finishing => {
                self.end = Some(End::Good { unread: vec![] });
                return;
            }
        };
        *self = Making { step, total, done: 0, took: 0, ..self.clone() };
    }

    /// Seconds that are left in this step, once there is enough to go by.
    pub fn left(&self) -> Option<u64> {
        (self.took >= 5 && self.done > 0 && self.total > self.done)
            .then(|| (self.total - self.done).saturating_mul(self.took) / self.done)
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "end", rename_all = "kebab-case")]
pub enum End {
    /// Files that the hub's own card can't read any more are not on it.
    Good {
        unread: Vec<String>,
    },
    Failed {
        why: Trouble,
    },
    Stopped,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Trouble {
    /// It isn't there any more, or it is another one.
    Gone,
    /// Something else uses it.
    InUse,
    TooSmall,
    /// It doesn't keep what is written to it.
    Broken,
    /// The hub's own card can't be read where it matters.
    Source,
    /// This hub doesn't run from a card with the usual three parts.
    Unusual,
    /// The program that makes it has stopped.
    Crashed,
}

/// Everything about spare cards, for the dashboard.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct View {
    pub drives: Vec<Drive>,
    /// The smallest card that has enough room.
    pub needs: u64,
    /// When the newest spare was made.
    pub last: Option<i64>,
    pub making: Option<Making>,
}

impl View {
    pub fn is_busy(&self) -> bool {
        self.making.as_ref().is_some_and(|m| m.end.is_none())
    }

    /// Some cards in readers, for the preview and for tests.
    pub fn pretend() -> View {
        let drive = |at: &str, name: &str, size, holds| Drive { at: at.into(), name: name.into(), size, holds };
        View {
            drives: vec![
                drive("sda", "Generic STORAGE DEVICE", 63_864_569_856, Holds::Something),
                drive("sdb", "SanDisk Ultra", 127_865_454_592, Holds::Spare { made: Some(1_798_000_000) }),
                drive("sdc", "Old card", 8_010_072_064, Holds::Nothing),
            ],
            needs: 14_800_000_000,
            last: Some(1_798_000_000),
            making: None,
        }
    }
}

/// Remembers a spare card by the name in its table.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Made {
    pub card: String,
    pub size: u64,
    /// `None` while it is worked on.
    pub made: Option<i64>,
}

/// Where a part of a card is, in bytes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Part {
    pub start: u64,
    pub length: u64,
}

pub const SECTOR: u64 = 512;
/// A card starts a new part only at multiples of this.
const STEP: u64 = 8192;

/// The first sector of a card, with the usual three parts.
#[derive(Clone, PartialEq, Eq)]
pub struct Table([u8; 512]);

impl Table {
    /// `None` if this isn't the beginning of a Life Raft card.
    pub fn read(first: &[u8]) -> Option<Table> {
        let table = Table(first.get(..512)?.try_into().ok()?);
        let kinds = [0, 1, 2, 3].map(|n| table.0[446 + 16 * n + 4]);
        let [boot, system, data] = table.parts();
        let fine = table.0[510..] == [0x55, 0xAA]
            && kinds == [0x0C, 0x83, 0x83, 0]
            && boot.start >= SECTOR
            && [boot, system, data].iter().all(|p| p.length > 0)
            && boot.start + boot.length <= system.start
            && system.start + system.length <= data.start;
        fine.then_some(table)
    }

    fn number(&self, at: usize) -> u64 {
        u32::from_le_bytes([self.0[at], self.0[at + 1], self.0[at + 2], self.0[at + 3]]).into()
    }

    /// The boot files, the system and the data.
    pub fn parts(&self) -> [Part; 3] {
        [0, 1, 2].map(|n| Part {
            start: self.number(446 + 16 * n + 8) * SECTOR,
            length: self.number(446 + 16 * n + 12) * SECTOR,
        })
    }

    /// The name of the card. Its boot files ask for it.
    pub fn card(&self) -> String {
        format!("{:08x}", self.number(440))
    }

    /// The same for a card of another size and with another name. `None` if
    /// the data part would be tiny.
    pub fn for_card(&self, size: u64, card: u32) -> Option<Table> {
        let [_, _, data] = self.parts();
        let sectors = size.checked_sub(data.start)? / SECTOR / STEP * STEP;
        // The table has room for 32 bits. That is 2 TB.
        let sectors = sectors.min(u64::from(u32::MAX) / STEP * STEP);
        if sectors * SECTOR < 1 << 30 {
            return None;
        }
        let mut new = self.clone();
        new.0[440..444].copy_from_slice(&card.to_le_bytes());
        new.0[446 + 32 + 12..446 + 48].copy_from_slice(&(sectors as u32).to_le_bytes());
        Some(new)
    }

    pub fn bytes(&self) -> &[u8; 512] {
        &self.0
    }
}

/// Gives a card another name in its boot files. They mention it once, at the
/// beginning of a file, so it is never cut in two by reading piece by piece.
pub fn rename(piece: &mut [u8], from: &str, to: &str) -> usize {
    let (old, new) = (format!("liferaft.card={from}"), format!("liferaft.card={to}"));
    if old.len() != new.len() {
        return 0;
    }
    let mut found = 0;
    let mut at = 0;
    while let Some(i) = piece[at..].windows(old.len()).position(|w| w == old.as_bytes()) {
        piece[at + i..at + i + old.len()].copy_from_slice(new.as_bytes());
        found += 1;
        at += i + old.len();
    }
    found
}

/// How long a packed system is. It says so itself, at the beginning.
/// <https://docs.kernel.org/filesystems/squashfs.html>
pub fn packed_length(first: &[u8]) -> Option<u64> {
    let length = u64::from_le_bytes(first.get(40..48)?.try_into().ok()?);
    (first.starts_with(b"hsqs") && length > 96).then_some(length)
}

/// Spare cards that this hub has made.
pub fn made(path: &Path) -> Vec<Made> {
    crate::keep::load_json(path).ok().and_then(crate::keep::Found::into_option).unwrap_or_default()
}

/// Remembers one more, or the new date of an old one.
pub fn remember(path: &Path, spare: Made) -> io::Result<()> {
    let mut all = made(path);
    all.retain(|m| m.card != spare.card);
    all.push(spare);
    // Old ones are long gone.
    let extra = all.len().saturating_sub(20);
    all.drain(..extra);
    crate::keep::save_json(path, &all, true)
}

/// What a card holds, going by its first sector.
pub fn holds(first: &[u8], size: u64, spares: &[Made]) -> Holds {
    let known = Table::read(first).and_then(|t| spares.iter().find(|m| m.card == t.card() && m.size == size));
    match known {
        Some(spare) => Holds::Spare { made: spare.made },
        None if first.iter().all(|b| *b == 0) => Holds::Nothing,
        None => Holds::Something,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What `image/build.py` makes: 256 MB, 1.5 GB and the rest.
    fn card() -> Table {
        let mut first = [0u8; 512];
        first[440..444].copy_from_slice(&0x1ae2_aff7u32.to_le_bytes());
        for (n, (kind, start, sectors)) in
            [(0x0Cu8, 8192u32, 524_288u32), (0x83, 532_480, 3_145_728), (0x83, 3_678_208, 29_876_224)]
                .iter()
                .enumerate()
        {
            let at = 446 + 16 * n;
            first[at + 4] = *kind;
            first[at + 8..at + 12].copy_from_slice(&start.to_le_bytes());
            first[at + 12..at + 16].copy_from_slice(&sectors.to_le_bytes());
        }
        first[510..].copy_from_slice(&[0x55, 0xAA]);
        Table::read(&first).unwrap()
    }

    #[test]
    fn a_spare_has_the_same_parts_and_another_name() {
        let first = card();
        assert_eq!(first.card(), "1ae2aff7");
        let size = 63_864_569_856;
        let spare = first.for_card(size, 0xabcd).unwrap();
        assert_eq!(spare.card(), "0000abcd");
        assert_eq!(spare.parts()[..2], first.parts()[..2]);
        let data = spare.parts()[2];
        assert_eq!(data.start, first.parts()[2].start);
        assert!(data.start + data.length <= size && data.start + data.length + STEP * SECTOR > size);
        assert!(Table::read(spare.bytes()).is_some());
        assert!(first.for_card(2_000_000_000, 1).is_none());
        // More than the table can say: the rest stays empty.
        assert!(first.for_card(8 << 40, 1).unwrap().parts()[2].length <= 2 << 40);
    }

    #[test]
    fn other_cards_are_not_mistaken_for_ours() {
        let good = *card().bytes();
        assert!(Table::read(&good[..511]).is_none() && Table::read(&[0; 512]).is_none());
        for (at, byte) in [(510, 0), (446 + 4, 0x83), (446 + 48 + 4, 0x83), (446 + 16 + 9, 0), (446 + 32 + 14, 0)] {
            let mut bad = good;
            bad[at] = byte;
            if at == 446 + 32 + 14 {
                bad[446 + 32 + 12..446 + 48].fill(0);
            }
            assert!(Table::read(&bad).is_none(), "{at}");
        }
    }

    #[test]
    fn the_boot_files_get_the_new_name() {
        let mut piece = b"....quiet liferaft.card=1ae2aff7 systemd.ssh_auto=no\n....".to_vec();
        assert_eq!(rename(&mut piece, "1ae2aff7", "0000abcd"), 1);
        assert_eq!(piece, b"....quiet liferaft.card=0000abcd systemd.ssh_auto=no\n....");
        assert_eq!(rename(&mut piece, "1ae2aff7", "0000abcd"), 0);
        assert_eq!(rename(&mut piece, "0000abcd", "short"), 0);
    }

    #[test]
    fn a_known_spare_can_be_brought_up_to_date_without_a_word() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("spares.json");
        let size = 63_864_569_856;
        let spare = card().for_card(size, 0xabcd).unwrap();
        assert_eq!(holds(spare.bytes(), size, &made(&path)), Holds::Something);
        remember(&path, Made { card: spare.card(), size, made: None }).unwrap();
        assert_eq!(holds(spare.bytes(), size, &made(&path)), Holds::Spare { made: None });
        remember(&path, Made { card: spare.card(), size, made: Some(7) }).unwrap();
        let known = made(&path);
        assert_eq!(known.len(), 1);
        assert_eq!(holds(spare.bytes(), size, &known), Holds::Spare { made: Some(7) });
        // The same name on a card of another size is a copy of a copy.
        assert_eq!(holds(spare.bytes(), size - 512, &known), Holds::Something);
        assert_eq!(holds(&[0; 512], size, &known), Holds::Nothing);
        let drive = |holds| Drive { at: "sda".into(), name: "Reader".into(), size, holds };
        assert_eq!(drive(Holds::Something).typed().as_deref(), Some("ERASE 64 GB"));
        assert_eq!(drive(Holds::Spare { made: Some(7) }).typed(), None);
        for n in 0..40 {
            remember(&path, Made { card: format!("{n:08x}"), size, made: Some(n) }).unwrap();
        }
        assert_eq!(made(&path).len(), 20);
    }

    #[test]
    fn only_plain_names_of_devices_are_taken() {
        for (at, sound) in
            [("sda", true), ("mmcblk1", true), ("../sda", false), ("sd a", false), ("", false), ("SDA", false)]
        {
            assert_eq!(Order { at: at.into(), size: 1 }.is_sound(), sound, "{at}");
        }
    }

    #[test]
    fn the_time_left_comes_from_the_time_so_far() {
        let mut making =
            Making { name: "x".into(), size: 1, step: Step::Library, done: 25, total: 100, took: 30, end: None };
        assert_eq!(making.left(), Some(90));
        making.took = 2;
        assert_eq!(making.left(), None);
        making = Making { took: 9, done: 100, ..making };
        assert_eq!(making.left(), None);
        let looks = (1..100).find(|_| {
            making.pretend();
            making.end.is_some()
        });
        assert!(looks.is_some());
    }

    #[test]
    fn a_packed_system_says_how_long_it_is() {
        let mut first = vec![0u8; 96];
        first[..4].copy_from_slice(b"hsqs");
        first[40..48].copy_from_slice(&197_000_000u64.to_le_bytes());
        assert_eq!(packed_length(&first), Some(197_000_000));
        first[0] = b'x';
        assert_eq!(packed_length(&first), None);
    }
}
