import puppeteer from "puppeteer-core";

const browser = await puppeteer.launch({
  executablePath: "/usr/bin/chromium",
  headless: "new",
  protocolTimeout: 600000,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--mute-audio", "--window-size=640,360"],
});
const page = await browser.newPage();
await page.setViewport({ width: 640, height: 360 });
page.on("pageerror", (e) => console.log("PAGEERROR", String(e).slice(0, 300)));
await page.goto("http://127.0.0.1:5174/?shot=1", { waitUntil: "load", timeout: 120000 });
await page.waitForFunction(() => window.__GTA__, { timeout: 180000, polling: 300 });
console.log("booted");

const result = await page.evaluate(async () => {
  const G = window.__GTA__;
  const finite3 = (v) => Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
  async function trial(label, inputFn, n) {
    const badCars0 = G.carsMgr.cars.filter((c) => !finite3(c.body.translation())).length;
    let firstBad = null;
    for (let i = 0; i < n; i++) {
      G.step(1 / 60, inputFn(i));
      if (i % 10 === 0) {
        const pp = G.player.pos();
        const mv = G.player.controller.computedMovement();
        let badCars = 0, firstBadCar = null;
        for (const c of G.carsMgr.cars) {
          if (!finite3(c.body.translation()) || !finite3(c.body.linvel())) { badCars++; if (!firstBadCar) firstBadCar = c.kind; }
        }
        if (!finite3(pp) || badCars) {
          firstBad = {
            i, label, badCars0, badCars, firstBadCar,
            playerPos: { x: pp.x, y: pp.y, z: pp.z },
            mv: { x: mv?.x, y: mv?.y, z: mv?.z },
            vel: { x: G.player.velocity.x, y: G.player.velocity.y, z: G.player.velocity.z },
            grounded: G.player.grounded, swimming: G.player.swimming,
          };
          break;
        }
      }
      if (i % 120 === 119) await new Promise((r) => setTimeout(r, 0));
    }
    const pp = G.player.pos();
    return { label, firstBad, endFinite: finite3(pp), endPos: { x: Math.round(pp.x), y: Math.round(pp.y * 10) / 10, z: Math.round(pp.z) } };
  }
  const out = [];
  out.push(await trial("idle", () => ({ wishDir: { x: 0, y: 0, z: 0 }, speedMul: 1 }), 600));
  out.push(await trial("walk-south", () => ({ wishDir: { x: 0, y: 0, z: 1 }, speedMul: 1.5 }), 600));
  // replicate bench: teleport to findFreeSpot(spawn+3) then walk, checking every step
  const spawn = G.spawnPt;
  const spot = G.findFreeSpot(spawn.x + 3, spawn.zN);
  const overlaps = [];
  G.phys.intersectionsWithPoint({ x: spot.x, y: G.worldCtx.heightAt(spot.x, spot.zN) + 0.9, z: -spot.zN }, (col) => { overlaps.push(col.handle); return true; });
  G.player.setPosition(spot.x, G.worldCtx.heightAt(spot.x, spot.zN) + 1.4, -spot.zN);
  const tele = { spot, overlapsAtSpot: overlaps.length, afterTeleport: { ...G.player.pos() } };
  out.push({ tele });
  out.push(await trial("bench-teleport-walk", () => ({ wishDir: { x: 0, y: 0, z: 1 }, speedMul: 1.5 }), 600));
  return out;
});
console.log(JSON.stringify(result, null, 1).slice(0, 4000));
await browser.close();
