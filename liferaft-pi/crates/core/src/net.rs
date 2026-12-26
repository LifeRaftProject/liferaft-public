//! Wi-Fi networks, addresses and the firewall.
//!
//! This module decides what should happen and writes the settings as text. A
//! [`System`] carries it out: the real one on the Pi, or [`Pretend`] for tests
//! and for trying Life Raft on a computer. Two rules hold at every step, even
//! when something fails halfway:
//!
//! 1. No network is switched on before the firewall rules for it are loaded.
//! 2. When guest Wi-Fi ends for any reason, the owner's Wi-Fi comes back.

use crate::control::{Power, Timekeeper};
use crate::health::Health;
use crate::spare;
use serde::{Deserialize, Serialize};
use std::fmt::Write;
use std::net::Ipv4Addr;
use std::sync::{Arc, Mutex};

/// The two networks. They never reach each other or the internet.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Zone {
    Owner,
    Guest,
}

/// Where the programs listen. The firewall sends the usual web ports here, so
/// neither program needs administrator rights.
pub const GUEST_PORT: u16 = 8090;
/// Books are kept apart from the main guest site, on a port of their own.
pub const BOOKS_PORT: u16 = 8091;
pub const OWNER_PORT: u16 = 8443;
/// Only answers "use the secure address instead".
pub const OWNER_PLAIN_PORT: u16 = 8442;
/// What people type instead of numbers, on either network: http://liferaft/.
pub const SHORT_NAME: &str = "liferaft";
/// The same in full, for certificates. No other network ever uses this ending.
pub const LONG_NAME: &str = "liferaft.home.arpa";

impl Zone {
    pub fn ssid(self) -> &'static str {
        match self {
            Zone::Owner => "Life Raft",
            Zone::Guest => "Life Raft Guest",
        }
    }

    pub fn address(self) -> Ipv4Addr {
        match self {
            Zone::Owner => Ipv4Addr::new(192, 168, 51, 1),
            Zone::Guest => Ipv4Addr::new(192, 168, 50, 1),
        }
    }

    pub fn contains(self, address: Ipv4Addr) -> bool {
        address.octets()[..3] == self.address().octets()[..3]
    }

    /// The name NetworkManager knows it by.
    pub fn connection(self) -> &'static str {
        match self {
            Zone::Owner => "liferaft-owner",
            Zone::Guest => "liferaft-guest",
        }
    }

    fn subnet(self) -> String {
        let [a, b, c, _] = self.address().octets();
        format!("{a}.{b}.{c}")
    }
}

/// A network device name that is safe to write into a settings file.
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize)]
pub struct Iface(String);

impl Iface {
    pub fn new(name: &str) -> Option<Iface> {
        let ok = (1..=15).contains(&name.len())
            && name.starts_with(|c: char| c.is_ascii_alphabetic())
            && name.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
            && name != "lo";
        ok.then(|| Iface(name.to_string()))
    }
}

impl std::fmt::Display for Iface {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

/// The key made from a Wi-Fi password. The password itself isn't kept.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Psk(String);

impl std::fmt::Debug for Psk {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Psk(hidden)")
    }
}

impl Psk {
    /// `None` unless the password is one every phone accepts: 8 to 63 plain
    /// characters.
    pub fn from_password(password: &str, zone: Zone) -> Option<Psk> {
        let ok = (8..=63).contains(&password.len())
            && password.bytes().all(|b| (0x20..0x7f).contains(&b))
            && password.trim() == password;
        ok.then(|| {
            let mut key = [0u8; 32];
            pbkdf2::pbkdf2_hmac::<sha1::Sha1>(password.as_bytes(), zone.ssid().as_bytes(), 4096, &mut key);
            Psk(crate::hex(&key))
        })
    }

    /// A key saved by version 1.
    pub fn from_hex(text: &str) -> Option<Psk> {
        (text.len() == 64 && crate::unhex(text).is_some()).then(|| Psk(text.to_ascii_lowercase()))
    }
}

/// A Wi-Fi password that is easy to read aloud: no look-alike letters.
pub fn suggest_password() -> String {
    const LETTERS: &[u8; 32] = b"abcdefghjkmnpqrstuvwxyz234567892";
    let letters: Vec<char> = crate::random::<12>().iter().map(|b| char::from(LETTERS[usize::from(b % 32)])).collect();
    letters.chunks(4).map(|c| c.iter().collect::<String>()).collect::<Vec<_>>().join("-")
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Security {
    Open,
    Password(Psk),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AccessPoint {
    pub zone: Zone,
    pub iface: Iface,
    pub security: Security,
    /// Let phones open the guest page by themselves when they join.
    pub welcome: bool,
}

impl AccessPoint {
    /// The NetworkManager profile. The same settings as version 1, which are
    /// known to work on this Pi, and kept in memory only, so that guest Wi-Fi
    /// is always off after a restart.
    pub fn keyfile(&self, uuid: &str) -> String {
        let security = match &self.security {
            Security::Open => String::new(),
            Security::Password(Psk(key)) => {
                format!(
                    "\n[wifi-security]\nkey-mgmt=wpa-psk\npmf=1\nproto=rsn;\npairwise=ccmp;\ngroup=ccmp;\npsk={key}\n"
                )
            }
        };
        format!(
            "# Made by Life Raft\n[connection]\nid={}\nuuid={uuid}\ntype=wifi\ninterface-name={}\nautoconnect=false\n\n[wifi]\nmode=ap\nband=bg\nssid={}\nap-isolation=1\n{security}\n[ipv4]\nmethod=manual\naddress1={}/24\nnever-default=true\n\n[ipv6]\nmethod=disabled\n",
            self.zone.connection(),
            self.iface,
            self.zone.ssid(),
            self.zone.address(),
        )
    }

    /// Settings for dnsmasq, which hands out addresses and knows one name: on
    /// either network, "liferaft" is the hub. Only with the welcome page is the
    /// hub also offered as the way to everything else: phones look for such a
    /// page only where there is one. That way leads nowhere, because nothing is
    /// ever passed on. Otherwise no way is offered, so that phones keep using
    /// their own data connection. Nothing about them is logged or kept.
    pub fn dnsmasq(&self) -> String {
        let (net, here) = (self.zone.subnet(), self.zone.address());
        let mut out = format!(
            "# Made by Life Raft\ninterface={}\nexcept-interface=lo\nbind-interfaces\nno-hosts\nno-resolv\nquiet-dhcp\ndhcp-authoritative\nno-ping\ndhcp-ignore-names\ndhcp-leasefile=/run/liferaft/{}.leases\n",
            self.iface,
            self.zone.connection()
        );
        match self.zone {
            Zone::Guest => {
                let _ = writeln!(out, "dhcp-range={net}.20,{net}.249,255.255.255.0,2h\ndhcp-lease-max=230");
            }
            Zone::Owner => {
                let _ = writeln!(out, "dhcp-range={net}.20,{net}.49,255.255.255.0,4h\nhost-record={LONG_NAME},{here}");
            }
        }
        let _ = writeln!(out, "dhcp-option=option:dns-server,{here}\nhost-record={SHORT_NAME},{here}\nlocal=/#/");
        if self.welcome {
            // Every name leads here, and only the web page answers. `local`
            // gives other kinds of question an empty answer instead of an
            // error, which some phones trip over.
            let _ = writeln!(out, "dhcp-option=option:router,{here}\naddress=/#/{here}\nlocal-ttl=5");
        } else {
            let _ = writeln!(out, "dhcp-option=option:router");
        }
        out
    }
}

/// Which device carries which network.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Plan {
    pub owner: Option<Iface>,
    pub guest: Option<Iface>,
}

impl Plan {
    pub fn carries(&self, zone: Zone) -> Option<&Iface> {
        match zone {
            Zone::Owner => self.owner.as_ref(),
            Zone::Guest => self.guest.as_ref(),
        }
    }

    /// The firewall as one step for nft: either all of it loads or none of it.
    /// It is a table of its own, so other rules on the Pi stay as they are.
    pub fn firewall(&self) -> String {
        let mut redirect = String::new();
        let mut jumps = String::new();
        let mut chains = String::new();
        let mut devices = Vec::new();
        if let Some(i) = &self.owner {
            devices.push(format!("\"{i}\""));
            let (net, here) = (Zone::Owner.subnet(), Zone::Owner.address());
            let _ = write!(
                redirect,
                "\n    iifname \"{i}\" ip daddr {here} tcp dport 443 redirect to :{OWNER_PORT}\n    iifname \"{i}\" ip daddr {here} tcp dport 80 redirect to :{OWNER_PLAIN_PORT}"
            );
            let _ = write!(jumps, "\n    iifname \"{i}\" jump owner");
            let _ = write!(
                chains,
                "\n  chain owner {{\n    udp sport 68 udp dport 67 accept\n    ip saddr {net}.0/24 ip daddr {here} meta l4proto {{ tcp, udp }} th dport 53 accept\n    ip saddr {net}.0/24 ip daddr {here} tcp dport {{ {OWNER_PLAIN_PORT}, {OWNER_PORT}, {GUEST_PORT}, {BOOKS_PORT} }} accept\n    counter drop\n  }}"
            );
        }
        if let Some(i) = &self.guest {
            devices.push(format!("\"{i}\""));
            let (net, here) = (Zone::Guest.subnet(), Zone::Guest.address());
            let _ = write!(redirect, "\n    iifname \"{i}\" ip daddr {here} tcp dport 80 redirect to :{GUEST_PORT}");
            let _ = write!(jumps, "\n    iifname \"{i}\" jump guest");
            // Saying no at once is kinder than silence: apps on the phone go
            // back to the cell network instead of waiting.
            let _ = write!(
                chains,
                "\n  chain guest {{\n    udp sport 68 udp dport 67 accept\n    ip saddr {net}.0/24 ip daddr {here} meta l4proto {{ tcp, udp }} th dport 53 accept\n    ip saddr {net}.0/24 ip daddr {here} tcp dport {{ {GUEST_PORT}, {BOOKS_PORT} }} accept\n    ip saddr {net}.0/24 ip daddr {here} meta l4proto tcp counter reject with tcp reset\n    counter drop\n  }}"
            );
        }
        let forward = if devices.is_empty() {
            String::new()
        } else {
            let d = devices.join(", ");
            format!(
                "\n  chain forward {{\n    type filter hook forward priority -160; policy accept;\n    iifname {{ {d} }} counter drop\n    oifname {{ {d} }} counter drop\n  }}"
            )
        };
        format!(
            "# Made by Life Raft\ndestroy table inet liferaft\ntable inet liferaft {{\n  chain web_ports {{\n    type nat hook prerouting priority dstnat; policy accept;{redirect}\n  }}\n  chain input {{\n    type filter hook input priority -160; policy accept;{jumps}\n    iifname != \"lo\" ip daddr {{ {}, {} }} counter drop\n  }}{chains}{forward}\n}}\n",
            Zone::Guest.address(),
            Zone::Owner.address()
        )
    }
}

/// A Wi-Fi radio on this device.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Adapter {
    pub iface: Iface,
    /// The chip behind it. One chip can show up under several names.
    pub phy: String,
    /// It can run a network of its own.
    pub hotspot: bool,
    /// Not in use for something else, such as the home Wi-Fi.
    pub free: bool,
}

/// Something that didn't work, in words for the owner.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Fault(pub String);

impl std::fmt::Display for Fault {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Fault {}

/// How full a network is.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Crowd {
    /// Phones and computers that are in it right now.
    pub now: u32,
    /// About how many its radio takes, if that is known.
    pub most: Option<u32>,
}

impl Crowd {
    /// The next one may already be turned away. Once a network was that full,
    /// it takes a few phones more to leave before it counts as roomy again.
    pub fn nearly_full(&self, before: bool) -> bool {
        self.most.is_some_and(|most| self.now + if before { 5 } else { 2 } >= most)
    }
}

/// What the hub needs from the device it runs on.
pub trait System {
    fn adapters(&mut self) -> Result<Vec<Adapter>, Fault>;
    fn firewall(&mut self, plan: &Plan) -> Result<(), Fault>;
    /// Switches a network on and doesn't return until it works.
    fn up(&mut self, ap: &AccessPoint) -> Result<(), Fault>;
    /// Switches a network off. Fine if it already was.
    fn down(&mut self, zone: Zone) -> Result<(), Fault>;
    /// Whether the network is on, with the security it was started with.
    fn running(&mut self, zone: Zone) -> bool;
    /// A quick look at the same thing, for the many times in between.
    fn steady(&mut self, zone: Zone) -> bool {
        self.running(zone)
    }
    /// How many phones the last look at a network found in it.
    fn crowd(&mut self, _: Zone) -> Option<Crowd> {
        None
    }
    /// Turns the Wi-Fi radios off and on again, drivers and all. For when
    /// nothing else helps.
    fn revive(&mut self) -> Result<(), Fault> {
        Ok(())
    }
}

impl<T: System + ?Sized> System for Box<T> {
    fn adapters(&mut self) -> Result<Vec<Adapter>, Fault> {
        (**self).adapters()
    }
    fn firewall(&mut self, plan: &Plan) -> Result<(), Fault> {
        (**self).firewall(plan)
    }
    fn up(&mut self, ap: &AccessPoint) -> Result<(), Fault> {
        (**self).up(ap)
    }
    fn down(&mut self, zone: Zone) -> Result<(), Fault> {
        (**self).down(zone)
    }
    fn running(&mut self, zone: Zone) -> bool {
        (**self).running(zone)
    }
    fn steady(&mut self, zone: Zone) -> bool {
        (**self).steady(zone)
    }
    fn crowd(&mut self, zone: Zone) -> Option<Crowd> {
        (**self).crowd(zone)
    }
    fn revive(&mut self) -> Result<(), Fault> {
        (**self).revive()
    }
}

/// What the owner asked for.
#[derive(Clone, Debug)]
pub struct Request {
    pub security: Security,
    /// `None` leaves guest Wi-Fi on until it is turned off, which needs a
    /// second radio.
    pub minutes: Option<u32>,
    /// The owner said yes to a network without a password.
    pub open_confirmed: bool,
}

pub const MINUTES: [u32; 6] = [5, 15, 30, 60, 120, 240];

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum OpenError {
    ConfirmOpen,
    BadMinutes,
    /// With one radio, the owner's Wi-Fi is off while guests are on, so there
    /// has to be a time when it returns.
    NeedsEnd,
    NoRadio,
    /// It didn't work. Says whether the owner's Wi-Fi is back.
    Failed {
        fault: Fault,
        owner_back: bool,
    },
}

#[derive(Clone, Debug)]
struct Guests {
    ap: AccessPoint,
    ends: Option<u64>,
    /// The owner's Wi-Fi is off meanwhile.
    shares: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Status {
    pub owner: bool,
    pub guest: Option<GuestStatus>,
    /// A second radio is plugged in, so both networks can be on.
    pub two_radios: bool,
    pub trouble: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct GuestStatus {
    pub open: bool,
    pub seconds_left: Option<u64>,
    pub shares_radio: bool,
    #[serde(default)]
    pub crowd: Option<Crowd>,
}

/// What [`Network::tick`] did.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Event {
    TimeUp,
    /// It stopped, and it is on again for the rest of its time.
    GuestBack,
    GuestLost,
    OwnerRestored,
    /// Nothing else helped, so the radios were turned off and on again.
    Revived,
    /// The private Wi-Fi was on, and now nothing brings it back.
    Hopeless,
}

/// Runs both networks. Times are seconds on a clock that only counts up, so
/// setting the date can't lengthen or cut short a guest session.
#[derive(Debug)]
pub struct Network<S> {
    pub system: S,
    owner: Option<Security>,
    pub welcome: bool,
    guest: Option<Guests>,
    unfinished: bool,
    trouble: Option<Fault>,
    /// What the last thorough look found. Asking how the networks are doing
    /// costs nothing this way, and the hub can rest between the looks.
    owner_on: bool,
    two_radios: bool,
    crowd: Option<Crowd>,
    next_look: u64,
    /// Nothing is tried again before this moment.
    next_try: u64,
    /// Tries in a row that didn't help, and when the first one was.
    failures: u32,
    failing_since: u64,
    /// The private Wi-Fi was on at some time since the start.
    worked: bool,
    /// Since when the guest Wi-Fi has trouble.
    stumbled: Option<u64>,
}

/// Seconds between thorough looks, and between tries to repair something.
const LOOK_EVERY: u64 = 30;
const TRY_EVERY: u64 = 10;
/// Guest Wi-Fi that stops by itself has so many seconds to come back.
const PATIENCE: u64 = 60;
/// After so many failed tries in a row, the guests have to give up the only
/// radio that is left.
const GIVE_WAY: u32 = 6;
/// The radios are turned off and on again after 3 and 8 failed tries, and then
/// after every round.
const ROUND: u32 = 30;
/// Seconds without the private Wi-Fi after which it is time for a restart of
/// the whole hub.
const HOPELESS: u64 = 600;

impl<S: System> Network<S> {
    /// Starts from a known state: guests off, owner on. This is also what
    /// happens after a crash or a power cut.
    pub fn start(system: S, owner: Option<Security>, welcome: bool) -> Network<S> {
        let mut network = Network {
            system,
            owner,
            welcome,
            guest: None,
            unfinished: false,
            trouble: None,
            owner_on: false,
            two_radios: false,
            crowd: None,
            next_look: 0,
            next_try: 0,
            failures: 0,
            failing_since: 0,
            worked: false,
            stumbled: None,
        };
        network.restore();
        network.look();
        network
    }

    fn look(&mut self) {
        self.owner_on = self.system.running(Zone::Owner);
        self.worked |= self.owner_on;
        self.crowd = if self.guest.is_some() { self.system.crowd(Zone::Guest) } else { None };
        // A look that fails says nothing about the radios.
        let radios = match self.system.adapters() {
            Ok(radios) => radios,
            Err(why) => return eprintln!("the Wi-Fi radios could not be counted: {why}"),
        };
        let first = Self::owner_radio(&radios).map(|a| &a.phy);
        self.two_radios = radios.iter().any(|a| a.hotspot && a.free && Some(&a.phy) != first);
    }

    pub fn set_owner(&mut self, security: Security) -> Result<(), Fault> {
        let done = self.change_owner(security);
        self.look();
        done
    }

    fn change_owner(&mut self, security: Security) -> Result<(), Fault> {
        self.owner = Some(security);
        if self.guest.as_ref().is_some_and(|g| g.shares) {
            return Ok(());
        }
        self.system.down(Zone::Owner)?;
        if self.restore_owner() {
            Ok(())
        } else {
            Err(self.trouble.clone().unwrap_or(Fault("The private Wi-Fi didn't start.".into())))
        }
    }

    fn owner_radio(adapters: &[Adapter]) -> Option<&Adapter> {
        adapters.iter().find(|a| a.hotspot && a.free)
    }

    pub fn open_guests(&mut self, request: &Request, now: u64) -> Result<(), OpenError> {
        let done = self.let_guests_in(request, now);
        self.look();
        done
    }

    /// Checks a request without changing anything. Says whether the private
    /// Wi-Fi would go off.
    pub fn would_cut_off(&mut self, request: &Request) -> Result<bool, OpenError> {
        let (_, _, shares) = self.plan(request)?;
        Ok(shares && self.owner.is_some())
    }

    fn plan(&mut self, request: &Request) -> Result<(AccessPoint, Plan, bool), OpenError> {
        if request.security == Security::Open && !request.open_confirmed {
            return Err(OpenError::ConfirmOpen);
        }
        if request.minutes.is_some_and(|m| !MINUTES.contains(&m)) {
            return Err(OpenError::BadMinutes);
        }
        let adapters = self.system.adapters().map_err(|fault| OpenError::Failed { fault, owner_back: true })?;
        let first = Self::owner_radio(&adapters).ok_or(OpenError::NoRadio)?;
        let second = adapters.iter().find(|a| a.hotspot && a.free && a.phy != first.phy);
        let shares = second.is_none() || self.owner.is_none();
        let radio = if self.owner.is_none() { first } else { second.unwrap_or(first) };
        if second.is_none() && self.owner.is_some() && request.minutes.is_none() {
            return Err(OpenError::NeedsEnd);
        }
        let ap = AccessPoint {
            zone: Zone::Guest,
            iface: radio.iface.clone(),
            security: request.security.clone(),
            welcome: self.welcome,
        };
        let plan = Plan { owner: (!shares).then(|| first.iface.clone()), guest: Some(radio.iface.clone()) };
        Ok((ap, plan, shares))
    }

    fn let_guests_in(&mut self, request: &Request, now: u64) -> Result<(), OpenError> {
        let (ap, plan, shares) = self.plan(request)?;
        match self.switch(&plan, &ap, shares) {
            Ok(()) => {
                self.trouble = None;
                self.guest = Some(Guests { ap, ends: request.minutes.map(|m| now + u64::from(m) * 60), shares });
                Ok(())
            }
            Err(fault) => {
                let owner_back = self.restore();
                Err(OpenError::Failed { fault, owner_back })
            }
        }
    }

    fn switch(&mut self, plan: &Plan, ap: &AccessPoint, shares: bool) -> Result<(), Fault> {
        self.system.down(Zone::Guest)?;
        self.guest = None;
        if shares {
            self.system.down(Zone::Owner)?;
        }
        self.system.firewall(plan)?;
        self.system.up(ap)?;
        if self.system.running(Zone::Guest) {
            Ok(())
        } else {
            Err(Fault("The guest Wi-Fi started but isn't working.".into()))
        }
    }

    /// Ends guest Wi-Fi. Returns whether the owner's Wi-Fi is on.
    pub fn close_guests(&mut self) -> bool {
        let owner_back = self.restore();
        self.look();
        owner_back
    }

    /// Guests off, owner on. Keeps the rules for the guest radio loaded until
    /// that radio is certainly off.
    fn restore(&mut self) -> bool {
        self.trouble = None;
        self.unfinished = false;
        self.stumbled = None;
        if let Err(fault) = self.system.down(Zone::Guest) {
            self.unfinished = true;
            self.trouble = Some(fault);
            return self.owner.is_none() || self.system.running(Zone::Owner);
        }
        self.guest = None;
        self.restore_owner()
    }

    /// The first radio that guests don't use.
    fn radio_left(&self, adapters: &[Adapter]) -> Option<Iface> {
        let theirs = self.guest.as_ref().and_then(|g| adapters.iter().find(|a| a.iface == g.ap.iface));
        let radio = adapters.iter().find(|a| a.hotspot && a.free && theirs.is_none_or(|t| t.phy != a.phy));
        radio.map(|a| a.iface.clone())
    }

    fn restore_owner(&mut self) -> bool {
        let result = self.system.adapters().and_then(|adapters| {
            let radio = self.radio_left(&adapters);
            let guest = self.guest.as_ref().map(|g| g.ap.iface.clone());
            let plan = Plan { owner: radio.clone().filter(|_| self.owner.is_some()), guest };
            if self.system.running(Zone::Owner) {
                return Ok(());
            }
            self.system.firewall(&plan)?;
            let Some(security) = self.owner.clone() else { return Ok(()) };
            let iface = radio.ok_or_else(|| Fault("No Wi-Fi radio that can run a network was found.".into()))?;
            self.system.up(&AccessPoint { zone: Zone::Owner, iface, security, welcome: false })
        });
        match result {
            Ok(()) => {
                self.unfinished = false;
                true
            }
            Err(fault) => {
                self.unfinished = true;
                self.trouble = Some(fault);
                false
            }
        }
    }

    /// Call every few seconds. Ends guest Wi-Fi on time and repairs what
    /// stopped working, such as a radio that was unplugged.
    pub fn tick(&mut self, now: u64) -> Option<Event> {
        let thorough = now >= self.next_look;
        let event = self.repair(now, thorough);
        if thorough || event.is_some() {
            self.next_look = now + LOOK_EVERY;
            self.look();
        }
        event
    }

    fn repair(&mut self, now: u64, thorough: bool) -> Option<Event> {
        fn on(system: &mut impl System, zone: Zone, thorough: bool) -> bool {
            if thorough { system.running(zone) } else { system.steady(zone) }
        }
        if let Some(g) = &self.guest {
            if g.ends.is_some_and(|end| now >= end) {
                self.restore();
                return Some(Event::TimeUp);
            }
            let shares = g.shares;
            if on(&mut self.system, Zone::Guest, thorough) {
                self.stumbled = self.stumbled.filter(|since| now < since + PATIENCE);
            } else {
                // The phones out there look for the same network, so it gets
                // some time before the private Wi-Fi takes its place.
                if now >= *self.stumbled.get_or_insert(now) + PATIENCE {
                    self.restore();
                    return Some(Event::GuestLost);
                }
                if self.pick_up_guests() {
                    return Some(Event::GuestBack);
                }
            }
            if shares {
                return None;
            }
        }
        let missing = self.owner.is_some() && !on(&mut self.system, Zone::Owner, thorough);
        if !missing && !self.unfinished {
            self.failures = 0;
            return None;
        }
        if now < self.next_try {
            return None;
        }
        let sharing = self.guest.is_some();
        if sharing && self.failures >= GIVE_WAY && self.system.adapters().is_ok_and(|a| self.radio_left(&a).is_none()) {
            self.failures = 0;
            self.restore();
            return Some(Event::GuestLost);
        }
        if if sharing { self.restore_owner() } else { self.restore() } {
            self.failures = 0;
            return Some(Event::OwnerRestored);
        }
        self.owner_on = false;
        self.next_try = now + TRY_EVERY;
        self.failures += 1;
        if self.failures == 1 {
            self.failing_since = now;
        }
        // Nothing drastic while a radio still does something else.
        let busy = sharing || self.system.adapters().is_ok_and(|all| all.iter().any(|a| !a.free));
        if busy {
            return None;
        }
        if self.worked && now >= self.failing_since + HOPELESS {
            self.failing_since = now;
            return Some(Event::Hopeless);
        }
        if matches!(self.failures, 3 | 8) || self.failures.is_multiple_of(ROUND) {
            if let Err(why) = self.system.revive() {
                eprintln!("the Wi-Fi radios can't be turned off and on again: {why}");
            }
            return Some(Event::Revived);
        }
        None
    }

    /// Starts the guest network once more, the way it was.
    fn pick_up_guests(&mut self) -> bool {
        let Some(ap) = self.guest.as_ref().map(|g| g.ap.clone()) else { return false };
        let up = self.system.down(Zone::Guest).and_then(|()| self.system.up(&ap));
        up.is_ok() && self.system.running(Zone::Guest)
    }

    pub fn status(&self, now: u64) -> Status {
        let guest = self.guest.as_ref().map(|g| GuestStatus {
            open: g.ap.security == Security::Open,
            seconds_left: g.ends.map(|e| e.saturating_sub(now)),
            shares_radio: g.shares,
            crowd: self.crowd,
        });
        Status {
            owner: self.owner_on,
            guest,
            two_radios: self.two_radios,
            trouble: self.trouble.as_ref().map(|f| f.0.clone()),
        }
    }
}

/// A device that exists only in memory. It also checks the rules at the top of
/// this file and stops the program if one is broken.
#[derive(Clone, Debug, Default)]
pub struct Pretend {
    pub radios: Vec<Adapter>,
    pub rules: Option<Plan>,
    pub on: Vec<AccessPoint>,
    /// Which calls fail, counted from 0.
    pub fail: Vec<usize>,
    pub calls: usize,
    /// `None` uses the clock of this computer and never sets it.
    pub time: Option<i64>,
    pub keeper: Timekeeper,
    /// Can be changed from outside, like the weather.
    pub health: Arc<Mutex<Health>>,
    pub saving: bool,
    pub went: Option<Power>,
    pub keys: Vec<String>,
    pub spares: spare::View,
    pub crowd: Arc<Mutex<Option<Crowd>>>,
    /// Radios that only show up again after [`System::revive`].
    pub asleep: Vec<Adapter>,
    pub revived: usize,
    /// Parts of the hub that had to be started again.
    pub falls: Vec<(String, u32)>,
    /// The text file on the card, and how often it was written.
    pub label: Option<(crate::label::State, String)>,
    pub labels: usize,
    /// A file on the USB drive.
    pub stick: Arc<Mutex<Option<Vec<u8>>>>,
}

impl Pretend {
    pub fn with_radios(count: usize) -> Pretend {
        let radio =
            |n: usize| Adapter { iface: Iface(format!("wlan{n}")), phy: format!("phy{n}"), hotspot: true, free: true };
        Pretend { radios: (0..count).map(radio).collect(), spares: spare::View::pretend(), ..Pretend::default() }
    }

    fn call(&mut self, what: &str) -> Result<(), Fault> {
        self.calls += 1;
        if self.fail.contains(&(self.calls - 1)) { Err(Fault(format!("{what} failed (pretend)"))) } else { Ok(()) }
    }

    fn check(&self) {
        for ap in &self.on {
            let rules = self.rules.as_ref().and_then(|r| r.carries(ap.zone));
            assert_eq!(rules, Some(&ap.iface), "{:?} is on without its firewall rules", ap.zone);
        }
        let phy = |i: &Iface| self.radios.iter().find(|r| r.iface == *i).map(|r| r.phy.clone());
        if let [a, b] = &self.on[..] {
            assert_ne!(phy(&a.iface), phy(&b.iface), "two networks on one radio");
        }
    }
}

impl System for Pretend {
    fn adapters(&mut self) -> Result<Vec<Adapter>, Fault> {
        self.call("Looking for radios")?;
        Ok(self.radios.clone())
    }

    fn firewall(&mut self, plan: &Plan) -> Result<(), Fault> {
        self.call("Loading the firewall")?;
        self.rules = Some(plan.clone());
        self.check();
        Ok(())
    }

    fn up(&mut self, ap: &AccessPoint) -> Result<(), Fault> {
        self.call("Starting Wi-Fi")?;
        if !self.radios.iter().any(|r| r.iface == ap.iface) {
            return Err(Fault("That radio is gone.".into()));
        }
        self.on.retain(|o| o.zone != ap.zone);
        self.on.push(ap.clone());
        self.check();
        Ok(())
    }

    fn down(&mut self, zone: Zone) -> Result<(), Fault> {
        self.call("Stopping Wi-Fi")?;
        self.on.retain(|o| o.zone != zone);
        Ok(())
    }

    fn running(&mut self, zone: Zone) -> bool {
        self.on.iter().any(|o| o.zone == zone && self.radios.iter().any(|r| r.iface == o.iface))
    }

    fn crowd(&mut self, _: Zone) -> Option<Crowd> {
        self.crowd.lock().map_or(None, |crowd| *crowd)
    }

    fn revive(&mut self) -> Result<(), Fault> {
        self.revived += 1;
        self.radios.append(&mut self.asleep);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn password() -> Security {
        static KEY: std::sync::LazyLock<Psk> =
            std::sync::LazyLock::new(|| Psk::from_password("correct horse", Zone::Guest).unwrap());
        Security::Password(KEY.clone())
    }

    fn request(minutes: Option<u32>) -> Request {
        Request { security: password(), minutes, open_confirmed: false }
    }

    fn hub(radios: usize) -> Network<Pretend> {
        let n = Network::start(Pretend::with_radios(radios), Some(password()), true);
        assert_eq!(n.system.on.len(), 1);
        n
    }

    #[test]
    fn keys_match_the_wifi_standard() {
        // Test vectors from IEEE 802.11i, section H.4.
        let mut key = [0u8; 32];
        pbkdf2::pbkdf2_hmac::<sha1::Sha1>(b"password", b"IEEE", 4096, &mut key);
        assert_eq!(crate::hex(&key), "f42c6fc52df0ebef9ebb4b90b38a5f902e83fe1b135a70e23aed762e9710a12e");
        let derived = Psk::from_password("password", Zone::Guest).unwrap();
        assert_eq!(Psk::from_hex(&derived.0.to_uppercase()).unwrap(), derived);
        assert_eq!(format!("{derived:?}"), "Psk(hidden)");
        for bad in ["short", "contraseña larga", " spaces outside ", &"x".repeat(64)] {
            assert!(Psk::from_password(bad, Zone::Guest).is_none(), "{bad:?}");
        }
        assert!(Psk::from_password(&suggest_password(), Zone::Guest).is_some());
    }

    /// Phones only look for a welcome page on a network that seems to lead
    /// somewhere. Everywhere else they keep their own way to the internet.
    #[test]
    fn only_the_welcome_page_comes_with_a_gateway() {
        let ap = |zone, welcome| {
            let iface = Iface::new("wlan0").unwrap();
            AccessPoint { zone, iface, security: password(), welcome }.dnsmasq()
        };
        let lines = |text: &str| text.lines().filter(|l| l.contains("option:router")).map(str::to_string).collect();
        let router: Vec<Vec<String>> =
            [ap(Zone::Guest, true), ap(Zone::Guest, false), ap(Zone::Owner, false)].iter().map(|t| lines(t)).collect();
        assert_eq!(
            router,
            [["dhcp-option=option:router,192.168.50.1"], ["dhcp-option=option:router"], ["dhcp-option=option:router"]]
        );
    }

    #[test]
    fn the_short_name_is_the_hub_on_both_networks() {
        for (zone, welcome) in [(Zone::Guest, true), (Zone::Guest, false), (Zone::Owner, false)] {
            let iface = Iface::new("wlan0").unwrap();
            let text = AccessPoint { zone, iface, security: password(), welcome }.dnsmasq();
            let has = |line: &str| text.lines().any(|l| l == line);
            let here = zone.address();
            assert!(has(&format!("host-record=liferaft,{here}")) && has("local=/#/"), "{text}");
            assert!(has(&format!("dhcp-option=option:dns-server,{here}")), "{text}");
            // Any other name leads to the hub only for the welcome page.
            assert_eq!(has(&format!("address=/#/{here}")), welcome, "{text}");
        }
    }

    #[test]
    fn device_names_cannot_carry_rules() {
        for ok in ["wlan0", "wlx00c0caabcdef", "wlp1s0u1u2"] {
            assert!(Iface::new(ok).is_some(), "{ok}");
        }
        for bad in ["", "lo", "wlan0\"", "wlan0; drop", "a b", "0wlan", "abcdefghijklmnop", "wlan0\n"] {
            assert!(Iface::new(bad).is_none(), "{bad:?}");
        }
    }

    #[test]
    fn profile_matches_version_1() {
        let ap =
            AccessPoint { zone: Zone::Guest, iface: Iface::new("wlan0").unwrap(), security: password(), welcome: true };
        let text = ap.keyfile("00000000-0000-4000-8000-000000000000");
        for line in [
            "id=liferaft-guest",
            "ssid=Life Raft Guest",
            "ap-isolation=1",
            "autoconnect=false",
            "never-default=true",
            "address1=192.168.50.1/24",
            "key-mgmt=wpa-psk",
            "proto=rsn;",
        ] {
            assert!(text.lines().any(|l| l == line), "{line} missing from\n{text}");
        }
        assert!(!text.contains("correct horse"));
        let open = AccessPoint { security: Security::Open, ..ap }.keyfile("x");
        assert!(!open.contains("wifi-security"));
    }

    #[test]
    fn guests_only_ever_get_the_guest_page() {
        let plan = Plan { owner: Iface::new("wlan0"), guest: Iface::new("wlan1") };
        let text = plan.firewall();
        let guest = text.split("chain guest {").nth(1).unwrap().split("\n  }").next().unwrap();
        let accepts: Vec<_> = guest.lines().filter(|l| l.trim_end().ends_with("accept")).map(str::trim).collect();
        assert_eq!(
            accepts,
            [
                "udp sport 68 udp dport 67 accept",
                "ip saddr 192.168.50.0/24 ip daddr 192.168.50.1 meta l4proto { tcp, udp } th dport 53 accept",
                "ip saddr 192.168.50.0/24 ip daddr 192.168.50.1 tcp dport { 8090, 8091 } accept"
            ]
        );
        assert!(guest.trim_end().ends_with("counter drop"));
        assert!(text.contains("iifname { \"wlan0\", \"wlan1\" } counter drop"));
        let nothing = Plan::default().firewall();
        assert!(nothing.contains("192.168.50.1") && !nothing.contains("jump"));
    }

    #[test]
    fn one_radio_takes_turns() {
        let mut n = hub(1);
        assert_eq!(n.open_guests(&request(None), 0), Err(OpenError::NeedsEnd));
        n.open_guests(&request(Some(15)), 100).unwrap();
        assert_eq!(n.system.on.len(), 1);
        assert_eq!(n.system.on[0].zone, Zone::Guest);
        assert_eq!(n.status(160).guest.unwrap().seconds_left, Some(840));
        assert_eq!(n.tick(100 + 899), None);
        assert_eq!(n.tick(100 + 900), Some(Event::TimeUp));
        assert_eq!(n.system.on[0].zone, Zone::Owner);
        assert!(n.status(1001).guest.is_none());
    }

    #[test]
    fn two_radios_run_both() {
        let mut n = hub(2);
        n.open_guests(&request(None), 0).unwrap();
        let s = n.status(1_000_000);
        assert!(s.owner && s.two_radios);
        let on = GuestStatus { open: false, seconds_left: None, shares_radio: false, crowd: None };
        assert_eq!(s.guest.unwrap(), on);
        assert_eq!(n.tick(1_000_000), None);
        assert!(n.close_guests());
        assert_eq!(n.system.on.len(), 1);
    }

    #[test]
    fn open_wifi_needs_a_clear_yes() {
        let mut n = hub(1);
        let mut r = Request { security: Security::Open, minutes: Some(5), open_confirmed: false };
        assert_eq!(n.open_guests(&r, 0), Err(OpenError::ConfirmOpen));
        r.open_confirmed = true;
        n.open_guests(&r, 0).unwrap();
        assert!(n.status(0).guest.unwrap().open);
        r.minutes = Some(7);
        assert_eq!(n.open_guests(&r, 0), Err(OpenError::BadMinutes));
        assert!(n.status(0).guest.is_some(), "a refused request changes nothing");
    }

    #[test]
    fn an_unplugged_guest_radio_ends_the_session() {
        let mut n = hub(2);
        n.open_guests(&request(None), 0).unwrap();
        let radio = n.system.radios.pop().unwrap();
        assert_eq!(n.tick(1), None);
        assert_eq!(n.tick(30), None);
        // Somebody only moved it to another socket.
        n.system.radios.push(radio);
        assert_eq!(n.tick(33), Some(Event::GuestBack));
        assert_eq!(n.tick(200), None);
        n.system.radios.pop();
        assert_eq!(n.tick(203), None);
        assert_eq!(n.tick(263), Some(Event::GuestLost));
        assert!(n.status(263).owner);
        // Without a second radio, an endless session isn't possible any more.
        assert_eq!(n.open_guests(&request(None), 264), Err(OpenError::NeedsEnd));
    }

    #[test]
    fn the_owner_gets_the_only_radio_that_is_left() {
        let mut n = hub(2);
        n.open_guests(&request(None), 0).unwrap();
        n.system.radios.remove(0);
        n.system.on.retain(|o| o.zone == Zone::Guest);
        let lost = (1..50).map(|i| i * 3).find(|now| n.tick(*now) == Some(Event::GuestLost));
        assert!(lost.is_some_and(|now| (50..90).contains(&now)), "{lost:?}");
        let s = n.status(200);
        assert!(s.owner && s.guest.is_none() && !s.two_radios);
        assert_eq!(n.system.on[0].iface.to_string(), "wlan1");
    }

    #[test]
    fn guest_wifi_that_stumbles_goes_on() {
        let mut n = hub(1);
        n.open_guests(&request(Some(15)), 0).unwrap();
        *n.system.crowd.lock().unwrap() = Some(Crowd { now: 18, most: Some(19) });
        n.tick(1);
        assert!(n.status(1).guest.unwrap().crowd.unwrap().nearly_full(false));
        n.system.on.clear();
        assert_eq!(n.tick(100), Some(Event::GuestBack));
        assert_eq!(n.status(100).guest.unwrap().seconds_left, Some(800), "only for the rest of the time");
        assert_eq!(n.tick(103), None);
        n.system.on.clear();
        assert_eq!(n.tick(130), Some(Event::GuestBack));
        // A radio that doesn't come back within a minute.
        n.system.on.clear();
        n.system.asleep = std::mem::take(&mut n.system.radios);
        let lost = (134..).step_by(3).find(|now| n.tick(*now) == Some(Event::GuestLost));
        assert_eq!(lost, Some(161));
        n.system.radios = std::mem::take(&mut n.system.asleep);
        n.tick(200);
        let s = n.status(200);
        assert!(s.owner && s.guest.is_none());
    }

    #[test]
    fn a_full_network_needs_some_room_again() {
        let crowd = |now| Crowd { now, most: Some(19) };
        assert!(!crowd(16).nearly_full(false) && crowd(17).nearly_full(false));
        assert!(crowd(14).nearly_full(true) && !crowd(13).nearly_full(true));
        assert!(!Crowd { now: 40, most: None }.nearly_full(true));
    }

    #[test]
    fn radios_that_hang_are_turned_off_and_on_again() {
        let mut n = hub(1);
        n.system.asleep = std::mem::take(&mut n.system.radios);
        n.system.on.clear();
        let back = (0..100).map(|i| i * 3).find(|now| n.tick(*now) == Some(Event::OwnerRestored));
        assert!(back.is_some_and(|now| now < 60), "{back:?}");
        assert_eq!(n.system.revived, 1);
        assert!(n.status(300).owner);
        // A radio that is really gone isn't asked for all the time.
        n.system.radios.clear();
        n.system.on.clear();
        let hopeless: Vec<u64> =
            (0..700).map(|i| 1000 + i * 3).filter(|now| n.tick(*now) == Some(Event::Hopeless)).collect();
        assert_eq!(hopeless, [1600, 2200, 2800]);
        assert!((5..=9).contains(&n.system.revived), "{}", n.system.revived);
        // Another network on one of the radios is worth more than that.
        n.system.radios = Pretend::with_radios(1).radios;
        n.system.radios[0].free = false;
        let before = n.system.revived;
        for i in 0..400 {
            assert_ne!(n.tick(4000 + i * 3), Some(Event::Hopeless));
        }
        assert_eq!(n.system.revived, before);
        // A hub that never had Wi-Fi isn't restarted for it.
        let mut n = Network::start(Pretend::with_radios(0), Some(password()), true);
        assert!((0..900).all(|i| matches!(n.tick(i * 3), None | Some(Event::Revived))));
    }

    #[test]
    fn home_wifi_is_left_alone() {
        let mut system = Pretend::with_radios(2);
        system.radios[0].free = false;
        let n = Network::start(system, Some(password()), true);
        assert_eq!(n.system.on[0].iface.to_string(), "wlan1");
        let mut system = Pretend::with_radios(1);
        system.radios[0].free = false;
        let mut n = Network::start(system, Some(password()), true);
        assert!(n.system.on.is_empty());
        assert_eq!(n.open_guests(&request(Some(5)), 0), Err(OpenError::NoRadio));
        assert!(n.status(0).trouble.is_some());
    }

    #[test]
    fn a_new_choice_replaces_the_old_one() {
        let mut n = hub(1);
        n.open_guests(&request(Some(5)), 0).unwrap();
        n.open_guests(&Request { security: Security::Open, minutes: Some(60), open_confirmed: true }, 10).unwrap();
        assert_eq!(
            n.status(10).guest.unwrap(),
            GuestStatus { open: true, seconds_left: Some(3600), shares_radio: true, crowd: None }
        );
    }

    /// Breaks every step in turn, and every pair of steps, and checks that the
    /// owner always gets back in and no network is ever left unguarded.
    #[test]
    fn every_failure_ends_with_the_owner_back() {
        let mut tried = 0;
        for radios in [1, 2] {
            for first in 0..30 {
                for second in first..30 {
                    let mut n = hub(radios);
                    let base = n.system.calls;
                    n.system.fail = vec![base + first, base + second];
                    for step in 0..6u64 {
                        let now = step * 200;
                        match step {
                            0 => drop(n.open_guests(&request(Some(5)), now)),
                            3 => drop(n.open_guests(&request(Some(15)), now)),
                            5 => drop(n.close_guests()),
                            _ => drop(n.tick(now)),
                        }
                        // Whatever is on is guarded. `check` panics otherwise.
                        n.system.check();
                    }
                    for i in 0..40 {
                        n.tick(5_000 + i);
                    }
                    n.system.fail.clear();
                    n.tick(6_000);
                    n.tick(6_001);
                    let s = n.status(6_002);
                    assert!(
                        s.owner && s.guest.is_none() && s.trouble.is_none(),
                        "{radios} radios, {first} and {second}: {s:?}"
                    );
                    assert_eq!(n.system.on.len(), 1);
                    tried += 1;
                }
            }
        }
        assert_eq!(tried, 930);
    }

    #[test]
    fn a_hub_without_a_private_password_can_still_share() {
        let mut n = Network::start(Pretend::with_radios(1), None, true);
        assert!(n.system.on.is_empty());
        n.open_guests(&request(None), 0).unwrap();
        assert!(n.status(0).guest.is_some());
        assert!(n.close_guests());
        n.set_owner(password()).unwrap();
        assert!(n.status(1).owner);
    }
}
