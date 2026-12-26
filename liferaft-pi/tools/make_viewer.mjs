// Makes the files that show the street map in a browser.
//
//     node tools/make_viewer.mjs library/map-viewer web/static/map
//
// Takes MapLibre and the map style by Protomaps apart, keeps only what the hub
// needs, and packs it, so that the Raspberry Pi has no work with it. This runs
// on the computer that prepares the program. The results are part of it.

import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

const [from, to] = process.argv.slice(2);
const work = mkdtempSync(join(tmpdir(), "viewer-"));
const licenses = join(to, "..", "..", "licenses");
mkdirSync(to, { recursive: true });

const unpack = (name) => {
  const folder = join(work, name);
  mkdirSync(folder);
  const archive = readFileSync(join(from, "npm", `${name}.tgz`));
  writeFileSync(join(folder, "a.tgz"), archive);
  execFileSync("tar", ["-xzf", "a.tgz"], { cwd: folder });
  return join(folder, "package");
};
let total = 0;
const save = (name, data) => {
  const packed = name.endsWith(".png") ? Buffer.from(data) : gzipSync(data, { level: 9 });
  writeFileSync(join(to, name.endsWith(".png") ? name : `${name}.gz`), packed);
  total += packed.length;
};

const viewer = unpack("maplibre-gl-6.23.1");
for (const file of ["maplibre-gl.mjs", "maplibre-gl-worker.mjs", "maplibre-gl.css"]) {
  save(file, readFileSync(join(viewer, "dist", file), "utf8").replace(/^\/\/# sourceMappingURL=.*$/m, ""));
}
writeFileSync(join(licenses, "maplibre-gl.txt"), readFileSync(join(viewer, "LICENSE.txt"), "utf8"));

const { layers, namedFlavor } = await import(pathToFileURL(join(unpack("protomaps-basemaps-5.7.2"), "dist", "esm", "index.js")));

// Places that matter most when something is wrong. The page draws their signs.
const signs = {
  hospital: ["hospital"],
  clinic: ["clinic", "doctors"],
  pharmacy: ["pharmacy", "chemist"],
  fire: ["fire_station"],
  police: ["police"],
  fuel: ["fuel"],
};
const urgent = Object.values(signs).flat();
// Nobody looks for these in a hurry, and they hide the rest.
const dull = ["bench", "artwork", "beauty", "electronics", "clothes", "books", "attraction"];

// The style is made to be quiet, below other things. Here, people read the map
// itself, in the sun or at night on a dim phone. So roads stand out from the
// ground, larger ones more, and all letters are dark on light or light on dark.
const roads = ({ ground, edge, minor, major, highway, wideEdge, tunnel }) => {
  const kinds = { other: minor, minor, minor_service: minor, minor_a: minor, minor_b: minor, link: major, major, highway };
  const colors = {};
  for (const [kind, color] of Object.entries(kinds)) {
    const casing = kind === "highway" ? wideEdge : edge;
    colors[kind] = color;
    for (const end of ["_casing", "_casing_early", "_casing_late"]) colors[kind + end] = casing;
    if (kind.startsWith("minor_")) continue;
    colors[`bridges_${kind}`] = color;
    colors[`bridges_${kind}_casing`] = casing;
    colors[`tunnel_${kind}`] = tunnel;
    colors[`tunnel_${kind}_casing`] = casing;
  }
  return { ...colors, earth: ground };
};
const letters = (strong, plain, light, halo) => ({
  city_label: strong, roads_label_major: strong, roads_label_minor: plain, address_label: plain, subplace_label: plain,
  state_label: light, country_label: light, city_label_halo: halo, roads_label_major_halo: halo, roads_label_minor_halo: halo,
  address_label_halo: halo, subplace_label_halo: halo, state_label_halo: halo,
});
const own = {
  light: {
    ...roads({ ground: "#efece6", edge: "#bdb7ad", minor: "#ffffff", major: "#ffeccf", highway: "#ffc98f", wideEdge: "#a8794a", tunnel: "#e4ded5" }),
    ...letters("#1b1b1b", "#45403c", "#6b655f", "#ffffff"),
    background: "#dcd8d0", buildings: "#d9d3c9", water: "#a5d3ec", ocean_label: "#22577a", railway: "#77726c", boundaries: "#77726c",
    park_a: "#d6e8cf", park_b: "#bfdfb8", wood_a: "#d3e4cb", wood_b: "#bcd9b2", scrub_a: "#dbe6cf", scrub_b: "#cbdfbd",
    industrial: "#e5e3e1", school: "#f1e6cf", hospital: "#f6dcd9", aerodrome: "#dfe1e8", runway: "#c9ccd6",
  },
  dark: {
    ...roads({ ground: "#17181b", edge: "#0b0c0d", minor: "#484b51", major: "#72695a", highway: "#a8713a", wideEdge: "#0b0c0d", tunnel: "#303237" }),
    ...letters("#f1f2f0", "#c3c5c8", "#9a9da1", "#0b0c0d"),
    background: "#0b0c0d", buildings: "#292b30", water: "#1c4257", ocean_label: "#9cc7de", railway: "#8b8e94", boundaries: "#8b8e94",
    park_a: "#1a2c1e", park_b: "#1d3a25", wood_a: "#1a2c1e", wood_b: "#1b3321", scrub_a: "#1b271c", scrub_b: "#1d2e1f",
    industrial: "#1e2024", school: "#2b2719", hospital: "#33201e", aerodrome: "#20232b", runway: "#3a3e49",
  },
};

// The style can write names in many alphabets at once. Here, one name is enough.
const plain = (node, lang) => {
  if (!Array.isArray(node)) return node;
  if (node[0] === "case" && JSON.stringify(node).includes("pgf:name")) {
    return ["coalesce", ["get", `name:${lang}`], ["get", "name"]];
  }
  return node.map((n) => plain(n, lang));
};

for (const flavor of ["light", "dark"]) {
  for (const lang of ["en", "es"]) {
    const colors = { ...namedFlavor(flavor), ...own[flavor] };
    const all = layers("map", colors, { lang });
    for (const layer of all) {
      if (layer.layout?.["text-field"]) layer.layout["text-field"] = plain(layer.layout["text-field"], lang);
      if (layer.id === "address_label") layer.minzoom = 17;
      if (layer.id === "roads_labels_minor") layer.minzoom = 14;
      if (layer.id === "pois") layer.filter = ["all", ["!", ["in", ["get", "kind"], ["literal", dull]]], layer.filter];
    }
    const urgentLayer = {
      id: "urgent",
      type: "symbol",
      source: "map",
      "source-layer": "pois",
      minzoom: 11,
      filter: ["in", ["get", "kind"], ["literal", urgent]],
      layout: {
        "icon-image": ["match", ["get", "kind"], ...Object.entries(signs).flatMap(([sign, kinds]) => [kinds, `sign-${sign}`]), ""],
        "icon-allow-overlap": ["step", ["zoom"], false, 15, true],
        "symbol-sort-key": ["match", ["get", "kind"], "hospital", 0, ["fire_station", "police"], 1, 2],
        "text-field": ["step", ["zoom"], ["case", ["==", ["get", "kind"], "hospital"], ["coalesce", ["get", "name"], ""], ""], 15, ["coalesce", ["get", "name"], ""]],
        "text-font": ["Noto Sans Medium"],
        "text-size": 12,
        "text-max-width": 8,
        "text-optional": true,
        "text-variable-anchor": ["left", "right", "top"],
        "text-radial-offset": 1.1,
        "text-justify": "auto",
      },
      paint: { "text-color": flavor === "dark" ? "#f1f2f0" : "#111", "text-halo-color": colors.earth, "text-halo-width": 1.5 },
    };
    all.push(urgentLayer);
    const text = JSON.stringify({ version: 8, sources: {}, layers: all });
    if (text.includes("pgf:")) throw new Error("the style has more alphabets than expected");
    save(`style-${flavor}-${lang}.json`, text);
  }
  for (const size of ["", "@2x"]) {
    for (const kind of ["json", "png"]) save(`${flavor}${size}.${kind}`, readFileSync(join(from, "assets", "sprites", "v4", `${flavor}${size}.${kind}`)));
  }
}
rmSync(work, { recursive: true });
console.log(`${(total / 1024).toFixed(0)} KB in ${basename(to)}`);
