//! The six modes, on the dashboard and for guests.

use super::*;
use liferaft_core::mode::Mode;

/// Where the large buttons on the guest page lead, in their order.
async fn tiles(raft: &Raft, lang: &str) -> Vec<String> {
    let page = raft.page(&format!("/{lang}/")).await;
    let tiles = page.split("class=\"tiles\"").nth(1).unwrap().split("</nav>").next().unwrap().to_string();
    links(&tiles).into_iter().map(|l| l.trim_start_matches(&format!("/{lang}/")).to_string()).collect()
}

async fn change(raft: &Raft, (cookie, key): &(String, String), mode: Mode) {
    let r = raft.send("/mode", cookie, &[("key", key), ("mode", mode.code())]).await;
    assert_eq!(location(&r), if mode == Mode::Normal { "/?done=normal" } else { "/?done=mode" });
}

#[tokio::test]
async fn only_the_owner_changes_the_mode() {
    let raft = raft(1);
    assert!(closed(&raft.see("/mode", "").await) && closed(&raft.send("/mode", "", &[("mode", "travel")]).await));
    let who = raft.sign_in(PASSWORD).await.unwrap();
    let (cookie, key) = &who;
    for fields in [&[("mode", "travel")][..], &[("key", key), ("mode", "storm")], &[("key", key)]] {
        assert_eq!(location(&raft.send("/mode", cookie, fields).await), "/mode?problem=form");
    }
    assert_eq!(raft.status().modes.now, Mode::Normal);
    let home = words(&text(raft.see("/", cookie).await).await);
    assert!(home.contains("Mode: Normal.") && !home.contains("Something happening?"), "{home}");

    for mode in Mode::ALL {
        change(&raft, &who, mode).await;
        assert_eq!(raft.status().modes.now, mode);
        for page in ["/", "/mode"] {
            let html = text(raft.see(page, cookie).await).await;
            assert!(!html.contains("href=\"/incident"), "{mode:?} {page}");
            let read = words(&html);
            assert!(read.contains(mode.name()) && !html.contains("undefined"), "{mode:?} {page}");
            for link in links(&html).iter().filter(|l| l.starts_with('/') && !l.starts_with("/static/")) {
                let to = link.split('#').next().unwrap();
                let r = raft.see(to, cookie).await;
                assert!(
                    r.status() == StatusCode::OK,
                    "{mode:?} {page} leads to {link}: {} {}",
                    r.status(),
                    location(&r)
                );
            }
        }
        // Everything that it does stands on the page.
        let page = words(&text(raft.see("/mode", cookie).await).await);
        assert!(Mode::ALL.iter().all(|m| page.contains(m.when()) == (*m != mode)), "{mode:?}");
        assert!(mode.does(mode.usual()).iter().all(|line| page.contains(line)), "{mode:?}");
    }
    // Nothing went out or on by itself.
    assert!(
        raft.status().network.guest.is_none() && raft.hub.lock().saved.board.showing(jiff::Timestamp::now()).is_empty()
    );
}

#[tokio::test]
async fn guests_find_first_what_the_mode_is_about() {
    let raft = raft(1);
    let who = raft.sign_in(PASSWORD).await.unwrap();
    let usual = ["guide/water", "guide/power", "guide/medical", "emergencies", "help", "map", "meet", "save"];
    for lang in ["en", "es"] {
        change(&raft, &who, Mode::Normal).await;
        assert_eq!(tiles(&raft, lang).await, usual);
        change(&raft, &who, Mode::Outage).await;
        assert_eq!(tiles(&raft, lang).await[..3], ["guide/power", "guide/water", "guide/medical"]);
        change(&raft, &who, Mode::Emergency).await;
        let now = tiles(&raft, lang).await;
        assert_eq!(now[..3], ["emergencies", "guide/medical", "help"]);
        assert_eq!(now.len(), usual.len(), "nothing is lost");
    }
}

#[tokio::test]
async fn the_owner_can_keep_music_while_the_hub_saves_power() {
    let raft = raft(1);
    let who = raft.sign_in(PASSWORD).await.unwrap();
    let (cookie, key) = &who;
    let off = "The hub is saving power, so music and videos are off.";
    change(&raft, &who, Mode::Outage).await;
    assert!(raft.hub.saving() && raft.hub.quiet());
    assert!(raft.page("/en/media").await.contains("notice"));
    assert!(words(&text(raft.see("/media", cookie).await).await).contains(off));

    let tune = [("key", &key[..]), ("mode", "outage"), ("minutes", "15"), ("media", "1")];
    assert_eq!(location(&raft.send("/mode/choice", cookie, &tune).await), "/mode?done=saved");
    assert!(raft.hub.saving() && !raft.hub.quiet());
    assert!(!words(&text(raft.see("/media", cookie).await).await).contains(off));
    let home = text(raft.see("/", cookie).await).await;
    assert!(home.contains("name=\"minutes\" value=\"15\" checked") && !home.contains("value=\"120\" checked"));
    let page = words(&text(raft.see("/mode", cookie).await).await);
    assert!(page.contains("Music and videos still play, which takes the most power."));
    let odd = [("key", &key[..]), ("mode", "outage"), ("minutes", "7")];
    assert_eq!(location(&raft.send("/mode/choice", cookie, &odd).await), "/mode?problem=minutes");
    change(&raft, &who, Mode::Normal).await;
    assert!(!raft.hub.saving());
}

#[tokio::test]
async fn away_from_home_guests_learn_nothing_about_it() {
    let raft = raft(1);
    let who = raft.sign_in(PASSWORD).await.unwrap();
    let (cookie, key) = &who;
    let fields = [("key", &key[..]), ("from", "44.66000,-32.35000,The blue house"), ("guests", "1")];
    assert_eq!(location(&raft.send("/map/start", cookie, &fields).await), "/map?done=start");
    let card = liferaft_core::radios::Asked {
        name: "Attic".into(),
        firmware: liferaft_core::radio::Firmware::Meshtastic,
        card: Some("https://meshtastic.org/v/#abc".into()),
    };
    raft.hub.answering(vec![card.clone()]);
    let private = ["The blue house", "Attic", "44.66000", "555-0142", "555-0117", "Market St", "101.300"];
    // And whatever else the texts have from near a home.
    let contacts = SITE.content.contacts.contacts.iter().filter(|c| c.local && c.number.len() > 6);
    let private: Vec<&str> = private.into_iter().chain(contacts.map(|c| c.number.as_str())).collect();
    let poison = &SITE.content.contacts.contacts.iter().find(|c| c.id == "poison").unwrap().number;
    let seen = async || {
        let mut all = String::new();
        let search = "search?q=hawthorn+power".to_string();
        for page in ["", "help", "guide/power", "guide/radio", "map", "ask", "save", &search] {
            all += &words(&raft.page(&format!("/en/{page}")).await);
            all += &raft.page(&format!("/es/{page}")).await;
        }
        let pack = raft.get("/pack/life-raft-en.zip").await;
        all += &String::from_utf8_lossy(&pack.into_body().collect().await.unwrap().to_bytes());
        all + &std::fs::read_to_string(raft.dir.path().join("share/notices.json")).unwrap()
    };
    let at_home = seen().await;
    assert!(private.iter().all(|word| at_home.contains(word)), "{private:?}");

    change(&raft, &who, Mode::Travel).await;
    raft.hub.answering(vec![]);
    raft.hub.answering(vec![card]);
    let away = seen().await;
    for word in &private {
        assert!(!away.contains(word), "{word}");
    }
    assert!(away.contains(poison) && away.contains("tel:911"), "what counts everywhere stays");

    change(&raft, &who, Mode::Normal).await;
    assert!(private.iter().all(|word| at_home.contains(word)) && seen().await.contains("The blue house"));
}

#[tokio::test]
async fn the_way_back_shows_what_is_still_different() {
    let raft = raft(2);
    let who = raft.sign_in(PASSWORD).await.unwrap();
    let (cookie, key) = &who;
    let notice = [
        ("key", &key[..]),
        ("message_en", "Water at the school"),
        ("message_es", "Agua en la escuela"),
        ("area_en", "Willowbrook"),
        ("source", "A neighbor"),
        ("age_minutes", "0"),
        ("hours", "3"),
    ];
    assert_eq!(location(&raft.send("/notices", cookie, &notice).await), "/notices?done=posted");
    let open = [("key", &key[..]), ("mode", "password"), ("password", "blue-lamp-42"), ("minutes", "60")];
    assert_eq!(location(&raft.send("/guests/open", cookie, &open).await), "/?done=on");
    change(&raft, &who, Mode::Emergency).await;
    assert!(words(&text(raft.see("/", cookie).await).await).contains("It's over"));
    change(&raft, &who, Mode::Recovery).await;
    let page = words(&text(raft.see("/", cookie).await).await);
    for line in ["It is still on.", "1 notice is still up.", "Nobody has checked it since the power was off."] {
        assert!(page.contains(line), "{line}: {page}");
    }
    assert!(page.contains("The hub sees 3 things that are still different"), "{page}");

    raft.send("/guests/close", cookie, &[("key", key)]).await;
    raft.hub.set_clock(jiff::Timestamp::now().as_second()).unwrap();
    let id = raft.hub.lock().saved.board.showing(jiff::Timestamp::now())[0].id.clone();
    raft.send("/notices/remove", cookie, &[("key", key), ("id", &id)]).await;
    let page = words(&text(raft.see("/mode", cookie).await).await);
    assert!(page.contains("Whatever the hub can see is as usual again.") && page.contains("It is off."), "{page}");
    change(&raft, &who, Mode::Normal).await;
    assert!(words(&text(raft.see("/?done=normal", cookie).await).await).contains("Back to normal."));
}

/// A battery that runs down looks like an outage. The hub asks, and waits.
#[tokio::test]
async fn the_hub_only_suggests_another_mode() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let battery = |charging| raft.health.lock().unwrap().battery = Some(Battery { percent: 70, charging });
    battery(false);
    raft.later(30);
    let home = text(raft.see("/", &cookie).await).await;
    assert!(home.contains("Is the power out?") && home.contains("Change to Outage"), "{}", words(&home));
    assert_eq!((raft.status().modes.now, raft.hub.saving()), (Mode::Normal, false));
    change(&raft, &(cookie.clone(), key), Mode::Outage).await;
    battery(true);
    raft.later(60);
    let home = text(raft.see("/", &cookie).await).await;
    assert!(home.contains("The battery is charging again.") && home.contains("Change to Recovery"), "{}", words(&home));
    assert_eq!(raft.status().modes.now, Mode::Outage);
    let report = text(raft.see("/hub/report", &cookie).await).await;
    assert!(report.contains("Mode: Outage\n"), "{report}");
}

#[tokio::test]
async fn saved_briefing_and_connectivity_require_deliberate_owner_choices() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    for (path, label) in [
        ("/mode", "Saved news and alerts"),
        ("/library/check", "Rehearse an internet outage"),
        ("/library/prepare?source=books", "Find open textbooks"),
        ("/hub", "Everyday preference"),
    ] {
        let response = raft.see(path, &cookie).await;
        assert_eq!(response.status(), StatusCode::OK, "{path}");
        assert!(words(&text(response).await).contains(label), "{path} missing {label}");
    }

    let share = &raft.hub.places.share;
    let revision = || crate::briefing::view(share).get_attr("revision").unwrap().as_str().unwrap().to_owned();
    for path in ["/mode/briefing", "/mode/connectivity"] {
        assert!(closed(&raft.send(path, "", &[]).await));
        assert_eq!(raft.get(path).await.status(), StatusCode::NOT_FOUND);
    }
    let first = revision();
    let path = "/mode/briefing";
    let records = r#"[{"source":"Practice desk","id":"sample","kind":"news","title":"Practice <update> & notes","published":"2001-01-01T00:00:00Z","expires":null}]"#;
    let fields = [
        ("key", key.as_str()),
        ("revision", first.as_str()),
        ("action", "replace"),
        ("records", records),
        ("confirm", "1"),
    ];
    assert_eq!(location(&raft.send(path, &cookie, &fields[1..]).await), "/mode?problem=form");
    assert_eq!(location(&raft.send(path, &cookie, &fields[..4]).await), "/mode?result=failed");
    assert_eq!(revision(), first, "no consent");
    assert_eq!(location(&raft.send(path, &cookie, &fields).await), "/mode?result=saved");
    let saved = revision();
    assert_ne!(saved, first);
    for lang in ["/en/", "/es/"] {
        let page = raft.page(lang).await;
        assert!(page.contains("Practice &lt;update&gt; &amp; notes"), "{lang}");
        assert!(!page.contains("Practice <update>"));
    }

    let mut clear = [fields[0], fields[1], ("action", "clear"), fields[4]];
    assert_eq!(location(&raft.send(path, &cookie, &clear).await), "/mode?result=failed");
    assert_eq!(revision(), saved, "stale clear");
    let mut bad = fields;
    bad[1] = ("revision", &saved);
    bad[3] = ("records", "[{}]");
    assert_eq!(location(&raft.send(path, &cookie, &bad).await), "/mode?result=failed");
    assert_eq!(revision(), saved, "invalid replacement");
    bad[3] = ("records", "[]");
    assert_eq!(location(&raft.send(path, &cookie, &bad).await), "/mode?result=failed");
    assert_eq!(revision(), saved, "clearing must be explicit");
    assert!(raft.page("/en/").await.contains("Practice &lt;update&gt;"));
    clear[1] = ("revision", &saved);
    assert_eq!(location(&raft.send(path, &cookie, &clear).await), "/mode?result=saved");
    assert_ne!(revision(), saved);
    for lang in ["/en/", "/es/"] {
        assert!(!raft.page(lang).await.contains("Practice &lt;update&gt;"));
    }

    let state = || crate::connectivity::view(share);
    let enabled = || state().get_attr("enabled").unwrap().is_true();
    assert!(!enabled());
    let rev = state().get_attr("revision").unwrap().as_str().unwrap().to_owned();
    let wrong = format!("{key}-wrong");
    let mut choice = [("key", wrong.as_str()), ("revision", rev.as_str()), ("enabled", "1")];
    assert_eq!(location(&raft.send("/mode/connectivity", &cookie, &choice).await), "/mode?problem=form");
    assert!(!enabled());
    choice[0] = ("key", &key);
    assert_eq!(location(&raft.send("/mode/connectivity", &cookie, &choice).await), "/mode?result=saved");
    assert!(enabled());
    assert!(raft.page("/en/").await.contains("No recent internet check"));
    let rev = state().get_attr("revision").unwrap().as_str().unwrap().to_owned();
    let off = [("key", key.as_str()), ("revision", rev.as_str()), ("enabled", "0")];
    assert_eq!(location(&raft.send("/mode/connectivity", &cookie, &off).await), "/mode?result=saved");
    assert!(!enabled());
    assert!(!raft.page("/en/").await.contains("No recent internet check"));
    let current = revision();
    let single = [
        ("key", key.as_str()),
        ("revision", current.as_str()),
        ("action", "single"),
        ("confirm", "1"),
        ("kind", "alert"),
        ("source", "Practice desk"),
        ("title", "Fictional exercise"),
        ("published", "2001-01-02T00:00:00Z"),
        ("expires", "2001-01-03T00:00:00Z"),
    ];
    assert_eq!(location(&raft.send(path, &cookie, &single).await), "/mode?result=saved");
    let guest = raft.page("/en/").await;
    assert!(guest.contains("Fictional exercise") && guest.contains("Expired"));
}

#[tokio::test]
async fn automatic_news() {
    use crate::news::{Feed, finish};

    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let path = "/mode/news";
    let dir = &raft.hub.places.share;
    let owner = text(raft.see("/mode", &cookie).await).await;
    assert!(owner.contains("Enable USGS checks and show to guests"));
    assert!(owner.contains("name=\"source\" value=\"quakes\""));
    let mut fields = [("key", key.as_str()), ("revision", "0"), ("source", "quakes"), ("enabled", "1")];
    assert_eq!(raft.get(path).await.status(), StatusCode::NOT_FOUND);
    assert!(closed(&raft.send(path, "", &fields).await));
    fields[0] = ("key", "wrong");
    assert_eq!(location(&raft.send(path, &cookie, &fields).await), "/mode?problem=form");
    fields[0] = ("key", &key);
    assert_eq!(location(&raft.send(path, &cookie, &fields).await), "/mode?result=saved");
    assert!(!raft.page("/en/").await.contains("USGS earthquakes"));
    let owner = text(raft.see("/mode", &cookie).await).await;
    assert!(owner.contains("Stop USGS checks and hide from guests"));
    assert!(owner.contains("Enable NASA checks and show to guests"));

    let body = br#"{"type":"FeatureCollection","metadata":{"generated":10000,"status":200,"count":1},
        "features":[{"type":"Feature","id":"practice","properties":{"time":9000,"mag":4.6,"place":"Practice Ridge"}}]}"#;
    assert!(finish(dir, Feed::Quakes, 1, 10, Some(body)));
    let title = "M4.6 · Practice Ridge";
    for lang in ["/en/", "/es/"] {
        assert!(raft.page(lang).await.contains(title));
    }
    fields[3] = ("enabled", "0");
    assert_eq!(location(&raft.send(path, &cookie, &fields).await), "/mode?result=failed", "stale stop");
    assert!(finish(dir, Feed::Quakes, 1, 3610, None));
    let guest = raft.page("/en/").await;
    assert!(guest.contains(title) && guest.contains("The latest check failed."));
    assert!(guest.contains("Last successful check (UTC) 1970-01-01T00:00:10Z"));
    assert!(text(raft.see("/mode", &cookie).await).await.contains("Previous list retained."));

    fields[1] = ("revision", "1");
    assert_eq!(location(&raft.send(path, &cookie, &fields).await), "/mode?result=saved");
    assert!(!finish(dir, Feed::Quakes, 1, 7210, Some(body)), "late result after stop");
    for lang in ["/en/", "/es/"] {
        assert!(!raft.page(lang).await.contains(title));
    }
}
