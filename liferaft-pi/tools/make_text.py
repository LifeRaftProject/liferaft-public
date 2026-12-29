"""Makes the plain-text copies that search and the page reader use.

    python tools/make_text.py DOCUMENTS OUTPUT [NAME ...] [-v]

Reads every PDF and saved web page in DOCUMENTS and writes OUTPUT/<name>.txt:
one paragraph on each line, "• " before list items, "# " before headings and a
form feed after each page. The documents are only read. This runs on the
computer that prepares the library, so the Pi needs no extra program.

A sentence that jumps between two columns could change what a safety
instruction says. So every page is read in two independent ways. Where they
disagree about which words stand next to each other, the page is marked
"search only" and readers are sent to the original page instead.

Some PDFs draw the right letters but store the wrong ones. Text in an alphabet
that the document's language doesn't use is therefore left out.
"""
import collections, concurrent.futures, html.parser, os, pathlib, re, subprocess, sys, unicodedata

SEARCH_ONLY = "\x01"
RIGHT_TO_LEFT = {"ar", "fa", "ur"}
# Some of these are letters by name, but their font draws a bullet or a box.
BULLET = re.compile(r"^(?:[❏❒•▪■□◦●○✓\u0248\u024c\x84\x89\x9c\x9d\uf000-\uf0ff\ufffd]\s*)+|^[-–]\s+")
ENDS = tuple(".!?:;。！？：؟")
ALPHABETS = {"ru": {"CYRILLIC"}, "zh": {"CJK"}, "ko": {"HANGUL", "CJK"}, "am": {"ETHIOPIC"}, "ar": {"ARABIC"}, "fa": {"ARABIC"}, "ur": {"ARABIC"}}
# Joined letters that two of the PDFs don't store at all.
WRONG = set()  # Documents whose text can't be used.
MENDED = {"speci c advice": "specific advice", "Identi car": "Identificar"}


def read(path, mode):
    run = subprocess.run(["pdftotext", "-q", *mode, "-enc", "UTF-8", str(path), "-"], capture_output=True, timeout=20)
    if run.returncode:
        raise ValueError(run.stderr.decode(errors="replace").strip()[:200])
    return run.stdout.decode("utf-8", "replace").split("\f")[:-1]


def merges_columns(line, layout):
    """Whether a line joins words that stand far apart on the page."""
    # The gap after a bullet or a number belongs there.
    words = re.sub(r"^\w{1,3}[.)]\s+", "", BULLET.sub("", line.strip())).split()
    if len(words) < 2:
        return False
    pattern = [re.escape(w) for w in words]
    if re.search(r"[ \t]{1,3}".join(pattern), layout):
        return False
    return re.search(r"[ \t]+".join(pattern), layout) is not None


def wrong_letters(text, name):
    """How many letters are from an alphabet this language doesn't use."""
    known = {"LATIN", "FEMININE", "MASCULINE", "MICRO", "FULLWIDTH", "MODIFIER"} | ALPHABETS.get(name.rsplit("-", 1)[-1], set())
    phonetic = lambda c: "\u0250" <= c <= "\u02af"  # Latin by name, but never in these documents.
    return sum(c.isalpha() and (phonetic(c) or unicodedata.name(c, "?").split()[0] not in known) for c in text)


def tidy(line, name):
    line = re.sub(r"[\u00ad\u200b]", "", re.sub(r"[\x00-\x08\x0b-\x1f]", " ", line)).strip()
    if name.startswith(("guide-", "mini-")):
        line = re.sub(r"^F (?=[A-ZÁÉÍÓÚ])", "• ", line)  # A bullet in the guide's own symbol font.
    if not name.endswith("-fr"):
        line = line.replace("ÿ", "fi")  # How some of these PDFs store the letters "fi".
    line = re.sub(r"\s+", " ", line)
    for wrong, right in MENDED.items():
        line = line.replace(wrong, right)
    return line


def paragraphs(lines):
    """Joins the lines of each paragraph. Words are never moved."""
    longest = max(map(len, lines), default=0)
    out, previous = [], ""
    for line in lines:
        item = BULLET.match(line)
        text = line[item.end():].strip() if item else line
        if not text:
            previous = "."
            continue
        starts = item or not out or re.match(r"\d+[.)]\s", text)
        if not starts and not text[0].islower() and text[0] != "(":
            short = len(previous) < longest * .6
            starts = previous.endswith(ENDS) or short
        if starts:
            out.append(("• " if item else "") + text)
        else:
            out[-1] += ("" if re.search(r"[\u3040-\u9fff]$", out[-1]) else " ") + text
        previous = text
    for i, p in enumerate(out):
        letters = [c for c in p if c.isalpha()]
        capitals = letters and sum(c.isupper() for c in letters) > .8 * len(letters)
        if not p.startswith("• ") and len(p) < 70 and not p.endswith((".", ",", ";")) and capitals and len(letters) > 3:
            out[i] = "# " + p
    return "\n".join(out)


def pdf(path):
    name = path.stem
    plain_pages = read(path, [])
    whole = "".join(plain_pages)
    if wrong_letters(whole, name) > sum(map(str.isalpha, whole)) / 20:
        WRONG.add(path)
        return [""] * len(plain_pages)
    if name.rsplit("-", 1)[-1] in RIGHT_TO_LEFT:
        # This reader turns the letters around, so these are for search only.
        return [SEARCH_ONLY + re.sub(r"\s*\n\s*", "\n", tidy_page(p, name)) for p in plain_pages]
    split = [[t for t in (tidy(x, name) for x in p.splitlines()) if t] for p in read(path, ["-raw"])]
    layouts = [p.replace("ÿ", "fi") for p in read(path, ["-layout"])]
    pages = split
    # The same words at the edge of many pages are headers and footers.
    plain = lambda line: re.sub(r"[\d|]+", "", line).strip()
    edges = lambda lines: {plain(x) for x in lines[:2] + lines[-2:]}
    seen = collections.Counter(p for lines in split for p in edges(lines))
    repeated = {p for p, n in seen.items() if n > max(3, len(pages) / 8)}
    out = []
    for lines, layout in zip(split, layouts):
        lines = [x for i, x in enumerate(lines) if plain(x) not in repeated or 1 < i < len(lines) - 2]
        good = [x for x in lines if wrong_letters(x, name) < 2]
        doubtful = good != lines or any(merges_columns(x, layout) for x in lines)
        lines = good
        out.append((SEARCH_ONLY if doubtful else "") + paragraphs(lines))
    return out


def tidy_page(text, name):
    return "\n".join(tidy(x, name) for x in text.splitlines())


class WebPage(html.parser.HTMLParser):
    SKIP = {"script", "style", "head", "nav", "svg", "noscript", "form", "button"}
    BREAK = {"p": "", "div": "", "li": "• ", "h1": "# ", "h2": "# ", "h3": "# ", "h4": "# ", "tr": "", "br": "", "section": "", "table": "", "ul": "", "ol": ""}

    def __init__(self):
        super().__init__()
        self.out, self.skip = [], 0

    def handle_starttag(self, tag, attrs):
        self.skip += tag in self.SKIP
        if tag in self.BREAK:
            self.out.append("\n" + self.BREAK[tag])

    def handle_endtag(self, tag):
        self.skip -= tag in self.SKIP and self.skip > 0
        if tag in self.BREAK:
            self.out.append("\n")

    def handle_data(self, data):
        if not self.skip:
            self.out.append(re.sub(r"\s+", " ", data))


def web_page(path):
    parser = WebPage()
    parser.feed(path.read_text(encoding="utf-8", errors="replace"))
    lines = (x.strip() for x in "".join(parser.out).splitlines())
    return ["\n".join(x for x in lines if x.strip("•# "))]


def make(path, output):
    pages = pdf(path) if path.suffix == ".pdf" else web_page(path)
    draft = output / f".{path.stem}.tmp"
    draft.write_text("".join(p + "\f" for p in pages), encoding="utf-8", newline="\n")
    draft.replace(output / f"{path.stem}.txt")
    return len(pages), sum(len(p.strip(SEARCH_ONLY)) for p in pages), sum(p.startswith(SEARCH_ONLY) for p in pages)


def unique_stems(files):
    return len({p.stem.casefold() for p in files}) == len(files)


if __name__ == "__main__":
    source, output = map(pathlib.Path, sys.argv[1:3])
    only = [a for a in sys.argv[3:] if not a.startswith("-")]
    files = sorted(p for p in source.iterdir() if p.suffix in (".pdf", ".html") and (not only or p.stem in only))
    if not unique_stems(files):
        raise SystemExit("Document names before the extension must be unique ignoring letter case.")
    output.mkdir(parents=True, exist_ok=True)
    pages = failed = doubtful = 0
    with concurrent.futures.ThreadPoolExecutor(os.cpu_count()) as pool:
        for path, job in [(p, pool.submit(make, p, output)) for p in files]:
            try:
                count, letters, unsure = job.result()
                pages, doubtful = pages + count, doubtful + unsure
                if not letters:
                    why = "stores the wrong letters" if path in WRONG else "has no text, it is a picture"
                    print(f"{path.name} {why}. Only its name can be searched.")
                if "-v" in sys.argv:
                    print(f"{path.stem:22} {count:4} pages, {unsure:4} search only")
            except subprocess.TimeoutExpired:
                # Big maps are drawings with thousands of labels.
                print(f"{path.name} takes too long to read, so only its name can be searched.")
            except Exception as e:
                failed += 1
                print(f"{path.name} could not be read: {e!r}")
    print(f"{len(files) - failed} of {len(files)} documents, {pages} pages, {doubtful} of them for search only.")
    sys.exit(bool(failed))
