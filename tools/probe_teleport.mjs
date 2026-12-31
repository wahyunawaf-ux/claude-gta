// Probe: does keyboard walking work after player.setPosition teleport to shop front?
import puppeteer from "puppeteer-core";
const BASE = process.env.BASE || "http://127.0.0.1:5173/";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({
  executablePath: "/usr/bin/chromium", headless: "new", protocolTimeout: 600000,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--enable-unsafe-swiftshader",
    "--use-angle=swiftshader", "--mute-audio", "--window-size=1280,720"],
});
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 720 });
page.on("pageerror", (e) => console.log("PAGEERROR", String(e).slice(0, 300)));
await page.goto(BASE + "?shot=1", { waitUntil: "load", timeout: 180000 });
await page.waitForFunction(() => window.__GTA__ && window.__readyFrames >= 12, { timeout: 300000, polling: 500 });

const pos = () => page.evaluate(() => { const p = window.__GTA__.player.pos(); return { x: p.x, y: p.y, z: p.z, overlay: window.__GTA__.state.overlay, grounded: window.__GTA__.player.grounded, speedNow: window.__GTA__.player.speedNow }; });
async function holdKey(k, ms) {
  const a = await pos();
  await page.keyboard.down(k); await sleep(ms); await page.keyboard.up(k); await sleep(300);
  const b = await pos();
  console.log(`key ${k} ${ms}ms: (${a.x.toFixed(2)},${a.z.toFixed(2)}) -> (${b.x.toFixed(2)},${b.z.toFixed(2)}) d=${Math.hypot(b.x-a.x,b.z-a.z).toFixed(3)} speedNow=${b.speedNow.toFixed(2)} grounded=${b.grounded} overlay=${b.overlay}`);
  return b;
}
console.log("== at spawn (no teleport) ==");
await holdKey("w", 1500);
console.log("== teleport to shop front (7m out along door normal) ==");
const info = await page.evaluate(() => {
  const G = window.__GTA__; const site = G.interiors.sites[0];
  const ip = site.interactPoint;
  const ox = Math.sin(site.yaw), oz = Math.cos(site.yaw);
  const outside = { x: ip.x + ox * 7, z: ip.z + oz * 7 };
  G.player.setPosition(outside.x, G.worldCtx.heightAt(outside.x, -outside.z) + 1.2, outside.z);
  return { outside, yaw: site.yaw, site: { x: site.x, zN: site.zN } };
});
console.log("placed", JSON.stringify(info));
await sleep(1500);
console.log("after settle:", JSON.stringify(await pos()));
await holdKey("w", 1500);
await holdKey("d", 1500);
await holdKey("s", 1500);
console.log("== teleport back to spawn area ==");
await page.evaluate(() => {
  const G = window.__GTA__;
  const s = G.findFreeSpot(G.spawnPt.x + 3, G.spawnPt.zN);
  G.player.setPosition(s.x, G.worldCtx.heightAt(s.x, s.zN) + 1.2, -s.zN);
});
await sleep(1200);
await holdKey("w", 1500);
console.log("== scripted step() wishDir at shop front ==");
await page.evaluate(() => {
  const G = window.__GTA__; const site = G.interiors.sites[0];
  const ip = site.interactPoint;
  const ox = Math.sin(site.yaw), oz = Math.cos(site.yaw);
  G.player.setPosition(ip.x + ox * 7, G.worldCtx.heightAt(ip.x + ox * 7, -(ip.z + oz * 7)) + 1.2, ip.z + oz * 7);
});
await sleep(1200);
const before = await pos();
await page.evaluate(async () => {
  const G = window.__GTA__;
  const THREE_V = null;
  for (let i = 0; i < 120; i++) {
    // wishDir needs Vector3-like; reuse player's internal? step expects .x/.z numeric - plain object ok for player.update? wish normalized in step only for keyboard path; scripted path passes as-is
    G.step(1 / 60, { wishDir: { x: 0, y: 0, z: 1 }, speedMul: 1 });
  }
});
await sleep(400);
const after = await pos();
console.log(`scripted +z 120 steps: d=${Math.hypot(after.x-before.x, after.z-before.z).toFixed(3)} before=${JSON.stringify(before)} after=${JSON.stringify(after)}`);
await browser.close();
