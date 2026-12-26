#!/usr/bin/env python3
"""Runs a pretend Pi by hand.

  pi.py hold NAME [--new] [--card FILE] [--more "words for the start line"] [--reader FILE]
                                 starts it and stays until it stops. FILE is a second card
                                 in a reader at its USB socket
  pi.py run NAME 'command' ...   runs commands in it
  pi.py script NAME FILE         runs a script from this computer in it
  pi.py put NAME FILE PLACE      copies a file into it
  pi.py monitor NAME 'command'   asks the pretend hardware, such as "sendkey g"
  pi.py picture NAME FILE        saves what is on the screen
  pi.py stop NAME                pulls the plug
"""
import argparse
import os
import signal
import socket
import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import pretend_pi  # noqa: E402

p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
p.add_argument("action", choices=["hold", "run", "script", "put", "monitor", "picture", "stop"])
p.add_argument("name")
p.add_argument("commands", nargs="*")
p.add_argument("--work", default=(os.environ.get("LIFERAFT_CACHE") or os.path.expanduser("~/.cache/liferaft")) + "/image")
p.add_argument("--new", action="store_true")
p.add_argument("--card", default="card.img")
p.add_argument("--more", default="")
p.add_argument("--reader")
p.add_argument("--seconds", type=int, default=60)
p.add_argument("--loud", action="store_true")
a = p.parse_args()

if a.action == "hold":
    make = pretend_pi.fresh if a.new else pretend_pi.Pi
    pi = make(a.work, a.name, card=a.card, more=a.more, quiet=not a.loud, reader=a.reader)
    pi.start()
    (pi.dir / "pid").write_text(str(pi.process.pid))
    pi.ready()
    pi.socket.close()
    print("ready", flush=True)
    pi.process.wait()
    print("stopped")
else:
    pi = pretend_pi.Pi(a.work, a.name)
    if a.action == "stop":
        os.kill(int((pi.dir / "pid").read_text()), signal.SIGKILL)
        sys.exit()
    if a.action == "monitor":
        for command in a.commands:
            print(pi.monitor(command))
        sys.exit()
    if a.action == "picture":
        pi.picture(a.commands[0])
        sys.exit()
    pi.socket = socket.socket(socket.AF_UNIX)
    pi.socket.connect(str(pi.dir / "serial"))
    pi.socket.settimeout(0.2)
    class Alive:
        poll = staticmethod(lambda: None)
    pi.process = Alive
    while pi.read():
        pass
    pi.seen = ""
    if a.action == "put":
        pi.count = os.getpid() * 100
        pi.put(a.commands[1], Path(a.commands[0]).read_bytes())
        sys.exit()
    if a.action == "script":
        pi.count = os.getpid() * 100
        pi.put("/run/script.sh", Path(a.commands[0]).read_bytes())
        print(pi.shell("bash /run/script.sh", a.seconds, check=False))
        sys.exit()
    for n, command in enumerate(a.commands):
        pi.count = os.getpid() * 100 + n
        print(f"$ {command}")
        try:
            print(pi.shell(command, a.seconds, check=False))
        except TimeoutError as e:
            print(e)
