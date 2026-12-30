//! Both websites, tried from the outside with a small made-up library.

use crate::check::Extras;
use crate::guest::{self, Guest};
use crate::hub::{Hub, Places};
use crate::line::{Desk, Line};
use crate::owner::{self, Owner};
use crate::radio::Radios;
use crate::tls::Certificates;
use crate::web::{LOCALE, Load, Peer, Side, Site, Texts};
use axum::Router;
use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use axum::response::Response;
use http_body_util::BodyExt;
use liferaft_core::access::Proof;
use liferaft_core::catalog::Folders;
use liferaft_core::check::Ledger;
use liferaft_core::content::{Contact, Content, DocumentTitle, Evidence, Group, Hazard, Place, RadioStation, Region};
use liferaft_core::control::{Answer, Ask, FirstOwner, Setup, Status};
use liferaft_core::health::{Battery, Health};
use liferaft_core::keep;
use liferaft_core::lang::{Both, Lang};
use liferaft_core::locale::{Country, Locale};
use liferaft_core::net::{Crowd, Pretend, Psk, SHORT_NAME, Zone};
use liferaft_core::places::NOWHERE;
use liferaft_core::shelf::{self, Store};
use std::path::Path;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;
use tower::ServiceExt;

mod answers;
mod brand;
mod checklists;
mod command;
mod entry;
mod group;
mod kit;
mod looks;
mod media;
mod mode;
#[cfg(old)]
#[rustfmt::skip]
mod old;
mod preview;
mod resources;
mod privacy;
mod setup;
mod trying;

const PASSWORD: &str = "seven ducks walk home";
static PROOF: LazyLock<Proof> = LazyLock::new(|| Proof::for_password(PASSWORD));
static SITE: LazyLock<Site> = LazyLock::new(|| town(Some(&america())).unwrap());

/// For an owner in the United States, with feet, gallons and 911. Other tests
/// have owners elsewhere.
pub fn america() -> Locale {
    Locale::usual(&Country::get("US").unwrap())
}

/// The texts of the hub, for a home in the made-up town of Willowbrook.
pub fn town(owner: Option<&Locale>) -> Result<Site, String> {
    Site::with(town_texts(owner)?)
}

/// The numbers, the places and the guide of the town are made up too. So the
/// tests come out the same, whatever home the texts themselves are about.
pub fn town_texts(owner: Option<&Locale>) -> Result<Content, String> {
    let mut content = crate::web::content(owner)?;
    let guide = |pages: &[u32]| Evidence { document: Some("guide".into()), en: pages.into(), ..Evidence::default() };
    content.region = Region {
        known: true,
        lat: NOWHERE.lat,
        lon: NOWHERE.lon,
        name: Both::new("the middle of Willowbrook", "el centro de Willowbrook"),
        ..content.region
    };
    let contact = |number: &str, en: &str, es: &str, note| Contact {
        id: number.into(),
        number: number.into(),
        en: en.into(),
        es: es.into(),
        fill: None,
        only: None,
        note,
        urgent: false,
        local: true,
        source: None,
    };
    let first = Both::new("Leave first. Then call, and press 1.", "Primero salga. Después llame y marque 1.");
    content.contacts.contacts.extend([
        contact("555-0142", "Hawthorn Power, outages", "Hawthorn Power, apagones", None),
        contact("555-0163", "Hawthorn Gas, smell of gas", "Hawthorn Gas, olor a gas", Some(first)),
    ]);
    // Over the air, and in the texts for whoever is somewhere else.
    let power = content.answers.answers.iter_mut().find(|a| a.id == "power").ok_or("no answer about power")?;
    power.en.push("Outage? Hawthorn Power: 555-0142. Keep the refrigerator closed.".into());
    power.es.push("¿Apagón? Hawthorn Power: 555-0142. No abra el refrigerador.".into());
    let (en, es) = ("Willowbrook Library".into(), "Biblioteca de Willowbrook".into());
    content.contacts.places.push(Place { en, es, address: "12 Market St".into(), number: "555-0117".into() });
    let (en, es) = ("Oakdale, on the hill".into(), "Oakdale, en la colina".into());
    content.contacts.radios.push(RadioStation { en, es, frequency: "101.300".into() });
    let library = &mut content.library;
    library.documents.retain(|d| d.id != "guide");
    let (en, es) = ("Town emergency guide".into(), "Guía de emergencia del pueblo".into());
    let (id, group) = ("guide".into(), Group::Essentials);
    library.documents.insert(0, DocumentTitle { id, en, es, group, picture: false, map: false });
    let radio = content.pages.iter_mut().find(|p| p.id == "radio").ok_or("no guide about radios")?;
    radio.sections[0].channels.push(("Colby relay".into(), "99.900".into()));
    let (en, es) = ("Flood".into(), "Inundación".into());
    library.hazards = vec![Hazard { en, es, page_en: 40, page_es: Some(1) }];
    content.supplies.source = guide(&[22, 23]);
    content.supplies.days = "The town advises three to five days.".into();
    let gas = content.notices.iter_mut().find(|n| n.id == "gas").ok_or("no notice about gas")?;
    gas.sources = vec![guide(&[45])];
    Ok(content)
}

/// What `liferaft new-places` makes of a map.
const PLACES: &str = "Life Raft places 1
 willowbrook\t\ttown\t44.61250\t-32.34560\tWillowbrook\t
 maplewood\t\ttown\t44.66360\t-32.35570\tMaplewood\t
 hawthorn rd\t willowbrook\tstreet\t44.61270\t-32.34265\tHawthorn Road\tWillowbrook
 hawthorn rd\t maplewood\tstreet\t44.66200\t-32.34540\tHawthorn Road\tMaplewood
 b lucky market\t willowbrook\tfood\t44.61400\t-32.33770\t<b>Lucky\u{201d} Market\tWillowbrook
\t willowbrook\twater\t44.61250\t-32.33770\t\tWillowbrook
";

struct Raft {
    guest: Router,
    owner: Router,
    dashboard: Arc<Owner>,
    hub: Arc<Hub>,
    dir: tempfile::TempDir,
    /// Of the pretend device, to change it from outside.
    health: Arc<Mutex<Health>>,
    crowd: Arc<Mutex<Option<Crowd>>>,
    /// What is on the USB drive.
    stick: Arc<Mutex<Option<Vec<u8>>>>,
}

fn write(path: &Path, text: &str) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, text).unwrap();
}

/// A library with essentials in English and Spanish and one private paper.
fn raft(radios: usize) -> Raft {
    raft_with(radios, |dir| crate::radio::pretend::Pretend::nothing(&dir.join("radio")))
}

fn raft_with(radios: usize, lora: impl FnOnce(&Path) -> Arc<Radios>) -> Raft {
    raft_that(radios, lora, Setup::without_updates)
}

fn raft_that(radios: usize, lora: impl FnOnce(&Path) -> Arc<Radios>, setup: impl FnOnce(&Path) -> Setup) -> Raft {
    raft_by(radios, lora, setup, town)
}

fn raft_by(
    radios: usize,
    lora: impl FnOnce(&Path) -> Arc<Radios>,
    setup: impl FnOnce(&Path) -> Setup,
    load: Load,
) -> Raft {
    let dir = tempfile::tempdir().unwrap();
    let at = |name: &str| dir.path().join(name);
    let mut page = vec![String::from("Flood maps and phone numbers.\n"); 60];
    page[39] = "# FLOODING\n• Move to higher ground at once.\n".into();
    page[54] = "\u{1}Use a flashlight. table 4 | 8 | 16\n".into();
    for (key, pages) in [
        ("guide-en", page.join("\u{c}")),
        ("guide-es", "Suba a un terreno más alto si hay inundación.\n\u{c}".into()),
        ("water-en", "Boil water for 1 minute.\n\u{c}".into()),
        ("water-es", "Hierva el agua por 1 minuto.\n\u{c}".into()),
        ("food-en", "One\n\u{c}The refrigerator keeps food cold for 4 hours.\n\u{c}Three\n\u{c}".into()),
        ("cert-en", "Secret muster plan. Boil water.\n\u{c}".into()),
    ] {
        write(&at("docs").join(format!("{key}.pdf")), &format!("%PDF-1.7 made up {key} {}", "x".repeat(3000)));
        write(&at("text").join(format!("{key}.txt")), &pages);
    }
    let squares = [(0, 0, 0), (14, 6719, 5918), (15, 13439, 11837)];
    let squares = squares.map(|(z, x, y)| (z, x, y, format!("square {z}/{x}/{y}").into_bytes()));
    std::fs::create_dir_all(at("maps")).unwrap();
    std::fs::write(at("maps").join("ohio-region.pmtiles"), liferaft_core::tiles::pretend(&squares)).unwrap();
    write(&at("text/map-ohio-region.txt"), PLACES);
    for name in ["Meshtastic-2.8.5.apk", "MeshCore-1.52.0.apk"] {
        write(&at("apps").join(name), &format!("PK made up {name}"));
    }
    let (maps, apps, own) = (Some(at("maps")), Some(at("apps")), Some(at("own")));
    let folders = Folders { documents: at("docs"), books: None, archives: None, maps, apps, own };
    let share = at("share");
    std::fs::create_dir_all(&share).unwrap();
    keep::save_json(&share.join(LOCALE), &america(), false).unwrap();
    let extras = Extras { second: Some(at("second")), ..Extras::default() };
    let places = Places { state: at("state"), share: share.clone(), text: at("text"), extras };
    std::fs::create_dir_all(&places.state).unwrap();
    std::fs::create_dir_all(at("device")).unwrap();
    std::fs::create_dir_all(at("link")).unwrap();
    let store = Store::new(&share, shelf::Place::Link);
    let device = Pretend::with_radios(radios);
    let (health, crowd, stick) = (device.health.clone(), device.crowd.clone(), device.stick.clone());
    let line = Line::Here(Arc::new(Desk::new(Box::new(device), setup(&at("device")))));
    let key = Psk::from_password("a private password", Zone::Owner).unwrap();
    assert_eq!(line.ask(Ask::PrivateWifi { key, wait: false }), Answer::Done);
    let first = FirstOwner { owner: Some(PROOF.clone()), selection: None };
    let texts = || Texts::by(&share, load).unwrap();
    let hub = Hub::open(texts(), folders, places, store, line, first);
    // The setup is done.
    hub.lock().saved.locale.get_or_insert_with(america);
    hub.prepare();
    let hub = Arc::new(hub);
    let names = vec!["192.168.50.1".into(), SHORT_NAME.into()];
    let side = Side { names, home: "http://192.168.50.1/".into(), books: None };
    let guest = Guest::new(texts(), share.clone(), "192.168.50.1".into());
    let dashboard = Arc::new(Owner {
        hub: Arc::clone(&hub),
        hosts: vec!["raft".into(), SHORT_NAME.into()],
        guest_link: "http://192.168.51.1:8090/".into(),
        preview: None,
        certificates: Some(Arc::new(Certificates::open(&at("state"), crate::pi::now()).unwrap())),
        radios: crate::radio::Line::Here(lora(dir.path())),
        radio_copies: Some(at("radio/copies")),
        link: crate::link::Line::Here(Arc::new(crate::link::Links::open(&at("link"), "test", hub.line.clone()))),
    });
    let owner = owner::router(Arc::clone(&dashboard));
    let guest = guest::router(Arc::new(guest), Arc::new(side));
    Raft { guest, owner, dashboard, hub, dir, health, crowd, stick }
}

async fn text(r: Response) -> String {
    let bytes = r.into_body().collect().await.unwrap().to_bytes();
    // The templates write slashes in links this way. Browsers read both.
    String::from_utf8_lossy(&bytes).replace("&#x2f;", "/")
}

fn location(r: &Response) -> &str {
    r.headers().get(header::LOCATION).map_or("", |v| v.to_str().unwrap())
}

/// Whether the dashboard wants a password first. It may say where to go on.
fn closed(r: &Response) -> bool {
    r.status() == StatusCode::SEE_OTHER && location(r).split('?').next() == Some("/signin")
}

impl Raft {
    fn status(&self) -> Status {
        self.hub.line.status().unwrap()
    }

    fn device_file(&self) -> String {
        std::fs::read_to_string(self.dir.path().join("device/device.json")).unwrap()
    }

    async fn ask(&self, request: Request<Body>) -> Response {
        self.guest.clone().oneshot(request).await.unwrap()
    }

    async fn get(&self, path: &str) -> Response {
        self.ask(Request::get(path).header("host", "192.168.50.1").body(Body::empty()).unwrap()).await
    }

    async fn page(&self, path: &str) -> String {
        let r = self.get(path).await;
        assert_eq!(r.status(), StatusCode::OK, "{path}");
        text(r).await
    }

    async fn dashboard(&self, request: Request<Body>) -> Response {
        let app = self.owner.clone().layer(axum::Extension(Peer("192.168.51.20".parse().unwrap())));
        app.oneshot(request).await.unwrap()
    }

    async fn see(&self, path: &str, cookie: &str) -> Response {
        let request = Request::get(path).header("host", "raft:8443").header("cookie", cookie);
        self.dashboard(request.body(Body::empty()).unwrap()).await
    }

    async fn send(&self, path: &str, cookie: &str, fields: &[(&str, &str)]) -> Response {
        let form: Vec<String> = fields.iter().map(|(k, v)| format!("{k}={}", crate::web::encode(v))).collect();
        let request = Request::post(path)
            .header("host", "raft:8443")
            .header("origin", "https://raft:8443")
            .header("content-type", "application/x-www-form-urlencoded")
            .header("cookie", cookie);
        self.dashboard(request.body(Body::from(form.join("&"))).unwrap()).await
    }

    async fn upload(&self, path: &str, cookie: &str, fields: &[(&str, &str)], file: &[u8]) -> Response {
        self.upload_named(path, cookie, fields, ("x", file)).await
    }

    /// Sends a form with a file, the way a browser does.
    async fn upload_named(
        &self,
        path: &str,
        cookie: &str,
        fields: &[(&str, &str)],
        (file_name, file): (&str, &[u8]),
    ) -> Response {
        let mut body = Vec::new();
        for (name, value) in fields {
            let part = format!("--sea\r\ncontent-disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n");
            body.extend(part.as_bytes());
        }
        let part = format!("--sea\r\ncontent-disposition: form-data; name=\"file\"; filename=\"{file_name}\"\r\n\r\n");
        body.extend(part.as_bytes());
        body.extend(file);
        body.extend(b"\r\n--sea--\r\n");
        let request = Request::post(path)
            .header("host", "raft:8443")
            .header("origin", "https://raft:8443")
            .header("content-type", "multipart/form-data; boundary=sea")
            .header("cookie", cookie);
        self.dashboard(request.body(Body::from(body)).unwrap()).await
    }

    /// Sends one piece of a file, the way the script on the page does.
    async fn piece(&self, path: &str, cookie: &str, key: &str, bytes: &[u8]) -> Response {
        let request = Request::post(path)
            .header("host", "raft:8443")
            .header("origin", "https://raft:8443")
            .header("cookie", cookie)
            .header("x-key", key);
        self.dashboard(request.body(Body::from(bytes.to_vec())).unwrap()).await
    }

    /// Both parts notice what has changed on the device.
    fn later(&self, seconds: u64) {
        let Line::Here(desk) = &self.hub.line else { unreachable!() };
        desk.tick_after(seconds);
        self.hub.tick();
    }

    /// Lets the hub do what it put off until the phone had its answer.
    fn a_moment_later(&self) {
        self.hub.line.ask(Ask::FailureSeen);
    }

    /// Ticks one more file on the Share page.
    async fn share_also(&self, item: &str, cookie: &str, key: &str) {
        let page = text(self.see("/share", cookie).await).await;
        let rev = page.split("name=\"rev\" value=\"").nth(1).unwrap().split('"').next().unwrap().to_string();
        let mut all: Vec<String> = self.hub.lock().saved.selection.iter().cloned().collect();
        assert!(page.contains(&format!("value=\"{item}\"")), "{page}");
        all.push(item.into());
        let fields = [("key", key), ("rev", &rev)].into_iter().chain(all.iter().map(|i| ("item", &i[..])));
        let r = self.send("/share", cookie, &fields.collect::<Vec<_>>()).await;
        assert_eq!(location(&r), "/share?done=shared");
    }

    /// Signs in and returns the cookie and the key for forms.
    async fn sign_in(&self, password: &str) -> Option<(String, String)> {
        let r = self.send("/signin", "", &[("password", password)]).await;
        let set = r.headers().get(header::SET_COOKIE)?.to_str().unwrap().to_string();
        for part in ["__Host-", "Secure", "HttpOnly", "SameSite=Strict", "Path=/"] {
            assert!(set.contains(part), "{set}");
        }
        let cookie = set.split(';').next().unwrap().to_string();
        let page = text(self.see("/settings", &cookie).await).await;
        let key = page.split("name=\"key\" value=\"").nth(1)?.split('"').next()?.to_string();
        Some((cookie, key))
    }
}

/// Where the links of a page lead.
fn links(html: &str) -> Vec<String> {
    html.split("href=\"").skip(1).filter_map(|l| Some(l.split_once('"')?.0.replace("&#x2f;", "/"))).collect()
}

/// What a person reads on a page, without the tags.
fn words(html: &str) -> String {
    let text: String = html.split('<').map(|part| part.split_once('>').map_or(part, |(_, text)| text)).collect();
    text.replace("&#x27;", "'").replace("&quot;", "\"")
}

#[tokio::test]
async fn every_guest_page_opens_in_both_languages() {
    let raft = raft(1);
    for lang in ["en", "es"] {
        for page in [
            "",
            "guide/water",
            "guide/power",
            "guide/medical",
            "emergencies",
            "help",
            "meet",
            "guides",
            "guides/maps",
            "guides/es",
            "languages",
            "doc/guide-en",
            "read/guide-en/40",
            "read/guide-en/55",
            "search?q=water",
            "search?q=",
            "save",
            "books",
            "tools",
            "tools?water=5&unit=gal&cloudy=1",
            "tools?hours=5",
            "tools?wh=288&w=5",
            "tools?water=x&wh=0&w=0&hours=-1",
            "tools?temp=0&deg=f&wind=18&humidity=",
            "tools?temp=95&deg=f&wind=3&humidity=60+%25",
            "tools?temp=x&deg=c&wind=x&humidity=x",
            "map",
            "map?q=Hawthorn+Road",
            "map?q=nowhere&from=44.6,-32.4,Home",
            "map?kind=water",
            "map?kind=nonsense&from=nonsense",
            "about",
        ] {
            let html = raft.page(&format!("/{lang}/{page}")).await;
            assert!(html.contains(&format!("<html lang=\"{lang}\">")), "{page}");
            assert!(html.contains("tel:911"), "{page} must offer 911");
            assert!(!html.contains("undefined"), "{page}");
        }
    }
    let front = raft
        .ask(
            Request::get("/")
                .header("host", "192.168.50.1")
                .header("accept-language", "es-MX,es;q=0.9")
                .body(Body::empty())
                .unwrap(),
        )
        .await;
    assert_eq!(location(&front), "/es/");
}

/// Somebody who smells gas has to leave before calling the gas company.
#[tokio::test]
async fn phone_numbers_come_with_what_to_know_first() {
    let raft = raft(1);
    let english = raft.page("/en/help").await;
    assert!(english.contains("Leave first. Then call, and press 1.") && english.contains("tel:555-0163"));
    let spanish = raft.page("/es/help").await;
    assert!(spanish.contains("Primero salga. Después llame y marque 1.") && !spanish.contains("Leave first"));
}

#[tokio::test]
async fn guests_get_only_what_is_shared() {
    let raft = raft(1);
    // The manual is in the library, but it isn't one of the essentials.
    assert!(raft.hub.library().catalog.get("cert-en").is_some());
    for path in [
        "/en/doc/cert-en",
        "/en/read/cert-en/1",
        "/file/cert-en",
        "/file/..%2f..%2fdocs%2fcert-en.pdf",
        "/file/%2e%2e",
        "/file/guide-en%00",
        "/en/hub.json",
        "/notices.json",
    ] {
        assert_eq!(raft.get(path).await.status(), StatusCode::NOT_FOUND, "{path}");
    }
    assert!(!raft.page("/en/search?q=muster").await.contains("muster plan"));
    assert!(raft.page("/en/search?q=boil+water").await.contains("Making water safe"));

    // A change by the owner counts from the next request.
    raft.hub.publish(["cert-en".to_string()].into()).unwrap();
    assert!(raft.page("/en/search?q=muster").await.contains("plan"));
    assert_eq!(raft.get("/file/guide-en").await.status(), StatusCode::NOT_FOUND);
    raft.hub.publish(Default::default()).unwrap();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    // The app's own advice works without any document.
    let html = raft.page("/en/guide/water").await;
    assert!(html.contains("rolling boil") && html.contains("cdc.gov"));
    assert!(
        html.contains("Making water safe, page 1") && !html.contains("/file/water-en"),
        "the source is still named"
    );
    assert!(raft.page("/es/").await.contains("Agua segura"));
}

#[tokio::test]
async fn people_find_the_nearest_help_on_the_map() {
    let raft = raft(1);
    assert!(raft.page("/en/").await.contains("href=\"/en/map\""));
    let r = raft.get("/en/map").await;
    let policy = r.headers()[header::CONTENT_SECURITY_POLICY].to_str().unwrap().to_string();
    assert!(policy.contains("worker-src 'self'") && policy.contains("img-src 'self' data: blob:;"), "{policy}");
    assert!(!raft.get("/en/").await.headers()[header::CONTENT_SECURITY_POLICY].to_str().unwrap().contains("blob"));

    let water = words(&raft.page("/en/map?kind=water").await);
    assert!(water.contains("Drinking water") && water.contains("0.4 miles east, Willowbrook"), "{water}");
    for typed in ["Water", "drinking%20water", "AGUA"] {
        let page = words(&raft.page(&format!("/en/map?q={typed}")).await);
        assert!(page.contains("0.4 miles east, Willowbrook"), "{typed} is a wish and not a name");
    }
    let water = words(&raft.page("/es/map?kind=water").await);
    assert!(water.contains("Agua potable") && water.contains("0.6 km (0.4 millas) al este, Willowbrook"), "{water}");

    // The one in this town first, and then the other from somewhere else.
    let html = raft.page("/en/map?q=hawthorn+rd").await;
    assert!(html.contains("data-at=\"44.61270,-32.34265\"") && html.contains("data-at=\"44.66200,-32.34540\""));
    assert!(words(&html).contains("750 feet east, street in Willowbrook"), "{}", words(&html));
    let html = raft.page("/en/map?q=hawthorn+rd&from=44.66,-32.35,%3Ci%3EMy%20place").await;
    assert!(html.find("44.66200,-32.34540") < html.find("44.61270,-32.34265"));
    assert!(html.contains("&lt;i&gt;My place") && !html.contains("<i>My"), "a name from a link is only text");
    assert!(html.contains("kind=water&amp;from=44.66"), "the spot stays while people look for other things: {html}");
    // Numbers from a compass become the spot itself.
    let html = raft.page("/en/map?q=44.66,%20-32.35").await;
    assert!(html.contains("data-from=\"44.66000,-32.35000\"") && !html.contains("class=\"places\""));

    // Names on the map come from strangers.
    let html = raft.page("/en/map?kind=food").await;
    assert!(html.contains("&lt;b&gt;Lucky\u{201d} Market") && !html.contains("<b>Lucky"));
    assert!(words(&raft.page("/en/map?q=nowhere").await).contains("Nothing by that name"));
    let page = words(&raft.page("/en/map?q=12345").await);
    let codes = SITE.word(Lang::En, "map_zip");
    assert!(page.contains(codes) && !page.contains("Nothing by that name"), "{page}");
    // A slip, a whole address, and a name in a longer sentence.
    let page = words(&raft.page("/en/map?q=Hawtorn+Road").await);
    assert!(page.contains("Showing results for hawthorn rd.") && page.contains("750 feet east"), "{page}");
    let page = words(&raft.page("/en/map?q=2301+Hawthorn+Rd,+Willowbrook,+OH+12345").await);
    assert!(page.contains("750 feet east") && !page.contains("exact"), "{page}");
    let page = words(&raft.page("/es/map?q=panaderia+hawthorn+rd").await);
    assert!(page.contains("Nada tiene exactamente ese nombre") && page.contains("Hawthorn Road"), "{page}");
    // Nobody is sent to a shelter that may be closed.
    for (typed, note) in [("shelter", "Which shelters are open"), ("albergue", "Los refugios abiertos cambian")] {
        let lang = if typed == "shelter" { "en" } else { "es" };
        let page = words(&raft.page(&format!("/{lang}/map?q={typed}")).await);
        assert!(page.contains(note) && !page.contains("Nothing by that name"), "{typed}");
    }
    assert!(!page.contains("refugios"));
    // Whoever looks in the wrong place is sent to the right one.
    assert!(raft.page("/en/search?q=Hawthorn+Road").await.contains("href=\"/en/map?q=Hawthorn%20Road\""));
}

#[tokio::test]
async fn street_links_require_a_readable_map() {
    let raft = raft(1);
    // This fixture links the shared file to the temporary library.
    std::fs::write(raft.dir.path().join("maps/ohio-region.pmtiles"), b"incomplete").unwrap();
    assert_eq!(location(&raft.get("/en/map").await), "/en/guides/maps");
    assert!(!raft.page("/en/search?q=Hawthorn+Road").await.contains("href=\"/en/map?q="));
    assert!(raft.page("/en/").await.contains("href=\"/en/guides/maps\""));
}

#[tokio::test]
async fn street_map_search_requires_rows_but_tiles_do_not() {
    for index in ["Life Raft places 1\nunfinished\n", "Life Raft places 1\n", "", "Life Raft places 1\nunfinished", PLACES] {
        let raft = raft(1);
        std::fs::write(raft.dir.path().join("share/current/text/map-ohio-region.txt"), index).unwrap();
        let html = raft.page("/en/map").await;
        let tiles = html.split("data-tiles=\"").nth(1).unwrap().split('"').next().unwrap();
        assert_eq!(raft.get(&format!("{tiles}/15/13439/11837")).await.status(), StatusCode::OK);
        let searchable = index == PLACES;
        assert_eq!(html.contains("id=\"q\" name=\"q\""), searchable);
        assert_eq!(html.contains("kind=water"), searchable);
        let found = raft.page("/en/map?q=hawthorn+rd").await;
        assert_eq!(found.contains("data-at=\"44.61270,-32.34265\""), searchable);
    }
}

#[tokio::test]
async fn a_local_region_supplies_both_places_and_vector_tiles() {
    use liferaft_core::{square, tiles};

    let (x, y, ..) = tiles::square(15, NOWHERE.lat, NOWHERE.lon);
    let tags = [("kind", "hospital"), ("name", "Juniper Hospital")];
    let tile = square::pretend(15, x, y, &[("pois", square::Shape::Points, &tags, &[NOWHERE])]);
    let raft = raft_that(
        1,
        |dir| crate::radio::pretend::Pretend::nothing(&dir.join("radio")),
        |device| {
            // Replace the temporary fixture before the catalog and shelf are built.
            let root = device.parent().unwrap();
            let maps = root.join("maps");
            std::fs::write(maps.join("ohio-region.pmtiles"), tiles::pretend(&[(15, x, y, tile.clone())])).unwrap();
            let args = vec![
                "--maps".into(),
                maps.display().to_string(),
                "--out".into(),
                root.join("text").display().to_string(),
            ];
            crate::workshop::new_places(&args.into()).unwrap();
            Setup::without_updates(device)
        },
    );
    let html = raft.page("/en/map?q=juniper").await;
    assert!(html.contains("Juniper Hospital"));
    let url = html.split("data-tiles=\"").nth(1).unwrap().split('"').next().unwrap();
    assert!(url.starts_with("/map/"));
    let response = raft.get(&format!("{url}/15/{x}/{y}")).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::CONTENT_ENCODING], "gzip");
    let packed = response.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(tiles::unpack(&packed, 4096).unwrap(), tile);
    let terms = raft.page("/terms/openstreetmap.txt").await;
    assert!(terms.contains("https://www.openstreetmap.org/copyright"));
    assert!(terms.contains("https://opendatacommons.org/licenses/odbl/1-0/"));
}

#[tokio::test]
async fn warm_street_map_loses_links_after_truncation() {
    let raft = raft(1);
    let html = raft.page("/en/map?q=Hawthorn+Road").await;
    let tiles = html.split("data-tiles=\"").nth(1).unwrap().split('"').next().unwrap();
    let url = format!("{tiles}/15/13439/11837");
    assert_eq!(raft.get(&url).await.status(), StatusCode::OK);
    assert!(raft.page("/en/").await.contains("href=\"/en/map\""));
    std::fs::write(raft.dir.path().join("maps/ohio-region.pmtiles"), b"incomplete").unwrap();
    assert_eq!(location(&raft.get("/en/map").await), "/en/guides/maps");
    assert!(!raft.page("/en/search?q=Hawthorn+Road").await.contains("href=\"/en/map?q="));
    assert!(!raft.page("/en/").await.contains("href=\"/en/map\""));
    let gone = raft.get(&url).await;
    assert_eq!(gone.status(), StatusCode::NOT_FOUND);
    assert_eq!(gone.headers()[header::CACHE_CONTROL], "no-store");
}

#[tokio::test]
async fn warm_street_map_does_not_follow_a_replaced_file() {
    let raft = raft(1);
    assert!(raft.page("/en/").await.contains("href=\"/en/map\""));
    let path = raft.dir.path().join("share/current/files/ohio-region.pmtiles");
    let other = raft.dir.path().join("other.pmtiles");
    let old = std::fs::metadata(&path).unwrap();
    std::fs::write(&other, vec![0; old.len() as usize]).unwrap();
    std::fs::File::open(&other).unwrap().set_modified(old.modified().unwrap()).unwrap();
    std::fs::rename(other, path).unwrap();
    assert!(!raft.page("/en/").await.contains("href=\"/en/map\""));
    assert_eq!(location(&raft.get("/en/map?q=Hawthorn+Road").await), "/en/guides/maps");
}

#[tokio::test]
async fn warm_street_map_keeps_the_other_archive_without_stale_places() {
    let raft = raft_that(
        1,
        |dir| crate::radio::pretend::Pretend::nothing(&dir.join("radio")),
        |device| {
            let path = device.parent().unwrap().join("maps/overview.pmtiles");
            std::fs::write(path, liferaft_core::tiles::pretend(&[(0, 0, 0, b"overview".to_vec())])).unwrap();
            Setup::without_updates(device)
        },
    );
    let query = "/en/map?q=hawthorn+rd";
    let pin = "data-at=\"44.61270,-32.34265\"";
    assert!(raft.page(query).await.contains(pin));
    std::fs::write(raft.dir.path().join("maps/ohio-region.pmtiles"), b"incomplete").unwrap();
    let html = raft.page(query).await;
    assert!(!html.contains(pin));
    let tiles = html.split("data-tiles=\"").nth(1).unwrap().split('"').next().unwrap();
    assert_eq!(raft.get(&format!("{tiles}/0/0/0")).await.status(), StatusCode::OK);
}

#[tokio::test]
async fn squares_of_the_map_stay_on_the_phone() {
    let raft = raft(1);
    let html = raft.page("/en/map").await;
    let tiles = html.split("data-tiles=\"").nth(1).unwrap().split('"').next().unwrap().to_string();
    let r = raft.get(&format!("{tiles}/15/13439/11837")).await;
    assert_eq!(r.status(), StatusCode::OK);
    assert_eq!(r.headers()[header::CONTENT_ENCODING], "gzip");
    assert!(r.headers()[header::CACHE_CONTROL].to_str().unwrap().contains("immutable"));
    let packed = r.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(liferaft_core::tiles::unpack(&packed, 1000).unwrap(), b"square 15/13439/11837");
    let sea = raft.get(&format!("{tiles}/15/1/1")).await;
    assert_eq!(
        (sea.status(), &sea.headers()[header::CACHE_CONTROL]),
        (StatusCode::NOT_FOUND, &"public, max-age=3600".parse().unwrap())
    );
    for path in ["/map/other/15/13439/11837", "/map/x/99/0/0", "/map/x/0/0/-1", "/map/x/15/13439/99999999999"] {
        assert!(raft.get(path).await.status().is_client_error(), "{path}");
    }
    // Another selection of documents doesn't make phones load the map again.
    raft.hub.publish(["map-ohio-region".to_string(), "cert-en".to_string()].into()).unwrap();
    assert!(raft.page("/en/map").await.contains(&tiles));
    raft.hub.publish(["guide-en".to_string()].into()).unwrap();
    assert_eq!(location(&raft.get("/en/map").await), "/en/guides/maps");
    let gone = raft.get(&format!("{tiles}/15/13439/11837")).await;
    // The map may be shared again in a minute.
    assert_eq!(
        (gone.status(), &gone.headers()[header::CACHE_CONTROL]),
        (StatusCode::NOT_FOUND, &"no-store".parse().unwrap())
    );
    assert_eq!(raft.get("/file/map-ohio-region").await.status(), StatusCode::NOT_FOUND);
}

/// The addresses of the pictures on a page with the map.
fn pictures(html: &str) -> Vec<String> {
    let all = html.split('"').filter(|a| a.starts_with("/map/") && a.contains("/picture?"));
    all.map(|a| a.replace("&amp;", "&")).collect()
}

#[tokio::test]
async fn phones_that_cannot_draw_the_map_get_pictures() {
    let raft = raft(1);
    let html = raft.page("/en/map?kind=water").await;
    let all = pictures(&html);
    assert_eq!(all.len(), 2, "for a phone and for a wider screen: {html}");
    let see = async |path: &str| {
        let r = raft.get(path).await;
        assert_eq!(r.status(), StatusCode::OK, "{path}");
        let h = r.headers();
        assert_eq!(
            (&h[header::CONTENT_TYPE], &h[header::CONTENT_ENCODING]),
            (&"image/svg+xml".parse().unwrap(), &"gzip".parse().unwrap())
        );
        assert!(h[header::CACHE_CONTROL].to_str().unwrap().contains("immutable"));
        let packed = r.into_body().collect().await.unwrap().to_bytes();
        String::from_utf8(liferaft_core::tiles::unpack(&packed, 1 << 20).unwrap()).unwrap()
    };
    for path in &all {
        let svg = see(path).await;
        assert!(svg.starts_with("<svg ") && svg.contains(">1</text>") && svg.contains("OpenStreetMap, "), "{svg}");
        assert_eq!(svg, see(path).await, "the second time from memory");
    }

    // Links move the map, and the question stays.
    let north = html.split("<a ").find(|a| a.contains("Move the map north")).unwrap();
    let north = north.split('"').nth(1).unwrap().replace("&amp;", "&");
    assert!(
        north.starts_with("/en/map?kind=water&at=44.6") && north.contains("&z=14.") && north.ends_with("#map"),
        "{north}"
    );
    let moved = raft.page(north.trim_end_matches("#map")).await;
    assert!(words(&moved).contains("0.4 miles east, Willowbrook") && moved.contains("/es/map?kind=water&amp;at=44.6"));
    let (before, after) = (&all[1], &pictures(&moved)[1]);
    assert!(before != after && after.contains("at=44.6") && see(after).await.starts_with("<svg "));
    // As close as it gets, there is no way closer, and nothing beyond the map.
    let closest = raft.page("/en/map?at=44.6125,-32.3456&z=18").await;
    assert!(!closest.contains(">+</a>") && closest.contains(">\u{2212}</a>"));
    let far = raft.page("/en/map?at=84.9,-179.9&z=4").await;
    assert!(!far.contains(">\u{2212}</a>") && !far.contains("Move the map north"), "{far}");
    // Nonsense shows the usual piece.
    assert_eq!(pictures(&raft.page("/en/map?kind=water&at=here&z=99999").await), all);

    // An address is either right or nothing.
    let good = &all[1];
    let put = |name: &str, value: &str| {
        let at = good.find(&format!("{name}=")).unwrap() + name.len() + 1;
        let end = good[at..].find('&').map_or(good.len(), |i| at + i);
        format!("{}{value}{}", &good[..at], &good[end..])
    };
    let many = "44.5,-32.3;".repeat(101);
    for (name, value) in [
        ("size", "9999x9999"),
        ("at", "99,0"),
        ("at", ""),
        ("z", "NaN"),
        ("from", "x"),
        ("pins", "1;2"),
        ("pins", &many),
        ("lang", "xx"),
    ] {
        let r = raft.get(&put(name, value)).await;
        assert_eq!(
            (r.status(), &r.headers()[header::CACHE_CONTROL]),
            (StatusCode::NOT_FOUND, &"no-store".parse().unwrap()),
            "{name}={value}"
        );
    }
    let version = good.split('/').nth(2).unwrap();
    assert_eq!(raft.get(&good.replace(version, "00000000")).await.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn a_piece_of_the_map_fits_on_paper() {
    let raft = raft(1);
    let html = raft.page("/en/map?kind=water").await;
    assert!(html.contains("href=\"/en/map/paper?kind=water\""), "{html}");
    let paper = raft.page("/en/map/paper?kind=water").await;
    let read = words(&paper);
    assert!(
        read.contains("Drinking water, Willowbrook") && read.contains("0.4 miles east (44.61250, -32.33770)"),
        "{read}"
    );
    assert!(read.contains("The white dot is the middle of Willowbrook (44.61250, -32.34560)"), "{read}");
    assert!(!read.contains("farther away"), "the only one is on it");
    assert_eq!(pictures(&paper).len(), 1);
    assert_eq!(raft.get(&pictures(&paper)[0]).await.status(), StatusCode::OK);
    let script = paper.split('"').find(|a| a.ends_with("/print.js")).unwrap();
    assert_eq!(raft.get(script).await.status(), StatusCode::OK);
    // What is on the screen is on the paper too, also in Spanish.
    let html = raft.page("/es/map?q=hawthorn+rd&at=44.6125,-32.3456&z=15").await;
    let link = html.split('"').find(|a| a.starts_with("/es/map/paper?")).unwrap().replace("&amp;", "&");
    let paper = raft.page(&link).await;
    let z: f64 = pictures(&paper)[0].split("&z=").nth(1).unwrap().split('&').next().unwrap().parse().unwrap();
    assert!((15.3..=15.7).contains(&z), "{z}");
    assert!(words(&paper).contains("están más lejos"), "{}", words(&paper));

    // Somebody who doesn't share maps shares no pictures of them either.
    let picture = &pictures(&paper)[0];
    raft.hub.publish(["guide-en".to_string()].into()).unwrap();
    assert_eq!(location(&raft.get("/en/map/paper").await), "/en/guides/maps");
    assert_eq!(raft.get(picture).await.status(), StatusCode::NOT_FOUND);

    // The dashboard has it all the same, but the browser keeps nothing.
    let (cookie, _) = raft.sign_in(PASSWORD).await.unwrap();
    let html = text(raft.see("/map?kind=water", &cookie).await).await;
    assert_eq!(pictures(&html).len(), 3, "one more, for a computer");
    let r = raft.see(&pictures(&html)[0], &cookie).await;
    assert_eq!((r.status(), &r.headers()[header::CACHE_CONTROL]), (StatusCode::OK, &"no-store".parse().unwrap()));
    assert_ne!(raft.see(&pictures(&html)[0], "").await.status(), StatusCode::OK);
    let paper = text(raft.see("/map/paper?kind=water", &cookie).await).await;
    assert!(words(&paper).contains("0.4 miles east (44.61250, -32.33770)"));
}

/// The first passwords are on paper only. The card gets what checks them.
#[test]
fn a_new_card_comes_with_a_sheet() {
    let folder = tempfile::tempdir().unwrap();
    let at = |name: &str| folder.path().join(name);
    let args = [("--out", at("setup")), ("--sheet", at("sheet.html"))];
    let args = args.iter().flat_map(|(name, path)| [name.to_string(), path.display().to_string()]).collect();
    crate::workshop::new_setup(&crate::Args(args)).unwrap();
    let sheet = std::fs::read_to_string(at("sheet.html")).unwrap();
    let after = |what: &str| sheet.split(&format!("{what} <code>")).nth(1).unwrap().split('<').next().unwrap();
    let (wifi, code) = (after("Password:"), after("First password:"));
    let (device, owner) = ["device", "owner"]
        .map(|half| std::fs::read_to_string(at("setup").join(format!("setup-{half}.json"))).unwrap())
        .into();
    let first: FirstOwner = serde_json::from_str(&owner).unwrap();
    assert!(first.owner.unwrap().matches(code, 1));
    let network = Psk::from_password(wifi, Zone::Owner).unwrap();
    assert!(device.contains(serde_json::to_string(&network).unwrap().as_str()));
    assert!(![device, owner].iter().any(|t| t.contains(wifi) || t.contains(code)));
    assert_eq!(sheet.matches("<svg class=\"qr\"").count(), 2);
}

#[tokio::test]
async fn a_spare_card_is_made_from_the_dashboard() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let see = async |path: &str| text(raft.see(path, &cookie).await).await;
    let hub = see("/hub").await;
    assert!(hub.contains("href=\"/hub/spare\""), "{hub}");
    let page = see("/hub/spare").await;
    assert!(page.contains("There is something on this card.") && page.contains("ERASE 64 GB"));
    assert!(page.contains("This is a spare card from ") && page.contains("This card is too small."));

    let send = async |typed: &str| {
        let form = [("key", key.as_str()), ("at", "sda"), ("bytes", "63864569856"), ("typed", typed)];
        location(&raft.send("/hub/spare", &cookie, &form).await).to_string()
    };
    assert_eq!(send("ERASE").await, "/hub/spare?problem=typed");
    assert!(see("/hub/spare?problem=typed").await.contains("Type the words exactly"));
    assert_eq!(send("ERASE 64 GB").await, "/hub/spare");
    // Every step has its words, until it is ready.
    let mut titles = vec!["Getting the card ready".to_string()];
    assert!(see("/hub/spare").await.contains(&titles[0]));
    assert_eq!(send("ERASE 64 GB").await, "/hub/spare?problem=busy");
    for _ in 0..40 {
        let page = see("/hub/spare").await;
        let title = page.split("<h1>").nth(1).unwrap().split("</h1>").next().unwrap().to_string();
        let done = page.contains("The spare card is ready.");
        titles.push(title);
        if done {
            break;
        }
    }
    titles.dedup();
    assert_eq!(titles.len(), 6, "{titles:?}");
    let r = raft.send("/hub/spare/stop", &cookie, &[("key", "x")]).await;
    assert_eq!(location(&r), "/hub/spare?problem=form");
}

#[tokio::test]
async fn whoever_made_the_map_is_named() {
    let raft = raft(1);
    let html = raft.page("/en/about").await;
    for (name, inside) in [
        ("openstreetmap", "OpenStreetMap contributors"),
        ("protomaps-basemaps", "Protomaps LLC"),
        ("maplibre-gl", "MapLibre"),
    ] {
        let at = format!("/terms/{name}.txt");
        assert!(html.contains(&at), "{name}");
        assert!(raft.page(&at).await.contains(inside), "{name}");
    }
    for path in ["/terms/", "/terms/x.txt", "/terms/..%2Ftemplates%2Fbase.html"] {
        assert_eq!(raft.get(path).await.status(), StatusCode::NOT_FOUND, "{path}");
    }
    let (cookie, _) = raft.sign_in(PASSWORD).await.unwrap();
    assert!(text(raft.see("/hub", &cookie).await).await.contains("/terms/kdbxweb.txt"));
    raft.hub.publish(["guide-en".to_string()].into()).unwrap();
    assert!(!raft.page("/en/about").await.contains("/terms/"));
}

/// The map's own program is stored packed, and in a folder.
#[tokio::test]
async fn the_map_brings_its_own_program() {
    let raft = raft(1);
    let html = raft.page("/en/map").await;
    let at = html.split('"').find_map(|a| a.strip_suffix("/map.js")).unwrap().to_string();
    for (name, kind, packed) in [
        ("map.js", "text/javascript; charset=utf-8", false),
        ("map/maplibre-gl.mjs", "text/javascript; charset=utf-8", true),
        ("map/maplibre-gl-worker.mjs", "text/javascript; charset=utf-8", true),
        ("map/maplibre-gl.css", "text/css; charset=utf-8", true),
        ("map/style-dark-es.json", "application/json", true),
        ("map/light@2x.json", "application/json", true),
        ("map/light@2x.png", "image/png", false),
    ] {
        let r = raft.get(&format!("{at}/{name}")).await;
        assert_eq!((r.status(), r.headers()[header::CONTENT_TYPE].to_str().unwrap()), (StatusCode::OK, kind), "{name}");
        assert_eq!(r.headers().get(header::CONTENT_ENCODING).is_some(), packed, "{name}");
    }
    for name in ["map/../../templates/base.html", "map/", "map", "../strings.toml", "map/maplibre-gl.mjs.gz.gz"] {
        assert_eq!(raft.get(&format!("{at}/{name}")).await.status(), StatusCode::NOT_FOUND, "{name}");
    }
}

#[tokio::test]
async fn the_owner_picks_where_the_map_counts_from() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let html = text(raft.see("/map?q=44.66,-32.35", &cookie).await).await;
    assert!(html.contains("Measure from here every time") && !html.contains("Guests can't see this map yet"));
    let from = value(&html, "from").to_string();
    assert_eq!(location(&raft.send("/map/start", &cookie, &[("from", &from)]).await), "/map?problem=form");
    let fields = [("key", key.as_str()), ("from", from.as_str())];
    let middle = "data-from=\"44.61250,-32.34560\"";
    assert_eq!(location(&raft.send("/map/start", &cookie, &fields).await), "/map?done=start");
    assert!(raft.page("/en/map").await.contains(middle), "guests don't learn where the owner starts from");
    let html = words(&text(raft.see("/map", &cookie).await).await);
    assert!(html.contains("Guests don't see that."), "{html}");
    let fields = [fields[0], fields[1], ("guests", "1")];
    assert_eq!(location(&raft.send("/map/start", &cookie, &fields).await), "/map?done=start");
    assert!(raft.page("/en/map").await.contains("data-from=\"44.66000,-32.35000\""), "unless they shall");
    let html = text(raft.see("/map", &cookie).await).await;
    assert!(html.contains("data-from=\"44.66000,-32.35000\"") && html.contains("from the middle of Willowbrook again"));
    let fields = [("key", key.as_str()), ("from", "")];
    assert_eq!(location(&raft.send("/map/start", &cookie, &fields).await), "/map?done=start");
    assert!(raft.page("/en/map").await.contains(middle));

    // The owner sees every map, shared or not.
    raft.hub.publish(Default::default()).unwrap();
    let html = text(raft.see("/map", &cookie).await).await;
    assert!(html.contains("Guests can&#x27;t see this map yet") || html.contains("Guests can't see this map yet"));
    let tiles = html.split("data-tiles=\"").nth(1).unwrap().split('"').next().unwrap().to_string();
    assert_eq!(raft.see(&format!("{tiles}/15/13439/11837"), &cookie).await.status(), StatusCode::OK);
    assert_ne!(raft.see(&format!("{tiles}/15/13439/11837"), "").await.status(), StatusCode::OK, "only for the owner");
}

#[tokio::test]
async fn guests_can_only_read() {
    let raft = raft(1);
    for path in ["/en/", "/file/guide-en", "/en/search"] {
        let r = raft.ask(Request::post(path).header("host", "192.168.50.1").body(Body::empty()).unwrap()).await;
        assert_eq!(r.status(), StatusCode::METHOD_NOT_ALLOWED, "{path}");
    }
    let r = raft.get("/en/search?q=%3Cscript%3Ealert(1)%3C/script%3E%22%27").await;
    let policy = r.headers()[header::CONTENT_SECURITY_POLICY].to_str().unwrap().to_string();
    assert!(policy.contains("default-src 'none'") && !policy.contains("unsafe"));
    let html = text(r).await;
    assert!(!html.contains("<script>alert"), "search words must be shown as text");
}

#[tokio::test]
async fn phones_that_look_for_the_internet_are_shown_the_way_in() {
    let raft = raft(1);
    for (host, path) in [
        ("connectivitycheck.gstatic.com", "/generate_204"),
        ("captive.apple.com", "/hotspot-detect.html"),
        ("www.msftconnecttest.com", "/connecttest.txt"),
        ("welcome", "/"),
    ] {
        let r = raft.ask(Request::get(path).header("host", host).body(Body::empty()).unwrap()).await;
        assert_eq!((r.status(), location(&r)), (StatusCode::SEE_OTHER, "http://192.168.50.1/"), "{host}");
    }
    // The short name is no foreign one: people type it to come back.
    for host in ["liferaft", "LifeRaft", "liferaft.", "liferaft:80"] {
        let ask = |path: &str| raft.ask(Request::get(path).header("host", host).body(Body::empty()).unwrap());
        assert_eq!(ask("/en/").await.status(), StatusCode::OK, "{host}");
        assert_eq!(location(&ask("/").await), "/en/", "{host}");
    }
}

/// http://liferaft/ on the private Wi-Fi: first a page that explains the
/// warning about the certificate, and from then on straight to the dashboard.
#[tokio::test]
async fn the_short_name_leads_to_the_dashboard_on_the_private_wifi() {
    let raft = raft(1);
    let plain = owner::way_in(Arc::clone(&raft.dashboard));
    let ask = async |path: &str, host: &str, cookie: &str| {
        let request = Request::get(path).header("host", host).header("cookie", cookie).body(Body::empty()).unwrap();
        plain.clone().oneshot(request).await.unwrap()
    };
    let first = ask("/", "liferaft", "").await;
    assert_eq!(first.status(), StatusCode::OK);
    let page = text(first).await;
    assert!(page.contains("If your browser shows a certificate warning") && page.contains("http://liferaft/help"));
    let went = ask("/go", "liferaft", "").await;
    assert_eq!(location(&went), "https://liferaft/");
    let kept = went.headers()[header::SET_COOKIE].to_str().unwrap().to_string();
    assert!(kept.contains("HttpOnly") && kept.contains("SameSite=Lax"), "{kept}");
    let kept = kept.split(';').next().unwrap();
    for (host, to) in [("LifeRaft", "https://liferaft/"), ("192.168.51.1", "https://raft/")] {
        assert_eq!(location(&ask("/", host, kept).await), to, "straight on");
    }
    // The steps for the certificate can still be found.
    assert_eq!(ask("/help", "liferaft", kept).await.status(), StatusCode::OK);
    // Another card has another certificate, so the phone will warn again.
    assert_eq!(ask("/", "liferaft", "liferaft-way=0123456789ABCDEF").await.status(), StatusCode::OK);
    assert!(!kept.ends_with("=0123456789ABCDEF"));

    // The dashboard answers to the name, and to nothing foreign.
    let at = async |host: &str| {
        raft.dashboard(Request::get("/signin").header("host", host).body(Body::empty()).unwrap()).await.status()
    };
    assert_eq!((at("liferaft").await, at("LifeRaft:443").await), (StatusCode::OK, StatusCode::OK));
    assert_eq!(at("liferaft.example.net").await, StatusCode::MISDIRECTED_REQUEST);
}

/// The owner's phone has no way to the guests' own address, so everything that
/// opens a guest page from the dashboard needs the one on the private Wi-Fi.
#[tokio::test]
async fn the_owner_can_see_what_guests_see() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    enable_incident(&raft, &cookie, &key).await;
    for path in ["/", "/share"] {
        let page = text(raft.see(path, &cookie).await).await;
        assert!(page.contains("href=\"http://192.168.51.1:8090/\""), "{path}");
        assert!(!page.contains("href=\"http://192.168.50.1") && !page.contains("href=\"/en/\""), "{path}");
    }
    let desk = text(raft.see("/incident", &cookie).await).await;
    assert!(desk.contains("data-guide=\"http://192.168.51.1:8090/en/guide/\""));
}

#[tokio::test]
async fn the_hubs_own_guides_and_numbers_are_found_too() {
    let raft = raft(1);
    let page = raft.page("/en/guide/radio").await;
    assert!(page.contains("<dt>9</dt><dd>467.5875</dd>"));
    let help = words(&raft.page("/en/help").await);
    assert!(help.contains("Oakdale, on the hill") && help.contains("101.300"), "{help}");
    let home = raft.page("/en/").await;
    assert!(
        home.contains("href=\"/en/guide/radio\"") && !home.contains("class=\"tile first\" href=\"/en/guide/radio\"")
    );
    assert!(raft.page("/es/help").await.contains("href=\"/es/guide/radio\""));
    assert!(links(&raft.page("/en/guide/medical").await).contains(&"/en/guide/cpr".to_string()));
    let page = raft.page("/es/guide/cpr").await;
    assert!(page.contains("data-beat") && page.contains("/beat.js") && page.contains("Iniciar el ritmo"));
    assert!(!home.contains("/beat.js") && !raft.page("/en/guide/radio").await.contains("/beat.js"));

    for (asked, leads_to) in [
        ("/en/search?q=walkie+talkies", "/en/guide/radio#s3"),
        ("/en/search?q=walkie-talkie", "/en/guide/radio#s3"),
        ("/en/search?q=467.5875", "/en/guide/radio#s3"),
        ("/es/search?q=noticias", "/es/guide/radio#s2"),
        // A Spanish word on the English site.
        ("/en/search?q=manivela", "/es/guide/radio"),
        ("/en/search?q=poison+control", "/en/help"),
        ("/es/search?q=envenenamiento", "/es/help"),
        ("/en/search?q=wind+chill", "/en/tools#feels"),
        ("/es/search?q=sensaci%C3%B3n+t%C3%A9rmica", "/es/tools#feels"),
        ("/en/search?q=sunset", "/en/tools#sun"),
        ("/en/search?q=calculators", "/en/tools"),
        ("/es/search?q=calculadora", "/es/tools"),
        ("/en/search?q=heimlich", "/en/guide/cpr#s3"),
        ("/es/search?q=atragantado", "/es/guide/cpr#s3"),
    ] {
        let page = raft.page(asked).await;
        let links = links(&page);
        // Without a part named, any part of that guide will do.
        let there = |l: &String| l == leads_to || l.split('#').next() == Some(leads_to);
        assert!(links.iter().any(there), "{asked}: {links:?}");
        // Each of them once, not in both languages.
        let guide = |code: &str| links.iter().filter(|l| l.starts_with(&format!("/{code}/guide/radio"))).count();
        assert!(guide("en") + guide("es") <= 1, "{asked}: {links:?}");
    }
}

/// What the calculator says about the weather, and the first aid it leads to.
#[tokio::test]
async fn wind_and_damp_air_change_how_it_feels() {
    let raft = raft(1);
    for (asked, answer, aid) in [
        (
            "/en/tools?temp=0&deg=f&wind=18",
            "It feels like −21 °F (−29 °C). Bare skin can freeze in 30 minutes.",
            "Frostbite",
        ),
        (
            "/en/tools?temp=%E2%88%925&deg=c&wind=31",
            "It feels like 5 °F (−15 °C). Bare skin can freeze, but",
            "Frostbite",
        ),
        ("/es/tools?temp=40&wind=12", "Se siente como 33 °F (0 °C).", "Demasiado frío"),
        ("/es/tools?temp=35&deg=c&humidity=60%25", "Se siente como 113 °F (45 °C). Peligro:", "Golpe de calor"),
        ("/en/tools?temp=110&humidity=80", "It feels like more than 137 °F (58 °C). Extreme danger:", "Too hot"),
        ("/en/tools?temp=95", "When it's hot, type the humidity too.", ""),
        ("/en/tools?temp=65&humidity=90", "It feels about the way the thermometer says.", ""),
        ("/en/tools?temp=warm", "Check the number and try again.", ""),
        ("/en/tools?temp=-300&deg=c", "Check the number and try again.", ""),
    ] {
        let page = raft.page(asked).await;
        let part = page.split("id=\"feels\"").nth(1).unwrap().split("</section>").next().unwrap();
        let said = words(part).replace('\u{a0}', " ");
        assert!(said.contains(answer), "{asked}: {said}");
        let link = links(part).into_iter().find(|l| l.contains("/guide/firstaid#s"));
        assert_eq!(link.is_some(), !aid.is_empty(), "{asked}");
        if let Some((guide, section)) = link.as_ref().and_then(|l| l.split_once('#')) {
            let guide = raft.page(guide).await;
            let section = guide.split(&format!("id=\"{section}\"")).nth(1).unwrap();
            assert!(
                words(section).trim_start_matches('>').trim_start().starts_with(aid),
                "{asked}: {}",
                &section[..200]
            );
        }
    }
}

#[tokio::test]
async fn doubtful_pages_lead_to_the_original() {
    let raft = raft(1);
    let html = raft.page("/en/read/guide-en/55").await;
    assert!(!html.contains("flashlight"), "mixed-up text must not be shown");
    assert!(html.contains("/file/guide-en#page=55"));
    let html = raft.page("/en/read/guide-en/40").await;
    assert!(html.contains("Move to higher ground at once."));
    assert_eq!(location(&raft.get("/en/read/guide-en/999").await), "/en/read/guide-en/60");
}

#[tokio::test]
async fn downloads_continue_where_they_stopped() {
    let raft = raft(1);
    for path in ["/file/guide-en", "/pack/life-raft-en.zip", "/pack/life-raft-es.zip"] {
        let whole = raft.get(path).await;
        assert_eq!(whole.status(), StatusCode::OK);
        let length: usize = whole.headers()[header::CONTENT_LENGTH].to_str().unwrap().parse().unwrap();
        let tag = whole.headers()[header::ETAG].clone();
        let whole = whole.into_body().collect().await.unwrap().to_bytes();
        assert_eq!(whole.len(), length, "{path}");
        for (from, to) in [(0, 9), (40, 2999), (length - 700, length - 1)] {
            let request = Request::get(path)
                .header("host", "192.168.50.1")
                .header("range", format!("bytes={from}-{to}"))
                .header("if-range", &tag);
            let r = raft.ask(request.body(Body::empty()).unwrap()).await;
            assert_eq!(r.status(), StatusCode::PARTIAL_CONTENT);
            assert_eq!(r.into_body().collect().await.unwrap().to_bytes(), whole[from..=to], "{path} {from}");
        }
    }
    // A file the phone already has isn't sent again.
    let first = raft.get("/file/guide-en").await;
    let request = Request::get("/file/guide-en")
        .header("host", "192.168.50.1")
        .header("if-none-match", &first.headers()[header::ETAG]);
    let again = raft.ask(request.body(Body::empty()).unwrap()).await;
    assert_eq!(again.status(), StatusCode::NOT_MODIFIED);
    assert!(text(again).await.is_empty());

    let r = raft.get("/pack/life-raft-en.zip").await;
    assert!(r.headers()[header::CONTENT_DISPOSITION].to_str().unwrap().starts_with("attachment"));
    let body = r.into_body().collect().await.unwrap().to_bytes();
    let has = |t: &str| body.windows(t.len()).any(|w| w == t.as_bytes());
    assert!(has("START.html") && has("documents/water-en.pdf") && has("rolling boil"));
}

#[tokio::test]
async fn the_dashboard_is_closed_without_a_password() {
    let raft = raft(1);
    for path in ["/", "/share", "/notices", "/library", "/settings", "/file/cert-en"] {
        for cookie in ["", "__Host-liferaft=", "__Host-liferaft=00ff", "liferaft=x"] {
            assert!(closed(&raft.see(path, cookie).await), "{path}");
        }
    }
    for path in ["/guests/open", "/share", "/notices", "/settings/password", "/settings/wifi", "/clock"] {
        assert_eq!(
            location(
                &raft.send(path, "", &[("key", "x"), ("mode", "open"), ("confirm", "1"), ("minutes", "30")]).await
            ),
            "/signin"
        );
    }
    assert!(raft.status().network.guest.is_none());
}

#[tokio::test]
async fn guessing_the_password_is_slow() {
    let raft = raft(1);
    for _ in 0..5 {
        assert!(text(raft.send("/signin", "", &[("password", "wrong wrong wrong")]).await).await.contains("right"));
    }
    // Even the right one has to wait now.
    let r = raft.send("/signin", "", &[("password", PASSWORD)]).await;
    assert!(r.headers().get(header::SET_COOKIE).is_none());
    assert!(text(r).await.contains("Too many tries"));
}

#[tokio::test]
async fn forms_from_other_websites_are_refused() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    for origin in [Some("https://example.com"), Some("null"), Some("https://raft.example.com"), None] {
        let mut request = Request::post("/guests/open").header("host", "raft:8443").header("cookie", &cookie);
        if let Some(o) = origin {
            request = request.header("origin", o);
        }
        let body = format!("key={key}&mode=open&confirm=1&minutes=30");
        let r = raft
            .dashboard(
                request.header("content-type", "application/x-www-form-urlencoded").body(Body::from(body)).unwrap(),
            )
            .await;
        assert_eq!(r.status(), StatusCode::FORBIDDEN, "{origin:?}");
    }
    // Another name for the same device, as in a rebinding attack.
    let r = raft
        .dashboard(
            Request::get("/")
                .header("host", "evil.example:8443")
                .header("cookie", &cookie)
                .body(Body::empty())
                .unwrap(),
        )
        .await;
    assert_eq!(r.status(), StatusCode::MISDIRECTED_REQUEST);
    // Right website, wrong key.
    let r = raft
        .send("/guests/open", &cookie, &[("key", "0"), ("mode", "open"), ("confirm", "1"), ("minutes", "30")])
        .await;
    assert_eq!(location(&r), "/?problem=form");
    assert!(raft.status().network.guest.is_none());
    // Browsers only say where a form came from if the page lets them.
    let page = raft.see("/signin", "").await;
    assert_eq!(page.headers()[header::REFERRER_POLICY], "same-origin");
}

#[tokio::test]
async fn guest_wifi_turns_on_and_off_from_the_dashboard() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let k = ("key", key.as_str());
    for (fields, problem) in [
        (vec![k, ("mode", "open"), ("minutes", "30")], "confirm"),
        (vec![k, ("mode", "password"), ("password", "short"), ("minutes", "30")], "guest-key"),
        (vec![k, ("mode", "password"), ("password", "long enough"), ("minutes", "7")], "minutes"),
        (vec![k, ("mode", "password"), ("password", "long enough"), ("minutes", "0")], "end"),
        (vec![k, ("mode", "password"), ("password", "long enough")], "minutes"),
    ] {
        assert_eq!(location(&raft.send("/guests/open", &cookie, &fields).await), format!("/?problem={problem}"));
        let page = text(raft.see(&format!("/?problem={problem}"), &cookie).await).await;
        assert!(words(&page).contains("Guest Wi-Fi is off") && page.contains("role=\"alert\""), "{problem}");
    }
    let r = raft
        .send("/guests/open", &cookie, &[k, ("mode", "password"), ("password", "blue-lamp-42"), ("minutes", "30")])
        .await;
    let page = text(r).await;
    assert!(page.contains("goes off now") && page.contains("blue-lamp-42") && page.matches("<svg").count() >= 2);
    assert!(raft.status().network.owner, "the phone gets this page first");
    raft.a_moment_later();
    let page = text(raft.see("/", &cookie).await).await;
    assert!(
        words(&page).contains("Guest Wi-Fi is on")
            && page.contains("blue-lamp-42")
            && page.matches("<svg").count() >= 2
    );
    assert!(page.contains("Your private Wi-Fi is off until then"));
    assert_eq!(location(&raft.send("/guests/close", &cookie, &[k]).await), "/?done=off");
    assert!(raft.status().network.owner && raft.status().guest_password.is_none());
    // The guest password is never written down.
    let saved = std::fs::read_to_string(raft.dir.path().join("state/hub.json")).unwrap() + &raft.device_file();
    assert!(!saved.contains("blue-lamp-42") && !saved.contains(PASSWORD));

    // Unless the owner wants it to come back after a power cut.
    let fields = [k, ("mode", "password"), ("password", "blue-lamp-42"), ("minutes", "30"), ("after", "1")];
    raft.send("/guests/open", &cookie, &fields).await;
    raft.a_moment_later();
    assert!(text(raft.see("/", &cookie).await).await.contains("After a power cut it comes back on by itself"));
    assert!(raft.device_file().contains("blue-lamp-42"));
}

#[tokio::test]
async fn sharing_changes_only_from_a_fresh_page() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let page = text(raft.see("/share", &cookie).await).await;
    let rev = page.split("name=\"rev\" value=\"").nth(1).unwrap().split('"').next().unwrap().to_string();
    let fields = [("key", key.as_str()), ("rev", rev.as_str()), ("item", "water-en"), ("item", "cert-en")];
    assert_eq!(location(&raft.send("/share", &cookie, &fields).await), "/share?done=shared");
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::OK);
    assert_eq!(raft.get("/file/guide-en").await.status(), StatusCode::NOT_FOUND);
    // The same page sent again is out of date now.
    assert_eq!(location(&raft.send("/share", &cookie, &fields).await), "/share?problem=changed");
    let page = text(raft.see("/share", &cookie).await).await;
    let rev = page.split("name=\"rev\" value=\"").nth(1).unwrap().split('"').next().unwrap().to_string();
    let odd = [("key", key.as_str()), ("rev", rev.as_str()), ("item", "../state/hub")];
    assert_eq!(location(&raft.send("/share", &cookie, &odd).await), "/share?problem=share");
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::OK, "the old selection stays");
}

fn curated_key(raft: &Raft) -> String {
    raft.hub.library().catalog.iter().find(|i| i.id == "meshtastic").unwrap().key.clone()
}

#[tokio::test]
async fn curated_app_replacement_requires_a_fresh_choice() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let share = async || text(raft.see("/share", &cookie).await).await;
    let save = async |page: &str, item: &str| {
        let fields = [("key", key.as_str()), ("rev", value(page, "rev")), ("item", item), ("item", "water-en")];
        location(&raft.send("/share", &cookie, &fields).await).to_owned()
    };
    let path = raft.dir.path().join("apps/Meshtastic-2.8.5.apk");
    let original = std::fs::read(&path).unwrap();
    let first = curated_key(&raft);
    let page = share().await;
    assert_eq!(save(&page, &first).await, "/share?done=shared");
    let download = "/file/app-meshtastic";
    assert_eq!(raft.get(download).await.status(), StatusCode::OK);
    let scan = || raft.hub.change_own(|_| Ok(())).unwrap();
    scan();
    assert_eq!(curated_key(&raft), first);
    assert!(raft.hub.lock().saved.selection.contains(&first));
    let stale = share().await;
    let changed = vec![b'B'; original.len()];
    std::fs::write(&path, &changed).unwrap();
    let body = raft.get(download).await.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(body.as_ref(), original.as_slice());
    scan();
    let second = curated_key(&raft);
    assert_ne!(first, second);
    assert_eq!(raft.get(download).await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/en/apps").await.status(), StatusCode::NOT_FOUND);
    assert!(!raft.page("/en/search?q=meshtastic").await.contains("/apps#meshtastic"));
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::OK);
    assert_eq!(save(&stale, &first).await, "/share?problem=changed");
    let review = share().await;
    assert!(review.contains("Review before sharing") && review.contains("Meshtastic-2.8.5.apk"));
    assert!(review.contains(&format!("value=\"{second}\"><span>")));
    assert_eq!(save(&review, &second).await, "/share?done=shared");
    assert!(raft.hub.lock().saved.pending_selection.is_empty());
    let body = raft.get(download).await.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(body.as_ref(), changed.as_slice());
    std::fs::write(path.with_file_name("Meshtastic-2.9.0.apk"), &changed).unwrap();
    scan();
    assert_ne!(curated_key(&raft), second);
    assert_eq!(raft.get(download).await.status(), StatusCode::NOT_FOUND);
    assert!(share().await.contains("Meshtastic-2.9.0.apk"));
}

#[tokio::test]
async fn curated_app_stale_catalog_cannot_authorize_replaced_bytes() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let page = text(raft.see("/share", &cookie).await).await;
    let first = curated_key(&raft);
    let fields = [("key", key.as_str()), ("rev", value(&page, "rev")), ("item", &first)];
    let path = raft.dir.path().join("apps/Meshtastic-2.8.5.apk");
    std::fs::write(&path, vec![b'X'; std::fs::read(&path).unwrap().len()]).unwrap();
    assert_ne!(location(&raft.send("/share", &cookie, &fields).await), "/share?done=shared");
    assert!(!raft.hub.lock().saved.selection.contains(&first));
    assert_eq!(raft.get("/file/app-meshtastic").await.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn curated_app_withdrawal_blocks_a_stale_form_and_preserves_private_access() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let app = curated_key(&raft);
    raft.share_also(&app, &cookie, &key).await;
    let path = "/file/app-meshtastic";
    let response = raft.get(path).await;
    let size = response.headers()[header::CONTENT_LENGTH].to_str().unwrap().parse::<usize>().unwrap();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(size, bytes.len());
    assert_eq!(bytes.as_ref(), b"PK made up Meshtastic-2.8.5.apk");
    let page = text(raft.see("/share", &cookie).await).await;
    let fields = [("key", key.as_str()), ("rev", value(&page, "rev")), ("item", "water-en")];
    assert_eq!(location(&raft.send("/share", &cookie, &fields).await), "/share?done=shared");
    let stale = [fields[0], fields[1], ("item", app.as_str())];
    assert_eq!(location(&raft.send("/share", &cookie, &stale).await), "/share?problem=changed");
    assert_eq!(raft.get(path).await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/en/apps").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::OK);
    assert_eq!(raft.see(path, &cookie).await.status(), StatusCode::OK);
    let reopened = reopen_settings(&raft, &raft.dir.path().join("share"));
    reopened.prepare();
    assert!(!reopened.lock().saved.selection.contains(&app));
    assert_eq!(raft.get(path).await.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn curated_app_legacy_choices_wait_for_review_after_restart() {
    let raft = raft(1);
    let root = raft.dir.path();
    raft.hub.publish(["water-en".into()].into()).unwrap();
    let mut legacy = raft.hub.lock().saved.clone();
    legacy.selection = ["app-meshtastic".into(), "water-en".into()].into();
    let guard = serde_json::json!({"selection": legacy.selection, "pending": []});
    keep::save_json(&root.join("state/hub.json"), &legacy, true).unwrap();
    keep::save_json(&root.join("state/selection-authority.json"), &guard, true).unwrap();
    let hub = reopen_settings(&raft, &root.join("share"));
    hub.prepare();
    assert!(hub.lock().saved.pending_selection.contains("app-meshtastic"));
    assert!(hub.lock().saved.selection.contains("water-en"));
    assert_eq!(raft.get("/file/app-meshtastic").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::OK);
    let item = curated_key(&raft);
    hub.publish([item.clone(), "water-en".into()].into()).unwrap();
    drop(hub);
    let same = reopen_settings(&raft, &root.join("share"));
    same.prepare();
    assert!(same.lock().saved.selection.contains(&item));
    assert!(same.lock().saved.pending_selection.is_empty());
    assert_eq!(raft.get("/file/app-meshtastic").await.status(), StatusCode::OK);
    drop(same);
    std::fs::write(root.join("apps/Meshtastic-2.8.5.apk"), b"fictional replacement").unwrap();
    let changed = reopen_settings(&raft, &root.join("share"));
    changed.prepare();
    assert!(changed.lock().saved.pending_selection.contains("app-meshtastic"));
    assert_eq!(raft.get("/file/app-meshtastic").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::OK);
}

#[tokio::test]
async fn phones_get_the_apps_for_radios() {
    let raft = raft(1);
    let apk = |r: &Response, file: &str| {
        assert_eq!(r.status(), StatusCode::OK);
        assert_eq!(r.headers()[header::CONTENT_TYPE], "application/vnd.android.package-archive");
        assert_eq!(r.headers()[header::CONTENT_DISPOSITION], format!("attachment; filename*=UTF-8''{file}"));
    };
    // Guests get nothing that the owner hasn't ticked.
    for path in ["/en/apps", "/file/app-meshtastic", "/en/doc/app-meshtastic"] {
        assert_eq!(raft.get(path).await.status(), StatusCode::NOT_FOUND, "{path}");
    }
    assert!(!raft.page("/en/").await.contains("/en/apps"));

    // The owner has them right away, and so does everyone on the private Wi-Fi.
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let page = text(raft.see("/radios/phone", &cookie).await).await;
    let parts =
        ["/file/app-meshtastic", "/file/app-meshcore", "http://liferaft/apps", "Version 2.8.5", "by Liam Cottle"];
    for part in parts {
        assert!(page.contains(part), "{part}");
    }
    apk(&raft.see("/file/app-meshcore", &cookie).await, "MeshCore-1.52.0.apk");
    assert!(text(raft.see("/library?q=meshtastic", &cookie).await).await.contains("href=\"/radios/phone\""));
    let plain = owner::way_in(Arc::clone(&raft.dashboard));
    let ask = async |path: &str| plain.clone().oneshot(Request::get(path).body(Body::empty()).unwrap()).await.unwrap();
    let page = text(ask("/apps").await).await;
    assert!(page.contains("/apps/app-meshtastic") && !page.contains("/radios") && !page.contains("/share"));
    apk(&ask("/apps/app-meshtastic").await, "Meshtastic-2.8.5.apk");
    assert_eq!(location(&ask("/apps/cert-en").await), "/apps", "only the apps");
    assert!(text(ask("/file/cert-en").await).await.contains("href=\"/go\""));

    let page = text(raft.see("/share", &cookie).await).await;
    assert!(page.contains("Phone apps for radios") && page.contains("not whether others may pass it on"));
    let app = curated_key(&raft);
    assert!(page.contains(&format!("name=\"item\" value=\"{app}\"")));
    let fields = [("key", key.as_str()), ("rev", value(&page, "rev")), ("item", app.as_str())];
    assert_eq!(location(&raft.send("/share", &cookie, &fields).await), "/share?done=shared");
    for (lang, connect) in [("en", "Connect your radio"), ("es", "Conecte su radio")] {
        assert!(raft.page(&format!("/{lang}/")).await.contains(&format!("/{lang}/apps")));
        let page = raft.page(&format!("/{lang}/apps")).await;
        assert!(page.contains(connect) && page.contains("Meshtastic LLC") && page.contains("iOS 17.5"));
        assert!(page.contains(&format!("192.168.50.1/{lang}/apps")) && page.contains("/tag/v2.8.5"));
        assert!(page.contains("/terms/gpl-3.0.txt") && !page.contains("Liam Cottle"), "only what is shared");
        let found = raft.page(&format!("/{lang}/search?q=meshtastik")).await;
        assert!(found.contains(&format!("/{lang}/apps#meshtastic")), "{found}");
    }
    apk(&raft.get("/file/app-meshtastic").await, "Meshtastic-2.8.5.apk");
    assert_eq!(raft.get("/file/app-meshcore").await.status(), StatusCode::NOT_FOUND);
    assert!(raft.page("/terms/gpl-3.0.txt").await.contains("GNU GENERAL PUBLIC LICENSE"));
}

#[tokio::test]
async fn notices_reach_guests_in_their_language() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let mut fields = vec![
        ("key", key.as_str()),
        ("message_en", "The shelter is <b>open</b>."),
        ("message_es", ""),
        ("area_en", "Willowbrook"),
        ("source", "Oakdale Alerts"),
        ("age_minutes", "15"),
        ("hours", "3"),
        ("urgent", "1"),
    ];
    let page = text(raft.send("/notices", &cookie, &fields).await).await;
    assert!(page.contains("both languages") && page.contains("The shelter is"), "what was typed must not be lost");
    fields[2].1 = "El refugio está abierto.";
    assert_eq!(location(&raft.send("/notices", &cookie, &fields).await), "/notices?done=posted");
    let en = raft.page("/en/").await;
    assert!(
        en.contains("The shelter is &lt;b&gt;open")
            && en.contains("Willowbrook")
            && en.contains("has not been checked")
    );
    let es = raft.page("/es/").await;
    assert!(es.contains("El refugio está abierto."));
    // Spanish times end in "p. m.", so the sentence must not add a second full stop.
    assert!(es.contains("\u{a0}m. Se muestra hasta el ") && !es.contains(".."), "{es}");

    let now = jiff::Timestamp::now().as_millisecond().to_string();
    assert_eq!(location(&raft.send("/clock", &cookie, &[("key", &key), ("phone", "1000")]).await), "/?problem=clock");
    assert_eq!(location(&raft.send("/clock", &cookie, &[("key", &key), ("phone", &now)]).await), "/?done=clock");
    assert!(!raft.page("/en/").await.contains("has not been checked"));

    let page = text(raft.see("/notices", &cookie).await).await;
    let id = page.split("name=\"id\" value=\"").nth(1).unwrap().split('"').next().unwrap().to_string();
    assert_eq!(
        location(&raft.send("/notices/remove", &cookie, &[("key", &key), ("id", &id)]).await),
        "/notices?done=removed"
    );
    assert!(!raft.page("/en/").await.contains("The shelter is"));
}

#[tokio::test]
async fn a_ready_made_notice_fills_in_both_languages() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let see = async |path: &str| text(raft.see(path, &cookie).await).await;
    let empty = see("/notices").await;
    assert!(empty.contains("<option value=\"water-here\">Drinking water here</option>"));
    assert!(empty.contains("<option value=\"leave\">Leave the area</option>"));

    let page = see("/notices?ready=water-here&day=4&from=14:00&until=18:30").await;
    let en = "Free drinking water here on Thursday from 2 PM to 6:30 PM. Bring clean containers with lids.";
    let es = "Agua potable gratis aquí el jueves de las 2 p. m. a las 6:30 p. m. Traiga recipientes limpios con tapa.";
    assert!(page.contains(en) && page.contains(es), "{page}");
    // What was picked is still there, to change one thing and try again.
    assert!(page.contains("value=\"water-here\" selected") && page.contains("name=\"from\" value=\"14:00\""));
    assert!(page.contains("value=\"4\" selected>Thursday"));
    assert!(!page.contains("The advice in it comes from"));
    // Nobody has checked the clock, so Thursday may be up to a week away.
    assert!(page.contains("<option value=\"168\" selected>"));

    let gas = see("/notices?ready=gas&day=&from=&until=").await;
    assert!(gas.contains("It smells of gas here.") && gas.contains("value=\"1\" checked>Urgent"));
    assert!(words(&gas).contains("Town emergency guide, page 45"), "{}", words(&gas));
    assert!(gas.contains("href=\"/file/guide-en#page=45\""));
    for odd in ["ready=nothing", "ready=water-here&day=9&from=25:00&until=soon", "day=every&from=14:00"] {
        assert_eq!(raft.see(&format!("/notices?{odd}"), &cookie).await.status(), StatusCode::OK, "{odd}");
    }
    for ready in &SITE.content.notices {
        let page = see(&format!("/notices?ready={}&day=every", ready.id)).await;
        assert!(page.contains(&format!("value=\"{}\" selected", ready.id)), "{}: {page}", ready.id);
        assert_eq!(page.contains("The advice in it comes from"), !ready.sources.is_empty(), "{}", ready.id);
    }

    let fields = [
        ("key", key.as_str()),
        ("message_en", en),
        ("message_es", es),
        ("area_en", "Library, 12 Market St"),
        ("source", "Seen by me"),
        ("age_minutes", "0"),
        ("hours", "12"),
    ];
    assert_eq!(location(&raft.send("/notices", &cookie, &fields).await), "/notices?done=posted");
    assert!(raft.page("/en/").await.contains(en) && raft.page("/es/").await.contains(es));
}

#[tokio::test]
async fn a_new_password_signs_everyone_out() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let new = "a much better password";
    let send = |current: &'static str, new: &'static str, again: &'static str| {
        let (raft, cookie, key) = (&raft, &cookie, &key);
        async move {
            raft.send(
                "/settings/password",
                cookie,
                &[("key", key), ("current", current), ("new", new), ("again", again)],
            )
            .await
        }
    };
    assert_eq!(location(&send(PASSWORD, new, "different").await), "/settings?problem=again");
    let wrong = text(send("not it, not it, not it", new, new).await).await;
    assert!(words(&wrong).contains("That password isn't right."));
    assert!(text(send(PASSWORD, "short", "short").await).await.contains("at least 15"));
    assert_eq!(location(&send(PASSWORD, new, new).await), "/signin?done=password");
    assert_eq!(location(&raft.see("/", &cookie).await), "/signin");
    assert!(raft.sign_in(PASSWORD).await.is_none());
    assert!(raft.sign_in(new).await.is_some());
}

#[tokio::test]
async fn settings_are_kept() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let k = ("key", key.as_str());
    let before = raft.device_file();
    for bad in ["short", "elevenchars", " space in front", "contraseña con eñe"] {
        assert_eq!(
            location(&raft.send("/settings/wifi", &cookie, &[k, ("wifi", bad)]).await),
            "/settings?problem=wifi"
        );
    }
    assert_eq!(raft.device_file(), before);
    let r = raft.send("/settings/wifi", &cookie, &[k, ("wifi", "a new private password")]).await;
    assert!(text(r).await.contains("The Wi-Fi password changes now"));
    raft.a_moment_later();
    assert_ne!(raft.device_file(), before);
    assert!(!raft.device_file().contains("a new private password"), "only the key made from it is kept");

    let ticked = "name=\"welcome\" value=\"1\" checked";
    assert!(text(raft.see("/settings", &cookie).await).await.contains(ticked));
    assert_eq!(location(&raft.send("/settings/welcome", &cookie, &[k]).await), "/settings?done=saved");
    assert!(!text(raft.see("/settings", &cookie).await).await.contains(ticked));
    assert_eq!(
        location(&raft.send("/settings/welcome", &cookie, &[k, ("welcome", "1")]).await),
        "/settings?done=saved"
    );
    // A refused password shows the same page, with the settings as they are.
    let fields = [k, ("current", PASSWORD), ("new", "short"), ("again", "short")];
    let page = text(raft.send("/settings/password", &cookie, &fields).await).await;
    assert!(page.contains("at least 15") && page.contains(ticked) && page.contains("New password for Life Raft"));
}

#[tokio::test]
async fn the_hub_page_takes_care_of_the_device() {
    let raft = raft(2);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let k = ("key", key.as_str());
    let hub = words(&text(raft.see("/hub", &cookie).await).await);
    for said in ["Saving power", "Restart or switch off", "Save a backup", "It is closed.", "Two, so private and guest"]
    {
        assert!(hub.contains(said), "{said}: {hub}");
    }
    assert_eq!(location(&raft.send("/hub/saver", &cookie, &[k, ("saver", "on")]).await), "/hub?done=saver");
    assert!(raft.status().saving);
    assert!(text(raft.see("/hub?done=saver", &cookie).await).await.contains("The hub is saving power now"));

    assert_eq!(location(&raft.send("/hub/power", &cookie, &[k, ("to", "off")]).await), "/hub?problem=yes");
    let bye = text(raft.send("/hub/power", &cookie, &[k, ("to", "off"), ("sure", "1")]).await).await;
    assert!(bye.contains("The hub is switching off"));

    let public = format!("ssh-ed25519 {} me", "A".repeat(68));
    assert_eq!(location(&raft.send("/hub/door", &cookie, &[k, ("public", "hello")]).await), "/hub?problem=key");
    let r = raft.send("/hub/door", &cookie, &[k, ("public", &public)]).await;
    assert_eq!(location(&r), "/hub?done=door-open");
    assert!(raft.status().maintenance);
    assert_eq!(location(&raft.send("/hub/door", &cookie, &[k]).await), "/hub?done=door-closed");
    assert!(!raft.status().maintenance);

    // The preview can't take updates. The file is thrown away either way.
    let incoming = raft.dir.path().join("state/incoming.update");
    assert_eq!(location(&raft.upload("/hub/update", &cookie, &[k], b"junk").await), "/hub?problem=no-updates");
    assert!(!incoming.exists());
    let r = raft.upload("/hub/update", &cookie, &[("key", "guessed")], b"junk").await;
    assert_eq!((location(&r), incoming.exists()), ("/hub?problem=form", false));
    assert_eq!(location(&raft.upload("/hub/update", "", &[k], b"junk").await), "/signin");
}

#[tokio::test]
async fn an_update_says_what_it_brings() {
    use liferaft_core::update::{Layers, make};
    let signer = ed25519_dalek::SigningKey::from_bytes(&[7; 32]);
    let public = signer.verifying_key();
    let raft = raft_that(
        1,
        |dir| crate::radio::pretend::Pretend::nothing(&dir.join("radio")),
        |device| {
            let incoming = device.with_file_name("state").join("incoming.update");
            let layers = Some(Layers::new(device, "card-1", None));
            Setup { layers, signer: Some(public), incoming, ..Setup::without_updates(device) }
        },
    );
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let version = env!("CARGO_PKG_VERSION");
    let hub = words(&text(raft.see("/hub", &cookie).await).await);
    let first = crate::web::changes(version)[0].clone();
    assert!(hub.contains(&format!("What is new in {version}{first}")), "{hub}");

    let mut file = Vec::new();
    make(b"a layer", "9.9.9", "card-1", "Better maps.\nTwo <points>.", &signer, &mut file).unwrap();
    let r = raft.upload("/hub/update", &cookie, &[("key", &key)], &file).await;
    assert_eq!(location(&r), "/hub?done=update");
    let page = text(raft.see("/hub", &cookie).await).await;
    assert!(words(&page).contains("Version 9.9.9 will activate on the next restart."), "{page}");
    // The installer reads the same, and the key for its next form.
    let status = async || {
        let said = text(raft.see("/hub/status", &cookie).await).await;
        serde_json::from_str::<serde_json::Value>(&said).unwrap()
    };
    let said = status().await;
    assert_eq!((&said["format"], &said["product"]), (&1.into(), &"life-raft-pi".into()));
    assert_eq!((&said["version"], &said["key"]), (&version.into(), &key.as_str().into()));
    assert_eq!((&said["updates"]["waiting"], &said["updates"]["running"]), (&"9.9.9".into(), &serde_json::Value::Null));
    assert_eq!((&said["password_again"], &said["there"]), (&false.into(), &true.into()));
    assert!(said["checks"].as_array().unwrap().iter().all(|c| c["what"].is_string() && c["level"].is_string()));
    assert_eq!(location(&raft.see("/hub/status", "").await), "/signin?to=%2Fhub%2Fstatus");
    // The first installers look for these words, so they stay.
    let template = include_str!("../../../web/templates/owner/hub.html");
    for part in ["Running update <b>", "health trial in progress", "<b>Automatic rollback:</b>", "<dl class=\"facts\">"]
    {
        assert!(template.contains(part), "{part}");
    }
    assert!(
        page.contains(
            "<h3>What 9.9.9 brings</h3><ul class=\"points\"><li>Better maps.</li><li>Two &lt;points&gt;.</li></ul>"
        ),
        "{page}"
    );
}

#[tokio::test]
async fn the_hub_keeps_the_vault_sealed() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let sealed = |fill: u8| {
        let mut v = vec![0x03, 0xd9, 0xa2, 0x9a, 0x67, 0xfb, 0x4b, 0xb5];
        v.resize(3_000_000, fill);
        v
    };
    let send = async |key: &str, based_on: &str, body: Vec<u8>| {
        let request = Request::post("/vault/file")
            .header("host", "raft:8443")
            .header("origin", "https://raft:8443")
            .header("cookie", &cookie)
            .header("x-key", key)
            .header("x-based-on", based_on);
        let r = raft.dashboard(request.body(Body::from(body)).unwrap()).await;
        let version = r.headers().get("x-version").map_or(String::new(), |v| v.to_str().unwrap().to_string());
        (r.status().as_u16(), version)
    };
    let page = raft.see("/vault", &cookie).await;
    assert!(page.headers()[header::CONTENT_SECURITY_POLICY].to_str().unwrap().contains("'wasm-unsafe-eval'"));
    assert!(text(page).await.contains("Start a new vault"));
    assert_eq!(raft.see("/vault/file", &cookie).await.status(), StatusCode::NOT_FOUND);
    assert!(closed(&raft.see("/vault/file", "").await));

    assert_eq!(send(&key, "", b"name,password\nbank,hunter2".to_vec()).await.0, 415, "nothing readable is kept");
    assert_eq!(send("guessed", "", sealed(1)).await.0, 403);
    let (status, first) = send(&key, "", sealed(1)).await;
    assert_eq!((status, first.len()), (200, 64));
    assert_eq!(send(&key, "", sealed(2)).await.0, 409, "somebody else was faster");
    let (status, second) = send(&key, &first, sealed(2)).await;
    assert!(status == 200 && second != first);
    let r = raft.see("/vault/file", &cookie).await;
    assert_eq!(r.headers()["x-version"], second.as_str());
    assert_eq!(r.into_body().collect().await.unwrap().to_bytes(), sealed(2));
    assert!(text(raft.see("/vault", &cookie).await).await.contains("Unlock"));
    assert_eq!(send(&key, &second, vec![3; liferaft_core::vault::LARGEST + 1]).await.0, 413);
}

/// The hub keeps the household's notebook without being able to read it.
const DESK_SETTING: &str = "/hub/modules/incident";

async fn enable_incident(raft: &Raft, cookie: &str, key: &str) {
    let fields = [("key", key), ("incident_revision", "0"), ("enabled", "on")];
    assert_eq!(location(&raft.send(DESK_SETTING, cookie, &fields).await), "/hub#modules");
}

#[tokio::test]
async fn incident_is_optional_and_only_the_owner_can_change_it() {
    use crate::hub::incident_module::Gate;
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let state = raft.dir.path().join("state");
    let notebook = state.join("incident.lrf");
    let original = b"unreadable fixture";
    std::fs::write(&notebook, original).unwrap();
    let form = [("key", key.as_str()), ("incident_revision", "0"), ("enabled", "on")];
    assert!(closed(&raft.send(DESK_SETTING, "", &form).await));
    let wrong = [("key", ""), ("incident_revision", "0"), ("enabled", "on")];
    assert_eq!(raft.send(DESK_SETTING, &cookie, &wrong).await.status(), StatusCode::FORBIDDEN);
    assert!(!state.join("incident-module.json").exists());
    let settings = text(raft.see("/hub", &cookie).await).await;
    assert!(settings.contains("Turn on Incident Desk") && settings.contains("name=\"incident_revision\" value=\"0\""));
    for path in ["/", "/checklists", "/checklists/power-outage", "/supplies", "/mode"] {
        let page = text(raft.see(path, &cookie).await).await;
        assert!(!page.contains("href=\"/incident") && !page.contains("Do it together"), "{path}");
        assert!(page.contains("class=\"dock-tab\" href=\"/checklists\"") && page.contains("<span>Guides</span>"));
    }
    assert_eq!(location(&raft.see("/incident", &cookie).await), "/hub#modules");
    for path in ["/incident/group", "/incident/notebook"] {
        assert!(closed(&raft.see(path, "").await));
        assert_ne!(raft.get(path).await.status(), StatusCode::OK);
        let r = raft.see(path, &cookie).await;
        assert_eq!(r.status(), StatusCode::FORBIDDEN);
        assert_eq!(r.headers()[header::CACHE_CONTROL], "no-store");
    }
    let request = Request::post("/incident/notebook")
        .header("host", "raft:8443")
        .header("origin", "https://raft:8443")
        .header("cookie", &cookie)
        .header("x-key", &key)
        .body(Body::from("fixture"))
        .unwrap();
    assert_eq!(raft.dashboard(request).await.status(), StatusCode::FORBIDDEN);
    enable_incident(&raft, &cookie, &key).await;
    let guides = text(raft.see("/checklists", &cookie).await).await;
    assert!(guides.contains("href=\"/incident#lists\"") && guides.contains("<span>Guides</span>"));
    assert_eq!(reopen_settings(&raft, &raft.dir.path().join("share")).incident.active(), Some(1));
    let off = [("key", key.as_str()), ("incident_revision", "1"), ("enabled", "off")];
    assert_eq!(location(&raft.send(DESK_SETTING, &cookie, &off).await), "/hub#modules");
    assert_eq!(raft.send(DESK_SETTING, &cookie, &form).await.status(), StatusCode::CONFLICT);
    assert_eq!(Gate::open(&state).active(), None);
    assert_eq!(std::fs::read(&notebook).unwrap().as_slice(), original);
    let on = [("key", key.as_str()), ("incident_revision", "2"), ("enabled", "on")];
    assert_eq!(location(&raft.send(DESK_SETTING, &cookie, &on).await), "/hub#modules");
    assert_eq!(raft.hub.incident.during(1, || true), None);
    assert_eq!(raft.hub.incident.active(), Some(3));
    assert_eq!(std::fs::read(notebook).unwrap().as_slice(), original);
}

#[tokio::test]
async fn incident_never_recovers_permission_from_the_previous_copy() {
    use crate::hub::incident_module::Gate;
    let raft = raft(1);
    let state = raft.dir.path().join("state");
    let path = state.join("incident-module.json");
    let gate = &raft.hub.incident;
    assert!(gate.change(0, true).is_ok());
    assert!(gate.change(1, false).is_ok());
    assert!(state.join(".incident-module.json.before").exists());
    let restored = reopen_settings(&raft, &raft.dir.path().join("share"));
    assert_eq!(restored.incident.view(), (false, Some("2".into())));
    for bad in [vec![0; 513], br#"{"enabled":true,"revision":1}"#.to_vec()] {
        std::fs::write(&path, bad).unwrap();
        assert_eq!(Gate::open(&state).view(), (false, None));
        assert!(gate.change(2, true).is_err());
    }
    std::fs::remove_file(&path).unwrap();
    assert_eq!(Gate::open(&state).view(), (false, None));
    assert!(Gate::open(&state).change(0, true).is_err());
    let empty = state.join("fixture");
    std::fs::create_dir(&empty).unwrap();
    std::fs::write(empty.join(".incident-module.json.before"), b"history").unwrap();
    assert!(Gate::open(&empty).change(0, true).is_err());
    std::fs::remove_file(empty.join(".incident-module.json.before")).unwrap();
    std::fs::create_dir(empty.join(".incident-module.json.new")).unwrap();
    let fresh = Gate::open(&empty);
    assert!(fresh.change(0, true).is_err());
    assert_eq!(fresh.view(), (false, None));
}

#[tokio::test]
async fn incident_failed_disable_invalidates_the_older_grant_across_restart() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    enable_incident(&raft, &cookie, &key).await;
    let state = raft.dir.path().join("state");
    let permission = state.join("incident-module.json");
    let before = std::fs::read(&permission).unwrap();
    // A nonempty directory blocks updating the permission after the fence
    // advances. Unlike a pending draft it does not itself block current().
    let obstacle = state.join(".incident-module.json.before");
    std::fs::create_dir(&obstacle).unwrap();
    std::fs::write(obstacle.join("fixture"), b"occupied").unwrap();
    let fields = [("key", key.as_str()), ("incident_revision", "1"), ("enabled", "off")];
    let response = raft.send(DESK_SETTING, &cookie, &fields).await;
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert!(text(response).await.contains("may return to On after restart"));
    assert_eq!(raft.hub.incident.view(), (false, None));
    let page = text(raft.see("/hub", &cookie).await).await;
    assert!(page.contains("Closed for this session") && !page.contains("Turn on Incident Desk"));
    assert_eq!(std::fs::read(permission).unwrap(), before);
    let reopened = reopen_settings(&raft, &raft.dir.path().join("share"));
    assert_eq!(reopened.incident.view(), (false, None));
    assert!(reopened.incident.change(0, true).is_err());
}

#[tokio::test]
async fn the_incident_desk_keeps_only_what_is_sealed() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    enable_incident(&raft, &cookie, &key).await;
    let sealed = |fill: u8| {
        let mut v = b"LRF1".to_vec();
        v.resize(700, fill);
        v
    };
    let send = async |key: &str, based_on: &str, body: Vec<u8>| {
        let request = Request::post("/incident/notebook")
            .header("host", "raft:8443")
            .header("origin", "https://raft:8443")
            .header("cookie", &cookie)
            .header("x-key", key)
            .header("x-based-on", based_on);
        let r = raft.dashboard(request.body(Body::from(body)).unwrap()).await;
        let version = r.headers().get("x-version").map_or(String::new(), |v| v.to_str().unwrap().to_string());
        (r.status().as_u16(), version)
    };
    for path in ["/incident", "/incident/notebook"] {
        assert!(closed(&raft.see(path, "").await));
    }
    let page = text(raft.see("/incident", &cookie).await).await;
    assert!(page.contains("Incident Desk") && page.contains("If the hub or its card is broken"), "{page}");
    assert!(page.contains("data-rise=") && !page.contains("style=\""), "{page}");
    assert_eq!(raft.see("/incident/notebook", &cookie).await.status(), StatusCode::NOT_FOUND);

    assert_eq!(send(&key, "", b"{\"people\":[\"Somebody who needs help, and where they are\"]}".to_vec()).await.0, 415);
    assert_eq!(send("guessed", "", sealed(1)).await.0, 403);
    let (status, first) = send(&key, "", sealed(1)).await;
    assert_eq!((status, first.len()), (200, 64));
    assert_eq!(send(&key, "", sealed(2)).await.0, 409, "somebody else was faster");
    let (status, second) = send(&key, &first, sealed(2)).await;
    assert!(status == 200 && second != first);
    assert_eq!(send(&key, &second, vec![3; liferaft_core::notebook::LARGEST + 1]).await.0, 413);
    let r = raft.see("/incident/notebook", &cookie).await;
    assert_eq!(r.headers()["x-version"], second.as_str());
    assert_eq!(r.headers()[header::CACHE_CONTROL], "no-store");
    assert_eq!(r.into_body().collect().await.unwrap().to_bytes(), sealed(2));

    // An open page asks whether anything is new.
    let ask = async |have: &str| {
        let request = Request::get("/incident/notebook")
            .header("host", "raft:8443")
            .header("cookie", &cookie)
            .header("x-have", have);
        raft.dashboard(request.body(Body::empty()).unwrap()).await.status()
    };
    assert_eq!(ask(&second).await, StatusCode::NO_CONTENT);
    assert_eq!(ask(&first).await, StatusCode::OK);

    // A damaged card is told about, and the copy before it is used.
    let file = raft.dir.path().join("state/incident.lrf");
    let mut bytes = std::fs::read(&file).unwrap();
    let off = [("key", key.as_str()), ("incident_revision", "1"), ("enabled", "off")];
    assert_eq!(location(&raft.send(DESK_SETTING, &cookie, &off).await), "/hub#modules");
    assert_eq!(send(&key, &second, sealed(3)).await.0, 403);
    assert_eq!(ask(&second).await, StatusCode::FORBIDDEN);
    assert_eq!(std::fs::read(&file).unwrap(), bytes);
    let on = [("key", key.as_str()), ("incident_revision", "2"), ("enabled", "on")];
    assert_eq!(location(&raft.send(DESK_SETTING, &cookie, &on).await), "/hub#modules");
    assert_eq!(ask(&second).await, StatusCode::NO_CONTENT);
    *bytes.last_mut().unwrap() ^= 1;
    std::fs::write(&file, bytes).unwrap();
    assert!(text(raft.see("/incident", &cookie).await).await.contains("The newest copy of this notebook was damaged"));
    let r = raft.see("/incident/notebook", &cookie).await;
    assert_eq!(r.into_body().collect().await.unwrap().to_bytes(), sealed(1));
}

/// The vault is what the owner would miss most, so nothing about it is silent.
#[tokio::test]
async fn a_damaged_vault_is_told_about() {
    let raft = raft(1);
    let (cookie, _) = raft.sign_in(PASSWORD).await.unwrap();
    let state = raft.dir.path().join("state");
    let vault = |fill: u8| {
        let mut v = vec![0x03, 0xd9, 0xa2, 0x9a, 0x67, 0xfb, 0x4b, 0xb5];
        v.resize(900, fill);
        v
    };
    let save = |fill: u8| keep::save(&state.join("vault.kdbx"), &vault(fill), true).unwrap();
    let damage = |name: &str| {
        let mut bytes = std::fs::read(state.join(name)).unwrap();
        *bytes.last_mut().unwrap() ^= 1;
        std::fs::write(state.join(name), bytes).unwrap();
    };
    let page = async || text(raft.see("/vault", &cookie).await).await;
    let file = async |path: &str| raft.see(path, &cookie).await.into_body().collect().await.unwrap().to_bytes();
    save(1);
    save(2);
    assert!(!page().await.contains("damaged"));
    raft.hub.look_at_the_library(true);
    assert!(!words(&text(raft.see("/", &cookie).await).await).contains("your vault"));

    damage("vault.kdbx");
    raft.hub.look_at_the_library(true);
    raft.hub.look_at_the_library(true);
    let now = words(&text(raft.see("/", &cookie).await).await);
    assert_eq!(now.matches("newest copy of your vault was damaged").count(), 1, "{now}");
    let older = page().await;
    assert!(older.contains("from before your last change") && older.contains("Unlock"));
    assert_eq!(file("/vault/file").await, vault(1));

    damage(".vault.kdbx.before");
    // It stays told when the hub looks again and doesn't find either of them.
    for _ in 0..2 {
        let gone = page().await;
        assert!(gone.contains("There was a vault on this card.") && gone.contains("Start a new vault"));
    }
    let left = file("/vault/damaged").await;
    assert!(left.len() == 900 && left[..899] == vault(2)[..899], "the newer copy, without the hub's own line");
    assert_eq!(raft.see("/vault/file", &cookie).await.status(), StatusCode::NOT_FOUND);
    save(3);
    assert!(page().await.contains("Unlock") && !page().await.contains("damaged"));
}


fn reopen_settings(raft: &Raft, share: &Path) -> Hub {
    let at = |name: &str| raft.dir.path().join(name);
    let folders = Folders {
        documents: at("docs"), books: None, archives: None,
        maps: Some(at("maps")), apps: Some(at("apps")), own: Some(at("own")),
    };
    let places = Places { state: at("state"), share: share.into(), text: at("text"), extras: Extras::default() };
    let store = Store::new(share, shelf::Place::Link);
    let first = FirstOwner { owner: Some(PROOF.clone()), selection: Some(["cert-en".into()].into()) };
    Hub::open(Texts::by(&at("share"), town).unwrap(), folders, places, store, raft.hub.line.clone(), first)
}

fn settings_unreadable(raft: &Raft) -> (Vec<u8>, Vec<u8>) {
    let at = |name: &str| raft.dir.path().join(name);
    let original = std::fs::read(at("state/hub.json")).unwrap();
    let before = std::fs::read(at("state/.hub.json.before")).unwrap();
    std::fs::rename(at("state/hub.json"), at("state/held")).unwrap();
    std::fs::rename(at("state/.hub.json.before"), at("state/held-before")).unwrap();
    // ELOOP, not a missing file or confirmed damaged JSON. Portable under
    // hosted Linux, including root; mode bits alone would not establish this.
    std::os::unix::fs::symlink(at("state/hub.json"), at("state/hub.json")).unwrap();
    (original, before)
}

fn restore_readable_settings(raft: &Raft) {
    let at = |name: &str| raft.dir.path().join(name);
    std::fs::remove_file(at("state/hub.json")).unwrap();
    std::fs::rename(at("state/held"), at("state/hub.json")).unwrap();
    std::fs::rename(at("state/held-before"), at("state/.hub.json.before")).unwrap();
}

fn settings_router(raft: &Raft, hub: Arc<Hub>) -> Router {
    let old = &raft.dashboard;
    owner::router(Arc::new(Owner {
        hub, hosts: old.hosts.clone(), guest_link: old.guest_link.clone(), preview: old.preview.clone(),
        certificates: old.certificates.clone(), radios: old.radios.clone(), radio_copies: old.radio_copies.clone(),
        link: old.link.clone(),
    })).layer(axum::Extension(Peer("192.168.51.20".parse().unwrap())))
}

#[tokio::test]
async fn hub_settings_read_error_is_not_a_first_day() {
    let raft = raft(1);
    let at = |name: &str| raft.dir.path().join(name);
    raft.hub.publish(Default::default()).unwrap();
    raft.hub.publish(["water-en".into()].into()).unwrap();
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let fields = [
        ("key", key.as_str()), ("message_en", "Fixture notice before read error"),
        ("message_es", "Aviso de prueba"), ("area_en", "Fixture area"),
        ("source", "Fixture source"), ("age_minutes", "0"), ("hours", "3"),
    ];
    assert_eq!(location(&raft.send("/notices", &cookie, &fields).await), "/notices?done=posted");
    assert!(raft.page("/en/").await.contains("Fixture notice before read error"));
    let current = std::fs::read_link(at("share/current")).unwrap();
    let previous = std::fs::read_link(at("share/previous-safe")).unwrap();
    let posted = std::fs::read(at("share/notices.json")).unwrap();
    let (original, before) = settings_unreadable(&raft);
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::OK);
    let hub = Arc::new(reopen_settings(&raft, &at("share")));
    hub.prepare();
    assert!(std::fs::symlink_metadata(at("state/hub.json")).unwrap().file_type().is_symlink());
    assert!(std::fs::read(at("state/held")).unwrap() == original);
    assert!(std::fs::read(at("state/held-before")).unwrap() == before);
    assert!(!at("state/.hub.json.before").exists());
    assert!(at("share/hub-state-unreadable").exists());
    assert_eq!(std::fs::read_link(at("share/current")).unwrap(), current);
    assert_eq!(std::fs::read_link(at("share/previous-safe")).unwrap(), previous);
    assert!(std::fs::read(at("share/notices.json")).unwrap() == posted);
    assert!(hub.lock().saved.owner.is_none());
    assert!(hub.lock().saved.selection.is_empty());
    assert!(hub.save(&hub.lock()).is_err());
    assert!(hub.publish(["cert-en".into()].into()).is_err());
    assert!(hub.pack().is_none());
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    assert!(!raft.page("/en/").await.contains("Fixture notice before read error"));
    let router = settings_router(&raft, hub);
    let page = router.clone().oneshot(Request::get("/signin").header("host", "raft:8443").body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(page.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert!(text(page).await.contains("restart"));
    let sign_in = || Request::post("/signin").header("host", "raft:8443")
        .header("origin", "https://raft:8443").header("content-type", "application/x-www-form-urlencoded")
        .body(Body::from(format!("password={}", crate::web::encode(PASSWORD)))).unwrap();
    let response = router.oneshot(sign_in()).await.unwrap();
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert!(!response.headers().contains_key(header::SET_COOKIE));

    restore_readable_settings(&raft);
    let hub = Arc::new(reopen_settings(&raft, &at("share")));
    assert!(at("share/hub-state-unreadable").exists(), "keep restriction until preparation");
    assert!(hub.lock().saved.owner.is_some());
    assert_eq!(hub.lock().saved.selection, ["water-en".into()].into());
    std::fs::rename(at("share/shelves"), at("share/held-shelves")).unwrap();
    std::fs::write(at("share/shelves"), "not a directory").unwrap();
    hub.prepare();
    assert!(at("share/hub-state-unreadable").exists(), "preparation failure must retain restriction");
    std::fs::remove_file(at("share/shelves")).unwrap();
    std::fs::rename(at("share/held-shelves"), at("share/shelves")).unwrap();
    hub.prepare();
    assert!(!at("share/hub-state-unreadable").exists());
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::OK);
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    assert!(raft.page("/en/").await.contains("Fixture notice before read error"));
    let response = settings_router(&raft, hub).oneshot(sign_in()).await.unwrap();
    assert!(response.headers().contains_key(header::SET_COOKIE));
}

async fn shelf_deselection_cold_guest_status(raft: &Raft, path: &str) -> StatusCode {
    cold_guest_response(raft, path).await.status()
}

async fn cold_guest_response(raft: &Raft, path: &str) -> Response {
    let share = raft.dir.path().join("share");
    let guest = Guest::new(Texts::by(&share, town).unwrap(), share, "192.168.50.1".into());
    let side = Side { names: vec!["192.168.50.1".into(), SHORT_NAME.into()], home: "http://192.168.50.1/".into(), books: None };
    guest::router(Arc::new(guest), Arc::new(side)).oneshot(Request::get(path)
        .header("host", "192.168.50.1").body(Body::empty()).unwrap()).await.unwrap()
}

#[tokio::test]
async fn shelf_deselection_guest_missing_current_does_not_serve_unshared_file() {
    let raft = raft(1);
    let root = raft.dir.path().join("share");
    raft.hub.publish(["cert-en", "water-en"].map(String::from).into()).unwrap();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::OK);
    raft.hub.publish(["water-en".to_string()].into()).unwrap();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::OK);
    std::fs::rename(root.join("current"), root.join("held-current")).unwrap();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(shelf_deselection_cold_guest_status(&raft, "/file/cert-en").await, StatusCode::NOT_FOUND);
    assert!(!raft.page("/en/search?q=muster").await.contains("muster plan"));
    assert_eq!(raft.get("/en/").await.status(), StatusCode::OK);
}

#[tokio::test]
async fn shelf_deselection_guest_corrupt_current_does_not_serve_unshared_file() {
    let raft = raft(1);
    let root = raft.dir.path().join("share");
    raft.hub.publish(["cert-en", "water-en"].map(String::from).into()).unwrap();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::OK);
    raft.hub.publish(["water-en".to_string()].into()).unwrap();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    std::fs::write(root.join("current/shelf.json"), "damaged").unwrap();
    assert_eq!(shelf_deselection_cold_guest_status(&raft, "/file/cert-en").await, StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    assert!(!raft.page("/en/search?q=muster").await.contains("muster plan"));
    assert_eq!(shelf_deselection_cold_guest_status(&raft, "/en/").await, StatusCode::OK);
}

#[tokio::test]
async fn shelf_deselection_guest_legacy_fallback_is_untrusted() {
    let raft = raft(1);
    let root = raft.dir.path().join("share");
    raft.hub.publish(["cert-en".to_string()].into()).unwrap();
    let old = shelf::Shelf::open(&root.join("current")).unwrap();
    let held = root.join("held-obsolete");
    std::fs::rename(&old.dir, &held).unwrap();
    raft.hub.publish(["water-en".to_string()].into()).unwrap();
    std::fs::rename(&held, &old.dir).unwrap();
    let legacy = root.join("previous");
    let _ = std::fs::remove_file(&legacy);
    std::os::unix::fs::symlink(Path::new("shelves").join(&old.manifest.rev), &legacy).unwrap();
    std::fs::remove_file(root.join("current")).unwrap();
    assert_eq!(shelf_deselection_cold_guest_status(&raft, "/file/cert-en").await, StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn shelf_deselection_guest_warmed_cache_never_follows_indirect_revision() {
    let raft = raft(1);
    let root = raft.dir.path().join("share");
    raft.hub.publish(["water-en".to_string()].into()).unwrap();
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::OK);
    let target = root.join(std::fs::read_link(root.join("current")).unwrap());
    let held = root.join("held-revision");
    std::fs::rename(&target, &held).unwrap();
    std::os::unix::fs::symlink(&held, &target).unwrap();
    assert_eq!(shelf_deselection_cold_guest_status(&raft, "/file/water-en").await, StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/en/").await.status(), StatusCode::OK);
}

#[tokio::test]
async fn shelf_deselection_guest_warmed_cache_never_follows_indirect_manifest() {
    let raft = raft(1);
    let root = raft.dir.path().join("share");
    raft.hub.publish(["water-en".to_string()].into()).unwrap();
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::OK);
    let manifest = root.join("current/shelf.json");
    let held = root.join("held-manifest");
    std::fs::rename(&manifest, &held).unwrap();
    std::os::unix::fs::symlink(&held, &manifest).unwrap();
    assert_eq!(shelf_deselection_cold_guest_status(&raft, "/file/water-en").await, StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn shelf_deselection_guest_warmed_corrupt_current_uses_only_safe_previous() {
    let raft = raft(1);
    let root = raft.dir.path().join("share");
    raft.hub.publish(["cert-en".to_string()].into()).unwrap();
    raft.hub.publish(["cert-en", "water-en"].map(String::from).into()).unwrap();
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::OK);
    std::fs::write(root.join("current/shelf.json"), "damaged").unwrap();
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::OK);
    assert_eq!(shelf_deselection_cold_guest_status(&raft, "/file/water-en").await, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn hub_settings_read_error_marker_refuses_cached_previous() {
    let raft = raft(1);
    let at = |name: &str| raft.dir.path().join(name);
    raft.hub.publish(["cert-en".into()].into()).unwrap();
    raft.hub.publish(["cert-en".into(), "water-en".into()].into()).unwrap();
    std::fs::rename(at("share/current"), at("share/held-current")).unwrap();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::OK);
    std::fs::write(at("share/hub-state-unreadable"), "").unwrap();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/en/").await.status(), StatusCode::OK);
    assert!(shelf::Shelf::best(&at("share")).manifest.items.is_empty());
    std::fs::rename(at("share/held-current"), at("share/current")).unwrap();
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::NOT_FOUND);
    std::fs::remove_file(at("share/hub-state-unreadable")).unwrap();
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::OK);
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::OK);
}


#[tokio::test]
async fn hub_settings_read_error_marker_clear_does_not_revive_cached_previous() {
    let raft = raft(1);
    let at = |name: &str| raft.dir.path().join(name);
    raft.hub.publish(["cert-en".into()].into()).unwrap();
    raft.hub.publish(["cert-en".into(), "water-en".into()].into()).unwrap();
    let current = std::fs::read_link(at("share/current")).unwrap();
    let previous = std::fs::read_link(at("share/previous-safe")).unwrap();
    let manifest = at("share/current/shelf.json");
    let held = at("share/held-manifest");
    std::fs::rename(&manifest, &held).unwrap();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::OK, "normal fallback remains available");
    std::fs::write(at("share/hub-state-unreadable"), "").unwrap();
    std::fs::rename(&held, &manifest).unwrap();
    // No guest request occurred while restricted. Even so the earlier
    // fallback must not survive unchanged pointer names.
    std::fs::remove_file(at("share/hub-state-unreadable")).unwrap();
    assert_eq!(std::fs::read_link(at("share/current")).unwrap(), current);
    assert_eq!(std::fs::read_link(at("share/previous-safe")).unwrap(), previous);
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::OK);
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::OK);
}

#[tokio::test]
async fn hub_settings_read_error_marker_failure_does_not_enable_owner() {
    let raft = raft(1);
    let at = |name: &str| raft.dir.path().join(name);
    raft.hub.publish(["water-en".into()].into()).unwrap();
    let (original, before) = settings_unreadable(&raft);
    std::fs::write(at("blocked-share"), "not a directory").unwrap();
    let hub = Arc::new(reopen_settings(&raft, &at("blocked-share")));
    hub.prepare();
    assert!(std::fs::symlink_metadata(at("state/hub.json")).unwrap().file_type().is_symlink());
    assert!(std::fs::read(at("state/held")).unwrap() == original);
    assert!(std::fs::read(at("state/held-before")).unwrap() == before);
    assert!(hub.lock().saved.owner.is_none());
    assert!(hub.lock().notes.iter().any(|n| n.contains("restriction could not be recorded")));
    let response = settings_router(&raft, hub).oneshot(Request::get("/signin").header("host", "raft:8443")
        .body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
}

#[tokio::test]
async fn hub_confirmed_settings_damage_still_uses_first_day() {
    let raft = raft(1);
    let at = |name: &str| raft.dir.path().join(name);
    std::fs::write(at("state/hub.json"), "damaged").unwrap();
    std::fs::write(at("state/.hub.json.before"), "also damaged").unwrap();
    let hub = reopen_settings(&raft, &at("share"));
    assert!(hub.lock().saved.owner.is_some());
    assert!(!hub.lock().saved.selection.contains("cert-en"));
    hub.prepare();
    assert!(!at("share/hub-state-unreadable").exists());
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    hub.publish(["cert-en".to_string()].into()).unwrap();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::OK);
}

/// The first start of a card that was made with the settings of an old one.
#[tokio::test]
async fn guests_keep_what_they_could_read_before() {
    let raft = raft(1);
    let at = |name: &str| raft.dir.path().join(name);
    for folder in ["new/state", "new/share"] {
        std::fs::create_dir_all(at(folder)).unwrap();
    }
    let (maps, apps) = (Some(at("maps")), Some(at("apps")));
    let folders = Folders { documents: at("docs"), books: None, archives: None, maps, apps, own: None };
    let places = Places { state: at("new/state"), share: at("new/share"), text: at("text"), extras: Extras::default() };
    let line =
        Line::Here(Arc::new(Desk::new(Box::new(Pretend::with_radios(1)), Setup::without_updates(&at("new/device")))));
    let open = |first| {
        let store = Store::new(at("new/share"), shelf::Place::Link);
        let texts = Texts::by(&at("new/share"), town).unwrap();
        Hub::open(texts, folders.clone(), places.clone(), store, line.clone(), first)
    };
    let chosen = ["water-es", "cert-en", "food-en", "a-guide-that-is-gone"].map(String::from);
    let first = FirstOwner { owner: None, selection: Some(chosen.into()) };
    // A known guide is temporarily gone when the card starts.
    let food = std::fs::read(at("docs/food-en.pdf")).unwrap();
    std::fs::remove_file(at("docs/food-en.pdf")).unwrap();
    let hub = open(first);
    let shared: Vec<String> = hub.lock().saved.selection.iter().cloned().collect();
    assert_eq!(shared, ["cert-en", "map-ohio-region", "water-es"]);
    let pending: shelf::Selection = ["a-guide-that-is-gone".to_string(), "food-en".to_string()].into();
    assert_eq!(hub.lock().saved.pending_selection, pending);
    hub.prepare();
    drop(hub);
    let saved = keep::load_json::<crate::hub::Saved>(&at("new/state/hub.json")).unwrap().into_option().unwrap();
    assert_eq!(saved.pending_selection, pending);

    // The file returns, but the old sharing choice doesn't come back by itself.
    std::fs::write(at("docs/food-en.pdf"), food).unwrap();
    let hub = open(FirstOwner::default());
    hub.prepare();
    assert!(hub.library().catalog.get("food-en").is_some());
    assert!(!hub.lock().saved.selection.contains("food-en"));
    assert_eq!(hub.lock().saved.pending_selection, pending);
    assert!(Store::new(at("new/share"), shelf::Place::Link).current().unwrap().get("food-en").is_none());
    hub.publish(["food-en".to_string()].into()).unwrap();
    assert!(!hub.lock().saved.pending_selection.contains("food-en"));
    hub.publish(Default::default()).unwrap();
    assert!(!hub.lock().saved.pending_selection.contains("food-en"));
}

#[tokio::test]
async fn lost_live_choices_are_withdrawn_and_failed_publication_retries() {
    for blocked in ["share/.next", "state/.hub.json.new"] {
        let raft = raft(1);
        let root = raft.dir.path();
        let food = root.join("docs/food-en.pdf");
        let body = std::fs::read(&food).unwrap();
        // The previous shelf also contains the guide: falling back must not
        // restore a choice that is waiting for review.
        raft.hub.publish(["food-en".to_string()].into()).unwrap();
        raft.hub.publish(["food-en", "water-en"].map(String::from).into()).unwrap();
        assert_eq!(raft.get("/file/food-en").await.status(), StatusCode::OK);
        assert!(shelf::Shelf::open(&root.join("share/previous-safe")).unwrap().get("food-en").is_some());
        std::fs::remove_file(&food).unwrap();
        // Deterministic faults in either the state writer or shelf switch.
        std::fs::create_dir(root.join(blocked)).unwrap();
        assert!(raft.hub.change_own(|_| Ok(())).is_err());
        assert!(raft.hub.lock().saved.pending_selection.contains("food-en"));
        assert_eq!(raft.get("/file/food-en").await.status(), StatusCode::NOT_FOUND);
        assert!(shelf::Shelf::best(&root.join("share")).get("food-en").is_none());

        // A repeated rescan must recover even if the chosen file has returned.
        std::fs::remove_dir(root.join(blocked)).unwrap();
        std::fs::write(&food, body).unwrap();
        raft.hub.change_own(|_| Ok(())).unwrap();
        assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::OK);
        assert_eq!(raft.get("/file/food-en").await.status(), StatusCode::NOT_FOUND);
        let saved = keep::load_json::<crate::hub::Saved>(&root.join("state/hub.json"))
            .unwrap().into_option().unwrap();
        assert!(saved.pending_selection.contains("food-en"));
        raft.hub.publish(["food-en".to_string()].into()).unwrap();
        assert_eq!(raft.get("/file/food-en").await.status(), StatusCode::OK);
        assert!(!raft.hub.lock().saved.pending_selection.contains("food-en"));
    }
}

#[tokio::test]
async fn withdrawing_a_lost_current_shelf_does_not_restore_a_deselected_fallback() {
    let raft = raft(1);
    let root = raft.dir.path();
    raft.hub.publish(["water-en".to_string()].into()).unwrap();
    // Simulate an older release's stale previous shelf, deliberately kept outside
    // the build while the new owner selection is published.
    let old = shelf::Shelf::open(&root.join("share/current")).unwrap();
    let held = root.join("held-water-shelf");
    std::fs::rename(&old.dir, &held).unwrap();
    raft.hub.publish(["food-en".to_string()].into()).unwrap();
    std::fs::rename(&held, &old.dir).unwrap();
    let legacy = root.join("share/previous");
    let _ = std::fs::remove_file(&legacy);
    std::os::unix::fs::symlink(Path::new("shelves").join(&old.manifest.rev), &legacy).unwrap();
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/file/food-en").await.status(), StatusCode::OK);
    assert!(shelf::Shelf::open(&root.join("share/previous")).unwrap().get("water-en").is_some());
    std::fs::remove_file(root.join("docs/food-en.pdf")).unwrap();
    std::fs::create_dir(root.join("share/.next")).unwrap();
    assert!(raft.hub.change_own(|_| Ok(())).is_err());
    for address in ["/file/water-en", "/file/food-en"] {
        assert_eq!(raft.get(address).await.status(), StatusCode::NOT_FOUND);
    }
    std::fs::remove_dir(root.join("share/.next")).unwrap();
    raft.hub.change_own(|_| Ok(())).unwrap();
    assert!(shelf::Shelf::best(&root.join("share")).manifest.items.is_empty());
    assert!(raft.hub.lock().saved.pending_selection.contains("food-en"));
}

#[tokio::test]
async fn absent_backup_choices_wait_for_explicit_owner_review() {
    let raft = raft(1);
    let missing = "a-guide-that-is-gone";
    let mut parts = raft.hub.pack().unwrap();
    let mut legacy: serde_json::Value = serde_json::from_slice(&parts["hub.json"]).unwrap();
    // Old backups had no pending field. Unknown keys must survive restoration.
    legacy.as_object_mut().unwrap().remove("pending_selection");
    legacy["selection"] = serde_json::json!(["guide-en", missing]);
    let old: crate::hub::Saved = serde_json::from_value(legacy.clone()).unwrap();
    assert!(old.pending_selection.is_empty());
    parts.insert("hub.json".into(), serde_json::to_vec(&legacy).unwrap());
    raft.hub.unpack(parts).unwrap();
    assert_eq!(raft.hub.lock().saved.selection, ["guide-en".to_string()].into());
    assert_eq!(raft.hub.lock().saved.pending_selection, [missing.to_string()].into());

    // A different backup can carry a pending file that is available again.
    let mut parts = raft.hub.pack().unwrap();
    let mut saved: serde_json::Value = serde_json::from_slice(&parts["hub.json"]).unwrap();
    assert_eq!(saved["pending_selection"], serde_json::json!([missing]));
    saved["pending_selection"] = serde_json::json!([missing, "cert-en"]);
    parts.insert("hub.json".into(), serde_json::to_vec(&saved).unwrap());
    raft.hub.unpack(parts).unwrap();
    raft.hub.prepare();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    assert!(!raft.page("/en/search?q=muster").await.contains("muster plan"));
    assert!(!raft.page("/en/").await.contains("awaiting review"));
    assert!(!std::fs::read_to_string(raft.dir.path().join("share/notices.json")).unwrap().contains(missing));
    let (cookie, _) = raft.sign_in(PASSWORD).await.unwrap();
    let page = text(raft.see("/share", &cookie).await).await;
    assert!(page.contains("2 previous choices") && page.contains("Review before sharing"));
    assert!(!page.contains(missing), "the unavailable key is not a checkbox");
    assert_eq!(location(&raft.see("/share", "").await), "/signin?to=%2Fshare");

    // An unrelated successful change and a refused publication leave both choices.
    raft.hub.publish(["food-en".to_string()].into()).unwrap();
    assert!(raft.hub.publish([missing.to_string()].into()).is_err());
    assert_eq!(raft.hub.lock().saved.pending_selection, [missing.to_string(), "cert-en".to_string()].into());
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    // The recovered file returns to the guest shelf only when selected explicitly.
    raft.hub.publish(["cert-en".to_string()].into()).unwrap();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::OK);
    raft.hub.publish(Default::default()).unwrap();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    let persisted = keep::load_json::<crate::hub::Saved>(&raft.dir.path().join("state/hub.json"))
        .unwrap().into_option().unwrap();
    assert!(persisted.selection.is_empty());
    assert_eq!(persisted.pending_selection, [missing.to_string()].into());
}

#[tokio::test]
async fn a_backup_brings_everything_to_a_new_hub() {
    let old = raft(1);
    let (cookie, key) = old.sign_in(PASSWORD).await.unwrap();
    enable_incident(&old, &cookie, &key).await;
    let k = ("key", key.as_str());
    let shared = ["guide-en".to_string(), "food-en".to_string()];
    old.hub.publish(shared.clone().into()).unwrap();
    let mut vault = vec![0x03, 0xd9, 0xa2, 0x9a, 0x67, 0xfb, 0x4b, 0xb5];
    vault.resize(600, 7);
    liferaft_core::keep::save(&old.dir.path().join("state/vault.kdbx"), &vault, true).unwrap();
    let mut notebook = b"LRF1".to_vec();
    notebook.resize(300, 9);
    liferaft_core::keep::save(&old.dir.path().join("state/incident.lrf"), &notebook, true).unwrap();
    old.send("/supplies", &cookie, &[k, ("inventory_revision", "0"), ("name", "Water jugs"), ("kind", "water"), ("amount", "12")]).await;
    assert!(old.hub.inventory.change(0, crate::hub::supply_module::Source::External).is_ok());
    let wrong = old.send("/hub/backup", &cookie, &[k, ("password", "not my password at all")]).await;
    assert_eq!(location(&wrong), "/hub?problem=wrong");
    let r = old.send("/hub/backup", &cookie, &[k, ("password", PASSWORD)]).await;
    assert!(r.headers()[header::CONTENT_DISPOSITION].to_str().unwrap().contains(".backup\""));
    let file = r.into_body().collect().await.unwrap().to_bytes();

    // A new card starts with a code that has to be changed. A backup will do.
    let new = raft(1);
    let (code, proof) = Proof::one_time(jiff::Timestamp::now().as_second());
    new.hub.lock().saved.owner = Some(proof);
    new.hub.line.ask(Ask::PrivateWifi { key: Psk::from_password("the first day", Zone::Owner).unwrap(), wait: false });
    let (cookie, key) = new.sign_in(&code).await.unwrap();
    assert!(text(new.see("/settings", &cookie).await).await.contains("action=\"/hub/restore\""));
    let k = ("key", key.as_str());
    let before = new.device_file();
    for (password, file, problem) in [
        ("not my password at all", &file[..], "closed"),
        (PASSWORD, b"hello", "not-a-backup"),
        (PASSWORD, &file[..file.len() - 9], "closed"),
    ] {
        let r = new.upload("/hub/restore", &cookie, &[k, ("password", password)], file).await;
        assert_eq!(location(&r), format!("/hub?problem={problem}"));
    }
    assert_eq!(new.device_file(), before);
    let page = text(new.upload("/hub/restore", &cookie, &[k, ("password", PASSWORD)], &file).await).await;
    assert!(page.contains("Your backup is back"), "{page}");
    assert_eq!(new.hub.lock().saved.selection, shared.into());
    assert!(!new.hub.supplies().is_empty() && new.hub.supplies() == old.hub.supplies());
    let kept = |name: &str| std::fs::read(new.dir.path().join("state").join(name)).unwrap();
    assert!(kept("vault.kdbx").ends_with(&vault));
    assert!(kept("incident.lrf").ends_with(&notebook));
    assert_eq!(new.hub.inventory.manual(), Some(0));
    assert_eq!(new.hub.incident.active(), None);
    assert!(!new.dir.path().join("state/incident-module.json").exists());
    let print =
        |raft: &Raft| Certificates::open(&raft.dir.path().join("state"), crate::pi::now()).unwrap().fingerprint();
    assert_eq!(print(&new), print(&old), "phones that trust the old hub trust the new one");
    let device = |raft: &Raft| match raft.hub.line.ask(Ask::Keepsake) {
        Answer::Keepsake(kept) => kept,
        other => panic!("{other:?}"),
    };
    assert_eq!(device(&new), device(&old));
    assert!(new.sign_in(PASSWORD).await.is_some() && new.sign_in(&code).await.is_none());
    assert_eq!(location(&new.see("/", &cookie).await), "/signin", "everyone signs in again");
}

#[tokio::test]
async fn a_one_time_code_only_opens_the_password_page() {
    let raft = raft(1);
    let (code, proof) = Proof::one_time(jiff::Timestamp::now().as_second());
    raft.hub.lock().saved.owner = Some(proof);
    let (cookie, key) = raft.sign_in(&code).await.unwrap();
    for path in ["/", "/share", "/library", "/file/cert-en"] {
        assert_eq!(location(&raft.see(path, &cookie).await), "/settings", "{path}");
    }
    assert!(raft.sign_in(&code).await.is_some(), "somebody may close the browser too early");
    let new = "chosen after the code";
    let r = raft.send("/settings/password", &cookie, &[("key", &key), ("new", new), ("again", new)]).await;
    assert_eq!(location(&r), "/signin?done=password");
    assert!(raft.sign_in(new).await.is_some() && raft.sign_in(&code).await.is_none());
}

/// Connects the way a phone does, with real encryption.
#[tokio::test]
#[allow(deprecated)]
async fn the_dashboard_is_encrypted_and_the_plain_port_only_shows_the_way() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let raft = raft(1);
    let certificates = Arc::clone(raft.dashboard.certificates.as_ref().unwrap());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(crate::web::serve(listener, raft.owner.clone(), Some(certificates.server().unwrap())));

    let mut roots = rustls::RootCertStore::empty();
    roots.add(certificates.authority().into()).unwrap();
    let phone = rustls::ClientConfig::builder().with_root_certificates(roots).with_no_client_auth();
    let phone = tokio_rustls::TlsConnector::from(Arc::new(phone));
    let socket = tokio::net::TcpStream::connect(address).await.unwrap();
    let mut socket = phone.connect("192.168.51.1".try_into().unwrap(), socket).await.unwrap();
    let suite = socket.get_ref().1.negotiated_cipher_suite().unwrap().suite();
    assert_eq!(suite, rustls::CipherSuite::TLS13_CHACHA20_POLY1305_SHA256);
    socket.write_all(b"GET /signin HTTP/1.1\r\nHost: raft\r\nConnection: close\r\n\r\n").await.unwrap();
    let mut answer = String::new();
    socket.read_to_string(&mut answer).await.unwrap();
    assert!(answer.starts_with("HTTP/1.1 200") && answer.contains("Sign in"));

    // Without encryption nothing of the dashboard can be seen.
    let plain = owner::way_in(Arc::clone(&raft.dashboard));
    for path in ["/", "/settings", "/signin"] {
        let r = plain.clone().oneshot(Request::get(path).body(Body::empty()).unwrap()).await.unwrap();
        let page = text(r).await;
        assert!(page.contains("href=\"/go\"") && page.contains("https://raft/"), "{path}");
        assert!(!page.contains("type=\"password\""), "{path}");
    }
    let r = plain.oneshot(Request::get("/life-raft-hub.crt").body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(r.headers()[header::CONTENT_TYPE], "application/x-x509-ca-cert");
}

#[tokio::test]
async fn library_preparation_is_owner_only() {
    let raft = raft(2);
    let heading = "Prepare a file for offline use";
    assert!(closed(&raft.see("/library", "").await));
    let (cookie, _) = raft.sign_in(PASSWORD).await.unwrap();
    let shelf = raft.dir.path().join("share/current/shelf.json");
    let before = std::fs::read(&shelf).unwrap();
    for path in ["/library", "/library?q=muster"] {
        let response = raft.see(path, &cookie).await;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        let html = text(response).await;
        assert_eq!(html.matches(heading).count(), 1);
        let (_, rest) = html.split_once("<details>\n<summary><b>Prepare a file for offline use</b></summary>").unwrap();
        let (guide, after) = rest.split_once("</details>").unwrap();
        assert_eq!(guide.matches("<li>").count(), 5);
        for label in [
            "Choose the file.", "Check space.", "Check the copy.", "Add it privately.", "Share when ready.",
            "Without a checksum, the copy remains unverified.", "If resuming, use the identical file.",
            "href=\"/library/own\">Your own files", "href=\"/share\">What Guests See", "Save what guests see",
            "With internet off, open the file on guest Wi-Fi.",
        ] {
            assert!(guide.contains(label), "{label}");
        }
        assert!(!guide.contains("<form"));
        assert!(after.contains("Search titles and indexed text"));
        assert!(after.contains("Browse the file list for maps and ZIM archives."));
    }
    let own = text(raft.see("/library/own", &cookie).await).await;
    assert!(own.contains("There is room for") && own.contains("<label>File<input") && own.contains("<button>Add it"));
    let share = text(raft.see("/share", &cookie).await).await;
    assert!(share.contains("What Guests See") && share.contains("<button>Save what guests see"));
    for path in ["/en/", "/en/books", "/en/search?q=muster"] {
        let html = raft.page(path).await;
        assert!(!html.contains(heading) && !html.contains("/library/own") && !html.contains("/file/cert-en"));
    }
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(std::fs::read(shelf).unwrap(), before);
}

#[tokio::test]
async fn owner_library_distinguishes_title_search_from_indexed_pages_and_sharing() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let fields = [("key", key.as_str()), ("title", "Lantern notebook"), ("language", "en")];
    let epub = b"PK\x03\x04 ... META-INF/container.xml ... quartzwind";
    let added = raft.upload_named("/library/own", &cookie, &fields, ("lantern.epub", epub)).await;
    assert_eq!(location(&added), "/library/own?done=own-added");
    let owner = async |path: &str| {
        let response = raft.see(path, &cookie).await;
        assert_eq!(response.status(), StatusCode::OK);
        text(response).await
    };
    let file = "/file/own-lantern";
    let listing = owner("/library").await;
    assert!(listing.contains(file) && listing.contains("Lantern notebook"));
    assert_eq!(raft.see(file, &cookie).await.into_body().collect().await.unwrap().to_bytes().as_ref(), epub);
    assert_eq!(raft.get(file).await.status(), StatusCode::NOT_FOUND);
    let title = owner("/library?q=lantern").await;
    assert!(title.contains(file) && title.contains("owner private"));
    let missing = owner("/library?q=quartzwind").await;
    assert!(!missing.contains(file));
    assert!(!missing.contains("Search across your entire offline library"));
    assert!(missing.contains("Try a title word") && missing.contains("href=\"/library\">Browse all files"));
    assert!(title.contains("Title only"));
    let indexed = owner("/library?q=muster").await;
    assert!(indexed.contains("/file/cert-en#page=1") && indexed.contains("Page 1"));
    assert!(!indexed.contains("Title only"));
    assert!(!raft.page("/en/search?q=lantern").await.contains("Lantern notebook"));
    raft.share_also("own-lantern", &cookie, &key).await;
    let shared = owner("/library?q=lantern").await;
    assert!(shared.contains("Title only") && shared.contains("selected for guests"));
    assert!(!shared.contains("shared with guests"));
    assert!(shared.contains("Check the guest page to confirm access"));
    assert_eq!(raft.get(file).await.status(), StatusCode::OK);
    assert!(!owner("/library?q=quartzwind").await.contains(file));
}

#[tokio::test]
async fn the_owner_finds_private_documents() {
    let raft = raft(2);
    let (cookie, _) = raft.sign_in(PASSWORD).await.unwrap();
    let page = text(raft.see("/library?q=muster", &cookie).await).await;
    assert!(page.contains("/file/cert-en#page=1") && page.contains("private"));
    assert_eq!(raft.see("/file/cert-en", &cookie).await.status(), StatusCode::OK);
    for path in ["/", "/share", "/notices", "/library", "/settings"] {
        let r = raft.see(path, &cookie).await;
        assert_eq!(r.status(), StatusCode::OK, "{path}");
        assert!(r.headers()[header::CACHE_CONTROL] == "no-store");
    }
    assert!(text(raft.see("/", &cookie).await).await.contains("Until I turn it off"), "two radios allow it");
}

/// The value of a field in a form.
fn value<'a>(html: &'a str, name: &str) -> &'a str {
    let rest = html.split(&format!("name=\"{name}\" value=\"")).nth(1).unwrap_or_else(|| panic!("no {name} in {html}"));
    rest.split('"').next().unwrap()
}

/// A hub with a Heltec at one of its sockets.
fn raft_with_a_radio() -> (Raft, crate::radio::pretend::Pretend) {
    use crate::radio::pretend::{Pretend as Usb, Software};
    let mut usb = None;
    let raft = raft_with(1, |dir| {
        let library = crate::radio::tests::library(&dir.join("firmware"));
        let pretend = Usb::new(library.clone(), Duration::from_millis(20));
        let software = Software::Meshtastic(liferaft_core::mesh::Pretend::used("heltec-v4", "1.0", 0x4300_1234));
        let maker = (0x303A, 0x1001, "Espressif USB JTAG/serial debug unit");
        pretend.plug("1-1.1", maker, &library, "meshtastic-heltec-v4-node-old", software);
        usb = Some(pretend.clone());
        let folder = dir.join("radio");
        let now = || 1_798_000_000;
        let voice = crate::radio::air::Voice::new(&dir.join("share")).unwrap();
        let radios = Radios::open(Box::new(pretend), Some(library), &folder, Box::new(|_| None), voice, now).unwrap();
        let radios = Arc::new(radios);
        let looking = Arc::downgrade(&radios);
        std::thread::spawn(move || {
            while let Some(radios) = looking.upgrade() {
                radios.look();
                drop(radios);
                std::thread::sleep(Duration::from_millis(5));
            }
        });
        radios
    });
    (raft, usb.unwrap())
}

#[tokio::test(flavor = "multi_thread")]
async fn a_radio_changes_over_from_the_dashboard() {
    let (raft, usb) = raft_with_a_radio();
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let until = async |path: &str, what: &str| {
        for _ in 0..2000 {
            let html = text(raft.see(path, &cookie).await).await;
            assert!(!html.contains("undefined"), "{path}");
            if words(&html).contains(what) {
                return html;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        panic!("never {what:?} on {path}: {}", words(&text(raft.see(path, &cookie).await).await));
    };
    let list = until("/radios", "Robin's house").await;
    assert!(list.contains("href=\"/radios/at/1-1.1\"") && words(&list).contains("Meshtastic 1.0"));
    // Known is not the same as connected, and says so.
    assert!(words(&list).contains("Not in use") && words(&list).contains("The hub doesn't use it for messages yet"));
    assert!(!words(&list).contains("Ready to send") && list.contains("Another radio doesn't show up?"), "{list}");
    assert!(list.contains("action=\"/messages/m43001234/use\""), "one button makes it ready");
    let one = until("/radios/at/1-1.1", "Use it for messages").await;
    assert!(words(&one).contains("The hub has 9.9") && words(&one).contains("Heltec V4"));

    // The hub looks at the chip before it offers anything.
    let page = "/radios/at/1-1.1/software";
    until(page, "First, a look at the chip").await;
    let r = raft.send("/radios/at/1-1.1/inspect", &cookie, &[("key", &key)]).await;
    assert_eq!(location(&r), "/radios/work");
    let end = until("/radios/work", "The hub knows this radio now").await;
    assert!(end.contains("value=\"/radios/at/1-1.1/software\""));
    let r = raft.send("/radios/work/noted", &cookie, &[("key", &key), ("next", page)]).await;
    assert_eq!(location(&r), page);
    let r = raft.send("/radios/work/noted", &cookie, &[("key", &key), ("next", "https://example.com")]).await;
    assert_eq!(location(&r), "/radios");

    // Its own board is certain, so the next page is about the software.
    let images = until(page, "Software for Heltec V4").await;
    assert!(words(&images).contains("MeshCore 9.9 as a repeater"));
    let choice = format!("{page}?board=heltec-v4&image=meshcore-heltec-v4-companion-usb");
    let plan = until(&choice, "Type SWITCH TO MESHCORE to go on").await;
    assert_eq!((value(&plan, "board"), value(&plan, "image")), ("heltec-v4", "meshcore-heltec-v4-companion-usb"));
    let form = |typed: &str| {
        [
            ("key", key.as_str()),
            ("board", "heltec-v4"),
            ("image", "meshcore-heltec-v4-companion-usb"),
            ("then", "first"),
            ("name", "Raft"),
            ("typed", typed),
        ]
        .map(|(k, v)| (k.to_string(), v.to_string()))
    };
    let send = async |fields: [(String, String); 6]| {
        let fields = fields.each_ref().map(|(k, v)| (k.as_str(), v.as_str()));
        raft.send(page, &cookie, &fields).await
    };
    let again = text(send(form("switch")).await).await;
    assert!(
        words(&again).contains("The words don't match") && again.contains("value=\"Raft\""),
        "nothing typed is lost"
    );
    let mut foreign = form("SWITCH TO MESHCORE");
    foreign[0].1 = "wrong".into();
    assert_eq!(location(&send(foreign).await), "/radios?problem=form");
    assert_eq!(location(&send(form("SWITCH TO MESHCORE")).await), "/radios/work");
    let end = until("/radios/work", "The radio is ready").await;
    assert!(words(&end).contains("MeshCore 9.9 for computers, over USB"));
    raft.send("/radios/work/noted", &cookie, &[("key", &key)]).await;

    // The copy can be saved elsewhere, and goes back on.
    let one = until("/radios/at/1-1.1", "Its copies").await;
    let copy = one.split("/radios/at/1-1.1/back/").nth(1).unwrap().split('"').next().unwrap().to_string();
    let file = raft.see(&format!("/radios/copies/{copy}/memory.bin"), &cookie).await;
    assert_eq!(file.headers()[header::CONTENT_LENGTH], (2 << 20).to_string().as_str());
    for foreign in ["about.json", "..%2F..%2Fnotes.json", "settings.json%00"] {
        let r = raft.see(&format!("/radios/copies/{copy}/{foreign}"), &cookie).await;
        assert_eq!(location(&r), "/radios?problem=no-copy", "{foreign}");
    }
    let back = format!("/radios/at/1-1.1/back/{copy}");
    until(&back, "Type PUT IT BACK to go on").await;
    raft.send(&back, &cookie, &[("key", &key), ("typed", "PUT IT BACK")]).await;
    until("/radios/work", "The radio is ready").await;
    raft.send("/radios/work/noted", &cookie, &[("key", &key)]).await;
    until("/radios/at/1-1.1", "Meshtastic 1.0").await;

    // What comes in over the air can become a notice, after the owner has
    // written the Spanish half.
    let idle = text(raft.see("/messages", &cookie).await).await;
    let radio = idle.split("action=\"/messages/").nth(1).unwrap().split('/').next().unwrap().to_string();
    let r = raft.send(&format!("/messages/{radio}/use"), &cookie, &[("key", &key), ("on", "1")]).await;
    assert_eq!(location(&r), "/messages?done=used");
    let list = until("/messages", "Meshtastic. Connected.").await;
    assert!(list.contains("class=\"status-pill good\"><span class=\"dot-ind\">"));
    let list = until("/radios", "Ready to send").await;
    assert!(words(&list).contains("Connected to the hub") && !list.contains("/use\""), "{list}");
    let news = async || text(raft.see("/messages/news", &cookie).await).await;
    assert_eq!(news().await, r#"{"help":0,"newest":0,"unread":0}"#);
    usb.receive("1-1.1", 0, "The <b>bridge</b> is closed", 1_798_000_000);
    let list = until("/messages", "is closed").await;
    assert_eq!(news().await, r#"{"help":0,"newest":1,"unread":1}"#);
    assert!(closed(&raft.see("/messages/news", "").await));
    assert!(list.contains("data-watch") && list.contains("/watch.js"));
    assert!(list.contains("The &lt;b&gt;bridge"), "text from the air is only text");
    assert!(words(&text(raft.see("/", &cookie).await).await).contains("1 new message by radio"));
    let public = list.split("class=\"row chat new\" href=\"").nth(1).unwrap().split('#').next().unwrap().to_string();
    let talk = text(raft.see(&public, &cookie).await).await;
    assert!(talk.contains("The &lt;b&gt;bridge") && talk.contains("Alex next door"));
    assert!(!words(&text(raft.see("/", &cookie).await).await).contains("new message"), "it has been read");
    assert_eq!(news().await, r#"{"help":0,"newest":1,"unread":0}"#);
    assert!(talk.contains("data-watch") && !talk.contains("class=\"many\""), "nothing new in other conversations");
    let fields = [("key", key.as_str()), ("text", "The bridge is closed"), ("from", "Ana"), ("channel", "Public")];
    let notice = text(raft.send("/notices/from-radio", &cookie, &fields).await).await;
    assert!(notice.contains("The bridge is closed") && notice.contains("Ana, by LoRa radio on Public"));
    assert!(words(&raft.page("/en/").await).find("bridge").is_none(), "guests see nothing of it yet");

    // Everything around a conversation.
    let write = async |text: &str| raft.send(&public, &cookie, &[("key", &key), ("text", text)]).await;
    assert_eq!(location(&write("Is the <i>other</i> one open?").await), format!("{public}#end"));
    until(&public, "At least one other radio has it").await;
    let long = "Long ".repeat(60);
    let kept = text(write(&long).await).await;
    assert!(words(&kept).contains("keep it short enough") && kept.contains(long.trim()), "nothing typed gets lost");
    let old = text(raft.send(&public, &cookie, &[("key", "wrong"), ("text", "Hello")]).await).await;
    assert!(words(&old).contains("too old") && old.contains(">Hello</textarea>"));
    let people = text(raft.see(&format!("/messages/{radio}/people"), &cookie).await).await;
    assert!(words(&people).contains("Alex next door") && words(&people).contains("miles"), "{people}");
    let alex = people.split("href=\"/messages/").nth(1).unwrap().split('#').next().unwrap().to_string();
    let alex = format!("/messages/{alex}");
    let r = raft.send(&alex, &cookie, &[("key", &key), ("text", "I'm at 44.6125,-32.3456")]).await;
    assert_eq!(location(&r), format!("{alex}#end"));
    let talk = until(&alex, "Arrived").await;
    assert!(talk.contains("href=\"/map?from=44.61250%2C-32.34560%2C"), "{talk}");
    usb.receive("1-1.1", 0, "Water at the school", 1_798_000_060);
    until(&alex, "All messages New: 1").await;
    let map = text(raft.see(&format!("/map?radio={radio}"), &cookie).await).await;
    assert!(map.contains("Who <bdi>Robin&#x27;s house</bdi> hears") && map.contains("<b>Alex next door</b>"), "{map}");
    let channels = format!("/messages/{radio}/channels");
    let r = raft.send(&channels, &cookie, &[("key", &key), ("typed", "Our street")]).await;
    assert_eq!(location(&r), format!("{channels}?done=added"));
    let page = text(raft.see(&channels, &cookie).await).await;
    assert!(
        page.contains("Our street") && page.contains("https://meshtastic.org/e/") && page.contains("<svg class=\"qr\"")
    );
    let r = text(raft.send(&channels, &cookie, &[("key", &key), ("typed", "A name that is too long")]).await).await;
    assert!(words(&r).contains("isn't a name or a link") && r.contains("value=\"A name that is too long\""));
    let gone = page.split(&format!("action=\"{channels}/")).nth(2).unwrap().split('/').next().unwrap().to_string();
    let remove = format!("{channels}/{gone}/remove");
    assert_eq!(location(&raft.send(&remove, &cookie, &[("key", &key)]).await), channels, "not without a tick");
    let r = raft.send(&remove, &cookie, &[("key", &key), ("sure", "1")]).await;
    assert_eq!(location(&r), format!("{channels}?done=removed"));
    assert!(!text(raft.see(&channels, &cookie).await).await.contains("Our street"));
    let r = raft.send(&format!("{alex}/clear"), &cookie, &[("key", &key), ("sure", "1")]).await;
    assert_eq!(location(&r), "/messages?done=cleared");
    assert_eq!(location(&raft.see("/messages/m00000001/k0", &cookie).await), "/messages?problem=no-chat");

    // And a notice can go out by radio, after another look at the text.
    let long = format!("Boil water before drinking. {}", "It may be unsafe. ".repeat(20));
    let fields = [
        ("key", key.as_str()),
        ("message_en", long.as_str()),
        ("message_es", "Hierva el agua."),
        ("area_en", "Willowbrook"),
        ("area_es", ""),
        ("source", "Oakdale Water"),
        ("age_minutes", "0"),
        ("hours", "6"),
    ];
    assert_eq!(location(&raft.send("/notices", &cookie, &fields).await), "/notices?done=posted");
    let notices = text(raft.see("/notices", &cookie).await).await;
    assert!(words(&notices).contains("Send it by radio"));
    let id = value(&notices, "id").to_string();
    let say = text(raft.see(&format!("/messages/announce?notice={id}"), &cookie).await).await;
    let short = words(say.split("<textarea").nth(1).unwrap().split("</textarea>").next().unwrap());
    let short = short.split('>').next_back().unwrap();
    assert!(short.starts_with("Willowbrook: Boil water") && short.len() <= 200, "{short}");
    assert!(short.contains("... (") && short.ends_with(')'), "it says when somebody saw it: {short}");
    assert!(say.contains("data-words=\"Willowbrook: Hierva el agua. ("), "{say}");
}

/// Most radios that don't show up have a cable that only charges.
#[tokio::test]
async fn a_radio_that_does_not_show_up_gets_help() {
    let raft = raft(1);
    let (cookie, _) = raft.sign_in(PASSWORD).await.unwrap();
    for (page, title) in [("/radios", "Looking for a radio on USB"), ("/messages", "Connect your first radio")] {
        let html = text(raft.see(page, &cookie).await).await;
        let said = words(&html);
        assert!(said.contains(title) && html.contains("data-again=\"5\""), "{said}");
        assert!(said.contains("3 USB sockets get no data") && said.contains("only carries power"), "{said}");
        assert!(said.contains("Also plugged in, and not a radio: Pretend Keyboard"), "{said}");
        assert!(html.contains("href=\"/hub/report\"") && !html.contains("undefined"), "{html}");
        assert!(!said.contains("Connected to the hub") && !html.contains("status-pill good"), "{said}");
    }
}

/// From a radio that says nothing to one that is ready, on the page that helps.
#[tokio::test(flavor = "multi_thread")]
async fn the_ten_steps_of_a_radio_say_where_to_look() {
    use crate::radio::pretend::Fault;
    let (raft, usb) = raft_with_a_radio();
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let see = async |path: &str| text(raft.see(path, &cookie).await).await;
    let until = async |path: &str, what: &str| {
        for _ in 0..2000 {
            let html = see(path).await;
            assert!(!html.contains("undefined"), "{path}");
            if words(&html).contains(what) {
                return html;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        panic!("never {what:?} on {path}: {}", words(&see(path).await));
    };
    let help = "/radios/at/1-1.1/help";
    assert!(closed(&raft.see(help, "").await) && closed(&raft.see("/radios/find", "").await));

    // The hub knows it, and nobody has said that it should use it.
    let html = until(help, "step 6, connection").await;
    let said = words(&html);
    assert!(said.contains("It isn't used for messages yet") && html.contains("data-again=\"4\""), "{said}");
    assert!(html.contains("action=\"/messages/m43001234/use\"") && !said.contains("These are guesses"), "{said}");
    let r = raft.send("/messages/m43001234/use", &cookie, &[("key", &key), ("on", "1")]).await;
    assert_eq!(r.status(), 303);
    let said = words(&until(help, "Connected to the hub").await);
    assert!(said.contains("Ready to send") && said.contains("It hears no other radio"), "{said}");
    assert!(said.contains("These are guesses") && said.contains("This radio uses Meshtastic, LongFast."), "{said}");
    assert!(until("/radios", "Ready to send").await.contains(&format!("href=\"{help}\"")));

    // It goes away, and comes back in its loader.
    usb.fail("1-1.1", Fault::Says("waiting for download\r\n"));
    usb.unplug("1-1.1");
    until(help, "The radio is unplugged").await;
    usb.press("1-1.1", liferaft_core::radios::Press::ResetTwice);
    let said = words(&until(help, "It waits for software").await);
    assert!(said.contains("step 4, software") && !said.contains("Connected to the hub"), "{said}");
    let report = text(raft.see("/hub/report", &cookie).await).await;
    assert!(report.contains("step 4 loader") && !report.contains("Robin"), "{report}");

    // Somebody looks for one more. The one that is there doesn't count.
    let find = see("/radios/find").await;
    assert!(find.contains("data-from=\"/radios/find?step=0&amp;had=1-1.1\""), "{find}");
    assert!(words(&find).contains("1 of 6") && words(&find).contains("Does the radio have power?"), "{find}");
    let end = words(&see("/radios/find?step=6&had=1-1.1").await);
    assert!(end.contains("The hub can't find it") && end.contains("probably damaged"), "{end}");
    let there = words(&see("/radios/find?step=1&had=").await);
    assert!(there.contains("The hub sees a new radio") && there.contains("probably only carries power"), "{there}");
    // Whatever stands in the address, the page only leads to itself.
    let odd = see("/radios/find?step=99&had=%22%3E%3Cscript%3E").await;
    assert!(!odd.contains("><script>") && odd.contains("There it is"), "{odd}");
}

#[tokio::test]
async fn the_logbook_and_the_report_keep_secrets() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let wifi = [("key", &key[..]), ("wifi", "a-private-wifi-password")];
    raft.send("/settings/wifi", &cookie, &wifi).await;
    raft.later(10);
    let fields = [("mode", "password"), ("password", "blue-lamp-42"), ("minutes", "30"), ("confirm", "1")];
    raft.send("/guests/open", &cookie, &[&[("key", &key[..])], &fields[..]].concat()).await;

    let log = words(&text(raft.see("/hub/log", &cookie).await).await);
    assert!(log.contains("Guest Wi-Fi was turned on for people with its password, for 30 minutes."), "{log}");
    let hub = words(&text(raft.see("/hub", &cookie).await).await);
    assert!(hub.contains("What happened lately") && hub.contains("Guest Wi-Fi was turned on"), "{hub}");

    assert!(closed(&raft.see("/hub/report", "").await));
    let file = raft.see("/hub/report", &cookie).await;
    let name = file.headers()["content-disposition"].to_str().unwrap().to_string();
    assert!(name.starts_with("attachment; filename=\"life-raft-report-20") && name.ends_with(".txt\""), "{name}");
    let report = text(file).await;
    for part in ["== Condition", "== Wi-Fi", "== Library", "== Radios", "== What happened", "== Device"] {
        assert!(report.contains(part), "{part} is missing:\n{report}");
    }
    assert!(report.contains("guest Wi-Fi: on, with a password") && report.contains("eth0 (address)"), "{report}");
    for secret in ["a-private-wifi-password", "blue-lamp-42", PASSWORD, "3c:22:fb"] {
        assert!(!report.contains(secret) && !log.contains(secret), "{secret}");
    }
}

#[tokio::test]
async fn inventory_modes_keep_manual_records_and_reject_stale_edits() {
    use crate::hub::supply_module::Source;
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let k = ("key", key.as_str());
    let path = "/hub/modules/supplies";
    let change = async |revision: &str, source: &str| {
        raft.send(path, &cookie, &[k, ("inventory_revision", revision), ("source", source)]).await
    };
    let edit = [k, ("inventory_revision", "0"), ("name", "Fixture tank"), ("kind", "water"),
        ("unit", "gallons"), ("amount", "12")];
    let off = [k, ("inventory_revision", "0"), ("source", "disabled")];
    assert!(closed(&raft.send(path, "", &off).await));
    assert_eq!(raft.send(path, &cookie, &off[1..]).await.status(), StatusCode::FORBIDDEN);
    assert_eq!(location(&change("0", "unknown").await), "/hub?problem=form");
    assert_eq!(raft.hub.inventory.manual(), Some(0));
    assert!(text(raft.see("/supplies", &cookie).await).await.contains("name=\"inventory_revision\" value=\"0\""));
    assert_eq!(location(&raft.send("/supplies", &cookie, &edit).await), "/supplies?done=saved");
    let file = raft.dir.path().join("state/supplies.json");
    let original = std::fs::read(&file).unwrap();
    enable_incident(&raft, &cookie, &key).await;
    for (rev, name, source) in [("0", "disabled", Source::Disabled), ("1", "external", Source::External)] {
        assert_eq!(location(&change(rev, name).await), "/hub#inventory");
        assert_eq!(change(rev, "manual").await.status(), StatusCode::CONFLICT);
        assert_eq!(reopen_settings(&raft, &raft.dir.path().join("share")).inventory.view().0, source);
        assert_eq!(location(&raft.see("/supplies", &cookie).await), "/hub#inventory");
        for url in ["/supplies", "/supplies/people", "/supplies/looked", "/supplies/count", "/supplies/change", "/supplies/remove"] {
            assert_eq!(raft.send(url, &cookie, &edit).await.status(), StatusCode::CONFLICT);
        }
        for url in ["/", "/checklists", "/checklists/power-outage", "/mode", "/incident", "/hub"] {
            let response = raft.see(url, &cookie).await;
            assert_eq!(response.status(), StatusCode::OK);
            let page = text(response).await;
            assert!(!page.contains("href=\"/supplies") && !page.contains("Fixture tank"), "{url}");
            if url == "/incident" {
                for attr in ["data-water=", "data-meals=", "data-people=", "data-inventory="] {
                    assert!(!page.contains(attr), "{attr}");
                }
            }
            if url == "/checklists/power-outage" {
                assert!(page.contains("Print this list"));
            }
            if url == "/hub" && source == Source::External {
                assert!(page.contains("No verified provider is connected"));
            }
        }
        assert_eq!(std::fs::read(&file).unwrap(), original);
    }
    assert_eq!(location(&change("2", "manual").await), "/hub#inventory");
    assert_eq!(raft.send("/supplies", &cookie, &edit).await.status(), StatusCode::CONFLICT);
    assert!(text(raft.see("/supplies", &cookie).await).await.contains("Fixture tank"));
    assert_eq!(std::fs::read(&file).unwrap(), original);
    assert_eq!(raft.get("/supplies").await.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn inventory_choice_never_uses_previous_or_damaged_settings() {
    use crate::hub::supply_module::{Gate, Source};
    let raft = raft(1);
    let dir = raft.dir.path().join("state");
    let gate = &raft.hub.inventory;
    assert!(gate.change(0, Source::External).is_ok());
    assert!(gate.change(1, Source::Manual).is_ok());
    assert!(gate.change(2, Source::Disabled).is_ok());
    let file = dir.join("supplies-module.json");
    std::fs::write(&file, vec![0; 513]).unwrap();
    assert_eq!(gate.view(), (Source::Disabled, None));
    assert_eq!(Gate::open(&dir).manual(), None);
    std::fs::remove_file(file).unwrap();
    assert_eq!(Gate::open(&dir).view(), (Source::Disabled, None));
    assert!(Gate::open(&dir).change(0, Source::Manual).is_err());
}

#[tokio::test]
async fn the_supplies_last_so_many_days_and_stay_private() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let k = ("key", &key[..]);
    let list = async || words(&text(raft.see("/supplies", &cookie).await).await);
    let send = async |to: &str, fields: &[(&str, &str)]| {
        let mut form = vec![k];
        if to.starts_with("/supplies") {
            form.push(("inventory_revision", "0"));
        }
        form.extend_from_slice(fields);
        raft.send(to, &cookie, &form).await
    };
    assert!(closed(&raft.see("/supplies", "").await));
    let empty = list().await;
    assert!(empty.contains("Not on your list yet") && empty.contains("Manual can opener"), "{empty}");
    let picked = text(raft.see("/supplies?add=0", &cookie).await).await;
    assert!(picked.contains("value=\"Drinking water\"") && picked.contains("value=\"gallons\""), "{picked}");

    let water = [("name", "Blue <jugs>"), ("kind", "water"), ("amount", "11"), ("unit", "gallons")];
    let old = r"page:nothing";
    assert_eq!(
        location(&raft.send("/supplies", &cookie, &[&[("key", old)], &water[..]].concat()).await),
        "/supplies?problem=form"
    );
    assert_eq!(location(&send("/supplies", &water).await), "/supplies?done=saved");
    assert!(list().await.contains("Say below for how many people."));
    send("/supplies/people", &[("people", "3")]).await;
    let page = list().await;
    assert!(page.contains("3 days for 3 people, with 11 gallons."), "{page}");
    assert!(page.contains("None that can be counted. Write it in meals."), "{page}");
    // What was typed stays there when something is wrong with it.
    let wrong = [("name", "Rice"), ("kind", "food"), ("amount", "a lot"), ("place", "Pantry")];
    let page = text(send("/supplies", &wrong).await).await;
    assert!(page.contains("Write how many as a number") && page.contains("value=\"Pantry\""), "{page}");
    let pills = [("name", "Aspirin"), ("kind", "medicine"), ("until", "2020-05-31"), ("place", "Bathroom")];
    send("/supplies", &pills).await;

    // Without the right date nothing is said about dates on the first page.
    let first = async || words(&text(raft.see("/", &cookie).await).await);
    assert!(!first().await.contains("past its date"));
    send("/clock", &[("phone", &jiff::Timestamp::now().as_millisecond().to_string())]).await;
    assert!(first().await.contains("Supplies: 1 past its date"), "{}", first().await);
    assert!(list().await.contains("past its date, May 31, 2020"));
    send("/supplies/count", &[("id", "1"), ("by", "-1")]).await;
    assert!(list().await.contains("None left") && !first().await.contains("past its date"));
    send(
        "/supplies/change",
        &[&[("id", "0")], &[("name", "Jugs"), ("kind", "water"), ("amount", "6"), ("unit", "gal")][..]].concat(),
    )
    .await;
    assert!(list().await.contains("2 days for 3 people, with 6 gallons. The town advises three to five days."));
    send("/supplies/remove", &[("id", "1")]).await;
    let gone = text(send("/supplies/remove", &[("id", "1")]).await).await;
    assert!(gone.contains("That isn&#x27;t on the list any more."), "{gone}");

    // Nobody else gets to see it.
    assert_eq!(raft.get("/supplies").await.status(), StatusCode::NOT_FOUND);
    send("/supplies", &[("name", "Cash in the blue tin"), ("kind", "other")]).await;
    let report = text(raft.see("/hub/report", &cookie).await).await;
    assert!(!report.contains("blue tin"), "{report}");
}

/// The names of all files below a folder.
fn everything_in(folder: &Path) -> Vec<String> {
    let mut all = Vec::new();
    for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        let path = entry.path();
        if path.is_dir() && !path.is_symlink() {
            all.extend(everything_in(&path));
        } else {
            all.push(path.file_name().unwrap().to_string_lossy().into_owned());
        }
    }
    all.sort();
    all
}

#[tokio::test]
async fn guest_books_explains_only_the_files_on_the_guest_shelf() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let mut zim = vec![7; 9000];
    zim[..4].copy_from_slice(b"ZIM\x04");
    zim[72..80].copy_from_slice(&(9000u64 - 16).to_le_bytes());
    for file in [("atlas.zim", &zim[..]), ("shore.pdf", b"%PDF-1.7 Shore")] {
        let response = raft.upload_named("/library/own", &cookie, &[("key", &key)], file).await;
        assert_eq!(location(&response), "/library/own?done=own-added");
    }
    let original = raft.hub.lock().saved.selection.clone();
    for (lang, empty, lead, warning) in [
        ("en", "Nothing from this list", "These are large", "Archives without a link"),
        ("es", "Ahora no hay nada", "Son archivos grandes", "Los archivos sin enlace"),
    ] {
        let page = raft.page(&format!("/{lang}/books")).await;
        assert!(page.contains(empty));
        assert!(!page.contains(lead) && !page.contains(warning));
        assert!(links(&page).contains(&format!("/{lang}/guides")));
        assert!(!page.contains("atlas") && !page.contains("shore"));
    }
    assert_eq!(raft.hub.lock().saved.selection, original);

    raft.share_also("archive-atlas", &cookie, &key).await;
    let page = raft.page("/en/books").await;
    assert!(page.contains("Archives without a link") && !page.contains("These are large"));
    assert!(!page.contains("/viewer") && !page.contains("Nothing from this list"));
    assert!(links(&page).contains(&"/en/guides".to_string()));

    // A configured address offers a link. No reader is started or contacted.
    let share = raft.dir.path().join("share");
    let guest = Guest::new(Texts::by(&share, town).unwrap(), share, "192.168.50.1".into());
    let side = Side {
        names: vec!["192.168.50.1".into()],
        home: "http://192.168.50.1/".into(),
        books: Some("http://books.invalid".into()),
    };
    let request = Request::get("/en/books").header("host", "192.168.50.1").body(Body::empty()).unwrap();
    let linked = text(guest::router(Arc::new(guest), Arc::new(side)).oneshot(request).await.unwrap()).await;
    assert!(links(&linked).contains(&"http://books.invalid/viewer#atlas".to_string()));
    assert!(!linked.contains("Archives without a link"));

    raft.share_also("own-shore", &cookie, &key).await;
    let mixed = raft.page("/es/books").await;
    assert!(mixed.contains("Los archivos sin enlace"));
    assert!(links(&mixed).contains(&"/es/doc/own-shore".to_string()));

    raft.hub.publish(["own-shore".into()].into()).unwrap();
    let pdf = raft.page("/en/books").await;
    assert!(links(&pdf).contains(&"/en/doc/own-shore".to_string()));
    assert!(!pdf.contains("Archives without a link") && !pdf.contains("The book reader"));
    assert_eq!(raft.hub.lock().saved.selection, ["own-shore".into()].into());
}

#[tokio::test]
async fn an_archive_comes_in_pieces() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let told = async |r: Response| {
        let status = r.status().as_u16();
        (status, serde_json::from_str::<serde_json::Value>(&text(r).await).unwrap())
    };
    let mut file = vec![7; 9000];
    file[..4].copy_from_slice(b"ZIM\x04");
    file[72..80].copy_from_slice(&(9000u64 - 16).to_le_bytes());
    let begin =
        [("key", &key[..]), ("name", "Our wiki.zim"), ("size", "9000"), ("title", "Our wiki"), ("language", "es")];
    assert_eq!(location(&raft.send("/library/own/begin", "", &begin).await), "/signin");
    let (status, answer) = told(raft.send("/library/own/begin", &cookie, &begin).await).await;
    assert_eq!((status, &answer["have"]), (200, &0.into()));
    let path = |what: &str, at: &str| format!("/library/own/{what}/{}{at}", answer["id"].as_str().unwrap());

    assert_eq!(told(raft.piece(&path("part", "/0"), &cookie, "guessed", &file[..5000]).await).await.0, 403);
    let first = told(raft.piece(&path("part", "/0"), &cookie, &key, &file[..5000]).await).await;
    assert_eq!(first, (200, serde_json::json!({ "have": 5000 })));
    let page = words(&text(raft.see("/library/own", &cookie).await).await);
    assert!(page.contains("Our_wiki.zim isn't complete: 5 KB of 9 KB is here."), "{page}");
    assert!(page.contains("Resume only with the original file."), "{page}");
    assert!(!page.contains("SHA-256 unverified"), "{page}");
    // The Wi-Fi broke off, so the page asks where to go on.
    let (_, again) = told(raft.send("/library/own/begin", &cookie, &begin).await).await;
    assert_eq!(again, serde_json::json!({ "id": answer["id"], "have": 5000 }));
    let k = [("key", &key[..])];
    let early = told(raft.send(&path("end", ""), &cookie, &k).await).await;
    assert_eq!(early, (409, serde_json::json!({ "have": 5000 })));
    let last = told(raft.piece(&path("part", "/5000"), &cookie, &key, &file[5000..]).await).await;
    assert_eq!(last, (200, serde_json::json!({ "have": 9000 })));
    let done = told(raft.send(&path("end", ""), &cookie, &k).await).await;
    assert_eq!(done, (200, serde_json::json!({ "name": "Our_wiki.zim" })));

    let page = words(&text(raft.see("/library/own", &cookie).await).await);
    assert!(page.contains("Español, ZIM, 9 KB, private") && !page.contains("isn't complete"), "{page}");
    assert!(page.contains("SHA-256 unverified") && !page.contains("Resume only with the original file."), "{page}");
    assert!(!page.contains("If listed, try opening an article."), "{page}");
    assert!(page.contains("When importing a ZIM through this page, the hub checks its header and length."));
    let (status, twice) = told(raft.send("/library/own/begin", &cookie, &begin).await).await;
    assert!(status == 400 && twice["problem"].as_str().unwrap().contains("a file with that name already"), "{twice}");
    let game = [("key", &key[..]), ("name", "game.exe"), ("size", "9000")];
    let (_, no) = told(raft.send("/library/own/begin", &cookie, &game).await).await;
    assert!(no["problem"].as_str().unwrap().contains(".pdf, .epub or .zim"), "{no}");

    // Guests read it like the archives that came with the card.
    assert!(!raft.page("/en/books").await.contains("Our wiki"));
    raft.share_also("archive-Our_wiki", &cookie, &key).await;
    let page = words(&text(raft.see("/library/own", &cookie).await).await);
    assert!(page.contains("SHA-256 unverified") && page.contains("If listed, try opening an article."), "{page}");
    assert!(page.contains("If there is no link, check guest sharing and the Kiwix reader."));
    assert!(!page.contains("the reader is unavailable there"));
    let books = words(&raft.page("/en/books").await);
    assert!(books.contains("Added by whoever runs this Wi-Fi") && books.contains("Our wiki9 KB"), "{books}");
}

#[tokio::test]
async fn the_owner_adds_names_and_removes_a_guide() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let (k, own) = (("key", &key[..]), raft.dir.path().join("own"));
    let plan: &[u8] = b"%PDF-1.7 Our street's plan";
    let send = async |fields: &[(&str, &str)], name: &str, file: &[u8]| {
        location(&raft.upload_named("/library/own", &cookie, fields, (name, file)).await).to_string()
    };
    assert_eq!(send(&[("key", "guessed")], "plan.pdf", plan).await, "/library/own?problem=form");
    assert_eq!(send(&[k], "plan.txt", plan).await, "/library/own?problem=own-kind");
    assert_eq!(send(&[k], "guide-en.pdf", plan).await, "/library/own?problem=own-taken");
    let page = b"<html>Sign in to this Wi-Fi first";
    assert_eq!(send(&[k], "page.pdf", page).await, "/library/own?problem=own-content");
    assert_eq!(everything_in(&own), Vec::<String>::new());
    let fields = [k, ("title", "Our street's <plan>"), ("language", "en")];
    assert_eq!(send(&fields, "Our plan (2026).pdf", plan).await, "/library/own?done=own-added");

    let address = "/file/own-our-plan-2026";
    assert_eq!(text(raft.see(address, &cookie).await).await.as_bytes(), plan);
    let library = words(&text(raft.see("/library", &cookie).await).await);
    assert!(library.contains("Your own files 1 files") || library.contains("Your own files 1 file"), "{library}");
    assert_eq!(raft.get(address).await.status(), StatusCode::NOT_FOUND);
    raft.share_also("own-our-plan-2026", &cookie, &key).await;
    assert_eq!(raft.page(address).await.as_bytes(), plan);
    for page in ["/en/books", "/en/guides", "/en/search?q=street+plan"] {
        let page = raft.page(page).await;
        assert!(
            page.contains("Our street&#x27;s &lt;plan&gt;") && page.contains("/en/doc/own-our-plan-2026"),
            "{page}"
        );
    }
    let about = words(&raft.page("/es/doc/own-our-plan-2026").await);
    assert!(about.contains("Lo agregó quien ofrece este Wi-Fi, no una agencia."), "{about}");

    let named = [k, ("file", "Our plan (2026).pdf"), ("title", "Nuestro plan"), ("language", "es")];
    assert_eq!(location(&raft.send("/library/own/name", &cookie, &named).await), "/library/own?done=saved");
    assert!(raft.page("/en/guides").await.contains("Nuestro plan"));
    let file = ("file", "Our plan (2026).pdf");
    let r = raft.send("/library/own/remove", &cookie, &[k, file]).await;
    assert_eq!(location(&r), "/library/own?problem=yes");
    let r = raft.send("/library/own/remove", &cookie, &[k, file, ("sure", "1")]).await;
    assert_eq!(location(&r), "/library/own?done=own-removed");
    assert_eq!(raft.get(address).await.status(), StatusCode::NOT_FOUND);
    assert!(!raft.page("/en/books").await.contains("Nuestro plan"));
    // Nothing holds on to the room it took.
    let left = everything_in(raft.dir.path());
    assert!(!left.iter().any(|name| name.contains("Our plan")), "{left:?}");
    // Files that came with the card can't be erased this way.
    let guide = [k, ("file", "guide-en.pdf"), ("sure", "1")];
    assert_eq!(location(&raft.send("/library/own/remove", &cookie, &guide).await), "/library/own?problem=own-unknown");
    assert!(raft.dir.path().join("docs/guide-en.pdf").is_file());
}

#[tokio::test]
async fn a_full_guest_network_asks_people_to_make_room() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let fields = [("key", key.as_str()), ("mode", "password"), ("password", "blue-lamp-42"), ("minutes", "30")];
    raft.send("/guests/open", &cookie, &fields).await;
    raft.a_moment_later();
    for (phones, after, says, full) in [
        (0, 40, "No phones are connected right now. About 19 fit at once.", false),
        (1, 80, "1 phone is connected.", false),
        (18, 120, "18 phones are connected. About 19 fit at once. That's nearly full,", true),
        // Nobody wants a note that comes and goes with every phone.
        (15, 160, "15 phones are connected. About 19 fit at once.", true),
        (12, 200, "12 phones are connected.", false),
    ] {
        *raft.crowd.lock().unwrap() = Some(Crowd { now: phones, most: Some(19) });
        raft.later(after);
        let page = words(&text(raft.see("/", &cookie).await).await);
        assert!(page.contains(says), "{phones}: {page}");
        assert_eq!(words(&raft.page("/en/").await).contains("please leave this Wi-Fi"), full, "{phones}");
        assert_eq!(words(&raft.page("/es/").await).contains("desconéctese de esta red"), full, "{phones}");
    }
}

#[tokio::test]
async fn guests_hear_that_the_battery_is_low() {
    let raft = raft(1);
    assert!(!words(&raft.page("/en/").await).contains("may go off soon"));
    let battery = |percent, charging, after| {
        raft.health.lock().unwrap().battery = Some(Battery { percent, charging });
        raft.later(after);
    };
    battery(15, false, 1000);
    let page = raft.page("/es/").await;
    assert!(words(&page).contains("Esta computadora puede apagarse pronto") && page.contains("href=\"/es/save\""));
    assert!(crate::guest::Posted::read(&raft.dir.path().join("share")).power.saving, "books close sooner now");
    battery(80, true, 2000);
    assert!(!words(&raft.page("/en/").await).contains("may go off soon"));
}

#[tokio::test]
async fn file_check_distinguishes_a_local_baseline_from_offline_use() {
    let raft = raft(1);
    let url = "/library/check";
    assert!(closed(&raft.see(url, "").await));
    assert_eq!(raft.get(url).await.status(), StatusCode::NOT_FOUND);
    let (cookie, _) = raft.sign_in(PASSWORD).await.unwrap();
    let page = async || {
        let response = raft.see(url, &cookie).await;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        text(response).await
    };
    let initial = page().await;
    assert!(initial.contains("records a local checksum") && !initial.contains("Try the files offline"));
    assert!(raft.hub.look_at_the_library(false).is_empty());
    let checked = page().await;
    assert!(checked.contains("No damage detected in 16 files. Last checked"));
    assert!(checked.contains("cannot verify the publisher") && checked.contains("Try the files offline"));
    for path in ["/library", "/library/prepare?source=kiwix", "/media"] {
        assert!(links(&checked).contains(&path.to_owned()));
    }
    assert!(!raft.hub.check.ledger().note("documents/cert-en.pdf", None, 1_798_000_000));
    let damaged = page().await;
    assert!(damaged.contains("has damaged 1 file") && !damaged.contains("Try the files offline"));
    raft.hub.check.ask();
    let waiting = page().await;
    assert!(waiting.contains("The hub is reading every file") && !waiting.contains("Try the files offline"));
}

#[tokio::test]
async fn files_that_the_card_has_damaged_are_put_right_or_named() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let see = async |path: &str| words(&text(raft.see(path, &cookie).await).await);
    assert!(see("/library/check").await.contains("hasn't read the files yet"));
    assert!(raft.hub.look_at_the_library(false).is_empty());
    let page = see("/library/check").await;
    assert!(page.contains("No damage detected in 16 files. Last checked"), "{page}");
    assert!(see("/library").await.contains("All 16 files are as they should be"));
    assert!(!see("/").await.contains("files are as they should be"));

    // The card changes a byte of three files, and their dates stay as they were.
    let at = |name: &str| raft.dir.path().join(name);
    let good = std::fs::read(at("docs/water-en.pdf")).unwrap();
    write(&at("second/documents/water-en.pdf"), std::str::from_utf8(&good).unwrap());
    for name in ["docs/water-en.pdf", "docs/cert-en.pdf", "text/food-en.txt"] {
        let (mut bytes, date) =
            (std::fs::read(at(name)).unwrap(), std::fs::metadata(at(name)).unwrap().modified().unwrap());
        bytes[4] ^= 1;
        let mut file = std::fs::OpenOptions::new().write(true).open(at(name)).unwrap();
        std::io::Write::write_all(&mut file, &bytes).unwrap();
        file.set_modified(date).unwrap();
    }
    std::fs::remove_file(at("docs/food-en.pdf")).unwrap();
    // It would be read again in a month. The owner wants to know now.
    let started = raft.send("/library/check", &cookie, &[("key", &key)]).await;
    assert_eq!(location(&started), "/library/check");
    assert!(see("/library/check").await.contains("The hub is reading every file"));
    // It counts as asked for until the reading has begun, so that the page
    // never says meanwhile that nothing goes on.
    assert!(raft.hub.check.rest(Duration::ZERO) && raft.hub.check.wanted());
    assert_eq!(raft.hub.look_at_the_library(true), ["documents/cert-en.pdf", "text/food-en.txt"]);
    let page = see("/library/check").await;
    for wanted in [
        "has damaged 2 files",
        "1 file is gone",
        "Food and water during power outages (English), the text",
        "Put right",
    ] {
        assert!(page.contains(wanted), "{wanted}: {page}");
    }
    assert_eq!(std::fs::read(at("docs/water-en.pdf")).unwrap(), good);
    // Guests have the same file under another name.
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::OK);
    for path in ["/", "/hub", "/library", "/hub/report"] {
        let page = see(path).await;
        assert!(page.contains("2 files damaged and 1 gone"), "{path}: {page}");
    }
    // It isn't news the second time.
    raft.hub.check.ask();
    assert!(raft.hub.look_at_the_library(true).is_empty());
    raft.send("/library/check/noted", &cookie, &[("key", &key)]).await;
    let page = see("/library/check").await;
    assert!(page.contains("has damaged 2 files") && !page.contains("gone from"), "{page}");
    // After a restart the hub still knows.
    let kept = keep::load_json::<Ledger>(&at("state/checks.json")).unwrap().into_option().unwrap();
    assert_eq!(kept.damaged().collect::<Vec<_>>(), ["documents/cert-en.pdf", "text/food-en.txt"]);
    assert_eq!(location(&raft.send("/library/check", &cookie, &[("key", "x")]).await), "/library/check?problem=form");
}

/// The password at the hub's own keyboard opens the messages there and nothing
/// else, and guessing is as slow there as anywhere.
#[tokio::test]
async fn the_keyboard_needs_the_dashboards_password() {
    use liferaft_core::radios::{Answer, Ask};
    let raft = raft(1);
    let owner = &raft.dashboard;
    let open = || matches!(owner.radios.ask(Ask::View), Answer::View(v) if v.screen_open);
    let problem = async |typed: &str| owner.unlock_screen(typed).await.problem;
    assert!(!open());
    assert_eq!(problem(PASSWORD).await, None);
    assert!(open());
    // Everybody who knew the old password is out, also there.
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let new = "another good long password";
    let fields = [("key", key.as_str()), ("current", PASSWORD), ("new", new), ("again", new)];
    assert_eq!(location(&raft.send("/settings/password", &cookie, &fields).await), "/signin?done=password");
    assert!(!open());
    assert!(problem(PASSWORD).await.is_some_and(|p| p.contains("isn't right")) && !open());

    // The owner can do without it.
    let (cookie, key) = raft.sign_in(new).await.unwrap();
    let set = async |on: &[(&str, &str)]| {
        let fields = [&[("key", key.as_str())], on].concat();
        location(&raft.send("/settings/screen-messages", &cookie, &fields).await).to_string()
    };
    let shown = async || {
        text(raft.see("/settings", &cookie).await).await.contains("name=\"screen_messages\" value=\"1\" checked")
    };
    assert!(shown().await);
    assert_eq!(
        location(&raft.send("/settings/screen-messages", &cookie, &[("key", "x")]).await),
        "/settings?problem=form"
    );
    assert_eq!(set(&[]).await, "/settings?done=saved");
    assert!(!shown().await);
    assert!(problem(new).await.is_some_and(|p| p.contains("turned off")) && !open());
    assert_eq!(set(&[("screen_messages", "1")]).await, "/settings?done=saved");
    assert_eq!(problem(new).await, None);
    owner.radios.ask(Ask::ScreenLock);

    // A code on paper is for a new password, and not for this.
    for _ in 0..12 {
        assert!(problem("AAAA-BBBB-CCCC").await.is_some());
    }
    assert!(problem(new).await.is_some_and(|p| p.contains("Too many tries")) && !open());
}

#[tokio::test]
async fn owner_selection_restart_after_failed_state_save_never_reshares_removed_file() {
    let raft = raft(1);
    let at = |name: &str| raft.dir.path().join(name);
    raft.hub.publish(["cert-en", "water-en"].map(String::from).into()).unwrap();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::OK);
    std::fs::create_dir(at("state/.hub.json.new")).unwrap();
    assert!(raft.hub.publish(["water-en".to_string()].into()).is_err());
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    std::fs::remove_dir(at("state/.hub.json.new")).unwrap();
    let hub = reopen_settings(&raft, &at("share"));
    hub.prepare();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::OK);
    assert!(!hub.lock().saved.selection.contains("cert-en"));
}

#[tokio::test]
async fn owner_selection_restart_older_settings_never_undo_successful_deselection() {
    let raft = raft(1);
    let at = |name: &str| raft.dir.path().join(name);
    raft.hub.publish(["cert-en", "water-en"].map(String::from).into()).unwrap();
    raft.hub.publish(["water-en".to_string()].into()).unwrap();
    std::fs::write(at("state/hub.json"), "damaged").unwrap();
    let hub = reopen_settings(&raft, &at("share"));
    hub.prepare();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::OK);
    assert!(!hub.lock().saved.selection.contains("cert-en"));
    hub.publish(["cert-en", "water-en"].map(String::from).into()).unwrap();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::OK, "explicit renewed choice remains possible");
}

#[tokio::test]
async fn owner_selection_restart_older_settings_and_lost_shelf_fail_closed() {
    let raft = raft(1);
    let at = |name: &str| raft.dir.path().join(name);
    raft.hub.publish(["cert-en", "water-en"].map(String::from).into()).unwrap();
    raft.hub.publish(["water-en".to_string()].into()).unwrap();
    std::fs::write(at("state/hub.json"), "damaged").unwrap();
    std::fs::remove_dir_all(at("share/shelves")).unwrap();
    let hub = reopen_settings(&raft, &at("share"));
    hub.prepare();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/en/").await.status(), StatusCode::OK);
    assert!(!hub.lock().saved.selection.contains("cert-en"));
}

#[tokio::test]
async fn owner_selection_restart_damaged_settings_does_not_auto_share_first_day_choice() {
    let raft = raft(1);
    let at = |name: &str| raft.dir.path().join(name);
    raft.hub.publish(["cert-en", "water-en"].map(String::from).into()).unwrap();
    raft.hub.publish(["water-en".to_string()].into()).unwrap();
    std::fs::write(at("state/hub.json"), "damaged").unwrap();
    std::fs::write(at("state/.hub.json.before"), "damaged").unwrap();
    let hub = reopen_settings(&raft, &at("share"));
    assert!(hub.lock().saved.owner.is_some(), "owner recovery remains possible");
    hub.prepare();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/en/").await.status(), StatusCode::OK);
}

#[tokio::test]
async fn owner_selection_restart_explicit_backup_restore_still_authorizes_its_choice() {
    let raft = raft(1);
    let at = |name: &str| raft.dir.path().join(name);
    raft.hub.publish(["cert-en".to_string()].into()).unwrap();
    let backup = raft.hub.pack().unwrap();
    raft.hub.publish(["water-en".to_string()].into()).unwrap();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    raft.hub.unpack(backup).unwrap();
    let hub = reopen_settings(&raft, &at("share"));
    hub.prepare();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::OK);
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn owner_selection_restart_failed_new_build_keeps_preceding_choice() {
    let raft = raft(1);
    let at = |name: &str| raft.dir.path().join(name);
    raft.hub.publish(["cert-en".to_string()].into()).unwrap();
    assert!(raft.hub.publish(["water-en", "missing-fixture"].map(String::from).into()).is_err());
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::OK);
    let hub = reopen_settings(&raft, &at("share"));
    hub.prepare();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::OK);
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn owner_selection_restart_failed_lost_file_save_preserves_pending_review() {
    let raft = raft(1);
    let at = |name: &str| raft.dir.path().join(name);
    raft.hub.publish(["food-en", "water-en"].map(String::from).into()).unwrap();
    let original = std::fs::read(at("docs/food-en.pdf")).unwrap();
    std::fs::remove_file(at("docs/food-en.pdf")).unwrap();
    std::fs::create_dir(at("state/.hub.json.new")).unwrap();
    assert!(raft.hub.change_own(|_| Ok(())).is_err());
    assert_eq!(raft.get("/file/food-en").await.status(), StatusCode::NOT_FOUND);
    std::fs::remove_dir(at("state/.hub.json.new")).unwrap();
    std::fs::write(at("docs/food-en.pdf"), original).unwrap();
    let hub = reopen_settings(&raft, &at("share"));
    hub.prepare();
    assert_eq!(raft.get("/file/food-en").await.status(), StatusCode::NOT_FOUND);
    assert!(hub.lock().saved.pending_selection.contains("food-en"));
}

#[tokio::test]
async fn owner_selection_restart_missing_authority_never_uses_older_guard() {
    let raft = raft(1);
    let at = |name: &str| raft.dir.path().join(name);
    raft.hub.publish(["cert-en", "water-en"].map(String::from).into()).unwrap();
    raft.hub.publish(["water-en".to_string()].into()).unwrap();
    assert!(at("state/.selection-authority.json.before").is_file());
    std::fs::remove_file(at("state/selection-authority.json")).unwrap();
    std::fs::write(at("state/hub.json"), "damaged").unwrap();
    let hub = reopen_settings(&raft, &at("share"));
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    hub.prepare();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/en/").await.status(), StatusCode::OK);
    hub.publish(["water-en".to_string()].into()).unwrap();
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::OK);
}

#[tokio::test]
async fn owner_selection_restart_authority_write_failure_keeps_old_shelf() {
    let raft = raft(1);
    let at = |name: &str| raft.dir.path().join(name);
    raft.hub.publish(["cert-en".to_string()].into()).unwrap();
    let before = std::fs::read(at("state/selection-authority.json")).unwrap();
    std::fs::create_dir(at("state/.selection-authority.json.new")).unwrap();
    assert!(raft.hub.publish(["water-en".to_string()].into()).is_err());
    assert_eq!(std::fs::read(at("state/selection-authority.json")).unwrap(), before);
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::OK);
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::NOT_FOUND);
    std::fs::remove_dir(at("state/.selection-authority.json.new")).unwrap();
    let hub = reopen_settings(&raft, &at("share"));
    hub.prepare();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::OK);
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn owner_selection_restart_authority_nonregular_is_not_overwritten() {
    let raft = raft(1);
    let at = |name: &str| raft.dir.path().join(name);
    raft.hub.publish(["cert-en".to_string()].into()).unwrap();
    std::fs::rename(at("state/selection-authority.json"), at("state/held-authority")).unwrap();
    std::os::unix::fs::symlink(at("state/held-authority"), at("state/selection-authority.json")).unwrap();
    let held = std::fs::read(at("state/held-authority")).unwrap();
    let hub = reopen_settings(&raft, &at("share"));
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    hub.prepare();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    assert!(std::fs::symlink_metadata(at("state/selection-authority.json")).unwrap().file_type().is_symlink());
    assert_eq!(std::fs::read(at("state/held-authority")).unwrap(), held);
    assert_eq!(raft.get("/en/").await.status(), StatusCode::OK);
}

#[tokio::test]
async fn owner_selection_restart_both_pending_writes_fail_still_prevents_reshare() {
    let raft = raft(1);
    let at = |name: &str| raft.dir.path().join(name);
    raft.hub.publish(["food-en", "water-en"].map(String::from).into()).unwrap();
    let original = std::fs::read(at("docs/food-en.pdf")).unwrap();
    std::fs::remove_file(at("docs/food-en.pdf")).unwrap();
    std::fs::create_dir(at("state/.hub.json.new")).unwrap();
    std::fs::create_dir(at("state/.selection-authority.json.new")).unwrap();
    assert!(raft.hub.change_own(|_| Ok(())).is_err());
    assert_eq!(raft.get("/file/food-en").await.status(), StatusCode::NOT_FOUND);
    assert!(at("share/hub-selection-uncertain").exists());
    std::fs::remove_dir(at("state/.hub.json.new")).unwrap();
    std::fs::remove_dir(at("state/.selection-authority.json.new")).unwrap();
    std::fs::write(at("docs/food-en.pdf"), original).unwrap();
    let hub = reopen_settings(&raft, &at("share"));
    hub.prepare();
    assert_eq!(raft.get("/file/food-en").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/en/").await.status(), StatusCode::OK);
    hub.publish(["food-en".to_string()].into()).unwrap();
    assert_eq!(raft.get("/file/food-en").await.status(), StatusCode::OK);
}

#[tokio::test]
async fn owner_selection_restart_review_legacy_newest_settings_cannot_revive_prior_deselection() {
    let raft = raft(1);
    let at = |name: &str| raft.dir.path().join(name);
    raft.hub.publish(["cert-en", "water-en"].map(String::from).into()).unwrap();
    let old = keep::load_json::<crate::hub::Saved>(&at("state/hub.json")).unwrap().into_option().unwrap();
    raft.hub.publish(["water-en".to_string()].into()).unwrap();
    let mut legacy = serde_json::to_value(&old).unwrap();
    legacy.as_object_mut().unwrap().remove("selection_guarded");
    keep::save_json(&at("state/hub.json"), &legacy, true).unwrap();
    std::fs::remove_file(at("state/selection-authority.json")).unwrap();
    let _ = std::fs::remove_file(at("state/.selection-authority.json.before"));
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    let hub = reopen_settings(&raft, &at("share"));
    hub.prepare();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::OK);
    hub.publish(["cert-en", "water-en"].map(String::from).into()).unwrap();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::OK);
}

#[tokio::test]
async fn owner_selection_restart_review_dual_write_and_withdrawal_failure_never_revives_lost_item() {
    let raft = raft(1);
    let at = |name: &str| raft.dir.path().join(name);
    raft.hub.publish(["food-en", "water-en"].map(String::from).into()).unwrap();
    let original = std::fs::read(at("docs/food-en.pdf")).unwrap();
    assert_eq!(raft.get("/file/food-en").await.status(), StatusCode::OK);
    std::fs::remove_file(at("docs/food-en.pdf")).unwrap();
    std::fs::create_dir(at("state/.hub.json.new")).unwrap();
    std::fs::create_dir(at("state/.selection-authority.json.new")).unwrap();
    std::fs::create_dir(at("share/previous")).unwrap();
    assert!(raft.hub.change_own(|_| Ok(())).is_err());
    assert_eq!(raft.get("/file/food-en").await.status(), StatusCode::NOT_FOUND);
    // No private write or withdrawal reached current. The original hard link
    // still exists. The file returns before the next startup.
    assert!(shelf::Shelf::open(&at("share/current")).unwrap().get("food-en").is_some());
    std::fs::remove_dir(at("state/.hub.json.new")).unwrap();
    std::fs::remove_dir(at("state/.selection-authority.json.new")).unwrap();
    std::fs::remove_dir(at("share/previous")).unwrap();
    std::fs::write(at("docs/food-en.pdf"), original).unwrap();
    let hub = reopen_settings(&raft, &at("share"));
    hub.prepare();
    assert_eq!(raft.get("/file/food-en").await.status(), StatusCode::NOT_FOUND);
    assert!(hub.lock().saved.pending_selection.contains("food-en"));
    assert_eq!(raft.get("/en/").await.status(), StatusCode::OK);
    hub.publish(["food-en".to_string()].into()).unwrap();
    assert_eq!(raft.get("/file/food-en").await.status(), StatusCode::OK);
}

#[tokio::test]
async fn owner_selection_restart_review_failed_withdrawal_restricts_warmed_guest_immediately() {
    let raft = raft(1);
    let at = |name: &str| raft.dir.path().join(name);
    raft.hub.publish(["food-en", "water-en"].map(String::from).into()).unwrap();
    assert_eq!(raft.get("/file/food-en").await.status(), StatusCode::OK);
    std::fs::remove_file(at("docs/food-en.pdf")).unwrap();
    std::fs::create_dir(at("share/previous")).unwrap();
    assert!(raft.hub.change_own(|_| Ok(())).is_err());
    assert!(raft.hub.lock().saved.pending_selection.contains("food-en"));
    assert!(shelf::Shelf::open(&at("share/current")).unwrap().get("food-en").is_some());
    assert_eq!(raft.get("/file/food-en").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/en/").await.status(), StatusCode::OK);
    std::fs::remove_dir(at("share/previous")).unwrap();
    raft.hub.change_own(|_| Ok(())).unwrap();
    assert_eq!(raft.get("/file/food-en").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::OK);
}

#[tokio::test]
async fn owner_selection_restart_review_explicit_restore_under_read_restriction_is_preserved() {
    let raft = raft(1);
    let at = |name: &str| raft.dir.path().join(name);
    raft.hub.publish(["cert-en".to_string()].into()).unwrap();
    let backup = raft.hub.pack().unwrap();
    raft.hub.publish(["water-en".to_string()].into()).unwrap();
    std::fs::write(at("share/hub-state-unreadable"), "").unwrap();
    raft.hub.unpack(backup).unwrap();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    let hub = reopen_settings(&raft, &at("share"));
    hub.prepare();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::OK);
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn owner_selection_restart_review_explicit_restore_supersedes_uncertain_lost_intent() {
    let raft = raft(1);
    let at = |name: &str| raft.dir.path().join(name);
    raft.hub.publish(["cert-en".to_string()].into()).unwrap();
    let backup = raft.hub.pack().unwrap();
    raft.hub.publish(["water-en".to_string()].into()).unwrap();
    std::fs::write(at("share/hub-selection-uncertain"), "").unwrap();
    raft.hub.unpack(backup).unwrap();
    assert!(!at("share/hub-selection-uncertain").exists());
    assert!(at("share/hub-state-unreadable").exists());
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    let hub = reopen_settings(&raft, &at("share"));
    hub.prepare();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::OK);
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn owner_selection_restart_review_legacy_indeterminate_shelf_history_is_not_first_start() {
    let raft = raft(1);
    let at = |name: &str| raft.dir.path().join(name);
    raft.hub.publish(["cert-en", "water-en"].map(String::from).into()).unwrap();
    let old = keep::load_json::<crate::hub::Saved>(&at("state/hub.json")).unwrap().into_option().unwrap();
    let mut legacy = serde_json::to_value(&old).unwrap();
    legacy.as_object_mut().unwrap().remove("selection_guarded");
    keep::save_json(&at("state/hub.json"), &legacy, true).unwrap();
    std::fs::remove_file(at("state/selection-authority.json")).unwrap();
    let _ = std::fs::remove_file(at("state/.selection-authority.json.before"));
    std::fs::remove_dir_all(at("share/shelves")).unwrap();
    let hub = reopen_settings(&raft, &at("share"));
    hub.prepare();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/en/").await.status(), StatusCode::OK);
}

#[tokio::test]
async fn owner_selection_restart_review_legacy_missing_authority_under_restriction_is_not_proof() {
    let raft = raft(1);
    let at = |name: &str| raft.dir.path().join(name);
    raft.hub.publish(["cert-en", "water-en"].map(String::from).into()).unwrap();
    let old = keep::load_json::<crate::hub::Saved>(&at("state/hub.json")).unwrap().into_option().unwrap();
    let mut legacy = serde_json::to_value(&old).unwrap();
    legacy.as_object_mut().unwrap().remove("selection_guarded");
    keep::save_json(&at("state/hub.json"), &legacy, true).unwrap();
    std::fs::remove_file(at("state/selection-authority.json")).unwrap();
    let _ = std::fs::remove_file(at("state/.selection-authority.json.before"));
    std::fs::write(at("share/hub-state-unreadable"), "").unwrap();
    let hub = reopen_settings(&raft, &at("share"));
    assert!(hub.lock().saved.pending_selection.contains("cert-en"));
    hub.prepare();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/en/").await.status(), StatusCode::OK);
    hub.publish(["water-en".to_string()].into()).unwrap();
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::OK);
}

#[tokio::test]
async fn owner_selection_restart_review_reopened_narrower_authority_restricts_before_prepare() {
    let raft = raft(1);
    let at = |name: &str| raft.dir.path().join(name);
    raft.hub.publish(["cert-en", "water-en"].map(String::from).into()).unwrap();
    let old = shelf::Shelf::open(&at("share/current")).unwrap();
    let held = at("share/held-old-revision");
    std::fs::rename(&old.dir, &held).unwrap();
    raft.hub.publish(["water-en".to_string()].into()).unwrap();
    std::fs::rename(&held, &old.dir).unwrap();
    std::fs::remove_file(at("share/current")).unwrap();
    std::os::unix::fs::symlink(Path::new("shelves").join(&old.manifest.rev), at("share/current")).unwrap();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::OK);
    let hub = reopen_settings(&raft, &at("share"));
    assert!(at("share/hub-state-unreadable").exists());
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/en/").await.status(), StatusCode::OK);
    hub.prepare();
    assert_eq!(raft.get("/file/cert-en").await.status(), StatusCode::NOT_FOUND);
    assert_eq!(raft.get("/file/water-en").await.status(), StatusCode::OK);
}

#[tokio::test]
async fn checksum_whole_rejects_before_import() {
    use sha2::{Digest, Sha256};
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let bytes = b"%PDF-1.7 fictional";
    let digest = liferaft_core::hex(&Sha256::digest(bytes));
    let send = async |expected: &str| {
        let fields = [("key", &key[..]), ("sha256", expected)];
        let r = raft.upload_named("/library/own", &cookie, &fields, ("Bay.pdf", bytes)).await;
        location(&r).to_string()
    };
    assert_eq!(send(&"0".repeat(64)).await, "/library/own?problem=own-mismatch");
    assert_eq!(send("bad").await, "/library/own?problem=own-digest");
    assert_eq!(send(&"g".repeat(64)).await, "/library/own?problem=own-digest");
    let duplicate = [("key", &key[..]), ("sha256", ""), ("sha256", &digest)];
    let r = raft.upload_named("/library/own", &cookie, &duplicate, ("Bay.pdf", bytes)).await;
    assert_eq!(location(&r), "/library/own?problem=own-digest");
    assert!(!raft.dir.path().join("own/Bay.pdf").exists());
    assert_eq!(send(&digest.to_ascii_uppercase()).await, "/library/own?done=own-checked");
    assert_eq!(raft.get("/file/own-bay").await.status(), 404);
    assert_eq!(send(&digest).await, "/library/own?problem=own-taken");
    assert_eq!(std::fs::read(raft.dir.path().join("own/Bay.pdf")).unwrap(), bytes);
}

#[tokio::test]
async fn checksum_resume_checks_prefix_and_binds_expectation() {
    use sha2::{Digest, Sha256};
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let k = ("key", &key[..]);
    let bytes = b"%PDF-abc";
    let digest = liferaft_core::hex(&Sha256::digest(bytes));
    let begin = async |expected: &str| {
        let fields = [k, ("name", "Bay.pdf"), ("size", "8"), ("sha256", expected)];
        let r = raft.send("/library/own/begin", &cookie, &fields).await;
        serde_json::from_str::<serde_json::Value>(&text(r).await).unwrap()
    };
    assert!(begin("invalid").await["problem"].is_string());
    let first = begin(&digest).await;
    let id = first["id"].as_str().unwrap();
    let piece = async |at: usize, data: &[u8]| {
        let path = format!("/library/own/part/{id}/{at}");
        assert_eq!(raft.piece(&path, &cookie, &key, data).await.status(), 200);
    };
    let finish = async || {
        let r = raft.send(&format!("/library/own/end/{id}"), &cookie, &[k]).await;
        serde_json::from_str::<serde_json::Value>(&text(r).await).unwrap()
    };
    piece(0, b"%PDF-x").await;
    let page = text(raft.see("/library/own", &cookie).await).await;
    assert!(page.contains("enter the same SHA-256") && page.contains("name=\"sha256\""));
    assert!(begin("").await["problem"].is_string());
    assert!(begin(&"0".repeat(64)).await["problem"].is_string());
    assert_eq!(begin(&digest.to_ascii_uppercase()).await["have"], 6);
    piece(6, b"bc").await;
    assert!(finish().await["problem"].as_str().unwrap().contains("did not match"));
    assert!(!raft.dir.path().join("own/Bay.pdf").exists());
    assert_eq!(begin(&digest).await["have"], 0);
    piece(0, bytes).await;
    assert_eq!(finish().await["checked"], true);
    assert_eq!(raft.get("/file/own-bay").await.status(), 404);
    assert_eq!(std::fs::read(raft.dir.path().join("own/Bay.pdf")).unwrap(), bytes);
}

#[tokio::test]
async fn checksum_whole_bounds_text_and_file_parts() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let send = async |parts: &[(&str, &[u8])]| {
        let mut body = Vec::new();
        for (name, data) in parts {
            body.extend(format!("--sea\r\ncontent-disposition: form-data; name=\"{name}\"\r\n\r\n").as_bytes());
            body.extend_from_slice(data);
            body.extend_from_slice(b"\r\n");
        }
        body.extend_from_slice(b"--sea--\r\n");
        let request = Request::post("/library/own")
            .header("host", "raft:8443")
            .header("origin", "https://raft:8443")
            .header("content-type", "multipart/form-data; boundary=sea")
            .header("cookie", &cookie);
        location(&raft.dashboard(request.body(Body::from(body)).unwrap()).await).to_string()
    };
    let k = ("key", key.as_bytes());
    let file = ("file\"; filename=\"Bay.pdf", &b"%PDF-1.7 example"[..]);
    let title = ("title", &b"Bay"[..]);
    for parts in [
        vec![("title", &[b'x'; 4097][..]), k, file],
        vec![k, title, title, file],
        vec![k, k, file],
        vec![k, ("title", &[0xff][..]), file],
        vec![k, ("file", &b"Bay.pdf"[..]), file],
        vec![k, ("extra", &b"ignored"[..]), file],
        vec![k, file, file],
        vec![k, file, title],
        vec![k, title],
        vec![file, k],
    ] {
        assert!(send(&parts).await.starts_with("/library/own?problem="));
        assert!(everything_in(&raft.dir.path().join("own")).is_empty());
    }
    let valid = [k, ("title", &[b'x'; 4096][..]), ("sha256", &b""[..]), ("language", &b"en"[..]), file];
    let own = raft.dir.path().join("own");
    let blocked = own.join(".list.json.new");
    std::fs::create_dir(&blocked).unwrap();
    assert_eq!(send(&valid).await, "/library/own?problem=save");
    assert!(everything_in(&own).is_empty());
    std::fs::remove_dir(blocked).unwrap();
    assert_eq!(send(&valid).await, "/library/own?done=own-added");
    assert_eq!(raft.get("/file/own-bay").await.status(), 404);
}

#[tokio::test]
async fn first_private_pdf_can_be_shared_and_withdrawn_without_erasing_it() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let before = raft.hub.lock().saved.selection.clone();
    let pdf = b"%PDF-1.7 fictional trail notes";
    let file = "/file/own-trailbook";
    let doc = "/en/doc/own-trailbook";
    let title = "Juniper trailbook";
    let fields = [("key", key.as_str()), ("title", title), ("language", "en")];
    let added = raft.upload_named("/library/own", &cookie, &fields, ("trailbook.pdf", pdf)).await;
    assert_eq!(location(&added), "/library/own?done=own-added");
    assert_eq!(raft.hub.lock().saved.selection, before);

    let check = async |shared: bool| {
        let owner = text(raft.see("/library/own", &cookie).await).await;
        let row = owner.split_once(title).unwrap().1.split_once("<details>").unwrap().0;
        assert!(row.contains(if shared { ", selected for guests" } else { ", private" }), "{row}");
        assert!(owner.contains("Check the actual guest page to confirm access."));
        assert!(owner.contains("Check guest access after removal. Previously downloaded copies remain on other devices."));
        assert!(!owner.contains("Guests lose it too"));
        assert_eq!(text(raft.see(file, &cookie).await).await.as_bytes(), pdf);
        for cold in [false, true] {
            let get = async |path: &str| {
                if cold { cold_guest_response(&raft, path).await } else { raft.get(path).await }
            };
            let status = if shared { StatusCode::OK } else { StatusCode::NOT_FOUND };
            let response = get(file).await;
            assert_eq!(response.status(), status);
            if shared {
                assert_eq!(response.into_body().collect().await.unwrap().to_bytes().as_ref(), pdf);
            }
            assert_eq!(get(doc).await.status(), status);
            for path in ["/en/books", "/en/guides", "/en/search?q=juniper"] {
                let response = get(path).await;
                assert_eq!(response.status(), StatusCode::OK);
                let html = text(response).await;
                assert_eq!(html.contains(title), shared, "{path}");
                assert_eq!(html.contains(doc), shared, "{path}");
            }
            assert_eq!(get("/file/guide-en").await.status(), StatusCode::OK);
        }
    };
    check(false).await;
    for share in [true, false] {
        let page = text(raft.see("/share", &cookie).await).await;
        let checkbox = r#"name="item" value="own-trailbook""#;
        assert!(page.contains(&format!("{checkbox}{}", if share { ">" } else { " checked>" })));
        let mut fields = vec![("key", key.as_str()), ("rev", value(&page, "rev"))];
        fields.extend(before.iter().map(|item| ("item", item.as_str())));
        if share {
            fields.push(("item", "own-trailbook"));
        }
        assert_eq!(location(&raft.send("/share", &cookie, &fields).await), "/share?done=shared");
        check(share).await;
    }
    assert_eq!(raft.hub.lock().saved.selection, before);
    let hub = reopen_settings(&raft, &raft.dir.path().join("share"));
    hub.prepare();
    assert_eq!(hub.lock().saved.selection, before);
    assert_eq!(cold_guest_response(&raft, file).await.status(), StatusCode::NOT_FOUND);
    assert_eq!(std::fs::read(raft.dir.path().join("own/trailbook.pdf")).unwrap(), pdf);
}

#[tokio::test]
async fn inventory_manual_disable_failure_closes_and_reports_uncertainty() {
    use crate::hub::supply_module::Source;
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let path = "/hub/modules/supplies";
    let change = async |revision: &str, source: &str| {
        raft.send(path, &cookie, &[("key", &key), ("inventory_revision", revision), ("source", source)]).await
    };
    assert_eq!(location(&change("0", "external").await), "/hub#inventory");
    assert_eq!(location(&change("1", "manual").await), "/hub#inventory");
    let state = raft.dir.path().join("state");
    let choice = state.join("supplies-module.json");
    let before = std::fs::read(&choice).unwrap();
    let obstacle = state.join(".supplies-module.json.before");
    std::fs::rename(&obstacle, state.join("fixture-previous")).unwrap();
    std::fs::create_dir(&obstacle).unwrap();
    std::fs::write(obstacle.join("fixture"), b"occupied").unwrap();
    let response = change("2", "disabled").await;
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    let message = text(response).await;
    assert!(message.contains("could not be confirmed") && !message.contains("saved"));
    assert_eq!(std::fs::read(choice).unwrap(), before);
    assert_eq!(raft.hub.inventory.view(), (Source::Disabled, None));
    let hub = raft.see("/hub", &cookie).await;
    assert_eq!(hub.headers()[header::CACHE_CONTROL], "no-store");
    let page = text(hub).await;
    assert!(page.contains("may change after restart") && !page.contains("Save inventory choice"));
    assert_eq!(location(&raft.see("/supplies", &cookie).await), "/hub#inventory");
    for route in [path, DESK_SETTING, "/supplies", "/incident", "/incident/notebook"] {
        assert_eq!(raft.get(route).await.status(), StatusCode::NOT_FOUND);
    }
    let restarted = reopen_settings(&raft, &raft.dir.path().join("share"));
    assert_eq!(restarted.inventory.view(), (Source::Disabled, None));
    assert!(restarted.inventory.change(0, Source::Manual).is_err());
}

#[tokio::test]
async fn owner_reading_status_separates_the_local_copy_from_reader_availability() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let mut zim = vec![7_u8; 9000];
    zim[..4].copy_from_slice(b"ZIM\x04");
    zim[72..80].copy_from_slice(&8984_u64.to_le_bytes());
    let epub = b"PK\x03\x04 ... META-INF/container.xml ...";
    for file in [("hollow.epub", &epub[..]), ("lessons.zim", &zim[..]), ("workbook.pdf", b"%PDF-1.7 Test")] {
        let added = raft.upload_named("/library/own", &cookie, &[("key", &key)], file).await;
        assert_eq!(location(&added), "/library/own?done=own-added");
    }
    let shelf = raft.dir.path().join("share/current/shelf.json");
    let snapshot = || (raft.hub.lock().saved.selection.clone(), std::fs::read(&shelf).unwrap());
    let before = snapshot();
    let view = async |path: &str| {
        let response = raft.see(path, &cookie).await;
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        text(response).await
    };
    let link = "href=\"/file/own-hollow\"";
    let listing = view("/library").await;
    assert!(listing.contains(link));
    let book = raft.hub.library().catalog.get("own-hollow").unwrap().path.clone();
    let backup = book.with_extension("tmp");
    std::fs::rename(&book, &backup).unwrap();
    for path in ["/library", "/library?q=hollow"] {
        let missing = view(path).await;
        assert!(!missing.contains(link), "stale link on {path}");
        assert!(missing.contains("Local file unavailable") && missing.contains("hollow"));
    }
    std::fs::rename(&backup, &book).unwrap();
    assert!(view("/library?q=hollow").await.contains(link));
    std::fs::write(&book, b"short").unwrap();
    let changed = view("/library").await;
    assert!(!changed.contains(link) && changed.contains("Size differs from the last scan"));
    assert!(listing.contains("EPUB") && listing.contains("offline EPUB reader"));
    assert!(listing.contains("PDF") && listing.contains("offline PDF reader"));
    assert!(listing.contains("ZIM") && listing.contains("Kiwix reader status unknown"));
    assert!(!listing.contains("/viewer") && !listing.contains("/file/archive-lessons"));
    assert_eq!(snapshot(), before);
    let guest = raft.page("/en/books").await;
    assert!(!guest.contains("hollow") && !guest.contains("lessons") && !guest.contains("workbook"));
    assert_eq!(raft.get("/file/own-hollow").await.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn owner_reading_status_respects_card_warnings_and_guest_reader_is_separate() {
    let raft = raft(1);
    let (cookie, key) = raft.sign_in(PASSWORD).await.unwrap();
    let mut zim = vec![7_u8; 9000];
    zim[..4].copy_from_slice(b"ZIM\x04");
    zim[72..80].copy_from_slice(&8984_u64.to_le_bytes());
    for file in [("lesson.zim", &zim[..]), ("primer.pdf", b"%PDF-1.7 Test")] {
        let added = raft.upload_named("/library/own", &cookie, &[("key", &key)], file).await;
        assert_eq!(location(&added), "/library/own?done=own-added");
    }
    raft.share_also("archive-lesson", &cookie, &key).await;
    let selection = raft.hub.lock().saved.selection.clone();
    assert!(raft.hub.look_at_the_library(false).is_empty());
    let view = async || text(raft.see("/library", &cookie).await).await;
    let page = view().await;
    assert!(page.contains("selected for guests") && !page.contains("shared with guests"));
    assert!(page.contains("If listed, open an article offline from guest Books"));
    assert!(page.contains("If there is no link, check guest sharing and the Kiwix reader"));
    assert!(!page.contains("A missing guest link means the reader is unavailable"));
    assert!(raft.page("/en/books").await.contains("Archives without a link"));
    let file = raft.hub.library().catalog.get("own-primer").unwrap().path.clone();
    let modified = file.metadata().unwrap().modified().unwrap();
    std::fs::write(&file, b"%PDF-1.7 Diff").unwrap();
    std::fs::File::options().write(true).open(&file).unwrap().set_modified(modified).unwrap();
    raft.hub.check.ask();
    assert_eq!(raft.hub.look_at_the_library(true), ["own/primer.pdf"]);
    let bad = view().await;
    assert!(bad.contains("Last file check reported damage or loss") && !bad.contains("/file/own-primer"));
    assert_eq!(raft.hub.lock().saved.selection, selection);
}
