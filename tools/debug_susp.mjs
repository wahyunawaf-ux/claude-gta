import puppeteer from "puppeteer-core";

const browser = await puppeteer.launch({
  executablePath: "/usr/bin/chromium",
  headless: "new",
  protocolTimeout: 600000,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--mute-audio", "--window-size=640,360"],
});
const page = await browser.newPage();
await page.setViewport({ width: 640, height: 360 });
page.on("pageerror", (e) => console.log("PAGEERROR", String(e).slice(0, 400)));
await page.goto("http://127.0.0.1:5174/?shot=1", { waitUntil: "load", timeout: 120000 });
await page.waitForFunction(() => window.__GTA__, { timeout: 180000, polling: 300 });
const out = await page.evaluate(async () => {
  const G = window.__GTA__;
  const car = G.testCar;
  const lines = [];
  const p = car.body.translation();
  lines.push(`car pos ${p.x.toFixed(2)} ${p.y.toFixed(2)} ${p.z.toFixed(2)} mass ${car.body.mass().toFixed(1)}`);
  const rot = car.body.rotation();
  lines.push(`rot ${rot.x.toFixed(3)} ${rot.y.toFixed(3)} ${rot.z.toFixed(3)} ${rot.w.toFixed(3)}`);
  for (const w of car.wheels) {
    const wp = car.group.localToWorld(w.local.clone());
    const ray = new G.RAPIER.Ray({ x: wp.x, y: wp.y, z: wp.z }, { x: 0, y: -1, z: 0 });
    const hit = G.phys.castRayAndGetNormal(ray, 2, true, null, null, null, car.body);
    const hitAll = G.phys.castRayAndGetNormal(ray, 2, true);
    lines.push(`wheel world ${wp.x.toFixed(2)},${wp.y.toFixed(2)},${wp.z.toFixed(2)} hitExcl=${hit ? hit.timeOfImpact.toFixed(3) : "null"} hitAll=${hitAll ? hitAll.timeOfImpact.toFixed(3) : "null"}`);
  }
  // center ray
  const rayC = new G.RAPIER.Ray({ x: p.x, y: p.y + 5, z: p.z }, { x: 0, y: -1, z: 0 });
  const hc = G.phys.castRayAndGetNormal(rayC, 20, true, null, null, null, car.body);
  lines.push(`center ray hit ${hc ? hc.timeOfImpact.toFixed(2) : "null"} at y=${hc ? (p.y + 5 - hc.timeOfImpact).toFixed(2) : "-"}`);
  // heightAt at car
  lines.push(`heightAt(car) ${G.worldCtx.heightAt(p.x, -p.z)}`);
  // drop test: zero input steps, watch y
  G.enterCar(car, false);
  const ys = [];
  for (let i = 0; i < 120; i++) {
    G.step(1 / 60, { carInput: { throttle: 0, steer: 0, brake: 0, handbrake: false } });
    if (i % 20 === 19) ys.push(Math.round(car.body.translation().y * 100) / 100);
  }
  lines.push("drop ys: " + ys.join(", "));
  lines.push("wheels now: " + car.wheels.map((w) => `${w.contact ? 1 : 0}:${(Math.round(w.compression * 100) / 100)}`).join(" "));
  return lines;
});
console.log(out.join("\n"));
await browser.close();
