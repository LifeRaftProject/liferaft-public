"""A pretend Raspberry Pi 4 (QEMU) that starts from the finished card image.

The card itself is never changed: every test has a copy of its own. Talking to it goes over the serial port, with a root shell
that systemd only offers because of what is added to the start line here.
"""
import base64
import codecs
import json
import os
import re
import shutil
import socket
import subprocess
import time
from pathlib import Path

import fdt

DEBUG_SHELL = "systemd.debug_shell=1 systemd.default_debug_tty=ttyS0"
# Where the text file for people is, inside the first part of the card (crates/core/src/label.rs).
LABEL_AT, LABEL_SIZE = 128 << 20, 256 << 10
LETTERS = codecs.getincrementaldecoder("utf8")


class Pi:
    def __init__(self, work, name="pi", card="card.img", more="", quiet=True, extra=None, reader=None):
        self.work, self.name = Path(work), name
        self.dir = self.work / "tests" / name
        self.dir.mkdir(parents=True, exist_ok=True)
        self.card = self.dir / "card.img"
        self.base = self.work / card
        self.more, self.extra = more, extra
        # A file that plays a second card, in a reader at the USB socket.
        self.reader = reader
        self.process = self.socket = None
        self.seen, self.letters = "", LETTERS("replace")
        self.quiet = quiet

    def new_card(self):
        """A card fresh from the writer."""
        subprocess.run(["cp", "--sparse=always", self.base, self.card], check=True)
        # Pretend cards only come in these sizes.
        os.truncate(self.card, 1 << (self.base.stat().st_size - 1).bit_length())
        if self.extra:
            self.add({f"/test/{name}": path for name, path in self.extra.items()})
        return self

    def add(self, files):
        """Puts files into the data part while the Pi is off."""
        start = json.loads((self.work / "card.json").read_text())["parts"][2][0] * 512
        words = []
        for place, path in files.items():
            folder = os.path.dirname(place)
            words += [f"mkdir {folder}", f"rm {place}", f'write "{path}" {place}', f"sif {place} mode 0100755"]
        script = self.dir / "add.txt"
        script.write_text("\n".join(words) + "\n")
        done = subprocess.run(["debugfs", "-w", "-f", script, f"{self.card}?offset={start}"], capture_output=True, text=True)
        # It ends with 0 also when a file couldn't be written.
        said = done.stdout + done.stderr
        if done.returncode or re.search(r"^(write|sif): ", said, re.M):
            raise RuntimeError(f"the files didn't get onto the card: {said}")

    def part(self, number):
        """Where a part of the card begins and how long it is, in bytes."""
        return [sectors * 512 for sectors in json.loads((self.work / "card.json").read_text())["parts"][number]]

    def told(self, card=None):
        """What people read who put the card into a computer: the text file, found through the list of files."""
        words = ["mtype", "-i", f"{card or self.card}@@{self.part(0)[0]}", "::/What happened.txt"]
        return subprocess.run(words, check=True, capture_output=True).stdout.decode()

    def around_the_label(self):
        """Everything else on the part that the Pi starts from. None of it may ever change."""
        start, size = self.part(0)
        with open(self.card, "rb") as f:
            f.seek(start)
            all = f.read(size)
        return all[:LABEL_AT] + all[LABEL_AT + LABEL_SIZE:]

    def boot_files(self):
        """What a real Pi reads from the first part of the card before anything of ours runs."""
        folder = self.dir / "boot"
        folder.mkdir(exist_ok=True)
        start = json.loads((self.work / "card.json").read_text())["parts"][0][0] * 512
        names = ["kernel8.img", "bcm2711-rpi-4-b.dtb", "liferaft.img", "cmdline.txt"]
        subprocess.run(["mcopy", "-n", "-o", "-i", f"{self.card}@@{start}", *[f"::/{name}" for name in names], folder], check=True)
        return folder

    def start_line(self, boot):
        line = (boot / "cmdline.txt").read_text().strip()
        line = line.replace("quiet loglevel=3", "loglevel=4 systemd.show_status=0") if self.quiet else line.replace("quiet loglevel=3", "loglevel=7")
        # The pretend processor is slow, so the hardware watchdog gets more time.
        return f"8250.nr_uarts=1 console=ttyS0,115200 {line} {DEBUG_SHELL} systemd.watchdog_sec=0 {self.more}"

    def start(self):
        path = self.dir / "serial"
        path.unlink(missing_ok=True)
        boot = self.boot_files()
        hardware = boot / "bcm2711-rpi-4-b.dtb"
        if self.reader:
            hardware.write_bytes(fdt.with_usb(hardware.read_bytes()))
        command = ["qemu-system-aarch64", "-machine", "raspi4b", "-accel", "tcg,thread=multi", "-kernel", boot / "kernel8.img",
                   "-dtb", hardware, "-initrd", boot / "liferaft.img", "-append", self.start_line(boot),
                   "-drive", f"file={self.card},if=sd,format=raw,cache=writeback", "-display", "none", "-monitor", f"unix:{self.dir / 'monitor'},server=on,wait=off",
                   "-serial", "null", "-serial", f"unix:{path},server=on,wait=off", "-no-reboot"]
        if self.reader:
            command += ["-blockdev", f"driver=raw,node-name=second,file.driver=file,file.filename={self.reader}", "-device", "usb-storage,id=reader,drive=second"]
        self.process = subprocess.Popen([str(c) for c in command], stdout=open(self.dir / "qemu.log", "w"), stderr=subprocess.STDOUT)
        self.began = time.time()
        # While other cards are being copied, this can take a while.
        while True:
            try:
                self.socket = socket.socket(socket.AF_UNIX)
                self.socket.connect(str(path))
                break
            except OSError:
                if self.process.poll() is not None or time.time() > self.began + 120:
                    raise RuntimeError(f"the pretend Pi didn't start: {(self.dir / 'qemu.log').read_text()[-1500:]}")
                time.sleep(0.05)
        self.socket.settimeout(0.2)
        self.seen, self.typing, self.letters = "", False, LETTERS("replace")
        return self

    def read(self):
        try:
            data = self.socket.recv(65536)
        except socket.timeout:
            return False
        except OSError:
            return False
        if not data:
            return False
        # A letter such as "é" has two bytes, and they don't always come together.
        text = self.letters.decode(data)
        with open(self.dir / "serial.log", "a", encoding="utf8") as f:
            f.write(text)
        self.seen += text
        return True

    def wait_for(self, pattern, seconds):
        end = time.time() + seconds
        while time.time() < end:
            found = re.search(pattern, self.seen)
            if found:
                self.seen = self.seen[found.end():]
                return found
            if not self.read() and self.process.poll() is not None:
                raise RuntimeError(f"the pretend Pi stopped: {self.seen[-1500:]}")
        raise TimeoutError(f"no {pattern!r} after {seconds} s. Last: {self.seen[-1500:]!r}")

    def shell(self, command, seconds=60, check=True):
        """Runs a command and returns what it wrote."""
        self.count = getattr(self, "count", 0) + 1
        mark = f"=={self.count}=="
        # The mark is put together on the other side, so its echo doesn't count.
        self.socket.sendall(f"{command}\necho \"=={self.count}=\"\"=$?\"\n".encode())
        found = self.wait_for(re.escape(mark) + r"(\d+)\r?\n", seconds)
        before = self.last = found.string[: found.start()]
        text = re.sub(r"\x1b\[[0-9;?]*[a-zA-Z]|\x1b\][^\x07]*\x07", "", before).replace("\r", "")
        lines = [l for l in text.split("\n")]
        body = "\n".join(l for l in lines if f"\"=={self.count}=\"\"" not in l)
        code = int(found[1])
        if check and code:
            raise RuntimeError(f"{command!r} ended with {code}: {body[-1500:]}")
        return body.strip("\n")

    def put(self, path, data):
        """Writes a file inside, over the serial port."""
        if isinstance(data, str):
            data = data.encode()
        text = base64.b64encode(data).decode()
        self.shell(f": > {path}.b64")
        for at in range(0, len(text), 3000):
            self.shell(f"echo {text[at:at + 3000]} >> {path}.b64")
        self.shell(f"base64 -d {path}.b64 > {path} && rm {path}.b64")

    def ready(self, seconds=240):
        """Waits for the root shell."""
        end = time.time() + seconds
        while time.time() < end:
            self.socket.sendall(b"\n")
            try:
                self.wait_for(r"[#] ", 5)
                break
            except TimeoutError:
                continue
        else:
            raise TimeoutError(f"no shell. Last: {self.seen[-3000:]!r}")
        self.socket.sendall(b"stty -echo cols 400; set +H; bind 'set enable-bracketed-paste off'; export TERM=dumb PS1= SYSTEMD_COLORS=0 SYSTEMD_PAGER=cat\n")
        time.sleep(1)
        self.shell("true")
        return self

    def monitor(self, command):
        """Talks to the pretend hardware itself."""
        with socket.socket(socket.AF_UNIX) as s:
            s.connect(str(self.dir / "monitor"))
            s.settimeout(1)
            said = b""
            def hear():
                nonlocal said
                try:
                    while b"(qemu) " not in said:
                        said += s.recv(65536)
                except socket.timeout:
                    pass
                text, said = said, b""
                return text.decode("utf8", "replace")
            hear()
            s.sendall(command.encode() + b"\n")
            time.sleep(0.2)
            return re.sub(r"\x1b\[[0-9;?]*[a-zA-Z]", "", hear())

    def pull_the_reader(self):
        """Somebody takes the card reader out of its socket. The pretend Pi stands still when it is plugged in again, so
        that takes a new start."""
        return self.monitor("device_del reader")

    def type(self, text):
        """Presses keys at the hub's own keyboard. QEMU has one too, but the whole Pi stands still at the first key of it."""
        if not self.typing:
            self.put("/tmp/keys.pl", (Path(__file__).parent / "keys.pl").read_bytes())
            self.shell("modprobe uinput")
            self.typing = True
        self.shell(f"perl /tmp/keys.pl {text.encode().hex()}", 60 + len(text))

    def picture(self, path):
        """What a person would see on the screen that is connected."""
        self.monitor(f"screendump {path}")

    def ended(self, seconds):
        """Waits until it has switched itself off. It can't while nobody reads what it says, so this keeps reading."""
        end = time.time() + seconds
        while self.process.poll() is None:
            if time.time() > end:
                raise TimeoutError(f"still running after {seconds} s. Last: {self.seen[-1500:]!r}")
            if not self.read():
                time.sleep(0.05)

    def pull_the_plug(self):
        if self.process and self.process.poll() is None:
            self.process.kill()
            self.process.wait()
        if self.socket:
            self.socket.close()

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.pull_the_plug()


def fresh(work, name, **more):
    shutil.rmtree(Path(work) / "tests" / name, ignore_errors=True)
    return Pi(work, name, **more).new_card()
