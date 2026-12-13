# Explanation

**Status:** navigation; each linked page carries its own status line.

Why the product is shaped this way. These pages are for reading once, not for
looking things up; the [reference](../reference/index.md) is for that.

| Page | The question it answers |
|---|---|
| [Architecture](architecture.md) | what the pieces are, and what talks to what |
| [Isolation, network and limits](isolation-and-network.md) | what a sandbox can reach, and what that does not protect you from |
| [How secrets stay out of the container](secrets-broker.md) | why the agent never holds a provider key |
| [SSH certificates](ssh-certificates.md) | why there is a CA and why certificates last ten minutes |
| [Memory and embeddings](memory-and-embeddings.md) | how documents, chunks, vectors and search fit together *unreleased* |
| [The session archive](session-archive.md) | why the console keeps a copy of every transcript *unreleased* |
| [Disposable and persistent](disposable-vs-persistent.md) | what survives a pod, a rollout, a sleep and a destroy |
| [Design decisions](design-decisions.md) | the trade-offs that were made on purpose |

A page marked *unreleased* describes code on `main` that is not in a tagged
release. See [feature status](../reference/feature-status.md).
