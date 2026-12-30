"""Offline acceptance fixture for a narrow CAP 1.2 XML subset. No runtime imports."""
import hashlib
import re
import unittest
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

NS = "{urn:oasis:names:tc:emergency:cap:1.2}"
SENDER = "issuer.example.invalid"
ZONE = "XXZ901"
BASE = datetime(2026, 2, 1, tzinfo=timezone.utc)
AGE = timedelta(minutes=10)  # conservative fixture policy, not an NWS guarantee


def require(ok):
    if not ok:
        raise ValueError("hold for review")


def stamp(s):
    require(re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[+-][0-9]{2}:[0-9]{2}", s))
    require(int(s[-2:]) < 60 and (int(s[-5:-3]) < 14 or s[-5:] == "14:00"))
    require(not s.endswith("+00:00"))
    return datetime.fromisoformat(s)


def one(parent, name):
    children = parent.findall(NS + name)
    require(len(children) == 1)
    return children[0]


def field(parent, name):
    node = one(parent, name)
    require(not len(node) and node.text and node.text == node.text.strip())
    return node.text


def validate_shape(parent, allowed):
    require(not (parent.text or "").strip())
    for child in parent:
        require(child.tag in {NS + name for name in allowed})
        require(not (child.tail or "").strip())


def identifier(value):
    require(re.fullmatch(r"[A-Za-z0-9_.:-]{1,128}", value))
    return value


@dataclass(frozen=True)
class Message:
    uid: str
    sent: datetime
    effective: datetime
    expires: datetime
    kind: str
    references: tuple
    received: datetime
    digest: bytes


def parse(raw, received, authenticated):
    # Exact host attestation is separate from self-declared CAP fields.
    require(type(raw) is bytes and 0 < len(raw) <= 32768)
    digest = hashlib.sha256(raw).digest()
    require(authenticated(SENDER, ZONE, received, digest) is True)
    text = raw.decode("utf-8")
    text = text.removeprefix('<?xml version="1.0" encoding="UTF-8"?>')
    require("<!" not in text and "<?" not in text and "\x00" not in text and text.count("<") <= 160)
    try:
        root = ET.fromstring(text)
    except ET.ParseError:
        raise ValueError("invalid XML") from None
    require(root.tag == NS + "alert")
    for node in root.iter():
        require(not node.attrib and len(node.text or "") <= 4096)
    validate_shape(root, ["identifier", "sender", "sent", "status", "msgType", "scope", "references", "info"])
    require(field(root, "sender") == SENDER and field(root, "status") == "Actual")
    require(field(root, "scope") == "Public")
    uid = identifier(field(root, "identifier"))
    kind = field(root, "msgType")
    require(kind in ("Alert", "Update", "Cancel"))
    sent = stamp(field(root, "sent"))
    require(sent <= received)
    refs = []
    if kind == "Alert":
        require(root.find(NS + "references") is None)
    else:
        tokens = field(root, "references").split()
        require(1 <= len(tokens) <= 16)
        for token in tokens:
            parts = token.split(",")
            require(len(parts) == 3 and parts[0] == SENDER)
            refs.append((identifier(parts[1]), stamp(parts[2])))
        require(len(set(refs)) == len(refs))
    info = one(root, "info")
    validate_shape(info, ["category", "event", "urgency", "severity", "certainty",
                          "effective", "expires", "area"])
    for name in ("category", "event", "urgency", "severity", "certainty"):
        field(info, name)
    effective = stamp(field(info, "effective")) if info.find(NS + "effective") is not None else sent
    expires = stamp(field(info, "expires"))
    require(effective <= received and expires > max(effective, sent))
    area = one(info, "area")
    validate_shape(area, ["areaDesc", "geocode"])
    field(area, "areaDesc")
    code = one(area, "geocode")
    validate_shape(code, ["valueName", "value"])
    require(field(code, "valueName") == "UGC" and field(code, "value") == ZONE)
    return Message(uid, sent, effective, expires, kind, tuple(refs), received, digest)


class History:
    """One fictional sender and exact UGC. Retain original receipt times on replay."""
    def __init__(self, authenticated):
        self.authenticated = authenticated
        self.messages = {}
        self.series = {}
        self.head = {}
        self.last = BASE
        self.failed = False

    def accept(self, raw, received):
        unresolved = self.failed
        self.failed = True
        require(self.last <= received)
        self.last = received
        msg = parse(raw, received, self.authenticated)
        if msg.uid in self.messages:
            require(self.messages[msg.uid].digest == msg.digest)
            self.failed = unresolved
            return self.series[msg.uid]
        require(len(self.messages) < 64)
        logical = msg.uid
        if msg.references:
            roots = set()
            for uid, sent in msg.references:
                require(uid in self.messages and self.messages[uid].sent == sent)
                roots.add(self.series[uid])
            require(len(roots) == 1)
            logical = roots.pop()
            prior = self.head[logical]
            require(prior.kind != "Cancel" and prior.sent < msg.sent)
            require((prior.uid, prior.sent) in msg.references)
        self.messages[msg.uid] = self.head[logical] = msg
        self.series[msg.uid] = logical
        self.failed = unresolved  # recovery needs independent reconciliation
        return logical

    def view(self, logical, now, online):
        require(now >= self.last)
        self.last = now
        msg = self.head.get(logical)
        if msg is None:
            return ("unknown", "no-record", False)
        reported = "cancelled" if msg.kind == "Cancel" else "expired" if now >= msg.expires else "active"
        stale = now - msg.sent >= AGE or now - msg.received >= AGE
        reason = "offline" if online is not True else "unresolved" if self.failed else "stale" if stale else "recent"
        # A stale previous active report cannot assert current conditions.
        return ("unknown" if reported == "active" and reason != "recent" else reported, reason, False)


def at(minutes):
    return BASE + timedelta(minutes=minutes)


def ts(minutes):
    return at(minutes).isoformat().replace("+00:00", "-00:00")


def packet(uid="a", sent=0, kind="Alert", refs=(), expires=30):
    references = " ".join(f"{SENDER},{old},{ts(time)}" for old, time in refs)
    link = f"<references>{references}</references>" if refs else ""
    return (f'<alert xmlns="{NS[1:-1]}"><identifier>{uid}</identifier><sender>{SENDER}</sender>'
            f'<sent>{ts(sent)}</sent><status>Actual</status><msgType>{kind}</msgType><scope>Public</scope>'
            f'{link}<info><category>Met</category><event>Fictional fixture</event><urgency>Unknown</urgency>'
            f'<severity>Unknown</severity><certainty>Unknown</certainty><expires>{ts(expires)}</expires>'
            f'<area><areaDesc>Example only</areaDesc><geocode><valueName>UGC</valueName>'
            f'<value>{ZONE}</value></geocode></area></info></alert>').encode()


class Acceptance(unittest.TestCase):
    def setUp(self):
        # Fictional authenticated host channel. No issuer keys or live sources.
        self.receipts = set()
        self.h = History(lambda *args: args in self.receipts)

    def deliver(self, raw, minute):
        self.receipts.add((SENDER, ZONE, at(minute), hashlib.sha256(raw).digest()))
        return self.h.accept(raw, at(minute))

    def test_update_and_cancel_keep_original_logical_identity(self):
        self.assertEqual(self.deliver(packet(), 1), "a")
        self.assertEqual(self.deliver(packet("b", 2, "Update", [("a", 0)]), 3), "a")
        self.assertEqual(self.h.head["a"].sent, at(2))
        self.assertEqual(self.h.head["a"].received, at(3))
        self.assertEqual(self.h.view("a", at(3), True), ("active", "recent", False))
        self.assertEqual(self.deliver(packet("c", 4, "Cancel", [("a", 0), ("b", 2)]), 5), "a")
        self.assertEqual(self.h.view("a", at(5), True), ("cancelled", "recent", False))
        with self.assertRaises(ValueError):
            self.deliver(packet("d", 6, "Update", [("c", 4)]), 6)
        self.assertEqual(self.h.view("a", at(45), False), ("cancelled", "offline", False))

    def test_cached_duplicate_and_late_delivery_do_not_reset_source_age(self):
        self.deliver(packet(), 1)
        self.deliver(packet(), 10)
        self.assertEqual(self.h.head["a"].received, at(1))
        self.assertEqual(self.h.view("a", at(10), True)[0], "unknown")
        self.deliver(packet("other"), 11)
        self.assertEqual(self.h.view("other", at(11), True), ("unknown", "stale", False))
        self.assertEqual(self.h.view("a", at(30), True), ("expired", "stale", False))
        with self.assertRaises(ValueError):
            self.h.view("a", at(2), True)

    def test_offline_empty_and_expiry_are_not_clearance(self):
        self.assertEqual(self.h.view("a", at(0), True), ("unknown", "no-record", False))
        self.deliver(packet(expires=5), 0)
        self.assertEqual(self.h.view("a", at(1), False), ("unknown", "offline", False))
        self.assertEqual(self.h.view("a", at(5), True), ("expired", "recent", False))

    def test_unauthenticated_bytes_time_or_authority_do_not_replace_history(self):
        self.deliver(packet(), 0)
        with self.assertRaises(ValueError):
            self.h.accept(packet(), at(1))
        with self.assertRaises(ValueError):
            self.h.accept(packet("b", 1, "Cancel", [("a", 0)]), at(1))
        for old, new in [(ZONE.encode(), b"XXC901"), (SENDER.encode(), b"other.invalid"),
                         (b"Actual", b"Test"), (b"Public", b"Private")]:
            with self.assertRaises(ValueError):
                self.deliver(packet("new").replace(old, new), 2)
        self.assertEqual(self.h.view("a", at(2), True), ("unknown", "unresolved", False))

    def test_conflicting_id_missing_reference_branch_and_cross_series_are_held(self):
        self.deliver(packet(), 0)
        self.deliver(packet("other"), 0)
        self.deliver(packet("b", 1, "Update", [("a", 0)]), 1)
        for raw in [packet("a", 2), packet("x", 2, "Update"), packet("x", 2, "Cancel", [("missing", 0)]),
                    packet("x", 2, "Cancel", [("b", 0)]), packet("x", 2, "Update", [("a", 0)]),
                    packet("x", 2, "Cancel", [("b", 1), ("other", 0)])]:
            with self.assertRaises(ValueError):
                self.deliver(raw, 2)
        self.assertEqual(self.h.head["a"].uid, "b")

    def test_unrelated_message_does_not_reconcile_unknown_update(self):
        self.deliver(packet(), 0)
        with self.assertRaises(ValueError):
            self.deliver(packet("b", 1, "Update", [("missing", 0)]), 1)
        self.deliver(packet("different", 2), 2)
        self.assertEqual(self.h.view("a", at(2), True), ("unknown", "unresolved", False))

    def test_duplicate_does_not_invent_a_failure_or_change_time(self):
        self.deliver(packet(), 0)
        self.deliver(packet(), 1)
        self.assertEqual(self.h.view("a", at(1), True), ("active", "recent", False))
        self.assertEqual(self.h.head["a"].received, at(0))

    def test_bounds_and_strict_times(self):
        raw = packet()
        for bad in [b"x" * 32769, raw * 2, b"<!DOCTYPE alert>" + raw, raw.replace(b"-00:00", b"Z"),
                    raw.replace(b"02-01", b"02-30"), raw.replace(b"<info>", b"<info><expires/>"),
                    raw.replace(b"<sent>", b"<sent/><sent>"), packet(sent=1), packet(expires=0),
                    raw.replace(b"<expires>", b"<effective>bad</effective><expires>")]:
            with self.assertRaises(ValueError):
                self.deliver(bad, 0)
        for i in range(64):
            self.deliver(packet(str(i)), 0)
        with self.assertRaises(ValueError):
            self.deliver(packet("overflow"), 0)


if __name__ == "__main__":
    unittest.main()
