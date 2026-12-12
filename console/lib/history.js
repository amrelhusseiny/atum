// history.js - the pure half of the session archive.
//
// The console keeps a replica of each instance's OpenCode sessions: what was
// asked, what was answered, and enough of the shape to read it back after the
// sandbox that produced it is gone. Nothing here touches SQLite or the network,
// so the decisions - what counts as a message's text, what a session row holds,
// how an event stream is cut into events - are testable on their own.
//
// Two rules shape this file:
// 1. Never trust the instance's payload shapes. A field that is missing, null
//    or the wrong type must degrade to an empty value, not a crash.
// 2. The event stream is a *signal*, not a transport: it says "something
//    changed", and a poll fetches the change. That way the sync never depends
//    on the exact body an event carries.

// How many sessions the instance is asked for in one list call. The instance
// API paginates; a thousand covers every instance this console manages, and a
// store that outgrows it will say so in its stats rather than silently miss.
export const SESSION_LIST_LIMIT = 1000;

/**
 * The readable text of one message.
 *
 * A user message carries `text`; an assistant message carries a `content`
 * array of parts, and the parts that matter to a reader are the `text` ones.
 * Tool calls, reasoning and step markers are kept in `raw` for those who want
 * them, but they are not what a transcript is read for.
 */
export function extractText(message) {
  const m = message || {};
  if (typeof m.text === "string" && m.text) return m.text;
  if (Array.isArray(m.content)) {
    const parts = m.content
      .filter((p) => p && p.type === "text" && typeof p.text === "string")
      .map((p) => p.text);
    if (parts.length) return parts.join("\n");
  }
  return "";
}

/**
 * A session row from the instance's `/api/session` payload, or null when the
 * entry has no id - an entry without an id cannot be fetched back, so storing
 * it would only make the numbers lie.
 */
export function normaliseSession(raw) {
  if (!raw || typeof raw !== "object" || !raw.id) return null;
  const time = raw.time || {};
  const tokens = raw.tokens || {};
  return {
    id: String(raw.id),
    title: String(raw.title || "").slice(0, 300),
    agent: String(raw.agent || "").slice(0, 100),
    created: Number(time.created) || 0,
    updated: Number(time.updated) || 0,
    cost: Number(raw.cost) || 0,
    tokensIn: Number(tokens.input) || 0,
    tokensOut: Number(tokens.output) || 0,
  };
}

/**
 * A message row from the instance's `/api/session/:id/message` payload, or
 * null when it has no id. `time.created` is the sort key; the type is the
 * message's own ("user", "assistant", "agent-switched", ...) and is kept as
 * the instance spelled it - the archive must not rename what it copies.
 */
export function normaliseMessage(raw) {
  if (!raw || typeof raw !== "object" || !raw.id) return null;
  return {
    id: String(raw.id),
    type: String(raw.type || "").slice(0, 40),
    time: Number(raw?.time?.created) || 0,
    text: extractText(raw),
  };
}

/**
 * An incremental server-sent-events parser.
 *
 * Chunks arrive split at arbitrary points, so everything is buffered until a
 * blank line completes an event. Only `data:` lines carry a payload; a block
 * may carry several, which join with a newline, exactly as the SSE spec says.
 * A payload that is not JSON is handed back as a string rather than dropped -
 * the caller decides what to do with it, and "ignore" is a decision.
 *
 * Returns { push(chunk) -> payloads, flush() -> payloads }.
 */
export function makeEventParser() {
  let buffer = "";

  const block = (text) => {
    const data = text
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).replace(/^ /, ""));
    if (!data.length) return [];
    const payload = data.join("\n");
    try {
      return [JSON.parse(payload)];
    } catch {
      return [payload];
    }
  };

  return {
    push(chunk) {
      // CRLF and LF endings both occur in the wild, and a chunk can end
      // between the \r and the \n. Normalising the whole buffer each time
      // repairs both, and buffers are short, so the cost is nothing.
      buffer = (buffer + chunk).replace(/\r\n/g, "\n");
      const out = [];
      // Events are separated by a blank line. The trailing remainder may be
      // an incomplete event, so it stays buffered for the next chunk.
      for (;;) {
        const at = buffer.indexOf("\n\n");
        if (at < 0) break;
        const text = buffer.slice(0, at);
        buffer = buffer.slice(at + 2);
        out.push(...block(text));
      }
      return out;
    },
    flush() {
      const rest = buffer.replace(/\r\n/g, "\n").replace(/\r$/, "");
      buffer = "";
      return rest.trim() ? block(rest) : [];
    },
  };
}

// What the stats panel shows. Pure, so the page and the API agree. The shape
// deliberately distinguishes "the sandbox is gone" (destroyed, and its rows
// are kept on purpose) from "sessions the archive no longer holds" (never
// deleted - a destroyed sandbox's history is the reason this store exists).
export function summariseHistory(stats) {
  return {
    instances: stats.instances || 0,
    alive: stats.alive || 0,
    destroyed: stats.destroyed || 0,
    sessions: stats.sessions || 0,
    deletedSessions: stats.deletedSessions || 0,
    messages: stats.messages || 0,
    bytes: stats.bytes || 0,
    lastSync: stats.lastSync || "",
  };
}

// --- exporting a transcript ---------------------------------------------------

// A filename is a header value and a filesystem name at once: keep it to what
// both accept, and never let an instance name or a session id reach it raw.
export function safeName(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    // Leading dots would make a hidden file, and ".." would only ever be an
    // attempt at one. A download name needs neither.
    .replace(/^[.-]+|[.-]+$/g, "")
    .slice(0, 60) || "session";
}

/**
 * One archived transcript as a file.
 *
 * Markdown for a person (read it, paste it into an issue, hand it to a fresh
 * agent), JSON for a tool. The text is already extracted at sync time, so this
 * is a renderer, not a second reader: the archive stays the only source.
 */
export function renderTranscript({ instance, session, messages, destroyed = false }, { format = "md" } = {}) {
  const base = `${safeName(instance)}-${safeName(session.id)}`;
  if (format === "json") {
    return {
      filename: `${base}.json`,
      contentType: "application/json; charset=utf-8",
      body: `${JSON.stringify({ instance, destroyed, session, messages }, null, 2)}\n`,
    };
  }

  const lines = [];
  lines.push(`# ${session.title || session.id}`);
  lines.push("");
  lines.push(`- instance: \`${instance}\`${destroyed ? " (destroyed)" : ""}`);
  lines.push(`- session: \`${session.id}\``);
  if (session.agent) lines.push(`- agent: ${session.agent}`);
  if (session.created) lines.push(`- created: ${session.created}`);
  if (session.updated) lines.push(`- updated: ${session.updated}`);
  lines.push(`- messages: ${messages.length}`);
  if (session.cost) lines.push(`- cost: $${Number(session.cost).toFixed(4)}`);
  if (session.tokensIn || session.tokensOut) {
    lines.push(`- tokens: ${session.tokensIn || 0} in / ${session.tokensOut || 0} out`);
  }
  lines.push("");
  lines.push("---");

  for (const message of messages) {
    lines.push("");
    const who = message.type || "message";
    lines.push(`## ${who}${message.time ? ` · ${message.time}` : ""}`);
    lines.push("");
    // The text was extracted from the instance's payload at sync time. A
    // message with no text (a tool call, a switch) is still a line in the
    // record: dropping it would make the transcript read as if it never
    // happened.
    lines.push(message.text || `_(${who})_`);
    lines.push("");
    lines.push("---");
  }

  return {
    filename: `${base}.md`,
    contentType: "text/markdown; charset=utf-8",
    body: `${lines.join("\n").trimEnd()}\n`,
  };
}
