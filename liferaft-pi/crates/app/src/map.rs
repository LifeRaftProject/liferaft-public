//! The street map, for guests and for the dashboard.
//!
//! The phone draws the map from squares that are sent just as they are in the
//! file, so the hub has little work with it. Until it has, and on phones that
//! can't, a picture from the hub is there, which can be moved with links.
//! Finding a street or the nearest water needs no scripts at all.

use crate::web::{self, Site};
use axum::body::{Body, Bytes};
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::Response;
use liferaft_core::lang::Lang;
use liferaft_core::locale::Units;
use liferaft_core::picture::{self, CLOSEST, FARTHEST, View};
use liferaft_core::places::{self, Found, Place, Spot};
use liferaft_core::tiles::{self, Map};
use minijinja::{Value, context};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;
use tokio::sync::Semaphore;

/// Kinds of places that one tap lists, by how much they matter.
const KINDS: [&str; 14] = [
    "water",
    "hospital",
    "pharmacy",
    "food",
    "fuel",
    "toilets",
    "fire",
    "police",
    "clinic",
    "school",
    "community",
    "station",
    "hardware",
    "vet",
];
const MOST: usize = 20;

/// How wide and how high a picture is.
type Size = (u16, u16);
const PHONE: Size = (360, 440);
const SCREEN: Size = (680, 480);
/// For the dashboard on a computer. The pages for guests are never that wide.
const DESK: Size = (920, 520);
/// For a sheet of paper. The more places are listed below it, the less room
/// there is.
const SHEETS: [Size; 3] = [(720, 800), (720, 640), (720, 470)];
const SIZES: [Size; 6] = [PHONE, SCREEN, DESK, SHEETS[0], SHEETS[1], SHEETS[2]];

/// Whoever wants a picture waits for a turn here, so that the hub never draws
/// more than two at once and stays quick for everybody else.
pub static DRAWING: Semaphore = Semaphore::const_new(2);
/// The most places on one picture, or people around a radio.
pub const PINS: usize = 100;
/// So many pictures stay at hand, because several people look at the same.
const AT_HAND: usize = 24;

/// All maps that a site may show, as one.
#[derive(Default)]
pub struct Maps {
    /// The one that reaches farthest comes first.
    maps: Vec<Map>,
    /// Streets and places, for the search.
    lists: Vec<File>,
    /// Another map gets another address, so phones can keep each square.
    version: String,
    /// The last pictures, with their addresses.
    pictures: Mutex<VecDeque<(String, Drawn)>>,
}

/// A picture as phones get it, and the signs that are on it.
#[derive(Clone)]
struct Drawn {
    packed: Bytes,
    signs: Vec<&'static str>,
}

/// A spot from which distances count, and what it is called.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Start {
    pub lat: f64,
    pub lon: f64,
    pub name: String,
}

impl Start {
    /// Reads "44.6125,-32.3456,Harbor Road". The name can be missing.
    pub fn read(text: &str) -> Option<Start> {
        let mut parts = text.splitn(3, ',');
        let spot = Spot::read(&format!("{},{}", parts.next()?, parts.next()?))?;
        let name = parts.next().unwrap_or_default().trim();
        let name = if name.is_empty() { written(spot) } else { name.chars().take(60).collect() };
        Some(Start { lat: spot.lat, lon: spot.lon, name })
    }

    fn written(&self) -> String {
        format!("{},{}", written(self.spot()), self.name)
    }

    /// For somebody who tells others where they are.
    pub fn for_a_text(&self) -> String {
        let at = written(self.spot());
        if self.name == at { at } else { format!("{} ({at})", self.name) }
    }

    fn spot(&self) -> Spot {
        Spot { lat: self.lat, lon: self.lon }
    }
}

/// Where the hub is, as far as anybody has said: the middle of the region that
/// the texts are about, or what the owner has picked on the map.
pub fn known(site: &Site, start: Option<&Start>) -> Option<Spot> {
    let r = &site.content.region;
    if r.known { Some(Spot { lat: r.lat, lon: r.lon }) } else { start.map(Start::spot) }
}

/// What somebody asked the map.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct Asked {
    q: String,
    kind: String,
    from: String,
    /// The radio whose people are on the dashboard's map.
    pub radio: String,
    /// The piece of the map that somebody moved to: its middle, and how close.
    at: String,
    z: String,
    /// People that a radio has heard from, instead of places.
    #[serde(skip)]
    pub people: Option<Vec<(String, Spot)>>,
    /// The page has room for the widest picture.
    #[serde(skip)]
    pub roomy: bool,
    /// The page is for a sheet of paper. That takes a moment, so wait for
    /// `DRAWING` first.
    #[serde(skip)]
    pub on_paper: bool,
}

impl Asked {
    /// The same question as the end of an address.
    pub fn again(&self) -> String {
        self.seen(&self.at, &self.z)
    }

    /// The same, but with another piece of the map.
    fn seen(&self, at: &str, z: &str) -> String {
        let all = [("q", &*self.q), ("kind", &self.kind), ("from", &self.from), ("radio", &self.radio)];
        let all = all.into_iter().chain([("at", at), ("z", z)]);
        let set = all.filter(|(_, v)| !v.is_empty()).map(|(k, v)| format!("{k}={}", web::encode(v)));
        let set = set.collect::<Vec<_>>().join("&");
        if set.is_empty() { set } else { format!("?{set}") }
    }

    /// The piece of the map that somebody moved to.
    fn piece(&self) -> Option<(Spot, f64)> {
        Some((Spot::read(&self.at)?, zoom(&self.z)?))
    }
}

/// How close a map is, in steps of a tenth.
fn zoom(text: &str) -> Option<f64> {
    let zoom = text.parse::<f64>().ok().filter(|z| z.is_finite())?;
    Some((zoom.clamp(FARTHEST, CLOSEST) * 10.0).round() / 10.0)
}

/// What the address of a picture says.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct Wish {
    size: String,
    at: String,
    z: String,
    from: String,
    pins: String,
    lang: String,
    /// "metric", or nothing.
    units: String,
}

/// A picture of the map.
struct Still {
    size: Size,
    view: View,
    from: Option<Spot>,
    pins: Vec<Spot>,
    lang: Lang,
    units: Units,
}

/// A picture of this size, with this in the middle.
fn view(size: Size, at: Spot, zoom: f64) -> View {
    View { at, zoom, wide: size.0.into(), high: size.1.into() }
}

impl Still {
    /// Everything has to be right. Otherwise the picture would show something
    /// else than the page says.
    fn read(wish: &Wish) -> Option<Still> {
        let size = SIZES.into_iter().find(|s| wish.size == format!("{}x{}", s.0, s.1))?;
        let from = if wish.from.is_empty() { None } else { Some(Spot::read(&wish.from)?) };
        let pins = wish.pins.split(';').filter(|p| !p.is_empty()).take(PINS + 1).map(Spot::read);
        let pins = pins.collect::<Option<Vec<_>>>().filter(|p| p.len() <= PINS)?;
        let view = view(size, Spot::read(&wish.at)?, zoom(&wish.z)?);
        let units = if wish.units == "metric" { Units::Metric } else { Units::Us };
        Some(Still { size, view, from, pins, lang: Lang::from_code(&wish.lang)?, units })
    }

    /// The same picture always has the same address.
    fn address(&self, version: &str) -> String {
        let pins: Vec<String> = self.pins.iter().map(|p| written(*p)).collect();
        format!(
            "/map/{version}/picture?size={}x{}&at={}&z={:.1}&from={}&pins={}&lang={}{}",
            self.size.0,
            self.size.1,
            web::encode(&written(self.view.at)),
            self.view.zoom,
            web::encode(&self.from.map(written).unwrap_or_default()),
            web::encode(&pins.join(";")),
            self.lang.code(),
            if self.units == Units::Metric { "&units=metric" } else { "" },
        )
    }
}

/// To a yard, which is as exact as a finger.
fn written(at: Spot) -> String {
    format!("{:.5},{:.5}", at.lat, at.lon)
}

/// A word from the start of a sentence, for the middle of one.
fn within(word: &str) -> String {
    let mut letters = word.chars();
    letters.next().map(|first| first.to_lowercase().chain(letters).collect()).unwrap_or_default()
}

/// "350 feet" or "0.4 miles", and in Spanish "0.6 km (0.4 millas)". Where people
/// use meters, "110 meters" or "0.6 km" in both.
fn far(miles: f64, lang: Lang, units: Units) -> String {
    let short = |n: f64| if n < 9.95 { format!("{n:.1}") } else { format!("{n:.0}") };
    let meters = (miles * 1609.3 / 10.0).round().max(1.0) * 10.0;
    match (lang, units) {
        (Lang::En, Units::Us) if miles < 0.19 => {
            format!("{:.0} feet", (miles * 5280.0 / 50.0).round().max(1.0) * 50.0)
        }
        (Lang::En, Units::Us) => format!("{} miles", short(miles)),
        (Lang::En, Units::Metric) if miles < 0.19 => format!("{meters:.0} meters"),
        (Lang::Es, _) if miles < 0.19 => format!("{meters:.0} metros"),
        (Lang::Es, Units::Us) => format!("{} km ({} millas)", short(miles * 1.6093), short(miles)),
        (_, Units::Metric) => format!("{} km", short(miles * 1.6093)),
    }
}

/// The page with the map around a spot.
pub fn address(base: &str, at: Spot, name: &str) -> String {
    format!("{base}?from={}", web::encode(&format!("{},{name}", written(at))))
}

impl Maps {
    /// Opens maps, each with its list of places if it has one. What can't be
    /// read is left out.
    pub fn open(files: impl IntoIterator<Item = (PathBuf, Option<PathBuf>)>) -> Maps {
        let said = |path: &Path, e: std::io::Error| eprintln!("{}: {e}", path.display());
        let (mut out, mut mark) = (Maps::default(), crc32fast::Hasher::new());
        for (path, list) in files {
            let about = std::fs::metadata(&path).and_then(|m| Ok((m.len(), m.modified()?)));
            match about.and_then(|about| Ok((about, Map::open(&path)?))) {
                Ok(((bytes, changed), map)) => {
                    mark.update(&bytes.to_le_bytes());
                    mark.update(&changed.duration_since(UNIX_EPOCH).unwrap_or_default().as_secs().to_le_bytes());
                    out.maps.push(map);
                }
                Err(e) => {
                    said(&path, e);
                    continue;
                }
            }
            if let Some(list) = list {
                match File::open(&list).and_then(|file| places::list_has_rows(&file).map(|rows| (file, rows))) {
                    Ok((file, true)) => out.lists.push(file),
                    Ok((_, false)) => (),
                    Err(e) => said(&list, e),
                }
            }
        }
        let area = |m: &Map| (m.bounds[2] - m.bounds[0]) * (m.bounds[3] - m.bounds[1]);
        out.maps.sort_by(|a, b| area(b).total_cmp(&area(a)));
        // A new version of the program may draw the pictures in another way.
        mark.update(env!("CARGO_PKG_VERSION").as_bytes());
        out.version = format!("{:08x}", mark.finalize());
        out
    }

    pub fn is_empty(&self) -> bool {
        self.maps.is_empty()
    }

    /// The middle of all of them together.
    pub fn middle(&self) -> Option<Spot> {
        let [west, south, east, north] = self.bounds();
        (!self.is_empty()).then(|| Spot { lat: (south + north) / 2.0, lon: (west + east) / 2.0 })
    }

    /// Where distances count from, unless the owner picks another place: the
    /// public middle of the region. Texts for the whole world know none, so
    /// there it is the middle of the maps.
    fn usual(&self, site: &Site, lang: Lang) -> Option<Start> {
        let at = known(site, None).or_else(|| self.middle())?;
        Some(Start { lat: at.lat, lon: at.lon, name: site.content.region.name.get(lang).into() })
    }

    /// Where a spot is, seen from the start: "0.4 miles northeast of Harbor
    /// Road". Nothing if nobody has said where to begin.
    pub fn away(&self, site: &Site, lang: Lang, start: Option<Start>, to: Spot) -> Option<String> {
        let from = start.or_else(|| self.usual(site, lang))?;
        let (miles, way) = from.spot().to(to);
        let (far, way) = (far(miles, lang, site.content.locale.units), site.word(lang, &format!("way_{way}")));
        Some(format!("{far} {way} {} {}", site.word(lang, "map_of"), from.name))
    }

    /// The day the map is from.
    fn day(&self) -> Option<jiff::civil::Date> {
        self.maps.iter().filter_map(|m| m.day.as_ref()?.parse().ok()).min()
    }

    /// The corner in the southwest and the one in the northeast.
    fn bounds(&self) -> [f64; 4] {
        let widest = |pick: fn(f64, f64) -> f64, i: usize| self.maps.iter().map(|m| m.bounds[i]).reduce(pick);
        [widest(f64::min, 0), widest(f64::min, 1), widest(f64::max, 2), widest(f64::max, 3)]
            .map(Option::unwrap_or_default)
    }

    /// A picture of a piece of the map. `keep` is for pictures that anybody
    /// may find on the phone later. It takes a moment, so wait for `DRAWING`
    /// first.
    pub fn picture(&self, version: &str, wish: &Wish, keep: bool) -> Response {
        let wished = Still::read(wish).filter(|_| version == self.version && !self.is_empty());
        let said = |e: &std::io::Error| eprintln!("a picture of the map: {e}");
        let picture = wished.and_then(|still| self.drawn(&still).inspect_err(said).ok());
        let mut r = Response::default();
        let h = r.headers_mut();
        let keep = if keep && picture.is_some() { "public, max-age=31536000, immutable" } else { "no-store" };
        h.insert(header::CACHE_CONTROL, HeaderValue::from_static(keep));
        h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
        h.insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static("default-src 'none'; sandbox"));
        if let Some(picture) = picture {
            h.insert(header::CONTENT_TYPE, HeaderValue::from_static("image/svg+xml"));
            h.insert(header::CONTENT_ENCODING, HeaderValue::from_static("gzip"));
            *r.body_mut() = Body::from(picture.packed);
        } else {
            *r.status_mut() = StatusCode::NOT_FOUND;
        }
        r
    }

    fn drawn(&self, still: &Still) -> std::io::Result<Drawn> {
        let address = still.address(&self.version);
        let at_hand = || self.pictures.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((_, known)) = at_hand().iter().find(|(a, _)| *a == address) {
            return Ok(known.clone());
        }
        let day = self.day().map_or(String::new(), |d| format!(", {}", web::day(d, still.lang)));
        let source = format!("© OpenStreetMap{day}");
        let Still { view, from, pins, lang, units, .. } = still;
        let new = picture::draw(&self.maps, view, *from, pins, &source, *lang, *units)?;
        let drawn = Drawn { packed: tiles::pack(new.svg.as_bytes()).into(), signs: new.signs };
        let mut last = at_hand();
        last.truncate(AT_HAND - 1);
        last.push_front((address, drawn.clone()));
        Ok(drawn)
    }

    /// One square of the map. Where there is none, the phone enlarges the one
    /// above it.
    pub fn square(&self, version: &str, z: u8, x: u32, y: u32) -> Response {
        let known = version == self.version;
        let here = self.maps.iter().filter(|m| known && m.zooms.0 <= z && z <= m.zooms.1);
        let read = |m: &Map| {
            m.tile(z, x, y).unwrap_or_else(|e| {
                eprintln!("the map: {e}");
                None
            })
        };
        let found = here.map(read).find(Option::is_some).flatten();
        // A phone may keep a square for good, because another map has another
        // address. A missing one could still turn up.
        let keep = match (&found, known) {
            (Some(_), _) => "public, max-age=31536000, immutable",
            (None, true) => "public, max-age=3600",
            (None, false) => "no-store",
        };
        let mut r = Response::default();
        let h = r.headers_mut();
        h.insert(header::CACHE_CONTROL, HeaderValue::from_static(keep));
        h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
        if let Some(square) = found {
            h.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/x-protobuf"));
            h.insert(header::CONTENT_ENCODING, HeaderValue::from_static("gzip"));
            *r.body_mut() = Body::from(square);
        } else {
            *r.status_mut() = StatusCode::NOT_FOUND;
        }
        r
    }

    /// Everything that the page about the map shows. `base` is its address,
    /// and `start` is where distances count from until somebody picks a spot.
    pub fn page(&self, site: &Site, lang: Lang, base: &str, start: Option<Start>, asked: &Asked) -> Value {
        let word = |key: &str| site.word(lang, key);
        let units = site.content.locale.units;
        let mut q: String = asked.q.trim().chars().take(80).collect();
        let mut picked = Start::read(&asked.from);
        // Numbers from a compass or from another map are a spot of their own.
        if let Some(at) = Spot::typed(&q) {
            picked = Some(Start { lat: at.lat, lon: at.lon, name: std::mem::take(&mut q) });
        }
        let from = picked.clone().or(start).or_else(|| self.usual(site, lang)).unwrap_or_default();
        // The name of a kind of place counts as a tap on it.
        let typed = site.content.region.typed(&q);
        let meant = places::meant(&typed);
        let name = if meant.is_some() { "" } else { q.as_str() };
        let kind = meant.unwrap_or(if q.is_empty() { asked.kind.as_str() } else { "" });
        let person = |(name, at): &(String, Spot)| {
            let (miles, way) = from.spot().to(*at);
            Place { name: name.clone(), kind: "radio".into(), town: String::new(), at: *at, miles, way }
        };
        let only = |places: Vec<Place>| Found { places, ..Found::default() };
        let found = match (name, kind) {
            _ if asked.people.is_some() => {
                let mut people: Vec<Place> = asked.people.iter().flatten().map(person).collect();
                people.sort_by(|a, b| a.miles.total_cmp(&b.miles));
                Ok(only(people))
            }
            ("", "") => Ok(only(vec![])),
            ("", kind) => places::near(&self.lists, kind, from.spot(), MOST).map(only),
            _ => places::search(&self.maps, &self.lists, &typed, from.spot(), MOST),
        };
        let Found { places: mut found, close, corrected } = found.unwrap_or_else(|e| {
            eprintln!("the list of places: {e}");
            Found::default()
        });
        // Which shelters are open is not on the map. What only has the word in
        // its name must not send anybody across the country.
        let shelter = places::shelter(&q);
        found.retain(|p| !shelter || p.miles < 25.0);
        let hit = |p: &Place| {
            let kind = word(&format!("place_{}", p.kind));
            let title = if p.name.is_empty() { kind } else { &p.name };
            // What everybody asked for needs no second mention.
            let kind = Some(kind).filter(|k| !name.is_empty() && *k != title).map(within);
            let town = Some(p.town.as_str()).filter(|t| !t.is_empty() && *t != title);
            let about = match (kind, town) {
                (Some(kind), Some(town)) => format!("{kind} {} {town}", word("map_in")),
                (kind, town) => kind.or(town.map(String::from)).unwrap_or_default(),
            };
            context! {
                name => title,
                about,
                at => written(p.at),
                miles => (p.miles * 100.0).round() / 100.0,
                far => far(p.miles, lang, units),
                way => word(&format!("way_{}", p.way)),
                href => address(base, p.at, title),
            }
        };
        let carried = picked.as_ref().map_or(String::new(), |p| format!("&from={}", web::encode(&p.written())));
        let kinds = KINDS.iter().filter(|_| !self.lists.is_empty()).map(|this| {
            let href = format!("{base}?kind={this}{carried}");
            context! { name => word(&format!("place_{this}")), href, on => kind == *this }
        });
        // What is much farther away than the nearest one would shrink the map
        // to nothing.
        let near = found.first().map_or(0.0, |p| (p.miles * 3.0).max(2.0));
        let near = found.iter().filter(|p| p.miles <= near).map(|p| p.at);
        let near: Vec<Spot> = std::iter::once(from.spot()).chain(near).collect();
        let piece = |(wide, high): Size| match asked.piece() {
            Some((at, zoom)) => view((wide, high), at, zoom),
            None => View::around(&near, if found.is_empty() { 14.0 } else { 16.0 }, wide.into(), high.into())
                .unwrap_or_else(|| view((wide, high), from.spot(), 14.0)),
        };
        let still = |size: Size| {
            let pins = found.iter().map(|p| p.at).collect();
            Still { size, view: piece(size), from: Some(from.spot()), pins, lang, units }
        };
        let shown = |size: Size| context! { src => still(size).address(&self.version), wide => size.0, high => size.1 };
        let bounds = self.bounds();
        // Steps to another piece of the map, for phones that only have the
        // picture. They are right for the smallest, so none skips anything.
        let here = piece(PHONE);
        let step = |sign: &'static str, name: String, to: View| {
            let (Spot { lat, lon }, z) = (to.at, to.zoom.clamp(FARTHEST, CLOSEST));
            let on = (bounds[0]..=bounds[2]).contains(&lon) && (bounds[1]..=bounds[3]).contains(&lat);
            (on && (z, to.at) != (here.zoom, here.at)).then(|| {
                let href = format!("{base}{}#map", asked.seen(&written(to.at), &format!("{z:.1}")));
                context! { sign, name, href }
            })
        };
        let closer = |by: f64| View { zoom: here.zoom + by, ..here };
        let to = |way: u8| format!("{} {}", word("map_move"), word(&format!("way_{way}")));
        let steps = [
            step("+", word("map_closer").into(), closer(1.0)),
            step("\u{2212}", word("map_farther").into(), closer(-1.0)),
            step("\u{2190}", to(6), here.moved(-0.6, 0.0)),
            step("\u{2191}", to(0), here.moved(0.0, -0.6)),
            step("\u{2193}", to(4), here.moved(0.0, 0.6)),
            step("\u{2192}", to(2), here.moved(0.6, 0.0)),
        ];
        let sheet = SHEETS[found.len().div_ceil(10).min(2)];
        // All that is on the screen fits on the paper too.
        let paper = asked.piece().map_or(asked.again(), |(at, zoom)| {
            let more = (f64::from(sheet.0) / here.wide).min(f64::from(sheet.1) / here.high).log2();
            asked.seen(&written(at), &format!("{:.1}", (zoom + more).min(CLOSEST)))
        });
        // The phone asks for the same picture in a moment.
        let drawn = if asked.on_paper { self.drawn(&still(sheet)).ok() } else { None };
        let signs = drawn.iter().flat_map(|d| &d.signs);
        let signs = signs.map(|k| context! { picture => picture::legend(k), name => word(&format!("place_{k}")) });
        // The kind in the address can be anything.
        let what = site.word(lang, &format!("place_{kind}"));
        context! {
            base,
            again => asked.again(),
            asked => !name.is_empty() || !kind.is_empty() || asked.people.is_some(),
            what => if name.is_empty() { what } else { name },
            close,
            corrected,
            shelter,
            zip => places::zip(&q),
            stills => context! { phone => shown(PHONE), screen => shown(SCREEN), desk => asked.roomy.then(|| shown(DESK)) },
            steps => steps.into_iter().flatten().collect::<Vec<_>>(),
            signs => signs.collect::<Vec<_>>(),
            beyond => found.iter().any(|p| !piece(sheet).holds(p.at)),
            paper => context! { href => format!("{base}/paper{paper}"), ..shown(sheet) },
            hits => found.iter().map(hit).collect::<Vec<_>>(),
            kinds => kinds.collect::<Vec<_>>(),
            from => context! { name => &from.name, at => written(from.spot()), text => from.written() },
            picked => picked.is_some(),
            searchable => !self.lists.is_empty(),
            day => self.day().map(|d| web::day(d, lang)),
            metric => units == Units::Metric,
            tiles => format!("/map/{}", self.version),
            least => self.maps.iter().map(|m| m.zooms.0).min(),
            most => self.maps.iter().map(|m| m.zooms.1).max(),
            bounds => bounds.map(|b| b.to_string()).join(","),
            q,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn distances_read_naturally() {
        for (miles, en, es, metric) in [
            (0.0, "50 feet", "10 metros", ["10 meters", "10 metros"]),
            (0.07, "350 feet", "110 metros", ["110 meters", "110 metros"]),
            (0.2, "0.2 miles", "0.3 km (0.2 millas)", ["0.3 km"; 2]),
            (3.96, "4.0 miles", "6.4 km (4.0 millas)", ["6.4 km"; 2]),
            (9.96, "10 miles", "16 km (10 millas)", ["16 km"; 2]),
            (670.2, "670 miles", "1079 km (670 millas)", ["1079 km"; 2]),
        ] {
            assert_eq!([Lang::En, Lang::Es].map(|l| far(miles, l, Units::Us)), [en, es]);
            assert_eq!([Lang::En, Lang::Es].map(|l| far(miles, l, Units::Metric)), metric);
        }
    }

    #[test]
    fn a_start_survives_a_link() {
        let start = Start::read("44.6125,-32.3456, Harbor Road, north").unwrap();
        assert_eq!(start.name, "Harbor Road, north");
        assert_eq!(Start::read(&start.written()), Some(start));
        assert_eq!(Start::read("44.6125,-32.3456").unwrap().name, "44.61250,-32.34560");
        for bad in ["", "44", "x,y", "99,0,Nowhere"] {
            assert_eq!(Start::read(bad), None, "{bad}");
        }
    }
}
