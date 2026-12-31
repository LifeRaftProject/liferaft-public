// Offline discovery metadata only. No download, installation or guest sharing.
const PACKS = Object.freeze([
  Object.freeze({
    id: "ifixit-en-2026-12", title: "iFixit Repair Library", subject: "Repair",
    language: "en", edition: "2026-12", format: "zim", reader: "Kiwix",
    listedSize: "4.0G (rounded publisher listing)", exactBytes: null,
    source: "https://lb.download.kiwix.org/zim/ifixit/",
    publisher: "iFixit and its contributors", packaging: "Kiwix",
    license: "CC BY-NC-SA 3.0", licenseSource: "https://about.ifixit.com/Info/Licensing",
    rightsStatus: "review-required", localStatus: "not-verified"
  }),
  ...[
    ["prealgebra-2e", "Prealgebra 2e", "Mathematics"],
    ["algebra-1", "Algebra 1", "Mathematics"],
    ["concepts-biology", "Concepts of Biology", "Science"],
    ["physics", "Physics", "Science"],
    ["world-history-volume-1", "World History, Volume 1", "History"],
    ["world-history-volume-2", "World History, Volume 2", "History"]
  ].map(([id, title, subject]) => Object.freeze({
    id: "openstax-" + id, title, subject, language: "en", edition: null,
    format: "pdf", reader: "PDF reader", listedSize: null, exactBytes: null,
    source: "https://openstax.org/details/books/" + id,
    publisher: "OpenStax and its credited contributors", packaging: null,
    license: "Verify exact edition; general publisher terms CC BY-NC-SA",
    licenseSource: "https://help.openstax.org/s/article/Openstax-textbook-licensing-and-customization",
    rightsStatus: "review-required", localStatus: "not-verified"
  }))
]);

function findPack(id) {
  return typeof id === "string" ? PACKS.find(pack => pack.id === id) || null : null;
}

// Return plain text and separate link values, not HTML or remote fetch instructions.
// These credits are supplementary: retain the source file's original notices and credits.
function creditsFor(id) {
  const pack = findPack(id);
  if (pack === null) return null;
  return Object.freeze({
    title: pack.title,
    credit: [pack.publisher, pack.packaging && "Offline archive: " + pack.packaging]
      .filter(Boolean).join(" · "),
    source: pack.source,
    license: pack.license,
    licenseSource: pack.licenseSource,
    notice: "Retain original author, image and license notices. Review copying and sharing rights for the exact edition."
  });
}

function listPacks() {
  return PACKS.slice();
}

if (typeof module !== "undefined") module.exports = { listPacks, findPack, creditsFor };
