// Live play-test against the DEPLOYED build: real keyboard/mouse input via Puppeteer.
// Menu -> Play click -> walk (closed-loop steering key presses) -> E enter car ->
// drive -> exit -> map/phone/pause overlays -> pistol shots (wanted) -> walk into shop.
// __GTA__ is used read-only for position/state assertions and one explicit interior
// placement (same spot the ?shot=1 interior view uses); all movement is keyboard input.
import puppeteer from "puppeteer-core";
import { mkdir, writeFile } from "node:fs/promises";

const BASE = process.env.BASE || "https://wahyunawaf-ux.github.io/claude-gta/";
const OUT = new URL("./shots-live/", import.meta.url).pathname;
await mkdir(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
const steps = {};
const browser = await puppeteer.launch({
  executablePath: "/usr/bin/chromium",
  headless: "new",
  protocolTimeout: 1200000,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--enable-unsafe-swiftshader",
    "--use-angle=swiftshader", "--mute-audio", "--window-size=1280,720"],
});
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 720 });
page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text().slice(0, 300)); });
page.on("pageerror", (e) => errors.push("pageerror: " + String(e.stack || e).slice(0, 400)));
page.on("requestfailed", (r) => errors.push("reqfail: " + r.url().slice(0, 160)));

const pressed = new Set();
async function setKeys(want) {
  for (const k of [...pressed]) if (!want.has(k)) { await page.keyboard.up(k); pressed.delete(k); }
  for (const k of want) if (!pressed.has(k)) { await page.keyboard.down(k); pressed.add(k); }
}
const releaseAll = () => setKeys(new Set());
async function tap(k) { await releaseAll(); await page.keyboard.down(k); await sleep(120); await page.keyboard.up(k); await sleep(150); }

const state = () => page.evaluate(() => {
  const G = window.__GTA__; if (!G) return null;
  const p = G.player.pos();
  const car = G.testCar.body.translation();
  const q = G.testCar.body.rotation();
  const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.z * q.z));
  const site = G.interiors.sites[0];
  return {
    player: { x: p.x, y: p.y, z: p.z }, swimming: !!G.player.swimming,
    inCar: !!G.state.currentCar, wanted: G.state.wanted, cash: G.state.cash,
    weapon: G.state.weapon, overlay: G.state.overlay, started: G.state.started, shotsFired: G.state.shotsFired,
    car: { x: car.x, y: car.y, z: car.z, yaw, fwdSpeed: G.testCar.fwdSpeed || 0 },
    spawn: G.spawnPt,
    site0: site ? { name: site.name, x: site.x, zN: site.zN, yaw: site.yaw,
      interact: site.interactPoint || null } : null,
    wantedHud: document.querySelector("#wanted")?.textContent || "",
    prompt: document.querySelector("#prompt")?.textContent || "",
  };
});
const shot = async (name) => { await page.screenshot({ path: OUT + name }); console.log("shot", name); };

async function calibrateBasis() {
  // Empirically learn W and D movement directions (camera-relative basis).
  // Must run in OPEN space: against a wall the slide/along-wall component corrupts fwd.
  const norm = (v) => { const l = Math.hypot(v.x, v.z); return l > 0.05 ? { x: v.x / l, z: v.z / l } : null; };
  const p0 = (await state()).player;
  await setKeys(new Set(["w"])); await sleep(1000); await releaseAll(); await sleep(300);
  const p1 = (await state()).player;
  await setKeys(new Set(["d"])); await sleep(1000); await releaseAll(); await sleep(300);
  const p2 = (await state()).player;
  const fwd = norm({ x: p1.x - p0.x, z: p1.z - p0.z }) || { x: 0, z: 1 };
  const rightRaw = norm({ x: p2.x - p1.x, z: p2.z - p1.z });
  // orthogonalize measured right against fwd (guards against wall-slide contamination)
  const dot = rightRaw ? rightRaw.x * fwd.x + rightRaw.z * fwd.z : 0;
  const right = rightRaw ? norm({ x: rightRaw.x - fwd.x * dot, z: rightRaw.z - fwd.z * dot }) : { x: -fwd.z, z: fwd.x };
  return {
    fwd,
    right: right || { x: -fwd.z, z: fwd.x },
    walkCalibMeters: [Math.hypot(p1.x - p0.x, p1.z - p0.z), Math.hypot(p2.x - p1.x, p2.z - p1.z)],
  };
}

async function walkTo(getTarget, tol, timeoutMs, label, fixedBasis = null) {
  let basis = fixedBasis || (await calibrateBasis());
  const t0 = Date.now(); let lastPos = null, dist = 1e9;
  let watchPos = null, watchT = Date.now(), recalibrations = 0;
  while (Date.now() - t0 < timeoutMs) {
    const s = await state(); if (!s) break;
    const t = await getTarget(s);
    const dx = t.x - s.player.x, dz = t.z - s.player.z;
    dist = Math.hypot(dx, dz); lastPos = s.player;
    if (dist <= tol) break;
    // stuck detection: no movement for 4s while trying -> recalibrate basis once/twice
    if (!watchPos || Math.hypot(s.player.x - watchPos.x, s.player.z - watchPos.z) > 0.15) {
      watchPos = { x: s.player.x, z: s.player.z }; watchT = Date.now();
    } else if (!fixedBasis && Date.now() - watchT > 4000 && recalibrations < 3) {
      recalibrations++;
      basis = await calibrateBasis();
      watchPos = { x: s.player.x, z: s.player.z }; watchT = Date.now();
      continue;
    }
    const f = dx * basis.fwd.x + dz * basis.fwd.z;
    const r = dx * basis.right.x + dz * basis.right.z;
    const want = new Set();
    if (f > 0.5) want.add("w"); else if (f < -0.5) want.add("s");
    if (r > 0.5) want.add("d"); else if (r < -0.5) want.add("a");
    await setKeys(want);
    await sleep(200);
  }
  await releaseAll(); await sleep(300);
  return { label, reached: dist <= tol, endDist: Math.round(dist * 10) / 10, endPos: lastPos, basis, recalibrations };
}

try {
  console.log("BASE", BASE);
  await page.goto(BASE, { waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => window.__GTA__ && document.querySelector("#playBtn"), { timeout: 600000, polling: 500 });
  await page.waitForFunction(() => window.__readyFrames >= 12, { timeout: 600000, polling: 500 });
  await shot("play-00-menu.png");

  // --- Play button (real click) ---
  await page.click("#playBtn");
  await sleep(1500);
  const s0 = await state();
  steps.start = { started: s0.started, playerStart: s0.player };
  await shot("play-01-spawn.png");

  // --- Walk to the starter orange coupe, press E ---
  const walkCar = await walkTo((s) => ({ x: s.car.x, z: s.car.z }), 3.2, 70000, "walkToCar");
  steps.walkToCar = walkCar;
  await shot("play-02-at-car.png");
  await tap("e");
  await sleep(800);
  const sCar = await state();
  steps.enterCar = { inCar: sCar.inCar };
  await shot("play-03-in-car.png");

  // --- Drive: hold W, sample speed/position, gentle steer taps, brake to stop ---
  if (sCar.inCar) {
    const driveStart = (await state()).car;
    await setKeys(new Set(["w"]));
    let maxSpd = 0; const samples = [];
    for (let i = 0; i < 14; i++) {
      await sleep(500);
      const s = await state();
      maxSpd = Math.max(maxSpd, Math.abs(s.car.fwdSpeed) * 3.6);
      samples.push({ x: Math.round(s.car.x), z: Math.round(s.car.z), kmh: Math.round(Math.abs(s.car.fwdSpeed) * 3.6) });
      if (i === 6) await shot("play-04-driving.png");
    }
    const yawBeforeSteer = (await state()).car.yaw;
    await setKeys(new Set(["w", "a"])); await sleep(600);
    await setKeys(new Set(["w", "d"])); await sleep(600);
    await setKeys(new Set(["w"])); await sleep(1200);
    const steerEnd = await state();
    // brake: handbrake first (no reverse engagement), then short S pulses until slow
    await setKeys(new Set(["Space"])); await sleep(2500); await releaseAll();
    // S = brake while moving forward (switches to reverse only near standstill);
    // hold in a loop, checking speed (SwiftShader slow-mo needs more real seconds).
    await setKeys(new Set(["s"]));
    for (let i = 0; i < 10; i++) {
      await sleep(900);
      if (Math.abs((await state()).car.fwdSpeed) < 1.6) break;
    }
    await releaseAll(); await sleep(400);
    const driveEnd = (await state()).car;
    steps.drive = {
      startPos: { x: Math.round(driveStart.x), z: Math.round(driveStart.z) },
      endPos: { x: Math.round(driveEnd.x), z: Math.round(driveEnd.z) },
      distance: Math.round(Math.hypot(driveEnd.x - driveStart.x, driveEnd.z - driveStart.z)),
      maxSpeedKmh: Math.round(maxSpd),
      endSpeedKmh: Math.round(Math.abs(driveEnd.fwdSpeed) * 3.6),
      yawChangeSteerRad: Math.round((steerEnd.car.yaw - yawBeforeSteer) * 100) / 100,
      hadMovement: samples.some((s) => s.kmh > 3),
      samples,
    };
    await shot("play-05-after-drive.png");
    await tap("e"); await sleep(900);
    const sOut = await state();
    steps.exitCar = { inCar: sOut.inCar, player: sOut.player };
  }

  // --- Overlays: map / phone / pause (real keys) ---
  await tap("m"); await sleep(800);
  steps.mapOverlay = { overlay: (await state()).overlay };
  await shot("play-06-map.png");
  await tap("m"); await sleep(400);
  await tap("p"); await sleep(800);
  steps.phoneOverlay = { overlay: (await state()).overlay };
  await shot("play-07-phone.png");
  await tap("p"); await sleep(400);
  await tap("Escape"); await sleep(800);
  steps.pauseOverlay = { overlay: (await state()).overlay };
  await shot("play-08-pause.png");
  await tap("Escape"); await sleep(400);
  steps.overlaysClosed = (await state()).overlay;

  // --- Wanted: pistol out, fire real clicks at canvas ---
  const cashBeforeShots = (await state()).cash;
  await tap("2"); await sleep(500);
  const wBefore = (await state()).wanted;
  const shotLog = [];
  for (let i = 0; i < 10; i++) {
    const before = (await state()).shotsFired;
    await page.mouse.click(700, 340); await sleep(2000);
    const afterS = await state();
    shotLog.push({ click: i + 1, shotsFiredDelta: afterS.shotsFired - before, wanted: Math.round(afterS.wanted * 100) / 100 });
  }
  await sleep(700);
  const sW = await state();
  steps.wanted = { before: wBefore, after: sW.wanted, hud: sW.wantedHud, cashBefore: cashBeforeShots, shotLog };
  await shot("play-09-wanted.png");
  await tap("1"); await sleep(300);

  // --- Enter a shop: place just outside its door (as ?shot interior view does),
  //     then WALK in with keyboard, try a purchase with E ---
  const shopInfo = await page.evaluate(() => {
    const G = window.__GTA__; const site = G.interiors.sites[0];
    const ip = site.interactPoint; const c = { x: site.x, z: -site.zN };
    // Door outward normal = group local +z rotated by site.yaw: (sin(yaw), cos(yaw)).
    // (Using center->interact direction instead aims ~29° off the door line and hits the wall.)
    const ox = Math.sin(site.yaw), oz = Math.cos(site.yaw);
    const outside = { x: ip.x + ox * 7.0, z: ip.z + oz * 7.0 }; // open space for basis calibration
    const y = G.worldCtx.heightAt(outside.x, -outside.z) + 1.2;
    G.player.setPosition(outside.x, y, outside.z);
    return { name: site.name, outside, interact: ip, center: c, outward: { x: ox, z: oz } };
  });
  await sleep(900);
  const preDoor = { x: shopInfo.interact.x + shopInfo.outward.x * 1.1, z: shopInfo.interact.z + shopInfo.outward.z * 1.1 };
  const leg1 = await walkTo(() => preDoor, 0.7, 60000, "walkToDoor");
  const walkIn = await walkTo(() => ({ x: shopInfo.interact.x, z: shopInfo.interact.z }), 0.5, 60000, "walkIntoShop", leg1.basis);
  // step deeper toward the counter so we're well inside the 5.5m buy radius from shop center
  const walkCounter = await walkTo(() => ({ x: shopInfo.center.x, z: shopInfo.center.z }), 2.2, 60000, "walkToCounter", leg1.basis);
  steps.walkIntoShop = { legToDoor: leg1, legInside: walkIn, legCounter: walkCounter, shop: shopInfo.name };
  await shot("play-10-shop-inside.png");
  const insidePos = (await state()).player;
  const distToCenter = Math.hypot(insidePos.x - shopInfo.center.x, insidePos.z - shopInfo.center.z);
  const cashBeforeBuy = (await state()).cash;
  await tap("e"); await sleep(1000);
  const afterBuy = await state();
  steps.shopBuy = { distToCenter: Math.round(distToCenter * 10) / 10, cashBefore: cashBeforeBuy, cashAfter: afterBuy.cash, prompt: afterBuy.prompt };
  await shot("play-11-shop-buy.png");
  // Rob: hold E at the counter (~1.3 sim-seconds). Slow-motion SwiftShader => hold generously.
  const cashBeforeRob = (await state()).cash;
  const wantedBeforeRob = (await state()).wanted;
  await page.keyboard.down("e"); pressed.add("e");
  // Hold until the robbery completes (poll). Interior SwiftShader may run sim-time
  // at a small fraction of realtime, so a fixed hold duration is unreliable.
  let robDone = false; const robT0 = Date.now();
  while (Date.now() - robT0 < 60000) {
    await sleep(1000);
    const s = await state();
    if (s.cash > cashBeforeRob || s.wanted >= wantedBeforeRob + 1.5) { robDone = true; break; }
  }
  const robHeldMs = Date.now() - robT0;
  await releaseAll(); await sleep(300);
  const afterRob = await state();
  steps.shopRob = { completed: robDone, heldMs: robHeldMs, cashBefore: cashBeforeRob, cashAfter: afterRob.cash, wantedBefore: wantedBeforeRob, wantedAfter: afterRob.wanted, prompt: afterRob.prompt };
  await shot("play-11b-shop-rob.png");
  const walkOut = await walkTo(() => ({ x: shopInfo.outside.x, z: shopInfo.outside.z }), 2.0, 60000, "walkOutShop", walkIn.basis);
  steps.walkOutShop = walkOut;
  await shot("play-12-shop-out.png");

  const fin = await state();
  steps.final = {
    playerFinite: Number.isFinite(fin.player.x) && Number.isFinite(fin.player.y) && Number.isFinite(fin.player.z),
    player: fin.player, wanted: fin.wanted, cash: fin.cash,
  };
} catch (e) {
  steps.fatal = String(e.stack || e).slice(0, 800);
  try { await shot("play-99-fatal.png"); } catch {}
} finally {
  try { await releaseAll(); } catch {}
  await writeFile(new URL("../play-live-report.json", import.meta.url).pathname,
    JSON.stringify({ base: BASE, generatedAt: new Date().toISOString(), steps, errors }, null, 2));
  console.log("REPORT", JSON.stringify({ steps, errors: errors.slice(0, 12) }, null, 1).slice(0, 6000));
  await browser.close();
}
