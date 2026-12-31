import { chromium } from "../../frontend/node_modules/playwright/index.mjs";
import { writeFileSync } from "node:fs";

const seconds = Number(process.argv[2]);
const traceDir = process.env.TRACE_DIR;
const low = Number(process.env.LOW_MS || 0);
const pages = [];
const gaps = [];
let last = Date.now();
const timer = traceDir && setInterval(() => {
  const now = Date.now();
  if (now - last >= 30) gaps.push([last, now]);
  last = now;
}, 10);
const browser = await chromium.launch({channel: "chrome", headless: true,
  args: ["--autoplay-policy=no-user-gesture-required", "--disable-background-timer-throttling"]});
try {
  const rows = await Promise.all(process.argv.slice(4).map(async port => {
    const page = await browser.newPage();
    pages.push([port, page]);
    await page.goto("http://127.0.0.1:" + port);
    return {port, browser: browser.version(), ...await page.evaluate(
      args => window.trial(...args), [seconds, process.argv[3] === "yes", !!traceDir, low])};
  }));
  if (traceDir) {
    clearInterval(timer);
    writeFileSync(traceDir + "/host-gaps.json", JSON.stringify(gaps));
    for (const [port, page] of pages) {
      const mode = port === "18871" ? "single" : "parallel";
      const pulls = await page.evaluate(() => window.traceRows());
      writeFileSync(traceDir + "/" + mode + "-client.json", JSON.stringify(pulls));
    }
  }
  console.log(JSON.stringify(rows));
} finally {
  clearInterval(timer);
  await browser.close();
}
