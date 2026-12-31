//! Life Raft: an emergency library that works without internet.

mod apps;
mod books;
mod brand;
mod briefing;
mod connectivity;
mod news;
mod check;
mod facts;
mod fair;
mod guest;
mod hub;
mod line;
mod link;
mod map;
mod media;
#[cfg(old)]
#[rustfmt::skip]
mod old;
mod owner;
mod parts;
mod pi;
mod radio;
mod screen;
mod spare;
#[cfg(test)]
mod tests;
mod tls;
mod watch;
mod web;
mod workshop;

use std::error::Error;
use std::path::PathBuf;

const USAGE: &str = "\
Life Raft

On the Raspberry Pi, each of these is a service of its own:

  liferaft control         runs the Wi-Fi, the clock and the power
  liferaft owner           the dashboard
  liferaft guest           the guest page and the books
  liferaft radio           the LoRa radios at the USB sockets
  liferaft screen          a text screen with keyboard, on the hub itself

  liferaft spare           a spare card; the first part starts it when asked to

Behind the maintenance door, with sudo:

  liferaft ask '{\"ask\":\"status\"}'
  liferaft ask '{\"ask\":\"view\"}' --radio
      Asks the first part or the radio part something, the way the dashboard does.

On any computer:

  liferaft preview --documents FOLDER --text FOLDER --state FOLDER
                   [--archives FOLDER] [--books FOLDER] [--maps FOLDER]
                   [--apps FOLDER] [--firmware FOLDER] [--kiwix PROGRAM]
                   [--drive FOLDER]
                   [--radios 1|2] [--phones N] [--share-all]

      Tries Life Raft here. The guest page is at http://localhost:8090 and
      the dashboard at http://localhost:8443. The Wi-Fi and the LoRa radios
      are pretend. The library folders are only read.

  liferaft check
      Checks the words, pages and templates built into this program, and says
      which versions they are.

  liferaft pretend-radio --firmware FOLDER --software KEY --state FOLDER
      Plugs a LoRa radio made of nothing into this computer. For tests on a
      pretend Pi, as root.

On the owner's computer, for building cards and updates (see image/):

  liferaft new-key --out FOLDER
  liferaft new-password --key FILE --out FOLDER
  liferaft new-setup --out FOLDER [--maintenance-key FILE] [--sheet FILE]
  liferaft new-places --maps FOLDER --out FOLDER
  liferaft pack-update --layer FILE --version X --base Y --key FILE --out FILE [--news TEXT]
  liferaft check-update --file FILE --key FILE
  liferaft sign-release --file FILE --key FILE
  liferaft check-release --file FILE --key FILE
";

/// What came after the command.
pub struct Args(Vec<String>);

impl From<Vec<String>> for Args {
    fn from(words: Vec<String>) -> Args {
        Args(words)
    }
}

impl Args {
    pub fn first(&self) -> Option<&str> {
        self.0.first().map(String::as_str)
    }

    pub fn has(&self, name: &str) -> bool {
        self.0.iter().any(|a| a == name)
    }

    pub fn value(&self, name: &str) -> Option<String> {
        self.0.iter().position(|a| a == name).and_then(|i| self.0.get(i + 1)).cloned()
    }

    pub fn folder(&self, name: &str) -> Option<PathBuf> {
        self.value(name).map(PathBuf::from)
    }

    pub fn need(&self, name: &str) -> Result<PathBuf, String> {
        self.folder(name).ok_or_else(|| format!("{name} is missing\n\n{USAGE}"))
    }
}

type Outcome = Result<(), Box<dyn Error>>;

fn main() {
    let mut words = std::env::args().skip(1);
    let command = words.next().unwrap_or_default();
    let args = Args(words.collect());
    let result = match command.as_str() {
        "control" => parts::control(&args),
        "owner" => parts::owner(&args),
        "guest" => parts::guest(&args),
        "radio" => parts::radio(&args),
        "radio-wait" => parts::radio_wait(&args),
        "link" => parts::link(&args),
        "screen" => screen::run(&args),
        "spare" => spare::make(&args),
        "ask" => parts::ask(&args),
        "preview" => parts::preview(&args),
        "pretend-radio" => radio::gadget::run(&args),
        "new-key" => workshop::new_key(&args),
        "new-password" => workshop::new_password(&args),
        "new-setup" => workshop::new_setup(&args),
        "new-places" => workshop::new_places(&args),
        "pack-update" => workshop::pack_update(&args),
        "check-update" => workshop::check_update(&args),
        "sign-release" => workshop::sign_release(&args),
        "check-release" => workshop::check_release(&args),
        "check" => workshop::check(),
        _ => {
            print!("{USAGE}");
            return;
        }
    };
    if let Err(e) = result {
        eprintln!("{e}");
        std::process::exit(1);
    }
}
