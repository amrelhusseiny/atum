// The archive's read surface, over HTTP rather than SQL: the routes the
// History view opens on, and the refusals that keep a bad query from looking
// like an empty archive.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  closeSessions,
  markSourceDeleted,
  openSessions,
  replaceMessages,
  upsertSeen,
  upsertSession,
} from "../lib/history-store.js";
import { historyRoutes } from "../lib/history-routes.js";

const t0 = Date.parse("2026-11-24T09:00:00.000Z");

function seed() {
  const dir = mkdtempSync(join(tmpdir(), "history-routes-"));
  openSessions(join(dir, "sessions.db"));
  upsertSession("demo", {
    id: "ses_1",
    title: "Deployment notes",
    agent: "build",
    created: t0,
    updated: t0 + 60_000,
    cost: 1.25,
    tokensIn: 100,
    tokensOut: 10,
  });
  replaceMessages("demo", "ses_1", [
    { id: "m1", type: "user", time: t0, text: "why did the deployment fail?", raw: JSON.stringify({ id: "m1" }) },
    { id: "m2", type: "assistant", time: t0 + 1000, text: "the token expired", raw: JSON.stringify({ id: "m2" }) },
  ]);
  upsertSeen("demo", t0 + 120_000);
  upsertSession("gone", {
    id: "ses_2",
    title: "A sandbox that is gone",
    agent: "plan",
    created: t0,
    updated: t0 + 30_000,
    cost: 0,
    tokensIn: 5,
    tokensOut: 1,
  });
  replaceMessages("gone", "ses_2", [
    { id: "m3", type: "user", time: t0, text: "search me before the destroy", raw: JSON.stringify({ id: "m3" }) },
  ]);
  upsertSeen("gone", t0 + 40_000);
  markSourceDeleted("gone");
  return () => {
    closeSessions();
    rmSync(dir, { recursive: true, force: true });
  };
}

function call(rest, { method = "GET", query = "" } = {}) {
  const url = new URL(`http://console/api/history${rest}${query}`);
  const req = { method, headers: {} };
  const res = {
    req,
    statusCode: 0,
    headers: {},
    payload: "",
    writeHead(status, headers) {
      this.statusCode = status;
      this.headers = headers || {};
    },
    end(body) {
      this.payload = body ? String(body) : "";
    },
  };
  return {
    res,
    run: () => historyRoutes(req, res, url, rest, {}),
    json: () => JSON.parse(res.payload),
  };
}

test("the archive lists every instance, destroyed ones included", async () => {
  const done = seed();
  try {
    const { res, run, json } = call("/instances");
    await run();
    assert.equal(res.statusCode, 200);
    const body = json();
    assert.equal(body.count, 2);
    const demo = body.instances.find((i) => i.name === "demo");
    const gone = body.instances.find((i) => i.name === "gone");
    assert.equal(demo.sessions, 1);
    assert.equal(demo.messages, 2);
    assert.equal(demo.destroyed, false);
    assert.equal(gone.destroyed, true);
    assert.equal(gone.keptSessions, 1);
  } finally {
    done();
  }
});

test("search returns the message, its session and a snippet", async () => {
  const done = seed();
  try {
    const { res, run, json } = call("/search", { query: "?q=deploy" });
    await run();
    assert.equal(res.statusCode, 200);
    const body = json();
    assert.equal(body.total, 1);
    assert.equal(body.results[0].instance, "demo");
    assert.equal(body.results[0].session, "ses_1");
    assert.equal(body.results[0].title, "Deployment notes");
    assert.match(body.results[0].snippet, /\[deployment\]/);
    assert.equal(body.results[0].destroyed, false);
  } finally {
    done();
  }
});

test("search can be narrowed to a destroyed instance", async () => {
  const done = seed();
  try {
    const { run, json } = call("/search", { query: "?q=destroy&instance=gone" });
    await run();
    const body = json();
    assert.equal(body.total, 1);
    assert.equal(body.results[0].destroyed, true);
    assert.equal(body.results[0].instance, "gone");
  } finally {
    done();
  }
});

test("an empty search is a 400, not every message", async () => {
  const done = seed();
  try {
    await assert.rejects(
      () => call("/search").run(),
      (err) => err.status === 400 && /q is required/.test(err.message),
    );
  } finally {
    done();
  }
});

test("a date the search cannot read is a 400 naming the parameter", async () => {
  const done = seed();
  try {
    await assert.rejects(
      () => call("/search", { query: "?q=deploy&since=2026-02-30" }).run(),
      (err) => err.status === 400 && /since is not a real day/.test(err.message),
    );
  } finally {
    done();
  }
});

test("one session reads back, and a missing one is a 404", async () => {
  const done = seed();
  try {
    const found = call("/instances/gone/sessions/ses_2");
    await found.run();
    assert.equal(found.res.statusCode, 200);
    assert.equal(found.json().session.id, "ses_2");
    assert.equal(found.json().session.instanceDestroyed, true);

    await assert.rejects(
      () => call("/instances/demo/sessions/nope").run(),
      (err) => err.status === 404,
    );
  } finally {
    done();
  }
});

test("a transcript downloads as markdown, and says its source is gone", async () => {
  const done = seed();
  try {
    const { res, run } = call("/instances/gone/sessions/ses_2/export");
    await run();
    assert.equal(res.statusCode, 200);
    assert.match(res.headers["content-type"], /text\/markdown/);
    assert.equal(res.headers["content-disposition"], 'attachment; filename="gone-ses_2.md"');
    assert.match(res.payload, /^# A sandbox that is gone/m);
    assert.match(res.payload, /instance: `gone` \(destroyed\)/);
    assert.match(res.payload, /search me before the destroy/);
  } finally {
    done();
  }
});

test("a transcript downloads as json when asked", async () => {
  const done = seed();
  try {
    const { res, run } = call("/instances/demo/sessions/ses_1/export", { query: "?format=json&raw=1" });
    await run();
    assert.equal(res.statusCode, 200);
    assert.match(res.headers["content-type"], /application\/json/);
    const body = JSON.parse(res.payload);
    assert.equal(body.instance, "demo");
    assert.equal(body.session.id, "ses_1");
    assert.equal(body.messages[0].raw.id, "m1");
  } finally {
    done();
  }
});

test("a path this handler does not own falls through", async () => {
  const done = seed();
  try {
    const { run } = call("/nope");
    assert.equal(await run(), false);
  } finally {
    done();
  }
});
