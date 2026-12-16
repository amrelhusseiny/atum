# Atum documentation

**Status:** describes the `main` branch. The released line is v2.0.0, recorded
in [`CHANGELOG.md`](../CHANGELOG.md).

Disposable agent sandboxes, with a console that runs them. This
documentation is organised by what you are trying to do, not by how the code is
laid out.

**Project maturity:** experimental. Atum is under active development;
automated tests and CI pass, but this rebranded version has not completed
fresh-install or end-to-end runtime qualification. The `atum.dev`
annotation domain is provisional pending domain confirmation. See
[feature status](reference/feature-status.md) for what each claim rests on.

| | |
|---|---|
| **[Start](start/index.md)** | choose an install path — a cluster or Docker — then create and use your first sandbox. |
| **[Guides](guides/index.md)** | one page per task: use the CLI, publish a port, connect over SSH, add a provider, manage people, run a deploy pipeline, read the audit trail. |
| **[Reference](reference/index.md)** | the API, the generated MCP tool list, CLI commands, configuration keys, roles, the instance template. |
| **[Explanation](explanation/index.md)** | why it is built this way: architecture, isolation, the broker, memory, the session archive. |

## Which version am I reading?

These pages describe the **`main` branch**. `VERSION` is `2.0.0`, and the
`## 2.0.0` section of [`CHANGELOG.md`](../CHANGELOG.md) is the released line.

A feature marked **unreleased** exists in the source, has unit tests, and is
**not** in a tagged release. It has not been verified end-to-end against a live
cluster as part of writing these pages. Nothing here is described as shipped
when it is not — [feature status](reference/feature-status.md) is the single
place that draws the line, including what is experimental and what is only
planned.

## The short version

- One console pod per deployment, in one namespace, with namespace-scoped RBAC.
- One pod per sandbox: the agent server, a file API, a shell relay, an SSH
  daemon, and a broker that holds secret values so the agent never does.
- Everything is disposable by default. A persistent sandbox keeps its workspace
  and sessions on a volume and can sleep.
- The browser console, the public `/api/v1` and MCP share one capability table,
  so a permission cannot be enforced in one door and forgotten in another.

If you are evaluating whether to run it, read
[isolation and network](explanation/isolation-and-network.md) and
[`SECURITY.md`](../SECURITY.md) before you expose a console to a network.
