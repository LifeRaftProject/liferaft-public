//! The owner's dashboard.
//!
//! Every page needs a signed-in browser, and every change needs a key that
//! only this site's own forms contain.

mod announce;
mod answers;
mod check;
mod checklists;
mod command;
mod device;
mod entry;
mod free_books;
mod group;
mod incident;
pub(crate) mod keyboard;
mod media;
pub(crate) mod messages;
mod mode;
mod own;
pub(crate) mod radios;
mod report;
mod setup;
mod steps;
mod supplies;
mod vault;

use crate::apps;
use crate::brand;
use crate::guest::is_file;
use crate::hub::{Hub, IDLE};
use crate::map::{self, Asked as AskedMap, Start, Wish};
use crate::tls::Certificates;
use crate::web::{self, Download, Peer, Piece};
use axum::Router;
use axum::extract::{Form, Path, Query, Request, State};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use axum::middleware::Next;
use axum::response::Response;
use axum::routing::{get, post};
use liferaft_core::access::{Proof, SignedIn, WeakPassword, acceptable, same_secret};
use liferaft_core::bulletin::{Draft, Problem};
use liferaft_core::catalog::{Item, Kind};
use liferaft_core::content::{Content, Group};
use liferaft_core::control::{Answer, Ask, Happened, No, Opening, Secret, Status};
use liferaft_core::health::{self, Finding, Level};
use liferaft_core::lang::{Lang, doc_lang};
use liferaft_core::locale::{Country, Units};
use liferaft_core::net::{self, MINUTES, Psk, Zone};
use liferaft_core::qr;
use liferaft_core::ready::{self, Day, Ready, When};
use liferaft_core::shelf::Selection;
use minijinja::value::Serde;
use minijinja::{Value, context};
use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

pub struct Owner {
    pub hub: Arc<Hub>,
    /// Names this dashboard answers to. The first is its number, which works
    /// even where nobody knows the names.
    pub hosts: Vec<String>,
    /// Where the owner's phone can see what guests see.
    pub guest_link: String,
    /// Set only when trying Life Raft on a computer: the password to show.
    pub preview: Option<String>,
    /// What encrypts the dashboard. The preview does without.
    pub certificates: Option<Arc<Certificates>>,
    pub radios: crate::radio::Line,
    /// Where the part for radios keeps its copies.
    pub radio_copies: Option<std::path::PathBuf>,
    /// The part that checks in with Life Raft Command.
    pub link: crate::link::Line,
}

type App = State<Arc<Owner>>;
type Fields = BTreeMap<String, String>;

const COOKIE: &str = "__Host-liferaft";
/// Remembers on a phone that it has gone on from the plain address to the
/// dashboard. It says which certificate the hub had then, and nothing else.
const WAY: &str = "liferaft-way";

pub fn router(owner: Arc<Owner>) -> Router {
    let private = Router::new()
        .route("/", get(now))
        .route("/guests/open", post(open_guests))
        .route("/guests/close", post(close_guests))
        .route("/clock", post(check_clock))
        .route("/share", get(share).post(save_share))
        .route("/notices", get(notices).post(post_notice))
        .route("/notices/remove", post(remove_notice))
        .route("/notices/from-radio", post(notice_from_radio))
        .route("/library", get(library))
        .route("/map", get(street_map))
        .route("/map/paper", get(map_on_paper))
        .route("/map/{version}/picture", get(picture))
        .route("/map/start", post(change_start))
        .route("/map/{version}/{z}/{x}/{y}", get(square))
        .route("/file/{key}", get(file))
        .route("/label", get(label))
        .route("/certificate", get(async |State(owner): App, who: Who| owner.certificate_page(Some(&who))))
        .route("/settings", get(settings))
        .route("/settings/password", post(change_password))
        .route("/settings/wifi", post(change_wifi))
        .route("/settings/welcome", post(change_welcome))
        .route("/settings/screen-messages", post(change_screen_messages))
        .merge(entry::routes())
        .merge(command::routes())
        .merge(device::routes())
        .merge(report::routes())
        .merge(mode::routes())
        .merge(radios::routes())
        .merge(messages::routes())
        .merge(announce::routes())
        .merge(answers::routes())
        .merge(group::routes())
        .merge(own::routes())
        .merge(free_books::routes())
        .merge(media::routes())
        .merge(incident::routes())
        .merge(check::routes())
        .merge(checklists::routes())
        .merge(supplies::routes())
        .merge(vault::routes())
        .merge(setup::routes())
        .layer(axum::middleware::from_fn_with_state(Arc::clone(&owner), signed_in));
    Router::new()
        .merge(entry::open_routes())
        .route("/static/{version}/{*name}", get(static_file))
        .merge(brand::routes(brand::Kept::Dashboard))
        .route("/life-raft-hub.crt", get(certificate))
        .route("/terms/{name}", get(terms))
        .merge(private)
        .fallback(async || web::redirect("/"))
        .layer(axum::middleware::from_fn_with_state(Arc::clone(&owner), door))
        .with_state(owner)
}

/// What answers on the unencrypted port: only the way to the real dashboard,
/// and the phone apps, which anybody may see and which phones check themselves.
pub fn way_in(owner: Arc<Owner>) -> Router {
    Router::new()
        .route("/", get(plain_home))
        .route("/go", get(go_on))
        .route("/life-raft-hub.crt", get(certificate))
        .route("/apps", get(async |State(owner): App| owner.phone_page(None)))
        .route("/apps/{key}", get(plain_app))
        .route("/terms/{name}", get(terms))
        .route("/static/{version}/{*name}", get(static_file))
        .merge(brand::routes(brand::Kept::Dashboard))
        .fallback(async |State(owner): App| owner.certificate_page(None))
        .with_state(owner)
}

/// Where http://liferaft/ leads on the private Wi-Fi. A phone that has gone on
/// from here before goes straight to the dashboard, unless the hub has another
/// certificate by now, which has to be explained again.
async fn plain_home(State(owner): App, headers: HeaderMap) -> Response {
    let mark = owner.mark();
    if mark.is_some() && cookie(&headers, WAY) == mark {
        return web::redirect(&owner.secure(&headers));
    }
    owner.certificate_page(None)
}

async fn go_on(State(owner): App, headers: HeaderMap) -> Response {
    let mut r = web::redirect(&owner.secure(&headers));
    let mark = owner.mark().unwrap_or_default();
    // Browsers keep nothing for longer than 400 days.
    if let Ok(v) = HeaderValue::from_str(&format!("{WAY}={mark}; Path=/; HttpOnly; SameSite=Lax; Max-Age=34560000")) {
        r.headers_mut().insert(header::SET_COOKIE, v);
    }
    r
}

/// Also open without a password: every phone sees it anyway.
async fn certificate(State(owner): App) -> Response {
    owner.certificates.as_ref().map_or_else(|| web::redirect("/"), |c| web::certificate(c.authority()))
}

fn text(headers: &HeaderMap, name: header::HeaderName) -> &str {
    headers.get(name).and_then(|v| v.to_str().ok()).unwrap_or("")
}

/// Only answers under its own name, and only takes forms from its own pages.
async fn door(State(owner): App, request: Request, next: Next) -> Response {
    if !web::is_ours(request.headers(), &owner.hosts) {
        return web::html(StatusCode::MISDIRECTED_REQUEST, "This is not the address of the dashboard.".into());
    }
    let host = text(request.headers(), header::HOST);
    let from = text(request.headers(), header::ORIGIN);
    let foreign = from.split_once("://").is_none_or(|(_, h)| h != host);
    if request.method() != Method::GET && request.method() != Method::HEAD && foreign {
        return web::html(
            StatusCode::FORBIDDEN,
            "<!doctype html><p>That form did not come from this dashboard. <a href=\"/\">Open the dashboard</a> and try again.</p>".into(),
        );
    }
    if owner.hub.state_unreadable() {
        return web::html(
            StatusCode::SERVICE_UNAVAILABLE,
            "<!doctype html><h1>Saved hub settings cannot be read</h1><p>Settings have not been replaced. Make the memory card readable and restart the hub to try again.</p>".into(),
        );
    }
    next.run(request).await
}

fn cookie(headers: &HeaderMap, name: &str) -> Option<String> {
    let cookies = headers.get_all(header::COOKIE).iter().filter_map(|v| v.to_str().ok()).flat_map(|v| v.split(';'));
    cookies.filter_map(|c| c.trim().split_once('=')).find(|(k, _)| *k == name).map(|(_, v)| v.to_string())
}

fn token(headers: &HeaderMap) -> Option<String> {
    cookie(headers, COOKIE)
}

fn with_cookie(mut r: Response, value: &str, seconds: u32) -> Response {
    let cookie = format!("{COOKIE}={value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age={seconds}");
    if let Ok(v) = HeaderValue::from_str(&cookie) {
        r.headers_mut().insert(header::SET_COOKIE, v);
    }
    r
}

/// Lets signed-in browsers through. After a one-time code, only the page to
/// choose a password is open.
async fn signed_in(State(owner): App, mut request: Request, next: Next) -> Response {
    // What a page asks for by itself keeps nobody signed in.
    let used = !request.headers().contains_key("x-quiet");
    let who = token(request.headers()).and_then(|t| owner.hub.lock().sessions.check(&t, used, Instant::now()));
    let path = request.uri().path();
    let Some(who) = who else {
        // Afterwards the browser goes on to the page that it wanted.
        let to = Some(entry::local(path)).filter(|to| *to != "/" && request.method() == Method::GET);
        return web::redirect(&to.map_or("/signin".into(), |to| format!("/signin?to={}", web::encode(to))));
    };
    // On a new card a backup can bring the old password back.
    let first_steps = ["/settings", "/settings/password", "/signout", "/awake", "/hub/restore"];
    if who.must_change && !first_steps.contains(&path) {
        return web::redirect("/settings");
    }
    request.extensions_mut().insert(who);
    next.run(request).await
}

type Who = axum::Extension<SignedIn>;

impl Owner {
    fn page(&self, who: Option<&SignedIn>, tab: &str, template: &str, query: Option<&Fields>, more: Value) -> Response {
        let said = |key: &str, table: &[(&str, &'static str)]| {
            let code = query.and_then(|q| q.get(key))?;
            table.iter().find(|(c, _)| c == code).map(|(_, t)| *t)
        };
        let site = self.hub.site();
        let (inventory_source, inventory_revision) = self.hub.inventory.view();
        let (incident_enabled, incident_revision) = self.hub.incident.view();
        let base = context! {
            incident_enabled,
            incident_revision,
            inventory_manual => inventory_source == crate::hub::supply_module::Source::Manual,
            inventory_external => inventory_source == crate::hub::supply_module::Source::External,
            inventory_revision,
            static => web::static_base(),
            key => who.map(|w| w.form_key.clone()),
            must_change => who.is_some_and(|w| w.must_change),
            // Whether the password was typed a short while ago. Forms that
            // could lock the owner out or give away keys ask for it first.
            fresh => who.is_some_and(|w| w.fresh),
            signed_in_for => who.map(|w| w.left),
            preview => self.preview.is_some(),
            // For the few parts that guests see as well.
            t => site.words(Lang::En),
            tab,
        };
        // A page can bring its own list of problems.
        let usual = context! {
            done => said("done", &DONE),
            problems => said("problem", &PROBLEMS).into_iter().collect::<Vec<_>>(),
        };
        match site.render(template, context! { ..base, ..more, ..usual }) {
            Ok(text) => web::html(StatusCode::OK, text),
            Err(e) => {
                eprintln!("dashboard page failed: {e}");
                web::html(StatusCode::INTERNAL_SERVER_ERROR, "This page could not be shown.".into())
            }
        }
    }

    fn certificate_page(&self, who: Option<&SignedIn>) -> Response {
        let fingerprint = self.certificates.as_ref().map_or_else(String::new, |c| c.fingerprint());
        let secure = format!("https://{}/", self.hosts[0]);
        let apps = self.hub.library().catalog.iter().any(|i| i.kind == Kind::App);
        let more = context! { secure, short => format!("http://{}/", net::SHORT_NAME), fingerprint, apps };
        self.page(who, "settings", "owner/secure.html", None, more)
    }

    /// The encrypted dashboard. Somebody who came by the short name stays with
    /// it, if the hub's certificate can vouch for it.
    fn secure(&self, headers: &HeaderMap) -> String {
        let vouched = self.certificates.as_ref().is_some_and(|c| c.has_short_name());
        let short = vouched && web::name_of(headers).eq_ignore_ascii_case(net::SHORT_NAME);
        format!("https://{}/", if short { net::SHORT_NAME } else { &self.hosts[0] })
    }

    /// Tells one certificate from another.
    fn mark(&self) -> Option<String> {
        self.certificates.as_ref().map(|c| c.fingerprint().replace(':', "").chars().take(16).collect())
    }

    /// How a phone gets the app for a radio. Nobody has to sign in for it on
    /// the unencrypted port, where phones also don't mind the certificate.
    fn phone_page(&self, who: Option<&SignedIn>) -> Response {
        let site = self.hub.site();
        let more = context! {
            t => site.words(Lang::En),
            apps => apps::list(&site.content, self.hub.library().catalog.iter(), Lang::En),
            files => if who.is_some() { "/file/" } else { "/apps/" },
            address => self.certificates.as_ref().map(|_| format!("http://{}/apps", net::SHORT_NAME)),
        };
        self.page(who, "radios", "owner/phone.html", None, more)
    }

    async fn settings_page(
        self: Arc<Self>,
        who: SignedIn,
        others: usize,
        q: Option<Fields>,
        problem: Option<String>,
    ) -> Response {
        let made = tokio::task::spawn_blocking(move || {
            let mut more = context! { others, ..settings_now(&self) };
            if let Some(why) = problem {
                more = context! { problems => vec![why], ..more };
            }
            self.page(Some(&who), "settings", "owner/settings.html", q.as_ref(), more)
        });
        made.await.unwrap_or_else(|_| web::redirect("/"))
    }
}

const DONE: [(&str, &str); 28] = [
    ("setup", "Saved. The hub goes by your answers from now on."),
    ("command-joining", "The hub looks for Command now. Leave this page open."),
    ("command-left", "The hub has forgotten Command. In Command, remove this hub from the list as well."),
    ("command-asked", "The hub checks in now."),
    ("on", "Let people scan the codes below, or print the card."),
    ("off", "Everyone who had joined is disconnected."),
    ("shared", "Saved. Guests see the new selection from now on."),
    ("posted", "The notice is up."),
    ("removed", "The notice is down."),
    ("clock", "The clock is right. Guests no longer see a warning about times."),
    ("password", "The password is changed. Sign in with the new one."),
    ("wifi", "The private Wi-Fi has its new password."),
    ("saved", "Saved."),
    ("idle", "Nobody touched the dashboard for a while, so the hub has signed you out."),
    ("others", "All other browsers are signed out."),
    ("update", "The update is on the hub and will be tried at the next start. Restart the hub when nobody needs it."),
    ("back", "The hub leaves its updates out from the next start on. Restart it when nobody needs it."),
    ("noted", "Good. The old version goes on as before."),
    ("door-open", "The maintenance door is open for that key."),
    ("door-closed", "The maintenance door is closed."),
    ("saver", "Saved. The hub changes over within half a minute."),
    ("start", "Saved. Distances on the map count from there now."),
    ("mode", "Changed. What fits this mode stands at the top now."),
    ("normal", "Back to normal. Everything works the way you set it up."),
    ("own-checked", "The file matched the SHA-256 you supplied at upload. Review guest access on the Share page."),
    ("own-added", "It is in the library. Guests see it after you tick it on the Share page."),
    ("own-removed", "The file is erased from the hub."),
    ("own-stopped", "The part that was here is erased."),
];

const PROBLEMS: [(&str, &str); 58] = [
    ("country", "Choose a country first."),
    ("command-address", "That isn't an address. It looks like 192.168.1.20:4318."),
    ("command-home", "Use the address of Command in your home network, with numbers and its port for devices."),
    ("command-code", "That isn't the whole pairing code. Copy all of the text that Command shows."),
    ("command-nobody", "Command doesn't answer. Check that the hub has its network cable, and that Command is on."),
    (
        "command-stranger",
        "Something answers there, but it isn't the Command that made your code. The hub told it nothing more.",
    ),
    ("command-denied", "Command doesn't know this hub, or the code is no longer good. Cancel here and use a new code."),
    ("command-confused", "Command gave an answer that this hub doesn't understand. It tries again by itself."),
    ("form", "That page was too old. Try again."),
    (
        "codes-twice",
        "The hub has made your codes already, and it shows them only once. If you didn't write them down, make new ones.",
    ),
    ("confirm", "Tick the box to let anyone nearby join, or choose a password."),
    ("minutes", "Choose one of the times in the list."),
    ("end", "With one Wi-Fi radio, guest Wi-Fi needs a time when it ends."),
    ("radio", "No free Wi-Fi radio was found. Plug one in, or disconnect this hub from the home Wi-Fi."),
    ("failed", "Guest Wi-Fi didn't start. Your private Wi-Fi is back on, and nothing was shared."),
    ("both", "Guest Wi-Fi didn't start, and your private Wi-Fi isn't back yet. The hub keeps trying."),
    ("guest-key", "The guest password needs 8 to 63 plain letters, numbers or signs."),
    ("changed", "The selection was changed somewhere else in the meantime. Check it and save again."),
    ("share", "The new selection could not be saved. Guests still see the old one."),
    ("clock", "The clock could not be set from this device. Check that its own date and time are right."),
    ("wrong", "That password isn't right."),
    ("wifi", "The Wi-Fi password needs 12 to 63 plain letters, numbers or signs."),
    ("wifi-failed", "The Wi-Fi password could not be changed. Keep using the old one."),
    ("again", "The two new passwords are different."),
    ("save", "That could not be saved. The memory card may be full or worn out."),
    ("silent", "The part that runs the Wi-Fi did not answer. It starts again by itself, so try again in a minute."),
    ("power", "The hub could not do that. Try again in a minute."),
    ("code", "That code isn't right."),
    ("no-updates", "This hub can't take updates, because it wasn't started from a Life Raft card."),
    (
        "battery",
        "The hub's battery is too low for an update, so nothing was changed. Charge it to at least 20 percent, or plug the hub in.",
    ),
    ("key", "That isn't a public key. It is one line that starts with ssh-ed25519 or ssh-rsa."),
    ("maintenance", "The maintenance door could not be changed. Try again in a minute."),
    ("traveling", "The maintenance door stays closed while the hub is in its mode for traveling."),
    ("not-yours", "The dashboard isn't allowed to do that."),
    ("not-an-update", "That file isn't a Life Raft update. The name of an update ends in .liferaft."),
    ("signature", "That update doesn't come from your computer, so the hub didn't take it."),
    ("damaged", "The update file is damaged. Copy it again from your computer."),
    ("other-base", "That update is for another card. Make one that fits this hub's card."),
    (
        "same",
        "That version is already running, waiting to start, or kept for recovery. Restart to try the saved copy, or choose a different version for a new update.",
    ),
    ("upload", "The file did not arrive in one piece. Stay close to the hub and send it again."),
    ("too-large", "That file is too large."),
    ("not-a-backup", "That file isn't a Life Raft backup."),
    ("closed", "That password doesn't open the backup. Use the dashboard password from the day it was made."),
    ("yes", "Tick the box first, so nothing happens by accident."),
    ("drive", "That card isn't there any more, or it can't be written to. Look again."),
    ("typed", "Type the words exactly as they stand there, so nothing is erased by accident."),
    ("too-small", "That card is too small for everything on this hub."),
    ("busy", "A spare card is being made already."),
    ("spare", "The spare card could not be started. Restart the hub and try again."),
    (
        "own-kind",
        "The library takes files whose names end in .pdf, .epub or .zim, and music and videos that end in .mp3, .m4a, .m4b or .mp4.",
    ),
    ("own-digest", "Enter one SHA-256 with exactly 64 hexadecimal characters or leave it blank."),
    ("own-changed", "Use the original checksum choice. To change it, choose Forget it for the partial upload first."),
    ("own-mismatch", "The file did not match the supplied SHA-256. Check your source and start again."),
    ("own-read", "The hub could not finish checking the file. Choose the original file and checksum again to retry."),
    ("own-taken", "The library has a file with that name already. Remove the old one first, or rename the new one."),
    ("own-room", "That doesn't fit on the memory card. The hub keeps 1 GB free for itself."),
    (
        "own-content",
        "That file isn't what its name says, or a part of it is missing. Get it again from where it came from.",
    ),
    ("own-unknown", "That file isn't on the hub any more."),
];

/// Every refusal of the device part has words above.
#[test]
fn no_refusal_leaves_the_owner_without_words() {
    for no in No::ALL {
        assert!(PROBLEMS.iter().any(|(code, _)| *code == no.code()), "{no:?}");
    }
}

#[test]
fn protected_update_refusal_explains_safe_retry() {
    let words = said_about("same").unwrap();
    assert!(words.contains("running") && words.contains("waiting") && words.contains("recovery"));
    assert!(words.contains("Restart") && words.contains("different version"));
}

/// Where to go after a request to the device part.
fn after(page: &str, answer: &Answer, done: &str) -> Response {
    match answer {
        Answer::No { why } => web::redirect(&format!("{page}?problem={}", why.code())),
        _ => web::redirect(&format!("{page}?done={done}")),
    }
}

/// The words for a problem that a part has told.
fn said_about(code: &str) -> Option<&'static str> {
    PROBLEMS.iter().find(|(c, _)| *c == code).map(|(_, text)| *text)
}

/// Reads a form and checks its key. Changes nothing if the key is wrong.
fn genuine(who: &SignedIn, fields: &[(String, String)]) -> bool {
    fields.iter().any(|(k, v)| k == "key" && same_secret(v, &who.form_key))
}

fn field<'a>(fields: &'a [(String, String)], name: &str) -> &'a str {
    fields.iter().find(|(k, _)| k == name).map_or("", |(_, v)| v)
}

type Posted = Form<Vec<(String, String)>>;

fn guest_card(password: Option<&str>) -> Value {
    let ssid = Zone::Guest.ssid();
    let address = format!("http://{}/", Zone::Guest.address());
    context! {
        password,
        guest_address => Zone::Guest.address().to_string(),
        short => format!("http://{}/", net::SHORT_NAME),
        join_qr => qr::svg(&qr::wifi(ssid, password), "Code to join the guest Wi-Fi"),
        open_qr => qr::svg(&address, "Code to open the guest page"),
    }
}

/// The self-check: how the device is doing, in words.
fn condition(status: &Status) -> Vec<Finding> {
    let radios = match status.network.two_radios {
        true => "Two, so private and guest Wi-Fi can be on together.",
        false => "One, so private and guest Wi-Fi take turns.",
    };
    let mut lines = vec![health::clock(status.clock, &web::moment(jiff::Timestamp::now(), Lang::En))];
    lines.extend(status.health.findings());
    lines.push(Finding::new("Wi-Fi radios", Level::Good, radios));
    lines
}

async fn now(State(owner): App, axum::Extension(who): Who, Query(q): Query<Fields>) -> Response {
    let hub = &owner.hub;
    // This page comes also when the part for radios is slow.
    let radios = tokio::time::timeout(Duration::from_secs(2), owner.radios());
    let (answer, radios) = tokio::join!(hub.line.ask_from_page(Ask::Status), radios);
    let status = if let Answer::Status(status) = answer { Some(status) } else { None };
    let to_look_at = owner.supplies_to_look_at();
    // Said until the owner has answered, also after "later".
    let new_here = hub.is_new_here();
    let inner = hub.lock();
    let library = hub.library();
    let sizes = inner.saved.selection.iter().filter_map(|k| library.catalog.get(k)).map(|i| i.bytes).sum();
    let mut notes = inner.notes.clone();
    notes.extend(status.iter().flat_map(|s| s.notes.clone()));
    let files = Some(owner.library_finding()).filter(|f| f.level != Level::Good);
    let password = status.as_ref().and_then(|s| s.guest_password.as_ref()).map(|Secret(p)| p.as_str());
    let crowd = status.as_ref().and_then(|s| s.network.guest.as_ref()?.crowd);
    let radios = radios.ok().flatten();
    let more = context! {
        net => status.as_ref().map(|s| Serde(&s.network)),
        again => status.as_ref().is_some_and(|s| s.again),
        nearly_full => crowd.is_some_and(|c| c.nearly_full(false)),
        condition => status.as_ref().map(|s| Serde(condition(s).into_iter().chain(files).collect::<Vec<_>>())),
        clock_checked => status.as_ref().is_some_and(|s| s.clock.checked()),
        saving => status.as_ref().is_some_and(|s| s.saving),
        notes,
        ssid => Zone::Guest.ssid(),
        guest_link => &owner.guest_link,
        minutes => MINUTES,
        chosen => status.as_ref().map_or(120, |s| s.modes.choice(s.modes.now).minutes),
        suggested => net::suggest_password(),
        shared => context! { count => inner.saved.selection.len(), size => web::size(sizes) },
        notices => inner.saved.board.showing(jiff::Timestamp::now()).len(),
        supplies => to_look_at,
        codes => inner.saved.recovery.left(),
        new_here,
        open_guests => inner.saved.open_guests,
        unread => radios.as_ref().map_or(0, |view| view.unread),
        circle => radios.as_ref().map(|view| Serde(view.group)),
        ..guest_card(password)
    };
    drop(inner);
    let mode = status.as_ref().map(|s| mode::present(&owner, s, radios.as_ref()));
    let more = context! { mode, ..more };
    owner.page(Some(&who), "now", "owner/now.html", Some(&q), more)
}

async fn open_guests(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/?problem=form");
    }
    let Ok(minutes) = field(&fields, "minutes").parse::<u32>() else {
        return web::redirect("/?problem=minutes");
    };
    let open = field(&fields, "mode") == "open";
    let opening = Opening {
        password: (!open).then(|| Secret(field(&fields, "password").trim().to_string())),
        confirmed: field(&fields, "confirm") == "1",
        minutes: (minutes > 0).then_some(minutes),
        again: field(&fields, "after") == "1",
        wait: true,
    };
    let password = opening.password.clone();
    match owner.hub.line.ask_from_page(Ask::OpenGuests(opening)).await {
        Answer::Soon => {
            let back = jiff::Timestamp::now() + jiff::SignedDuration::from_mins(i64::from(minutes));
            let more = context! {
                what => "guests",
                ssid => Zone::Guest.ssid(),
                private_ssid => Zone::Owner.ssid(),
                back => web::moment(back, Lang::En),
                ..guest_card(password.as_ref().map(|Secret(p)| p.as_str()))
            };
            owner.page(Some(&who), "now", "owner/leaving.html", None, more)
        }
        answer => after("/", &answer, "on"),
    }
}

async fn close_guests(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/?problem=form");
    }
    after("/", &owner.hub.line.ask_from_page(Ask::CloseGuests).await, "off")
}

/// Sets the clock from the phone in the owner's hand.
async fn check_clock(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/?problem=form");
    }
    let phone = field(&fields, "phone").parse::<i64>().map_or(0, |ms| ms / 1000);
    let hub = Arc::clone(&owner.hub);
    let set = tokio::task::spawn_blocking(move || hub.set_clock(phone)).await.unwrap_or(Err(No::Silent));
    after("/", &set.map_or_else(|why| Answer::No { why }, |()| Answer::Done), "clock")
}

/// The name of an edition on a tick box.
fn edition(i: &Item) -> String {
    match i.kind {
        Kind::Document => doc_lang(&i.language).map_or(i.language.as_str(), |l| l.native).to_string(),
        Kind::App => format!("{} · revision {:.12}", i.file, i.key.split_once('.').map_or("", |(_, rev)| rev)),
        Kind::Archive => "ZIM · Needs Kiwix on the hub".into(),
        Kind::Book if media::of(i).is_some() => {
            format!("{} · Play in a compatible browser", i.extension().to_ascii_uppercase())
        }
        Kind::Book if i.extension().eq_ignore_ascii_case("epub") => "EPUB · Needs an EPUB reader".into(),
        Kind::Book if i.extension().eq_ignore_ascii_case("pdf") => "PDF · Browser or PDF reader".into(),
        _ => "Share it".into(),
    }
}

#[test]
fn share_labels_distinguish_readers_from_browser_playback() {
    let mut item = Item {
        key: "example".into(),
        kind: Kind::Book,
        id: "example".into(),
        language: "en".into(),
        title: liferaft_core::lang::Both::new("Example", "Example"),
        group: Group::Added,
        file: String::new(),
        bytes: 1000,
        picture: false,
        publisher: None,
        source_url: None,
        path: Default::default(),
    };
    for (extension, expected) in [
        ("PDF", "PDF · Browser or PDF reader"),
        ("epub", "EPUB · Needs an EPUB reader"),
        ("mp3", "MP3 · Play in a compatible browser"),
        ("M4A", "M4A · Play in a compatible browser"),
        ("m4b", "M4B · Play in a compatible browser"),
        ("mp4", "MP4 · Play in a compatible browser"),
        ("unknown", "Share it"),
    ] {
        item.file = format!("Private-name.{extension}");
        assert_eq!(edition(&item), expected);
    }
    item.kind = Kind::Archive;
    item.file = "Private-name.zim".into();
    assert_eq!(edition(&item), "ZIM · Needs Kiwix on the hub");
}

fn group_name(g: Group) -> &'static str {
    match g {
        Group::Essentials => "Essentials",
        Group::Maps => "Maps",
        Group::More => "More guides",
        Group::Languages => "Other languages",
        Group::Archives => "Wikipedia and other archives",
        Group::Books => "Books",
        Group::Added => "Your own files",
        Group::Apps => "Phone apps for radios",
    }
}

/// Changes with the selection, so two open pages can't undo each other.
fn selection_mark(selection: &Selection) -> String {
    let joined: Vec<&str> = selection.iter().map(String::as_str).collect();
    format!("{:08x}", crc32fast::hash(joined.join("\n").as_bytes()))
}

async fn share(State(owner): App, axum::Extension(who): Who, Query(q): Query<Fields>) -> Response {
    let hub = Arc::clone(&owner.hub);
    let Ok((library, site, selection, pending)) = tokio::task::spawn_blocking(move || hub.share_snapshot()).await else {
        return web::redirect("/");
    };
    // A document's id is shared across its language editions. The catalog's
    // Other languages group is a display choice, not a different document.
    let guide_group = |i: &Item| {
        if i.kind == Kind::Document {
            site.content.document(&i.id).map_or(i.group, |d| d.group)
        } else {
            i.group
        }
    };
    let mut languages = BTreeMap::new();
    for i in library.catalog.iter().filter(|i| i.kind == Kind::Document) {
        languages.insert(i.language.as_str(), edition(i));
    }
    let has_other_languages = languages.keys().any(|code| !matches!(*code, "en" | "es"));
    let languages: Vec<Value> = languages.into_iter().map(|(code, name)| context! { code, name, primary => matches!(code, "en" | "es") }).collect();
    // An unavailable active choice is not silently dropped by a form that
    // cannot represent it. Pending choices remain separate from selections.
    let unlisted: Vec<_> = selection.iter().filter(|key| library.catalog.get(key).is_none()).cloned().collect();
    let groups: Vec<Value> = Group::ALL
        .into_iter()
        .filter_map(|group| {
            let items: Vec<&Item> = library.catalog.iter().filter(|i| guide_group(i) == group).collect();
            let mut docs: BTreeMap<(bool, &str), (&str, Vec<Value>, usize)> = BTreeMap::new();
            for i in &items {
                let on = selection.contains(&i.key);
                let row = docs.entry((i.kind == Kind::Document, i.id.as_str())).or_insert((&i.title.en, vec![], 0));
                row.1.push(context! { key => &i.key, name => edition(i), language => &i.language, size => web::size(i.bytes), on, review => pending.contains(liferaft_core::catalog::app_family(&i.key)) });
                if on { row.2 += 1; }
            }
            let mut docs: Vec<_> = docs.into_iter().collect();
            // In the order of the library file, which puts the main guides first.
            // The street maps aren't in there, and come before the others.
            let place = |id: &str| site.content.library.documents.iter().position(|d| d.id == id);
            docs.sort_by_key(|((_, id), _)| place(id).map_or(0, |n| n + 1));
            let note = |id: &str| site.content.app(id).filter(|_| group == Group::Apps).map(|a| &a.owner);
            let full = docs.iter().filter(|(_, (_, editions, on))| *on == editions.len()).count();
            let partial = docs.iter().filter(|(_, (_, editions, on))| *on > 0 && *on < editions.len()).count();
            let total = docs.len();
            let label = if docs.iter().all(|((guide, _), _)| *guide) { "topics" } else { "entries" };
            let docs: Vec<Value> = docs
                .into_iter()
                .map(|((guide, id), (title, editions, on))| {
                    let total = editions.len();
                    context! { title, note => note(id), guide, editions, on, total }
                })
                .collect();
            (!items.is_empty()).then(|| context! { name => group_name(group), apps => group == Group::Apps, docs, full, partial, total, label })
        })
        .collect();
    owner.page(
        Some(&who),
        "share",
        "owner/share.html",
        Some(&q),
        context! { groups, languages, has_other_languages, unlisted, rev => selection_mark(&selection), guest_link => &owner.guest_link, pending => pending.len() },
    )
}

async fn save_share(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/share?problem=form");
    }
    let hub = Arc::clone(&owner.hub);
    let rev = field(&fields, "rev").to_owned();
    let selection: Selection = fields.iter().filter(|(k, _)| k == "item").map(|(_, v)| v.clone()).collect();
    let withdraw: Selection = fields.iter().filter(|(k, _)| k == "withdraw").map(|(_, v)| v.clone()).collect();
    if !selection.is_disjoint(&withdraw) {
        return web::redirect("/share?problem=changed");
    }
    let saved = tokio::task::spawn_blocking(move || {
        hub.publish_if_current(selection, |current| {
            // Recheck the exact unavailable set after acquiring the publication lock.
            let library = hub.library();
            selection_mark(current) == rev
                && current.iter().filter(|key| library.catalog.get(key).is_none()).eq(withdraw.iter())
        })
    });
    match saved.await {
        Ok(Ok(true)) => web::redirect("/share?done=shared"),
        Ok(Ok(false)) => web::redirect("/share?problem=changed"),
        other => {
            eprintln!("could not share: {other:?}");
            web::redirect("/share?problem=share")
        }
    }
}

/// What the owner picked from the ready-made notices.
#[derive(Default)]
struct Picked<'a> {
    ready: Option<&'a Ready>,
    when: When,
}

/// The pages the advice in a ready-made notice comes from.
fn advice(content: &Content, ready: &Ready) -> Vec<Value> {
    let one = |e: &liferaft_core::content::Evidence| match (&e.document, &e.online) {
        (Some(id), _) => {
            let page = e.en.first()?;
            let title = format!("{}, page {page}", content.document(id)?.en);
            Some(context! { title, href => format!("/file/{id}-en#page={page}") })
        }
        // Its address would lead nowhere without internet.
        (_, Some(id)) => {
            let o = content.online.iter().find(|o| o.id == *id)?;
            Some(context! { title => &o.title.en, href => "" })
        }
        _ => None,
    };
    ready.sources.iter().filter_map(one).collect()
}

async fn notices_page(
    owner: &Owner,
    who: &SignedIn,
    q: Option<&Fields>,
    f: &Draft,
    picked: Picked<'_>,
    problems: Vec<&'static str>,
) -> Response {
    let site = owner.hub.site();
    let by_radio = owner.radios().await.is_some_and(|view| view.radios.iter().any(radios::talks));
    let now = jiff::Timestamp::now();
    let (board, checked) = {
        let inner = owner.hub.lock();
        (inner.saved.board.clone(), inner.clock.checked())
    };
    let showing: Vec<Value> = board
        .showing(now)
        .into_iter()
        .map(|n| {
            context! {
                id => &n.id, urgent => n.urgent, area => &n.area.en, en => &n.message.en, es => &n.message.es,
                source => n.source.trim_end_matches('.'),
                observed => web::moment(n.observed, Lang::En),
                expires => web::moment(n.expires, Lang::En),
            }
        })
        .collect();
    let list = |group| -> Vec<Value> {
        let all = site.content.notices.iter().filter(|n| n.group == group);
        all.map(|n| context! { id => &n.id, name => &n.name }).collect()
    };
    // The week begins today, if the hub knows what day it is.
    let first = if checked { web::local(now).weekday() } else { jiff::civil::Weekday::Monday };
    let days: Vec<Value> = first
        .cycle_forward()
        .take(7)
        .map(|d| context! { value => d.to_monday_one_offset(), name => ready::day_name(d, Lang::En) })
        .collect();
    let time = |t: Option<jiff::civil::Time>| t.map_or_else(String::new, |t| t.strftime("%H:%M").to_string());
    let mut more = context! {
        showing,
        by_radio,
        f => Serde(f),
        here => list(ready::Group::Here),
        news => list(ready::Group::News),
        days,
        picked => picked.ready.map(|n| &n.id),
        advice => picked.ready.map(|n| advice(&site.content, n)).unwrap_or_default(),
        day => match picked.when.day {
            None => String::new(),
            Some(Day::Every) => "every".into(),
            Some(Day::On(d)) => d.to_monday_one_offset().to_string(),
        },
        from => time(picked.when.from),
        until => time(picked.when.until),
    };
    if !problems.is_empty() {
        more = context! { problems, ..more };
    }
    owner.page(Some(who), "notices", "owner/notices.html", q, more)
}

async fn notices(State(owner): App, axum::Extension(who): Who, Query(q): Query<Fields>) -> Response {
    let site = owner.hub.site();
    let ready = q.get("ready").and_then(|id| site.content.notices.iter().find(|n| n.id == *id));
    let time = |name| q.get(name).and_then(|t| jiff::civil::Time::strptime("%H:%M", t).ok());
    let (day, twelve_hours) = (q.get("day").and_then(|d| Day::parse(d)), site.content.locale.twelve_hours);
    let when = When { day, from: time("from"), until: time("until"), twelve_hours };
    let checked = owner.hub.lock().clock.checked();
    let now = checked.then(|| web::local(jiff::Timestamp::now()));
    let draft = ready.map_or(Draft { hours: 6, ..Draft::default() }, |r| r.draft(when, now));
    notices_page(&owner, &who, Some(&q), &draft, Picked { ready, when }, vec![]).await
}

async fn post_notice(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    let get = |name| field(&fields, name).to_string();
    let draft = Draft {
        message_en: get("message_en"),
        message_es: get("message_es"),
        area_en: get("area_en"),
        area_es: get("area_es"),
        source: get("source"),
        age_minutes: get("age_minutes").parse().unwrap_or(u32::MAX),
        hours: get("hours").parse().unwrap_or(0),
        urgent: get("urgent") == "1",
    };
    if !genuine(&who, &fields) {
        return notices_page(
            &owner,
            &who,
            None,
            &draft,
            Picked::default(),
            vec!["That page was too old. Check the notice and post it again."],
        )
        .await;
    }
    match owner.hub.post(draft.clone()) {
        Ok(()) => web::redirect("/notices?done=posted"),
        Err(problems) => {
            let say = |p: Problem| match p {
                Problem::MessageBothLanguages => "Write the notice in both languages.",
                Problem::MessageTooLong => "The notice is too long. Keep it under 600 letters.",
                Problem::AreaBothLanguages => "Say where it applies.",
                Problem::SourceMissing => "Say who it comes from.",
                Problem::HoursOutOfRange => "Choose how long to show it.",
                Problem::AgeOutOfRange => "Choose when you heard it.",
                Problem::TooManyNotices => "Twelve notices are up already. Take one down first.",
            };
            let problems = problems.into_iter().map(say).collect();
            notices_page(&owner, &who, None, &draft, Picked::default(), problems).await
        }
    }
}

/// A message from the air as the start of a notice. The owner adds what is
/// missing, and nothing shows before that.
async fn notice_from_radio(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/notices?problem=form");
    }
    let get = |name| field(&fields, name);
    let source = format!("{}, by LoRa radio on {}", get("from"), get("channel"));
    let draft = Draft { message_en: get("text").into(), source, hours: 6, ..Draft::default() };
    notices_page(&owner, &who, None, &draft, Picked::default(), vec![]).await
}

async fn remove_notice(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/notices?problem=form");
    }
    owner.hub.remove_notice(field(&fields, "id"));
    web::redirect("/notices?done=removed")
}

/// Only a snapshot of local file metadata. A card check cannot establish that
/// a phone can read a book or that the separate guest Kiwix service works.
fn reading_copy(hub: &Hub, item: &Item, budget: &mut usize) -> (Option<Value>, bool) {
    let format = match item.kind {
        Kind::Archive => "ZIM",
        Kind::Book if item.extension().eq_ignore_ascii_case("epub") => "EPUB",
        Kind::Book if item.extension().eq_ignore_ascii_case("pdf") => "PDF",
        _ => return (None, true),
    };
    let folder = match item.group {
        Group::Added => "own",
        _ if item.kind == Kind::Archive => "archives",
        _ => "books",
    };
    let name = format!("{folder}/{}", item.file);
    let flagged = hub.check.ledger().known(&name).is_some_and(|k| k.damaged || k.missing);
    let (note, usable) = if flagged {
        ("Last file check reported damage or loss", false)
    } else if *budget == 0 {
        ("Local copy unchecked", true)
    } else {
        *budget -= 1;
        match item.path.symlink_metadata() {
            Ok(m) if m.is_file() && m.len() != item.bytes => ("Size differs from the last scan", false),
            Ok(m) if m.is_file() && m.len() > 0 => ("Size matches scan", true),
            _ => ("Local file unavailable", false),
        }
    };
    (Some(context! { format, note, problem => !usable }), usable)
}

async fn library(State(owner): App, axum::Extension(who): Who, Query(q): Query<Fields>) -> Response {
    let worker = Arc::clone(&owner);
    let asked = q.get("q").map_or(String::new(), |t| t.trim().chars().take(120).collect());
    let page = tokio::task::spawn_blocking(move || {
        let hub = &worker.hub;
        let library = hub.library();
        let selection = hub.lock().saved.selection.clone();
        let native = |i: &Item| doc_lang(&i.language).map_or("", |l| l.native);
        // Bound card metadata calls on large libraries. Search has at most 25 hits.
        let mut budget = 96;
        let mut problem = false;
        let mut check_copy = |i: &Item| {
            let (reading, usable) = reading_copy(hub, i, &mut budget);
            problem |= !usable;
            (reading, usable && i.kind != Kind::Archive)
        };
        let href = |i: &Item| match i.kind {
            Kind::Archive => None,
            Kind::Map => Some("/map".into()),
            Kind::App => Some(format!("/radios/phone#{}", i.id)),
            _ if media::of(i).is_some() => Some(format!("/media#{}", i.key)),
            _ => Some(format!("/file/{}", i.key)),
        };
        let mut more = context! {
            q => &asked,
            total => library.catalog.len(),
            size => web::size(library.catalog.iter().map(|i| i.bytes).sum()),
            has_map => library.catalog.iter().any(|i| i.kind == Kind::Map),
            added => library.catalog.iter().filter(|i| i.group == Group::Added).count(),
            check => Serde(worker.library_finding()),
        };
        if asked.is_empty() {
            let groups: Vec<Value> = Group::ALL
                .into_iter()
                .map(|group| {
                    let row = |i: &Item| {
                        let (reading, offer) = check_copy(i);
                        context! { title => &i.title.en, native => native(i), size => web::size(i.bytes),
                            reading, href => href(i).filter(|_| offer), shared => selection.contains(&i.key) }
                    };
                    let files: Vec<Value> = library.catalog.iter().filter(|i| i.group == group).map(row).collect();
                    (group, files)
                })
                .filter(|(_, files)| !files.is_empty())
                .map(|(group, files)| context! { name => group_name(group), files })
                .collect();
            more = context! { groups, notes => &library.catalog.notes, ..more };
        } else {
            let index = library.index();
            let found = index.search(&asked, Lang::En, 25);
            let hits: Vec<Value> = found
                .hits
                .iter()
                .filter_map(|h| {
                    let i = library.catalog.get(&h.key)?;
                    let page = if h.page > 0 { format!("#page={}", h.page) } else { String::new() };
                    let (reading, offer) = check_copy(i);
                    Some(context! {
                        reading,
                        title => &i.title.en,
                        native => native(i),
                        rtl => doc_lang(&i.language).is_some_and(|l| l.rtl),
                        page => h.page,
                        title_only => index.pages_of(&h.key) == 0,
                        href => offer.then(|| match i.kind {
                            Kind::App => "/radios/phone".into(),
                            _ if media::of(i).is_some() => format!("/media#{}", i.key),
                            _ => format!("/file/{}{page}", i.key),
                        }),
                        shared => selection.contains(&i.key),
                        snippet => Serde(&h.snippet),
                    })
                })
                .collect();
            more = context! { hits, corrected => found.corrected, ..more };
        }
        worker.page(Some(&who), "library", "owner/library.html", None, context! { copy_problem => problem, ..more })
    });
    page.await.unwrap_or_else(|_| web::redirect("/"))
}

async fn file(
    State(owner): App,
    Path(key): Path<String>,
    peer: Option<axum::Extension<Peer>>,
    method: Method,
    headers: HeaderMap,
) -> Response {
    if let Some((i, kind)) = owner.hub.library().catalog.get(&key).and_then(|i| Some((i, media::of(i)?))) {
        return media::play(&owner, peer.map(|p| p.0), kind, || send(i, &method, &headers));
    }
    match owner.hub.library().catalog.download(&key).filter(|i| is_file(i.kind) || i.kind == Kind::App) {
        Some(i) => send(i, &method, &headers),
        None => web::redirect("/library"),
    }
}

/// An app for a phone that isn't signed in.
async fn plain_app(State(owner): App, Path(key): Path<String>, method: Method, headers: HeaderMap) -> Response {
    match owner.hub.library().catalog.download(&key).filter(|i| i.kind == Kind::App) {
        Some(i) => send(i, &method, &headers),
        None => web::redirect("/apps"),
    }
}

fn send(i: &Item, method: &Method, headers: &HeaderMap) -> Response {
    let about = Download {
        name: i.file.clone(),
        mime: web::mime(&i.file),
        length: i.bytes,
        tag: format!("{}-{:x}", web::encode(&i.key), i.bytes),
        attach: i.kind == Kind::App,
    };
    web::download(method, headers, about, |range| vec![Piece::File(i.path.clone(), range)])
}

async fn street_map(State(owner): App, who: Who, Query(asked): Query<AskedMap>, Query(q): Query<Fields>) -> Response {
    map_page(owner, who, asked, q, "owner/map.html").await
}

async fn map_on_paper(
    State(owner): App,
    who: Who,
    Query(mut asked): Query<AskedMap>,
    Query(q): Query<Fields>,
) -> Response {
    let _turn = map::DRAWING.acquire().await;
    asked.on_paper = true;
    map_page(owner, who, asked, q, "owner/map_paper.html").await
}

async fn map_page(
    owner: Arc<Owner>,
    axum::Extension(who): Who,
    mut asked: AskedMap,
    q: Fields,
    template: &'static str,
) -> Response {
    asked.roomy = true;
    let radio = match asked.radio.clone() {
        radio if radio.is_empty() => None,
        radio => owner.people_on_the_map(&radio, &mut asked).await,
    };
    let page = tokio::task::spawn_blocking(move || {
        let hub = &owner.hub;
        let library = hub.library();
        if library.maps().is_empty() {
            return web::redirect("/library");
        }
        let (start, shared, for_guests) = {
            let saved = &hub.lock().saved;
            let shared = library.catalog.iter().any(|i| i.kind == Kind::Map && saved.selection.contains(&i.key));
            (saved.start.clone(), shared, saved.start_for_guests)
        };
        let own_start = start.as_ref().map(|s| s.name.clone());
        let m = library.maps().page(&hub.site(), Lang::En, "/map", start, &asked);
        let more = context! { m, own_start, for_guests, shared, radio };
        web::with_map(owner.page(Some(&who), "library", template, Some(&q), more))
    });
    page.await.unwrap_or_else(|_| web::redirect("/"))
}

async fn square(State(owner): App, Path((version, z, x, y)): Path<(String, u8, u32, u32)>) -> Response {
    let read = move || owner.hub.library().maps().square(&version, z, x, y);
    tokio::task::spawn_blocking(read).await.unwrap_or_else(|_| web::redirect("/"))
}

/// The browser keeps none of these, because there can be people on them.
async fn picture(State(owner): App, Path(version): Path<String>, Query(wish): Query<Wish>) -> Response {
    let turn = map::DRAWING.acquire().await;
    let draw = move || {
        let _turn = turn;
        owner.hub.library().maps().picture(&version, &wish, false)
    };
    tokio::task::spawn_blocking(draw).await.unwrap_or_else(|_| web::redirect("/"))
}

/// A label for the case. The name on it is typed and printed in the browser.
async fn label(State(owner): App, axum::Extension(who): Who, Query(q): Query<Fields>) -> Response {
    let black = q.get("ink").is_some_and(|ink| ink == "black");
    owner.page(Some(&who), "hub", "owner/label.html", Some(&q), context! { black })
}

async fn change_start(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/map?problem=form");
    }
    // Where the owner starts from may be their home, so guests only get it if
    // the owner says so.
    owner.hub.set_start(Start::read(field(&fields, "from")), field(&fields, "guests") == "1");
    web::redirect("/map?done=start")
}

fn settings_now(owner: &Owner) -> Value {
    let site = owner.hub.site();
    let collected = &site.content.library.collected;
    let (codes, idle) = {
        let saved = &owner.hub.lock().saved;
        (saved.recovery.left(), saved.idle())
    };
    let screen_messages = match owner.radios.glance(&liferaft_core::radios::Ask::View) {
        liferaft_core::radios::Answer::View(v) => v.screen_messages,
        _ => false,
    };
    // A hub with texts about one place has nothing to ask.
    let asks = site.content.region.usual.is_none();
    let place = asks.then(|| {
        let saved = &owner.hub.lock().saved;
        let l = saved.locale.as_ref()?;
        Some(context! {
            country => Country::get(&l.country).map(|c| c.name),
            words => saved.region.as_str(),
            zone => l.zone.replace('_', " "),
            clock => if l.twelve_hours { "6:30 PM" } else { "18:30" },
            units => match l.units { Units::Metric => "\u{b0}C and kilometers", Units::Us => "\u{b0}F and miles" },
            emergency => l.numbers.emergency.as_str(),
            band => l.band().map(|b| b.title),
        })
    });
    context! {
        asks,
        place => place.flatten(),
        codes,
        idle,
        idles => IDLE,
        welcome => owner.hub.line.status().is_some_and(|s| s.welcome),
        screen_messages,
        guest_address => Zone::Guest.address().to_string(),
        short => format!("http://{}/", net::SHORT_NAME),
        private_ssid => Zone::Owner.ssid(),
        encrypted => owner.certificates.is_some(),
        version => env!("CARGO_PKG_VERSION"),
        content => site.content_version(),
        collected => collected.parse().map_or(collected.clone(), |d| web::day(d, Lang::En)),
    }
}

async fn settings(
    State(owner): App,
    axum::Extension(who): Who,
    headers: HeaderMap,
    Query(q): Query<Fields>,
) -> Response {
    let others = token(&headers).map_or(0, |t| owner.hub.lock().sessions.others(&t));
    owner.settings_page(who, others, Some(q), None).await
}

async fn change_password(
    State(owner): App,
    axum::Extension(who): Who,
    axum::Extension(Peer(from)): axum::Extension<Peer>,
    Form(fields): Posted,
) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/settings?problem=form");
    }
    let refuse = |why: &str| Arc::clone(&owner).settings_page(who.clone(), 0, None, Some(why.to_string()));
    let new = field(&fields, "new").to_string();
    if new != field(&fields, "again") {
        return web::redirect("/settings?problem=again");
    }
    if let Err(weak) = acceptable(&new) {
        let why = match weak {
            WeakPassword::TooShort => "Use at least 15 characters.",
            WeakPassword::TooLong => "That is too long.",
            WeakPassword::SpacesAround => "Leave out the space at the beginning or end.",
            WeakPassword::Unprintable => "Use only letters, numbers and signs.",
            WeakPassword::SameLetters => "Use more different letters.",
        };
        return refuse(why).await;
    }
    if !who.must_change
        && let Err(why) = owner.try_key(from, field(&fields, "current"), false).await
    {
        return refuse(&why).await;
    }
    let hub = &owner.hub;
    let Ok(_turn) = hub.password_check.acquire().await else { return web::redirect("/settings") };
    let made = tokio::task::spawn_blocking(move || Proof::for_password(&new));
    let Ok(proof) = made.await else { return web::redirect("/settings?problem=save") };
    if hub.change_access(|saved| saved.owner = Some(proof)).is_none() {
        return refuse("The hub could not save. The old password still works.").await;
    }
    hub.lock().sessions.end_all();
    // Who knew the old one may still sit at the hub's own keyboard.
    owner.radios.ask_from_page(liferaft_core::radios::Ask::ScreenLock).await;
    hub.line.ask_from_page(Ask::Happened { what: Happened::NewPassword }).await;
    web::redirect("/signin?done=password")
}

async fn change_wifi(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/settings?problem=form");
    }
    if !who.recent {
        return Owner::again_first("/settings");
    }
    let password = Some(field(&fields, "wifi")).filter(|p| p.len() >= 12);
    let Some(key) = password.and_then(|p| Psk::from_password(p, Zone::Owner)) else {
        return web::redirect("/settings?problem=wifi");
    };
    match owner.hub.line.ask_from_page(Ask::PrivateWifi { key, wait: true }).await {
        Answer::Soon => {
            let more = context! { what => "wifi", private_ssid => Zone::Owner.ssid() };
            owner.page(Some(&who), "settings", "owner/leaving.html", None, more)
        }
        answer => after("/settings", &answer, "wifi"),
    }
}

async fn change_welcome(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/settings?problem=form");
    }
    let on = field(&fields, "welcome") == "1";
    after("/settings", &owner.hub.line.ask_from_page(Ask::Welcome { on }).await, "saved")
}

async fn change_screen_messages(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/settings?problem=form");
    }
    let on = field(&fields, "screen_messages") == "1";
    if on && !who.recent {
        return Owner::again_first("/settings");
    }
    match owner.radios.ask_from_page(liferaft_core::radios::Ask::ScreenMessages { on }).await {
        liferaft_core::radios::Answer::No { .. } => web::redirect("/settings?problem=save"),
        _ => web::redirect("/settings?done=saved"),
    }
}

async fn static_file(Path((version, name)): Path<(String, String)>) -> Response {
    web::static_file(&version, &name).unwrap_or_else(|| web::redirect("/"))
}

async fn terms(Path(name): Path<String>) -> Response {
    web::terms(&name).unwrap_or_else(|| web::redirect("/hub"))
}
