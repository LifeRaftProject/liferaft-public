//! Conversations over pretend radios, with everything in the way that can be.

use super::*;
use crate::screen::{Act, Screen};
use liferaft_core::bulletin::Clock;
use liferaft_core::chat::{Care, MOST_GOING, Message, State as Sent, Which, Why, on_channel, person_in, with_person};
use liferaft_core::radios::{Channels, Chats, Page, People};
use ratatui::Terminal;
use ratatui::backend::TestBackend;
use ratatui::crossterm::event::KeyCode;

pub(super) const HELTEC: &str = "m43001234";
pub(super) const SOLAR_ID: &str = "c050505050505";

impl Bench {
    /// Looks around until something is true.
    pub(super) fn wait(&self, what: &str, test: impl Fn() -> bool) {
        let end = Instant::now() + Duration::from_secs(60);
        while !test() {
            self.radios.look();
            assert!(Instant::now() < end, "never {what}: {:#?}", self.chats());
            std::thread::sleep(SECOND / 4);
        }
    }

    pub(super) fn chats(&self) -> Chats {
        match self.radios.answer(Ask::Chats) {
            Answer::Chats(chats) => *chats,
            other => panic!("{other:?}"),
        }
    }

    pub(super) fn page(&self, radio: &str, chat: &str) -> Page {
        match self.radios.answer(Ask::Chat { radio: radio.into(), chat: chat.into(), before: None }) {
            Answer::Chat(page) => *page,
            other => panic!("{other:?}"),
        }
    }

    pub(super) fn channels(&self, radio: &str) -> Channels {
        match self.radios.answer(Ask::Channels { radio: radio.into() }) {
            Answer::Channels(channels) => *channels,
            other => panic!("{other:?}"),
        }
    }

    pub(super) fn link(&self, radio: &str) -> Link {
        self.chats().stations.iter().find(|s| s.id == radio).map_or(Link::Off, |s| s.link)
    }

    /// The owner uses a radio for messages, and its line opens.
    pub(super) fn uses(&self, at: &str) {
        let id = self.known(at).id.expect("it has a number");
        self.ask(Ask::Use { radio: id.clone(), on: true });
        self.wait("open", || self.link(&id) == Link::Open);
    }

    fn write_to(&self, radio: &str, chat: &str, text: &str) -> Answer {
        self.write_with(radio, chat, text, Care::Plain)
    }

    fn write_with(&self, radio: &str, chat: &str, text: &str, care: Care) -> Answer {
        self.radios.answer(Ask::Send { radio: radio.into(), chat: chat.into(), text: text.into(), care })
    }

    /// What became of the last text in a conversation, once that is certain.
    fn end_of(&self, radio: &str, chat: &str) -> Message {
        self.wait("over", || {
            let last = self.page(radio, chat).messages.pop().expect("a message");
            !matches!(last.state, Sent::Waiting | Sent::Sent)
        });
        self.page(radio, chat).messages.pop().unwrap()
    }

    fn texts(&self, radio: &str, chat: &str) -> Vec<String> {
        self.page(radio, chat).messages.into_iter().map(|m| m.text).collect()
    }
}

pub(super) fn no(why: No) -> Answer {
    Answer::No { why }
}

#[test]
fn messages_come_and_go() {
    let mut bench = Bench::new();
    bench.heltec();
    bench.solar();
    bench.uses("1-1.1");
    bench.uses("1-1.2");
    let (family, public) = (on_channel("Family", &[7; 32]), bench.channels(SOLAR_ID).station.channels[0].clone());
    assert!(public.name == "Public" && public.open);
    bench.usb.receive("1-1.1", 1, "The bridge is closed", 1_798_000_000);
    bench.usb.receive("1-1.2", 0, "Water at the school", 1_798_000_001);
    bench.wait("heard", || bench.view().unread == 2);
    let chats = bench.chats();
    let names: Vec<_> = chats.stations.iter().map(|s| (s.name.as_str(), s.at.as_deref(), s.silent)).collect();
    assert_eq!(names, [("Robin's house", Some("1-1.1"), false), ("Robin's house", Some("1-1.2"), false)]);
    assert!(!chats.unsaved && chats.chats.len() == 2 && chats.chats.iter().all(|c| c.unread == 1));

    // On both kinds, to a channel and to one person.
    let alex = [with_person("00001234"), with_person("090909090909")];
    for (radio, channel, alex) in [(HELTEC, &family, &alex[0]), (SOLAR_ID, &public.chat, &alex[1])] {
        assert_eq!(bench.write_to(radio, channel, " Shelter is\r\nopen "), Answer::Done);
        assert_eq!(bench.write_to(radio, alex, "Are you home?"), Answer::Done);
        assert_eq!(bench.end_of(radio, alex).state, Sent::Arrived);
        let page = bench.page(radio, channel);
        let last = page.messages.last().unwrap();
        // Only Meshtastic says whether somebody passed it on.
        let expected = if radio == HELTEC { Sent::Passed } else { Sent::Sent };
        assert_eq!((last.text.as_str(), last.state, &last.from), ("Shelter is\nopen", expected, &None));
        assert_eq!((page.messages.len(), page.more, page.person), (2, false, None));
        assert!(bench.page(radio, alex).person.is_some_and(|p| p.name == "Alex next door"));
        assert_eq!(bench.page(radio, alex).name, "Alex next door");
    }
    let Software::Meshtastic(heltec) = bench.usb.software("1-1.1") else { panic!() };
    assert_eq!(heltec.sent, [(1, "Shelter is\nopen".to_string())]);
    let Software::Companion(solar) = bench.usb.software("1-1.2") else { panic!() };
    assert_eq!(solar.sent, [(0, "Shelter is\nopen".to_string())]);

    // An answer that only this radio gets.
    bench.usb.happen("1-1.2", |s| match s {
        Software::Companion(r) => r.receive_alone("Yes, come over", 1_798_000_002),
        _ => vec![],
    });
    bench.wait("answered", || bench.texts(SOLAR_ID, &alex[1]).last().is_some_and(|t| t == "Yes, come over"));
    let last = bench.page(SOLAR_ID, &alex[1]).messages.pop().unwrap().id;
    bench.ask(Ask::Read { radio: SOLAR_ID.into(), chat: alex[1].clone(), id: last });
    assert_eq!(bench.view().unread, 2);

    // Everything is still there after a power cut, and the lines open again.
    bench.restart();
    assert_eq!(bench.texts(HELTEC, &family), ["The bridge is closed", "Shelter is\nopen"]);
    assert_eq!((bench.link(HELTEC), bench.view().unread), (Link::Gone, 2));
    bench.wait("open again", || bench.link(HELTEC) == Link::Open && bench.link(SOLAR_ID) == Link::Open);
    bench.ask(Ask::Clear { radio: HELTEC.into(), chat: family.clone() });
    assert!(bench.page(HELTEC, &family).messages.is_empty());
}

#[test]
fn nothing_goes_out_that_the_owner_did_not_ask_for() {
    let bench = Bench::new();
    bench.heltec();
    let family = on_channel("Family", &[7; 32]);
    let heltec = bench.known("1-1.1");
    assert_eq!((heltec.id.as_deref(), heltec.link), (Some(HELTEC), Link::Off));
    assert!(bench.chats().stations.is_empty());
    assert_eq!(bench.write_to(HELTEC, &family, "Hello"), no(No::NotReady));
    assert_eq!(bench.radios.answer(Ask::Hello { radio: HELTEC.into() }), no(No::NotReady));
    bench.usb.receive("1-1.1", 1, "Nobody listens yet", 1_798_000_000);

    // A notice goes out all the same. The owner has asked for that one.
    bench.ask(Ask::Say { radio: "1-1.1".into(), chat: family.clone(), text: "Shelter is open".into(), pace: None });
    let say = |chat: &str, text: &str| {
        bench.radios.answer(Ask::Say { radio: "1-1.1".into(), chat: chat.into(), text: text.into(), pace: None })
    };
    assert_eq!(say(&family, &"x".repeat(500)), no(No::Text));
    assert!(bench.chats().chats.is_empty(), "it leaves no trace");

    bench.uses("1-1.1");
    assert_eq!(say(&family, "Shelter is full"), Answer::Done);
    assert_eq!(say(&family, &"x".repeat(500)), no(No::Text));
    assert_eq!(bench.texts(HELTEC, &family), ["Shelter is full"]);
    let Software::Meshtastic(radio) = bench.usb.software("1-1.1") else { panic!() };
    assert_eq!(radio.sent.iter().map(|s| s.1.as_str()).collect::<Vec<_>>(), ["Shelter is open", "Shelter is full"]);
    for (chat, text, why) in [
        (family.as_str(), " \n ", No::Text),
        (&family, &"é".repeat(150), No::Text),
        (&on_channel("Family", &[8; 32]), "The same name, another key", No::NoChat),
        ("p00009abc", "Their key isn't here", No::NoChat),
        ("p00005678", "Nobody reads this", No::NoChat),
        ("p", "", No::NoChat),
    ] {
        let answer = bench.write_to(HELTEC, chat, text);
        assert_eq!(answer, no(why), "{chat} {text}");
    }

    // Not any more. What there was stays.
    bench.ask(Ask::Use { radio: HELTEC.into(), on: false });
    bench.wait("off", || bench.link(HELTEC) == Link::Off);
    std::thread::sleep(SECOND * 2);
    assert_eq!(bench.write_to(HELTEC, &family, "Hello"), no(No::NotReady));
    assert_eq!(bench.texts(HELTEC, &family), ["Shelter is full"]);
    bench.usb.receive("1-1.1", 1, "Nobody listens any more", 1_798_000_001);
    for _ in 0..40 {
        bench.radios.look();
        std::thread::sleep(SECOND / 4);
    }
    assert_eq!(bench.view().unread, 0);
}

#[test]
fn a_text_for_somebody_goes_out_until_it_arrives() {
    let bench = Bench::new();
    bench.solar();
    bench.uses("1-1.2");
    let (alex, sam) = (with_person("090909090909"), with_person("0b0b0b0b0b0b"));
    // Alex has moved, and the known way doesn't lead there any more.
    bench.usb.happen("1-1.2", |s| {
        if let Software::Companion(r) = s {
            r.moved = true;
        }
        vec![]
    });
    assert_eq!(bench.write_to(SOLAR_ID, &alex, "Where are you?"), Answer::Done);
    assert_eq!(bench.end_of(SOLAR_ID, &alex).state, Sent::Arrived);
    let told = |name: &str| match bench.usb.software("1-1.2") {
        Software::Companion(r) => r.told.into_iter().filter(|t| t.0 == name).map(|t| t.1).collect::<Vec<_>>(),
        _ => vec![],
    };
    assert_eq!(told("Alex next door"), [0, 1, 2, 3], "the last one goes everywhere");

    // Sam never answers. The owner can try once more.
    assert_eq!(bench.write_to(SOLAR_ID, &sam, "Hello Sam"), Answer::Done);
    let end = bench.end_of(SOLAR_ID, &sam);
    assert_eq!((end.state, told("Sam in Colby")), (Sent::Lost(Why::NoAnswer), vec![0, 1, 2, 3]));
    bench.ask(Ask::Again { id: end.id, care: Care::Plain });
    assert_eq!(bench.radios.answer(Ask::Again { id: end.id, care: Care::Plain }), no(No::NoChat), "that one is gone");
    assert_eq!(bench.end_of(SOLAR_ID, &sam).state, Sent::Lost(Why::NoAnswer));
    assert_eq!((told("Sam in Colby").len(), bench.texts(SOLAR_ID, &sam).len()), (8, 1));
}

#[test]
fn the_hub_keeps_trying_until_somebody_is_back() {
    let mut bench = Bench::new();
    bench.heltec();
    bench.solar();
    let away = |bench: &Bench, away: bool| {
        for at in ["1-1.1", "1-1.2"] {
            bench.usb.happen(at, |s| {
                match s {
                    Software::Meshtastic(r) => r.away = away,
                    Software::Companion(r) => r.away = away,
                    _ => {}
                }
                vec![]
            });
        }
    };
    let went = |bench: &Bench| {
        let of = |at: &str| match bench.usb.software(at) {
            Software::Meshtastic(r) => r.told.len() + r.sent.len(),
            Software::Companion(r) => r.told.len() + r.sent.len(),
            _ => 0,
        };
        [of("1-1.1"), of("1-1.2")]
    };
    bench.uses("1-1.1");
    bench.uses("1-1.2");
    away(&bench, true);
    let family = on_channel("Family", &[7; 32]);
    let both = [(HELTEC, with_person("00001234")), (SOLAR_ID, with_person("090909090909"))];
    let last = |bench: &Bench, radio: &str, chat: &str| bench.page(radio, chat).messages.pop().unwrap();
    for (radio, alex) in &both {
        assert_eq!(bench.write_with(radio, alex, "Are you home?", Care::Hours(6)), Answer::Done);
    }
    assert_eq!(bench.write_with(HELTEC, &family, "Who is there?", Care::Hours(1)), Answer::Done);
    let waits = |bench: &Bench, tries: u32| {
        bench.wait("waiting for the next try", || {
            let m = both.iter().map(|(radio, alex)| last(bench, radio, alex)).chain([last(bench, HELTEC, &family)]);
            m.into_iter().all(|m| m.goes_on() && m.tries() == tries)
        });
    };
    // A MeshCore radio gets four tries each time, and the other one does that
    // by itself.
    waits(&bench, 1);
    assert_eq!(went(&bench), [2, 4]);
    let going = bench.chats().going;
    assert_eq!((going.len(), going[0].name.as_str(), going[0].until), (3, "Alex next door", 1_798_000_000 + 6 * 3600));
    assert!(going.iter().all(|g| g.tries == 1 && g.next.is_some_and(|s| s <= 300)), "{going:?}");
    let page = bench.page(HELTEC, &family);
    assert_eq!((page.going.len(), page.going[0].text.as_str()), (1, "Who is there?"));

    // The power is cut. As long as nobody knows what time it is, it all waits.
    let mut status = air::well(&bench);
    status.clock = Clock::Unchecked;
    *bench.hub.lock().unwrap() = Some(status);
    bench.restart();
    bench.wait("open again", || bench.link(HELTEC) == Link::Open && bench.link(SOLAR_ID) == Link::Open);
    for _ in 0..40 {
        bench.radios.look();
        std::thread::sleep(SECOND);
    }
    assert!(bench.chats().going.iter().all(|g| g.next.is_none() && g.tries == 1) && went(&bench) == [2, 4]);
    *bench.hub.lock().unwrap() = None;
    away(&bench, false);
    // Alex writes, so this is a good moment.
    bench.usb.receive_alone("1-1.1", "I'm back", 1_798_000_010);
    bench.usb.receive_alone("1-1.2", "I'm back", 1_798_000_010);
    for (radio, alex) in &both {
        bench.wait("there", || bench.page(radio, alex).messages.iter().any(|m| m.state == Sent::Arrived));
    }
    let left = bench.chats().going;
    assert_eq!(left.iter().map(|g| g.chat.as_str()).collect::<Vec<_>>(), [family.as_str()], "nobody wrote on that one");
    assert_eq!(went(&bench), [3, 5]);

    // The owner has heard from them in another way.
    bench.ask(Ask::Enough { which: Which::One(left[0].id) });
    assert_eq!(bench.radios.answer(Ask::Enough { which: Which::One(left[0].id) }), no(No::Late));
    assert_eq!(bench.radios.answer(Ask::Enough { which: Which::All }), no(No::Late));
    let end = last(&bench, HELTEC, &family);
    assert_eq!((end.state, end.until, end.tries()), (Sent::Unheard, None, 1));
    // It can go on after all, as another message.
    bench.ask(Ask::Again { id: end.id, care: Care::Hours(24) });
    assert_eq!(bench.end_of(HELTEC, &family).state, Sent::Passed);
    assert!(bench.chats().going.is_empty());
}

#[test]
fn a_text_can_go_out_only_once() {
    let bench = Bench::new();
    bench.heltec();
    bench.uses("1-1.1");
    let alex = with_person("00001234");
    assert_eq!(bench.write_with(HELTEC, &alex, "No need to answer", Care::Once), Answer::Done);
    assert_eq!(bench.write_to(HELTEC, &alex, "Are you home?"), Answer::Done);
    assert_eq!(bench.end_of(HELTEC, &alex).state, Sent::Arrived);
    let first = bench.page(HELTEC, &alex).messages.remove(0);
    assert!(first.once && first.state == Sent::Sent, "nobody was asked to confirm it: {first:?}");
}

#[test]
fn there_is_an_end_to_what_the_hub_tries() {
    let bench = Bench::new();
    bench.heltec();
    bench.uses("1-1.1");
    let alex = with_person("00001234");
    bench.usb.happen("1-1.1", |s| {
        if let Software::Meshtastic(r) = s {
            r.away = true;
        }
        vec![]
    });
    for n in 0..MOST_GOING {
        assert_eq!(bench.write_with(HELTEC, &alex, &format!("Text {n}"), Care::Hours(24)), Answer::Done);
    }
    assert_eq!(bench.write_with(HELTEC, &alex, "One more", Care::Hours(1)), no(No::Queue));
    assert_eq!(bench.write_to(HELTEC, &alex, "The usual way"), Answer::Done);
    assert_eq!(bench.end_of(HELTEC, &alex).state, Sent::Lost(Why::NoAnswer));
    let id = bench.page(HELTEC, &alex).messages.pop().unwrap().id;
    assert_eq!(bench.radios.answer(Ask::Again { id, care: Care::Hours(6) }), no(No::Queue));
    bench.ask(Ask::Enough { which: Which::All });
    assert!(bench.chats().going.is_empty());
    bench.ask(Ask::Again { id, care: Care::Hours(6) });
}

#[test]
fn people_are_there_with_what_is_known_about_them() {
    let bench = Bench::new();
    bench.heltec();
    bench.solar();
    bench.uses("1-1.1");
    bench.uses("1-1.2");
    let people = |radio: &str| match bench.radios.answer(Ask::People { radio: radio.into() }) {
        Answer::People(people) => {
            let People { station, people } = *people;
            assert_eq!(station.id, radio);
            people
        }
        other => panic!("{other:?}"),
    };
    let names = |radio: &str| people(radio).into_iter().map(|p| p.name).collect::<Vec<_>>();
    assert_eq!(names(HELTEC)[0], "Alex next door", "whoever was heard last comes first");
    assert_eq!((names(HELTEC).len(), names(SOLAR_ID).len()), (5, 4));
    bench.usb.happen("1-1.1", |_| Meshtastic::moved(44.3332, -32.6881, 1_798_000_000));
    bench.usb.happen("1-1.2", |s| match s {
        Software::Companion(r) => r.meet("Noor", 77),
        _ => vec![],
    });
    bench.wait("moved", || people(HELTEC).iter().any(|p| p.at == Some((44.3332, -32.6881))));
    bench.wait("met", || names(SOLAR_ID).contains(&"Noor".to_string()));
    for radio in [HELTEC, SOLAR_ID] {
        bench.ask(Ask::Hello { radio: radio.into() });
    }
    assert_eq!(bench.radios.answer(Ask::People { radio: "m00000001".into() }), no(No::Gone));
}

#[test]
fn channels_are_made_and_shared_and_removed() {
    let bench = Bench::new();
    bench.heltec();
    bench.solar();
    bench.uses("1-1.1");
    bench.uses("1-1.2");
    let names = |radio: &str| bench.channels(radio).station.channels.into_iter().map(|c| c.name).collect::<Vec<_>>();
    let add = |radio: &str, typed: &str| {
        bench.radios.answer(Ask::AddChannel { radio: radio.into(), typed: Secret(typed.into()) })
    };
    assert_eq!(add(HELTEC, " Our street "), Answer::Done);
    assert_eq!(add(SOLAR_ID, "Our street"), Answer::Done);
    assert_eq!(add(SOLAR_ID, "#colby"), Answer::Done);
    assert_eq!(names(HELTEC), ["LongFast", "Family", "Our street"]);
    assert_eq!(names(SOLAR_ID), ["Public", "Family", "Our street", "#colby"]);
    let channels = bench.channels(SOLAR_ID);
    let open: Vec<_> = channels.station.channels.iter().map(|c| c.open).collect();
    assert_eq!((open, channels.room), (vec![true, false, false, true], false));
    assert_eq!(add(SOLAR_ID, "One more"), no(No::Places));

    // The link from one radio brings another one in, but not one of the other
    // kind. Using it twice changes nothing.
    let links = bench.channels(HELTEC).links;
    assert_eq!(links[0], None, "everybody has the first one");
    let link = links[2].clone().unwrap().0;
    let street = bench.channels(HELTEC).station.channels[2].clone();
    assert_eq!(add(HELTEC, &link), Answer::Done);
    assert_eq!(names(HELTEC).len(), 3);
    for (radio, typed) in [(SOLAR_ID, link.as_str()), (HELTEC, "meshcore://channel/add?name=x&secret=00"), (HELTEC, "")]
    {
        let answer = add(radio, typed);
        assert!(matches!(answer, Answer::No { why: No::Channel | No::Places }), "{typed}: {answer:?}");
    }
    let remove =
        |radio: &str, chat: &str| bench.radios.answer(Ask::RemoveChannel { radio: radio.into(), chat: chat.into() });
    assert_eq!(remove(HELTEC, &on_channel("Family", &[7; 32])), Answer::Done);
    assert_eq!(names(HELTEC), ["LongFast", "Our street"]);
    assert_eq!(remove(HELTEC, &on_channel("Family", &[7; 32])), no(No::NoChat));
    assert_eq!(remove(HELTEC, &bench.channels(HELTEC).station.channels[0].chat), no(No::NoChat), "the radio needs it");
    assert_eq!(remove(HELTEC, &street.chat), Answer::Done);
    assert_eq!(add(HELTEC, &link), Answer::Done);
    let back = bench.channels(HELTEC).station.channels[1].clone();
    assert_eq!((back.chat, back.name.as_str()), (street.chat, "Our street"), "its messages belong to it again");
    assert_eq!(remove(SOLAR_ID, &channels.station.channels[1].chat), Answer::Done);
    assert_eq!(names(SOLAR_ID), ["Public", "Our street", "#colby"]);
    assert!(bench.channels(SOLAR_ID).room);
    assert!(channels.card.is_some_and(|c| c.starts_with("meshcore://contact/add?name=Robin")));
}

/// A radio is deaf while its memory is copied, because its own software
/// stands still then. How much it misses depends on the speed of the copy.
/// Whatever it did hear has to be here, once and in order.
#[test]
fn no_message_gets_lost_while_the_hub_does_something_else() {
    let bench = Bench::new();
    bench.heltec();
    bench.solar();
    bench.uses("1-1.1");
    bench.uses("1-1.2");
    let usual = [HELTEC, SOLAR_ID].map(|r| bench.channels(r).station.channels[0].chat.clone());
    // Asking who they are closes the lines each time, and so does a copy.
    for i in 0..40 {
        for at in ["1-1.1", "1-1.2"] {
            bench.usb.receive(at, 0, &format!("Message {i}"), 1_798_000_000 + i);
            if i % 8 == 3 {
                bench.radios.answer(Ask::Greet { radio: at.into() });
            }
        }
        if i == 20 {
            bench.ask(Ask::Save { radio: "1-1.1".into() });
        }
        bench.radios.look();
        std::thread::sleep(SECOND * (i % 5) / 3);
    }
    good(bench.end(false));
    for ((radio, chat), at) in [HELTEC, SOLAR_ID].into_iter().zip(&usual).zip(["1-1.1", "1-1.2"]) {
        // The last one arrives after the copy, so every radio hears it.
        bench.usb.receive(at, 0, "The end", 1_798_000_100);
        bench.wait("heard", || bench.texts(radio, chat).last().is_some_and(|t| t == "The end"));
        assert_eq!(bench.texts(radio, chat), bench.usb.told(at), "{radio}");
    }
    // Nobody copied anything from this one.
    let all: Vec<_> = (0..40).map(|i| format!("Message {i}")).chain(["The end".into()]).collect();
    assert_eq!(bench.usb.told("1-1.2"), all);
    let heltec = bench.usb.told("1-1.1");
    assert!(heltec.starts_with(&all[..20]), "nothing was missed before the copy: {heltec:?}");
}

#[test]
fn a_radio_stays_in_use_with_new_software() {
    let bench = Bench::new();
    bench.solar();
    bench.uses("1-1.2");
    let done = bench.write("1-1.2", "solar", "meshtastic-solar-node", "SWITCH TO MESHTASTIC", false, first("Raft"));
    assert_eq!(done, Answer::Done);
    bench.wait("busy", || bench.link(SOLAR_ID) == Link::Busy || bench.view().job.is_some_and(|j| j.end.is_some()));
    assert_eq!(good(bench.end(true)).0.firmware, Firmware::Meshtastic);
    let new = bench.known("1-1.2").id.unwrap();
    assert!(new.starts_with('m'));
    bench.wait("open", || bench.link(&new) == Link::Open);
    assert_eq!(bench.chats().stations.len(), 1, "the old number had no messages");
}

#[test]
fn a_radio_that_goes_away_comes_back() {
    let bench = Bench::new();
    bench.heltec();
    bench.uses("1-1.1");
    let family = on_channel("Family", &[7; 32]);
    // It starts again by itself, over a line that stays.
    bench.usb.happen("1-1.1", |_| vec![0x94, 0xC3, 0, 2, 0x40, 1]);
    bench.wait("lost", || bench.link(HELTEC) != Link::Open);
    bench.wait("back", || bench.link(HELTEC) == Link::Open);

    // It hangs. The hub notices that within a minute or two.
    let before = bench.usb.software("1-1.1");
    bench.usb.happen("1-1.1", |s| {
        *s = Software::Quiet;
        vec![]
    });
    bench.wait("silent", || bench.link(HELTEC) == Link::Silent);
    assert_eq!(bench.write_to(HELTEC, &family, "Anyone?"), Answer::Done);
    bench.wait("given up", || bench.end_of(HELTEC, &family).state == Sent::Lost(Why::Away));
    bench.usb.happen("1-1.1", |s| {
        *s = before;
        vec![]
    });
    bench.wait("back", || bench.link(HELTEC) == Link::Open);

    // And somebody pulls it out.
    bench.usb.unplug("1-1.1");
    bench.wait("gone", || bench.link(HELTEC) == Link::Gone);
    assert_eq!(bench.write_to(HELTEC, &family, "Hello"), no(No::Gone));
    assert_eq!(bench.radios.answer(Ask::Again { id: 1, care: Care::Plain }), no(No::Gone));
    assert_eq!(bench.texts(HELTEC, &family), ["Anyone?"]);
    assert_eq!(bench.chats().stations[0].name, "Robin's house");
    assert_eq!(
        bench.radios.answer(Ask::Chat { radio: HELTEC.into(), chat: "k0".into(), before: None }),
        no(No::NoChat)
    );
    assert!(person_in(&family).is_none());
}

/// The hub's own screen, with a keyboard and without any phone.
struct Desk<'a> {
    bench: &'a Bench,
    line: Line,
    screen: Screen,
}

impl Desk<'_> {
    fn shown(&mut self, wide: u16, high: u16) -> String {
        self.screen.wonder(&self.line);
        let mut terminal = Terminal::new(TestBackend::new(wide, high)).unwrap();
        terminal.draw(|f| self.screen.draw(f, "December 23, 9:41 AM")).unwrap();
        let buffer = terminal.backend().buffer().clone();
        let row = |y| (0..wide).map(|x| buffer[(x, y)].symbol()).collect::<String>().trim_end().to_string();
        (0..high).map(row).collect::<Vec<_>>().join("\n")
    }

    /// M, the password, and Enter.
    fn open(&mut self) {
        self.key(KeyCode::Char('m'));
        self.write("the right one");
        self.key(KeyCode::Enter);
    }

    fn key(&mut self, key: KeyCode) {
        match self.screen.press(key) {
            // The dashboard has a test of its own for what is right.
            Some(Act::Unlock(typed)) if typed == "the right one" => {
                assert_eq!(self.bench.radios.answer(Ask::ScreenOpen), Answer::Done);
                self.screen.unlocked(None);
            }
            Some(Act::Unlock(_)) => self.screen.unlocked(Some("That password isn't right.".into())),
            Some(Act::Radio(ask)) => {
                assert!(ask.for_the_screen() || ask == Ask::ScreenLock, "{ask:?}");
                let answer = self.line.ask(ask.clone());
                self.screen.told(&ask, answer);
            }
            None => {}
            other => panic!("{other:?}"),
        }
        self.screen.wonder(&self.line);
    }

    fn write(&mut self, text: &str) {
        text.chars().for_each(|c| self.key(KeyCode::Char(c)));
    }

    /// Looks at the screen until something is on it.
    fn until(&mut self, text: &str) -> String {
        let end = Instant::now() + Duration::from_secs(60);
        loop {
            let seen = self.shown(100, 30);
            if seen.contains(text) {
                return seen;
            }
            assert!(Instant::now() < end, "never {text:?}:\n{seen}");
            self.bench.radios.look();
            std::thread::sleep(SECOND / 4);
        }
    }
}

#[test]
fn the_hub_needs_no_phone_for_messages() {
    let bench = Bench::new();
    let line = Line::Screen(Arc::clone(&bench.radios));
    let mut desk = Desk { bench: &bench, line, screen: Screen::new(vec![]) };
    assert!(!desk.shown(100, 30).contains("messages"), "no radio, no key for it");
    bench.heltec();
    bench.known("1-1.1");
    desk.screen.wonder(&desk.line);
    desk.open();
    let seen = desk.until("Robin's house");
    assert!(seen.contains("Press Enter to use this radio"), "{seen}");
    desk.key(KeyCode::Enter);
    let seen = desk.until("Family");
    assert!(seen.contains("Nobody has written here yet") && !seen.contains("Press Enter to use"), "{seen}");
    bench.wait("open", || bench.link(HELTEC) == Link::Open);

    // Something new comes in while the screen shows how the hub is doing.
    desk.key(KeyCode::Esc);
    bench.usb.receive("1-1.1", 1, "The bridge is closed \u{1f44d}\u{fe0f} \u{4e2d}", 1_798_000_000);
    desk.screen.update(None);
    bench.wait("heard", || bench.view().unread == 1);
    let status = crate::line::Line::Here(Arc::new(crate::line::Desk::new(
        Box::new(liferaft_core::net::Pretend::with_radios(1)),
        liferaft_core::control::Setup::without_updates(&bench.dir.path().join("device")),
    )))
    .status();
    desk.screen.update(status);
    desk.until("Radio messages: 1 new. Press M to read.");
    desk.open();
    let seen = desk.until("1 new");
    assert!(seen.contains("Family") && seen.contains("The bridge is closed [thumbs up] ?"), "{seen}");
    assert_eq!(bench.view().unread, 1, "a line in the list doesn't count as read");
    desk.key(KeyCode::Enter);
    let seen = desk.until("The bridge is closed [thumbs up] ?");
    assert!(seen.starts_with("Family, on Robin's house") && seen.contains("Alex next door"), "{seen}");
    assert_eq!(bench.view().unread, 0);

    // An answer. Every letter belongs to it, also the ones that are keys
    // elsewhere.
    desk.write("Go by Main Street, mgbrpx");
    desk.key(KeyCode::Backspace);
    let typed = desk.shown(100, 30);
    assert!(typed.contains("> Go by Main Street, mgbrp"), "{typed}");
    desk.key(KeyCode::Enter);
    let seen = desk.until("You  At least one other radio has it");
    assert!(seen.contains("          Go by Main Street, mgbrp") && seen.contains("\n> _"), "{seen}");
    desk.write(&"x".repeat(400));
    let full = desk.shown(100, 30);
    assert!(full.contains("room for 0 more") && full.contains("No more fits"), "{full}");
    (0..400).for_each(|_| desk.key(KeyCode::Backspace));

    // What doesn't fit is above, and what is older comes from the card.
    for n in 0..70 {
        bench.usb.receive("1-1.1", 1, &format!("Number {n}"), 1_798_000_100 + n);
    }
    bench.wait("heard all", || {
        bench.texts(HELTEC, &on_channel("Family", &[7; 32])).last().is_some_and(|t| t == "Number 69")
    });
    let seen = desk.until("Number 69");
    assert!(!seen.contains("Number 40"), "{seen}");
    for _ in 0..12 {
        desk.shown(100, 30);
        desk.key(KeyCode::PageUp);
    }
    let seen = desk.until("The bridge is closed");
    assert!(seen.contains("Older messages") && !seen.contains("Number 69"), "{seen}");
    desk.shown(100, 30);
    desk.key(KeyCode::End);
    desk.until("Number 69");
    for (wide, high) in [(1, 1), (12, 3), (30, 8), (80, 25), (240, 67)] {
        desk.shown(wide, high);
    }
    // Nobody is there any more.
    desk.screen.rest();
    let seen = desk.shown(100, 30);
    assert!(seen.contains("Radio messages: nothing new") && !seen.contains("Number"), "{seen}");
    // A wrong password is not held against the next person.
    desk.key(KeyCode::Char('m'));
    desk.write("wrong");
    desk.key(KeyCode::Enter);
    assert!(desk.shown(100, 30).contains("isn't right"));
    desk.screen.rest();
    assert!(!desk.shown(100, 30).contains("isn't right"));
    desk.key(KeyCode::Char('m'));
    for (wide, high) in [(1, 1), (12, 3), (30, 8), (80, 25)] {
        desk.shown(wide, high);
    }
}

/// Whoever stands in front of the hub sees numbers, and nobody's words, name
/// or place, whatever they press.
#[test]
fn the_hubs_screen_keeps_messages_to_itself() {
    let bench = Bench::new();
    let line = Line::Screen(Arc::clone(&bench.radios));
    let mut desk = Desk { bench: &bench, line, screen: Screen::new(vec![]) };
    bench.heltec();
    bench.known("1-1.1");
    bench.ask(Ask::Use { radio: HELTEC.into(), on: true });
    bench.wait("open", || bench.link(HELTEC) == Link::Open);
    bench.usb.receive("1-1.1", 1, "Key is under the pot, 44.61250,-32.34560", 1_798_000_000);
    bench.wait("heard", || bench.view().unread == 1);
    let family = on_channel("Family", &[7; 32]);
    let secrets = ["pot", "44.61", "Family", "Alex", "Robin", HELTEC];
    let clean = |seen: &str| secrets.iter().for_each(|s| assert!(!seen.contains(s), "{s} in {seen}"));

    // Not even the part that draws the screen gets to know it.
    let refused = [
        Ask::Chats,
        Ask::Chat { radio: HELTEC.into(), chat: family.clone(), before: None },
        Ask::Send { radio: HELTEC.into(), chat: family.clone(), text: "Hi".into(), care: Care::Plain },
        Ask::Group,
        Ask::ScreenOpen,
        Ask::ScreenStay,
        Ask::ScreenMessages { on: true },
    ];
    let all_refused = || refused.iter().for_each(|a| assert_eq!(desk_line(&bench).ask(a.clone()), no(No::NotYours)));
    all_refused();
    clean(&format!("{:?}", desk_line(&bench).ask(Ask::View)));

    desk.screen.wonder(&desk.line);
    clean(&desk.shown(100, 30));
    desk.key(KeyCode::Char('m'));
    desk.write("a wrong one");
    let seen = desk.shown(100, 30);
    assert!(seen.contains("Password: ***********_") && !seen.contains("wrong"), "{seen}");
    desk.key(KeyCode::Enter);
    let seen = desk.shown(100, 30);
    assert!(seen.contains("isn't right") && seen.contains("Password: _"), "{seen}");
    clean(&seen);
    all_refused();

    desk.write("the right one");
    desk.key(KeyCode::Enter);
    desk.until("Key is under the pot");
    desk.key(KeyCode::Enter);
    desk.until("Alex next door");
    // Closed from the dashboard, or by the time: the next look takes it away.
    bench.ask(Ask::ScreenLock);
    let seen = desk.shown(100, 30);
    clean(&seen);
    assert!(seen.contains("closed again"), "{seen}");
    all_refused();

    // Going back closes it for the next person, also in the radio part.
    desk.open();
    desk.until("Key is under the pot");
    desk.key(KeyCode::Esc);
    clean(&desk.shown(100, 30));
    all_refused();
    desk.key(KeyCode::Char('m'));
    clean(&desk.shown(100, 30));
    desk.key(KeyCode::Esc);

    // The owner can turn it off, and that also closes what is open.
    desk.open();
    desk.until("Key is under the pot");
    bench.ask(Ask::ScreenMessages { on: false });
    clean(&desk.shown(100, 30));
    all_refused();
    assert_eq!(bench.radios.answer(Ask::ScreenOpen), no(No::NotYours));
    assert!(!desk.shown(100, 30).contains("Press M"));
    desk.key(KeyCode::Char('m'));
    assert!(desk.shown(100, 30).contains("turned off radio messages"));
    bench.ask(Ask::ScreenMessages { on: true });
    all_refused();
}

fn desk_line(bench: &Bench) -> Line {
    Line::Screen(Arc::clone(&bench.radios))
}
