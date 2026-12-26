//! Announcements that go out again and again, and one text for the whole group.

use super::messages::{HELTEC, SOLAR_ID, no};
use super::*;
use liferaft_core::bulletin::Clock;
use liferaft_core::chat::{Care, State as Sent, Which, on_channel, with_person};
use liferaft_core::lang::Lang;
use liferaft_core::radios::Group;
use liferaft_core::repeat::{MOST, Pace, Repeat};

const HOUR: i64 = 3600;

impl Bench {
    fn says(&self, chat: &str, text: &str, pace: Option<Pace>) -> Answer {
        self.radios.answer(Ask::Say { radio: "1-1.1".into(), chat: chat.into(), text: text.into(), pace })
    }

    fn repeats(&self) -> Vec<Repeat> {
        self.chats().repeats
    }

    /// The clock goes on by so many seconds.
    fn later(&self, seconds: i64) {
        self.clock.fetch_add(seconds, Ordering::SeqCst);
    }

    /// Looks around for a while. Nothing may come of it.
    fn idle(&self) {
        for _ in 0..40 {
            self.radios.look();
            std::thread::sleep(SECOND / 4);
        }
    }

    /// The texts that the Heltec has sent to a channel.
    fn aired(&self) -> Vec<String> {
        let Software::Meshtastic(radio) = self.usb.software("1-1.1") else { panic!() };
        radio.sent.into_iter().map(|(_, text)| text).collect()
    }

    fn told(&self) -> Group {
        match self.radios.answer(Ask::Group) {
            Answer::Group(group) => *group,
            other => panic!("{other:?}"),
        }
    }
}

fn hourly(hours: u8) -> Option<Pace> {
    Some(Pace { every: 60, hours })
}

#[test]
fn an_announcement_goes_on_until_its_end() {
    let mut bench = Bench::new();
    bench.heltec();
    let family = on_channel("Family", &[7; 32]);
    bench.known("1-1.1");
    assert_eq!(bench.says(&family, "Water at the school", hourly(3)), no(No::NotReady), "the line has to stay open");
    assert_eq!(bench.aired().len(), 0, "then it doesn't go out once either");
    bench.uses("1-1.1");
    assert_eq!(bench.says(&family, "Water at the school", hourly(3)), Answer::Done);
    let one = bench.repeats().remove(0);
    assert_eq!((one.radio.as_str(), one.name.as_str(), one.times), (HELTEC, "Family", 1));
    assert_eq!((one.last, one.until), (START, START + 3 * HOUR));
    bench.idle();
    assert_eq!(bench.aired().len(), 1, "an hour is an hour");
    bench.later(HOUR);
    bench.wait("said again", || bench.aired().len() == 2);
    bench.later(HOUR);
    bench.wait("said again", || bench.aired().len() == 3);
    bench.idle();
    assert_eq!(bench.aired(), ["Water at the school"; 3]);
    // The conversation keeps what the owner has sent, and the last copy.
    let page = bench.page(HELTEC, &family);
    let marks: Vec<_> = page.messages.iter().map(|m| (m.auto, m.at)).collect();
    assert_eq!(marks, [(false, START), (true, START + 2 * HOUR)]);

    // The power is cut in the middle of it. It goes on once the hub knows what
    // time it is.
    let mut status = air::well(&bench);
    status.clock = Clock::Unchecked;
    *bench.hub.lock().unwrap() = Some(status);
    bench.restart();
    bench.wait("open again", || bench.link(HELTEC) == Link::Open);
    bench.later(HOUR);
    bench.idle();
    assert_eq!((bench.aired().len(), bench.repeats()[0].times), (3, 3));
    *bench.hub.lock().unwrap() = None;
    bench.wait("said for the last time", || bench.aired().len() == 4);
    bench.wait("over", || bench.repeats().is_empty());
    bench.later(HOUR);
    bench.idle();
    assert_eq!(bench.aired().len(), 4);
}

#[test]
fn the_owner_can_stop_an_announcement() {
    let bench = Bench::new();
    bench.heltec();
    bench.uses("1-1.1");
    let family = on_channel("Family", &[7; 32]);
    for n in 0..MOST {
        assert_eq!(bench.says(&family, &format!("News {n}"), hourly(24)), Answer::Done);
    }
    assert_eq!(bench.says(&family, "One more", hourly(24)), no(No::Repeats));
    assert_eq!(bench.says(&family, "Only once", None), Answer::Done);
    assert_eq!(bench.aired().len(), MOST + 1);
    let ids: Vec<u64> = bench.repeats().iter().map(|r| r.id).collect();
    for id in &ids[1..] {
        bench.ask(Ask::NoMore { id: *id });
    }
    assert_eq!(bench.radios.answer(Ask::NoMore { id: ids[1] }), no(No::Late));
    // The same words again only change how often they go out.
    bench.later(60);
    assert_eq!(bench.says(&family, "News 0", Some(Pace { every: 30, hours: 6 })), Answer::Done);
    let left = bench.repeats();
    assert_eq!((left.len(), left[0].pace.every, left[0].text.as_str()), (1, 30, "News 0"));

    // Without the radio it waits, and doesn't catch up on what it has missed.
    bench.usb.unplug("1-1.1");
    bench.wait("gone", || bench.link(HELTEC) == Link::Gone);
    let before = bench.repeats();
    bench.later(2 * HOUR);
    bench.idle();
    assert_eq!(bench.repeats(), before);
    bench.heltec();
    bench.wait("back", || bench.repeats()[0].times == 2);
    bench.idle();
    assert_eq!(bench.aired(), ["News 0"], "the radio that came back has sent it once");

    // Not with a clock that may be wrong.
    let mut status = air::well(&bench);
    status.clock = Clock::Unchecked;
    *bench.hub.lock().unwrap() = Some(status);
    assert_eq!(bench.says(&family, "Until when?", hourly(3)), no(No::Clock));
    assert_eq!(bench.says(&family, "Only once", None), Answer::Done);
}

#[test]
fn one_text_reaches_everybody_in_the_group() {
    let bench = Bench::new();
    bench.heltec();
    bench.solar();
    let tell = |text: &str, care: Care| bench.radios.answer(Ask::Tell { text: text.into(), care });
    assert_eq!(tell("Hello", Care::Plain), no(No::NoChat), "nobody is in it");
    bench.uses("1-1.1");
    bench.uses("1-1.2");
    let (alex, sam) = (with_person("00001234"), with_person("0b0b0b0b0b0b"));
    for (radio, chat) in [(HELTEC, &alex), (SOLAR_ID, &sam)] {
        bench.ask(Ask::Join { radio: radio.into(), chat: chat.clone(), lang: Lang::En });
    }
    let group = bench.told();
    assert!(group.told.is_empty() && group.going.is_empty() && group.room > 100, "{group:?}");
    // It has to fit the radio with the least room.
    assert_eq!(tell(&"x".repeat(group.room + 1), Care::Plain), no(No::Text));
    assert_eq!(tell(" \n", Care::Plain), no(No::Text));
    assert!(bench.told().told.is_empty(), "then nobody gets it");
    for _ in 0..2 {
        assert_eq!(tell("Meet at the school at noon", Care::Hours(6)), Answer::Done, "two taps are one");
    }
    let state = |chat: &str| bench.told().told.iter().find(|m| m.chat == chat).map(|m| m.state);
    bench.wait("there", || state(&alex) == Some(Sent::Arrived));
    // Sam's radio is off, and the hub goes on for them alone.
    bench.wait("not there", || bench.told().going.iter().any(|g| g.chat == sam && g.tries == 1));
    let group = bench.told();
    assert_eq!((group.told.len(), group.going.len()), (2, 1));
    let lot = group.told[0].lot.unwrap();
    assert!(group.told.iter().all(|m| m.lot == Some(lot) && !m.auto && m.text == "Meet at the school at noon"));
    bench.ask(Ask::Enough { which: Which::Lot(lot) });
    assert_eq!(bench.radios.answer(Ask::Enough { which: Which::Lot(lot) }), no(No::Late));
    assert!(bench.told().going.is_empty());

    // Whoever can't be reached at all doesn't get the next one. The others do.
    bench.usb.unplug("1-1.2");
    bench.wait("gone", || bench.link(SOLAR_ID) == Link::Gone);
    bench.later(60);
    assert_eq!(tell("We are there", Care::Plain), Answer::Done);
    let group = bench.told();
    assert_eq!(group.told.iter().map(|m| m.chat.as_str()).collect::<Vec<_>>(), [alex.as_str()]);
    assert_ne!(group.told[0].lot, Some(lot));
    // That one stays part of it when it goes out again.
    bench.wait("there", || state(&alex) == Some(Sent::Arrived));
}
