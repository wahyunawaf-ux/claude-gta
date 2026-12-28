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
const out = await page.evaluate(async () => {
  const G = window.__GTA__;
  const car = G.testCar;
  const lines = [];
  const phys = G.phys;
  // freeze other updates: only step physics directly (no game step)
  const measure = (label, applyFn) => {
    const before = car.body.linvel();
    applyFn();
    phys.timestep = 1 / 60;
    phys.step();
    const after = car.body.linvel();
    const p = car.body.translation();
    lines.push(`${label}: vy ${before.y.toFixed(3)} -> ${after.y.toFixed(3)} posY ${p.y.toFixed(3)}`);
  };
  lines.push(`mass ${car.body.mass()} sleeping ${car.body.isSleeping()} enabled ${car.body.isEnabled()}`);
  measure("impulseAtPoint up 3000", () => {
    const p = car.body.translation();
    car.body.applyImpulseAtPoint({ x: 0, y: 3000, z: 0 }, { x: p.x, y: p.y, z: p.z }, true);
  });
  measure("impulse center up 3000", () => {
    car.body.applyImpulse({ x: 0, y: 3000, z: 0 }, true);
  });
  measure("impulseAtPoint THREE.Vector3 up 3000", () => {
    const V3 = car.group.position.constructor;
    const p = car.body.translation();
    car.body.applyImpulseAtPoint(new V3(0, 3000, 0), new V3(p.x, p.y, p.z), true);
  });
  measure("no impulse (gravity only)", () => {});
  // velocityAtPoint sanity
  const p = car.body.translation();
  const pv = car.body.velocityAtPoint({ x: p.x + 1, y: p.y, z: p.z });
  lines.push(`velocityAtPoint offset1: ${pv.x.toFixed(3)},${pv.y.toFixed(3)},${pv.z.toFixed(3)} linvel ${car.body.linvel().x.toFixed(3)},${car.body.linvel().y.toFixed(3)},${car.body.linvel().z.toFixed(3)}`);
  return lines;
});
console.log(out.join("\n"));
await browser.close();
