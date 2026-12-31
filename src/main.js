// Zona Sur: Marea City — main orchestration.
// Original open-world sandbox: OSM Miami layout (ODbL), all names/art/music/UI original.
// Systems: player/car/boat control, traffic & police AI, wanted, missions+GPS,
// minimap & pause-map, phone, weapon wheel, day/night, procedural audio, bench harness.
import * as THREE from "three";
import RAPIER from "@dimforge/rapier3d-compat";
import "./style.css";
import { buildWorld, lonLatToXZ } from "./world.js";
import { chooseInteriorSites, buildInteriors } from "./interiors.js";
import { CarManager } from "./vehicles.js";
import { PlayerController, Pedestrians } from "./player.js";
import { AudioEngine } from "./audio.js";
import { mulberry32, clamp, lerp, smoothstep, angleLerp } from "./util.js";

const params = new URLSearchParams(location.search);
const BENCH = params.has("bench");
const SHOT = params.has("shot");
// Touch-capable device (or forced with ?touch=1 for testing/emulation)
const IS_TOUCH = params.has("touch") || (typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches) || "ontouchstart" in window;
if (IS_TOUCH) document.body.classList.add("touch");
const errors = [];
window.addEventListener("error", (e) => errors.push(String(e.message || e)));
const _origError = console.error.bind(console);
console.error = (...a) => { errors.push(a.map(String).join(" ").slice(0, 300)); _origError(...a); };

const $ = (id) => document.getElementById(id);
const rnd = mulberry32(20261228);

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: !BENCH, powerPreference: "high-performance" });
renderer.setPixelRatio(BENCH ? 1 : Math.min(devicePixelRatio, IS_TOUCH ? 1.5 : 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = !BENCH;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
$("app").appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87bfe8);
scene.fog = new THREE.Fog(0x9fc8e8, 240, 1750);
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.1, 6000);

const hemi = new THREE.HemisphereLight(0xbfe3ff, 0x8a7a5c, 0.9);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff2d8, 2.6);
sun.castShadow = !BENCH;
sun.shadow.mapSize.set(IS_TOUCH ? 1024 : 2048, IS_TOUCH ? 1024 : 2048);
sun.shadow.camera.left = -90; sun.shadow.camera.right = 90;
sun.shadow.camera.top = 90; sun.shadow.camera.bottom = -90;
sun.shadow.camera.near = 10; sun.shadow.camera.far = 520;
sun.shadow.bias = -0.0006;
scene.add(sun); scene.add(sun.target);

// ---------- state ----------
const state = {
  started: BENCH || SHOT,
  cash: 250, health: 100, wanted: 0,
  weapon: 0, ammoCd: 0,
  currentCar: null, currentBoat: null,
  headlights: true, hoodCam: false,
  clockMin: params.get("t") === "night" ? 1320 : params.get("t") === "dusk" ? 1110 : 600,
  overlay: null, // 'pause' | 'map' | 'phone' | 'wheel'
  objective: null, routePts: null, routeT: 0,
  bustedT: 0, wantedDecayT: 0, speedCopT: 0,
  rob: { shop: null, t: 0, cooldowns: new Map() },
  buyCd: 0, shotsFired: 0,
  dead: false,
};
const keys = new Set();
// Virtual joystick state (analog): x right+, y down+ (screen coords), magnitude <= ~1
const touchAxis = { x: 0, y: 0, active: false };
let camYaw = Math.PI, camPitch = 0.32, camDist = 7;
let camFreeT = 0; // seconds since user dragged (car chase auto-align)
let benchMode = BENCH;
let phys, worldCtx, carsMgr, player, peds, interiors, audio = new AudioEngine();
let testCar, spawnPt;
let lastGoodPlayer = null;
let frameTimes = [], memHistory = [], readyFrames = 0;
let elapsed = 0;

// ---------- boot ----------
async function boot() {
  await RAPIER.init();
  phys = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const data = await (await fetch(new URL("data/miami.json", document.baseURI))).json();
  spawnPt = (() => {
    const [x, zN] = lonLatToXZ(-80.1303, 25.7823, data);
    return { x, zN, zThree: -zN };
  })();
  const sites = chooseInteriorSites(data, spawnPt);
  const suppress = new Set(sites.map((s) => s.buildingIndex).filter((i) => i >= 0));
  worldCtx = await buildWorld(scene, RAPIER, phys, data, { bench: BENCH, suppressBuildings: suppress });
  interiors = buildInteriors(scene, RAPIER, phys, sites, worldCtx.heightAt);
  carsMgr = new CarManager(scene, RAPIER, phys, worldCtx);
  carsMgr.spawnTraffic(26);
  const parkedN = carsMgr.spawnParked(44);
  const boats = carsMgr.spawnBoats();
  // player's starter car parked right by spawn on Ocean Drive
  testCar = carsMgr.spawnCar({ x: spawnPt.x + 7, zN: spawnPt.zN + 3, yaw: Math.PI / 2, arch: 2, color: 0xe4572e });
  const spawnSpot = findFreeSpot(spawnPt.x, spawnPt.zN);
  player = new PlayerController(scene, RAPIER, phys, worldCtx, {
    x: spawnSpot.x, y: worldCtx.heightAt(spawnSpot.x, spawnSpot.zN) + 1.4, zThree: -spawnSpot.zN,
  });
  lastGoodPlayer = { x: spawnSpot.x, y: worldCtx.heightAt(spawnSpot.x, spawnSpot.zN) + 1.4, z: -spawnSpot.zN };
  player.onDeath = (cause) => onPlayerDown(cause === "drown" ? "DROWNED" : "WASTED", cause === "drown" ? "The bay claims another swimmer." : "");
  peds = new Pedestrians(scene, worldCtx);
  const seated = peds.addSeated(interiors.seats);
  window.__GTA__ = { player, carsMgr, phys, worldCtx, state, interiors, peds, findFreeSpot, pointFree, spawnPt, testCar, enterCar, exitCar, RAPIER, step: (dt, inp) => step(dt, inp) };
  window.__STATS__ = {
    world: worldCtx.stats, cars: carsMgr.stats(), boats: boats.length,
    interiors: interiors.sites.map((s) => s.name), dynamicsFurniture: interiors.dynamicsCount, seatedPeds: seated,
  };
  buildStaticMaps(data);
  newObjective(true);
  bindInput();
  if (!BENCH) {
    if (SHOT) {
      startGame(true);
      const view = params.get("view");
      if (view === "drive") {
        enterCar(testCar, false);
      } else if (view === "bridge") {
        const s = worldCtx.roadSamples.filter((x) => x.y > 2.6).reduce((a, b) => (Math.abs(b.x - 4600) < Math.abs(a.x - 4600) ? b : a));
        if (s) {
          testCar.body.setTranslation({ x: s.x, y: s.y + 1.0, z: -s.zN }, true);
          const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.atan2(s.dx, -s.dzN), 0));
          testCar.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
          testCar.body.setLinvel({ x: 0, y: 0, z: 0 });
          enterCar(testCar, false);
        }
      } else if (view === "interior" && sites[0]) {
        const s0 = sites[0];
        const inside = new THREE.Vector3(-1, 0, -1.2).applyEuler(new THREE.Euler(0, s0.yaw, 0));
        player.setPosition(s0.x + inside.x, worldCtx.heightAt(s0.x, s0.zN) + 1.0, -s0.zN + inside.z);
        player.yaw = s0.yaw + Math.PI;
        camYaw = s0.yaw;
        camPitch = 0.18; camDist = 3.4;
      }
    }
    renderer.setAnimationLoop(loop);
  } else {
    $("startscreen").classList.add("hidden");
    $("hud").classList.remove("hidden");
    window.__ready = true;
    runBench().catch((e) => {
      errors.push("bench crash: " + (e.stack || e));
      finishBench({ crashed: String(e) });
    });
  }
  updateDayNight(0);
}

// ---------- static maps ----------
let staticMap = null;
function buildStaticMaps(data) {
  const W = 1536, H = Math.round((data.size[1] / data.size[0]) * W);
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d");
  const sx = W / data.size[0], sy = H / data.size[1];
  g.fillStyle = "#17536b"; g.fillRect(0, 0, W, H);
  const { heights, cols, rows, cell } = data;
  for (let r = 0; r < rows; r++) for (let cc = 0; cc < cols; cc++) {
    if (heights[r][cc] < -0.05) continue;
    const x = cc * cell, zN = r * cell;
    g.fillStyle = x > 7280 && x < 7650 ? "#d9c28f" : "#8f8b80";
    g.fillRect(x * sx, H - (zN + cell) * sy, cell * sx + 1, cell * sy + 1);
  }
  g.fillStyle = "#4d7a3c";
  for (const poly of data.parks) {
    if (poly.length < 3) continue;
    g.beginPath();
    poly.forEach(([x, zN], i) => { const px = x * sx, py = H - zN * sy; i ? g.lineTo(px, py) : g.moveTo(px, py); });
    g.closePath(); g.fill();
  }
  g.lineCap = "round";
  for (const road of data.roads) {
    g.strokeStyle = road.bridge ? "#e8e2d2" : "#c9ced4";
    g.lineWidth = Math.max(1, road.w * sx * 0.8);
    g.beginPath();
    road.p.forEach(([x, zN], i) => { const px = x * sx, py = H - zN * sy; i ? g.lineTo(px, py) : g.moveTo(px, py); });
    g.stroke();
  }
  staticMap = { canvas: c, W, H, sx, sy };
}

// ---------- objectives ----------
const marker = new THREE.Group();
{
  const ring = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.22, 8, 32), new THREE.MeshBasicMaterial({ color: 0xffcf4d }));
  ring.rotation.x = Math.PI / 2; ring.position.y = 0.4;
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 46, 10, 1, true), new THREE.MeshBasicMaterial({ color: 0xffcf4d, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }));
  beam.position.y = 23;
  marker.add(ring, beam);
  marker.visible = false;
  scene.add(marker);
}
function pointFree(x, zN, yAbs = null) {
  const y = yAbs ?? (Math.max(worldCtx.heightAt(x, zN), 0) + 0.9);
  let hit = false;
  phys.intersectionsWithPoint({ x, y, z: -zN }, () => { hit = true; return false; });
  return !hit;
}
function findFreeSpot(cx, czN) {
  const cands = [[0, 0], [3, 0], [6, 2], [-4, 0], [0, 6], [8, -4], [-8, 4], [12, 0], [-12, 0], [0, -8], [16, 8], [-16, -8], [24, 0], [-24, 0]];
  for (const [dx, dz] of cands) {
    const x = cx + dx, zN = czN + dz;
    if (worldCtx.heightAt(x, zN) > -0.3 && pointFree(x, zN)) return { x, zN };
  }
  return { x: cx, zN: czN };
}
function focusPos() {
  if (state.currentCar) { const p = state.currentCar.body.translation(); return { x: p.x, z: p.z }; }
  const p = player.pos(); return { x: p.x, z: p.z };
}
function newObjective(first = false) {
  const { data } = worldCtx;
  const fp = focusPosSafe();
  let best = null, bd = 1e18;
  for (let tries = 0; tries < 60 && !best; tries++) {
    const poi = data.pois[Math.floor(rnd() * data.pois.length)];
    const dx = poi[0] - fp.x, dzN = poi[1] - (-fp.z);
    const d = Math.hypot(dx, dzN);
    if ((first && d < 500) || (d > 350 && d < 1600)) { best = { poi, d }; }
  }
  if (!best) return;
  const [x, zN, type] = best.poi;
  const kindName = { restaurant: "restaurant", cafe: "café", bar: "bar", fast_food: "food spot", shop: "shop" }[type] || "spot";
  state.objective = { x, zN, dist: Math.round(best.d), kind: kindName, poiType: type };
  marker.position.set(x, Math.max(worldCtx.heightAt(x, zN), 0) + 0.2, -zN);
  marker.visible = true;
  state.routeT = 0; state.routePts = null;
  $("objective").innerHTML = `Reach the ${kindName} <b>${Math.round(best.d)} m</b> away — follow the gold route (${IS_TOUCH ? "tap MAP" : "M for map"})`;
  phoneMsg(`New job: head to the ${kindName} marked gold. Cash on delivery.`);
}
function focusPosSafe() {
  try { return focusPos(); } catch { return { x: spawnPt.x, z: spawnPt.zThree }; }
}
function computeRoute() {
  if (!state.objective) return;
  const fp = focusPosSafe();
  const from = carsMgr.nearestNode(fp.x, -fp.z);
  const to = carsMgr.nearestNode(state.objective.x, state.objective.zN);
  const path = carsMgr.dijkstra(from, to, 120000);
  if (!path) { state.routePts = null; return; }
  state.routePts = path.map((i) => worldCtx.graphNodes[i]);
}
function checkObjective(dt) {
  const o = state.objective;
  if (!o) return;
  marker.rotation.y += dt * 1.2;
  const fp = focusPosSafe();
  const d = Math.hypot(o.x - fp.x, o.zN - (-fp.z));
  if (state.routeT > 0) state.routeT -= dt; else { computeRoute(); state.routeT = 2.5; }
  if (d < 11) {
    const reward = 90 + Math.round(o.dist * 0.06);
    state.cash += reward;
    toast(`JOB DONE  +$${reward}`);
    audio.blip("cash");
    state.objective = null; marker.visible = false;
    setTimeout(() => { if (!BENCH) newObjective(); }, 1200);
  }
}

// ---------- phone / toast ----------
const phoneMsgs = [];
function phoneMsg(html, sys = false) {
  phoneMsgs.push({ html, sys });
  if (phoneMsgs.length > 30) phoneMsgs.shift();
  $("phone-msgs").innerHTML = phoneMsgs.map((m) => `<div class="msg${m.sys ? " sys" : ""}">${m.html}</div>`).join("");
  $("phone-msgs").scrollTop = 1e6;
}
let toastTimer = null;
function toast(text, ms = 2200) {
  const el = $("toast");
  el.textContent = text; el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), ms);
}

// ---------- overlays (never freeze: Esc always closes, keys cleared) ----------
function setOverlay(name) {
  state.overlay = name;
  keys.clear();
  $("mapwrap").classList.toggle("hidden", name !== "map");
  $("phone").classList.toggle("hidden", name !== "phone");
  $("pause").classList.toggle("hidden", name !== "pause");
  $("wheel").classList.toggle("hidden", name !== "wheel");
  if (name === "map") sizeBigMap();
}
function closeOverlays() { setOverlay(null); }

// ---------- input ----------
function bindInput() {
  addEventListener("keydown", (e) => {
    if (["Space", "Tab"].includes(e.code)) e.preventDefault();
    keys.add(e.code);
    if (e.code === "Escape") {
      if (state.overlay) closeOverlays();
      else if (state.started) setOverlay("pause");
      return;
    }
    if (!state.started || state.dead) return;
    if (e.code === "KeyM") setOverlay(state.overlay === "map" ? null : "map");
    if (e.code === "KeyP") setOverlay(state.overlay === "phone" ? null : "phone");
    if (e.code === "Tab" && !e.repeat) setOverlay("wheel");
    if (e.code === "Digit1") setWeapon(0);
    if (e.code === "Digit2") setWeapon(1);
    if (e.code === "KeyC" && state.currentCar) { state.hoodCam = !state.hoodCam; toast(state.hoodCam ? "Hood cam" : "Chase cam", 900); }
    if (e.code === "KeyH" && state.currentCar) { state.headlights = !state.headlights; }
    if (e.code === "Digit0") { audio.setMuted(!audio.muted); toast(audio.muted ? "Audio muted" : "Audio on", 900); }
    if (e.code === "KeyR") { const s = audio.cycleStation(); toast(audio.stationName(), 1400); }
    if (e.code === "KeyE" && !e.repeat && !state.overlay) interactKey();
  });
  addEventListener("keyup", (e) => {
    keys.delete(e.code);
    if (e.code === "Tab" && state.overlay === "wheel") {
      // select by which side of screen center the mouse is on
      const rect = renderer.domElement.getBoundingClientRect();
      setWeapon(mouseX < rect.width / 2 ? 0 : 1);
      closeOverlays();
    }
  });
  addEventListener("blur", () => keys.clear());
  // camera drag + click shoot + two-finger pinch zoom (touch)
  let dragging = false, lastX = 0, lastY = 0, downT = 0, moved = 0;
  let mouseX = innerWidth / 2;
  window.__mouseX = mouseX;
  const camPtrs = new Map();
  let camPinch = 0;
  renderer.domElement.addEventListener("pointerdown", (e) => {
    camPtrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (camPtrs.size >= 2) {
      const [a, b] = [...camPtrs.values()];
      camPinch = Math.hypot(a.x - b.x, a.y - b.y);
      dragging = false; // pinch owns the gesture; also suppresses tap-shoot for this gesture
      return;
    }
    dragging = true; lastX = e.clientX; lastY = e.clientY; downT = performance.now(); moved = 0;
    mouseX = e.clientX; window.__mouseX = mouseX;
  });
  addEventListener("pointermove", (e) => {
    mouseX = e.clientX; window.__mouseX = mouseX;
    if (camPtrs.has(e.pointerId)) camPtrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (camPtrs.size >= 2) {
      const [a, b] = [...camPtrs.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (camPinch > 0 && d > 0) camDist = clamp(camDist * (camPinch / d), 3.2, 42);
      camPinch = d;
      return;
    }
    if (!dragging) return;
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    moved += Math.abs(dx) + Math.abs(dy);
    lastX = e.clientX; lastY = e.clientY;
    camYaw += dx * 0.005;
    camPitch = clamp(camPitch + dy * 0.004, -0.15, 1.25);
    camFreeT = 0;
  });
  const camPtrEnd = (e) => {
    const wasPinch = camPtrs.size >= 2;
    camPtrs.delete(e.pointerId);
    if (camPtrs.size < 2) camPinch = 0;
    if (dragging && !wasPinch && moved < 6 && performance.now() - downT < 350 && state.weapon === 1 && !state.currentCar && !state.overlay && state.started) shoot();
    if (camPtrs.size === 0) dragging = false;
  };
  addEventListener("pointerup", camPtrEnd);
  addEventListener("pointercancel", camPtrEnd);
  renderer.domElement.addEventListener("wheel", (e) => {
    camDist = clamp(camDist * Math.exp(e.deltaY * 0.0011), 3.2, 42);
  }, { passive: true });
  // big-map pan/zoom (+ two-finger pinch zoom on touch)
  const bm = $("bigmap");
  let mapDrag = null;
  const mapPtrs = new Map();
  let mapPinch = 0;
  const mapPtrPos = () => [...mapPtrs.values()];
  bm.addEventListener("pointerdown", (e) => {
    mapPtrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { bm.setPointerCapture(e.pointerId); } catch {}
    if (mapPtrs.size >= 2) {
      const [a, b] = mapPtrPos();
      mapPinch = Math.hypot(a.x - b.x, a.y - b.y);
      mapDrag = null;
    } else mapDrag = { x: e.clientX, y: e.clientY };
  });
  bm.addEventListener("pointermove", (e) => {
    if (!mapPtrs.has(e.pointerId)) return;
    mapPtrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (mapPtrs.size >= 2) {
      const [a, b] = mapPtrPos();
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (mapPinch > 0 && d > 0) {
        const ns = clamp(mapView.s * (d / mapPinch), 0.05, 3.2);
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        mapView.px = mx - (mx - mapView.px) * (ns / mapView.s);
        mapView.py = my - (my - mapView.py) * (ns / mapView.s);
        mapView.s = ns;
      }
      mapPinch = d;
      return;
    }
    if (!mapDrag) return;
    mapView.px += e.clientX - mapDrag.x; mapView.py += e.clientY - mapDrag.y;
    mapDrag = { x: e.clientX, y: e.clientY };
  });
  const mapPtrEnd = (e) => {
    mapPtrs.delete(e.pointerId);
    if (mapPtrs.size < 2) mapPinch = 0;
    if (mapPtrs.size === 1) { const [p] = mapPtrPos(); mapDrag = { x: p.x, y: p.y }; }
    else if (mapPtrs.size === 0) mapDrag = null;
  };
  bm.addEventListener("pointerup", mapPtrEnd);
  bm.addEventListener("pointercancel", mapPtrEnd);
  bm.addEventListener("wheel", (e) => {
    const f = Math.exp(-e.deltaY * 0.0012);
    const ns = clamp(mapView.s * f, 0.05, 3.2);
    mapView.px = e.clientX - ((e.clientX - mapView.px) * ns) / mapView.s;
    mapView.py = e.clientY - ((e.clientY - mapView.py) * ns) / mapView.s;
    mapView.s = ns;
  }, { passive: true });
  $("playBtn").addEventListener("click", () => { audio.init(); startGame(false); });
  $("resumeBtn").addEventListener("click", () => closeOverlays());
  $("restartBtn").addEventListener("click", () => { closeOverlays(); respawnPlayer("Respawned on Ocean Drive"); });
  if (IS_TOUCH) setupTouchControls();
  addEventListener("resize", () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    if (state.overlay === "map") sizeBigMap();
  });
}
let mouseX = innerWidth / 2;

// ---------- touch controls (virtual joystick + hold buttons) ----------
function setupTouchControls() {
  const base = $("joyBase"), knob = $("joyKnob");
  let joyId = null;
  const setKnob = (dx, dy) => { knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`; };
  const joyUpdate = (e) => {
    const r = base.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    let dx = e.clientX - cx, dy = e.clientY - cy;
    const maxR = Math.max(30, r.width * 0.34);
    const len = Math.hypot(dx, dy);
    if (len > maxR) { dx = (dx / len) * maxR; dy = (dy / len) * maxR; }
    setKnob(dx, dy);
    const nx = dx / maxR, ny = dy / maxR;
    if (Math.hypot(nx, ny) < 0.12) { touchAxis.x = 0; touchAxis.y = 0; }
    else { touchAxis.x = nx; touchAxis.y = ny; }
    touchAxis.active = true;
  };
  const joyReset = () => { joyId = null; touchAxis.x = 0; touchAxis.y = 0; touchAxis.active = false; setKnob(0, 0); };
  base.addEventListener("pointerdown", (e) => { e.preventDefault(); joyId = e.pointerId; try { base.setPointerCapture(e.pointerId); } catch {} joyUpdate(e); });
  base.addEventListener("pointermove", (e) => { if (e.pointerId === joyId) joyUpdate(e); });
  base.addEventListener("pointerup", (e) => { if (e.pointerId === joyId) joyReset(); });
  base.addEventListener("pointercancel", (e) => { if (e.pointerId === joyId) joyReset(); });

  // Hold-to-activate button: registers a real key code while held (rob/jump/handbrake
  // reuse the keyboard paths in step()), and optionally fires a one-shot action on press.
  const bindHold = (el, code, onDown) => {
    const end = () => { el.classList.remove("held"); if (code) keys.delete(code); };
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      try { el.setPointerCapture(e.pointerId); } catch {}
      el.classList.add("held");
      if (code) keys.add(code);
      onDown?.();
    });
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  };
  bindHold($("btnInteract"), "KeyE", () => { if (state.started && !state.dead && !state.overlay) interactKey(); });
  bindHold($("btnJump"), "Space", null);
  const fireBtn = $("btnFire");
  fireBtn.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    fireBtn.classList.add("held");
    if (state.started && !state.dead && !state.overlay && !state.currentCar && state.weapon === 1) shoot();
  });
  const fireEnd = () => fireBtn.classList.remove("held");
  fireBtn.addEventListener("pointerup", fireEnd);
  fireBtn.addEventListener("pointercancel", fireEnd);

  document.querySelectorAll("#touchUtils button[data-act]").forEach((b) => {
    b.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      if (!state.started || state.dead) return;
      const act = b.dataset.act;
      if (act === "map") setOverlay(state.overlay === "map" ? null : "map");
      else if (act === "phone") setOverlay(state.overlay === "phone" ? null : "phone");
      else if (act === "pause") setOverlay(state.overlay ? null : "pause");
      else if (act === "cam" && state.currentCar) { state.hoodCam = !state.hoodCam; toast(state.hoodCam ? "Hood cam" : "Chase cam", 900); }
      else if (act === "lights" && state.currentCar) { state.headlights = !state.headlights; toast(state.headlights ? "Lights on" : "Lights off", 700); }
      else if (act === "radio") { audio.cycleStation(); toast(audio.stationName(), 1400); }
      else if (act === "weapon") setWeapon(state.weapon === 1 ? 0 : 1);
    });
  });
  // No long-press context menus or page-level pinch zoom on touch devices
  renderer.domElement.addEventListener("contextmenu", (e) => e.preventDefault());
  document.addEventListener("gesturestart", (e) => e.preventDefault(), { passive: false });
}

function startGame(fromShot) {
  state.started = true;
  $("startscreen").classList.add("hidden");
  $("hud").classList.remove("hidden");
  if (IS_TOUCH) $("touchui").classList.remove("hidden");
  if (!BENCH && !fromShot) {
    phoneMsg("Welcome to <b>Marea City</b>, driver. Orange coupe's yours — keys on Ocean Drive. Follow the gold job marker.");
    toast(IS_TOUCH ? "Left stick to move · drag to look" : "Find your orange coupe — press E by the driver door", 4200);
  } else {
    phoneMsg("Welcome to <b>Marea City</b>.", true);
  }
}

function setWeapon(w) {
  state.weapon = w;
  document.querySelectorAll("#weaponbar span").forEach((el) => el.classList.toggle("sel", +el.dataset.w === w));
  document.querySelectorAll(".wheel-slot").forEach((el) => el.classList.toggle("sel", +el.dataset.w === w));
  $("weaponbar").classList.toggle("hidden", w === 0 && !state.currentCar);
  $("crosshair").classList.toggle("hidden", !(w === 1 && !state.currentCar));
  if (state.started) toast(w === 1 ? "Pistol" : "Fists", 800);
}

function shoot() {
  if (state.ammoCd > 0 || state.dead) return;
  state.ammoCd = 0.28;
  state.shotsFired++;
  audio.shoot();
  const p = player.pos();
  const origin = { x: p.x, y: p.y + 0.5, z: p.z };
  const dir3 = new THREE.Vector3();
  camera.getWorldDirection(dir3);
  const ray = new RAPIER.Ray(origin, { x: dir3.x, y: dir3.y, z: dir3.z });
  const hit = phys.castRay(ray, 120, true);
  // nearest pedestrian near hit line end
  const hx = hit ? origin.x + dir3.x * hit.timeOfImpact : origin.x + dir3.x * 60;
  const hz = hit ? origin.z + dir3.z * hit.timeOfImpact : origin.z + dir3.z * 60;
  const n = peds.hitNear(hx, hz, 2.2);
  peds.triggerFlee(p.x, p.z, 4);
  if (n > 0) { addWanted(0.6); toast("Civilian down — witnesses fleeing", 1800); }
  else addWanted(0.25);
  muzzleFlash(origin);
}
let muzzleLight = null;
function muzzleFlash(origin) {
  if (!muzzleLight) {
    muzzleLight = new THREE.PointLight(0xffc46b, 0, 14, 1.6);
    scene.add(muzzleLight);
  }
  muzzleLight.position.set(origin.x, origin.y, origin.z);
  muzzleLight.intensity = 60;
}

// ---------- enter/exit/interact ----------
function enterCar(car, jacked) {
  state.currentCar = car;
  state.currentBoat = car.isBoat ? car : null;
  const wasKind = car.kind;
  car.kind = "driven";
  car.driven = true;
  car.ai = null;
  carsMgr.makeHeadlight(car);
  car.body.wakeUp();
  player.mesh.visible = false;
  player.collider.setEnabled(false); // capsule must not overlap the chassis (solver would eject the car)
  const p = car.body.translation();
  player.setPosition(p.x, p.y + 0.4, p.z);
  player.yaw = Math.atan2(Math.sin(car.group.rotation.y), Math.cos(car.group.rotation.y));
  if (jacked && wasKind === "traffic") {
    addWanted(1);
    toast("CARJACKED!", 1600); audio.blip("bad");
    peds.triggerFlee(p.x, p.z, 3);
  } else if (car.isBoat) toast(IS_TOUCH ? "Boat — left stick throttle/steer" : "Boat — W/S throttle, A/D steer", 1800);
  else toast(wasKind === "police" ? "Police cruiser acquired" : IS_TOUCH ? "Left stick drive · BRAKE hold · EXIT to leave" : "Drive: W A S D · Space handbrake · E exit", 1800);
  audio.blip("ok");
}
function exitCar() {
  const car = state.currentCar;
  if (!car) return;
  const door = carsMgr.doorWorld(car, -1);
  const groundY = Math.max(worldCtx.heightAt(door.x, -door.z), car.body.translation().y - 1.3);
  player.setPosition(door.x, (car.isBoat ? worldCtx.waterY + 0.6 : groundY + 1.1), door.z);
  player.collider.setEnabled(true);
  player.mesh.visible = true;
  player.yaw = car.group.rotation.y + Math.PI / 2;
  car.kind = car.isBoat ? "boat" : "parked";
  car.driven = false;
  car._parkBrakeT = 1.2;
  if (car.kind === "parked") car.body.sleep();
  state.currentCar = null; state.currentBoat = null;
  state.hoodCam = false;
}
function interactKey() {
  if (state.dead) return;
  const p = player.pos();
  if (state.currentCar) { exitCar(); return; }
  // shops: handled by tap-buy here; rob is hold-E in step
  const shop = nearestShop(p.x, p.z);
  // car door?
  const car = carsMgr.nearestCar(p.x, p.z, 4.2);
  const boat = carsMgr.cars.find((c) => c.isBoat && Math.hypot(c.body.translation().x - p.x, c.body.translation().z - p.z) < 4.5);
  if (boat && (!car || Math.hypot(boat.body.translation().x - p.x, boat.body.translation().z - p.z) < 4)) { enterCar(boat, false); return; }
  if (car) { enterCar(car, car.kind === "traffic"); return; }
  if (shop && state.buyCd <= 0 && !state.rob.cooldowns.has(shop.name)) {
    if (state.cash >= shop.price) {
      state.cash -= shop.price;
      state.buyCd = 1.2;
      toast(`${shop.name} — ${shop.shop === "sushi" ? "Omakase tasted!" : shop.shop === "cafe" ? "Cortado + croissant enjoyed" : shop.shop === "pizza" ? "Wood-fired slice demolished" : "Cocktail served. Cheers!"} (-$${shop.price})`, 2200);
      audio.blip("cash");
      peds.triggerFlee(shop.x, -shop.zN, 0.5);
    } else toast("Not enough cash — drive the gold jobs", 1800);
  }
}
function nearestShop(x, zThree) {
  let best = null, bd = 5.5 * 5.5;
  for (const s of interiors.interact) {
    const d = (s.x - x) ** 2 + (s.zN - (-zThree)) ** 2;
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}
function holdRob(dt) {
  const p = player.pos();
  const holding = keys.has("KeyE") && !state.currentCar && !state.overlay && !state.dead;
  const shop = nearestShop(p.x, p.z);
  if (!holding || !shop) { state.rob.shop = null; state.rob.t = 0; return; }
  if (state.rob.cooldowns.has(shop.name)) return;
  if (state.rob.shop !== shop.name) { state.rob.shop = shop.name; state.rob.t = 0; }
  state.rob.t += dt;
  $("prompt").innerHTML = `Robbing <b>${shop.name}</b>… ${Math.round(clamp(state.rob.t / 1.3, 0, 1) * 100)}% (keep holding E)`;
  if (state.rob.t >= 1.3) {
    state.cash += shop.robYield;
    addWanted(2);
    toast(`ROBBED ${shop.name}  +$${shop.robYield}`, 2400);
    audio.blip("bad");
    peds.triggerFlee(shop.x, -shop.zN, 5);
    state.rob.cooldowns.set(shop.name, 25);
    state.rob.shop = null; state.rob.t = 0;
  }
}

// ---------- wanted / police ----------
const policeCars = [];
function addWanted(n) {
  state.wanted = clamp(state.wanted + n, 0, 5);
}
function updateWanted(dt) {
  // decay when no police near
  const fp = focusPosSafe();
  let nearestPolice = 1e9;
  for (const c of policeCars) {
    const p = c.body.translation();
    nearestPolice = Math.min(nearestPolice, Math.hypot(p.x - fp.x, p.z - fp.z));
  }
  // speeding past police
  const spd = state.currentCar ? Math.abs(state.currentCar.fwdSpeed || 0) : 0;
  if (spd > 30 && nearestPolice < 55) {
    state.speedCopT += dt;
    if (state.speedCopT > 1.2) { addWanted(0.35); state.speedCopT = 0; toast("Police clocked you speeding!", 1600); }
  } else state.speedCopT = 0;
  if (nearestPolice > 85) state.wanted = clamp(state.wanted - dt * 0.02, 0, 5);
  const desired = Math.round(state.wanted);
  while (policeCars.length < desired) {
    // spawn on a road sample 130-220m away
    let placed = null;
    for (let tries = 0; tries < 50 && !placed; tries++) {
      const s = worldCtx.roadSamples[Math.floor(rnd() * worldCtx.roadSamples.length)];
      const d = Math.hypot(s.x - fp.x, s.zN - (-fp.z));
      if (d > 130 && d < 240 && s.y < 1.5) placed = s;
    }
    if (!placed) break;
    const c = carsMgr.spawnPoliceAt(placed.x, placed.zN);
    policeCars.push(c);
  }
  while (policeCars.length > desired) {
    const c = policeCars.pop();
    c.body.setTranslation({ x: c.body.translation().x, y: -60, z: c.body.translation().z }, true);
    // remove visuals/body from manager lists
    scene.remove(c.group);
    phys.removeRigidBody(c.body);
    carsMgr.cars = carsMgr.cars.filter((x) => x !== c);
  }
  // busted check
  const playerSpeed = state.currentCar ? Math.abs(state.currentCar.fwdSpeed || 0) : player.speedNow;
  if (state.wanted >= 1 && nearestPolice < 9 && playerSpeed < 1.4) {
    state.bustedT += dt;
    if (state.bustedT > 2.4) { onPlayerDown("BUSTED", "Marea PD has you cornered."); state.bustedT = 0; }
  } else state.bustedT = Math.max(0, state.bustedT - dt * 2);
  // wanted stars UI
  const stars = Math.round(state.wanted);
  $("wanted").innerHTML = Array.from({ length: 5 }, (_, i) => `<span class="${i < stars ? "on" : ""}">★</span>`).join("");
}

function onPlayerDown(title, sub) {
  if (state.dead || BENCH) return;
  state.dead = true;
  $("down-title").textContent = title;
  $("down-sub").textContent = sub;
  $("down").classList.remove("hidden");
  keys.clear();
  audio.blip("bad");
  setTimeout(() => {
    $("down").classList.add("hidden");
    state.dead = false;
    respawnPlayer(title === "BUSTED" ? "Released after bail — back in Marea" : "Back on Ocean Drive");
  }, 2600);
}
function respawnPlayer(reading) {
  if (state.currentCar) {
    const c = state.currentCar;
    c.kind = "parked"; c.driven = false; c._parkBrakeT = 1;
    state.currentCar = null; state.currentBoat = null;
  }
  state.wanted = 0; state.health = 100;
  state.cash = Math.max(0, Math.round(state.cash * 0.9));
  for (const c of [...policeCars]) {
    scene.remove(c.group); phys.removeRigidBody(c.body);
    carsMgr.cars = carsMgr.cars.filter((x) => x !== c);
  }
  policeCars.length = 0;
  const spot = findFreeSpot(spawnPt.x, spawnPt.zN);
  const h = worldCtx.heightAt(spot.x, spot.zN);
  player.setPosition(spot.x, h + 1.4, -spot.zN);
  player.mesh.visible = true;
  player.dead = false;
  toast(reading, 2200);
}

// ---------- day/night ----------
const skyDay = new THREE.Color(0x87bfe8), skyNight = new THREE.Color(0x0a1626), skyDusk = new THREE.Color(0xf2a65a);
function updateDayNight(dt) {
  if (!BENCH) state.clockMin = (state.clockMin + dt * 1.2) % 1440;
  const mins = state.clockMin;
  const dayT = clamp((mins - 330) / 840, 0, 1); // sunrise..sunset window stretched
  const elev = Math.sin(dayT * Math.PI); // 0 night edges, 1 noon
  const azim = lerp(-Math.PI * 0.75, Math.PI * 0.75, dayT);
  const sunDir = new THREE.Vector3(Math.cos(azim) * 0.8, Math.max(0.06, elev), 0.45).normalize();
  const fp = focusPosSafe();
  sun.position.set(fp.x + sunDir.x * 260, sunDir.y * 260 + 40, fp.z + sunDir.z * 260);
  sun.target.position.set(fp.x, 0, fp.z);
  const sunsetK = clamp(1 - Math.abs(elev - 0.18) * 5, 0, 1) * (mins > 300 && mins < 1200 ? 1 : 0);
  const sky = skyNight.clone().lerp(skyDay, smoothstep(0.02, 0.55, elev)).lerp(skyDusk, sunsetK * 0.55);
  scene.background.copy(sky);
  scene.fog.color.copy(sky).lerp(new THREE.Color(0xffffff), 0.12);
  sun.intensity = 0.45 + elev * 2.3; // moonlight floor so nights stay navigable
  sun.color.setHSL(0.1, 0.55 * sunsetK + 0.12, 0.72);
  hemi.intensity = 0.55 + elev * 0.45;
  const nightK = 1 - smoothstep(0.03, 0.3, elev);
  worldCtx.setLampGlow(nightK);
  if (state.currentCar) carsMgr.setHeadlights(state.currentCar, state.headlights, 0.4 + nightK * 0.6);
  for (const c of policeCars) carsMgr.setHeadlights(c, true, 0.4 + nightK * 0.6);
  const hh = Math.floor(mins / 60), mm = Math.floor(mins % 60);
  const clockTxt = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
  const hdr = Math.floor(mins / 60);
  return { elev, nightK, clockTxt };
}

// ---------- camera ----------
const _camTmp = new THREE.Vector3();
function updateCamera(dt) {
  const fp = focusPosSafe();
  let target, desiredYaw = camYaw, desiredPitch = camPitch, dist = camDist;
  if (state.currentCar) {
    const car = state.currentCar;
    const p = car.body.translation();
    target = _camTmp.set(p.x, p.y + 1.3, p.z);
    if (state.hoodCam) {
      const q = new THREE.Quaternion();
      car.group.getWorldQuaternion(q);
      const hoodPos = new THREE.Vector3(0, 1.15, car.spec.L * 0.18).applyQuaternion(q).add(new THREE.Vector3(p.x, p.y, p.z));
      camera.position.copy(hoodPos);
      const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
      camera.lookAt(hoodPos.x + fwd.x * 30, hoodPos.y - 0.8 + fwd.y * 30, hoodPos.z + fwd.z * 30);
      return;
    }
    camFreeT += dt;
    if (camFreeT > 3.5) {
      const carYaw = Math.atan2(Math.sin(car.group.rotation.y), Math.cos(car.group.rotation.y));
      // behind car: camera yaw = car heading + PI (camera looks along +fwd from behind)
      let dy = carYaw - camYaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      camYaw += dy * (1 - Math.exp(-1.6 * dt));
      camPitch = lerp(camPitch, 0.22 + clamp(Math.abs(car.fwdSpeed || 0) * 0.002, 0, 0.12), 1 - Math.exp(-2 * dt));
    }
    dist = clamp(camDist + Math.abs(car.fwdSpeed || 0) * 0.1, 6, 26);
    desiredYaw = camYaw; desiredPitch = camPitch;
  } else {
    target = _camTmp.set(fp.x, (player ? player.pos().y : 2) + 1.5, fp.z);
    dist = camDist;
  }
  const cx = target.x + Math.sin(desiredYaw) * Math.cos(desiredPitch) * dist;
  const cy = target.y + Math.sin(desiredPitch) * dist + 0.6;
  const cz = target.z + Math.cos(desiredYaw) * Math.cos(desiredPitch) * dist;
  // camera collision: shorten if a ray from target hits geometry
  let useDist = dist;
  const dir = new THREE.Vector3(cx - target.x, cy - target.y, cz - target.z);
  const len = dir.length(); dir.normalize();
  const ray = new RAPIER.Ray({ x: target.x, y: target.y, z: target.z }, { x: dir.x, y: dir.y, z: dir.z });
  const exclude = state.currentCar ? state.currentCar.body : player.body;
  const hit = phys.castRay(ray, len, true, null, null, null, exclude);
  if (hit && hit.timeOfImpact > 1.2) useDist = Math.max(1.4, hit.timeOfImpact - 0.4);
  const px = target.x + dir.x * useDist, py = target.y + dir.y * useDist, pz = target.z + dir.z * useDist;
  const k = 1 - Math.exp(-18 * dt);
  camera.position.x = lerp(camera.position.x, px, k);
  camera.position.y = lerp(camera.position.y, Math.max(py, worldCtx.heightAt(px, -pz) + 0.5), k);
  camera.position.z = lerp(camera.position.z, pz, k);
  camera.lookAt(target.x, target.y + 0.2, target.z);
}

// ---------- maps drawing ----------
const mapView = { px: 0, py: 0, s: 0.35 };
function sizeBigMap() {
  const bm = $("bigmap");
  bm.width = innerWidth; bm.height = innerHeight;
  if (!mapView.init) {
    const fp = focusPosSafe();
    mapView.s = Math.max(bm.width, bm.height) / 900;
    mapView.px = bm.width / 2 - ratioX(fp.x) * mapView.s;
    mapView.py = bm.height / 2 - ratioY(fp.z) * mapView.s; // ratioY already negates three-z; extra minus pushed the whole map off-screen
    mapView.init = true;
  }
}
function ratioX(x) { return (x / worldCtx.data.size[0]) * staticMap.W; }
function ratioY(zThree) { return (1 - (-zThree) / worldCtx.data.size[1]) * staticMap.H; }
function drawStatic(ctx, dx, dy, dw, dh) {
  ctx.drawImage(staticMap.canvas, dx, dy, dw, dh);
}
function drawMinimap() {
  const cv = $("minimap");
  const g = cv.getContext("2d");
  const S = 232, viewM = 300;
  const fp = focusPosSafe();
  const scale = S / viewM; // px per meter
  const staticScale = staticMap.W / worldCtx.data.size[0]; // px per meter in static
  const srcW = (viewM * staticScale);
  const srcCx = ratioX(fp.x), srcCy = ratioY(fp.z);
  g.clearRect(0, 0, S, S);
  g.fillStyle = "#17536b"; g.fillRect(0, 0, S, S);
  g.drawImage(staticMap.canvas, srcCx - srcW / 2, srcCy - srcW / 2, srcW, srcW, 0, 0, S, S);
  const toMap = (x, zThree) => [S / 2 + (ratioX(x) - srcCx) * (scale / staticScale), S / 2 + (ratioY(zThree) - srcCy) * (scale / staticScale)];
  if (state.routePts) {
    g.strokeStyle = "#ffcf4d"; g.lineWidth = 3; g.beginPath();
    state.routePts.forEach((n, i) => { const [px, py] = toMap(n.x, -n.zN); i ? g.lineTo(px, py) : g.moveTo(px, py); });
    g.stroke();
  }
  if (state.objective) {
    const [px, py] = toMap(state.objective.x, -state.objective.zN);
    g.fillStyle = "#ffcf4d"; g.beginPath(); g.arc(px, py, 5 + Math.sin(elapsed * 5) * 1.5, 0, 7); g.fill();
  }
  for (const c of policeCars) {
    const p = c.body.translation();
    const [px, py] = toMap(p.x, p.z);
    g.fillStyle = "#ff4040"; g.beginPath(); g.arc(px, py, 3.5, 0, 7); g.fill();
  }
  // player arrow
  const heading = state.currentCar ? Math.atan2(Math.sin(state.currentCar.group.rotation.y), Math.cos(state.currentCar.group.rotation.y)) : player.yaw;
  const [px, py] = toMap(fp.x, fp.z);
  g.save(); g.translate(px, py); g.rotate(Math.atan2(Math.cos(heading), Math.sin(heading)) + Math.PI);
  // heading vector in three (sin,cos) -> screen angle atan2(fwdZ, fwdX)
  g.restore();
  g.save(); g.translate(px, py);
  const fwdX = Math.sin(heading), fwdZ = Math.cos(heading);
  g.rotate(Math.atan2(fwdZ, fwdX));
  g.fillStyle = "#fff"; g.beginPath(); g.moveTo(9, 0); g.lineTo(-6, -5); g.lineTo(-6, 5); g.closePath(); g.fill();
  g.restore();
  // N label
  g.fillStyle = "rgba(255,255,255,.85)"; g.font = "700 13px sans-serif"; g.textAlign = "center";
  g.fillText("N", S / 2, 16);
}
function drawBigMap() {
  const bm = $("bigmap");
  const g = bm.getContext("2d");
  const tilesS = mapView.s; // static-px per screen px inverse handled below
  const k = tilesS; // screen px per static px
  g.fillStyle = "#0d2f42"; g.fillRect(0, 0, bm.width, bm.height);
  g.drawImage(staticMap.canvas, mapView.px, mapView.py, staticMap.W * k, staticMap.H * k);
  const toMap = (x, zThree) => [mapView.px + ratioX(x) * k, mapView.py + ratioY(zThree) * k];
  if (state.routePts) {
    g.strokeStyle = "#ffcf4d"; g.lineWidth = 4; g.beginPath();
    state.routePts.forEach((n, i) => { const [px, py] = toMap(n.x, -n.zN); i ? g.lineTo(px, py) : g.moveTo(px, py); });
    g.stroke();
  }
  const marks = (x, zThree, color, r, label) => {
    const [px, py] = toMap(x, zThree);
    g.fillStyle = color; g.beginPath(); g.arc(px, py, r, 0, 7); g.fill();
    if (label) { g.font = "700 13px sans-serif"; g.textAlign = "center"; g.fillText(label, px, py - r - 6); }
  };
  if (state.objective) marks(state.objective.x, -state.objective.zN, "#ffcf4d", 8, "JOB");
  for (const s of interiors.sites) marks(s.x, -s.zN, "#37d0c4", 5, s.name);
  for (const c of policeCars) { const p = c.body.translation(); marks(p.x, p.z, "#ff4040", 6); }
  const fp = focusPosSafe();
  marks(fp.x, fp.z, "#ffffff", 7, "YOU");
}

// ---------- prompts ----------
function updatePrompt() {
  const el = $("prompt");
  if (state.currentCar) {
    el.innerHTML = state.currentCar.isBoat
      ? "<b>E</b> step ashore"
      : "<b>E</b> exit vehicle &nbsp;·&nbsp; <b>C</b> camera &nbsp;·&nbsp; <b>H</b> headlights &nbsp;·&nbsp; <b>Space</b> handbrake";
    return;
  }
  if (state.overlay) { el.innerHTML = ""; return; }
  const p = player.pos();
  const shop = nearestShop(p.x, p.z);
  if (shop && state.rob.shop === shop.name && state.rob.t > 0) return; // holdRob owns the prompt this frame ("Robbing… %")
  if (shop && !state.rob.cooldowns.has(shop.name) && state.rob.shop !== shop.name) {
    el.innerHTML = `<b>${shop.name}</b> — <b>E</b> buy $${shop.price} · hold <b>E</b> to rob`;
    return;
  }
  const car = carsMgr.nearestCar(p.x, p.z, 4.2);
  if (car) {
    el.innerHTML = car.kind === "police" ? "<b>E</b> take the cruiser (hot!)" : car.kind === "traffic" ? "<b>E</b> carjack" : "<b>E</b> enter vehicle";
    return;
  }
  const boat = carsMgr.cars.find((c) => c.isBoat && Math.hypot(c.body.translation().x - p.x, c.body.translation().z - p.z) < 4.5);
  if (boat) { el.innerHTML = "<b>E</b> board boat"; return; }
  el.innerHTML = "";
}

// ---------- main step (shared real-time + bench) ----------
function step(dt, scripted = null) {
  elapsed += dt;
  const dn = updateDayNight(BENCH ? 0 : dt);
  // --- player / driven car inputs ---
  let carInput = { throttle: 0, steer: 0, brake: 0, handbrake: false };
  if (state.currentCar) {
    if (scripted?.carInput) carInput = scripted.carInput;
    else if (!state.overlay && !state.dead) {
      const w = keys.has("KeyW") || keys.has("ArrowUp");
      const s = keys.has("KeyS") || keys.has("ArrowDown");
      const fs = state.currentCar.fwdSpeed || 0;
      if (w) carInput.throttle = 0.95;
      if (s) { if (fs > 0.6) carInput.brake = 1; else carInput.throttle = -0.65; }
      if (keys.has("KeyA") || keys.has("ArrowLeft")) carInput.steer = -1;
      if (keys.has("KeyD") || keys.has("ArrowRight")) carInput.steer = 1;
      carInput.handbrake = keys.has("Space");
      if (touchAxis.active) {
        if (touchAxis.y < -0.08) carInput.throttle = Math.max(carInput.throttle, -touchAxis.y * 0.95);
        else if (touchAxis.y > 0.08) {
          if (fs > 0.6) carInput.brake = Math.max(carInput.brake, touchAxis.y);
          else carInput.throttle = Math.min(carInput.throttle, -touchAxis.y * 0.65);
        }
        if (Math.abs(touchAxis.x) > 0.08) carInput.steer = touchAxis.x;
      }
    }
    const p = state.currentCar.body.translation();
    player.setPosition(p.x, p.y + 0.4, p.z);
  } else if (player) {
    let wish = new THREE.Vector3();
    let speedMul = 1, jump = false;
    if (scripted) { wish = scripted.wishDir || wish; speedMul = scripted.speedMul ?? 1; jump = !!scripted.jump; }
    else if (!state.overlay && !state.dead) {
      const fwd = new THREE.Vector3(-Math.sin(camYaw), 0, -Math.cos(camYaw));
      const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
      if (keys.has("KeyW")) wish.add(fwd);
      if (keys.has("KeyS")) wish.sub(fwd);
      if (keys.has("KeyD")) wish.add(right);
      if (keys.has("KeyA")) wish.sub(right);
      if (wish.lengthSq() > 0) wish.normalize();
      speedMul = keys.has("ShiftLeft") || keys.has("ShiftRight") ? 1.9 : 1;
      jump = keys.has("Space");
      if (touchAxis.active) {
        const jm = Math.hypot(touchAxis.x, touchAxis.y);
        if (jm > 0.08) {
          wish.set(0, 0, 0).addScaledVector(fwd, -touchAxis.y).addScaledVector(right, touchAxis.x).normalize();
          speedMul = jm > 0.92 ? 1.9 : Math.max(0.4, Math.min(1, jm * 1.25)); // push stick to edge = sprint
        }
      }
    }
    player.update(dt, wish, speedMul, jump, state.weapon === 1);
  }
  if (!Number.isFinite(state.cash)) state.cash = 250; // economy must never be poisoned by a bad payout
  if (state.buyCd > 0) state.buyCd -= dt;
  if (state.ammoCd > 0) state.ammoCd -= dt;
  if (muzzleLight && muzzleLight.intensity > 0) muzzleLight.intensity = Math.max(0, muzzleLight.intensity - 900 * dt);
  // recently exited cars: brake to stop (no launch on exit)
  for (const c of carsMgr.cars) {
    if (c._parkBrakeT > 0) {
      c._parkBrakeT -= dt;
      const v = c.body.linvel();
      c.body.setLinvel({ x: v.x * 0.82, y: v.y, z: v.z * 0.82 });
      if (c._parkBrakeT <= 0) c.body.sleep();
    }
  }
  holdRob(dt);
  // rob cooldowns
  for (const [k, v] of state.rob.cooldowns) {
    if (v - dt <= 0) state.rob.cooldowns.delete(k); else state.rob.cooldowns.set(k, v - dt);
  }
  const policeTarget = state.currentCar
    ? new THREE.Vector3(state.currentCar.body.translation().x, 0, state.currentCar.body.translation().z)
    : new THREE.Vector3(player.pos().x, 0, player.pos().z);
  carsMgr.update(dt, state.currentCar, carInput, policeTarget);
  phys.timestep = dt;
  phys.step();
  // NaN guard: kinematic player must never be poisoned by a bad contact/teleport
  {
    const pp = player.pos();
    if (Number.isFinite(pp.x) && Number.isFinite(pp.y) && Number.isFinite(pp.z)) {
      lastGoodPlayer = { x: pp.x, y: pp.y, z: pp.z };
    } else if (lastGoodPlayer) {
      player.setPosition(lastGoodPlayer.x, lastGoodPlayer.y, lastGoodPlayer.z);
      player.vy = 0;
    }
  }
  // pedestrian hit-by-car checks (throttled)
  step._hitT = (step._hitT || 0) + dt;
  if (step._hitT > 0.18) {
    step._hitT = 0;
    for (const c of carsMgr.cars) {
      if (Math.abs(c.fwdSpeed || 0) < 7) continue;
      const p = c.body.translation();
      if (peds.hitNear(p.x + Math.sin(c.group.rotation.y) * 2, p.z + Math.cos(c.group.rotation.y) * 2, 1.7) > 0) {
        c.damage += 1;
        if (c === state.currentCar) { addWanted(0.5); toast("You clipped a pedestrian!", 1600); }
      }
    }
    // player as pedestrian struck by traffic (not when driving)
    if (!state.currentCar && !player.dead) {
      const p = player.pos();
      const c = carsMgr.nearestCar(p.x, p.z, 2.4);
      if (c && Math.abs(c.fwdSpeed || 0) > 6) {
        player.knockDown();
        state.health -= 32;
        toast("Hit by a car!", 1600);
        if (state.health <= 0) onPlayerDown("WASTED", "Run over in Marea City.");
      }
    }
  }
  if (!state.currentCar && player && !state.dead) {
    state.health = clamp(state.health + dt * 0.7, 0, 100); // slow regen on foot
  }
  peds.update(dt, elapsed);
  interiors.update(dt, elapsed);
  worldCtx.updateWater(dt, elapsed);
  updateWanted(dt);
  checkObjective(dt);
  if (!BENCH) {
    updateCamera(dt);
    updatePrompt();
    drawMinimap();
    if (state.overlay === "map") drawBigMap();
    updateHUD(dn);
  }
  return dn;
}

function updateHUD(dn) {
  $("cash").textContent = "$" + Math.round(state.cash);
  const spd = state.currentCar ? Math.abs((state.currentCar.fwdSpeed || 0) * 3.6) : player.speedNow * 3.6;
  $("speed").textContent = state.currentCar ? `${Math.round(spd)} km/h` : "";
  $("clock").textContent = dn.clockTxt + (player.swimming ? " · swimming" : "");
  $("phone-clock").textContent = dn.clockTxt;
  if (IS_TOUCH) {
    // dim stick/action cluster while an overlay is open (utility row stays tappable)
    const jb = $("joyBase"), tb = $("touchBtns"), ov = String(!!state.overlay);
    if (jb && jb.dataset.ov !== ov) { jb.dataset.ov = ov; jb.style.opacity = state.overlay ? "0.2" : "1"; if (tb) tb.style.opacity = jb.style.opacity; }
    const bi = $("btnInteract"), bj = $("btnJump"), bf = $("btnFire");
    const lt = state.currentCar ? "EXIT" : "E";
    if (bi && bi.textContent !== lt) bi.textContent = lt;
    const jt = state.currentCar ? "BRAKE" : "JUMP";
    if (bj && bj.textContent !== jt) bj.textContent = jt;
    if (bf) {
      const show = state.weapon === 1 && !state.currentCar;
      if (bf.classList.contains("hidden") === show) bf.classList.toggle("hidden", !show);
    }
  }
  if (readyFrames % 30 === 0) {
    const n = frameTimes.length;
    if (n) {
      const avg = frameTimes.reduce((a, b) => a + b, 0) / n;
      const mx = Math.max(...frameTimes);
      const info = renderer.info.memory;
      $("perf").textContent = `fps ${Math.round(1000 / Math.max(avg, 0.01))} · avg ${avg.toFixed(1)}ms · worst ${mx.toFixed(1)}ms\ngeom ${info.geometries} tex ${info.textures} calls ${renderer.info.render.calls}`;
    }
  }
}

// ---------- real-time loop ----------
const clock = new THREE.Clock();
function loop() {
  const dt = Math.min(clock.getDelta(), 0.05);
  const t0 = performance.now();
  if (state.started && !state.dead) step(Math.max(dt, 1 / 60));
  else if (state.started && state.dead) { /* frozen death cam, overlay handles respawn */ }
  else {
    // attract camera circling spawn behind start screen (no physics step needed pre-start? step traffic gently)
    elapsed += dt;
    const fp = spawnPt;
    const a = elapsed * 0.07;
    camera.position.set(fp.x + Math.sin(a) * 26, 12 + Math.sin(elapsed * 0.23) * 2, fp.zThree + Math.cos(a) * 26);
    camera.lookAt(fp.x, 2, fp.zThree);
    phys.timestep = 1 / 60;
    carsMgr.update(1 / 60, null, { throttle: 0, steer: 0, brake: 0 }, null);
    phys.step();
    peds.update(1 / 60, elapsed);
    interiors.update(1 / 60, elapsed);
    worldCtx.updateWater(1 / 60, elapsed);
  }
  renderer.render(scene, camera);
  const ft = performance.now() - t0;
  frameTimes.push(ft); if (frameTimes.length > 240) frameTimes.shift();
  readyFrames++;
  window.__readyFrames = readyFrames;
  if (readyFrames % 60 === 0) {
    memHistory.push({ t: elapsed, geom: renderer.info.memory.geometries, tex: renderer.info.memory.textures });
    if (memHistory.length > 40) memHistory.shift();
  }
  // audio follow
  if (audio.ctx) {
    const car = state.currentCar;
    audio.update();
    audio.setEngine(car ? (car.rpm || 0) : 0, car ? car.throttle : 0, car ? Math.abs((car.fwdSpeed || 0) * 3.6) : 0, !!car);
  }
}

// ---------- bench ----------
async function runBench() {
  const res = { errors: [...errors], stats: {}, steps: {}, perf: {}, audits: {} };
  const DT = 1 / 60;
  let simSteps = 0;
  const runSteps = async (n, inputFn, renderEvery = 0) => {
    for (let i = 0; i < n; i++) {
      const inp = inputFn(i);
      step(DT, inp);
      simSteps++;
      if (!res.firstNaN && i % 15 === 0) {
        const pp = player.pos();
        const pOk = finite(pp);
        let badCars = 0;
        for (const c of carsMgr.cars) if (!finite(c.body.translation())) badCars++;
        if (!pOk || badCars) res.firstNaN = { simStep: simSteps, playerOk: pOk, badCars, playerPos: { x: pp.x, y: pp.y, z: pp.z } };
      }
      if (renderEvery && i % renderEvery === 0) renderer.render(scene, camera);
      if (i % 120 === 119) await new Promise((r) => setTimeout(r, 0));
    }
  };
  const finite = (v) => Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
  try {
    res.stats = window.__STATS__;
    const h = (x, zN) => worldCtx.heightAt(x, zN);
    const spawn = spawnPt;

    // ground probe (terrain collider orientation audit) — step first so broadphase is populated
    for (let i = 0; i < 3; i++) { phys.timestep = 1 / 60; phys.step(); }
    res.audits.groundProbe = worldCtx.groundProbe(RAPIER);

    // 1) walk south along Ocean Drive (teleport to a verified-free spot)
    const walkSpot = findFreeSpot(spawn.x + 3, spawn.zN);
    player.setPosition(walkSpot.x, h(walkSpot.x, walkSpot.zN) + 1.4, -walkSpot.zN);
    const walkStart = { ...player.pos() };
    await runSteps(600, () => ({ wishDir: new THREE.Vector3(0, 0, 1), speedMul: 1.5 }));
    const walkEnd = player.pos();
    res.steps.walk = {
      displacement: Math.round(Math.hypot(walkEnd.x - walkStart.x, walkEnd.z - walkStart.z) * 10) / 10,
      finite: finite(walkEnd), groundedAtEnd: worldCtx.heightAt(walkEnd.x, -walkEnd.z) > -0.5,
    };

    // 2) drive: enter starter car, drive straight + weave
    const p0 = player.pos();
    enterCar(testCar, false);
    const driveStart = testCar.body.translation();
    let maxSpd = 0;
    await runSteps(1500, (i) => {
      maxSpd = Math.max(maxSpd, Math.abs(testCar.fwdSpeed || 0) * 3.6);
      return { carInput: { throttle: i < 1150 ? 0.85 : 0.2, steer: Math.sin(i * 0.01) * 0.55, brake: i >= 1150 ? 0.7 : 0, handbrake: false } };
    });
    const driveEnd = testCar.body.translation();
    res.steps.drive = {
      distance: Math.round(Math.hypot(driveEnd.x - driveStart.x, driveEnd.z - driveStart.z)),
      maxSpeedKmh: Math.round(maxSpd * 10) / 10,
      finite: finite(driveEnd),
    };
    exitCar();
    res.steps.exitCar = { playerFinite: finite(player.pos()), carFwdSpeed: Math.round(Math.abs(testCar.fwdSpeed || 0) * 10) / 10 };

    // 3) bridge drive (MacArthur-style deck over the bay)
    const bridgeSamples = worldCtx.roadSamples.filter((s) => s.y > 2.6);
    if (bridgeSamples.length > 10) {
      const s0 = bridgeSamples.reduce((a, b) => (Math.abs(b.x - 4600) < Math.abs(a.x - 4600) ? b : a));
      const s1 = bridgeSamples.reduce((a, b) => (Math.abs(b.x - (s0.x + 650)) < Math.abs(a.x - (s0.x + 650)) ? b : a));
      const car = testCar;
      car.body.setTranslation({ x: s0.x, y: s0.y + 1.0, z: -s0.zN }, true);
      const bq = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.atan2(s0.dx, -s0.dzN), 0));
      car.body.setRotation({ x: bq.x, y: bq.y, z: bq.z, w: bq.w });
      car.body.setLinvel({ x: 0, y: 0, z: 0 }); car.body.setAngvel({ x: 0, y: 0, z: 0 });
      car.body.wakeUp();
      enterCar(car, false);
      const target = new THREE.Vector3(s1.x, 0, -s1.zN);
      let bumps = 0, maxVy = 0, reached = false, prevVy = 0;
      for (let i = 0; i < 3600; i++) {
        const inp = carsMgr.aiInput(car, DT, target);
        step(DT, { carInput: inp });
        simSteps++;
        const vy = car.body.linvel().y;
        maxVy = Math.max(maxVy, Math.abs(vy));
        if (Math.abs(vy - prevVy) > 3.2 && Math.abs(vy) > 1.6) bumps++;
        prevVy = vy;
        const cp = car.body.translation();
        if (cp.x > s1.x - 40) { reached = true; break; }
        if (i % 120 === 119) await new Promise((r) => setTimeout(r, 0));
      }
      const ep = car.body.translation();
      res.steps.bridge = {
        startX: Math.round(s0.x), targetX: Math.round(s1.x), endX: Math.round(ep.x),
        reached, bumps, maxVy: Math.round(maxVy * 10) / 10, finite: finite(ep),
      };
      exitCar();
    } else res.steps.bridge = { note: "no elevated samples found" };

    // 4) swim out + climb back to beach (search east ocean, then west bay)
    let waterPt = null, waterZN = spawn.zN;
    outer: for (const dzOff of [0, 300, -300, 600, -600, 900, -900]) {
      for (let x = spawn.x + 200; x < worldCtx.data.size[0] - 20; x += 12) {
        if (h(x, spawn.zN + dzOff) < -2.5) { waterPt = x; waterZN = spawn.zN + dzOff; break outer; }
      }
      for (let x = spawn.x - 200; x > 60; x -= 12) {
        if (h(x, spawn.zN + dzOff) < -2.5) { waterPt = x; waterZN = spawn.zN + dzOff; break outer; }
      }
    }
    if (waterPt) {
      let swimSpot = null;
      for (const dz of [0, 12, -12, 24, -24, 40, -40]) {
        if (pointFree(waterPt, waterZN + dz, worldCtx.waterY + 0.6)) { swimSpot = { x: waterPt, zN: waterZN + dz }; break; }
      }
      if (swimSpot) player.setPosition(swimSpot.x, worldCtx.waterY + 1.2, -swimSpot.zN);
      // nearest land direction (climb-out target); swim out opposite, then back
      const landDist = (dir) => { for (let d = 12; d < 900; d += 6) { if (h(swimSpot.x + dir * d, swimSpot.zN) > -0.5) return d; } return 1e9; };
      const climbDir = landDist(1) < landDist(-1) ? 1 : -1;
      let sawSwim = false;
      await runSteps(240, () => { if (player.swimming) sawSwim = true; return { wishDir: new THREE.Vector3(-climbDir, 0, 0), speedMul: 1 }; });
      sawSwim = sawSwim || player.swimming;
      let climbed = false;
      for (let i = 0; i < 3600; i++) {
        step(DT, { wishDir: new THREE.Vector3(climbDir, 0, 0), speedMul: 1 });
        simSteps++;
        const pp = player.pos();
        if (!player.swimming && h(pp.x, -pp.z) > -0.5) { climbed = true; break; }
        if (i % 120 === 119) await new Promise((r) => setTimeout(r, 0));
      }
      res.steps.swim = { sawSwimming: sawSwim, climbedOut: climbed, finite: finite(player.pos()) };
    } else res.steps.swim = { note: "no deep water found east of spawn" };

    // 4b) shop entry: walk through every shop door from outside (ghost-collider regression).
    // Places the player 7m out along the door normal, then steers wishDir at the interact
    // point inside, then back out. Fails if a suppressed building collider remains.
    {
      const results = [];
      for (const site of interiors.sites) {
        const ip = site.interactPoint;
        const ox = Math.sin(site.yaw), oz = Math.cos(site.yaw);
        const out = { x: ip.x + ox * 7, z: ip.z + oz * 7 };
        player.setPosition(out.x, h(out.x, -out.z) + 1.2, out.z);
        await runSteps(60, () => ({ wishDir: new THREE.Vector3(0, 0, 0), speedMul: 1 }));
        const walkToward = (tx, tz) => {
          const pp = player.pos();
          const dx = tx - pp.x, dz = tz - pp.z;
          const l = Math.hypot(dx, dz) || 1;
          return { wishDir: new THREE.Vector3(dx / l, 0, dz / l), speedMul: 1 };
        };
        await runSteps(900, () => walkToward(ip.x, ip.z));
        const ep = player.pos();
        const endDistIn = Math.hypot(ep.x - ip.x, ep.z - ip.z);
        await runSteps(900, () => walkToward(out.x, out.z));
        const op = player.pos();
        const endDistOut = Math.hypot(op.x - out.x, op.z - out.z);
        results.push({
          shop: site.name, suppressed: site.buildingIndex,
          entered: endDistIn < 2.2, endDistIn: Math.round(endDistIn * 10) / 10,
          exited: endDistOut < 2.6, endDistOut: Math.round(endDistOut * 10) / 10,
          finite: finite(ep),
        });
      }
      res.steps.shopEntry = { allEntered: results.length === interiors.sites.length && results.every((r) => r.entered && r.exited && r.finite), sites: results };
    }

    // 5) collision: ram a big building, ensure no pass-through / NaN
    {
      let target = null;
      for (const b of worldCtx.data.buildings) {
        if (b[2] > 22 && b[3] > 16) { target = b; break; }
      }
      if (target) {
        const [cx, czN, w, d, bh, rot] = target;
        const dirx = Math.cos(rot), dirzN = Math.sin(rot);
        let sx = cx + dirx * (w / 2 + 26), szN = czN + dirzN * (w / 2 + 26);
        for (let back = 0; back < 30 && !pointFree(sx, szN, h(sx, szN) + 1.0); back += 3) {
          sx -= dirx * 3; szN -= dirzN * 3;
        }
        const car = carsMgr.spawnCar({ x: sx, zN: szN, yaw: Math.atan2(-dirx, dirzN) + Math.PI, y: h(sx, szN) + 1.0 });
        const yaw = Math.atan2(-dirx, -(dirzN));
        const cq = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0));
        car.body.setRotation({ x: cq.x, y: cq.y, z: cq.z, w: cq.w });
        car.body.setLinvel({ x: Math.sin(yaw) * 20, y: 0, z: Math.cos(yaw) * 20 });
        car.body.wakeUp();
        await runSteps(420, () => ({ wishDir: new THREE.Vector3(0, 0, 1), speedMul: 0 }));
        const ep = car.body.translation();
        const distC = Math.hypot(ep.x - cx, ep.z + czN);
        const halfDiag = Math.hypot(w, d) / 2;
        res.steps.collision = {
          endDistToCenter: Math.round(distC * 10) / 10,
          halfDiag: Math.round(halfDiag * 10) / 10,
          noPassThrough: distC > halfDiag * 0.72,
          finite: finite(ep) && Number.isFinite(car.body.linvel().x),
        };
        scene.remove(car.group); phys.removeRigidBody(car.body);
        carsMgr.cars = carsMgr.cars.filter((c) => c !== car);
      }
    }

    // 6) UI states cannot freeze player physics
    {
      const results = {};
      for (const ov of ["pause", "map", "phone", "wheel"]) {
        setOverlay(ov);
        const before = { ...player.pos() };
        await runSteps(60, () => ({ wishDir: new THREE.Vector3(1, 0, 0), speedMul: 1 }));
        const after = player.pos();
        results[ov] = { finite: finite(after), movedWhileOpen: Math.hypot(after.x - before.x, after.z - before.z) > 0.01 };
        closeOverlays();
      }
      await runSteps(60, () => ({ wishDir: new THREE.Vector3(1, 0, 0), speedMul: 1 }));
      results.afterCloseFinite = finite(player.pos());
      res.steps.uiStates = results;
    }

    // 7) building overlap audit (approx via OBB centroid circles in spatial hash)
    {
      const cell = 60, map = new Map();
      const bs = worldCtx.data.buildings;
      bs.forEach((b, i) => {
        const k = `${Math.floor(b[0] / cell)},${Math.floor(b[1] / cell)}`;
        if (!map.has(k)) map.set(k, []);
        map.get(k).push(i);
      });
      let pairs = 0, overlaps = 0;
      const obbOverlap = (a, b) => {
        // 2D OBB SAT: a,b = [cx, czN, w, d, h, rot]
        const axes = [];
        for (const r of [a[5], b[5]]) { axes.push([Math.cos(r), Math.sin(r)]); axes.push([-Math.sin(r), Math.cos(r)]); }
        const dx = b[0] - a[0], dz = b[1] - a[1];
        const proj = (o, ax) => (o[2] / 2) * Math.abs(ax[0] * Math.cos(o[5]) + ax[1] * Math.sin(o[5])) + (o[3] / 2) * Math.abs(-ax[0] * Math.sin(o[5]) + ax[1] * Math.cos(o[5]));
        for (const ax of axes) {
          if (Math.abs(dx * ax[0] + dz * ax[1]) > proj(a, ax) + proj(b, ax)) return false;
        }
        return true;
      };
      for (let i = 0; i < bs.length; i++) {
        const a = bs[i];
        const cx = Math.floor(a[0] / cell), cz = Math.floor(a[1] / cell);
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
          for (const j of map.get(`${cx + dx},${cz + dz}`) || []) {
            if (j <= i) continue;
            const b = bs[j];
            const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
            if (d > (Math.hypot(a[2], a[3]) + Math.hypot(b[2], b[3])) / 2 + 2) continue;
            pairs++;
            if (obbOverlap(a, b)) overlaps++;
          }
        }
      }
      res.audits.buildingOverlapsApprox = { pairsChecked: pairs, potentialOverlaps: overlaps };
    }

    // 8) render/perf sample at scenic view (software renderer in this VM; real GPU will differ)
    {
      player.setPosition(spawnPt.x, h(spawnPt.x, spawnPt.zN) + 1.4, spawnPt.zThree);
      camYaw = Math.PI * 0.82;
      camera.position.set(spawnPt.x - 14, h(spawnPt.x, spawnPt.zN) + 9, spawnPt.zThree + 22);
      camera.lookAt(spawnPt.x + 24, 2, spawnPt.zThree - 30);
      const times = [];
      for (let i = 0; i < 10; i++) {
        const t0 = performance.now();
        renderer.render(scene, camera);
        times.push(performance.now() - t0);
        await new Promise((r) => setTimeout(r, 30));
      }
      const mem = renderer.info.memory;
      res.perf = {
        renderMsAvg: Math.round((times.reduce((a, b) => a + b, 0) / times.length) * 10) / 10,
        renderMsMax: Math.round(Math.max(...times) * 10) / 10,
        geometries: mem.geometries, textures: mem.textures,
        calls: renderer.info.render.calls, triangles: renderer.info.render.triangles,
        note: "SwiftShader software rendering in this VM; numbers are a floor, real GPUs will be far faster.",
      };
      res.simSteps = simSteps;
    }
    res.errors = [...errors];
    res.ok = errors.length === 0 && res.audits.groundProbe.maxErr < 1.5 && res.audits.groundProbe.misses <= Math.max(2, res.audits.groundProbe.checked * 0.02) && res.steps.walk?.finite && res.steps.bridge?.finite && res.steps.shopEntry?.allEntered && !res.firstNaN;
  } catch (e) {
    res.ok = false;
    res.crash = String(e.stack || e);
    errors.push(res.crash);
  }
  finishBench(res);
}
function finishBench(res) {
  const el = $("bench-results");
  el.classList.remove("hidden");
  el.textContent = "BENCH_RESULTS " + JSON.stringify(res, null, 1);
  document.title = res.ok ? "BENCH_PASS" : "BENCH_DONE";
  window.__BENCH__ = res;
  window.__ready = true;
  // leave a scenic frame rendered for screenshots
  try {
    camera.position.set(spawnPt.x - 16, 14, spawnPt.zThree + 34);
    camera.lookAt(spawnPt.x + 30, 2, spawnPt.zThree - 40);
    renderer.render(scene, camera);
  } catch {}
}

boot().catch((e) => {
  errors.push("boot: " + (e.stack || e));
  const el = $("bench-results");
  if (el) { el.classList.remove("hidden"); el.textContent = "BOOT_ERROR " + (e.stack || e); }
  document.title = "BOOT_ERROR";
  console.error(e);
});
