// The Activity panel's pure half: searching, grouping and paging the trail.
// The rules live in src/lib/audit-view.js so they can be tested without a
// browser, and so the panel cannot quietly disagree with what this asserts.
import test from "node:test";
import assert from "node:assert/strict";
import {
  GROUPS,
  PAGE_SIZE,
  PAGE_SIZE_NARROW,
  pageSizeFor,
  searchable,
  stamp,
  tone,
  view,
  when,
} from "../src/lib/audit-view.js";

const rec = (action, extra = {}) => ({
  at: "2026-11-14T18:00:00.000Z",
  actor: "alex",
  action,
  detail: action,
  ...extra,
});

function trail(n) {
  return Array.from({ length: n }, (_, i) =>
    rec("instance.shell", { at: `2026-11-14T18:${String(i % 60).padStart(2, "0")}:00.000Z`, detail: `shell ${i}` }),
  );
}

test("the trail is paged, and the page is clamped to what exists", () => {
  const rows = trail(60);
  const first = view(rows, { page: 1 });
  assert.equal(first.rows.length, PAGE_SIZE);
  assert.equal(first.pages, Math.ceil(60 / PAGE_SIZE));
  assert.equal(first.matched, 60);
  assert.equal(first.page, 1);
  // The last page holds the remainder, not a full page.
  const last = view(rows, { page: first.pages });
  assert.equal(last.rows.length, 60 - (first.pages - 1) * PAGE_SIZE);
  // A page past the end is clamped rather than rendering nothing.
  assert.equal(view(rows, { page: 999 }).page, first.pages);
  assert.equal(view(rows, { page: 0 }).page, 1);
  assert.equal(view(rows, { page: -3 }).page, 1);
});

test("the pages do not overlap and none is missed", () => {
  const rows = trail(60);
  const seen = [];
  for (let p = 1; p <= view(rows, {}).pages; p += 1) seen.push(...view(rows, { page: p }).rows);
  assert.equal(seen.length, 60);
  assert.equal(new Set(seen.map((r) => r.detail)).size, 60);
});

test("an empty trail is one empty page, not zero pages", () => {
  const empty = view([]);
  assert.equal(empty.matched, 0);
  assert.equal(empty.pages, 1);
  assert.equal(empty.rows.length, 0);
});

test("a search matches every word, across who, what, target and door", () => {
  const rows = [
    rec("instance.destroy", { target: "demo", detail: "gone", via: "api" }),
    rec("instance.shell", { target: "demo", detail: "opened a shell", via: "console" }),
    rec("instance.destroy", { actor: "someone", target: "other", detail: "gone", via: "console" }),
  ];
  // One word.
  assert.deepEqual(view(rows, { query: "destroy" }).rows.map((r) => r.target), ["demo", "other"]);
  // Two words: both have to match, so alex's destroys are not alex's shells.
  assert.deepEqual(view(rows, { query: "alex destroy" }).rows.map((r) => r.target), ["demo"]);
  // The target and the door are searchable too.
  assert.equal(view(rows, { query: "other" }).matched, 1);
  assert.equal(view(rows, { query: "api" }).matched, 1);
  // Case and extra spaces do not matter.
  assert.equal(view(rows, { query: "  ALEX   DESTROY " }).matched, 1);
  // A word that matches nothing is empty, not everything.
  assert.equal(view(rows, { query: "nothing-here" }).matched, 0);
});

test("a group and an actor narrow together", () => {
  const rows = [
    rec("instance.create", { actor: "alex" }),
    rec("instance.shell", { actor: "alex" }),
    rec("auth.login", { actor: "someone" }),
    rec("token.create", { actor: "alex" }),
  ];
  assert.equal(view(rows, { group: "instances" }).matched, 2);
  assert.equal(view(rows, { group: "auth" }).matched, 1);
  // A token is a credential: it is handed out and revoked like a key.
  assert.equal(view(rows, { group: "credentials" }).matched, 1);
  assert.equal(view(rows, { actor: "someone" }).matched, 1);
  assert.equal(view(rows, { group: "instances", actor: "alex" }).matched, 2);
  assert.equal(view(rows, { group: "unknown-group" }).matched, 4, "an unknown group falls back to all");
});

test("searching narrows the page count, so the reader is not on a ghost page", () => {
  // This is the bug the clamp exists for: filter a 60 event trail down to a
  // handful while the reader is on page 3, and there is no page 3 any more.
  const rows = trail(60);
  assert.equal(view(rows, { page: 3 }).page, 3);

  // Words match independently anywhere in the record, which is what makes
  // "alex destroy" useful. Here every record contains "shell" (the action) and
  // only some contain "1" (in the detail), so this is a word match, not a
  // phrase match. Pinned explicitly, because the difference matters.
  const narrowed = view(rows, { query: "shell 1", page: 3 });
  const withOne = rows.filter((r) => /\b1\b|1/.test(r.detail)).length;
  assert.equal(narrowed.matched, withOne);
  assert.ok(narrowed.matched < rows.length, "the search actually narrowed the trail");
  assert.equal(narrowed.pages, 1);
  assert.equal(narrowed.page, 1, "a narrowed trail is never left on page 3");
  assert.ok(narrowed.rows.length > 0);
  assert.ok(narrowed.rows.length <= PAGE_SIZE);
});

test("every action falls into exactly one group, or deliberately none", () => {
  // A new family of actions must not silently become invisible in every tab.
  const known = [
    "instance.create",
    "instance.hibernate",
    "credential.ssh-cert",
    "token.create",
    "auth.login",
    "provider.save",
    "secret.write",
    "mcp.tool",
  ];
  for (const action of known) {
    const groups = GROUPS.filter((g) => g.id !== "all" && g.match(action));
    assert.equal(groups.length, 1, `${action} is in ${groups.length} groups: ${groups.map((g) => g.id)}`);
  }
  // "All" is first, so an unknown action still shows there.
  assert.equal(GROUPS[0].id, "all");
  assert.equal(GROUPS[0].match("anything.at.all"), true);
});

test("when and stamp describe the same instant", () => {
  const now = Date.parse("2026-11-14T18:10:00.000Z");
  assert.equal(when("2026-11-14T18:09:50.000Z", now), "just now");
  assert.equal(when("2026-11-14T18:09:00.000Z", now), "a minute ago");
  assert.equal(when("2026-11-14T17:50:00.000Z", now), "20 min ago");
  assert.equal(when("2026-11-14T15:10:00.000Z", now), "3 h ago");
  // A clock skew must not read as the future.
  assert.equal(when("2026-11-14T18:20:00.000Z", now), "just now");
  // A malformed timestamp is passed through, not turned into a date in 1970.
  assert.equal(when("not a date", now), "not a date");
  assert.equal(stamp("2026-11-14T18:09:50.000Z"), "2026-11-14 18:09:50");
  assert.equal(stamp("not a date"), "not a date");
});

test("an action is coloured by what it does, and a refusal is loud", () => {
  assert.equal(tone("instance.destroy"), "signal");
  assert.equal(tone("token.revoke"), "signal");
  assert.equal(tone("instance.create"), "accent");
  assert.equal(tone("secret.write"), "accent");
  assert.equal(tone("auth.login.failed"), "chip");
  assert.equal(tone("instance.hibernate.refused"), "chip");
  assert.equal(tone("instance.shell"), undefined);
});

test("what is searchable is what is shown", () => {
  const r = rec("instance.shell", { target: "demo", detail: "opened a shell", via: "console", status: "ok" });
  assert.equal(searchable(r), "alex instance.shell demo opened a shell console ok");
  // An absent field contributes nothing rather than the string "undefined".
  assert.equal(searchable(rec("auth.login")), "alex auth.login auth.login");
});

test("a phone gets a screenful, not a desktop page", () => {
  // 25 rows is one screen in a table and seven on a phone, where each event is
  // a card. The panel picks by width; this pins the boundary.
  assert.equal(pageSizeFor(390), PAGE_SIZE_NARROW);
  assert.equal(pageSizeFor(639), PAGE_SIZE_NARROW);
  assert.equal(pageSizeFor(640), PAGE_SIZE);
  assert.equal(pageSizeFor(1280), PAGE_SIZE);
  // No measured width falls back to the desktop size rather than zero rows.
  assert.equal(pageSizeFor(0), PAGE_SIZE);
  assert.equal(pageSizeFor(NaN), PAGE_SIZE);

  // The paging arithmetic follows the size it was given, not a constant.
  const rows = trail(60);
  const narrow = view(rows, { pageSize: PAGE_SIZE_NARROW });
  assert.equal(narrow.rows.length, PAGE_SIZE_NARROW);
  assert.equal(narrow.pages, Math.ceil(60 / PAGE_SIZE_NARROW));
  assert.equal(narrow.pageSize, PAGE_SIZE_NARROW);
  // A nonsensical size must not produce a nonsensical page.
  assert.ok(view(rows, { pageSize: 0 }).rows.length >= 1);
  assert.ok(view(rows, { pageSize: -5 }).rows.length >= 1);
});
