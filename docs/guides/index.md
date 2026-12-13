# How-to guides

**Status:** navigation; each linked page carries its own status line.

One page per task. Each assumes you have a working deployment (see
[Start](../start/index.md)) and says what it changes and how to undo it.

## Run and reach a sandbox

| Guide | What it covers |
|---|---|
| [Use the console](using-the-console.md) | the tabs, cards vs table, what each action does |
| [Connect to a sandbox](connect-to-a-sandbox.md) | open, reach from another machine, use from an editor |
| [Open a shell](shell.md) | the terminal panel, paste, resize, the pop-out window |
| [Publish a port](publish-a-port.md) | a hostname for an app the agent serves, and why `0.0.0.0` matters |
| [SSH and keys](ssh-and-keys.md) | the ten-minute certificate, the static key, the Connect script |
| [Sleep, wake and upgrade](sleep-wake-upgrade.md) | release RAM, move to another OpenCode version, roll back |

## Configuration

| Guide | What it covers |
|---|---|
| [Secrets and providers](secrets-and-providers.md) | named credentials, provider presets, model discovery, the broker allowlist |
| [People, roles and tokens](people-roles-tokens.md) | who may sign in, what each role may do, how to mint a token |
| [Use the HTTP API](use-the-api.md) | tokens, one call to run a prompt, the proxy to the instance |
| [Connect an agent over MCP](use-mcp.md) | stdio and HTTP transports, what a role can see |

## Data

| Guide | What it covers |
|---|---|
| [Memory and search](memory-and-search.md) | documents, chunks, the three search modes, scopes *unreleased* |
| [Session history](session-history.md) | the archive, transcripts, full-text search *unreleased* |
| [Back up and restore](back-up-and-restore.md) | whole-store export and import, and moving both stores to another cluster *unreleased* |

## Operate

| Guide | What it covers |
|---|---|
| [Read the audit trail](audit-trail.md) | who did what, filters, export |
| [Run on a tailnet and serve TLS](tailnet-and-tls.md) | Tailscale hosts, a private CA, HTTP/3 |
| [Give a roaming host a stable address](stable-address.md) | when a laptop changes networks |
| [Troubleshoot](troubleshoot.md) | the three failures that account for almost all of them |

A feature marked *unreleased* is on `main` and not in a tagged release — see
[feature status](../reference/feature-status.md).
