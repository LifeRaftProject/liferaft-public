//! Draws a piece of the map into a file, to look at it.
//!
//! cargo run --release --example picture -- OUT.svg LAT LON ZOOM WIDE HIGH LANG MAP...

use liferaft_core::lang::Lang;
use liferaft_core::locale::Units;
use liferaft_core::picture::{View, draw};
use liferaft_core::places::Spot;
use liferaft_core::tiles::Map;
use std::time::Instant;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let n = |i: usize| args[i].parse::<f64>().unwrap();
    let maps: Vec<Map> = args[7..].iter().map(|p| Map::open(p.as_ref()).unwrap()).collect();
    let view = View { at: Spot { lat: n(1), lon: n(2) }, zoom: n(3), wide: n(4), high: n(5) };
    let lang = if args[6] == "es" { Lang::Es } else { Lang::En };
    let begun = Instant::now();
    let pins = [Spot { lat: view.at.lat + 0.004, lon: view.at.lon + 0.003 }];
    let out = draw(&maps, &view, Some(view.at), &pins, "© OpenStreetMap, 2026-12-23", lang, Units::Us).unwrap().svg;
    println!("{} ms, {} KB", begun.elapsed().as_millis(), out.len() / 1000);
    std::fs::write(&args[0], out).unwrap();
}
