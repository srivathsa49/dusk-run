const { chromium } = require("playwright-core");
const { existsSync } = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { createTestDatabase } = require("./worker-test-db.cjs");

const site = "https://srivathsa49.github.io/dusk-run/";
const backendHost = "dusk-run-leaderboard.srivathsanani.workers.dev";
const root = path.resolve(__dirname, "..");

async function main() {
  const { default: worker } = await import("../leaderboard/worker.mjs");
  const { db, env } = createTestDatabase();
  const edge = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
  const executablePath = process.env.DUSK_BROWSER_PATH || (existsSync(edge) ? edge : undefined);
  const browser = await chromium.launch({ executablePath, headless: true });
  const errors = [];

  async function device(mobile = false) {
    const context = await browser.newContext(mobile
      ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }
      : { viewport: { width: 1200, height: 800 } });
    // Serve the real project and Worker from this test process. The live game,
    // Cloudflare account and real leaderboard never receive test requests.
    await context.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.hostname === backendHost) {
        const method = request.method();
        const body = request.postData();
        const response = await worker.fetch(new Request(request.url(), {
          method, headers: request.headers(), ...(body && method !== "GET" ? { body } : {})
        }), env);
        return route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
      }
      if (url.hostname === "srivathsa49.github.io") {
        const relative = url.pathname.replace(/^\/dusk-run\//, "") || "index.html";
        const file = path.resolve(root, relative);
        if (file.startsWith(root + path.sep) && existsSync(file)) return route.fulfill({ path: file });
      }
      return route.abort();
    });
    const page = await context.newPage();
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(site);
    await page.waitForFunction(() => typeof DuskEngine !== "undefined" && typeof engine !== "undefined");
    return page;
  }

  try {
    const desktop = await device();
    await desktop.locator("#open-account").click();
    await desktop.locator("#account-handle").fill("browser_hiker");
    await desktop.locator("#account-name").fill("Browser Hiker");
    await desktop.locator("#create-account").click();
    await desktop.locator("#generated-code").waitFor({ state: "visible" });
    await desktop.locator("#resume-cloud").waitFor({ state: "visible" });
    const access = await desktop.locator("#generated-code").inputValue();
    assert.match(access, /^[a-f0-9]{64}$/);
    await desktop.locator("#account-dialog .dialog-close").click();
    await desktop.locator("#play").click();
    await desktop.waitForFunction(() => state.mode === "running");
    await desktop.waitForFunction(() => state.tick >= 30);
    await desktop.keyboard.press("Escape");
    await desktop.waitForFunction(() => state.mode === "paused");
    await desktop.waitForFunction(() => verifiedRun.tick > 0);
    const tick = await desktop.evaluate(() => verifiedRun.tick);
    const before = await desktop.evaluate(() => ({ distance: state.distance, coins: state.coins }));

    const mobile = await device(true);
    await mobile.locator("#open-account").tap();
    await mobile.locator("#account-handle").fill("browser_hiker");
    await mobile.locator("#account-code").fill(access);
    await mobile.locator("#account-form button[type=submit]").tap();
    await mobile.locator("#resume-cloud").waitFor({ state: "visible" });
    await mobile.locator("#resume-cloud").tap();
    await mobile.waitForFunction(() => state.mode === "paused");
    assert.equal(await mobile.evaluate(() => state.tick), tick);
    assert.deepEqual(await mobile.evaluate(() => ({ distance: state.distance, coins: state.coins })), before);
    await mobile.locator("#play").tap();
    await mobile.waitForFunction(() => state.mode === "running");
    await mobile.waitForFunction(() => state.mode === "over", {}, { timeout: 20000 });
    await mobile.waitForFunction(() => document.getElementById("cloud-status").textContent.includes("score published"));
    await mobile.locator("#open-leaderboard").tap();
    await mobile.waitForFunction(() => document.getElementById("leaderboard-scope").textContent.startsWith("Server-verified"));
    assert.match(await mobile.locator("#leaderboard-list").textContent(), /Browser Hiker/);
    assert.deepEqual(errors, []);
    console.log("Desktop registration, ranked run, mobile login, cloud resume, verified finish and leaderboard passed.");
  } finally {
    await browser.close();
    db.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
