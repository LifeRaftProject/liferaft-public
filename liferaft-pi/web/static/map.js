// Draws the street map. Everything else on the page works without this.

const box = document.getElementById("map"), say = box.dataset, draw = document.getElementById("map-draw"), still = box.querySelector(".still");
const files = new URL("./map/", import.meta.url).href;
const flavor = document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
const spot = (text) => text.split(",").slice(0, 2).map(Number).reverse();
// The owner's units.
const metric = "metric" in say;
const from = spot(say.from);
const hits = [...document.querySelectorAll("li[data-at]")].map((row, i) => ({ row, number: i + 1, at: spot(row.dataset.at), miles: Number(row.dataset.miles), name: row.querySelector("b").textContent }));

// The signs of the places that matter most: letters, or lines on a square of 24.
const signs = {
  hospital: ["#1f5fbf", "H"],
  clinic: ["#1f5fbf", "+"],
  pharmacy: ["#1c7a3e", "Rx"],
  fire: ["#b3261e", new Path2D("M12 2.5c.8 4 6 6.2 6 11.5a6 6 0 0 1-12 0c0-2.2 1.2-4 2.3-5 .1 1.8.8 2.8 1.9 3.1C11 9 10.3 6 12 2.5z")],
  police: ["#1d2b53", new Path2D("M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8l-5.4 2.9 1.1-6.1L3.2 9.4l6.1-.8z")],
  fuel: ["#6b4a00", new Path2D("M5 4h9v16H5zM7 6v4.5h5V6zM15.5 6.5l3 3V16a1 1 0 0 1-2 0v-3h-1.5v-1.5h3V16z")],
};
function sign(name) {
  const [color, shape] = signs[name], canvas = document.createElement("canvas"), pen = canvas.getContext("2d");
  canvas.width = canvas.height = 48;
  pen.scale(2, 2);
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, 24, 24);
  pen.fillStyle = color;
  pen.fillRect(1.5, 1.5, 21, 21);
  pen.fillStyle = "#fff";
  if (typeof shape === "string") {
    pen.font = `bold ${shape.length > 1 ? 13 : 17}px sans-serif`;
    pen.textAlign = "center";
    pen.textBaseline = "middle";
    pen.fillText(shape, 12, 12.7);
  } else {
    pen.translate(2.4, 2.4);
    pen.scale(0.8, 0.8);
    pen.fill(shape, "evenodd");
  }
  return pen.getImageData(0, 0, 48, 48);
}

function pin(kind, text) {
  const element = document.createElement("span");
  element.className = `pin ${kind}`;
  element.textContent = text;
  return element;
}

// The same question, measured from another spot.
function from_here([lon, lat], name) {
  const to = new URL(location.href), written = `${lat.toFixed(5)},${lon.toFixed(5)}`;
  for (const old of ["at", "z", "done", "problem"]) to.searchParams.delete(old);
  to.searchParams.set("from", name ? `${written},${name}` : written);
  to.hash = "map";
  return to.href;
}

// What the picture shows: the size that it was drawn in, its middle, how close
// it is, and how much larger or smaller it is on this screen.
function shown() {
  const picture = still.querySelector("img"), words = new URL(picture.currentSrc || picture.src).searchParams;
  const [wide, high] = words.get("size").split("x").map(Number);
  const size = Math.min(picture.clientWidth / wide, picture.clientHeight / high) || 1;
  return { picture, middle: spot(words.get("at")), zoom: Number(words.get("z")), size };
}

async function start() {
  // Older browsers can't read this file. They still get the rest of this one.
  const gl = await import("./map/maplibre-gl.mjs");
  const style = await (await fetch(`${files}style-${flavor}-${say.lang}.json`)).json();
  style.sprite = files + flavor;
  const [west, south, east, north] = say.bounds.split(",").map(Number);
  style.sources.map = {
    type: "vector",
    tiles: [`${location.origin}${say.tiles}/{z}/{x}/{y}`],
    minzoom: Number(say.least),
    maxzoom: Number(say.most),
    bounds: [west, south, east, north],
    // Beyond the streets of this region, the overview goes on.
    sparse: true,
    attribution: "© OpenStreetMap",
  };
  // It begins with what is on the picture, and takes its place once it is drawn.
  const { middle, zoom, size } = shown();
  draw.hidden = false;
  draw.className = "soon";
  const map = new gl.Map({
    container: draw,
    style,
    center: middle,
    zoom: zoom + Math.log2(size),
    minZoom: 3,
    maxZoom: 19,
    maxBounds: [west - 4, south - 3, east + 4, north + 3],
    dragRotate: false,
    touchPitch: false,
    cooperativeGestures: true,
    attributionControl: { compact: false },
    locale: {
      "CooperativeGesturesHandler.WindowsHelpText": say.wheel,
      "CooperativeGesturesHandler.MacHelpText": say.wheel.replace("Ctrl", "⌘"),
      "CooperativeGesturesHandler.MobileHelpText": say.fingers,
      "NavigationControl.ZoomIn": say.closer,
      "NavigationControl.ZoomOut": say.farther,
      "FullscreenControl.Enter": say.full,
      "FullscreenControl.Exit": say.close,
      "GeolocateControl.FindMyLocation": say.me,
      "Popup.Close": say.close,
      "Map.Title": say.title,
    },
  });
  map.once("load", () => {
    draw.classList.remove("soon");
    still.classList.add("done");
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.setMissingStyleImageResolver((id) => {
    const name = id.replace("sign-", "");
    if (name in signs && !map.hasImage(id)) map.addImage(id, sign(name), { pixelRatio: 2 });
  });
  map.addControl(new gl.FullscreenControl({ pseudo: true }), "top-right");
  map.addControl(new gl.NavigationControl({ showCompass: false }), "top-right");
  map.addControl(new gl.ScaleControl({ unit: metric ? "metric" : "imperial" }), "bottom-left");

  let open;
  const card = (at, name) => {
    const body = document.createElement("div"), title = document.createElement("b"), numbers = document.createElement("span"), link = document.createElement("a");
    title.textContent = name || "";
    numbers.textContent = `${at[1].toFixed(5)}, ${at[0].toFixed(5)}`;
    link.textContent = say.look;
    link.href = from_here(at, name);
    body.append(...(name ? [title] : []), numbers, link);
    open?.remove();
    open = new gl.Popup({ maxWidth: "17rem", offset: 12 }).setLngLat(at).setDOMContent(body).addTo(map);
  };
  new gl.Marker({ element: pin("here", "") }).setLngLat(from).addTo(map);
  // The nearest one on top.
  for (const h of [...hits].reverse()) {
    const element = pin("", h.number);
    new gl.Marker({ element }).setLngLat(h.at).addTo(map);
    element.addEventListener("click", (e) => { e.stopPropagation(); card(h.at, h.name); });
    h.row.querySelector("a").addEventListener("click", (e) => {
      if (e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      box.scrollIntoView({ block: "center" });
      map.easeTo({ center: h.at, zoom: Math.max(map.getZoom(), 15) });
      card(h.at, h.name);
    });
  }
  map.on("click", ({ lngLat, point }) => {
    const around = [[point.x - 8, point.y - 8], [point.x + 8, point.y + 8]];
    const place = map.queryRenderedFeatures(around, { layers: ["urgent", "pois"] }).find((f) => f.properties.name);
    if (place) card(place.geometry.coordinates, place.properties.name);
    else card(lngLat.toArray());
  });
  // Browsers only say where the phone is on an encrypted page.
  if (isSecureContext && navigator.geolocation) {
    const me = new gl.GeolocateControl({ positionOptions: { enableHighAccuracy: true, timeout: 60000 }, fitBoundsOptions: { maxZoom: 16 } });
    me.on("geolocate", ({ coords }) => card([coords.longitude, coords.latitude]));
    map.addControl(me, "top-right");
  }
  const save = document.getElementById("map-save");
  save.hidden = false;
  save.addEventListener("click", () => {
    map.once("render", () => keep(map));
    map.triggerRepaint();
  });
  // The paper gets what is on the screen.
  const paper = document.getElementById("map-paper");
  map.on("moveend", () => {
    const to = new URL(paper.href), { lat, lng } = map.getCenter(), sheet = paper.dataset;
    const zoom = map.getZoom() + Math.log2(Math.min(sheet.wide / box.clientWidth, sheet.high / box.clientHeight));
    to.searchParams.set("at", `${lat.toFixed(5)},${lng.toFixed(5)}`);
    to.searchParams.set("z", (Math.floor(zoom * 10) / 10).toFixed(1));
    paper.href = to;
  });
}

// A picture of what is on the map now, with the numbers, a scale and where it
// comes from. It stays on the phone when the hub is far away.
function keep(map) {
  const of = map.getCanvas(), canvas = document.createElement("canvas"), pen = canvas.getContext("2d");
  const [wide, high] = [of.clientWidth, of.clientHeight], size = of.width / wide;
  [canvas.width, canvas.height] = [of.width, of.height];
  pen.drawImage(of, 0, 0);
  pen.scale(size, size);
  pen.textAlign = "center";
  pen.textBaseline = "middle";
  const dot = (at, radius, color, text) => {
    const { x, y } = map.project(at);
    pen.beginPath();
    pen.arc(x, y, radius, 0, 7);
    pen.fillStyle = color;
    pen.fill();
    pen.lineWidth = 2.5;
    pen.strokeStyle = "#111";
    pen.stroke();
    pen.fillStyle = "#111";
    pen.font = "bold 14px sans-serif";
    pen.fillText(text, x, y + 0.5);
  };
  dot(from, 6, "#fff", "");
  for (const h of [...hits].reverse()) dot(h.at, 13, "#ff6a13", h.number);
  // The longest round number that fits into a third of the picture.
  const left = map.unproject([0, high / 2]), meters = left.distanceTo(map.unproject([100, high / 2])) / 100;
  const [small, large, many, one, round] = metric
    ? ["m", "km", 1000, 1, [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000]]
    : ["ft", "mi", 5280, 0.3048, [100, 200, 500, 1000, 2640, 5280, 10560, 26400, 52800, 105600, 264000, 528000, 1056000, 2640000]];
  const length = round.findLast((n) => n * one / meters <= wide / 3) ?? round[0];
  const text = length < many / 2 ? `${length} ${small}` : `${length / many} ${large}`, bar = length * one / meters;
  const credit = `© OpenStreetMap, ${say.day}`;
  pen.font = "13px sans-serif";
  pen.fillStyle = "#fff";
  pen.fillRect(0, high - 26, wide, 26);
  pen.fillStyle = "#111";
  pen.fillRect(10, high - 9, bar, 3);
  pen.textAlign = "left";
  pen.fillText(text, 10, high - 16);
  pen.textAlign = "right";
  pen.fillText(credit, wide - 10, high - 13);
  canvas.toBlob((blob) => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "life-raft-map.png";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  });
}

// Without the live map, a tap on the picture picks the spot to measure from.
function tap(e) {
  const { picture, middle: [lon, lat], zoom, size } = shown(), at = picture.getBoundingClientRect();
  const around = 512 * 2 ** zoom * size, turn = Math.PI / 180;
  const right = (e.clientX - at.left - at.width / 2) / around, down = (e.clientY - at.top - at.height / 2) / around;
  const north = Math.asinh(Math.tan(lat * turn)) - down * 2 * Math.PI;
  location.href = from_here([lon + right * 360, Math.atan(Math.sinh(north)) / turn]);
}

start().catch((e) => {
  console.error(e);
  draw.hidden = true;
  still.classList.remove("done");
  still.querySelector("picture").addEventListener("click", tap);
});
