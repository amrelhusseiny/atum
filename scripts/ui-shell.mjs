#!/usr/bin/env node
// ui-shell.mjs - the shell window's browser behaviour, in a real browser.
//
// Drag the header, resize a corner, zoom, hand the live shell to a pop-out,
// prove the pop-out is the same pty by typing into it, Escape, and reopen to
// check the geometry came back.
//
// It needs a live instance, so it is not part of check.sh (which must stay
// dependency-free and cluster-free). Create a disposable one first:
//
//   PLAYWRIGHT=/path/to/playwright CHROME=/usr/bin/chromium \
//     node scripts/ui-shell.mjs https://console.example.com demo alex "$PASS"
//
// The script creates one file (`popout-ok`) in the workspace to prove input
// reached the shell, then removes it. It closes both shells it opened.
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [target, instance, user = "opencode", password = process.env.CONSOLE_PASSWORD || ""] =
  process.argv.slice(2);
if (!target || !instance) {
  console.error("usage: node scripts/ui-shell.mjs <console-url> <instance> [user] [password]");
  process.exit(2);
}
if (!password) {
  console.error("a console password is required (arg 4 or CONSOLE_PASSWORD)");
  process.exit(2);
}

const pwPath = process.env.PLAYWRIGHT || "playwright";
const chrome = process.env.CHROME || undefined;
let chromium;
try {
  const require = createRequire(pwPath.endsWith("/") ? `${pwPath}x` : pwPath);
  ({ chromium } = require(pwPath));
} catch (err) {
  console.error(`the shell check needs Playwright: ${err.message}`);
  process.exit(2);
}

const base = target.replace(/\/+$/, "");
const failures = [];
const ok = (label) => console.log(`  ok   ${label}`);
const bad = (label, detail = "") => {
  failures.push(label);
  console.log(`  FAIL ${label}${detail ? ` - ${detail}` : ""}`);
};
const near = (a, b, slack = 6) => Math.abs(a - b) <= slack;

const browser = await chromium.launch({ executablePath: chrome, args: ["--no-sandbox"] });
const ctx = await browser.newContext({
  ignoreHTTPSErrors: true,
  viewport: { width: 1400, height: 950 },
});
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));

try {
  await page.goto(base, { waitUntil: "networkidle", timeout: 60000 });
  if (await page.locator('input[type="password"]').count()) {
    await page.fill('input[type="password"]', password);
    await page.fill('input[type="text"]', user);
    await page.click('button[type="submit"]');
    await page.waitForTimeout(2500);
  }

  const card = page.locator(`[data-instance="${instance}"]`);
  if (!(await card.count())) throw new Error(`no card for ${instance} on this page`);
  await card.scrollIntoViewIfNeeded();
  await card.getByTitle("Open a shell inside the container").click();
  const header = page.locator('header:has-text("Shell in")').first();
  await header.waitFor({ state: "visible", timeout: 20000 });
  await page.waitForTimeout(2500); // xterm fit, pty connect
  const panel = header.locator("xpath=..");
  const before = await panel.boundingBox();
  if (!before) throw new Error("the shell panel has no box");

  const hb = await header.boundingBox();
  await page.mouse.move(hb.x + 70, hb.y + 18);
  await page.mouse.down();
  await page.mouse.move(hb.x + 170, hb.y + 88, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  const moved = await panel.boundingBox();
  if (near(moved.x - before.x, 100) && near(moved.y - before.y, 70)) {
    ok("the header drags the window");
  } else {
    bad("the header did not drag", `moved by ${moved.x - before.x},${moved.y - before.y}`);
  }

  const se = panel.locator('div[aria-hidden="true"].bottom-0.right-0').first();
  const sb = await se.boundingBox();
  await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2);
  await page.mouse.down();
  await page.mouse.move(sb.x + 90, sb.y + 70, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const resized = await panel.boundingBox();
  if (near(resized.width - moved.width, 90) && near(resized.height - moved.height, 70)) {
    ok("a corner resizes the window");
  } else {
    bad("the corner did not resize", `grew by ${resized.width - moved.width},${resized.height - moved.height}`);
  }

  await page.getByRole("button", { name: "A+" }).click();
  const font = await page.evaluate(() => localStorage.getItem("oc.shell.font"));
  if (font === "13") ok("the zoom setting is kept");
  else bad("the zoom did not persist", String(font));

  const [popup] = await Promise.all([
    page.waitForEvent("popup", { timeout: 10000 }),
    page.getByTitle("Open this shell in a window of its own").click(),
  ]);
  // The pop-out holds an event stream open, so "networkidle" never happens.
  await popup.waitForLoadState("domcontentloaded");
  await popup.locator('header:has-text("Shell in")').first().waitFor({ state: "visible", timeout: 30000 });
  if (/\/shell\/[^/?]+\?session=t_/.test(popup.url())) {
    ok("the pop-out is a shell route carrying the live session");
  } else {
    bad("the pop-out URL is not a shell route with a session", popup.url());
  }
  if ((await page.locator('header:has-text("Shell in")').count()) === 0) {
    ok("the opener gave the shell up");
  } else {
    bad("the opener left a second shell open");
  }

  await popup.waitForTimeout(3500);
  await popup.locator(".xterm").click();
  await popup.keyboard.type("touch popout-ok\r");
  await popup.waitForTimeout(2500);
  const listing = await popup.evaluate(async (name) => {
    const res = await fetch(`/api/instances/${name}/workspace?path=`);
    return { status: res.status, body: await res.json().catch(() => null) };
  }, instance);
  if (listing.status === 200 && JSON.stringify(listing.body).includes("popout-ok")) {
    ok("typing in the pop-out lands in the live shell");
  } else {
    bad("the pop-out shell did not run the command", `${listing.status}`);
  }
  await popup.keyboard.type("rm -f popout-ok\r");
  await popup.waitForTimeout(400);
  await popup.close();

  await page.waitForTimeout(1000);
  await card.getByTitle("Open a shell inside the container").click();
  await page.locator('header:has-text("Shell in")').first().waitFor({ state: "visible" });
  await page.waitForTimeout(1200);
  const reopened = await page
    .locator('header:has-text("Shell in")')
    .first()
    .locator("xpath=..")
    .boundingBox();
  if (near(reopened.width, resized.width) && near(reopened.height, resized.height)) {
    ok("the size is remembered across opens");
  } else {
    bad("the size was not remembered", `${reopened.width}x${reopened.height}`);
  }

  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  if ((await page.locator('header:has-text("Shell in")').count()) === 0) {
    ok("Escape closes the shell");
  } else {
    bad("Escape did not close the shell");
  }

  if (errors.length) bad("the page threw", errors[0].slice(0, 160));
} catch (err) {
  bad("the check could not finish", err.message);
  await page
    .screenshot({ path: join(tmpdir(), "opencode-shell-failure.png") })
    .catch(() => {});
} finally {
  await browser.close();
}

console.log(failures.length ? `\n${failures.length} failed` : "\nevery shell-window check passed");
process.exit(failures.length ? 1 : 0);
