//! Optional owner-only, offline locality lookup. The query is never a saved label.
//! In the private state folder, areas-CC.tsv is a trusted UTF-8 postal list in
//! GeoNames postal format (12 tab-separated columns, no header). No data ships
//! here. Check the source, date, license and attribution before preparing a list.
use super::{Country, Kind, Lang, Owner, SignedIn, Value, WORDS, context};
use axum::response::Response;
use liferaft_core::places::Spot;
use liferaft_core::tiles::Map;
use std::fs::File;
use std::io::{ErrorKind, Read};
use std::path::Path;

const SIZE: u64 = 16 * 1024 * 1024;
const INVALID: &str = "Cannot read the local area list. Check its format and size.";
const MISSING: &str = "No local area list for this country.";
const MANY: &str = "Too many matches. Try a more specific locality or postal code.";

fn find(path: &Path, code: &str, query: &str) -> Result<Vec<(String, Spot)>, &'static str> {
    let metadata =
        path.symlink_metadata().map_err(|e| if e.kind() == ErrorKind::NotFound { MISSING } else { INVALID })?;
    if !metadata.is_file() || metadata.len() == 0 || metadata.len() > SIZE {
        return Err(INVALID);
    }
    let mut list = String::new();
    File::open(path).and_then(|file| file.take(SIZE + 1).read_to_string(&mut list)).map_err(|_| INVALID)?;
    if list.len() as u64 != metadata.len() {
        return Err(INVALID);
    }
    let postal = |s: &str| s.split_whitespace().collect::<String>().to_ascii_uppercase();
    let zip = postal(query);
    let name = query.to_lowercase();
    let mut found = Vec::new();
    for row in list.lines() {
        if row.len() > 2048 {
            return Err(INVALID);
        }
        let mut columns = row.split('\t');
        let [country, area, town, region, _, _, _, _, _, lat, lon, _] =
            std::array::from_fn(|_| columns.next().unwrap_or_default().trim());
        if country != code
            || area.is_empty()
            || town.is_empty()
            || columns.next().is_some()
            || row.matches('\t').count() != 11
        {
            return Err(INVALID);
        }
        let point = Spot::new(lat.parse().map_err(|_| INVALID)?, lon.parse().map_err(|_| INVALID)?).ok_or(INVALID)?;
        if postal(area) != zip && town.to_lowercase() != name {
            continue;
        }
        let label = if region.is_empty() { town.to_string() } else { format!("{town}, {region}") };
        if label.chars().count() > WORDS || label.chars().any(char::is_control) {
            return Err(INVALID);
        }
        if !found.contains(&(label.clone(), point)) {
            if found.len() == 8 {
                return Err(MANY);
            }
            found.push((label, point));
        }
    }
    Ok(found)
}

pub(super) async fn review(owner: &Owner, who: &SignedIn, country: Country, language: Lang, query: &str) -> Response {
    let path = owner.hub.places.state.join(format!("areas-{}.tsv", country.code));
    let library = owner.hub.library();
    let query = query.to_string();
    let result = tokio::task::spawn_blocking(move || {
        let found = find(&path, country.code, &query)?;
        if found.is_empty() {
            return Err("No exact match in the local area list.");
        }
        let mut maps = Vec::new();
        for item in library.catalog.iter().filter(|i| i.kind == Kind::Map) {
            if item.path.symlink_metadata().is_ok_and(|m| m.is_file())
                && let Ok(map) = Map::open(&item.path)
            {
                maps.push((item.file.as_str(), map.bounds));
            }
        }
        Ok(found
            .into_iter()
            .map(|(label, point)| {
                let nearby: Vec<_> = maps
                    .iter()
                    .filter_map(|&(file, [w, s, e, n])| {
                        (w >= -180.0
                            && e <= 180.0
                            && s >= -90.0
                            && n <= 90.0
                            && w < e
                            && s < n
                            && (w..=e).contains(&point.lon)
                            && (s..=n).contains(&point.lat))
                        .then(|| file.to_owned())
                    })
                    .collect();
                context! { label, point => format!("{:.4}, {:.4}", point.lat, point.lon), nearby }
            })
            .collect::<Vec<Value>>())
    })
    .await
    .unwrap_or(Err(INVALID));
    let (choices, note) = match result {
        Ok(choices) => (choices, None),
        Err(note) => (vec![], Some(note)),
    };
    let more = context! {
        step => 3, country => country.code, country_name => country.name, language => language.code(),
        choices, note, local_pack => owner.hub.site().content.packs.contains(country.code),
    };
    owner.page(Some(who), "settings", "owner/setup.html", None, more)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn area_list_is_country_bound_and_rejects_incomplete_or_oversized_data() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("areas-US.tsv");
        let row = |name: &str| format!("US\t00000\t{name}\tWest Reach\tWR\t\t\t\t\t44.6\t-32.3\t4\n");
        std::fs::write(&path, row("Cove").repeat(3)).unwrap();
        assert_eq!(find(&path, "US", "00000").unwrap().len(), 1);
        assert_eq!(find(&path, "DE", "00000"), Err(INVALID));
        std::fs::write(&path, row("Cove") + &row("Reef").replace("44.6", "NaN")).unwrap();
        assert_eq!(find(&path, "US", "Cove"), Err(INVALID));
        let many: String = (0..9).map(|n| row(&format!("Cove {n}"))).collect();
        std::fs::write(&path, many).unwrap();
        assert_eq!(find(&path, "US", "00000"), Err(MANY));
        File::create(&path).unwrap().set_len(SIZE + 1).unwrap();
        assert_eq!(find(&path, "US", "00000"), Err(INVALID));
    }
}
