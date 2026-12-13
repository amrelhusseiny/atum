# Streaming and transport protocols

**Status:** the terminal stream and MCP over HTTP are released; the archive and memory backups they can carry are unreleased. See [feature status](../feature-status.md).

OpenAPI describes request/response pairs. Two parts of this product are not
pairs: the browser terminal is a long-lived event stream, and MCP has its own
JSON-RPC transport. They are specified here in prose rather than bent into a
schema that would be wrong.

Both are on the console's own surface. Neither is part of the public
`/api/v1` contract.

## Terminal output: server-sent events

`GET /api/instances/{name}/terminal?session=<id>` answers
`text/event-stream`. The session id comes from `POST` on the same path.

The stream has three event kinds:

```text
data: "opencode-demo:/workspace# \u001b[6n"

event: control
data: {"cursor":0}

event: close
data:
```

| Event | Data | What a client does |
|---|---|---|
| default (`message`) | a JSON string of raw terminal output, escape sequences included | write it to the terminal emulator unchanged |
| `control` | a JSON object of the instance's control messages, such as the cursor position | handle it; do not paint it as output |
| `close` | empty | stop reading and close the terminal view |

Rules that matter to an implementation:

- **Replay first.** Output that arrived before the browser connected is written
  before the live stream. A reconnecting client therefore does not lose the
  prompt it was waiting for.
- **Input is a separate POST.** Keystrokes go to
  `POST /api/instances/{name}/terminal/input` as `{session, data}`; `data` is
  the raw string the terminal produced, including control sequences and pastes.
- **Resize is a separate POST.** `POST /api/instances/{name}/terminal/resize`
  takes `{session, cols, rows}` and forwards the size to the instance's pty. A
  full-screen TUI draws for the old size until it is told.
- **Idle sessions close.** A terminal with no listener for a minute is closed,
  so a crashed page does not hold a shell forever. `DELETE` on the terminal
  path closes it immediately, with `{session}` in the body.
- **One terminal per session id.** The id is opaque; do not construct one.
- **The console holds the internal WebSocket.** The console-to-instance
  WebSocket is an implementation detail and is not a public endpoint. Clients
  speak only the SSE and POST routes above.

The terminal is refused while the instance is asleep (`409`), because there is
no pod to hold a pty. Wake it first.

## MCP over HTTP

MCP is `POST /mcp`, at protocol revision `2026-07-28`. It is a separate
transport with its own error shape; it does not use the console's session
cookie and is not part of the `/api` surface.

| Property | Value |
|---|---|
| Method | `POST` only; `GET` and `DELETE` answer `405` |
| Protocol revision | `2026-07-28` |
| Credential | a console bearer token, with the same role and allowlist as `/api/v1` |
| Request body | one JSON-RPC 2.0 request, at most 1 MiB |
| Response | JSON by default; `text/event-stream` when the client sends `Accept: text/event-stream` |
| Sessions | none: every request is its own and carries its protocol version in `_meta` |

The tools are the console's own v1 calls executed against the loopback
interface with the caller's token. `tools/list` is filtered by the caller's
role, so a read-only token is not shown a destructive tool and then refused.

### The stream form

When the client asks for events, the response is one request's stream:

```text
: keepalive

event: message
data: {"jsonrpc":"2.0","id":1,"result":{...}}
```

A `: keepalive` comment is written every 15 seconds while a tool runs, so an
idle proxy does not drop the connection. The final JSON-RPC response arrives as
`event: message`, and then the stream ends. Closing the stream is the
cancellation signal: nothing else is sent for that request.

### Errors and headers

The transport enforces the revision rather than hoping for it:

- `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name` are checked against the
  body. A mismatch is `400` with JSON-RPC error `-32020`.
- The `Origin` header must be this host; another origin is `403`.
- A malformed body is `-32700`; an unknown method is `-32601`; invalid
  parameters are `-32602`.
- An old `initialize` receives `UnsupportedProtocolVersionError` (`-32022`),
  which is the probe a client uses before falling back.
- A token that is real but too narrow is `-32003`, not a generic refusal.

The stdio server (`mcp/console-mcp.mjs`) speaks the same tools and the same
authorization table, so a tool cannot mean one thing on one transport and
another on the other. Its tool list is generated in
[MCP tools](../mcp-tools.md).

## What is not streamed

There is no REST event stream for a prompt. `POST
/api/v1/instances/{name}/prompt` blocks until the answer is ready, or returns
`202` with the session when the caller did not ask to wait. Poll
`GET /api/v1/instances/{name}/messages?session=...` for the transcript. The
console's own pages use the instance's event stream through the console, but
that is not a documented public route.
