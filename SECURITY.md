# Security policy

Atum runs agents that can execute code, reach the network and hold
credentials. Treat a deployment as a security boundary and read
[isolation, network and limits](docs/explanation/isolation-and-network.md)
before exposing one.

## Supported versions

There is no Atum-tagged release yet, so there is no supported-version
promise to make: security fixes land on the current development branch.
The first Atum-tagged release will define supported versions. Until then,
run from a commit you have reviewed, and expect to upgrade by moving to a
newer commit.

## Reporting a vulnerability

Use the hosting forge's private vulnerability reporting. For this repository
(GitHub) that is the **Security** tab, *Report a vulnerability*:

```
https://github.com/amrelhusseiny/atum/security/advisories/new
```

Make sure private vulnerability reporting is turned on in the repository
settings before announcing it elsewhere.

Do **not** open a public issue for a suspected vulnerability, and do not paste
a live key, token, password or transcript into an issue, a pull request or a
chat. If a credential has already leaked, rotate it first: an exposed key is a
live incident, not a report.

Please include:

- the version (`GET /api/version`) and how it is deployed (k3s, k3d, other);
- the smallest reproduction you can manage, with secrets replaced by
  placeholders;
- what an attacker gains, and what they need to start (network position,
  token, instance access, console account).

You will get an acknowledgement, an assessment, and a coordinated disclosure
date. Good-faith research on a deployment you own is welcome. Do not test
against someone else's console or instances.

## Deployment assumptions

The project assumes the operator:

- sets a console password (`install.sh` generates one) and serves the console
  over TLS with `CONSOLE_TLS_SECRET`;
- restricts the console to a trusted network with a network policy, a private
  network or tailnet, or an Ingress middleware — the console has **no built-in
  source-IP allowlist** (`CONSOLE_IP_ALLOWLIST` does not exist; see
  [`ROADMAP.md`](ROADMAP.md), item 8);
- keeps `config.env`, `MEMORY.md` and `SCRATCHPAD.md` out of the repository
  (they are ignored by default);
- treats every instance as disposable and untrusted code execution.

An empty `CONSOLE_PASSWORD` is a local development convenience, not a supported
way to run a reachable console. The browser API still requires an actor, but
the token endpoints are not a substitute for authentication.

## What is in scope

- The console (`console/`), the broker (`broker/`), the instance entrypoints
  (`instance/`), the MCP servers, and the install/deploy scripts.
- Authentication and authorization, tenant/instance isolation, secret
  handling, path traversal, command injection, SSRF, request smuggling,
  cross-site request forgery, and credential exposure in the repository.

## What is not in scope

- An agent doing what it was asked to do inside its own instance. The instance
  is the sandbox; it is not a boundary between the operator and the agent.
- A cluster administrator, etcd reader or Kubernetes Secret reader. They can
  read the Secret store by design; see
  [isolation, network and limits](docs/explanation/isolation-and-network.md).
- Denial of service from a deliberately hostile instance that has already been
  given a shell. The console bounds request bodies and log tails, but the
  deployment is not a multi-tenant hardened platform.
- Vulnerabilities in third-party providers, registries or base images that are
  not reachable through this project's code.

## Known limitations

These are documented rather than hidden; a report that restates one is still
welcome if the impact is worse than described.

- Instances run as root inside their container with no privilege escalation.
  The container, not the Unix user, is the isolation boundary.
- The broker substitutes a secret into requests to allowlisted hosts. A host
  that echoes request headers can reflect the secret back; only allowlist
  hosts you trust.
- The instance NetworkPolicy allows the internet, DNS and the console pod. It
  blocks private ranges, the node, the API server, other namespaces and sibling
  instances, but it is not an egress content filter.
- Kubernetes Secrets are base64 at rest unless the cluster encrypts etcd.
- The console can read secret values as their manager. Its API never returns
  them, but the console's identity can.
- DNS is checked before an outbound broker request. A hostile DNS server can
  still change the answer between the check and the connection (DNS
  rebinding); the allowlist is the primary control.

## If a credential leaks

1. Revoke it at the provider and issue a new one.
2. Replace it in the console's Secrets or Providers tab; a new instance
   carries the new value.
3. Revoke console API tokens that may have been exposed.
4. If the console password leaked, change it with
   `./scripts/console-password.sh` (or redeploy with
   `--console-password`); existing browser sessions end.
5. If the leak is in git history, rewrite the history before publishing and
   treat every value in it as compromised.
