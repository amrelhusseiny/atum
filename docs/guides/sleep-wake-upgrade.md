# Sleep, wake, upgrade and roll back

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
the node has a newer build than the instance runs; the CLI is `atum upgrade <name>
[version]`.

![Instance upgrade and rollback: the console refuses asleep, invalid or same versions, seeds the target into the cache, closes terminals, patches the binary mount and version, waits for the Recreate rollout, and patches the old version back on failure.](../assets/diagrams/runtime-upgrade.svg)

*Figure 1 — Upgrade and rollback. A Recreate rollout replaces the pod; a
persistent instance keeps its data and workspace, a disposable one does not.*

The part that matters is what happens when it goes wrong. The call waits for the
new pod to become ready — 60 seconds by default, and the API accepts
`waitSeconds` up to 300 — and if it never does, **puts the previous version back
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

## Upgrading the console and the shared stack

The console's version is `VERSION`; the container image is pinned in
`config.env` (`NODE_IMAGE`) and the console code and UI are published into
ConfigMaps by `scripts/build-console.sh`. An upgrade is therefore a checkout,
a rebuild of the payload, and a redeploy — not an image pull alone.

Record the current version and take a backup first:

```bash
curl -s -u "$CONSOLE_USER:$CONSOLE_PASSWORD" \
  http://console.example.com/api/version
# {"version":"2.0.0"}

cp config.env config.env.before-upgrade
```

`install.sh` is the first-install path. It also runs `scripts/detect.sh`, which
rewrites `config.env` with the keys it detects. That is safe for the common
keys, but `detect.sh` does not emit every optional key (`EXPOSE_CLASS`,
`INSTANCE_IMAGE`, `CONSOLE_TLS_SECRET`, `CONSOLE_CA_FILE`). If you set any of
those, upgrade with the two scripts below instead, or copy them back and
redeploy:

```bash
git fetch --tags
git checkout <release-tag>
make check
./scripts/build-console.sh --no-build
./scripts/deploy.sh
```

`build-console.sh --no-build` publishes the code and UI from the checkout;
`deploy.sh` applies the shared resources and rolls the console when the payload
hash changes. The console password is read from the existing `<console>-auth`
Secret and is not rotated unless you pass `--console-password`. Existing
instances are not touched. A broker code change reaches new pods; pass
`--roll-instances` to `deploy.sh` if you also want running instances to pick it
up.

Verify the upgrade the same way as an install:

```bash
curl -s http://console.example.com/healthz
# {"ok":true,"draining":false}

curl -s -u "$CONSOLE_USER:$CONSOLE_PASSWORD" \
  http://console.example.com/api/version
# {"version":"<new version>"}

./atum list
```

Then sign in, open one instance, and check that a new prompt works. An instance
that runs an older OpenCode binary is not upgraded by a console upgrade; use
`atum upgrade` for that.

## Rolling back the console

Roll back by deploying the previous tag, not by rolling the Deployment alone:

```bash
git checkout <previous-tag>
./scripts/build-console.sh --no-build
./scripts/deploy.sh
```

`kubectl rollout undo deploy/console` is not a rollback here. The console's code
and UI live in ConfigMaps, and the pod template carries their hashes; undoing
the Deployment can start a pod that reads the newer payload. Deploying the
previous checkout republishes the matching ConfigMaps and rolls the pod.

Data is the part to think about before a rollback. The memory and history stores
are files on the console's volume and their schemas are versioned; a newer
build may have written a shape an older build does not understand. A history
snapshot explicitly refuses a newer schema on import. Take a
[backup](back-up-and-restore.md) before the upgrade, and if the old build
refuses the store, restore the matching snapshot rather than editing the
database. Test the rollback on a disposable cluster when the upgrade changed
the store.

The SSH CA, users, tokens, providers and secrets are in Kubernetes Secrets and
ConfigMaps, not in the console image, so a console rollback does not change
them. Instance pods and their volumes are also untouched; a persistent
instance keeps its work, and a disposable one keeps whatever its pod still has.
