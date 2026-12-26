#!/usr/bin/env python3
"""Starts the finished card image in a pretend Pi and uses it like people would.

  try_image.py NAME ...    runs these tests at the same time, each in a Pi of its own
  try_image.py all

  day        The owner joins, signs in, chooses what to share and opens guest Wi-Fi;
             a guest joins and reads. The hub has one radio.
  together   the same with two radios, both networks on, two guests, who also
             use the street map and take home an app for a LoRa radio
  updates    good, broken, damaged and foreign updates, and the way back
  upgrade    a real update from an older card image (see --update)
  power      the plug is pulled again and again while the hub is saving
  faults     parts that crash or hang, and a data part that is ruined
  door       the maintenance door, from a computer on the network cable
  command    checking in with Life Raft Command, on the network cable
  radio      a LoRa radio with a drive goes from Meshtastic to MeshCore and
             back, and the plug is pulled in the middle of it
  heltec     the same with a Heltec V4, which has a loader in its chip
  air        the hub answers people over LoRa by itself, and tells one person
             about a power cut
  clock      a hub with a battery-backed clock
  spare      the hub makes a spare card in a USB reader, and the next hub
             starts from that one
  alone      nobody has a phone: guest Wi-Fi and radio messages with the
             keyboard and the screen of the hub
  own        the owner adds an archive over Wi-Fi, and the plug is pulled in
             the middle of it
  rot        the memory card loses data without saying so
  media      a USB drive with music and a film
  rescue     the password is forgotten: codes on paper, a file from the owner's
             computer on a USB drive, and the maintenance door
  label      the text file on the card that any computer can read, for a hub
             without Wi-Fi and for one with a damaged system
  moved      a card with the settings of the old version, as large as the real
             one (see tools/dev/image/final.sh). Not one of "all"
  first      the first start of the card for the real Pi. Its passwords are the
             owner's, so this one only looks. Not one of "all"
  installed  a card in the state of the Pi that is in use: with the version of
             --before in daily use on it. It gets the update, goes back, and
             gets it again. Not one of "all"
"""
import argparse
import hashlib
import html
import json
import os
import random
import re
import subprocess
import sys
import tempfile
import time
import urllib.parse
import uuid
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import pretend_pi  # noqa: E402

CACHE = Path(os.environ.get("LIFERAFT_CACHE") or os.path.expanduser("~/.cache/liferaft"))
OWNER, GUEST = "192.168.51.1", "192.168.50.1"
NEW_PASSWORD = "a made-up password for this test"


def expected(name):
    """What only the owner of the maps and the old card can know. tools/dev/here.sh says it."""
    value = os.environ.get(name)
    if not value:
        raise RuntimeError(f"this test needs {name}, see tools/dev/settings.sh")
    return value


def updates_for(a):
    """Update files as the owner's computer makes them, and some that aren't."""
    work, root = Path(a.work) / "tests/layers", Path(a.work)
    base = (root / "tree/usr/lib/liferaft/base").read_text()
    keys = HERE.parents[1] / "keys"
    subprocess.run([a.tool, "new-key", "--out", work / "strange"], check=True, capture_output=True)
    made = {}
    def make(name, files, version, key=keys / "updates.private", fits=base):
        folder = work / name
        subprocess.run(["rm", "-rf", folder], check=True)
        for path, (text, mode) in {"usr/lib/liferaft/fits": (base, 0o644), **files}.items():
            (folder / path).parent.mkdir(parents=True, exist_ok=True)
            (folder / path).write_text(text)
            (folder / path).chmod(mode)
        layer, made[name] = work / f"{name}.layer", work / f"{name}.liferaft"
        subprocess.run(["mksquashfs", folder, layer, "-comp", "zstd", "-noappend", "-quiet", "-no-progress", "-all-root"], check=True, capture_output=True)
        subprocess.run([a.tool, "pack-update", "--layer", layer, "--version", version, "--base", fits.strip(), "--key", key, "--out", made[name]], check=True, capture_output=True)
    work.mkdir(parents=True, exist_ok=True)
    make("good", {"usr/lib/liferaft/marker": ("one\n", 0o644)}, "2.0.1-test")
    make("second", {"usr/lib/liferaft/marker": ("two\n", 0o644)}, "2.0.2-test")
    # Nothing of Life Raft runs with this one, not even the part that judges it.
    make("broken", {"usr/bin/liferaft": ("#!/bin/sh\nexit 1\n", 0o755)}, "2.0.3-broken")
    make("strange-key", {}, "2.0.4-test", key=work / "strange/updates.private")
    make("other-card", {}, "2.0.5-test", fits="20200101.0000")
    whole = bytearray(made["good"].read_bytes())
    whole[-2000] ^= 1
    made["damaged"] = work / "damaged.liferaft"
    made["damaged"].write_bytes(whole)
    return {f"{name}.liferaft": path for name, path in made.items()}


class Reply:
    def __init__(self, text):
        self.text = text
        found = re.match(r"HTTP/1.1 (\d+)", text)
        self.status = int(found[1]) if found else None
        found = re.search(r"^location: (.*)$", text, re.M)
        self.to = found[1] if found else ""
        self.head, _, self.body = text.partition("\n\n")

    def links(self):
        return [html.unescape(link) for link in re.findall(r'href="([^"]*)"', self.body)]

    def words(self):
        text = re.sub(r"<(script|style|svg).*?</\1>", " ", self.body, flags=re.S)
        return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", text))).strip()

    def field(self, name):
        found = re.search(rf'name="{name}" value="([^"]*)"', self.body)
        return html.unescape(found[1]) if found else ""


class Test:
    """One pretend Pi with pretend phones."""

    def __init__(self, a, name, radios, phones):
        self.a, self.name = a, name
        self.failed = []
        self.began = time.time()
        self.wifi, self.password = [line.rsplit(": ", 1)[1].strip() for line in Path(a.secrets).read_text().splitlines()[:2]]
        self.radios, self.phones = radios, phones
        extra = {"phone": a.phone, **(updates_for(a) if name == "updates" else {})}
        if name in ("upgrade", "beyond", "installed"):
            extra["real.liferaft"] = Path(a.update)
        if name == "installed":
            extra["before.liferaft"] = Path(a.before)
        self.pi = pretend_pi.fresh(a.work, name, extra=extra)
        self.trust = "/tmp/phones/hub.crt"

    def say(self, text):
        print(f"{self.name:9} {time.time() - self.began:4.0f} s  {text}", flush=True)

    def check(self, what, good, seen=""):
        self.say(f"{'ok  ' if good else 'BAD '} {what}" + (f"\n        saw: {str(seen)[-900:]}" if not good else ""))
        if not good:
            self.failed.append(what)
        return bool(good)

    def wait(self, what, seconds=60):
        end = time.time() + seconds
        while time.time() < end:
            value = what()
            if value:
                return value
            time.sleep(1)
        return what()

    def start(self):
        self.pi.start().ready()
        self.say("started")
        self.equip()

    def again(self, how="plug"):
        """The same card once more, after pulling the plug or a restart that the hub does itself."""
        if how == "restart":
            self.pi.ended(180)
        self.pi.pull_the_plug()
        self.start()

    def signed_in(self):
        """The owner's phone comes back after a start of the hub."""
        self.wait(lambda: self.on_air("Life Raft"), 120)
        joined = self.join("ownerphone", "Life Raft", self.wifi)
        self.dashboard_is_up()
        page = self.board("/signin", f"password={NEW_PASSWORD}")
        return self.check("the owner is back in", page.status == 303 and "address" in joined, joined + page.text)

    def equip(self):
        """Radios and phones, which are gone after every restart."""
        shell = self.pi.shell
        shell("mkdir -p /tmp/phones && cp /var/lib/liferaft/test/phone /tmp/phones/phone && chmod 755 /tmp/phones/phone")
        self.pi.put("/tmp/phones/phones.sh", (HERE / "phones.sh").read_bytes())
        # The first radios are the hub's own, the others go to the phones at once.
        moves = "; ".join(f"bash /tmp/phones/phones.sh new {p} phy{self.radios + n}" for n, p in enumerate(self.phones))
        shell(f"modprobe mac80211_hwsim radios={self.radios + len(self.phones)}; {moves}", 90)

    def join(self, name, network, password=""):
        return self.pi.shell(f"bash /tmp/phones/phones.sh join {name} '{network}' '{password}'", 180)

    def leave(self, name):
        return self.pi.shell(f"bash /tmp/phones/phones.sh leave {name}", 60)

    def run(self, name, command, seconds=60):
        return self.pi.shell(f"ip netns exec {name} {command}", seconds, check=False)

    def open(self, name, url, *form, seconds=90, out=None, file=None, sealed=None, jar=None):
        words = [f"/tmp/phones/phone --jar /tmp/phones/{jar or name}.jar"]
        words += [f"--trust {self.trust}"] if url.startswith("https") and name != "stranger" else []
        words += [f"--out {out}"] if out else []
        words += [f"--file {file}"] if file else []
        words += [f"--sealed {sealed}"] if sealed else []
        words += [f"'{url}'"] + ["'" + pair.replace("'", "'\\''") + "'" for pair in form]
        return Reply(self.run(name, " ".join(words), seconds))

    def board(self, path="/", *form, **more):
        """A page of the dashboard, from the owner's phone."""
        return self.open("ownerphone", f"https://{OWNER}{path}", *form, **more)

    def book(self, name, url, seconds=200):
        """Opens an archive. While the reader is still opening its files, the page says so and asks again by itself."""
        ask = lambda: self.open(name, url, seconds=90)
        return self.wait(lambda: (lambda page: page.status != 503 and page)(ask()), seconds) or ask()

    def hand_over(self, path, data):
        """Saves what the script on a page has encrypted, such as the vault. The hub can't read it."""
        self.pi.put("/tmp/phones/sealed", data)
        return self.board(path, f"key={self.board(path.rsplit('/', 1)[0]).field('key')}", sealed="/tmp/phones/sealed")

    def short_name(self, secure=None):
        """http://liferaft/ on the private Wi-Fi, with the cookies of a phone that hasn't been there yet."""
        ask = lambda path: self.open("ownerphone", f"http://liferaft/{path}", jar="way")
        self.pi.shell("rm -f /tmp/phones/way.jar")
        first = ask("")
        self.check("http://liferaft/ shows the way to the dashboard", first.status == 200 and "/go" in first.links(), first.text[:900])
        went, again = ask("go"), ask("")
        good = went.status == again.status == 303 and went.to == again.to and (went.to == secure or not secure)
        self.check(f"and from then on it leads straight to {went.to}", good, went.text + again.text)
        page = self.open("ownerphone", f"{went.to}signin", jar="way")
        self.check("which a phone with the hub's certificate trusts", page.status == 200 and 'name="password"' in page.body, page.text[:900])
        self.check("the steps for the certificate stay there", "certificate" in ask("help").words())

    def stop(self, why):
        raise RuntimeError(why)

    def ask(self, ask, seconds=90, more=""):
        return json.loads(self.pi.shell(f"liferaft ask '{json.dumps(ask)}' {more}", seconds))

    def on_air(self, network):
        return f"ssid {network}\n" in self.pi.shell("iw dev", check=False) + "\n"

    def dashboard_is_up(self, seconds=300):
        """The owner's phone takes the hub's certificate, as soon as there is one, and the first page."""
        took = self.wait(lambda: self.open("ownerphone", f"http://{OWNER}/life-raft-hub.crt", out=self.trust).status == 200, seconds)
        return took and self.wait(lambda: self.board("/signin").status == 200, seconds)

    def owner_gets_in(self):
        """From a new card to a dashboard with a password of one's own."""
        check = self.check
        check("the private Wi-Fi comes up by itself", self.wait(lambda: self.on_air("Life Raft"), 120))
        joined = self.join("ownerphone", "Life Raft", self.wifi)
        check("the owner's phone joins", "address 192.168.51." in joined, joined)
        check("the dashboard answers over the encrypted connection", self.dashboard_is_up())
        first = self.board("/signin", f"password={self.password}")
        check("the first password signs in", first.status == 303, first.text)
        page = self.board("/settings")
        changed = self.board("/settings/password", f"key={page.field('key')}", f"new={NEW_PASSWORD}", f"again={NEW_PASSWORD}")
        check("it has to be changed, and can be", "done=password" in changed.to, changed.text)
        old = self.board("/signin", f"password={self.password}")
        check("the first password is over", old.status == 200 and "right" in old.words(), old.words())
        again = self.board("/signin", f"password={NEW_PASSWORD}")
        check("the new one signs in", again.status == 303 and self.board("/").status == 200, again.text)
        told = self.wait(lambda: (lambda text: text if "(fine)." in text else "")(self.pi.told()), 60)
        check("the text file on the card says that a phone has joined", "a phone has joined" in told, self.pi.told()[:900])

    def share(self, *wanted):
        """Ticks these files, by the beginning of their names, and no others."""
        page = self.board("/share")
        keys = re.findall(r'name="item" value="([^"]+)"', page.body)
        chosen = [k for k in keys if k.startswith(wanted)]
        done = self.board("/share", f"key={page.field('key')}", f"rev={page.field('rev')}", *[f"item={k}" for k in chosen], seconds=240)
        self.check(f"{len(chosen)} of {len(keys)} files can be shared", chosen and "done=shared" in done.to, done.text)
        return chosen


def guest_reads(t, name, password):
    """A guest who joins and looks around."""
    check = t.check
    joined = t.join(name, "Life Raft Guest", password)
    check(f"{name} joins guest Wi-Fi", "address 192.168.50." in joined, joined)
    check("the hub offers itself as the way out, or some phones wouldn't look for its page", f"router {GUEST}, names {GUEST}" in joined, joined)
    front = t.open(name, f"http://{GUEST}/")
    check("the page opens in a language", front.status == 303 and front.to.startswith("/e"), front.text)
    # What phones and computers ask for by themselves when they join a network.
    for kind, asks in (("Android", "http://connectivitycheck.gstatic.com/generate_204"), ("an iPhone", "http://captive.apple.com/hotspot-detect.html"),
                       ("Windows", "http://www.msftconnecttest.com/connecttest.txt")):
        led = t.open(name, asks)
        check(f"{kind} is led to the page", led.status in (302, 303) and led.to == f"http://{GUEST}/", led.text)
    home = t.open(name, f"http://{GUEST}/en/")
    check("the guest page works", home.status == 200 and "Life Raft" in home.words(), home.words())
    spanish = t.open(name, "http://liferaft/es/")
    check("also at http://liferaft/", t.open(name, "http://liferaft/en/").status == spanish.status == 200, spanish.head)
    check("both languages say how to come back", all("http://liferaft/" in page.words() and f"http://{GUEST}" in page.words() for page in (home, spanish)), home.words() + spanish.words())
    for path in ("en/guide/water", "es/help", "en/guides", "en/search?q=boil+water", "en/tools"):
        page = t.open(name, f"http://{GUEST}/{path}")
        check(f"/{path}", page.status == 200, page.head)
    return home


def day(t):
    """One radio: the two networks take turns."""
    check, pi = t.check, t.pi
    t.start()
    wrong = t.join("stranger", "Life Raft", "not-the-password")
    t.owner_gets_in()
    check("a wrong Wi-Fi password doesn't get in", "address 192" not in wrong, wrong)
    t.leave("stranger")
    named = t.open("ownerphone", "https://liferaft.home.arpa/")
    check("the dashboard also has a name", named.status in (200, 303), named.text)
    t.short_name("https://liferaft/")
    chosen = t.share("water-en", "water-es", "archive-wikipedia_en_100")
    now = t.board("/")
    seen = t.open("ownerphone", f"http://{OWNER}:8090/en/")
    check("the owner sees what guests see before their Wi-Fi is on", f"http://{OWNER}:8090/" in now.links() and seen.status == 200 and "Call 911" in seen.words(), str(now.links()) + seen.text[:600])
    links = re.findall(r'href="(http://[^"/]+)/viewer#', html.unescape(t.open("ownerphone", f"http://{OWNER}:8090/en/books").body))
    check("with the books", links and set(links) == {f"http://{OWNER}:8091"}, links)
    opened = t.board("/guests/open", f"key={now.field('key')}", "mode=password", "password=guest-pass-42", "minutes=30", seconds=120)
    check("the dashboard says that its own Wi-Fi goes off now", opened.status == 200 and "goes off now" in opened.words(), opened.text)
    on = check("guest Wi-Fi is on, the private one waits", t.wait(lambda: t.on_air("Life Raft Guest") and not t.on_air("Life Raft"), 60))
    if not on:
        t.stop("without guest Wi-Fi the rest makes no sense")
    guest_reads(t, "stranger", "guest-pass-42")
    doc = t.open("stranger", f"http://{GUEST}/file/{chosen[0]}", out="/tmp/phones/doc")
    size = int(pi.shell("stat -c %s /tmp/phones/doc"))
    check("a guide can be saved", doc.status == 200 and size > 50000 and f"content-length: {size}" in doc.head, doc.head)
    hidden = t.open("stranger", f"http://{GUEST}/file/food-en")
    check("what isn't shared isn't there", hidden.status == 404, hidden.head)
    books = t.open("stranger", f"http://{GUEST}/en/books")
    link = re.search(rf'href="(http://{GUEST}:8091/[^"]+)"', html.unescape(books.body))
    check("the books page leads to the archive", link, books.body[-800:])
    if link:
        book = t.book("stranger", link[1].split("#")[0])
        check("the archive opens", book.status in (200, 302), book.text[:500])
        mem = pi.shell("systemctl show -p MemoryCurrent --value liferaft-guest")
        t.say(f"the guest part with the book reader uses {int(mem) / 1e6:.0f} MB")
    closed = [t.run("stranger", f"busybox nc -w 3 {host} {port} < /dev/null; echo $?") for host, port in ((OWNER, 8443), (OWNER, 443), (GUEST, 8443), (GUEST, 22), (GUEST, 8181))]
    check("guests reach nothing else", all(c.strip().endswith("1") for c in closed), closed)
    t.ask({"ask": "close-guests"})
    check("private Wi-Fi returns afterwards", t.wait(lambda: t.on_air("Life Raft") and not t.on_air("Life Raft Guest"), 60))
    back = t.join("ownerphone", "Life Raft", t.wifi)
    check("the owner's phone gets back in and is still signed in", "address" in back and t.board("/").status == 200, back)


def moved(t):
    """A card made with the settings of the old version (see tools/dev/image/oldroot.py), as large as the real one."""
    check, pi = t.check, t.pi
    began = time.time()
    t.start()
    check("the private Wi-Fi comes up by itself", t.wait(lambda: t.on_air("Life Raft"), 120))
    joined = t.join("ownerphone", "Life Raft", t.wifi)
    check("a phone that knew the old Wi-Fi joins", "address 192.168.51." in joined, joined)
    t.dashboard_is_up()
    first = t.board("/signin", f"password={t.password}")
    check("the old dashboard password signs in and stays", first.status == 303 and first.to == "/", first.text)
    t.say(f"MB on the data part: {pi.shell('df -m --output=size,used,avail /var/lib/liferaft | tail -1').strip()}")
    page = t.wait(lambda: (lambda p: "Our own" not in p.words() and 'name="item"' in p.body and p)(t.board("/share", seconds=300)), 600)
    ticked = re.findall(r'name="item" value="([^"]+)" checked', page.body)
    # The migration fixture is supplied locally and must not contain household data.
    wanted = sorted(json.loads(expected("LIFERAFT_TEST_LEGACY_SHARES")))
    check(f"the same is shared as before, and the street maps, {time.time() - began:.0f} s after the start", sorted(ticked) == wanted, ticked)
    every = re.findall(r'name="item" value="([^"]+)"', page.body)
    t.say(f"     {len(every)} files to choose from")
    t.board("/vault/file", out="/tmp/phones/vault")
    vault = pi.shell("sha256sum < /tmp/phones/vault").split()[0]
    check("the vault came along", vault == (Path(t.a.secrets).parent / "vault.sha256").read_text().strip(), vault)
    now = t.board("/")
    t.board("/guests/open", f"key={now.field('key')}", "mode=password", "password=guest-pass-42", "minutes=30", seconds=120)
    t.wait(lambda: t.on_air("Life Raft Guest"), 60)
    guest_reads(t, "stranger", "guest-pass-42")
    books = t.open("stranger", f"http://{GUEST}/en/books")
    began = time.time()
    links = re.findall(r'viewer#([^"/]+)', html.unescape(books.body))
    check("both archives are there for guests", len(set(links)) == 2, books.words()[-600:])
    for name in sorted(set(links)):
        article = t.book("stranger", f"http://{GUEST}:8091/content/{name}/", 300)
        check(f"{name} opens, {time.time() - began:.0f} s", article.status in (200, 302), article.text[:600])
    check("nothing is in trouble", not pi.shell("systemctl --failed --no-legend").strip(), pi.shell("systemctl --failed --no-legend"))


def first(t):
    """The first start of the card for the real Pi."""
    t.start()
    the_real_card(t)
    told = lambda: t.pi.shell("true") + t.pi.told()
    t.check("the text file says that nobody has joined yet", t.wait(lambda: "(alone)." in told(), 200), t.pi.told()[:1500])
    errors = t.pi.shell("journalctl -b -p err --no-pager -o cat | sort | uniq -c | sort -rn | head -20", check=False)
    t.say(f"what the system called an error:\n{errors}")


def gift(t):
    """A card for somebody else (tools/gift-card.sh): the first start, and that nobody else has a way in."""
    check, pi = t.check, t.pi
    t.start()
    t.owner_gets_in()
    guest = lambda path: t.open("ownerphone", f"http://{OWNER}:8090{path}")
    local = os.environ.get("LIFERAFT_TEST_LOCAL_WORD")
    for path in ("/en/", "/es/", "/en/guide/water", "/en/map", "/en/books", "/es/guide/medical"):
        page = guest(path)
        check(f"guests can read {path}", page.status == 200 and not (local and local in page.body), page.text[:300])
    check("nothing is on the hub that somebody has saved", not pi.shell("find /var/lib/liferaft/library/own -type f 2>/dev/null").strip(), pi.last[-600:])
    check("the door for repairs is closed, and there is no key for it", "ssh-ed25519" not in pi.shell("cat /run/liferaft-maintenance/* /var/lib/liferaft/device/device.json 2>/dev/null", check=False))
    check("the hub doesn't know any Command", "tell anything to any server" in t.board("/hub/command").words())
    signin = t.open("ownerphone", f"https://{OWNER}/signin", jar="nobody").words()
    check("the maker can't make a new password for it", "Forgot the password" not in signin and "nobody can open this hub" in signin, signin)
    status = json.loads(t.board("/hub/status").body)
    check("the hub is well", not [c for c in status["checks"] if c["level"] == "bad"], status)
    pi.shell("sync")
    t.again()
    t.signed_in()
    check("also after a power cut", t.board("/").status == 200)


def beyond(t):
    """The card for the real Pi, and then the update that --update names. The hub itself hands it over, because the dashboard wants a password."""
    check, pi = t.check, t.pi
    version = re.search(r'^version = "(.*)"', (HERE.parents[1] / "Cargo.toml").read_text(), re.M)[1]
    shared = lambda: pi.shell("ls /var/lib/liferaft/share/current/files", check=False).split()
    files = {"state/hub.json": "hub.json", "device/device.json": "device.json"}
    def lost():
        """How many lines of these files are gone or different. A newer version may write down more, and the time that the hub
        has seen goes on. What is in there is somebody's own on this card, so nothing of it is shown."""
        walk = ("awk 'FNR == 1 || /^ *\"seen\":/ { next } { sub(/,$/, \"\") } NR == FNR { old[++n] = $0; next } "
                "at < n && $0 == old[at + 1] { at++ } END { print (n ? n - at : \"nothing there\") }'")
        return {name: pi.shell(f"cd /var/lib/liferaft && {walk} test/{copy} {name}") for name, copy in files.items()}
    t.start()
    the_real_card(t)
    before = shared()
    pi.shell(f"cd /var/lib/liferaft && cp {' '.join(files)} test/")
    pi.shell("cd /var/lib/liferaft && cp test/real.liferaft state/incoming.update && chown liferaft-owner: state/incoming.update")
    took = t.ask({"ask": "take-update"}, 300)
    check("the update fits on this card", took == {"answer": "done"}, took)
    pi.shell("systemctl reboot", check=False)
    t.again("restart")
    the_real_card(t, version)
    check("nothing that the hub had saved is gone or different", set(lost().values()) == {"0"} and shared() == before, lost())
    pi.put("/tmp/files.sh", (HERE / "files.sh").read_bytes())
    now, wanted = pi.shell("bash /tmp/files.sh /", seconds=600).split(), Path(t.a.update).with_suffix(".sums").read_text().split()
    check("every file is as in the new build", now == wanted, f"{now} instead of {wanted}")
    settled = t.wait(lambda: pi.shell("cat /var/lib/liferaft/system/current", check=False).strip() == version, 400)
    check("after two good minutes the update stays", settled, pi.shell("ls -la /var/lib/liferaft/system", check=False))


def the_real_card(t, layer=""):
    """How the card for the real Pi comes up. Nobody here knows its passwords, so this only looks."""
    check, pi = t.check, t.pi
    began = time.time()
    def here(url, *more, out=None, seconds=90):
        """A page, asked for from the hub itself."""
        words = ["--jar /tmp/phones/here.jar", f"--trust {t.trust}" if url.startswith("https") else "", f"--out {out}" if out else ""]
        return Reply(pi.shell(f"/tmp/phones/phone {' '.join(words)} '{url}' " + " ".join(f"'{m}'" for m in more), seconds, check=False))
    start = pi.shell("cat /run/liferaft-start").split()
    base = (Path(t.a.work) / "tree/usr/lib/liferaft/base").read_text().strip()
    check(f"the system on the card is the one that was made last{', with the update' if layer else ''}", {f"base={base}", f"layer={layer}", "data=good"} <= set(start), start)
    check("the private Wi-Fi comes up by itself", t.wait(lambda: t.on_air("Life Raft"), 120))
    check("guest Wi-Fi stays off", not t.on_air("Life Raft Guest"))
    parts = ["control", "owner", "guest", "radio", "screen"]
    running = lambda: pi.shell("systemctl is-active " + " ".join(f"liferaft-{p}" for p in parts), check=False).split()
    check("all its parts run", t.wait(lambda: running() == ["active"] * len(parts), 300), running())
    way = t.wait(lambda: (lambda r: r.status == 200 and r)(here(f"http://{OWNER}:8442/")), 200)
    check("the way to the dashboard is shown", way and "Life Raft" in way.words(), way and way.words())
    here(f"http://{OWNER}:8442/life-raft-hub.crt", out=t.trust)
    if layer:
        # The certificate from before the update can't vouch for the short name, so that name has to lead to the number.
        went = pi.shell(f"exec 3<>/dev/tcp/{OWNER}/8442; printf 'GET /go HTTP/1.0\\r\\nHost: liferaft\\r\\n\\r\\n' >&3; cat <&3", check=False)
        check("http://liferaft/ leads to the address that the certificate is good for", f"location: https://{OWNER}/" in went, went)
        seen = here(f"http://{OWNER}:8090/en/")
        check("the owner can see what guests see", seen.status == 200 and "Call 911" in seen.words(), seen.text[:600])
    page = here(f"https://{OWNER}:8443/signin")
    check(f"the dashboard asks for a password, {time.time() - began:.0f} s after the start", page.status == 200 and 'name="password"' in page.body, page.text[:900])
    wrong = here(f"https://{OWNER}:8443/signin", "password=not the owner's password".replace("'", ""))
    check("and refuses a wrong one", wrong.status == 200 and "right" in wrong.words(), wrong.text[:900])

    shared = lambda: pi.shell("ls /var/lib/liferaft/share/current/files", check=False).split()
    before = int(pi.shell("sed -n '/\"selection\"/,/]/p' /run/liferaft-setup-owner.json | grep -c '^ *\"[^\"]*\",*$'", check=False) or 0)
    t.wait(lambda: len(shared()) > before, 600)
    kinds = {end: sum(name.endswith(end) for name in shared()) for end in (".pdf", ".html", ".zim", ".pmtiles")}
    check(f"guests can read what they could before ({before}), and the street maps: {kinds}", before > 0 and len(shared()) == before + kinds[".pmtiles"] and kinds[".pmtiles"] == 2, shared())
    # The guests' pages are there before anybody turns their Wi-Fi on. Only the hub itself can see them now.
    pi.shell(f"ip address add {GUEST}/32 dev lo")
    home = here(f"http://{GUEST}:8090/en/")
    check("the guests' home page is ready", home.status == 200 and "Call 911" in home.words(), home.text[:600])
    guide = here(f"http://{GUEST}:8090/file/water-en", out="/tmp/phones/water")
    same = pi.shell("sha256sum < /tmp/phones/water; sha256sum < /var/lib/liferaft/library/documents/water-en.pdf").split()
    check("a guide arrives as it is on the card", guide.status == 200 and same[0] == same[2], guide.head + str(same))
    found = here(f"http://{GUEST}:8090/en/map?q=pharmacy")
    check("the street map finds a pharmacy", found.status == 200 and "Pharmacy" in found.words(), found.words()[:900])
    books = here(f"http://{GUEST}:8090/en/books")
    names = sorted(set(re.findall(r'viewer#([^"/]+)', html.unescape(books.body))))
    check(f"{len(names)} archives are there", len(names) == kinds[".zim"] > 0, books.words()[-600:])
    for name in names:
        # The first one waits until the reader has opened them all.
        opened = t.wait(lambda: (lambda r: r.status in (200, 302) and r)(here(f"http://{GUEST}:8091/content/{name}/", seconds=300)), 200)
        check(f"{name} opens, {time.time() - began:.0f} s after the start", opened)
    check("the door for repairs is open for a key on the network cable", pi.shell("systemctl is-active liferaft-maintenance", check=False).strip() == "active" and pi.shell("cat /run/liferaft-maintenance/* | wc -l").strip() == "1", pi.shell("systemctl status --no-pager liferaft-maintenance", check=False))
    room = pi.shell("df -m --output=size,used,avail /var/lib/liferaft | tail -1").split()
    check(f"the data part has {int(room[0]) // 1000} GB, {int(room[1]) // 1000} of them used", int(room[0]) > 100_000, room)
    check("nothing is in trouble", not pi.shell("systemctl --failed --no-legend").strip(), pi.shell("systemctl --failed --no-legend"))


def own(t):
    """The owner adds an archive over Wi-Fi, and the plug is pulled in the middle."""
    check, pi = t.check, t.pi
    t.start()
    t.owner_gets_in()
    folder = "/var/lib/liferaft/library"
    free = lambda: int(pi.shell("sync; df --output=avail -B1 /var/lib/liferaft | tail -1"))
    before = free()

    def send():
        # The phone sends a file that is on the card anyway, under another name.
        pi.shell(f"ln -sf {folder}/archives/wikipedia_en_100_*.zim '/tmp/phones/Our wiki.zim'")
        key = t.board("/library/own").field("key")
        return f"ip netns exec ownerphone /tmp/phones/phone --jar /tmp/phones/ownerphone.jar --trust {t.trust} --pieces '/tmp/phones/Our wiki.zim' https://{OWNER}/library/own 'key={key}' 'title=Our own wiki' 'language=en'"

    pi.shell(f"({send()} > /tmp/sent 2>&1 &)")
    said = lambda: [int(n) for n in re.findall(r"have (\d+)", pi.shell("cat /tmp/sent", check=False))]
    t.wait(lambda: len(said()) > 15, 180)
    told = (said() or [0])[-1]
    t.again()
    left = int(pi.shell(f"cd {folder}/own/coming && stat -c %s $(ls | grep -v json)"))
    check(f"after a power cut the hub has the {told / 1e6:.0f} MB that it said it had", 0 < told <= left, f"{told} {left}")
    t.signed_in()
    page = t.board("/library/own").words()
    check("the dashboard says that the file isn't complete", "Our_wiki.zim isn't complete" in page, page)
    began = time.time()
    rest = pi.shell(send(), 900, check=False)
    first = int((re.findall(r"have (\d+)", rest) or [0])[0])
    size = int(pi.shell("stat -L -c %s '/tmp/phones/Our wiki.zim'"))
    check(f"only the rest is sent, {(size - first) / 1e6 / (time.time() - began):.1f} MB a second", first == left and '"name":"Our_wiki.zim"' in rest, rest[-600:])
    sums = pi.shell(f"sha256sum < '/tmp/phones/Our wiki.zim'; sha256sum < {folder}/own/Our_wiki.zim", 300).split()
    check("it is the same byte for byte", sums[0] == sums[2], sums)
    t.share("water-en", "archive-Our_wiki")
    now = t.board("/")
    t.board("/guests/open", f"key={now.field('key')}", "mode=password", "password=guest-pass-42", "minutes=30", seconds=120)
    t.wait(lambda: t.on_air("Life Raft Guest"), 60)
    t.join("stranger", "Life Raft Guest", "guest-pass-42")
    books = t.open("stranger", f"http://{GUEST}/en/books").words()
    check("guests see who added it", "Added by whoever runs this Wi-Fi" in books and "Our own wiki" in books, books)
    link = re.search(r'viewer#([^"]+)"[^<]*(?:<[^>]+>)*[^<]*Our own wiki', t.open("stranger", f"http://{GUEST}/en/books").body)
    article = t.book("stranger", f"http://{GUEST}:8091/content/{link[1] if link else 'no link'}/")
    if article.status == 302:
        article = t.open("stranger", article.to if article.to.startswith("http") else f"http://{GUEST}:8091{article.to}", seconds=60)
    check("and can read in it", article.status == 200 and "Wikipedia" in article.body, article.text[:600])
    t.ask({"ask": "close-guests"})
    t.wait(lambda: t.on_air("Life Raft") and not t.on_air("Life Raft Guest"), 60)
    t.join("ownerphone", "Life Raft", t.wifi)
    gone = t.board("/library/own/remove", f"key={t.board('/library/own').field('key')}", "file=Our_wiki.zim", "sure=1")
    # The book reader still holds the file for a few seconds.
    t.wait(lambda: before - free() < 20e6, 30)
    lost = before - free()
    check(f"the owner removes it, and the card has its room back except for {lost / 1e6:.1f} MB", "done=own-removed" in gone.to and lost < 20e6, gone.text)


def street_map(t, name):
    """The map for phones that can't draw it: pictures, and a page for a printer."""
    check, pi = t.check, t.pi
    page = t.open(name, f"http://{GUEST}/en/map?kind=pharmacy")
    pharmacy = expected("LIFERAFT_TEST_PHARMACY")
    check("the street map finds what is near", page.status == 200 and pharmacy in page.words(), page.words()[:600])
    paper = t.open(name, f"http://{GUEST}/es/map/paper?kind=hospital")
    check("a piece of it fits on paper", expected("LIFERAFT_TEST_HOSPITAL") in paper.words() and expected("LIFERAFT_TEST_MAP_COORD_PREFIX") in paper.words(), paper.words()[:600])
    for what, html_of, width in (("the screen", page, 360), ("paper", paper, 720)):
        source = html.unescape(re.search(rf'<img src="([^"]+)" width="{width}"', html_of.body)[1])
        began = time.time()
        got = t.open(name, f"http://{GUEST}{source}", out="/tmp/phones/picture")
        seconds = time.time() - began
        start = pi.shell("busybox zcat < /tmp/phones/picture | head -c 200; echo; busybox zcat < /tmp/phones/picture | wc -c; rm /tmp/phones/picture", check=False)
        size = int(start.split()[-1])
        check(f"its picture for {what} has {size // 1000} KB and took {seconds:.1f} s", got.status == 200 and "<svg " in start and size > 50000, start)


def phone_apps(t, guest):
    """The files for phones without internet arrive as they are in the library."""
    check, pi = t.check, t.pi
    def same(name, url, file):
        began = time.time()
        t.open(name, url, out="/tmp/phones/app", seconds=900)
        seconds = time.time() - began
        said = pi.shell(f"sha256sum /tmp/phones/app /var/lib/liferaft/library/apps/{file} | cut -c1-64; stat -c %s /tmp/phones/app; rm -f /tmp/phones/app", 200, check=False)
        sums = said.split()
        good = len(sums) == 3 and len(sums[0]) == 64 and sums[0] == sums[1]
        check(f"{file} arrives whole on {name}'s phone" + (f", {int(sums[2]) / 1e6 / seconds:.1f} MB a second" if good else ""), good, said)
    page = t.open(guest, f"http://{GUEST}/en/apps")
    check("guests see the app that is shared", page.status == 200 and "/file/app-meshtastic" in page.links() and "app-meshcore" not in page.body, page.links())
    same(guest, f"http://{GUEST}/file/app-meshtastic", "Meshtastic-*.apk")
    other = t.open(guest, f"http://{GUEST}/file/app-meshcore")
    check("but not the other one", other.status == 404, other.head)
    page = t.open("ownerphone", f"http://{OWNER}/apps")
    check("private Wi-Fi has both, without signing in", page.status == 200 and {"/apps/app-meshcore", "/apps/app-meshtastic"} <= set(page.links()), page.links())
    same("ownerphone", f"http://{OWNER}/apps/app-meshcore", "MeshCore-*.apk")


def together(t):
    """Two radios: both networks at the same time."""
    check, pi = t.check, t.pi
    t.start()
    t.owner_gets_in()
    t.share("water-en", "water-es", "map-", "app-meshtastic")
    now = t.board("/")
    check("the dashboard knows about both radios", "Two, so private and guest" in now.words(), now.words()[-900:])
    opened = t.board("/guests/open", f"key={now.field('key')}", "mode=open", "confirm=1", "minutes=0", seconds=120)
    check("guest Wi-Fi opens for anyone, until it is turned off", "done=on" in opened.to, opened.text)
    check("both are on", t.on_air("Life Raft") and t.on_air("Life Raft Guest"))
    guest_reads(t, "ana", "")
    street_map(t, "ana")
    phone_apps(t, "ana")
    joined = t.join("ben", "Life Raft Guest")
    check("a second guest joins", "address 192.168.50." in joined, joined)
    address = re.search(r"address (192\.168\.50\.\d+)", joined)[1]
    ping = t.run("ana", f"ping -c 2 -W 2 {address}")
    check("guests can't reach each other", "0 received" in ping or "100% packet loss" in ping, ping)
    hub = t.run("ana", f"busybox nc -w 3 {OWNER} 8443 < /dev/null; echo $?")
    check("guests can't reach the dashboard", hub.strip().endswith("1"), hub)
    # The hub counts every half minute.
    said = t.wait(lambda: "2 phones are connected" in t.board("/").words(), 60)
    page = t.board("/")
    check("the owner sees it on the dashboard, with the number of phones", said and page.status == 200 and "Guest Wi-Fi is on" in page.words(), page.words()[:700])
    # One of its helpers dies.
    helper = lambda: pi.shell("pgrep -f 'dnsmasq.*guest'", check=False).strip()
    before = helper()
    pi.shell(f"kill -KILL {before}")
    after = t.wait(lambda: (lambda p: p if p and p != before else "")(helper()), 60)
    check("guest Wi-Fi that stops by itself comes back", before and after and t.wait(lambda: t.on_air("Life Raft Guest"), 30) and t.on_air("Life Raft"), [before, after])
    check("and guests join again", "address 192.168.50." in t.join("ben", "Life Raft Guest"))
    page = t.board("/")
    off = t.board("/guests/close", f"key={page.field('key')}")
    check("and turns it off there", "done=off" in off.to and not t.on_air("Life Raft Guest"), off.text)


def updates(t):
    """Every kind of update file, and two ways back."""
    check, pi = t.check, t.pi
    layer = lambda: pi.shell("sed -n 's/^layer=//p' /run/liferaft-start; cat /usr/lib/liferaft/marker 2>/dev/null", check=False).split()
    hub = lambda: t.board("/hub")
    def send(name):
        page = hub()
        return t.board("/hub/update", f"key={page.field('key')}", file=f"file=/var/lib/liferaft/test/{name}.liferaft", seconds=300)
    def restart():
        t.board("/hub/power", f"key={hub().field('key')}", "to=restart")
        t.again("restart")
    t.start()
    t.owner_gets_in()
    check("the card's own version runs", "Running base card version" in hub().words() and layer() == [], hub().words()[-900:])
    for name, why in (("damaged", "damaged"), ("strange-key", "signature"), ("other-card", "other-base")):
        got = send(name)
        check(f"refused: {name}", f"problem={why}" in got.to, got.text)
    check("nothing of them is kept", pi.shell("ls -A /var/lib/liferaft/system /var/lib/liferaft/state | grep -E 'layer|incoming'", check=False) == "")
    got = send("good")
    check("a good update is taken", "done=update" in got.to, got.text)
    check("it waits for a restart", "Version 2.0.1-test will activate on the next restart" in hub().words(), hub().words()[-900:])
    restart()
    check("the update runs after it", layer() == ["2.0.1-test", "one"], layer())
    t.signed_in()
    log = t.board("/hub/log").words()
    check("the logbook knows that the hub was told to restart", "as it was told to" in log and "after a power cut" not in log and "2.0.1-test was taken in" in log, log)
    check("it is on trial at first", "health trial in progress" in hub().words(), hub().words()[-900:])
    settled = t.wait(lambda: pi.shell("cat /var/lib/liferaft/system/current", check=False).strip() == "2.0.1-test", 400)
    check("after two good minutes it stays", settled, pi.shell("grep -r . /var/lib/liferaft/system --include='[a-z]*' -s | grep -v layer | head", check=False))
    t.again()
    check("also after a power cut", layer() == ["2.0.1-test", "one"], layer())
    t.say("the data part at that start: " + pi.shell("tail -1 /run/liferaft-fsck").strip())
    t.signed_in()
    got = send("broken")
    check("a broken update looks good on paper", "done=update" in got.to, got.text)
    restart()
    check("the broken one starts", layer()[:1] == ["2.0.3-broken"], layer())
    check("nothing works with it", not t.wait(lambda: t.on_air("Life Raft"), 20))
    pi.shell("systemctl start --no-block liferaft-trial.service")
    t.again("restart")
    check("it gets a second chance", layer()[:1] == ["2.0.3-broken"], layer())
    pi.shell("systemctl start --no-block liferaft-trial.service")
    t.again("restart")
    check("then the hub goes back to the good one by itself", layer() == ["2.0.1-test", "one"], layer())
    t.signed_in()
    check("and says so", "Version 2.0.3-broken failed startup health checks" in hub().words(), hub().words()[-900:])
    log = t.board("/hub/log").words()
    check("in the logbook too, with the power cut before", "2.0.3-broken didn't work here" in log and log.count("after a power cut") == 1, log)
    t.board("/hub/update/back", f"key={hub().field('key')}")
    restart()
    check("the owner can leave all updates out", layer() == [], layer())
    t.signed_in()


def upgrade(t):
    """A real update: the card has the system of one build, and the file brings the next one."""
    check, pi = t.check, t.pi
    # What the new build has below /usr.
    wanted = Path(t.a.update).with_suffix(".sums").read_text().split()
    everything = lambda: pi.shell("bash /tmp/files.sh /", seconds=600).split()
    version = re.search(r'^version = "(.*)"', (HERE.parents[1] / "Cargo.toml").read_text(), re.M)[1]
    running = lambda: pi.shell("sed -n 's/^layer=//p' /run/liferaft-start; systemctl --failed --plain --no-legend", check=False).strip()
    t.start()
    t.owner_gets_in()
    t.share("water-en", "water-es", "archive-wikipedia_en_100", "map-")
    page = t.board("/notices")
    t.board("/notices", f"key={page.field('key')}", "message_en=Before the update.", "message_es=Antes de la actualización.", "area_en=Example Town", "source=the update test", "age_minutes=0", "hours=24")
    # Everything that somebody would miss.
    vault = bytes.fromhex("03d9a29a67fb4bb500000400") + os.urandom(3000)
    check("the vault is saved", t.hand_over("/vault/file", vault).status == 200)
    if t.board("/supplies").status == 200:
        t.board("/supplies", f"key={page.field('key')}", "name=Candles", "kind=other", "amount=20", "unit=pieces")
    ticked = lambda: sorted(re.findall(r'name="item" value="([^"]+)" checked', t.board("/share").body))
    vault_is = lambda: t.board("/vault/file", out="/tmp/phones/vault").status == 200 and pi.shell("sha256sum < /tmp/phones/vault").split()[0] == hashlib.sha256(vault).hexdigest()
    certificate = lambda: pi.shell(f"sha256sum < {t.trust}")
    chosen, trusted = ticked(), certificate()
    check("the vault comes back as it was", vault_is())
    pi.put("/tmp/files.sh", (HERE / "files.sh").read_bytes())
    before = everything()
    check("the card has the system of the build before", before != wanted, before)
    def send():
        hub, began = t.board("/hub"), time.time()
        got = t.board("/hub/update", f"key={hub.field('key')}", file="file=/var/lib/liferaft/test/real.liferaft", seconds=600)
        check(f"the update is taken, after {time.time() - began:.0f} s", "done=update" in got.to, got.text)
    send()
    hub = t.board("/hub")
    check("it waits for a restart", f"Version {version} will activate on the next restart" in hub.words(), hub.words()[-900:])
    t.board("/hub/power", f"key={hub.field('key')}", "to=restart")
    t.again("restart")
    check("the hub runs on the update, and every part of it", running() == version, running())
    lists = pi.shell("systemctl show -p Id -p ConditionResult systemd-hwdb-update.service systemd-journal-catalog-update.service systemd-sysusers.service", check=False)
    check("the system doesn't work through all its lists because of it", lists.count("ConditionResult=no") == 3, lists)
    pi.put("/tmp/files.sh", (HERE / "files.sh").read_bytes())
    now = everything()
    check("every file is as in the new build", now == wanted, f"{now} instead of {wanted}")
    t.signed_in()
    hub = t.board("/hub").words()
    check("the dashboard tells what is new", f"What is new in {version}" in hub, hub[-1500:])
    check("the notice is still there", "Before the update." in t.board("/notices").words())
    check(f"the same {len(chosen)} files are shared", ticked() == chosen != [], [chosen, ticked()])
    check("the vault is the same byte for byte", vault_is())
    check("phones that trust the hub's certificate still do", certificate() == trusted)
    t.short_name()
    notebook = b"LRF1" + os.urandom(2000)
    check("the Incident Desk takes a notebook", t.hand_over("/incident/notebook", notebook).status == 200)
    page = t.board("/supplies")
    done = t.board("/supplies", f"key={page.field('key')}", "name=Water jugs", "kind=water", "amount=12", "unit=gallons")
    check("something new can be used", "done=saved" in done.to and "Water jugs" in t.board("/supplies").words(), done.text)
    settled = t.wait(lambda: pi.shell("cat /var/lib/liferaft/system/current", check=False).strip() == version, 400)
    check("after two good minutes it stays", settled, pi.shell("grep -r . /var/lib/liferaft/system --include='[a-z]*' -s | grep -v layer | head", check=False))
    t.board("/hub/update/back", f"key={t.board('/hub').field('key')}")
    t.board("/hub/power", f"key={t.board('/hub').field('key')}", "to=restart")
    t.again("restart")
    check("the version of the card can run again", running() == "", running())
    t.signed_in()
    check("and reads what the newer one has saved", "Before the update." in t.board("/notices").words())
    check("with the vault and what is shared", vault_is() and ticked() == chosen, [chosen, ticked()])
    # And forward again. What only the newer version knows has to be there still.
    send()
    t.board("/hub/power", f"key={t.board('/hub').field('key')}", "to=restart")
    t.again("restart")
    check("the update can come back afterwards", running() == version, running())
    t.signed_in()
    t.board("/incident/notebook", out="/tmp/phones/notebook")
    check("with the notebook, byte for byte", pi.shell("sha256sum < /tmp/phones/notebook").split()[0] == hashlib.sha256(notebook).hexdigest())
    check("and the supplies", "Water jugs" in t.board("/supplies").words())


def installed(t):
    """The Pi that is in use, made again: the system of its card, and on it the update that runs there now, which somebody has
    used for a while. It takes the next update, goes back to the one before, and takes the next one again."""
    check, pi, r = t.check, t.pi, Radio(t)
    files = {"before": Path(t.a.before), "real": Path(t.a.update)}
    versions = {name: json.loads(open(path, "rb").readline())["version"] for name, path in files.items()}
    sums = {name: path.with_suffix(".sums").read_text().split() for name, path in files.items()}
    old, new = versions["before"], versions["real"]
    running = lambda: pi.shell("sed -n 's/^layer=//p' /run/liferaft-start; systemctl --failed --plain --no-legend", check=False).strip()
    line = lambda name: pi.shell(f"cat /var/lib/liferaft/system/{name} 2>/dev/null", check=False).strip()
    compared = set()
    def restart_into(name):
        hub = t.board("/hub")
        got = t.board("/hub/update", f"key={hub.field('key')}", file=f"file=/var/lib/liferaft/test/{name}.liferaft", seconds=600)
        waits = t.board("/hub").words()
        check(f"{versions[name]} is taken and waits for a restart", "done=update" in got.to and f"Version {versions[name]} will activate on the next restart" in waits, got.text + waits[-900:])
        t.board("/hub/power", f"key={t.board('/hub').field('key')}", "to=restart")
        t.again("restart")
        check(f"the hub runs on {versions[name]}, and every part of it", running() == versions[name], running())
        if name not in compared:
            # That takes two minutes, and the second time the same file lies there.
            compared.add(name)
            pi.put("/tmp/files.sh", (HERE / "files.sh").read_bytes())
            now = pi.shell("bash /tmp/files.sh /", seconds=600).split()
            check("every file of the system is as it was built", now == sums[name], f"{now} instead of {sums[name]}")
        t.signed_in()
    def stays(name):
        good = t.wait(lambda: line("current") == versions[name], 400)
        check(f"after two good minutes {versions[name]} stays", good and not line("next") and not line("failed"), [line("current"), line("next"), line("failed")])
    def saved(path):
        """One of the hub's own files. The first line only says that it is whole."""
        text = pi.shell(f"tail -n +2 /var/lib/liferaft/{path}", check=False)
        return json.loads(text) if text else {}
    def lost(then, now):
        """What was there before and is different now. The time that the hub has seen goes on, of course, and of what guests
        read only the notices are the owner's. Everything else in there comes from the other files, and each version has its
        own way with it."""
        ours = lambda path, key: key == "board" if path.startswith("share/") else key != "seen"
        return [f"{path}: {key}" for path, content in then.items() for key, value in content.items() if ours(path, key) and now[path].get(key) != value]
    everything = lambda: {path: saved(path) for path in ("state/hub.json", "state/supplies.json", "share/notices.json", "device/device.json")}
    bytes_of = lambda path: t.board(path, out="/tmp/phones/bytes").status == 200 and pi.shell("sha256sum < /tmp/phones/bytes").split()[0]

    t.start()
    t.owner_gets_in()
    restart_into("before")
    stays("before")

    # Some days of use.
    t.share("water-en", "water-es", "archive-wikipedia_en_100", "map-")
    key = f"key={t.board('/notices').field('key')}"
    t.board("/notices", key, "message_en=Before the update.", "message_es=Antes de la actualización.", "area_en=Example Town", "source=the update test", "age_minutes=0", "hours=24")
    t.board("/supplies", key, "name=Candles", "kind=other", "amount=20", "unit=pieces")
    t.board("/map/start", key, "from=12.34,56.78,Made-up Corner")
    check("the owner's map begins where they want", "Made-up Corner" in t.board("/map").words())
    vault, notebook = bytes.fromhex("03d9a29a67fb4bb500000400") + os.urandom(3000), b"LRF1" + os.urandom(2000)
    check("the vault and the notebook of the Incident Desk are saved", t.hand_over("/vault/file", vault).status == t.hand_over("/incident/notebook", notebook).status == 200)
    r.plug_in("meshtastic-heltec-v4-node")
    at = t.wait(r.spot, 120)
    mesh = re.search(r'action="(/messages/[^/"]+)/use"', r.until(at, "Robin's house").body)[1]
    t.board(f"{mesh}/use", key, "on=1")
    r.until("/messages", "Meshtastic. Connected.")
    r.hand("air", "Water at the school until six")
    r.until("/messages", "Water at the school until six", 60)
    alex = re.search(r'href="(/messages/[^"#]+/p[^"#]+)#end"', t.board(f"{mesh}/people").body)[1]
    t.board(alex, key, "text=Are you home?")
    r.until(alex, "Arrived", 60)
    t.board("/messages/group/add", key, f"who={' '.join(alex.split('/')[2:4])}", "lang=en")
    check("the radio brings and takes messages, and Alex is in the group", "Alex" in t.board("/messages/group").words())
    pi.shell("ssh-keygen -q -t ed25519 -N '' -C test -f /var/lib/liferaft/test/key", 60)
    t.board("/hub/door", key, f"public={pi.shell('cat /var/lib/liferaft/test/key.pub').strip()}")
    door = lambda: pi.shell("systemctl is-active liferaft-maintenance; cat /run/liferaft-maintenance/* | grep -c ssh-ed25519", check=False).split()
    check("the maintenance door is open for the owner's computer", t.wait(lambda: door() == ["active", "1"], 60), door())
    certificate = pi.shell(f"sha256sum < {t.trust}")
    then = everything()
    check("the hub has saved all of that", all(then.values()), {k: list(v) for k, v in then.items()})
    def the_same():
        """Nothing that the owner had is gone or different."""
        gone = lost(then, everything())
        check("nothing that was saved is lost", not gone, gone)
        check("the vault and the notebook are the same, byte for byte", bytes_of("/vault/file") == hashlib.sha256(vault).hexdigest() and bytes_of("/incident/notebook") == hashlib.sha256(notebook).hexdigest())
        ticked = sorted(re.findall(r'name="item" value="([^"]+)" checked', t.board("/share").body))
        check("the same files are shared", ticked == sorted(then["state/hub.json"]["selection"]), ticked)
        check("the notice and the supplies are there", "Before the update." in t.board("/notices").words() and "Candles" in t.board("/supplies").words())
        check("phones still trust the hub's certificate", pi.shell(f"sha256sum < {t.trust}") == certificate)
        check("the maintenance door is still open, for the same key", t.wait(lambda: door() == ["active", "1"], 60), door())
        check("the messages are there, and who is in the group", "Are you home?" in t.board(alex).words() and "Alex" in t.board("/messages/group").words())
        r.plug_in("meshtastic-heltec-v4-node")
        r.until("/messages", "Meshtastic. Connected.")
        r.hand("air", "Still here?")
        r.until("/messages", "Still here?", 60)
        check("and the radio goes on by itself", True)

    restart_into("real")
    check("the dashboard tells what is new", f"What is new in {new}" in t.board("/hub").words(), t.board("/hub").words()[-1500:])
    the_same()
    status = json.loads(t.board("/hub/status").body)
    check("the hub is well", status["version"] == new and not [c for c in status["checks"] if c["level"] == "bad"], status)
    home = t.board("/").words()
    check("nothing happens by itself: everyday mode, and no guest Wi-Fi", "Mode: Normal" in home and not t.on_air("Life Raft Guest"), home[:900])
    guest = t.open("ownerphone", f"http://{OWNER}:8090/en/map").words()
    check("guests don't see where the owner's map begins", "Made-up Corner" in t.board("/map").words() and "Made-up Corner" not in guest, guest[:900])
    page = t.board("/settings/codes")
    codes = re.findall(r"<li><code>([A-Z2-9-]+)</code></li>", t.board("/settings/codes", f"key={page.field('key')}", f"set={page.field('set')}").body)
    check("codes on paper can be made now", len(codes) == 8, codes)
    # Something that only the new version knows. The older one has to live with it.
    page = t.board("/messages/announce")
    channel = html.unescape(re.search(r'<select name="to" required>\s*<option value="([^"]+)"', page.body)[1])
    announce = lambda: t.board("/messages/announce", f"key={page.field('key')}", f"to={channel}", "text=Water until 5 PM", "every=180", "hours=24", "sure=1")
    # This Pi has no clock chip, so after a restart the hub can't know when a day is over.
    early = announce()
    check("nothing goes on for a day while the clock may be wrong", early.status == 200 and "clock may be wrong" in early.words(), early.words()[:900])
    t.board("/clock", f"key={page.field('key')}", f"phone={int(pi.shell('date +%s')) * 1000}")
    said = announce()
    check("an announcement goes on for a day", "done=repeating" in said.to and "Water until 5 PM" in t.board("/messages/announce").words(), said.words()[:900])
    # From here on, the new codes are the owner's.
    # The notice moves along with the clock, so that it still counts for its 24 hours.
    changed = lost(then, everything())
    check("only the codes on paper and the time of the notice have changed since", sorted(changed) == ["share/notices.json: board", "state/hub.json: board", "state/hub.json: recovery"], changed)
    then = everything()
    check("messages at its own screen need the password", 'name="screen_messages" value="1" checked' in t.board("/settings").body)
    stays("real")

    # Back to the one before, which is what somebody would do who misses something.
    restart_into("before")
    the_same()
    stays("before")
    restart_into("real")
    the_same()
    check("the Incident Desk gets the answers of the group", '"name":"Alex' in t.board("/incident/group").body.replace(" ", ""), t.board("/incident/group").body)
    t.say(f"     after that, {saved('state/hub.json').get('recovery', {}).get('left') and 'the codes on paper are still good' or 'new codes on paper are needed'}")
    stays("real")
    check("the hub was never in trouble", "went back" not in t.board("/hub/log").words(), t.board("/hub/log").words()[-1500:])


def power(t):
    """Pulls the plug while the hub is saving. What the dashboard has confirmed by then has to be there afterwards."""
    check, pi = t.check, t.pi
    t.start()
    t.owner_gets_in()
    t.share("water-en", "water-es", "archive-wikipedia_en_100")
    for turn in range(1, 5):
        page = t.board("/notices")
        key = f"key={page.field('key')}"
        for old in re.findall(r'action="/notices/remove">.*?name="id" value="([^"]+)"', page.body, re.S):
            t.board("/notices/remove", key, f"id={html.unescape(old)}")
        # A stream of changes to two files, and the plug goes somewhere in the
        # middle. Twelve notices are the most there can be.
        said = lambda i: f"Turn {turn}, notice {i}."
        phone = f"ip netns exec ownerphone /tmp/phones/phone --jar /tmp/phones/ownerphone.jar --trust {t.trust} 'https://{OWNER}/notices'"
        rest = "'area_en=Example Town' 'source=the power test' 'age_minutes=0' 'hours=24'"
        pi.put("/tmp/stream.sh", f"""
( while :; do for how in on off auto; do liferaft ask '{{"ask":"save-power","saver":"'$how'"}}' && echo >> /tmp/switched; done; done ) &
for i in $(seq 12); do
  {phone} '{key}' "message_en={said('$i')}" "message_es={said('$i')}" {rest} | grep -q 'done=posted' && echo $i >> /tmp/saved
done
""".encode())
        pi.shell("rm -f /tmp/saved /tmp/switched; touch /tmp/saved /tmp/switched; (bash /tmp/stream.sh >/dev/null 2>&1 &)")
        t.wait(lambda: int(pi.shell("wc -l < /tmp/saved")) >= turn, 60)
        time.sleep(turn * 0.2)
        saved, switched = map(int, pi.shell("cat /tmp/saved | wc -l; cat /tmp/switched | wc -l").split())
        t.again()
        start = dict(line.split("=", 1) for line in pi.shell("cat /run/liferaft-start").splitlines() if "=" in line)
        check(f"power cut {turn} after {saved} notices and {switched} other changes: the data part is fine", start["data"] in ("good", "repaired"), start)
        t.signed_in()
        home = t.board("/")
        check("the choices are still there", home.status == 200 and "3 items" in home.words(), home.words()[-600:])
        now = t.board("/notices").words()
        check("so is every notice that the dashboard had confirmed", saved > 0 and all(said(i) in now for i in range(1, saved + 1)), now[:900])
        check("no part complains about its settings", "damaged" not in home.words(), home.words()[:900])
        log = t.board("/hub/log").words()
        check("the logbook has every power cut", log.count("after a power cut") == turn and "It was on at least until" in log, log)
    files = pi.shell("cd /var/lib/liferaft && ls -A state device share system | head -40")
    t.say("what is on the card now: " + " ".join(files.split()))


def faults(t):
    """Things that go wrong while it runs, and a ruined data part."""
    check, pi = t.check, t.pi
    t.start()
    t.owner_gets_in()
    running = lambda unit: pi.shell(f"systemctl show -p MainPID --value {unit}").strip()
    for unit in ("liferaft-owner", "liferaft-guest", "liferaft-radio", "liferaft-screen", "liferaft-control"):
        before = running(unit)
        pi.shell(f"kill -KILL {before}")
        after = t.wait(lambda: (lambda p: p if p not in ("0", before) else None)(running(unit)), 60)
        ok = t.wait(lambda: pi.shell(f"systemctl is-active {unit}", check=False).strip() == "active", 120)
        check(f"{unit} is started again after a crash", after and ok, pi.shell(f"systemctl status {unit} | head -20", check=False))
    check("the private Wi-Fi is back after the crash of its part", t.wait(lambda: t.on_air("Life Raft"), 120))
    t.join("ownerphone", "Life Raft", t.wifi)
    check("the owner is still signed in or can sign in again", t.wait(lambda: t.board("/signin").status in (200, 303), 60))
    before = running("liferaft-guest")
    pi.shell(f"kill -STOP {before}")
    began = time.time()
    after = t.wait(lambda: running("liferaft-guest") not in ("0", before), 200)
    check(f"a part that hangs is started again, after {time.time() - began:.0f} s", after)
    # A Wi-Fi chip that hangs: its driver is there, and no radio. The phone's
    # radio goes with it.
    t.leave("ownerphone")
    pi.shell("modprobe -r mac80211_hwsim; modprobe mac80211_hwsim radios=0", 90)
    began = time.time()
    back = t.wait(lambda: t.on_air("Life Raft"), 400)
    said = pi.shell("journalctl -b -o cat --no-pager -u liferaft-wifi -u liferaft-control | tail -30", check=False)
    check(f"a Wi-Fi radio that hangs is turned off and on again, after {time.time() - began:.0f} s", back and "Wi-Fi drivers: mac80211_hwsim" in said, said)
    # The driver came back with a radio more, which goes to the phone.
    pi.shell("iw phy $(iw dev | awk '/^phy/{p=$1; sub(\"#\",\"\",p)} /type managed/{print p; exit}') set netns name ownerphone", check=False)
    t.signed_in()
    log = t.board("/hub/log").words()
    for text in ("The dashboard stopped and was started again.", "The guest page stopped", "The text screen stopped", "The part for Wi-Fi and power stopped", "turned its radio off and on again"):
        check(f"the logbook says: {text}", text in log, log)
    began = time.time()
    report = t.board("/hub/report", seconds=120).body
    (pi.dir / "report.txt").write_text(report)
    parts = [title for title in ("Condition", "Radios", "What happened", "Device", "Memory card", "Parts", "USB", "Networks", "What the hub's programs said", "What the system said") if f"\n== {title}" not in report]
    check(f"a problem report of {len(report) / 1000:.0f} KB comes, after {time.time() - began:.0f} s", not parts, f"without {parts}: {report[:2000]}")
    secrets = [t.wifi, t.password, NEW_PASSWORD, *re.findall(r"(?:[0-9a-f]{2}:){5}[0-9a-f]{2}", report)]
    check("without passwords and addresses of devices", not any(s in report for s in secrets), [s for s in secrets if s in report][:3] and "one of them is in it")
    # Now parts of the card are overwritten: first the beginning of the data
    # part and the first copy of its list of contents, then all copies.
    start = json.loads((Path(t.a.work) / "card.json").read_text())["parts"][2][0] * 512
    group = 128 << 20
    copies = sorted({base ** n for base in (3, 5, 7) for n in range(5)})
    for wanted, ruined in (("emptied", [(0, 6 << 20), (group, 8 << 20)]), ("lost", [(0, 6 << 20)] + [(g * group, 1 << 20) for g in copies])):
        pi.pull_the_plug()
        with open(pi.card, "r+b") as f:
            size = f.seek(0, os.SEEK_END)
            for at, many in ruined:
                if start + at + many < size:
                    f.seek(start + at)
                    f.write(os.urandom(many))
        began = time.time()
        pi.start().ready(900)
        state = pi.shell("cat /run/liferaft-start; tail -3 /run/liferaft-fsck")
        check(f"a ruined data part is {wanted}, after {time.time() - began:.0f} s", f"data={wanted}" in state, state)
        # The pretend radio is gone after a restart.
        pi.shell("modprobe mac80211_hwsim radios=1", 90)
        check("private Wi-Fi comes up all the same", t.wait(lambda: t.on_air("Life Raft"), 180), pi.shell("journalctl -b -o cat -u 'liferaft-*' | tail -30", check=False))
        # What guests would get. Their network isn't on, so its address is borrowed.
        pi.shell("ip addr add 192.168.50.1/32 dev lo")
        water = t.wait(lambda: (lambda page: page if "oil" in page else "")(pi.shell("busybox wget -q -O - http://192.168.50.1:8090/en/guide/water 2>/dev/null", check=False)), 90)
        check("the built-in guides are still there for guests", water, pi.shell("systemctl status liferaft-guest | tail -20; journalctl -b -o cat -u 'liferaft-guest' | tail", check=False))
        # The most important guides come from the part of the card that is never written to. Copying them takes a while.
        size = t.wait(lambda: (lambda n: n if n > 100000 else 0)(int(pi.shell("busybox wget -q -O - http://192.168.50.1:8090/file/water-es 2>/dev/null | wc -c", check=False))), 120)
        many = int(pi.shell("ls /var/lib/liferaft/library/documents 2>/dev/null | wc -l", check=False))
        check(f"the {many} most important guides are there too", many > 40 and size, pi.shell("ls -la /var/lib/liferaft /var/lib/liferaft/library; journalctl -b -o cat -u 'liferaft-owner' | tail", check=False))
        pi.shell("ip addr del 192.168.50.1/32 dev lo")


def door(t):
    """The network cable leads nowhere until the owner opens the door."""
    check, pi = t.check, t.pi
    t.start()
    t.owner_gets_in()
    # A computer right at the other end of a cable, with no router around.
    pi.shell("ip link add eth0 type veth peer name cable; ip netns add laptop; ip link set cable netns laptop; "
             "ip link set eth0 up; ip -n laptop addr add 169.254.7.7/16 dev cable; ip -n laptop link set cable up; ip -n laptop link set lo up")
    pi.shell("mkdir -p /tmp/laptop && ssh-keygen -q -t ed25519 -N '' -C test -f /tmp/laptop/key && ssh-keygen -q -t ed25519 -N '' -C other -f /tmp/laptop/other", 60)
    found = t.wait(lambda: re.search(r"inet ([\d.]+)", pi.shell("ip -4 -o address show dev eth0")), 90)
    check("both ends of a cable without a router find an address", found and found[1].startswith("169.254."), found)
    hub = [found[1] if found else "169.254.0.1"]
    port = lambda n: t.run("laptop", f"busybox nc -w 3 {hub[0]} {n} < /dev/null; echo $?").strip()
    check("closed: nothing answers at the cable", all(port(n).endswith("1") for n in (22, 80, 443, 8090, 8443, 8442, 53)), [port(n) for n in (22, 80, 443)])
    public = pi.shell("cat /tmp/laptop/key.pub").strip()
    page = t.board("/hub")
    odd = t.board("/hub/door", f"key={page.field('key')}", "public=command=evil ssh-ed25519 AAAA")
    check("something that isn't a key is refused", "problem=key" in odd.to, odd.text)
    done = t.board("/hub/door", f"key={page.field('key')}", f"public={public}")
    check("the owner opens it for one key", "done=door-open" in done.to, done.text)
    page = t.board("/hub")
    login = os.environ.get("LIFERAFT_LOGIN", "raft")
    check("the dashboard says where to knock", f"ssh {login}@{hub[0]}" in page.words(), page.words()[-600:])
    def ssh(key, user, command):
        options = "-o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o BatchMode=yes -o ConnectTimeout=20"
        return t.run("laptop", f"ssh -n {options} -i /tmp/laptop/{key} {user}@{hub[0]} '{command}'", 90)
    inside = ssh("key", login, "id -un; sudo id -un")
    check("the right key gets in and may repair things", login in inside and "root" in inside, inside)
    other = ssh("other", login, "id")
    check("another key doesn't", "uid=" not in other and "Permission denied" in other, other)
    root = ssh("key", "root", "id")
    check("nobody comes in as root", "uid=" not in root and "Permission denied" in root, root)
    check("the dashboard isn't on the cable", port(8443).endswith("1") and port(443).endswith("1"))
    # The same cable in a router, which hands out addresses.
    pi.shell("ip -n laptop link set cable down; ip -n laptop addr flush dev cable; ip -n laptop addr add 10.9.8.2/24 dev cable; sleep 8; ip -n laptop link set cable up; "
             "ip netns exec laptop dnsmasq --conf-file=/dev/null --port=0 --interface=cable --bind-dynamic --dhcp-range=10.9.8.50,10.9.8.60,1h --dhcp-leasefile=/tmp/laptop/leases --pid-file=/tmp/laptop/pid", 60)
    found = t.wait(lambda: re.search(rf"ssh {re.escape(login)}@(10\.9\.8\.\d+)", t.board("/hub").words()), 90)
    check("a router's address is on the dashboard too", found, pi.shell("ip -4 address show dev eth0"))
    hub[0] = found[1] if found else "10.9.8.1"
    check("and the key works there", login in ssh("key", login, "id -un"))
    page = t.board("/hub")
    shut = t.board("/hub/door", f"key={page.field('key')}")
    check("the owner closes it again", "done=door-closed" in shut.to and t.wait(lambda: port(22).endswith("1"), 20), shut.text)


def command(t):
    """Checks in with Life Raft Command, over the network cable, and only there."""
    import base64
    import hashlib
    import json
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    from cryptography.hazmat.primitives.serialization import load_der_public_key
    check, pi = t.check, t.pi
    key = Ed25519PrivateKey.generate()
    der = bytes.fromhex("302a300506032b6570032100") + key.public_key().public_bytes_raw()
    asked, device, action = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())
    hub = {}

    def cable():
        """A router with a computer behind it, where Command runs. Its other address is out in the internet."""
        pi.shell("mkdir -p /tmp/laptop; ip link add eth0 type veth peer name cable; ip netns add laptop; ip link set cable netns laptop; ip link set eth0 up; "
                 "ip -n laptop addr add 10.9.8.2/24 dev cable; ip -n laptop addr add 203.0.113.9/32 dev cable; ip -n laptop link set cable up; ip -n laptop link set lo up; "
                 "ip netns exec laptop dnsmasq --conf-file=/dev/null --port=0 --interface=cable --bind-dynamic --dhcp-range=10.9.8.50,10.9.8.60,1h "
                 "--dhcp-leasefile=/tmp/laptop/leases --pid-file=/tmp/laptop/pid", 60)
        pi.put("/tmp/laptop/command.pl", (Path(__file__).parent / "command.pl").read_text())
        pi.shell("rm -f /tmp/laptop/in /tmp/laptop/out; systemd-run -q --unit=pretend-command ip netns exec laptop perl /tmp/laptop/command.pl /tmp/laptop")
        return t.wait(lambda: "10.9.8." in pi.shell("ip -4 -o address show dev eth0"), 90)

    def comes(seconds=90):
        """The next message of the hub: where it goes, its headers and its body."""
        text = t.wait(lambda: pi.shell("cat /tmp/laptop/in 2>/dev/null && rm /tmp/laptop/in", check=False).strip(), seconds)
        if not text:
            return None, {}, b""
        head, body = (bytes.fromhex(x) for x in (text.split("\n") + [""])[:2])
        first, *rest = head.decode().strip().split("\r\n")
        return first.split()[1], {k.lower(): v.strip() for k, v in (line.split(":", 1) for line in rest)}, body

    def goes(answer, by=key, code=200):
        body = json.dumps(answer).encode()
        signature = base64.b64encode(by.sign(b"liferaft-checkin-answer-v1\n" + body)).decode()
        pi.put("/tmp/laptop/.out", f"HTTP/1.1 {code} X\r\nX-Life-Raft-Signature: {signature}\r\nContent-Length: {len(body)}\r\n\r\n".encode() + body)
        pi.shell("mv /tmp/laptop/.out /tmp/laptop/out")

    def hears(actions=(), by=key):
        """One whole check-in. Says what the hub has reported."""
        path, headers, body = comes()
        if path != "/api/v1/device/checkin":
            return {}
        try:
            hub["key"].verify(base64.b64decode(headers["x-life-raft-signature"]), b"liferaft-checkin-v1\n" + body)
        except Exception:
            return {"unsigned": True}
        said = json.loads(body)
        goes({"schema": "liferaft.checkin-answer/1", "counter": said["counter"], "server_time": int(time.time()), "actions": list(actions)}, by)
        return said

    def page():
        return t.board("/hub/command")

    def tell(**form):
        return t.board("/hub/command", f"key={page().field('key')}", *(f"{k}={v}" for k, v in form.items()))

    t.start()
    t.owner_gets_in()
    check("there is a cable with a router", cable(), pi.shell("ip -4 address show dev eth0"))
    check("by itself the hub tells nobody anything", comes(20)[0] is None and "tell anything to any server" in page().words(), page().words())
    # What the part that checks in can reach at all.
    knock = lambda who, to, port: pi.shell(f"{who} busybox nc -w 3 {to} {port} < /dev/null; echo $?", check=False).strip().endswith("0")
    link = "setpriv --reuid 975 --regid 975 --clear-groups"
    pi.shell("ip route add 203.0.113.9/32 dev eth0; ip netns exec laptop sh -c 'busybox nc -l -p 4319 > /dev/null & busybox nc -l -p 4320 > /dev/null &'")
    check("everybody else gets to a computer in the internet", knock("", "203.0.113.9", 4319), pi.last[-400:])
    check("the part that checks in doesn't", not knock(link, "203.0.113.9", 4320))
    check("nor to the hub's own programs", not knock(link, "127.0.0.1", 22) and not knock(link, "10.77.0.1", 53))
    check("but it gets to a computer at home", knock(link, "10.9.8.2", 4318), pi.last[-400:])
    pi.shell("rm -f /tmp/laptop/in")
    check("it runs as a user of its own", pi.shell("ps -o user:20= -C liferaft | sort -u").find("liferaft-link") >= 0, pi.shell("ps -eo user:20,args | grep liferaft"))

    code = json.dumps({"id": asked, "code": "abcdefghijklmnopqrstuvwxyzABCDEF", "server": hashlib.sha256(der).hexdigest()}, separators=(",", ":"))
    away = tell(do="join", address="203.0.113.9:4318", code=code)
    check("an address outside the home is refused", "problem=" in away.to, away.text)
    done = tell(do="join", address="10.9.8.2:4318", code=code)
    check("the owner adds the hub", "done=command-joining" in done.to, done.text)
    path, _, body = comes()
    claim = json.loads(body or b"{}")
    check("it asks to be let in", path == "/api/v1/enrollment/claim" and claim.get("token_id") == asked, (path, claim, page().words()[:900], pi.shell("journalctl -b -o cat --no-pager -u pretend-command -u liferaft-link | tail -20; systemctl status pretend-command --no-pager | head -5; ip netns exec laptop ss -ltn; nft list chain inet liferaft link 2>&1 | head; ls -la /tmp/laptop", check=False)))
    if not claim:
        return
    theirs = base64.b64decode(claim["public_key"])
    hub["key"] = load_der_public_key(theirs)
    goes({"state": "waiting"}, code=202)
    number = hashlib.sha256(theirs).hexdigest()
    check("the dashboard shows the number to compare", t.wait(lambda: number in page().body.replace(" ", ""), 30), page().words())
    path, _, _ = comes()
    check("it asks whether somebody has compared it", path == "/api/v1/enrollment/claimed", path)
    goes({"state": "approved", "device_id": device, "server_key": base64.b64encode(der).decode()})
    said = hears()
    check("then it checks in", said.get("counter") and said.get("supports", said.get("status", {}).get("supports")) == ["refresh_status"], said)
    check("the dashboard says so", t.wait(lambda: "Connected" in page().words(), 30), page().words())
    check("what it says has no password and no name of a Wi-Fi in it", not any(x in json.dumps(said) for x in (t.wifi, "Life Raft Guest", "10.9.8.", "10.77.")), said)

    tell(do="now")
    hears(by=Ed25519PrivateKey.generate())
    check("it doesn't listen to another server", t.wait(lambda: "No contact" in page().words() or "another server" in page().words(), 30), page().words())
    restart = {"id": action, "type": "restart", "params": {}, "expires_in": 600}
    tell(do="now")
    hears([restart])
    tell(do="now")
    said = hears()
    acks = lambda said: [(a["action_id"] if "action_id" in a else a.get("id"), a["state"]) for a in said.get("acks", [])]
    check("a restart that the owner hasn't allowed is refused", acks(said) == [(action, "refused")], said)
    tell(do="restarts", on="1")
    said = hears()
    check("the owner allows it", "restart" in json.dumps(said), said)
    again = {**restart, "id": str(uuid.uuid4())}
    tell(do="now")
    hears([again])
    said = hears()
    check("Command hears first that it is accepted", acks(said) == [(again["id"], "accepted")], said)
    t.again("restart")
    t.signed_in()
    cable()
    # It has tried without the cable, and tries again after 30 seconds, then 60, then 120.
    said = hears([again]) or hears([again])
    check("the hub restarts, still knows Command, and reports it", acks(said) == [(again["id"], "done")], said)
    time.sleep(20)
    check("asked for the same again, it stays up", "Connected" in page().words(), page().words())
    check("only its own part can read its key", pi.shell("find /var/lib/liferaft -user liferaft-link -type f -printf '%m '").split() == ["600", "600"], pi.shell("find /var/lib/liferaft -user liferaft-link -ls"))
    left = tell(do="leave")
    check("the owner takes it off", "done=command-left" in left.to and "tell anything to any server" in page().words(), left.text)
    pi.shell("rm -f /tmp/laptop/in")
    check("and it is quiet again", comes(20)[0] is None)


class Radio:
    """A pretend radio on the kernel's own pretend USB. The hub sees a real serial line and a real drive."""

    def __init__(self, t):
        self.t, self.pi = t, t.pi

    def plug_in(self, software):
        self.pi.shell("modprobe -a usbip-vudc vhci-hcd libcomposite usb_f_acm usb_f_mass_storage usbmon; mkdir -p /run/pretend; "
                      "mountpoint -q /sys/kernel/debug || mount -t debugfs none /sys/kernel/debug; "
                      f"systemd-run -q --unit=pretend-radio liferaft pretend-radio --firmware /var/lib/liferaft/firmware --software {software} --state /run/pretend", 60)

    def hand(self, what, text=""):
        # The radio never sees a file that isn't finished.
        self.pi.shell(f"echo '{text}' > /run/pretend/.{what} && mv /run/pretend/.{what} /run/pretend/{what}")

    def log(self):
        return self.pi.shell("journalctl -b -o cat --no-pager -u pretend-radio -u liferaft-radio | tail -40", check=False)

    def spot(self):
        """Its page: a socket has a name such as 1-1, whichever the kernel gave it."""
        found = re.search(r'href="(/radios/at/[^"/]+)"', self.t.board("/radios").body)
        return found and html.unescape(found[1])

    def until(self, path, words, seconds=120):
        end = time.time() + seconds
        while time.time() < end:
            page = self.t.board(path)
            if words in page.words():
                return page
            time.sleep(2)
        self.t.check(f"{path} says: {words}", False, page.words()[-700:] + "\n" + self.log())
        self.t.stop("the rest makes no sense without that")

    def work(self, presses, seconds=900):
        """Follows a change to its end, and presses the button whenever the dashboard asks for it."""
        t, seen, asked = self.t, [], 0
        end = time.time() + seconds
        while time.time() < end:
            page = t.board("/radios/work")
            title = re.search(r"<h1>(.*?)</h1>", page.body, re.S)
            title = html.unescape(title[1]).strip() if title else ""
            if title and (not seen or seen[-1] != title):
                seen.append(title)
                t.say(f"     {title}")
                if title in ("Press the reset button twice", "Press two buttons"):
                    asked += 1
                    self.hand("press")
            if "/radios/work/noted" in page.body:
                break
            time.sleep(2)
        if presses is not None:
            t.check(f"it asked for the button {presses} times", asked == presses, seen)
        return page

    def noted(self, page):
        return self.t.board("/radios/work/noted", f"key={page.field('key')}")

    def memory(self):
        """What is in its memory, as a sum over every byte."""
        self.pi.shell("rm -f /run/pretend/sum-is")
        self.hand("sum")
        return self.t.wait(lambda: self.pi.shell("cat /run/pretend/sum-is 2>/dev/null", check=False).strip(), 30)


def radio(t):
    """A pretend Solar Node."""
    check, pi = t.check, t.pi
    r = Radio(t)
    plug_in, hand, log, spot, until, work, noted = r.plug_in, r.hand, r.log, r.spot, r.until, r.work, r.noted
    first, second = "meshtastic-seeed-solar-node-node", "meshcore-sensecap-solar-companion-usb"

    t.start()
    t.owner_gets_in()
    stock = t.board("/radios")
    check("the hub has the radio software", "for 144 compatible radio boards" in stock.words(), stock.words()[-600:])
    plug_in(first)
    at = t.wait(spot, 60)
    if not check("the dashboard shows a radio that was plugged in", at, log() + pi.shell("dmesg | tail -20")):
        t.stop("without the radio the rest makes no sense")
    one = until(at, "Robin's house")
    check("it says what runs on it", "Meshtastic" in one.words(), one.words())
    # The dashboard as the app for this radio.
    key = f"key={one.field('key')}"
    mesh = re.search(r'action="(/messages/[^/"]+)/use"', one.body)[1]
    t.board(f"{mesh}/use", key, "on=1")
    until("/messages", "Meshtastic. Connected.")
    hand("air", "Water at the school until six")
    page = until("/messages", "Water at the school until six", 60)
    check("a message from the air arrives", True)
    public = re.search(r'class="row chat new" href="([^"#]+)', page.body)[1]
    t.board(public, key, "text=Is there any left?")
    until(public, "At least one other radio has it", 60)
    alex = re.search(r'href="(/messages/[^"#]+/p[^"#]+)#end"', t.board(f"{mesh}/people").body)[1]
    t.board(alex, key, "text=Are you home?")
    until(alex, "Arrived", 60)
    check("texts go out to everybody and to one person", True)

    # To MeshCore.
    choice = f"{at}/software?board=seeed-sensecap-solar-node&image={second}"
    plan = until(choice, "SWITCH TO MESHCORE")
    def switch(page):
        return t.board(f"{at}/software", f"key={page.field('key')}", "board=seeed-sensecap-solar-node", f"image={second}", "then=first", "name=Raft", "typed=SWITCH TO MESHCORE")
    sent = switch(plan)
    check("the change begins", sent.to == "/radios/work", sent.text[:600] + sent.words()[-600:])
    done = work(None)
    check("the radio runs MeshCore", "The radio is ready" in done.words(), done.words() + log())
    noted(done)
    one = t.board(at)
    check("the page of the radio knows it at once", ">Raft</h1>" in one.body and "MeshCore" in one.words(), one.words())
    page = until("/messages", "MeshCore. Connected.", 60)
    check("the hub goes on with messages, and keeps the old ones", "Is there any left?" in page.words(), page.words())

    # And back, but this time the power goes in the middle.
    copy = re.search(r"/back/([^\"]+)", one.body)
    if not check("its copy is there", copy, one.words()):
        t.stop("without the copy there is no way back")
    back = f"{at}/back/{html.unescape(copy[1])}"
    plan = until(back, "PUT IT BACK")
    sent = t.board(back, f"key={plan.field('key')}", "typed=PUT IT BACK")
    check("the way back begins", sent.to == "/radios/work", sent.text[:600] + sent.words()[-600:])
    writing = t.wait(lambda: (lambda page: "reset button twice" in page.words() and page)(t.board("/radios/work")), 200)
    check("it asks for the reset button", writing, t.board("/radios/work").words())
    pressed = []
    def writing():
        """Presses once each time it is asked for. The page needs a moment to see that."""
        page = t.board("/radios/work").words()
        asks = "reset button twice" in page
        if asks and not pressed:
            hand("press")
            pressed.append(True)
        elif not asks:
            pressed.clear()
        return "Writing the new software" in page
    check("the new software is on its way when the power goes", t.wait(writing, 200))
    t.again()
    t.signed_in()
    plug_in(second)
    at = t.wait(spot, 60)
    page = t.board("/radios")
    check("after a power cut the hub says that a radio isn't finished", "may appear dark, but it isn't damaged" in page.words(), page.words())
    talk = t.board(public).words()
    check("messages are still there after a power cut", "Water at the school until six" in talk and "Is there any left?" in talk, talk)
    plan = until(back, "PUT IT BACK")
    sent = t.board(back, f"key={plan.field('key')}", "typed=PUT IT BACK")
    check("it can be put back all the same", sent.to == "/radios/work", sent.words()[-600:])
    done = work(None)
    check("the radio runs Meshtastic again", "The radio is ready" in done.words(), done.words() + log())
    noted(done)
    one = until(at, "Robin's house")
    check("with the settings that it had", "Meshtastic" in one.words() and "Family" in one.words(), one.words())
    look = "; ".join(f"nsenter -t $(systemctl show -p MainPID --value liferaft-{part}) -m runuser -u liferaft-{part} -- ls /var/lib/liferaft/radio/copies" for part in ("screen", "guest"))
    closed = pi.shell(look, check=False)
    check("other parts can't read the keys in the copies", closed.count("ermission denied") == 2, closed)


def air(t):
    """The hub answers people over LoRa by itself, and one person hears about a power cut."""
    check, pi = t.check, t.pi
    r = Radio(t)
    t.start()
    t.owner_gets_in()
    page = t.board("/notices")
    posted = t.board("/notices", f"key={page.field('key')}", "message_en=Water at the school until six.", "message_es=Agua en la escuela hasta las seis.", "area_en=Example Town", "source=the air test", "age_minutes=0", "hours=24")
    check("a notice is up", "done=posted" in posted.to, posted.words()[:900])
    r.plug_in("meshtastic-seeed-solar-node-node")
    one = r.until(t.wait(r.spot, 60), "Robin's house")
    key = f"key={one.field('key')}"
    mesh = re.search(r'action="(/messages/[^/"]+)/use"', one.body)[1]
    t.board(f"{mesh}/use", key, "on=1")
    r.until("/messages", "Meshtastic. Connected.")
    alex = re.search(r'href="(/messages/[^"#]+/p[^"#]+)#end"', t.board(f"{mesh}/people").body)[1]
    said = lambda: [html.unescape(s) for s in re.findall(r'<p class="said"[^>]*>(.*?)</p>', t.board(alex).body, re.S)]
    says = lambda words, seconds=90: t.wait(lambda: any(words in s for s in said()), seconds)

    r.hand("ask", "?agua")
    check("somebody asks the hub", says("?agua"), said())
    time.sleep(10)
    check("nobody answers before the owner wants that", said()[-1] == "?agua", said())
    on = t.board(f"{mesh}/answers", key, "on=1")
    check("the owner turns the answers on", "done=answering" in on.to, on.text[:300] + on.words()[-600:])
    r.hand("ask", "?agua")
    check("then the guide for water comes, in Spanish and in three texts", says("3/3 ") and [s[:4] for s in said()[-3:]] == ["1/3 ", "2/3 ", "3/3 "] and "Hierva" in said()[-3], said())
    r.hand("ask", "?notices")
    check("and the notice that the owner has posted", says("Example Town: Water at the school until six."), str(said()) + r.log())
    r.hand("ask", "?status")
    check("but not how the hub is", says("I don't know that word"), said())
    chosen = t.board(f"{mesh}/warn", key, f"chat={alex.rsplit('/', 1)[1]}", "lang=en")
    check("the owner chooses somebody who hears about trouble", "done=warned" in chosen.to and says("Life Raft will write to you here"), chosen.text[:300] + str(said()))
    r.hand("ask", "?status")
    check("now they get to know how it is", says("Private Wi-Fi is on."), said())

    group, whom = "/messages/group", alex.split("/")[2:4]
    shows = lambda path, words, seconds=90: t.wait(lambda: words in t.board(path).words(), seconds)
    added = t.board(f"{group}/add", key, f"who={' '.join(whom)}", "lang=es")
    check("the owner puts somebody into the group", "done=joined" in added.to and says("Ya está en su grupo"), added.text[:300] + str(said()))
    asked = t.board(f"{group}/ask", key, "sure=1")
    check("asks whether everybody is OK", "done=asked" in asked.to and says("¿Está bien?") and shows(group, "The question arrived"), asked.text[:300] + t.board(group).words())
    r.hand("ask", "2 me caí por la escalera")
    check("and sees who needs help", shows(group, "Needs help") and "me caí por la escalera" in html.unescape(t.board(group).body) and shows("/", "1 person in your group needs help"), t.board("/").words()[:900] + t.board(group).words())
    check("the person knows that it was understood", says("Anotado, necesita ayuda"), said())
    r.hand("ask", "?quién")
    check("whoever is in the group can ask about the others", says("Necesitan ayuda: "), said())

    now = t.board("/")
    t.board("/guests/open", f"key={now.field('key')}", "mode=open", "confirm=1", "minutes=0", seconds=120)
    joined = t.join("ana", "Life Raft Guest")
    guest = f"http://{GUEST}"
    check("a guest sees on the first page that the hub answers", "address" in joined and t.wait(lambda: 'href="/en/ask"' in t.open("ana", f"{guest}/en/").body, 60), joined)
    page = t.open("ana", f"{guest}/en/ask")
    check("and how to ask it from far away", "Robin's house" in page.words() and "?water" in page.words() and 'class="qr"' in page.body, page.words())

    pi.shell("sync")
    t.again()
    t.signed_in()
    r.plug_in("meshtastic-seeed-solar-node-node")
    check("after a power cut the hub tells them about it", says("after a power cut", 240), str(said()) + r.log())
    t.say(f"     {said()[-1]}")
    r.hand("ask", "?rcp")
    check("and goes on answering", says("compresiones", 120) or "RCP" in said()[-1], said())
    known = t.board(group)
    check("it still knows who needs help", "Needs help" in known.words() and "me caí" in html.unescape(known.body), known.words())
    r.hand("ask", "?ok")
    check("until they are OK", shows(group, "They said so") and shows(group, "1 OK") and says("Anotado, está bien"), t.board(group).words() + str(said()))


def heltec(t):
    """A pretend Heltec V4. The hub restarts its chip into the loader over the wires of the line, so this takes no hands."""
    check, r = t.check, Radio(t)
    first, second = "meshtastic-heltec-v4-node", "meshcore-heltec-v4-companion-usb"
    t.start()
    t.owner_gets_in()
    r.plug_in(first)
    at = t.wait(r.spot, 60)
    if not check("the dashboard shows a radio that was plugged in", at, r.log()):
        t.stop("without the radio the rest makes no sense")
    one = r.until(at, "Robin's house")
    before = r.memory()

    # Which board it is can only be seen from inside.
    began = t.board(f"{at}/inspect", f"key={one.field('key')}")
    check("the hub looks at the chip", began.to == "/radios/work", began.words()[-600:])
    r.noted(r.work(0))
    one = r.until(at, "Heltec WiFi LoRa 32 V4")
    check("it finds the chip and its memory", "ESP32-S3" in one.words() and "16 MB" in one.words(), one.words())
    choice = f"{at}/software?board=heltec-wifi-lora-32-v4&image={second}"
    plan = r.until(choice, "SWITCH TO MESHCORE")
    begin = time.time()
    sent = t.board(f"{at}/software", f"key={plan.field('key')}", "board=heltec-wifi-lora-32-v4", f"image={second}", "then=first", "name=Raft", "typed=SWITCH TO MESHCORE")
    check("the change begins", sent.to == "/radios/work", sent.text[:600] + sent.words()[-600:])
    done = r.work(0)
    check(f"the radio runs MeshCore, after {time.time() - begin:.0f} s", "The radio is ready" in done.words(), done.words() + r.log())
    r.noted(done)
    one = t.board(at)
    check("the page of the radio knows it at once", ">Raft</h1>" in one.body and "MeshCore" in one.words(), one.words())

    copy = re.search(r"/back/([^\"]+)", one.body)
    if not check("its copy is there", copy, one.words()):
        t.stop("without the copy there is no way back")
    back = f"{at}/back/{html.unescape(copy[1])}"
    plan = r.until(back, "PUT IT BACK")
    sent = t.board(back, f"key={plan.field('key')}", "typed=PUT IT BACK")
    check("the way back begins", sent.to == "/radios/work", sent.text[:600] + sent.words()[-600:])
    done = r.work(0)
    check("the radio runs Meshtastic again", "The radio is ready" in done.words(), done.words() + r.log())
    r.noted(done)
    r.until(at, "Robin's house")
    after = r.memory()
    check("every byte in its memory is as before", len(before) == 64 and before == after, f"{before} {after}")


def code_for_phones(path):
    """Whether a picture of the screen has a whole code on its right side: squares of one color each, and the three
    larger ones in its corners. Says how wide it is."""
    data = path.read_bytes()
    wide, high = map(int, data.split(b"\n")[1].split())
    light = lambda x, y: data[len(data) - (high * wide - y * wide - x) * 3] > 200
    # Its light border is the first thing on the right that is so tall. Letters are not.
    left = next((x for x in range(wide // 2, wide) if sum(light(x, y) for y in range(high)) > 150), None)
    if left is None:
        return 0
    rows = [y for y in range(high) if all(light(x, y) for x in range(left, left + 16))]
    top, down = min(rows), max(rows) + 1 - min(rows)
    across = max(x for x in range(left, wide) if light(x, top)) + 1 - left
    # One letter is 8 pixels wide and shows two squares, one above the other.
    side = across // 8
    whole = across % 8 == 0 and across - 8 <= down <= across + 8
    cell = lambda x, y: {light(left + x * 8 + i, top + y * 8 + j) for i in range(8) for j in range(8)}
    whole = whole and all(len(cell(x, y)) == 1 for x in range(side) for y in range(side))
    ring = lambda i, j: max(abs(i - 3), abs(j - 3)) == 2
    corners = [(2, 2), (side - 9, 2), (2, side - 9)]
    whole = whole and all(cell(x + i, y + j) == {ring(i, j)} for x, y in corners for i in range(7) for j in range(7))
    return side - 4 if whole else 0


def alone(t):
    """A screen and a keyboard on the hub. One phone comes by once, to choose a password."""
    check, pi, r = t.check, t.pi, Radio(t)
    t.start()
    runs = lambda part: t.wait(lambda: pi.shell(f"systemctl is-active liferaft-{part}", check=False).strip() == "active", 240)
    check("the text screen runs", runs("control") and runs("screen") and runs("radio"))
    t.wait(lambda: t.on_air("Life Raft"), 120)
    guests = lambda: t.ask({"ask": "status"})["network"]["guest"]
    pi.type("g1")
    check("two keys open guest Wi-Fi", t.wait(guests, 90))
    pi.type("\x1b")
    time.sleep(3)
    pi.picture(pi.dir / "guests.ppm")
    side = code_for_phones(pi.dir / "guests.ppm")
    check(f"the screen shows a code for phones, {side} squares wide", side in (25, 29, 33, 37))
    pi.type("gx")
    check("and two close it", t.wait(lambda: not guests(), 90))

    asked = lambda what: t.ask({"ask": what}, more="--radio")
    r.plug_in("meshtastic-heltec-v4-node")
    check("a radio is plugged in and says who it is", t.wait(lambda: any(s.get("id") for s in asked("view")["radios"]), 120), r.log())
    time.sleep(6)
    is_open = lambda: asked("view").get("screen_open", False)
    as_screen = lambda ask: pi.shell("nsenter -t $(systemctl show -p MainPID --value liferaft-screen) -m runuser -u liferaft-screen -- "
                                     f"""liferaft ask '{ask}' --radio""", check=False)
    said = as_screen('{"ask":"chats"}') + as_screen('{"ask":"screen-open"}')
    check("without the password, the screen gets no messages and can't let itself in", said.count("not-yours") == 2 and not is_open(), said)
    pi.type("\x1bm")
    time.sleep(2)
    pi.type("not the password\n")
    time.sleep(8)
    pi.picture(pi.dir / "wrong.ppm")
    check("a wrong password at the keyboard opens nothing", not is_open())
    pi.type(t.password + "\n")
    time.sleep(12)
    pi.picture(pi.dir / "first.ppm")
    check("nor does the code from the first day, before there is a password", not is_open())
    pi.type("\x1b")
    t.owner_gets_in()
    pi.type("\x1bm")
    time.sleep(2)
    pi.type(NEW_PASSWORD + "\n")
    check("the dashboard's password opens the messages", t.wait(is_open, 60), pi.shell("journalctl -u liferaft-screen -u liferaft-owner -n 20 --no-pager", check=False))
    time.sleep(4)
    pi.picture(pi.dir / "use.ppm")
    pi.type("\n")
    check("one key uses it for messages", t.wait(lambda: any(s["link"] == "open" for s in asked("chats")["stations"]), 120), asked("chats"))
    r.hand("air", "Water at the school until six")
    check("a message from the air arrives", t.wait(lambda: asked("view")["unread"] == 1, 60), asked("view"))
    time.sleep(5)
    pi.picture(pi.dir / "list.ppm")
    pi.type("\n")
    check("opening the conversation counts as reading it", t.wait(lambda: asked("view")["unread"] == 0, 30), asked("view"))
    text = "On my way. 5 minutes?"
    pi.type(text + "\n")
    last = lambda: [(c["last"]["text"], c["last"]["state"]) for c in asked("chats")["chats"]]
    check("what is typed at the hub goes out over the air", t.wait(lambda: (text, "passed") in last(), 60), last())
    time.sleep(4)
    pi.picture(pi.dir / "talk.ppm")
    pi.type("\x1b\x1b")
    check("going back closes them for the next person", t.wait(lambda: not is_open(), 30))
    look = "nsenter -t $(systemctl show -p MainPID --value liferaft-screen) -m runuser -u liferaft-screen -- liferaft ask"
    said = pi.shell(look + """ '{"ask":"channels","radio":"m43001234"}' --radio""", check=False)
    check("the screen can't ask for the keys of a channel", "not-yours" in said, said)
    check("nothing stopped on the way", pi.shell("systemctl show -p NRestarts --value liferaft-screen").strip() == "0")


def clock(t):
    """A clock chip with a battery. The pretend Pi's own one never answers, so the kernel's file for it is made up."""
    check, pi = t.check, t.pi
    chip = "/sys/class/rtc/rtc0/since_epoch"
    kept = lambda: t.ask({"ask": "status"})["clock"]
    year = lambda: pi.shell("date -u +%Y").strip()
    up = lambda: t.wait(lambda: pi.shell("systemctl is-active liferaft-control", check=False).strip() == "active", 120)
    t.start()
    up()
    check("without a chip nobody has checked the time", kept() == "unchecked", kept())
    old = int(pi.shell("date +%s"))
    pi.shell(f"mount -t tmpfs none /sys/class/rtc; mkdir /sys/class/rtc/rtc0; echo {old - 1000 * 86400} > {chip}")
    time.sleep(45)
    check("a chip whose battery was empty is not believed", kept() == "unchecked" and abs(int(pi.shell("date +%s")) - old) < 600, year())
    pi.shell(f"echo $(( $(date +%s) + 400 * 86400 )) > {chip}")
    check("a chip that turns up late sets the time", t.wait(lambda: kept() == "chip", 90) and int(year()) > 2026, year())
    pi.shell("systemctl restart liferaft-control", 200)
    up()
    check("and does so again at the next start", t.wait(lambda: kept() == "chip", 90), kept())
    new = int(pi.shell("date +%s")) + 86400
    t.ask({"ask": "set-clock", "seconds": new})
    check("the owner's time wins", kept() == "owner" and abs(int(pi.shell("date +%s")) - new) < 90, kept())
    # There is nothing to write to here, but the program for it has to be there.
    said = pi.shell("busybox hwclock --systohc --utc 2>&1", check=False)
    check("the program that writes to the chip is there", "rtc" in said and "applet" not in said, said)


def spare(t):
    """A second card in a reader becomes a spare, and takes the place of the first one."""
    check, pi = t.check, t.pi
    # Pretend cards only come in sizes like this one, which is sold as 17 GB.
    pi.reader = pi.dir.parent / "spare-reader.img"
    pi.reader.unlink(missing_ok=True)
    with open(pi.reader, "wb") as f:
        f.truncate(16 << 30)
    t.start()
    # The pretend card reader writes 1.6 MB in a second, so only a small library comes along.
    small = pi.shell("cd /var/lib/liferaft && rm -rf library/maps/* library/archives/* library/apps/* firmware/* library/text/map-* && find library/documents -size +1500k -delete; sync; du -sm .")
    t.say(f"MB on the data part: {small}")
    t.owner_gets_in()
    def post(text):
        page = t.board("/notices")
        fields = {"key": page.field("key"), "rev": page.field("rev"), "message_en": text, "message_es": text, "area_en": "Example Town", "source": "a neighbor", "age_minutes": "0", "hours": "24"}
        return t.board("/notices", *[f"{k}={v}" for k, v in fields.items()])
    up = post("Water at the library")
    check("a notice is up", "done=posted" in up.to, up.words()[:900])
    state = lambda: pi.shell("cat /run/liferaft-spare/progress.json; journalctl -b -o cat --no-pager -u liferaft-spare | tail -20; cat /proc/partitions; losetup -a", check=False)
    def order(typed=""):
        page = t.board("/hub/spare")
        return t.board("/hub/spare", f"key={page.field('key')}", f"at={page.field('at')}", f"bytes={page.field('bytes')}", f"typed={typed}")
    def follow(seconds=1500):
        end, seen = time.time() + seconds, []
        while time.time() < end:
            page = t.board("/hub/spare")
            title = re.search(r"<h1>(.*?)</h1>", page.body, re.S)
            if title and (not seen or seen[-1] != title[1]):
                seen.append(title[1])
                t.say(f"     {title[1]}")
            if "data-again" not in page.body:
                return page
            time.sleep(3)
        return page
    page = t.board("/hub/spare")
    if not check("the dashboard shows the card in the reader", "ERASE 17 GB" in page.words() and "looks empty" in page.words(), page.words() + state()):
        t.stop("without that card there is nothing to do")
    wrong = order("yes")
    check("nothing is erased without the right words", "problem=typed" in wrong.to, wrong.text[:500])
    began = time.time()
    sent = order("ERASE 17 GB")
    check("the hub begins", sent.status == 303 and "problem" not in sent.to, sent.text[:500] + state())
    halfway = t.board("/")
    check("the dashboard goes on as usual", halfway.status == 200, halfway.text[:300])
    # Somebody pulls the card out while it is being written.
    t.wait(lambda: "Copying the guides" in t.board("/hub/spare").words(), 600)
    time.sleep(5)
    said = pi.pull_the_reader()
    done = follow(300)
    check("the hub says that the card was taken out", "The card was taken out" in done.words(), said + done.words() + state())
    left = pi.shell("losetup -a | grep -v squashfs; mount | grep liferaft-spare; systemctl is-active liferaft-spare", check=False)
    check("it lets go of the card", "loop" not in left and "liferaft-spare" not in left and "inactive" in left, left)
    t.again()
    t.signed_in()
    page = t.board("/hub/spare")
    check("a card that is only half written isn't taken for a good one", "ERASE 17 GB" in page.words() and "looks empty" in page.words(), page.words() + state())
    order("ERASE 17 GB")
    began = time.time()
    done = follow()
    check(f"the spare card is ready, after {time.time() - began:.0f} s", "Every file on it was read again" in done.words(), done.words() + state())
    check("its own text file says that nothing has happened yet", "Nothing yet." in pi.told(pi.reader), pi.told(pi.reader)[:900])
    left = pi.shell("losetup -a | grep -v squashfs; mount | grep liferaft-spare; ls /run/liferaft-spare", check=False)
    check("nothing is left behind", "sda" not in left, left)

    # Once more, with something new on the hub.
    check("another notice is up", "done=posted" in post("Food at the school").to)
    page = t.board("/hub/spare")
    check("the hub knows its spare", "This is a spare card from" in page.words(), page.words())
    began = time.time()
    order()
    done = follow()
    check(f"it is up to date again, after {time.time() - began:.0f} s", "Every file on it was read again" in done.words(), done.words() + state())
    first = pi.shell("grep -o 'liferaft.card=[0-9a-f]*' /proc/cmdline")
    pi.shell("sync")

    # The first card breaks. The spare takes its place.
    pi.pull_the_plug()
    pi.card.unlink()
    pi.reader.rename(pi.card)
    pi.reader = None
    t.start()
    t.signed_in()
    second = pi.shell("grep -o 'liferaft.card=[0-9a-f]*' /proc/cmdline")
    check("the hub runs from the spare", first != second and "data=" in pi.shell("cat /run/liferaft-start"), first + second)
    page = t.board("/notices").words()
    check("both notices are on it", "Water at the library" in page and "Food at the school" in page, page)
    files = pi.shell("ls /var/lib/liferaft/library/documents | wc -l; tail -3 /run/liferaft-fsck")
    check("and so are the guides", int(files.split()[0]) > 20, files)


def label(t):
    """People without a screen take the card out and read a text file on a computer."""
    check, pi = t.check, t.pi
    before = pi.around_the_label()
    check("a new card says that nothing has happened yet", "Nothing yet." in pi.told() and "(new)." in pi.told(), pi.told()[:900])
    def told(state, seconds, alive=lambda: pi.shell("true")):
        """Waits until the file says this. A pretend Pi stands still when nobody listens to it."""
        end = time.time() + seconds
        while time.time() < end:
            alive()
            text = pi.told()
            if f"({state})." in text:
                return text
            time.sleep(1)
        return ""
    pi.start().ready()
    t.say("started, and there is no Wi-Fi radio")
    began = time.time()
    text = told("trouble", 500)
    check(f"after {time.time() - began:.0f} s it says that the Wi-Fi isn't on", "private Wi-Fi isn't on" in text and "What may help" in text, pi.told()[:1500])
    (pi.dir / "told.txt").write_text(text)
    missing = [title for title in ("Device", "Memory card", "Parts", "USB", "Networks", "What the hub's programs said", "What the system said") if f"== {title}" not in text]
    size = len(text.partition("(That's all.")[0]) / 1000
    check(f"with {size:.0f} KB of facts for whoever helps", text and not missing, missing)
    secrets = [t.wifi, t.password, *re.findall(r"(?:[0-9a-f]{2}:){5}[0-9a-f]{2}", text)]
    check("without passwords and addresses of devices", not any(s in text for s in secrets), "one of them is in it")
    t.equip()
    check("a Wi-Fi radio is there after all, and the private Wi-Fi comes on", t.wait(lambda: t.on_air("Life Raft"), 180))
    text = told("alone", 120)
    check("now it says that nobody has joined, and what was wrong before", "no phone" in text and "What was wrong before" in text and "private Wi-Fi isn't on" in text, pi.told()[:1500])
    joined = t.join("ownerphone", "Life Raft", t.wifi)
    text = told("fine", 90)
    check("a phone joins, and it says so", "address" in joined and "a phone has joined" in text and "What was wrong before" in text, joined + pi.told()[:1500])
    pi.pull_the_plug()
    # The system on the card can't be read any more, so nothing of the hub runs.
    with open(pi.card, "r+b") as f:
        f.seek(pi.part(1)[0])
        f.write(os.urandom(4096))
    pi.start()
    text = told("trouble", 120, pi.read)
    check("a hub that can't start says why", "The system on this memory card is damaged." in text, pi.told()[:1500])
    pi.ended(120)
    check("nothing else on that part of the card has changed", pi.around_the_label() == before)


def onto_the_drive(drive, files):
    """Copies files to a USB drive, the way a computer does."""
    with tempfile.TemporaryDirectory() as folder:
        for name, content in files.items():
            (Path(folder) / name).parent.mkdir(exist_ok=True)
            (Path(folder) / name).write_bytes(content)
        tools = {**os.environ, "LC_ALL": "C.UTF-8"}
        subprocess.run(["mcopy", "-o", "-s", "-i", f"{drive}@@1M", *sorted(Path(folder).iterdir()), "::/"], env=tools, check=True, stdout=subprocess.DEVNULL)


def usb_drive(pi, files):
    """A new USB drive that is named MEDIA. It is plugged in when the Pi starts."""
    drive = pi.reader = pi.dir.parent / f"{pi.name}-drive.img"
    # Large enough to be a spare card, if nobody looked what it is.
    size = 4 << 30
    drive.unlink(missing_ok=True)
    with open(drive, "wb") as f:
        f.truncate(size)
    quiet = {"check": True, "stdout": subprocess.DEVNULL}
    subprocess.run(["sfdisk", "--quiet", drive], input="2048,,c\n", text=True, **quiet)
    subprocess.run(["mkfs.vfat", "-F", "32", "-n", "MEDIA", "--offset", "2048", drive, str((size >> 10) - 1024)], **quiet)
    onto_the_drive(drive, files)
    return drive


def media(t):
    """A USB drive that is named MEDIA, with music and a film."""
    check, pi = t.check, t.pi
    files = {
        "Music/10 Ten.mp3": b"ID3\x04" + random.Random(10).randbytes(200_000),
        "Music/2 Canción del año.mp3": b"ID3\x04" + random.Random(2).randbytes(3_000_000),
        "Film.mp4": b"\0\0\0\x20ftypisom" + random.Random(1).randbytes(5_000_000),
        "notes.txt": b"Not for playing",
    }
    usb_drive(pi, files)
    t.start()
    t.owner_gets_in()
    about = lambda: pi.shell("grep run/media /proc/mounts; systemctl status --no-pager -l run-media.mount | tail -15; dmesg | tail -15", check=False)
    page = t.board("/media")
    if not check("the dashboard shows what is on the drive", "2 Canción del año" in page.words() and "Film" in page.words(), page.words()[-900:] + about()):
        t.stop("without the drive the rest makes no sense")
    check("in the right order, and nothing that can't be played", page.words().index("2 Canción") < page.words().index("10 Ten") and "notes" not in page.words(), page.words()[-900:])
    check("other kinds of drives would work too", pi.shell("modprobe -a exfat ntfs3 && grep -c 'exfat\\|ntfs3' /proc/filesystems", check=False).strip() == "2")
    flags = pi.shell("sed -n 's/^[^ ]* .run.media [^ ]* \\([^ ]*\\).*/\\1/p' /proc/mounts").split(",")
    check("the hub can only read it", {"ro", "nosuid", "nodev", "noexec"} <= set(flags), flags)
    links = [s for s in map(html.unescape, re.findall(r'src="([^"]+)"', page.body)) if s.startswith("/media/drive/")]
    for name in ("Music/2 Canción del año.mp3", "Film.mp4"):
        link = next((s for s in links if urllib.parse.unquote(s).endswith(name)), "")
        began = time.time()
        got = t.open("ownerphone", f"https://{OWNER}{link}", out="/tmp/phones/track", seconds=200)
        sums = pi.shell("sha256sum < /tmp/phones/track; rm -f /tmp/phones/track", check=False).split()
        check(f"{name} arrives whole, after {time.time() - began:.0f} s", got.status == 200 and sums[:1] == [hashlib.sha256(files[name]).hexdigest()], [about(), got.head, link, sums])
    spare = t.board("/hub/spare")
    check("nobody can erase it for a spare card", "ERASE" not in spare.words(), spare.words())
    pi.pull_the_reader()
    gone = t.wait(lambda: "Film" not in t.board("/media").words(), 60)
    check("the drive can be pulled out at any time", gone and t.wait(lambda: "/run/media" not in pi.shell("cat /proc/mounts"), 60), about())
    stopped = pi.shell("systemctl --failed --plain --no-legend", check=False).strip()
    check("and everything goes on", not stopped and t.board("/").status == 200, stopped)
    page = t.board("/media")
    check("the page says how to use such a drive", "MEDIA" in page.words(), page.words()[-600:])


def rescue(t):
    """Three ways back in without the dashboard password, and what doesn't open the dashboard."""
    check, pi = t.check, t.pi
    name, folder = "new-password.liferaft", pi.dir / "passwords"
    def letter(key):
        """What "Forgot the password.cmd" makes: a one-time password, and the file that vouches for it."""
        folder.mkdir(exist_ok=True)
        code = subprocess.run([t.a.tool, "new-password", "--key", key, "--out", folder], check=True, capture_output=True, text=True).stdout.strip()
        return code, (folder / name).read_bytes()
    subprocess.run([t.a.tool, "new-key", "--out", pi.dir / "strange"], check=True, capture_output=True)
    strange, foreign = letter(pi.dir / "strange/updates.private")
    code, ours = letter(HERE.parents[1] / "keys/updates.private")
    door = lambda *form: t.board("/signin", *form, jar="door")
    into = lambda typed: door(f"password={typed}")
    refused = lambda page: page.status == 200 and "right" in page.words()
    drive = usb_drive(pi, {name: foreign, "notes.txt": b"Something of the family"})
    t.start()
    t.owner_gets_in()
    check("a file that another computer made is named as such", t.wait(lambda: "doesn't fit" in door().words(), 60), door().words()[:900])
    check("and its password opens nothing", refused(into(strange)))

    page = t.board("/settings/codes")
    page = t.board("/settings/codes", f"key={page.field('key')}", f"set={page.field('set')}")
    codes = re.findall(r"<li><code>([A-Z2-9-]+)</code></li>", page.body)
    check("the owner gets eight codes on paper", len(set(codes)) == 8, page.words()[-900:])
    check("the hub itself doesn't keep them", codes and not pi.shell(f"grep -rl '{codes[0]}' /var/lib/liferaft/state /var/lib/liferaft/device /var/log 2>/dev/null; journalctl -b --no-pager | grep -c '{codes[0]}'", check=False).strip().strip("0"))
    way = into(codes[0].lower().replace("-", " "))
    check("a code opens the page for a new password", way.status == 303 and way.to == "/settings", way.text[:600])
    kept_out = [path for path in ("/", "/hub", "/vault", "/messages", "/settings/codes", "/hub/status") if t.board(path, jar="door").to != "/settings"]
    check("and nothing else", not kept_out, kept_out)
    another = "another made-up password for this test"
    page = t.board("/settings", jar="door")
    done = t.board("/settings/password", f"key={page.field('key')}", f"new={another}", f"again={another}", jar="door")
    check("with it, the owner chooses a new one", "done=password" in done.to, done.text[:600])
    check("the forgotten password is over, and so is that code", refused(into(NEW_PASSWORD)) and refused(into(codes[0])))
    check("the new one signs in", into(another).to == "/" and "7 codes" in t.board("/settings/codes", jar="door").words())
    check("whoever was signed in before is out", t.board("/").to == "/signin")

    asked = pi.shell("for user in liferaft-owner liferaft-guest liferaft-radio liferaft-screen; do runuser -u $user -- liferaft ask '{\"ask\":\"new-code\"}'; done", check=False)
    check("no part of the hub can ask for a one-time password", '"code"' not in asked.replace(" ", ""), asked)
    first, second = (t.ask({"ask": "new-code"})["code"] for _ in range(2))
    check("the maintenance door can. A new one ends the one before", first != second and refused(into(first)))
    check("it signs in once", into(second).to == "/settings" and refused(into(second)))
    log = lambda: t.board("/hub/log", jar="door").words()
    check("the owner still can as well", into(another).to == "/")
    check("the logbook tells all of it", all(words in log() for words in ("another computer has made it", "asked for a one-time password", "with the one-time password from the maintenance door")), log()[-1500:])

    pi.pull_the_plug()
    onto_the_drive(drive, {name: ours})
    t.start()
    t.wait(lambda: t.on_air("Life Raft"), 120)
    t.join("ownerphone", "Life Raft", t.wifi)
    t.dashboard_is_up()
    check("the file from the owner's computer is taken", t.wait(lambda: "one-time password from your computer works now" in door().words(), 60), door().words()[:900])
    check("the hub can only read that drive", "ro" in pi.shell("sed -n 's/^[^ ]* .run.media [^ ]* \\([^ ]*\\).*/\\1/p' /proc/mounts").split(","))
    check("it opens the page for a new password", into(code).to == "/settings")
    page = t.board("/settings", jar="door")
    done = t.board("/settings/password", f"key={page.field('key')}", f"new={NEW_PASSWORD}", f"again={NEW_PASSWORD}", jar="door")
    check("and the owner chooses one", "done=password" in done.to and refused(into(another)) and into(NEW_PASSWORD).to == "/", done.text[:600])
    check("it was good for once", refused(into(code)))

    t.again()
    t.signed_in()
    check("after a power cut the same file is refused", t.wait(lambda: "doesn't fit" in door().words(), 60) and refused(into(code)), door().words()[:900])
    check("the codes on paper still work", into(codes[1]).to == "/settings" and refused(into(codes[1])))
    check("nothing is in trouble", not pi.shell("systemctl --failed --no-legend").strip(), pi.shell("systemctl --failed --no-legend"))


def rot(t):
    """The memory card loses data without saying so, and the hub finds out."""
    check, pi = t.check, t.pi
    t.start()
    t.owner_gets_in()
    page = lambda: t.board("/library/check")
    folder, second = "/var/lib/liferaft/library/documents", "/usr/share/liferaft/library/documents"
    twice = pi.shell(f"ls {second}").split()
    other = next(n for n in pi.shell(f"cd {folder} && find * -size +1M | sort").split() if n not in twice)
    check(f"{len(twice)} guides are on the card twice, {other} isn't", "water-en.pdf" in twice and len(twice) > 40, twice)
    disk = re.search(r"disk=(\S+)", pi.shell("cat /run/liferaft-start"))[1]
    sums = lambda: pi.shell(f"cd {folder} && sha256sum water-en.pdf {other}")
    # Read once, both are in the memory. Below the file system, the card changes a block of each.
    before = sums()
    for name in ("water-en.pdf", other):
        block = int(pi.shell(f"filefrag -v -b4096 {folder}/{name} | awk '$1 == \"0:\" {{ sub(/[.][.]/, \"\", $4); print $4 }}'"))
        pi.shell(f"dd if=/dev/urandom of=/dev/{disk}p3 bs=4096 seek={block + 3} count=1 conv=notrunc oflag=direct")
    check("programs don't notice, because they still have both files in the memory", sums() == before, sums())
    began = time.time()
    t.board("/library/check", f"key={page().field('key')}")
    going_on = page().words()
    check("the hub reads all files when the owner asks", "The hub is reading every file" in going_on, going_on)
    done = t.wait(lambda: (lambda p: p if p.status == 200 and "data-again" not in p.body else None)(page()), 1500)
    words = (done or page()).words()
    check(f"it finds the damaged one, after {time.time() - began:.0f} s", "has damaged 1 file" in words, words)
    check("and puts the guide right from the second copy", re.search(r"Put right.*Making water safe \(English\)", words), words)
    # Any other file that isn't as it was on the computer would be on the list too.
    check("all the others are as they were on the computer", "Last checked" in words and "gone from" not in words, words)
    pi.shell("sync; echo 3 > /proc/sys/vm/drop_caches")
    after = sums()
    check("that is so on the card too", after.split()[0] == before.split()[0] and after.split()[2] != before.split()[2], before + after)
    check("the front page says it", "1 file damaged" in t.board("/").words(), t.board("/").words())
    t.again()
    t.signed_in()
    check("also after a power cut", "1 file damaged" in t.board("/").words(), t.board("/").words())


TESTS = {
    "spare": (spare, 1, ["ownerphone"]),
    "updates": (updates, 1, ["ownerphone"]),
    "upgrade": (upgrade, 1, ["ownerphone"]),
    "power": (power, 1, ["ownerphone"]),
    "faults": (faults, 1, ["ownerphone"]),
    "door": (door, 1, ["ownerphone"]),
    "command": (command, 1, ["ownerphone"]),
    "radio": (radio, 1, ["ownerphone"]),
    "heltec": (heltec, 1, ["ownerphone"]),
    "air": (air, 2, ["ownerphone", "ana"]),
    "alone": (alone, 1, ["ownerphone"]),
    "clock": (clock, 1, []),
    "own": (own, 1, ["ownerphone", "stranger"]),
    "rot": (rot, 1, ["ownerphone"]),
    "media": (media, 1, ["ownerphone"]),
    "rescue": (rescue, 1, ["ownerphone"]),
    "label": (label, 1, ["ownerphone"]),
    "moved": (moved, 1, ["ownerphone", "stranger"]),
    "first": (first, 1, []),
    "beyond": (beyond, 1, []),
    "gift": (gift, 1, ["ownerphone"]),
    "installed": (installed, 1, ["ownerphone"]),
    "day": (day, 1, ["ownerphone", "stranger"]),
    "together": (together, 2, ["ownerphone", "ana", "ben"]),
}
# These need a card of their own, so they run only when they are asked for.
OWN_CARD = ("moved", "gift", "first", "beyond", "installed")


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("names", nargs="+")
    p.add_argument("--stay", type=int, default=0, help="after a failure, leave the Pi running for so many seconds")
    p.add_argument("--work", default=CACHE / "image")
    p.add_argument("--phone", default=CACHE / "target/aarch64-unknown-linux-musl/release/examples/phone")
    p.add_argument("--tool", default=CACHE / "target/debug/liferaft", help="the program for this computer")
    p.add_argument("--secrets", help="the first passwords of the card. They lie next to it, unless this says something else")
    p.add_argument("--update", default=CACHE / "image/update.liferaft", help="for the tests \"upgrade\" and \"beyond\", made by tools/dev/image/update.sh")
    p.add_argument("--before", help="for the test \"installed\": the update that the Pi in use has now")
    p.add_argument("--list", action="store_true", help="only says which tests that would be")
    a = p.parse_args()
    beside = Path(a.work) / "secrets.txt"
    a.secrets = a.secrets or (beside if beside.exists() else CACHE / "testcard/secrets.txt")
    names = [name for name in TESTS if name not in OWN_CARD] if a.names == ["all"] else a.names
    if a.list:
        print(*names, sep="\n")
        return
    if len(names) > 1:
        own = [sys.executable, __file__, "--stay", str(a.stay), "--work", str(a.work), "--phone", str(a.phone), "--tool", str(a.tool), "--secrets", str(a.secrets), "--update", str(a.update)]
        # Four pretend Pis are what this computer has the memory for.
        waiting, running, bad = list(names), [], 0
        while waiting or running:
            while waiting and len(running) < 4:
                running.append(subprocess.Popen([*own, waiting.pop(0)]))
            time.sleep(1)
            bad += sum(r.returncode != 0 for r in running if r.poll() is not None)
            running = [r for r in running if r.returncode is None]
        sys.exit(bool(bad))
    # The kernel's own driver for pretend USB devices sometimes brings the whole pretend Pi down when a cable is
    # pulled (a freed request in usbip_vudc). It only exists here, so such a test begins again.
    for turn in range(3):
        t = one(a, names[0])
        log = t.pi.dir / "serial.log"
        log = log.read_text(errors="replace") if log.exists() else ""
        if not t.failed or not re.search(r"Internal error[\s\S]*pc : \w+\+\S+ \[usbip_vudc\]", log):
            break
        t.say("     the pretend USB cable has crashed the pretend Pi, which a real cable can't. Once more from the beginning")
    t.say(f"{len(t.failed)} failed" if t.failed else "all good")
    sys.exit(bool(t.failed))


def one(a, name):
    """Runs one test."""
    test, radios, phones = TESTS[name]
    t = Test(a, name, radios, phones)
    with t.pi:
        try:
            test(t)
        except Exception as e:
            t.failed.append(repr(e))
            t.say(f"BAD  stopped: {type(e).__name__}: {str(e)[-1500:]}")
        if t.failed:
            try:
                print(t.pi.shell("journalctl -b --no-pager -o short-monotonic -u 'liferaft-*' | tail -25; systemctl --failed --no-legend; iw dev; nmcli -t con show --active", 60, check=False))
            except Exception as e:
                print(f"(no logs: {e})")
            if a.stay:
                # Another program can now talk to it, see pi.py.
                (t.pi.dir / "pid").write_text(str(t.pi.process.pid))
                t.pi.socket.close()
                t.say(f"left running for {a.stay} s")
                time.sleep(a.stay)
    return t


if __name__ == "__main__":
    main()
