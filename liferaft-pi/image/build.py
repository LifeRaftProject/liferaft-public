#!/usr/bin/env python3
"""Builds the memory card for the Raspberry Pi 4.

Runs as root in Ubuntu, in steps that can be repeated one by one:

  build.py system   takes what is needed from Raspberry Pi OS, adds Life Raft,
                    and packs it into one read-only file
  build.py boot     makes the boot part
  build.py data     fills the data part with the library
  build.py disk     puts the three parts together into one image
  build.py pack     takes what the image really holds, for the program that
                    writes the card on Windows (--to FOLDER)
  build.py layer    compares the system with an older one (--old) and packs
                    only what is different, for an update

The image is an ordinary file. Writing it to a card is another program's job.
"""
import argparse
import errno
import gzip
import hashlib
import io
import json
import lzma
import mmap
import os
import shutil
import stat
import struct
import subprocess
import sys
import time
import tomllib
import zlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import closure  # noqa: E402

HERE = Path(__file__).resolve().parent
SECTOR = 512
MIB = 1 << 20
# Where the parts of Raspberry Pi OS are, in sectors.
BASE_BOOT, BASE_ROOT = (16384, 1048576), (1064960, 5029888)
# Fixed numbers, because the data part remembers who owns its files.
USERS = {"liferaft-owner": 971, "liferaft-guest": 972, "liferaft-radio": 973, "liferaft-screen": 974, "liferaft-link": 975}
ASKERS, ASKERS_ID = "liferaft", 970
ESSENTIALS = "usr/share/liferaft/library"


def run(*command, **more):
    return subprocess.run([str(c) for c in command], check=True, **more)


def out(*command):
    return run(*command, capture_output=True, text=True).stdout


class Mounted:
    """A part of an image, mounted read-only for a moment."""

    def __init__(self, image, part, kind, at):
        self.at = Path(at)
        self.at.mkdir(parents=True, exist_ok=True)
        start, size = part
        self.loop = out("losetup", "-f", "--show", "-r", "-o", start * SECTOR, "--sizelimit", size * SECTOR, image).strip()
        run("mount", "-t", kind, "-o", "ro,noload" if kind == "ext4" else "ro", self.loop, self.at)

    def __enter__(self):
        return self.at

    def __exit__(self, *_):
        run("umount", self.at)
        run("losetup", "-d", self.loop)


# ---------------------------------------------------------------- the system

def owned_files(root, package, architecture):
    for name in (package, f"{package}:{architecture}"):
        path = root / "var/lib/dpkg/info" / f"{name}.list"
        if path.exists():
            return [line for line in path.read_text(encoding="utf8").splitlines() if line not in ("", "/.")]
    raise SystemExit(f"no file list for {package}")


def slim(tree):
    """Removes every package that nothing on the list needs."""
    packages = closure.read_status(tree / "var/lib/dpkg/status")
    words = closure.wanted_list(HERE / "packages.txt")
    without = [w[1:] for w in words if w.startswith("-")]
    keep, missing = closure.closure(packages, [w for w in words if not w.startswith("-")], without)
    if missing:
        raise SystemExit("not in this system: " + ", ".join(missing))
    stays, goes = set(), set()
    for name, fields in packages.items():
        (stays if name in keep else goes).update(owned_files(tree, name, fields["Architecture"]))
    # /bin and /lib lead to /usr, so the same file can have two names.
    real = lambda p: "/usr" + p if p.split("/")[1] in ("bin", "sbin", "lib") else p
    stays = {real(p) for p in stays}
    for path in sorted({real(p) for p in goes} - stays, key=len, reverse=True):
        here = tree / path.lstrip("/")
        if here.is_symlink() or here.is_file():
            here.unlink()
        elif here.is_dir():
            try:
                here.rmdir()
            except OSError:
                pass  # something else is still in there
    listed = "".join(f"{n} {packages[n]['Version']}\n" for n in sorted(keep))
    return keep, listed


def clear(folder):
    for entry in folder.iterdir() if folder.is_dir() else ():
        shutil.rmtree(entry) if entry.is_dir() and not entry.is_symlink() else entry.unlink()


def write(tree, path, text, mode=0o644):
    path = tree / path
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.is_symlink() or path.exists():
        path.unlink()
    path.write_bytes(text if isinstance(text, bytes) else text.encode())
    path.chmod(mode)


def add_files(tree, source):
    """Copies a folder over the system. Windows doesn't keep modes, so a script is known by its first line."""
    for path in sorted(source.rglob("*")):
        to = tree / path.relative_to(source)
        if path.is_dir():
            to.mkdir(mode=0o755, exist_ok=True)
        else:
            text = path.read_bytes()
            write(tree, path.relative_to(source), text, 0o755 if text.startswith(b"#!") else 0o644)


def accounts(tree, login):
    gone = {"pi", "dhcpcd", "avahi", "polkitd"}
    def rewrite(name, more, mode):
        lines = (tree / "etc" / name).read_text().splitlines()
        lines = [line for line in lines if line.split(":")[0] not in gone]
        if name in ("group", "gshadow"):
            # The old user is also a member of other groups.
            lines = [":".join(p[:3] + [",".join(m for m in p[3].split(",") if m not in gone)]) for p in (line.split(":") for line in lines)]
        taken = {line.split(":")[2] for line in lines} if name in ("passwd", "group") else set()
        clash = taken & {str(n) for n in [*USERS.values(), ASKERS_ID]}
        if clash:
            raise SystemExit(f"numbers in use in {name}: {clash}")
        write(tree, f"etc/{name}", "\n".join(lines + more) + "\n", mode)
    rewrite("passwd", [f"{u}:x:{n}:{n}:Life Raft:/nonexistent:/usr/sbin/nologin" for u, n in USERS.items()]
            + [f"{login}:x:1000:1000:Owner:/home/{login}:/bin/bash"], 0o644)
    rewrite("shadow", [f"{u}:!:20000::::::" for u in [*USERS, login]], 0o640)
    members = "liferaft-owner,liferaft-radio,liferaft-screen,liferaft-link"
    rewrite("group", [f"{ASKERS}:x:{ASKERS_ID}:{members}"] + [f"{u}:x:{n}:" for u, n in USERS.items()]
            + [f"{login}:x:1000:"], 0o644)
    rewrite("gshadow", [f"{ASKERS}:!::{members}"] + [f"{u}:!::" for u in [*USERS, login]], 0o640)
    for name in ("shadow", "gshadow"):
        os.chown(tree / "etc" / name, 0, 42)
    for name in ("passwd-", "shadow-", "group-", "gshadow-"):
        (tree / "etc" / name).unlink(missing_ok=True)
    home = tree / "home" / login
    clear(tree / "home")
    home.mkdir(mode=0o700)
    os.chown(home, 1000, 1000)
    write(tree, f"etc/sudoers.d/{login}", f"{login} ALL=(ALL) NOPASSWD: ALL\n", 0o440)


def services(tree):
    system = tree / "etc/systemd/system"
    for entry in list(system.iterdir()):
        if entry.is_symlink():
            entry.unlink()
        elif entry.is_dir() and entry.suffix in (".wants", ".requires"):
            shutil.rmtree(entry)
    for line in (HERE / "services.txt").read_text().splitlines():
        words = line.split("#")[0].split()
        if not words:
            continue
        if words[0] == "mask":
            for name in words[1:]:
                (system / name).unlink(missing_ok=True)
                (system / name).symlink_to("/dev/null")
            continue
        if words[0] == "alias":
            (system / words[1]).symlink_to(f"/usr/lib/systemd/system/{words[2]}")
            continue
        folder, name = words
        unit = next((f"{p}/{name}" for p in ("etc/systemd/system", "usr/lib/systemd/system") if (tree / p / name).exists()), None)
        if not unit:
            raise SystemExit(f"there is no {name}")
        (system / folder).mkdir(mode=0o755, exist_ok=True)
        (system / folder / name).symlink_to(f"/{unit}")
    (system / "default.target").symlink_to("/usr/lib/systemd/system/multi-user.target")


def missing_libraries(tree):
    """Programs whose libraries went away with a package."""
    folders = ["usr/lib/aarch64-linux-gnu", "usr/lib", "usr/lib/aarch64-linux-gnu/systemd", "usr/lib/systemd", "usr/lib/sudo",
               "usr/lib/NetworkManager", "usr/lib/aarch64-linux-gnu/NetworkManager/1.52.1", "usr/libexec/sudo", "usr/lib/aarch64-linux-gnu/gconv"]
    have = {p.name for f in folders if (tree / f).is_dir() for p in (tree / f).iterdir()}
    lost = {}
    for folder in ("usr/bin", "usr/sbin", "usr/lib/aarch64-linux-gnu", "usr/lib/systemd", "usr/lib/NetworkManager", "usr/lib/openssh"):
        for path in (tree / folder).rglob("*"):
            if path.is_symlink() or not path.is_file():
                continue
            with open(path, "rb") as f:
                if f.read(4) != b"\x7fELF":
                    continue
            found = subprocess.run(["readelf", "-d", str(path)], capture_output=True, text=True).stdout
            for line in found.splitlines():
                if "(NEEDED)" in line:
                    library = line.split("[")[1].rstrip("]")
                    if library not in have:
                        lost.setdefault(library, []).append(str(path.relative_to(tree)))
    return lost


def missing_interpreters(tree):
    """Scripts that say they are run by a program that isn't there."""
    lost = {}
    for folder in ("usr/bin", "usr/sbin", "usr/lib/systemd", "usr/lib/udev", "usr/lib/NetworkManager", "usr/lib/openssh", "etc"):
        for path in (tree / folder).rglob("*"):
            if path.is_symlink() or not path.is_file():
                continue
            with open(path, "rb") as f:
                line = f.readline(200)
            if line.startswith(b"#!"):
                program = line[2:].split()[0].decode("utf8", "replace").lstrip("/")
                if not os.path.lexists(tree / program):
                    lost.setdefault("/" + program, []).append(str(path.relative_to(tree)))
    return lost


# An address from the home network, or one that a computer right at the other
# end of the cable understands. NetworkManager only reads private files.
CABLE = """[connection]
id=cable
uuid=5a7c1a0e-3c0b-4d43-9d5e-6c1fe7a4f001
type=ethernet
multi-connect=3

[ipv4]
method=auto
dhcp-timeout=20
link-local=4

[ipv6]
method=auto
"""


def essentials(a, tree):
    """The guides that matter most are in the system too, which nothing ever writes to. If the data part is beyond
    repair, `init` takes them from here. The full guide in five other languages, 86 MB each, isn't among them."""
    folders = {name: Path(folder) for name, folder in (item.split("=", 1) for item in a.library)}
    if "documents" not in folders:
        return 0
    library = tomllib.loads((HERE.parent / "content/library.toml").read_text(encoding="utf8"))
    names = {d["id"] for d in library["document"] if d["group"] == "essentials"}
    chosen = [f for f in sorted(folders["documents"].iterdir()) if f.stem.rpartition("-")[0] in names and f.stat().st_size < 20 * MIB]
    for file in chosen:
        write(tree, f"{ESSENTIALS}/documents/{file.name}", file.read_bytes())
        words = folders["text"] / f"{file.stem}.txt" if "text" in folders else None
        if words and words.exists():
            write(tree, f"{ESSENTIALS}/text/{words.name}", words.read_bytes())
    return len(chosen)


def half_blocks(font):
    """Puts the upper and the lower half of a block into the letters for the text screen, in place of two that nothing
    here uses. The codes that phones read are drawn with them. What such a file looks like:
    https://www.win.tue.nl/~aeb/linux/kbd/font-formats-1.html"""
    data = bytearray(gzip.decompress(font))
    old = data[:2] == b"\x36\x04"
    if not old and data[:4] != b"\x72\xb5\x4a\x86":
        raise SystemExit("the letters for the text screen come in a format that this program doesn't know")
    if old:
        first, count, size, wide = 4, 512 if data[2] & 1 else 256, data[3], 8
    else:
        first, _, count, size, _, wide = struct.unpack("<6I", data[8:32])
    row = (wide + 7) // 8
    solid = ((1 << wide) - 1 << row * 8 - wide).to_bytes(row, "big")
    table, step, end = first + count * size, 2 if old else 1, b"\xff\xff" if old else b"\xff"
    write_ = (lambda n: n.to_bytes(2, "little")) if old else (lambda n: chr(n).encode())
    half = size // row // 2
    for unused, wanted, picture in ((0x263A, 0x2580, solid * half + bytes(size - half * row)), (0x263B, 0x2584, bytes(half * row) + solid * (size // row - half))):
        at = table
        for number in range(count):
            begin = at
            while data[at:at + step] != end:
                at += step
            if data[begin:at] == write_(unused):
                data[begin:at] = write_(wanted)
                data[first + number * size:first + (number + 1) * size] = picture
                break
            at += step
        else:
            raise SystemExit("the letters for the text screen aren't what they were")
    return gzip.compress(bytes(data), 9, mtime=0)


def system(a):
    tree = a.work / "tree"
    if tree.exists():
        shutil.rmtree(tree)
    with Mounted(a.base, BASE_ROOT, "ext4", a.work / "mnt") as root:
        run("cp", "-a", "--no-target-directory", root, tree)
    kept, listed = slim(tree)
    for folder in ("var/cache", "var/lib/apt", "var/lib/dpkg", "var/log", "var/tmp", "var/backups", "var/lib/systemd",
                   "var/lib/cloud", "var/lib/NetworkManager", "tmp", "boot", "root", "usr/share/man", "usr/share/info",
                   "usr/share/locale", "usr/share/bash-completion", "usr/share/lintian", "usr/include", "usr/src",
                   "etc/update-motd.d", "etc/cloud", "etc/netplan", "etc/apt", "etc/cron.d", "etc/cron.daily", "etc/cron.weekly"):
        clear(tree / folder)
    for path in (tree / "usr/share/doc").rglob("*"):
        if path.is_file() and path.name != "copyright":
            path.unlink()
    for name in ("etc/modprobe.d/rfkill_default.conf", "etc/profile.d/wifi-check.sh", "etc/motd", "etc/resolv.conf"):
        (tree / name).unlink(missing_ok=True)
    # Every login would complain about this one. It looks for the password that
    # Raspberry Pis used to come with, and there are no passwords here.
    session = (tree / "etc/pam.d/common-session").read_text().splitlines()
    write(tree, "etc/pam.d/common-session", "\n".join(l for l in session if "pam_chksshpwd" not in l) + "\n")
    # Only Wi-Fi needs these files, not Bluetooth.
    for name in ("ar3k", "ath3k-1.fw", "rtl_bt", "qca", "ti-connectivity"):
        path = tree / "usr/lib/firmware" / name
        shutil.rmtree(path) if path.is_dir() else path.unlink(missing_ok=True)
    # The Pi's own Wi-Fi chip can run one of two programs. This one lets up to
    # 19 phones in at once. What it leaves out only matters when a Pi joins
    # other networks. wifi.sh knows both of them.
    # https://github.com/RPi-Distro/firmware-nonfree/blob/bookworm/debian/config/brcm80211/cypress/README.txt
    # People who tested it for Raspberry Pi had 20 devices on a Pi 4 with it, and
    # used it with a WPA2 password like the hub's: https://github.com/iiab/iiab/issues/2853
    chosen = tree / "etc/alternatives/cyfmac43455-sdio.bin"
    programs = [f"usr/lib/firmware/cypress/cyfmac43455-sdio-{name}.bin" for name in ("minimal", "standard")]
    if not chosen.is_symlink() or not all((tree / p).is_file() for p in programs):
        raise SystemExit("the programs for the Pi's Wi-Fi chip aren't where they were")
    chosen.unlink()
    chosen.symlink_to("/" + programs[0])

    accounts(tree, a.login)
    add_files(tree, HERE / "files")
    services(tree)
    write(tree, "etc/ssh/authorized_name", a.login + "\n")
    write(tree, "etc/NetworkManager/system-connections/cable.nmconnection", CABLE, 0o600)
    write(tree, "var/lib/NetworkManager/NetworkManager.state", "[main]\nNetworkingEnabled=true\nWirelessEnabled=true\nWWANEnabled=false\n")
    (tree / "etc/localtime").unlink(missing_ok=True)
    (tree / "etc/localtime").symlink_to("/usr/share/zoneinfo/" + a.zone)
    write(tree, "etc/timezone", a.zone + "\n")
    write(tree, "etc/locale.conf", "LANG=C.UTF-8\n")
    with Mounted(a.base, BASE_ROOT, "ext4", a.work / "mnt") as root:
        for size in ("32x16", "24x12", "16"):
            font = f"usr/share/consolefonts/Uni2-TerminusBold{size}.psf.gz"
            write(tree, font, half_blocks((root / font).read_bytes()))
    # NetworkManager wants the last one to exist, although nothing uses it.
    for name in ("var/lib/liferaft", "run", "proc", "sys", "dev", "tmp", "usr/lib/netplan"):
        (tree / name).mkdir(exist_ok=True)
    (tree / "tmp").chmod(0o1777)
    (tree / "var/tmp").chmod(0o1777)

    write(tree, "usr/bin/liferaft", a.program.read_bytes(), 0o755)
    write(tree, "usr/lib/liferaft/kiwix-serve", a.kiwix.read_bytes(), 0o755)
    write(tree, "usr/lib/liferaft/updates.key", a.key.read_text())
    write(tree, "usr/lib/liferaft/packages.txt", listed)
    write(tree, "usr/lib/liferaft/boot", boot_sources(tree))
    kept_twice = essentials(a, tree)
    base = time.strftime("%Y%m%d.%H%M", time.gmtime())
    write(tree, "usr/lib/liferaft/base", base + "\n")
    lost = missing_libraries(tree)
    for library, users in lost.items():
        print(f"  {library} is gone, wanted by {', '.join(users[:3])}")
    for program, scripts in missing_interpreters(tree).items():
        print(f"  {program} is gone, wanted by {len(scripts)}: {', '.join(scripts[:6])}")
    # The system checks these to see if it was just updated. It never is.
    for name in ("etc/.updated", "var/.updated"):
        write(tree, name, "")

    image = a.work / "system.sqfs"
    image.unlink(missing_ok=True)
    now = int(time.time())
    (a.work / "built").write_text(str(now))
    run("mksquashfs", tree, image, "-comp", "zstd", "-Xcompression-level", "19", "-b", "256K", "-noappend", "-quiet",
        "-no-progress", "-all-time", now, "-mkfs-time", now)
    size = lambda p: int(out("du", "-sm", p).split()[0])
    print(f"system {base}: {len(kept)} packages, {size(tree)} MB unpacked, {image.stat().st_size / 1e6:.0f} MB packed, {kept_twice} guides in it")


# --------------------------------------------------------------- starting up

def boot_sources(tree):
    """What the boot part is made from. An update can't change that part, so it has to know when this is no longer the same."""
    lines = ["kernel " + " ".join(sorted(p.name for p in (tree / "usr/lib/modules").iterdir()))]
    for name in ("init", "cmdline.txt", "config.txt"):
        lines.append(f"{name} {hashlib.sha256((HERE / name).read_bytes()).hexdigest()}")
    return "\n".join(lines) + "\n"


def cpio(files):
    """The simple archive that the kernel unpacks into memory at the start."""
    result = io.BytesIO()
    def add(name, mode, data=b"", device=(0, 0)):
        name = name.encode() + b"\0"
        add.count += 1
        head = [add.count, mode, 0, 0, 1, 0, len(data), 0, 0, *device, len(name), 0]
        result.write(b"070701" + b"".join(b"%08X" % n for n in head) + name)
        result.write(b"\0" * (-result.tell() % 4) + data)
        result.write(b"\0" * (-result.tell() % 4))
    add.count = 0
    folders = set()
    for name, (mode, data) in files.items():
        for parent in reversed(Path(name).parents[:-1]):
            if str(parent) not in folders:
                folders.add(str(parent))
                add(str(parent), stat.S_IFDIR | 0o755)
        add(name, mode, data)
    add("dev", stat.S_IFDIR | 0o755)
    add("dev/console", stat.S_IFCHR | 0o600, device=(5, 1))
    add("TRAILER!!!", 0)
    return result.getvalue()


def starter(a):
    tree = a.work / "tree"
    read = lambda name: (tree / name).read_bytes()
    kernel = next((tree / "usr/lib/modules").iterdir()).name
    files = {
        "init": (stat.S_IFREG | 0o755, (HERE / "init").read_bytes()),
        "built": (stat.S_IFREG | 0o644, (a.work / "built").read_bytes() + b"\n"),
        "bin/busybox": (stat.S_IFREG | 0o755, read("usr/bin/busybox")),
        "lib/ld-linux-aarch64.so.1": (stat.S_IFREG | 0o755, read("usr/lib/aarch64-linux-gnu/ld-linux-aarch64.so.1")),
    }
    for library in ("libc.so.6", "libresolv.so.2"):
        files[f"lib/aarch64-linux-gnu/{library}"] = (stat.S_IFREG | 0o755, read(f"usr/lib/aarch64-linux-gnu/{library}"))
    for order, module in enumerate(("squashfs/squashfs", "overlayfs/overlay")):
        data = lzma.decompress(read(f"usr/lib/modules/{kernel}/kernel/fs/{module}.ko.xz"))
        files[f"modules/{order}-{Path(module).name}.ko"] = (stat.S_IFREG | 0o644, data)
    return gzip.compress(cpio(files), 9, mtime=0)


LABEL_AT, LABEL_SIZE = 128 * MIB, 256 * 1024


def label():
    """A text file for people who put the card into a computer, as it is on a new card (crates/core/src/label.rs)."""
    text = (HERE / "what-happened.txt").read_text().strip().replace("\n", "\r\n").encode() + b"\r\n"
    text += b"(That's all. The rest of this file is empty.)\r\n"
    last = b"%-30s\r\n" % b"End of this file (new)."
    room = LABEL_SIZE - len(text) - len(last)
    return text + b" " * (room % 2) + b"\r\n" * (room // 2) + last


def put_label(image):
    """The hub writes into that file without touching the list of files. So it has to be in one piece and exactly at
    LABEL_AT, far from everything that the Pi needs for starting. A file that fills the room before it moves it there."""
    page, name = label(), "::/What happened.txt"
    paper, filler, trial = (image.with_name(f"label-{n}") for n in ("page", "filler", "trial"))
    paper.write_bytes(page)
    length = LABEL_AT // 2
    for _ in range(6):
        shutil.copy(image, trial)
        with open(filler, "wb") as f:
            f.truncate(length)
        run("mcopy", "-i", trial, filler, "::/filler")
        run("mcopy", "-i", trial, paper, name)
        with open(trial, "rb") as f, mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as there:
            at = there.find(page[:256])
            if at == LABEL_AT and there[at : at + LABEL_SIZE] == page:
                break
        length += LABEL_AT - at
    else:
        raise SystemExit("the text file on the boot part isn't where it should be")
    run("mdel", "-i", trial, "::/filler")
    run("mattrib", "+r", "-i", trial, name)
    trial.rename(image)
    paper.unlink()
    filler.unlink()
    # Nothing is wrong with the list of files.
    run("fsck.vfat", "-n", image, stdout=subprocess.DEVNULL)


def boot(a):
    folder = a.work / "boot"
    if folder.exists():
        shutil.rmtree(folder)
    with Mounted(a.base, BASE_BOOT, "vfat", a.work / "mnt") as old:
        shutil.copytree(old, folder)
    for name in ("cmdline.txt", "config.txt", "user-data", "meta-data", "network-config", "initramfs8", "initramfs_2712",
                 "kernel_2712.img", "issue.txt"):
        (folder / name).unlink(missing_ok=True)
    (folder / "liferaft.img").write_bytes(starter(a))
    shutil.copy(HERE / "config.txt", folder / "config.txt")
    line = (HERE / "cmdline.txt").read_text().strip().replace("CARD", a.card)
    if a.country:
        if not (len(a.country) == 2 and a.country.isascii() and a.country.isupper()):
            raise SystemExit("--country is two capital letters, such as DE")
        words = [w for w in line.split() if not w.startswith("cfg80211.ieee80211_regdom=")]
        line = " ".join(words + [f"cfg80211.ieee80211_regdom={a.country}"])
    (folder / "cmdline.txt").write_text(line + "\n")
    for part in ("device", "owner"):
        setup = a.setup / f"setup-{part}.json" if a.setup else None
        if setup and setup.exists():
            shutil.copy(setup, folder / setup.name)
    image = a.work / "boot.fat"
    image.unlink(missing_ok=True)
    with open(image, "wb") as f:
        f.truncate(a.boot_mib * MIB)
    run("mkfs.vfat", "-F", "32", "-n", "LIFERAFT", "-i", a.card, image, stdout=subprocess.DEVNULL)
    run("mcopy", "-s", "-Q", "-i", image, *sorted(folder.iterdir()), "::/")
    put_label(image)
    print(f"boot part: {sum(p.stat().st_size for p in folder.rglob('*') if p.is_file()) / 1e6:.0f} MB in {a.boot_mib} MB")


# ------------------------------------------------------------------ the data

def bring(source, to):
    """Copies a file, reads the copy again, and gives its size, date and sum."""
    crc, at, short = 0, 0, 0
    with open(source, "rb", buffering=0) as f, open(to, "wb") as new:
        while True:
            try:
                f.seek(at)
                piece = f.read(MIB)
            except OSError as why:
                # Reading from Windows' disk takes memory that Ubuntu may not have at the moment.
                if why.errno != errno.ENOMEM or short == 20:
                    raise
                short += 1
                Path("/proc/sys/vm/drop_caches").write_text("3")
                Path("/proc/sys/vm/compact_memory").write_text("1")
                time.sleep(short / 2)
                continue
            if not piece:
                break
            new.write(piece)
            crc, at = zlib.crc32(piece, crc), at + len(piece)
    again = 0
    with open(to, "rb") as f:
        while piece := f.read(4 * MIB):
            again = zlib.crc32(piece, again)
    about = to.stat()
    if again != crc or not about.st_size == at == source.stat().st_size:
        raise SystemExit(f"the copy of {source} isn't the same")
    return {"size": about.st_size, "modified": int(about.st_mtime), "crc32": crc}


def data(a):
    """Lays out the data part in a folder."""
    folder = a.work / "data"
    if folder.exists():
        shutil.rmtree(folder)
    folder.mkdir(mode=0o755)
    owner = USERS["liferaft-owner"]
    def make(name, mode, who=0):
        (folder / name).mkdir(parents=True)
        (folder / name).chmod(mode)
        os.chown(folder / name, who, who)
    make("device", 0o700)
    make("system", 0o700)
    make("state", 0o700, owner)
    make("share", 0o755, owner)
    make("library", 0o700, owner)
    vault = a.setup / "vault.kdbx" if a.setup else None
    if vault and vault.exists():
        # Still sealed. Only its passphrase opens it. Without the hub's own
        # line in front, the hub would take it for damaged and put it aside.
        if not vault.read_bytes().startswith(b"liferaft-1 "):
            sys.exit(f"{vault} isn't in the hub's own form. Make the folder again with: liferaft new-setup")
        shutil.copyfile(vault, folder / "state/vault.kdbx")
        (folder / "state/vault.kdbx").chmod(0o600)
        os.chown(folder / "state/vault.kdbx", owner, owner)
    files = {}
    for item in a.library:
        name, source = item.split("=", 1)
        # Nobody but the system changes the software for radios.
        to, who = (folder / name, 0) if name == "firmware" else (folder / "library" / name, owner)
        for path in [Path(source), *sorted(Path(source).rglob("*"))]:
            here = to / path.relative_to(source)
            if path.is_dir():
                here.mkdir(parents=True, exist_ok=True)
            else:
                here.touch()
                files[f"{name}/{path.relative_to(source).as_posix()}"] = (path, here)
            os.chown(here, who, who)
            here.chmod(0o755 if path.is_dir() else 0o644)
    # The hub reads its library once a month and compares it with these, see crates/core/src/check.rs.
    with ThreadPoolExecutor(6) as many:
        sums = dict(zip(files, many.map(lambda pair: bring(*pair), files.values())))
    write(folder, "library/sums.json", json.dumps({"files": sums}))
    os.chown(folder / "library/sums.json", owner, owner)
    print(f"data part: {len(files)} files, {sum(s['size'] for s in sums.values()) / 1e9:.2f} GB")


def disk(a):
    """One image with all parts. The empty space in it takes no room on this computer."""
    image = a.work / "card.img"
    image.unlink(missing_ok=True)
    size = a.size // SECTOR
    first = 4 * MIB // SECTOR
    boot_size = a.boot_mib * MIB // SECTOR
    system_size = a.system_mib * MIB // SECTOR
    third = first + boot_size + system_size
    if (a.work / "system.sqfs").stat().st_size > system_size * SECTOR:
        raise SystemExit("the system doesn't fit into its part")
    with open(image, "wb") as f:
        f.truncate(size * SECTOR)
    rest = (size - third) // 8192 * 8192
    table = f"label: dos\nlabel-id: 0x{a.card}\nstart={first}, size={boot_size}, type=c, bootable\nstart={first + boot_size}, size={system_size}, type=83\nstart={third}, size={rest}, type=83\n"
    run("sfdisk", "--quiet", image, input=table.encode())
    for name, at in (("boot.fat", first), ("system.sqfs", first + boot_size)):
        run("dd", f"if={a.work / name}", f"of={image}", "bs=4M", f"seek={at * SECTOR}", "oflag=seek_bytes", "conv=notrunc,sparse", "status=none")
    run("mkfs.ext4", "-q", "-F", "-L", "liferaft-data", "-m", "1", "-i", "65536", "-O", "^orphan_file", "-d", a.work / "data",
        "-E", f"offset={third * SECTOR},lazy_itable_init=0,lazy_journal_init=0,root_owner=0:0", image, f"{rest // 2}k")
    print(f"card {a.card}: {size * SECTOR / 1e9:.1f} GB, {image.stat().st_blocks * 512 / 1e9:.2f} GB of it used")
    (a.work / "card.json").write_text(json.dumps({"card": a.card, "size": size * SECTOR, "parts": [[first, boot_size], [first + boot_size, system_size], [third, rest]]}))


# ------------------------------------------------------- for the card writer

def used_by_ext4(f, start, size):
    """The bytes that a Linux part uses, as (start, length). Also those that hold only zeros: a used card
    has something else there. The layout is described at https://docs.kernel.org/filesystems/ext4/"""
    def read(at, length):
        f.seek(start + at)
        return f.read(length)
    s = read(1024, 1024)
    u16, u32 = lambda b, at: int.from_bytes(b[at:at + 2], "little"), lambda b, at: int.from_bytes(b[at:at + 4], "little")
    wide = u32(s, 0x60) & 0x80 != 0
    block, first, per = 1024 << u32(s, 0x18), u32(s, 0x14), u32(s, 0x20)
    blocks = u32(s, 4) | (u32(s, 0x150) << 32 if wide else 0)
    if u16(s, 0x38) != 0xEF53 or u32(s, 0x60) & 0x10 or u32(s, 0x64) & 0x200 or u32(s, 0x5C) & 0x200 or blocks * block > size:
        raise SystemExit("the data part has a layout that this program doesn't know")
    entry = u16(s, 0xFE) if wide else 32
    groups = -(-(blocks - first) // per)
    tables = -(-u32(s, 0x28) * u16(s, 0x58) // block)
    top = 1 + -(-groups * entry // block) + u16(s, 0xCE)
    def power(n, of):
        while n % of == 0:
            n //= of
        return n == 1
    for g in range(groups):
        d = read((first + 1) * block + g * entry, entry)
        number = lambda at: u32(d, at) | (u32(d, at + 32) << 32 if entry >= 64 else 0)
        begin = first + g * per
        length = min(per, blocks - begin)
        yield start + number(0) * block, block
        yield start + number(4) * block, block
        yield start + number(8) * block, tables * block
        if g < 2 or not u32(s, 0x64) & 1 or any(power(g, n) for n in (3, 5, 7)):
            yield start + begin * block, min(length, top) * block
        # A group that nothing was ever put into has no map yet.
        if u16(d, 0x12) & 2:
            continue
        for at, byte in enumerate(read(number(0) * block, block)[:-(-length // 8)]):
            if byte:
                yield start + (begin + at * 8) * block, min(8, length - at * 8) * block


def pack(a):
    """tools/card/Card.cs says what the two files look like."""
    chunk = 4 * MIB
    about = json.loads((a.work / "card.json").read_text())
    size, (boot_part, system_part, data_part) = about["size"], about["parts"]
    wanted = set()
    def mark(at, length):
        wanted.update(range(at // chunk, (at + length - 1) // chunk + 1))
    a.to.mkdir(parents=True, exist_ok=True)
    listing, data = a.to / "new-card.txt", a.to / "new-card.data"
    listing.unlink(missing_ok=True)
    with open(a.work / "card.img", "rb") as f, open(data, "wb") as out_:
        mark(0, (boot_part[0] + boot_part[1]) * SECTOR)
        mark(system_part[0] * SECTOR, (a.work / "system.sqfs").stat().st_size)
        for at, length in used_by_ext4(f, data_part[0] * SECTOR, data_part[1] * SECTOR):
            mark(at, length)
        lines = ["Life Raft card 1", f"size {size}", f"signature {about['card']}", f"chunk {chunk}", f"system {(a.work / 'tree/usr/lib/liferaft/base').read_text().strip()}"]
        for n in sorted(wanted):
            f.seek(n * chunk)
            piece = f.read(min(chunk, size - n * chunk))
            lines.append(f"{n} {hashlib.sha256(piece).hexdigest()}")
            out_.write(piece)
        out_.flush()
        os.fsync(out_.fileno())
    listing.write_text("\n".join([*lines, "end"]) + "\n")
    # Updates for this card are made by comparing with this.
    base = (a.work / "tree/usr/lib/liferaft/base").read_text().strip()
    shutil.copy(a.work / "system.sqfs", a.to / f"system-{base}.sqfs")
    print(f"packed {len(wanted) * chunk / 1e9:.2f} GB for a card of {size / 1e9:.1f} GB")


# ------------------------------------------------------------------- updates

def same(a, b):
    """Whether two files, folders or links are alike in everything that counts."""
    x, y = os.lstat(a), os.lstat(b)
    if (x.st_mode, x.st_uid, x.st_gid, x.st_rdev) != (y.st_mode, y.st_uid, y.st_gid, y.st_rdev):
        return False
    if stat.S_ISLNK(x.st_mode):
        return os.readlink(a) == os.readlink(b)
    if not stat.S_ISREG(x.st_mode):
        return True
    if x.st_size != y.st_size:
        return False
    with open(a, "rb") as f, open(b, "rb") as g:
        return hashlib.file_digest(f, "sha256").digest() == hashlib.file_digest(g, "sha256").digest()


def layer(a):
    """What the new system has that the old one, on the card, doesn't."""
    new, to, old = a.work / "tree", a.work / "layer", a.work / "old"
    for folder in (to, old):
        if folder.exists():
            shutil.rmtree(folder)
    to.mkdir(mode=0o755)
    # Not every kernel can mount it, so it is unpacked.
    run("unsquashfs", "-q", "-n", "-d", old, a.old)
    # The card keeps its boot part, with the kernel and the first program.
    mark = Path("usr/lib/liferaft")
    was, now = [(folder / mark / "boot").read_text().splitlines() if (folder / mark / "boot").exists() else [] for folder in (old, new)]
    for before, after in zip(was, now):
        if before != after and before.startswith("kernel"):
            sys.exit(f"The card has {before}, but this system is for {after}. That takes a new card.")
        if before != after:
            print(f"  {after.split()[0]} has changed. That part comes only with a new card.")
    if (old / ESSENTIALS).exists() and not (new / ESSENTIALS).exists():
        sys.exit("The new system was made without --library, so this update would take guides away.")
    for name in ("base", "boot"):
        if (old / mark / name).exists():
            (new / mark / name).write_bytes((old / mark / name).read_bytes())
    base = (old / mark / "base").read_text()
    changed = []

    def folders(path):
        """The folders above a file, as they are in the new system."""
        for parent in reversed(path.parents[:-1]):
            if not (to / parent).exists():
                here = os.lstat(new / parent if (new / parent).exists() else old / parent)
                (to / parent).mkdir()
                os.chown(to / parent, here.st_uid, here.st_gid)
                (to / parent).chmod(stat.S_IMODE(here.st_mode))

    def look(folder):
        here = {e.name for e in os.scandir(new / folder)}
        there = {e.name for e in os.scandir(old / folder)} if (old / folder).is_dir() else set()
        for name in sorted(here | there):
            path = folder / name
            both = [side / path for side in (new, old)]
            if name not in here:
                folders(path)
                # How a layer says that something below it is gone.
                os.mknod(to / path, stat.S_IFCHR, os.makedev(0, 0))
            elif name in there and all(p.is_dir() and not p.is_symlink() for p in both):
                if not same(*both):
                    folders(path / "x")
                look(path)
                continue
            elif name not in there or not same(*both):
                folders(path)
                run("cp", "-a", new / path, to / path)
            else:
                continue
            changed.append(("- " if name not in here else "") + str(path))

    look(Path("."))
    write(to, "usr/lib/liferaft/fits", base)
    # A newer /usr makes the system think that it was just updated, and it would
    # work through its lists of devices, users and libraries at every start.
    os.utime(to / "usr", (0, (old / "usr").stat().st_mtime))
    shutil.rmtree(old)
    image = a.work / "update.layer"
    image.unlink(missing_ok=True)
    run("mksquashfs", to, image, "-comp", "zstd", "-Xcompression-level", "19", "-b", "256K", "-noappend", "-quiet", "-no-progress")
    print(f"layer for {base.strip()}: {len(changed)} changes, {image.stat().st_size / 1e6:.1f} MB")
    for path in changed:
        print(f"  {path}")


STEPS = {"system": system, "boot": boot, "data": data, "disk": disk, "pack": pack, "layer": layer}

if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("steps", nargs="+", choices=STEPS)
    p.add_argument("--work", type=Path, required=True)
    p.add_argument("--base", type=Path, help="the Raspberry Pi OS image")
    p.add_argument("--program", type=Path)
    p.add_argument("--kiwix", type=Path)
    p.add_argument("--key", type=Path, help="the public half of the key for updates")
    p.add_argument("--login", default="raft", help="who may come in through the maintenance door")
    p.add_argument("--zone", default="Etc/UTC", help="the time zone of the system. The pages use the one that the owner chooses")
    p.add_argument("--country", help="the country whose Wi-Fi rules apply, two letters. Without one, the rules for the whole world")
    p.add_argument("--setup", type=Path, help="folder that liferaft new-setup made")
    p.add_argument("--old", type=Path, help="the system.sqfs of the card that an update is for")
    p.add_argument("--library", action="append", default=[], metavar="NAME=FOLDER")
    p.add_argument("--card", default="1ae2aff7", help="eight hex digits that name this card")
    p.add_argument("--size", type=int, default=16 << 30)
    p.add_argument("--to", type=Path, help="where the files for the card writer go")
    p.add_argument("--boot-mib", type=int, default=256)
    p.add_argument("--system-mib", type=int, default=1536)
    a = p.parse_args()
    a.work.mkdir(parents=True, exist_ok=True)
    os.umask(0o022)
    for step in a.steps:
        began = time.time()
        STEPS[step](a)
        print(f"  {step} took {time.time() - began:.0f} s")
