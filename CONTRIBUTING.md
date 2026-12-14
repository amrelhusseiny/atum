# Contributing

Two commands matter before a pull request:

```bash
./scripts/check.sh     # everything that can be checked without a cluster
./scripts/eval.sh      # against a deployment you can reach
```

`check.sh` runs in CI on every push: shell and node syntax, the unit tests, the
UI build, every manifest rendered and parsed, and a scan for credentials in the
tracked files. `eval.sh` needs a cluster and creates its own `eval-…`
instances; it destroys them and never touches an instance it did not create.

## Ground rules

- **Never restart or delete an instance you did not create.** A cluster is
  usually shared with other work. Rolling the console is safe; rolling an
  instance is not.
- **No credentials in the repository.** Provider keys live in the cluster's
  secret store, `config.env` is ignored, and `check.sh` fails if a key or a
  private key is tracked. If you find one, report it privately with
  [`SECURITY.md`](SECURITY.md) rather than opening an issue.
- **The instance template is the source of truth** for what an instance is.
  A change there affects new instances only, and that is on purpose.
- **A change is done when the suite passes**, not when it deployed.

## Security and conduct

Report a suspected vulnerability through the private channel in
[`SECURITY.md`](SECURITY.md); never in a public issue, and never with a live
credential in the text. Participation in this project is covered by the
[`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md).

## Layout

| Path | What it is |
|---|---|
| `console/` | the API (`server.js`), the pure logic (`lib/units.js`), the UI (`src/`) |
| `instance/` | the instance template, its entrypoints, the file and shell apis |
| `cluster/` | the namespace, RBAC, network policy, the console's manifests |
| `scripts/` | `check.sh`, `eval.sh`, `deploy.sh`, `detect.sh`, the rest |
| `atum` | the command line client |
| `install.sh` | the one command that installs everything |

`ROADMAP.md` is what is wanted and not built. `MEMORY.md` and `SCRATCHPAD.md`
are an operator's private notes and are deliberately not part of the published
repository.
