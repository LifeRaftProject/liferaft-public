"""The checks for test-network.sh. Runs inside the pretend network."""
import os, socket, struct, subprocess, sys, threading, time
from concurrent.futures import ThreadPoolExecutor

settings = sys.argv[1]
failures = 0


def check(name, got, want):
    global failures
    ok = got == want
    failures += not ok
    print(("PASS  " if ok else "FAIL  ") + name + ("" if ok else f": got {got!r}, wanted {want!r}"))


def section(title, checks):
    """Runs checks that don't depend on each other at the same time."""
    print("\n" + title)
    with ThreadPoolExecutor(max_workers=16) as pool:
        results = [(name, pool.submit(inside, namespace, work), want) for name, namespace, work, want in checks]
        for name, result, want in results:
            got = result.result()
            check(name, want(got) if callable(want) else got, True if callable(want) else want)


def inside(namespace, work):
    """Runs work() in another device's network and returns its result."""
    result = []

    def body():
        with open(f"/run/netns/{namespace}") as f:
            os.setns(f.fileno(), os.CLONE_NEWNET)
        try:
            result.append(work())
        except Exception as e:
            result.append(type(e).__name__)

    t = threading.Thread(target=body)
    t.start()
    t.join()
    return result[0]


# Everything the Pi might have listening, all on every address.
def serve(port, family=socket.AF_INET6):
    s = socket.socket(family, socket.SOCK_STREAM)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind(("", port))
    s.listen(16)
    while True:
        c, _ = s.accept()
        c.sendall(str(port).encode())
        c.close()


for port in (22, 8080, 8081, 8090, 8091, 8181, 8442, 8443, 5353):
    threading.Thread(target=serve, args=(port,), daemon=True).start()


def tcp(address, port, family=socket.AF_INET):
    def work():
        s = socket.socket(family, socket.SOCK_STREAM)
        s.settimeout(0.4)
        try:
            s.connect((address, port) if family == socket.AF_INET else (address, port, 0, socket.if_nametoindex("eth0")))
            return s.recv(16).decode()
        except ConnectionRefusedError:
            return "refused"
        except OSError:
            return "silence"
        finally:
            s.close()

    return work


def dns(server, name, kind, over=socket.SOCK_DGRAM):
    def work():
        q = struct.pack(">HHHHHH", 7, 0x0100, 1, 0, 0, 0)
        q += b"".join(bytes([len(p)]) + p.encode() for p in name.split(".")) + b"\0" + struct.pack(">HH", kind, 1)
        s = socket.socket(socket.AF_INET, over)
        s.settimeout(0.6)
        try:
            s.connect((server, 53))
            s.send(q if over == socket.SOCK_DGRAM else struct.pack(">H", len(q)) + q)
            r = s.recv(512) if over == socket.SOCK_DGRAM else s.recv(514)[2:]
        except OSError:
            return "silence"
        code, answers = r[3] & 15, struct.unpack(">H", r[6:8])[0]
        return (code, socket.inet_ntoa(r[-4:]) if answers and kind == 1 else answers)

    return work


def dhcp():
    """Asks for an address the way a phone does and returns what is offered."""
    mac = bytes.fromhex("02aabbccddee")
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_BINDTODEVICE, b"eth0")
    s.settimeout(4)
    s.bind(("", 68))
    ask = struct.pack(">BBBBIHH4s4s4s4s16s192s4s", 1, 1, 6, 0, 99, 0, 0x8000, b"", b"", b"", b"", mac, b"", b"\x63\x82\x53\x63")
    s.sendto(ask + bytes([53, 1, 1, 55, 4, 1, 3, 6, 114, 255]), ("255.255.255.255", 67))
    r = s.recv(1500)
    options, i = {}, 240
    while r[i] != 255:
        options[r[i]] = r[i + 2 : i + 2 + r[i + 1]]
        i += 2 + r[i + 1]
    address = socket.inet_ntoa(r[16:20])
    return address.rsplit(".", 1)[0], options.get(3), options.get(6) and socket.inet_ntoa(options[6])


def nft(name):
    r = subprocess.run(["nft", "-f", f"{settings}/{name}.nft"], capture_output=True, text=True)
    check(f"the firewall loads ({name})", r.stderr.strip(), "")


def dnsmasq(name):
    # The real service changes to its own user, which this sandbox can't.
    # --no-daemon leaves that step out.
    args = ["dnsmasq", "--no-daemon", f"--conf-file={settings}/{name}.dnsmasq"]
    p = subprocess.Popen(args, stderr=subprocess.PIPE, text=True)
    time.sleep(0.4)
    check(f"dnsmasq accepts its settings ({name})", p.stderr.read() if p.poll() is not None else None, None)
    return p


# The pretend services answer before any rules are loaded, so a "refused" or
# "silence" below really comes from the firewall.
check("without rules, a phone could reach the dashboard", inside("phone", tcp("192.168.51.1", 8443)), "8443")
nft("both")
services = [dnsmasq("guest"), dnsmasq("owner")]

hub6 = next(l.split()[1].split("/")[0] for l in subprocess.run(["ip", "-6", "addr", "show", "wlan1"], capture_output=True, text=True).stdout.splitlines() if "inet6" in l)
time.sleep(1.5)  # IPv6 addresses need a moment before they can be used.

guest, owner = "192.168.50.1", "192.168.51.1"
section("A guest's phone", [
    ("gets the guest page on the usual port", "phone", tcp(guest, 80), "8090"),
    ("gets the guest page on the old address", "phone", tcp(guest, 8090), "8090"),
    ("gets the books", "phone", tcp(guest, 8091), "8091"),
    *[(f"is refused at once on port {p}", "phone", tcp(guest, p), "refused") for p in (443, 22, 8080, 8081, 8181, 8442, 8443)],
    *[(f"can't reach the owner's side on port {p}", "phone", tcp(owner, p), "silence") for p in (80, 443, 22, 8090, 8443)],
    ("can't reach the owner's devices", "phone", tcp("192.168.51.30", 80), "silence"),
    ("can't reach the home network", "phone", tcp("10.9.0.2", 80), "silence"),
    ("can't reach the hub's home address", "phone", tcp("10.9.0.1", 22), "silence"),
    ("can't get around the rules with IPv6", "phone", tcp(hub6, 8443, socket.AF_INET6), "silence"),
    ("is sent to the guest page for any name", "phone", dns(guest, "captive.apple.com", 1), (0, guest)),
    ("the same over TCP", "phone", dns(guest, "example.org", 1, socket.SOCK_STREAM), (0, guest)),
    ("gets an empty answer for IPv6 names", "phone", dns(guest, "example.org", 28), (0, 0)),
    ("gets an empty answer for web service records", "phone", dns(guest, "example.org", 65), (0, 0)),
    ("can't ask the owner's name service", "phone", dns(owner, "liferaft", 1), "silence"),
    ("finds the short name of the page", "phone", dns(guest, "liferaft", 1), (0, guest)),
    ("gets an address, and the hub as its gateway for the welcome page", "phone", dhcp, ("192.168.50", socket.inet_aton(guest), guest)),
])
section("The owner's phone", [
    ("gets the dashboard on the secure port", "owner", tcp(owner, 443), "8443"),
    ("gets the dashboard on the old address", "owner", tcp(owner, 8443), "8443"),
    ("is sent to the secure page from the plain one", "owner", tcp(owner, 80), "8442"),
    ("finds the hub by its short name", "owner", dns(owner, "liferaft", 1), (0, owner)),
    ("the same with a capital letter", "owner", dns(owner, "LifeRaft", 1), (0, owner)),
    ("gets an empty answer for that name and IPv6", "owner", dns(owner, "liferaft", 28), (0, 0)),
    ("finds the hub by its long name", "owner", dns(owner, "liferaft.home.arpa", 1), (0, owner)),
    ("gets no false answer for other names", "owner", dns(owner, "example.org", 1), lambda got: got[0] in (3, 5)),
    ("sees what guests see", "owner", tcp(owner, 8090), "8090"),
    ("and their books", "owner", tcp(owner, 8091), "8091"),
    ("can't reach the unencrypted library", "owner", tcp(owner, 8080), "silence"),
    ("can't reach guests", "owner", tcp("192.168.50.30", 80), "silence"),
    ("gets an address and no gateway", "owner", dhcp, ("192.168.51", None, owner)),
])
section("The home network", [
    ("can't reach the guest page through the cable", "home", tcp(guest, 8090), "silence"),
    ("can't reach the dashboard through the cable", "home", tcp(owner, 8443), "silence"),
    ("can't see the owner's view of the guest page either", "home", tcp(owner, 8090), "silence"),
    ("still reaches the hub's other services", "home", tcp("10.9.0.1", 22), "22"),
])

print("\nGuest Wi-Fi off")
services[0].terminate()
services[0].wait()
nft("owner-only")
check("the guest page is unreachable from the owner's side", inside("owner", tcp("192.168.50.1", 8090)), "silence")
check("the dashboard still answers", inside("owner", tcp("192.168.51.1", 443)), "8443")
quiet = dnsmasq("guest-quiet")
nft("both")
check("without the welcome page, the hub isn't offered as a gateway", inside("phone", dhcp)[1:], (None, "192.168.50.1"))
check("the short name leads to the page also then", inside("phone", dns("192.168.50.1", "liferaft", 1)), (0, "192.168.50.1"))
check("other names get no false answer then", inside("phone", dns("192.168.50.1", "example.org", 1))[0], 3)
nft("nothing")
check("with both networks off, nobody gets in", inside("owner", tcp("192.168.51.1", 8443)), "silence")
for p in (services[1], quiet):
    p.terminate()

print(f"\n{failures} failed" if failures else "\nAll network checks passed")
sys.exit(bool(failures))
