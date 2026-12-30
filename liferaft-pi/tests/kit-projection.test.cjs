"use strict";
// Test-only translation of fictional Plan and Link values. No catalog or path access.
// A native caller must first validate plans and supply freshly checked map identities.
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {parse, change, fresh, budget} = require("../web/static/kit.js");

function project(plans, checkedMaps, storage) {
  assert.ok(plans.length <= 24 && checkedMaps.length <= 24);
  const resources = [], refs = new Map();
  const areas = plans.map(({name, radius, unit, link}) => {
    const area = {name, radius, unit, resource:null};
    if (!link) return area;
    const matches = checkedMaps.filter(m => m.file === link.file && m.bytes === link.bytes &&
      m.digest === link.digest && Number.isSafeInteger(m.bytes) && m.bytes > 0 &&
      m.bytes <= 512 * 1024 * 1024 && /^[a-f0-9]{64}$/.test(m.digest));
    if (matches.length !== 1) return area;
    // The same checked row can serve several areas. Never deduplicate by location.
    const row = matches[0];
    if (!refs.has(row)) {
      const id = "map_" + resources.length;
      refs.set(row, id);
      resources.push({id, title: "Local map " + (resources.length + 1), provider:"pmtiles",
        goal:"maps", local:0, network:0, work:null, retention:null});
    }
    area.resource = refs.get(row);
    return area;
  });
  const {capacity, free, reserve, other} = storage;
  return parse(JSON.stringify({version:1, storage:{capacity,free,reserve,other}, resources, areas}));
}
const map = {file:"fixture.pmtiles", bytes:400, digest:"a".repeat(64)};
const plan = {name:"Fictional ridge", lat:0, lon:0, radius:10, unit:"mi", link:map};
const storage = {capacity:1200, free:600, reserve:100, other:10};
test("project only plan labels and opaque references, leave index costs unresolved", () => {
  const s = project([plan,{...plan,name:"Fictional bay"}],[map],storage);
  assert.equal(s.resources.length, 1);
  assert.equal(s.areas[0].resource, s.areas[1].resource);
  assert.doesNotMatch(JSON.stringify(s), /"lat"|"lon"|fixture\.pmtiles|digest|a{64}/);
  const d = change(s,change(s,fresh(),"areas",0,true),"areas",1,true);
  assert.equal(budget(s,d).unknown,1);
  assert.equal(budget(s,d).complete,false);
});
test("missing, ambiguous or changed link yields no association", () => {
  for (const rows of [[],[map,map],[{...map,bytes:100}],[{...map,digest:"b".repeat(64)}],[{...map,file:"other.pmtiles"}]]) {
    const s = project([plan],rows,storage);
    assert.equal(s.areas[0].resource,null);
    assert.equal(s.resources.length,0);
  }
  assert.throws(() => project(Array(25).fill(plan),[map],storage));
});
