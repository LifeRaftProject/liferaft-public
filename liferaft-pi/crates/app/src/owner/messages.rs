//! Messages over LoRa radio: the dashboard as the app for a radio on the hub.

use super::{App, Fields, Owner, Posted, Who, field, genuine};
use crate::map;
use crate::web;
use axum::Router;
use axum::extract::{Form, Path, Query, State};
use axum::http::StatusCode;
use axum::response::Response;
use axum::routing::{get, post};
use jiff::Timestamp;
use liferaft_core::access::SignedIn;
use liferaft_core::chat::{
    self, Care, Chat, Going, Kind, Message, Person, Reach, State as Sent, Which, Why, person_in,
};
use liferaft_core::control::Secret;
use liferaft_core::lang::Lang;
use liferaft_core::places::Spot;
use liferaft_core::qr;
use liferaft_core::radios::{Answer, Ask, Channels, Chats, Link, No, Page, People, State as Mood, Station};
use minijinja::value::Serde;
use minijinja::{Value, context};
use serde_json::json;
use std::sync::Arc;

pub fn routes() -> Router<Arc<Owner>> {
    Router::new()
        .route("/messages", get(list))
        .route("/messages/news", get(news))
        .route("/messages/enough", post(enough))
        .route("/messages/{radio}/use", post(use_it))
        .route("/messages/{radio}/hello", post(hello))
        .route("/messages/{radio}/people", get(people))
        .route("/messages/{radio}/channels", get(channels).post(add_channel))
        .route("/messages/{radio}/channels/{chat}/remove", post(remove_channel))
        .route("/messages/{radio}/{chat}", get(one).post(send))
        .route("/messages/{radio}/{chat}/again", post(again))
        .route("/messages/{radio}/{chat}/clear", post(clear))
}

/// How the last request went.
const DONE: [(&str, &str); 21] = [
    ("used", "The hub uses this radio for messages now. It takes up to 12 seconds to connect."),
    ("unused", "The hub leaves this radio alone now. Its messages stay here until you delete them."),
    ("hello", "The radio is telling the others that it's here. That can take a minute, and some of them answer."),
    ("added", "The channel is on the radio."),
    ("removed", "The channel is off the radio. Its messages stay here until you delete them."),
    ("cleared", "The conversation is deleted."),
    ("sent", "Your text is on its way to the radio."),
    ("answering", "The hub answers people who ask this radio now."),
    ("quiet", "The hub doesn't answer anybody over this radio any more."),
    ("warned", "Saved. Somebody new gets a first text now. Under Messages you see whether it arrives."),
    ("unwarned", "The hub doesn't write to anybody about itself any more."),
    ("joined", "Added. They get a first text now. Their conversation shows whether it arrives."),
    ("left", "Removed from the group."),
    ("asked", "The question is on its way. Each person takes a few seconds on the air."),
    ("stopped", "The hub doesn't ask anybody any more. Answers still show under Messages."),
    ("safe", "Marked as OK."),
    ("enough", "The hub doesn't try that again."),
    ("said", "The announcement is out."),
    ("repeating", "The announcement is out, and the hub says it again until its end."),
    ("no-more", "Stopped. The hub doesn't send it again. What is out already can't be taken back."),
    ("told", "Your text is on its way to everybody in the group. Each of them takes a few seconds on the air."),
];

pub(super) fn now() -> Timestamp {
    Timestamp::now()
}

fn moment(seconds: i64) -> String {
    Timestamp::from_second(seconds).map_or_else(|_| String::new(), |t| web::moment(t, Lang::En))
}

/// "7:05 AM" for today, and with the day for everything before.
pub(crate) fn brief(seconds: i64, now: Timestamp) -> String {
    let day = |t| web::local(t).date();
    match Timestamp::from_second(seconds) {
        Ok(at) if day(at) == day(now) => web::clock(web::local(at).time(), Lang::En),
        _ => moment(seconds),
    }
}

/// "5 minutes ago"
pub(super) fn ago(seconds: i64, now: Timestamp) -> String {
    let count = |n: i64, what: &str| format!("{n} {what}{} ago", if n == 1 { "" } else { "s" });
    match now.as_second() - seconds {
        // The clocks of radios are never quite the same.
        -120..90 => "just now".into(),
        gone @ 90..3570 => count((gone + 30) / 60, "minute"),
        gone @ 3570..84600 => count((gone + 1800) / 3600, "hour"),
        _ => format!("on {}", moment(seconds)),
    }
}

pub(crate) fn way(hops: u32) -> String {
    match hops {
        0 => "directly".into(),
        1 => "through 1 other radio".into(),
        n => format!("through {n} other radios"),
    }
}

pub(super) fn why_lost(why: Why) -> &'static str {
    match why {
        Why::NoAnswer => "No answer from their radio",
        Why::NoKey => "Not sent. One of the two radios doesn't have the key of the other yet",
        Why::TooFast => "Not sent. Those were too many texts in a short time",
        Why::AirFull => "Not sent. The radio has used up its time on the air for this hour",
        Why::NoChannel => "Not sent. This channel or person isn't on the radio any more",
        Why::TooLong => "Not sent. It is too long for the radio",
        Why::Refused => "Not sent. The radio didn't take it",
        Why::Away => "Not sent. The radio didn't answer",
        Why::Cut => "Not sent. The hub went off before the radio had it",
    }
}

/// What became of a text that went out, and what the hub still does about it.
pub(crate) fn fate(m: &Message, going: &[Going], now: Timestamp) -> String {
    let plain = state(m.state, person_in(&m.chat).is_some());
    let times = match m.tries() {
        1 => "one try".to_string(),
        n => format!("{n} tries"),
    };
    let until = m.until.map(|until| brief(until, now));
    match (going.iter().find(|g| g.id == m.id), until) {
        (Some(g), Some(until)) if m.goes_on() => {
            let next = g.next.map_or(String::new(), |s| format!(" in about {}", super::group::about(s)));
            format!("Not there yet after {times}. The hub tries again{next}, until {until}")
        }
        (Some(_), Some(until)) if m.state == Sent::Waiting => format!("{plain}. The hub keeps trying until {until}"),
        (Some(_), Some(until)) => format!("{plain}. If it stays like that, the hub tries again until {until}"),
        (None, Some(until)) if m.state.may_pass() && m.tries() > 0 => {
            format!("It didn't get there by {until}, after {times}")
        }
        (None, Some(until)) if m.state.may_pass() => format!("Not sent by {until}. The radio wasn't there"),
        (_, None) if m.state.may_repeat() && m.tries() > 0 => format!("{plain}. You stopped it after {times}"),
        _ if m.once && m.state == Sent::Sent && m.radio.starts_with('m') => {
            "Sent once. Nobody was asked to confirm it".into()
        }
        _ => plain.into(),
    }
}

fn state(state: Sent, alone: bool) -> &'static str {
    match (state, alone) {
        (Sent::Heard, _) => "",
        (Sent::Waiting, _) => "Waiting for the radio",
        (Sent::Sent, true) => "Sent, not confirmed yet",
        (Sent::Sent, false) => "Sent",
        (Sent::Passed, true) => "Another radio passes it on, not confirmed yet",
        (Sent::Passed, false) => "At least one other radio has it",
        (Sent::Arrived, _) => "Arrived",
        (Sent::Unheard, _) => "Sent, but no other radio passed it on",
        (Sent::Lost(why), _) => why_lost(why),
    }
}

/// How the hub gets along with a radio.
pub(crate) fn connection(link: Link) -> &'static str {
    match link {
        Link::Off => "Plugged in, but not used for messages",
        Link::Open => "Connected",
        Link::Opening => "Connecting",
        Link::Silent => "It doesn't answer. The hub keeps trying",
        Link::Busy => "The hub is working on it, and messages go on after that",
        Link::Gone => "Not plugged in",
    }
}

pub(super) fn station(s: &Station) -> Value {
    context! {
        id => &s.id,
        name => &s.name,
        kind => s.firmware.name(),
        meshtastic => s.id.starts_with('m'),
        at => &s.at,
        link => Serde(s.link),
        connection => connection(s.link),
        connected => s.link == Link::Open,
        used => !matches!(s.link, Link::Off | Link::Gone),
        there => s.at.is_some(),
        silent => s.silent,
        answers => s.answers,
        warns => s.warns.as_ref().map(|w| &w.name),
        // While it is connected that is never long ago.
        contact => s.contact.filter(|_| s.link != Link::Open).map(|at| ago(at, now())),
    }
}

/// Who wrote a text that went out from here.
pub(crate) fn sender(m: &Message) -> &'static str {
    if m.auto { "The hub" } else { "You" }
}

/// One line in the list of conversations.
fn row(id: &str, name: &str, chat: Option<&Chat>, now: Timestamp) -> Value {
    context! {
        id,
        name,
        alone => person_in(id).is_some(),
        unread => chat.map_or(0, |c| c.unread),
        text => chat.map(|c| &c.last.text),
        // In a conversation with one person, only one's own need a name.
        from => chat.and_then(|c| match &c.last.from {
            Some(author) => person_in(id).is_none().then_some(author.name.as_str()),
            None => Some(sender(&c.last)),
        }),
        at => chat.map(|c| brief(c.last.at, now)),
    }
}

/// The conversations of one radio: the newest first, and then the channels
/// where nobody has written yet.
fn rows(station: &Station, chats: &[Chat], now: Timestamp) -> Vec<Value> {
    let mine: Vec<&Chat> = chats.iter().filter(|c| c.radio == station.id).collect();
    let quiet = station.channels.iter().filter(|c| mine.iter().all(|m| m.id != c.chat));
    let name = |c: &Chat| station.channels.iter().find(|n| n.chat == c.id).map_or(c.name.clone(), |n| n.name.clone());
    let spoken = mine.iter().map(|c| row(&c.id, &name(c), Some(c), now));
    spoken.chain(quiet.map(|c| row(&c.chat, &c.name, None, now))).collect()
}

/// The first spot in a text that is written as two numbers with a comma, as
/// phones and maps write it.
fn spot(text: &str) -> Option<Spot> {
    let part = |c: char| c.is_ascii_digit() || c == '.' || c == '-';
    let exact = |t: &str| t.split_once('.').is_some_and(|(_, after)| after.len() >= 3);
    text.match_indices(',').find_map(|(at, _)| {
        let before = &text[..at];
        let lat = &before[before.trim_end_matches(part).len()..];
        let after = text[at + 1..].trim_start();
        let lon = &after[..after.len() - after.trim_start_matches(part).len()];
        let lon = lon.trim_end_matches('.');
        (exact(lat) && exact(lon)).then(|| Spot::read(&format!("{lat},{lon}")))?
    })
}

/// The messages of a page, with answers and signs next to what they are about.
fn messages(page: &Page, now: Timestamp) -> Vec<Value> {
    let alone = person_in(&page.chat).is_some();
    let about = |m: &Message| page.messages.iter().find(|o| o.packet.is_some() && o.packet == m.reply && o.id != m.id);
    let from = |m: &Message| m.from.as_ref().map_or_else(|| sender(m).to_string(), |a| a.name.clone());
    let signs = |m: &Message| {
        let mine = page.messages.iter().filter(|s| s.sign && about(s).is_some_and(|o| o.id == m.id));
        mine.map(|s| context! { from => from(s), text => &s.text }).collect::<Vec<_>>()
    };
    let shown = |m: &Message| {
        let quote = about(m).filter(|_| !m.sign);
        context! {
            id => m.id,
            own => m.from.is_none(),
            auto => m.auto,
            lot => m.lot.is_some(),
            from => from(m),
            // Only Meshtastic says who writes on a channel.
            person => m.from.as_ref().and_then(|a| a.id.as_ref()).filter(|_| !alone).map(|id| chat::with_person(id)),
            text => &m.text,
            sign => m.sign,
            quote => quote.map(|o| context! {
                from => from(o), text => o.text.chars().take(80).collect::<String>(), cut => o.text.chars().count() > 80,
            }),
            signs => signs(m),
            at => brief(m.at, now),
            // Some radios keep messages until somebody fetches them.
            sent => m.sent.filter(|sent| m.at - sent > 600 && *sent > 1_700_000_000).map(moment),
            way => m.hops.map(way),
            signal => m.signal.map(|s| format!("{s:.0}")),
            map => spot(&m.text).map(|at| map::address("/map", at, &format!("Sent by {}", from(m)))),
            state => fate(m, &page.going, now),
            going => page.going.iter().any(|g| g.id == m.id),
            bad => m.state.may_repeat(),
        }
    };
    page.messages.iter().filter(|m| !m.sign || about(m).is_none()).map(shown).collect()
}

/// Why nothing can go out, for somebody who wants to write.
fn hindrance(page: &Page) -> Option<&'static str> {
    if page.room > 0 {
        return None;
    }
    Some(match (page.station.link, person_in(&page.chat), &page.person) {
        (Link::Gone, ..) => "radio-gone",
        (Link::Off, ..) => "radio-off",
        _ if page.station.silent => "region",
        (_, Some(_), Some(person)) if person.reach == Reach::NoKey => "no-key",
        (_, Some(_), Some(_)) => "no-texts",
        (_, Some(_), None) => "person-gone",
        (_, None, _) => "channel-gone",
    })
}

impl Owner {
    pub(super) fn mesh_page(
        &self,
        who: &SignedIn,
        template: &str,
        q: &Fields,
        problem: Option<No>,
        more: Value,
    ) -> Response {
        self.about_radios(who, "messages", (template, &DONE), q, problem, more)
    }

    async fn conversation(&self, radio: &str, chat: &str, before: Option<u64>) -> Result<Page, No> {
        match self.radios.ask_from_page(Ask::Chat { radio: radio.into(), chat: chat.into(), before }).await {
            Answer::Chat(page) => Ok(*page),
            Answer::No { why } => Err(why),
            _ => Err(No::Silent),
        }
    }

    /// A conversation, with what somebody has begun to write.
    async fn talk(
        &self,
        who: &SignedIn,
        at: (&str, &str),
        q: &Fields,
        problem: Option<No>,
        (text, care): (&str, &str),
    ) -> Response {
        let (radio, chat) = at;
        let before = q.get("before").and_then(|n| n.parse().ok());
        let page = match self.conversation(radio, chat, before).await {
            Ok(page) => page,
            Err(why) => return web::redirect(&format!("/messages?problem={}", why.code())),
        };
        if let (None, Some(last)) = (before, page.messages.last()) {
            self.radios.ask_from_page(Ask::Read { radio: radio.into(), chat: chat.into(), id: last.id }).await;
        }
        let start = self.hub.lock().saved.start.clone();
        let more = context! {
            s => station(&page.station),
            chat,
            name => &page.name,
            alone => person_in(chat).is_some(),
            person => page.person.as_ref().map(|p| self.person(p, now())),
            open => page.open,
            messages => messages(&page, now()),
            first => page.messages.first().map(|m| m.id),
            more => page.more,
            before => before.is_some(),
            room => page.room,
            elsewhere => page.elsewhere,
            hindrance => hindrance(&page),
            place => start.map(|s| s.for_a_text()),
            // A MeshCore radio never says what became of a text on a channel.
            lasting => person_in(chat).is_some() || page.station.id.starts_with('m'),
            care,
            text,
        };
        self.mesh_page(who, "owner/talk.html", q, problem, more)
    }

    fn person(&self, p: &Person, now: Timestamp) -> Value {
        let hub = &self.hub;
        let spot = p.at.and_then(|(lat, lon)| Spot::new(lat, lon));
        let start = hub.lock().saved.start.clone();
        context! {
            chat => chat::with_person(&p.id),
            name => &p.name,
            kind => Serde(p.kind),
            reach => Serde(p.reach),
            favorite => p.favorite,
            heard => p.heard.map(|t| ago(t, now)),
            way => p.hops.map(way),
            battery => p.battery.map(|b| if b > 100 { "plugged in".into() } else { format!("battery at {b} percent") }),
            place => spot.and_then(|at| hub.library().maps().away(&hub.site(), Lang::En, start, at)),
            map => spot.filter(|_| !hub.library().maps().is_empty()).map(|at| map::address("/map", at, &p.name)),
        }
    }

    /// Puts everybody on the map who has said where they are. Returns the
    /// radio that heard them.
    pub(super) async fn people_on_the_map(&self, radio: &str, asked: &mut map::Asked) -> Option<Value> {
        let Answer::People(all) = self.radios.ask_from_page(Ask::People { radio: radio.into() }).await else {
            return None;
        };
        let at = |p: &Person| Some((p.name.clone(), Spot::new(p.at?.0, p.at?.1)?));
        asked.people = Some(all.people.iter().filter_map(at).take(map::PINS).collect());
        Some(station(&all.station))
    }

    /// Asks for a change, and goes on to a page that says how it went.
    pub(super) async fn mesh_change(&self, ask: Ask, page: &str, good: &str) -> Response {
        match self.radios.ask_from_page(ask).await {
            Answer::No { why } => web::redirect(&format!("{page}?problem={}", why.code())),
            _ => web::redirect(good),
        }
    }
}

async fn list(State(owner): App, axum::Extension(who): Who, Query(q): Query<Fields>) -> Response {
    let chats = owner.radios.ask_from_page(Ask::Chats);
    let (chats, view, clock) = tokio::join!(chats, owner.radios(), owner.right_clock());
    let (Answer::Chats(chats), Some(view)) = (chats, view) else {
        return owner.mesh_page(&who, "owner/messages.html", &q, None, context! { there => false });
    };
    let Chats { stations, chats, going, repeats, unsaved } = *chats;
    let radio_time = Timestamp::from_second(view.now).unwrap_or_default();
    let now = now();
    let trying = |g: &Going| {
        let next = match g.next {
            Some(seconds) => format!("The hub tries again in about {}", super::group::about(seconds)),
            None => "It is on its way, or waits for the radio".into(),
        };
        let times = match g.tries {
            0 => String::new(),
            1 => "One try so far. ".into(),
            n => format!("{n} tries so far. "),
        };
        let state = format!("{times}{next}, until {}.", brief(g.until, now));
        context! { id => g.id, radio => &g.radio, chat => &g.chat, name => &g.name, text => &g.text, state }
    };
    let shown = |s: &Station| context! { chats => rows(s, &chats, now), ..station(s) };
    let (used, old): (Vec<_>, Vec<_>) =
        stations.iter().partition(|s| !matches!(s.link, Link::Off) && (s.at.is_some() || view.radios.is_empty()));
    let idle = view.radios.iter().filter(|r| r.link == Link::Off && r.id.is_some() && !r.channels.is_empty());
    let idle = idle.map(|r| {
        let software = r.running.as_ref().map(super::radios::named);
        context! { id => &r.id, at => &r.at, name => r.name.clone().or(r.board.clone()), software }
    });
    // A radio with software for phones can't talk to the hub.
    let mute = view.radios.iter().filter(|r| r.state == Mood::Quiet);
    let more = context! {
        there => true,
        used => used.into_iter().map(shown).collect::<Vec<_>>(),
        idle => idle.collect::<Vec<_>>(),
        mute => mute.map(|r| context! { at => &r.at, name => r.board.as_ref().unwrap_or(&r.usb) }).collect::<Vec<_>>(),
        asking => view.radios.iter().any(|r| r.state == Mood::Asking),
        old => old.into_iter().filter(|s| chats.iter().any(|c| c.radio == s.id)).map(shown).collect::<Vec<_>>(),
        unread => chats.iter().map(|c| c.unread).sum::<usize>(),
        going => going.iter().map(trying).collect::<Vec<_>>(),
        circle => Serde(view.group),
        usb => super::radios::sockets(&view.usb),
        repeats => repeats.iter().map(|r| super::announce::shown(r, &stations, clock, radio_time)).collect::<Vec<_>>(),
        unsaved,
        clock,
    };
    owner.mesh_page(&who, "owner/messages.html", &q, None, more)
}

/// For a page that beeps when something comes in.
async fn news(State(owner): App) -> Response {
    let Some(view) = owner.radios().await else {
        return web::json(StatusCode::SERVICE_UNAVAILABLE, &json!({}));
    };
    let news = json!({ "newest": view.newest, "unread": view.unread, "help": view.group.help });
    web::json(StatusCode::OK, &news)
}

async fn one(
    State(owner): App,
    axum::Extension(who): Who,
    Path((radio, chat)): Path<(String, String)>,
    Query(q): Query<Fields>,
) -> Response {
    owner.talk(&who, (&radio, &chat), &q, None, ("", "")).await
}

async fn send(
    State(owner): App,
    axum::Extension(who): Who,
    Path((radio, chat)): Path<(String, String)>,
    Form(fields): Posted,
) -> Response {
    let typed = (field(&fields, "text"), field(&fields, "care"));
    let care = Care::read(typed.1).filter(|_| genuine(&who, &fields));
    let Some(care) = care else {
        let q = Fields::from([("problem".into(), "form".into())]);
        return owner.talk(&who, (&radio, &chat), &q, None, typed).await;
    };
    let ask = Ask::Send { radio: radio.clone(), chat: chat.clone(), text: typed.0.into(), care };
    match owner.radios.ask_from_page(ask).await {
        // What was written isn't lost.
        Answer::No { why } => owner.talk(&who, (&radio, &chat), &Fields::new(), Some(why), typed).await,
        _ => web::redirect(&format!("/messages/{}/{}#end", web::encode(&radio), web::encode(&chat))),
    }
}

async fn again(
    State(owner): App,
    axum::Extension(who): Who,
    Path((radio, chat)): Path<(String, String)>,
    Form(fields): Posted,
) -> Response {
    let page = format!("/messages/{}/{}", web::encode(&radio), web::encode(&chat));
    let asked = field(&fields, "id").parse().ok().zip(Care::read(field(&fields, "care")));
    let Some((id, care)) = asked.filter(|_| genuine(&who, &fields)) else {
        return web::redirect(&format!("{page}?problem=form"));
    };
    owner.mesh_change(Ask::Again { id, care }, &page, &format!("{page}#end")).await
}

/// The hub doesn't go on with a text, with one for the whole group, or with
/// any.
async fn enough(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    let (radio, chat, id) = (field(&fields, "radio"), field(&fields, "chat"), field(&fields, "id"));
    let talk = format!("/messages/{}/{}", web::encode(radio), web::encode(chat));
    let (page, which) = match (id.strip_prefix("lot-"), chat.is_empty()) {
        (Some(lot), _) => ("/messages/group", lot.parse().ok().map(Which::Lot)),
        (None, true) if id == "all" => ("/messages", Some(Which::All)),
        (None, alone) => (if alone { "/messages" } else { talk.as_str() }, id.parse().ok().map(Which::One)),
    };
    let Some(which) = which.filter(|_| genuine(&who, &fields)) else {
        return web::redirect(&format!("{page}?problem=form"));
    };
    owner.mesh_change(Ask::Enough { which }, page, &format!("{page}?done=enough")).await
}

async fn clear(
    State(owner): App,
    axum::Extension(who): Who,
    Path((radio, chat)): Path<(String, String)>,
    Form(fields): Posted,
) -> Response {
    let page = format!("/messages/{}/{}", web::encode(&radio), web::encode(&chat));
    match (genuine(&who, &fields), field(&fields, "sure")) {
        (false, _) => web::redirect(&format!("{page}?problem=form")),
        (true, "1") => owner.mesh_change(Ask::Clear { radio, chat }, &page, "/messages?done=cleared").await,
        _ => web::redirect(&page),
    }
}

async fn use_it(
    State(owner): App,
    axum::Extension(who): Who,
    Path(radio): Path<String>,
    Form(fields): Posted,
) -> Response {
    if !genuine(&who, &fields) {
        return web::redirect("/messages?problem=form");
    }
    let on = field(&fields, "on") == "1";
    let good = if on { "/messages?done=used" } else { "/messages?done=unused" };
    owner.mesh_change(Ask::Use { radio, on }, "/messages", good).await
}

async fn hello(
    State(owner): App,
    axum::Extension(who): Who,
    Path(radio): Path<String>,
    Form(fields): Posted,
) -> Response {
    let page = format!("/messages/{}/people", web::encode(&radio));
    if !genuine(&who, &fields) {
        return web::redirect(&format!("{page}?problem=form"));
    }
    owner.mesh_change(Ask::Hello { radio }, &page, &format!("{page}?done=hello")).await
}

async fn people(
    State(owner): App,
    axum::Extension(who): Who,
    Path(radio): Path<String>,
    Query(q): Query<Fields>,
) -> Response {
    let answer = match owner.radios.ask_from_page(Ask::People { radio }).await {
        Answer::People(people) => *people,
        Answer::No { why } => return web::redirect(&format!("/messages?problem={}", why.code())),
        _ => return web::redirect("/messages"),
    };
    let People { station: s, people } = answer;
    let now = now();
    let (friends, others): (Vec<&Person>, Vec<&Person>) = people.iter().partition(|p| p.kind == Kind::Person);
    let shown = |all: Vec<&Person>| all.into_iter().map(|p| owner.person(p, now)).collect::<Vec<_>>();
    let located = people.iter().any(|p| p.at.is_some()) && !owner.hub.library().maps().is_empty();
    let more = context! { s => station(&s), people => shown(friends), others => shown(others), located };
    owner.mesh_page(&who, "owner/people.html", &q, None, more)
}

async fn channels(
    State(owner): App,
    axum::Extension(who): Who,
    Path(radio): Path<String>,
    Query(q): Query<Fields>,
) -> Response {
    owner.channel_page(&who, &radio, &q, None, "").await
}

impl Owner {
    async fn channel_page(
        &self,
        who: &SignedIn,
        radio: &str,
        q: &Fields,
        problem: Option<No>,
        typed: &str,
    ) -> Response {
        let answer = match self.radios.ask_from_page(Ask::Channels { radio: radio.into() }).await {
            Answer::Channels(channels) => *channels,
            Answer::No { why } => return web::redirect(&format!("/messages?problem={}", why.code())),
            _ => return web::redirect("/messages"),
        };
        let Channels { station: s, links, card, room } = answer;
        let code = |link: &str, name: &str| qr::svg(link, &format!("Code for {name}"));
        let shown = s.channels.iter().zip(&links).map(|(c, link)| {
            let link = link.as_ref().map(|Secret(l)| l.as_str());
            context! {
                chat => &c.chat,
                name => &c.name,
                open => c.open,
                link,
                qr => link.and_then(|l| code(l, &c.name)),
                // Meshtastic can't work without its first one.
                fixed => c.index == 0 && s.id.starts_with('m'),
            }
        });
        let more = context! {
            channels => shown.collect::<Vec<_>>(),
            card => card.as_ref().map(|c| context! { link => c, qr => code(c, &s.name) }),
            room,
            typed,
            s => station(&s),
        };
        self.mesh_page(who, "owner/channels.html", q, problem, more)
    }
}

async fn add_channel(
    State(owner): App,
    axum::Extension(who): Who,
    Path(radio): Path<String>,
    Form(fields): Posted,
) -> Response {
    let page = format!("/messages/{}/channels", web::encode(&radio));
    if !genuine(&who, &fields) {
        return web::redirect(&format!("{page}?problem=form"));
    }
    let typed = field(&fields, "typed");
    match owner.radios.ask_from_page(Ask::AddChannel { radio: radio.clone(), typed: Secret(typed.into()) }).await {
        Answer::No { why } => owner.channel_page(&who, &radio, &Fields::new(), Some(why), typed).await,
        _ => web::redirect(&format!("{page}?done=added")),
    }
}

async fn remove_channel(
    State(owner): App,
    axum::Extension(who): Who,
    Path((radio, chat)): Path<(String, String)>,
    Form(fields): Posted,
) -> Response {
    let page = format!("/messages/{}/channels", web::encode(&radio));
    match (genuine(&who, &fields), field(&fields, "sure")) {
        (false, _) => web::redirect(&format!("{page}?problem=form")),
        (true, "1") => {
            owner.mesh_change(Ask::RemoveChannel { radio, chat }, &page, &format!("{page}?done=removed")).await
        }
        _ => web::redirect(&page),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn times_are_short() {
        let noon: Timestamp = "2026-12-23T17:00:00Z".parse().unwrap();
        let at = |gone: i64| noon.as_second() - gone;
        assert_eq!(brief(at(3600), noon), "11:00\u{a0}AM");
        assert_eq!(brief(at(86400), noon), "December 22, 12:00\u{a0}PM");
        for (gone, words) in [
            (-60, "just now"),
            (30, "just now"),
            (90, "2 minutes ago"),
            (3600, "1 hour ago"),
            (7200, "2 hours ago"),
            (90_000, "on December 22, 11:00\u{a0}AM"),
        ] {
            assert_eq!(ago(at(gone), noon), words, "{gone}");
        }
    }

    #[test]
    fn spots_in_a_text_are_found() {
        let found = |text| spot(text).map(|s| (s.lat, s.lon));
        assert_eq!(found("I'm at 44.6125,-32.3456. Come by"), Some((44.6125, -32.3456)));
        assert_eq!(found("geo:44.61250, -32.34560?z=16"), Some((44.6125, -32.3456)));
        assert_eq!(found("Well, water, at 44.6125 , no: 44.6125,-32.345"), Some((44.6125, -32.345)));
        for text in ["", ",", "At 5.30,6.45 it opens", "1,000.500", "99.999,1.000", "é,-32.3456", "44.6125,"] {
            assert_eq!(found(text), None, "{text}");
        }
    }

    #[test]
    fn every_state_has_words() {
        for alone in [true, false] {
            for one in [Sent::Waiting, Sent::Sent, Sent::Passed, Sent::Arrived, Sent::Unheard] {
                assert!(!state(one, alone).is_empty());
            }
        }
        assert!(Why::ALL.into_iter().all(|why| !why_lost(why).ends_with('.')));
        assert!(DONE.iter().all(|(_, text)| text.ends_with('.')));
    }
}
