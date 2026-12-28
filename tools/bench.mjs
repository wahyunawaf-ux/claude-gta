// Headless play-test harness: drives system Chromium (SwiftShader, muted) against
// the production build, waits for the in-page bench, captures console errors,
// screenshots, and writes reports to tools/report.json + tools/shots/*.png.
import puppeteer from "puppeteer-core";
import { mkdir, writeFile } from "node:fs/promises";

const BASE = process.env.BASE || "http://127.0.0.1:5173/";
const OUT = new URL("./shots/", import.meta.url).pathname;
await mkdir(OUT, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: "/usr/bin/chromium",
  headless: "new",
  protocolTimeout: 600000,
  args: [
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--enable-unsafe-swiftshader",
    "--use-angle=swiftshader",
    "--mute-audio",
    "--window-size=1280,720",
  ],
});
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 720 });
const errors = [];
page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });
page.on("pageerror", (e) => errors.push("pageerror: " + (e.stack || e)));

const mode = process.argv[2] || "bench";
if (mode === "bench") {
  await page.goto(BASE + "?bench=1", { waitUntil: "load", timeout: 120000 });
  await page.waitForFunction(() => window.__BENCH__, { timeout: 900000, polling: 500 });
  const bench = await page.evaluate(() => window.__BENCH__);
  await page.screenshot({ path: OUT + "bench-final.png" });
  const report = { ...bench, harnessErrors: errors, generatedAt: new Date().toISOString() };
  await writeFile(new URL("../report.json", import.meta.url).pathname, JSON.stringify(report, null, 2));
  console.log("BENCH ok=", bench.ok);
  console.log(JSON.stringify({ steps: bench.steps, audits: bench.audits, perf: bench.perf, errors: bench.errors, harnessErrors: errors }, null, 1).slice(0, 6000));
} else {
  // screenshots: ?shot variants
  const shots = [
    ["shot-spawn.png", "?shot=1"],
    ["shot-drive.png", "?shot=1&view=drive"],
    ["shot-interior.png", "?shot=1&view=interior"],
    ["shot-bridge.png", "?shot=1&view=bridge"],
    ["shot-dusk.png", "?shot=1&t=dusk"],
    ["shot-night.png", "?shot=1&t=night"],
  ];
  for (const [file, q] of shots) {
    await page.goto(BASE + q, { waitUntil: "load", timeout: 120000 });
    await page.waitForFunction(() => window.__readyFrames >= 24, { timeout: 300000, polling: 400 });
    await page.screenshot({ path: OUT + file });
    console.log("shot", file, "done; errors so far:", errors.length);
  }
  await writeFile(new URL("../shots.json", import.meta.url).pathname, JSON.stringify({ errors }, null, 2));
}
await browser.close();
