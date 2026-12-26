//! Whether everybody is OK, asked over pretend radios.

use super::air::content;
use super::messages::{HELTEC, SOLAR_ID, no};
use super::*;
use liferaft_core::chat::{State as Sent, with_person};
use liferaft_core::content::Content;
use liferaft_core::lang::Lang;
use liferaft_core::radios::{Group, InGroup, Whom};
use liferaft_core::roll::{Key, Stands};

impl Bench {
    fn group(&self) -> Group {
        match self.radios.answer(Ask::Group) {
            Answer::Group(group) => *group,
            other => panic!("{other:?}"),
        }
    }

    fn one(&self, key: &Key) -> InGroup {
        self.group().people.into_iter().find(|p| p.member.key() == *key).expect("in the group")
    }

    fn joins(&self, key: &Key, lang: Lang) -> Answer {
        self.radios.answer(Ask::Join { radio: key.0.clone(), chat: key.1.clone(), lang })
    }

    /// Waits until somebody in the group is known to be like that.
    fn stands(&self, key: &Key, stands: Stands) -> InGroup {
        self.wait("known", || self.one(key).member.stands() == stands);
        self.one(key)
    }
}

fn say(content: &Content, name: &str, lang: Lang) -> String {
    let text = content.answers.say(name, lang, "");
    assert!(!text.is_empty(), "{name}");
    text
}

fn alex() -> Key {
    (SOLAR_ID.into(), with_person("090909090909"))
}

/// They never answer.
fn sam() -> Key {
    (SOLAR_ID.into(), with_person("0b0b0b0b0b0b"))
}

#[test]
fn everybody_in_the_group_is_asked() {
    let mut bench = Bench::new();
    let content = content();
    let say = |name| say(&content, name, Lang::Es);
    bench.solar();
    bench.known("1-1.2");
    let all = || bench.radios.answer(Ask::AskGroup { only: None });
    assert_eq!(bench.joins(&alex(), Lang::Es), no(No::NotReady), "the owner uses the radio for messages first");
    bench.uses("1-1.2");
    assert_eq!(all(), no(No::NoChat), "nobody is in it");
    assert_eq!(bench.joins(&(SOLAR_ID.into(), "k00".into()), Lang::Es), no(No::NoChat));
    let names = |group: &Group| group.others.iter().map(|(_, p)| p.name.clone()).collect::<Vec<_>>();
    assert!(names(&bench.group()).contains(&"Alex next door".to_string()));

    // Whoever comes into the group gets to know what it is for, once.
    for _ in 0..2 {
        assert_eq!(bench.joins(&alex(), Lang::Es), Answer::Done);
    }
    assert_eq!(bench.gets("1-1.2", 0, 1), [say("group")]);
    assert_eq!(bench.joins(&sam(), Lang::En), Answer::Done);
    assert!(!names(&bench.group()).contains(&"Alex next door".to_string()));
    assert_eq!(bench.one(&alex()).member.stands(), Stands::Unasked);

    assert_eq!(all(), Answer::Done);
    assert_eq!(all(), Answer::Done, "the second tap changes nothing");
    assert_eq!(bench.gets("1-1.2", 1, 1), [say("ask")]);
    let one = bench.stands(&alex(), Stands::Silent);
    assert!(!one.going && one.next.is_some_and(|s| (1500..=1800).contains(&s)), "{one:?}");
    bench.wait("missed", || bench.one(&sam()).member.asked.is_some_and(|a| a.missed == 1));
    let one = bench.one(&sam());
    assert!(one.member.stands() == Stands::Unreached && one.next.is_some_and(|s| s <= 300), "{one:?}");

    bench.asks("1-1.2", "1 todo bien", 5);
    assert_eq!(bench.gets("1-1.2", 2, 1), [say("noted-ok")]);
    let one = bench.stands(&alex(), Stands::Well);
    assert_eq!((one.member.said[0].text.as_str(), one.next), ("1 todo bien", None));
    bench.asks("1-1.2", "2 agua en el sótano", 6);
    assert_eq!(bench.gets("1-1.2", 3, 1), [say("noted-help")]);
    assert_eq!((bench.view().group.help, bench.view().group.on), (1, true));
    let order: Vec<_> = bench.group().people.into_iter().map(|p| p.member.name).collect();
    assert_eq!(order, ["Alex next door", "Sam in Colby"], "who needs help comes first");
    // How the others are is for the group. The rest is for whoever may ask.
    bench.asks("1-1.2", "?quién", 7);
    let got = bench.gets("1-1.2", 4, 1).remove(0);
    let expected = "Life Raft: Necesitan ayuda: Alex next door (hace 1 min). Sin noticias: Sam in Colby.";
    assert_eq!(got, expected);
    bench.asks("1-1.2", "?agua", 8);
    bench.look_for(8);
    assert_eq!(bench.got("1-1.2").len(), 5);

    // All of it is still there after a restart.
    bench.restart();
    bench.wait("open again", || bench.link(SOLAR_ID) == Link::Open);
    assert_eq!((bench.view().group.help, bench.view().group.people), (1, 2));
    bench.wait("asked again", || bench.one(&sam()).member.asked.is_some_and(|a| a.missed >= 2));

    // The owner has been there.
    let ask = |ask| assert_eq!(bench.radios.answer(ask), Answer::Done);
    let (radio, chat) = alex();
    ask(Ask::Safe { radio, chat });
    assert!(bench.one(&alex()).member.marked && bench.view().group.well == 1);
    ask(Ask::StopAsking);
    assert!(!bench.view().group.on && bench.one(&sam()).next.is_none());
    let (radio, chat) = sam();
    ask(Ask::Leave { radio, chat });
    assert_eq!(bench.group().people.len(), 1);
    // Only one of them, and nothing that the radio doesn't have yet goes out
    // once nobody asks any more.
    ask(Ask::AskGroup { only: Some(alex()) });
    assert_eq!(bench.gets("1-1.2", 5, 1), [say("ask")]);
    bench.usb.unplug("1-1.2");
    bench.wait("gone", || bench.link(SOLAR_ID) == Link::Gone);
    assert_eq!(bench.radios.answer(Ask::AskGroup { only: Some(sam()) }), no(No::NoChat));
    ask(Ask::StopAsking);
    assert!(bench.page(SOLAR_ID, &alex().1).messages.iter().all(|m| m.state != Sent::Waiting));
}

#[test]
fn help_for_somebody_in_the_group_can_come_from_afar() {
    let bench = Bench::new();
    let content = content();
    bench.heltec();
    bench.solar();
    bench.uses("1-1.1");
    bench.uses("1-1.2");
    // Whoever is told belongs to one radio, and the group to the other.
    let whom = Whom { chat: with_person("00001234"), lang: Lang::En, battery: false };
    assert_eq!(bench.radios.answer(Ask::Warn { radio: HELTEC.into(), whom: Some(whom) }), Answer::Done);
    bench.gets("1-1.1", 0, 1);
    assert_eq!(bench.joins(&alex(), Lang::En), Answer::Done);
    bench.gets("1-1.2", 0, 1);
    // Nobody has asked, and still a call for help counts.
    bench.asks("1-1.2", "Can you help me with the sofa?", 1);
    bench.look_for(6);
    assert_eq!(bench.one(&alex()).member.stands(), Stands::Unasked);
    bench.asks("1-1.2", "?sos the cellar is full", 2);
    assert_eq!(bench.gets("1-1.2", 1, 1), [say(&content, "noted-help", Lang::En)]);
    let news = ["Life Raft: Alex next door needs help. They wrote: ?sos the cellar is full"];
    assert_eq!(bench.gets("1-1.1", 1, 1), news);
    // The same once more isn't news, and the end of it is.
    bench.asks("1-1.2", "HELP", 3);
    bench.look_for(8);
    assert_eq!(bench.got("1-1.1").len(), 2);
    bench.asks("1-1.2", "?ok", 4);
    assert_eq!(bench.gets("1-1.1", 2, 1), ["Life Raft: Alex next door is OK now."]);
    assert_eq!(bench.got("1-1.2").pop(), Some(say(&content, "noted-ok", Lang::En)));

    // Who isn't in the group gets the list for the same words, if anybody
    // gets an answer.
    bench.asks("1-1.1", "?ok", 5);
    bench.ask(Ask::Answers { radio: HELTEC.into(), on: true });
    bench.look_for(8);
    bench.asks("1-1.1", "?sos", 6);
    let list = content.answers.list.texts(Lang::En).len();
    bench.wait("the list", || bench.got("1-1.1").len() >= 3 + list);
    assert!(bench.group().people.len() == 1 && bench.view().group.help == 0);
}
