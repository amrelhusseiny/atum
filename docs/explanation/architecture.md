# Architecture

**Status:** Released in v2.0.0. Applies to `main`.

## How it is put together

![System context: people and API clients reach an ingress; inside one Kubernetes namespace the console manages sandbox pods, a cache seeder fills a shared volume, and each sandbox calls model providers through a loopback broker.](../assets/diagrams/structural-system-context.svg)

*Figure 1 — System context and external integrations. The cluster box is the
system boundary; the provider, registry, embedding and internet dependencies
are outside it.*

![Complete platform: clients reach the console through an ingress; the console pod holds the auth gate, provisioner, secret store and audit ring and drives the Kubernetes API; each sandbox pod runs the agent and a loopback broker, with embeddings called from the console.](../assets/diagrams/structural-platform.svg)

*Figure 2 — The complete platform. Memory and session archive components are
drawn dashed because they are implemented on `main` but not in a tagged
release.*

![Management and execution planes: the operator sends control requests to the console, which drives the Kubernetes API; data flows from the console to the agent, from the agent to the broker, and from the broker to providers.](../assets/diagrams/structural-planes.svg)

*Figure 3 — Management and execution planes. Control paths are separate from
the data paths that carry shell, prompt and file traffic.*

Two things are worth reading twice. The **app host** is separate from the
console's own host and from the instance's, so an app has an origin of its
own and cannot reach the console's API. And a published port is reached by
an Ingress at the pod's address, not its loopback — which is why an app has
to bind `0.0.0.0` and an app on `127.0.0.1` answers 502.

![Kubernetes topology for the console and shared objects: the console Deployment, Pod, Service, Ingress, memory PVC and payload ConfigMaps, alongside the seeder Job, binary cache PVC and the global secret, policy and identity objects in one namespace.](../assets/diagrams/structural-kubernetes-console.svg)

*Figure 4 — Console workload and the namespace-scoped objects it shares with
instances. The broker ServiceAccount, its Role and the NetworkPolicy are used by
instance pods and are shown in the next figure.*

![Kubernetes topology for one sandbox instance: a Recreate Deployment and one Pod with the agent container on 4096 and 22, the broker sidecar on loopback, per-instance Secrets and ConfigMap, PVCs or emptyDirs, a NodePort Service, a ClusterIP app Service, two Ingresses and a NetworkPolicy, plus the shared cache and broker configuration.](../assets/diagrams/structural-kubernetes-instance.svg)

*Figure 5 — One sandbox instance. The agent is the only container with ports;
the broker is reachable only on `127.0.0.1` and is the only container that
mounts the secret values.*

## The binary cache

OpenCode V2 is not published as a container image, so the binary has to come
from somewhere. A seeder job downloads it **once** into a shared, version
keyed PVC:

```
/cache/2.2.5/bin/opencode
```

Every instance mounts that directory read-only. So the 97.5 MB download happens
once, not once per instance, and a new instance is live in seconds.

The seeder always resolves the **newest published release** from the npm
registry, so the next instance you create picks up a new OpenCode
automatically. Running instances keep the version they started with.

The download itself is parallelised: the tarball is fetched in 16 ranged
requests and reassembled, and it is extracted with a small pure Node tar
reader — no `curl`, no `tar`, no `npm install`.

An earlier design installed the CLI with `npm install` on every pod start.
That cost 49 seconds per launch. The cache removes the install entirely; on
the reference cluster a new instance reached ready in about five seconds, which
is an observation, not a promise about another cluster.

## Creating an instance

![Provisioning sequence: the console authorises the request, checks for a name conflict, resolves the latest release, waits for the cache seeder, creates the SSH CA if needed, generates the instance keys and memory token, writes the per-instance Secrets and PVCs, applies the objects, and rolls everything back on failure.](../assets/diagrams/runtime-provisioning.svg)

*Figure 6 — Provisioning from `POST /api/instances` to the `201` response. The
response returns before the pod is ready; the CLI polls. Every object created
before a failure is deleted, and the minted memory token is revoked. The memory
token exists only when **Memory tools** is on.*

---

## Layout

```
.
├── config.env                 target specific settings (ignored)
├── docs/                      this documentation (Diataxis)
├── SECURITY.md                private reporting, assumptions and limits
├── CODE_OF_CONDUCT.md         the community rules
├── CONTRIBUTING.md            the two gates and the ground rules
├── ROADMAP.md                 wanted, and not built
├── CHANGELOG.md  VERSION      release notes and the version
├── LICENSE                    MIT
├── THIRD-PARTY.md             the licences of what the bundle contains
├── sandbox                    the terminal helper
├── opencode/
│   └── manifests.yaml         the instance template - the single source of truth
├── cluster/
│   ├── base.yaml              namespace, PVC, the broker and installer code, RBAC
│   ├── cache-job.yaml         the seeder job
│   └── console.yaml           the console deployment and its Role
├── installer/
│   ├── install.mjs            resolves the newest version, seeds the cache
│   └── fetch.mjs              parallel ranged download + a pure Node tar reader
├── broker/
│   └── broker.js              the secret broker
├── console/
│   ├── server.js              routing, static, terminals, pairing, tokens
│   ├── lib/
│   │   ├── core.js            config, the kubernetes client, audit
│   │   ├── auth.js            browser session and public-shell rules
│   │   ├── providers.js       presets, policy, live discovery
│   │   ├── instances.js       lifecycle, ports, ssh, usage
│   │   ├── sshca.js           the ssh certificate authority
│   │   ├── units.js           names, hosts, sizes, the template
│   │   └── v1.js              the public API, OpenAPI, the proxy
│   ├── src/                   React + Vite + Tailwind + Framer Motion + xterm
│   ├── public/                the mark, the manifest and the service worker
│   ├── dist/                  the built shell, styles and lazy terminal chunk
│   ├── make-icons.mjs         renders the PNG icons for the manifest
│   └── package.json
├── mcp/
│   └── console-mcp.mjs        MCP over stdio, zero dependencies
├── scripts/
│   ├── detect.sh  deploy.sh  build-console.sh  build-image.sh
│   ├── console-password.sh  tls.sh
│   ├── check.sh  eval.sh      the two gates
│   ├── mcp.sh                 mint a token, run the MCP server
│   └── new.sh  list.sh  rm.sh
├── oc                         the command line client
└── install.sh                 one command to put it all on a cluster
```

---

## The console stack

React 19, Vite 7, Tailwind CSS 4, Framer Motion, lucide-react. It builds to a
small shell (`app.js`, `style.css` and the HTML bootstrap, about 150 KB gzipped)
plus a lazy `TerminalPanel.js` chunk for xterm (about 86 KB gzipped) that is
fetched only when a Shell is opened. All files are mounted from ConfigMaps; no
CDN, no external requests, no runtime dependencies. The container runs a stock
public image and the app is declarative data.

To change the UI:

```bash
cd console && npm install && npm run dev     # develop
cd .. && ./scripts/build-console.sh          # rebuild and publish
```

The built artefact is committed, so a redeploy needs neither node nor npm.

---
