//! Reads street maps in the PMTiles format, version 3.
//!
//! One file holds the whole map as small squares. Zoom 0 is the world in one
//! square, and each further zoom cuts every square into four. An index in the
//! file says where each square is, so a phone gets the few that it shows.
//!
//! The format: https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md

use crate::proto::varint;
use std::fs::File;
use std::io::{self, ErrorKind};
use std::os::unix::fs::FileExt;
use std::path::Path;
use std::sync::Mutex;

/// From this zoom on, a map has every street and house. Maps that end sooner
/// only give an overview.
pub const STREETS: u8 = 12;

const HEAD: usize = 127;
/// No index comes near this, and a damaged file mustn't fill the memory.
const LARGEST_INDEX: u64 = 16 << 20;
const LARGEST_TILE: u64 = 8 << 20;
/// Parts of the index that stay in memory. A walk over the map needs few.
const KEPT: usize = 24;

/// One street map.
pub struct Map {
    file: File,
    index: Vec<Entry>,
    leaves: u64,
    tiles: u64,
    pub zooms: (u8, u8),
    /// West, south, east and north end, in degrees.
    pub bounds: [f64; 4],
    /// The day that it shows, such as "2026-12-23", if it says so.
    pub day: Option<String>,
    /// The parts of the index that were read last, the newest at the end.
    kept: Mutex<Vec<(u64, Vec<Entry>)>>,
}

/// Where a square or a further part of the index is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Entry {
    id: u64,
    /// So many squares in a row look the same, such as the sea. Zero means
    /// that this leads to a part of the index.
    run: u64,
    bytes: u64,
    at: u64,
}

fn broken(what: &str) -> io::Error {
    io::Error::new(ErrorKind::InvalidData, format!("the map is damaged: {what}"))
}

impl Map {
    pub fn open(path: &Path) -> io::Result<Map> {
        let file = File::open(path)?;
        let mut head = [0; HEAD];
        file.read_exact_at(&mut head, 0)?;
        if head[..8] != *b"PMTiles\x03" {
            return Err(broken("this is another kind of file"));
        }
        let long = |i: usize| u64::from_le_bytes(std::array::from_fn(|n| head[8 + i * 8 + n]));
        let degrees = |i: usize| f64::from(i32::from_le_bytes(std::array::from_fn(|n| head[102 + i * 4 + n]))) / 1e7;
        // Both the index and the squares are packed with gzip, and the squares
        // are vector tiles. Nothing else is in use here.
        if (head[97], head[98], head[99]) != (2, 2, 1) {
            return Err(broken("it is packed in another way"));
        }
        let index = directory(&file, long(0), long(1))?;
        let bounds = [0, 1, 2, 3].map(degrees);
        let zooms = (head[100], head[101]);
        if zooms.0 > zooms.1 || zooms.1 > 24 {
            return Err(broken("its zooms make no sense"));
        }
        let day = about(&file, long(2), long(3));
        Ok(Map { index, leaves: long(4), tiles: long(6), zooms, bounds, day, kept: Mutex::default(), file })
    }

    /// One square, still packed with gzip the way browsers take it. `None` if
    /// the map has nothing there.
    pub fn tile(&self, z: u8, x: u32, y: u32) -> io::Result<Option<Vec<u8>>> {
        let Some(id) = id(z, x, y) else { return Ok(None) };
        let mut found = find(&self.index, id);
        // The index is two parts deep, and never more than four.
        for _ in 0..4 {
            let Some(e) = found else { return Ok(None) };
            if e.run > 0 {
                return self.packed(e).map(Some);
            }
            found = self.further(e, id)?;
        }
        Err(broken("its index leads nowhere"))
    }

    fn packed(&self, e: Entry) -> io::Result<Vec<u8>> {
        if e.bytes > LARGEST_TILE {
            return Err(broken("a square is too large"));
        }
        let mut out = vec![0; e.bytes as usize];
        self.file.read_exact_at(&mut out, self.tiles.saturating_add(e.at))?;
        Ok(out)
    }

    fn further(&self, e: Entry, id: u64) -> io::Result<Option<Entry>> {
        let mut kept = self.kept.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(i) = kept.iter().position(|(at, _)| *at == e.at) {
            let part = kept.remove(i);
            kept.push(part);
        } else {
            let part = directory(&self.file, self.leaves.saturating_add(e.at), e.bytes)?;
            if kept.len() >= KEPT {
                kept.remove(0);
            }
            kept.push((e.at, part));
        }
        Ok(kept.last().and_then(|(_, part)| find(part, id)))
    }

    /// All squares of one zoom, unpacked, in the order of the file. Squares
    /// that look the same come once for each place. For making the list of
    /// places.
    pub fn each(&self, zoom: u8, mut take: impl FnMut(u32, u32, &[u8])) -> io::Result<()> {
        let (first, end) = (start_of(zoom), start_of(zoom + 1));
        let mut parts = vec![self.index.clone().into_iter()];
        while let Some(part) = parts.last_mut() {
            let Some(e) = part.next() else {
                parts.pop();
                continue;
            };
            if e.run == 0 {
                let next = part.as_slice().first().map_or(u64::MAX, |n| n.id);
                if e.id < end && next > first {
                    if parts.len() > 4 {
                        return Err(broken("its index has no end"));
                    }
                    parts.push(directory(&self.file, self.leaves.saturating_add(e.at), e.bytes)?.into_iter());
                }
                continue;
            }
            let (from, to) = (e.id.max(first), e.id.saturating_add(e.run).min(end));
            if from < to {
                let tile = unpack(&self.packed(e)?, LARGEST_TILE as usize * 4)?;
                for id in from..to {
                    let (x, y) = place(zoom, id - first);
                    take(x, y, &tile);
                }
            }
        }
        Ok(())
    }
}

/// The program that made the map notes how old its data is.
fn about(file: &File, at: u64, bytes: u64) -> Option<String> {
    let mut packed = vec![0; bytes.min(1 << 20) as usize];
    file.read_exact_at(&mut packed, at).ok()?;
    let about: serde_json::Value = serde_json::from_slice(&unpack(&packed, 4 << 20).ok()?).ok()?;
    let time: jiff::Timestamp = about.get("planetiler:osm:osmosisreplicationtime")?.as_str()?.parse().ok()?;
    Some(time.to_string()[..10].to_string())
}

fn find(part: &[Entry], id: u64) -> Option<Entry> {
    let after = part.partition_point(|e| e.id <= id);
    let e = part[..after].last()?;
    (e.run == 0 || id - e.id < e.run).then_some(*e)
}

/// Reads one part of the index: a list of numbers, all of the first kind, then
/// all of the next.
fn directory(file: &File, at: u64, bytes: u64) -> io::Result<Vec<Entry>> {
    if bytes > LARGEST_INDEX {
        return Err(broken("its index is too large"));
    }
    let mut packed = vec![0; bytes as usize];
    file.read_exact_at(&mut packed, at)?;
    let plain = unpack(&packed, LARGEST_INDEX as usize)?;
    read_index(&plain).ok_or_else(|| broken("its index makes no sense"))
}

fn read_index(mut plain: &[u8]) -> Option<Vec<Entry>> {
    let mut next = || varint(&mut plain);
    let many = usize::try_from(next()?).ok()?;
    // Each entry takes four bytes or more.
    if many > LARGEST_INDEX as usize / 4 {
        return None;
    }
    let mut out = Vec::with_capacity(many);
    let mut id = 0u64;
    for _ in 0..many {
        id = id.checked_add(next()?)?;
        out.push(Entry { id, run: 0, bytes: 0, at: 0 });
    }
    for e in &mut out {
        e.run = next()?;
    }
    for e in &mut out {
        e.bytes = next()?;
    }
    for i in 0..many {
        // Zero means right behind the one before.
        out[i].at = match (next()?, i) {
            (0, 0) => return None,
            (0, _) => out[i - 1].at.checked_add(out[i - 1].bytes)?,
            (at, _) => at - 1,
        };
    }
    Some(out)
}

/// A square from the first map that has it, unpacked.
pub fn unpacked(maps: &[Map], zoom: u8, x: u32, y: u32) -> io::Result<Option<Vec<u8>>> {
    for map in maps.iter().filter(|m| (m.zooms.0..=m.zooms.1).contains(&zoom)) {
        if let Some(packed) = map.tile(zoom, x, y)? {
            return unpack(&packed, LARGEST_TILE as usize * 4).map(Some);
        }
    }
    Ok(None)
}

/// Unpacks gzip.
pub fn unpack(packed: &[u8], most: usize) -> io::Result<Vec<u8>> {
    let bad = || broken("something in it can't be unpacked");
    // The maps are written without any of the optional parts of the head.
    let [0x1F, 0x8B, 8, 0, _, _, _, _, _, _, body @ ..] = packed else { return Err(bad()) };
    let (body, end) = body.split_last_chunk::<8>().ok_or_else(bad)?;
    let plain = miniz_oxide::inflate::decompress_to_vec_with_limit(body, most).map_err(|_| bad())?;
    let sum = u32::from_le_bytes([end[0], end[1], end[2], end[3]]);
    if crc32fast::hash(&plain) == sum { Ok(plain) } else { Err(bad()) }
}

/// Packs with gzip, as the squares of a map are.
pub fn pack(plain: &[u8]) -> Vec<u8> {
    let mut out = vec![0x1F, 0x8B, 8, 0, 0, 0, 0, 0, 0, 255];
    out.extend(miniz_oxide::deflate::compress_to_vec(plain, 6));
    out.extend(crc32fast::hash(plain).to_le_bytes());
    out.extend((plain.len() as u32).to_le_bytes());
    out
}

/// The first number of a zoom.
fn start_of(zoom: u8) -> u64 {
    ((1u64 << (2 * u32::from(zoom))) - 1) / 3
}

/// The number of a square. They are counted along a line that winds through
/// the whole zoom, so neighbours are close together in the file.
fn id(z: u8, x: u32, y: u32) -> Option<u64> {
    if z > 24 || x >> z != 0 || y >> z != 0 {
        return None;
    }
    let (mut x, mut y, mut along) = (u64::from(x), u64::from(y), 0);
    for half in (0..z).rev().map(|i| 1u64 << i) {
        let (right, low) = (x & half != 0, y & half != 0);
        along += half * half * ((3 * u64::from(right)) ^ u64::from(low));
        (x, y) = turn(half, x & (half - 1), y & (half - 1), right, low);
    }
    Some(start_of(z) + along)
}

/// The line runs through each quarter in another direction.
fn turn(half: u64, x: u64, y: u64, right: bool, low: bool) -> (u64, u64) {
    match (right, low) {
        (_, true) => (x, y),
        (true, false) => (half - 1 - y, half - 1 - x),
        (false, false) => (y, x),
    }
}

/// The square with this number within its zoom.
fn place(z: u8, along: u64) -> (u32, u32) {
    let (mut x, mut y) = (0, 0);
    for i in 0..z {
        let half = 1u64 << i;
        let quarter = along >> (2 * i) & 3;
        let (right, low) = (quarter >= 2, quarter == 1 || quarter == 2);
        (x, y) = turn(half, x, y, right, low);
        x += if right { half } else { 0 };
        y += if low { half } else { 0 };
    }
    (x as u32, y as u32)
}

/// The square around a point, and where in it the point is, from 0 to 1.
pub fn square(zoom: u8, lat: f64, lon: f64) -> (u32, u32, f64, f64) {
    let many = f64::from(1u32 << zoom);
    let x = (lon + 180.0) / 360.0 * many;
    let y = (1.0 - lat.to_radians().tan().asinh() / std::f64::consts::PI) / 2.0 * many;
    let whole = |v: f64| v.floor().clamp(0.0, many - 1.0);
    (whole(x) as u32, whole(y) as u32, x - whole(x), y - whole(y))
}

/// The point at a place in a square, as latitude and longitude.
pub fn point(zoom: u8, x: u32, y: u32, right: f64, down: f64) -> (f64, f64) {
    let many = f64::from(1u32 << zoom);
    let lon = (f64::from(x) + right) / many * 360.0 - 180.0;
    let lat = (std::f64::consts::PI * (1.0 - 2.0 * (f64::from(y) + down) / many)).sinh().atan().to_degrees();
    (lat, lon)
}

/// Makes a small map for tests: squares of any zoom with their contents.
pub fn pretend(squares: &[(u8, u32, u32, Vec<u8>)]) -> Vec<u8> {
    let number = |mut n: u64, out: &mut Vec<u8>| {
        while n > 0x7F {
            out.push(n as u8 | 0x80);
            n >>= 7;
        }
        out.push(n as u8);
    };
    let list = |entries: &[Entry]| {
        let mut out = Vec::new();
        number(entries.len() as u64, &mut out);
        let mut last = 0;
        for e in entries {
            number(e.id - last, &mut out);
            last = e.id;
        }
        entries.iter().for_each(|e| number(e.run, &mut out));
        entries.iter().for_each(|e| number(e.bytes, &mut out));
        for (i, e) in entries.iter().enumerate() {
            let behind = i > 0 && e.at == entries[i - 1].at + entries[i - 1].bytes;
            number(if behind { 0 } else { e.at + 1 }, &mut out);
        }
        pack(&out)
    };
    let mut squares: Vec<_> = squares.iter().filter_map(|(z, x, y, p)| Some((id(*z, *x, *y)?, pack(p)))).collect();
    squares.sort();
    let (mut entries, mut tiles) = (Vec::new(), Vec::new());
    for (id, packed) in squares {
        entries.push(Entry { id, run: 1, bytes: packed.len() as u64, at: tiles.len() as u64 });
        tiles.extend(packed);
    }
    // Three in each part of the index, like a large map.
    let (mut leaves, mut first) = (Vec::new(), Vec::new());
    for part in entries.chunks(3) {
        let packed = list(part);
        first.push(Entry { id: part[0].id, run: 0, bytes: packed.len() as u64, at: leaves.len() as u64 });
        leaves.extend(packed);
    }
    let first = list(&first);
    let about = pack(br#"{"planetiler:osm:osmosisreplicationtime": "2026-12-23T04:00:00Z"}"#);
    let (index, behind) = (HEAD as u64, HEAD as u64 + first.len() as u64);
    let end = behind + about.len() as u64;
    let places = [
        index,
        first.len() as u64,
        behind,
        about.len() as u64,
        end,
        leaves.len() as u64,
        end + leaves.len() as u64,
        tiles.len() as u64,
        0,
        0,
        0,
    ];
    let mut out = b"PMTiles\x03".to_vec();
    places.iter().for_each(|n| out.extend(n.to_le_bytes()));
    out.extend([1, 2, 2, 1, 0, 15]);
    [-38.9, 42.3, -30.1, 45.7].iter().for_each(|d: &f64| out.extend(((d * 1e7) as i32).to_le_bytes()));
    out.extend([11, 0, 0, 0, 0, 0, 0, 0, 0]);
    [out, first, about, leaves, tiles].concat()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn squares_are_numbered_like_the_format_says() {
        // From the format's own examples.
        for (z, x, y, number) in [
            (0, 0, 0, 0),
            (1, 0, 0, 1),
            (1, 0, 1, 2),
            (1, 1, 1, 3),
            (1, 1, 0, 4),
            (2, 0, 0, 5),
            (12, 3423, 1763, 19_078_479),
        ] {
            assert_eq!(id(z, x, y), Some(number), "{z}/{x}/{y}");
            assert_eq!(place(z, number - start_of(z)), (x, y), "{number}");
        }
        for z in 0..6 {
            for along in 0..1u64 << (2 * z) {
                let (x, y) = place(z, along);
                assert_eq!(id(z, x, y), Some(start_of(z) + along));
            }
        }
        assert_eq!(id(3, 8, 0), None);
        assert_eq!(id(200, 0, 0), None);
    }

    #[test]
    fn a_point_and_its_square_belong_together() {
        let (x, y, right, down) = square(15, 44.6125, -32.3456);
        assert_eq!((x, y), (13439, 11837));
        let (lat, lon) = point(15, x, y, right, down);
        assert!((lat - 44.6125).abs() < 1e-9 && (lon + 32.3456).abs() < 1e-9);
        assert_eq!(square(3, 90.0, 200.0).0, 7, "beyond the end is still on the map");
    }

    fn squares() -> Vec<(u8, u32, u32, Vec<u8>)> {
        let all = (0..=4u8).flat_map(|z| (0..1u32 << z).flat_map(move |x| (0..1u32 << z).map(move |y| (z, x, y))));
        all.filter(|(z, x, y)| *z < 4 || (x + y) % 3 == 0)
            .map(|(z, x, y)| (z, x, y, format!("{z}/{x}/{y} ").repeat(50).into_bytes()))
            .collect()
    }

    #[test]
    fn every_square_is_found() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("map.pmtiles");
        std::fs::write(&path, pretend(&squares())).unwrap();
        let map = Map::open(&path).unwrap();
        assert_eq!((map.zooms, map.bounds), ((0, 15), [-38.9, 42.3, -30.1, 45.7]));
        assert_eq!(map.day.as_deref(), Some("2026-12-23"));
        for (z, x, y, plain) in squares() {
            assert_eq!(unpack(&map.tile(z, x, y).unwrap().unwrap(), 1 << 20).unwrap(), plain, "{z}/{x}/{y}");
        }
        assert_eq!(map.tile(4, 0, 1).unwrap(), None);
        assert_eq!(map.tile(5, 0, 0).unwrap(), None);
        assert_eq!(map.tile(2, 4, 0).unwrap(), None);
        assert!(map.kept.lock().unwrap().len() <= KEPT);
        let mut seen = Vec::new();
        map.each(4, |x, y, plain| seen.push((4u8, x, y, plain.to_vec()))).unwrap();
        seen.sort();
        assert_eq!(seen, squares().into_iter().filter(|s| s.0 == 4).collect::<Vec<_>>());
    }

    #[test]
    fn a_damaged_map_is_an_error_and_not_a_crash() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("map.pmtiles");
        let good = pretend(&squares());
        for at in (0..good.len()).step_by(7) {
            for value in [0, 0xFF, good[at] ^ 0x40] {
                let mut bad = good.clone();
                bad[at] = value;
                std::fs::write(&path, &bad).unwrap();
                let Ok(map) = Map::open(&path) else { continue };
                for (z, x, y) in [(0, 0, 0), (3, 7, 7), (4, 0, 0), (4, 15, 15)] {
                    let _ = map.tile(z, x, y);
                }
            }
        }
        std::fs::write(&path, &good[..good.len() / 2]).unwrap();
        assert!(Map::open(&path).is_err() || Map::open(&path).unwrap().tile(4, 15, 15).is_err());
        std::fs::write(&path, b"%PDF-1.7").unwrap();
        assert!(Map::open(&path).is_err());
    }
}
