//! Writes the network settings to a folder, so that `tools/test-network.sh`
//! can try them with the real nft and dnsmasq.

use liferaft_core::net::{AccessPoint, Iface, Plan, Security, Zone};

fn main() -> std::io::Result<()> {
    let dir = std::path::PathBuf::from(std::env::args().nth(1).expect("a folder to write to"));
    let (owner, guest) = (Iface::new("wlan0").unwrap(), Iface::new("wlan1").unwrap());
    let ap =
        |zone, iface: &Iface, welcome| AccessPoint { zone, iface: iface.clone(), security: Security::Open, welcome };
    let plan = |owner, guest| Plan { owner, guest }.firewall();
    std::fs::write(dir.join("both.nft"), plan(Some(owner.clone()), Some(guest.clone())))?;
    std::fs::write(dir.join("owner-only.nft"), plan(Some(owner.clone()), None))?;
    std::fs::write(dir.join("nothing.nft"), plan(None, None))?;
    std::fs::write(dir.join("guest.dnsmasq"), ap(Zone::Guest, &guest, true).dnsmasq())?;
    std::fs::write(dir.join("guest-quiet.dnsmasq"), ap(Zone::Guest, &guest, false).dnsmasq())?;
    std::fs::write(dir.join("owner.dnsmasq"), ap(Zone::Owner, &owner, false).dnsmasq())
}
