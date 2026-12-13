# Sleep, wake and upgrade

**Status:** Released in v2.0.0. Applies to `main`.

## Sleep and wake

A **persistent** instance can be put to sleep. That scales its pod to zero: the
container and its RAM go away, while the Deployment, Service, Ingress, Secrets,
NodePorts and both volumes stay. **Wake** starts it again and it reads its own
files and session history back off the volumes.

Disposable instances cannot sleep. Their workspace and sessions live in the pod,
so scaling to zero would delete them; the console refuses, says why, and says
what to do instead: create a persistent instance and move the work there. There
is no in-place conversion, because an instance's volumes are fixed when its pod
is created. Only a persistent instance shows a working **Sleep** button; the
card also says `disposable` so the state is visible before you try.

Sleeping closes any shells the console had open in that instance, and sleeping
twice (or waking twice) is a no-op rather than a second scale. The volumes are
kept while it sleeps, and the work is read back on wake — the eval writes a
marker in the workspace, sleeps, wakes, and requires it to still be there.

## Upgrading an instance

An instance pins its OpenCode build at creation. **Upgrade** moves it: the
version is seeded into the shared cache first, then the binary mount and
`OPENCODE_VERSION` are patched and the pod is replaced. The page offers it when
the node has a newer build than the instance runs; the CLI is `oc upgrade <name>
[version]`.

The part that matters is what happens when it goes wrong. The call waits for the
new pod to become ready and, if it never does, **puts the previous version back
and fails with `502`**, saying which way it went. A version that cannot start
does not leave a working instance down.

- A **downgrade** is allowed on purpose: it is the rollback path, so an operator
  can name the old version without a second mechanism.
- Omitting the version takes the newest one already on the node.
- It refuses rather than guesses: an asleep instance (wake it first), the
  version it already runs, and anything that is not a version — the value
  becomes a directory name and a mount subpath, so `../../etc` is not a version.
- An instance created before `OPENCODE_VERSION` existed gets the env var
  appended, so the console and the pod agree afterwards.

On a persistent instance the work and the session history survive, because they
are on volumes; on a disposable one they do not, because they never did. The
eval checks the work survives on a persistent instance.

The binary cache keeps the OpenCode version every running instance is pinned to.
Pruning only removes versions nothing is using, so a restart never finds its
binary gone.
