//! Getting in after the password was forgotten, being signed out, and typing
//! the password once more before anything that could lock the owner out.

use super::*;
use liferaft_core::rescue;
use std::time::Instant;

impl Raft {
    /// A browser that signed in so many seconds ago and was used right after.
    /// Returns its cookie.
    fn since(&self, seconds: u64) -> String {
        let then = Instant::now() - Duration::from_secs(seconds);
        format!("__Host-liferaft={}", self.hub.lock().sessions.start(false, then))
    }

    /// Looks at a page, or asks for it the way a script does that looks for
    /// news by itself.
    async fn ask_quietly(&self, path: &str, cookie: &str) -> Response {
        let request = Request::get(path).header("host", "raft:8443").header("cookie", cookie).header("x-quiet", "1");
        self.dashboard(request.body(Body::empty()).unwrap()).await
    }

    fn logbook(&self) -> String {
        let Answer::Logbook { entries, .. } = self.hub.line.ask(Ask::Logbook) else { panic!() };
        entries.iter().map(|e| format!("{}\n", e.text)).collect()
    }
}

fn codes(page: &str) -> Vec<String> {
    let found: Vec<String> = page.split("<code>").skip(1).map(|p| p.split('<').next().unwrap().to_string()).collect();
    assert_eq!(found.len(), 8, "{page}");
    found
}

#[tokio::test]
async fn a_code_on_paper_opens_the_dashboard_once() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let see = async |path: &str| text(raft.see(path, &cookie).await).await;
    assert!(see("/").await.contains("You have no recovery codes yet"));
    assert!(see("/settings").await.contains("You have no recovery codes."));
    let page = see("/settings/codes").await;
    let fields = [("key", key.as_str()), ("set", value(&page, "set"))];
    let r = raft.send("/settings/codes", &cookie, &fields).await;
    assert_eq!((r.status(), &r.headers()[header::CACHE_CONTROL]), (StatusCode::OK, &"no-store".parse().unwrap()));
    let codes = codes(&text(r).await);

    // They are shown once, and the same form again doesn't make others.
    assert!(!see("/settings/codes").await.contains(&codes[0]));
    let page = see("/settings/codes").await;
    assert!(words(&page).contains("8 codes from") && page.contains("data-left=\"900\""), "{}", words(&page));
    let r = raft.send("/settings/codes", &cookie, &fields).await;
    assert_eq!(location(&r), "/settings/codes?problem=codes-twice");
    assert!(!see("/").await.contains("recovery code"));

    // A code opens nothing but the page for a new password.
    assert!(raft.sign_in("ABCD-EFGH-JKLM-NPQR").await.is_none());
    let typed = codes[2].to_lowercase().replace('-', " ");
    let (once, form) = raft.sign_in(&typed).await.unwrap();
    for path in ["/", "/hub", "/settings/codes", "/again", "/file/cert-en"] {
        assert_eq!(location(&raft.see(path, &once).await), "/settings", "{path}");
    }
    assert!(raft.sign_in(&codes[2]).await.is_none(), "it works once");
    assert!(raft.sign_in(PASSWORD).await.is_some(), "the old password works until there is a new one");
    assert!(words(&see("/settings").await).contains("You have 7 recovery codes"));
    assert!(raft.logbook().contains("Codes left: 7"));

    let new = "chosen after the code";
    let r = raft.send("/settings/password", &once, &[("key", &form), ("new", new), ("again", new)]).await;
    assert_eq!(location(&r), "/signin?done=password");
    assert!(raft.sign_in(PASSWORD).await.is_none());
    let (cookie, key) = raft.sign_in(new).await.unwrap();
    assert!(raft.sign_in(&codes[0]).await.is_some(), "the others still work");

    // A new set replaces what is left of the old one.
    let page = text(raft.see("/settings/codes", &cookie).await).await;
    assert!(words(&page).contains("6 codes from"), "{}", words(&page));
    let fields = [("key", key.as_str()), ("set", value(&page, "set"))];
    let newer = super::entry::codes(&text(raft.send("/settings/codes", &cookie, &fields).await).await);
    assert!(raft.sign_in(&codes[1]).await.is_none() && raft.sign_in(&newer[1]).await.is_some());
    let said = raft.logbook();
    assert!(said.contains("New recovery codes were made") && codes.iter().chain(&newer).all(|c| !said.contains(c)));
}

#[tokio::test]
async fn codes_survive_a_restart_and_nobody_can_guess_them() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let r = raft.send("/settings/codes", &cookie, &[("key", &key), ("set", "0")]).await;
    let codes = codes(&text(r).await);
    let file = std::fs::read_to_string(raft.dir.path().join("state/hub.json")).unwrap();
    assert!(file.contains("\"recovery\"") && codes.iter().all(|c| !file.contains(c)), "only what proves them is kept");
    // Tries with codes count like tries with a password.
    for _ in 0..5 {
        assert!(raft.sign_in("ABCD-EFGH-JKLM-NPQR").await.is_none());
    }
    let page = text(raft.send("/signin", "", &[("password", &codes[0])]).await).await;
    assert!(page.contains("Too many tries. Wait"), "{page}");
    assert!(raft.logbook().contains("wrong password"), "{}", raft.logbook());
}

#[tokio::test]
async fn a_password_comes_from_the_owners_computer() {
    let ours = ed25519_dalek::SigningKey::from_bytes(&[7; 32]);
    let key = ours.verifying_key();
    let setup = |folder: &Path| Setup { signer: Some(key), ..Setup::without_updates(folder) };
    let raft = raft_that(1, |dir| crate::radio::pretend::Pretend::nothing(&dir.join("radio")), setup);
    let door = async || text(raft.see("/signin", "").await).await;
    assert!(!door().await.contains("one-time password from your computer works"));
    let strange = rescue::make(&ed25519_dalek::SigningKey::from_bytes(&[8; 32]));
    *raft.stick.lock().unwrap() = Some(strange.1.into_bytes());
    raft.later(30);
    assert!(door().await.contains("doesn't fit"));
    assert!(raft.sign_in(&strange.0).await.is_none());

    let (code, file) = rescue::make(&ours);
    *raft.stick.lock().unwrap() = Some(file.into_bytes());
    raft.later(60);
    assert!(door().await.contains("one-time password from your computer works"));
    let (cookie, _) = raft.sign_in(&code).await.unwrap();
    assert_eq!(location(&raft.see("/", &cookie).await), "/settings");
    assert!(raft.sign_in(&code).await.is_none(), "it works once");
    assert!(!door().await.contains("one-time password from your computer works"));
}

#[tokio::test]
async fn whoever_finds_an_open_dashboard_cannot_take_it_over() {
    let raft = raft(1);
    assert!(raft.hub.set_idle(60));
    // The password was typed 21 minutes ago.
    let cookie = raft.since(21 * 60);
    let see = async |path: &str| text(raft.see(path, &cookie).await).await;
    let page = see("/settings").await;
    let key = value(&page, "key").to_string();
    assert!(!page.contains("name=\"wifi\"") && page.contains("href=\"/again?to=%2Fsettings\""), "{page}");
    let codes = see("/settings/codes").await;
    assert!(!codes.contains("name=\"set\"") && codes.contains("href=\"/again?to=%2Fsettings%2Fcodes\""));
    let hub = see("/hub").await;
    for form in ["action=\"/hub/restore\"", "type=\"file\""] {
        assert!(!hub.contains(form), "{form}");
    }
    assert!(hub.contains("href=\"/again?to=%2Fhub\""));

    let before = (raft.device_file(), std::fs::read(raft.dir.path().join("state/hub.json")).unwrap());
    let k = ("key", key.as_str());
    let ssh = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIB4uLzAxMjM0NTY3ODk6Ozw9Pj9AQUJDREVGR0hJSktM someone";
    for (path, fields, to) in [
        ("/settings/wifi", vec![k, ("wifi", "taken over by somebody")], "/settings"),
        ("/settings/codes", vec![k, ("set", "0")], "/settings/codes"),
        ("/settings/idle", vec![k, ("idle", "240")], "/settings"),
        ("/hub/door", vec![k, ("public", ssh)], "/hub"),
        ("/hub/update/back", vec![k], "/hub"),
        ("/hub/command", vec![k, ("do", "join")], "/hub/command"),
        ("/hub/command", vec![k, ("do", "restarts"), ("on", "1")], "/hub/command"),
        ("/hub/spare", vec![k, ("at", "sda"), ("bytes", "1")], "/hub/spare"),
        ("/radios/at/1-1.1/setup", vec![k, ("name", "x")], "/radios/at/1-1.1"),
        ("/radios/at/1-1.1/back/c1", vec![k], "/radios/at/1-1.1/back/c1"),
    ] {
        let r = raft.send(path, &cookie, &fields).await;
        assert_eq!(location(&r), format!("/again?late=1&to={}", crate::web::encode(to)), "{path}");
    }
    for path in ["/hub/restore", "/hub/update"] {
        let r = raft.upload(path, &cookie, &[k, ("password", PASSWORD)], b"a file").await;
        assert_eq!(location(&r), "/again?late=1&to=%2Fhub", "{path}");
    }
    assert_eq!(location(&raft.see("/radios/copies/c1/memory.bin", &cookie).await), "/again?late=1&to=%2Fradios");
    let after = (raft.device_file(), std::fs::read(raft.dir.path().join("state/hub.json")).unwrap());
    assert_eq!(before, after);

    // Typing the password once more leads back, and everything is there.
    let page = see("/again?late=1&to=%2Fsettings").await;
    assert!(page.contains("nothing has changed yet") && page.contains("name=\"to\" value=\"/settings\""), "{page}");
    let wrong = raft.send("/again", &cookie, &[k, ("to", "/settings"), ("password", "a wrong password")]).await;
    assert!(words(&text(wrong).await).contains("That password isn't right."));
    assert!(!see("/settings").await.contains("name=\"wifi\""));
    let right = raft.send("/again", &cookie, &[k, ("to", "/settings"), ("password", PASSWORD)]).await;
    assert_eq!(location(&right), "/settings");
    assert!(see("/settings").await.contains("name=\"wifi\"") && see("/hub").await.contains("type=\"file\""));
    assert_eq!(location(&raft.see("/again?to=%2Fhub", &cookie).await), "/hub", "nobody types it twice");
    let strange = raft.send("/again", &cookie, &[k, ("to", "//example.org/"), ("password", PASSWORD)]).await;
    assert_eq!(location(&strange), "/");
}

#[tokio::test]
async fn a_form_from_before_still_counts_for_a_while() {
    let raft = raft(1);
    let cookie = raft.since(11 * 60);
    let page = text(raft.see("/settings", &cookie).await).await;
    assert!(!page.contains("name=\"wifi\""), "a new page asks first");
    let fields = [("key", value(&page, "key")), ("idle", "240")];
    assert_eq!(location(&raft.send("/settings/idle", &cookie, &fields).await), "/settings?done=saved");
}

#[tokio::test]
async fn a_dashboard_that_nobody_touches_signs_out() {
    let raft = raft(1);
    // What a page looks for by itself doesn't count, a person does.
    let cookie = raft.since(14 * 60);
    let left = async |r: Response| {
        let told: serde_json::Value = serde_json::from_str(&text(r).await).unwrap();
        (told["left"].as_u64().unwrap(), told["key"].as_str().unwrap().to_string())
    };
    let (quiet, key) = left(raft.ask_quietly("/awake", &cookie).await).await;
    assert!((50..=60).contains(&quiet), "{quiet}");
    assert_eq!(raft.ask_quietly("/", &cookie).await.status(), StatusCode::OK);
    assert!(left(raft.ask_quietly("/awake", &cookie).await).await.0 <= 60);
    let (used, same) = left(raft.see("/awake", &cookie).await).await;
    assert!(used > 890 && key == same);
    assert!(left(raft.ask_quietly("/awake", &cookie).await).await.0 > 890);

    // Too late. The sign-in page leads back to where somebody was.
    let gone = raft.since(15 * 60 + 1);
    let r = raft.see("/radios/at/1-1.1", &gone).await;
    assert_eq!(location(&r), "/signin?to=%2Fradios%2Fat%2F1-1.1");
    let page = text(raft.see("/signin?done=idle&to=%2Fradios%3Fa%3Db", "").await).await;
    assert!(
        page.contains("the hub has signed you out") && page.contains("name=\"to\" value=\"/radios?a=b\""),
        "{page}"
    );
    let r = raft.send("/signin", "", &[("password", PASSWORD), ("to", "/radios?a=b")]).await;
    assert_eq!(location(&r), "/radios?a=b");
    let r = raft.send("/signin", "", &[("password", PASSWORD), ("to", "https://example.org/")]).await;
    assert_eq!(location(&r), "/");

    // After 12 hours it ends, no matter how much it was used.
    assert!(raft.hub.set_idle(240));
    let long = raft.since(12 * 3600 - 30);
    assert_eq!(raft.see("/awake", &long).await.status(), StatusCode::SEE_OTHER, "not used for 12 hours");
    assert!(raft.see("/awake", &raft.since(3 * 3600)).await.status() == StatusCode::OK);
}

#[tokio::test]
async fn other_browsers_can_be_signed_out() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    assert!(!text(raft.see("/settings", &cookie).await).await.contains("action=\"/settings/others\""));
    let (first, second) = (raft.since(60), raft.since(120));
    let page = text(raft.see("/settings", &cookie).await).await;
    assert!(words(&page).contains("2 other browsers are signed in right now"), "{}", words(&page));
    assert_eq!(location(&raft.send("/settings/others", &cookie, &[]).await), "/settings?problem=form");
    assert_eq!(location(&raft.send("/settings/others", &cookie, &[("key", &key)]).await), "/settings?done=others");
    assert_eq!(raft.see("/", &cookie).await.status(), StatusCode::OK);
    for other in [first, second] {
        assert_eq!(location(&raft.see("/", &other).await), "/signin");
    }
}
