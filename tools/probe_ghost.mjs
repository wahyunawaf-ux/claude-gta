// Identify the cuboid collider intersecting the player at the shop front.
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
await sleep(800);

const identify = (label) => page.evaluate((label) => {
  const G = window.__GTA__;
  const p = G.player.pos();
  const shape = new G.RAPIER.Capsule(0.55, 0.34);
  const hits = [];
  G.phys.intersectionsWithShape({ x: p.x, y: p.y, z: p.z }, { x: 0, y: 0, z: 0, w: 1 }, shape, (col) => {
    const t = col.translation();
    const r = col.rotation();
    let he = null;
    try { const s = col.shape; he = s.halfExtents ? [s.halfExtents.x, s.halfExtents.y, s.halfExtents.z] : [s.type]; } catch {}
    hits.push({ colliderPos: { x: +t.x.toFixed(1), y: +t.y.toFixed(1), z: +t.z.toFixed(1) },
      rotY: +Math.atan2(2 * (r.w * r.y + r.x * r.z), 1 - 2 * (r.y * r.y + r.z * r.z)).toFixed(3), half: he });
    return true;
  });
  // match against building data by center
  const data = G.worldCtx.data;
  const matched = hits.map(h => {
    const cx = h.colliderPos.x, czN = -h.colliderPos.z;
    let best = null;
    data.buildings.forEach((b, i) => {
      const d = Math.hypot(b[0] - cx, b[1] - czN);
      if (!best || d < best.d) best = { i, d: Math.round(d * 10) / 10, b: b.map(v => Math.round(v * 10) / 10) };
    });
    return { ...h, nearestBuilding: best };
  });
  return { label, player: { x: +p.x.toFixed(1), zN: +(-p.z).toFixed(1) }, hits: matched,
    sites: G.interiors.sites.map(s => ({ name: s.name, x: s.x, zN: s.zN, buildingIndex: s.buildingIndex })) };
}, label);

console.log("AT SPAWN:\n", JSON.stringify(await identify("spawn"), null, 1));
await page.evaluate(() => {
  const G = window.__GTA__; const site = G.interiors.sites[0];
  const ip = site.interactPoint;
  const ox = Math.sin(site.yaw), oz = Math.cos(site.yaw);
  G.player.setPosition(ip.x + ox * 7, G.worldCtx.heightAt(ip.x + ox * 7, -(ip.z + oz * 7)) + 1.2, ip.z + oz * 7);
});
await sleep(1500);
console.log("AT SHOP FRONT:\n", JSON.stringify(await identify("shopfront"), null, 1));
await browser.close();
