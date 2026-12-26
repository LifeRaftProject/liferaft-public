//! Takes a square of a street map apart, in Mapbox's format for vector tiles:
//! https://github.com/mapbox/vector-tile-spec/tree/master/2.1
//!
//! A square has layers, such as its roads, and each layer has things with
//! words and a drawing.

use crate::places::Spot;
use crate::proto::{self, Fields, Message, Value, varint};
use crate::tiles;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Shape {
    Points,
    Lines,
    Areas,
}

/// One layer. All its things share the same few words, so they are kept here.
pub struct Layer<'a> {
    pub name: &'a [u8],
    keys: Vec<&'a [u8]>,
    /// `None` for whatever isn't a text.
    values: Vec<Option<&'a str>>,
    wide: f64,
    body: &'a [u8],
}

/// One thing on the map, such as a piece of a road.
pub struct Thing<'a, 'l> {
    layer: &'l Layer<'a>,
    words: &'a [u8],
    pub shape: Shape,
    drawing: &'a [u8],
}

/// A place in the square, from 0 to 1. What crosses the edge goes beyond.
pub type Point = (f64, f64);

pub fn layers(square: &[u8]) -> impl Iterator<Item = Layer<'_>> {
    Fields(square).filter_map(|(n, layer)| {
        let (3, Value::Bytes(body)) = (n, layer) else { return None };
        let mut layer = Layer { name: proto::bytes(body, 1)?, keys: vec![], values: vec![], wide: 4096.0, body };
        for (n, v) in Fields(body) {
            match (n, v) {
                (3, Value::Bytes(key)) => layer.keys.push(key),
                (4, Value::Bytes(value)) => {
                    layer.values.push(proto::bytes(value, 1).and_then(|t| std::str::from_utf8(t).ok()));
                }
                (5, Value::Number(w)) if w > 0 => layer.wide = w as f64,
                _ => {}
            }
        }
        Some(layer)
    })
}

impl<'a> Layer<'a> {
    pub fn things<'l>(&'l self) -> impl Iterator<Item = Thing<'a, 'l>> {
        Fields(self.body).filter_map(move |(n, v)| {
            let (2, Value::Bytes(thing)) = (n, v) else { return None };
            let shape = match proto::number(thing, 3)? {
                1 => Shape::Points,
                2 => Shape::Lines,
                3 => Shape::Areas,
                _ => return None,
            };
            let words = proto::bytes(thing, 2).unwrap_or_default();
            Some(Thing { layer: self, words, shape, drawing: proto::bytes(thing, 4)? })
        })
    }
}

impl<'a> Thing<'a, '_> {
    fn value(&self, key: &str) -> Option<usize> {
        let mut rest = self.words;
        while let (Some(k), Some(v)) = (varint(&mut rest), varint(&mut rest)) {
            if self.layer.keys.get(usize::try_from(k).ok()?).is_some_and(|k| *k == key.as_bytes()) {
                return usize::try_from(v).ok();
            }
        }
        None
    }

    pub fn has(&self, key: &str) -> bool {
        self.value(key).is_some()
    }

    /// One of its words, or nothing if that isn't a text.
    pub fn word(&self, key: &str) -> &'a str {
        self.value(key).and_then(|v| *self.layer.values.get(v)?).unwrap_or_default()
    }

    /// Its name. Names come from many people, so they are cut to a sensible
    /// form.
    pub fn name(&self) -> Option<String> {
        let clean = self.word("name").chars().map(|c| if c.is_control() { ' ' } else { c }).take(80);
        let clean = clean.collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ");
        (!clean.is_empty()).then_some(clean)
    }

    /// What a road is called on its signs, such as I-70 or OH 318. Only the
    /// roads that people go by.
    pub fn route(&self) -> Option<String> {
        let (system, number) = (self.word("network").strip_prefix("US:")?, self.word("shield_text"));
        let good = !number.is_empty() && number.len() <= 4 && number.chars().all(|c| c.is_ascii_alphanumeric());
        match system {
            _ if !good => None,
            "I" => Some(format!("I-{number}")),
            state if state.len() == 2 => Some(format!("{state} {number}")),
            _ => None,
        }
    }

    /// Its drawing, in the parts that are drawn without lifting the pen.
    pub fn parts(&self) -> Vec<Vec<Point>> {
        let signed = |n: u64| (n >> 1) as i64 ^ -((n & 1) as i64);
        let (mut x, mut y, mut out, mut rest) = (0i64, 0i64, Vec::<Vec<Point>>::new(), self.drawing);
        while let Some(order) = varint(&mut rest) {
            let what = order & 7;
            // The last order closes a shape and has no numbers.
            for _ in 0..if what == 7 { 0 } else { order >> 3 } {
                let (Some(right), Some(down)) = (varint(&mut rest), varint(&mut rest)) else { return out };
                (x, y) = (x.wrapping_add(signed(right)), y.wrapping_add(signed(down)));
                let at = (x as f64 / self.layer.wide, y as f64 / self.layer.wide);
                match out.last_mut().filter(|_| what != 1) {
                    Some(part) => part.push(at),
                    None => out.push(vec![at]),
                }
            }
        }
        out
    }
}

/// A layer, the words of one thing on it, and the spots that it goes through.
pub type Drawn<'a> = (&'a str, Shape, &'a [(&'a str, &'a str)], &'a [Spot]);

/// Makes a square for tests, drawn like the real ones.
pub fn pretend(zoom: u8, x: u32, y: u32, things: &[Drawn]) -> Vec<u8> {
    let pack = |numbers: &[u64]| {
        let mut out = Message::default();
        numbers.iter().for_each(|n| out.varint(*n));
        out.0
    };
    let mut out = Message::default();
    for (layer, shape, words, spots) in things {
        let mut body = Message::default().bytes(1, layer.as_bytes());
        let (mut drawing, mut last) = (Vec::new(), (0i64, 0i64));
        for (i, spot) in spots.iter().enumerate() {
            let (sx, sy, right, down) = tiles::square(zoom, spot.lat, spot.lon);
            let place = |s: u32, own: u32, part: f64| ((f64::from(s) - f64::from(own) + part) * 4096.0).round() as i64;
            let now = (place(sx, x, right), place(sy, y, down));
            drawing.push(if i == 0 { 9 } else { 10 });
            for step in [now.0 - last.0, now.1 - last.1] {
                drawing.push(((step << 1) ^ (step >> 63)) as u64);
            }
            last = now;
        }
        if *shape == Shape::Areas {
            drawing.push(15);
        }
        let tags: Vec<u64> = (0..words.len() as u64).flat_map(|i| [i, i]).collect();
        let thing = Message::default().bytes(2, &pack(&tags)).number(3, *shape as u64 + 1).bytes(4, &pack(&drawing));
        body = body.bytes(2, &thing.0);
        for (key, _) in *words {
            body = body.bytes(3, key.as_bytes());
        }
        for (_, value) in *words {
            body = body.bytes(4, &Message::default().bytes(1, value.as_bytes()).0);
        }
        out = out.bytes(3, &body.number(5, 4096).0);
    }
    out.0
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The example from the format's own description.
    #[test]
    fn drawings_are_read_by_the_book() {
        let draw = |shape: u64, orders: &[u64]| {
            let mut drawing = Message::default();
            orders.iter().for_each(|n| drawing.varint(*n));
            let thing = Message::default().bytes(2, &[0, 0]).number(3, shape).bytes(4, &drawing.0);
            let value = Message::default().bytes(1, b" Main\tSt ");
            let layer = Message::default().bytes(1, b"roads").bytes(2, &thing.0).bytes(3, b"name").bytes(4, &value.0);
            Message::default().bytes(3, &layer.number(5, 100).0).0
        };
        let read = |square: &[u8]| {
            let layer = layers(square).next().unwrap();
            assert_eq!(layer.name, b"roads");
            let thing = layer.things().next().unwrap();
            assert_eq!(thing.name().unwrap(), "Main St");
            assert!(thing.has("name") && !thing.has("kind") && thing.word("kind").is_empty());
            (thing.shape, thing.parts())
        };
        let part = |points: &[(i32, i32)]| -> Vec<Point> {
            points.iter().map(|(x, y)| (f64::from(*x) / 100.0, f64::from(*y) / 100.0)).collect()
        };
        assert_eq!(read(&draw(1, &[17, 10, 14, 3, 9])), (Shape::Points, vec![part(&[(5, 7)]), part(&[(3, 2)])]));
        let lines = [9, 4, 4, 18, 0, 16, 16, 0, 9, 17, 17, 10, 4, 8];
        let expected = vec![part(&[(2, 2), (2, 10), (10, 10)]), part(&[(1, 1), (3, 5)])];
        assert_eq!(read(&draw(2, &lines)), (Shape::Lines, expected));
        let area = [9, 6, 12, 18, 10, 12, 24, 44, 15];
        assert_eq!(read(&draw(3, &area)), (Shape::Areas, vec![part(&[(3, 6), (8, 12), (20, 34)])]));
        // A drawing that ends in the middle is used as far as it goes.
        assert_eq!(read(&draw(2, &[9, 4, 4, 18, 0, 16, 16])).1, vec![part(&[(2, 2), (2, 10)])]);
        // So many points can't be in there.
        assert_eq!(read(&draw(2, &[9, 4, 4, u64::MAX - 5])).1, vec![part(&[(2, 2)])]);
    }
}
