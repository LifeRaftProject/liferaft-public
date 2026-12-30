//! Whether people can read the pages: the colors, and what everybody can
//! change about them.

use super::*;
use std::collections::BTreeMap;

type Palette = BTreeMap<String, [f64; 3]>;

#[tokio::test]
async fn share_preview_explains_guest_requirements_without_changing_the_shelf() {
    let raft = raft(1);
    let url = "/share";
    assert!(closed(&raft.see(url, "").await));
    assert_eq!(raft.get(url).await.status(), StatusCode::NOT_FOUND);
    let (cookie, _) = raft.sign_in(PASSWORD).await.unwrap();
    let snapshot = || {
        (raft.hub.lock().saved.selection.clone(), std::fs::read(raft.dir.path().join("share/current/shelf.json")).unwrap())
    };
    let before = snapshot();
    let response = raft.see(url, &cookie).await;
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    let page = text(response).await;
    assert!(page.contains("without applying unsaved choices") && page.contains("Preview guest page"));
    assert!(page.contains("Sharing does not install them") && page.contains(" · revision "));
    assert!(page.contains("value=\"water-en\" data-language=\"en\"") && page.contains("Save what guests see"));
    assert_eq!(snapshot(), before);
}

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

#[tokio::test]
async fn stored_names_distinguish_same_title_files_before_editing() {
    use liferaft_core::own::About;
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let page = "/library/own";
    assert!(closed(&raft.see(page, "").await));
    assert_eq!(raft.get(page).await.status(), StatusCode::NOT_FOUND);
    let miss = "/library?q=quartzfolio";
    assert!(!text(raft.see(miss, &cookie).await).await.contains("#stored-files"));
    let files = [("Quartzfolio A.pdf", b"%PDF-1.7 A"), ("Volume B.pdf", b"%PDF-1.7 B")];
    let root = raft.dir.path();
    let folder = root.join("own");
    std::fs::create_dir_all(&folder).unwrap();
    raft.hub.change_own(|own| {
        for (name, bytes) in files {
            std::fs::write(folder.join(name), bytes).unwrap();
            own.describe(name, About::new("Workbook", "en", name, 1))?;
        }
        // An inert file for the scan size only. No reader is invoked.
        std::fs::write(folder.join("Tiny.pdf"), b"x").unwrap();
        own.describe("Tiny.pdf", About::new("Tiny", "en", "Tiny.pdf", 1))?;
        Ok(())
    }).unwrap();
    let current = || (raft.hub.lock().saved.selection.clone(), std::fs::read(root.join("share/current/shelf.json")).unwrap());
    let before = current();
    let view = async || {
        let response = raft.see(page, &cookie).await;
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        text(response).await
    };
    let missing = text(raft.see(miss, &cookie).await).await;
    assert!(missing.contains("No matches.") && links(&missing).contains(&"/library/own#stored-files".to_owned()));
    let listing = view().await;
    let (intro, saved_files) = listing.split_once("id=\"stored-files\"").unwrap();
    assert!(intro.contains("href=\"#add-files\""));
    let (rows, add) = saved_files.split_once("id=\"add-files\"").unwrap();
    assert!(rows.contains("Find in Page") && rows.contains("Quartzfolio A.pdf") && rows.contains("Volume B.pdf"));
    assert!(add.contains("id=\"add\""));
    let entries = listing.split_once("<ul class=\"entries\">").unwrap().1.split_once("</ul>").unwrap().0;
    assert_eq!(entries.matches("<bdi>Workbook</bdi>").count(), 2);
    let tiny = entries.split("<li>").find(|r| r.contains("value=\"Tiny.pdf\"")).unwrap();
    assert!(words(tiny.split_once("<details>").unwrap().0).contains("1 byte at last scan"));
    let mut ids = std::collections::HashSet::new();
    for (name, bytes) in files {
        let row = entries.split("<li>").find(|r| r.contains(&format!("name=\"file\" value=\"{name}\""))).unwrap();
        let summary = row.split_once("<details>").unwrap().0;
        let link = summary.split_once("</a>").unwrap().0;
        let id = link.split_once("aria-describedby=\"").unwrap().1.split_once('"').unwrap().0;
        assert!(!id.is_empty() && ids.insert(id));
        let marker = format!("id=\"{id}\"");
        assert_eq!(listing.matches(marker.as_str()).count(), 1);
        let description = summary.split_once(marker.as_str()).unwrap().1.split_once('>').unwrap().1;
        let label = words(description.split_once("</p>").unwrap().0);
        assert!(label.contains("Stored file") && label.contains(name));
        assert!(label.contains(&format!("{} bytes at last scan", bytes.len())));
        let visible = words(row.split_once("<details>").unwrap().0);
        assert!(visible.contains(name), "missing visible stored name for {name}");
        assert!(visible.contains(&format!("{} bytes", bytes.len())));
        assert!(words(row.split_once("/library/own/remove").unwrap().1).contains(name));
    }
    let change = [("key", key.as_str()), ("file", files[1].0), ("title", "Workbook <second>"), ("language", "en")];
    assert_eq!(location(&raft.send("/library/own/name", &cookie, &change).await), "/library/own?done=saved");
    let edited = view().await;
    assert!(edited.contains("Workbook &lt;second&gt;"));
    let saved = liferaft_core::own::list(&folder);
    assert_eq!(saved[files[0].0].title, "Workbook");
    assert_eq!(saved[files[1].0].title, "Workbook <second>");
    for (name, bytes) in files {
        assert_eq!(std::fs::read(folder.join(name)).unwrap(), bytes);
    }
    assert_eq!(current(), before);
    assert!(!raft.page("/en/books").await.contains("Workbook"));
}
