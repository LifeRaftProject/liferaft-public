"""Opens every page of a neutral program, as a guest and as the owner, and looks for errors and local words.
    unshare -Urn sh -c 'ip link set lo up; python3 tools/crawl.py PROGRAM editions/general.toml'"""
import html
import http.client
import re
import subprocess
import sys
import tempfile
import threading
import tomllib
import urllib.parse
from pathlib import Path

program, edition = sys.argv[1:]
# Without a list of local words ("-"), only what no hub of somebody else may say is looked for.
never = tomllib.loads(Path(edition).read_text(encoding="utf8"))["never"] if edition != "-" else {"words": [], "in_the_program": []}
words = [w for w in never["words"] if w not in never["in_the_program"]] + ["Forgot the password", "computer that made"]
local = re.compile("|".join(r"(?<![A-Za-z0-9])" + re.escape(w) + r"(?![A-Za-z0-9])" for w in words), re.I)
bad, seen_ports = [], {}


def ask(port, path, form=None, cookie=""):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=20)
    headers = {"Host": f"localhost:{port}", "Origin": f"http://localhost:{port}", "Cookie": cookie}
    if form:
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    c.request("POST" if form else "GET", path, urllib.parse.urlencode(form) if form else None, headers)
    r = c.getresponse()
    return r.status, r.getheader("content-type") or "", r.getheader("set-cookie") or "", r.getheader("location"), r.read()


def crawl(who, port, start, cookie=""):
    todo, seen = list(start), set(start)
    while todo:
        path = todo.pop()
        code, kind, _, to, body = ask(port, path, cookie=cookie)
        if code >= 400:
            bad.append(f"{who} {path}: {code}")
        text = body.decode("utf8", "replace") if kind.startswith(("text/", "application/json", "application/manifest")) else ""
        for m in list(local.finditer(html.unescape(text)))[:2]:
            t = html.unescape(text)
            bad.append(f"{who} {path}: …{' '.join(t[max(0, m.start() - 40):m.end() + 30].split())}…")
        links = re.findall(r'(?:href|src)="([^"]+)"', text) + ([to] if to else [])
        for link in links:
            url = urllib.parse.urljoin(f"http://localhost:{port}{path}", html.unescape(link)).split("#")[0]
            at = urllib.parse.urlsplit(url)
            next_ = at.path + (f"?{at.query}" if at.query else "")
            if at.netloc == f"localhost:{port}" and next_ not in seen and "signout" not in next_ and len(seen) < 3000:
                seen.add(next_)
                todo.append(next_)
    print(f"{who}: {len(seen)} addresses")


with tempfile.TemporaryDirectory() as at:
    for name in "dts":
        (Path(at) / name).mkdir()
    hub = subprocess.Popen([program, "preview", "--documents", f"{at}/d", "--text", f"{at}/t", "--state", f"{at}/s"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    try:
        said = ""
        for line in hub.stdout:
            said += line
            if line.startswith("Password:"):
                password = line.split()[1]
                break
        threading.Thread(target=hub.stdout.read, daemon=True).start()
        ports = [int(p) for p in re.findall(r"localhost:(\d+)", said)]
        print("ports", ports)
        cookie = ask(8443, "/signin", {"password": password})[2].split(";")[0]
        guests = [p for p in dict.fromkeys(ports) if p != 8443] or [8090]
        crawl("guest", guests[0], ["/", "/en/", "/es/"])
        crawl("owner", 8443, ["/"], cookie)
    finally:
        hub.kill()
print("\n".join(bad[:60]) or "Nothing local and no error.")
raise SystemExit(bool(bad))
