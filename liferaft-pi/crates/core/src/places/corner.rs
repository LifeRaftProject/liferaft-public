//! Where two streets meet. The list only has one spot for each street in a
//! town, so the corner is looked up on the map itself.

use super::{Hit, Place, Spot, once};
use crate::square::{Point, layers};
use crate::tiles::{self, Map};
use std::collections::HashMap;
use std::io;

/// On these squares every street has its name, and they are quick to read.
const ZOOM: u8 = 14;
/// About 50 feet, in squares. A street with two lanes on each side is drawn
/// as two lines.
const TOUCHING: f64 = 0.008;
/// The most squares to look at for one question.
const SQUARES: usize = 60;
/// The middles of two streets that meet are rarely farther apart, in miles.
const REACH: f64 = 6.0;

/// Finds the corners of any of the first streets with any of the others.
pub(super) fn corners(maps: &[Map], first: &[Hit], second: &[Hit], from: Spot) -> io::Result<Vec<Place>> {
    let mut pairs: Vec<(f64, &Place, &Place)> = Vec::new();
    for a in first {
        for b in second.iter().filter(|b| b.place.name != a.place.name) {
            let (miles, _) = a.place.at.to(b.place.at);
            if miles <= REACH {
                // Streets in the same part of a town meet more likely.
                pairs.push(((a.score + b.score) * (1.0 + miles / 2.0), &a.place, &b.place));
            }
        }
    }
    pairs.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut squares: HashMap<(u32, u32), Vec<u8>> = HashMap::new();
    let mut found: Vec<Place> = Vec::new();
    for (_, a, b) in pairs.iter().take(8) {
        let mut touching: Vec<(f64, Spot)> = Vec::new();
        for (x, y) in around(a.at, b.at) {
            if !squares.contains_key(&(x, y)) {
                if squares.len() == SQUARES {
                    continue;
                }
                squares.insert((x, y), tiles::unpacked(maps, ZOOM, x, y)?.unwrap_or_default());
            }
            let place = |(right, down): Point| {
                let (lat, lon) = tiles::point(ZOOM, x, y, right, down);
                Spot { lat, lon }
            };
            touching.extend(meet(&squares[&(x, y)], &a.name, &b.name).into_iter().map(|(far, at)| (far, place(at))));
        }
        touching.sort_by(|a, b| a.0.total_cmp(&b.0));
        found.extend(touching.into_iter().map(|(_, at)| {
            let (miles, way) = from.to(at);
            let name = format!("{} & {}", a.name, b.name);
            let near = if at.to(a.at).0 <= at.to(b.at).0 { a } else { b };
            Place { name, kind: "corner".into(), town: near.town.clone(), at, miles, way }
        }));
    }
    let mut found = once(found.into_iter(), 10);
    found.sort_by(|a, b| a.miles.total_cmp(&b.miles));
    Ok(found)
}

/// The squares around two spots, and a little more on every side.
fn around(a: Spot, b: Spot) -> impl Iterator<Item = (u32, u32)> {
    let ((ax, ay, ..), (bx, by, ..)) = (tiles::square(ZOOM, a.lat, a.lon), tiles::square(ZOOM, b.lat, b.lon));
    let last = (1u32 << ZOOM) - 1;
    let side = move |a: u32, b: u32| a.min(b).saturating_sub(1)..=(a.max(b) + 1).min(last);
    side(ax, bx).flat_map(move |x| side(ay, by).map(move |y| (x, y)))
}

/// Where two streets touch in a square, and how closely.
fn meet(square: &[u8], a: &str, b: &str) -> Vec<(f64, Point)> {
    let (mut first, mut second) = (Vec::new(), Vec::new());
    for layer in layers(square).filter(|l| l.name == b"roads") {
        for thing in layer.things() {
            let is = |name: &str| thing.name().is_some_and(|n| n == name) || thing.route().is_some_and(|r| r == name);
            if is(a) {
                first.extend(thing.parts());
            } else if is(b) {
                second.extend(thing.parts());
            }
        }
    }
    let mut out = Vec::new();
    for one in &first {
        for other in &second {
            for p in one.windows(2) {
                let near = other.windows(2).map(|q| closest([p[0], p[1]], [q[0], q[1]]));
                out.extend(near.filter(|(far, _)| *far <= TOUCHING));
            }
        }
    }
    // A corner outside of the square is in the next one as well.
    out.retain(|(_, (x, y))| (0.0..1.0).contains(x) && (0.0..1.0).contains(y));
    out
}

/// How close two straight pieces come to one another, and where.
fn closest(p: [Point; 2], q: [Point; 2]) -> (f64, Point) {
    let minus = |a: Point, b: Point| (a.0 - b.0, a.1 - b.1);
    let cross = |a: Point, b: Point| a.0 * b.1 - a.1 * b.0;
    let along = |a: Point, by: f64, way: Point| (a.0 + by * way.0, a.1 + by * way.1);
    let (r, s, gap) = (minus(p[1], p[0]), minus(q[1], q[0]), minus(q[0], p[0]));
    let across = cross(r, s);
    if across != 0.0 {
        let (t, u) = (cross(gap, s) / across, cross(gap, r) / across);
        if (0.0..=1.0).contains(&t) && (0.0..=1.0).contains(&u) {
            return (0.0, along(p[0], t, r));
        }
    }
    // They don't cross, so one of the four ends is closest.
    let to_end = |end: Point, [a, b]: [Point; 2]| {
        let (way, more) = (minus(b, a), minus(end, a));
        let long = way.0 * way.0 + way.1 * way.1;
        let t = if long > 0.0 { ((more.0 * way.0 + more.1 * way.1) / long).clamp(0.0, 1.0) } else { 0.0 };
        let gap = minus(end, along(a, t, way));
        (gap.0.hypot(gap.1), end)
    };
    let ends = [to_end(p[0], q), to_end(p[1], q), to_end(q[0], p), to_end(q[1], p)];
    ends.into_iter().min_by(|a, b| a.0.total_cmp(&b.0)).unwrap_or((f64::MAX, p[0]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn straight_pieces_know_how_close_they_come() {
        let street = [(0.0, 0.5), (1.0, 0.5)];
        assert_eq!(closest(street, [(0.25, 0.0), (0.25, 1.0)]), (0.0, (0.25, 0.5)));
        // A T, a gap, one behind the other, and one beside the other.
        assert_eq!(closest(street, [(0.25, 0.5), (0.25, 1.0)]).0, 0.0);
        let (far, at) = closest(street, [(0.25, 0.6), (0.25, 1.0)]);
        assert!((far - 0.1).abs() < 1e-9 && at == (0.25, 0.6));
        assert!((closest(street, [(1.2, 0.5), (2.0, 0.5)]).0 - 0.2).abs() < 1e-9);
        assert!((closest(street, [(0.0, 0.7), (1.0, 0.7)]).0 - 0.2).abs() < 1e-9);
        // A piece without any length.
        assert_eq!(closest([(0.5, 0.5); 2], street).0, 0.0);
    }
}
