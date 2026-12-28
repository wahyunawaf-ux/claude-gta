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
console.log("booted");
const out = await page.evaluate(async () => {
  const G = window.__GTA__;
  const car = G.testCar;
  const log = [];
  const snap = (i) => {
    const p = car.body.translation(), v = car.body.linvel(), av = car.body.angvel();
    log.push({
      i, pos: [Math.round(p.x * 10) / 10, Math.round(p.y * 100) / 100, Math.round(p.z * 10) / 10],
      vel: [Math.round(v.x * 10) / 10, Math.round(v.y * 10) / 10, Math.round(v.z * 10) / 10],
      ang: [Math.round(av.x * 10) / 10, Math.round(av.y * 10) / 10, Math.round(av.z * 10) / 10],
      fwd: Math.round((car.fwdSpeed || 0) * 10) / 10,
      grounded: car.groundedFrac,
      wheels: car.wheels.map((w) => [w.contact ? 1 : 0, Math.round(w.compression * 100) / 100]),
      sleeping: car.body.isSleeping(),
    });
  };
  snap(0);
  car._dbg = [];
  G.enterCar(car, false);
  for (let i = 1; i <= 300; i++) {
    G.step(1 / 60, { carInput: { throttle: 0.9, steer: 0, brake: 0, handbrake: false } });
    if (i % 30 === 0) snap(i);
    if (i % 60 === 0) await new Promise((r) => setTimeout(r, 0));
  }
  return { log, dbg: car._dbg.slice(0, 40) };
});
for (const r of out.log) console.log(JSON.stringify(r));
console.log("DBG first wheel:", JSON.stringify(out.dbg.slice(0, 25)));
await browser.close();
