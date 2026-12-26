//! Announcements by radio: one text for everybody on a channel. It goes out
//! once, or again and again until an end that the owner chooses.

use super::messages::brief;
use super::radios::{self, talks};
use super::{App, Fields, Owner, Posted, Who, field, genuine};
use crate::web;
use axum::Router;
use axum::extract::{Form, Query, State};
use axum::response::Response;
use axum::routing::{get, post};
use jiff::Timestamp;
use liferaft_core::access::SignedIn;
use liferaft_core::lang::Lang;
use liferaft_core::radios::{Answer, Ask, Chats, Link, No, Seen, Station};
use liferaft_core::repeat::{Pace, Repeat};
use minijinja::{Value, context};
use std::sync::Arc;

const PAGE: &str = "/messages/announce";

pub fn routes() -> Router<Arc<Owner>> {
    Router::new().route(PAGE, get(page).post(send)).route("/messages/announce/stop", post(stop))
}

/// What somebody has filled in so far.
#[derive(Default)]
struct Typed<'a> {
    to: &'a str,
    text: String,
    every: &'a str,
    hours: &'a str,
}

fn pause(minutes: u16) -> String {
    match minutes {
        60 => "hour".into(),
        minutes if minutes % 60 == 0 => format!("{} hours", minutes / 60),
        minutes => format!("{minutes} minutes"),
    }
}

fn length(hours: u8) -> String {
    if hours == 24 { "1 day".into() } else { format!("{hours} hours") }
}

/// An announcement that goes on, and when.
pub(super) fn shown(r: &Repeat, stations: &[Station], clock: bool, now: Timestamp) -> Value {
    let radio = stations.iter().find(|s| s.id == r.radio);
    let open = radio.is_some_and(|s| s.link == Link::Open);
    let times = match r.times {
        1 => format!("It went out at {}.", brief(r.last, now)),
        n => format!("It went out {n} times, the last time at {}.", brief(r.last, now)),
    };
    let next = match r.next().filter(|_| !r.is_over(now.as_second())) {
        None => "That was the last time.".into(),
        Some(_) if !clock => "It waits until the hub's clock is set, because only that says when to stop.".into(),
        Some(next) if next <= now.as_second() && !open => "It waits for the radio.".into(),
        Some(next) => format!("Next at {}.", brief(next.max(now.as_second()), now)),
    };
    context! {
        id => r.id,
        text => &r.text,
        channel => &r.name,
        radio => radio.map(|s| &s.name),
        every => pause(r.pace.every),
        until => brief(r.until, now),
        state => format!("{times} {next}"),
    }
}

impl Owner {
    /// A notice for guests as one short text, in both languages. Nobody can
    /// tell whether it still counts without its time.
    fn notice_by_radio(&self, id: &str, room: usize) -> Vec<Value> {
        let board = self.hub.lock().saved.board.clone();
        let showing = board.showing(Timestamp::now());
        let Some(notice) = showing.into_iter().find(|n| n.id == id) else { return vec![] };
        let site = self.hub.site();
        let answers = &site.content.answers;
        let words = |lang: Lang| {
            let checked = notice.clock.checked();
            let when = if checked { web::moment(notice.observed, lang) } else { answers.say("unchecked", lang, "") };
            let name = if lang == Lang::Es { "Español" } else { "English" };
            context! { lang => name, text => notice.as_answer(lang, &when, room) }
        };
        vec![words(Lang::En), words(Lang::Es)]
    }

    async fn announce(&self, who: &SignedIn, q: &Fields, problem: Option<No>, typed: Typed<'_>) -> Response {
        let chats = self.radios.ask_from_page(Ask::Chats);
        let (chats, view, clock) = tokio::join!(chats, self.radios(), self.right_clock());
        let (Answer::Chats(chats), Some(view)) = (chats, view) else {
            return self.mesh_page(who, "owner/announce.html", q, None, context! { there => false });
        };
        let Chats { stations, repeats, .. } = *chats;
        let now = Timestamp::from_second(view.now).unwrap_or_default();
        let talkers: Vec<&Seen> = view.radios.iter().filter(|r| talks(r)).collect();
        // It has to fit whichever radio gets chosen.
        let room = talkers.iter().map(|r| r.room).min().unwrap_or(0);
        let ready = q.get("notice").map(|id| self.notice_by_radio(id, room)).unwrap_or_default();
        let first = ready.first().and_then(|r| r.get_attr("text").ok()).map(|t| t.to_string());
        let text = Some(typed.text).filter(|t| !t.is_empty()).or(first).unwrap_or_default();
        let more = context! {
            there => true,
            repeats => repeats.iter().map(|r| shown(r, &stations, clock, now)).collect::<Vec<_>>(),
            talkers => talkers.into_iter().map(|r| radios::shown(r, &view)).collect::<Vec<_>>(),
            room,
            ready,
            text,
            to => typed.to,
            every => Pace::EVERY.map(|m| context! { value => m.to_string(), words => pause(m) }).to_vec(),
            hours => Pace::HOURS.map(|h| context! { value => h.to_string(), words => length(h) }).to_vec(),
            picked => context! { every => typed.every, hours => typed.hours },
        };
        self.mesh_page(who, "owner/announce.html", q, problem, more)
    }

    /// Whether the hub's clock is right, as far as anybody knows.
    pub(super) async fn right_clock(&self) -> bool {
        match self.hub.line.ask_from_page(liferaft_core::control::Ask::Status).await {
            liferaft_core::control::Answer::Status(s) => s.clock.checked(),
            _ => true,
        }
    }
}

async fn page(State(owner): App, axum::Extension(who): Who, Query(q): Query<Fields>) -> Response {
    owner.announce(&who, &q, None, Typed::default()).await
}

async fn send(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    let get = |name| field(&fields, name);
    let typed = Typed { to: get("to"), text: get("text").into(), every: get("every"), hours: get("hours") };
    // Whatever is wrong, what was written stays.
    let wrong = |code: &str| Fields::from([("problem".to_string(), code.to_string())]);
    let pace = Pace::read(typed.every, typed.hours);
    if !genuine(&who, &fields) || pace.is_none() && !typed.every.is_empty() {
        return owner.announce(&who, &wrong("form"), None, typed).await;
    }
    // Everybody on the channel gets it, and nobody can take it back.
    if get("sure") != "1" {
        return owner.announce(&who, &wrong("sure"), None, typed).await;
    }
    let Some((at, chat)) = typed.to.split_once(' ') else {
        return owner.announce(&who, &Fields::new(), Some(No::NoChat), typed).await;
    };
    let ask = Ask::Say { radio: at.into(), chat: chat.into(), text: typed.text.clone(), pace };
    match owner.radios.ask_from_page(ask).await {
        Answer::No { why } => owner.announce(&who, &Fields::new(), Some(why), typed).await,
        _ if pace.is_some() => web::redirect(&format!("{PAGE}?done=repeating")),
        _ => web::redirect("/messages?done=said"),
    }
}

async fn stop(State(owner): App, axum::Extension(who): Who, Form(fields): Posted) -> Response {
    let Some(id) = field(&fields, "id").parse().ok().filter(|_| genuine(&who, &fields)) else {
        return web::redirect(&format!("{PAGE}?problem=form"));
    };
    owner.mesh_change(Ask::NoMore { id }, PAGE, &format!("{PAGE}?done=no-more")).await
}
