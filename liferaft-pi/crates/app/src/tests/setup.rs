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
        "name=\"mode\" value=\"password\" checked",
        "name=\"words\" value=\"Am Fluss\"",
    ] {
        assert!(second.contains(usual), "{usual}: {second}");
    }
    // Nothing is kept yet.
    assert_eq!(raft.hub.lock().saved.locale, None);

    let form = |police: &'static str| {
        let mut fields =
            vec![k, ("country", "DE"), ("language", "es"), ("words", "Am Fluss"), ("zone", "Europe/Berlin")];
        fields.push(("rev", revision(&second)));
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
async fn setup_plans_from_local_files_and_keeps_private_choices() {
    let raft = new_hub();
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let k = ("key", key.as_str());
    raft.hub.publish(["water-en".into(), "map-ohio-region".into()].into()).unwrap();
    let answers = [k, ("country", "DE"), ("language", "en")];
    let page = text(raft.send("/setup", &cookie, &answers).await).await;
    assert!(page.contains("No extra guides or numbers for Germany"));
    assert!(page.contains("1 of 8 selected for guests"));
    assert!(page.contains("No offline Wikipedia or other archives"));
    assert!(words(&page).contains("hasn't read all files yet"));
    assert!(links(&page).contains(&"/library/check".to_string()));
    assert!(page.contains("name=\"map\" value=\"map-ohio-region\" checked"));

    let mut form = answers.to_vec();
    form.push(("rev", revision(&page)));
    form.extend([("zone", "Europe/Berlin"), ("minutes", "60"), ("next", "share")]);
    form.push(("police", "invalid"));
    let wrong = text(raft.send("/setup/save", &cookie, &form).await).await;
    assert_eq!(revision(&wrong), revision(&page));
    assert!(wrong.contains("1 of 8 selected for guests"));
    assert!(!wrong.contains("value=\"map-ohio-region\" checked"));
    assert!(raft.hub.lock().saved.selection.contains("map-ohio-region"));

    form.pop();
    let saved = raft.send("/setup/save", &cookie, &form).await;
    assert_eq!(location(&saved), "/share?done=setup");
    let review = see(&raft, location(&saved), &cookie).await;
    assert!(review.contains("Saved.") && review.contains("Preview guest page"));
    assert_eq!(raft.hub.lock().saved.selection, ["water-en".into()].into());
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn map_review_uses_local_indexer_and_keeps_the_shelf_unchanged() {
    use liferaft_core::{square, tiles};

    let raft = raft_by(
        1,
        radios,
        |device| {
            let root = device.parent().unwrap();
            let (x, y, ..) = tiles::square(15, NOWHERE.lat, NOWHERE.lon);
            let tags = [("kind", "hospital"), ("name", "Juniper Hospital")];
            let tile = square::pretend(15, x, y, &[("pois", square::Shape::Points, &tags, &[NOWHERE])]);
            let maps = root.join("maps");
            std::fs::write(maps.join("ohio-region.pmtiles"), tiles::pretend(&[(15, x, y, tile)])).unwrap();
            let args = vec![
                "--maps".into(),
                maps.display().to_string(),
                "--out".into(),
                root.join("text").display().to_string(),
            ];
            crate::workshop::new_places(&args.into()).unwrap();
            Setup::without_updates(device)
        },
        nowhere,
    );
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let answers = [("key", key.as_str()), ("country", "DE")];
    let shelf = || std::fs::read_link(raft.dir.path().join("share/current")).unwrap();
    let before = shelf();
    let saved = raft.hub.lock().saved.selection.clone();
    let page = text(raft.send("/setup", &cookie, &answers).await).await;
    assert!(page.contains("ohio-region.pmtiles"));
    assert!(page.contains("Place index detected"));
    assert!(page.contains("Coverage unverified"));
    assert!(page.contains("value=\"map-ohio-region\" checked"));
    assert!(page.contains("Open local maps (new tab)"));
    assert!(see(&raft, "/map?q=juniper", &cookie).await.contains("Juniper Hospital"));
    assert!(!text(raft.send("/setup", "", &answers).await).await.contains("ohio-region.pmtiles"));
    assert_eq!(shelf(), before);
    assert_eq!(raft.hub.lock().saved.selection, saved);
}

#[tokio::test]
async fn map_review_explains_recovery_without_selecting_a_private_map() {
    let raft = new_hub();
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    raft.hub.publish(["water-en".into()].into()).unwrap();
    let answers = [("key", key.as_str()), ("country", "US")];
    let root = raft.dir.path();
    let index = root.join("text/map-ohio-region.txt");
    let map = root.join("maps/ohio-region.pmtiles");
    let current = || std::fs::read_link(root.join("share/current")).unwrap();
    let before = current();
    let review = async || {
        let page = text(raft.send("/setup", &cookie, &answers).await).await;
        assert!(!page.contains("value=\"map-ohio-region\" checked"));
        assert!(page.contains("library/maps") && page.contains("bash tools/dev/places.sh"));
        page
    };
    std::fs::rename(&index, root.join("previous.txt")).unwrap();
    assert!(review().await.contains("Place index missing"));
    std::fs::write(&index, "Life Raft places 1\n").unwrap();
    assert!(review().await.contains("No places indexed"));
    for damaged in ["broken", "Life Raft places 1\nunfinished\n", "Life Raft places 1\n\n"] {
        std::fs::write(&index, damaged).unwrap();
        let page = review().await;
        assert!(page.contains("Cannot read the place index"));
        assert!(!page.contains("Place index detected"));
        assert_eq!(current(), before);
        assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::OK);
    }
    std::fs::write(&index, PLACES).unwrap();
    std::fs::File::open(&index).unwrap().set_modified(std::time::UNIX_EPOCH).unwrap();
    assert!(review().await.contains("Place index is older than the map"));
    std::fs::write(&map, b"incomplete").unwrap();
    let broken = review().await;
    assert!(broken.contains("Cannot open this map"));
    assert!(!broken.contains("Open local maps (new tab)"));
    std::fs::rename(&map, root.join("previous.pmtiles")).unwrap();
    assert!(review().await.contains("Map file missing"));
    assert_eq!(current(), before);
    assert_eq!(raft.hub.lock().saved.selection, ["water-en".into()].into());
    assert_eq!(location(&raft.get("/en/map").await), "/en/guides/maps");
}

#[tokio::test]
async fn a_missing_street_map_needs_review_when_it_returns() {
    let raft = new_hub();
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let answers = [("key", key.as_str()), ("country", "US")];
    let map = raft.dir.path().join("maps/ohio-region.pmtiles");
    let bytes = std::fs::read(&map).unwrap();
    raft.hub.look_at_the_library(false);
    std::fs::remove_file(&map).unwrap();
    raft.hub.change_own(|_| Ok(())).unwrap();
    raft.hub.look_at_the_library(true);
    let page = text(raft.send("/setup", &cookie, &answers).await).await;
    assert!(page.contains("No street maps on this hub"));
    assert!(page.contains("See affected files"));
    assert!(page.contains("name=\"pack\" value=\"US\" checked"));
    assert!(!page.contains("No extra guides or numbers"));

    std::fs::write(map, bytes).unwrap();
    raft.hub.change_own(|_| Ok(())).unwrap();
    let page = text(raft.send("/setup", &cookie, &answers).await).await;
    assert!(page.contains("Review before sharing"));
    assert!(!page.contains("value=\"map-ohio-region\" checked"));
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

fn revision(page: &str) -> &str {
    page.split("name=\"rev\" value=\"").nth(1).unwrap().split('"').next().unwrap()
}

#[tokio::test]
async fn stale_setup_cannot_restore_a_withdrawn_map() {
    let raft = new_hub();
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let k = ("key", key.as_str());
    raft.hub.publish(["water-es".into(), "map-ohio-region".into()].into()).unwrap();
    let first = [k, ("country", "DE"), ("language", "en")];
    let old = text(raft.send("/setup", &cookie, &first).await).await;
    assert!(old.contains("value=\"map-ohio-region\" checked"));
    let mut form = first.to_vec();
    form.extend([("zone", "Europe/Berlin"), ("minutes", "60"), ("map", "map-ohio-region"), ("next", "share")]);
    form.push(("rev", revision(&old)));

    // Saving the existing choices leaves the same shelf published.
    let current = || std::fs::read_link(raft.dir.path().join("share/current")).unwrap();
    let initial = current();
    assert_eq!(location(&raft.send("/setup/save", &cookie, &form).await), "/share?done=setup");
    assert_eq!(current(), initial);
    assert_eq!(raft.hub.lock().saved.selection, ["water-es".into(), "map-ohio-region".into()].into());
    form.push(("words", "Willowbrook"));

    // The other tab removes the map and changes the shared guide.
    let share = see(&raft, "/share", &cookie).await;
    let newer = [k, ("rev", revision(&share)), ("item", "water-en")];
    assert_eq!(location(&raft.send("/share", &cookie, &newer).await), "/share?done=shared");
    assert!(!raft.page("/en/").await.contains("href=\"/en/map\""));
    let before = current();

    let stale = raft.send("/setup/save", &cookie, &form).await;
    let now = raft.hub.lock().saved.selection.clone();
    let visible = raft.page("/en/").await.contains("href=\"/en/map\"");
    let changed = current() != before;
    assert!(
        !visible && !changed && now == ["water-en".into()].into(),
        "redirect={}, selected={now:?}, guest map visible={visible}, shelf changed={changed}",
        location(&stale)
    );
    assert!(raft.hub.lock().saved.region.is_empty());
    assert_eq!(location(&stale), "/setup?problem=changed");
    assert!(see(&raft, location(&stale), &cookie).await.contains("Check it and save again"));

    // A fresh review shows the latest choices. The owner can still opt in.
    let fresh = text(raft.send("/setup", &cookie, &first).await).await;
    assert!(!fresh.contains("value=\"map-ohio-region\" checked"));
    form.retain(|(name, _)| *name != "rev");
    form.push(("rev", revision(&fresh)));
    let saved = raft.send("/setup/save", &cookie, &form).await;
    assert_eq!(location(&saved), "/share?done=setup");
    assert_eq!(raft.hub.lock().saved.region, "Willowbrook");
    assert!(raft.page("/en/").await.contains("href=\"/en/map\""));
    assert_eq!(raft.hub.lock().saved.selection, ["water-en".into(), "map-ohio-region".into()].into());
}

#[tokio::test]
async fn setup_keeps_missing_items_pending_and_requires_a_current_revision() {
    let raft = new_hub();
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let items: shelf::Selection = ["map-ohio-region".into(), "water-en".into(), "food-en".into()].into();
    raft.hub.publish(items).unwrap();
    let first = [("key", key.as_str()), ("country", "DE"), ("language", "en")];
    let old = text(raft.send("/setup", &cookie, &first).await).await;
    for name in ["maps/ohio-region.pmtiles", "docs/food-en.pdf"] {
        std::fs::remove_file(raft.dir.path().join(name)).unwrap();
    }
    raft.hub.change_own(|_| Ok(())).unwrap();
    let current = || std::fs::read_link(raft.dir.path().join("share/current")).unwrap();
    let before = current();
    let mut form = first.to_vec();
    form.extend([("zone", "Europe/Berlin"), ("minutes", "60"), ("words", "Willowbrook")]);
    // A form from an older version of the dashboard has no revision at all.
    assert_eq!(location(&raft.send("/setup/save", &cookie, &form).await), "/setup?problem=changed");
    form.push(("rev", revision(&old)));
    form.push(("map", "map-ohio-region"));
    form.push(("police", "invalid"));
    let retry = text(raft.send("/setup/save", &cookie, &form).await).await;
    assert_eq!(revision(&retry), revision(&old));
    form.pop();
    form.pop();
    assert_eq!(location(&raft.send("/setup/save", &cookie, &form).await), "/setup?problem=changed");
    assert_eq!(raft.hub.lock().saved.locale, None);

    let fresh = text(raft.send("/setup", &cookie, &first).await).await;
    assert!(fresh.contains("No street maps on this hub"));
    assert_ne!(revision(&old), revision(&fresh));
    form.pop();
    form.push(("rev", revision(&fresh)));
    assert_eq!(location(&raft.send("/setup/save", &cookie, &form).await), "/?done=setup");
    assert_eq!(current(), before);
    assert_eq!(raft.get("/file/food-en").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::OK);
    let inner = raft.hub.lock();
    assert_eq!(inner.saved.region, "Willowbrook");
    assert_eq!(inner.saved.selection, ["water-en".into()].into());
    assert_eq!(inner.saved.pending_selection, ["food-en".into(), "map-ohio-region".into()].into());
}

#[test]
fn queued_share_cannot_undo_a_completed_setup() {
    use tokio::runtime::Builder;

    let setup = Builder::new_current_thread().enable_time().build().unwrap();
    let share = Builder::new_current_thread().enable_time().max_blocking_threads(1).build().unwrap();
    let raft = setup.block_on(async { new_hub() });
    let (cookie, key) = setup.block_on(raft.sign_in(PASSWORD)).unwrap();
    let k = ("key", key.as_str());
    raft.hub.publish(["water-es".into(), "map-ohio-region".into()].into()).unwrap();
    let page = setup.block_on(see(&raft, "/share", &cookie));
    let first = [k, ("country", "DE"), ("language", "en")];
    let review = setup.block_on(text(setup.block_on(raft.send("/setup", &cookie, &first))));
    assert_eq!(revision(&page), revision(&review));
    assert!(review.contains("value=\"map-ohio-region\" checked"));

    // Occupy Share's only blocking worker, then poll the real POST up to its
    // queued write. Setup has a separate worker, so it can finish first.
    let (release, wait) = std::sync::mpsc::channel::<()>();
    let busy = share.spawn_blocking(move || wait.recv());
    let items = [k, ("rev", revision(&page)), ("item", "map-ohio-region"), ("item", "water-en")];
    let mut queued = Box::pin(raft.send("/share", &cookie, &items));
    share.block_on(async {
        tokio::select! {
            biased;
            _ = &mut queued => panic!("Share finished before its worker was available"),
            _ = std::future::ready(()) => {}
        }
    });

    let mut form = first.to_vec();
    form.extend([("rev", revision(&review)), ("zone", "Europe/Berlin"), ("minutes", "60")]);
    let saved = setup.block_on(raft.send("/setup/save", &cookie, &form));
    assert_eq!(location(&saved), "/?done=setup");
    let current = || std::fs::read_link(raft.dir.path().join("share/current")).unwrap();
    let before = current();
    assert!(!setup.block_on(raft.page("/en/")).contains("href=\"/en/map\""));

    release.send(()).unwrap();
    share.block_on(busy).unwrap().unwrap();
    let stale = share.block_on(queued);
    let visible = setup.block_on(raft.page("/en/")).contains("href=\"/en/map\"");
    let selected = raft.hub.lock().saved.selection.clone();
    assert_eq!(
        location(&stale),
        "/share?problem=changed",
        "selected={selected:?}, guest map visible={visible}, shelf changed={}",
        current() != before
    );
    assert!(!visible);
    assert_eq!(current(), before);
    assert_eq!(selected, ["water-es".into()].into());
    assert_eq!(setup.block_on(raft.get("/file/water-en")).status(), StatusCode::NOT_FOUND);
    assert_eq!(setup.block_on(raft.get("/file/water-es")).status(), StatusCode::OK);

    let fresh = setup.block_on(see(&raft, location(&stale), &cookie));
    assert!(fresh.contains("Check it and save again"));
    let chosen = [k, ("rev", revision(&fresh)), ("item", "water-en")];
    let saved = share.block_on(raft.send("/share", &cookie, &chosen));
    assert_eq!(location(&saved), "/share?done=shared");
    assert_eq!(raft.hub.lock().saved.selection, ["water-en".into()].into());
}

#[tokio::test]
async fn distinct_area_choices_stay_private_and_require_a_current_list() {
    let raft = new_hub();
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let k = ("key", key.as_str());
    let us = ("country", "US");
    raft.hub.publish(["water-en".into()].into()).unwrap();
    let root = raft.dir.path();
    let file = root.join("state/areas-US.tsv");
    let rows = concat!(
        "US\tZ0Z 0Z0\tGlass Bay\tNorth Reach\tNR\t\t\t\t\t44.6129\t-32.3459\t4\n",
        "US\tZ0Z 0Z0\tGlass Bay\tNorth Reach\tNR\t\t\t\t\t12.3\t-24.5\t4\n",
    );
    std::fs::write(&file, rows).unwrap();
    let snapshot = || (std::fs::read(root.join("state/hub.json")).unwrap(), std::fs::read_link(root.join("share/current")).unwrap());
    let before = snapshot();
    let raw = "z0z0z0";
    let label = ("words", "Glass Bay, North Reach");
    let page = text(raft.send("/setup", &cookie, &[k, us, ("lookup", raw)]).await).await;
    assert_eq!(page.matches("Confirm this area").count(), 2);
    let ids: Vec<_> = page.split("name=\"area\" value=\"").skip(1).map(|s| s.split('"').next().unwrap()).collect();
    assert_eq!(ids.len(), 2);
    assert_ne!(ids[0], ids[1]);
    let a = ("area", ids[0]);
    let b = ("area", ids[1]);
    let review = text(raft.send("/setup", &cookie, &[k, us, label, a]).await).await;
    let other = text(raft.send("/setup", &cookie, &[k, us, label, b]).await).await;
    assert!(review.contains("44.6129, -32.3459") && review.contains("Suggested by bounds"));
    assert!(other.contains("12.3000, -24.5000") && !other.contains("Suggested by bounds"));
    for html in [&review, &other] {
        assert!(!html.contains("value=\"map-ohio-region\" checked") && !html.contains(raw));
    }
    let form = [k, us, label, a, ("rev", revision(&review)), ("zone", "America/New_York"), ("minutes", "60")];
    let mut switched = form;
    switched[3] = b;
    assert_eq!(location(&raft.send("/setup/save", &cookie, &switched).await), "/setup?problem=changed");
    switched[3] = ("area", "invalid");
    assert_eq!(location(&raft.send("/setup/save", &cookie, &switched).await), "/setup?problem=area");
    let mut bad = form.to_vec();
    bad.push(("police", "invalid"));
    let again = text(raft.send("/setup/save", &cookie, &bad).await).await;
    assert!(again.contains(ids[0]) && again.contains("Suggested by bounds"));
    assert!(see(&raft, "/setup", &cookie).await.contains("ZIP, postal code"));
    for invalid in [vec![k, us, label, ("area", "")], vec![k, us, label, ("area", "unknown")],
                    vec![k, us, label, a, b], vec![k, us, ("words", "Other"), a], vec![k, ("country", "DE"), label, a]] {
        assert_eq!(location(&raft.send("/setup", &cookie, &invalid).await), "/setup?problem=area");
    }
    assert_eq!(location(&raft.send("/setup", &cookie, &[us, label, a]).await), "/setup?problem=form");
    let (second, new_key) = raft.sign_in(PASSWORD).await.unwrap();
    let new = [("key", new_key.as_str()), us, label, a];
    assert_eq!(location(&raft.send("/setup", &second, &new).await), "/setup?problem=area");
    std::fs::write(&file, rows.replace("12.3", "12.4")).unwrap();
    assert_eq!(location(&raft.send("/setup", &cookie, &[k, us, label, a]).await), "/setup?problem=area");
    assert_eq!(location(&raft.send("/setup/save", &cookie, &form).await), "/setup?problem=area");
    assert_eq!(snapshot(), before);

    std::fs::write(&file, rows).unwrap();
    let saved = raft.send("/setup/save", &cookie, &form).await;
    assert_eq!(location(&saved), "/?done=setup");
    assert_eq!(raft.hub.lock().saved.selection, ["water-en".into()].into());
    let persisted = std::fs::read_to_string(root.join("state/hub.json")).unwrap();
    let guest = raft.page("/en/").await;
    for value in [raw, "Z0Z 0Z0", ids[0], ids[1], "44.6129", "-32.3459"] {
        assert!(!persisted.contains(value) && !guest.contains(value));
    }
    assert!(persisted.contains(label.1) && !guest.contains(label.1));
    raft.hub.lock().sessions.end_all();
    assert!(closed(&raft.send("/setup/save", &cookie, &form).await));
}

#[tokio::test]
async fn setup_distinguishes_catalog_counts_from_saved_sharing() {
    let raft = new_hub();
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let k = ("key", key.as_str());
    raft.hub.publish(["water-en".into()].into()).unwrap();
    let review = async || text(raft.send("/setup", &cookie, &[k, ("country", "US")]).await).await;
    let before = review().await;
    assert!(!before.contains("A fresh source preview shares all"));
    assert!(before.contains("Documents and books (6)") && before.contains("Street maps (1)"));
    assert!(before.contains("ZIM archives (0)") && before.contains("Curated Android apps (2)"));
    assert!(links(&before).contains(&"/library/own".to_string()));

    let mut zim = vec![7; 9000];
    zim[..4].copy_from_slice(b"ZIM\x04");
    zim[72..80].copy_from_slice(&(9000u64 - 16).to_le_bytes());
    for file in [("lake.pdf", &b"%PDF-1.7 Lake"[..]), ("waves.mp3", b"ID3 waves"), ("bay.zim", &zim)] {
        let added = raft.upload_named("/library/own", &cookie, &[k], file).await;
        assert_eq!(location(&added), "/library/own?done=own-added");
    }
    let shelf = || std::fs::read_link(raft.dir.path().join("share/current")).unwrap();
    let saved = shelf();
    let page = review().await;
    assert!(page.contains("Documents and books (7)") && page.contains("ZIM archives (1)"));
    assert!(page.contains("Audio and video (1)") && page.contains("1 of 11 selected for guests"));
    assert!(page.contains("open an article") && page.contains("Existing previews keep their saved choices"));
    assert_eq!(raft.hub.lock().saved.selection, ["water-en".into()].into());
    assert_eq!(shelf(), saved);
    assert_eq!(raft.get("/file/own-lake").await.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn offline_area_review_uses_local_candidates_without_sharing_or_saving_the_search() {
    let raft = new_hub();
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let k = ("key", key.as_str());
    raft.hub.publish(["water-en".into()].into()).unwrap();
    let current = || std::fs::read_link(raft.dir.path().join("share/current")).unwrap();
    let before = current();
    let lookup = async |query: &str| {
        let fields = [k, ("country", "US"), ("language", "en"), ("lookup", query)];
        text(raft.send("/setup", &cookie, &fields).await).await
    };
    let missing = lookup("00000").await;
    assert!(missing.contains("No local area list") && missing.contains("Enter a locality manually"));
    let file = raft.dir.path().join("state/areas-US.tsv");
    let rows = concat!(
        "US\t00000\tWillowbrook\tNorth Reach\tNR\t\t\t\t\t44.6125\t-32.3456\t4\n",
        "US\t00000\tLake Violet\tSouth Reach\tSR\t\t\t\t\t12.3\t-24.5\t4\n",
        "US\tX0X 0X0\tGlass Bay\tWest Reach\tWR\t\t\t\t\t12.3\t-24.5\t4\n",
    );
    std::fs::write(&file, rows).unwrap();
    let options = lookup("00000").await;
    assert!(options.contains("Willowbrook, North Reach") && options.contains("Lake Violet, South Reach"));
    assert_eq!(options.matches("ohio-region.pmtiles").count(), 1);
    assert_eq!(options.matches("Confirm this area").count(), 2);
    assert!(!options.contains("/setup/save") && !options.contains("value=\"00000\""));
    assert!(lookup("x0x0x0").await.contains("Glass Bay, West Reach"));
    assert!(lookup("glass bay").await.contains("Glass Bay, West Reach"));
    let unknown = lookup("17 Fictional Lantern Avenue").await;
    assert!(unknown.contains("No exact match") && !unknown.contains("Fictional Lantern"));
    assert!(!unknown.contains("Confirm this area"));
    assert!(lookup("99111").await.contains("No exact match"));
    std::fs::write(&file, "incomplete").unwrap();
    assert!(lookup("00000").await.contains("Cannot read the local area list"));

    for label in ["Willowbrook, North Reach", "Manual Cove"] {
        let fields = [k, ("country", "US"), ("language", "en"), ("words", label)];
        let review = text(raft.send("/setup", &cookie, &fields).await).await;
        assert!(review.contains(&format!("Review {label}")) && review.contains("/setup/save"));
        assert!(!review.contains("value=\"map-ohio-region\" checked"));
    }
    assert_eq!(raft.hub.lock().saved.selection, ["water-en".into()].into());
    assert!(raft.hub.lock().saved.region.is_empty());
    assert_eq!(current(), before);
    let label = "Willowbrook, North Reach";
    let first = [k, ("country", "US"), ("language", "en"), ("words", label)];
    let review = text(raft.send("/setup", &cookie, &first).await).await;
    let mut form = first.to_vec();
    form.extend([("zone", "America/New_York"), ("minutes", "60"), ("rev", revision(&review))]);
    assert_eq!(location(&raft.send("/setup/save", &cookie, &form).await), "/?done=setup");
    assert_eq!(raft.hub.lock().saved.region, label);
    assert_eq!(raft.hub.lock().saved.selection, ["water-en".into()].into());
    assert!(!raft.page("/en/").await.contains("North Reach"));
    assert!(!raft.page("/en/books").await.contains("North Reach"));
}

#[tokio::test]
async fn area_lookup_keeps_the_query_private_and_waits_for_an_explicit_save() {
    let raft = new_hub();
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    raft.hub.publish(["water-en".into()].into()).unwrap();
    let root = raft.dir.path();
    let row = "US\tZ0Z 0Z0\tViolet Cove\tNorth Reach\tNR\t\t\t\t\t44.6125\t-32.3456\t4\n";
    std::fs::write(root.join("state/areas-US.tsv"), row).unwrap();
    let settings = root.join("state/hub.json");
    let snapshot = || {
        (
            std::fs::read(&settings).unwrap(),
            std::fs::read(root.join("state/selection-authority.json")).unwrap(),
            std::fs::read_link(root.join("share/current")).unwrap(),
        )
    };
    let before = snapshot();
    let raw = "z0z0z0";
    let label = "Violet Cove, North Reach";
    let lookup = async |session: &str, form_key: &str, query: &str| {
        let fields = [("key", form_key), ("country", "US"), ("language", "en"), ("lookup", query)];
        raft.send("/setup", session, &fields).await
    };
    assert!(closed(&lookup("", &key, raw).await));
    assert_eq!(location(&lookup(&cookie, "wrong", raw).await), "/setup?problem=form");
    assert!(closed(&raft.see("/setup", "").await));
    assert_ne!(raft.get("/setup").await.status(), StatusCode::OK);
    assert_eq!(snapshot(), before);

    let choices = text(lookup(&cookie, &key, raw).await).await;
    assert!(choices.contains(&format!("name=\"words\" value=\"{label}\"")));
    assert!(!choices.contains(raw) && !choices.contains("Z0Z 0Z0"));
    assert_eq!(snapshot(), before);
    let first = [("key", key.as_str()), ("country", "US"), ("language", "en"), ("words", label)];
    let review = text(raft.send("/setup", &cookie, &first).await).await;
    assert!(review.contains(&format!("Review {label}")));
    assert!(!review.contains(raw) && !review.contains("44.6125, -32.3456"));
    assert_eq!(snapshot(), before);
    assert!(raft.hub.lock().saved.region.is_empty());
    assert!(!raft.page("/en/").await.contains("href=\"/en/map\""));

    let mut form = first.to_vec();
    form.extend([
        ("zone", "America/New_York"),
        ("minutes", "60"),
        ("rev", revision(&review)),
        ("map", "map-ohio-region"),
    ]);
    let saved = raft.send("/setup/save", &cookie, &form).await;
    assert_eq!(location(&saved), "/?done=setup");
    let kept = keep::load_json::<crate::hub::Saved>(&settings).unwrap().into_option().unwrap();
    assert_eq!(kept.region, label);
    assert_eq!(kept.selection, ["water-en".into(), "map-ohio-region".into()].into());
    let persisted = std::fs::read_to_string(&settings).unwrap();
    assert!(!persisted.contains(raw) && !persisted.contains("Z0Z 0Z0"));
    let guest = raft.page("/en/").await;
    assert!(guest.contains("href=\"/en/map\""));
    assert!(!guest.contains(raw) && !guest.contains("North Reach"));

    let after = snapshot();
    let padded = format!("{raw}{}", " ".repeat(120));
    for query in ["x".repeat(121), "z0\nz0z0".into(), padded, format!("\t{raw}"), format!("{raw}\r")] {
        let refused = lookup(&cookie, &key, &query).await;
        assert_eq!(refused.status(), StatusCode::SEE_OTHER);
        assert_eq!(location(&refused), "/setup?problem=form");
    }
    assert_eq!(snapshot(), after);
}

#[tokio::test]
async fn check_a_local_prefix_only_when_requested_and_confirm_even_one_match() {
    let raft = new_hub();
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let state = raft.dir.path().join("state");
    let row = |code: &str, postal: &str, town: &str| format!("{code}\t{postal}\t{town}\tNorth Reach\tNR\t\t\t\t\t44.61\t-32.34\t4\n");
    let ca = state.join("areas-CA.tsv");
    std::fs::write(&ca, row("CA", "Z0Z", "Lake Violet")).unwrap();
    std::fs::write(state.join("areas-DE.tsv"), row("DE", "00000", "Lac Étoile")).unwrap();
    std::fs::write(state.join("areas-GB.tsv"), row("GB", "Z0Z 1ZZ", "Glass Bay")).unwrap();
    let snapshot = || (std::fs::read(state.join("hub.json")).unwrap(), std::fs::read_link(raft.dir.path().join("share/current")).unwrap());
    let before = snapshot();
    let search = async |country: &str, query: &str, mode: &str| {
        let fields = [("key", key.as_str()), ("country", country), ("lookup", query), ("prefix", mode)];
        text(raft.send("/setup", &cookie, &fields).await).await
    };
    let empty = search("DE", "0 0", "1").await;
    assert!(empty.contains("at least three letters or digits") && empty.contains("Enter a locality manually"));
    assert!(search("DE", "000", "1").await.contains("Lac Étoile"));
    assert!(search("DE", "lac é", "1").await.contains("Lac Étoile"));
    assert!(search("DE", "000", "").await.contains("No exact match"));
    let british = search("GB", "z0z 1", "1").await;
    assert!(british.contains("Glass Bay") && !british.contains("Lake Violet"));
    let full = search("CA", "Z0Z 1Z1", "1").await;
    assert!(full.contains("No prefix match") && !full.contains("Confirm this area"));
    let canadian = search("CA", "z 0 z", "1").await;
    assert!(canadian.contains("Lake Violet") && !canadian.contains("Glass Bay"));
    assert!(canadian.contains("Local list for Canada") && canadian.contains("Confirm this area"));
    assert!(!canadian.contains("z 0 z") && !canadian.contains("/setup/save"));
    let many: String = (0..9).map(|n| row("CA", "Z0Z", &format!("Lake {n}"))).collect();
    std::fs::write(&ca, many).unwrap();
    let broad = search("CA", "Z0Z", "1").await;
    assert!(broad.contains("Too many matches") && !broad.contains("Confirm this area"));
    assert_eq!(snapshot(), before);
}

#[tokio::test]
async fn previous_country_cannot_be_confirmed_after_a_new_search() {
    let raft = new_hub();
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let k = ("key", key.as_str());
    let de = ("country", "DE");
    let ca = ("country", "CA");
    let state = raft.dir.path().join("state");
    let before = std::fs::read(state.join("hub.json")).unwrap();
    let row = |code: &str, postal: &str, town: &str| format!("{code}\t{postal}\t{town}\tNorth Reach\tNR\t\t\t\t\t44.61\t-32.34\t4\n");
    std::fs::write(state.join("areas-DE.tsv"), row("DE", "00000", "Elm Reef") + &row("DE", "00000", "Elm Lake")).unwrap();
    std::fs::write(state.join("areas-CA.tsv"), row("CA", "Z0Z", "Lake Violet")).unwrap();
    // Hold the previous response body until after the new country search.
    let held = raft.send("/setup", &cookie, &[k, de, ("lookup", "00000")]).await;
    let miss = text(raft.send("/setup", &cookie, &[k, ca, ("lookup", "Z0Z 1Z1")]).await).await;
    assert!(miss.contains("No exact match") && !miss.contains("Elm Reef") && miss.contains("Enter a locality manually"));
    let old = text(held).await;
    assert_eq!(old.matches("Confirm this area").count(), 2);
    fn reference(html: &str) -> &str {
        html.split_once("name=\"area\" value=\"").unwrap().1.split('"').next().unwrap()
    }
    for country in [de, ca] {
        let fields = [k, country, ("words", "Elm Reef, North Reach"), ("area", reference(&old))];
        let reply = raft.send("/setup", &cookie, &fields).await;
        assert!(reply.headers().get("location").is_some_and(|s| s == "/setup?problem=area"));
    }
    let current = text(raft.send("/setup", &cookie, &[k, ca, ("lookup", "Z0Z")]).await).await;
    assert!(current.contains("Approximate postal prefix") && current.contains("Lake Violet"));
    assert!(current.contains("aria-describedby=\"label-1 point-1\"") && !current.contains("/setup/save"));
    assert!(!current.contains("Elm Reef") && !current.contains("Elm Lake") && current.contains("Enter a locality manually"));
    let fields = [k, ca, ("words", "Lake Violet, North Reach"), ("area", reference(&current))];
    let review = text(raft.send("/setup", &cookie, &fields).await).await;
    assert!(review.contains("Review Lake Violet") && review.contains("Approximate postal prefix"));
    assert_eq!(std::fs::read(state.join("hub.json")).unwrap(), before);
}

#[tokio::test]
async fn private_area_plans_support_review_revision_edit_and_delete_without_publishing() {
    let raft = new_hub();
    let url = "/setup/plans";
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let k = ("key", key.as_str());
    let state = raft.dir.path().join("state");
    let file = state.join("area-plans.json");
    let snapshot = || (std::fs::read(state.join("hub.json")).unwrap(), std::fs::read_link(raft.dir.path().join("share/current")).unwrap());
    let before = snapshot();
    assert!(!raft.see(url, "").await.status().is_success());
    let page = see(&raft, url, &cookie).await;
    assert!(page.contains("No areas saved yet") && page.contains("value=\"mi\">Miles"));
    assert!(see(&raft, "/settings", &cookie).await.contains("Private map plans"));
    let mut first = [k, ("rev", revision(&page)), ("slot", "0"), ("action", "preview"), ("name", "Hidden Trail"),
        ("center", "44.6125, -32.3456"), ("radius", "10"), ("unit", "mi")];
    let post = async |fields: &[(&str, &str)]| text(raft.send(url, &cookie, fields).await).await;
    let preview = post(&first).await;
    assert!(preview.contains("Review your area") && preview.contains("ohio-region.pmtiles") && preview.contains("10 mi radius"));
    assert!(preview.contains("Save private plan") && preview.contains("Approximate bounding rectangle"));
    assert!(preview.contains("North 44.7572°") && preview.contains("Free space unavailable"));
    assert!(!file.exists());
    first[3].1 = "save";
    assert_eq!(location(&raft.send(url, &cookie, &first[1..]).await), "/setup?problem=form");
    for (i, bad) in [(6,"0"), (6,"251"), (6,"NaN"), (7,"yards"), (5,"NaN, 1"), (5,"90,0"), (5,"-90,0"), (5,"0,181")] {
        let mut invalid = first;
        invalid[i].1 = bad;
        assert!(post(&invalid).await.contains("whole radius"));
    }
    assert!(!file.exists());
    assert_eq!(location(&raft.send(url, &cookie, &first).await), url);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(file.metadata().unwrap().permissions().mode() & 0o077, 0);
    }
    assert!(post(&first).await.contains("Plans changed"));
    let one = see(&raft, url, &cookie).await;
    let mut second = [k, ("rev", revision(&one)), ("slot", "1"), ("action", "save"), ("name", "hidden trail"),
        ("center", "84.9, 179.99"), ("radius", "50"), ("unit", "km")];
    assert!(post(&second).await.contains("already used"));
    second[4].1 = "Windward";
    assert_eq!(location(&raft.send(url, &cookie, &second).await), url);
    let two = see(&raft, url, &cookie).await;
    assert!(two.contains("Saved plans (2)") && two.contains("Crosses the international date line"));
    let polar = post(&[k, ("action","prepare"), ("rev",revision(&two)), ("slot","1")]).await;
    assert!(polar.contains("single supported rectangle") && !polar.contains("Preparation request"));
    assert!(two.contains("beyond the supported") && two.contains("No readable local map"));
    let editing = post(&[k, ("rev", revision(&two)), ("slot", "0"), ("action", "edit")]).await;
    assert!(editing.contains("Edit plan") && editing.contains("Hidden Trail"));
    first[1].1 = revision(&editing);
    first[6].1 = "20";
    assert_eq!(location(&raft.send(url, &cookie, &first).await), url);
    let edited = see(&raft, url, &cookie).await;
    assert!(edited.contains("20 mi radius") && edited.contains("50 km radius"));
    let mut deletion = [k, ("rev", revision(&edited)), ("slot", "0"), ("action", "remove")];
    assert!(post(&deletion).await.contains("Delete plan"));
    deletion[3].1 = "delete";
    assert_eq!(location(&raft.send(url, &cookie, &deletion).await), url);
    assert!(post(&deletion).await.contains("Plans changed"));
    let last = see(&raft, url, &cookie).await;
    assert!(last.contains("Windward") && !last.contains("Hidden Trail"));
    assert!(!raft.page("/en/").await.contains("Windward"));
    std::fs::write(&file, b"damaged").unwrap();
    assert!(post(&first).await.contains("Could not confirm"));
    assert_eq!(std::fs::read(&file).unwrap(), b"damaged");
    assert_eq!(snapshot(), before);
}

#[tokio::test]
async fn private_area_plan_starts_from_confirmed_list_or_owner_map_without_saving_search() {
    let raft = new_hub();
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let k = ("key", key.as_str());
    let state = raft.dir.path().join("state");
    let path = state.join("areas-DE.tsv");
    let row = "DE\t00000\tSilent Lake\tWest Reach\tWR\t\t\t\t\t44.61\t-32.34\t4\n";
    std::fs::write(&path,row).unwrap();
    let country = ("country","DE");
    let choices = text(raft.send("/setup", &cookie, &[k,country,("lookup","00000")]).await).await;
    let area = choices.split_once("name=\"area\" value=\"").unwrap().1.split('"').next().unwrap();
    let fields = [k,country,("area",area),("words","Silent Lake, West Reach"),("action","center")];
    let review = text(raft.send("/setup", &cookie, &fields[..4]).await).await;
    assert!(review.contains("Plan a radius around this point"));
    let url = "/setup/plans";
    let draft = text(raft.send(url, &cookie, &fields).await).await;
    assert!(draft.contains("44.6100, -32.3400") && !draft.contains("Silent Lake") && !draft.contains(area));
    std::fs::write(&path,row.replace("44.61","44.62")).unwrap();
    assert_eq!(location(&raft.send(url,&cookie,&fields).await),"/setup?problem=area");
    let map = see(&raft,"/map?q=44.66,-32.35",&cookie).await;
    assert!(map.contains("Plan a radius around this point"));
    let point = value(&map,"center");
    let picked = text(raft.send(url,&cookie,&[k,("action","center"),("center",point)]).await).await;
    assert!(picked.contains("44.6600, -32.3500"));
    let manual = text(raft.send(url,&cookie,&[k,("action","center"),("center","44.61251,-32.34005")]).await).await;
    assert!(manual.contains("44.6125, -32.34"));
    assert!(!state.join("area-plans.json").exists());
}

#[tokio::test]
async fn plan_file_links_are_private_digest_bound_and_counted_once() {
    use sha2::{Digest, Sha256};
    let raft = new_hub();
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let url = "/setup/plans";
    let k = ("key", key.as_str());
    let root = raft.dir.path();
    let state = root.join("state/area-plans.json");
    let map = root.join("maps/ohio-region.pmtiles");
    let bytes = std::fs::read(&map).unwrap();
    let digest = liferaft_core::hex(&Sha256::digest(&bytes));
    let before = || {
        (std::fs::read(root.join("state/hub.json")).unwrap(), std::fs::read_link(root.join("share/current")).unwrap())
    };
    let original = before();
    let page = async || see(&raft, url, &cookie).await;
    let post = async |fields: &[(&str, &str)]| text(raft.send(url, &cookie, fields).await).await;
    let mut save = [
        k,
        ("action", "save"),
        ("rev", "0"),
        ("slot", "0"),
        ("name", "Aster Loop"),
        ("center", "44.6125,-32.3456"),
        ("radius", "10"),
        ("unit", "mi"),
    ];
    assert_eq!(location(&raft.send(url, &cookie, &save).await), url);
    let old = std::fs::read(&state).unwrap();
    let prepare = post(&[k, ("action", "prepare"), ("rev", "1"), ("slot", "0")]).await;
    assert!(
        prepare.contains("Preparation request")
            && prepare.contains("44.7572318")
            && prepare.contains("Check and link privately")
    );
    assert!(!prepare.contains("https://") && !prepare.contains("name=\"lookup\""));
    let mut link = [
        k,
        ("action", "link"),
        ("rev", "1"),
        ("slot", "0"),
        ("file", "ohio-region.pmtiles"),
        ("digest", digest.as_str()),
    ];
    let bad = "0".repeat(64);
    for (i, value) in [(0, "bad"), (4, "unlisted.pmtiles"), (5, "oops"), (5, bad.as_str())] {
        let mut wrong = link;
        wrong[i].1 = value;
        let _ = raft.send(url, &cookie, &wrong).await;
        assert_eq!(std::fs::read(&state).unwrap(), old);
    }
    let linked = post(&link).await;
    assert!(linked.contains("Linked privately") && linked.contains("matched the regional checksum"));
    assert_eq!(value(&linked, "slot"), "1");
    assert!(post(&link).await.contains("Plans changed"));
    assert!(!raft.page("/en/").await.contains(&digest));
    save[2].1 = "2";
    save[3].1 = "1";
    save[4].1 = "Larch Path";
    save[6].1 = "15";
    save[7].1 = "km";
    assert_eq!(location(&raft.send(url, &cookie, &save).await), url);
    link[2].1 = "3";
    link[3].1 = "1";
    let two = post(&link).await;
    assert_eq!(two.matches("Linked privately").count(), 2);
    assert!(two.contains(&format!("1 distinct checksums · {} bytes", bytes.len())));
    assert!(two.contains("North 44.7474°"));
    let saved = std::fs::read(&state).unwrap();
    let check = [k, ("action", "recheck"), ("rev", "4"), ("slot", "1")];
    let mut changed = bytes.clone();
    *changed.last_mut().unwrap() ^= 1;
    std::fs::write(&map, &changed).unwrap();
    assert!(post(&check).await.contains("Checksum mismatch"));
    std::fs::write(&map, b"incomplete").unwrap();
    assert!(post(&check).await.contains("Map missing"));
    std::fs::remove_file(&map).unwrap();
    assert!(page().await.contains("Linked map missing"));
    assert!(post(&check).await.contains("Map missing"));
    std::fs::write(&map, &bytes).unwrap();
    let restored = post(&check).await;
    assert!(restored.contains("matched the regional checksum"));
    assert_eq!(value(&restored, "slot"), "2");
    assert_eq!(std::fs::read(&state).unwrap(), saved);
    save[2].1 = "4";
    save[6].1 = "20";
    assert_eq!(location(&raft.send(url, &cookie, &save).await), url);
    assert_eq!(page().await.matches("Linked privately").count(), 1);
    assert_eq!(location(&raft.send(url, &cookie, &[k, ("action", "delete"), ("rev", "5"), ("slot", "0")]).await), url);
    assert_eq!(std::fs::read(&map).unwrap(), bytes);
    assert!(page().await.contains("Larch Path"));
    assert!(!page().await.contains("Linked privately"));
    link[2].1 = "6";
    link[3].1 = "0";
    assert!(post(&link).await.contains("matched the regional checksum"));
    assert!(page().await.contains("Linked privately"));
    assert_eq!(location(&raft.send(url, &cookie, &[k, ("action", "unlink"), ("rev", "7"), ("slot", "0")]).await), url);
    assert!(!page().await.contains("Linked privately"));
    assert_eq!(std::fs::read(map).unwrap(), bytes);
    assert_eq!(before(), original);
    let guest = raft.page("/en/").await;
    assert!(!guest.contains("Aster Loop") && !guest.contains(&digest));
}

#[tokio::test]
async fn share_keeps_individual_editions_and_explicit_save() {
    let raft = raft_by(
        1,
        radios,
        |device| {
            let root = device.parent().unwrap();
            write(&root.join("docs/water-vi.pdf"), "%PDF-1.7 fictional water guide");
            write(&root.join("text/water-vi.txt"), "Fictional translated guide");
            Setup::without_updates(device)
        },
        nowhere,
    );
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let selected: shelf::Selection = ["water-es".into()].into();
    raft.hub.publish(selected.clone()).unwrap();
    let page = see(&raft, "/share", &cookie).await;
    let row = page
        .split("<li data-row data-guide>")
        .filter_map(|part| part.split_once("</li>").map(|(row, _)| row))
        .find(|row| row.contains("value=\"water-en\""))
        .unwrap();
    assert!(row.contains("name=\"item\" value=\"water-en\" data-language=\"en\""));
    assert!(!row.contains("name=\"item\" value=\"water-en\" data-language=\"en\" checked"));
    assert!(row.contains("name=\"item\" value=\"water-es\" data-language=\"es\" checked"));
    assert!(row.contains("name=\"item\" value=\"water-vi\" data-language=\"vi\""));
    assert!(!page.contains("<b>Other languages</b>"));
    assert!(page.contains("data-topic-toggle") && page.contains("data-language-controls"));
    assert_eq!(page.matches("id=\"share-language\"").count(), 1);
    assert!(page.contains("<div hidden data-language-controls>"));
    assert!(row.contains("<details open data-editions>") && row.contains("hidden data-topic-control"));
    let checked: Vec<_> = page
        .split("<input ")
        .skip(1)
        .filter_map(|i| i.split_once('>').map(|(i, _)| i))
        .filter(|i| i.contains("name=\"item\"") && i.contains(" checked"))
        .collect();
    assert_eq!(checked.len(), 1);
    assert!(checked[0].contains("value=\"water-es\""));
    assert!(!page.contains("value=\"food-es\""));
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/file/water-es").await.status(), StatusCode::OK);
    assert!(page.contains("partial") && page.contains("data-editions"));
    assert_eq!(raft.hub.lock().saved.selection, selected);
    let k = ("key", key.as_str());
    assert_eq!(
        location(&raft.send("/share", &cookie, &[k, ("rev", revision(&page)), ("item", "water-es")]).await),
        "/share?done=shared"
    );
    assert_eq!(raft.hub.lock().saved.selection, selected);
    let page = see(&raft, "/share", &cookie).await;
    assert_eq!(location(&raft.send("/share", &cookie, &[k, ("rev", revision(&page))]).await), "/share?done=shared");
    assert!(raft.hub.lock().saved.selection.is_empty());

    raft.hub.publish(["water-es".to_string()].into()).unwrap();
    raft.hub.lock().saved.selection.insert("fictional-unavailable".into());
    let page = see(&raft, "/share", &cookie).await;
    assert!(page.contains("Some saved choices are unavailable."));
    assert!(page.contains("name=\"withdraw\" value=\"fictional-unavailable\" required"));
    assert!(page.contains("<button>Save what guests see</button>"));
    let fields = [k, ("rev", revision(&page)), ("item", "water-en"), ("withdraw", "fictional-unavailable")];
    let shelf = || std::fs::read_link(raft.dir.path().join("share/current")).unwrap();
    let before = shelf();
    assert_eq!(location(&raft.send("/share", &cookie, &fields[..3]).await), "/share?problem=changed");
    let mut wrong = fields;
    wrong[3].1 = "fictional-other";
    assert_eq!(location(&raft.send("/share", &cookie, &wrong).await), "/share?problem=changed");
    assert_eq!(shelf(), before);
    assert_eq!(raft.get("/file/water-es").await.status(), StatusCode::OK);
    assert!(raft.hub.lock().saved.selection.contains("fictional-unavailable"));
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(location(&raft.send("/share", &cookie, &fields).await), "/share?done=shared");
    assert_eq!(raft.hub.lock().saved.selection, ["water-en".to_string()].into());
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::OK);
    assert_eq!(raft.get("/file/water-es").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(location(&raft.send("/share", &cookie, &fields).await), "/share?problem=changed");
    assert!(!raft.page("/en/").await.contains("fictional-unavailable"));
}

#[tokio::test]
async fn plan_bridge_preserves_legacy_and_keeps_identified_areas_private() {
    use sha2::{Digest, Sha256};
    let raft = new_hub();
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let url = "/setup/plans";
    let k = ("key", key.as_str());
    let root = raft.dir.path();
    let path = root.join("state/area-plans.json");
    let map = root.join("maps/ohio-region.pmtiles");
    let bytes = std::fs::read(&map).unwrap();
    let link = serde_json::json!({"file":"ohio-region.pmtiles","bytes":bytes.len(),"digest":liferaft_core::hex(&Sha256::digest(&bytes))});
    let plan =
        |name: &str| serde_json::json!({"name":name,"lat":446125,"lon":-323456,"radius":10,"unit":"mi","link":link});
    let legacy = serde_json::json!({"revision":8,"plans":[plan("NYC fixture"),plan("Arlington fixture")]});
    keep::save_json(&path, &legacy, true).unwrap();
    let read = || keep::load_current_json::<serde_json::Value>(&path).unwrap().unwrap();
    let before = || {
        (
            std::fs::read(root.join("state/hub.json")).unwrap(),
            std::fs::read_link(root.join("share/current")).unwrap(),
            std::fs::read(&map).unwrap(),
        )
    };
    let other = before();
    let post = async |fields: &[(&str, &str)]| raft.send(url, &cookie, fields).await;
    let original = std::fs::read(&path).unwrap();
    let page = see(&raft, url, &cookie).await;
    assert!(page.contains("Stable area IDs are unavailable") && !page.contains("Update saved plans"));
    let upgrade = [k, ("action", "upgrade"), ("rev", "8"), ("slot", "2")];
    assert!(closed(&raft.send(url, "", &upgrade).await));
    assert_eq!(location(&post(&upgrade[1..]).await), "/setup?problem=form");
    assert_eq!(read(), legacy);
    assert!(text(post(&upgrade).await).await.contains("Plans changed"));
    let mut edit = [
        k,
        ("action", "preview"),
        ("rev", "8"),
        ("slot", "0"),
        ("name", "Revised"),
        ("center", "44.6125,-32.3456"),
        ("radius", "10"),
        ("unit", "mi"),
    ];
    assert!(text(post(&edit).await).await.contains("Save private plan"));
    edit[1].1 = "save";
    edit[6].1 = "0";
    assert!(text(post(&edit).await).await.contains("whole radius"));
    edit[6].1 = "10";
    edit[2].1 = "7";
    assert!(text(post(&edit).await).await.contains("Plans changed"));
    assert_eq!(std::fs::read(&path).unwrap(), original);
    edit[2].1 = "8";
    assert_eq!(location(&post(&edit).await), url);
    let mut expected = legacy.clone();
    expected["revision"] = 9.into();
    expected["plans"][0]["name"] = "Revised".into();
    assert_eq!(read(), expected);
    // A separate, already upgraded record. This release has no conversion path.
    let mut one = legacy.clone();
    one["revision"] = 9.into();
    one["schema"] = 1.into();
    for (i, p) in one["plans"].as_array_mut().unwrap().iter_mut().enumerate() {
        p["id"] = format!("{:032x}", i + 1).into();
        p["generation"] = 1.into();
    }
    keep::save_json(&path, &one, true).unwrap();
    assert!(!see(&raft, url, &cookie).await.contains("Stable area IDs are unavailable"));
    let a = &one["plans"][0];
    let b = &one["plans"][1];
    assert_ne!(a["id"], b["id"]);
    for row in [a, b] {
        assert_eq!(row["id"].as_str().unwrap().len(), 32);
        assert_eq!(row["generation"], 1);
        assert_eq!(row["link"], link);
    }
    assert!(text(post(&upgrade).await).await.contains("Plans changed"));
    assert_eq!(read(), one);
    let mut save = [
        k,
        ("action", "save"),
        ("rev", "9"),
        ("slot", "0"),
        ("name", "NYC revised"),
        ("center", "44.6125,-32.3456"),
        ("radius", "10"),
        ("unit", "mi"),
    ];
    let mut forged = save.to_vec();
    forged.push(("jurisdiction", "forged"));
    assert_eq!(location(&post(&forged).await), "/setup?problem=form");
    assert_eq!(location(&post(&save).await), url);
    let renamed = read();
    let mut expected = a.clone();
    expected["name"] = "NYC revised".into();
    assert_eq!(renamed["plans"][0], expected);
    assert_eq!(&renamed["plans"][1], b);
    let copy = text(post(&[k, ("action", "clone"), ("rev", "10"), ("slot", "0")]).await).await;
    assert!(copy.contains("Give this copy a new name") && copy.contains("value=\"44.6125, -32.3456\""));
    assert_eq!(value(&copy, "slot"), "2");
    assert_eq!(read(), renamed);
    save[2].1 = "10";
    save[3].1 = "2";
    save[4].1 = "NYC copy";
    assert_eq!(location(&post(&save).await), url);
    let copied = read();
    let c = &copied["plans"][2];
    assert_ne!(c["id"], a["id"]);
    assert_ne!(c["id"], b["id"]);
    assert_eq!(c["generation"], 1);
    assert!(c.get("link").is_none());
    save[2].1 = "11";
    save[3].1 = "0";
    save[4].1 = "NYC revised";
    save[6].1 = "15";
    assert_eq!(location(&post(&save).await), url);
    let moved = read();
    assert_eq!(moved["plans"][0]["id"], a["id"]);
    assert_eq!(moved["plans"][0]["generation"], 2);
    assert!(moved["plans"][0].get("link").is_none());
    assert_eq!(&moved["plans"][1], b);
    assert_eq!(&moved["plans"][2], c);
    assert_eq!(location(&post(&[k, ("action", "delete"), ("rev", "12"), ("slot", "0")]).await), url);
    assert!(text(post(&save).await).await.contains("Plans changed"));
    assert_eq!(read()["plans"], serde_json::json!([b, c]));
    for path in [url, "/state/area-plans.json"] {
        assert_eq!(raft.get(path).await.status(), StatusCode::NOT_FOUND);
    }
    for path in ["/en/", "/en/map", "/en/search?q=Arlington"] {
        let page = raft.page(path).await;
        assert!(!page.contains("Arlington fixture") && !page.contains(b["id"].as_str().unwrap()));
    }
    assert_eq!(before(), other);
}

#[tokio::test]
async fn area_source_receipt_follows_the_active_list_and_a_separate_draft_stays_private() {
    use sha2::{Digest, Sha256};
    let raft = new_hub();
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let k = ("key", key.as_str());
    let country = ("country", "DE");
    let root = raft.dir.path();
    let state = root.join("state");
    let snapshot = || (std::fs::read(state.join("hub.json")).unwrap(), std::fs::read_link(root.join("share/current")).unwrap());
    let before = snapshot();
    let row = "DE\t00000\tSilent Lake\tWest Reach\tWR\t\t\t\t\t44.61\t-32.34\t4\n";
    std::fs::write(state.join("areas-DE.tsv"), row).unwrap();
    let sha = liferaft_core::hex(&Sha256::digest(row.as_bytes()));
    let path = state.join(format!("areas-DE-{sha}.json"));
    let mut receipt = serde_json::json!({
        "country":"DE", "format":"postal-tsv-12-v1", "sha256":sha, "bytes":row.len(), "rows":1,
        "source":"Fixture <em>Source</em>", "revision":"2024-02-29", "license":"Fixture license",
        "attribution":"Fixture credit"
    });
    let query = async || text(raft.send("/setup", &cookie, &[k, country, ("lookup", "00000")]).await).await;
    assert!(query().await.contains("Source and date unknown"));
    for (field, wrong) in [
        ("country", serde_json::json!("CA")),
        ("sha256", serde_json::json!("0".repeat(64))),
        ("bytes", serde_json::json!(row.len() + 1)),
        ("rows", serde_json::json!(2)),
        ("source", serde_json::json!("bad\nsource")),
    ] {
        let mut bad = receipt.clone();
        bad[field] = wrong;
        std::fs::write(&path, bad.to_string()).unwrap();
        let page = query().await;
        assert!(page.contains("Source and date unknown") && !page.contains("Fixture credit"));
    }
    std::fs::write(&path, receipt.to_string()).unwrap();
    let choices = query().await;
    assert!(choices.contains("formaction=\"/setup/plans\"") && choices.contains("Plan a separate area"));
    let area = choices.split_once("name=\"area\" value=\"").unwrap().1.split('"').next().unwrap();
    let fields = [k, country, ("language", "en"), ("area", area), ("words", "Silent Lake, West Reach"), ("action", "center")];
    let review = text(raft.send("/setup", &cookie, &fields[..5]).await).await;
    for page in [&choices, &review] {
        assert!(page.contains("datetime=\"2024-02-29\"") && page.contains("Fixture credit"));
        assert!(page.contains("Fixture &lt;em&gt;") && !page.contains("<em>Source") && !page.contains(&sha));
    }
    let draft = text(raft.send("/setup/plans", &cookie, &fields).await).await;
    assert!(draft.contains("New private draft") && draft.contains("44.6100, -32.3400"));
    assert!(!draft.contains("Silent Lake"));
    assert!(see(&raft, "/setup/plans", &cookie).await.contains("Find another area"));
    receipt["revision"] = serde_json::json!("Edition B");
    std::fs::write(&path, receipt.to_string()).unwrap();
    assert_eq!(location(&raft.send("/setup/plans", &cookie, &fields).await), "/setup?problem=area");
    assert_eq!(location(&raft.send("/setup", &cookie, &fields[..5]).await), "/setup?problem=area");
    let page = query().await;
    assert!(page.contains("Source date unknown") && page.contains("Edition B"));
    assert_eq!(snapshot(), before);
    assert!(!state.join("area-plans.json").exists());
    let guest = raft.page("/en/").await;
    assert!(!guest.contains("Fixture credit") && !guest.contains("Silent Lake"));
}
