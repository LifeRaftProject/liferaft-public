use super::*;
use sha2::{Digest, Sha256};

fn snapshot(page: &str) -> serde_json::Value {
    let raw = page.split_once("id=\"kit-data\">").unwrap().1.split_once("</script>").unwrap().0;
    assert!(!raw.contains('<') && !raw.contains('>') && !raw.contains('&'));
    serde_json::from_str(raw).unwrap()
}

#[tokio::test]
async fn kit_snapshot_checks_saved_links_and_keeps_the_draft_private() {
    let raft = raft(1);
    let url = "/library/kit";
    let plans = "/setup/plans";
    let root = raft.dir.path();
    assert!(closed(&raft.see(url, "").await));
    assert_eq!(raft.get(url).await.status(), StatusCode::NOT_FOUND);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    assert!(links(&text(raft.see("/library", &cookie).await).await).contains(&url.to_owned()));
    let start = raft.see(url, &cookie).await;
    assert_eq!(start.headers()[header::CACHE_CONTROL], "no-store");
    let start = text(start).await;
    assert!(start.contains("Check maps and start"));
    assert!(start.contains("kiwix_metadata.py --topic puzzles --language eng --max-mib 500 --since 2025-01 &lt; catalog.xml"));
    assert!(start.contains("cannot verify the file"));
    assert!(links(&start).contains(&"/library/prepare?source=kiwix".to_owned()));
    let k = ("key", key.as_str());
    let all = ("include", "all");
    for fields in [vec![all], vec![("key", "wrong"), all], vec![k, all, all], vec![k, ("include", "other")]] {
        assert_eq!(location(&raft.send(url, &cookie, &fields).await), url);
    }
    let route = async |mode: &str| raft.send(url, &cookie, &[k, ("include", mode)]).await;
    let map = root.join("maps/ohio-region.pmtiles");
    let mut bytes = std::fs::read(&map).unwrap();
    let digest = liferaft_core::hex(&Sha256::digest(&bytes));
    let name = "Fictional </script> & <em>ridge</em> \"east\"";
    for (slot, rev, next, label) in [("0", "0", "1", name), ("1", "2", "3", "Quartz Ridge")] {
        let fields = [
            k,
            ("action", "save"),
            ("slot", slot),
            ("rev", rev),
            ("name", label),
            ("center", "44.6125,-32.3456"),
            ("radius", "10"),
            ("unit", "mi"),
        ];
        assert_eq!(location(&raft.send(plans, &cookie, &fields).await), plans);
        let link = [
            k,
            ("action", "link"),
            ("slot", slot),
            ("rev", next),
            ("file", "ohio-region.pmtiles"),
            ("digest", &digest),
        ];
        assert!(text(raft.send(plans, &cookie, &link).await).await.contains("Linked privately"));
    }
    let state = root.join("state/area-plans.json");
    let before = || {
        (
            std::fs::read(&state).unwrap(),
            std::fs::read(root.join("state/hub.json")).unwrap(),
            std::fs::read_link(root.join("share/current")).unwrap(),
        )
    };
    let old = before();
    raft.health.lock().unwrap().storage = Some((4567890123, 9000000000));
    let Line::Here(desk) = &raft.hub.line else { unreachable!() };
    desk.tick_after(1000);
    assert_eq!(raft.status().health.storage, Some((4567890123, 9000000000)));
    let response = route("all").await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    let html = text(response).await;
    for file in ["kit.css", "kit.js"] {
        let path = format!("{}/{file}", crate::web::static_base());
        assert!(html.contains(file));
        assert_eq!(raft.get(&path).await.status(), StatusCode::NOT_FOUND);
        assert_eq!(raft.see(&path, &cookie).await.status(), StatusCode::OK);
    }
    assert!(!html.contains(&digest) && !html.contains("44.6125") && !html.contains("ohio-region.pmtiles"));
    let kit = snapshot(&html);
    assert_eq!(kit["areas"][0], serde_json::json!({"name":name,"radius":10,"unit":"mi","resource":"map_0"}));
    assert_eq!(kit["areas"][1]["resource"], "map_0");
    assert_eq!(kit["version"], 2);
    assert_eq!(kit["mapsIncluded"], true);
    let rows = kit["resources"].as_array().unwrap();
    assert_eq!(rows.iter().filter(|r| r["provider"] == "pmtiles").count(), 1);
    let checked = rows.iter().find(|r| r["id"] == "map_0").unwrap();
    assert_eq!(checked["installed"], bytes.len());
    assert_eq!(checked["local"], 0);
    assert_eq!(checked["guest"], "selected");
    assert!(checked["indexNote"].as_str().unwrap().contains("Place index detected"));
    assert!(rows.iter().any(|r| r["provider"] == "local" && r["guest"] == "outside" && r["indexNote"].is_null()));
    let index = root.join("text/map-ohio-region.txt");
    std::fs::rename(&index, root.join("old-index.txt")).unwrap();
    for (body, expected) in [
        (None, "Place index missing"),
        (Some("broken"), "Cannot read the place index"),
        (Some("Life Raft places 1\n"), "No places indexed"),
        (Some(PLACES), "Place index is older"),
    ] {
        if let Some(body) = body {
            std::fs::write(&index, body).unwrap();
            std::fs::File::open(&index).unwrap().set_modified(std::time::UNIX_EPOCH).unwrap();
        }
        let now = snapshot(&text(route("all").await).await);
        let row = &now["resources"][0];
        assert!(row["indexNote"].as_str().unwrap().contains(expected));
        assert_eq!(row["installed"], bytes.len());
        assert_eq!(row["guest"], "selected");
        assert_eq!(now["areas"], kit["areas"]);
        assert_eq!(old, before());
    }
    assert_eq!(
        kit["storage"],
        serde_json::json!({"capacity":9000000000u64,"free":4567890123u64,"reserve":liferaft_core::own::HEADROOM,"other":null})
    );
    *bytes.last_mut().unwrap() ^= 1;
    std::fs::write(&map, bytes).unwrap();
    let stale = text(route("all").await).await;
    assert!(stale.contains("Checksum mismatch") && !stale.contains("kit-data"));
    raft.health.lock().unwrap().storage = Some((100, 50));
    desk.tick_after(2000);
    assert_eq!(raft.status().health.storage, Some((100, 50)));
    let books = snapshot(&text(route("books").await).await);
    assert_eq!(books["mapsIncluded"], false);
    assert!(books["areas"].as_array().unwrap().is_empty() && books["storage"]["free"].is_null());
    assert_eq!(old, before());
    assert!(!raft.page("/en/search?q=Quartz").await.contains("Quartz Ridge"));
    std::fs::write(&state, b"broken").unwrap();
    assert!(text(route("all").await).await.contains("Saved plans could not be read"));
    assert_eq!(std::fs::read(state).unwrap(), b"broken");
}
