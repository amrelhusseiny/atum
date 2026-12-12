// usage-range.js - the since/until pair on a usage query, parsed once.
//
// Both mounts (`/api/usage` and `/api/v1/usage`) parse with this, for the same
// reason history-routes has one implementation: a parameter validated on one
// mount and ignored on the other is two behaviours wearing one name.
//
// Times are Unix milliseconds in UTC. A bare date means midnight UTC, on both
// ends, and the window is half-open: `since=2026-11-24&until=2026-11-25` is
// exactly one day. Reading `until` as "the end of that day" instead is an
// off-by-one that doubles a one-day report, so it is not offered. Getting a
// date wrong is silent and expensive, which is why the round-trip check below
// exists: Date.parse accepts 2026-02-30 and answers a day in March.

export const DAY_MS = 86_400_000;
export const ALL_TIME = Object.freeze({
  since: 0,
  until: Number.MAX_SAFE_INTEGER,
  all: true,
});

function bad(message) {
  return Object.assign(new Error(message), { status: 400 });
}

function parseOne(text, name) {
  const value = String(text ?? "").trim();
  if (!value) return null;
  if (value === "all") return name === "since" ? 0 : Number.MAX_SAFE_INTEGER;

  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const ms = Date.parse(dateOnly ? `${value}T00:00:00.000Z` : value);
  if (!Number.isFinite(ms)) throw bad(`${name} is not a date: ${value}`);
  if (dateOnly) {
    // A real calendar day, not a normalised one: "2026-02-30" must be refused,
    // not quietly become 2 March.
    if (new Date(ms).toISOString().slice(0, 10) !== value) {
      throw bad(`${name} is not a real day: ${value}`);
    }
    return ms;
  }
  return ms;
}

/**
 * Parse `?since=` and `?until=` into a half-open window in Unix milliseconds.
 *
 * No parameters at all is "all time" rather than an empty range: the panel's
 * default must be the whole history, because a total that silently starts at
 * zero is what made a destroyed instance look like a lost one.
 */
export function parseUsageRange(searchParams, { now = Date.now } = {}) {
  const get = (key) =>
    searchParams && typeof searchParams.get === "function" ? searchParams.get(key) : null;

  const since = parseOne(get("since"), "since");
  const until = parseOne(get("until"), "until");
  if (since !== null && until !== null && since > until) {
    throw bad("since is after until");
  }

  const from = since === null ? 0 : since;
  const to = until === null ? Number.MAX_SAFE_INTEGER : until;
  return {
    since: from,
    until: to,
    all: from === 0 && to === Number.MAX_SAFE_INTEGER,
    includesNow: to >= now(),
    sinceISO: from === 0 ? "" : new Date(from).toISOString(),
    untilISO: to === Number.MAX_SAFE_INTEGER ? "" : new Date(to).toISOString(),
  };
}
