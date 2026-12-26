//! The password at the hub's own keyboard. The screen has no way to check it,
//! and never learns more than whether it was right. When it was, this opens the
//! radio messages there for a while. Nothing else of the dashboard opens.

use super::Owner;
use super::entry::Found;
use crate::line;
use liferaft_core::control::{Caller, Secret};
use liferaft_core::radios::{Answer, Ask};
use serde::{Deserialize, Serialize};
use std::io;
use std::net::{IpAddr, Ipv4Addr};
use std::path::Path;
use std::sync::Arc;
use tokio::runtime::Handle;

/// Where tries at the keyboard are counted. No phone has this address.
const HERE: IpAddr = IpAddr::V4(Ipv4Addr::UNSPECIFIED);

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Unlock {
    pub password: Secret,
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Unlocked {
    /// Why not, in words for the screen.
    pub problem: Option<String>,
}

impl Owner {
    pub async fn unlock_screen(&self, typed: &str) -> Unlocked {
        let no = |why: &str| Unlocked { problem: Some(why.into()) };
        match self.radios.ask_from_page(Ask::View).await {
            Answer::View(view) if view.screen_messages => {}
            Answer::View(_) => return no("The owner has turned off messages on this screen."),
            _ => return no("The part of the hub that looks after radios isn't answering. Try again in a minute."),
        }
        match self.try_key(HERE, typed, false).await {
            Ok(Found::Password) => {}
            Ok(Found::Code) => return no("That is a one-time code. Choose a password on the dashboard first."),
            Err(why) => return Unlocked { problem: Some(why) },
        }
        match self.radios.ask_from_page(Ask::ScreenOpen).await {
            Answer::Done => Unlocked { problem: None },
            _ => no("That didn't work. Try again in a minute."),
        }
    }
}

/// Listens until the program ends. Only the screen gets an answer.
pub fn listen(owner: Arc<Owner>, path: &Path, runtime: Handle) -> io::Result<()> {
    let answer = move |who: Caller, line: &str| {
        let ask: Unlock = serde_json::from_str(line).ok().filter(|_| who == Caller::Screen)?;
        serde_json::to_vec(&runtime.block_on(owner.unlock_screen(&ask.password.0))).ok()
    };
    line::open(path, Arc::new(answer))
}
