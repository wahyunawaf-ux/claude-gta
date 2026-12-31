// Mobile play-test: touch emulation (joystick drags, taps on touch buttons) against BASE.
// Covers: responsive menu, tap Play, analog stick walking, E-button enter car,
// stick driving, MAP utility button + screenshot, GUN/FIRE buttons, landscape layout.
import puppeteer from "puppeteer-core";
import { mkdir, writeFile } from "node:fs/promises";

const BASE = process.env.BASE || "http://127.0.0.1:5173/";
const TARGET = BASE + (BASE.includes("?") ? "&" : "?") + "touch=1";
const OUT = new URL("./shots-mobile/", import.meta.url).pathname;
await mkdir(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
const results = {};

const browser = await puppeteer.launch({
  executablePath: "/usr/bin/chromium",
  headless: "new",
  protocolTimeout: 1200000,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--enable-unsafe-swiftshader",
    "--use-angle=swiftshader", "--mute-audio", "--window-size=500,900"],
});
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text().slice(0, 250)); });
page.on("pageerror", (e) => errors.push("pageerror: " + String(e.stack || e).slice(0, 350)));
page.on("requestfailed", (r) => errors.push("reqfail: " + r.url().slice(0, 150)));

const shot = async (name) => { await page.screenshot({ path: OUT + name }); console.log("shot", name); };
const snap = () => page.evaluate(() => {
  const G = window.__GTA__; if (!G) return null;
  const p = G.player.pos();
  const car = G.testCar.body.translation();
  return {
    player: { x: p.x, y: p.y, z: p.z },
    car: { x: car.x, z: car.z, fwdSpeed: G.testCar.fwdSpeed || 0 },
    inCar: !!G.state.currentCar, started: G.state.started, overlay: G.state.overlay,
    weapon: G.state.weapon, shotsFired: G.state.shotsFired,
    touchClass: document.body.classList.contains("touch"),
    touchuiHidden: document.querySelector("#touchui")?.classList.contains("hidden"),
    fireHidden: document.querySelector("#btnFire")?.classList.contains("hidden"),
    interactLabel: document.querySelector("#btnInteract")?.textContent,
    jumpLabel: document.querySelector("#btnJump")?.textContent,
    vw: innerWidth, vh: innerHeight,
  };
});
// Raw CDP touch dispatch (puppeteer-core's touchscreen.tap is broken on this build)
const cdp = await page.createCDPSession();
const touchEvent = (type, pts = []) => cdp.send("Input.dispatchTouchEvent", {
  type,
  modifiers: 0,
  touchPoints: pts.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y), radiusX: 0.5, radiusY: 0.5, force: 0.5, id: p.id ?? 1 })),
});
const rectOf = (sel) => page.evaluate((s) => {
  const el = document.querySelector(s); if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom };
}, sel);
const centerOf = async (sel) => {
  // getBoundingClientRect can briefly return NaN right after a screenshot under emulation; retry.
  for (let i = 0; i < 8; i++) {
    const r = await rectOf(sel);
    if (r && Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.w) && Number.isFinite(r.h)) {
      return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
    }
    await sleep(300);
  }
  return null;
};
async function tapSel(sel) {
  const c = await centerOf(sel);
  console.log("tap", sel, JSON.stringify(c), typeof c?.x, typeof c?.y);
  if (!c) throw new Error("no rect for " + sel);
  await touchEvent("touchStart", [{ x: c.x, y: c.y, id: 1 }]);
  await sleep(80);
  await touchEvent("touchEnd", []);
  await sleep(350);
}
// Hold the joystick toward (dx,dy) screen offset from base center for durationMs.
async function holdStick(dx, dy, durationMs) {
  const c = await centerOf("#joyBase");
  if (!c) throw new Error("no joystick");
  await touchEvent("touchStart", [{ x: c.x, y: c.y, id: 2 }]);
  await touchEvent("touchMove", [{ x: c.x + dx, y: c.y + dy, id: 2 }]);
  const t0 = Date.now();
  while (Date.now() - t0 < durationMs) {
    await touchEvent("touchMove", [{ x: c.x + dx, y: c.y + dy, id: 2 }]);
    await sleep(300);
  }
  await touchEvent("touchEnd", []);
  await sleep(300);
}

try {
  console.log("URL", TARGET);
  await page.goto(TARGET, { waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => window.__GTA__ && document.querySelector("#playBtn"), { timeout: 600000, polling: 500 });
  await page.waitForFunction(() => window.__readyFrames >= 10, { timeout: 600000, polling: 500 });

  const s0 = await snap();
  results.boot = { touchClass: s0.touchClass, vw: s0.vw, vh: s0.vh, touchuiHiddenBeforePlay: s0.touchuiHidden };
  const pbMenu = await rectOf("#playBtn");
  results.menuPlayBtn = { ...pbMenu, inView: pbMenu && pbMenu.x >= 0 && pbMenu.right <= s0.vw + 1 && pbMenu.y >= 0 && pbMenu.bottom <= s0.vh + 1 };
  await shot("mob-00-menu.png");

  // Tap Play (real touch tap)
  await tapSel("#playBtn");
  await sleep(1500);
  results.afterPlay = await snap();
  await shot("mob-01-spawn.png");

  // Joystick walk: push up (camera forward) for ~3s
  const pBefore = (await snap()).player;
  await holdStick(0, -44, 3000);
  const pAfter = (await snap()).player;
  results.stickWalk = {
    before: { x: Math.round(pBefore.x * 10) / 10, z: Math.round(pBefore.z * 10) / 10 },
    after: { x: Math.round(pAfter.x * 10) / 10, z: Math.round(pAfter.z * 10) / 10 },
    displacement: Math.round(Math.hypot(pAfter.x - pBefore.x, pAfter.z - pBefore.z) * 10) / 10,
  };
  await shot("mob-02-stick-walk.png");

  // Place beside the starter car (same spot debug tools use), tap on-screen E button
  const spot = await page.evaluate(() => {
    const G = window.__GTA__;
    const c = G.testCar.body.translation();
    const s = G.findFreeSpot(c.x - 2.5, -c.z);
    G.player.setPosition(s.x, G.worldCtx.heightAt(s.x, s.zN) + 1.2, -s.zN);
    return s;
  });
  await sleep(1200);
  await tapSel("#btnInteract");
  await sleep(900);
  results.enterCarBtn = { placedNear: spot, inCar: (await snap()).inCar };
  await shot("mob-03-in-car.png");

  // Drive with stick up
  const cBefore = (await snap()).car;
  await holdStick(0, -44, 4000);
  const cAfterS = await snap();
  results.stickDrive = {
    startPos: { x: Math.round(cBefore.x), z: Math.round(cBefore.z) },
    curPos: { x: Math.round(cAfterS.car.x), z: Math.round(cAfterS.car.z) },
    curSpeedKmh: Math.round(Math.abs(cAfterS.car.fwdSpeed) * 3.6),
    displacement: Math.round(Math.hypot(cAfterS.car.x - cBefore.x, cAfterS.car.z - cBefore.z) * 10) / 10,
    interactLabelInCar: cAfterS.interactLabel, jumpLabelInCar: cAfterS.jumpLabel,
  };
  await shot("mob-04-driving.png");
  // brake via stick down, then exit via button
  await holdStick(0, 40, 2500);
  await tapSel("#btnInteract");
  await sleep(900);
  results.exitCarBtn = { inCar: (await snap()).inCar };

  // MAP utility button
  await tapSel('#touchUtils button[data-act="map"]');
  await sleep(900);
  results.mapBtn = { overlay: (await snap()).overlay };
  await shot("mob-05-map.png");
  await tapSel('#touchUtils button[data-act="map"]');
  await sleep(600);
  results.mapClosed = { overlay: (await snap()).overlay };

  // GUN toggle -> FIRE button appears -> tap FIRE
  await tapSel('#touchUtils button[data-act="weapon"]');
  await sleep(700);
  const wS = await snap();
  results.weaponBtn = { weapon: wS.weapon, fireHidden: wS.fireHidden };
  const shotsBefore = wS.shotsFired;
  for (let i = 0; i < 3; i++) { await tapSel("#btnFire"); await sleep(800); }
  const fired = (await snap()).shotsFired - shotsBefore;
  results.fireBtn = { shotsFiredDelta: fired };
  await shot("mob-06-fire.png");

  // Landscape layout check
  await page.setViewport({ width: 844, height: 390, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await sleep(1200);
  const joyR = await rectOf("#joyBase"), intR = await rectOf("#btnInteract"), mmR = await rectOf("#minimap");
  const inView = (r) => !!r && r.x >= -1 && r.y >= -1 && r.right <= 845 && r.bottom <= 391;
  results.landscape = { vw: 844, vh: 390, joyInView: inView(joyR), interactInView: inView(intR), minimapInView: inView(mmR) };
  await shot("mob-07-landscape.png");

  results.final = await snap();
} catch (e) {
  results.fatal = String(e.stack || e).slice(0, 800);
  try { await shot("mob-99-fatal.png"); } catch {}
} finally {
  await writeFile(new URL("../mobile-report.json", import.meta.url).pathname,
    JSON.stringify({ base: BASE, generatedAt: new Date().toISOString(), results, errors }, null, 2));
  console.log("MOBILE REPORT", JSON.stringify({ results, errors: errors.slice(0, 10) }, null, 1).slice(0, 5000));
  await browser.close();
}
