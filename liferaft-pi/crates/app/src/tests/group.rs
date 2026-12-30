//! Whether everybody is OK, on the dashboard.

use super::*;
use crate::radio::pretend::Software;
use liferaft_core::lang::Lang;

#[tokio::test(flavor = "multi_thread")]
async fn the_owner_asks_a_group_and_sees_who_needs_help() {
    let (raft, usb) = raft_with_a_radio();
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    enable_incident(&raft, &cookie, &key).await;
    let see = async |path: &str| text(raft.see(path, &cookie).await).await;
    let until = async |path: &str, what: &str| {
        for _ in 0..2000 {
            let html = see(path).await;
            if words(&html).contains(what) {
                return html;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        panic!("never {what:?} on {path}: {}", words(&see(path).await));
    };
    let send = async |what: &str, more: &[(&str, &str)]| {
        let mut fields = vec![("key", key.as_str())];
        fields.extend(more);
        location(&raft.send(&format!("/messages/group/{what}"), &cookie, &fields).await).to_string()
    };
    let says = |text: &str, at: u32| {
        usb.happen("1-1.1", |s| match s {
            Software::Meshtastic(r) => r.receive_alone(text, at),
            _ => vec![],
        });
    };
    let page = "/messages/group";
    assert!(closed(&raft.see(page, "").await));
    assert_eq!(
        location(&raft.send("/messages/group/ask", &cookie, &[("key", "x")]).await),
        "/messages/group?problem=form"
    );
    let empty = see(page).await;
    assert!(words(&empty).contains("First plug a radio into the hub") && !empty.contains("Ask everybody"), "{empty}");
    let everybody = [("sure", "1")];
    assert_eq!(send("ask", &everybody).await, "/messages/group?problem=no-chat", "nobody is in it");

    until("/radios", "Robin's house").await;
    raft.send("/messages/m43001234/use", &cookie, &[("key", &key), ("on", "1")]).await;
    until("/messages", "Meshtastic. Connected.").await;
    let choose = until(page, "Who belongs to your group?").await;
    assert!(choose.contains("<option value=\"m43001234 p00001234\">Alex next door</option>"), "{choose}");
    let who = [("who", "m43001234 p00001234"), ("lang", "es")];
    assert_eq!(send("add", &who[..1]).await, "/messages/group?problem=form", "in which language?");
    assert_eq!(send("add", &[("who", ""), ("lang", "es")]).await, "/messages/group?problem=no-chat");
    assert_eq!(send("add", &who).await, "/messages/group?done=joined");
    assert!(until(page, "Not asked yet").await.contains("0 OK"));

    // Nothing goes to everybody by mistake.
    assert_eq!(send("ask", &[]).await, "/messages/group?problem=sure");
    assert!(words(&see("/messages/group?problem=sure").await).contains("Nothing was sent. Tick the box first"));
    assert!(words(&see(page).await).contains("Not asked yet"));
    // The question goes out by itself, and the answer comes in.
    assert_eq!(send("ask", &everybody).await, "/messages/group?done=asked");
    let asked = until(page, "The question arrived").await;
    assert!(
        words(&asked).contains("No answer yet") && words(&asked).contains("The hub asks again in about"),
        "{asked}"
    );
    assert!(words(&see("/").await).contains("Is everyone OK? 0 of 1 are OK, as far as anybody knows."));
    says("2 <agua> en el sótano", 1_798_000_000);
    let help = until(page, "Needs help").await;
    assert!(help.contains("2 &lt;agua&gt; en el s") && help.contains("<title>! Is everyone OK?"), "{help}");
    for path in ["/", "/messages", "/incident"] {
        let html = see(path).await;
        assert!(words(&html).contains("1 person in your group needs help. See who"), "{path}: {html}");
    }
    // A page that beeps then does so louder.
    assert!(see("/messages/news").await.starts_with("{\"help\":1,"));
    // The texts are in their conversation as well.
    let content = &SITE.content.answers;
    let talk = until("/messages/m43001234/p00001234", &content.say("noted-help", Lang::Es, "")).await;
    assert!(words(&talk).contains(&content.say("ask", Lang::Es, "")), "{talk}");

    // The owner has been there.
    let one = [("radio", "m43001234"), ("chat", "p00001234")];
    // The notebook on a phone gets who said what, and none of the words.
    let r = raft.see("/incident/group", &cookie).await;
    assert_eq!(r.headers()[header::CACHE_CONTROL], "no-store");
    let roll: serde_json::Value = serde_json::from_str(&text(r).await).unwrap();
    let person = roll["people"][0].as_object().unwrap();
    assert_eq!(person.keys().collect::<Vec<_>>(), ["age", "marked", "name", "stands"]);
    assert_eq!((&person["stands"], &person["marked"]), (&"trouble".into(), &false.into()));
    assert!(person["age"].as_i64().is_some_and(|age| age >= 0));
    assert!(closed(&raft.see("/incident/group", "").await), "only for the owner");
    let guest = raft.get("/incident/group").await;
    assert!(guest.status() != StatusCode::OK && !text(guest).await.contains("trouble"));
    assert_eq!(send("safe", &one).await, "/messages/group?done=safe");
    let well = until(page, "You marked them as OK").await;
    assert!(words(&well).contains("1 OK") && !well.contains("They are OK"), "{well}");
    assert_eq!(send("stop", &[]).await, "/messages/group?done=stopped");
    assert!(until(page, "You last asked at").await.contains("Ask everybody again"));
    assert!(!words(&see("/").await).contains("your group"));
    assert_eq!(send("ask", &one).await, "/messages/group?done=asked");
    until(page, "0 OK").await;
    assert_eq!(send("remove", &one).await, "/messages/group?done=left");
    assert_eq!(send("safe", &one).await, "/messages/group?problem=no-chat");
    until(page, "Who belongs to your group?").await;
    // None of this is for guests.
    for path in ["/en/", "/en/ask", "/es/guide/radio"] {
        assert!(!raft.page(path).await.contains("Alex"), "{path}");
    }
}

/// Nothing goes over the air without a tick, once or again and again, and the
/// owner can stop what goes on.
#[tokio::test(flavor = "multi_thread")]
async fn announcements_need_a_yes_and_can_be_stopped() {
    let (raft, usb) = raft_with_a_radio();
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let see = async |path: &str| text(raft.see(path, &cookie).await).await;
    let send = async |path: &str, more: &[(&str, &str)]| {
        let fields = [&[("key", key.as_str())], more].concat();
        raft.send(path, &cookie, &fields).await
    };
    let aired = || match usb.software("1-1.1") {
        Software::Meshtastic(r) => r.sent.into_iter().map(|(_, text)| text).collect::<Vec<_>>(),
        _ => vec![],
    };
    let page = "/messages/announce";
    assert!(closed(&raft.see(page, "").await));
    let mut to = String::new();
    for _ in 0..2000 {
        let html = see(page).await;
        if let Some(rest) = html.split("<select name=\"to\" required>").nth(1) {
            to = rest.split("value=\"").nth(1).unwrap().split('"').next().unwrap().to_string();
            break;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    assert!(to.starts_with("1-1.1 "), "{to}");
    assert_eq!(location(&send("/messages/m43001234/use", &[("on", "1")]).await), "/messages?done=used");
    let mut open = false;
    for _ in 0..2000 {
        open = see(page).await.contains("name=\"every\"");
        if open {
            break;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    assert!(open);

    let words_ = [("to", to.as_str()), ("text", "Water <here> until 5"), ("every", "60"), ("hours", "3")];
    let unsure = text(send(page, &words_).await).await;
    assert!(unsure.contains("Water &lt;here&gt; until 5</textarea>"), "what was written stays: {unsure}");
    let sure = [&words_[..], &[("sure", "1")]].concat();
    let forged = raft.send(page, &cookie, &[&[("key", "x")], &sure[..]].concat()).await;
    assert_eq!(forged.status(), StatusCode::OK);
    let odd = [("to", to.as_str()), ("text", "Hi"), ("every", "1"), ("hours", "999"), ("sure", "1")];
    assert_eq!(send(page, &odd).await.status(), StatusCode::OK, "only the times that are offered");
    assert!(aired().is_empty() && !see(page).await.contains("id=\"repeats\""));

    let mut went = String::new();
    for _ in 0..400 {
        // The line may just be opening.
        let r = send(page, &sure).await;
        if r.status().is_redirection() {
            went = location(&r).to_string();
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert_eq!(went, "/messages/announce?done=repeating");
    assert_eq!(aired(), ["Water <here> until 5"]);
    let html = see(page).await;
    assert!(html.contains("id=\"repeats\"") && words(&html).contains("Every hour until"), "{html}");
    let id = html.split("name=\"id\" value=\"").nth(1).unwrap().split('"').next().unwrap();
    let stop = "/messages/announce/stop";
    let forged = raft.send(stop, &cookie, &[("key", "x"), ("id", id)]).await;
    assert_eq!(location(&forged), "/messages/announce?problem=form");
    assert!(see(page).await.contains("id=\"repeats\""));
    assert_eq!(location(&send(stop, &[("id", id)]).await), "/messages/announce?done=no-more");
    assert!(!see(page).await.contains("id=\"repeats\""));

    // The same text for a group: a yes, and somebody in it.
    let tell = "/messages/group/tell";
    let unsure = text(send(tell, &[("text", "Meet at noon"), ("care", "")]).await).await;
    assert!(!unsure.contains("done=told"));
    let nobody = send(tell, &[("text", "Meet at noon"), ("care", ""), ("sure", "1")]).await;
    assert_eq!(nobody.status(), StatusCode::OK);
    assert_eq!(aired().len(), 1);
}
