//! Asks the lists of places in a folder something:
//! `cargo run --release --example places FOLDER LAT,LON WORDS` or `… =KIND`.
//! Maps in the folder are for the corners of streets.

use liferaft_core::places::{Found, Spot, near, search};
use liferaft_core::tiles::Map;

fn main() -> std::io::Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let (mut lists, mut maps) = (vec![], vec![]);
    for entry in std::fs::read_dir(&args[0])? {
        let path = entry?.path();
        if path.extension().is_some_and(|e| e == "pmtiles") {
            maps.push(Map::open(&path)?);
        } else {
            lists.push(std::fs::File::open(&path)?);
        }
    }
    let from = Spot::read(&args[1]).expect("a spot");
    for ask in &args[2..] {
        let start = std::time::Instant::now();
        let found = match ask.strip_prefix('=') {
            Some(kind) => Found { places: near(&lists, kind, from, 12)?, ..Default::default() },
            None => search(&maps, &lists, ask, from, 12)?,
        };
        let more = if found.close { " (only close)" } else { "" };
        println!("\n{ask}: {} ms{more} {}", start.elapsed().as_millis(), found.corrected.unwrap_or_default());
        for p in found.places {
            let way = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][p.way];
            println!(
                "  {:5.1} mi {way:2} {:9} {} ({}) {:.5},{:.5}",
                p.miles, p.kind, p.name, p.town, p.at.lat, p.at.lon
            );
        }
    }
    Ok(())
}
