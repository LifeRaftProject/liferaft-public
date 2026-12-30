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
