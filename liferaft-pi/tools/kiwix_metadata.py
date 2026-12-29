"""Offline preparation only. Convert supplied Kiwix OPDS bytes to Depot preview rows.

The caller supplies a UTF-8 page from https://opds.library.kiwix.org/catalog/v2/entries
and a mapping of exact edition URL + ".sha256" to sidecar bytes. Neither input
authenticates a source, verifies archive contents or authorizes distribution.
"""
import json
import re
import unicodedata
from xml.etree.ElementTree import TreeBuilder
from xml.parsers import expat

ATOM = "http://www.w3.org/2005/Atom "
ISSUED = "http://purl.org/dc/terms/ issued"
REL = "http://opds-spec.org/acquisition/open-access"
ZIM = "application/x-zim"
EDITION = re.compile(r"https://lb\.download\.kiwix\.org/zim/[A-Za-z0-9_-]+/"
                     r"([A-Za-z0-9][A-Za-z0-9._-]*_[0-9]{4}-(?:0[1-9]|1[0-2])[a-z]?\.zim)")
CHILDREN = {
    None: {"feed"},
    "feed": {"id", "title", "updated", "link", "totalResults", "startIndex", "itemsPerPage", "entry"},
    "entry": {"id", "title", "updated", "summary", "language", "name", "flavour", "category",
              "tags", "articleCount", "mediaCount", "link", "author", "publisher", "issued"},
    "author": {"name"}, "publisher": {"name"},
}


def _reject(*_):
    raise ValueError("unsupported OPDS structure")


def _parse(data):
    if not isinstance(data, bytes) or len(data) > 256 * 1024:
        raise ValueError("feed size")
    if expat.version_info < (2, 6, 0):
        raise RuntimeError("requires Expat 2.6 or later")
    if b"\x00" in data:
        raise ValueError("feed encoding")

    def declaration(version, encoding, _):
        if version != "1.0" or (encoding and encoding.lower() != "utf-8"):
            _reject()

    parser = expat.ParserCreate("UTF-8", " ")
    parser.SetParamEntityParsing(expat.XML_PARAM_ENTITY_PARSING_NEVER)
    parser.XmlDeclHandler = declaration
    parser.StartDoctypeDeclHandler = parser.EntityDeclHandler = _reject
    parser.ExternalEntityRefHandler = parser.ProcessingInstructionHandler = _reject
    parser.SkippedEntityHandler = parser.StartCdataSectionHandler = _reject
    tree = TreeBuilder()
    stack = []
    count = 0

    def start(tag, attrs):
        nonlocal count
        count += 1
        if count > 3072 or len(stack) >= 4 or len(tag) > 160:
            _reject()
        if tag == ISSUED:
            name = "issued"
        elif tag.startswith(ATOM) and tag != ATOM + "issued":
            name = tag[len(ATOM):]
        else:
            _reject()
        parent = stack[-1].tag if stack else None
        if name not in CHILDREN.get(parent, ()):
            _reject()
        if name == "link":
            if attrs.keys() - {"href", "rel", "type", "length"} or any(len(v) > 512 for v in attrs.values()):
                _reject()
        elif attrs:
            _reject()
        if stack:
            siblings = stack[-1].findall(name)
            limit = 64 if name == "entry" else 16 if name == "link" else 1
            if len(siblings) >= limit:
                _reject()
        stack.append(tree.start(name, attrs))

    def end(_):
        node = stack.pop()
        tree.end(node.tag)

    parser.StartElementHandler = start
    parser.EndElementHandler = end
    parser.CharacterDataHandler = tree.data
    try:
        parser.Parse(data.decode("utf-8"), True)
    except expat.ExpatError as exc:
        raise ValueError("invalid OPDS XML") from exc
    root = tree.close()
    for node in root.iter():
        text = node.text or ""
        if len(text) > 4096 or (node.tail or "").strip():
            _reject()
        if (node.tag in CHILDREN or node.tag == "link") and text.strip():
            _reject()
    return root


def preview_bytes(rows):
    """Send these bytes directly to preview-sources.js without re-encoding."""
    if not isinstance(rows, list) or len(rows) > 64:
        raise ValueError("preview batch")
    payload = json.dumps(rows, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if len(payload) > 65536:
        raise ValueError("preview batch")
    return payload


def kiwix_rows(data, sidecars):
    if type(sidecars) is not dict or len(sidecars) > 64:
        raise ValueError("sidecars")
    root = _parse(data)
    ids, used, rows = set(), set(), []
    for entry in root.findall("entry"):
        uid = entry.findtext("id", "")
        title = entry.findtext("title", "")
        if not re.fullmatch(r"urn:uuid:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", uid) or uid in ids:
            raise ValueError("entry id")
        ids.add(uid)
        if not title.strip() or len(title.encode("utf-16-le")) > 240 or any(
                unicodedata.category(c).startswith("C") or c in "\u2028\u2029" for c in title):
            raise ValueError("entry title")
        links = [n.attrib for n in entry.findall("link") if n.get("rel") == REL or n.get("type") == ZIM]
        if len(links) != 1 or links[0].get("rel") != REL or links[0].get("type") != ZIM:
            raise ValueError("acquisition link")
        href, length = links[0].get("href", ""), links[0].get("length", "")
        match = EDITION.fullmatch(href)
        if not match or len(href) > 300 or len(match[1].encode("utf-8")) > 200:
            raise ValueError("edition URL")
        if not re.fullmatch(r"[1-9][0-9]{0,15}", length) or int(length) > 2**53 - 1:
            raise ValueError("edition size")
        key = href + ".sha256"
        raw = sidecars.get(key)
        if key in used or not isinstance(raw, bytes) or len(raw) > 308:
            raise ValueError("edition sidecar")
        used.add(key)
        checksum = raw.decode("ascii")
        if not re.fullmatch(r"[0-9a-f]{64}  " + re.escape(match[1]) + r"(?:\r?\n)?", checksum):
            raise ValueError("edition checksum")
        rows.append(dict(provider="kiwix", subject="Kiwix", title=title, links=links, checksum=checksum))
    if len(used) != len(sidecars):
        raise ValueError("preview batch")
    preview_bytes(rows)
    return rows
