//! Radios made of nothing, changed for real, and with everything going wrong
//! that can.

use super::hardware::Enter;
use super::pretend::{Fault, Pretend, Software};
use super::wired::Wired;
use super::*;
use crate::web::Texts;
use liferaft_core::chat::Traffic;
use liferaft_core::companion::{Pretend as Companion, PretendRepeater};
use liferaft_core::control::{Secret, Updates};
use liferaft_core::mesh::Pretend as Meshtastic;
use liferaft_core::radio::Hint;
use liferaft_core::radios::{End, Press, Silence, Trouble};
use liferaft_core::uf2;
use serde_json::{Value, json};
use std::sync::atomic::AtomicI64;

mod air;
mod group;
mod messages;
mod repeat;

const SECOND: Duration = Duration::from_millis(20);
/// When every test begins.
const START: i64 = 1_798_000_000;
const V4: (u16, u16, &str) = (0x303A, 0x1001, "Espressif USB JTAG/serial debug unit");
const SOLAR: (u16, u16, &str) = (0x2886, 0x8059, "Seeed Solar Node");
const PICO: (u16, u16, &str) = (0x2E8A, 0x000A, "Raspberry Pi Pico");

/// Radio software that is small and different for each board.
pub fn library(folder: &Path) -> Library {
    std::fs::create_dir_all(folder.join("files")).unwrap();
    let file = |bytes: &[u8]| {
        let sha256 = liferaft_core::hex(&Sha256::digest(bytes));
        let name = format!("files/{}.bin", &sha256[..20]);
        std::fs::write(folder.join(&name), bytes).unwrap();
        (name, sha256, bytes.len())
    };
    let part = |at: u32, bytes: &[u8]| {
        let (file, sha256, size) = file(bytes);
        json!({ "at": at, "file": file, "bytes": size, "sha256": sha256 })
    };
    let program = |name: &str, bytes: usize| -> Vec<u8> {
        name.bytes().cycle().enumerate().map(|(i, b)| b ^ (i / name.len()) as u8).take(bytes).collect()
    };
    let boards = [
        ("heltec-v4", "Heltec V4", "esp32s3", Some(2)),
        ("heltec-v4-r8", "Heltec V4-R8", "esp32s3", Some(8)),
        ("solar", "Solar Node", "nrf52840", None),
        ("pico", "Pico", "rp2040", None),
    ];
    let mut images: Vec<Value> = vec![];
    for (board, _, chip, _) in boards {
        for (firmware, role, age, env) in [
            ("meshtastic", "node", "", board.to_string()),
            ("meshtastic", "node", "-old", board.to_string()),
            ("meshcore", "companion-usb", "", format!("{board}_core")),
            ("meshcore", "companion-usb", "-old", format!("{board}_core")),
            ("meshcore", "companion-bluetooth", "", format!("{board}_core")),
            ("meshcore", "repeater", "", format!("{board}_core")),
        ] {
            let key = format!("{firmware}-{board}-{role}{age}");
            let version = if age.is_empty() { "9.9" } else { "1.0" };
            let mut image = json!({
                "key": key, "board": board, "firmware": firmware, "version": version, "role": role, "env": env,
                "supported": true, "chip": chip,
            });
            match chip {
                "esp32s3" => {
                    image["flash"] = json!(2 << 20);
                    image["parts"] = json!([part(0, &program("start", 9000)), part(0x10000, &program(&key, 300_001))]);
                }
                "nrf52840" => {
                    image["soft_device"] = json!("7.3.0");
                    image["parts"] = json!([part(0x27000, &uf2::make(0xADA5_2840, 0x27000, &program(&key, 90_000)))]);
                }
                _ => {
                    image["parts"] =
                        json!([part(0x1000_0000, &uf2::make(0xE48B_FF56, 0x1000_0000, &program(&key, 90_000)))]);
                }
            }
            images.push(image);
        }
    }
    let erase = part(0x27000, &uf2::make(0xADA5_2840, 0x27000, &program("clear", 5000)));
    let boards: serde_json::Map<String, Value> = boards
        .into_iter()
        .map(|(key, name, chip, psram)| (key.into(), json!({ "name": name, "chip": chip, "psram": psram })))
        .collect();
    let erase = json!([{ "chip": "nrf52840", "soft_device": "7.3.0", "parts": [erase] }]);
    let index = json!({ "what": "Life Raft firmware 1", "boards": boards, "images": images, "erase": erase });
    std::fs::write(folder.join("index.json"), index.to_string()).unwrap();
    Library::open(folder).unwrap()
}

struct Bench {
    dir: tempfile::TempDir,
    usb: Pretend,
    /// Whether the radios are at real serial lines.
    wired: bool,
    radios: Arc<Radios>,
    hub: Arc<Mutex<Option<Status>>>,
    /// What the hub takes for the time.
    clock: Arc<AtomicI64>,
}

impl Bench {
    fn new() -> Bench {
        Bench::with(false)
    }

    fn with(wired: bool) -> Bench {
        let dir = tempfile::tempdir().unwrap();
        // What goes over a real line takes its time.
        let second = if wired { SECOND * 8 } else { SECOND };
        let usb = Pretend::new(library(&dir.path().join("firmware")), second);
        let (hub, clock) = (Arc::default(), Arc::new(AtomicI64::new(START)));
        let radios = Bench::open(&dir, &usb, wired, &hub, &clock);
        Bench { dir, usb, wired, radios, hub, clock }
    }

    fn open(
        dir: &tempfile::TempDir,
        usb: &Pretend,
        wired: bool,
        hub: &Arc<Mutex<Option<Status>>>,
        clock: &Arc<AtomicI64>,
    ) -> Arc<Radios> {
        let library = Library::open(&dir.path().join("firmware")).unwrap();
        let hub = Arc::clone(hub);
        let ask = Box::new(move |_| hub.lock().unwrap().clone());
        let folder = dir.path().join("radio");
        let share = dir.path().join("share");
        std::fs::create_dir_all(&share).unwrap();
        let home = crate::tests::america();
        liferaft_core::keep::save_json(&share.join(crate::web::LOCALE), &home, false).unwrap();
        let voice = Voice::with(Texts::by(&share, crate::tests::town).unwrap(), &share);
        let hardware: Box<dyn Hardware> =
            if wired { Box::new(Wired::new(usb.clone(), dir.path())) } else { Box::new(usb.clone()) };
        let clock = Arc::clone(clock);
        let now = move || clock.load(Ordering::SeqCst);
        Arc::new(Radios::open(hardware, Some(library), &folder, ask, voice, now).unwrap())
    }

    /// The power is cut, and comes back.
    fn restart(&mut self) {
        // What is on the card at that moment.
        let files = ["messages", "notes.json"].map(|name| self.dir.path().join("radio").join(name));
        let kept = files.clone().map(|file| std::fs::read(file).ok());
        // The lines of the old hub have to end, or two of them share a radio.
        self.radios.lock().radios.clear();
        let end = Instant::now() + Duration::from_secs(30);
        while Arc::strong_count(&self.radios) > 1 {
            assert!(Instant::now() < end, "the old lines go on");
            std::thread::sleep(SECOND / 4);
        }
        for (file, kept) in files.iter().zip(kept) {
            kept.into_iter().for_each(|kept| std::fs::write(file, kept).unwrap());
        }
        self.radios = Bench::open(&self.dir, &self.usb, self.wired, &self.hub, &self.clock);
    }

    fn library(&self) -> &Library {
        self.radios.library().unwrap()
    }

    /// A Heltec V4 that has been in use with Meshtastic.
    fn heltec(&self) {
        let software = Software::Meshtastic(Meshtastic::used("heltec-v4", "1.0", 0x4300_1234));
        self.usb.plug("1-1.1", V4, self.library(), "meshtastic-heltec-v4-node-old", software);
    }

    /// A solar node that has been in use with MeshCore.
    fn solar(&self) {
        let software = Software::Companion(Companion::used("solar_core", "v1.0", 5));
        self.usb.plug("1-1.2", SOLAR, self.library(), "meshcore-solar-companion-usb-old", software);
    }

    fn view(&self) -> View {
        match self.radios.answer(Ask::View) {
            Answer::View(view) => *view,
            other => panic!("{other:?}"),
        }
    }

    /// Looks at the sockets until something is true.
    fn until(&self, what: &str, test: impl Fn(&View) -> bool) -> View {
        let end = Instant::now() + Duration::from_secs(60);
        loop {
            self.radios.look();
            let view = self.view();
            if test(&view) {
                return view;
            }
            assert!(Instant::now() < end, "never {what}: {view:#?}");
            std::thread::sleep(SECOND / 4);
        }
    }

    fn known(&self, at: &str) -> Seen {
        let settled = |r: &Seen| matches!(r.state, State::Known | State::Quiet | State::Drive);
        let view = self.until("known", |v| v.radios.iter().any(|r| r.at == at && settled(r)));
        view.radios.into_iter().find(|r| r.at == at).unwrap()
    }

    /// Waits for the end of the work, and presses the buttons it asks for.
    fn end(&self, hands: bool) -> End {
        let second = self.usb.second();
        let pressed = std::cell::Cell::new(None::<Instant>);
        let view = self.until("over", |v| {
            let Some(job) = &v.job else { return false };
            if let (Step::Press(press), None, true) = (job.step, &job.end, hands)
                && pressed.get().is_none_or(|at| at.elapsed() > second * 8)
            {
                self.usb.press(&job.radio, press);
                pressed.set(Some(Instant::now()));
            }
            job.end.is_some()
        });
        assert_eq!(self.radios.answer(Ask::Noted), Answer::Done);
        view.job.unwrap().end.unwrap()
    }

    fn ask(&self, ask: Ask) {
        assert_eq!(self.radios.answer(ask.clone()), Answer::Done, "{ask:?}");
    }

    fn write(&self, at: &str, board: &str, image: &str, typed: &str, lose: bool, then: Then) -> Answer {
        let (radio, board) = (at.to_string(), board.to_string());
        self.radios.answer(Ask::Write { radio, board, image: image.into(), typed: typed.into(), lose, then })
    }

    fn inspect(&self, at: &str) -> Found {
        self.known(at);
        self.ask(Ask::Inspect { radio: at.into() });
        assert!(matches!(self.end(false), End::Good { .. }));
        self.known(at).found.unwrap()
    }
}

fn first(name: &str) -> Then {
    Then::First(First { name: name.into(), short: "RAFT".into(), password: Some(Secret("a long one".into())) })
}

fn good(end: End) -> (Running, Option<bool>, String) {
    match end {
        End::Good { running, settings, copy } => (running.expect("it answers"), settings, copy.expect("a copy")),
        other => panic!("{other:?}"),
    }
}

#[test]
fn radios_introduce_themselves_and_gadgets_are_left_alone() {
    let bench = Bench::new();
    bench.heltec();
    bench.solar();
    let repeater = Software::Repeater(PretendRepeater::fresh("Pico", "v1.19.0", 9));
    bench.usb.plug("1-1.3", PICO, bench.library(), "meshcore-pico-repeater", repeater);
    bench.usb.plug_gadget("1-1.4", (0x0922, 0x8003, "Kitchen scale"));
    let heltec = bench.known("1-1.1");
    assert_eq!((heltec.name.as_deref(), heltec.region), (Some("Robin's house"), Some(true)));
    assert_eq!((heltec.board.as_deref(), heltec.channels.len()), (Some("Heltec V4"), 2));
    // The chip of an ESP32 is only certain after a look at it.
    assert_eq!(heltec.found, None);
    let solar = bench.known("1-1.2");
    assert_eq!(solar.running.unwrap().firmware, Firmware::MeshCore);
    assert_eq!(bench.known("1-1.3").name.as_deref(), Some("Repeater"));
    for _ in 0..20 {
        bench.radios.look();
        std::thread::sleep(SECOND / 4);
    }
    let gadget = |v: &View| v.radios.iter().find(|r| r.at == "1-1.4").unwrap().state;
    assert_eq!(gadget(&bench.view()), State::Unasked);
    bench.ask(Ask::Greet { radio: "1-1.4".into() });
    assert_eq!(bench.known("1-1.4").state, State::Quiet);
    bench.usb.unplug("1-1.1");
    bench.until("gone", |v| v.radios.len() == 3);
}

/// What the hub tells about a radio that doesn't answer is what it has seen, and
/// nothing that it only supposes.
#[test]
fn a_radio_that_does_not_answer_says_how() {
    let bench = Bench::new();
    let cases = [
        (Fault::Says("ESP-ROM:esp32s3-20210327\r\nwaiting for download\r\n"), Silence::Loader),
        (Fault::Says("invalid header: 0xffffffff\r\n"), Silence::Crash),
        (Fault::Says("Weather station, 21.5 C, 40 %\r\n"), Silence::Babble),
        (Fault::Says(""), Silence::Mute),
        (Fault::Denied, Silence::Denied),
        (Fault::Taken, Silence::Taken),
    ];
    for (n, (fault, silence)) in cases.into_iter().enumerate() {
        let at = format!("1-1.{}", n + 1);
        let software = Software::Meshtastic(Meshtastic::used("heltec-v4", "1.0", 0x4300_1234));
        bench.usb.plug(&at, V4, bench.library(), "meshtastic-heltec-v4-node-old", software);
        bench.usb.fail(&at, fault);
        let seen = bench.known(&at);
        assert_eq!((seen.state, seen.signs.silence), (State::Quiet, Some(silence)), "{fault:?}");
        assert_eq!((seen.signs.answered, seen.name, seen.id), (None, None, None), "{fault:?}");
        // Once the line opens again, nobody has to unplug anything.
        if matches!(fault, Fault::Denied | Fault::Taken) {
            bench.usb.lock_free(&at);
            let seen = bench.until("open", |v| v.radios.iter().any(|r| r.state == State::Known));
            assert!(seen.radios.iter().all(|r| (r.state == State::Known) == r.signs.silence.is_none()));
        }
        bench.usb.unplug(&at);
        bench.until("gone", |v| v.radios.is_empty());
    }
}

#[test]
fn a_radio_that_answers_shows_how_well_it_works() {
    let bench = Bench::new();
    bench.heltec();
    bench.solar();
    let repeater = Software::Repeater(PretendRepeater::fresh("Pico", "v1.19.0", 9));
    bench.usb.plug("1-1.3", PICO, bench.library(), "meshcore-pico-repeater", repeater);
    let [heltec, solar, repeater] = ["1-1.1", "1-1.2", "1-1.3"].map(|at| bench.known(at).signs);
    for signs in [&heltec, &solar, &repeater] {
        assert_eq!((signs.silence, signs.whole, signs.answered), (None, true, Some(1_798_000_000)), "{signs:?}");
        assert_eq!((signs.texts, signs.near), (Traffic::default(), 0), "{signs:?}");
    }
    // Only Meshtastic has a switch for sending.
    assert_eq!((heltec.sends, solar.sends, repeater.sends), (Some(true), None, None));
    assert_eq!(heltec.speed.as_deref(), Some("LongFast"));
    assert!(solar.speed.unwrap().ends_with(" MHz") && repeater.speed.unwrap().ends_with(" MHz"));
}

#[test]
fn a_radio_with_a_loader_goes_there_and_back() {
    let bench = Bench::new();
    bench.heltec();
    bench.known("1-1.1");
    let (radio, board) = ("1-1.1".to_string(), "heltec-v4".to_string());
    // Before anybody has looked at the chip, there is nothing to write.
    let image = "meshcore-heltec-v4-companion-usb";
    let early = bench.write(&radio, &board, image, "SWITCH TO MESHCORE", false, first("Raft"));
    assert_eq!(early, Answer::No { why: Stop::LookFirst.into() });

    let found = bench.inspect(&radio);
    assert_eq!((found.flash, found.psram), (Some(2 << 20), Some(2)));
    let Answer::Boards { boards } = bench.radios.answer(Ask::Boards { radio: radio.clone() }) else { panic!() };
    assert_eq!(boards.iter().map(|b| (b.key.as_str(), b.hint)).collect::<Vec<_>>(), [("heltec-v4", Hint::Sure)]);
    let images = Ask::Images { radio: radio.clone(), board: board.clone() };
    let Answer::Images { images } = bench.radios.answer(images) else { panic!() };
    assert_eq!(images.len(), 6);
    let ask = Ask::Plan { radio: radio.clone(), board: board.clone(), image: image.into() };
    let Answer::Plan(plan) = bench.radios.answer(ask) else { panic!() };
    assert_eq!((plan.phrase.as_str(), plan.keeps, plan.clears), ("SWITCH TO MESHCORE", false, true));

    let old = bench.usb.memory(&radio);
    let wrong = bench.write(&radio, &board, image, "switch", false, first("Raft"));
    assert_eq!(wrong, Answer::No { why: Stop::NotConfirmed.into() });
    assert_eq!(bench.write(&radio, &board, image, &plan.phrase, false, first("Raft at home")), Answer::Done);
    let (running, settings, copy) = good(bench.end(false));
    assert_eq!((running.firmware, settings), (Firmware::MeshCore, Some(true)));
    let now = bench.known(&radio);
    assert_eq!((now.name.as_deref(), now.region), (Some("Raft at home"), Some(true)));
    assert!(bench.view().unfinished.is_empty());

    // Back to exactly what it was, settings and all.
    let ask = Ask::PlanBack { radio: radio.clone(), copy: copy.clone() };
    let Answer::Plan(plan) = bench.radios.answer(ask) else { panic!() };
    bench.ask(Ask::Back { radio: radio.clone(), copy, typed: plan.phrase, lose: false });
    let (running, settings, _) = good(bench.end(false));
    assert_eq!((running.firmware, settings), (Firmware::Meshtastic, Some(true)));
    assert!(bench.usb.memory(&radio) == old, "every byte is as before");
    assert_eq!(bench.known(&radio).name.as_deref(), Some("Robin's house"));
    assert_eq!(bench.view().copies.len(), 2, "the MeshCore in between was saved too");
}

/// The same with the real words for the loader of the chip, sent over real
/// serial lines.
#[test]
fn a_heltec_goes_there_and_back_over_a_real_line() {
    let bench = Bench::with(true);
    bench.heltec();
    let radio = "1-1.1".to_string();
    assert_eq!(bench.known(&radio).name.as_deref(), Some("Robin's house"));
    bench.ask(Ask::Inspect { radio: radio.clone() });
    assert!(matches!(bench.end(true), End::Good { .. }));
    let found = bench.known(&radio).found.unwrap();
    assert_eq!((found.chip, found.flash, found.psram), (Chip::Esp32s3, Some(2 << 20), Some(2)));

    let old = bench.usb.memory(&radio);
    let image = "meshcore-heltec-v4-companion-usb";
    let typed = "SWITCH TO MESHCORE";
    // Something goes wrong in the middle, and it is done again.
    bench.usb.fail(&radio, Fault::WriteStops(200_000));
    assert_eq!(bench.write(&radio, "heltec-v4", image, typed, false, first("Raft at home")), Answer::Done);
    let (running, settings, copy) = good(bench.end(true));
    assert_eq!((running.firmware, settings), (Firmware::MeshCore, Some(true)));
    assert_eq!(bench.known(&radio).name.as_deref(), Some("Raft at home"));

    bench.ask(Ask::Back { radio: radio.clone(), copy, typed: "PUT IT BACK".into(), lose: false });
    let (running, settings, _) = good(bench.end(true));
    assert_eq!((running.firmware, settings), (Firmware::Meshtastic, Some(true)));
    assert!(bench.usb.memory(&radio) == old, "every byte is as before");
}

#[test]
fn a_locked_chip_is_left_alone_over_a_real_line() {
    let bench = Bench::with(true);
    bench.heltec();
    bench.known("1-1.1");
    let old = bench.usb.memory("1-1.1");
    bench.usb.fail("1-1.1", Fault::Locked);
    bench.ask(Ask::Inspect { radio: "1-1.1".into() });
    let End::Failed { why, changed: false, .. } = bench.end(true) else { panic!() };
    assert_eq!(why, Trouble::Locked);
    assert!(bench.usb.memory("1-1.1") == old);
}

/// Behind a serial chip, the speed matters. If a chip gets lost at one that
/// its line can't carry, the next try is slower.
#[test]
fn a_bad_line_is_used_more_slowly() {
    let bench = Bench::new();
    let bridge = (0x10C4, 0xEA60, "CP2102 USB to UART Bridge Controller");
    let image = "meshcore-heltec-v4-companion-usb";
    bench.usb.plug("1-1.1", bridge, bench.library(), image, Software::Quiet);
    let wired = Wired::new(bench.usb.clone(), bench.dir.path());
    let hold = || {
        bench.usb.press("1-1.1", Press::HoldBoot);
        std::thread::sleep(SECOND * 2);
        wired.loader(&wired.plugged()[0], Enter::Already)
    };
    for (fastest, tries, speed) in [(u32::MAX, 1, 921_600), (500_000, 2, 460_800)] {
        wired.fastest.store(fastest, Ordering::Relaxed);
        for _ in 1..tries {
            assert!(hold().is_err());
        }
        let mut loader = hold().unwrap_or_else(|e| panic!("{fastest}: {e:?}"));
        assert_eq!(bench.usb.speed("1-1.1"), Some(speed));
        let memory = bench.usb.memory("1-1.1");
        assert!(loader.read(0, 0x4_0000).unwrap() == memory[..0x4_0000], "{fastest}");
        assert_eq!(loader.look().unwrap().flash, 2 << 20);
    }
}

#[test]
fn a_radio_with_a_drive_goes_there_and_back() {
    let bench = Bench::new();
    bench.solar();
    let solar = bench.known("1-1.2");
    let radio = solar.at.clone();
    // Its maker uses several chips, so all boards are possible. The name
    // that the software gives is a hint.
    let Answer::Boards { boards } = bench.radios.answer(Ask::Boards { radio: radio.clone() }) else { panic!() };
    assert_eq!((boards[0].key.as_str(), boards[0].hint, boards.len()), ("solar", Hint::Likely, 4));
    let old = bench.usb.software(&radio);

    let answer = bench.write(&radio, "solar", "meshtastic-solar-node", "SWITCH TO MESHTASTIC", false, first("Raft"));
    assert_eq!(answer, Answer::Done);
    let (running, settings, copy) = good(bench.end(true));
    assert_eq!((running.firmware, settings), (Firmware::Meshtastic, Some(true)));
    // The hub has just talked to it, so it doesn't ask again.
    let now = bench.view().radios.remove(0);
    assert_eq!((now.state, now.name.as_deref()), (State::Known, Some("Raft")));
    assert_eq!(now.found.and_then(|f| f.running).map(|r| r.firmware), Some(Firmware::Meshtastic));

    bench.ask(Ask::Back { radio: radio.clone(), copy, typed: "PUT IT BACK".into(), lose: false });
    let (running, settings, _) = good(bench.end(true));
    assert_eq!((running.firmware, settings), (Firmware::MeshCore, Some(true)));
    let (Software::Companion(old), Software::Companion(new)) = (old, bench.usb.software(&radio)) else { panic!() };
    assert_eq!(new, old, "the same key, name, channels and contacts");
}

#[test]
fn a_newer_version_keeps_the_settings() {
    let bench = Bench::new();
    bench.heltec();
    bench.solar();
    for (at, board, image, typed) in [
        ("1-1.1", "heltec-v4", "meshtastic-heltec-v4-node", "WRITE MESHTASTIC"),
        ("1-1.2", "solar", "meshcore-solar-companion-usb", "WRITE MESHCORE"),
    ] {
        bench.known(at);
        if at == "1-1.1" {
            bench.inspect(at);
        }
        let name = bench.known(at).name;
        let plan = Ask::Plan { radio: at.into(), board: board.into(), image: image.into() };
        let Answer::Plan(plan) = bench.radios.answer(plan) else { panic!() };
        assert!(plan.keeps, "{at}");
        assert_eq!(bench.write(at, board, image, typed, false, Then::Keep), Answer::Done);
        let (running, settings, _) = good(bench.end(true));
        assert_eq!((running.version.trim_start_matches('v'), settings), ("9.9", Some(true)));
        assert_eq!(bench.known(at).name, name);
    }
    // The repeater of the same project speaks another language.
    let image = "meshcore-solar-repeater".to_string();
    let plan = Ask::Plan { radio: "1-1.2".into(), board: "solar".into(), image: image.clone() };
    let Answer::Plan(plan) = bench.radios.answer(plan) else { panic!() };
    assert!(!plan.keeps);
    let weak =
        Then::First(First { name: "Ridge".into(), short: String::new(), password: Some(Secret("short".into())) });
    assert_eq!(bench.write("1-1.2", "solar", &image, "WRITE MESHCORE", false, weak), Answer::No { why: No::Password });
    assert_eq!(bench.write("1-1.2", "solar", &image, "WRITE MESHCORE", false, first("Ridge")), Answer::Done);
    let (running, settings, _) = good(bench.end(true));
    assert_eq!((running.role, settings), (Some(liferaft_core::radio::Role::Repeater), Some(true)));
}

#[test]
fn a_pico_shows_its_drive_when_asked() {
    let bench = Bench::new();
    let software = Software::Meshtastic(Meshtastic::used("pico", "2.7", 7));
    bench.usb.plug("1-1.3", PICO, bench.library(), "meshtastic-pico-node", software);
    let radio = bench.known("1-1.3");
    assert_eq!(radio.found.as_ref().unwrap().chip, Chip::Rp2040);
    let image = "meshcore-pico-companion-usb";
    assert_eq!(bench.write("1-1.3", "pico", image, "SWITCH TO MESHCORE", false, first("Raft")), Answer::Done);
    let (running, settings, copy) = good(bench.end(false));
    assert_eq!((running.firmware, settings), (Firmware::MeshCore, Some(true)));
    // Its old program can't be read. The library has it, and the settings
    // come from the copy.
    let back = Ask::PlanBack { radio: "1-1.3".into(), copy: copy.clone() };
    assert_eq!(bench.radios.answer(back), Answer::No { why: Stop::NoWayBack.into() });
    bench.known("1-1.3");
    let then = Then::Copy { key: copy };
    let answer = bench.write("1-1.3", "pico", "meshtastic-pico-node", "SWITCH TO MESHTASTIC", false, then);
    assert_eq!(answer, Answer::Done);
    assert_eq!(good(bench.end(false)).1, Some(true));
    assert_eq!(bench.known("1-1.3").name.as_deref(), Some("Robin's house"));
}

/// What must hold after every failure: either nothing on the radio has
/// changed, or the owner knows about it and can repair it.
#[test]
fn whatever_goes_wrong_nothing_is_lost() {
    let faults = [
        (Fault::ReadStops(1 << 20), Trouble::Reading, false),
        (Fault::Locked, Trouble::Locked, false),
        (Fault::ByHandOnly, Trouble::NoLoader, false),
        (Fault::PulledWhileWriting(100_000), Trouble::Unplugged, true),
        (Fault::Dead, Trouble::NoAnswer, true),
    ];
    std::thread::scope(|scope| {
        for (fault, expected, changed) in faults {
            scope.spawn(move || {
                let bench = Bench::new();
                bench.heltec();
                bench.inspect("1-1.1");
                let old = bench.usb.memory("1-1.1");
                bench.usb.fail("1-1.1", fault);
                let image = "meshcore-heltec-v4-companion-usb";
                let typed = "SWITCH TO MESHCORE";
                assert_eq!(bench.write("1-1.1", "heltec-v4", image, typed, false, first("Raft")), Answer::Done);
                let end = bench.end(false);
                let End::Failed { why, changed: did, copy } = end else { panic!("{fault:?}: {end:?}") };
                assert_eq!(did, changed, "{fault:?}: {why:?}");
                let known = [expected, Trouble::Writing, Trouble::NoLoader];
                assert!(why == expected || (changed && known.contains(&why)), "{fault:?}: {why:?}");
                if changed {
                    assert!(copy.is_some(), "{fault:?}");
                } else {
                    assert!(bench.usb.memory("1-1.1") == old, "{fault:?}");
                    assert!(bench.view().unfinished.is_empty(), "{fault:?}");
                    assert!(bench.view().copies.is_empty(), "half a copy is none");
                }
            });
        }
    });
}

#[test]
fn a_fault_in_the_middle_is_tried_again() {
    for fault in [Fault::WriteStops(100_000), Fault::WrongByte] {
        let bench = Bench::new();
        bench.heltec();
        bench.inspect("1-1.1");
        bench.usb.fail("1-1.1", fault);
        let image = "meshcore-heltec-v4-repeater";
        assert_eq!(bench.write("1-1.1", "heltec-v4", image, "SWITCH TO MESHCORE", false, first("Ridge")), Answer::Done);
        assert_eq!(good(bench.end(false)).1, Some(true), "{fault:?}");
    }
    let bench = Bench::new();
    bench.solar();
    bench.known("1-1.2");
    bench.usb.fail("1-1.2", Fault::WriteStops(60_000));
    let answer = bench.write("1-1.2", "solar", "meshcore-solar-companion-usb", "WRITE MESHCORE", false, Then::Keep);
    assert_eq!(answer, Answer::Done);
    assert_eq!(good(bench.end(true)).1, Some(true));
}

#[test]
fn after_a_cut_the_hub_remembers_and_repairs() {
    let mut bench = Bench::new();
    bench.heltec();
    bench.inspect("1-1.1");
    let old = bench.usb.memory("1-1.1");
    bench.usb.fail("1-1.1", Fault::PulledWhileWriting(100_000));
    let image = "meshcore-heltec-v4-companion-usb";
    bench.write("1-1.1", "heltec-v4", image, "SWITCH TO MESHCORE", false, first("Raft"));
    let End::Failed { changed: true, copy: Some(copy), .. } = bench.end(false) else { panic!() };
    // Half a copy from the same moment.
    std::fs::create_dir(bench.dir.path().join("radio/copies/half")).unwrap();
    bench.restart();
    let view = bench.view();
    assert_eq!((view.copies.len(), view.unfinished.len()), (1, 1));
    assert_eq!(view.unfinished[0].copy.as_ref(), Some(&copy));
    assert_eq!(view.unfinished[0].name, "Robin's house");
    let forget = bench.radios.answer(Ask::Forget { copy: copy.clone() });
    assert_eq!(forget, Answer::No { why: Stop::NoWayBack.into() }, "it is the only way back");

    // Plugged in again, it says nothing. Its loader still works.
    bench.usb.press("1-1.1", Press::ResetTwice);
    assert_eq!(bench.known("1-1.1").state, State::Quiet);
    bench.usb.fail("1-1.1", Fault::ByHandOnly);
    bench.ask(Ask::Inspect { radio: "1-1.1".into() });
    assert!(matches!(bench.end(true), End::Good { .. }), "with the owner's hands");
    bench.known("1-1.1");
    bench.ask(Ask::Back { radio: "1-1.1".into(), copy, typed: "PUT IT BACK".into(), lose: false });
    good(bench.end(true));
    assert!(bench.usb.memory("1-1.1") == old);
    assert!(bench.view().unfinished.is_empty());
}

#[test]
fn the_owner_can_stop_it_until_something_changes() {
    let bench = Bench::new();
    bench.solar();
    bench.known("1-1.2");
    let old = bench.usb.memory("1-1.2");
    let image = "meshtastic-solar-node";
    assert_eq!(bench.write("1-1.2", "solar", image, "SWITCH TO MESHTASTIC", false, first("Raft")), Answer::Done);
    bench.until("waiting for hands", |v| matches!(v.job.as_ref().unwrap().step, Step::Press(_)));
    let busy = bench.radios.answer(Ask::Save { radio: "1-1.2".into() });
    assert_eq!(busy, Answer::No { why: No::Busy });
    bench.ask(Ask::Cancel);
    assert_eq!(bench.end(false), End::Cancelled);
    assert!(bench.usb.memory("1-1.2") == old);
    assert_eq!(bench.radios.answer(Ask::Cancel), Answer::No { why: No::Late });
}

#[test]
fn a_radio_that_says_nothing_needs_a_yes_to_the_loss() {
    let bench = Bench::new();
    bench.usb.plug("1-1.2", SOLAR, bench.library(), "meshcore-solar-companion-bluetooth", Software::Quiet);
    assert_eq!(bench.known("1-1.2").state, State::Quiet);
    let image = "meshtastic-solar-node";
    bench.write("1-1.2", "solar", image, "WRITE MESHTASTIC", false, first("Raft"));
    let End::Failed { why, changed: false, .. } = bench.end(true) else { panic!() };
    assert_eq!(why, Stop::SettingsMissing.into());
    bench.usb.press("1-1.2", Press::HoldBoot);
    bench.known("1-1.2");
    assert_eq!(bench.write("1-1.2", "solar", image, "WRITE MESHTASTIC", true, first("Raft")), Answer::Done);
    assert_eq!(good(bench.end(true)).1, Some(true));
}

#[test]
fn software_that_only_talks_to_phones_is_not_called_by_the_old_name() {
    let bench = Bench::new();
    bench.solar();
    bench.known("1-1.2");
    let image = "meshcore-solar-companion-bluetooth";
    assert_eq!(bench.write("1-1.2", "solar", image, "WRITE MESHCORE", false, Then::Nothing), Answer::Done);
    let End::Good { running: None, copy: Some(copy), .. } = bench.end(true) else { panic!() };
    let now = bench.known("1-1.2");
    assert_eq!((now.state, now.running, now.name), (State::Quiet, None, None));
    // Nobody knows what is on it now, so the way back clears it first.
    let Answer::Plan(plan) = bench.radios.answer(Ask::PlanBack { radio: "1-1.2".into(), copy }) else { panic!() };
    assert!(plan.clears);
}

#[test]
fn another_radio_in_the_same_socket_is_noticed() {
    let bench = Bench::new();
    bench.heltec();
    bench.inspect("1-1.1");
    // The same socket, the same kind, another chip number.
    let software = Software::Meshtastic(Meshtastic::used("heltec-v4", "1.0", 0x4300_9999));
    bench.usb.plug("1-1.1", V4, bench.library(), "meshtastic-heltec-v4-node-old", software);
    bench.usb.renumber("1-1.1", "24:6f:28:99:99:99");
    let old = bench.usb.memory("1-1.1");
    let image = "meshcore-heltec-v4-companion-usb";
    let answer = bench.write("1-1.1", "heltec-v4", image, "SWITCH TO MESHCORE", false, first("Raft"));
    assert_eq!(answer, Answer::Done);
    let End::Failed { why, changed: false, .. } = bench.end(false) else { panic!() };
    assert_eq!(why, Stop::RadioChanged.into());
    assert!(bench.usb.memory("1-1.1") == old);
}

#[test]
fn a_weak_hub_starts_nothing() {
    let bench = Bench::new();
    bench.heltec();
    bench.known("1-1.1");
    let line = crate::line::Line::Here(Arc::new(crate::line::Desk::new(
        Box::new(liferaft_core::net::Pretend::with_radios(1)),
        liferaft_core::control::Setup::without_updates(bench.dir.path()),
    )));
    let mut status = line.status().unwrap();
    status.updates = Some(Updates { on_trial: true, ..Updates::default() });
    *bench.hub.lock().unwrap() = Some(status.clone());
    let save = || bench.radios.answer(Ask::Save { radio: "1-1.1".into() });
    assert_eq!(save(), Answer::No { why: No::Trial });
    status.updates = None;
    status.health.battery = Some(liferaft_core::health::Battery { percent: 15, charging: false });
    *bench.hub.lock().unwrap() = Some(status);
    assert_eq!(save(), Answer::No { why: No::Battery });
    *bench.hub.lock().unwrap() = None;
    assert_eq!(save(), Answer::Done);
    good(bench.end(false));
    let kept = &bench.view().copies[0];
    assert!(kept.memory.as_ref().is_some_and(|m| m.bytes == 2 << 20 && !m.blank) && kept.settings.is_some());
    assert_eq!(bench.radios.answer(Ask::Forget { copy: kept.key.clone() }), Answer::Done);
    assert!(bench.view().copies.is_empty());
}

/// Only the settings: quick, nothing on the radio changes, and nobody else's
/// radio is ever offered them.
#[test]
fn settings_alone_can_be_copied() {
    let bench = Bench::new();
    bench.heltec();
    bench.known("1-1.1");
    let old = bench.usb.memory("1-1.1");
    assert!(bench.view().radios[0].found.is_none(), "nobody has looked at its chip");
    bench.ask(Ask::SaveSettings { radio: "1-1.1".into() });
    good(bench.end(false));
    let kept = bench.view().copies[0].clone();
    assert!(kept.settings.is_some() && kept.memory.is_none() && kept.program.is_none());
    assert_eq!(Some(kept.found.id.clone()), bench.known("1-1.1").id.as_deref().map(by_own_number));
    assert!(bench.usb.memory("1-1.1") == old);
    let back = bench.radios.answer(Ask::PlanBack { radio: "1-1.1".into(), copy: kept.key.clone() });
    assert!(matches!(back, Answer::No { .. }), "it can't stand in for a whole copy: {back:?}");

    // It is offered when new software goes on the same radio.
    let offered = |image: &str| {
        let ask = Ask::Plan { radio: "1-1.1".into(), board: "heltec-v4".into(), image: image.into() };
        let Answer::Plan(plan) = bench.radios.answer(ask) else { panic!() };
        plan.copies.iter().any(|(key, _)| *key == kept.key)
    };
    bench.inspect("1-1.1");
    assert!(offered("meshtastic-heltec-v4-node"));
    assert!(!offered("meshcore-heltec-v4-companion-usb"), "another project doesn't understand them");

    // A damaged copy isn't.
    let file = bench.dir.path().join("radio/copies").join(&kept.key).join("settings.json");
    let file = if file.exists() { file } else { bench.dir.path().join("copies").join(&kept.key).join("settings.json") };
    let whole = std::fs::read(&file).unwrap();
    std::fs::write(&file, &whole[1..]).unwrap();
    assert!(!offered("meshtastic-heltec-v4-node"));
    std::fs::write(&file, &whole).unwrap();

    // Another radio with the same name in the same socket.
    let name = bench.known("1-1.1").name.unwrap();
    let software = Software::Meshtastic(Meshtastic::used("heltec-v4", "1.0", 0x4300_9999));
    bench.usb.plug("1-1.1", V4, bench.library(), "meshtastic-heltec-v4-node-old", software);
    bench.usb.renumber("1-1.1", "24:6f:28:99:99:99");
    bench.inspect("1-1.1");
    assert_eq!(bench.known("1-1.1").name.unwrap(), name, "this test is about two with one name");
    assert!(!offered("meshtastic-heltec-v4-node"));
}

#[test]
fn a_new_radio_gets_its_first_settings() {
    let bench = Bench::new();
    let fresh = Software::Meshtastic(Meshtastic::fresh("heltec-v4", "9.9", 0x4300_1234));
    bench.usb.plug("1-1.1", V4, bench.library(), "meshtastic-heltec-v4-node", fresh);
    assert_eq!(bench.known("1-1.1").region, Some(false));
    let set_up = |name: &str| {
        let first = First { name: name.into(), short: "RAFT".into(), password: None };
        bench.radios.answer(Ask::SetUp { radio: "1-1.1".into(), first })
    };
    assert_eq!(set_up(" "), Answer::No { why: No::Name });
    assert_eq!(set_up("Raft at home"), Answer::Done);
    assert_eq!(good(bench.end(false)).1, Some(true));
    let now = bench.known("1-1.1");
    assert_eq!((now.name.as_deref(), now.region), (Some("Raft at home"), Some(true)));
}
