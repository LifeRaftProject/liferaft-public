//! Radios that show up as a small USB drive to take new software.
//!
//! The drive isn't real. A program in the chip makes it up while the computer
//! reads it, and looks at each block that is written: a good one goes into the
//! chip's memory, whatever place on the drive it was written to. So this
//! module reads the drive by itself, without mounting it, and checks every
//! block before it is sent.

use crate::radio::{Chip, Stop};
use std::io;

pub const SECTOR: usize = 512;
const MAGIC: [u32; 2] = [0x0A32_4655, 0x9E5D_5157];
const MAGIC_END: u32 = 0x0AB1_6F30;
/// The block says which kind of chip it is for.
const FOR_A_FAMILY: u32 = 0x2000;
const PAYLOAD: u32 = 256;

fn number(bytes: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]])
}

/// What a UF2 file would write.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Shape {
    pub family: u32,
    /// The first address, and the one after the last.
    pub from: u32,
    pub to: u32,
    pub blocks: u32,
}

/// Looks at every block. Only plain, complete files for one chip pass.
pub fn check(file: &[u8]) -> Result<Shape, Stop> {
    let blocks = file.len() / SECTOR;
    if blocks == 0 || !file.len().is_multiple_of(SECTOR) {
        return Err(Stop::DamagedFile);
    }
    let family = number(file, 28);
    let mut shape = Shape { family, from: u32::MAX, to: 0, blocks: blocks as u32 };
    for (i, block) in file.as_chunks::<SECTOR>().0.iter().enumerate() {
        let [start, second, flags, at, bytes, this, all, kind] = std::array::from_fn(|n| number(block, n * 4));
        let good = [start, second] == MAGIC
            && number(block, SECTOR - 4) == MAGIC_END
            && flags == FOR_A_FAMILY
            && bytes == PAYLOAD
            && at.is_multiple_of(PAYLOAD)
            && at >= shape.to
            && at.checked_add(PAYLOAD).is_some()
            && (this, all) == (i as u32, shape.blocks)
            && kind == family;
        if !good {
            return Err(Stop::DamagedFile);
        }
        shape.from = shape.from.min(at);
        shape.to = shape.to.max(at + PAYLOAD);
    }
    Ok(shape)
}

/// The blocks from one address on, numbered from the start again. A copy from
/// the drive also holds the maker's radio software, which stays as it is.
pub fn from_address(file: &[u8], from: u32) -> Vec<u8> {
    let kept: Vec<&[u8; SECTOR]> = file.as_chunks().0.iter().filter(|b| number(*b, 12) >= from).collect();
    let all = (kept.len() as u32).to_le_bytes();
    let mut out = Vec::with_capacity(kept.len() * SECTOR);
    for (i, block) in kept.into_iter().enumerate() {
        out.extend_from_slice(&block[..20]);
        out.extend_from_slice(&(i as u32).to_le_bytes());
        out.extend_from_slice(&all);
        out.extend_from_slice(&block[28..]);
    }
    out
}

/// A drive, sector by sector.
pub trait Sectors {
    fn read(&mut self, first: u32, many: u32) -> io::Result<Vec<u8>>;
}

/// The little that has to be known about FAT16 to find a file on it.
pub struct Drive<S> {
    sectors: S,
    /// Some drives have a table of parts before everything else.
    start: u32,
    per_cluster: u32,
    table: u32,
    folder: u32,
    entries: u32,
    data: u32,
    clusters: u32,
}

impl<S: Sectors> Drive<S> {
    /// `None` if this isn't the kind of drive that a radio makes up.
    pub fn open(mut sectors: S) -> io::Result<Option<Drive<S>>> {
        let mut start = 0;
        let mut first = sectors.read(0, 1)?;
        if first.len() == SECTOR && matches!(first[446 + 4], 0x04 | 0x06 | 0x0E) && first[11..13] != [0, 2] {
            start = number(&first, 446 + 8);
            // Never far behind the table on the drives this is for.
            if (1..=8192).contains(&start) {
                first = sectors.read(start, 1)?;
            }
        }
        if first.len() != SECTOR || first[510..] != [0x55, 0xAA] {
            return Ok(None);
        }
        let short = |at: usize| u32::from(u16::from_le_bytes([first[at], first[at + 1]]));
        let (per_cluster, reserved, tables, entries) =
            (u32::from(first[13]), short(14), u32::from(first[16]), short(17));
        let all = if short(19) > 0 { short(19) } else { number(&first, 32) };
        let per_table = short(22);
        let sane = short(11) == SECTOR as u32
            && per_cluster.is_power_of_two()
            && (1..=64).contains(&reserved)
            && (1..=2).contains(&tables)
            && (16..=1024).contains(&entries)
            && (1..=256 + 8).contains(&per_table);
        if !sane {
            return Ok(None);
        }
        let folder = reserved + tables * per_table;
        let data = folder + (entries * 32).div_ceil(SECTOR as u32);
        let clusters = all.saturating_sub(data) / per_cluster;
        // Fewer would be FAT12, more FAT32.
        if !(4085..65525).contains(&clusters) {
            return Ok(None);
        }
        let [table, folder, data] = [reserved, folder, data].map(|s| s + start);
        Ok(Some(Drive { sectors, start, per_cluster, table, folder, entries, data, clusters }))
    }

    /// The first sector of the part with the files.
    pub fn start(&self) -> u32 {
        self.start
    }

    /// Reads a file by its name, such as `INFO_UF2.TXT`. `None` if it isn't
    /// there or larger than expected.
    pub fn file(&mut self, name: &str, largest: usize) -> io::Result<Option<Vec<u8>>> {
        let (stem, ending) = name.split_once('.').unwrap_or((name, ""));
        let wanted = format!("{stem:<8}{ending:<3}").to_ascii_uppercase().into_bytes();
        let folder = self.sectors.read(self.folder, (self.entries * 32).div_ceil(SECTOR as u32))?;
        let entry = folder.as_chunks::<32>().0.iter().take_while(|e| e[0] != 0).find(|e| {
            // Names of the drive itself and parts of long names look similar.
            e[..11] == wanted[..] && e[11] & 0x18 == 0
        });
        let Some(entry) = entry else { return Ok(None) };
        let size = number(entry, 28) as usize;
        if size > largest {
            return Ok(None);
        }
        let mut cluster = u32::from(u16::from_le_bytes([entry[26], entry[27]]));
        let bytes = self.per_cluster as usize * SECTOR;
        let mut out = Vec::with_capacity(size);
        let mut table = (u32::MAX, Vec::new());
        while out.len() < size {
            if !(2..self.clusters + 2).contains(&cluster) {
                return Ok(None);
            }
            // Files on these drives are in one piece, so many clusters can be
            // read at once.
            let first = cluster;
            let mut many = 1;
            loop {
                let sector = self.table + cluster * 2 / SECTOR as u32;
                if table.0 != sector {
                    table = (sector, self.sectors.read(sector, 1)?);
                }
                let at = (cluster * 2) as usize % SECTOR;
                let next = u32::from(u16::from_le_bytes([table.1[at], table.1[at + 1]]));
                let more = next == cluster + 1 && many * bytes < 64 * 1024 && out.len() + many * bytes < size;
                cluster = next;
                if !more {
                    break;
                }
                many += 1;
            }
            let start = self.data + (first - 2) * self.per_cluster;
            out.extend(self.sectors.read(start, many as u32 * self.per_cluster)?);
        }
        out.truncate(size);
        Ok(Some(out))
    }

    pub fn into_sectors(self) -> S {
        self.sectors
    }
}

/// What the loader says about itself in `INFO_UF2.TXT`.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Info {
    pub loader: String,
    pub model: String,
    pub board: String,
    /// Such as "7.3.0".
    pub soft_device: Option<String>,
    pub chip: Option<Chip>,
}

impl Info {
    pub fn read(text: &[u8]) -> Info {
        let text = String::from_utf8_lossy(text);
        let value = |name: &str| {
            let found = text.lines().find_map(|l| l.trim().strip_prefix(name)?.strip_prefix(':'));
            found.map(|v| v.trim().chars().filter(|c| !c.is_control()).take(80).collect::<String>())
        };
        let soft_device = value("SoftDevice").and_then(|v| Some(v.strip_prefix("S140")?.trim().to_string()));
        let board = value("Board-ID").unwrap_or_default();
        let chip = match board.as_str() {
            "RPI-RP2" => Some(Chip::Rp2040),
            "RP2350" => Some(Chip::Rp2350),
            _ => value("SoftDevice").map(|_| Chip::Nrf52840),
        };
        Info {
            loader: text.lines().next().unwrap_or_default().trim().chars().take(80).collect(),
            model: value("Model").unwrap_or_default(),
            board,
            soft_device: soft_device.filter(|v| !v.is_empty()),
            chip,
        }
    }
}

/// Where the program starts on an nRF52840, behind the maker's radio software.
/// Both projects only use these two versions of it.
pub fn program_start(soft_device: &str) -> Option<u32> {
    match soft_device {
        "6.1.1" => Some(0x2_6000),
        "7.3.0" => Some(0x2_7000),
        _ => None,
    }
}

/// Where a write goes on the drive. The place doesn't matter to the loader,
/// but the computer reads what is around a write that doesn't fill a whole
/// page. Far behind the last file there are only zeros, so nothing old is
/// sent along by accident.
pub const WRITE_AT: u32 = 16384;

/// A pretend drive, laid out like the real ones. For the preview and tests.
pub fn pretend_drive(files: &[(&str, &[u8])]) -> Vec<u8> {
    const TOTAL: u32 = 65801;
    let (table, folder, data) = (1usize, 517usize, 521usize);
    let mut out = vec![0u8; TOTAL as usize * SECTOR];
    out[..3].copy_from_slice(&[0xEB, 0x3C, 0x90]);
    out[11..13].copy_from_slice(&512u16.to_le_bytes());
    out[13] = 1;
    out[14..16].copy_from_slice(&1u16.to_le_bytes());
    out[16] = 2;
    out[17..19].copy_from_slice(&64u16.to_le_bytes());
    out[22..24].copy_from_slice(&258u16.to_le_bytes());
    out[32..36].copy_from_slice(&TOTAL.to_le_bytes());
    out[510..512].copy_from_slice(&[0x55, 0xAA]);
    let mut entries = vec![(*b"LIFEBOAT   ", 0x08u8, 0u16, 0u32)];
    let mut next = 2usize;
    for (name, bytes) in files {
        let (stem, ending) = name.split_once('.').unwrap_or((name, ""));
        let mut short = [b' '; 11];
        short[..stem.len()].copy_from_slice(stem.as_bytes());
        short[8..8 + ending.len()].copy_from_slice(ending.as_bytes());
        entries.push((short, 0x01, next as u16, bytes.len() as u32));
        let many = bytes.len().div_ceil(SECTOR);
        for i in 0..many {
            let link = if i + 1 == many { 0xFFFF } else { (next + i + 1) as u16 };
            for copy in 0..2 {
                let at = (table + copy * 258) * SECTOR + (next + i) * 2;
                out[at..at + 2].copy_from_slice(&link.to_le_bytes());
            }
        }
        let at = (data + next - 2) * SECTOR;
        out[at..at + bytes.len()].copy_from_slice(bytes);
        next += many;
    }
    for (i, (name, kind, cluster, bytes)) in entries.into_iter().enumerate() {
        let at = folder * SECTOR + i * 32;
        out[at..at + 11].copy_from_slice(&name);
        out[at + 11] = kind;
        out[at + 26..at + 28].copy_from_slice(&cluster.to_le_bytes());
        out[at + 28..at + 32].copy_from_slice(&bytes.to_le_bytes());
    }
    out
}

/// Turns memory into a UF2 file.
pub fn make(family: u32, from: u32, memory: &[u8]) -> Vec<u8> {
    let all = memory.len().div_ceil(PAYLOAD as usize) as u32;
    let mut out = Vec::with_capacity(all as usize * SECTOR);
    for (i, chunk) in memory.chunks(PAYLOAD as usize).enumerate() {
        let i = i as u32;
        for n in [MAGIC[0], MAGIC[1], FOR_A_FAMILY, from + i * PAYLOAD, PAYLOAD, i, all, family] {
            out.extend(n.to_le_bytes());
        }
        out.extend(chunk);
        out.resize((i as usize + 1) * SECTOR - 4, 0);
        out.extend(MAGIC_END.to_le_bytes());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Memory(Vec<u8>, u32);

    impl Sectors for Memory {
        fn read(&mut self, first: u32, many: u32) -> io::Result<Vec<u8>> {
            self.1 += 1;
            let at = first as usize * SECTOR;
            Ok(self.0[at..at + many as usize * SECTOR].to_vec())
        }
    }

    const NRF: u32 = 0xADA5_2840;

    fn memory(bytes: usize) -> Vec<u8> {
        (0..bytes).map(|i| (i / 256 + i % 7) as u8).collect()
    }

    #[test]
    fn a_good_file_passes_and_any_change_to_its_frame_does_not() {
        let file = make(NRF, 0x27000, &memory(1000));
        assert_eq!(check(&file), Ok(Shape { family: NRF, from: 0x27000, to: 0x27400, blocks: 4 }));
        assert_eq!(check(&file[..1500]), Err(Stop::DamagedFile));
        assert_eq!(check(&file[..1024]), Err(Stop::DamagedFile), "two blocks are missing");
        assert_eq!(check(&[]), Err(Stop::DamagedFile));
        for at in [0, 5, 8, 12, 16, 20, 24, 28, 508, 512 + 28, 1024 + 13] {
            let mut bad = file.clone();
            bad[at] ^= 0x11;
            assert_eq!(check(&bad), Err(Stop::DamagedFile), "byte {at}");
        }
    }

    #[test]
    fn a_copy_goes_back_without_the_makers_part() {
        let copy = make(0x239A_0029, 0x1000, &memory(0x40000));
        let back = from_address(&copy, 0x27000);
        let shape = check(&back).unwrap();
        assert_eq!((shape.from, shape.to, shape.family), (0x27000, 0x41000, 0x239A_0029));
        assert_eq!(back.len(), 0x1A000 / 256 * SECTOR);
        assert_eq!(&back[32..32 + 256], &memory(0x40000)[0x26000..0x26100]);
    }

    #[test]
    fn files_are_found_on_the_drive() {
        let info = b"UF2 Bootloader 0.9.2\r\nModel: Seeed Solar\r\nBoard-ID: Seeed_Solar\r\nSoftDevice: S140 7.3.0\r\n";
        let current = make(NRF, 0x1000, &memory(300_000));
        let image = pretend_drive(&[("INFO_UF2.TXT", info), ("INDEX.HTM", b"<html>"), ("CURRENT.UF2", &current)]);
        let mut drive = Drive::open(Memory(image.clone(), 0)).unwrap().unwrap();
        assert_eq!(drive.file("INFO_UF2.TXT", 4096).unwrap().unwrap(), info);
        assert_eq!(drive.file("CURRENT.UF2", 1 << 22).unwrap().unwrap(), current);
        assert_eq!(drive.file("CURRENT.UF2", 1000).unwrap(), None, "larger than expected");
        assert_eq!(drive.file("NOTHING.TXT", 1000).unwrap(), None);
        assert_eq!(drive.file("LIFEBOAT", 1000).unwrap(), None, "that is the drive's own name");
        assert!(drive.into_sectors().1 < 40, "large files are read in large pieces");

        // The same drive as the second thing on a larger one.
        let mut table = vec![0u8; SECTOR];
        table[446 + 4] = 0x0E;
        table[446 + 8..446 + 12].copy_from_slice(&1u32.to_le_bytes());
        table[510..].copy_from_slice(&[0x55, 0xAA]);
        table.extend(&image);
        let mut drive = Drive::open(Memory(table, 0)).unwrap().unwrap();
        assert_eq!(drive.start(), 1);
        assert_eq!(drive.file("CURRENT.UF2", 1 << 22).unwrap().unwrap(), current);

        // A chain that leads nowhere ends the reading instead of looping.
        let mut bad = image;
        for copy in [1, 259] {
            bad[copy * SECTOR + 4 * 2..copy * SECTOR + 4 * 2 + 2].copy_from_slice(&[0, 0]);
        }
        assert_eq!(Drive::open(Memory(bad, 0)).unwrap().unwrap().file("CURRENT.UF2", 1 << 22).unwrap(), None);
    }

    #[test]
    fn other_drives_are_left_alone() {
        assert!(Drive::open(Memory(vec![0; 1024], 0)).unwrap().is_none());
        // An ordinary stick with a table of parts.
        let mut stick = vec![0xF6; 1024];
        stick[510..512].copy_from_slice(&[0x55, 0xAA]);
        assert!(Drive::open(Memory(stick, 0)).unwrap().is_none());
    }

    #[test]
    fn the_loader_says_what_it_is() {
        let nrf = Info::read(b"UF2 Bootloader 0.6.1 lib/nrfx (v2.0.0)\r\nModel: LilyGo T-Echo\r\nBoard-ID: nRF52840-TEcho-v1\r\nDate: Oct 2021\r\nSoftDevice: S140 6.1.1\r\n");
        assert_eq!((nrf.chip, nrf.soft_device.as_deref()), (Some(Chip::Nrf52840), Some("6.1.1")));
        assert_eq!((nrf.model.as_str(), nrf.board.as_str()), ("LilyGo T-Echo", "nRF52840-TEcho-v1"));
        let bare = Info::read(b"UF2 Bootloader 0.9\nBoard-ID: X\nSoftDevice: not found\n");
        assert_eq!((bare.chip, bare.soft_device), (Some(Chip::Nrf52840), None));
        let pico = Info::read(b"UF2 Bootloader v3.0\nModel: Raspberry Pi RP2\nBoard-ID: RPI-RP2\n");
        assert_eq!((pico.chip, pico.loader.as_str()), (Some(Chip::Rp2040), "UF2 Bootloader v3.0"));
        assert_eq!(
            Info::read(b"UF2 Bootloader v1.0\nModel: Raspberry Pi RP2350\nBoard-ID: RP2350\n").chip,
            Some(Chip::Rp2350)
        );
        assert_eq!(Info::read(b"\xff\xfe").chip, None);
    }
}
