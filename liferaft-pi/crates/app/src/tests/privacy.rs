//! What people without the password can reach, and what they never learn. The
//! addresses come out of the source itself, so that a new page can't be
//! forgotten here.

use super::*;
use std::collections::{BTreeSet, VecDeque};

/// Every address that a file of the source leads to, with something in the
/// place of its names.
fn addresses(source: &str) -> Vec<String> {
    let page = source.split("const PAGE: &str = \"").nth(1).and_then(|p| p.split('"').next());
    let one = |part: &str| {
        let path = part.trim_start();
        let path = match path.strip_prefix('"') {
            Some(path) => path.split('"').next().unwrap(),
            None if path.starts_with("PAGE") => page.unwrap(),
            None => panic!("an address that this test can't read: {}", &path[..path.len().min(60)]),
        };
        let place = |part: &str| match part {
            "{radio}" => "m43001234".into(),
            "{chat}" => "c0".into(),
            "{at}" => "1-1.1".into(),
            "{key}" => "cert-en".into(),
            "{id}" => "pets".into(),
            "{z}" | "{x}" | "{y}" | "{version}" => "0".into(),
            other => other.replace(['{', '}', '*'], ""),
        };
        path.split('/').map(place).collect::<Vec<String>>().join("/")
    };
    source.split(".route(").skip(1).map(one).collect()
}

#[tokio::test]
async fn every_address_of_the_dashboard_wants_the_password() {
    let raft = raft(1);
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut all = addresses(&std::fs::read_to_string(folder.join("owner.rs")).unwrap());
    for file in std::fs::read_dir(folder.join("owner")).unwrap() {
        all.extend(addresses(&std::fs::read_to_string(file.unwrap().path()).unwrap()));
    }
    assert!(all.len() > 90, "{all:?}");
    // Somebody who isn't signed in needs these. The last ones belong to the
    // page about the certificate, and the dashboard doesn't have them.
    let open = ["/signin", "/static/0/name", "/life-raft-hub.crt", "/terms/name", "/go", "/apps", "/apps/cert-en"];
    for path in all.iter().filter(|p| !open.contains(&p.as_str())) {
        assert!(closed(&raft.see(path, "").await), "GET {path}");
        assert!(closed(&raft.see(path, "__Host-liferaft=00ff").await), "GET {path} with a made-up cookie");
        assert!(closed(&raft.send(path, "", &[("key", "x"), ("sure", "1")]).await), "POST {path}");
    }
    // On the guest page those addresses don't exist, and nothing can be sent
    // to any address at all. The map and a shared file have the same address
    // there, and its first page only asks for the language.
    let both = ["/static/0/name", "/terms/name", "/file/cert-en", "/map/0/0/0/0", "/map/0/picture"];
    for path in all.iter().filter(|p| !both.contains(&p.as_str())) {
        assert_ne!(raft.get(path).await.status(), StatusCode::OK, "a guest at {path}");
    }
    for path in &all {
        let sent = raft.ask(Request::post(path).header("host", "192.168.50.1").body(Body::empty()).unwrap()).await;
        assert!(!sent.status().is_success(), "a guest sends to {path}");
    }
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND, "a private paper");
}

/// Everything that a guest can read, page by page.
async fn guests_read(raft: &Raft) -> Vec<(String, String)> {
    let mut seen = BTreeSet::new();
    let search = ["attic", "canary", "muster", "Alex", "Robin", "44.66"].map(|q| format!("/en/search?q={q}"));
    let mut left: VecDeque<String> =
        ["/en/", "/es/", "/en/media", "/en/ask", "/en/apps", "/en/languages"].map(String::from).into();
    left.extend(search);
    let mut out = vec![];
    while let Some(path) = left.pop_front() {
        if out.len() == 600 || !seen.insert(path.clone()) {
            continue;
        }
        let r = raft.get(&path).await;
        let is_page =
            r.headers().get(header::CONTENT_TYPE).is_some_and(|t| t.to_str().unwrap().starts_with("text/html"));
        if r.status() != StatusCode::OK || !is_page {
            continue;
        }
        let html = text(r).await;
        let own = |l: &String| l.starts_with("/en/") || l.starts_with("/es/");
        // The calculators and the map would go on forever.
        left.extend(links(&html).into_iter().filter(own).filter(|l| !l.contains("from=") && !l.contains("/tools?")));
        out.push((path, html));
    }
    out
}

/// All words in a folder and everything below it.
fn words_in(folder: &Path) -> String {
    let mut out = String::new();
    for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        let path = entry.path();
        if path.is_dir() {
            out += &words_in(&path);
        } else {
            out += &String::from_utf8_lossy(&std::fs::read(&path).unwrap_or_default());
        }
    }
    out
}

#[tokio::test(flavor = "multi_thread")]
async fn what_the_household_writes_never_reaches_a_guest() {
    let (raft, usb) = raft_with_a_radio();
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let k = ("key", key.as_str());
    let send = async |to: &str, fields: &[(&str, &str)]| {
        let r = raft.send(to, &cookie, &[&[k], fields].concat()).await;
        assert!(location(&r).contains("done="), "{to}: {} {}", r.status(), location(&r));
    };
    let until = async |path: &str, what: &str| {
        for _ in 0..2000 {
            let html = text(raft.see(path, &cookie).await).await;
            if words(&html).contains(what) {
                return html;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        panic!("{path} never said {what}");
    };
    let pills =
        [("name", "Canary pills"), ("kind", "medicine"), ("amount", "3"), ("unit", "packs"), ("place", "Canary attic")];
    send("/supplies", &[&[("inventory_revision", "0")], &pills[..]].concat()).await;
    send("/map/start", &[("from", "44.66000,-32.35000,Canary Lane 5")]).await;
    raft.send("/settings/wifi", &cookie, &[k, ("wifi", "canary-wifi-password")]).await;
    until("/radios", "Robin's house").await;
    raft.send("/messages/m43001234/use", &cookie, &[k, ("on", "1")]).await;
    until("/messages", "Connected.").await;
    usb.receive("1-1.1", 0, "Canary at the school until six", 1_798_000_000);
    until("/messages", "Canary at the school").await;
    let people = until("/messages/m43001234/people", "Alex").await;
    let alex = people.split("/messages/m43001234/p").nth(1).unwrap().split(['"', '#']).next().unwrap().to_string();
    send("/messages/group/add", &[("who", &format!("m43001234 p{alex}")), ("lang", "en")]).await;
    send(
        "/notices",
        &[
            ("message_en", "Water at the library."),
            ("message_es", "Agua en la biblioteca."),
            ("area_en", "Willowbrook"),
            ("source", "The county"),
            ("age_minutes", "0"),
            ("hours", "24"),
        ],
    )
    .await;
    raft.later(1);

    let private = ["canary", "Robin", "Alex next door", "muster", "44.66000", PASSWORD];
    let pages = guests_read(&raft).await;
    assert!(pages.len() > 60, "only {} pages", pages.len());
    assert!(pages.iter().any(|(_, html)| html.contains("Water at the library.")), "what is meant for them is there");
    for (path, html) in &pages {
        // A search page repeats what was asked, and nothing else.
        let asked = path.split("q=").nth(1).and_then(|q| q.split('&').next()).unwrap_or("").to_lowercase();
        for secret in private.iter().map(|s| s.to_lowercase()).filter(|s| asked.is_empty() || !s.starts_with(&asked)) {
            assert!(!html.to_lowercase().contains(&secret), "{path} says {secret}");
        }
        assert!(!html.contains("cert-en") && !html.contains("Canary "), "{path}");
    }
    // The part for guests can't even read it, because it isn't in its folder.
    let theirs = words_in(&raft.dir.path().join("share")).to_lowercase();
    assert!(theirs.contains("water at the library."), "{theirs}");
    for secret in private.iter().filter(|s| **s != PASSWORD) {
        assert!(!theirs.contains(&secret.to_lowercase()), "{secret}");
    }

    // The report is for somebody who helps, so it has no names either.
    let report = text(raft.see("/hub/report", &cookie).await).await;
    assert!(report.contains("== Radios") && report.contains("Meshtastic"), "{report}");
    for secret in private {
        assert!(!report.to_lowercase().contains(&secret.to_lowercase()), "the report says {secret}:\n{report}");
    }
}

#[tokio::test]
async fn app_labels_follow_the_visible_catalog_and_guest_selection() {
    fn sample(owner: Option<&Locale>) -> Result<Site, String> {
        let mut content = town_texts(owner)?;
        for app in &mut content.apps.list {
            app.name = match app.id.as_str() {
                "meshtastic" => "Quartz \"A\" & <B>".into(),
                "meshcore" => "Willow & Birch".into(),
                _ => continue,
            };
        }
        Site::with(content)
    }
    let raft = raft_by(1, |dir| crate::radio::pretend::Pretend::nothing(&dir.join("radio")), Setup::without_updates, sample);
    for name in ["Meshtastic-2.8.5.apk", "MeshCore-1.52.0.apk"] {
        std::fs::write(raft.dir.path().join("apps").join(name), [0_u8; 1000]).unwrap();
    }
    raft.hub.change_own(|_| Ok(())).unwrap();
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let first = "Quartz &quot;A&quot; &amp; &lt;B&gt;";
    let second = "Willow &amp; Birch";
    let check = |html: &str, action: &str, title: &str, family: &str| {
        let visible = format!("{action} (1 KB)");
        assert!(html.contains(&format!("<h2>{title}</h2>")));
        let label = format!("aria-label=\"{visible} - {title}\"");
        assert_eq!(html.matches(&label).count(), 1);
        let button = format!("{label} class=\"button\" href=\"/file/app-{family}\">{visible}</a>");
        assert!(html.contains(&button));
        assert!(!html.contains("Quartz \"A\"") && !html.contains("<B>"));
    };
    assert!(closed(&raft.see("/radios/phone", "").await));
    let owner = text(raft.see("/radios/phone", &cookie).await).await;
    check(&owner, "Download for Android", first, "meshtastic");
    check(&owner, "Download for Android", second, "meshcore");
    for lang in ["en", "es"] {
        assert_eq!(raft.get(&format!("/{lang}/apps")).await.status(), StatusCode::NOT_FOUND);
    }
    raft.share_also(&curated_key(&raft), &cookie, &key).await;
    let languages = [("en", "Download for Android"), ("es", "Descargar para Android")];
    for (lang, action) in languages {
        let page = raft.page(&format!("/{lang}/apps")).await;
        check(&page, action, first, "meshtastic");
        assert!(!page.contains("Willow") && !page.contains("/file/app-meshcore"));
    }
    assert_eq!(raft.get("/file/app-meshcore").await.status(), StatusCode::NOT_FOUND);
    let other = raft.hub.library().catalog.iter().find(|i| i.id == "meshcore").unwrap().key.clone();
    raft.share_also(&other, &cookie, &key).await;
    for (lang, action) in languages {
        let page = raft.page(&format!("/{lang}/apps")).await;
        check(&page, action, first, "meshtastic");
        check(&page, action, second, "meshcore");
    }
}
