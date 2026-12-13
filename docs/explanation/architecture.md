# Architecture

**Status:** Released in v2.0.0. Applies to `main`.

## How it is put together

```
                                  your browser
                                   │
             console.<domain>      │   code.<name>.<domain>
                                   │   <app>.<name>.<domain>
                                   ▼
        ┌──────────────────────────────────────────────────┐
        │ the console                                     │
        │ one pod · unprivileged · one namespace          │
        │                                                 │
        │ /api/…               the control plane          │
        │ /i/:name/open        to the instance's host     │
        │ /i/:name/workspace/… a file from the workspace  │
        └──────────────────────────────────────────────────┘
                     │ kubectl
                     │ one namespace
                     ▼
        ┌────────────────────────┐
        │ kubernetes            │      the secret VALUES live here,
        │ the api server        │      and only the broker reads them
        └────────────────────────┘
                    │
                    ▼
        ┌───────────────────────────────────────────────────┐
        │ the instance pod                                  │
        │                                                   │
        │ the agent  :4096  UI, API, files and pty in one   │
        │ broker     :8081  substitutes a named secret      │
        │ sshd       :22    keys only                       │
        │ your app   :8080  must bind 0.0.0.0               │
        └───────────────────────────────────────────────────┘
```

Two things are worth reading twice. The **app host** is separate from the
console's own host and from the instance's, so an app has an origin of its
own and cannot reach the console's API. And a published port is reached by
an Ingress at the pod's address, not its loopback — which is why an app has
to bind `0.0.0.0` and an app on `127.0.0.1` answers 502.

```
namespace: opencode-sandbox
│
├── Deployment  console                     node:26.13.0-alpine + ConfigMap payload
│
├── Deployment  opencode-<name>             one per instance
│   ├── container: opencode                the agent server
│   └── container: broker                  holds the secret VALUES
│
├── Service     opencode-<name>             ClusterIP + NodePort
├── Ingress     opencode-<name>             code.<name>.<BASE_DOMAIN>
├── Ingress     opencode-<name>-<app>       <app>.<name>.<BASE_DOMAIN>, one per app
├── Secret      opencode-<name>-auth        the instance password
├── Secret      opencode-<name>-ssh         the instance's static key pair
├── Secret      opencode-<name>-token       the sandbox's own publish token
├── ConfigMap   opencode-<name>-config      the OpenCode settings
│
├── Secret      opencode-secrets            the secret VALUES
├── ConfigMap   opencode-secrets-policy     names, allowlists and providers
├── ConfigMap   opencode-secrets-available  the names the agents can see
│
├── PVC         opencode-bin-cache          version keyed OpenCode binaries
└── Job         opencode-cache-<version>    the seeder
```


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
