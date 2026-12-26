//! Answers over LoRa: the owner's switch, and what guests get to know of it.

use super::*;
use liferaft_core::lang::Lang;
use liferaft_core::radio::Firmware;
use liferaft_core::radios::Asked;

#[tokio::test]
async fn guests_learn_how_to_ask_by_radio() {
    let raft = raft(1);
    assert!(words(&raft.page("/en/ask").await).contains("No radio here answers right now"));
    for path in ["/en/", "/en/guide/radio"] {
        assert!(!raft.page(path).await.contains("/en/ask"), "{path}");
    }
    let link = "meshcore://contact/add?name=Hill&public_key=00ff&type=1";
    raft.hub.answering(vec![
        Asked { name: "Robin's <house>".into(), firmware: Firmware::Meshtastic, card: None },
        Asked { name: "Hill".into(), firmware: Firmware::MeshCore, card: Some(link.into()) },
    ]);
    for path in ["/es/", "/es/guide/radio"] {
        assert!(raft.page(path).await.contains("href=\"/es/ask\""), "{path}");
    }
    assert!(!raft.page("/en/guide/water").await.contains("/en/ask"));
    let page = raft.page("/en/ask").await;
    assert!(page.contains("Robin&#x27;s &lt;house&gt;") && page.contains("<svg class=\"qr\""), "{page}");
    assert!(page.contains("href=\"meshcore://contact/add?name=Hill&amp;"), "{page}");
    assert_eq!(page.matches("Advert (Flood Routed)").count(), 1, "only MeshCore needs that");
    assert!(words(&raft.page("/es/ask").await).contains("por ejemplo ?agua"));

    // Whoever goes away takes it along.
    for (name, title) in [("en", "Ask from far away by radio"), ("es", "Pregunte por radio desde lejos")] {
        let pack = raft.get(&format!("/pack/life-raft-{name}.zip")).await;
        let bytes = pack.into_body().collect().await.unwrap().to_bytes();
        let pack = String::from_utf8_lossy(&bytes);
        assert!(pack.contains(title) && pack.contains("add?name=Hill"), "{name}");
    }
    raft.hub.answering(vec![]);
    assert!(!raft.page("/en/").await.contains("/en/ask"));
}

/// Every word that a radio understands also finds something here.
#[tokio::test]
async fn no_word_for_the_radio_is_a_dead_end() {
    let raft = raft(1);
    let answers = &SITE.content.answers;
    for lang in Lang::ALL {
        for word in answers.answers.iter().filter(|a| !a.from.is_empty()).map(|a| &a.words.get(lang)[0]) {
            let path = format!("/{}/search?q={}", lang.code(), crate::web::encode(word));
            let page = raft.page(&path).await;
            assert!(!page.contains(SITE.word(lang, "search_none")), "{path}");
        }
    }
}

/// "This part of it isn't running: guest page."
#[test]
fn every_part_has_a_name_for_the_radio() {
    let answers = &SITE.content.answers;
    let names: Vec<&str> = crate::pi::PARTS.iter().map(|p| p.1).collect();
    assert_eq!(
        names.iter().map(|n| n.to_string()).collect::<std::collections::BTreeSet<_>>(),
        answers.parts.keys().cloned().collect()
    );
    assert!(names.iter().all(|n| answers.part(n, Lang::Es) != *n));
}

#[tokio::test(flavor = "multi_thread")]
async fn the_owner_turns_answers_on() {
    let (raft, usb) = raft_with_a_radio();
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let until = async |path: &str, what: &str| {
        for _ in 0..2000 {
            let html = text(raft.see(path, &cookie).await).await;
            if words(&html).contains(what) {
                return html;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        panic!("never {what:?} on {path}: {}", words(&text(raft.see(path, &cookie).await).await));
    };
    until("/radios", "Robin's house").await;
    let page = "/messages/m43001234/answers";
    let warn = "/messages/m43001234/warn";
    assert!(closed(&raft.see(page, "").await));
    let r = raft.send(page, &cookie, &[("key", &key), ("on", "1")]).await;
    assert_eq!(location(&r), format!("{page}?problem=not-ready"), "messages come first");
    raft.send("/messages/m43001234/use", &cookie, &[("key", &key), ("on", "1")]).await;
    until("/messages", "Meshtastic. Connected.").await;

    let off = until(page, "Answer people who askOff").await;
    assert!(words(&off).contains("?water") && off.contains("Hierva el agua") && !off.contains("/en/ask"), "{off}");
    assert_eq!(location(&raft.send(page, &cookie, &[("key", "x"), ("on", "1")]).await), format!("{page}?problem=form"));
    let r = raft.send(page, &cookie, &[("key", &key), ("on", "1")]).await;
    assert_eq!(location(&r), format!("{page}?done=answering"));
    let on = until(page, "Answer people who askOn").await;
    assert!(on.contains("href=\"http://192.168.51.1:8090/en/ask\""), "{on}");

    // One person gets to hear when something is wrong.
    let form = |chat: &'static str| [("key", key.clone()), ("chat", chat.into()), ("lang", "es".into())];
    let send = async |chat: &'static str| {
        let fields = form(chat);
        raft.send(warn, &cookie, &fields.each_ref().map(|(k, v)| (*k, v.as_str()))).await
    };
    assert_eq!(location(&send("p0000ffff").await), format!("{page}?problem=no-chat"));
    assert_eq!(location(&send("p00001234").await), format!("{page}?done=warned"));
    let saved = text(raft.see(page, &cookie).await).await;
    assert!(saved.contains("value=\"p00001234\" selected") && saved.contains("value=\"es\" selected"), "{saved}");
    assert!(!saved.contains("name=\"battery\" value=\"1\" checked"), "{saved}");
    let talk = until("/messages/m43001234/p00001234", "Arrived").await;
    assert!(words(&talk).contains("The hub, by itself") && talk.contains("Life Raft le escribir"), "{talk}");
    let list = until("/messages", "Automatic Answers: On").await;
    assert!(words(&list).contains("The hub: Life Raft le escribir"), "{list}");

    // And everybody who asks gets an answer.
    use crate::radio::pretend::Software;
    usb.happen("1-1.1", |s| match s {
        Software::Meshtastic(r) => r.receive_alone("?water", 1_798_000_000),
        _ => vec![],
    });
    until("/messages/m43001234/p00001234", "3/3 ").await;
    assert_eq!(location(&send("").await), format!("{page}?done=unwarned"));
    assert!(until(page, "Write to one person when something is wrongOff").await.contains("Nobody"));
}
