import { chromium } from "../../frontend/node_modules/playwright/index.mjs";

const seconds = Number(process.argv[2]);
const browser = await chromium.launch({channel: "chrome", headless: true,
  args: ["--autoplay-policy=no-user-gesture-required", "--disable-background-timer-throttling"]});
try {
  const rows = await Promise.all(process.argv.slice(4).map(async port => {
    const page = await browser.newPage();
    await page.goto("http://127.0.0.1:" + port);
    return {port, browser: browser.version(), ...await page.evaluate(
      ([s, vocals]) => window.trial(s, vocals), [seconds, process.argv[3] === "yes"])};
  }));
  console.log(JSON.stringify(rows));
} finally {
  await browser.close();
}
