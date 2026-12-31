"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {listPacks, findPack, creditsFor} = require("./pack-credits.cjs");

test("listing edits cannot change the catalog or promote a candidate", () => {
  const list = listPacks();
  assert.equal(list.length, 7);
  assert.equal(new Set(list.map(p => p.id)).size, 7);
  for (const p of list) {
    assert.equal(findPack(p.id), p);
    assert.equal(p.exactBytes, null);
    assert.equal(p.localStatus, "not-verified");
    assert.equal(p.rightsStatus, "review-required");
    assert.throws(() => { p.localStatus = "ready"; }, TypeError);
    const c = creditsFor(p.id);
    assert.ok(Object.isFrozen(c));
    assert.equal(c.title, p.title);
    assert.equal(c.source, p.source);
    assert.equal(c.licenseSource, p.licenseSource);
    assert.equal(c.license, p.license);
    assert.match(c.notice, /Retain original author, image and license notices/);
    assert.match(c.notice, /copying and sharing rights for the exact edition/);
  }
  list.length = 0;
  assert.equal(listPacks().length, 7);
});

test("the rounded archive listing credits authors separately from packaging", () => {
  const p = findPack("ifixit-en-2026-12");
  assert.deepEqual([p.edition, p.format, p.reader], ["2026-12", "zim", "Kiwix"]);
  assert.match(p.listedSize, /^4\.0G .*rounded/);
  assert.equal(creditsFor(p.id).credit, "iFixit and its contributors · Offline archive: Kiwix");
});

test("OpenStax titles do not establish file edition, size or license", () => {
  const books = listPacks().filter(p => p.id.startsWith("openstax-"));
  assert.equal(books.length, 6);
  for (const p of books) {
    assert.deepEqual([p.format, p.reader, p.edition, p.listedSize], ["pdf", "PDF reader", null, null]);
    const c = creditsFor(p.id);
    assert.equal(c.credit, "OpenStax and its credited contributors");
    assert.match(c.license, /Verify exact edition.*general publisher terms CC BY-NC-SA/);
    assert.equal(c.source, "https://openstax.org/details/books/" + p.id.slice(9));
  }
});

test("unrecognized identifiers never return another edition or credit", () => {
  for (const id of [null, undefined, {}, ["openstax-physics"], "", "ifixit-en-2026-11", "openstax-physics "]) {
    assert.equal(findPack(id), null);
    assert.equal(creditsFor(id), null);
  }
});
