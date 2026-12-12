// The shell window's arithmetic, and its address. Pure functions: the browser
// behaviour is the smoke test's job, but "does a restored window land on the
// screen" must not need one.
import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_FONT,
  MAX_FONT,
  MAX_HEIGHT,
  MAX_WIDTH,
  MIN_FONT,
  MIN_HEIGHT,
  MIN_WIDTH,
  MARGIN,
  clampFont,
  clampGeometry,
  defaultGeometry,
  parseGeometry,
  parseShellRoute,
} from "../lib/shell-geometry.js";

test("a new shell window is centred, large, and inside the viewport", () => {
  const g = defaultGeometry({ width: 1440, height: 900 });
  assert.ok(g.width <= MAX_WIDTH);
  assert.ok(g.height <= MAX_HEIGHT);
  assert.ok(g.width >= MIN_WIDTH);
  assert.ok(g.height >= MIN_HEIGHT);
  assert.equal(g.x, Math.round((1440 - g.width) / 2));
  assert.equal(g.y, Math.round((900 - g.height) / 2));
});

test("the default shrinks to fit a small desktop, never below the minimum", () => {
  const g = defaultGeometry({ width: 700, height: 500 });
  assert.ok(g.width <= 700 - 2 * MARGIN);
  assert.ok(g.height <= 500 - 2 * MARGIN);
  assert.ok(g.width >= MIN_WIDTH);
  assert.ok(g.height >= MIN_HEIGHT);
});

test("a window is clamped back onto the screen", () => {
  const viewport = { width: 1200, height: 800 };
  const off = clampGeometry({ x: -400, y: 2000, width: 500, height: 400 }, viewport);
  assert.equal(off.x, MARGIN);
  assert.equal(off.y, viewport.height - off.height - MARGIN);
  assert.equal(off.width, 500);
  assert.equal(off.height, 400);

  const huge = clampGeometry({ x: 10, y: 10, width: 5000, height: 5000 }, viewport);
  assert.equal(huge.width, viewport.width - 2 * MARGIN);
  assert.equal(huge.height, viewport.height - 2 * MARGIN);
  assert.equal(huge.x, MARGIN);
  assert.equal(huge.y, MARGIN);

  // A viewport smaller than the minimum still yields a usable rectangle: the
  // minimum gives way to the screen, never the other way round.
  const tiny = clampGeometry({ x: 0, y: 0, width: 500, height: 400 }, { width: 320, height: 240 });
  assert.ok(tiny.width <= 320 - 2 * MARGIN);
  assert.ok(tiny.height <= 240 - 2 * MARGIN);
});

test("a stored window is read only when all four numbers are real", () => {
  const viewport = { width: 1200, height: 800 };
  const g = parseGeometry('{"x":100,"y":80,"width":600,"height":400}', viewport);
  assert.deepEqual(g, { x: 100, y: 80, width: 600, height: 400 });

  assert.equal(parseGeometry("", viewport), null);
  assert.equal(parseGeometry("not json", viewport), null);
  assert.equal(parseGeometry("{}", viewport), null);
  assert.equal(parseGeometry('{"x":1,"y":2,"width":null,"height":4}', viewport), null);
  assert.equal(parseGeometry('{"x":1,"y":2,"width":600}', viewport), null);

  // Off-screen values are repaired, not rejected.
  const repaired = parseGeometry('{"x":9999,"y":9999,"width":600,"height":400}', viewport);
  assert.equal(repaired.x, viewport.width - 600 - MARGIN);
  assert.equal(repaired.y, viewport.height - 400 - MARGIN);
});

test("the shell route names an instance and carries only a real session", () => {
  assert.deepEqual(parseShellRoute("/shell/demo"), { name: "demo", session: "" });
  assert.deepEqual(parseShellRoute("/shell/demo/", "?session=t_ab12cd34"), {
    name: "demo",
    session: "t_ab12cd34",
  });
  assert.equal(parseShellRoute("/shell/"), null);
  assert.equal(parseShellRoute("/shell/a/b"), null);
  assert.equal(parseShellRoute("/shell/Bad_Name"), null);
  assert.equal(parseShellRoute("/"), null);
  assert.equal(parseShellRoute("/shell/%E0%A4%A"), null);
  // A session that is not the relay's shape is dropped, not sent on.
  assert.deepEqual(parseShellRoute("/shell/demo", "?session=../../etc/passwd"), {
    name: "demo",
    session: "",
  });
});

test("the zoom is kept between a readable floor and ceiling", () => {
  assert.equal(clampFont(12), 12);
  assert.equal(clampFont(2), MIN_FONT);
  assert.equal(clampFont(99), MAX_FONT);
  assert.equal(clampFont("14"), 14);
  assert.equal(clampFont("nonsense"), DEFAULT_FONT);
  assert.equal(clampFont(null), DEFAULT_FONT);
});
