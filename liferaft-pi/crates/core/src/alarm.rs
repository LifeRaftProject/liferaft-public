//! What the hub tells one person who is far away: that something is wrong with
//! it, and that it is right again.
//!
//! The only way there is LoRa, which is slow and shared by everybody around.
//! So nothing goes out for a moment's trouble, nobody hears the same thing
//! every hour, and what didn't arrive is tried again later and later. The
//! texts are in `content/answers.toml`.

use crate::answers::{Answers, packed};
use crate::control::Status;
use crate::health::{Battery, Supply};
use crate::lang::Lang;
use crate::locale::Units;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

/// Something that is wrong, as far as it matters to somebody far away.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Trouble {
    /// No power comes in, so the battery is in use.
    Outage,
    Low,
    Empty,
    /// The power that comes in is too weak.
    Supply,
    Heat,
    Card,
    /// Something of the hub isn't running.
    Part,
    /// Neither network is on.
    Wifi,
}

impl Trouble {
    pub const ALL: [Trouble; 8] = [
        Trouble::Outage,
        Trouble::Low,
        Trouble::Empty,
        Trouble::Supply,
        Trouble::Heat,
        Trouble::Card,
        Trouble::Part,
        Trouble::Wifi,
    ];

    /// Whether it is there. `None` if it is neither clearly there nor clearly
    /// over, so that whatever counted before still counts.
    fn there(self, status: &Status) -> Option<bool> {
        let health = &status.health;
        let below = |percent: u8| match health.battery {
            Some(Battery { charging: true, .. }) => Some(false),
            Some(b) if b.percent <= percent => Some(true),
            _ => None,
        };
        match self {
            Trouble::Outage => below(100),
            Trouble::Low => below(30),
            Trouble::Empty => below(10),
            Trouble::Supply => health.supply.map(|s| s == Supply::Low),
            Trouble::Heat => health.heat.and_then(|c| (!(75.0..80.0).contains(&c)).then_some(c >= 80.0)),
            // The system counts on until the card is another one.
            Trouble::Card => health.card_faults.filter(|n| *n > 0).map(|_| true),
            Trouble::Part => Some(!health.stopped.is_empty()),
            Trouble::Wifi => Some(!status.network.owner && status.network.guest.is_none()),
        }
    }
}

/// Seconds that something has to go on before anybody hears about it.
const LASTING: u64 = 180;
/// Seconds that it has to be over.
const OVER: u64 = 600;
/// The same thing again within so many seconds isn't told once more.
const AGAIN: i64 = 6 * 3600;
/// Nor is another start of the hub, when it starts over and over.
const START_AGAIN: i64 = 3600;
/// How long to wait after a text that didn't arrive. Twice as long each time.
const REST: u64 = 900;
const LONGEST_REST: u64 = 4 * 3600;

/// What this person knows by now. It stays on the card.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Told {
    /// The last start of the hub that they know about, or needn't.
    start: String,
    /// When they last heard about a start, by the hub's clock.
    started: Option<i64>,
    /// What goes on, as far as they know.
    going: BTreeSet<Trouble>,
    /// When they last heard about it.
    at: BTreeMap<Trouble, i64>,
}

/// One thing to tell.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum News {
    /// The hub is on again after a power cut.
    Start,
    There(Trouble),
    Over(Trouble),
}

/// Watches the hub for somebody.
#[derive(Debug, Default)]
pub struct Watch {
    pub told: Told,
    since: BTreeMap<Trouble, u64>,
    over: BTreeMap<Trouble, u64>,
    /// Nothing goes out before.
    rest: u64,
    tries: u32,
}

impl Watch {
    pub fn new(told: Told) -> Watch {
        Watch { told, ..Watch::default() }
    }

    /// For somebody who has just been chosen. They don't need to know how the
    /// hub came to be on, but what is wrong with it now.
    pub fn begin(status: Option<&Status>) -> Watch {
        let start = status.map(|s| s.start.id.clone()).unwrap_or_default();
        Watch::new(Told { start, ..Told::default() })
    }

    /// What they should hear now. `now` counts seconds from anywhere, and
    /// `time` is what the hub's clock says. A hub with a solar panel runs on
    /// its battery every night, so its owner may do without `outages`.
    pub fn look(&mut self, status: &Status, outages: bool, now: u64, time: i64) -> Vec<News> {
        for t in Trouble::ALL {
            match t.there(status) {
                Some(true) => {
                    self.over.remove(&t);
                    self.since.entry(t).or_insert(now);
                }
                Some(false) => {
                    self.since.remove(&t);
                    self.over.entry(t).or_insert(now);
                }
                None => {}
            }
        }
        let long_ago = |at: Option<&i64>, most: i64| at.is_none_or(|at| !(0..most).contains(&(time - at)));
        let mut out = Vec::new();
        if status.start.id != self.told.start && status.up >= LASTING {
            if status.start.cut && long_ago(self.told.started.as_ref(), START_AGAIN) {
                out.push(News::Start);
            } else {
                self.told.start.clone_from(&status.start.id);
            }
        }
        let lasts = |of: &BTreeMap<Trouble, u64>, t, least| of.get(&t).is_some_and(|since| now - since >= least);
        for t in Trouble::ALL {
            if self.told.going.contains(&t) {
                if lasts(&self.over, t, OVER) {
                    out.push(News::Over(t));
                }
            } else if lasts(&self.since, t, LASTING)
                && long_ago(self.told.at.get(&t), AGAIN)
                && (outages || t != Trouble::Outage)
            {
                out.push(News::There(t));
            }
        }
        if self.rests(now) { vec![] } else { out }
    }

    /// They have it now.
    pub fn arrived(&mut self, news: &[News], start: &str, time: i64) {
        for one in news {
            match *one {
                News::Start => {
                    self.told.start = start.into();
                    self.told.started = Some(time);
                }
                News::There(t) => {
                    self.told.going.insert(t);
                    self.told.at.insert(t, time);
                }
                News::Over(t) => drop(self.told.going.remove(&t)),
            }
        }
        self.reachable();
    }

    /// Whether nothing should go out yet, because the last text didn't arrive.
    pub fn rests(&self, now: u64) -> bool {
        now < self.rest
    }

    /// Their radio didn't answer.
    pub fn lost(&mut self, now: u64) {
        self.rest = now + (REST << self.tries.min(4)).min(LONGEST_REST);
        self.tries += 1;
    }

    /// Something came from them, so something can get there.
    pub fn reachable(&mut self) {
        (self.rest, self.tries) = (0, 0);
    }
}

/// The short texts that this file and the notices need, with the gaps in them.
pub const TEXTS: [(&str, Option<&str>); 25] = [
    ("hello", None),
    ("charging", Some("percent")),
    ("in-use", Some("percent")),
    ("private", None),
    ("guests", None),
    ("since", Some("time")),
    ("well", None),
    ("start", None),
    ("seen", Some("time")),
    ("outage", Some("percent")),
    ("low", Some("percent")),
    ("empty", Some("percent")),
    ("power-back", None),
    ("supply", None),
    ("supply-over", None),
    ("heat", Some("t")),
    ("heat-over", Some("t")),
    ("card", None),
    ("part", Some("name")),
    ("part-over", None),
    ("wifi", None),
    ("wifi-over", None),
    ("unchecked", None),
    ("whole", None),
    ("in-all", Some("n")),
];

/// How to say things to this person.
pub struct Words<'a> {
    pub answers: &'a Answers,
    pub lang: Lang,
    pub units: Units,
    /// Writes a moment the way people read it.
    pub when: &'a dyn Fn(i64, Lang) -> String,
}

impl Words<'_> {
    fn say(&self, name: &str) -> String {
        self.answers.say(name, self.lang, "")
    }

    fn battery(&self, name: &str, status: &Status) -> Option<String> {
        Some(self.answers.say(name, self.lang, &status.health.battery?.percent.to_string()))
    }

    /// "84 C" or "183 F". The sign for degrees would take two more bytes.
    fn warmth(&self, celsius: f64) -> String {
        match self.units {
            Units::Metric => format!("{celsius:.0} C"),
            Units::Us => format!("{:.0} F", celsius * 1.8 + 32.0),
        }
    }

    fn trouble(&self, t: Trouble, status: &Status) -> Option<String> {
        let health = &status.health;
        match t {
            Trouble::Outage => self.battery("outage", status),
            Trouble::Low => self.battery("low", status),
            Trouble::Empty => self.battery("empty", status),
            Trouble::Supply => Some(self.say("supply")),
            Trouble::Heat => Some(self.answers.say("heat", self.lang, &self.warmth(health.heat?))),
            Trouble::Card => Some(self.say("card")),
            Trouble::Part => {
                let name = |part: &String| self.answers.part(part, self.lang).to_string();
                let names: Vec<String> = health.stopped.iter().map(name).collect();
                Some(self.answers.say("part", self.lang, &names.join(", ")))
            }
            Trouble::Wifi => Some(self.say("wifi")),
        }
    }

    /// A warning, or that it is over.
    pub fn news(&self, news: &[News], status: &Status, now: i64) -> Vec<String> {
        let has = |t| news.contains(&News::There(t));
        let mut out = vec!["Life Raft:".to_string()];
        for one in news {
            match *one {
                News::Start => {
                    out.push(self.say("start"));
                    // Without a clock, nobody knows how long ago that was.
                    let recent = |seen: &i64| status.clock.checked() && (0..60 * 86400).contains(&(now - seen));
                    let seen = status.start.seen.filter(recent).map(|seen| (self.when)(seen, self.lang));
                    out.extend(seen.map(|seen| self.answers.say("seen", self.lang, &seen)));
                }
                // The worst of them says it all.
                News::There(Trouble::Outage) if has(Trouble::Low) || has(Trouble::Empty) => {}
                News::There(Trouble::Low) if has(Trouble::Empty) => {}
                News::There(t) => out.extend(self.trouble(t, status)),
                News::Over(Trouble::Outage | Trouble::Low | Trouble::Empty) => {
                    let back = self.say("power-back");
                    if !out.contains(&back) {
                        out.push(back);
                        out.extend(self.battery("charging", status));
                    }
                }
                News::Over(Trouble::Supply) => out.push(self.say("supply-over")),
                News::Over(Trouble::Heat) => {
                    let heat = status.health.heat.map(|c| self.warmth(c));
                    out.extend(heat.map(|t| self.answers.say("heat-over", self.lang, &t)));
                }
                News::Over(Trouble::Part) => out.push(self.say("part-over")),
                News::Over(Trouble::Wifi) => out.push(self.say("wifi-over")),
                News::Over(Trouble::Card) => {}
            }
        }
        packed(out, 2)
    }

    /// How the hub is, for this person when they ask.
    pub fn condition(&self, status: &Status, now: i64) -> Vec<String> {
        let checked = status.clock.checked();
        let mut out = vec![if checked {
            format!("Life Raft, {}:", (self.when)(now, self.lang))
        } else {
            "Life Raft:".to_string()
        }];
        let there: Vec<Trouble> = Trouble::ALL.into_iter().filter(|t| t.there(status) == Some(true)).collect();
        let has = |t| there.contains(&t);
        if !has(Trouble::Low) {
            let charging = status.health.battery.is_some_and(|b| b.charging);
            out.extend(self.battery(if charging { "charging" } else { "in-use" }, status));
        }
        let wrong = there.iter().filter(|t| match t {
            Trouble::Outage => false,
            Trouble::Low => !has(Trouble::Empty),
            _ => true,
        });
        let wrong: Vec<String> = wrong.filter_map(|t| self.trouble(*t, status)).collect();
        if wrong.is_empty() {
            out.push(self.say("well"));
        }
        out.extend(wrong);
        if status.network.owner {
            out.push(self.say("private"));
        }
        if status.network.guest.is_some() {
            out.push(self.say("guests"));
        }
        if checked {
            let since = (self.when)(now - i64::try_from(status.up).unwrap_or(0), self.lang);
            out.push(self.answers.say("since", self.lang, &since));
        }
        packed(out, 3)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::answers::ROOM;
    use crate::bulletin::Clock;
    use crate::content::tests::real;
    use crate::control::Rescue;
    use crate::health::{Health, Saver};
    use crate::logbook::Began;
    use crate::mode::Modes;
    use crate::net;

    const NOW: i64 = 1_798_131_600;

    fn well() -> Status {
        Status {
            version: "2".into(),
            network: net::Status { owner: true, guest: None, two_radios: false, trouble: None },
            guest_password: None,
            again: false,
            welcome: true,
            clock: Clock::Owner,
            health: Health {
                battery: Some(Battery { percent: 96, charging: true }),
                heat: Some(50.0),
                supply: Some(Supply::Good),
                ..Health::default()
            },
            saver: Saver::Auto,
            saving: false,
            updates: None,
            maintenance: false,
            doorstep: vec![],
            notes: vec![],
            up: 90_000,
            start: Began { id: "first".into(), cut: false, seen: None },
            rescue: Rescue::None,
            modes: Modes::default(),
            hint: None,
        }
    }

    fn in_use(percent: u8) -> Status {
        let health = Health { battery: Some(Battery { percent, charging: false }), ..well().health };
        Status { health, ..well() }
    }

    /// Somebody who watches, with a clock.
    struct Bench {
        watch: Watch,
        now: u64,
    }

    impl Bench {
        fn new() -> Bench {
            Bench { watch: Watch::begin(Some(&well())), now: 50 }
        }

        /// The hub stays like that for some seconds. Everything arrives.
        fn stays(&mut self, status: &Status, seconds: u64) -> Vec<News> {
            let mut out = vec![];
            for _ in 0..seconds / 30 {
                self.now += 30;
                let news = self.watch.look(status, true, self.now, self.time());
                self.watch.arrived(&news, &status.start.id, self.time());
                out.extend(news);
            }
            out
        }

        fn time(&self) -> i64 {
            NOW + self.now as i64
        }
    }

    #[test]
    fn a_trouble_is_told_once_and_so_is_its_end() {
        use News::{Over, There};
        use Trouble::{Empty, Heat, Low, Outage, Part, Wifi};
        let mut bench = Bench::new();
        assert!(bench.stays(&well(), 7200).is_empty());
        assert!(bench.stays(&in_use(95), 120).is_empty(), "somebody moves the plug");
        assert!(bench.stays(&well(), 1200).is_empty());
        assert_eq!(bench.stays(&in_use(94), 3600), [There(Outage)]);
        assert_eq!(bench.stays(&in_use(30), 3600), [There(Low)]);
        assert!(bench.stays(&in_use(34), 3600).is_empty(), "the gauge isn't that exact");
        assert_eq!(bench.stays(&in_use(9), 3600), [There(Empty)]);
        assert!(bench.stays(&well(), 300).is_empty(), "not for good yet");
        assert_eq!(bench.stays(&well(), 3600), [Over(Outage), Over(Low), Over(Empty)]);
        // The same evening again. Only what is new comes at once.
        assert!(bench.stays(&in_use(80), 1800).is_empty());
        assert_eq!(bench.stays(&in_use(80), 3 * 3600), [There(Outage)], "after six hours, it counts again");

        let mut bench = Bench::new();
        let hot = |heat| Status { health: Health { heat: Some(heat), ..well().health }, ..well() };
        assert_eq!(bench.stays(&hot(81.0), 900), [There(Heat)]);
        assert!(bench.stays(&hot(77.0), 3600).is_empty(), "neither hot nor cool");
        assert_eq!(bench.stays(&hot(70.0), 3600), [Over(Heat)]);
        let off = Status { network: net::Status { owner: false, ..well().network }, ..well() };
        assert_eq!(bench.stays(&off, 600), [There(Wifi)]);
        let stopped = Health { stopped: vec!["The dashboard".into()], ..well().health };
        assert_eq!(bench.stays(&Status { health: stopped, ..well() }, 900), [There(Part), Over(Wifi)]);
    }

    #[test]
    fn what_did_not_arrive_is_tried_again_later_and_later() {
        let mut bench = Bench::new();
        let status = in_use(20);
        bench.watch.look(&status, false, 0, NOW);
        let mut tried = vec![];
        for now in (0..86_400).step_by(60) {
            if !bench.watch.look(&status, false, now, NOW + now as i64).is_empty() {
                tried.push(now / 60);
                bench.watch.lost(now);
            }
        }
        assert_eq!(tried, [3, 18, 48, 108, 228, 468, 708, 948, 1188, 1428]);
        bench.watch.lost(86_400);
        bench.watch.reachable();
        assert_eq!(bench.watch.look(&status, false, 86_460, NOW + 86_460), [News::There(Trouble::Low)]);
        // The person knows it. After a restart of the hub they still do.
        bench.watch.arrived(&[News::There(Trouble::Low)], "first", NOW + 86_460);
        let kept = serde_json::to_string(&bench.watch.told).unwrap();
        let mut watch = Watch::new(serde_json::from_str(&kept).unwrap());
        for now in 0..100 {
            assert!(watch.look(&status, false, now * 60, NOW + 90_000 + now as i64 * 60).is_empty());
        }
    }

    #[test]
    fn a_power_cut_is_told_when_it_is_over() {
        let mut bench = Bench::new();
        let started =
            |id: &str, cut, up| Status { up, start: Began { id: id.into(), cut, seen: Some(NOW - 7200) }, ..well() };
        assert!(bench.stays(&started("second", false, 500), 600).is_empty(), "somebody restarted it");
        assert!(bench.stays(&started("third", true, 100), 600).is_empty(), "it may go off again right away");
        assert_eq!(bench.stays(&started("third", true, 200), 600), [News::Start]);
        assert!(bench.stays(&started("fourth", true, 200), 600).is_empty(), "over and over");
        bench.now += 3600;
        assert!(bench.stays(&started("fourth", true, 200), 600).is_empty(), "that one is old by now");
        assert_eq!(bench.stays(&started("fifth", true, 200), 600), [News::Start]);
        // Nobody is told how the hub was before they were chosen.
        let mut watch = Watch::begin(Some(&started("sixth", true, 200)));
        assert!(watch.look(&started("sixth", true, 900), true, 900, NOW).is_empty());
    }

    #[test]
    fn everything_fits_into_a_few_texts() {
        let content = real();
        let when = |at: i64, lang: Lang| match lang {
            Lang::En => format!("September {}, 10:35 AM", at % 10 + 20),
            Lang::Es => format!("{} de septiembre, 10:35 a.\u{a0}m.", at % 10 + 20),
        };
        let words = |lang| Words { answers: &content.answers, lang, units: Units::Us, when: &when };
        let (en, es) = (words(Lang::En), words(Lang::Es));
        assert_eq!(
            en.condition(&well(), NOW),
            [
                "Life Raft, September 20, 10:35 AM: Battery 96%, charging. Nothing is wrong. Private Wi-Fi is on. On since September 20, 10:35 AM."
            ]
        );
        let plain = Status { clock: Clock::Unchecked, health: Health::default(), ..well() };
        assert_eq!(en.condition(&plain, NOW), ["Life Raft: Nothing is wrong. Private Wi-Fi is on."]);
        assert_eq!(es.condition(&plain, NOW), ["Life Raft: No hay fallas. Wi-Fi privado encendido."]);
        let news = |status: &Status, news: &[News]| en.news(news, status, NOW);
        let there = |t| News::There(t);
        assert_eq!(
            news(&in_use(94), &[there(Trouble::Outage)]),
            ["Life Raft: It gets no power and runs on its battery, 94%."]
        );
        let all = [Trouble::Outage, Trouble::Low, Trouble::Empty];
        assert_eq!(
            news(&in_use(8), &all.map(there)),
            ["Life Raft: Its battery is nearly empty, 8%. It goes off soon."]
        );
        assert_eq!(news(&well(), &all.map(News::Over)), ["Life Raft: It gets power again. Battery 96%, charging."]);
        let start = Began { id: "x".into(), cut: true, seen: Some(NOW - 7200) };
        let told = news(&Status { start, ..well() }, &[News::Start]);
        assert_eq!(
            told,
            [
                "Life Raft: It is on again after a power cut, or after it had frozen. It was still on at September 20, 10:35 AM."
            ]
        );

        // Whatever happens at once, in both languages.
        let health = Health {
            heat: Some(85.0),
            supply: Some(Supply::Low),
            battery: Some(Battery { percent: 100, charging: false }),
            card_faults: Some(3),
            stopped: vec!["The guest page".into(), "The dashboard".into(), "The text screen".into()],
            ..Health::default()
        };
        let network = net::Status { owner: false, ..well().network };
        let worst = Status { health, network, ..well() };
        for words in [en, es] {
            let mut texts = words.condition(&worst, NOW);
            assert!(texts.len() == 3 && texts.iter().any(|t| t.contains("185 F")), "{texts:#?}");
            let every: Vec<News> = [News::Start].into_iter().chain(Trouble::ALL.map(News::There)).collect();
            texts.extend(words.news(&every, &worst, NOW));
            texts.extend(words.news(&Trouble::ALL.map(News::Over), &worst, NOW));
            for text in &texts {
                assert!(text.len() <= ROOM && !text.contains(['{', '}', '\u{a0}']), "{} {text}", text.len());
            }
        }
    }
}
