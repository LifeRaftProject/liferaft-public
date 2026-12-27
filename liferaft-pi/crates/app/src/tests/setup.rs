//! The first questions to a new owner, about where the hub is.

use super::*;
use liferaft_core::mode::Mode;

/// Texts that are about no place, so the hub has to ask.
fn nowhere(owner: Option<&Locale>) -> Result<Site, String> {
    let mut content = town_texts(owner)?;
    content.region.usual = None;
    Site::with(content)
}

/// Texts for one home, which the hub knows from the start.
fn one_place(owner: Option<&Locale>) -> Result<Site, String> {
    let mut content = town_texts(owner)?;
    content.region.usual = Some(america());
    Site::with(content)
}

fn radios(dir: &Path) -> Arc<Radios> {
    crate::radio::pretend::Pretend::nothing(&dir.join("radio"))
}

/// A hub that nobody has told where it is.
fn new_hub() -> Raft {
    let raft = raft_by(1, radios, Setup::without_updates, nowhere);
    raft.hub.change_access(|saved| saved.locale = None).unwrap();
    raft
}

#[tokio::test]
async fn energy_plans_require_owner_and_current_revision() {
    let raft = new_hub();
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let route = "/supplies/energy";
    let code = r#"{"version":1,"plan":{"wh":2143,"usable":90,"soc":100,"reserve":10,"efficiency":90,"idle":0,"start":0,"days":7,"panels":0,"panelWatts":200,"sun":4,"yield":75,"charging":0,"chargeHours":24,"chargeStart":0,"cap":800,"limit":0,"peak":0,"loads":[{"name":"Server","watts":110,"hours":24,"start":0,"duty":100,"surge":0}]}}"#;
    let save = async |key: &str, code: &str| {
        location(
            &raft
                .send(
                    route,
                    &cookie,
                    &[("key", key), ("revision", "0"), ("action", "save"), ("slot", "1"), ("code", code)],
                )
                .await,
        )
        .to_owned()
    };
    assert!(closed(&raft.see("/supplies", "").await));
    assert_eq!(save("", code).await, "/supplies?problem=form");
    assert_eq!(save(&key, &code.replace("Server", "Private")).await, "/supplies?plan=invalid#plans");
    assert_eq!(save(&key, &code.replace("2143", "-1")).await, "/supplies?plan=invalid#plans");
    assert_eq!(save(&key, code).await, "/supplies?plan=saved#plans");
    assert_eq!(save(&key, code).await, "/supplies?plan=changed#plans");
    assert!(see(&raft, "/supplies", &cookie).await.contains("2143"));
    assert!(!raft.page("/en/tools").await.contains("2143"));
    let remove = async |confirm: &str| {
        location(
            &raft
                .send(
                    route,
                    &cookie,
                    &[("key", &key), ("revision", "1"), ("action", "delete"), ("slot", "1"), ("confirm", confirm)],
                )
                .await,
        )
        .to_owned()
    };
    assert_eq!(remove("").await, "/supplies?plan=invalid#plans");
    assert_eq!(remove("yes").await, "/supplies?plan=saved#plans");
    assert!(!see(&raft, "/supplies", &cookie).await.contains("2143"));
}

async fn see(raft: &Raft, path: &str, cookie: &str) -> String {
    text(raft.see(path, cookie).await).await
}

#[tokio::test]
async fn a_new_hub_asks_where_it_is() {
    let raft = new_hub();
    let entered = raft.send("/signin", "", &[("password", PASSWORD)]).await;
    assert_eq!(location(&entered), "/setup");
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let k = ("key", key.as_str());
    let home = words(&see(&raft, "/", &cookie).await);
    assert!(home.contains("The hub doesn't know where it is yet."), "{home}");
    let first = see(&raft, "/setup", &cookie).await;
    assert!(first.contains("<option value=\"DE\">Germany</option>") && first.contains("action=\"/setup/later\""));
    assert_eq!(location(&raft.send("/setup", &cookie, &[k, ("country", "XX")]).await), "/setup?problem=country");
    assert_eq!(location(&raft.send("/setup", &cookie, &[("country", "DE")]).await), "/setup?problem=form");

    // What is usual there, to look over.
    let answers = [k, ("country", "DE"), ("language", "es"), ("words", "  Am Fluss  ")];
    let second = text(raft.send("/setup", &cookie, &answers).await).await;
    for usual in [
        "value=\"Europe/Berlin\" selected",
        "value=\"24\" checked",
        "value=\"metric\" checked",
        "name=\"emergency\" value=\"112\"",
        "value=\"EU_868\" selected",
        "name=\"map\" value=\"map-ohio-region\" checked",
        "name=\"mode\" value=\"open\" checked",
        "name=\"words\" value=\"Am Fluss\"",
    ] {
        assert!(second.contains(usual), "{usual}: {second}");
    }
    // Nothing is kept yet.
    assert_eq!(raft.hub.lock().saved.locale, None);
    assert!(!second.contains("name=\"mode\" value=\"password\" checked"));
    // Opening the setup form again must respect an owner's saved protection.
    raft.hub.change_access(|saved| saved.open_guests = false).unwrap();
    let protected = text(raft.send("/setup", &cookie, &answers).await).await;
    assert!(protected.contains("name=\"mode\" value=\"password\" checked"));
    assert!(!protected.contains("name=\"mode\" value=\"open\" checked"));

    let form = |police: &'static str| {
        let mut fields =
            vec![k, ("country", "DE"), ("language", "es"), ("words", "Am Fluss"), ("zone", "Europe/Berlin")];
        fields.extend([("clock", "24"), ("units", "metric"), ("emergency", "112"), ("ambulance", ""), ("fire", "")]);
        fields.extend([("police", police), ("poison", "030 19240"), ("band", "EU_868"), ("mode", "open")]);
        fields.extend([("minutes", "60"), ("welcome", "1")]);
        fields
    };
    // A slip is said, and what was typed stays there.
    let wrong = text(raft.send("/setup/save", &cookie, &form("call them")).await).await;
    assert!(words(&wrong).contains("Police: \u{201c}call them\u{201d} isn't a phone number."), "{wrong}");
    assert!(wrong.contains("name=\"poison\" value=\"030 19240\""));
    assert_eq!(raft.hub.lock().saved.locale, None);

    assert_eq!(location(&raft.send("/setup/save", &cookie, &form("110")).await), "/?done=setup");
    let saved = raft.hub.lock().saved.locale.clone().unwrap();
    assert_eq!((saved.language, saved.country.as_str(), saved.zone.as_str()), (Lang::Es, "DE", "Europe/Berlin"));
    assert_eq!((saved.numbers.police.as_str(), saved.numbers.poison.as_str()), ("110", "030-19240"));
    assert_eq!((saved.band.as_str(), saved.packs.as_slice()), ("EU_868", &[][..]));
    assert_eq!(raft.hub.lock().saved.region, "Am Fluss");
    // The map that wasn't ticked is no longer shared.
    assert!(!raft.hub.lock().saved.selection.contains("map-ohio-region"));
    let status = raft.status();
    assert!(status.welcome && status.modes.choice(Mode::Normal).minutes == 60);

    // Guests see it at once, without a restart: Celsius comes first now.
    let tools = raft.page("/en/tools").await;
    assert!(tools.find("name=\"deg\" value=\"c\"") < tools.find("name=\"deg\" value=\"f\""), "{tools}");
    // Texts for the whole world also name the number of this country. Texts
    // about one home have their numbers written out.
    if town_texts(None).unwrap().region.usual.is_none() {
        let help = raft.page("/en/help").await;
        assert!(help.contains("tel:112") && !help.contains("tel:911"), "{help}");
    }
    let home = see(&raft, "/", &cookie).await;
    assert!(!words(&home).contains("doesn't know where it is"), "{home}");
    assert!(home.contains("value=\"open\" checked"), "{home}");
    let settings = words(&see(&raft, "/settings", &cookie).await);
    assert!(settings.contains("Germany, Am Fluss") && settings.contains("Emergency number: 112"), "{settings}");
    let entered = raft.send("/signin", "", &[("password", PASSWORD)]).await;
    assert_eq!(location(&entered), "/");

    // Going over it again shows what was said, not what is usual.
    let again = text(raft.send("/setup", &cookie, &[k, ("country", "DE"), ("language", "es")]).await).await;
    assert!(again.contains("name=\"police\" value=\"110\""), "{again}");
}

#[tokio::test]
async fn the_questions_can_wait() {
    let raft = new_hub();
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    assert_eq!(location(&raft.send("/setup/later", &cookie, &[("key", &key)]).await), "/");
    assert!(raft.hub.lock().saved.later);
    let entered = raft.send("/signin", "", &[("password", PASSWORD)]).await;
    assert_eq!(location(&entered), "/");
    assert!(words(&see(&raft, "/", &cookie).await).contains("doesn't know where it is yet"));
}

#[tokio::test]
async fn a_hub_with_texts_for_one_home_has_nothing_to_ask() {
    let raft = raft_by(1, radios, Setup::without_updates, one_place);
    raft.hub.change_access(|saved| saved.locale = None).unwrap();
    let entered = raft.send("/signin", "", &[("password", PASSWORD)]).await;
    assert_eq!(location(&entered), "/");
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    assert_eq!(location(&raft.see("/setup", &cookie).await), "/settings");
    let fields = [("key", key.as_str()), ("country", "DE")];
    assert_eq!(location(&raft.send("/setup", &cookie, &fields).await), "/settings");
    assert_eq!(location(&raft.send("/setup/save", &cookie, &fields).await), "/settings");
    assert!(!words(&see(&raft, "/", &cookie).await).contains("doesn't know where it is"));
    assert!(!words(&see(&raft, "/settings", &cookie).await).contains("Where this hub is"));
}
