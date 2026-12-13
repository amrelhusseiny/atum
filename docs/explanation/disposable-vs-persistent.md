# Disposable and persistent

**Status:** released in v2.0.0. Applies to `main`.

Every instance chooses one of two storage modes at creation. The choice decides
what survives a pod, a restart, a rollout, a sleep and a destroy — and it cannot
be changed afterwards.

![Storage and persistence: Secrets and ConfigMaps live in etcd; the shared binary cache PVC is written by the seeder and read by every agent; the console memory PVC holds the SQLite stores; a persistent sandbox mounts data and workspace PVCs while a disposable one uses emptyDirs.](../assets/diagrams/structural-storage.svg)

*Figure 1 — Storage and persistence. The same two directories are either PVCs
or `emptyDir` volumes; the cache and console stores are shared and are not part
of an instance's own data.*

## Disposable (the default)

Workspace and sessions live in `emptyDir` volumes. An `emptyDir` belongs to the
pod, so:

| Event | What happens |
|---|---|
| the agent restarts its process | nothing is lost |
| the pod is replaced (restart, rollout, eviction, node drain) | workspace and sessions are gone |
| the instance is destroyed | everything is gone |
| sleep | **refused** — scaling to zero would delete the work |

That is not a limitation to work around; it is the product. A disposable
sandbox is a place to try something without leaving a mess.

On `main`, the unreleased session archive keeps a copy of the transcript after
the pod or the instance is gone, when archiving is on. It does not keep the
files.

## Persistent

The same two directories are `PersistentVolumeClaim`s of their own
(`opencode-<name>-workspace` and `opencode-<name>-data`), so:

| Event | What happens |
|---|---|
| the pod is replaced | the volumes are reattached and the work is read back |
| the instance is upgraded | the new pod reads the same volumes |
| the instance sleeps | the pod scales to zero, the volumes and every object stay |
| the instance wakes | it comes back reading the same volumes |
| the instance is destroyed | the claims are deleted with it |

Persistent does **not** mean permanent. Destroy is still destroy.

## Sleep is not stop

Sleeping changes two things: the replica count to zero, and an annotation that
says why. The Deployment, Service, Ingress, Secrets, node ports and both claims
stay. Waking scales it back.

Because the objects stay, nothing has to be re-created, and the instance's host,
password and node ports do not change. The console shows `asleep` rather than
`down`, so a deliberately stopped instance is not reported as broken.

Sleeping closes any shells the console had open in that instance. Sleeping twice
or waking twice is a no-op, not a second scale.

## Why there is no in-place conversion

An instance's volumes are fixed when its pod is created. Converting a
disposable instance to persistent would mean replacing the pod and copying live
data out of an `emptyDir` — a copy with no safe moment, on a pod whose whole
purpose is to be thrown away.

The console refuses the conversion and says what to do instead: create a
persistent instance and move the work there.

## Related

- [Sleep, wake and upgrade](../guides/sleep-wake-upgrade.md)
- [The instance template](../reference/instance-template.md)
- [Session history](../guides/session-history.md) — keeping the transcript even
  when the sandbox goes.
