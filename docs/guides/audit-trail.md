# Read the audit trail

**Status:** Released in v2.0.0. Applies to `main`.

## The audit trail

Every action that changes something, or hands out a credential, is recorded:
instance create/destroy/restart/expose/pair/shell, sleep and wake (including a
refusal and its reason), ssh keys and certificates, providers, secrets, api
tokens, sign in and out, and every MCP tool that writes. A record carries who,
what, against which instance, and through which door:

```json
{ "at": "2026-11-14T18:34:00.517Z", "actor": "alex",
  "action": "instance.shell", "detail": "opened a shell",
  "target": "demo", "via": "console" }
```

It is kept in the `opencode-audit` Secret rather than in the console's memory,
so a rollout does not erase it — the console restores it on boot.

The **Activity** tab is the readable view. It is **searchable** across who,
what, the instance and the door — every word has to match, so `alex destroy`
finds alex's destroys rather than every line that mentions alex — and it
**pages** by the screenful (25 rows in the desktop table, 10 cards on a phone)
so a few hundred events stay readable. Group by resource, filter by actor, and
`Export` downloads what the filter shows, not the whole trail. The same records
are on `/api/audit` and `/api/v1/audit`, and in `kubectl logs` as flat `audit:`
lines.

| Where | Shape |
|---|---|
| `GET /api/audit` | `{ events: string[], records: [...], limit }` — `events` keeps the old flat lines |
| `GET /api/v1/audit` | `{ events: string[] }` |
| `kubectl logs` | `audit: <time>  <actor>  <action> [<target>]  <detail>` |

The value of a secret is never in the trail; only that the key changed.
