//! Tools for the owner's computer: the key for updates, update files, records
//! of releases, a way back in when the password is forgotten, the settings for
//! a new card and the list of places on the maps. None of these ever run on
//! the hub.

use crate::web::Site;
use crate::{Args, Outcome};
use ed25519_dalek::{Signature, Signer, SigningKey, Verifier, VerifyingKey};
use liferaft_core::access::Proof;
use liferaft_core::control::FirstStart;
use liferaft_core::net::{Psk, SHORT_NAME, Zone, suggest_password};
use liferaft_core::places::Maker;
use liferaft_core::qr;
use liferaft_core::tiles::{Map, STREETS};
use liferaft_core::{hex, random, rescue, unhex, update};
use minijinja::context;
use sha2::{Digest, Sha256};
use std::error::Error;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

/// Makes the pair of keys for updates. Never replaces one, because the hubs
/// out there only know the old one.
pub fn new_key(args: &Args) -> Outcome {
    let folder = args.need("--out")?;
    let (private, public) = (folder.join("updates.private"), folder.join("updates.key"));
    if private.exists() {
        println!("The key is there already.");
    } else {
        fs::create_dir_all(&folder)?;
        let mut file = fs::OpenOptions::new().write(true).create_new(true).open(&private)?;
        file.write_all(hex(&random::<32>()).as_bytes())?;
        file.sync_all()?;
    }
    let key = signing_key(&private)?;
    fs::write(&public, format!("{}\n", hex(key.verifying_key().as_bytes())))?;
    println!("Keep updates.private to yourself. Whoever has it can change your hub.");
    Ok(())
}

fn signing_key(path: &Path) -> Result<SigningKey, Box<dyn Error>> {
    let bytes = unhex(fs::read_to_string(path)?.trim()).ok_or("that is not a key")?;
    Ok(SigningKey::from_bytes(&bytes.try_into().map_err(|_| "that is not a key")?))
}

/// Signs a layer, so that the hub accepts it.
pub fn pack_update(args: &Args) -> Outcome {
    let text = |name: &str| args.value(name).ok_or_else(|| format!("{name} is missing"));
    let layer = fs::read(args.need("--layer")?)?;
    let key = signing_key(&args.need("--key")?)?;
    let to = args.need("--out")?;
    let version = text("--version")?;
    let news = args.value("--news").unwrap_or_else(|| crate::web::changes(&version).join("\n"));
    update::make(&layer, &version, &text("--base")?, &news, &key, &mut fs::File::create(&to)?)?;
    println!("{}", to.display());
    Ok(())
}

fn public_key(path: &Path) -> Result<VerifyingKey, Box<dyn Error>> {
    let bytes = unhex(fs::read_to_string(path)?.trim()).ok_or("that is not a key")?;
    Ok(VerifyingKey::from_bytes(&bytes.try_into().map_err(|_| "that is not a key")?)?)
}

/// Looks at an update file the way a hub does, and says what is in it.
pub fn check_update(args: &Args) -> Outcome {
    let (file, key) = (fs::File::open(args.need("--file")?)?, public_key(&args.need("--key")?)?);
    let (manifest, mut rest) = update::open(file, &key).map_err(|why| format!("a hub would refuse this: {why:?}"))?;
    let mut layer = Vec::new();
    rest.read_to_end(&mut layer)?;
    if layer.len() as u64 != manifest.bytes || hex(&Sha256::digest(&layer)) != manifest.sha256 {
        return Err("this update is damaged".into());
    }
    println!("{}", serde_json::to_string(&manifest)?);
    Ok(())
}

/// What the record of a release calls itself (see `tools/release.py`).
const RELEASE: &str = "Life Raft release 1";

/// The record of a release, and where its signature is. It is signed with the
/// key for updates. A hub never takes one for the other: what an update signs
/// is a single line, and it calls itself something else.
fn release(args: &Args) -> Result<(Vec<u8>, PathBuf), Box<dyn Error>> {
    let file = args.need("--file")?;
    let record = fs::read(&file)?;
    let said: serde_json::Value = serde_json::from_slice(&record)?;
    if said["what"] != RELEASE || !record.ends_with(b"\n}\n") {
        return Err("this is no record of a release".into());
    }
    let mut beside = file.into_os_string();
    beside.push(".sig");
    Ok((record, beside.into()))
}

pub fn sign_release(args: &Args) -> Outcome {
    let (record, beside) = release(args)?;
    let signature = signing_key(&args.need("--key")?)?.sign(&record);
    Ok(fs::write(beside, format!("{}\n", hex(&signature.to_bytes())))?)
}

pub fn check_release(args: &Args) -> Outcome {
    let (record, beside) = release(args)?;
    let signature = unhex(fs::read_to_string(beside)?.trim()).ok_or("that is not a signature")?;
    let wrong = "this record was changed, or somebody else has signed it";
    Ok(public_key(&args.need("--key")?)?.verify(&record, &Signature::from_slice(&signature)?).map_err(|_| wrong)?)
}

/// Makes the file with which the owner chooses a new dashboard password when
/// the old one and all recovery codes are gone. The password that goes with it
/// is only shown here.
pub fn new_password(args: &Args) -> Outcome {
    let (folder, key) = (args.need("--out")?, signing_key(&args.need("--key")?)?);
    let (code, file) = rescue::make(&key);
    fs::write(folder.join(rescue::NAME), file)?;
    println!("{code}");
    Ok(())
}

/// Lists the streets and places on the maps, so that people can search them.
pub fn new_places(args: &Args) -> Outcome {
    let to = args.need("--out")?;
    fs::create_dir_all(&to)?;
    for entry in fs::read_dir(args.need("--maps")?)? {
        let path = entry?.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()?.strip_suffix(".pmtiles")) else { continue };
        let map = Map::open(&path)?;
        let zoom = map.zooms.1;
        let mut maker = Maker::default();
        map.each(zoom, |x, y, square| maker.square(zoom, x, y, square, zoom < STREETS))?;
        let to = to.join(format!("map-{name}.txt"));
        let many = write_places(&to, |out| maker.finish(out))?;
        println!("{many} streets and places in {}", to.display());
    }
    Ok(())
}

/// A shelf may still have a hard link to the old list. Never truncate it.
fn write_places(to: &Path, write: impl FnOnce(&mut dyn Write) -> std::io::Result<usize>) -> std::io::Result<usize> {
    use std::io::{BufWriter, Error, ErrorKind};
    use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};

    let folder = to.parent().ok_or_else(|| Error::other("missing output folder"))?;
    let directory = fs::File::open(folder)?;
    let mut options = fs::OpenOptions::new();
    match fs::symlink_metadata(to) {
        Ok(meta) if meta.is_file() => {
            // Require the same write access as before, without truncating the file.
            fs::OpenOptions::new().write(true).open(to)?;
            options.mode(meta.permissions().mode() & 0o666);
        }
        Ok(_) => return Err(Error::other("expected a regular place list")),
        Err(e) if e.kind() == ErrorKind::NotFound => (),
        Err(e) => return Err(e),
    }
    let draft = folder.join(format!(".places-{}.tmp", hex(&random::<16>())));
    let file = options.write(true).create_new(true).open(&draft)?;
    let result = (|| {
        let mut out = BufWriter::new(file);
        let count = write(&mut out)?;
        out.into_inner().map_err(|e| e.into_error())?.sync_all()?;
        fs::rename(&draft, to)?;
        Ok(count)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&draft);
        return result;
    }
    // The new name is visible now. A directory sync failure is not a rollback.
    directory.sync_all().map_err(|e| Error::other(format!("place list replaced but directory sync failed: {e}")))?;
    result
}

/// Makes the settings for the first start of a new card. The card only gets
/// hashes. The passwords are shown here once, for writing down, or go onto a
/// sheet for printing.
pub fn new_setup(args: &Args) -> Outcome {
    let folder = args.need("--out")?;
    fs::create_dir_all(&folder)?;
    let mut lines = Vec::new();
    let mut first = FirstStart::default();
    #[cfg(old)]
    if let Some(root) = args.folder("--from-v1") {
        let old = crate::old::read(&root);
        first = old.first;
        // No passwords in there, so it is said with a sheet too.
        old.news.iter().for_each(|l| println!("{l}"));
        if let Some(vault) = old.vault {
            // The way the hub keeps it, with a checksum in front.
            liferaft_core::keep::save(&folder.join("vault.kdbx"), &vault, true)?;
        }
    }
    let (mut wifi_password, mut code) = (None, None);
    if first.device.private_wifi.is_none() {
        let password = suggest_password();
        first.device.private_wifi = Psk::from_password(&password, Zone::Owner);
        lines.push(format!("Private Wi-Fi \"{}\", password: {password}", Zone::Owner.ssid()));
        wifi_password = Some(password);
    }
    if let Some(path) = args.folder("--maintenance-key") {
        first.device.maintenance = fs::read_to_string(path)?.lines().map(str::to_string).collect();
    }
    if first.owner.owner.is_none() {
        // Good until it is used, because the hub's clock isn't set yet.
        let (once, proof) = Proof::one_time(0);
        first.owner.owner = Some(Proof { until: i64::MAX, ..proof });
        lines.push(format!("Dashboard https://{}/, first password: {once}", Zone::Owner.address()));
        code = Some(once);
    }
    fs::write(folder.join("setup-device.json"), serde_json::to_vec_pretty(&first.device)?)?;
    fs::write(folder.join("setup-owner.json"), serde_json::to_vec_pretty(&first.owner)?)?;
    let Some(sheet) = args.folder("--sheet") else {
        lines.iter().for_each(|l| println!("{l}"));
        return Ok(());
    };
    let (ssid, address) = (Zone::Owner.ssid(), Zone::Owner.address().to_string());
    let join = wifi_password.as_ref().and_then(|p| qr::svg(&qr::wifi(ssid, Some(p)), "Code to join the private Wi-Fi"));
    let door_qr = qr::svg(&format!("http://{address}"), "Code to open the dashboard");
    let maintenance = !first.device.maintenance.is_empty();
    let more =
        context! { ssid, address, short => SHORT_NAME, wifi_password, wifi_qr => join, code, door_qr, maintenance };
    fs::write(&sheet, Site::load(None)?.render("sheet.html", more)?)?;
    println!("The next steps, with the passwords, are in {}", sheet.display());
    Ok(())
}

/// Loads every word, guide and template, and says which ones they are.
pub fn check() -> Outcome {
    let site = Site::load(None)?;
    println!("Everything is complete.\nversion {}\ncontent {}", env!("CARGO_PKG_VERSION"), site.content_version());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(folder: &Path, words: &[&str]) -> Args {
        let full = |w: &&str| if w.starts_with("--") { w.to_string() } else { folder.join(w).display().to_string() };
        Args::from(words.iter().map(full).collect::<Vec<_>>())
    }

    #[test]
    fn places_rebuild_discards_interrupted_output_and_can_retry() {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("map-bay.txt");
        let interrupt = || write_places(&target, |out| {
            out.write_all(b"partial")?;
            out.flush()?;
            Err(std::io::Error::other("interrupted"))
        });
        assert!(interrupt().is_err());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);

        let original = b"Life Raft places 1\n";
        fs::write(&target, original).unwrap();
        fs::set_permissions(&target, fs::Permissions::from_mode(0o600)).unwrap();
        let mut reader = fs::File::open(&target).unwrap();
        assert!(interrupt().is_err());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
        assert_eq!(fs::read(&target).unwrap(), original);
        assert_eq!(fs::metadata(&target).unwrap().ino(), reader.metadata().unwrap().ino());

        let next = b"Life Raft places 1\n bay\t\ttown\t44.61250\t-32.34560\tBay\t\n";
        assert_eq!(write_places(&target, |out| { out.write_all(next)?; Ok(1) }).unwrap(), 1);
        assert_eq!(fs::read(&target).unwrap(), next);
        assert_eq!(fs::metadata(&target).unwrap().permissions().mode() & 0o777, 0o600);
        let mut old = Vec::new();
        reader.read_to_end(&mut old).unwrap();
        assert_eq!(old, original);
    }

    #[test]
    fn places_rebuild_leaves_a_symlink_alone() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("map-bay.txt");
        let other = dir.path().join("other");
        fs::write(&other, b"unchanged").unwrap();
        std::os::unix::fs::symlink(&other, &target).unwrap();
        assert!(write_places(&target, |_| Ok(0)).is_err());
        assert_eq!(fs::read_link(&target).unwrap(), other);
        assert_eq!(fs::read(&other).unwrap(), b"unchanged");
    }

    #[test]
    fn places_rebuild_keeps_the_previous_hard_link() {
        use liferaft_core::{places::NOWHERE, square, tiles};
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let maps = root.join("maps");
        fs::create_dir(&maps).unwrap();
        let file = maps.join("bay.pmtiles");
        let target = root.join("text/map-bay.txt");
        let held = root.join("previous.txt");
        let options = args(root, &["--maps", "maps", "--out", "text"]);
        let build = |name: &str| {
            let (x, y, ..) = tiles::square(15, NOWHERE.lat, NOWHERE.lon);
            let tags = [("kind", "hospital"), ("name", name)];
            let tile = square::pretend(15, x, y, &[("pois", square::Shape::Points, &tags, &[NOWHERE])]);
            fs::write(&file, tiles::pretend(&[(15, x, y, tile)])).unwrap();
            new_places(&options).unwrap();
        };
        build("Juniper Hospital");
        let old = fs::read_to_string(&target).unwrap();
        assert!(old.contains("Juniper Hospital"));
        fs::hard_link(&target, &held).unwrap();
        fs::write(&file, b"incomplete").unwrap();
        assert!(new_places(&options).is_err());
        assert_eq!(fs::read_to_string(&target).unwrap(), old);
        build("Willow Hospital");
        let fresh = fs::read_to_string(&target).unwrap();
        assert!(fresh.contains("Willow Hospital") && !fresh.contains("Juniper Hospital"));
        assert_eq!(fs::read_to_string(&held).unwrap(), old);
    }

    #[test]
    fn a_release_has_a_signature_that_no_hub_takes_for_an_update() {
        let dir = tempfile::tempdir().unwrap();
        let at = |name: &str| dir.path().join(name);
        for folder in ["ours", "strange"] {
            new_key(&args(dir.path(), &["--out", folder])).unwrap();
        }
        let ours = ["--file", "manifest.json", "--key", "ours/updates.key"];
        fs::write(at("manifest.json"), "{\n \"what\": \"Life Raft release 1\",\n \"version\": \"2.0.0\"\n}\n").unwrap();
        assert!(check_release(&args(dir.path(), &ours)).is_err(), "nobody has signed it yet");
        sign_release(&args(dir.path(), &["--file", "manifest.json", "--key", "ours/updates.private"])).unwrap();
        check_release(&args(dir.path(), &ours)).unwrap();
        assert!(
            check_release(&args(dir.path(), &["--file", "manifest.json", "--key", "strange/updates.key"])).is_err()
        );

        let (record, signature) = (at("manifest.json"), at("manifest.json.sig"));
        let text = fs::read_to_string(&record).unwrap();
        fs::write(&record, text.replace("2.0.0", "2.0.1")).unwrap();
        assert!(check_release(&args(dir.path(), &ours)).is_err(), "changed afterwards");

        // Put together as an update file, it still is none.
        let both = format!("{text}{}layer", fs::read_to_string(&signature).unwrap());
        fs::write(at("both.liferaft"), both).unwrap();
        assert!(check_update(&args(dir.path(), &["--file", "both.liferaft", "--key", "ours/updates.key"])).is_err());
        // And an update is no record of a release.
        let line = r#"{"what":"Life Raft update 1","version":"2.0.1","base":"1","bytes":0,"sha256":"","news":""}"#;
        fs::write(at("line.json"), format!("{line}\n")).unwrap();
        assert!(sign_release(&args(dir.path(), &["--file", "line.json", "--key", "ours/updates.private"])).is_err());
    }

    #[test]
    fn a_file_for_a_new_password_belongs_to_one_key() {
        let dir = tempfile::tempdir().unwrap();
        for folder in ["ours", "strange"] {
            new_key(&args(dir.path(), &["--out", folder])).unwrap();
        }
        new_password(&args(dir.path(), &["--key", "ours/updates.private", "--out", "ours"])).unwrap();
        let file = fs::read(dir.path().join("ours").join(rescue::NAME)).unwrap();
        let opens = |folder: &str| {
            let key = public_key(&dir.path().join(folder).join("updates.key")).unwrap();
            rescue::open(&file, &key, 0).is_some()
        };
        assert!(opens("ours") && !opens("strange"));
    }

    #[test]
    fn an_update_file_can_be_looked_at() {
        let dir = tempfile::tempdir().unwrap();
        new_key(&args(dir.path(), &["--out", "keys"])).unwrap();
        fs::write(dir.path().join("layer"), b"hsqs and more").unwrap();
        let pack = Args::from(
            ["--version", "2.0.1", "--base", "20261224.1737", "--news", "New."]
                .map(String::from)
                .into_iter()
                .chain(
                    [("--layer", "layer"), ("--key", "keys/updates.private"), ("--out", "new.liferaft")]
                        .into_iter()
                        .flat_map(|(name, file)| [name.to_string(), dir.path().join(file).display().to_string()]),
                )
                .collect::<Vec<_>>(),
        );
        pack_update(&pack).unwrap();
        let look = args(dir.path(), &["--file", "new.liferaft", "--key", "keys/updates.key"]);
        check_update(&look).unwrap();
        let mut bytes = fs::read(dir.path().join("new.liferaft")).unwrap();
        *bytes.last_mut().unwrap() ^= 1;
        fs::write(dir.path().join("new.liferaft"), bytes).unwrap();
        assert!(check_update(&look).unwrap_err().to_string().contains("damaged"));
    }
}
