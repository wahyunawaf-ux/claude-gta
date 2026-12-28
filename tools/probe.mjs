import puppeteer from "puppeteer-core";

const url = process.argv[2] || "http://127.0.0.1:5173/?shot=1";
const browser = await puppeteer.launch({
  executablePath: "/usr/bin/chromium",
  headless: "new",
  protocolTimeout: 600000,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--mute-audio", "--window-size=960,540"],
});
const page = await browser.newPage();
await page.setViewport({ width: 960, height: 540 });
const t0 = Date.now();
const stamp = (m) => console.log(`[+${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);
page.on("console", (m) => stamp(`console.${m.type()}: ${m.text().slice(0, 220)}`));
page.on("pageerror", (e) => stamp("PAGEERROR: " + String(e.stack || e).slice(0, 500)));
page.on("requestfailed", (r) => stamp("REQFAIL: " + r.url() + " " + (r.failure()?.errorText || "")));
stamp("goto " + url);
await page.goto(url, { waitUntil: "load", timeout: 120000 });
stamp("loaded");
for (let i = 0; i < 24; i++) {
  await new Promise((r) => setTimeout(r, 5000));
  const info = await page.evaluate(() => ({
    ready: window.__ready === true,
    frames: window.__readyFrames || 0,
    bench: !!window.__BENCH__,
    title: document.title,
    benchText: (document.getElementById("bench-results")?.textContent || "").slice(0, 2500),
    stats: window.__STATS__ || null,
  })).catch((e) => ({ probeError: String(e).slice(0, 160) }));
  stamp("probe: " + JSON.stringify(info).slice(0, 500));
  if (info.frames >= 20 || info.bench) break;
}
await page.screenshot({ path: new URL("./shots/probe.png", import.meta.url).pathname });
stamp("screenshot saved");
await browser.close();
