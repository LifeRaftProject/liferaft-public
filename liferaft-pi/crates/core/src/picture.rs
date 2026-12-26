//! Draws a piece of the street map as a picture: for paper, and for phones
//! that can't draw the map themselves.
//!
//! The picture is an SVG with nothing but shapes and text in it, so every
//! browser shows it the same way. It takes a few squares of the map and a
//! moment of work.

use crate::lang::Lang;
use crate::locale::Units;
use crate::places::{self, Spot};
use crate::square::{Point, Shape, Thing, layers};
use crate::tiles::{self, Map};
use std::collections::{BTreeMap, BTreeSet};
use std::f64::consts::{FRAC_PI_2, PI};
use std::fmt::Write;
use std::io;

/// A square is this wide at its own zoom, like on the map that phones draw.
const SQUARE: f64 = 512.0;
/// Shapes are written in half steps, which is as fine as a screen.
const FINE: f64 = 2.0;
/// This much stays free around the places that have to be on the picture.
const EDGE: f64 = 34.0;
/// The strip at the bottom with the scale and where the map comes from.
const STRIP: f64 = 22.0;
pub const FARTHEST: f64 = 4.0;
pub const CLOSEST: f64 = 18.0;

/// What is on the picture: its middle, how close it is, and its size.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct View {
    pub at: Spot,
    pub zoom: f64,
    pub wide: f64,
    pub high: f64,
}

/// The world as a flat square from 0 to 1.
fn flat(at: Spot) -> Point {
    let (_, _, right, down) = tiles::square(0, at.lat, at.lon);
    (right, down)
}

fn round(at: Point) -> Spot {
    let (lat, lon) = tiles::point(0, 0, 0, at.0, at.1.clamp(0.0, 1.0));
    Spot { lat, lon }
}

impl View {
    /// Shows all of these spots, as close as that allows.
    pub fn around(spots: &[Spot], closest: f64, wide: f64, high: f64) -> Option<View> {
        let all: Vec<Point> = spots.iter().map(|s| flat(*s)).collect();
        let ends = |of: fn(&Point) -> f64| {
            let all = all.iter().map(of);
            Some((all.clone().reduce(f64::min)?, all.reduce(f64::max)?))
        };
        let ((west, east), (north, south)) = (ends(|p| p.0)?, ends(|p| p.1)?);
        let fits = |room: f64, long: f64| ((room - 2.0 * EDGE) / (SQUARE * long)).log2();
        let zoom = fits(wide, east - west).min(fits(high - STRIP, south - north));
        // One step is enough to write it down.
        let zoom = (zoom.min(closest) * 10.0).floor() / 10.0;
        let at = round((f64::midpoint(west, east), f64::midpoint(north, south)));
        Some(View { at, zoom: zoom.clamp(FARTHEST, CLOSEST), wide, high })
    }

    /// The world is so wide at this zoom.
    fn world(&self) -> f64 {
        SQUARE * self.zoom.exp2()
    }

    /// The same picture from another place: so many widths to the right and
    /// heights down.
    pub fn moved(&self, right: f64, down: f64) -> View {
        let (x, y) = flat(self.at);
        View { at: round((x + right * self.wide / self.world(), y + down * self.high / self.world())), ..*self }
    }

    /// Where a spot is on the picture.
    fn place(&self, at: Spot) -> Point {
        let ((x, y), (left, up)) = (flat(at), flat(self.at));
        ((x - left) * self.world() + self.wide / 2.0, (y - up) * self.world() + self.high / 2.0)
    }

    fn shows(&self, (x, y): Point) -> bool {
        (0.0..self.wide).contains(&x) && (0.0..self.high).contains(&y)
    }

    /// Whether a spot is on the picture.
    pub fn holds(&self, at: Spot) -> bool {
        self.shows(self.place(at))
    }

    /// Meters for each step on the picture.
    fn meters(&self) -> f64 {
        40_075_016.7 * self.at.lat.to_radians().cos() / self.world()
    }
}

/// One square of the map, and where it goes: from the left, from the top, and
/// how wide.
struct Laid {
    square: Vec<u8>,
    at: Point,
    wide: f64,
}

/// The squares under a picture, from the closest zoom that the map has there.
fn lay(maps: &[Map], view: &View) -> io::Result<Vec<Laid>> {
    let (x, y) = flat(view.at);
    for zoom in (0..=view.zoom.clamp(0.0, 22.0) as u8).rev() {
        let get = |x: u32, y: u32| tiles::unpacked(maps, zoom, x, y);
        let many = f64::from(1u32 << zoom);
        let on = |v: f64| (v * many).floor().clamp(0.0, many - 1.0) as u32;
        if get(on(x), on(y))?.is_none() {
            continue;
        }
        let (across, down) = (view.wide / 2.0 / view.world(), view.high / 2.0 / view.world());
        let (wide, mut out) = (view.world() / many, vec![]);
        for row in on(y - down)..=on(y + down) {
            for column in on(x - across)..=on(x + across) {
                let place = |n: u32, middle: f64, size: f64| (f64::from(n) / many - middle) * view.world() + size / 2.0;
                let at = (place(column, x, view.wide), place(row, y, view.high));
                out.extend(get(column, row)?.map(|square| Laid { square, at, wide }));
            }
        }
        return Ok(out);
    }
    Ok(vec![])
}

/// Shapes with the same color, as one long drawing.
#[derive(Default)]
struct Drawing(String);

impl Drawing {
    fn add(&mut self, points: &[Point], closed: bool, view: &View) {
        let ends =
            |of: fn(&Point) -> f64| points.iter().map(of).fold((f64::MAX, f64::MIN), |(a, b), v| (a.min(v), b.max(v)));
        let ((left, right), (top, bottom)) = (ends(|p| p.0), ends(|p| p.1));
        // The edge of a wide road can be seen before its middle.
        let outside = 12.0;
        if right < -outside || bottom < -outside || left > view.wide + outside || top > view.high + outside {
            return;
        }
        // From far away there are thousands of small woods.
        let tiny = if closed && view.zoom < 12.0 { 4.0 } else { 1.0 };
        if points.len() < 2 || (right - left < tiny && bottom - top < tiny) {
            return;
        }
        let whole = |(x, y): &Point| ((x * FINE).round() as i64, (y * FINE).round() as i64);
        let step = if closed && view.zoom < 12.0 { 4 } else { 2 };
        let mut last = whole(&points[0]);
        let _ = write!(self.0, "M{} {}l", last.0, last.1);
        for (i, point) in points.iter().enumerate().skip(1) {
            let now = whole(point);
            let (x, y) = (now.0 - last.0, now.1 - last.1);
            // Too short to see. The end of a line counts, or it would miss the
            // next one.
            if x.abs().max(y.abs()) < step && (closed || i + 1 < points.len()) {
                continue;
            }
            for n in [x, y] {
                let gap = if n < 0 || self.0.ends_with('l') { "" } else { " " };
                let _ = write!(self.0, "{gap}{n}");
            }
            last = now;
        }
        if self.0.ends_with('l') {
            self.0.push_str("0 0");
        }
        if closed {
            self.0.push('z');
        }
    }
}

/// Grows between these zooms the way a map does, the closer the faster.
fn grow(zoom: f64, stops: &[(f64, f64)]) -> f64 {
    let Some(after) = stops.iter().position(|s| zoom < s.0) else { return stops.last().map_or(0.0, |s| s.1) };
    let Some(before) = after.checked_sub(1) else { return stops[0].1 };
    let ((from, thin), (to, thick)) = (stops[before], stops[after]);
    let part = (1.6f64.powf(zoom - from) - 1.0) / (1.6f64.powf(to - from) - 1.0);
    thin + (thick - thin) * part
}

/// Areas from the ground up: their color, and what they are called.
const AREAS: [(&str, &[&str]); 6] = [
    ("#cfe5c6", &["park", "wood", "forest", "nature_reserve", "national_park", "golf_course", "cemetery", "grass"]),
    ("#cfe5c6", &["recreation_ground", "protected_area", "scrub", "wetland", "garden", "playground", "dog_park"]),
    ("#efe5cd", &["school", "university", "college", "kindergarten"]),
    ("#f6d9d5", &["hospital"]),
    ("#dfe1e8", &["aerodrome", "airfield"]),
    ("#c9ccd6", &["runway", "taxiway"]),
];

/// Roads from the smallest to the largest.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Road {
    Path,
    Service,
    Small,
    Large,
    Highway,
}

impl Road {
    const ALL: [Road; 5] = [Road::Path, Road::Service, Road::Small, Road::Large, Road::Highway];

    fn of(thing: &Thing) -> Option<Road> {
        match (thing.word("kind"), thing.word("kind_detail")) {
            ("highway", "motorway_link") | ("major_road", _) => Some(Road::Large),
            ("highway", _) => Some(Road::Highway),
            ("minor_road", "service" | "alley" | "driveway") => Some(Road::Service),
            ("minor_road" | "other", _) => Some(Road::Small),
            // Sidewalks go along the streets, which are on the map already.
            ("path", "sidewalk" | "crossing" | "corridor" | "steps" | "driveway") => None,
            ("path", _) => Some(Road::Path),
            _ => None,
        }
    }

    /// Its color, that of its edge, and how wide it is.
    fn look(self, zoom: f64) -> (&'static str, &'static str, f64) {
        match self {
            Road::Path => ("#8f877a", "", grow(zoom, &[(13.9, 0.0), (14.0, 0.8), (20.0, 4.0)])),
            Road::Service => ("#fff", "#c9c3b8", grow(zoom, &[(14.4, 0.0), (14.5, 1.0), (18.0, 8.0)])),
            Road::Small => ("#fff", "#aaa498", grow(zoom, &[(11.5, 0.0), (12.5, 0.8), (15.0, 3.2), (18.0, 12.0)])),
            Road::Large => ("#ffe2ab", "#94815f", grow(zoom, &[(6.0, 0.3), (12.0, 1.8), (15.0, 5.0), (18.0, 14.0)])),
            Road::Highway => {
                ("#ffb56b", "#8d5f30", grow(zoom, &[(3.0, 0.4), (6.0, 1.2), (12.0, 2.6), (15.0, 6.5), (18.0, 16.0)]))
            }
        }
    }
}

/// Which parts of the picture have words on them already.
struct Room {
    taken: Vec<bool>,
    across: usize,
}

const FIELD: f64 = 4.0;

impl Room {
    fn new(view: &View) -> Room {
        let count = |size: f64| (size / FIELD).ceil() as usize + 1;
        Room { taken: vec![false; count(view.wide) * count(view.high)], across: count(view.wide) }
    }

    /// The fields under a strip around `at`. `None` if it leaves the picture.
    fn fields(&self, at: Point, turned: f64, long: f64, tall: f64, view: &View) -> Option<Vec<usize>> {
        let (sin, cos) = turned.sin_cos();
        let steps = |size: f64| {
            let many = (size / FIELD).ceil() as i32;
            (0..=many).map(move |i| (f64::from(i) / f64::from(many) - 0.5) * size)
        };
        let mut out = vec![];
        for (u, v) in steps(long).flat_map(|u| steps(tall).map(move |v| (u, v))) {
            let (x, y) = (at.0 + u * cos - v * sin, at.1 + u * sin + v * cos);
            if !view.shows((x, y)) {
                return None;
            }
            out.push((y / FIELD) as usize * self.across + (x / FIELD) as usize);
        }
        Some(out)
    }

    /// Takes a strip if nothing is there yet.
    fn take(&mut self, at: Point, turned: f64, long: f64, tall: f64, view: &View) -> bool {
        let Some(fields) = self.fields(at, turned, long, tall, view) else { return false };
        let free = fields.iter().all(|f| !self.taken[*f]);
        if free {
            fields.into_iter().for_each(|f| self.taken[f] = true);
        }
        free
    }
}

/// About how wide a text is. Every phone has other letters.
fn width(text: &str, size: f64) -> f64 {
    let one = |c: char| match c {
        'i' | 'j' | 'l' | 'I' | '\'' | '.' | ',' | ' ' | 't' | 'f' | 'r' | '-' => 0.33,
        'm' | 'w' | 'M' | 'W' => 0.88,
        c if c.is_uppercase() => 0.69,
        _ => 0.57,
    };
    text.chars().map(one).sum::<f64>() * size
}

fn escaped(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            c => out.push(c),
        }
    }
    out
}

fn length(line: &[Point]) -> f64 {
    line.windows(2).map(|w| (w[1].0 - w[0].0).hypot(w[1].1 - w[0].1)).sum()
}

/// Where a line is after so many steps.
fn after(line: &[Point], mut steps: f64) -> Point {
    for w in line.windows(2) {
        let long = (w[1].0 - w[0].0).hypot(w[1].1 - w[0].1);
        if steps <= long && long > 0.0 {
            let part = steps / long;
            return (w[0].0 + (w[1].0 - w[0].0) * part, w[0].1 + (w[1].1 - w[0].1) * part);
        }
        steps -= long;
    }
    line.last().copied().unwrap_or_default()
}

/// Places along a line that are straight enough for a text of this length:
/// the middle of each, and how it is turned. From the middle outwards.
fn straight(line: &[Point], long: f64) -> Vec<(Point, f64)> {
    let spare = length(line) - long;
    if spare < 0.0 {
        return vec![];
    }
    let steps = (spare / (long / 2.0)).ceil().clamp(1.0, 24.0) as i32;
    let mut starts: Vec<f64> = (0..=steps).map(|i| spare * f64::from(i) / f64::from(steps)).collect();
    starts.sort_by(|a, b| (a - spare / 2.0).abs().total_cmp(&(b - spare / 2.0).abs()));
    let fits = |start: f64| {
        let (a, b, on) = (after(line, start), after(line, start + long), after(line, start + long / 2.0));
        let middle = (f64::midpoint(a.0, b.0), f64::midpoint(a.1, b.1));
        let bent = (on.0 - middle.0).hypot(on.1 - middle.1);
        if (b.0 - a.0).hypot(b.1 - a.1) < long * 0.98 || bent > 2.5 {
            return None;
        }
        // Nobody wants to stand on their head to read it.
        let turned = (b.1 - a.1).atan2(b.0 - a.0);
        let turned = if turned > FRAC_PI_2 {
            turned - PI
        } else if turned <= -FRAC_PI_2 {
            turned + PI
        } else {
            turned
        };
        Some((middle, turned))
    };
    starts.into_iter().filter_map(fits).collect()
}

/// The signs that people look for, as on the map that phones draw: a color,
/// and letters or a shape on a square of 24.
fn sign(kind: &str) -> Option<(&'static str, &'static str, &'static str)> {
    Some(match kind {
        "hospital" => ("#1f5fbf", "H", ""),
        "clinic" => ("#1f5fbf", "+", ""),
        "pharmacy" => ("#1c7a3e", "Rx", ""),
        "fire" => (
            "#b3261e",
            "",
            "M12 2.5c.8 4 6 6.2 6 11.5a6 6 0 0 1-12 0c0-2.2 1.2-4 2.3-5 .1 1.8.8 2.8 1.9 3.1C11 9 10.3 6 12 2.5z",
        ),
        "police" => ("#1d2b53", "", "M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8l-5.4 2.9 1.1-6.1L3.2 9.4l6.1-.8z"),
        "fuel" => ("#6b4a00", "", "M5 4h9v16H5zM7 6v4.5h5V6zM15.5 6.5l3 3V16a1 1 0 0 1-2 0v-3h-1.5v-1.5h3V16z"),
        _ => return None,
    })
}

/// A sign by itself, 16 wide and high.
fn stamp((color, letters, shape): (&str, &str, &str)) -> String {
    let ground = format!("<path fill=\"{color}\" stroke=\"#fff\" stroke-width=\"1.5\" d=\"M0 0h16v16H0z\"/>");
    if shape.is_empty() {
        let size = if letters.len() > 1 { 9 } else { 12 };
        format!(
            "{ground}<text x=\"8\" y=\"12.2\" font-size=\"{size}\" font-weight=\"bold\" fill=\"#fff\" stroke=\"none\">{letters}</text>"
        )
    } else {
        format!(
            "{ground}<path transform=\"translate(1.6 1.6) scale(.533)\" fill=\"#fff\" fill-rule=\"evenodd\" stroke=\"none\" d=\"{shape}\"/>"
        )
    }
}

/// A sign as a small picture, to explain it beside a map.
pub fn legend(kind: &str) -> Option<String> {
    let sign = stamp(sign(kind)?);
    Some(format!(
        "<svg viewBox=\"0 0 16 16\" width=\"16\" height=\"16\" font-family=\"system-ui,-apple-system,Roboto,Arial,sans-serif\" text-anchor=\"middle\" aria-hidden=\"true\">{sign}</svg>"
    ))
}

/// Everything with words on it, before it is known what fits.
#[derive(Default)]
struct Words {
    /// Name and size, with the most important first.
    towns: Vec<(u8, String, Point)>,
    streets: BTreeMap<String, (Option<Road>, Vec<Vec<Point>>)>,
    routes: BTreeMap<String, Vec<Vec<Point>>>,
    places: Vec<(usize, &'static str, String, Point)>,
}

/// Places other than the ones with a sign, by how much they matter now.
const MORE: [&str; 9] = ["station", "community", "school", "food", "water", "college", "hardware", "park", "worship"];

/// Words and signs in the order in which they get their room.
struct Lettering<'a> {
    view: &'a View,
    room: Room,
    out: String,
    signs: BTreeSet<&'static str>,
}

impl Lettering<'_> {
    /// Letters with a light edge, so they can be read on anything.
    fn text(&mut self, (x, y): Point, turned: f64, size: f64, look: &str, text: &str) {
        let turn = if turned.abs() < 0.01 { String::new() } else { format!(" rotate({:.1})", turned.to_degrees()) };
        let _ = write!(
            self.out,
            "<text transform=\"translate({x:.1} {y:.1}){turn}\" y=\"{:.1}\" font-size=\"{size}\" {look}>{}</text>",
            size * 0.35,
            escaped(text)
        );
    }

    fn towns(&mut self, mut towns: Vec<(u8, String, Point)>) {
        towns.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
        towns.dedup_by(|a, b| a.1 == b.1);
        for (rank, name, at) in towns {
            let (size, look) = match rank {
                0 => (17.0, "font-weight=\"bold\""),
                1 => (15.0, "font-weight=\"bold\""),
                2 => (13.5, "font-weight=\"bold\""),
                _ => (12.0, "font-style=\"italic\" fill=\"#4a4540\""),
            };
            if self.room.take(at, 0.0, width(&name, size) * 1.06 + 6.0, size + 4.0, self.view) {
                self.text(at, 0.0, size, look, &name);
            }
        }
    }

    fn routes(&mut self, routes: BTreeMap<String, Vec<Vec<Point>>>) {
        for (name, mut parts) in routes {
            parts.sort_by(|a, b| length(b).total_cmp(&length(a)));
            let (long, mut placed) = (width(&name, 11.0) + 9.0, Vec::<Point>::new());
            for (at, _) in parts.iter().flat_map(|p| straight(p, 24.0)) {
                let far = placed.iter().all(|p| (p.0 - at.0).hypot(p.1 - at.1) > 280.0);
                if far && self.room.take(at, 0.0, long, 17.0, self.view) {
                    let (x, y) = (at.0 - long / 2.0, at.1 - 8.0);
                    let _ = write!(
                        self.out,
                        "<rect x=\"{x:.1}\" y=\"{y:.1}\" width=\"{long:.1}\" height=\"16\" rx=\"3\" fill=\"#fff\" stroke=\"#111\"/>"
                    );
                    self.text(at, 0.0, 11.0, "font-weight=\"bold\" stroke=\"none\"", &name);
                    placed.push(at);
                }
            }
        }
    }

    fn streets(&mut self, streets: BTreeMap<String, (Option<Road>, Vec<Vec<Point>>)>) {
        let mut streets: Vec<_> = streets
            .into_iter()
            .map(|(name, (road, parts))| (road, parts.iter().map(|p| length(p)).sum::<f64>(), name, parts))
            .collect();
        streets.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.total_cmp(&a.1)));
        for (road, _, name, mut parts) in streets {
            let size = if road >= Some(Road::Large) { 12.5 } else { 11.5 };
            let long = width(&name, size);
            parts.sort_by(|a, b| length(b).total_cmp(&length(a)));
            let mut placed = Vec::<Point>::new();
            for (at, turned) in parts.iter().flat_map(|p| straight(p, long)) {
                let far = placed.iter().all(|p| (p.0 - at.0).hypot(p.1 - at.1) > 320.0);
                if far && self.room.take(at, turned, long + 8.0, size + 1.0, self.view) {
                    self.text(at, turned, size, "", &name);
                    placed.push(at);
                }
            }
        }
    }

    fn places(&mut self, mut places: Vec<(usize, &'static str, String, Point)>) {
        places.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.2.cmp(&b.2)));
        for (_, kind, name, at) in places {
            let sign = sign(kind);
            let half = if sign.is_some() { 9.0 } else { 3.0 };
            if (sign.is_none() && name.is_empty()) || !self.view.shows(at) {
                continue;
            }
            // Beside it, under it or above it.
            let (size, long) = (11.0, width(&name, 11.0) + 4.0);
            // At least one field away, or it would be in its own way.
            let (tall, apart) = (size + 2.0, half + FIELD / 2.0);
            let (aside, under) = (apart + long / 2.0, apart + tall / 2.0);
            let spots = [(aside, 0.0), (-aside, 0.0), (0.0, under), (0.0, -under)];
            let own = half * 2.0 - FIELD;
            if !self.room.take(at, 0.0, own, own, self.view) {
                continue;
            }
            if let Some(sign) = sign {
                let (x, y) = (at.0 - 8.0, at.1 - 8.0);
                let _ = write!(self.out, "<g transform=\"translate({x:.1} {y:.1})\">{}</g>", stamp(sign));
                self.signs.insert(kind);
            }
            let mut free = |s: &(f64, f64)| self.room.take((at.0 + s.0, at.1 + s.1), 0.0, long, tall, self.view);
            let Some((x, y)) = spots.iter().find(|s| !name.is_empty() && free(s)).copied() else { continue };
            if sign.is_none() {
                let _ = write!(
                    self.out,
                    "<circle cx=\"{:.1}\" cy=\"{:.1}\" r=\"2.5\" fill=\"#4a4540\" stroke=\"#fff\"/>",
                    at.0, at.1
                );
            }
            self.text((at.0 + x, at.1 + y), 0.0, size, "", &name);
        }
    }
}

/// The longest round length that fits into a third of the picture: how long
/// it is there, and what it is called. In Spanish it is always in meters.
fn scale(view: &View, lang: Lang, units: Units) -> (f64, String) {
    const FEET: [f64; 14] = [
        100.0,
        200.0,
        500.0,
        1000.0,
        2640.0,
        5280.0,
        10560.0,
        26400.0,
        52800.0,
        105_600.0,
        264_000.0,
        528_000.0,
        1_056_000.0,
        2_640_000.0,
    ];
    const METERS: [f64; 14] = [
        20.0, 50.0, 100.0, 200.0, 500.0, 1000.0, 2000.0, 5000.0, 10_000.0, 20_000.0, 50_000.0, 100_000.0, 200_000.0,
        500_000.0,
    ];
    let feet = lang == Lang::En && units == Units::Us;
    let (all, one) = if feet { (FEET, view.meters() / 0.3048) } else { (METERS, view.meters()) };
    let long = all.into_iter().rev().find(|n| n / one <= view.wide / 3.0).unwrap_or(all[0]);
    let name = match lang {
        _ if feet && long < 2640.0 => format!("{long} feet"),
        _ if feet && long < 5280.0 => "½ mile".into(),
        _ if feet && long < 10560.0 => "1 mile".into(),
        _ if feet => format!("{} miles", long / 5280.0),
        _ if long >= 1000.0 => format!("{} km", long / 1000.0),
        Lang::En => format!("{long} meters"),
        Lang::Es => format!("{long} metros"),
    };
    (long / one, name)
}

/// A finished picture, and the kinds of places that have a sign on it.
pub struct Picture {
    pub svg: String,
    pub signs: Vec<&'static str>,
}

/// Draws the map. `start` is where distances count from, and the pins are
/// numbered from 1. `source` says where the map comes from.
pub fn draw(
    maps: &[Map],
    view: &View,
    start: Option<Spot>,
    pins: &[Spot],
    source: &str,
    lang: Lang,
    units: Units,
) -> io::Result<Picture> {
    let zoom = view.zoom;
    let mut earth = Drawing::default();
    let (mut water, mut houses) = (Drawing::default(), Drawing::default());
    let mut areas = AREAS.map(|_| Drawing::default());
    let mut roads = Road::ALL.map(|_| Drawing::default());
    let (mut rivers, mut rails, mut borders) = (Drawing::default(), Drawing::default(), Drawing::default());
    let mut words = Words::default();

    for laid in lay(maps, view)? {
        let place = |(right, down): &Point| (laid.at.0 + right * laid.wide, laid.at.1 + down * laid.wide);
        for layer in layers(&laid.square) {
            for thing in layer.things() {
                let kind = thing.word("kind");
                let parts = || thing.parts().iter().map(|p| p.iter().map(place).collect()).collect::<Vec<Vec<Point>>>();
                let to = |drawing: &mut Drawing| {
                    parts().iter().for_each(|p| drawing.add(p, thing.shape == Shape::Areas, view));
                };
                match (layer.name, thing.shape) {
                    (b"earth", Shape::Areas) => to(&mut earth),
                    (b"water", Shape::Areas) => to(&mut water),
                    (b"water", Shape::Lines) if zoom >= 9.0 && (kind != "stream" || zoom >= 12.5) => to(&mut rivers),
                    (b"buildings", Shape::Areas) if zoom >= 14.8 => to(&mut houses),
                    (b"boundaries", Shape::Lines) if zoom < 13.0 => to(&mut borders),
                    (b"landuse", Shape::Areas) => {
                        if let Some(i) = AREAS.iter().position(|(_, kinds)| kinds.contains(&kind)) {
                            to(&mut areas[i]);
                        }
                    }
                    (b"roads", Shape::Lines) if kind == "rail" => to(&mut rails),
                    (b"roads", Shape::Lines) => {
                        let Some(road) = Road::of(&thing).filter(|r| r.look(zoom).2 > 0.0) else { continue };
                        to(&mut roads[road as usize]);
                        let least = match road {
                            Road::Path | Road::Service => 16.0,
                            Road::Small => 13.8,
                            _ => 11.8,
                        };
                        if zoom >= least
                            && let Some(name) = thing.name()
                        {
                            let street = words.streets.entry(name).or_default();
                            street.0 = street.0.max(Some(road));
                            street.1.extend(parts());
                        }
                        if road >= Road::Large
                            && let Some(name) = thing.route()
                        {
                            words.routes.entry(name).or_default().extend(parts());
                        }
                    }
                    (b"places", Shape::Points) => {
                        let rank = match (kind, thing.word("kind_detail")) {
                            ("locality", "city") => 0,
                            ("locality", "town") => 1,
                            ("locality", _) => 2,
                            ("neighbourhood" | "macrohood", _) if zoom >= 12.8 => 3,
                            _ => continue,
                        };
                        let at = parts().into_iter().flatten().find(|p| view.shows(*p));
                        words.towns.extend(thing.name().zip(at).map(|(name, at)| (rank, name, at)));
                    }
                    (b"pois", Shape::Points) if zoom >= 12.0 => {
                        let Some(kind) = places::kind(kind) else { continue };
                        let urgent = sign(kind).map(|_| if kind == "hospital" { 0 } else { 1 });
                        let more = || MORE.iter().position(|k| *k == kind).filter(|_| zoom >= 14.5).map(|i| i + 2);
                        let urgent = urgent.filter(|n| *n == 0 || zoom >= 13.0);
                        let Some(rank) = urgent.or_else(more) else { continue };
                        let at = parts().into_iter().flatten().find(|p| view.shows(*p));
                        words.places.extend(at.map(|at| (rank, kind, thing.name().unwrap_or_default(), at)));
                    }
                    _ => {}
                }
            }
        }
    }

    let (wide, high) = (view.wide, view.high);
    let mut out = format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{wide}\" height=\"{high}\" viewBox=\"0 0 {wide} {high}\" \
         font-family=\"system-ui,-apple-system,Roboto,Arial,sans-serif\"><path fill=\"#e4e0d8\" d=\"M0 0h{wide}v{high}H0z\"/>\
         <g transform=\"scale({})\">",
        1.0 / FINE
    );
    let mut area = |color: &str, drawing: &Drawing| {
        if !drawing.0.is_empty() {
            let _ = write!(out, "<path fill=\"{color}\" d=\"{}\"/>", drawing.0);
        }
    };
    area("#f7f5f0", &earth);
    AREAS.iter().zip(&areas).for_each(|((color, _), drawing)| area(color, drawing));
    area("#a3d0ea", &water);
    area("#ddd6ca", &houses);
    out.push_str("<g fill=\"none\" stroke-linejoin=\"round\" stroke-linecap=\"round\">");
    let mut line = |color: &str, width: f64, dashes: &str, drawing: &Drawing| {
        if !drawing.0.is_empty() && !color.is_empty() && width > 0.0 {
            let width = width * FINE;
            let _ = write!(out, "<path stroke=\"{color}\" stroke-width=\"{width:.1}\"{dashes} d=\"{}\"/>", drawing.0);
        }
    };
    let dashes = " stroke-dasharray=\"7 7\" stroke-linecap=\"butt\"";
    line("#a3d0ea", grow(zoom, &[(9.0, 0.6), (13.0, 1.2), (18.0, 9.0)]), "", &rivers);
    line("#77726c", 1.2, dashes, &borders);
    let looks = Road::ALL.map(|r| r.look(zoom));
    for ((_, edge, width), drawing) in looks.iter().zip(&roads) {
        if zoom >= 11.0 {
            line(edge, width + if zoom < 13.0 { 1.0 } else { 2.0 }, "", drawing);
        }
    }
    for ((color, _, width), drawing) in looks.iter().zip(&roads) {
        line(color, *width, if *color == looks[0].0 { dashes } else { "" }, drawing);
    }
    line("#5e5a55", grow(zoom, &[(8.0, 0.6), (14.0, 1.6), (18.0, 4.0)]), dashes, &rails);
    out.push_str("</g></g>");

    let mut lettering = Lettering { view, room: Room::new(view), out, signs: BTreeSet::new() };
    // What stands above everything else gets its room first.
    let (bar, length) = scale(view, lang, units);
    for (at, long, tall) in
        [((wide / 2.0, high - STRIP / 2.0 - 1.0), wide - 4.0, STRIP - 2.0), ((wide - 19.0, 24.0), 30.0, 40.0)]
    {
        lettering.room.take(at, 0.0, long, tall, view);
    }
    let spots: Vec<Point> = pins.iter().map(|p| view.place(*p)).collect();
    let here = start.map(|s| view.place(s)).filter(|at| view.shows(*at));
    for at in &spots {
        lettering.room.take(*at, 0.0, 26.0, 26.0, view);
    }
    if let Some(at) = here {
        lettering.room.take(at, 0.0, 18.0, 18.0, view);
    }
    lettering.out.push_str(
        "<g text-anchor=\"middle\" fill=\"#111\" stroke=\"#fff\" stroke-width=\"3\" stroke-linejoin=\"round\" paint-order=\"stroke\">",
    );
    let (urgent, more): (Vec<_>, Vec<_>) = words.places.into_iter().partition(|p| p.0 < 2);
    lettering.places(urgent);
    lettering.towns(words.towns);
    lettering.routes(words.routes);
    lettering.streets(words.streets);
    lettering.places(more);
    let Lettering { mut out, signs, .. } = lettering;
    out.push_str("</g>");

    if let Some((x, y)) = here {
        let _ = write!(
            out,
            "<circle cx=\"{x:.1}\" cy=\"{y:.1}\" r=\"7\" fill=\"#fff\" stroke=\"#111\" stroke-width=\"4\"/>"
        );
    }
    // The nearest one on top.
    for (i, (x, y)) in spots.iter().enumerate().rev().filter(|(_, at)| view.shows(**at)) {
        let _ = write!(
            out,
            "<circle cx=\"{x:.1}\" cy=\"{y:.1}\" r=\"12\" fill=\"#ff6a13\" stroke=\"#111\" stroke-width=\"2\"/>\
             <text x=\"{x:.1}\" y=\"{:.1}\" text-anchor=\"middle\" font-size=\"13\" font-weight=\"bold\">{}</text>",
            y + 4.6,
            i + 1
        );
    }
    let (north, low) = (wide - 19.0, high - STRIP);
    // The strip goes over the edge, or a thin line of map would be under it.
    let _ = write!(
        out,
        "<path fill=\"#fff\" d=\"M-9 {low}h{}v{STRIP}v9H-9zM{} 5h28v38h-28z\"/>\
         <path fill=\"#111\" d=\"M{north} 8l6 13-6-3-6 3zM10 {}h{bar:.1}v3H10z\"/>\
         <g font-size=\"12\"><text x=\"{north}\" y=\"37\" text-anchor=\"middle\" font-size=\"15\" font-weight=\"bold\">N</text>\
         <text x=\"10\" y=\"{}\">{length}</text><text x=\"{}\" y=\"{}\" text-anchor=\"end\">{}</text></g></svg>",
        wide + 18.0,
        north - 14.0,
        high - 5.0,
        high - 8.5,
        wide - 8.0,
        high - 7.0,
        escaped(source)
    );
    Ok(Picture { svg: out, signs: signs.into_iter().collect() })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::square::{self, Drawn};

    const HERE: Spot = crate::places::NOWHERE;

    fn beside(north: f64, east: f64) -> Spot {
        Spot { lat: HERE.lat + north, lon: HERE.lon + east }
    }

    /// A map with one square, which has these things on it.
    fn map(things: &[Drawn]) -> (tempfile::TempDir, Vec<Map>) {
        let (x, y, ..) = tiles::square(14, HERE.lat, HERE.lon);
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("map");
        let square = (14, x, y, square::pretend(14, x, y, things));
        std::fs::write(&path, tiles::pretend(&[square])).unwrap();
        (folder, vec![Map::open(&path).unwrap()])
    }

    /// Browsers show nothing of a picture whose tags don't fit together.
    fn whole(svg: &str) {
        let mut open = vec![];
        for tag in svg.split('<').skip(1) {
            let (tag, text) = tag.split_once('>').unwrap();
            assert!(!text.contains('>') && tag.matches('"').count() % 2 == 0, "{tag}>{text}");
            let name = tag.split([' ', '/']).find(|n| !n.is_empty()).unwrap();
            assert!(["svg", "g", "path", "text", "rect", "circle"].contains(&name), "{tag}");
            if let Some(name) = tag.strip_prefix('/') {
                assert_eq!(open.pop(), Some(name), "{svg}");
            } else if !tag.ends_with('/') {
                open.push(name);
            }
        }
        assert!(open.is_empty() && !svg.contains("NaN") && !svg.contains("inf"), "{svg}");
    }

    #[test]
    fn every_place_is_on_the_picture() {
        for (wide, high) in [(360.0, 440.0), (920.0, 520.0), (720.0, 470.0)] {
            for far in [0.0, 0.0004, 0.01, 0.3, 2.0] {
                let spots = [HERE, beside(far, -far), beside(-far / 3.0, far / 2.0)];
                let view = View::around(&spots, 16.0, wide, high).unwrap();
                assert!((FARTHEST..=16.0).contains(&view.zoom), "{view:?}");
                for spot in spots {
                    let (x, y) = view.place(spot);
                    let clear = (15.0..=wide - 15.0).contains(&x) && (15.0..=high - STRIP - 15.0).contains(&y);
                    assert!(clear && view.holds(spot), "{far}: {x} {y} on {view:?}");
                }
                // One step closer would lose one of them, unless it's close enough.
                let closer = View { zoom: view.zoom + 1.0, ..view };
                assert!(view.zoom > 15.9 || spots.iter().any(|s| !closer.holds(*s)), "{view:?}");
            }
        }
        assert_eq!(View::around(&[], 16.0, 360.0, 440.0), None);
    }

    #[test]
    fn a_step_moves_the_map_by_a_part_of_the_picture() {
        let view = View { at: HERE, zoom: 14.0, wide: 360.0, high: 440.0 };
        for ((right, down), (x, y)) in [((0.5, 0.0), (0.0, 220.0)), ((0.0, -0.5), (180.0, 440.0))] {
            let (nx, ny) = view.moved(right, down).place(HERE);
            assert!((nx - x).abs() < 0.01 && (ny - y).abs() < 0.01, "{nx} {ny}");
        }
        // Nothing is north of the map.
        assert!(view.moved(0.0, -1e6).at.lat < 85.1);
    }

    #[test]
    fn names_are_never_upside_down() {
        for i in 0..32 {
            let (sin, cos) = (f64::from(i) * PI / 16.0).sin_cos();
            let places = straight(&[(0.0, 0.0), (cos * 300.0, sin * 300.0)], 80.0);
            assert!(!places.is_empty());
            for ((x, y), turned) in places {
                assert!((-FRAC_PI_2..=FRAC_PI_2).contains(&turned), "{turned}");
                assert!((x * sin - y * cos).abs() < 0.01, "it is on the street");
            }
        }
        assert!(straight(&[(0.0, 0.0), (50.0, 0.0)], 80.0).is_empty(), "too short");
        assert!(straight(&[(0.0, 0.0), (45.0, 0.0), (45.0, 45.0)], 80.0).is_empty(), "around a corner");
    }

    #[test]
    fn a_picture_has_what_the_map_has() {
        let edge = [beside(-0.004, -0.004), beside(-0.004, 0.004), beside(0.004, 0.004), beside(0.004, -0.004)];
        let (_folder, maps) = map(&[
            ("earth", Shape::Areas, &[("kind", "earth")], &edge),
            (
                "water",
                Shape::Areas,
                &[("kind", "lake")],
                &[beside(-0.003, 0.002), beside(-0.003, 0.003), beside(-0.002, 0.003)],
            ),
            (
                "roads",
                Shape::Lines,
                &[("kind", "major_road"), ("name", "<b>Main & Oak \"St\"")],
                &[beside(0.001, -0.004), beside(0.001, 0.004)],
            ),
            (
                "roads",
                Shape::Lines,
                &[("kind", "highway"), ("network", "US:I"), ("shield_text", "70")],
                &[beside(-0.001, 0.004), beside(-0.001, -0.004)],
            ),
            ("places", Shape::Points, &[("kind", "locality"), ("name", "Willowbrook")], &[beside(0.0, 0.001)]),
            ("pois", Shape::Points, &[("kind", "hospital"), ("name", "Saint <Somebody>")], &[beside(0.002, 0.0)]),
            ("nonsense", Shape::Lines, &[("kind", "?")], &[HERE, beside(0.001, 0.001)]),
        ]);
        let view = View { at: HERE, zoom: 15.5, wide: 720.0, high: 470.0 };
        let pins = [beside(0.0015, 0.002), beside(-0.002, -0.002), beside(5.0, 5.0)];
        let picture = draw(&maps, &view, Some(HERE), &pins, "© Some & Body", Lang::En, Units::Us).unwrap();
        let svg = &picture.svg;
        whole(svg);
        for there in [
            "&lt;b&gt;Main &amp; Oak &quot;St&quot;",
            ">I-70<",
            ">Willowbrook<",
            "Saint &lt;Somebody&gt;",
            ">1<",
            ">2<",
        ] {
            assert!(svg.contains(there), "{there} in {svg}");
        }
        assert!(svg.contains("© Some &amp; Body") && svg.contains("500 feet") && svg.contains(">H</text>"));
        assert!(!svg.contains(">3</text>"), "a pin that isn't on the picture");
        assert_eq!(picture.signs, ["hospital"]);
        whole(&legend("fire").unwrap());
        assert!(legend("hospital").unwrap().contains(">H<") && legend("?").is_none());
        // From farther away it has less on it, and it is never without a scale.
        for zoom in [4.0, 9.0, 11.0, 12.5, 13.5, 18.0] {
            for (lang, units, unit) in [
                (Lang::En, Units::Us, [" feet<", " mile"]),
                (Lang::En, Units::Metric, [" meters<", " km<"]),
                (Lang::Es, Units::Us, [" metros<", " km<"]),
            ] {
                let svg = draw(&maps, &View { zoom, ..view }, None, &[], "", lang, units).unwrap().svg;
                whole(&svg);
                assert!(unit.iter().any(|u| svg.contains(u)), "{zoom} {lang:?} {units:?}");
            }
        }
    }

    #[test]
    fn a_picture_without_a_map_is_only_empty() {
        let view = View { at: HERE, zoom: 14.0, wide: 360.0, high: 440.0 };
        whole(&draw(&[], &view, Some(HERE), &[HERE], "", Lang::Es, Units::Metric).unwrap().svg);
        let (x, y, ..) = tiles::square(14, HERE.lat, HERE.lon);
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("map");
        std::fs::write(&path, tiles::pretend(&[(14, x, y, b"\x1a\xff\xff\xff\x7f nothing that makes sense".to_vec())]))
            .unwrap();
        whole(&draw(&[Map::open(&path).unwrap()], &view, None, &[], "", Lang::En, Units::Us).unwrap().svg);
    }
}
