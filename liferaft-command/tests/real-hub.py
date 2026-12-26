"""The Raspberry Pi project's own hub program in its preview mode, in a network of its own (see real-hub.test.mjs).
Lines of JSON come and go: the test asks for pages of the dashboard, and what the hub sends to Command goes to the test."""
import base64, http.client, http.server, json, subprocess, sys, tempfile, threading, urllib.parse
from pathlib import Path

lock, waiting = threading.Lock(), {}


def say(**what):
    with lock:
        print(json.dumps(what), flush=True)


class Relay(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        body = self.rfile.read(int(self.headers["content-length"]))
        number, box = len(waiting), {"ready": threading.Event()}
        waiting[number] = box
        headers = {k: v for k, v in self.headers.items() if k.lower().startswith("x-")}
        say(relay=number, path=self.path, headers=headers, body=base64.b64encode(body).decode())
        box["ready"].wait(20)
        answer = box["answer"]
        self.send_response(answer["status"])
        if answer["signature"]:
            self.send_header("X-Life-Raft-Signature", answer["signature"])
        self.end_headers()
        self.wfile.write(base64.b64decode(answer["body"]))

    def log_message(self, *_):
        pass


def dashboard(path, form, cookie):
    c = http.client.HTTPConnection("127.0.0.1", 8443, timeout=20)
    headers = {"Host": "localhost:8443", "Origin": "http://localhost:8443", "Cookie": cookie}
    if form:
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    c.request("POST" if form else "GET", path, urllib.parse.urlencode(form) if form else None, headers)
    r = c.getresponse()
    return {"status": r.status, "to": r.getheader("location"), "cookie": (r.getheader("set-cookie") or "").split(";")[0], "text": r.read().decode()}


with tempfile.TemporaryDirectory() as at:
    for name in "dts":
        (Path(at) / name).mkdir()
    server = http.server.ThreadingHTTPServer(("10.9.9.9", 4318), Relay)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    hub = subprocess.Popen([sys.argv[1], "preview", "--documents", f"{at}/d", "--text", f"{at}/t", "--state", f"{at}/s"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    try:
        for line in hub.stdout:
            if line.startswith("Password:"):
                say(password=line.split()[1])
                break
        threading.Thread(target=hub.stdout.read, daemon=True).start()
        for line in sys.stdin:
            ask = json.loads(line)
            if "relay" in ask:
                waiting[ask["relay"]]["answer"] = ask
                waiting[ask["relay"]]["ready"].set()
            else:
                threading.Thread(target=lambda a=ask: say(id=a["id"], **dashboard(a["path"], a.get("form"), a["cookie"])), daemon=True).start()
    finally:
        hub.kill()
