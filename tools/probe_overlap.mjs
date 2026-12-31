// Probe: which colliders intersect the player capsule at shop-front vs spawn?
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
await sleep(1000);

const probeAt = (label) => page.evaluate((label) => {
  const G = window.__GTA__;
  const p = G.player.pos();
  const shape = new G.RAPIER.Capsule(0.55, 0.34);
  const hits = [];
  G.phys.intersectionsWithShape({ x: p.x, y: p.y, z: p.z }, { x: 0, y: 0, z: 0, w: 1 }, shape, (col, toi) => {
    let info = { toi: Math.round(toi * 1000) / 1000 };
    try {
      const parent = col.parent();
      if (parent) {
        const t = parent.translation();
        info.bodyType = parent.bodyType();
        info.bodyPos = { x: Math.round(t.x * 10) / 10, y: Math.round(t.y * 10) / 10, z: Math.round(t.z * 10) / 10 };
      } else info.bodyType = "none";
      const sh = col.shape;
      info.shapeType = sh.type;
      try { info.halfExtents = sh.halfExtents ? { x: sh.halfExtents.x, y: sh.halfExtents.y, z: sh.halfExtents.z } : undefined; } catch {}
    } catch (e) { info.err = String(e); }
    hits.push(info);
    return true;
  }, undefined, undefined, G.player.body);
  return { label, player: { x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100, z: Math.round(p.z * 100) / 100 }, hits };
}, label);

console.log("SPAWN:", JSON.stringify(await probeAt("spawn"), null, 1));
// teleport to shop front point
await page.evaluate(() => {
  const G = window.__GTA__; const site = G.interiors.sites[0];
  const ip = site.interactPoint;
  const ox = Math.sin(site.yaw), oz = Math.cos(site.yaw);
  G.player.setPosition(ip.x + ox * 7, G.worldCtx.heightAt(ip.x + ox * 7, -(ip.z + oz * 7)) + 1.2, ip.z + oz * 7);
});
await sleep(2000);
console.log("SHOPFRONT7m:", JSON.stringify(await probeAt("shopfront"), null, 1));
// nudge test: 1m closer and 1m farther along normal
for (const d of [5, 6, 8, 9, 11]) {
  await page.evaluate((dist) => {
    const G = window.__GTA__; const site = G.interiors.sites[0];
    const ip = site.interactPoint;
    const ox = Math.sin(site.yaw), oz = Math.cos(site.yaw);
    G.player.setPosition(ip.x + ox * dist, G.worldCtx.heightAt(ip.x + ox * dist, -(ip.z + oz * dist)) + 1.2, ip.z + oz * dist);
  }, d);
  await sleep(1200);
  const r = await probeAt("d" + d);
  console.log(`dist=${d}m hits=${r.hits.length}`, JSON.stringify(r.hits.map(h => ({ toi: h.toi, bodyType: h.bodyType, bodyPos: h.bodyPos, shapeType: h.shapeType, half: h.halfExtents }))));
}
await browser.close();
