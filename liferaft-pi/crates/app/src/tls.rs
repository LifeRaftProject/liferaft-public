//! The certificate that encrypts the dashboard.
//!
//! No public authority can vouch for a device that is never online, so the hub
//! makes an authority of its own at the first start. An owner who installs it
//! on a phone sees no more warnings there. It can only vouch for this hub's
//! own addresses, so nobody could use it for a bank's website, even with a
//! stolen card.

use liferaft_core::keep::{self, Found};
use liferaft_core::net::{LONG_NAME, SHORT_NAME, Zone};
use rcgen::{
    BasicConstraints, CertificateParams, CidrSubnet, DnType, ExtendedKeyUsagePurpose, GeneralSubtree, IsCa, Issuer,
    KeyPair, KeyUsagePurpose, NameConstraints, date_time_ymd,
};
use rustls::crypto::{CryptoProvider, ring};
use rustls::pki_types::pem::PemObject;
use rustls::pki_types::{CertificateDer, PrivateKeyDer};
use rustls::server::{ClientHello, ResolvesServerCert, ServerConfig};
use rustls::sign::CertifiedKey;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::error::Error;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};

const DAY: i64 = 24 * 3600;
/// iPhones accept no more than 825 days.
const DAYS: i64 = 800;

#[derive(Clone, Serialize, Deserialize)]
struct Saved {
    authority: String,
    authority_key: String,
    site: String,
    site_key: String,
    /// When the site's certificate ends, in seconds since 1970.
    until: i64,
}

pub struct Certificates {
    path: PathBuf,
    provider: Arc<CryptoProvider>,
    saved: RwLock<Saved>,
    current: RwLock<Arc<CertifiedKey>>,
}

impl std::fmt::Debug for Certificates {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Certificates(hidden)")
    }
}

impl ResolvesServerCert for Certificates {
    fn resolve(&self, _: ClientHello<'_>) -> Option<Arc<CertifiedKey>> {
        Some(Arc::clone(&self.current.read().unwrap_or_else(|e| e.into_inner())))
    }
}

type Made<T> = Result<T, Box<dyn Error>>;

/// The library marks this choice as old because it doesn't protect against
/// the quantum computers of the future. A private Wi-Fi can do without that,
/// and the newer one would need a lot of C code on the Pi.
#[allow(deprecated)]
fn encryption() -> CryptoProvider {
    ring::default_provider()
}

fn day(seconds: i64) -> Made<time::OffsetDateTime> {
    let date = jiff::tz::TimeZone::UTC.to_datetime(jiff::Timestamp::from_second(seconds)?).date();
    Ok(date_time_ymd(date.year().into(), date.month().unsigned_abs(), date.day().unsigned_abs()))
}

/// The authority's description. The same every time, except for its name.
fn authority(name: &str) -> CertificateParams {
    let mut p = CertificateParams::default();
    p.distinguished_name.push(DnType::CommonName, name);
    p.not_before = date_time_ymd(2026, 1, 1);
    p.not_after = date_time_ymd(2046, 1, 1);
    p.is_ca = IsCa::Ca(BasicConstraints::Constrained(0));
    p.key_usages = vec![KeyUsagePurpose::KeyCertSign, KeyUsagePurpose::CrlSign];
    let [a, b, c, _] = Zone::Owner.address().octets();
    p.name_constraints = Some(NameConstraints {
        permitted_subtrees: vec![
            GeneralSubtree::DnsName(LONG_NAME.into()),
            GeneralSubtree::DnsName(SHORT_NAME.into()),
            GeneralSubtree::IpAddress(CidrSubnet::V4([a, b, c, 0], [255, 255, 255, 0])),
        ],
        excluded_subtrees: vec![],
    });
    p
}

impl Saved {
    fn new(now: i64) -> Made<Saved> {
        let key = KeyPair::generate()?;
        let name = format!("Life Raft hub {}", liferaft_core::hex(&liferaft_core::random::<3>()));
        let authority = authority(&name).self_signed(&key)?.pem();
        let empty = String::new();
        let mut saved =
            Saved { authority, authority_key: key.serialize_pem(), site: empty.clone(), site_key: empty, until: 0 };
        saved.renew(&name, now)?;
        Ok(saved)
    }

    /// Makes a fresh certificate for the site, signed by the same authority.
    fn renew(&mut self, name: &str, now: i64) -> Made<()> {
        let issuer = Issuer::new(authority(name), KeyPair::from_pem(&self.authority_key)?);
        let key = KeyPair::generate()?;
        let mut names = vec![Zone::Owner.address().to_string(), LONG_NAME.to_string()];
        if self.has_short_name() {
            names.push(SHORT_NAME.into());
        }
        let mut p = CertificateParams::new(names)?;
        p.distinguished_name.push(DnType::CommonName, "Life Raft dashboard");
        p.key_usages = vec![KeyUsagePurpose::DigitalSignature];
        p.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
        p.use_authority_key_identifier_extension = true;
        self.until = now + (DAYS - 1) * DAY;
        (p.not_before, p.not_after) = (day(now - DAY)?, day(self.until)?);
        (self.site, self.site_key) = (p.signed_by(&key, &issuer)?.pem(), key.serialize_pem());
        Ok(())
    }

    /// Whether the authority may vouch for the short name. One from before
    /// 2.0.0-beta.4 can't. It stays anyway, because with a new one every phone
    /// that trusts the old one would show warnings again.
    fn has_short_name(&self) -> bool {
        // A name in a certificate is a mark, the length and the letters.
        let name = [&[0x82, SHORT_NAME.len() as u8], SHORT_NAME.as_bytes()].concat();
        let der = CertificateDer::from_pem_slice(self.authority.as_bytes());
        der.is_ok_and(|der| der.windows(name.len()).any(|w| w == name))
    }

    /// The name is read back from the certificate, so that it stays the same.
    fn name(&self) -> Made<String> {
        let der = CertificateDer::from_pem_slice(self.authority.as_bytes())?;
        let start = b"Life Raft hub ";
        let at = der.windows(start.len()).position(|w| w == start).ok_or("the certificate has no name")?;
        Ok(String::from_utf8(der[at..at + start.len() + 6].to_vec())?)
    }

    fn certified(&self, provider: &CryptoProvider) -> Made<Arc<CertifiedKey>> {
        let chain = [&self.site, &self.authority].map(|pem| CertificateDer::from_pem_slice(pem.as_bytes()));
        let [site, authority] = chain;
        let key = PrivateKeyDer::from_pem_slice(self.site_key.as_bytes())?;
        Ok(Arc::new(CertifiedKey::from_der(vec![site?, authority?], key, provider)?))
    }
}

/// Whether these bytes from a backup are a set of certificates.
pub fn usable(bytes: &[u8]) -> bool {
    serde_json::from_slice::<Saved>(bytes).is_ok_and(|saved| saved.certified(&encryption()).is_ok())
}

impl Certificates {
    pub fn open(state: &Path, now: i64) -> Made<Certificates> {
        let path = state.join("certificates.json");
        let mut provider = encryption();
        // The Pi 4 has no fast AES, and this one is quicker without it.
        provider.cipher_suites.sort_by_key(|s| !format!("{:?}", s.suite()).contains("CHACHA20"));
        let known = keep::load_json::<Saved>(&path).unwrap_or(Found::Nothing).into_option();
        let usable = known.and_then(|saved| Some((saved.certified(&provider).ok()?, saved)));
        let (current, saved) = match usable {
            Some(both) => both,
            None => {
                let saved = Saved::new(now)?;
                keep::save_json(&path, &saved, true)?;
                (saved.certified(&provider)?, saved)
            }
        };
        let made = Certificates {
            path,
            provider: Arc::new(provider),
            saved: RwLock::new(saved),
            current: RwLock::new(current),
        };
        made.renew_if_due(now);
        Ok(made)
    }

    /// Call now and then. Two months before the end is early enough, also for
    /// a hub that is only switched on a few times a year.
    pub fn renew_if_due(&self, now: i64) {
        let mut saved = self.saved.read().unwrap_or_else(|e| e.into_inner()).clone();
        if now < saved.until - 60 * DAY {
            return;
        }
        let renewed = saved.name().and_then(|name| {
            saved.renew(&name, now)?;
            let current = saved.certified(&self.provider)?;
            keep::save_json(&self.path, &saved, true)?;
            Ok(current)
        });
        match renewed {
            Ok(current) => {
                *self.current.write().unwrap_or_else(|e| e.into_inner()) = current;
                *self.saved.write().unwrap_or_else(|e| e.into_inner()) = saved;
            }
            Err(e) => eprintln!("the certificate could not be renewed: {e}"),
        }
    }

    pub fn server(self: &Arc<Self>) -> Made<Arc<ServerConfig>> {
        let mut config = ServerConfig::builder_with_provider(Arc::clone(&self.provider))
            .with_safe_default_protocol_versions()?
            .with_no_client_auth()
            .with_cert_resolver(Arc::clone(self) as Arc<dyn ResolvesServerCert>);
        config.ignore_client_order = true;
        Ok(Arc::new(config))
    }

    /// The certificate to install on the owner's devices.
    pub fn authority(&self) -> Vec<u8> {
        let saved = self.saved.read().unwrap_or_else(|e| e.into_inner());
        CertificateDer::from_pem_slice(saved.authority.as_bytes()).map(|d| d.to_vec()).unwrap_or_default()
    }

    /// Whether a phone that trusts the hub sees no warning at https://liferaft/.
    pub fn has_short_name(&self) -> bool {
        self.saved.read().unwrap_or_else(|e| e.into_inner()).has_short_name()
    }

    /// Phones show the same numbers when they install it.
    pub fn fingerprint(&self) -> String {
        Sha256::digest(self.authority()).iter().map(|b| format!("{b:02X}")).collect::<Vec<_>>().join(":")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rustls::client::WebPkiServerVerifier;
    use rustls::client::danger::ServerCertVerifier;
    use rustls::pki_types::{ServerName, UnixTime};
    use std::time::Duration;

    const NOW: i64 = 1_798_000_000;

    /// What a phone that has the authority installed thinks of the hub.
    fn accepts(c: &Certificates, name: &str, at: i64) -> bool {
        let mut roots = rustls::RootCertStore::empty();
        roots.add(c.authority().into()).unwrap();
        let provider = Arc::new(encryption());
        let phone = WebPkiServerVerifier::builder_with_provider(Arc::new(roots), provider).build().unwrap();
        let key = c.current.read().unwrap().clone();
        let name = ServerName::try_from(name.to_string()).unwrap();
        let time = UnixTime::since_unix_epoch(Duration::from_secs(at as u64));
        phone.verify_server_cert(&key.cert[0], &[], &name, &[], time).is_ok()
    }

    #[test]
    fn a_phone_with_the_authority_sees_no_warning() {
        let dir = tempfile::tempdir().unwrap();
        let c = Certificates::open(dir.path(), NOW).unwrap();
        for name in ["192.168.51.1", LONG_NAME, SHORT_NAME] {
            assert!(accepts(&c, name, NOW), "{name}");
            assert!(accepts(&c, name, NOW + (DAYS - 3) * DAY));
            assert!(!accepts(&c, name, NOW + (DAYS + 1) * DAY));
        }
        assert!(!accepts(&c, "192.168.50.1", NOW) && !accepts(&c, "example.com", NOW) && c.has_short_name());
        assert_eq!(c.fingerprint().len(), 95);
    }

    #[test]
    fn the_authority_cannot_vouch_for_other_websites() {
        let dir = tempfile::tempdir().unwrap();
        let c = Certificates::open(dir.path(), NOW).unwrap();
        let saved = c.saved.read().unwrap().clone();
        let issuer = Issuer::new(authority(&saved.name().unwrap()), KeyPair::from_pem(&saved.authority_key).unwrap());
        let key = KeyPair::generate().unwrap();
        let mut p = CertificateParams::new(["example.com".to_string()]).unwrap();
        p.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
        let site = p.signed_by(&key, &issuer).unwrap().pem();
        let stolen = Saved { site, site_key: key.serialize_pem(), ..saved };
        *c.current.write().unwrap() = stolen.certified(&c.provider).unwrap();
        assert!(!accepts(&c, "example.com", NOW));
    }

    /// A hub from before 2.0.0-beta.4: its phones trust an authority that has
    /// no short name, so its certificate must not have it either.
    #[test]
    fn an_older_authority_stays_and_keeps_its_names() {
        let dir = tempfile::tempdir().unwrap();
        let key = KeyPair::generate().unwrap();
        let mut old = authority("Life Raft hub 0a1b2c");
        old.name_constraints.as_mut().unwrap().permitted_subtrees.remove(1);
        let authority = old.self_signed(&key).unwrap().pem();
        let empty = String::new();
        let mut saved =
            Saved { authority, authority_key: key.serialize_pem(), site: empty.clone(), site_key: empty, until: 0 };
        saved.renew("Life Raft hub 0a1b2c", NOW).unwrap();
        keep::save_json(&dir.path().join("certificates.json"), &saved, true).unwrap();
        let c = Certificates::open(dir.path(), NOW).unwrap();
        assert!(!c.has_short_name() && c.saved.read().unwrap().authority == saved.authority);
        for at in [NOW, NOW + 1100 * DAY] {
            c.renew_if_due(at);
            assert!(accepts(&c, "192.168.51.1", at) && accepts(&c, LONG_NAME, at) && !accepts(&c, SHORT_NAME, at));
        }
    }

    #[test]
    fn a_renewal_keeps_the_authority() {
        let dir = tempfile::tempdir().unwrap();
        let c = Certificates::open(dir.path(), NOW).unwrap();
        let (first, print) = (c.current.read().unwrap().cert[0].clone(), c.fingerprint());
        c.renew_if_due(NOW + 100 * DAY);
        assert_eq!(c.current.read().unwrap().cert[0], first, "not yet");
        // Three years in a drawer.
        let later = NOW + 1100 * DAY;
        c.renew_if_due(later);
        assert_ne!(c.current.read().unwrap().cert[0], first);
        assert!(accepts(&c, LONG_NAME, later) && c.fingerprint() == print);
        let again = Certificates::open(dir.path(), later).unwrap();
        assert!(accepts(&again, LONG_NAME, later) && again.fingerprint() == print);
        // Damaged for good: a new one, instead of no dashboard at all.
        for name in ["certificates.json", ".certificates.json.before"] {
            std::fs::write(dir.path().join(name), "junk").unwrap();
        }
        assert_ne!(Certificates::open(dir.path(), later).unwrap().fingerprint(), print);
    }
}
