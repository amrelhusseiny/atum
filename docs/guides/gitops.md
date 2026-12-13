# Deploy with GitOps

**Status:** describes the deployment scripts in this repository. There is **no
Argo CD, Flux, Helm or Kustomize integration** in the product; this page
describes the supported way to drive the existing installer from a pipeline,
and says where that stops being declarative.

## What Git can and cannot own

Git owns the code, the Kubernetes templates, `VERSION`, and the documented
defaults in `config.env.example`. It does not own a cluster's state:

| In Git | Not in Git |
|---|---|
| `install.sh`, `scripts/*.sh`, `cluster/*.yaml`, `opencode/manifests.yaml` | `config.env` (one cluster's address and namespace) |
| `VERSION` and `CHANGELOG.md` | provider keys, named secrets and their host allowlists |
| `config.env.example` | users, password hashes and API tokens |
| the built console payload | instances, their volumes, ports and URLs |
| | the memory store, the session archive and the audit trail |
| | the SSH CA and the console's TLS certificate |

`config.env` is deliberately ignored. A repository pulled on another machine
must not inherit someone else's domain. Generate it in the pipeline from the
target's environment, or store it as a CI secret and write it before deploying.

## The supported pattern

`scripts/deploy.sh` is imperative: it renders the templates and applies them
with `kubectl`. There is no render-only mode that emits a complete YAML tree, so
a controller cannot adopt the install as a set of plain manifests without
duplicating the rendering and the ConfigMap payload hashes.

The pattern that matches the implementation is a pipeline job:

1. check out the tag or commit you intend to run;
2. point `KUBECONFIG` at the target cluster (from the CI secret store);
3. write the environment's `config.env` (from the CI secret store, or from
   `scripts/detect.sh` run once on the target);
4. run `./install.sh --check` as a gate; it exits non-zero on a finding that
   would stop an install and changes nothing;
5. publish the payload and apply it with `./scripts/build-console.sh --no-build`
   and `./scripts/deploy.sh`; they are idempotent and never delete an instance;
6. verify `/healthz` and the console login, then record the deployed commit.

Skipping `install.sh --yes` here is deliberate. It runs `scripts/detect.sh`,
which rewrites `config.env` and drops optional keys it does not detect
(`CONSOLE_TLS_SECRET`, `CONSOLE_CA_FILE`, `INSTANCE_IMAGE`, `EXPOSE_CLASS`). A
pipeline that owns `config.env` should call the two scripts, not the installer.

On the Kubernetes path, `--dry-run` prints the plan and changes nothing. It is
the review step for a pull request; `--check` is the machine-readable gate. (On
`--backend docker`, `--dry-run` creates or starts the k3d cluster first, because
the plan reads it — a pipeline on this page is a cluster pipeline.)

```bash
#!/usr/bin/env bash
set -euo pipefail

# KUBECONFIG, CONSOLE_URL, CONSOLE_USER and CONSOLE_PASSWORD come from the
# pipeline's secret store, never from this repository. config.env is written
# before this runs.
export KUBECONFIG

./install.sh --check

if [[ "${DRY_RUN:-0}" == "1" ]]; then
  ./install.sh --dry-run
  exit 0
fi

./scripts/build-console.sh --no-build
./scripts/deploy.sh --console-password "$CONSOLE_PASSWORD"

curl -fsS "${CONSOLE_URL}/healthz"
# {"ok":true,"draining":false}
```

`--no-build` uses the UI committed in the repository. It removes Node and the
npm registry from the deploy path; the UI is part of the reviewed commit, which
is what a Git-driven deployment wants. Omit it only if the pipeline is also the
place where the UI is built from source.

`CONSOLE_PASSWORD` is the break-glass login. Pass it from the CI secret store on
the deploy that bootstraps a cluster, and keep passing the same value if the
pipeline already holds it; `deploy.sh` also keeps the existing password when no
new one is supplied, so a later deploy can omit the flag without rotating the
login.

## Example pipeline shape

The following is a sketch, not a workflow this repository has executed:

```yaml
name: deploy-console
on:
  push:
    branches: [main]
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Write kubeconfig
        run: |
          mkdir -p "$HOME/.kube"
          printf '%s' "$KUBECONFIG_DATA" > "$HOME/.kube/config"
          chmod 600 "$HOME/.kube/config"
        env:
          KUBECONFIG_DATA: ${{ secrets.KUBECONFIG_DATA }}
      - name: Check
        run: ./install.sh --check
      - name: Deploy
        run: |
          ./scripts/build-console.sh --no-build
          ./scripts/deploy.sh
        env:
          CONSOLE_URL: ${{ secrets.CONSOLE_URL }}
```

A pull request should run `--check` and `--dry-run`; a merge to the deploy
branch runs `deploy.sh` and `build-console.sh`. Keep the kubeconfig and the
console password in the pipeline's secret store, not in repository variables
that are visible to pull requests.

## Why not point Argo CD or Flux at the namespace

Two properties of this deployment make a controller a poor fit:

- **The console owns instance objects.** Creating an instance writes a
  Deployment, Services, Ingresses, Secrets, ConfigMaps and sometimes PVCs. A
  controller that prunes or self-heals the namespace will fight those writes.
- **The console payload is generated.** The code and UI live in ConfigMaps and
  are republished by `scripts/build-console.sh`; a change to any served file
  changes a payload hash that rolls the pod. Applying the committed manifests
  alone does not produce a working console.

If your organisation requires a controller, put the pipeline job behind it
(an Argo CD `Job` or a Flux-managed CronJob) rather than asking the controller to
own the namespace. Do not add the instance objects to the application; they are
runtime state, not desired state.

## Drift

There is no continuous reconciliation. Drift is found by running the checks
again, not by a controller reporting `OutOfSync`:

```bash
./install.sh --check
./install.sh --dry-run
```

`deploy.sh` reapplies the shared resources and the console; it only creates the
secret store, policy and available-secret list when they are missing, so a
redeploy does not overwrite the values an operator or the console wrote. A
broker code change reaches new instances immediately; running pods keep the
broker they started with unless you pass `--roll-instances`.

## What GitOps does not cover here

The stores and the people are separate from the deployment:

- users and tokens live in Secrets (`opencode-users`, `opencode-api-tokens`);
- providers and named secrets live in the secret store and its policy;
- instances and their persistent volumes are runtime objects;
- memory and session history live on the console's volume.

Back those up and restore them with
[back up and restore](back-up-and-restore.md). A deployment pipeline that
recreates a cluster without them gives you an empty console, not the previous
one.

## Upgrades and rollback

A deployment pipeline is also the upgrade mechanism: deploy a newer tag, and
roll back by deploying the previous tag. The database and instance implications
are in [sleep, wake, upgrade and roll back](sleep-wake-upgrade.md). Pin the
commit in the pipeline and record it beside the deployed version so a rollback
is a known, reviewable change rather than a guess.
