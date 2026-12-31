use super::{Item, Snapshot};
use serde_json::Value;
use std::collections::HashSet;

/// USGS 4.5_day GeoJSON. Validate every report before selecting the newest five.
pub(super) fn parse(bytes: &[u8], now: i64) -> Option<Snapshot> {
    let feed: Value = serde_json::from_slice(bytes).ok()?;
    let meta = feed.get("metadata")?;
    let features = feed.get("features")?.as_array()?;
    let generated_ms = meta.get("generated")?.as_i64()?;
    if feed.get("type")?.as_str()? != "FeatureCollection"
        || meta.get("status")?.as_u64()? != 200
        || meta.get("count")?.as_u64()? != features.len() as u64
        || generated_ms <= 0
        || generated_ms / 1000 > now
        || now.saturating_sub(generated_ms / 1000) >= 2 * super::HOUR
    {
        return None;
    }

    let mut ids = HashSet::new();
    let mut reports = Vec::new();
    for feature in features {
        let id = feature.get("id")?.as_str()?;
        let props = feature.get("properties")?;
        let time = props.get("time")?.as_i64()?;
        let mag = props.get("mag")?.as_f64()?;
        let place = props.get("place")?.as_str()?;
        if feature.get("type")?.as_str()? != "Feature"
            || id.is_empty()
            || id.len() > 128
            || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            || !ids.insert(id)
            || time <= 0
            || time > generated_ms
            || !(4.5..=10.0).contains(&mag)
            || place.trim().is_empty()
            || place.len() > 512
            || place.chars().any(char::is_control)
        {
            return None;
        }
        reports.push((time, id, mag, place.trim()));
    }

    // Keep millisecond ordering even when two reports share the same display second.
    reports.sort_unstable_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(b.1)));
    let items = reports
        .into_iter()
        .take(5)
        .map(|(time, _, mag, place)| Item { title: format!("M{mag:.1} · {place}"), published: time / 1000 })
        .collect();
    Some(Snapshot { generated_ms, items })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn fixture(n: usize) -> Value {
        let features: Vec<_> = (0..n)
            .map(|i| {
                json!({
                    "type": "Feature", "id": format!("test{i}"),
                    "properties": {
                        "time": 9000 + i, "mag": 4.5, "place": format!("Example {i}"),
                        "title": "Unused source headline"
                    }
                })
            })
            .collect();
        json!({
            "type": "FeatureCollection",
            "metadata": {"status": 200, "count": n, "generated": 10999},
            "features": features
        })
    }

    fn read(feed: &Value) -> Option<Snapshot> {
        parse(&serde_json::to_vec(feed).unwrap(), 11)
    }

    #[test]
    fn newest_five_use_report_time_and_synthesized_titles() {
        let snapshot = read(&fixture(7)).unwrap();
        assert_eq!(snapshot.generated_ms, 10999);
        assert_eq!(snapshot.items.len(), 5);
        for (i, item) in snapshot.items.iter().enumerate() {
            assert_eq!(item.published, 9);
            assert_eq!(item.title, format!("M4.5 · Example {}", 6 - i));
        }
    }

    #[test]
    fn empty_requires_complete_successful_envelope() {
        assert!(read(&fixture(0)).unwrap().items.is_empty());
        assert!(parse(&serde_json::to_vec(&fixture(0)).unwrap(), 7210).is_none());
        assert!(parse(b"{", 11).is_none());
        for (field, value) in
            [("count", json!(1)), ("status", json!(503)), ("generated", json!(12000)), ("generated", Value::Null)]
        {
            let mut feed = fixture(0);
            feed["metadata"][field] = value;
            assert!(read(&feed).is_none(), "{field}");
        }
        let mut feed = fixture(0);
        feed["type"] = json!("Feature");
        assert!(read(&feed).is_none());
    }

    #[test]
    fn malformed_or_duplicate_report_outside_display_window_rejects_batch() {
        for (field, value) in [
            ("time", json!(11000)),
            ("time", json!("9000")),
            ("mag", Value::Null),
            ("mag", json!(4.4)),
            ("place", json!("  ")),
            ("place", json!("Example\nline")),
        ] {
            let mut feed = fixture(6);
            feed["features"][0]["properties"][field] = value;
            assert!(read(&feed).is_none(), "{field}");
        }
        for id in ["", "test1"] {
            let mut feed = fixture(6);
            feed["features"][0]["id"] = json!(id);
            assert!(read(&feed).is_none());
        }
    }
}
