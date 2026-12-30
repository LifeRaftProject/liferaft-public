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


def _editions(data):
    root = _parse(data)
    ids, seen = set(), set()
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
        href, length = links[0].get("href", ""), links[0].get("length")
        match = EDITION.fullmatch(href)
        if not match or len(href) > 300 or len(match[1].encode("utf-8")) > 200:
            raise ValueError("edition URL")
        if length is not None and (
                not re.fullmatch(r"[1-9][0-9]{0,15}", length) or int(length) > 2**53 - 1):
            raise ValueError("edition size")
        if href in seen:
            raise ValueError("duplicate edition")
        seen.add(href)
        yield entry, title, links, match[1]


def kiwix_rows(data, sidecars):
    if type(sidecars) is not dict or len(sidecars) > 64:
        raise ValueError("sidecars")
    rows = []
    for _, title, links, filename in _editions(data):
        if "length" not in links[0]:
            raise ValueError("edition size")
        key = links[0]["href"] + ".sha256"
        raw = sidecars.get(key)
        if not isinstance(raw, bytes) or len(raw) > 308:
            raise ValueError("edition sidecar")
        checksum = raw.decode("ascii")
        if not re.fullmatch(r"[0-9a-f]{64}  " + re.escape(filename) + r"(?:\r?\n)?", checksum):
            raise ValueError("edition checksum")
        rows.append(dict(provider="kiwix", subject="Kiwix", title=title, links=links, checksum=checksum))
    if len(rows) != len(sidecars):
        raise ValueError("preview batch")
    preview_bytes(rows)
    return rows


def _label(text, limit):
    if len(text) > limit or any(unicodedata.category(c).startswith("C") or c in "\u2028\u2029" for c in text):
        raise ValueError("invalid catalog label")
    return unicodedata.normalize("NFC", text.strip())


def search_page(data, *, language=None, topic=None, max_mib=None, since=None):
    """Metadata only. A missing size or language cannot satisfy its filter."""
    code = r"[A-Za-z]{2,3}"
    if language is not None and not re.fullmatch(code, language):
        raise ValueError("expected a two or three letter language code")
    if topic is not None and not (topic := _label(topic, 120)):
        raise ValueError("empty topic")
    if max_mib is not None and not 1 <= max_mib <= 2**32:
        raise ValueError("invalid MiB limit")
    if since is not None and not re.fullmatch(r"[0-9]{4}-(?:0[1-9]|1[0-2])", since):
        raise ValueError("expected edition month YYYY-MM")
    results = []
    for entry, title, links, filename in _editions(data):
        category = _label(entry.findtext("category", ""), 120)
        raw = _label(entry.findtext("language", ""), 120)
        languages = [s.strip().lower() for s in raw.split(",")] if raw else []
        if any(not re.fullmatch(code, s) for s in languages):
            raise ValueError("invalid language list")
        size = int(links[0]["length"]) if "length" in links[0] else None
        month = filename.rsplit("_", 1)[1][:7]
        if language and language.lower() not in languages:
            continue
        if topic and topic.casefold() not in unicodedata.normalize("NFC", title + " " + category).casefold():
            continue
        if max_mib and (size is None or size > max_mib * 1024**2):
            continue
        if since and month < since:
            continue
        edition = links[0]["href"].split("/zim/", 1)[1]
        results.append((title, category, languages, month, size, edition))
    return results


def main():
    import argparse
    import sys

    parser = argparse.ArgumentParser(description="Filter one saved Kiwix OPDS page on stdin (256 KiB, 64 entries).")
    parser.add_argument("--topic", help="text in the title or category")
    parser.add_argument("--language", help="exact listed language code")
    parser.add_argument("--max-mib", type=int, help="maximum declared MiB (excludes unknown sizes)")
    parser.add_argument("--since", help="filename edition month YYYY-MM or later")
    try:
        args = parser.parse_args()
        rows = search_page(sys.stdin.buffer.read(256 * 1024 + 1), **vars(args))
    except (ValueError, RuntimeError) as error:
        parser.error(str(error) if not isinstance(error, UnicodeError) else "invalid encoding")
    print(f"{len(rows)} matches on this page. Catalog only. Availability, rights and file contents unverified.")
    for title, category, langs, month, size, edition in rows:
        print(f"{title} | {category or 'category unknown'} | {', '.join(langs) or 'language unknown'}")
        print(f"  {month} | {f'{size:,} bytes declared' if size else 'size unknown'} | {edition}")


if __name__ == "__main__":
    main()
