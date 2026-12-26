//! The logo, the icons and the first look at both sites.

use super::*;

/// Every file from `web/static` that a page asks for.
fn files_of(html: &str) -> Vec<String> {
    let base = format!("{}/", crate::web::static_base());
    html.split(&base).skip(1).map(|rest| rest.split(['"', '\'', ' ', ')']).next().unwrap().to_string()).collect()
}

#[tokio::test]
async fn icons_come_without_signing_in_and_from_the_hub_only() {
    let raft = raft(1);
    let plain = owner::way_in(Arc::clone(&raft.dashboard));
    for path in ["/favicon.ico", "/apple-touch-icon.png", "/apple-touch-icon-precomposed.png", "/manifest.webmanifest"]
    {
        let guest = raft.get(path).await;
        let dashboard = raft.see(path, "").await;
        let door = plain.clone().oneshot(Request::get(path).header("host", "raft").body(Body::empty()).unwrap());
        let door = door.await.unwrap();
        for (who, r) in [("guest", &guest), ("dashboard", &dashboard), ("way in", &door)] {
            assert_eq!(r.status(), StatusCode::OK, "{who} {path}");
            assert!(r.headers().get(header::SET_COOKIE).is_none(), "{who} {path}");
        }
        let kind = guest.headers()[header::CONTENT_TYPE].to_str().unwrap().to_string();
        let right = match path {
            "/favicon.ico" => "image/x-icon",
            "/manifest.webmanifest" => "application/manifest+json",
            _ => "image/png",
        };
        assert_eq!(kind, right, "{path}");
    }

    // A phone finds every picture that the lists for its home screen name.
    let mut names = Vec::new();
    for (r, start) in
        [(raft.get("/manifest.webmanifest").await, "/"), (raft.see("/manifest.webmanifest", "").await, "/")]
    {
        let list: serde_json::Value = serde_json::from_str(&text(r).await).unwrap();
        assert_eq!((list["start_url"].as_str(), list["scope"].as_str()), (Some(start), Some("/")));
        names.push(list["name"].as_str().unwrap().to_string());
        for icon in list["icons"].as_array().unwrap() {
            let src = icon["src"].as_str().unwrap();
            assert!(src.starts_with("/static/"), "{src}");
            assert_eq!(raft.get(src).await.status(), StatusCode::OK, "{src}");
            assert_eq!(raft.see(src, "").await.status(), StatusCode::OK, "{src}");
        }
    }
    assert_ne!(names[0], names[1], "two sites, two names");
}

/// The pages say who made this and nothing else about a person.
#[tokio::test]
async fn every_page_carries_the_logo_and_one_name() {
    let raft = raft(1);
    let (cookie, _) = raft.sign_in(PASSWORD).await.unwrap();
    let logo = "/brand/logo-light.svg\" alt=\"Life Raft\"";
    for (path, line) in
        [("/en/", "Created by Robel"), ("/es/guide/water", "Creado por Robel"), ("/en/help", "Created by Robel")]
    {
        let page = raft.page(path).await;
        assert!(page.contains(logo) && page.contains("/brand/logo-dark.svg\""), "{path}");
        assert!(page.contains(line), "{path}");
        assert!(page.contains(concat!("Life Raft ", env!("CARGO_PKG_VERSION"))), "{path} must say its version");
        assert!(page.contains("rel=\"apple-touch-icon\"") && page.contains("rel=\"manifest\""), "{path}");
    }
    for path in ["/", "/hub", "/settings", "/label"] {
        let page = text(raft.see(path, &cookie).await).await;
        assert!(page.contains(logo) && page.contains("Created by Robel"), "{path}");
        assert!(page.contains(concat!("Life Raft ", env!("CARGO_PKG_VERSION"))), "{path} must say its version");
    }
    let door = text(raft.see("/signin", "").await).await;
    assert!(door.contains(logo), "{door}");
}

/// Each drawing that a guide names is there, and its page shows it with its words.
#[tokio::test]
async fn the_guides_show_their_drawings() {
    let raft = raft(1);
    for (page, words, least) in [
        ("/en/guide/cpr", "Arms straight", 6),
        ("/es/guide/cpr", "Brazos rectos", 6),
        ("/en/guide/firstaid", "Press hard on the wound", 6),
        ("/en/guide/water", "Bring clear water", 3),
        ("/es/guide/water", "Hierva el agua clara", 3),
        ("/en/guide/power", "Never run a generator inside", 3),
    ] {
        let html = raft.page(page).await;
        let figures = html.matches("<figure class=\"drawing\"").count();
        assert!(figures >= least && figures == html.matches("class=\"pic\"").count(), "{page}: {figures}");
        assert!(html.contains(words) && html.contains("/drawings.js\""), "{page}");
    }
}

/// What belongs to the dashboard isn't secret, but guests have no use for it.
#[tokio::test]
async fn guests_get_no_files_of_the_dashboard() {
    let raft = raft(1);
    let base = crate::web::static_base();
    for page in
        ["/en/", "/es/guide/cpr", "/en/map", "/en/meet", "/en/save", "/en/media", "/en/about", "/en/search?q=water"]
    {
        let html = raft.page(page).await;
        let files = files_of(&html);
        assert!(files.len() > 5, "{page}: {files:?}");
        for file in files {
            assert_eq!(raft.get(&format!("{base}/{file}")).await.status(), StatusCode::OK, "{page} needs {file}");
        }
        for tag in
            html.split('<').filter(|tag| ["link ", "script ", "img ", "source "].iter().any(|t| tag.starts_with(t)))
        {
            assert!(!tag.contains("http:") && !tag.contains("https:"), "{page} must not ask anybody else: {tag}");
        }
    }
    for file in [
        "owner.css",
        "owner.js",
        "vault.js",
        "watch.js",
        "incident.js",
        "incident.css",
        "kdbxweb.js",
        "hash-wasm.js",
        "brand/label-color.svg",
    ] {
        let path = format!("{base}/{file}");
        assert_eq!(raft.get(&path).await.status(), StatusCode::NOT_FOUND, "{file}");
        assert_eq!(raft.see(&path, "").await.status(), StatusCode::OK, "{file}");
    }
}

/// On a small phone the first screen has to be enough in a hurry.
#[tokio::test]
async fn urgent_notices_come_first_and_the_others_after_the_shortcuts() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let empty = raft.page("/en/").await;
    assert!(!empty.contains("href=\"#notices\"") && empty.contains("No local notice is posted"));
    for (words, urgent) in [("The bridge is closed", ""), ("Leave the low ground now", "1")] {
        let fields = [
            ("key", key.as_str()),
            ("message_en", words),
            ("message_es", "En español"),
            ("area_en", "Willowbrook"),
            ("source", "Oakdale Alerts"),
            ("age_minutes", "15"),
            ("hours", "3"),
            ("urgent", urgent),
        ];
        assert_eq!(location(&raft.send("/notices", &cookie, &fields).await), "/notices?done=posted");
    }
    let page = raft.page("/en/").await;
    let at = |what: &str| page.find(what).unwrap_or_else(|| panic!("{what} is missing: {page}"));
    let order = [
        "Leave the low ground now",
        "<h1>",
        "http://liferaft/",
        "type=\"search\"",
        "Local notices (1)",
        "class=\"tile first\"",
        "The bridge is closed",
    ];
    let places: Vec<usize> = order.iter().map(|what| at(what)).collect();
    assert!(places.is_sorted(), "{order:?} are at {places:?}");
    for (path, words) in [("/en/about", "How to find this page again"), ("/es/about", "Cómo volver a esta página")] {
        let page = raft.page(path).await;
        assert!(page.contains("id=\"back\"") && page.contains(words), "{path}");
        assert!(page.contains("http://liferaft/") && page.contains("http://192.168.50.1</b>"), "{path}");
    }
}

/// The name on a label is typed and printed in the browser. The hub never
/// hears of it.
#[tokio::test]
async fn a_label_has_no_place_for_secrets() {
    let raft = raft(1);
    let (cookie, _) = raft.sign_in(PASSWORD).await.unwrap();
    assert_eq!(raft.see("/label", "").await.status(), StatusCode::SEE_OTHER);
    let color = text(raft.see("/label", &cookie).await).await;
    let black = text(raft.see("/label?ink=black", &cookie).await).await;
    assert!(color.contains("#FF662F") && !black.contains("#FF662F"));
    for page in [&color, &black] {
        assert!(page.contains("data-label></text>") && page.contains("maxlength=\"24\"") && page.contains("/owner.js"));
        let form = page.split("data-label-form").nth(1).unwrap().split("</form>").next().unwrap();
        assert!(!form.contains("name=\"key\"") && !form.contains("<button"), "{form}");
        assert!(!page.contains("192.168.") && !page.contains("Password / "), "nothing about the networks");
    }
}
