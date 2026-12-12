// A full UI walk: every tab, every subwindow, every button. It reports rather
// than asserts, so one run shows the whole surface at once.
// ui-audit.mjs - walk every view and subwindow in a real browser.
//
//   CONSOLE_PASSWORD=<pw> node scripts/ui-audit.mjs
//   BASE=https://console.example.com CONSOLE_PASSWORD=<pw> node scripts/ui-audit.mjs
//
// Playwright is not a repository dependency: install it yourself
// (npm i -g playwright) or point PLAYWRIGHT at an existing module. The audit
// reports rather than asserts, so one run shows the whole surface.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const playwrightPath =
  process.env.PLAYWRIGHT || "playwright";
let playwright;
try {
  playwright = require(playwrightPath);
} catch {
  console.error(
    "playwright is not installed. Run `npm i -g playwright`, or set PLAYWRIGHT to its module path.",
  );
  process.exit(2);
}
const { chromium, devices } = playwright;

const BASE = process.env.BASE || "http://127.0.0.1:18080";
const USER = process.env.USER_NAME || "opencode";
const PASS = process.env.CONSOLE_PASSWORD || "";
if (!PASS) {
  console.error("set CONSOLE_PASSWORD (./scripts/console-password.sh prints it)");
  process.exit(2);
}

const findings = [];
const note = (level, area, text) => findings.push({ level, area, text });

function auditPage(page, label) {
  return page.evaluate((label) => {
    const issues = [];
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
    };
    const name = (el) =>
      (el.getAttribute("aria-label") || el.getAttribute("title") || el.innerText ||
        el.value || el.getAttribute("alt") || "").trim().slice(0, 40);

    // Overflow and clipping.
    if (document.documentElement.scrollWidth > window.innerWidth + 1) {
      issues.push(["error", "overflow", `horizontal overflow on ${label}`]);
    }
    const inScroller = (el) => {
      for (let p = el.parentElement; p; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (/(auto|scroll)/.test(s.overflowX)) return true;
      }
      return false;
    };
    for (const el of document.querySelectorAll("*")) {
      if (!visible(el) || inScroller(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.right > window.innerWidth + 2 && getComputedStyle(el).position !== "fixed") {
        issues.push(["error", "overflow", `${el.tagName.toLowerCase()} "${name(el)}" runs past the viewport`]);
        break;
      }
    }

    // Buttons with no accessible name.
    for (const el of document.querySelectorAll("button, a[href]")) {
      if (!visible(el)) continue;
      if (!name(el)) issues.push(["warn", "a11y", `an unnamed ${el.tagName.toLowerCase()} on ${label}`]);
    }

    // Images without alt.
    for (const img of document.querySelectorAll("img")) {
      if (!img.alt) issues.push(["error", "a11y", `img without alt on ${label}`]);
    }

    // Inputs without a label.
    for (const el of document.querySelectorAll("input, textarea, select")) {
      if (!visible(el)) continue;
      const id = el.id;
      const labelled =
        (id && document.querySelector(`label[for="${id}"]`)) ||
        el.getAttribute("aria-label") ||
        el.getAttribute("placeholder") ||
        el.closest("label");
      if (!labelled) issues.push(["warn", "a11y", `unlabelled ${el.tagName.toLowerCase()} on ${label}`]);
    }

    // Buttons smaller than the touch minimum on coarse pointers.
    if (matchMedia("(pointer: coarse)").matches) {
      const tap = document.documentElement.dataset.platform === "ios" ? 44 : 48;
      for (const el of document.querySelectorAll("button, a[href]")) {
        if (!visible(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.height < tap - 0.5 || r.width < tap - 0.5) {
          issues.push(["warn", "touch", `"${name(el)}" is ${Math.round(r.width)}x${Math.round(r.height)} on ${label}`]);
        }
      }
    }

    // Duplicate ids.
    const seen = new Set();
    for (const el of document.querySelectorAll("[id]")) {
      if (seen.has(el.id)) issues.push(["error", "dom", `duplicate id "${el.id}" on ${label}`]);
      seen.add(el.id);
    }

    // Empty headings.
    for (const h of document.querySelectorAll("h1,h2,h3")) {
      if (visible(h) && !h.innerText.trim()) issues.push(["warn", "dom", `empty heading on ${label}`]);
    }

    return issues;
  }, label);
}

async function collect(page, label) {
  const issues = await auditPage(page, label);
  for (const [level, area, text] of issues) note(level, `${label}:${area}`, text);
}

(async () => {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}),
  });
  const context = await browser.newContext({
    ...devices["iPhone 13"],
    viewport: { width: 390, height: 844 },
    httpCredentials: { username: USER, password: PASS },
  });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on("pageerror", (e) => consoleErrors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    // Before login the app deliberately probes /api/state to discover that a
    // session is needed; that 401 is the design, not a defect.
    if (/401 \(Unauthorized\)/.test(m.text())) return;
    consoleErrors.push(m.text());
  });

  await page.goto(BASE, { waitUntil: "networkidle" });
  await collect(page, "login");

  // Login validation.
  await page.getByRole("button", { name: /Sign in/ }).click().catch(() => {});
  const stillLogin = await page.getByPlaceholder("password").isVisible();
  if (!stillLogin) note("error", "login:form", "submitted with empty fields");

  await page.getByPlaceholder("opencode").fill(USER);
  await page.getByPlaceholder("password").fill(PASS);
  await page.getByRole("button", { name: /Sign in/ }).click();
  await page.getByRole("main").locator(".sheet").first().waitFor({ timeout: 15000 });
  await collect(page, "instances");

  // Every tab.
  for (const tab of ["Usage", "Secrets", "Providers", "Help"]) {
    await page.getByRole("button", { name: new RegExp(tab) }).last().click();
    await page.waitForTimeout(400);
    await collect(page, tab.toLowerCase());
  }

  // Instances: card actions.
  await page.getByRole("button", { name: /^Instances/ }).last().click();
  await page.waitForTimeout(300);

  // Filters.
  const filter = page.locator('input[aria-label="Filter instances"]:visible').first();
  if (await filter.count()) {
    await filter.fill("zzz-no-match");
    await page.waitForTimeout(300);
    if (!(await page.getByText(/No instance matches/).isVisible())) {
      note("error", "instances:filter", "impossible filter does not show the empty state");
    }
    await filter.fill("");
    await page.waitForTimeout(200);
  }

  // Subwindows. Some are primary buttons and some are inside the card's
  // overflow menu, so look in the menu when the button is not on the card.
  const openers = [
    ["Logs", /Logs/],
    ["Shell", /Shell/],
    ["Files", /Files/],
    ["Connect", /^\s*Connect/],
    ["Pair", /^\s*Pair/],
  ];
  for (const [label, re] of openers) {
    let button = page.getByRole("button", { name: re }).first();
    if (!(await button.count())) {
      // Open the menu on the first card and look there.
      const more = page.getByRole("button", { name: /More actions for/ }).first();
      if (await more.count()) {
        await more.click();
        await page.waitForTimeout(250);
        button = page.getByRole("menuitem", { name: re }).first();
      }
    }
    if (!(await button.count())) {
      note("warn", "instances:actions", `${label} is in neither the card nor its menu`);
      await page.keyboard.press("Escape");
      continue;
    }
    await button.click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(label === "Shell" ? 1500 : 600);
    await collect(page, `panel-${label.toLowerCase()}`);
    const closer = page.getByRole("button", { name: /^(Close|Cancel)$/ }).first();
    if (!(await closer.count())) note("warn", `panel-${label.toLowerCase()}:close`, "no close control");
    else await closer.click().catch(() => {});
    await page.waitForTimeout(300);
  }

  // New Instance form.
  await page.getByRole("button", { name: /New instance/ }).first().click();
  await page.waitForTimeout(400);
  await collect(page, "new-instance");
  await page.keyboard.press("Escape");
  const cancel = page.getByRole("button", { name: "Cancel" }).first();
  if (await cancel.count()) await cancel.click().catch(() => {});
  await page.waitForTimeout(300);

  // Provider form: custom preset and test.
  await page.getByRole("button", { name: /Providers/ }).last().click();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: /Add provider/ }).click();
  await page.waitForTimeout(300);
  await collect(page, "provider-form");
  const custom = page.getByRole("button", { name: /custom \(openai-compatible\)/i });
  if (!(await custom.count())) note("error", "providers:form", "custom preset button is missing");
  else await custom.click();
  await page.waitForTimeout(200);
  // Clicking the backdrop must not discard the form.
  await page.mouse.click(4, 4);
  await page.waitForTimeout(300);
  if (!(await page.getByText("New provider").isVisible())) {
    note("error", "providers:form", "a backdrop click closed the form");
  }
  const cancelProvider = page.getByRole("button", { name: "Cancel" }).first();
  if (await cancelProvider.count()) await cancelProvider.click().catch(() => {});
  await page.waitForTimeout(300);

  // Secret form.
  await page.getByRole("button", { name: /Secrets/ }).last().click();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: /Add secret/ }).click();
  await page.waitForTimeout(300);
  await collect(page, "secret-form");
  await page.keyboard.press("Escape");
  const cancelSecret = page.getByRole("button", { name: "Cancel" }).first();
  if (await cancelSecret.count()) await cancelSecret.click().catch(() => {});
  await page.waitForTimeout(300);

  // Keyboard: "/" focuses the filter, Escape clears it.
  await page.getByRole("button", { name: /^Instances/ }).last().click();
  await page.waitForTimeout(300);
  await page.keyboard.press("/");
  await page.waitForTimeout(300);
  const focused = await page.evaluate(() => document.activeElement?.getAttribute("aria-label") || "");
  if (!/Filter/.test(focused)) note("warn", "instances:keyboard", `"/" did not focus the filter (got "${focused}")`);

  // The theme: a press must change the colour, and an untouched console must
  // not have written a choice (that is what used to freeze it on the system's
  // first answer for ever).
  // Two buttons exist (header and mobile row); click the one this viewport shows.
  const themeBtn = page.locator('button[aria-label^="Theme:"]:visible').first();
  if (!(await themeBtn.count())) {
    note("error", "shell:theme", "the theme button is missing");
  } else {
    const label = await themeBtn.getAttribute("aria-label");
    const before = await page.evaluate(() => document.documentElement.classList.contains("dark"));
    await themeBtn.click();
    await page.waitForTimeout(300);
    const after = await page.evaluate(() => document.documentElement.classList.contains("dark"));
    if (before === after) note("error", "shell:theme", `a press did not change the theme (${label})`);
    const kept = await page.evaluate(() => localStorage.getItem("oc-sandbox-theme"));
    if (!kept) note("error", "shell:theme", "a pinned theme was not remembered");
    await collect(page, after ? "dark-instances" : "light-instances");
    await themeBtn.click();
    await page.waitForTimeout(250);
    const back = await page.evaluate(() => localStorage.getItem("oc-sandbox-theme"));
    if (back !== null) note("error", "shell:theme", `a second press did not return to the system (${back})`);
  }

  // A fresh visit follows the OS and stores nothing. Done in a clean context so
  // nothing from the checks above is already on disk.
  const clean = await browser.newContext({
    viewport: page.viewportSize(),
    colorScheme: "dark",
    serviceWorkers: "block",
    httpCredentials: { username: USER, password: PASS },
  });
  const fresh = await clean.newPage();
  await fresh.goto(BASE, { waitUntil: "networkidle" });
  const freshStored = await fresh.evaluate(() => localStorage.getItem("oc-sandbox-theme"));
  const freshDark = await fresh.evaluate(() => document.documentElement.classList.contains("dark"));
  if (freshStored !== null) {
    note("error", "shell:theme", `a fresh console stored a choice (${freshStored}) instead of following the system`);
  }
  if (!freshDark) note("error", "shell:theme", "a fresh console with a dark system did not start dark");
  await clean.close();

  // The card's overflow menu: a card cannot show nine buttons, so the rest
  // live behind one. It has to open, fit on screen, and close on Escape - a
  // menu that does none of those is worse than the buttons it replaced.
  await page.getByRole("button", { name: /^Instances/ }).last().click();
  await page.waitForTimeout(300);
  const more = page.getByRole("button", { name: /More actions for/ }).first();
  if (await more.count()) {
    const primary = await page
      .locator(".card-actions")
      .first()
      .locator("button, a")
      .count();
    if (primary > 5) note("warn", "card:actions", `${primary} primary actions in a card action row`);
    await more.click();
    await page.waitForTimeout(300);
    const menu = page.getByRole("menu").first();
    if (!(await menu.count())) {
      note("error", "card:menu", "the overflow menu did not open");
    } else {
      const box = await menu.boundingBox();
      const vp = page.viewportSize();
      if (!box || box.x < 0 || box.y < 0 || box.x + box.width > vp.width || box.y + box.height > vp.height) {
        note("error", "card:menu", `the overflow menu is off screen: ${JSON.stringify(box)} in ${JSON.stringify(vp)}`);
      }
      const items = await page.getByRole("menuitem").count();
      if (items === 0) note("error", "card:menu", "the overflow menu has no items");
      await collect(page, "card-menu");
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
      if (await page.getByRole("menu").count()) {
        note("error", "card:menu", "Escape did not close the overflow menu");
      }
    }
  } else {
    note("error", "card:menu", "no overflow menu on a card");
  }

  // Relative timestamps sane.
  const negativeAge = await page.evaluate(() => {
    for (const el of document.querySelectorAll("*")) {
      const t = (el.children.length ? "" : el.textContent || "").trim();
      if (/^-\d+[smhd] ago$/.test(t)) return t;
    }
    return null;
  });
  if (negativeAge) note("error", "instances:time", `negative age shown: ${negativeAge}`);

  if (consoleErrors.length) {
    for (const e of [...new Set(consoleErrors)].slice(0, 10)) {
      note("error", "console", e.slice(0, 160));
    }
  }

  await browser.close();

  const errors = findings.filter((f) => f.level === "error");
  const warns = findings.filter((f) => f.level === "warn");
  for (const f of [...errors, ...warns]) {
    console.log(`${f.level === "error" ? "FAIL" : "warn"}  ${f.area}  ${f.text}`);
  }
  console.log(`\n${errors.length} errors, ${warns.length} warnings`);
  process.exit(errors.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
