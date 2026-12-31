//! The parts of Life Raft and how each one starts.
//!
//! On the Pi every part is a service with a user of its own. The guest side
//! can read the guest shelf and nothing else. The dashboard can ask the device
//! part for the things on its list. When one part fails, systemd starts it
//! again and the others go on. The preview runs all of them in one program.

use crate::check::Extras;
use crate::line::{self, Desk, Line};
use crate::radio::air::Voice;
use crate::radio::usb::Usb;
use crate::radio::{self, Radios};
use crate::tls::Certificates;
use crate::watch::Watch;
use crate::web::{Side, Texts};
use crate::{Args, Outcome, books, guest, hub, link, map, owner, pi, web};
use axum::Router;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use ed25519_dalek::VerifyingKey;
use liferaft_core::access::Proof;
use liferaft_core::catalog::Folders;
use liferaft_core::control::{Ask, Device, Setup, first_start};
use liferaft_core::logbook::Start;
use liferaft_core::net::{
    BOOKS_PORT, Crowd, GUEST_PORT, LONG_NAME, OWNER_PLAIN_PORT, OWNER_PORT, Pretend, Psk, SHORT_NAME, Zone,
};
use liferaft_core::places::Spot;
use liferaft_core::radio::Library;
use liferaft_core::radios::{self, Answer};
use liferaft_core::shelf::{Place, Store};
use liferaft_core::update::Layers;
use std::error::Error;
use std::net::{IpAddr, Ipv4Addr};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tower::ServiceExt;

/// Where the system puts a drive that is named MEDIA. See run-media.mount.
pub const DRIVE: &str = "/run/media";

/// The most important guides, in the part of the card that is never written to.
const SECOND_COPY: &str = "/usr/share/liferaft/library";

/// Where things are on the device.
struct Home {
    data: PathBuf,
    /// For files that are gone after a restart.
    run: PathBuf,
}

impl Home {
    fn new(args: &Args) -> Home {
        let at = |name: &str, usual: &str| args.folder(name).unwrap_or_else(|| usual.into());
        Home { data: at("--data", "/var/lib/liferaft"), run: at("--run", "/run/liferaft") }
    }

    fn share(&self) -> PathBuf {
        self.data.join("share")
    }

    fn library(&self, what: &str) -> PathBuf {
        self.data.join("library").join(what)
    }

    fn socket(&self) -> PathBuf {
        self.run.join("control.sock")
    }

    fn radio(&self) -> PathBuf {
        self.run.join("radio/radio.sock")
    }

    fn link(&self) -> PathBuf {
        self.run.join("link/link.sock")
    }
}

fn runtime(threads: usize) -> std::io::Result<tokio::runtime::Runtime> {
    tokio::runtime::Builder::new_multi_thread().max_blocking_threads(threads).enable_all().build()
}

/// Opens a port on an address that may only appear later, when the network
/// goes on. Nothing listens on the home network this way.
fn listen(address: Ipv4Addr, port: u16) -> std::io::Result<tokio::net::TcpListener> {
    let socket = socket2::Socket::new(socket2::Domain::IPV4, socket2::Type::STREAM, None)?;
    socket.set_freebind_v4(true)?;
    socket.set_reuse_address(true)?;
    socket.set_nonblocking(true)?;
    socket.bind(&std::net::SocketAddr::new(IpAddr::V4(address), port).into())?;
    socket.listen(256)?;
    tokio::net::TcpListener::from_std(socket.into())
}

/// Asks the website for one of its own pages.
async fn works(app: &Router, host: &str, path: &str) -> bool {
    let Ok(mut request) = Request::get(path).header("host", host).body(Body::empty()) else { return false };
    request.extensions_mut().insert(web::Peer(IpAddr::V4(Ipv4Addr::LOCALHOST)));
    let answer = tokio::time::timeout(Duration::from_secs(20), app.clone().oneshot(request)).await;
    matches!(answer, Ok(Ok(r)) if r.status() == StatusCode::OK)
}

/// Tells systemd that the website is up, and goes on as long as it answers.
async fn show_life(app: Router, host: String, path: &'static str) {
    let watch = Watch::from_systemd();
    loop {
        if works(&app, &host, path).await {
            watch.ready();
            watch.alive();
        }
        tokio::time::sleep(watch.every().unwrap_or(Duration::from_secs(3600))).await;
    }
}

/// What the start-up script has put together. It leaves a note about it.
fn layers(folder: &Path, run: &Path) -> Option<Layers> {
    let note = std::fs::read_to_string(run.with_file_name("liferaft-start")).ok()?;
    let value = |name: &str| note.lines().find_map(|l| l.strip_prefix(name)?.strip_prefix('=')).map(str::to_string);
    Some(Layers::new(folder, &value("base")?, value("layer").filter(|l| !l.is_empty())))
}

/// The owner's computer signs updates. This is the other half of its key.
fn signer() -> Option<VerifyingKey> {
    let text = std::fs::read_to_string("/usr/lib/liferaft/updates.key").ok()?;
    VerifyingKey::from_bytes(&liferaft_core::unhex(text.trim())?.try_into().ok()?).ok()
}

/// Runs the Wi-Fi, the clock and the power.
/// How this start came about, from the notes of the start-up script. The
/// storage has a list of unfinished work only when nobody switched the hub off.
fn start(run: &Path) -> Option<Start> {
    let read = |name: &str| std::fs::read_to_string(run.with_file_name(name)).ok();
    let note = read("liferaft-start")?;
    let data = note.lines().find_map(|l| l.strip_prefix("data=")).unwrap_or("good").to_string();
    let cut = read("liferaft-fsck").is_some_and(|said| said.contains("recovering journal"));
    Some(Start { id: boot()?, cut, data })
}

/// Another one each time the hub starts.
fn boot() -> Option<String> {
    Some(std::fs::read_to_string("/proc/sys/kernel/random/boot_id").ok()?.trim().to_string())
}

pub fn control(args: &Args) -> Outcome {
    let home = Home::new(args);
    let device: Box<dyn Device + Send> = match args.value("--pretend") {
        Some(radios) => Box::new(pretend(radios.parse()?, &home.data)),
        None => Box::new(pi::Pi::new(&home.run, &home.data)),
    };
    let setup = Setup {
        folder: home.data.join("device"),
        start: start(&home.run),
        first: first_start(&home.run.with_file_name("liferaft-setup-device.json")),
        layers: layers(&home.data.join("system"), &home.run),
        signer: signer(),
        no_helper: !cfg!(helper),
        incoming: home.data.join("state/incoming.update"),
    };
    let desk = Arc::new(Desk::new(device, setup));
    line::listen(Arc::clone(&desk), &home.socket())?;
    let watch = Watch::from_systemd();
    watch.ready();
    loop {
        desk.tick();
        watch.alive();
        std::thread::sleep(Duration::from_secs(3));
    }
}

/// One question from the command line.
pub fn ask(args: &Args) -> Outcome {
    let (home, ask) = (Home::new(args), args.first().ok_or("ask what?")?);
    let answer = if args.has("--radio") {
        let ask: radios::Ask = serde_json::from_str(ask)?;
        let answer: Answer = line::call(&home.radio(), &ask, Duration::from_secs(60))?;
        serde_json::to_string_pretty(&answer)?
    } else {
        serde_json::to_string_pretty(&Line::Socket(home.socket()).ask(serde_json::from_str(ask)?))?
    };
    println!("{answer}");
    Ok(())
}

/// The dashboard.
pub fn owner(args: &Args) -> Outcome {
    let home = Home::new(args);
    let texts = Texts::open(&home.share())?;
    let folders = Folders {
        documents: home.library("documents"),
        books: Some(home.library("books")).filter(|p| p.is_dir()),
        archives: Some(home.library("archives")).filter(|p| p.is_dir()),
        maps: Some(home.library("maps")).filter(|p| p.is_dir()),
        apps: Some(home.library("apps")).filter(|p| p.is_dir()),
        own: Some(home.library("own")),
    };
    let state = home.data.join("state");
    let certificates = Arc::new(Certificates::open(&state, pi::now())?);
    let encryption = certificates.server()?;
    // The screen shows it, for comparing.
    let _ = std::fs::write(home.run.join("owner/fingerprint"), certificates.fingerprint());
    let there = |path: PathBuf| Some(path).filter(|p| p.exists());
    let extras = Extras {
        firmware: there(home.data.join("firmware")),
        second: there(SECOND_COPY.into()),
        sums: there(home.library("sums.json")),
        // It can come later, so it doesn't have to be there now.
        drive: Some(DRIVE.into()),
    };
    let places = hub::Places { state, share: home.share(), text: home.library("text"), extras };
    let store = Store::new(home.share(), Place::Link);
    let first = first_start(&home.run.with_file_name("liferaft-setup-owner.json"));
    let hub = Arc::new(hub::Hub::open(texts, folders, places, store, Line::Socket(home.socket()), first));
    let address = Zone::Owner.address().to_string();
    let dashboard = Arc::new(owner::Owner {
        hub: Arc::clone(&hub),
        hosts: vec![address.clone(), SHORT_NAME.into(), LONG_NAME.into()],
        guest_link: side(Zone::Owner).home,
        preview: None,
        certificates: Some(Arc::clone(&certificates)),
        radios: radio::Line::Socket(home.radio()),
        radio_copies: Some(home.data.join("radio/copies")),
        link: link::Line::Socket(home.link()),
    });
    runtime(16)?.block_on(async move {
        let here = Zone::Owner.address();
        let way_in = owner::way_in(Arc::clone(&dashboard));
        let keyboard = Arc::clone(&dashboard);
        let app = owner::router(dashboard);
        tokio::spawn(web::serve(listen(here, OWNER_PORT)?, app.clone(), Some(encryption)));
        tokio::spawn(web::serve(listen(here, OWNER_PLAIN_PORT)?, way_in, None));
        tokio::spawn(show_life(app, address, "/signin"));
        // The dashboard works without this, so it doesn't stop for it.
        let _ =
            owner::keyboard::listen(keyboard, &home.run.join("owner/screen.sock"), tokio::runtime::Handle::current())
                .inspect_err(|e| eprintln!("the screen can't ask for the password: {e}"));
        let (shelf, library) = (Arc::clone(&hub), Arc::clone(&hub));
        tokio::task::spawn_blocking(move || shelf.prepare());
        // The first minutes belong to whoever has switched the hub on.
        std::thread::spawn(move || library.watch_the_library(Some(Duration::from_secs(20 * 60))));
        watch_the_clock(hub, Some(certificates), radio::Line::Socket(home.radio())).await;
        Ok(())
    })
}

/// Lets the dashboard notice when the clock is set, when guest Wi-Fi ends, and
/// which radios answer people.
async fn watch_the_clock(hub: Arc<hub::Hub>, certificates: Option<Arc<Certificates>>, radios: radio::Line) {
    tokio::spawn(crate::connectivity::monitor(Arc::clone(&hub)));
    tokio::spawn(crate::news::monitor(Arc::clone(&hub)));
    let mut round = 0u32;
    loop {
        let (hub, certificates, radios) = (Arc::clone(&hub), certificates.clone(), radios.clone());
        let look = move || {
            hub.tick();
            if round.is_multiple_of(3) {
                let answering = radios.glance(&radios::Ask::Answering);
                hub.answering(if let Answer::Answering { radios } = answering { radios } else { vec![] });
            }
            certificates.iter().for_each(|c| c.renew_if_due(pi::now()));
        };
        let _ = tokio::task::spawn_blocking(look).await;
        round = round.wrapping_add(1);
        tokio::time::sleep(Duration::from_secs(10)).await;
    }
}

/// Looks after the LoRa radios at the USB sockets.
pub fn radio(args: &Args) -> Outcome {
    let home = Home::new(args);
    let library = Library::open(&home.data.join("firmware"))
        .inspect_err(|e| eprintln!("the software for radios could not be read: {e}"))
        .ok();
    let control = Line::Socket(home.socket());
    let hub = Box::new(move |patience| control.status_within(patience));
    let usb = Box::new(Usb::new(&std::env::temp_dir()));
    let voice = Voice::new(&home.share())?;
    let radios = Arc::new(Radios::open(usb, library, &home.data.join("radio"), hub, voice, pi::now)?);
    radio::listen(Arc::clone(&radios), &home.radio())?;
    let watch = Watch::from_systemd();
    watch.ready();
    loop {
        radios.look();
        watch.alive();
        std::thread::sleep(Duration::from_secs(3));
    }
}

/// Checks in with Life Raft Command, if the owner has turned that on.
pub fn link(args: &Args) -> Outcome {
    let home = Home::new(args);
    let boot = boot().ok_or("this start has no number")?;
    let links = Arc::new(link::Links::open(&home.data.join("link"), &boot, Line::Socket(home.socket())));
    link::listen(Arc::clone(&links), &home.link())?;
    let watch = Watch::from_systemd();
    watch.ready();
    loop {
        links.round(Duration::from_secs(20));
        watch.alive();
    }
}

/// Lets a radio get its software to the end before the hub goes off.
pub fn radio_wait(args: &Args) -> Outcome {
    radio::wait(&Home::new(args).radio());
    Ok(())
}

/// The guest page and the books.
pub fn guest(args: &Args) -> Outcome {
    let home = Home::new(args);
    let address = Zone::Guest.address();
    let share = home.share();
    let kiwix = args.folder("--kiwix").filter(|p| p.is_file());
    let texts = Texts::open(&share)?;
    let books = kiwix.map(|program| Arc::new(books::Books::new(texts, program, 8181, share.clone())));
    let guest = Arc::new(guest::Guest::new(Texts::open(&share)?, share, address.to_string()));
    runtime(24)?.block_on(async move {
        for zone in [Zone::Guest, Zone::Owner] {
            let side = side(zone);
            let side = Arc::new(Side { books: side.books.filter(|_| books.is_some()), ..side });
            if let Some(books) = &books {
                let app = books::router(Arc::clone(books), Arc::clone(&side));
                tokio::spawn(web::serve(listen(zone.address(), BOOKS_PORT)?, app, None));
            }
            let app = guest::router(Arc::clone(&guest), side);
            tokio::spawn(web::serve(listen(zone.address(), GUEST_PORT)?, app, None));
        }
        if let Some(books) = books {
            tokio::spawn(books.rest());
        }
        show_life(guest::router(guest, Arc::new(side(Zone::Guest))), address.to_string(), "/en/").await;
        Ok(())
    })
}

/// How the guests' pages answer on either network. On the private one they
/// have a port of their own, because the usual one leads to the dashboard.
fn side(zone: Zone) -> Side {
    let address = zone.address();
    let port = if zone == Zone::Guest { String::new() } else { format!(":{GUEST_PORT}") };
    Side {
        names: vec![address.to_string(), SHORT_NAME.into()],
        home: format!("http://{address}{port}/"),
        books: Some(format!("http://{address}:{BOOKS_PORT}")),
    }
}

/// Pretend Wi-Fi on this computer, which is as warm and as full as it is.
fn pretend(radios: usize, data: &Path) -> Pretend {
    Pretend { health: Arc::new(Mutex::new(pi::measure(data))), ..Pretend::with_radios(radios) }
}

/// Radios made of nothing, for the preview. Their buttons press themselves.
fn pretend_radios(
    args: &Args,
    folder: &Path,
    share: &Path,
    middle: Option<Spot>,
    line: Line,
) -> Result<(Arc<Radios>, radio::pretend::Pretend), Box<dyn Error>> {
    let library = args.folder("--firmware").map(|f| Library::open(&f)).transpose()?;
    let usb = radio::pretend::for_preview(library.clone(), middle);
    let hub = Box::new(move |patience| line.status_within(patience));
    let voice = Voice::new(share)?;
    let radios = Radios::open(Box::new(usb.clone()), library, folder, hub, voice, pi::now)?;
    Ok((Arc::new(radios), usb))
}

/// Only a standalone preview switch opts in. Skip folder names and other
/// values, and never infer consent from an unrecognized argument sequence.
fn preview_share_all(args: &Args) -> bool {
    let mut words = args.0.iter();
    let mut requested = false;
    while let Some(option) = words.next() {
        match option.as_str() {
            "--share-all" => requested = true,
            "--documents" | "--books" | "--archives" | "--maps" | "--apps" | "--state" | "--text"
            | "--radios" | "--phones" | "--firmware" | "--drive" | "--kiwix" => {
                // Args::value also treats option-shaped values as keys.
                if words.next().is_none_or(|value| value.starts_with("--")) {
                    return false;
                }
            }
            _ => return false,
        }
    }
    requested
}

/// Prepare the preview shelf before starting any guest services.
pub(crate) fn preview_hub(
    args: &Args,
    texts: Texts,
    folders: Folders,
    places: hub::Places,
    line: Line,
) -> std::io::Result<hub::Hub> {
    let store = Store::new(&places.share, Place::Point);
    let hub = hub::Hub::open_preview(texts, folders, places, store, line);
    println!("{} files in the library.", hub.library().catalog.len());
    if preview_share_all(args) {
        hub.publish(hub.library().catalog.iter().map(|i| i.key.clone()).collect())?;
    } else {
        hub.prepare();
    }
    Ok(hub)
}

/// All parts in one program, on any computer, with pretend Wi-Fi.
pub fn preview(args: &Args) -> Outcome {
    let folders = Folders {
        documents: args.need("--documents")?,
        books: args.folder("--books"),
        archives: args.folder("--archives"),
        maps: args.folder("--maps"),
        apps: args.folder("--apps"),
        own: Some(args.need("--state")?.join("own")),
    };
    let state = args.need("--state")?;
    let (share, device) = (state.join("share"), state.join("device"));
    std::fs::create_dir_all(&share)?;
    std::fs::create_dir_all(&device)?;
    let radios = args.value("--radios").and_then(|n| n.parse().ok()).unwrap_or(1);
    let phones = args.value("--phones").and_then(|n| n.parse().ok()).unwrap_or(3);
    let pretend = pretend(radios, &share);
    if let Ok(mut crowd) = pretend.crowd.lock() {
        *crowd = Some(Crowd { now: phones, most: Some(19) });
    }
    let start = Start { id: pi::now().to_string(), cut: false, data: "good".into() };
    let setup = Setup { start: Some(start), ..Setup::without_updates(&device) };
    let desk = Arc::new(Desk::new(Box::new(pretend), setup));
    let line = Line::Here(Arc::clone(&desk));
    let (place, link) = (state.join("radio"), state.join("link"));
    std::fs::create_dir_all(&link)?;
    let extras = Extras { firmware: args.folder("--firmware"), drive: args.folder("--drive"), ..Extras::default() };
    let places = hub::Places { state, share: share.clone(), text: args.need("--text")?, extras };
    let hub = preview_hub(args, Texts::open(&share)?, folders, places, line)?;
    // Every preview starts with the password that its sign-in page shows.
    let password = "try-the-life-raft-preview".to_string();
    {
        let mut inner = hub.lock();
        inner.saved.owner = Some(Proof::for_password(&password));
        hub.save(&inner)?;
    }
    if !hub.line.status().is_some_and(|s| s.network.owner) {
        let key = Psk::from_password(&password, Zone::Owner).ok_or("no key")?;
        hub.line.ask(Ask::PrivateWifi { key, wait: false });
    }

    let hosts: Vec<String> = ["localhost", "127.0.0.1"].map(String::from).to_vec();
    let texts = Texts::open(&share)?;
    let books = args.folder("--kiwix");
    let books = books.map(|program| Arc::new(books::Books::new(texts, program, 8181, share.clone())));
    let side = Arc::new(Side {
        names: hosts.clone(),
        home: format!("http://localhost:{GUEST_PORT}/"),
        books: books.as_ref().map(|_| format!("http://localhost:{BOOKS_PORT}")),
    });
    // The people around the pretend radios should be on the map.
    let middle = map::known(&hub.site(), None).or_else(|| hub.library().maps().middle());
    let (radios, usb) = pretend_radios(args, &place, &share, middle, Line::Here(Arc::clone(&desk)))?;
    let links = Arc::new(link::Links::open(&link, "preview", Line::Here(Arc::clone(&desk))));
    let hub = Arc::new(hub);
    let guest = Arc::new(guest::Guest::new(Texts::open(&share)?, share, format!("localhost:{GUEST_PORT}")));
    let owner = Arc::new(owner::Owner {
        hub: Arc::clone(&hub),
        hosts,
        guest_link: side.home.clone(),
        preview: Some(password.clone()),
        certificates: None,
        radios: radio::Line::Here(Arc::clone(&radios)),
        radio_copies: Some(place.join("copies")),
        link: link::Line::Here(Arc::clone(&links)),
    });
    runtime(24)?.block_on(async move {
        let here = Ipv4Addr::LOCALHOST;
        tokio::spawn(web::serve(listen(here, GUEST_PORT)?, guest::router(guest, Arc::clone(&side)), None));
        // What http://liferaft/ shows on the private Wi-Fi, for looking at it.
        tokio::spawn(web::serve(listen(here, OWNER_PLAIN_PORT)?, owner::way_in(Arc::clone(&owner)), None));
        tokio::spawn(web::serve(listen(here, OWNER_PORT)?, owner::router(owner), None));
        if let Some(books) = books {
            tokio::spawn(web::serve(listen(here, BOOKS_PORT)?, books::router(Arc::clone(&books), side), None));
            tokio::spawn(books.rest());
        }
        std::thread::spawn(move || loop {
            links.round(Duration::from_secs(60));
        });
        let library = Arc::clone(&hub);
        std::thread::spawn(move || library.watch_the_library(None));
        tokio::spawn(watch_the_clock(hub, None, radio::Line::Here(Arc::clone(&radios))));
        std::thread::spawn(move || {
            let mut rounds = 0u32;
            loop {
                rounds = rounds.wrapping_add(1);
                desk.tick();
                radios.look();
                if let Answer::View(view) = radios.answer(radios::Ask::View) {
                    usb.live(&view, rounds);
                }
                std::thread::sleep(Duration::from_secs(2));
            }
        });
        println!(
            "Guest page:  http://localhost:{GUEST_PORT}\nDashboard:   http://localhost:{OWNER_PORT}\nPassword:    {password}\nStop with Ctrl+C."
        );
        tokio::signal::ctrl_c().await
    })?;
    Ok(())
}
