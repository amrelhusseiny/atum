# Connect an agent over MCP

**Status:** MCP over stdio and HTTP, role filtering and the core tools are
released in v2.0.0. The memory tools and the archive tools listed below ship
with features that are implemented on `main` and **not in a tagged release** —
see [feature status](../reference/feature-status.md).

## An MCP server

`./scripts/mcp.sh` speaks MCP over stdio: it mints a token with the console
password, runs the server, and revokes the token when it exits. Point a client
at it and the console's operations become tools — discovery, list, create, get,
prompt, transcript, logs, files, expose, Usage, destroy, sleep, wake, audit, the
memory store and the session archive. `tools/list` is filtered by role, so a
token only sees what it may run. The full list, and the generated counts per
role, are in the [MCP tool reference](../reference/mcp-tools.md).

```json
{ "mcpServers": {
    "sandbox": { "command": "/path/to/opencode-sandbox/scripts/mcp.sh" }
} }
```

Call `console_models` first; it returns the provider/model pairs with a key on
file and the `build`/`plan` modes. Then create with one pair. An instance carries every configured provider, so
`console_run_prompt` may use any of them; a provider the instance does not
carry is refused. `console_run_prompt` waits by
default and returns the last assistant message plus `status`, `tokens`, `cost`
and `elapsedMs`, so "run this experiment and report" is one tool call. `session`
is optional on `console_messages` (it uses the newest), `create_instance`
accepts `waitSeconds`, `expose` accepts `remove:true`, and `instance`/`name`
are interchangeable in the tool arguments. (`console_expose` keeps `name` for
the app subdomain and uses `instance` for the target.) `console_expose` gives
the result a hostname the user can open.

### Over HTTP, without installing anything

The console speaks MCP itself at `https://console.example.com/mcp`, revision
`2026-07-28`: one `POST` endpoint, no local process. Mint a token (the console's
Tokens panel, or `POST /api/v1/tokens` with `"write"` if the client will create
or destroy), then point the client at the URL:

```json
{ "mcp": {
    "sandbox": {
      "type": "remote",
      "url": "https://console.example.com/mcp",
      "oauth": false,
      "headers": { "Authorization": "Bearer oc_…" },
      "timeout": 900000
    }
} }
```

`"oauth": false` matters: without it a client that sees a `401` may try to
discover an authorization server, and this endpoint authenticates with the
console's own bearer tokens. The token is named, scoped and revocable; a
read-only token sees only the read tools, and asking for a write tool is a
`403`.

The client must also trust the console's certificate. On a private CA (see
[TLS](tailnet-and-tls.md#tls-for-the-console)), export the CA **before starting
the client** —
OpenCode, Node and Bun read it at startup, not per connection:

```bash
export NODE_EXTRA_CA_CERTS=$HOME/.opencode-sandbox-ca.crt
```

A client whose process was already running when the certificate appeared keeps
the old trust store until it is restarted.

| | |
|---|---|
| `server/discover` | implemented, with `supportedVersions`, capabilities and identity |
| handshake | none — `initialize` is gone; a legacy probe gets `-32022` |
| results | every one carries `resultType`; lists carry `ttlMs` + `cacheScope` |
| headers | `MCP-Protocol-Version`, `Mcp-Method`, `Mcp-Name` are checked against the body (`-32020`) |
| `Origin` | checked against the console's host (`403` when it is foreign) |
| streams | `GET`/`DELETE` are `405`; a long tool call answers on a request-scoped SSE stream with keepalives |
| sessions | none; state is the instance's own session id, passed as a tool argument |

Results are JSON in a text block. Object results also carry
`structuredContent`; arrays stay text-only, because some clients validate that
field as an object and reject the call otherwise.

A request by hand:

```bash
curl -s https://console.example.com/mcp \
  -H "Authorization: Bearer $TOKEN" \
  -H "MCP-Protocol-Version: 2026-07-28" \
  -H "Mcp-Method: tools/list" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list",
       "params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}'
```

`console_run_prompt` still waits by default, which is why the example sets
`timeout` — the server keeps the stream alive, but the client's own deadline is
the one that fires first. It also requires `provider` and `model`, plus
`agent: "build"` or `"plan"`. Pass `"wait": false` to get the
session back immediately and read the answer with `console_messages` instead.

OAuth is the next rung, not this one: today the endpoint takes the same tokens
`/api/v1` takes. When it lands, the 401 grows a `resource_metadata` link and
the tool code does not change.
