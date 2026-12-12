// How the console decides light or dark, and the one thing that must never
// happen: writing a "choice" the user never made, which freezes the console on
// whatever the system said the first time it was opened.
//
// The module reads window.matchMedia and localStorage at call time, so a test
// installs both before importing.
import test from "node:test";
import assert from "node:assert/strict";

// A minimal window: a matchMedia whose answer the test can flip, and the
// listeners it registered, so the test can fire a change like the OS would.
function install({ dark = false, stored = null } = {}) {
  const listeners = new Set();
  const state = { dark, writes: [], removed: [] };
  const store = new Map();
  if (stored) store.set("oc-sandbox-theme", stored);

  globalThis.window = {
    matchMedia(query) {
      return {
        get matches() {
          return state.dark;
        },
        media: query,
        addEventListener: (_t, fn) => listeners.add(fn),
        removeEventListener: (_t, fn) => listeners.delete(fn),
      };
    },
    addEventListener() {},
    removeEventListener() {},
  };
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => {
      state.writes.push([k, v]);
      store.set(k, v);
    },
    removeItem: (k) => {
      state.removed.push(k);
      store.delete(k);
    },
  };
  globalThis.document = { documentElement: { classList: { toggle() {} }, style: {} } };

  return {
    state,
    flip(dark) {
      state.dark = dark;
      for (const fn of listeners) fn({ matches: dark });
    },
    listenerCount: () => listeners.size,
  };
}

// A fresh import each time: the module caches nothing across calls, but this
// keeps state leaking between tests if that ever changes.
async function theme(opts) {
  const env = install(opts);
  const mod = await import(`../src/lib/theme.js?t=${Math.random()}`);
  return { ...env, mod };
}

test("an untouched console follows the system", async () => {
  const { mod } = await theme({ dark: true });
  assert.equal(mod.stored(), null);
  assert.equal(mod.mode(), "system");
  assert.equal(mod.resolve(), "dark");

  const { mod: light } = await theme({ dark: false });
  assert.equal(light.resolve(), "light");
});

test("reading the theme never writes a choice", async () => {
  // This is the bug: the old code stored the system's answer on load, so
  // "follow the system" became "frozen at first visit" and nothing adapted.
  const { mod, state } = await theme({ dark: true });
  mod.resolve();
  mod.mode();
  mod.systemTheme();
  assert.deepEqual(state.writes, [], "reading must not persist anything");
});

test("a stored choice wins over the system", async () => {
  const { mod } = await theme({ dark: true, stored: "light" });
  assert.equal(mod.mode(), "light");
  assert.equal(mod.resolve(), "light");
});

test("a junk value is not a choice", async () => {
  const { mod } = await theme({ dark: false, stored: "blue" });
  assert.equal(mod.stored(), null);
  assert.equal(mod.mode(), "system");
});

test("the system changing is observable, so a listener can follow it", async () => {
  // The live listener lives in useTheme's effect, which needs a React renderer
  // to run. What this pins is the part the effect depends on: the media query
  // answers the *current* system state, not the one at import.
  const { mod, flip } = await theme({ dark: false });
  assert.equal(mod.systemTheme(), "light");
  flip(true);
  assert.equal(mod.systemTheme(), "dark", "a flipped system must be readable");
});

test("systemTheme answers the media query at the time it is asked", async () => {
  const { mod, flip } = await theme({ dark: false });
  assert.equal(mod.systemTheme(), "light");
  flip(true);
  assert.equal(mod.systemTheme(), "dark");
});

test("no matchMedia at all still answers something", async () => {
  globalThis.window = {};
  const mod = await import(`../src/lib/theme.js?t=${Math.random()}`);
  assert.equal(mod.systemTheme(), "light");
  assert.equal(mod.resolve(), "light");
});

test("one press always changes what you see, and it is reversible", async () => {
  const { mod } = await theme({ dark: false });
  // The button is a two-way switch: follow the system, or pin the colour you
  // are not looking at. A three-stop ring was the obvious design and it fails,
  // because "system" and the pinned colour can draw the same colour - so one
  // stop is a press that changes nothing.
  assert.equal(mod.nextMode("system", "light"), "dark");
  assert.equal(mod.nextMode("system", "dark"), "light");
  assert.equal(mod.nextMode("dark", "dark"), "system");
  assert.equal(mod.nextMode("light", "light"), "system");

  // Walk it both ways and check it alternates, with no repeated frame.
  for (const system of ["light", "dark"]) {
    let m = "system";
    let shown = system;
    const frames = [`system(${shown})`];
    for (let i = 0; i < 4; i += 1) {
      m = mod.nextMode(m, shown);
      shown = m === "system" ? system : m;
      frames.push(m === "system" ? `system(${shown})` : `pinned ${m}`);
    }
    for (let i = 1; i < frames.length; i += 1) {
      assert.notEqual(frames[i], frames[i - 1], `no-op press: ${frames.join(" -> ")}`);
    }
    assert.equal(frames[0], frames[2], "the switch must come back to where it started");
  }
});
