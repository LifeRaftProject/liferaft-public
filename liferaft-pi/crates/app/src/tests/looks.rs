//! Whether people can read the pages: the colors, and what everybody can
//! change about them.

use super::*;
use std::collections::BTreeMap;

type Palette = BTreeMap<String, [f64; 3]>;

/// The palettes in one of the style sheets, in their order.
fn palettes(file: &str) -> Vec<Palette> {
    let css = std::str::from_utf8(crate::web::built_in(file).unwrap()).unwrap();
    let blocks = css.split('{').filter_map(|part| part.split_once('}')).map(|(block, _)| block);
    let color = |line: &str| {
        let (name, value) = line.trim().strip_prefix("--")?.split_once(':')?;
        let hex = value.trim().strip_prefix('#').filter(|hex| hex.len() == 6)?;
        let part = |at: usize| f64::from(u8::from_str_radix(&hex[at..at + 2], 16).unwrap()) / 255.0;
        Some((name.to_string(), [part(0), part(2), part(4)]))
    };
    let all = blocks.map(|block| block.split(';').filter_map(color).collect::<Palette>());
    // The one for paper has fewer colors.
    all.filter(|p| p.contains_key("primary-tint")).collect()
}

/// How well one color can be told from another, from 1 to 21, as in the Web
/// Content Accessibility Guidelines.
fn contrast(a: [f64; 3], b: [f64; 3]) -> f64 {
    let light = |c: [f64; 3]| {
        let [r, g, b] = c.map(|v| if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) });
        0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05
    };
    let (a, b) = (light(a), light(b));
    a.max(b) / a.min(b)
}

/// Every color of a text, with the grounds that it stands on.
const TEXTS: [(&str, &[&str]); 11] = [
    (
        "ink",
        &[
            "ground",
            "panel",
            "panel-2",
            "field",
            "primary-tint",
            "coral-tint",
            "ok-tint",
            "warn-tint",
            "crit-tint",
            "mark",
        ],
    ),
    ("soft", &["ground", "panel", "panel-2"]),
    ("link", &["ground", "panel"]),
    ("primary", &["ground", "panel", "primary-tint"]),
    ("primary-ink", &["primary"]),
    ("on-solid", &["solid"]),
    ("coral", &["ground", "panel", "coral-tint"]),
    ("ok", &["panel", "ok-tint"]),
    ("warn", &["panel", "warn-tint"]),
    ("crit", &["panel", "crit-tint"]),
    ("panel", &["crit"]),
];

#[test]
fn every_text_can_be_read_in_all_colors() {
    for (file, count, least) in [("style.css", 4, 4.5), ("contrast.css", 3, 7.0)] {
        let found = palettes(file);
        assert_eq!(found.len(), count, "{file}");
        // The same colors, whether the phone asks for them or somebody chose them.
        assert_eq!(found[count - 1], found[1], "{file}");
        assert!(count == 3 || found[0] == found[2], "{file}");
        for (n, palette) in found.iter().enumerate() {
            for (text, grounds) in TEXTS {
                for ground in grounds {
                    let is = contrast(palette[text], palette[*ground]);
                    assert!(is >= least, "{file}, palette {n}: {text} on {ground} has only {is:.2}");
                }
            }
        }
    }
}

#[tokio::test]
async fn everybody_can_choose_how_the_pages_look() {
    let raft = raft(1);
    let (cookie, _) = raft.sign_in(PASSWORD).await.unwrap();
    let pages = [
        (raft.page("/en/").await, "Very large"),
        (raft.page("/es/guide/power").await, "Muy grande"),
        (text(raft.see("/", &cookie).await).await, "Very large"),
        (text(raft.see("/signin", "").await).await, "Very large"),
    ];
    for (page, word) in pages {
        let choices = page.split("id=\"looks\"").nth(1).unwrap().split("</section>").next().unwrap();
        assert!(choices.contains(word) && choices.matches("type=\"radio\"").count() == 8, "{choices}");
        // The script comes after what it changes, and before the first text.
        let at = |what: &str| page.find(what).unwrap_or_else(|| panic!("{what} is missing"));
        assert!(
            at("style.css") < at("contrast.css") && at("contrast.css") < at("theme.js") && at("theme.js") < at("<body")
        );
    }
    for name in ["contrast.css", "theme.js"] {
        let path = format!("{}/{name}", crate::web::static_base());
        assert_eq!(raft.get(&path).await.status(), StatusCode::OK, "{path}");
    }
}
