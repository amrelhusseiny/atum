// The session archive's rules: what a message's text is, what a session row
// holds, and how an event stream is cut into events. Pure - no SQLite, no
// cluster, no network - because these are the decisions everything else trusts.
import test from "node:test";
import assert from "node:assert/strict";
import {
  SESSION_LIST_LIMIT,
  extractText,
  makeEventParser,
  normaliseMessage,
  normaliseSession,
  renderTranscript,
  safeName,
  summariseHistory,
} from "../lib/history.js";

test("a user message's text is its text field", () => {
  assert.equal(extractText({ text: "reply with ack" }), "reply with ack");
  // An assistant message carries parts; only the text parts are readable.
  assert.equal(
    extractText({
      content: [
        { type: "reasoning", text: "thinking..." },
        { type: "text", text: "ack" },
        { type: "tool", text: "ignored" },
      ],
    }),
    "ack",
  );
  // Several text parts join with a newline, in order.
  assert.equal(
    extractText({ content: [{ type: "text", text: "one" }, { type: "text", text: "two" }] }),
    "one\ntwo",
  );
});

test("a message with no readable text degrades to empty, never a crash", () => {
  assert.equal(extractText(null), "");
  assert.equal(extractText({}), "");
  assert.equal(extractText({ content: "not an array" }), "");
  assert.equal(extractText({ content: [{ type: "reasoning", text: "x" }] }), "");
  assert.equal(extractText({ content: [] }), "");
  // A user message that says nothing is still a message, with no text.
  assert.equal(extractText({ text: "" }), "");
  assert.equal(extractText({ text: null, content: null }), "");
});

test("a session row is read defensively or refused", () => {
  const s = normaliseSession({
    id: "ses_1",
    title: "Deploy notes",
    agent: "build",
    time: { created: 1795344677488, updated: 1795344680197 },
    cost: 0.01,
    tokens: { input: 1438, output: 12 },
  });
  assert.deepEqual(s, {
    id: "ses_1",
    title: "Deploy notes",
    agent: "build",
    created: 1795344677488,
    updated: 1795344680197,
    cost: 0.01,
    tokensIn: 1438,
    tokensOut: 12,
  });
  // No id: nothing to fetch back, so nothing to store.
  assert.equal(normaliseSession(null), null);
  assert.equal(normaliseSession({}), null);
  assert.equal(normaliseSession({ id: "" }), null);
  // Missing pieces become defaults rather than crashes.
  const thin = normaliseSession({ id: "s2" });
  assert.equal(thin.title, "");
  assert.equal(thin.updated, 0);
  assert.equal(thin.cost, 0);
});

test("a message row is read defensively or refused", () => {
  const m = normaliseMessage({
    id: "msg_1",
    type: "user",
    time: { created: 1795344678235 },
    text: "hello",
  });
  assert.deepEqual(m, { id: "msg_1", type: "user", time: 1795344678235, text: "hello" });
  // An assistant message's text comes from its parts.
  const a = normaliseMessage({
    id: "msg_2",
    type: "assistant",
    time: { created: 2 },
    content: [{ type: "text", text: "hi" }],
  });
  assert.equal(a.text, "hi");
  // No id: not a message.
  assert.equal(normaliseMessage(null), null);
  assert.equal(normaliseMessage({ type: "user", text: "x" }), null);
  // The type is kept as the instance spelled it, truncated but not renamed.
  assert.equal(normaliseMessage({ id: "m", type: "agent-switched" }).type, "agent-switched");
});

test("an event parser reassembles events cut at arbitrary points", () => {
  const parser = makeEventParser();
  // One event split across three chunks, exactly as a stream delivers it.
  assert.deepEqual(parser.push('data: {"type":"se'), []);
  assert.deepEqual(parser.push('ssion.updated"}'), []);
  const events = parser.push("\n\n");
  assert.deepEqual(events, [{ type: "session.updated" }]);

  // Two events in one chunk, and the parser does not lose either.
  const both = makeEventParser().push(
    'data: {"a":1}\n\ndata: {"b":2}\n\n',
  );
  assert.deepEqual(both, [{ a: 1 }, { b: 2 }]);

  // A block with no data lines (comments, heartbeats) yields nothing.
  assert.deepEqual(makeEventParser().push(": keepalive\n\n"), []);

  // Several data lines in one event join with a newline, per the SSE spec.
  const joined = makeEventParser().push("data: line one\ndata: line two\n\n");
  assert.deepEqual(joined, ["line one\nline two"]);
});

test("a non-JSON payload is handed back as a string, not dropped", () => {
  const parser = makeEventParser();
  const events = parser.push("data: not json at all\n\n");
  assert.deepEqual(events, ["not json at all"]);
  // The caller decides what to do with it; dropping silently is a decision
  // made elsewhere, not a surprise inside the parser.
  const empty = makeEventParser().push("data: \n\n");
  assert.deepEqual(empty, [""]);
});

test("a parser handles crlf separators and a final flush", () => {
  // Some senders separate with \r\n\r\n and pad lines with \r.
  const crlf = makeEventParser().push('data: {"a":1}\r\n\r\n');
  assert.deepEqual(crlf, [{ a: 1 }]);
  // An event that never saw its blank line still comes out on flush.
  const late = makeEventParser();
  late.push("data: {\"b\":2}");
  assert.deepEqual(late.flush(), [{ b: 2 }]);
  // And flush does not invent an event from nothing.
  assert.deepEqual(makeEventParser().flush(), []);
});

test("the history stats shape is the same for the page and the API", () => {
  assert.deepEqual(summariseHistory({}), {
    instances: 0,
    alive: 0,
    destroyed: 0,
    sessions: 0,
    deletedSessions: 0,
    messages: 0,
    bytes: 0,
    lastSync: "",
  });
  const s = summariseHistory({
    instances: 7,
    alive: 5,
    destroyed: 2,
    sessions: 120,
    deletedSessions: 9,
    messages: 1747,
    bytes: 40 * 1024 * 1024,
    lastSync: "2026-11-22T12:00:00.000Z",
  });
  assert.equal(s.messages, 1747);
  assert.equal(s.destroyed, 2);
});

test("the session list limit is a real number a reader can act on", () => {
  // Pinned so the sync and the docs cannot disagree.
  assert.ok(SESSION_LIST_LIMIT >= 100, "the list call must ask for a page, not a sample");
});

// --- exporting a transcript ---------------------------------------------------

const transcript = {
  instance: "demo",
  destroyed: true,
  session: {
    id: "ses_1",
    title: "Deployment notes",
    agent: "build",
    created: "2026-11-24T09:00:00.000Z",
    updated: "2026-11-24T10:00:00.000Z",
    cost: 1.5,
    tokensIn: 1200,
    tokensOut: 300,
  },
  messages: [
    { id: "m1", type: "user", time: "2026-11-24T09:00:00.000Z", text: "why did the deploy fail?" },
    { id: "m2", type: "assistant", time: "2026-11-24T09:00:05.000Z", text: "the token expired" },
    { id: "m3", type: "agent-switched", time: "2026-11-24T09:01:00.000Z", text: "" },
  ],
};

test("a transcript exports as markdown a person can read", () => {
  const file = renderTranscript(transcript);
  assert.equal(file.filename, "demo-ses_1.md");
  assert.match(file.contentType, /text\/markdown/);
  assert.match(file.body, /^# Deployment notes/m);
  assert.match(file.body, /instance: `demo` \(destroyed\)/);
  assert.match(file.body, /- messages: 3/);
  assert.match(file.body, /## user · 2026-11-24T09:00:00.000Z/);
  assert.match(file.body, /the token expired/);
  // A message with no text is still a line: dropping it would make the
  // transcript read as if the switch never happened.
  assert.match(file.body, /_\(agent-switched\)_/);
});

test("a transcript exports as json, with the raw payloads only when asked", () => {
  const file = renderTranscript(
    { ...transcript, messages: [{ ...transcript.messages[0], raw: { id: "m1" } }] },
    { format: "json" },
  );
  assert.equal(file.filename, "demo-ses_1.json");
  assert.match(file.contentType, /application\/json/);
  const parsed = JSON.parse(file.body);
  assert.equal(parsed.instance, "demo");
  assert.equal(parsed.destroyed, true);
  assert.equal(parsed.messages[0].raw.id, "m1");
});

test("a filename cannot leave its directory", () => {
  assert.equal(safeName("../../etc/passwd"), "etc-passwd");
  assert.equal(safeName("a b/c"), "a-b-c");
  assert.equal(safeName(""), "session");
  assert.equal(safeName("x".repeat(200)).length, 60);
});
