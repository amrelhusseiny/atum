# Use the console

**Status:** Released in v2.0.0. Applies to `main`.

## The console

`http://console.<your-domain>` — one dashboard, with a destination for every
job, shown in the masthead on a desktop and in a bottom bar plus a **More**
sheet on a phone.

| Tab | What it is for | Guide |
|---|---|---|
| **Instances** | every sandbox as a card, or as a compact table | this page |
| **Usage** | tokens, cost and sessions; the time window is unreleased | [usage](usage.md) |
| **Activity** | the audit trail, searchable and filterable | [audit trail](audit-trail.md) |
| **History** | every archived transcript, destroyed sandboxes included | [session history](session-history.md) |
| **Memory** | documents, vectors, search and store backup | [memory](memory-and-search.md) |
| **Secrets** | named credentials, write-only | [secrets and providers](secrets-and-providers.md) |
| **Providers** | AI endpoints, their keys and their model lists | [secrets and providers](secrets-and-providers.md) |
| **Access** | people, roles and API tokens (admin only) | [people and roles](people-roles-tokens.md) |
| **Help** | the manual, and which build is serving it | this page |

**History** and **Memory** are implemented on `main` and not yet in a tagged
release; see [feature status](../reference/feature-status.md).

**Instances** — every instance as a card: state, node port, restarts, the
memory it is using, age, and the **OpenCode version it is actually running**.
Open the web UI, tail the logs, open a **shell**, restart, **duplicate** or
destroy it, all in place. The toggle in the masthead switches between
**cards** and a **compact table** when you want more on screen; the choice is
remembered.

**Restart** replaces the pod. The session history and the files live in the
instance's data and workspace directories, so they go with the pod — unless
the instance was created **persistent**, which gives it volumes of its own
and keeps both across a restart, a rollout or an eviction. The console says
which of the two happened.

The console is **not a live view**: it reads the cluster when it opens and
when you press ⟳. The masthead says when it last did, and how busy the
namespace is — the cpu and the memory the instances are using. Those two are
the exception: they read themselves every ten seconds, because a counter
nobody can watch is not a counter. The node's own totals are cluster scoped,
and the console is not allowed to read them, so the indicator is what the
console can see: the workloads it manages.

Each card also shows the instance's **username and password** with a copy
button, and the way in from another machine: **Connect** downloads one script
that opens a shell, and **Key** downloads the key for `~/.ssh/config` or scp.

**Secrets** — add, edit and remove credentials. Values are **write-only**:
the API never returns them, not even to the console's own UI.

**Providers** — pair an AI endpoint with a key, then pick it when creating an
instance. The key is stored in the console and stays in the broker; the
container points at the broker's loopback proxy, so the agent is configured
from the first prompt without holding the key. Presets for **OpenCode Go**,
**Command Code**, Anthropic, OpenAI, Google, Groq and OpenRouter, plus
**Custom (OpenAI-compatible)** for any other endpoint. Replace a key on either
tab. A running container's broker reloads its secrets within a few seconds, so
the new value applies without recreating it.

The provider form has **Test connection**. It reads the model list from the
endpoint, fills the Models field, and reports the HTTP status, latency and a
hint when authentication or the URL is wrong. **Refresh models** on the
Providers page does the same for one provider or for all of them. Saving also
refreshes the list; a failed refresh is reported instead of becoming a silent
success.

Use the **API base URL**, usually ending in `/v1` — not the full
`/chat/completions` endpoint. A pasted completion URL is normalized, but a
wrong path is still shown as an error rather than saved as if it worked.

A provider's **model list is read from the endpoint itself** (`<baseURL>/models`),
not typed in by hand, and every container made with it carries that list as it
is at that moment — free ones first, the Claude family routed to its own
protocol, and only the models that can call tools. Models an endpoint adds or retires need no code change:
refresh the list, and the next container carries it. A running container keeps
the list it was created with.

**New instance** — a name, a provider and a model, and it is live. Instances
are OpenCode servers: the card says which release it actually runs, and **Open**
takes you to its UI already signed in.

The console's **Files** and **Shell** panels use the instance's own APIs
(`/api/fs/*` and `/api/pty`), so there is nothing extra running in the
container.

**Help** — the manual, in the console. What the card's chips mean, what each
button does, how a host is published (by the agent or by `atum expose`), what the
Secrets tab stores, how providers and their models work, and what is
disposable. It is written for the person in front of the screen, not for a
release note.
