#!/usr/bin/env node
// ui-smoke.mjs - render the console in a real browser and fail on a blank page.
//
// Why this is a script and not a unit test: it needs Playwright, which is not a
// dependency of the console package (installing it would add a browser download
// to every CI run). check.sh stays dependency-free; this runs where Playwright
// exists.
//
// The bug it exists for: a derived value read `tab` before its useState was
// declared. tsc was clean, the unit tests were clean, the build was clean, and
// the deployed page was blank with "Cannot access 'B' before initialization".
// Nothing but a render catches that.
//
//   PLAYWRIGHT=/path/to/playwright CHROME=/usr/bin/chromium \
//     node scripts/ui-smoke.mjs https://console.example.com
import { createRequire } from "node:module";

const target = (process.argv[2] || "").replace(/\/+$/, "");
if (!target) {
  console.error("usage: node scripts/ui-smoke.mjs <console-url> [user] [password]");
  process.exit(2);
}
const pwPath = process.env.PLAYWRIGHT || "playwright";
const chrome = process.env.CHROME || undefined;
let chromium;
try {
  const require = createRequire(pwPath.endsWith("/") ? pwPath + "x" : pwPath);
  ({ chromium } = require(pwPath));
} catch (err) {
  console.error(`ui-smoke: Playwright is not available (${err.message})`);
  process.exit(2);
}

const [, , , user = "opencode", password = ""] = process.argv;
const browser = await chromium.launch({ executablePath: chrome, args: ["--no-sandbox"] });
let failures = 0;

// The shapes a real phone and a desktop both have to survive.
const sizes = [
  ["phone portrait 320x700", 320, 700, true],
  ["phone portrait 390x844", 390, 844, true],
  ["phone landscape 844x390", 844, 390, true],
  ["tablet 768x1024", 768, 1024, true],
  ["desktop 1440x900", 1440, 900, false],
];

for (const [label, width, height, mobile] of sizes) {
  const ctx = await browser.newContext({
    ignoreHTTPSErrors: true,
    viewport: { width, height },
    isMobile: mobile,
    hasTouch: mobile,
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto(target, { waitUntil: "networkidle", timeout: 60000 });
  // Sign in if the page asks. A password-less run stops at the login screen,
  // which is still a render - the crash happened before it.
  if (password) {
    await page.fill('input[type="password"]', password).catch(() => {});
    await page.fill('input[name="username"], input[type="text"]', user).catch(() => {});
    await page.keyboard.press("Enter");
    await page.waitForTimeout(4000);
  }

  const state = await page.evaluate(() => {
    const visible = (el) => el && getComputedStyle(el).display !== "none" && el.getBoundingClientRect().width > 0;
    const bar = document.querySelector('nav[aria-label="Sections"]');
    const desk = document.querySelector("nav.nav-desktop");
    const buttons = bar ? [...bar.querySelectorAll("button")] : [];
    return {
      text: (document.body.innerText || "").trim().length,
      bottomBar: visible(bar),
      desktopRow: visible(desk),
      tabs: buttons.length,
      clipped: buttons.filter((b) => b.scrollWidth > b.clientWidth + 1).length,
    };
  });

  if (errors.length) {
    failures += 1;
    console.log(`  FAIL ${label}: the page threw - ${errors[0].slice(0, 120)}`);
  } else if (state.text < 20) {
    failures += 1;
    console.log(`  FAIL ${label}: the page rendered nothing`);
  } else if (mobile && !state.desktopRow && !state.bottomBar) {
    failures += 1;
    console.log(`  FAIL ${label}: no navigation at all`);
  } else if (state.clipped) {
    failures += 1;
    console.log(`  FAIL ${label}: ${state.clipped} tab label(s) clip`);
  } else {
    console.log(
      `  ok   ${label}: ${state.bottomBar ? `${state.tabs} tabs` : "desktop row"}, no errors`,
    );
  }
  await ctx.close();
}

await browser.close();
if (failures) {
  console.log(`\n${failures} size(s) failed.`);
  process.exit(1);
}
console.log("\nevery size renders, and every label fits.");
