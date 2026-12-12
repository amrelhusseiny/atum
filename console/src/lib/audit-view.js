// audit-view.js - the pure half of the Activity panel.
//
// Searching, filtering and paging the audit trail, kept out of the component so
// the rules can be tested without a browser. The trail is small (a Secret holds
// the newest few hundred records, and the console caps it), so the whole thing
// is read once and narrowed here: no request per keystroke, no request per page.

// A page is a screenful, not a fixed number: 25 rows is one screen on a
// desktop table and seven on a phone, where each event is a card. The panel
// picks by the width it is rendered at.
export const PAGE_SIZE = 25;
export const PAGE_SIZE_NARROW = 10;

export function pageSizeFor(width) {
  return width > 0 && width < 640 ? PAGE_SIZE_NARROW : PAGE_SIZE;
}

/** @typedef {{ at: string, actor: string, action: string, detail: string,
 *              target?: string, status?: string, via?: string }} AuditRecord */

// The trail is grouped by what the action touched. A reader looking for "who
// destroyed that instance" thinks in resources, not in verbs.
export const GROUPS = [
  { id: "all", label: "All", match: () => true },
  {
    id: "instances",
    label: "Instances",
    match: (a) => a.startsWith("instance."),
  },
  {
    id: "credentials",
    label: "Credentials",
    // A token *is* a credential: it is handed out and revoked like a key.
    match: (a) => a.startsWith("credential.") || a.startsWith("token."),
  },
  { id: "auth", label: "Sign in", match: (a) => a.startsWith("auth.") },
  {
    id: "config",
    label: "Config",
    match: (a) => a.startsWith("provider.") || a.startsWith("secret."),
  },
  {
    id: "agents",
    label: "Agents",
    match: (a) => a.startsWith("mcp.") || a.startsWith("agent."),
  },
];

// A lifetime phrase for the age of an event, at a given moment. `now` is a
// parameter so the answer is testable and does not drift mid-render.
export function when(at, now = Date.now()) {
  const then = Date.parse(at);
  if (!Number.isFinite(then)) return at;
  const seconds = Math.round((now - then) / 1000);
  if (seconds < 0) return "just now";
  if (seconds < 45) return "just now";
  if (seconds < 90) return "a minute ago";
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 86_400) return `${Math.round(seconds / 3600)} h ago`;
  return new Date(then).toLocaleString();
}

// The exact instant, for a tooltip: "8 min ago" is not an audit trail.
export function stamp(at) {
  const then = Date.parse(at);
  return Number.isFinite(then)
    ? new Date(then).toISOString().replace("T", " ").slice(0, 19)
    : at;
}

// The verb, coloured by what it does to the world. A read is quiet, a destroy
// is not.
export function tone(action) {
  if (
    action.includes("destroy") ||
    action.includes("delete") ||
    action.includes("revoke")
  ) {
    return "signal";
  }
  if (
    action.includes("create") ||
    action.includes("write") ||
    action.includes("save")
  ) {
    return "accent";
  }
  if (action.includes("failed") || action.includes("denied") || action.includes("refused")) {
    return "chip";
  }
  return undefined;
}

// The record as one line of text, so a search finds what the reader can see:
// the actor, the verb, the target and the detail all count.
export function searchable(record) {
  return [record.actor, record.action, record.target, record.detail, record.via, record.status]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

/**
 * Narrow and page the trail.
 *
 * The query is split on whitespace and every word has to match, so
 * "alex destroy" finds alex's destroys but not alex's shells. That is the
 * behaviour a search box is expected to have, and it is what makes a two word
 * search useful in a log where every line already contains a name.
 */
export function view(records, { group = "all", actor = "", query = "", page = 1, pageSize = PAGE_SIZE } = {}) {
  const g = GROUPS.find((x) => x.id === group) || GROUPS[0];
  const words = String(query).trim().toLowerCase().split(/\s+/).filter(Boolean);

  const matched = records.filter((r) => {
    if (!g.match(r.action)) return false;
    if (actor && r.actor !== actor) return false;
    if (!words.length) return true;
    const hay = searchable(r);
    return words.every((w) => hay.includes(w));
  });

  const size = Math.max(1, Math.floor(pageSize) || PAGE_SIZE);
  const pages = Math.max(1, Math.ceil(matched.length / size));
  // A filter that shrinks the result must not leave the reader on a page that
  // no longer exists: clamp rather than render "nothing" beside "1 of 3".
  const current = Math.min(Math.max(1, Math.floor(page) || 1), pages);
  const start = (current - 1) * size;

  return {
    matched: matched.length,
    pages,
    page: current,
    pageSize: size,
    rows: matched.slice(start, start + size),
  };
}
