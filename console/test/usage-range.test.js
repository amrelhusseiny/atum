// The window on a usage query.
//
// A cost report is the one place an off-by-one is invisible and expensive: a
// day counted twice, or a day quietly dropped, still looks like a number.
import test from "node:test";
import assert from "node:assert/strict";
import { DAY_MS, parseUsageRange } from "../lib/usage-range.js";

const NOW = Date.parse("2026-11-27T12:00:00.000Z");
const params = (query) => new URLSearchParams(query);

test("no parameters is all time, not an empty window", () => {
  const range = parseUsageRange(params(""), { now: () => NOW });
  assert.equal(range.all, true);
  assert.equal(range.since, 0);
  assert.equal(range.until, Number.MAX_SAFE_INTEGER);
  assert.equal(range.sinceISO, "");
  assert.equal(range.untilISO, "");
  assert.equal(range.includesNow, true);
});

test("both bare dates are midnight UTC, and the window is half-open", () => {
  const range = parseUsageRange(params("since=2026-11-01&until=2026-11-27"), {
    now: () => NOW,
  });
  assert.equal(range.since, Date.parse("2026-11-01T00:00:00.000Z"));
  // Exclusive: the 27th is not in a window that ends at its midnight. Reading
  // this as "the end of the 27th" is how a one-day report becomes two.
  assert.equal(range.until, Date.parse("2026-11-27T00:00:00.000Z"));
  assert.equal(range.until - range.since, 26 * DAY_MS);
  assert.equal(range.all, false);
});

test("a one-day window is exactly one day", () => {
  const range = parseUsageRange(params("since=2026-11-24&until=2026-11-25"), {
    now: () => NOW,
  });
  assert.equal(range.until - range.since, DAY_MS);
});

test("a full timestamp is taken as given", () => {
  const range = parseUsageRange(
    params("since=2026-11-01T06:30:00.000Z&until=2026-11-02T00:00:00.000Z"),
    { now: () => NOW },
  );
  assert.equal(range.since, Date.parse("2026-11-01T06:30:00.000Z"));
  assert.equal(range.until, Date.parse("2026-11-02T00:00:00.000Z"));
});

test("all is accepted on either end", () => {
  const range = parseUsageRange(params("since=all&until=2026-11-27"), { now: () => NOW });
  assert.equal(range.since, 0);
  assert.equal(range.all, false);
  assert.equal(range.untilISO, "2026-11-27T00:00:00.000Z");
});

test("a window in the past does not include the present", () => {
  const range = parseUsageRange(params("since=2026-11-01&until=2026-11-02"), {
    now: () => NOW,
  });
  assert.equal(range.includesNow, false);
});

test("a window that runs past today includes the present", () => {
  const range = parseUsageRange(params("since=2026-11-01&until=2026-11-28"), {
    now: () => NOW,
  });
  assert.equal(range.includesNow, true);
});

test("nonsense is a 400 naming the parameter", () => {
  assert.throws(
    () => parseUsageRange(params("since=last-tuesday"), { now: () => NOW }),
    (err) => err.status === 400 && /since is not a date/.test(err.message),
  );
  assert.throws(
    () => parseUsageRange(params("until=2026-11-27T99:00:00Z"), { now: () => NOW }),
    (err) => err.status === 400 && /until is not a date/.test(err.message),
  );
});

test("a day that does not exist is refused, not normalised", () => {
  // Date.parse answers 2 March for this; a query that silently widens by a day
  // is the same class of bug as one that silently narrows.
  assert.throws(
    () => parseUsageRange(params("since=2026-02-30"), { now: () => NOW }),
    (err) => err.status === 400 && /not a real day/.test(err.message),
  );
});

test("an inverted window is a 400, not a zero", () => {
  assert.throws(
    () => parseUsageRange(params("since=2026-11-27&until=2026-11-01"), { now: () => NOW }),
    (err) => err.status === 400 && /since is after until/.test(err.message),
  );
});
