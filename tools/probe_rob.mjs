// Probe: hold-E robbery at a shop counter via real keyboard, sampling rob state.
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
await page.goto(BASE + "?shot=1&view=interior", { waitUntil: "load", timeout: 180000 });
await page.waitForFunction(() => window.__GTA__ && window.__readyFrames >= 12, { timeout: 300000, polling: 500 });
await sleep(1000);
const snap = () => page.evaluate(() => {
  const G = window.__GTA__;
  return {
    cash: G.state.cash, wanted: G.state.wanted, buyCd: Math.round(G.state.buyCd * 100) / 100,
    robT: Math.round(G.state.rob.t * 100) / 100, robShop: G.state.rob.shop,
    prompt: document.querySelector("#prompt")?.textContent || "",
    overlay: G.state.overlay,
  };
});
console.log("before:", JSON.stringify(await snap()));
await page.keyboard.down("e");
for (let i = 0; i < 10; i++) {
  await sleep(800);
  console.log(`t+${(i + 1) * 0.8}s`, JSON.stringify(await snap()));
}
await page.keyboard.up("e");
await sleep(600);
console.log("after release:", JSON.stringify(await snap()));
await browser.close();
