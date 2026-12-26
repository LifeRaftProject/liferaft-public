//! What the hub says over LoRa by itself, and to whom.

use super::messages::{HELTEC, SOLAR_ID, no};
use super::*;
use liferaft_core::answers::numbered;
use liferaft_core::chat::{on_channel, with_person};
use liferaft_core::content::Content;
use liferaft_core::health::Battery;
use liferaft_core::lang::Lang;
use liferaft_core::mode::Mode;
use liferaft_core::radios::{Asked, Whom};

const NOW: u32 = 1_798_000_000;

impl Bench {
    /// Alex writes to a radio of the hub, for this radio alone.
    pub(super) fn asks(&self, at: &str, text: &str, seconds: u32) {
        self.usb.happen(at, |s| match s {
            Software::Meshtastic(r) => r.receive_alone(text, NOW + seconds),
            Software::Companion(r) => r.receive_alone(text, NOW + seconds),
            _ => vec![],
        });
    }

    /// Everything that Alex has got from it.
    pub(super) fn got(&self, at: &str) -> Vec<String> {
        match self.usb.software(at) {
            Software::Meshtastic(r) => {
                r.told.into_iter().filter(|t| t.0 == liferaft_core::mesh::ALEX).map(|t| t.1).collect()
            }
            Software::Companion(r) => r.told.into_iter().filter(|t| t.0 == "Alex next door").map(|t| t.2).collect(),
            _ => vec![],
        }
    }

    /// What Alex has got after the first texts, once there are so many.
    pub(super) fn gets(&self, at: &str, before: usize, more: usize) -> Vec<String> {
        self.wait("there", || self.got(at).len() >= before + more);
        self.look_for(8);
        let mut got = self.got(at);
        assert_eq!(got.len(), before + more, "{got:#?}");
        got.split_off(before)
    }

    /// Long enough for whatever may still come.
    pub(super) fn look_for(&self, seconds: u32) {
        for _ in 0..seconds * 4 {
            self.radios.look();
            std::thread::sleep(SECOND / 4);
        }
    }

    fn asked(&self) -> Vec<Asked> {
        match self.radios.answer(Ask::Answering) {
            Answer::Answering { radios } => radios,
            other => panic!("{other:?}"),
        }
    }
}

pub(super) fn content() -> Content {
    crate::tests::town_texts(Some(&crate::tests::america())).unwrap()
}

fn texts(content: &Content, id: &str, lang: Lang) -> Vec<String> {
    numbered(content.answers.answers.iter().find(|a| a.id == id).unwrap().texts(lang).to_vec())
}

/// How a hub is that has nothing to complain about.
pub(super) fn well(bench: &Bench) -> Status {
    let line = crate::line::Line::Here(Arc::new(crate::line::Desk::new(
        Box::new(liferaft_core::net::Pretend::with_radios(1)),
        liferaft_core::control::Setup::without_updates(bench.dir.path()),
    )));
    let mut status = line.status().unwrap();
    (status.up, status.network.owner) = (5000, true);
    status.health.battery = Some(Battery { percent: 80, charging: true });
    status
}

#[test]
fn people_who_ask_get_an_answer() {
    let bench = Bench::new();
    let content = content();
    bench.heltec();
    bench.solar();
    let on = |radio: &str, on| bench.radios.answer(Ask::Answers { radio: radio.into(), on });
    assert_eq!(on(HELTEC, true), no(No::NotReady), "the owner uses it for messages first");
    bench.uses("1-1.1");
    bench.uses("1-1.2");
    let radios = [("1-1.1", HELTEC), ("1-1.2", SOLAR_ID)];
    // Nobody gets an answer before the owner has said so.
    for (at, _) in radios {
        bench.asks(at, "?water", 0);
    }
    bench.wait("heard", || bench.view().unread == 2);
    bench.look_for(10);
    assert!(radios.iter().all(|(at, _)| bench.got(at).is_empty()) && bench.asked().is_empty());

    for (at, radio) in radios {
        assert_eq!(on(radio, true), Answer::Done);
        // Three texts in the right order, each once the last one is there.
        bench.asks(at, "?Water", 1);
        assert_eq!(bench.gets(at, 0, 3), texts(&content, "water", Lang::En));
        // The word tells the language, and it stays with that one.
        bench.asks(at, "?agua", 2);
        assert_eq!(bench.gets(at, 3, 3), texts(&content, "water", Lang::Es));
        bench.asks(at, "?blorp", 3);
        assert_eq!(bench.gets(at, 6, 1), [content.answers.unknown.es.as_str()]);
        // How the hub is isn't for everybody.
        bench.asks(at, "?status", 4);
        assert_eq!(bench.gets(at, 7, 1), [content.answers.unknown.en.as_str()]);
        // This is for the owner to answer.
        bench.asks(at, "Is there water at the school?", 5);
        bench.look_for(8);
        assert_eq!(bench.got(at).len(), 8);
    }
    // Who asks on a channel gets nothing, and nobody on a channel hears it.
    for (at, _) in radios {
        bench.usb.receive(at, 0, "?food", NOW + 6);
    }
    bench.look_for(10);
    let Software::Meshtastic(heltec) = bench.usb.software("1-1.1") else { panic!() };
    let Software::Companion(solar) = bench.usb.software("1-1.2") else { panic!() };
    assert!(heltec.sent.is_empty() && solar.sent.is_empty());
    assert!(bench.got("1-1.1").len() == 8 && bench.got("1-1.2").len() == 8);
    // The owner sees what went out, and that nobody typed it.
    let page = bench.page(HELTEC, &with_person("00001234"));
    assert_eq!(page.messages.iter().filter(|m| m.auto).count(), 8);
    assert!(page.messages.iter().all(|m| m.auto == m.from.is_none()));

    // Guests learn which radios they can ask, as long as that is so.
    let names: Vec<_> = bench.asked().into_iter().map(|a| (a.firmware, a.card.is_some())).collect();
    assert_eq!(names, [(Firmware::Meshtastic, true), (Firmware::MeshCore, true)]);
    assert_eq!(on(HELTEC, false), Answer::Done);
    assert_eq!(bench.asked().len(), 1);
    bench.asks("1-1.1", "?food", 7);
    bench.look_for(10);
    assert_eq!(bench.got("1-1.1").len(), 8);
    bench.usb.unplug("1-1.2");
    bench.wait("gone", || bench.asked().is_empty());
}

#[test]
fn notices_go_to_whoever_asks_for_them() {
    let bench = Bench::new();
    bench.solar();
    bench.uses("1-1.2");
    bench.ask(Ask::Answers { radio: SOLAR_ID.into(), on: true });
    bench.asks("1-1.2", "?notices", 0);
    let content = content();
    assert_eq!(bench.gets("1-1.2", 0, 1), content.answers.notices.en);
    let at = |seconds: i64| jiff::Timestamp::from_second(i64::from(NOW) + seconds).unwrap();
    let both = |text: &str| liferaft_core::lang::Both { en: text.into(), es: format!("({text})") };
    let notice = liferaft_core::bulletin::Notice {
        id: "a".into(),
        message: both("Water at the school until six."),
        area: both("Willowbrook"),
        source: "Radio".into(),
        observed: at(-600),
        posted: at(-500),
        expires: at(3000),
        clock: liferaft_core::bulletin::Clock::Owner,
        urgent: false,
    };
    let board = liferaft_core::bulletin::Board { notices: vec![notice] };
    let posted = crate::guest::Posted { board, ..crate::guest::Posted::default() };
    let share = bench.dir.path().join("share");
    std::fs::create_dir_all(&share).unwrap();
    liferaft_core::keep::save_json(&share.join("notices.json"), &posted, false).unwrap();
    bench.asks("1-1.2", "?avisos", 1);
    let got = bench.gets("1-1.2", 1, 1).remove(0);
    assert!(got.contains("(Water at the school until six.)") && got.contains("Radio"), "{got}");
    assert!(!got.contains('\u{a0}'), "{got}");
}

#[test]
fn away_from_home_no_answer_names_its_numbers() {
    let bench = Bench::new();
    bench.heltec();
    bench.uses("1-1.1");
    assert_eq!(bench.radios.answer(Ask::Answers { radio: HELTEC.into(), on: true }), Answer::Done);
    let share = bench.dir.path().join("share");
    std::fs::create_dir_all(&share).unwrap();
    let posted = crate::guest::Posted { mode: Mode::Travel, ..crate::guest::Posted::default() };
    liferaft_core::keep::save_json(&share.join("notices.json"), &posted, false).unwrap();
    bench.asks("1-1.1", "?police", 0);
    let phones = bench.gets("1-1.1", 0, 2).join(" ");
    let poison = &content().contacts.contacts.iter().find(|c| c.id == "poison").unwrap().number.clone();
    assert!(phones.starts_with("1/2 ") && phones.contains("911") && phones.contains(poison), "{phones}");
    let voice = Voice::with(Texts::by(&share, crate::tests::town).unwrap(), &share);
    let site = voice.site();
    let (contacts, answers) = (&site.content.contacts.contacts, &site.content.answers);
    let near: Vec<_> = contacts.iter().filter(|c| c.local).map(|c| c.number.as_str()).collect();
    let names = |texts: &[String]| texts.iter().any(|t| near.iter().any(|n| t.contains(n)));
    let power = answers.answers.iter().find(|a| a.id == "power").unwrap();
    assert!(names(power.texts(Lang::Es)), "at home it says whom to call");
    let left = numbered(voice.texts(&site, power, Lang::Es));
    assert!(!names(&left) && left.iter().any(|t| t.contains("No abra el refrigerador.")), "{left:#?}");
    bench.asks("1-1.1", "?luz", 1);
    assert_eq!(bench.gets("1-1.1", 2, left.len()), left);
    // Every answer has something left to say.
    for a in &answers.answers {
        for lang in [Lang::En, Lang::Es] {
            let left = voice.texts(&site, a, lang);
            assert!(!names(&left) && left != [answers.unknown(Some(lang))], "{}: {left:?}", a.id);
        }
    }
}

#[test]
fn one_person_hears_when_something_is_wrong() {
    let mut bench = Bench::new();
    let content = content();
    bench.solar();
    bench.uses("1-1.2");
    let alex = with_person("090909090909");
    let whom = |chat: &str| Some(Whom { chat: chat.into(), lang: Lang::Es, battery: true });
    let warn = |bench: &Bench, whom| bench.radios.answer(Ask::Warn { radio: SOLAR_ID.into(), whom });
    let public = bench.channels(SOLAR_ID).station.channels[0].chat.clone();
    for chat in [public, on_channel("Nowhere", &[1; 16]), with_person("123456123456"), String::new()] {
        assert_eq!(warn(&bench, whom(&chat)), no(No::NoChat), "{chat}");
    }
    let mut status = well(&bench);
    *bench.hub.lock().unwrap() = Some(status.clone());
    assert_eq!(warn(&bench, whom(&alex)), Answer::Done);
    assert_eq!(bench.gets("1-1.2", 0, 1), [content.answers.say("hello", Lang::Es, "")]);
    let station = |bench: &Bench| bench.chats().stations.remove(0);
    assert_eq!(station(&bench).warns.map(|w| (w.name, w.whom.chat)), Some(("Alex next door".into(), alex.clone())));
    // Saving the same once more says nothing new.
    assert_eq!(warn(&bench, whom(&alex)), Answer::Done);

    // They may ask how it is, even if nobody else gets an answer.
    bench.asks("1-1.2", "?status", 1);
    let got = bench.gets("1-1.2", 1, 1).remove(0);
    assert!(got.starts_with("Life Raft") && got.contains("Battery 80%, charging. Nothing is wrong."), "{got}");
    bench.asks("1-1.2", "?water", 2);

    status.health.battery = Some(Battery { percent: 25, charging: false });
    *bench.hub.lock().unwrap() = Some(status.clone());
    assert_eq!(bench.gets("1-1.2", 2, 1), ["Life Raft: Su batería está baja, 25 %."]);

    // They know now, also after another start of the radio part.
    bench.restart();
    bench.wait("open again", || bench.link(SOLAR_ID) == Link::Open);
    bench.look_for(250);
    assert_eq!(bench.got("1-1.2").len(), 3);
    // Nobody any more.
    assert_eq!(warn(&bench, None), Answer::Done);
    assert_eq!(station(&bench).warns, None);
    bench.asks("1-1.2", "?status", 3);
    bench.look_for(10);
    assert_eq!(bench.got("1-1.2").len(), 3);
}

#[test]
fn a_radio_goes_on_answering_with_new_software() {
    let bench = Bench::new();
    bench.heltec();
    bench.uses("1-1.1");
    bench.ask(Ask::Answers { radio: HELTEC.into(), on: true });
    *bench.hub.lock().unwrap() = Some(well(&bench));
    let whom = Whom { chat: with_person("00001234"), lang: Lang::En, battery: false };
    bench.ask(Ask::Warn { radio: HELTEC.into(), whom: Some(whom) });
    bench.gets("1-1.1", 0, 1);
    let image = "meshcore-heltec-v4-companion-usb";
    bench.inspect("1-1.1");
    let answer = bench.write("1-1.1", "heltec-v4", image, "SWITCH TO MESHCORE", false, first("Raft"));
    assert_eq!(answer, Answer::Done);
    good(bench.end(true));
    bench.wait("open", || bench.chats().stations.iter().any(|s| s.link == Link::Open));
    let station = bench.chats().stations.into_iter().find(|s| s.link == Link::Open).unwrap();
    // The person has another number there, so somebody has to choose them again.
    assert!(station.firmware == Firmware::MeshCore && station.answers && station.warns.is_none());
}
