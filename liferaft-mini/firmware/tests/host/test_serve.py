"""Phones that misbehave, against the firmware's own web server on this computer.   test_serve.py PRETEND_MINI STATE_FOLDER CARD_FOLDER
Every test keeps some connections busy in a nasty way and measures how long an ordinary phone has to wait meanwhile. No answer may be
wrong, nobody may wait for somebody else, and at the end no connection may be left over."""
import os
import re
import shutil
import socket
import struct
import subprocess
import sys
import threading
import time

MINI, STATE, CARD = sys.argv[1:4]
GUEST, OWNER = 18480, 18481
passed, failed = 0, []


def check(name, ok, detail=""):
    global passed
    if ok:
        passed += 1
    else:
        failed.append(name)
        print("  -", name, detail, flush=True)


class Mini:
    def __init__(self, **settings):
        shutil.rmtree(STATE, ignore_errors=True)
        os.makedirs(STATE)
        self.errors = open(os.path.join(STATE, "..", "errors.txt"), "w+")
        self.run = subprocess.Popen([MINI, str(GUEST), str(OWNER), STATE, CARD], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self.errors, text=True, env={**os.environ, **settings})
        while self.run.stdout.readline().strip() != "ready":
            if self.run.poll() is not None:
                raise RuntimeError("The pretend Mini did not start")

    def say(self, line):
        self.run.stdin.write(line + "\n")
        self.run.stdin.flush()
        out = []
        while True:
            text = self.run.stdout.readline()
            if not text:
                raise RuntimeError("The pretend Mini ended")
            if text.strip() == "ok":
                return out
            out.append(text.strip())

    def places(self):
        found = re.match(r"places ([\d ]+) downloads (\d+)", self.say("facts")[0])
        return [int(x) for x in found[1].split()], int(found[2])

    def empty(self, seconds=3):
        end = time.time() + seconds
        while time.time() < end:
            places, downloads = self.places()
            if not any(places) and not downloads:
                return True
            time.sleep(0.05)
        return False

    def stop(self):
        self.run.stdin.close()
        code = self.run.wait(20)
        self.errors.seek(0)
        text = self.errors.read()
        check("clean end, no memory error, nothing left behind", code == 0 and not re.search(r"ERROR|runtime error|leak", text), f"{code} {text[:1500]}")


def dial(port=GUEST, small=False):
    s = socket.socket()
    if small:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 2048)
    s.settimeout(20)
    s.connect(("127.0.0.1", port))
    return s


def head(path, method="GET", extra="", host="liferaft"):
    return f"{method} {path} HTTP/1.1\r\nHost: {host}\r\n{extra}\r\n".encode()


def read_all(s):
    data = b""
    try:
        while True:
            part = s.recv(65536)
            if not part:
                return data
            data += part
    except (ConnectionResetError, socket.timeout):
        return data + b"<broken>"


def parts(data):
    top, _, body = data.partition(b"\r\n\r\n")
    found = re.match(rb"HTTP/1\.1 (\d+)", top)
    length = re.search(rb"Content-Length: (\d+)", top)
    return int(found[1]) if found else 0, int(length[1]) if length else None, body


def ask(path="/", port=GUEST, method="GET", extra="", raw=None):
    s = dial(port)
    try:
        s.sendall(raw if raw is not None else head(path, method, extra))
        return parts(read_all(s))
    finally:
        s.close()


def whole(answer):
    return answer[0] == 200 and answer[1] == len(answer[2])


def others(name, limit=0.4, times=12):
    """An ordinary phone loads pages while the trouble goes on."""
    longest = 0
    for i in range(times):
        start = time.time()
        answer = ask(["/", BIG, "/api/v1/public/bootstrap"][i % 3])
        longest = max(longest, time.time() - start)
        if not whole(answer):
            check(name, False, f"answer {answer[:2]} {len(answer[2])}")
            return
    check(f"{name}: others wait less than {limit} s", longest < limit, f"{longest:.2f} s")


def start_all():
    """The largest built-in file and one from the card."""
    global BIG, FILE
    page = ask("/")[2]
    import gzip
    text = gzip.decompress(page).decode()
    names = re.findall(r'(?:src|href)="/?([\w./-]+\.(?:js|css|png|svg))"', text)
    sizes = {n: ask("/" + n)[1] or 0 for n in set(names)}
    BIG = "/" + max(sizes, key=sizes.get)
    print(f"  largest built-in file: {BIG}, {sizes[BIG[1:]]} bytes", flush=True)


SETUP = '{"schema":"liferaft.setup-request/1","passphrase":"synthetic canary phrase","hotspot":{"ssid":"Example","access":"password","password":"12345678","session_minutes":60,"max_guests":3},"region":{"country":null,"emergency_number":null},"power_mode":"EMERGENCY","client_time":1790000000}'


def owner_request(method, path, body, cookie="", token="", kind="application/json"):
    extra = f"X-Life-Raft: 1\r\nContent-Type: {kind}\r\nContent-Length: {len(body)}\r\n"
    if cookie:
        extra += f"Cookie: {cookie}\r\nX-Life-Raft-Token: {token}\r\n"
    return head(path, method, extra, host="127.0.0.1") + (body if isinstance(body, bytes) else body.encode())


def become_owner():
    s = dial(OWNER)
    s.sendall(owner_request("POST", "/api/v1/setup/commit", SETUP))
    data = read_all(s)
    s.close()
    status, _, body = parts(data)
    cookie = re.search(rb"Set-Cookie: (lr_owner=\w+)", data)[1].decode()
    token = re.search(rb'"token":"(\w+)"', body)[1].decode()
    return status, cookie, token


# ---------------------------------------------------------------------------------------------------------------------------------
def test_ordinary(mini):
    answers = []
    threads = [threading.Thread(target=lambda: answers.append(ask(BIG))) for _ in range(40)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    check("40 phones at once, every file complete", len(answers) == 40 and all(whole(a) for a in answers), str([a[:2] for a in answers if not whole(a)]))
    status, length, body = ask("/", method="HEAD")
    check("HEAD: the size, but no body", status == 200 and length > 500 and not body, f"{status} {length} {len(body)}")
    check("no connection is left over", mini.empty())


def test_slow_readers(mini):
    slow = [dial(small=True) for _ in range(4)]
    for s in slow:
        s.sendall(head(BIG))
    time.sleep(0.3)
    check("slow phones: the server is still busy with all four", sum(1 for p in mini.places()[0] if p == 7) == 4, str(mini.places()))
    others("four phones that take nothing")
    got = [read_all(s) for s in slow]
    check("slow phones: they still get everything", all(whole(parts(g)) for g in got), str([parts(g)[:2] for g in got]))
    [s.close() for s in slow]
    check("slow phones: no connection is left over", mini.empty())


def test_vanished(mini):
    gone = [dial(small=True) for _ in range(5)]
    for s in gone:
        s.sendall(head(BIG))
    time.sleep(0.3)
    for s in gone:                                       # leaves with a reset, as after a restart
        s.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
        s.close()
    others("phones that vanish in the middle")
    check("vanished phones: their places are free again", mini.empty())


def test_half_requests(mini):
    half = [dial() for _ in range(6)]
    stop = threading.Event()

    def trickle(s):
        text = head("/", extra="X-Filler: " + "a" * 1500 + "\r\n")
        for i in range(len(text) - 4):
            try:
                s.send(text[i:i + 1])
            except OSError:
                return
            if stop.wait(0.05):
                return
    threads = [threading.Thread(target=trickle, args=(s,)) for s in half]
    [t.start() for t in threads]
    time.sleep(0.1)
    others("six phones that send one letter at a time")
    stop.set()
    [t.join() for t in threads]
    s = dial()
    text = head("/")
    for i in range(0, len(text), 7):
        s.send(text[i:i + 7])
        time.sleep(0.02)
    check("a request in many small pieces is understood", whole(parts(read_all(s))))
    s.close()
    start = time.time()
    left = read_all(half[0])
    check("an unfinished request ends after ten seconds", left == b"" and 5 < time.time() - start < 14, f"{left[:60]} {time.time() - start:.1f}")
    [s.close() for s in half]
    check("half requests: no connection is left over", mini.empty())


def test_trickled_body(mini):
    bad = [dial() for _ in range(5)]
    for s in bad:
        s.sendall(head("/api/v1/setup/commit", "POST", "Content-Length: 60000\r\nX-Life-Raft: 1\r\nContent-Type: application/json\r\n"))
    stop = threading.Event()

    def trickle():
        while not stop.wait(0.1):
            for s in bad:
                try:
                    s.send(b" ")
                except OSError:
                    pass
    t = threading.Thread(target=trickle)
    t.start()
    others("five refused uploads, one letter at a time")
    stop.set()
    t.join()
    answer = parts(read_all(bad[0]))
    check("a refused upload that stops gets its answer", answer[0] == 404, str(answer[:2]))
    [s.close() for s in bad]
    status = ask("/api/v1/setup/commit", method="POST", raw=head("/api/v1/setup/commit", "POST", "Content-Length: 30000\r\n") + b"x" * 30000)[0]
    check("a refused upload of 30 KB gets its answer after the last byte", status == 404, str(status))
    check("refused uploads: no connection is left over", mini.empty(8))


def test_silent(mini):
    silent = [dial() for _ in range(13)]
    time.sleep(1.2)
    others("thirteen silent connections")
    check("a silent connection had to make room", any(s for s in silent if ended(s)))
    [s.close() for s in silent]
    check("silent connections: none is left over", mini.empty())


def ended(s):
    s.settimeout(0.01)
    try:
        return s.recv(1) == b""
    except socket.timeout:
        return False
    except OSError:
        return True


def test_strange(mini):
    cases = {
        "an attempt at https": b"\x16\x03\x01\x02\x00\x01\x00\x01\xfc\x03\x03" + bytes(200),
        "lines without CR": b"GET / HTTP/1.1\nHost: liferaft\n\n",
        "no version": b"GET /\r\nHost: liferaft\r\n\r\n",
        "HTTP/2": b"PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n",
        "two hosts": b"GET / HTTP/1.1\r\nHost: liferaft\r\nHost: evil.example\r\n\r\n",
        "a space before the colon": b"GET / HTTP/1.1\r\nHost : liferaft\r\n\r\n",
        "a folded line": b"GET / HTTP/1.1\r\nHost: liferaft\r\n more\r\n\r\n",
        "a zero in the head": b"GET / HTTP/1.1\r\nHost: life\0raft\r\n\r\n",
        "pieces without a length": b"POST /api/v1/setup/commit HTTP/1.1\r\nHost: liferaft\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n",
        "a negative length": b"POST / HTTP/1.1\r\nHost: liferaft\r\nContent-Length: -5\r\n\r\n",
        "two lengths": b"POST / HTTP/1.1\r\nHost: liferaft\r\nContent-Length: 5\r\nContent-Length: 6\r\n\r\nabcdef",
    }
    for name, raw in cases.items():
        status = ask(raw=raw)[0]
        check(f"{name}: refused", status == 400, str(status))
    status = ask(raw=head("/" + "a" * 3000))[0]
    check("a far too long address: refused", status == 431, str(status))
    status = ask(raw=head("/", extra="Cookie: " + "a" * 3000 + "\r\n"))[0]
    check("a far too long cookie: refused", status == 431, str(status))
    s = dial()
    s.sendall(head("/") + head("/favicon.ico"))
    data = read_all(s)
    check("a second request on the same connection isn't answered", whole(parts(data)) and data.count(b"HTTP/1.1") == 1, str(data.count(b"HTTP/1.1")))
    s.close()
    s = dial()
    s.sendall(head("/"))
    s.shutdown(socket.SHUT_WR)
    check("a phone that closes its own side first still gets its page", whole(parts(read_all(s))))
    s.close()
    big = "POST /api/v1/setup/commit HTTP/1.1\r\nHost: liferaft\r\nContent-Length: 99999999999999999999\r\n\r\n".encode()
    status = ask(raw=big)[0]
    check("an impossible length: refused at once", status in (400, 404, 413), str(status))
    others("after all of that")
    check("strange requests: no connection is left over", mini.empty())


def test_owner(mini):
    """Two requests with a body at the same time, and reading in between."""
    status, cookie, token = become_owner()
    check("setup works", status == 200, str(status))
    first = owner_request("PUT", "/api/v1/admin/region", '{"country":"US","emergency_number":"911"}', cookie, token)
    second = owner_request("POST", "/api/v1/admin/announcements", '{"level":"info","title":{"en":"Water"},"message":{"en":"At the school"},"expires":null}', cookie, token)
    a = dial(OWNER)
    a.sendall(first[:-10])
    time.sleep(0.1)
    b = dial(OWNER)
    b.sendall(second)
    state = lambda: ask("/api/v1/admin/state", OWNER, raw=head("/api/v1/admin/state", extra=f"Cookie: {cookie}\r\n", host="127.0.0.1"))
    start = time.time()
    found = state()
    check("while one request is unfinished, another one is answered", whole(found) and time.time() - start < 0.4, f"{found[:2]} {time.time() - start:.2f}")
    b.settimeout(0.3)
    try:
        early = b.recv(10)
    except socket.timeout:
        early = None
    check("a second change waits for the first one", early is None, str(early))
    b.settimeout(20)
    a.sendall(first[-10:])
    one, two = parts(read_all(a)), parts(read_all(b))
    check("both changes are stored, each in its own place", one[0] == 200 and two[0] == 200 and b'"911"' in two[2] and b"At the school" in two[2] and b"At the school" not in one[2], f"{one[:2]} {two[:2]}")
    a.close()
    b.close()
    # Somebody signs out while a change is on its way.
    a = dial(OWNER)
    a.sendall(first[:-10])
    time.sleep(0.1)
    out = ask(port=OWNER, raw=owner_request("DELETE", "/api/v1/admin/session", "", cookie, token))
    a.sendall(first[-10:])
    late = parts(read_all(a))
    check("signed out in the meantime: the change is refused", out[0] == 200 and late[0] == 401, f"{out[:2]} {late[:2]}")
    a.close()
    check("owner: no connection is left over", mini.empty())


def test_setup_race(mini):
    body = SETUP.encode()
    raw = owner_request("POST", "/api/v1/setup/commit", body)
    a, b = dial(OWNER), dial(OWNER)
    a.sendall(raw[:-5])
    time.sleep(0.1)
    b.sendall(raw)
    time.sleep(0.1)
    a.sendall(raw[-5:])
    one, two = parts(read_all(a))[0], parts(read_all(b))[0]
    check("two phones that set up at the same moment: only one becomes the owner", sorted([one, two]) == [200, 404], f"{one} {two}")
    a.close()
    b.close()


def test_update(mini):
    status, cookie, token = become_owner()
    image = bytearray(300000)
    image[0] = 0xE9
    struct.pack_into("<I", image, 32, 0xABCD5432)
    image[48:48 + 9] = b"9.0.0\0\0\0\0"
    image[80:80 + 13] = b"liferaft-mini"
    image[288:292] = b"LRB1"
    image[292:292 + 12] = b"pretend-mini"
    raw = owner_request("POST", "/api/v1/admin/firmware", bytes(image), cookie, token, "application/octet-stream")
    s = dial(OWNER)
    s.sendall(raw[:100000])
    time.sleep(0.1)
    look = lambda: ask(port=OWNER, raw=head("/api/v1/admin/state", extra=f"Cookie: {cookie}\r\n", host="127.0.0.1"))
    found = look()
    check("an update on its way: the state can be read", whole(found) and b'"receiving"' in found[2], f"{found[:2]}")
    others("an update on its way")
    s.sendall(raw[100000:])
    done = parts(read_all(s))
    s.close()
    check("the update arrives whole", done[0] == 200 and b'"ready"' in done[2], f"{done[:2]} {done[2][:200]}")
    s = dial(OWNER)
    s.sendall(raw[:50000])
    time.sleep(0.1)
    s.close()
    time.sleep(0.3)
    found = look()
    check("an update that breaks off leaves nothing behind", b'"receiving"' not in found[2] and b'"ready"' not in found[2], str(re.findall(rb'"update":\{[^}]*', found[2])))
    old = bytearray(raw)
    at = old.index(b"9.0.0")
    old[at:at + 5] = b"0.0.1"
    status, _, body = ask(port=OWNER, raw=bytes(old))
    check("a refused update says why after the whole file", status == 409 and b"old_version" in body, f"{status} {body[:100]}")


def test_card(mini, lag):
    _, cookie, token = become_owner()
    state = ask(port=OWNER, raw=head("/api/v1/admin/state", extra=f"Cookie: {cookie}\r\n", host="127.0.0.1"))[2].decode()
    sha = re.search(r'"id":"big".*?"manifest_sha256":"(\w+)"', state)[1]
    raw = owner_request("PUT", "/api/v1/admin/packages/big", f'{{"visibility":"public","manifest_sha256":"{sha}"}}', cookie, token)
    status = ask(port=OWNER, raw=raw)[0]
    time.sleep(1)
    want = open(os.path.join(CARD, "liferaft/packages/big/files/big.bin"), "rb").read()
    got = ask("/content/big/files/big.bin")
    check(f"card: a file of {len(want)} bytes arrives unchanged", status == 200 and got[0] == 200 and got[2] == want, f"{status} {got[:2]} {len(got[2])}")
    part = ask(raw=head("/content/big/files/big.bin", extra="Range: bytes=100001-150000\r\n"))
    check("card: a part of it", part[0] == 206 and part[2] == want[100001:150001], f"{part[:2]} {len(part[2])}")
    slow = [dial(small=True) for _ in range(3)]
    for s in slow:
        s.sendall(head("/content/big/files/big.bin"))
        time.sleep(0.1)
    others(f"downloads that nobody takes{', and a slow card' if lag else ''}", 0.4 + lag / 100)
    third = parts(read_all(slow[2]))
    check("card: two downloads for one phone, the third has to wait", third[0] == 429 and b"busy" in third[2], str(third[:2]))
    data = [parts(read_all(s)) for s in slow[:2]]
    check("card: the slow ones still get everything", all(d[0] == 200 and d[2] == want for d in data), str([(d[0], len(d[2])) for d in data]))
    [s.close() for s in slow]
    gone = [dial(small=True) for _ in range(2)]
    for s in gone:
        s.sendall(head("/content/big/files/big.bin"))
    time.sleep(0.2)
    [s.close() for s in gone]
    check("card: no download is left over", mini.empty())
    os.rename(os.path.join(CARD, "liferaft/packages/big/files/big.bin"), os.path.join(CARD, "away.bin"))
    status = ask("/content/big/files/big.bin")[0]
    os.rename(os.path.join(CARD, "away.bin"), os.path.join(CARD, "liferaft/packages/big/files/big.bin"))
    check("card: a file that can't be read gives an honest answer", status == 429, str(status))


def test_little_memory(mini):
    slow = [dial(small=True) for _ in range(3)]
    for s in slow:
        s.sendall(head(BIG))
    time.sleep(0.2)
    start = time.time()
    answer = ask("/")
    took = time.time() - start
    check("little memory: the next one waits until somebody is given up, at most seven seconds", whole(answer) and 1 < took < 7, f"{answer[:2]} {took:.1f} s")
    [s.close() for s in slow]
    answers = []
    threads = [threading.Thread(target=lambda: answers.append(ask(BIG))) for _ in range(20)]
    start = time.time()
    [t.start() for t in threads]
    [t.join() for t in threads]
    check("little memory: 20 phones get everything, a few at a time", len(answers) == 20 and all(whole(a) for a in answers), f"{len(answers)} {time.time() - start:.1f} s")
    check("little memory: no connection is left over", mini.empty())


def test_operational_edges(mini):
    """Covers USB owner commands under load, guest/owner isolation, card none/error, churn, body timeout, and restart during active operation."""
    _, cookie, token = become_owner()
    # 1. Guest and owner separation + invalid/expired session cookies
    g_admin = ask("/api/v1/admin/state", GUEST, raw=head("/api/v1/admin/state", extra=f"Cookie: {cookie}\r\n"))[0]
    g_setup = ask("/api/v1/setup/status", GUEST)[0]
    bad_sess = ask("/api/v1/admin/state", OWNER, raw=head("/api/v1/admin/state", extra="Cookie: lr_owner=deadbeef0000\r\n", host="127.0.0.1"))[0]
    check("guest and owner separation holds", g_admin == 404 and g_setup == 404 and bad_sess == 401, f"{g_admin} {g_setup} {bad_sess}")
    # 2. Repeated connect/disconnect churn while regular guests load pages
    stop_churn = threading.Event()
    def churn():
        for _ in range(80):
            if stop_churn.is_set():
                break
            try:
                c = dial()
                c.close()
            except OSError:
                pass
    ct = threading.Thread(target=churn)
    ct.start()
    others("80 rapid connect/disconnect cycles")
    stop_churn.set()
    ct.join()
    # 3. USB owner commands during active slow-guest activity
    slow = [dial(small=True) for _ in range(3)]
    for s in slow:
        s.sendall(head(BIG))
    time.sleep(0.1)
    hello = mini.say("LIFERAFT? hello")
    check("USB owner command answers promptly during guest load", any('"type":"hello"' in line for line in hello), str(hello))
    [s.close() for s in slow]
    check("USB load check: clean places", mini.empty())
    # 4. Card states: no card and failed card
    state = ask(port=OWNER, raw=head("/api/v1/admin/state", extra=f"Cookie: {cookie}\r\n", host="127.0.0.1"))[2].decode()
    sha = re.search(r'"id":"big".*?"manifest_sha256":"(\w+)"', state)[1]
    ask(port=OWNER, raw=owner_request("PUT", "/api/v1/admin/packages/big", f'{{"visibility":"public","manifest_sha256":"{sha}"}}', cookie, token))
    mini.say("card none")
    no_card = ask("/content/big/files/big.bin")[0]
    others("with no card inserted")
    mini.say("card error")
    err_card = ask("/content/big/files/big.bin")[0]
    others("with a failed card")
    mini.say("card ok")
    time.sleep(0.2)
    ok_card = ask("/content/big/files/big.bin")[0]
    check("no card and failed card refuse cleanly and recover", no_card == 404 and err_card == 404 and ok_card == 200, f"{no_card} {err_card} {ok_card}")
    # 5. Restart during an active slow download
    active = dial(small=True)
    active.sendall(head("/content/big/files/big.bin"))
    time.sleep(0.15)
    mini.say("restart")
    active.close()
    mini.say("owner")
    others("immediately after restart during active download")
    check("restart during active operation leaves clean slots", mini.empty())


def test_per_phone_limit(mini):
    """Verifies per-phone cap (LR_PER_PHONE=6) recycles silent sockets from the same phone."""
    held = [dial() for _ in range(6)]
    time.sleep(1.2)
    ans = ask("/")
    check("per-phone limit: 7th request from same phone recycles an idle socket", whole(ans) and any(ended(s) for s in held))
    [s.close() for s in held]
    check("per-phone limit: clean places", mini.empty())


def make_card():
    import hashlib
    import json
    folder = os.path.join(CARD, "liferaft/packages/big/files")
    shutil.rmtree(CARD, ignore_errors=True)
    os.makedirs(folder)
    data = b"".join(struct.pack("<I", i * 2654435761 % 4294967296) for i in range(150000))
    open(os.path.join(folder, "big.bin"), "wb").write(data)
    title = {"en": "A big file", "es": "Un archivo grande"}
    index = json.dumps({"schema": "liferaft.package-index/1", "items": [{"id": "big", "kind": "download", "section": "downloads", "title": title, "files": [{"path": "files/big.bin"}]}]}).encode()
    open(os.path.join(folder, "../index.json"), "wb").write(index)
    facts = lambda path, body: {"path": path, "size": len(body), "sha256": hashlib.sha256(body).hexdigest()}
    manifest = {"schema": "liferaft.content-manifest/1", "id": "big", "version": "1.0.0", "title": title, "publisher": "Example publisher", "created": "2026-12-24", "visibility": "public", "compatibility": {"products": ["mini"], "min_mini": "0.1.0"}, "dependencies": [], "index": "index.json", "files": [facts("files/big.bin", data), facts("index.json", index)]}
    json.dump(manifest, open(os.path.join(CARD, "liferaft/packages/big/manifest.json"), "w"))


def run(tests, *extra, **settings):
    mini = Mini(**settings)
    try:
        start_all()
        for test in tests:
            before = len(failed)
            start = time.time()
            test(mini, *extra)
            print(f"  {test.__name__}: {'ok' if len(failed) == before else 'FAILED'}, {time.time() - start:.1f} s", flush=True)
    finally:
        mini.stop()


if __name__ == "__main__":
    make_card()
    small = {"LR_SMALL": "1"}
    run([test_ordinary, test_slow_readers, test_vanished, test_half_requests, test_trickled_body, test_silent, test_strange], **small)
    run([test_owner], **small)
    run([test_setup_race], **small)
    run([test_update], **small)
    run([test_card], 0, **small)
    run([test_card], 50, LR_LAG="50", **small)
    run([test_little_memory], LR_ROOM="3", **small)
    run([test_operational_edges], LR_LAG="20", **small)
    run([test_per_phone_limit], LR_PER_PHONE="6", **small)
    print(f"Web server with misbehaving phones: {passed} passed, {len(failed)} failed", flush=True)
    sys.exit(1 if failed else 0)
