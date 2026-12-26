//! LoRa radios: what is plugged in, new software for them, and messages.

use super::steps::{self, Act, Snag};
use super::{App, Fields, Owner, Posted, Who, field, genuine};
use crate::radio::by_own_number;
use crate::web::{self, Download, Piece};
use axum::Router;
use axum::extract::{Form, Path, Query, State};
use axum::http::{HeaderMap, Method};
use axum::response::Response;
use axum::routing::{get, post};
use jiff::Timestamp;
use liferaft_core::access::SignedIn;
use liferaft_core::bands::Band;
use liferaft_core::companion::Air;
use liferaft_core::control::Secret;
use liferaft_core::health::size;
use liferaft_core::lang::Lang;
use liferaft_core::radio::{Firmware, Kept, Role, Running, Stop, Way};
use liferaft_core::radios::{
    Answer, Ask, End, First, Job, Link, No, Offer, Press, Seen, Sockets, State as Mood, Step, Then, Trouble, View, Work,
};
use minijinja::value::Serde;
use minijinja::{Value, context};
use std::sync::Arc;

pub fn routes() -> Router<Arc<Owner>> {
    Router::new()
        .route("/radios", get(list))
        .route("/radios/find", get(find))
        .route("/radios/phone", get(phone))
        .route("/radios/work", get(work))
        .route("/radios/work/{what}", post(work_button))
        .route("/radios/at/{at}", get(one))
        .route("/radios/at/{at}/help", get(help))
        .route("/radios/at/{at}/software", get(software).post(write))
        .route("/radios/at/{at}/back/{copy}", get(back_page).post(back))
        .route("/radios/at/{at}/{what}", post(button))
        .route("/radios/copies/{key}/forget", post(forget))
        .route("/radios/copies/{key}/{file}", get(copy_file))
}

/// How the last request went.
const DONE: [(&str, &str); 3] = [
    ("asked", "The hub is asking it. That takes up to 12 seconds."),
    ("forgotten", "The copy is deleted."),
    ("stopping", "The hub stops as soon as it can."),
];

pub(crate) fn why_not(no: No) -> &'static str {
    match no {
        No::Busy => "The hub is working on a radio. One at a time.",
        No::Gone => "That radio isn't plugged in any more.",
        No::Late => "It's too late to stop that, or it was already over.",
        No::Battery => "The hub's battery is too low for this. Charge it to at least 20 percent, or plug the hub in.",
        No::Trial => "The hub is trying out an update and might restart. Wait two minutes.",
        No::Full => "The memory card is too full for a copy of the radio. Delete old copies or share fewer files.",
        No::NoCopy => "That copy isn't there any more.",
        No::NoLibrary => "This hub's card has no radio software on it.",
        No::Text => "Write something, and keep it short enough for the radio.",
        No::Name => "Give the radio a name of up to 31 letters, and for Meshtastic a short name of up to four.",
        No::Password => "A repeater or room server needs a password with 8 to 15 letters, numbers or signs.",
        No::Refused => "The radio didn't take that. Check that it has a region.",
        No::Silent => "The radio didn't answer. Check its cable and try again.",
        No::NotYours => "The dashboard isn't allowed to do that.",
        No::NoChat => "That channel or person isn't on this radio any more, or can't get messages.",
        No::NotReady => "The hub isn't connected to this radio right now. Wait a few seconds and try again.",
        No::Channel => {
            "That isn't a name or a link for a channel. A name has up to 11 letters with Meshtastic and up to 31 with MeshCore. A link has to come from the same kind of radio."
        }
        No::Places => "This radio can't hold any more channels. Remove one first.",
        No::Crowd => "The group is full. It holds 30 people, so remove somebody first.",
        No::Queue => {
            "The hub keeps trying to send so many texts already that more would take too much time on the air. Stop some of them first."
        }
        No::Repeats => "Four announcements go out again and again already. Stop one of them first.",
        No::Clock => {
            "The hub's clock may be wrong, so it can't know when to stop. Set the clock on the Home page first, or send it only once."
        }
        No::Region => {
            "The hub doesn't know which radio region it is in, and a radio with the wrong one could break the law. Choose it first, in Settings under “Where this hub is”."
        }
        No::Stop(stop) => why_stopped(stop),
    }
}

fn why_stopped(stop: Stop) -> &'static str {
    match stop {
        Stop::WrongBoard => "That board doesn't fit the chip in this radio.",
        Stop::WrongFirmware => "That software is for another chip.",
        Stop::TooSmall => "The memory in this radio is too small for it.",
        Stop::SoftDevice => {
            "This radio has another version of its maker's own radio software. Writing over it could ruin the radio, so the hub won't."
        }
        Stop::DamagedFile => "The software on the hub's memory card is damaged, so the hub won't write it.",
        Stop::BadCopy => "The copy is damaged or doesn't fit, so the hub won't write it.",
        Stop::SettingsMissing => {
            "The settings and keys on this radio couldn't be saved. To go on anyway, tick the box that says they may be lost."
        }
        Stop::NoWayBack => {
            "Nothing here could bring back what is on this radio now. To go on anyway, tick the box that says it may be lost."
        }
        Stop::OtherRadio => "That copy is from another radio.",
        Stop::RadioChanged => "Another radio is in that socket now.",
        Stop::LookFirst => "The hub has to look at the chip first.",
        Stop::NotConfirmed => "The words don't match. Type them exactly as they are shown.",
    }
}

/// What went wrong with a radio, and what helps.
fn why_failed(why: Trouble) -> &'static str {
    match why {
        Trouble::Unplugged => "The radio went away. Check the cable, or try another one. Some cables only carry power.",
        Trouble::NoLoader => "The radio didn't open for new software, also not by hand.",
        Trouble::Locked => "The maker has locked this chip, so it only takes the maker's own software.",
        Trouble::Reading => "The hub couldn't read the radio. Try another cable or another USB socket.",
        Trouble::Writing => {
            "What arrived on the radio was not what the hub sent. Try another cable or another USB socket."
        }
        Trouble::NoAnswer => {
            "The software is on the radio, but the radio doesn't answer. Unplug it, plug it in again and wait a minute."
        }
        Trouble::Storage => "The hub couldn't save or read something on its own memory card.",
        Trouble::Stop(stop) => why_stopped(stop),
    }
}

/// Without the parts of a version that only its makers need.
fn version(text: &str) -> String {
    let plain = text.trim_start_matches('v').split('-').next().unwrap_or("");
    plain.split('.').take(3).collect::<Vec<_>>().join(".")
}

fn software_name(firmware: Firmware, number: &str, role: Option<Role>) -> String {
    let kind = match role {
        Some(Role::CompanionUsb) => " for computers, over USB",
        Some(Role::CompanionBluetooth) => " for phones, over Bluetooth",
        Some(Role::Repeater) => " as a repeater",
        Some(Role::RoomServer) => " as a room server",
        Some(Role::Node) | None => "",
    };
    format!("{} {}{kind}", firmware.name(), version(number))
}

pub(super) fn named(running: &Running) -> String {
    software_name(running.firmware, &running.version, running.role)
}

/// What people do with it.
fn purpose(role: Role) -> &'static str {
    match role {
        Role::Node => {
            "For the Meshtastic app on phones and computers. It also passes messages on. The hub can show and send messages with it."
        }
        Role::CompanionBluetooth => "For the MeshCore app on a phone. The hub can't send messages with it.",
        Role::CompanionUsb => {
            "For a computer on the cable, such as this hub, which can then show and send messages. Not for phones."
        }
        Role::Repeater => "Stands somewhere high and passes messages on. Nobody writes on it.",
        Role::RoomServer => "Keeps the messages of a group for people who come by later.",
    }
}

/// Whether a phone can connect to it with an app.
fn for_phones(running: &Running) -> bool {
    running.firmware == Firmware::Meshtastic || running.role == Some(Role::CompanionBluetooth)
}

fn when(seconds: i64) -> String {
    jiff::Timestamp::from_second(seconds).map_or_else(|_| String::new(), |t| web::moment(t, Lang::En))
}

/// How a radio stands, in a word or two.
pub(super) fn standing(radio: &Seen) -> (&'static str, &'static str) {
    match (radio.state, radio.region, radio.link) {
        (Mood::Busy, ..) | (_, _, Link::Busy) => ("", "Being worked on"),
        (Mood::Asking, ..) => ("", "Being identified"),
        (Mood::Unasked, ..) => ("look", "Not identified"),
        (Mood::Quiet, ..) => ("look", "Doesn't answer"),
        (Mood::Drive, ..) => ("look", "Waits for software"),
        (Mood::Known, Some(false), _) => ("look", "No region"),
        (Mood::Known, _, Link::Opening) => ("", "Connecting"),
        (Mood::Known, _, Link::Silent) => ("look", "Stopped answering"),
        (Mood::Known, ..) if radio.signs.sends == Some(false) => ("look", "Sending is off"),
        (Mood::Known, ..) if !talks(radio) && !steps::keeps(radio) => ("look", "No channel"),
        (Mood::Known, Some(true), Link::Open) => ("good", "Ready to send"),
        (Mood::Known, None, Link::Open) => ("", "Connected"),
        (Mood::Known, ..) if talks(radio) => ("", "Not in use"),
        (Mood::Known, Some(true), _) => ("good", "Works by itself"),
        (Mood::Known, None, _) => ("", "Works by itself"),
    }
}

/// What the hub sees on USB, for somebody whose radio doesn't show up.
pub(super) fn sockets(usb: &Sockets) -> Value {
    let (others, lineless) = (usb.others.join(", "), usb.lineless.join(", "));
    context! { empty => usb.empty, stuck => usb.stuck, overloads => usb.overloads, others, lineless }
}

/// Where a radio is stuck, and what helps.
fn trouble(radio: &Seen, snag: Snag, now: Timestamp) -> Value {
    let (at, id) = (web::encode(&radio.at), radio.id.as_deref().map(web::encode).unwrap_or_default());
    let acts = snag.acts(radio).into_iter().map(|act| {
        let (form, to, words) = match act {
            Act::Greet(words) => (true, format!("/radios/at/{at}/greet"), words),
            Act::Use => (true, format!("/messages/{id}/use"), "Use it for messages"),
            Act::Page(page, words) => (false, page.replace("{at}", &at).replace("{id}", &id), words),
        };
        context! { form, to, words, on => act == Act::Use }
    });
    context! {
        step => snag.step(),
        about => steps::STEPS[snag.step() - 1],
        next => snag.is_next(),
        title => snag.title(),
        knows => snag.knows(radio, now),
        maybe => Serde(snag.maybe()),
        tries => Serde(snag.tries()),
        compare => (snag == Snag::Nobody).then(|| steps::compare(radio)).flatten(),
        acts => acts.collect::<Vec<_>>(),
    }
}

pub(super) fn shown(radio: &Seen, view: &View) -> Value {
    let name = radio.name.clone().or(radio.board.clone()).unwrap_or_else(|| radio.usb.clone());
    let newer = radio.running.as_ref().and_then(|r| {
        let stock = view.stock.as_ref()?;
        let ours = if r.firmware == Firmware::Meshtastic { &stock.meshtastic } else { &stock.meshcore };
        let parts = |t: &str| version(t).split('.').map(|n| n.parse().unwrap_or(0)).collect::<Vec<u32>>();
        (parts(ours) > parts(&r.version)).then(|| version(ours))
    });
    let copies = copies_of(view, radio);
    let now = Timestamp::from_second(view.now).unwrap_or_default();
    let steps = steps::steps(radio, now);
    let good = steps.iter().filter(|s| s.1 == "good").count();
    let steps = steps.map(|(about, mood, text)| context! { about, mood, text }).to_vec();
    let (mood, word) = standing(radio);
    context! {
        steps,
        good,
        snag => steps::snag(radio, now).map(|snag| trouble(radio, snag, now)),
        mood,
        word,
        at => &radio.at,
        name,
        usb => &radio.usb,
        state => Serde(radio.state),
        software => radio.running.as_ref().map(named),
        newer,
        board => &radio.board,
        says => radio.running.as_ref().and_then(|r| r.board.clone()),
        chip => radio.found.as_ref().map(|f| f.chip.name()),
        flash => radio.found.as_ref().and_then(|f| f.flash).map(|b| b >> 20),
        silent => radio.region == Some(false),
        talks => talks(radio),
        id => &radio.id,
        used => radio.link != Link::Off,
        connected => radio.link == Link::Open,
        room => radio.room,
        phones => radio.running.as_ref().is_some_and(for_phones),
        channels => Serde(&radio.channels),
        meshtastic => radio.running.as_ref().is_some_and(|r| r.firmware == Firmware::Meshtastic),
        keeper => radio.running.as_ref().is_some_and(|r| matches!(r.role, Some(Role::Repeater | Role::RoomServer))),
        copies,
    }
}

/// It can send a message. Repeaters have none of their own.
pub(super) fn talks(radio: &Seen) -> bool {
    radio.state == Mood::Known && !radio.channels.is_empty()
}

fn copies_of(view: &View, radio: &Seen) -> Vec<Value> {
    let ids = [radio.found.as_ref().map(|f| f.id.clone()), radio.id.as_deref().map(by_own_number)];
    view.copies.iter().filter(|k| ids.iter().flatten().any(|id| *id == k.found.id)).map(copy).collect()
}

fn copy(kept: &Kept) -> Value {
    let files =
        [("Its whole memory", &kept.memory), ("Its program", &kept.program), ("Its settings and keys", &kept.settings)];
    let files: Vec<Value> = files
        .into_iter()
        .filter_map(|(what, saved)| {
            let saved = saved.as_ref()?;
            Some(context! { what, file => &saved.file, size => size(saved.bytes) })
        })
        .collect();
    context! {
        key => &kept.key,
        name => kept.name.clone().unwrap_or_else(|| "A radio without a name".into()),
        made => when(kept.made),
        software => kept.found.running.as_ref().map_or_else(|| "Unknown software".to_string(), named),
        files,
        // A drive doesn't take a memory back whose program it never showed.
        whole => kept.memory.is_some() || kept.program.is_some(),
    }
}

impl Owner {
    pub(super) async fn radios(&self) -> Option<View> {
        if let Answer::View(view) = self.radios.ask_from_page(Ask::View).await { Some(*view) } else { None }
    }

    fn radio_page(&self, who: &SignedIn, template: &str, q: &Fields, problem: Option<No>, more: Value) -> Response {
        self.about_radios(who, "radios", (template, &DONE), q, problem, more)
    }

    /// A page with how the last request went, also if it comes from the part
    /// for radios.
    pub(super) fn about_radios(
        &self,
        who: &SignedIn,
        tab: &str,
        (template, good): (&str, &[(&str, &'static str)]),
        q: &Fields,
        problem: Option<No>,
        more: Value,
    ) -> Response {
        let asked = q.get("problem").and_then(|code| No::all().into_iter().find(|no| no.code() == *code));
        let problems: Vec<_> = match (problem.or(asked), q.get("problem").map(String::as_str)) {
            (Some(no), _) => vec![why_not(no)],
            (None, Some("form")) => vec!["That page was too old. Try again."],
            (None, Some("sure")) => vec!["Nothing was sent. Tick the box first, because it goes out to everybody."],
            _ => vec![],
        };
        let done = q.get("done").and_then(|code| good.iter().find(|(c, _)| c == code)).map(|(_, t)| *t);
        self.page(Some(who), tab, template, None, context! { problems, done, ..more })
    }

    /// Asks for a change, and goes on to a page that shows how it went.
    async fn radio_change(&self, ask: Ask, page: &str, good: &str) -> Response {
        match self.radios.ask_from_page(ask).await {
            Answer::No { why } => web::redirect(&format!("{page}?problem={}", why.code())),
            _ => web::redirect(good),
        }
    }
}

async fn list(State(owner): App, axum::Extension(who): Who, Query(q): Query<Fields>) -> Response {
    let Some(view) = owner.radios().await else {
        return owner.radio_page(&who, "owner/radios.html", &q, None, context! { there => false });
    };
    let more = context! {
        there => true,
        radios => view.radios.iter().map(|r| shown(r, &view)).collect::<Vec<_>>(),
        asking => view.radios.iter().any(|r| r.state == Mood::Asking),
        job => view.job.as_ref().map(|j| context! { name => &j.name, over => j.end.is_some() }),
        unfinished => Serde(&view.unfinished),
        copies => view.copies.iter().map(copy).collect::<Vec<_>>(),
        unread => view.unread,
        usb => sockets(&view.usb),
        stock => view.stock.as_ref().map(|s| context! {
            boards => s.boards, meshtastic => version(&s.meshtastic), meshcore => version(&s.meshcore),
        }),
    };
    owner.radio_page(&who, "owner/radios.html", &q, None, more)
}

/// The apps that connect a phone to a radio, and how.
async fn phone(State(owner): App, axum::Extension(who): Who) -> Response {
    owner.phone_page(Some(&who))
}

async fn one(
    State(owner): App,
    axum::Extension(who): Who,
    Path(at): Path<String>,
    Query(q): Query<Fields>,
) -> Response {
    let view = owner.radios().await.unwrap_or_default();
    let Some(radio) = view.radios.iter().find(|r| r.at == at) else { return web::redirect("/radios?problem=gone") };
    let more = context! { r => shown(radio, &view), stock => view.stock.is_some() };
    owner.radio_page(&who, "owner/radio.html", &q, None, more)
}

/// The ten steps of one radio, and what helps where it got stuck. The page looks
/// again by itself, so that whoever is busy with a cable sees at once what
/// changed.
async fn help(
    State(owner): App,
    axum::Extension(who): Who,
    Path(at): Path<String>,
    Query(q): Query<Fields>,
) -> Response {
    let view = owner.radios().await.unwrap_or_default();
    let radio = view.radios.iter().find(|r| r.at == at).map(|r| shown(r, &view));
    // It was unplugged for a moment, which may be one of the things to try.
    let more = context! { r => radio, at, usb => sockets(&view.usb) };
    owner.radio_page(&who, "owner/radio_help.html", &q, None, more)
}

/// What to try when a radio doesn't show up at all: one thing at a time, and
/// what it means if the radio is there afterwards.
const TRIES: [(&str, &str, &str); 6] = [
    (
        "Does the radio have power?",
        "Plug it into the Raspberry Pi. Most radios then show a light or a picture. If yours stays dark, press its power button for a few seconds, or let it charge for ten minutes.",
        "It was probably off, or its battery was empty.",
    ),
    (
        "Take another USB cable",
        "Many cables only charge and look like all others. A cable that has copied pictures from a phone to a computer carries data. A light on the radio only shows that it has power.",
        "The other cable probably only carries power. Put a mark on it, so that nobody takes it for a radio again.",
    ),
    (
        "Plug it straight into the Raspberry Pi",
        "Leave out USB hubs and extension cables, and try another of the four sockets.",
        "The USB hub, the extension or that socket was probably the cause.",
    ),
    (
        "Wake it up",
        "Press the button marked RST once, and wait ten seconds.",
        "It was probably asleep or stuck. If that happens again, new software may help.",
    ),
    (
        "Open its loader",
        "Unplug the cable. Hold the button marked PRG, BOOT or USER while you plug it in again, count to three, and let go. The loader is a small program that talks over USB even if the radio's own software doesn't. Nothing on the radio changes.",
        "Its USB works. Its software is probably missing or doesn't use USB, and new software helps.",
    ),
    (
        "Try it on a computer",
        "Use the same cable. If the computer doesn't notice anything new either, the hub isn't the cause.",
        "",
    ),
];

async fn find(State(owner): App, axum::Extension(who): Who, Query(q): Query<Fields>) -> Response {
    let Some(view) = owner.radios().await else { return web::redirect("/radios") };
    let step = q.get("step").and_then(|n| n.parse().ok()).unwrap_or(0).min(TRIES.len());
    // The sockets that had a radio when somebody began to look for one more.
    let had = match q.get("had") {
        Some(had) => had.clone(),
        None => view.radios.iter().map(|r| r.at.as_str()).collect::<Vec<_>>().join(","),
    };
    let new = view.radios.iter().find(|r| !had.split(',').any(|at| at == r.at));
    let page = |step: usize| format!("/radios/find?step={step}&had={}", web::encode(&had));
    let more = context! {
        step,
        of => TRIES.len(),
        this => page(step),
        next => page(step + 1),
        before => step.checked_sub(1).map(page),
        try => TRIES.get(step).map(|&(title, text, _)| context! { title, text }),
        found => new.map(|r| shown(r, &view)),
        meant => new.and(TRIES.get(step)).map(|(_, _, meant)| *meant).filter(|m| !m.is_empty()),
        usb => sockets(&view.usb),
    };
    owner.radio_page(&who, "owner/radio_find.html", &q, None, more)
}

async fn button(
    State(owner): App,
    axum::Extension(who): Who,
    Path((at, what)): Path<(String, String)>,
    Form(fields): Posted,
) -> Response {
    let page = format!("/radios/at/{}", web::encode(&at));
    if !genuine(&who, &fields) {
        return web::redirect(&format!("{page}?problem=form"));
    }
    if what == "setup" && !who.recent {
        return Owner::again_first(&page);
    }
    let done = |code: &str| format!("{page}?done={code}");
    let radio = at.clone();
    let (ask, next) = match what.as_str() {
        "greet" => (Ask::Greet { radio }, done("asked")),
        "inspect" => (Ask::Inspect { radio }, "/radios/work".into()),
        "save" => (Ask::Save { radio }, "/radios/work".into()),
        "save-settings" => (Ask::SaveSettings { radio }, "/radios/work".into()),
        "setup" => (Ask::SetUp { radio, first: first(&fields) }, "/radios/work".into()),
        _ => return web::redirect(&page),
    };
    owner.radio_change(ask, &page, &next).await
}

fn first(fields: &[(String, String)]) -> First {
    let get = |name| field(fields, name).trim().to_string();
    First {
        name: get("name"),
        short: get("short"),
        password: Some(Secret(get("password"))).filter(|p| !p.0.is_empty()),
    }
}

/// Three steps on one address: the board, the software, and what that means.
async fn software(
    State(owner): App,
    axum::Extension(who): Who,
    Path(at): Path<String>,
    Query(q): Query<Fields>,
) -> Response {
    software_page(&owner, &who, &at, &q, None).await
}

async fn software_page(owner: &Owner, who: &SignedIn, at: &str, q: &Fields, problem: Option<No>) -> Response {
    let view = owner.radios().await.unwrap_or_default();
    let Some(radio) = view.radios.iter().find(|r| r.at == at) else { return web::redirect("/radios?problem=gone") };
    if radio.state == Mood::Busy {
        return web::redirect("/radios/work");
    }
    let ask = async |ask: Ask| owner.radios.ask_from_page(ask).await;
    // What was filled in before, when the page comes back with a problem.
    let before = |name: &str| q.get(name).cloned().unwrap_or_default();
    let filled = context! { then => before("then"), name => before("name"), short => before("short") };
    let base = context! { r => shown(radio, &view), f => filled };
    let show = |problem: Option<No>, more: Value| {
        owner.radio_page(who, "owner/software.html", &Fields::new(), problem, context! { ..more, ..base.clone() })
    };
    let look_first = || show(None, context! { step => "look" });
    if radio.found.is_none() && radio.way == Some(Way::Loader) {
        return look_first();
    }
    let boards = match ask(Ask::Boards { radio: at.into() }).await {
        Answer::Boards { boards } => boards,
        Answer::No { why } => return show(Some(why), context! { step => "none" }),
        _ => vec![],
    };
    let sure = boards.first().filter(|b| b.hint == liferaft_core::radio::Hint::Sure).map(|b| b.key.clone());
    let picked = q.get("board").cloned().or(sure).filter(|k| boards.iter().any(|b| b.key == *k));
    let Some(board) = picked.filter(|_| !q.contains_key("boards")) else {
        let known = boards.first().is_some_and(|b| b.hint != liferaft_core::radio::Hint::None);
        return show(problem, context! { step => "board", boards => Serde(&boards), known });
    };
    let name = boards.iter().find(|b| b.key == board).map(|b| b.name.clone());
    let Some(image) = q.get("image") else {
        let images = match ask(Ask::Images { radio: at.into(), board: board.clone() }).await {
            Answer::Images { images } => images,
            Answer::No { why } => return show(Some(why), context! { step => "none" }),
            _ => vec![],
        };
        let offer = |o: &Offer| {
            context! {
                key => &o.key,
                name => format!("{}{}", software_name(o.firmware, &o.version, Some(o.role)), o.look),
                purpose => purpose(o.role),
                supported => o.supported,
            }
        };
        let images: Vec<_> = images.iter().map(offer).collect();
        return show(problem, context! { step => "image", board, board_name => name, images });
    };
    let plan = ask(Ask::Plan { radio: at.into(), board: board.clone(), image: image.clone() }).await;
    let plan = match plan {
        Answer::Plan(plan) => *plan,
        Answer::No { why: No::Stop(Stop::LookFirst) } => return look_first(),
        Answer::No { why } => return show(Some(why), context! { step => "none" }),
        _ => return web::redirect("/radios"),
    };
    let Some(offer) = &plan.offer else { return web::redirect("/radios") };
    let copies: Vec<_> = plan.copies.iter().take(5).map(|(key, made)| context! { key, made => when(*made) }).collect();
    let more = context! {
        step => "plan",
        board,
        board_name => name,
        image => &offer.key,
        new => format!("{}{}", software_name(offer.firmware, &offer.version, Some(offer.role)), offer.look),
        phrase => &plan.phrase,
        whole => plan.way == Way::Loader,
        clears => plan.clears,
        keeps => plan.keeps,
        copies,
        // Phones set up this one, and the hub can't reach it over the cable.
        alone => offer.role == Role::CompanionBluetooth,
        meshtastic => offer.firmware == Firmware::Meshtastic,
        keeper => matches!(offer.role, Role::Repeater | Role::RoomServer),
    };
    show(problem, more)
}

async fn write(State(owner): App, axum::Extension(who): Who, Path(at): Path<String>, Form(fields): Posted) -> Response {
    // What was typed comes back with the page. The password doesn't.
    let again = fields.iter().filter(|(k, _)| k != "key" && k != "password").cloned().collect::<Fields>();
    if !genuine(&who, &fields) {
        return web::redirect("/radios?problem=form");
    }
    if !who.recent {
        let of = |name| web::encode(field(&fields, name));
        let page = format!("/radios/at/{}/software?board={}&image={}", web::encode(&at), of("board"), of("image"));
        return Owner::again_first(&page);
    }
    let then = match field(&fields, "then") {
        "keep" => Then::Keep,
        "first" => Then::First(first(&fields)),
        other => match other.strip_prefix("copy ") {
            Some(key) => Then::Copy { key: key.into() },
            None => Then::Nothing,
        },
    };
    let ask = Ask::Write {
        radio: at.clone(),
        board: field(&fields, "board").into(),
        image: field(&fields, "image").into(),
        typed: field(&fields, "typed").into(),
        lose: field(&fields, "lose") == "1",
        then,
    };
    match owner.radios.ask_from_page(ask).await {
        Answer::No { why } => software_page(&owner, &who, &at, &again, Some(why)).await,
        _ => web::redirect("/radios/work"),
    }
}

async fn back_page(
    State(owner): App,
    axum::Extension(who): Who,
    Path((at, key)): Path<(String, String)>,
    Query(q): Query<Fields>,
) -> Response {
    let view = owner.radios().await.unwrap_or_default();
    let Some(radio) = view.radios.iter().find(|r| r.at == at) else { return web::redirect("/radios?problem=gone") };
    let Some(kept) = view.copies.iter().find(|k| k.key == key) else { return web::redirect("/radios?problem=no-copy") };
    let base = context! { r => shown(radio, &view), c => copy(kept) };
    match owner.radios.ask_from_page(Ask::PlanBack { radio: at, copy: key }).await {
        Answer::Plan(plan) => {
            let more = context! { step => "back", phrase => &plan.phrase, whole => plan.way == Way::Loader, ..base };
            owner.radio_page(&who, "owner/software.html", &q, None, more)
        }
        Answer::No { why: No::Stop(Stop::LookFirst) } => {
            owner.radio_page(&who, "owner/software.html", &q, None, context! { step => "look", ..base })
        }
        Answer::No { why } => {
            owner.radio_page(&who, "owner/software.html", &q, Some(why), context! { step => "none", ..base })
        }
        _ => web::redirect("/radios"),
    }
}

async fn back(
    State(owner): App,
    axum::Extension(who): Who,
    Path((at, key)): Path<(String, String)>,
    Form(fields): Posted,
) -> Response {
    let page = format!("/radios/at/{}/back/{}", web::encode(&at), web::encode(&key));
    if !genuine(&who, &fields) {
        return web::redirect(&format!("{page}?problem=form"));
    }
    if !who.recent {
        return Owner::again_first(&page);
    }
    let (typed, lose) = (field(&fields, "typed").into(), field(&fields, "lose") == "1");
    owner.radio_change(Ask::Back { radio: at, copy: key, typed, lose }, &page, "/radios/work").await
}

/// What the hub is doing right now, for somebody who watches it.
pub(crate) fn doing(job: &Job) -> (&'static str, &'static str) {
    match job.step {
        Step::Settings => ("Reading its settings", "Nothing on the radio has changed yet."),
        Step::Loader => ("Opening it for new software", "The radio restarts for this."),
        Step::Press(Press::ResetTwice) => (
            "Press the reset button twice",
            "Press the small button marked RESET or RST twice, quickly, like a double click. A light on the radio starts to pulse, and the hub goes on by itself.",
        ),
        Step::Press(Press::HoldBoot) => (
            "Press two buttons",
            "Hold the button marked BOOT, PRG or USER. Press RST once, then let go of both. If there is no RST button, unplug the radio, hold BOOT while you plug it in again, then let go. The hub goes on by itself.",
        ),
        Step::Press(Press::HoldBootsel) => (
            "Plug it in with the button held",
            "Unplug the radio. Hold its BOOTSEL or BOOT button while you plug it in again, then let go. The hub goes on by itself.",
        ),
        Step::Reading => ("Saving everything that is on it", "Nothing on the radio has changed yet."),
        Step::Checking => ("Checking the new software", "Nothing on the radio has changed yet."),
        Step::Clearing => ("Clearing the radio", "Leave the radio and the hub plugged in."),
        Step::Writing => ("Writing the new software", "Leave the radio and the hub plugged in."),
        Step::Starting => ("Waiting for the radio to start", "The first start can take a minute."),
        Step::Naming => ("Putting its settings on", "The radio restarts once more after this."),
    }
}

/// Whether MeshCore has said what a radio should use in this region.
fn meshcore_knows(here: Option<&Band>) -> bool {
    here.and_then(Air::first).is_some()
}

fn ending(job: &Job, end: &End, here: Option<&Band>) -> Value {
    let (good, title, text) = match end {
        End::Cancelled => (true, "Stopped", "Nothing on the radio has changed.".to_string()),
        End::Failed { why, changed, .. } => {
            let rest = if *changed {
                " The radio isn't finished and may stay dark. It isn't broken: its own loader still works, so you can try again or put a copy back."
            } else {
                " Nothing on the radio has changed."
            };
            (false, "That didn't work", format!("{}{rest}", why_failed(*why)))
        }
        End::Good { running, settings, .. } => {
            let name = running.as_ref().map(named);
            match (job.work, name, settings) {
                (Work::Inspect, ..) => (true, "The hub knows this radio now", "Nothing on it has changed.".into()),
                (Work::Save, ..) => (true, "Saved", "The copy is on the hub. Nothing on the radio has changed.".into()),
                (Work::SetUp, _, Some(true)) => {
                    let ruled = running.as_ref().is_some_and(|r| r.firmware == Firmware::Meshtastic) || meshcore_knows(here);
                    let text = if ruled { "It has its name and the rules for the air in your region." } else { "It has its name. MeshCore doesn't tell the hub what to use in your region, so choose that in the MeshCore app." };
                    (true, "The radio is ready", text.into())
                }
                (Work::SetUp, ..) => (false, "The settings didn't go on", "The radio works, but it kept its old settings. Try once more.".into()),
                (_, Some(name), Some(true)) => (true, "The radio is ready", format!("It runs {name}, with its settings.")),
                (_, Some(name), None) => (true, "The software is on", format!("It runs {name}. It still needs a name and a region before it can send.")),
                (_, Some(name), Some(false)) => (false, "The software is on, but not the settings", format!("It runs {name}. The old settings are still in the copy on the hub.")),
                (_, None, _) => (true, "The software is on", "It is written and checked. This software only talks to a phone, so give it a name and a region with its app.".into()),
            }
        }
    };
    let copy = match end {
        End::Good { copy, .. } | End::Failed { copy, .. } => copy.clone(),
        End::Cancelled => None,
    };
    let changed = matches!(end, End::Failed { changed: true, .. });
    // Software that the hub can't talk to is for phones only.
    let phones = !matches!(job.work, Work::Inspect | Work::Save)
        && matches!(end, End::Good { running, .. } if running.as_ref().is_none_or(for_phones));
    context! { good, title, text, copy, changed, phones }
}

async fn work(State(owner): App, axum::Extension(who): Who, Query(q): Query<Fields>) -> Response {
    let view = owner.radios().await.unwrap_or_default();
    let Some(job) = &view.job else { return web::redirect("/radios") };
    let (title, text) = doing(job);
    let more = context! {
        name => &job.name,
        at => &job.radio,
        work => Serde(job.work),
        title,
        text,
        hands => matches!(job.step, Step::Press(_)),
        percent => job.percent,
        harmless => job.harmless,
        end => job.end.as_ref().map(|e| ending(job, e, owner.hub.site().content.locale.band())),
    };
    owner.radio_page(&who, "owner/work.html", &q, None, more)
}

async fn work_button(
    State(owner): App,
    axum::Extension(who): Who,
    Path(what): Path<String>,
    Form(fields): Posted,
) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/radios/work?problem=form");
    }
    if what == "stop" {
        return owner.radio_change(Ask::Cancel, "/radios/work", "/radios/work?done=stopping").await;
    }
    // Only places that this dashboard has.
    let next = Some(field(&fields, "next")).filter(|n| n.starts_with("/radios")).unwrap_or("/radios");
    owner.radio_change(Ask::Noted, "/radios", next).await
}

async fn forget(
    State(owner): App,
    axum::Extension(who): Who,
    Path(key): Path<String>,
    Form(fields): Posted,
) -> Response {
    match (genuine(&who, &fields), field(&fields, "sure")) {
        (false, _) => web::redirect("/radios?problem=form"),
        (true, "1") => owner.radio_change(Ask::Forget { copy: key }, "/radios", "/radios?done=forgotten").await,
        _ => web::redirect("/radios"),
    }
}

/// A part of a copy, for keeping it somewhere else.
/// The keys of a radio are in there.
async fn copy_file(
    State(owner): App,
    axum::Extension(who): Who,
    Path((key, file)): Path<(String, String)>,
    method: Method,
    headers: HeaderMap,
) -> Response {
    if !who.recent {
        return Owner::again_first("/radios");
    }
    let view = owner.radios().await.unwrap_or_default();
    let kept = view.copies.iter().find(|k| k.key == key);
    let saved = kept.and_then(|k| [&k.memory, &k.program, &k.settings].into_iter().flatten().find(|s| s.file == file));
    let (Some(folder), Some(kept), Some(saved)) = (&owner.radio_copies, kept, saved) else {
        return web::redirect("/radios?problem=no-copy");
    };
    let about = Download {
        name: format!("radio-{}-{}", kept.key, saved.file),
        mime: "application/octet-stream",
        length: saved.bytes,
        tag: saved.sha256[..16].into(),
        attach: true,
    };
    let path = folder.join(&kept.key).join(&saved.file);
    web::download(&method, &headers, about, |range| vec![Piece::File(path.clone(), range)])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_are_short() {
        assert_eq!(version("2.7.26.54e0d8d"), "2.7.26");
        assert_eq!(version("v1.19.0-a292187"), "1.19.0");
        assert_eq!(software_name(Firmware::MeshCore, "1.19.0", Some(Role::Repeater)), "MeshCore 1.19.0 as a repeater");
    }

    #[test]
    fn every_problem_ends_with_a_full_stop() {
        for no in No::all() {
            assert!(why_not(no).ends_with('.'), "{no:?}");
        }
        for why in Trouble::OWN {
            assert!(why_failed(why).ends_with('.'), "{why:?}");
        }
    }
}
