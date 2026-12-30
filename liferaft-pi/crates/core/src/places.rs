//! Streets and places by name, so that people find them on the map.
//!
//! The list is made from the maps on the owner's computer, with
//! `liferaft new-places`. It is a plain text file with one line for each
//! place: its name and town the way people type them, its kind, where it is,
//! and both names the way they are written. The hub reads through the file for
//! every question, which takes a moment and no memory.

mod corner;
mod typed;

use crate::search::one_slip;
use crate::square::{Point, Shape, Thing, layers};
use crate::tiles::{self, Map};
use memchr::memmem::Finder;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::File;
use std::io::{self, ErrorKind, Write};
use std::os::unix::fs::FileExt;
use typed::{ENDS, kind_in, plain};
pub use typed::{meant, shelter, zip};

const FIRST: &str = "Life Raft places 1\n";
const PIECE: usize = 1 << 20;

/// Kinds of places, and what the map calls them. Whatever isn't here isn't on
/// the list: nobody looks for a street lamp by name.
const KINDS: [(&str, &[&str]); 33] = [
    ("hospital", &["hospital"]),
    ("clinic", &["clinic", "doctors"]),
    ("dentist", &["dentist"]),
    ("pharmacy", &["pharmacy", "chemist"]),
    ("fire", &["fire_station"]),
    ("police", &["police"]),
    ("food", &["supermarket", "convenience", "greengrocer", "grocery", "food_bank", "food", "market"]),
    ("water", &["drinking_water", "water_point"]),
    ("fuel", &["fuel"]),
    ("charging", &["charging_station"]),
    ("car", &["car_repair", "tyres", "car_parts"]),
    ("school", &["school", "kindergarten", "childcare"]),
    ("eat", &["restaurant", "fast_food", "cafe", "food_court", "bakery", "deli"]),
    (
        "community",
        &["community_centre", "library", "townhall", "social_facility", "courthouse", "social_centre", "nature_centre"],
    ),
    ("sports", &["sports_centre", "sports_hall"]),
    ("worship", &["place_of_worship"]),
    ("toilets", &["toilets"]),
    ("station", &["station", "bus_station", "halt", "ferry_terminal", "subway"]),
    ("bus", &["bus_stop"]),
    ("vet", &["veterinary", "animal_shelter"]),
    ("hardware", &["doityourself", "hardware", "garden_centre", "trade", "building_supply"]),
    ("hotel", &["hotel", "motel", "hostel", "camp_site"]),
    ("laundry", &["laundry"]),
    ("bank", &["bank"]),
    ("post", &["post_office"]),
    ("airport", &["aerodrome"]),
    ("college", &["university", "college"]),
    (
        "store",
        &[
            "department_store",
            "mall",
            "marketplace",
            "retail",
            "variety_store",
            "wholesale",
            "electronics",
            "outdoor",
            "charity",
            "second_hand",
        ],
    ),
    ("park", &["park", "nature_reserve", "recreation_ground", "marina", "greenery"]),
    ("lake", &["water"]),
    ("museum", &["museum", "stadium", "theatre"]),
    ("area", &["residential"]),
    // Only looked up, never on the list.
    ("corner", &[]),
];
/// These are worth a walk even if nobody gave them a name.
const NAMELESS: [&str; 4] = ["water", "toilets", "bus", "charging"];
/// The map calls these wholesale dealers, like those for floors and nails.
const LARGE: [&str; 4] = ["Costco", "BJ's", "Sam's Club", "Restaurant Depot"];

/// What kind of place it is, by what the map calls it.
pub fn kind(tag: &str) -> Option<&'static str> {
    KINDS.iter().find(|(_, tags)| tags.contains(&tag)).map(|(kind, _)| *kind)
}

/// A name that people can type.
fn name(thing: &Thing) -> Option<String> {
    thing.name().filter(|name| !plain(name).is_empty())
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Spot {
    pub lat: f64,
    pub lon: f64,
}

/// The middle of a made-up town far out in the Atlantic. Tests and pretend
/// radios are there.
pub const NOWHERE: Spot = Spot { lat: 44.6125, lon: -32.3456 };

impl Spot {
    pub fn new(lat: f64, lon: f64) -> Option<Spot> {
        ((-85.0..=85.0).contains(&lat) && (-180.0..=180.0).contains(&lon)).then_some(Spot { lat, lon })
    }

    /// Reads "44.6125,-32.3456".
    pub fn read(text: &str) -> Option<Spot> {
        let (lat, lon) = text.split_once(',')?;
        Spot::new(lat.trim().parse().ok()?, lon.trim().parse().ok()?)
    }

    /// Reads what a compass or another map shows: "44.6125, -32.3456",
    /// "44.6125° N, 32.3456° W" or "44°36'45" N 32°20'44" W".
    pub fn typed(text: &str) -> Option<Spot> {
        let letters: String = text.chars().filter(|c| c.is_alphabetic()).collect::<String>().to_uppercase();
        // The O is for oeste, which is west.
        if !matches!(letters.as_str(), "" | "NW" | "NE" | "SW" | "SE" | "NO" | "SO") || !text.contains(['.', '°']) {
            return None;
        }
        let digits = |c: char| c.is_ascii_digit() || matches!(c, '.' | '-');
        let numbers = text.split(|c| !digits(c)).filter(|t| !t.is_empty()).map(|t| t.parse::<f64>().ok());
        let numbers: Vec<f64> = numbers.collect::<Option<_>>()?;
        if !matches!(numbers.len(), 2 | 4 | 6) {
            return None;
        }
        let (lat, lon) = numbers.split_at(numbers.len() / 2);
        if lat[1..].iter().chain(&lon[1..]).any(|n| !(0.0..60.0).contains(n)) {
            return None;
        }
        // Minutes and seconds are parts of sixty.
        let degrees = |parts: &[f64], other_side: bool| {
            let size = parts.iter().rev().fold(0.0, |rest, n| n.abs() + rest / 60.0);
            if other_side || parts[0] < 0.0 { -size } else { size }
        };
        Spot::new(degrees(lat, letters.starts_with('S')), degrees(lon, letters.ends_with(['W', 'O'])))
    }

    /// How far it is to the other spot in a straight line, in miles, and which
    /// way: 0 is north, 2 east, 4 south and 6 west. Good enough up to a few
    /// hundred miles.
    pub fn to(self, other: Spot) -> (f64, usize) {
        const DEGREE: f64 = 69.09;
        let north = (other.lat - self.lat) * DEGREE;
        let east = (other.lon - self.lon) * DEGREE * ((self.lat + other.lat) / 2.0).to_radians().cos();
        let eighth = (east.atan2(north).to_degrees() / 45.0).round() as i32;
        (north.hypot(east), eighth.rem_euclid(8) as usize)
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Place {
    /// Empty for a water tap that nobody has named.
    pub name: String,
    pub kind: String,
    pub town: String,
    pub at: Spot,
    pub miles: f64,
    /// See [`Spot::to`].
    pub way: usize,
}

/// Setup and guest search sample complete rows at both ends. This cannot
/// establish coverage, validate an unsampled middle or identify the source map.
pub fn list_has_rows(file: &File) -> io::Result<bool> {
    let damaged = || io::Error::new(ErrorKind::InvalidData, "the list of places is damaged");
    let mut header = [0; FIRST.len()];
    file.read_exact_at(&mut header, 0)?;
    if header != FIRST.as_bytes() {
        return Err(damaged());
    }
    let size = file.metadata()?.len();
    let body = size.checked_sub(FIRST.len() as u64).ok_or_else(damaged)?;
    if body == 0 {
        return Ok(false);
    }

    // Usually two small reads. Allow a long boundary row up to the search
    // reader's own limit. Don't split UTF-8 characters at a sample boundary.
    for limit in [4096, PIECE + 1] {
        let len = body.min(limit as u64) as usize;
        let mut buf = vec![0; len];
        file.read_exact_at(&mut buf, FIRST.len() as u64)?;
        if len as u64 == body {
            return if valid_rows(&buf) { Ok(true) } else { Err(damaged()) };
        }
        if let Some(end) = buf.iter().rposition(|&b| b == b'\n') {
            if !valid_rows(&buf[..=end]) {
                return Err(damaged());
            }
            file.read_exact_at(&mut buf, size - len as u64)?;
            if let Some(start) = buf[..len - 1].iter().position(|&b| b == b'\n') {
                return if valid_rows(&buf[start + 1..]) { Ok(true) } else { Err(damaged()) };
            }
        }
    }
    Err(damaged())
}

fn valid_rows(bytes: &[u8]) -> bool {
    let Ok(text) = std::str::from_utf8(bytes) else { return false };
    let Some(rows) = text.strip_suffix('\n') else { return false };
    rows.split('\n').all(|line| {
        let mut fields = line.split('\t');
        let (Some(typed), Some(_), Some(kind), Some(lat), Some(lon), Some(name), Some(_)) =
            (fields.next(), fields.next(), fields.next(), fields.next(), fields.next(), fields.next(), fields.next())
        else {
            return false;
        };
        line.len() < PIECE
            && fields.next().is_none()
            && (matches!(kind, "town" | "street") || KINDS.iter().any(|&(k, _)| k == kind && k != "corner"))
            && (NAMELESS.contains(&kind) || (!typed.trim().is_empty() && !name.trim().is_empty()))
            && lat.parse().ok().zip(lon.parse().ok()).and_then(|(lat, lon)| Spot::new(lat, lon)).is_some()
    })
}

/// Reads the list piece by piece. Every piece is made of whole lines.
fn pieces(file: &File, mut take: impl FnMut(&str)) -> io::Result<()> {
    let odd = || io::Error::new(ErrorKind::InvalidData, "the list of places is damaged");
    let (mut at, mut buffer, mut first) = (0, vec![0; PIECE], true);
    loop {
        let mut have = 0;
        while have < buffer.len() {
            match file.read_at(&mut buffer[have..], at + have as u64)? {
                0 => break,
                n => have += n,
            }
        }
        if have == 0 {
            return if first { Err(odd()) } else { Ok(()) };
        }
        let end = buffer[..have].iter().rposition(|b| *b == b'\n').ok_or_else(odd)? + 1;
        let mut text = std::str::from_utf8(&buffer[..end]).map_err(|_| odd())?;
        if first {
            text = text.strip_prefix(FIRST).ok_or_else(odd)?;
            first = false;
        }
        take(text);
        at += end as u64;
    }
}

/// The columns of one line.
struct Row<'a> {
    name: &'a str,
    town: &'a str,
    rest: &'a str,
}

impl<'a> Row<'a> {
    /// The line around a place in the text.
    fn around(text: &'a str, at: usize) -> Option<(Row<'a>, usize)> {
        let start = text[..at].rfind('\n').map_or(0, |i| i + 1);
        let end = at + text[at..].find('\n')?;
        let (name, rest) = text[start..end].split_once('\t')?;
        let (town, rest) = rest.split_once('\t')?;
        Some((Row { name, town, rest }, end))
    }

    fn kind(&self) -> &'a str {
        self.rest.split('\t').next().unwrap_or_default()
    }

    fn place(&self, from: Spot) -> Option<Place> {
        let mut rest = self.rest.split('\t');
        let (kind, lat, lon) = (rest.next()?, rest.next()?.parse().ok()?, rest.next()?.parse().ok()?);
        let at = Spot::new(lat, lon)?;
        let (miles, way) = from.to(at);
        Some(Place { name: rest.next()?.into(), kind: kind.into(), town: rest.next()?.into(), at, miles, way })
    }
}

/// Where some words are in a text.
fn finds<'t>(text: &'t str, words: &str) -> impl Iterator<Item = usize> + use<'t> {
    let finder = Finder::new(words.as_bytes()).into_owned();
    let mut at = 0;
    std::iter::from_fn(move || {
        let found = at + finder.find(text.as_bytes().get(at..)?)?;
        at = found + 1;
        Some(found)
    })
}

/// Whether some word in the text begins with this one, and whether that is all
/// of the word.
fn has(text: &str, word: &str) -> [bool; 2] {
    let mut found = [false; 2];
    for (at, _) in text.match_indices(word) {
        found[0] = true;
        found[1] |= text[at + word.len()..].bytes().next().is_none_or(|b| b == b' ');
    }
    found
}

/// Words the way they stand on the list, each with a space in front.
struct Words {
    typed: String,
    each: Vec<String>,
}

impl Words {
    fn new(words: &[&str]) -> Words {
        // More words than this are no name.
        let each: Vec<String> = words.iter().take(8).map(|w| format!(" {w}")).collect();
        Words { typed: each.concat(), each }
    }

    /// How badly a name fits. A place with a name that fits half as well has
    /// to be twice as near.
    fn misfit(&self, row: &Row) -> Option<f64> {
        if row.name == self.typed {
            return Some(1.0);
        }
        // A word can be half typed, but Main Street comes before Maine Street.
        let whole = |fits: [bool; 2], fine: f64| if fits[1] { fine } else { fine * 1.5 };
        let mut all = [true, true];
        let (mut some, mut with_town) = (false, [true, true]);
        for word in &self.each {
            let (name, town) = (has(row.name, word), has(row.town, word));
            some |= name[0];
            for i in 0..2 {
                all[i] &= name[i];
                with_town[i] &= name[i] || town[i];
            }
        }
        if all[0] {
            return Some(whole(all, if row.name.starts_with(&self.typed) { 3.0 } else { 6.0 }));
        }
        (some && with_town[0]).then(|| whole(with_town, 15.0))
    }
}

/// What somebody looks for.
struct Wish {
    all: Words,
    /// The kind of place that the words begin or end with, and the others.
    kind: Option<(&'static str, Words)>,
}

impl Wish {
    fn new(words: &[&str]) -> Wish {
        let kind = kind_in(words).filter(|(_, rest)| !rest.is_empty());
        Wish { all: Words::new(words), kind: kind.map(|(kind, rest)| (kind, Words::new(&rest))) }
    }

    fn misfit(&self, row: &Row) -> Option<f64> {
        // Bus stops are called like the streets that they are on.
        let asked = self.kind.as_ref().map_or("", |(kind, _)| kind);
        let bus = if row.kind() == "bus" && asked != "bus" { 3.0 } else { 1.0 };
        let plain = self.all.misfit(row).map(|m| m * bus);
        let Some((kind, rest)) = &self.kind else { return plain };
        if row.kind() != *kind {
            // An animal hospital is a poor answer to "Willowbrook hospital".
            return plain.map(|m| if m > 1.0 { m * 3.0 } else { m });
        }
        let in_town = || rest.each.iter().all(|w| has(row.town, w)[1]).then_some(15.0);
        // "Giant food" is the grocery store called Giant.
        let as_kind = rest.misfit(row).map(|m| f64::max(m, 1.5)).or_else(in_town);
        plain.into_iter().chain(as_kind).min_by(f64::total_cmp)
    }

    /// A word that every good line has. The longest one is in the fewest.
    fn rare(&self) -> Option<&str> {
        let words = self.kind.as_ref().map_or(&self.all, |(_, rest)| rest);
        words.each.iter().max_by_key(|w| w.len()).map(String::as_str).filter(|w| w.len() > 2)
    }
}

/// Whoever types the name of a town may well mean one that is farther away.
fn effort(place: &Place) -> f64 {
    1.0 + if place.kind == "town" { place.miles / 4.0 } else { place.miles }
}

struct Hit {
    /// The lower the better.
    score: f64,
    /// It is called just what was typed, or it is of the kind and in the town
    /// that was typed.
    sure: bool,
    place: Place,
}

/// What a search has found.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Found {
    pub places: Vec<Place>,
    /// Nothing is called that. The names of these are a part of it.
    pub close: bool,
    /// The words without a slip, if nothing fits what was typed.
    pub corrected: Option<String>,
}

/// Within so many miles, a place that fits is likely the right one.
const NEARBY: f64 = 15.0;

/// Looks for a name, a kind of place in a town, an address or a corner. What
/// fits best and is near comes first.
pub fn search(maps: &[Map], lists: &[File], typed: &str, from: Spot, most: usize) -> io::Result<Found> {
    let corners = match typed::corner(typed) {
        Some(streets) => corners(maps, lists, &streets, from)?,
        None => vec![],
    };
    let line = plain(typed);
    let words: Vec<&str> = line.split_whitespace().collect();
    let good = |hits: &[Hit]| hits.iter().any(|h| h.sure || h.place.miles <= NEARBY);
    let mut hits = named(lists, &words, from, most)?;
    // The list has no numbers of houses, states and ZIP codes.
    let bare = typed::bare(&words);
    if bare.last() != words.last() || (!good(&hits) && bare != words) {
        hits.extend(named(lists, &bare, from, most)?);
    }
    let mut found = Found::default();
    if corners.is_empty() && !good(&hits) {
        let mended = if hits.is_empty() { mend(lists, &bare, from)? } else { None };
        if let Some(line) = mended {
            let words: Vec<&str> = line.split_whitespace().collect();
            hits = named(lists, &words, from, most)?;
            if let Some(kind) = typed::meant(&line) {
                hits.extend(near(lists, kind, from, most)?.into_iter().map(|p| Hit {
                    score: p.miles,
                    sure: true,
                    place: p,
                }));
            }
            found.corrected = (!hits.is_empty()).then_some(line);
        }
        if !good(&hits) {
            let close = inside(lists, &bare, from)?;
            found.close = hits.is_empty() && !close.is_empty();
            hits.extend(close);
        }
    }
    sort(&mut hits);
    found.places = once(corners.into_iter().chain(hits.into_iter().map(|h| h.place)), most);
    Ok(found)
}

fn sort(hits: &mut [Hit]) {
    hits.sort_by(|a, b| a.score.total_cmp(&b.score));
}

/// The corners of two streets.
fn corners(maps: &[Map], lists: &[File], streets: &[String; 2], from: Spot) -> io::Result<Vec<Place>> {
    let mut found = Vec::new();
    for street in streets {
        let line = plain(street);
        let words: Vec<&str> = line.split_whitespace().collect();
        let look = |words: &[&str]| {
            let (mut hits, _) = look(lists, &Wish { all: Words::new(words), kind: None }, from, 200)?;
            hits.retain(|h| h.place.kind == "street");
            Ok::<_, io::Error>(hits)
        };
        let mut hits = look(&typed::bare(&words))?;
        if hits.is_empty() {
            hits = look(&words)?;
        }
        found.push(hits);
    }
    corner::corners(maps, &found[0], &found[1], from)
}

/// Places with that name, or with that name in that town. For a kind of place
/// and a town, also the nearest ones around the middle of the town.
fn named(lists: &[File], words: &[&str], from: Spot, most: usize) -> io::Result<Vec<Hit>> {
    let wish = Wish::new(words);
    let (mut hits, town) = look(lists, &wish, from, most)?;
    // Colby Lake is one lake, and not all that are near Colby.
    if let (Some((kind, _)), Some(town), false) = (&wish.kind, town, hits.iter().any(|h| h.sure)) {
        for mut place in near(lists, kind, town, most)?.into_iter().take_while(|p| p.miles <= NEARBY) {
            let score = 10.0 * effort(&place);
            (place.miles, place.way) = from.to(place.at);
            hits.push(Hit { score, sure: true, place });
        }
    }
    Ok(hits)
}

/// Goes through the lists once. Also gives the town, if a town is all that was
/// typed with a kind of place.
fn look(lists: &[File], wish: &Wish, from: Spot, most: usize) -> io::Result<(Vec<Hit>, Option<Spot>)> {
    let Some(rare) = wish.rare() else { return Ok((vec![], None)) };
    let (mut hits, mut town) = (Vec::new(), None::<(f64, Spot)>);
    let mut piece = |text: &str| {
        let mut done = 0;
        for at in finds(text, rare) {
            if at < done {
                continue;
            }
            let Some((row, end)) = Row::around(text, at) else { continue };
            done = end;
            if let Some((_, rest)) = &wish.kind
                && row.name == rest.typed
                && matches!(row.kind(), "town" | "area")
                && let Some(place) = row.place(from)
                && town.is_none_or(|(least, _)| effort(&place) < least)
            {
                town = Some((effort(&place), place.at));
            }
            if let Some(misfit) = wish.misfit(&row)
                && let Some(place) = row.place(from)
            {
                hits.push(Hit { score: misfit * effort(&place), sure: misfit <= 1.5, place });
            }
        }
        // A short word can be in very many lines.
        if hits.len() > most * 50 {
            sort(&mut hits);
            hits.truncate(most * 2);
        }
    };
    for list in lists {
        pieces(list, &mut piece)?;
    }
    sort(&mut hits);
    // The same place can be on two maps.
    hits.truncate(most * 2);
    Ok((hits, town.map(|(_, at)| at)))
}

/// Places whose whole name is somewhere in what was typed, such as the street
/// in "bakery on Hawthorn Road". Only the best one of each name, as nobody can
/// tell which of the names is the right one, and nothing small that is far away.
fn inside(lists: &[File], words: &[&str], from: Spot) -> io::Result<Vec<Hit>> {
    let words: Vec<&str> = words.iter().copied().filter(|w| !typed::small(w)).take(8).collect();
    let is = |name: &str, word: &str| name.split_whitespace().any(|n| n == word);
    let mut hits = Vec::new();
    let mut piece = |text: &str| {
        for word in words.iter().filter(|w| w.len() > 1 && !ENDS.contains(w)) {
            // Names stand at the start of a line.
            let first = text.starts_with(&format!(" {word}")).then_some(0);
            for at in first.into_iter().chain(finds(text, &format!("\n {word}")).map(|at| at + 1)) {
                let Some((row, _)) = Row::around(text, at) else { continue };
                let known = |n: &str| words.contains(&n) || ENDS.contains(&n);
                let told = words.iter().filter(|w| is(row.name, w) || is(row.town, w)).count();
                if told * 2 >= words.len()
                    && row.name.split_whitespace().all(known)
                    && let Some(place) = row.place(from)
                {
                    let missing = words.len() as f64 / told as f64;
                    hits.push(Hit { score: 10.0 * missing * missing * effort(&place), sure: false, place });
                }
            }
        }
        if hits.len() > 5000 {
            sort(&mut hits);
            hits.truncate(100);
        }
    };
    for list in lists {
        pieces(list, &mut piece)?;
    }
    hits.retain(|h| h.place.kind == "town" || h.place.miles <= NEARBY);
    sort(&mut hits);
    let mut names = HashSet::new();
    hits.retain(|h| names.insert(h.place.name.clone()) || h.place.kind == "town");
    Ok(hits)
}

/// The words again, with those that are in no name replaced by the nearest one
/// that is a slip away.
fn mend(lists: &[File], words: &[&str], from: Spot) -> io::Result<Option<String>> {
    struct Slip<'a> {
        word: &'a str,
        letters: Vec<char>,
        known: bool,
        /// What it could be, and how likely that is.
        meant: HashMap<String, f64>,
    }
    let mut slips: Vec<Slip> = words
        .iter()
        .take(8)
        .map(|word| {
            let letters: Vec<char> = word.chars().collect();
            let known = letters.len() < 4 || word.contains(|c: char| c.is_ascii_digit()) || typed::small(word);
            Slip { word, letters, known, meant: HashMap::new() }
        })
        .collect();
    let mut weigh = |word: &str, weight: &dyn Fn() -> f64| {
        for slip in slips.iter_mut().filter(|s| !s.known && word.as_bytes().first() == s.word.as_bytes().first()) {
            if word.starts_with(slip.word) {
                slip.known = true;
            } else if one_slip(&slip.letters, word) {
                *slip.meant.entry(word.into()).or_default() += weight();
            }
        }
    };
    typed::kind_words().for_each(|word| weigh(word, &|| 1.0));
    for list in lists {
        pieces(list, |text| {
            let mut start = 0;
            for end in finds(text, "\n") {
                let name = text[start..end].split('\t').next().unwrap_or_default();
                let weight =
                    || Row::around(text, start).and_then(|r| r.0.place(from)).map_or(0.0, |p| 1.0 / effort(&p));
                name.split_whitespace().for_each(|word| weigh(word, &weight));
                start = end + 1;
            }
        })?;
    }
    let mut mended = false;
    let line = slips.iter().map(|slip| {
        let best = slip.meant.iter().filter(|_| !slip.known).max_by(|a, b| a.1.total_cmp(b.1).then(b.0.cmp(a.0)));
        mended |= best.is_some();
        best.map_or(slip.word, |(word, _)| word)
    });
    let line = line.collect::<Vec<_>>().join(" ");
    Ok(mended.then_some(line))
}

/// How far apart two places with the same name are at least.
fn apart(kind: &str, name: &str) -> f64 {
    match kind {
        "town" => 5.0,
        "corner" => 0.15,
        _ if name.is_empty() => 0.01,
        _ => 0.3,
    }
}

/// Takes the first ones, and a place that is on two maps only once.
fn once(places: impl Iterator<Item = Place>, most: usize) -> Vec<Place> {
    let mut out: Vec<Place> = Vec::new();
    for p in places {
        let same = |o: &Place| o.kind == p.kind && o.name == p.name && o.at.to(p.at).0 <= apart(&p.kind, &p.name);
        if !out.iter().any(same) {
            out.push(p);
        }
        if out.len() == most {
            break;
        }
    }
    out
}

/// The nearest places of one kind.
pub fn near(lists: &[File], kind: &str, from: Spot, most: usize) -> io::Result<Vec<Place>> {
    if !KINDS.iter().any(|(k, _)| *k == kind) {
        return Ok(vec![]);
    }
    let column = format!("\t{kind}\t");
    let mut found: Vec<Place> = Vec::new();
    for list in lists {
        pieces(list, |text| {
            let rows = finds(text, &column).filter_map(|at| Row::around(text, at + 1));
            found.extend(rows.filter_map(|(row, _)| row.place(from)));
            found.sort_by(|a, b| a.miles.total_cmp(&b.miles));
            found.truncate(most * 2);
        })?;
    }
    Ok(once(found.into_iter(), most))
}

// ------------------------------------------------------------ making the list

/// Collects the names on a map.
#[derive(Default)]
pub struct Maker {
    towns: Vec<Town>,
    others: Vec<(String, &'static str, Spot)>,
    streets: BTreeMap<String, Vec<Spot>>,
    rivers: BTreeMap<String, Vec<Spot>>,
    seen: HashMap<(String, &'static str), Vec<Spot>>,
}

struct Town {
    name: String,
    at: Spot,
    /// How far its name reaches, compared with that of a hamlet.
    reach: f64,
}

impl Maker {
    /// Takes in one square of a map. From a map that only gives an overview,
    /// `towns` is all there is to take.
    pub fn square(&mut self, zoom: u8, x: u32, y: u32, square: &[u8], only_towns: bool) {
        for layer in layers(square) {
            let take: fn(&mut Maker, &Thing, Spot) = match layer.name {
                b"places" => Maker::town,
                b"pois" if !only_towns => Maker::other,
                b"roads" if !only_towns => Maker::street,
                b"water" if !only_towns => Maker::river,
                _ => continue,
            };
            for thing in layer.things() {
                // Whatever crosses the edge is in the next square as well.
                let inside = |(a, b): &Point| (0.0..1.0).contains(a) && (0.0..1.0).contains(b);
                let points: Vec<_> = thing.parts().into_iter().flatten().filter(inside).collect();
                let Some((right, down)) = points.get(points.len() / 2) else { continue };
                let (lat, lon) = tiles::point(zoom, x, y, *right, *down);
                take(self, &thing, Spot { lat, lon });
            }
        }
    }

    /// Maps often have a place twice: as a point and as a building, or on
    /// two maps.
    fn new_here(&mut self, name: &str, kind: &'static str, at: Spot) -> bool {
        let apart = apart(kind, name);
        let known = self.seen.entry((name.into(), kind)).or_default();
        let new = known.iter().all(|k| k.to(at).0 > apart);
        if new {
            known.push(at);
        }
        new
    }

    fn town(&mut self, thing: &Thing, at: Spot) {
        let Some(name) = name(thing) else { return };
        let reach = match (thing.word("kind"), thing.word("kind_detail")) {
            ("locality", "city") => 5.0,
            ("locality", "town") => 4.0,
            ("locality", "village") => 3.0,
            ("locality", _) => 1.0,
            ("neighbourhood" | "macrohood", _) => 0.0,
            _ => return,
        };
        if reach == 0.0 {
            if self.new_here(&name, "area", at) {
                self.others.push((name, "area", at));
            }
        } else if self.new_here(&name, "town", at) {
            self.towns.push(Town { name, at, reach });
        }
    }

    fn other(&mut self, thing: &Thing, at: Spot) {
        let large = |n: String| LARGE.iter().any(|l| n.starts_with(l));
        let tag = match thing.word("kind") {
            "wholesale" if thing.name().is_some_and(large) => "supermarket",
            tag => tag,
        };
        let Some(kind) = kind(tag) else { return };
        let name = match name(thing) {
            Some(name) => name,
            None if NAMELESS.contains(&kind) => String::new(),
            None => return,
        };
        if self.new_here(&name, kind, at) {
            self.others.push((name, kind, at));
        }
    }

    fn street(&mut self, thing: &Thing, at: Spot) {
        if matches!(thing.word("kind"), "highway" | "major_road" | "minor_road" | "path")
            && let Some(name) = name(thing)
        {
            self.streets.entry(name).or_default().push(at);
        }
        // Many people know I-70 only by its number.
        if matches!(thing.word("kind"), "highway" | "major_road")
            && let Some(name) = thing.route()
        {
            self.streets.entry(name).or_default().push(at);
        }
    }

    /// Lakes have a point of their own.
    fn river(&mut self, thing: &Thing, at: Spot) {
        if thing.shape == Shape::Lines
            && let Some(name) = name(thing)
        {
            self.rivers.entry(name).or_default().push(at);
        }
    }

    /// Writes the list and says how many places are on it.
    pub fn finish(mut self, out: &mut dyn Write) -> io::Result<usize> {
        let names = Names::new(std::mem::take(&mut self.towns));
        out.write_all(FIRST.as_bytes())?;
        let mut many = 0;
        let mut line = |name: &str, kind: &str, at: Spot, town: &str| {
            many += 1;
            let near = plain(town);
            for typed in std::iter::once(plain(name)).chain(numbered(name)) {
                writeln!(out, "{typed}\t{near}\t{kind}\t{:.5}\t{:.5}\t{name}\t{town}", at.lat, at.lon)?;
            }
            Ok::<_, io::Error>(())
        };
        for town in &names.towns {
            // The larger town that it belongs to, if there is one.
            let larger = names.around(town.at, |t| t.reach > town.reach);
            line(&town.name, "town", town.at, larger)?;
        }
        for (name, kind, at) in &self.others {
            line(name, kind, *at, names.around(*at, |t| t.name != *name))?;
        }
        let streets = self.streets.iter().map(|(name, pieces)| (name, pieces, "street"));
        let rivers = self.rivers.iter().map(|(name, pieces)| (name, pieces, "lake"));
        for (name, pieces, kind) in streets.chain(rivers) {
            // One line for each town that it runs through.
            let mut by_town: BTreeMap<&str, Vec<Spot>> = BTreeMap::new();
            for at in pieces {
                by_town.entry(names.around(*at, |_| true)).or_default().push(*at);
            }
            for (town, spots) in by_town {
                let share = 1.0 / spots.len() as f64;
                let lat = spots.iter().map(|s| s.lat * share).sum();
                let lon = spots.iter().map(|s| s.lon * share).sum();
                let middle = Spot { lat, lon };
                // The middle of a curved street isn't on it.
                let near = |a: &&Spot, b: &&Spot| middle.to(**a).0.total_cmp(&middle.to(**b).0);
                if let Some(at) = spots.iter().min_by(near) {
                    line(name, kind, *at, town)?;
                }
            }
        }
        Ok(many)
    }
}

/// What else people call a road with a number.
fn numbered(name: &str) -> Vec<String> {
    let number = |n: &str| !n.is_empty() && n.len() <= 4 && n.starts_with(|c: char| c.is_ascii_digit());
    match name.split_once(['-', ' ']) {
        Some(("I", n)) if number(n) => vec![format!(" i{n}"), format!(" interstate {n}"), format!(" rte {n}")],
        Some((system, n)) if number(n) && system.len() == 2 && system.bytes().all(|b| b.is_ascii_uppercase()) => {
            vec![format!(" rte {n}"), format!(" hwy {n}")]
        }
        _ => vec![],
    }
}

/// Finds the town around a spot, with the towns sorted into a grid.
struct Names {
    towns: Vec<Town>,
    grid: HashMap<(i32, i32), Vec<usize>>,
}

/// About 14 miles, so the town that people mean is in the next field at most.
const FIELD: f64 = 0.2;

impl Names {
    fn new(towns: Vec<Town>) -> Names {
        let mut grid: HashMap<_, Vec<usize>> = HashMap::new();
        for (i, town) in towns.iter().enumerate() {
            grid.entry(Self::field(town.at)).or_default().push(i);
        }
        Names { towns, grid }
    }

    fn field(at: Spot) -> (i32, i32) {
        ((at.lat / FIELD).floor() as i32, (at.lon / FIELD).floor() as i32)
    }

    fn around(&self, at: Spot, good: impl Fn(&Town) -> bool) -> &str {
        let (row, column) = Self::field(at);
        let fields = (row - 1..=row + 1).flat_map(|r| (column - 1..=column + 1).map(move |c| (r, c)));
        let near = fields.filter_map(|f| self.grid.get(&f)).flatten().map(|i| &self.towns[*i]).filter(|t| good(t));
        let distance = |t: &&Town| at.to(t.at).0 / t.reach;
        near.min_by(|a, b| distance(a).total_cmp(&distance(b))).map_or("", |t| &t.name)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::square::pretend;
    use std::collections::HashSet;

    const HUB: Spot = NOWHERE;

    fn spot(lat: f64, lon: f64) -> Spot {
        Spot { lat, lon }
    }

    /// A layer, the words of one thing on it, and where it is.
    type Made = (&'static str, Vec<(&'static str, &'static str)>, Vec<Spot>);

    fn town(name: &'static str) -> Vec<(&'static str, &'static str)> {
        vec![("kind", "locality"), ("kind_detail", "city"), ("name", name)]
    }

    fn list() -> (tempfile::TempDir, [File; 1], usize) {
        made(&[
            ("places", town("Willowbrook"), vec![HUB]),
            ("places", town("Maplewood"), vec![spot(44.6636, -32.3557)]),
            ("places", vec![("kind", "neighbourhood"), ("name", "Birchwood")], vec![spot(44.6232, -32.3487)]),
            (
                "pois",
                vec![("kind", "hospital"), ("name", "Mercy Edgewater-Willowbrook")],
                vec![spot(44.5932, -32.3049)],
            ),
            ("pois", vec![("kind", "hospital"), ("name", "St. Mary's\tHospital")], vec![spot(44.6732, -32.4691)]),
            ("pois", vec![("kind", "street_lamp"), ("name", "Hawthorn lamp")], vec![HUB]),
            ("pois", vec![("kind", "drinking_water")], vec![spot(44.6132, -32.3377)]),
            ("pois", vec![("kind", "fire_station")], vec![HUB]),
            (
                "roads",
                vec![("kind", "minor_road"), ("name", "Hawthorn Road")],
                vec![spot(44.6032, -32.3421), spot(44.6127, -32.3426), spot(44.6232, -32.3428)],
            ),
            ("roads", vec![("kind", "minor_road"), ("name", "Hawthorn Road")], vec![spot(44.6622, -32.3454)]),
            ("roads", vec![("kind", "rail"), ("name", "Hawthorn Spur")], vec![HUB]),
            ("roads", vec![("kind", "major_road"), ("name", "Old Stone Mill Road")], vec![spot(44.6122, -32.3706)]),
        ])
    }

    fn made(things: &[Made]) -> (tempfile::TempDir, [File; 1], usize) {
        let mut maker = Maker::default();
        for (layer, words, spots) in things {
            // Each point goes into its own square, and neighbours see it too.
            for (x, y) in
                spots.iter().map(|s| tiles::square(15, s.lat, s.lon)).map(|s| (s.0, s.1)).collect::<HashSet<_>>()
            {
                let shape = if matches!(*layer, "roads" | "water") { Shape::Lines } else { Shape::Points };
                maker.square(15, x, y, &pretend(15, x, y, &[(layer, shape, words, spots)]), false);
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("places.txt");
        let many = maker.finish(&mut File::create(&path).unwrap()).unwrap();
        let file = File::open(path).unwrap();
        (dir, [file], many)
    }

    fn names(found: io::Result<Vec<Place>>) -> Vec<String> {
        found.unwrap().into_iter().map(|p| format!("{} ({}, {})", p.name, p.kind, p.town)).collect()
    }

    #[test]
    fn people_find_streets_and_places() {
        let (_dir, file, many) = list();
        assert_eq!(many, 9);
        let find = |typed: &str| names(search(&[], &file, typed, HUB, 10).map(|f| f.places));
        assert_eq!(find("hawthorn rd"), ["Hawthorn Road (street, Willowbrook)", "Hawthorn Road (street, Maplewood)"]);
        assert_eq!(find("HAWTHORN Road, Maplewood"), ["Hawthorn Road (street, Maplewood)"]);
        assert_eq!(find("4500 Hawthorn Road")[0], "Hawthorn Road (street, Willowbrook)", "a house number is no harm");
        assert_eq!(find("stone mill"), ["Old Stone Mill Road (street, Willowbrook)"]);
        assert_eq!(find("saint marys")[0], "St. Mary's Hospital (hospital, Maplewood)");
        assert_eq!(find("Willowbrook")[0], "Willowbrook (town, )", "the town itself comes first");
        assert_eq!(find("mercy"), ["Mercy Edgewater-Willowbrook (hospital, Willowbrook)"]);
        assert_eq!(find("birchwood"), ["Birchwood (area, Willowbrook)"]);
        for nothing in ["", " ", "a", "4500", "nowhere lane", "lamp", "spur", "\t\n", "far away from willowbrook"] {
            assert!(find(nothing).is_empty(), "{nothing:?}");
        }
        let close = search(&[], &file, "willowbrook nowhere", HUB, 10).unwrap();
        assert!(close.close && names(Ok(close.places)) == ["Willowbrook (town, )"]);
    }

    #[test]
    fn names_kinds_and_addresses_can_be_mixed() {
        let poi = |kind, name, lat, lon| ("pois", vec![("kind", kind), ("name", name)], vec![spot(lat, lon)]);
        let (_dir, file, _) = made(&[
            ("places", town("Willowbrook"), vec![HUB]),
            ("places", town("Colby"), vec![spot(44.6258, -32.4381)]),
            poi("supermarket", "Giant", 44.6152, -32.3469),
            poi("fuel", "Giant Food Gas", 44.1252, -32.7615),
            poi("wholesale", "Costco", 44.5722, -32.3563),
            poi("wholesale", "Costello Nail Supply", 44.5732, -32.3574),
            poi("veterinary", "Banfield Pet Hospital", 44.6082, -32.3268),
            poi("hospital", "Mercy Oakdale Hospital", 44.6902, -32.3903),
            poi("station", "Edgewater–Willowbrook", 44.5992, -32.3246),
            poi("bus_stop", "Hawthorn Rd & Meadow St", 44.6125, -32.3454),
            poi("water", "Colby Lake", 44.5962, -32.4680),
            poi("water", "Heron Pond", 44.6252, -32.4374),
            ("pois", vec![("kind", "charging_station")], vec![spot(44.6132, -32.3432)]),
            ("water", vec![("kind", "river"), ("name", "Otter Creek")], vec![spot(44.6128, -32.3640)]),
            ("roads", vec![("kind", "minor_road"), ("name", "Hawthorn Road")], vec![spot(44.6032, -32.3421)]),
            (
                "roads",
                vec![("kind", "highway"), ("network", "US:I"), ("shield_text", "70")],
                vec![spot(44.6122, -32.3377)],
            ),
            (
                "roads",
                vec![("kind", "major_road"), ("network", "US:OH"), ("shield_text", "318")],
                vec![spot(44.5912, -32.3782)],
            ),
        ]);
        let ask = |typed: &str| search(&[], &file, typed, HUB, 10).unwrap();
        let first = |typed: &str| names(Ok(ask(typed).places)).into_iter().next().unwrap_or_default();
        for (typed, found) in [
            ("giant food", "Giant (food, Willowbrook)"),
            ("costco wholesale", "Costco (food, Willowbrook)"),
            ("costello", "Costello Nail Supply (store, Willowbrook)"),
            // Nobody who is hurt wants the animal hospital down the road.
            ("Willowbrook hospital", "Mercy Oakdale Hospital (hospital, Colby)"),
            ("hospital in Colby, OH", "Mercy Oakdale Hospital (hospital, Colby)"),
            ("animal hospital willowbrook", "Banfield Pet Hospital (vet, Willowbrook)"),
            ("Edgewater Willowbrook metro", "Edgewater–Willowbrook (station, Willowbrook)"),
            ("2301 Hawthorn Rd, Willowbrook, OH 12345", "Hawthorn Road (street, Willowbrook)"),
            ("hawthorn & meadow", "Hawthorn Rd & Meadow St (bus, Willowbrook)"),
            ("bus stop hawthorn", "Hawthorn Rd & Meadow St (bus, Willowbrook)"),
            ("colby lake", "Colby Lake (lake, Colby)"),
            ("otter", "Otter Creek (lake, Willowbrook)"),
            ("charging willowbrook", " (charging, Willowbrook)"),
            ("I-70", "I-70 (street, Willowbrook)"),
            ("interstate 70", "I-70 (street, Willowbrook)"),
            ("Route 318", "OH 318 (street, Willowbrook)"),
            ("Willowbrook OH", "Willowbrook (town, )"),
        ] {
            assert_eq!(first(typed), found, "{typed}");
            assert!(!ask(typed).close && ask(typed).corrected.is_none(), "{typed}");
        }
        // One slip in a word that is in no name.
        for (typed, meant) in [("hawtorn road", "hawthorn rd"), ("costko", "costco"), ("hosptial", "hospital")] {
            assert_eq!(ask(typed).corrected.as_deref(), Some(meant));
        }
        assert_eq!(first("hosptial"), "Mercy Oakdale Hospital (hospital, Colby)");
        // Only a part of it is a name.
        let found = ask("bakery at 2300 hawthorn road");
        assert!(found.close && found.places[0].name == "Hawthorn Road" && found.corrected.is_none());
        let found = ask("nothing like it");
        assert_eq!(found, Found::default());
    }

    #[test]
    fn corners_are_where_streets_meet() {
        let road = |name| vec![("kind", "minor_road"), ("name", name)];
        let things = [
            ("places", town("Willowbrook"), vec![HUB]),
            (
                "roads",
                road("Hawthorn Road"),
                vec![spot(44.5932, -32.3432), spot(44.6132, -32.3432), spot(44.6332, -32.3443)],
            ),
            (
                "roads",
                road("Linden Road"),
                vec![spot(44.6284, -32.3596), spot(44.6284, -32.3443), spot(44.6283, -32.3158)],
            ),
            // Ends before it gets there.
            ("roads", road("Short Lane"), vec![spot(44.6032, -32.3431), spot(44.6032, -32.3377)]),
            ("roads", road("Lonely Lane"), vec![spot(44.6033, -32.3377), spot(44.6033, -32.3388)]),
        ];
        let (dir, file, _) = made(&things);
        let mut squares = Vec::new();
        for x in 6717..=6723 {
            for y in 5914..=5922 {
                let roads = things.iter().filter(|t| t.0 == "roads");
                let roads: Vec<_> =
                    roads.map(|(layer, words, spots)| (*layer, Shape::Lines, &words[..], &spots[..])).collect();
                squares.push((14, x, y, pretend(14, x, y, &roads)));
            }
        }
        let (x, y, ..) = tiles::square(14, HUB.lat, HUB.lon);
        assert!(squares.iter().any(|s| (s.1, s.2) == (x, y)), "{x} {y}");
        let path = dir.path().join("map");
        std::fs::write(&path, tiles::pretend(&squares)).unwrap();
        let maps = [Map::open(&path).unwrap()];
        let ask = |typed: &str| search(&maps, &file, typed, HUB, 10).unwrap();
        let expected = spot(44.6284, -32.34402);
        for typed in ["Hawthorn Rd & Linden Rd", "corner of Linden and Hawthorn, Willowbrook OH", "hawthorn con linden"]
        {
            let found = ask(typed);
            let corners: Vec<&Place> = found.places.iter().filter(|p| p.kind == "corner").collect();
            assert_eq!(corners.len(), 1, "{typed}: {found:?}");
            assert!(corners[0].at.to(expected).0 < 0.01 && corners[0].town == "Willowbrook", "{typed}: {found:?}");
            assert!(corners[0].name.contains(" & ") && found.places[0].kind == "corner" && !found.close, "{typed}");
        }
        assert_eq!(ask("hawthorn and short").places[0].name, "Hawthorn Road & Short Lane", "30 feet are close enough");
        // Streets that don't meet are shown one by one.
        let apart = ask("hawthorn and lonely");
        assert!(apart.close && apart.places.iter().all(|p| p.kind == "street") && apart.places.len() == 2, "{apart:?}");
        // Without the map there are still the streets.
        assert_eq!(search(&[], &file, "hawthorn & linden", HUB, 10).unwrap().places.len(), 2);
    }

    #[test]
    fn the_nearest_ones_come_first() {
        let (_dir, file, _) = list();
        let found = near(&file, "hospital", HUB, 10).unwrap();
        assert_eq!(found[0].name, "Mercy Edgewater-Willowbrook");
        assert!((found[0].miles - 2.4).abs() < 0.1 && found[0].way == 3, "southeast: {found:?}");
        assert_eq!(
            names(near(&file, "hospital", spot(44.6732, -32.4691), 1)),
            ["St. Mary's Hospital (hospital, Maplewood)"]
        );
        assert_eq!(names(near(&file, "water", HUB, 10)), [" (water, Willowbrook)"], "a tap needs no name");
        for kind in ["fire", "street", "town", "nonsense", ""] {
            assert!(near(&file, kind, HUB, 10).unwrap().is_empty(), "{kind}");
        }
    }

    #[test]
    fn two_maps_give_one_answer() {
        let (dir, [streets], _) = list();
        // The other map has the towns of a whole country.
        let towns = [("Willowbrook", HUB), ("Willowbrook", spot(45.6332, -46.02)), ("Hawthorn", spot(41.0, -42.0))];
        let mut maker = Maker::default();
        for (name, at) in towns {
            let (x, y, ..) = tiles::square(9, at.lat, at.lon);
            let words = [("kind", "locality"), ("kind_detail", "city"), ("name", name)];
            let lamp = [("kind", "hospital"), ("name", "Not from here")];
            let things = [("places", Shape::Points, &words[..], &[at][..]), ("pois", Shape::Points, &lamp, &[at])];
            maker.square(9, x, y, &pretend(9, x, y, &things), true);
        }
        let path = dir.path().join("towns.txt");
        assert_eq!(maker.finish(&mut File::create(&path).unwrap()).unwrap(), 3);
        let lists = [File::open(path).unwrap(), streets];
        let search = |typed: &str, most| search(&[], &lists, typed, HUB, most).unwrap().places;
        let found = search("willowbrook", 10);
        let towns: Vec<i32> = found.iter().filter(|p| p.kind == "town").map(|p| p.miles as i32).collect();
        assert_eq!(towns, [0, 670], "the same town once, and the other one of that name: {found:?}");
        // Its name fits better, but it is 550 miles away.
        let found = names(Ok(search("hawthorn", 10)));
        assert_eq!(found[0], "Hawthorn Road (street, Willowbrook)");
        assert_eq!(found[2], "Hawthorn (town, )");
        assert_eq!(search("willowbrook", 1).len(), 1);
    }

    #[test]
    fn distances_and_directions() {
        // In Berlin from the Brandenburg Gate to the Victory Column.
        let (miles, way) = spot(52.5163, 13.3777).to(spot(52.5145, 13.3501));
        assert!((miles - 1.17).abs() < 0.02 && way == 6, "{miles} {way}");
        for (i, (lat, lon)) in
            [(1., 0.), (1., 1.3), (0., 1.), (-1., 1.3), (-1., 0.), (-1., -1.3), (0., -1.), (1., -1.3)]
                .iter()
                .enumerate()
        {
            assert_eq!(HUB.to(spot(HUB.lat + lat / 100., HUB.lon + lon / 100.)).1, i);
        }
        assert_eq!(Spot::read("44.6125, -32.3456"), Some(HUB));
        for bad in ["", "44", "x,y", "91,0", "0,181", "NaN,0", "inf,0"] {
            assert_eq!(Spot::read(bad), None, "{bad}");
        }
    }

    #[test]
    fn numbers_from_a_compass_are_a_spot() {
        for good in [
            "44.6125, -32.3456",
            "44.6125 -32.3456",
            "44.6125° N, 32.3456° W",
            "44°36′45″ N  32°20′44.16″ W",
            "44° 36.75' N 32° 20.736' O",
        ] {
            let (miles, _) = Spot::typed(good).unwrap().to(HUB);
            assert!(miles < 0.01, "{good}: {miles}");
        }
        assert_eq!(Spot::typed("33.9 S 18.4 E"), Some(spot(-33.9, 18.4)));
        for name in [
            "",
            "4500 Hawthorn Road",
            "I-70 N",
            "12345",
            "70 270",
            "44.5",
            "1.2.3 4",
            "44.5 N",
            "44°70' N 32° W",
            "44.5 W 32.3 N",
        ] {
            assert_eq!(Spot::typed(name), None, "{name}");
        }
    }

    #[test]
    fn readiness_checks_complete_rows_without_moving_the_cursor() {
        use std::io::{Seek, SeekFrom};

        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("places.txt");
        let inspect = |body: &[u8]| {
            let bytes = [FIRST.as_bytes(), body].concat();
            std::fs::write(&path, &bytes).unwrap();
            let mut file = File::open(&path).unwrap();
            file.seek(SeekFrom::Start(3)).unwrap();
            let result = list_has_rows(&file);
            assert_eq!(file.stream_position().unwrap(), 3);
            assert_eq!(std::fs::read(&path).unwrap(), bytes);
            result
        };
        let row = " bay\t\ttown\t44.61250\t-32.34560\tBay\t\n";
        assert!(!inspect(b"").unwrap());
        assert!(inspect(row.as_bytes()).unwrap());
        assert!(inspect(b"\t\twater\t44.61250\t-32.34560\t\t\n").unwrap());
        for bad in [
            "\n",
            "unfinished\n",
            " bay\t\ttown\tNaN\t0\tBay\t\n",
            " bay\t\ttown\t0\t181\tBay\t\n",
            " bay\t\ttown\t0\t0\tBay\n",
            " bay\t\t\t0\t0\tBay\t\n",
        ] {
            assert!(inspect(bad.as_bytes()).is_err(), "{bad:?}");
        }
        assert!(inspect(b"\xff\n").is_err());
        let long = format!(" bay\t\ttown\t0\t0\t{}\t\n", "a".repeat(5000));
        assert!(inspect(format!("{long}{row}{long}").as_bytes()).unwrap());
        let many = row.repeat(500);
        assert!(inspect(many.as_bytes()).unwrap());
        for damaged in [format!("{many}unfinished\n"), format!("unfinished\n{many}"), format!("{row}\n{row}")] {
            assert!(inspect(damaged.as_bytes()).is_err());
        }
    }

    #[test]
    fn a_damaged_list_is_an_error() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("places.txt");
        for bad in ["", "something else\n", "Life Raft places 1", "Life Raft places 1\n word\t\t\t"] {
            std::fs::write(&path, bad).unwrap();
            assert!(search(&[], &[File::open(&path).unwrap()], "word", HUB, 5).is_err(), "{bad:?}");
        }
        std::fs::write(&path, "Life Raft places 1\n word\n word\ttown\n word\ttown\tstreet\tx\ty\tWord\tTown\n")
            .unwrap();
        assert_eq!(search(&[], &[File::open(&path).unwrap()], "word", HUB, 5).unwrap(), Found::default());
        // Squares that make no sense are skipped.
        let mut maker = Maker::default();
        let oak = [("kind", "minor_road"), ("name", "Oak")];
        let good = pretend(15, 13439, 11837, &[("roads", Shape::Lines, &oak, &[HUB])]);
        for at in 0..good.len() {
            for value in [0, 0xFF, good[at] ^ 0x10] {
                let mut bad = good.clone();
                bad[at] = value;
                maker.square(15, 13439, 11837, &bad, false);
            }
        }
    }
}
