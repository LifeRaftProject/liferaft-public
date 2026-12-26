//! What the hub says over LoRa by itself: answers for people who ask it, and
//! warnings for one person. What it says to the owner's group is in
//! [`super::group`].
//!
//! The owner turns both on, for each radio. An answer only ever goes to the
//! person who has asked, never to a channel. Every text waits until the one
//! before it has arrived, so an answer comes in the right order, and the air
//! stays free for others.

use super::{Inner, Notes, Radio, Radios, SOON, firmware_of};
use crate::guest::Posted;
use crate::web::{self, Site, Texts};
use jiff::Timestamp;
use liferaft_core::alarm::{News, Told, Watch, Words};
use liferaft_core::answers::{About, Answer as Help, Limits, numbered, stale};
use liferaft_core::bulletin::Notice;
use liferaft_core::chat::{State, person_in};
use liferaft_core::control::Status;
use liferaft_core::lang::Lang;
use liferaft_core::radios::{Asked, Link, No, Warned, Whom};
use liferaft_core::roll::{Is, Reply, Roll, Turns};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, VecDeque};
use std::path::Path;
use std::sync::{Arc, MutexGuard};
use std::time::Instant;

/// Questions that wait for something at the same time.
const MOST_CALLS: usize = 50;
/// Seconds until nobody expects an answer any more.
const TOO_LATE: u32 = 300;
/// Seconds until the next text of an answer goes out, if nobody says what
/// became of the one before.
const NO_WORD: u32 = 90;
/// A warning counts as lost when nothing says for so long that it arrived.
const NO_WORD_OF_WARNING: u32 = 300;
/// People whose language the hub remembers until its next start.
const MOST_PEOPLE: usize = 300;
/// Texts in an hour that tell people in the group that the hub has understood
/// them. A full group can change its mind a few times.
const MOST_REPLIES: usize = 150;

/// What the hub needs to speak for itself.
pub struct Voice {
    texts: Texts,
    /// What the owner has posted for guests, and how the hub is used now.
    pub posted: Box<dyn Fn() -> Posted + Send + Sync>,
}

impl Voice {
    /// `share` is the folder that guests read from.
    pub fn new(share: &Path) -> Result<Voice, String> {
        Ok(Voice::with(Texts::open(share)?, share))
    }

    pub fn with(texts: Texts, share: &Path) -> Voice {
        let share = share.to_path_buf();
        Voice { texts, posted: Box::new(move || Posted::read(&share)) }
    }

    /// The words, as the owner wants them now.
    pub(super) fn site(&self) -> Arc<Site> {
        self.texts.now()
    }

    /// Away from home, an answer comes without the sentences that name numbers
    /// from there. Whatever else is in the same text still counts.
    pub(super) fn texts(&self, site: &Site, answer: &Help, lang: Lang) -> Vec<String> {
        let texts = answer.texts(lang);
        if !(self.posted)().mode.hides_home() {
            return texts.to_vec();
        }
        let local: Vec<&str> =
            site.content.contacts.contacts.iter().filter(|c| c.local).map(|c| c.number.as_str()).collect();
        let near = |sentence: &&str| local.iter().any(|number| sentence.contains(number));
        let without = |text: &String| text.split_inclusive(". ").filter(|s| !near(s)).collect::<String>();
        let left = texts.iter().map(|t| without(t).trim_end().to_string());
        let left: Vec<String> = left.filter(|t| !t.is_empty()).collect();
        if left.is_empty() { vec![site.content.answers.unknown(Some(lang))] } else { left }
    }
}

/// What the owner lets the hub say over one radio. This stays on the card.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub(super) struct OnAir {
    pub answers: bool,
    pub warns: Option<Warned>,
    /// What that person knows about the hub.
    told: Told,
}

impl OnAir {
    pub fn chosen(&self, chat: &str) -> Option<&Warned> {
        self.warns.as_ref().filter(|w| w.whom.chat == chat)
    }

    /// Goes on with what that person knows.
    pub fn watch(&self) -> Watch {
        Watch::new(self.told.clone())
    }

    /// The other kind of radio knows people by other numbers.
    pub fn without_anybody(self) -> OnAir {
        OnAir { answers: self.answers, ..OnAir::default() }
    }
}

/// The radio and the person.
pub(super) type Key = liferaft_core::roll::Key;
pub(super) type Allowed = BTreeMap<String, OnAir>;

/// Somebody waits for an answer.
struct Call {
    key: Key,
    text: String,
    /// If this was about how they are: what the hub says to that.
    reply: Option<Reply>,
    sent: Option<i64>,
    came: Instant,
}

/// Why the hub writes to somebody.
pub(super) enum Why {
    /// They have asked, or the owner has just chosen them.
    Answer,
    /// Something is wrong: what the text says, and about which start of the
    /// hub.
    Warning(Vec<News>, String),
    /// They are in the group and get to know something about that.
    Group,
    /// Whether they are OK.
    Question,
    /// How somebody in the group is.
    Cry(Key, Is),
}

/// Several texts for one person, one after the other.
pub(super) struct Series {
    pub key: Key,
    about: String,
    rest: VecDeque<String>,
    /// The text that is on its way.
    pub last: u64,
    since: Instant,
    pub why: Why,
}

impl Series {
    pub fn asks(&self) -> bool {
        matches!(self.why, Why::Question)
    }

    /// The hub has to know whether it arrived.
    fn counts(&self) -> bool {
        matches!(self.why, Why::Warning(..) | Why::Question | Why::Cry(..))
    }
}

/// What is being said right now. After a restart, people ask again.
pub(super) struct Air {
    start: Instant,
    calls: VecDeque<Call>,
    pub series: Vec<Series>,
    limits: Limits,
    replies: Limits,
    /// The language that somebody has used last.
    langs: BTreeMap<Key, Lang>,
    pub watches: BTreeMap<Key, Watch>,
    /// When whom in the group is asked.
    pub turns: Turns,
    /// When this last asked how the hub is.
    looked: Option<Instant>,
}

impl Air {
    pub fn new(roll: &Roll) -> Air {
        Air {
            start: Instant::now(),
            calls: VecDeque::new(),
            series: vec![],
            limits: Limits::default(),
            replies: Limits::new(MOST_REPLIES),
            langs: BTreeMap::new(),
            watches: BTreeMap::new(),
            turns: Turns::new(roll, 0),
            looked: None,
        }
    }

    pub fn talks_to(&self, key: &Key) -> bool {
        self.series.iter().any(|s| s.key == *key)
    }
}

impl Radios {
    /// Never locked by somebody who already holds `inner` or `store`.
    pub(super) fn air(&self) -> MutexGuard<'_, Air> {
        self.air.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Somebody has written to a radio of the hub alone.
    pub(super) fn heard_alone(&self, radio: &str, chat: String, text: String, sent: Option<i64>) {
        let key = (radio.to_string(), chat);
        let site = self.voice.site();
        let about = site.content.answers.question(&text).map(|q| q.about);
        let mut air = self.air();
        // What comes from there shows that something can get there.
        air.watches.get_mut(&key).into_iter().for_each(Watch::reachable);
        let reply = self.heard_in_group(&mut air, &key, &text, about, sent);
        if air.calls.len() < MOST_CALLS && (about.is_some() || reply.is_some()) {
            air.calls.push_back(Call { key, text, reply, sent, came: Instant::now() });
        }
    }

    /// Goes on with whatever the hub has to say. Part of every look around.
    pub(super) fn speak(&self) {
        let (allowed, group) = {
            let inner = self.lock();
            (inner.notes.air.clone(), !inner.notes.roll.members.is_empty())
        };
        if !group && !allowed.values().any(|on| on.answers || on.warns.is_some()) {
            let mut air = self.air();
            air.calls.clear();
            air.series.clear();
            return;
        }
        let status = self.condition(&allowed);
        let mut air = self.air();
        self.go_on(&mut air, &allowed);
        self.answer_calls(&mut air, &allowed, status.as_ref());
        self.cry(&mut air, &allowed);
        if let Some(status) = &status {
            self.warn(&mut air, &allowed, status);
        }
        self.ask_around(&mut air);
    }

    /// How the hub is, if somebody gets to hear about that now.
    fn condition(&self, allowed: &Allowed) -> Option<Status> {
        let site = self.voice.site();
        let asks = |call: &Call| {
            allowed.get(&call.key.0).is_some_and(|on| on.chosen(&call.key.1).is_some())
                && site.content.answers.question(&call.text).is_some_and(|q| matches!(q.about, About::Status))
        };
        {
            let mut air = self.air();
            let long_ago = air.looked.is_none_or(|at| at.elapsed() >= self.hardware.second() * 60);
            let due = long_ago && allowed.values().any(|on| on.warns.is_some());
            if !due && !air.calls.iter().any(asks) {
                return None;
            }
            air.looked = Some(Instant::now());
        }
        (self.hub)(SOON)
    }

    pub(super) fn line_is_open(&self, radio: &str) -> bool {
        let inner = self.lock();
        inner.with_id(radio).is_some_and(|r| inner.link(r) == Link::Open)
    }

    fn put(&self, (radio, chat): &Key, text: &str) -> Result<u64, No> {
        let name = self.fits(radio, chat, text)?;
        Ok(self.store().write_auto(radio, chat, &name, text, (self.now)()))
    }

    pub(super) fn begin(&self, air: &mut Air, key: Key, about: &str, texts: Vec<String>, why: Why) -> Result<(), No> {
        let mut rest: VecDeque<String> = numbered(texts).into();
        if let Some(first) = rest.pop_front() {
            let last = self.put(&key, &first)?;
            air.series.push(Series { key, about: about.into(), rest, last, since: Instant::now(), why });
        }
        Ok(())
    }

    /// Sends what comes next in every answer, once the text before it has
    /// arrived.
    fn go_on(&self, air: &mut Air, allowed: &Allowed) {
        for mut one in std::mem::take(&mut air.series) {
            // The owner may have changed their mind in the middle of it.
            let on = allowed.get(&one.key.0);
            let chosen = on.is_some_and(|on| on.chosen(&one.key.1).is_some());
            let member = || self.lock().notes.roll.member(&one.key).is_some();
            let may = match one.why {
                Why::Answer => chosen || on.is_some_and(|on| on.answers) || member(),
                Why::Warning(..) | Why::Cry(..) => chosen,
                Why::Group | Why::Question => member(),
            };
            if !may {
                continue;
            }
            let patience = if one.counts() { NO_WORD_OF_WARNING } else { NO_WORD };
            let waits = one.since.elapsed() < self.hardware.second() * patience;
            let state = self.store().message(one.last).map(|m| m.state);
            let good = match state {
                Some(State::Arrived) => true,
                Some(State::Waiting | State::Sent | State::Passed) if waits => {
                    air.series.push(one);
                    continue;
                }
                // Nobody has said that it didn't get there.
                Some(State::Sent | State::Passed) => !one.counts(),
                _ => false,
            };
            let next = one.rest.pop_front().filter(|_| good).map(|text| self.put(&one.key, &text));
            if let Some(Ok(id)) = next {
                (one.last, one.since) = (id, Instant::now());
                air.series.push(one);
                continue;
            }
            let (arrived, seconds) = (good && next.is_none(), self.seconds(air));
            match (&one.why, air.watches.get_mut(&one.key)) {
                (Why::Warning(news, start), Some(watch)) => {
                    if arrived {
                        watch.arrived(news, start, (self.now)());
                    } else {
                        watch.lost(seconds);
                    }
                    self.know(&one.key, &watch.told);
                }
                (Why::Cry(who, is), Some(watch)) => {
                    if arrived {
                        watch.reachable();
                        self.knows_about(who, &one.key.0, *is);
                    } else {
                        watch.lost(seconds);
                    }
                }
                (Why::Question, _) => self.asked_one(air, &one.key, arrived),
                _ => {}
            }
        }
    }

    fn answer_calls(&self, air: &mut Air, allowed: &Allowed, status: Option<&Status>) {
        let (now, second) = ((self.now)(), self.hardware.second());
        let site = self.voice.site();
        let answers = &site.content.answers;
        for call in std::mem::take(&mut air.calls) {
            if call.came.elapsed() > second * TOO_LATE {
                continue;
            }
            if let Some(reply) = call.reply {
                self.reply(air, call, reply);
                continue;
            }
            let Some(question) = answers.question(&call.text).filter(|_| !stale(call.sent, now)) else { continue };
            let on = allowed.get(&call.key.0);
            let chosen = on.and_then(|on| on.chosen(&call.key.1));
            let member = self.lock().notes.roll.member(&call.key).map(|m| m.lang);
            let about = match question.about {
                // Only one person gets to know how the hub is, and only those
                // in the group how the others are.
                About::Status if chosen.is_none() => About::Unknown,
                About::Group | About::Say(Is::Well) if member.is_none() => About::Unknown,
                About::Say(Is::Trouble) => About::List,
                about => about,
            };
            if !on.is_some_and(|on| on.answers) && !matches!(about, About::Status | About::Group) {
                continue;
            }
            if let Some(one) = air.series.iter().find(|s| s.key == call.key) {
                // Whoever asks the same again gets what is on its way already.
                if one.about != about.name() {
                    air.calls.push_back(call);
                }
                continue;
            }
            let used = question.lang.or_else(|| air.langs.get(&call.key).copied());
            let lang = used.or(chosen.map(|w| w.whom.lang)).or(member);
            let said = lang.unwrap_or(Lang::En);
            let texts = match (about, status) {
                (About::List, _) => answers.list.texts(said).to_vec(),
                (About::Answer(answer), _) => self.voice.texts(&site, answer, said),
                (About::Unknown | About::Say(_), _) => vec![answers.unknown(lang)],
                (About::Group, _) => self.lock().notes.roll.all(answers, said, now),
                (About::Notices, _) => {
                    let at = Timestamp::from_second(now).unwrap_or_default();
                    let when = |notice: &Notice| seen(&site, notice, said);
                    answers.notices(&(self.voice.posted)().board, at, question.number, said, &when)
                }
                (About::Status, Some(status)) => words(&site, said).condition(status, now),
                (About::Status, None) => {
                    air.calls.push_back(call);
                    continue;
                }
            };
            let first = texts.first().map_or("", String::as_str);
            if !self.line_is_open(&call.key.0) || self.fits(&call.key.0, &call.key.1, first).is_err() {
                // The radio may be starting again, or their key comes in yet.
                air.calls.push_back(call);
                continue;
            }
            if !air.limits.allow(&call.key.1, !matches!(about, About::Unknown), Instant::now()) {
                continue;
            }
            if let Some(lang) = question.lang {
                if air.langs.len() >= MOST_PEOPLE {
                    air.langs.clear();
                }
                air.langs.insert(call.key.clone(), lang);
            }
            // It fits, so nothing is in the way.
            let _ = self.begin(air, call.key, about.name(), texts, Why::Answer);
        }
    }

    /// Tells somebody in the group that the hub has understood them.
    fn reply(&self, air: &mut Air, call: Call, reply: Reply) {
        let Some(member) = self.lock().notes.roll.member(&call.key).map(|m| m.lang) else { return };
        let site = self.voice.site();
        let used = site.content.answers.question(&call.text).and_then(|q| q.lang);
        let text = site.content.answers.say(reply.text(), used.unwrap_or(member), "");
        let ready = self.line_is_open(&call.key.0) && self.fits(&call.key.0, &call.key.1, &text).is_ok();
        if air.talks_to(&call.key) || !ready {
            air.calls.push_back(call);
        } else if air.replies.allow(&call.key.1, true, Instant::now()) {
            let _ = self.begin(air, call.key, reply.text(), vec![text], Why::Group);
        }
    }

    fn warn(&self, air: &mut Air, allowed: &Allowed, status: &Status) {
        let (now, seconds) = ((self.now)(), self.seconds(air));
        for (radio, on) in allowed {
            let Some(Warned { whom, .. }) = &on.warns else { continue };
            let key = (radio.clone(), whom.chat.clone());
            if air.talks_to(&key) {
                continue;
            }
            let watch = air.watches.entry(key.clone()).or_insert_with(|| on.watch());
            let news = watch.look(status, whom.battery, seconds, now);
            self.know(&key, &watch.told);
            if news.is_empty() || !self.line_is_open(radio) {
                continue;
            }
            let texts = words(&self.voice.site(), whom.lang).news(&news, status, now);
            let why = Why::Warning(news, status.start.id.clone());
            if self.begin(air, key.clone(), "warning", texts, why).is_err() {
                air.watches.get_mut(&key).into_iter().for_each(|w| w.lost(seconds));
            }
        }
    }

    /// Keeps what somebody knows, so that they don't hear it once more after
    /// a power cut.
    fn know(&self, key: &Key, told: &Told) {
        let mut inner = self.lock();
        let on = inner.notes.air.get_mut(&key.0).filter(|on| on.chosen(&key.1).is_some());
        if let Some(on) = on.filter(|on| on.told != *told) {
            on.told = told.clone();
            self.save_notes(&inner);
        }
    }

    /// Seconds for the rules about when to say something.
    pub(super) fn seconds(&self, air: &Air) -> u64 {
        (air.start.elapsed().as_millis() / self.hardware.second().as_millis().max(1)) as u64
    }

    // -------------------------------------------------------------- requests

    /// Whether people who ask this radio get an answer from now on.
    pub(super) fn answer_people(&self, radio: &str, on: bool) -> Result<(), No> {
        let mut inner = self.lock();
        if on && !inner.notes.used.contains(radio) {
            return Err(No::NotReady);
        }
        inner.notes.air.entry(radio.into()).or_default().answers = on;
        if self.save_notes(&inner) { Ok(()) } else { Err(No::Full) }
    }

    /// Whom the hub writes to when something is wrong with it. They get to
    /// know that at once, so the owner sees whether it works.
    pub(super) fn warn_whom(&self, radio: &str, whom: Option<Whom>) -> Result<(), No> {
        let warned = match whom {
            Some(whom) if person_in(&whom.chat).is_none() => return Err(No::NoChat),
            Some(whom) => {
                let hello = self.voice.site().content.answers.say("hello", whom.lang, "");
                Some((Warned { name: self.fits(radio, &whom.chat, &hello)?, whom }, hello))
            }
            None => None,
        };
        let watch = if warned.is_some() { Watch::begin((self.hub)(SOON).as_ref()) } else { Watch::default() };
        let mut air = self.air();
        let new = {
            let mut inner = self.lock();
            let Notes { air: all, roll, .. } = &mut inner.notes;
            let on = all.entry(radio.into()).or_default();
            let before = on.warns.take().map(|w| (w.whom.chat, w.whom.lang));
            on.warns = warned.as_ref().map(|(w, _)| w.clone());
            let after = on.warns.as_ref().map(|w| (w.whom.chat.clone(), w.whom.lang));
            // Somebody who has been chosen already knows what they know.
            if before.as_ref().map(|b| &b.0) != after.as_ref().map(|a| &a.0) {
                on.told = watch.told.clone();
                air.watches.retain(|key, _| key.0 != radio);
                air.series.retain(|s| s.key.0 != radio || !matches!(s.why, Why::Warning(..) | Why::Cry(..)));
                // Nor do they know anything about the group.
                roll.members.iter_mut().for_each(|m| m.known.retain(|by, _| by != radio));
            }
            if !self.save_notes(&inner) {
                return Err(No::Full);
            }
            before != after
        };
        if let Some((warned, hello)) = warned.filter(|_| new) {
            self.begin(&mut air, (radio.into(), warned.whom.chat), "hello", vec![hello], Why::Answer)?;
        }
        Ok(())
    }

    /// The radios that people can ask right now.
    pub(super) fn asked(&self) -> Vec<Asked> {
        let inner = self.lock();
        let ready = |radio: &&Radio| {
            inner.region(radio) != Some(false)
                && matches!(inner.link(radio), Link::Open | Link::Opening)
                && inner.answers(radio)
        };
        let shown = |radio: &Radio| {
            let firmware = firmware_of(radio.id.as_ref()?);
            Some(Asked { name: radio.label(), firmware, card: radio.card.clone() })
        };
        inner.radios.values().filter(ready).filter_map(shown).collect()
    }
}

impl Inner {
    fn answers(&self, radio: &Radio) -> bool {
        radio.id.as_ref().and_then(|id| self.notes.air.get(id)).is_some_and(|on| on.answers)
    }
}

fn words(site: &Site, lang: Lang) -> Words<'_> {
    let units = site.content.locale.units;
    Words { answers: &site.content.answers, lang, units, when: &|at, lang| moment(at, lang) }
}

/// When somebody has seen what a notice says.
fn seen(site: &Site, notice: &Notice, lang: Lang) -> String {
    if notice.clock.checked() {
        moment(notice.observed.as_second(), lang)
    } else {
        site.content.answers.say("unchecked", lang, "")
    }
}

/// "December 24, 7:05 AM", with plain spaces, which take less room.
fn moment(at: i64, lang: Lang) -> String {
    web::moment(Timestamp::from_second(at).unwrap_or_default(), lang).replace('\u{a0}', " ")
}
