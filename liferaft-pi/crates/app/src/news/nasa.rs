use super::{Item, Snapshot};
use serde_json::Value;

// WordPress sends date_gmt as a UTC wall time without a zone suffix.
fn utc(value: &Value) -> Option<i64> {
    let date = value.as_str()?;
    if date.len() != 19
        || !date.bytes().enumerate().all(|(i, b)| match i {
            4 | 7 => b == b'-',
            10 => b == b'T',
            13 | 16 => b == b':',
            _ => b.is_ascii_digit(),
        })
        || date.ends_with(":60")
    {
        return None;
    }
    Some(format!("{date}Z").parse::<jiff::Timestamp>().ok()?.as_second())
}

fn entity(name: &str) -> Option<char> {
    Some(match name {
        "amp" => '&',
        "quot" => '"',
        "apos" => '\'',
        "nbsp" => ' ',
        "ndash" => '–',
        "mdash" => '—',
        "lsquo" => '‘',
        "rsquo" => '’',
        "ldquo" => '“',
        "rdquo" => '”',
        "hellip" => '…',
        _ => {
            let digits = name.strip_prefix('#')?;
            let number = match digits.strip_prefix(['x', 'X']) {
                Some(hex) => u32::from_str_radix(hex, 16).ok()?,
                None => digits.parse().ok()?,
            };
            char::from_u32(number)?
        }
    })
}

fn title(mut raw: &str) -> Option<String> {
    if raw.len() > 2048 {
        return None;
    }
    let mut text = String::new();
    while let Some((head, tail)) = raw.split_once('&') {
        text.push_str(head);
        if let Some((name, rest)) = tail.split_once(';')
            && name.len() <= 12
            && !name.contains([' ', '&'])
        {
            text.push(entity(name)?);
            raw = rest;
        } else {
            text.push('&');
            raw = tail;
        }
    }
    text.push_str(raw);
    if text.chars().any(|c| {
        c.is_control()
            || matches!(c, '<' | '>' | '\u{061c}' | '\u{200b}'..='\u{200f}'
                | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{2069}' | '\u{feff}')
    }) {
        return None;
    }
    let clean = text.split_whitespace().collect::<Vec<_>>().join(" ");
    (!clean.is_empty() && clean.chars().count() <= 240).then_some(clean)
}

pub(super) fn parse(bytes: &[u8], now: i64) -> Option<Snapshot> {
    let data: Value = serde_json::from_slice(bytes).ok()?;
    let rows = data.as_array()?;
    if rows.len() != 3 {
        return None;
    }
    let mut ids = Vec::with_capacity(3);
    let mut items = Vec::with_capacity(3);
    for row in rows {
        let id = row.get("id")?.as_u64()?;
        if id == 0 || ids.contains(&id) {
            return None;
        }
        ids.push(id);
        let path = row.get("link")?.as_str()?.strip_prefix("https://www.nasa.gov/")?;
        if path.is_empty() || path.chars().any(|c| c.is_control() || c.is_whitespace()) {
            return None;
        }
        let published = utc(row.get("date_gmt")?)?;
        let modified = utc(row.get("modified_gmt")?)?;
        if published > now || modified > now {
            return None;
        }
        items.push(Item { title: title(row.get("title")?.get("rendered")?.as_str()?)?, published });
    }
    items.sort_by_key(|item| std::cmp::Reverse(item.published));
    Some(Snapshot { generated_ms: items.first()?.published * 1000, items })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn batch() -> Value {
        Value::Array(
            [1, 3, 2]
                .map(|id| {
                    json!({
                        "id": id,
                        "date_gmt": format!("1970-01-01T00:00:0{id}"),
                        "modified_gmt": "1970-01-01T00:00:05",
                        "link": format!("https://www.nasa.gov/fictional/{id}/"),
                        "title": {"rendered": " Sample &amp; Test &#8212; &#x201C;Orbit&rdquo; "}
                    })
                })
                .into(),
        )
    }

    fn read(data: &Value) -> Option<Snapshot> {
        parse(&serde_json::to_vec(data).unwrap(), 5)
    }

    #[test]
    fn publication_controls_order_and_generation() {
        let snapshot = read(&batch()).unwrap();
        assert_eq!(snapshot.generated_ms, 3000);
        assert_eq!(snapshot.items.iter().map(|i| i.published).collect::<Vec<_>>(), [3, 2, 1]);
        assert_eq!(snapshot.items[0].title, "Sample & Test — “Orbit”");
    }

    #[test]
    fn rejects_entire_invalid_batch() {
        assert!(parse(b"[", 5).is_none());
        let mut short = batch();
        short.as_array_mut().unwrap().pop();
        assert!(read(&short).is_none());
        for (key, bad) in [
            ("id", json!(1)),
            ("id", json!(0)),
            ("id", json!(-3)),
            ("link", json!("https://www.nasa.gov.invalid/")),
            ("date_gmt", json!("1970-01-01T00:00:03Z")),
            ("date_gmt", json!("1970-01-01T00:00:06")),
            ("modified_gmt", json!(null)),
            ("modified_gmt", json!("1970-01-01T00:00:07")),
            ("title", json!({})),
        ] {
            let mut data = batch();
            data[2][key] = bad;
            assert!(read(&data).is_none(), "{key}");
        }
    }

    #[test]
    fn rejects_markup_invisible_titles_and_overflow() {
        for bad in ["<b>Sample</b>", "&#60;tag&#62;", "&#x202e;test", "&#10;", "&nbsp;", "&#x110000;"] {
            assert!(title(bad).is_none(), "{bad}");
        }
        assert!(title(&"a".repeat(240)).is_some());
        assert!(title(&"a".repeat(241)).is_none());
        assert!(title(&" ".repeat(2049)).is_none());
    }
}
