//! Texts that the hub goes on with until they arrive, on the dashboard.

use super::*;
use crate::radio::pretend::Software;

#[tokio::test(flavor = "multi_thread")]
async fn the_owner_sees_what_is_still_on_its_way_and_can_stop_it() {
    let (raft, usb) = raft_with_a_radio();
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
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
    let send = async |path: &str, more: &[(&str, &str)]| {
        let mut fields = vec![("key", key.as_str())];
        fields.extend(more);
        raft.send(path, &cookie, &fields).await
    };
    let away = |away: bool| {
        usb.happen("1-1.1", |s| {
            if let Software::Meshtastic(r) = s {
                r.away = away;
            }
            vec![]
        });
    };
    until("/radios", "Robin's house").await;
    send("/messages/m43001234/use", &[("on", "1")]).await;
    until("/messages", "Meshtastic. Connected.").await;
    let alex = "/messages/m43001234/p00001234";
    let page = see(alex).await;
    assert!(
        page.contains("<select name=\"care\"") && page.contains("<option value=\"\" selected>Leave it at"),
        "{page}"
    );
    assert!(!see("/messages").await.contains("Not there yet"));

    // What somebody chose stays when the hub refuses the text.
    let long = "Long ".repeat(60);
    let kept = text(send(alex, &[("text", &long), ("care", "6")]).await).await;
    assert!(words(&kept).contains("keep it short enough") && kept.contains("<option value=\"6\" selected>"), "{kept}");
    for wrong in ["2", "99999", "yes"] {
        let old = text(send(alex, &[("text", "Hello"), ("care", wrong)]).await).await;
        assert!(words(&old).contains("too old") && old.contains(">Hello</textarea>"), "{wrong}");
    }

    away(true);
    let r = send(alex, &[("text", "Are you <b>home</b>?"), ("care", "6")]).await;
    assert_eq!(location(&r), format!("{alex}#end"));
    let page = until(alex, "Not there yet after one try. The hub tries again in about").await;
    assert!(page.contains("Stop trying") && !page.contains("Send again"), "{page}");
    let list = until("/messages", "Not there yet").await;
    assert!(words(&list).contains("One try so far. The hub tries again in about"), "{}", words(&list));
    assert!(list.contains("Are you &lt;b&gt;home&lt;/b&gt;?") && !list.contains("Stop all"));
    send(alex, &[("text", "Call me"), ("care", "24")]).await;
    let list = until("/messages", "Stop all 2").await;
    let id = list.split("name=\"id\" value=\"").nth(1).unwrap().split('"').next().unwrap().to_string();
    // Nobody on the guest side hears of it.
    for path in ["/en/", "/en/about", "/es/"] {
        assert!(!words(&raft.page(path).await).contains("Call me"), "{path}");
    }
    assert!(closed(&raft.send("/messages/enough", "", &[("key", &key), ("id", "all")]).await));
    let wrong = raft.send("/messages/enough", &cookie, &[("key", "wrong"), ("id", "all")]).await;
    assert_eq!(location(&wrong), "/messages?problem=form");
    assert_eq!(location(&send("/messages/enough", &[("id", "some")]).await), "/messages?problem=form");

    let here = [("id", id.as_str()), ("radio", "m43001234"), ("chat", "p00001234")];
    assert_eq!(location(&send("/messages/enough", &here).await), format!("{alex}?done=enough"));
    let page = until(&format!("{alex}?done=enough"), "The hub doesn't try that again").await;
    assert!(
        words(&page).contains("You stopped it after one try") && page.contains("Keep trying for 6 hours"),
        "{page}"
    );
    assert_eq!(location(&send("/messages/enough", &here).await), format!("{alex}?problem=late"));
    until("/messages", "Call me").await;
    assert_eq!(location(&send("/messages/enough", &[("id", "all")]).await), "/messages?done=enough");
    assert!(!see("/messages").await.contains("Not there yet"));

    // It can go on after all, and this time it arrives.
    away(false);
    let r = send(&format!("{alex}/again"), &[("id", &id), ("care", "6")]).await;
    assert_eq!(location(&r), format!("{alex}#end"));
    until(alex, "Arrived").await;
    let once = [("text", "No need to answer"), ("care", "once")];
    send(alex, &once).await;
    until(alex, "Sent once. Nobody was asked to confirm it").await;
}
