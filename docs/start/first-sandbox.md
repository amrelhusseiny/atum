# Your first sandbox

**Status:** released in v2.0.0. Applies to `main`.

Ten minutes, start to finish. You will create one sandbox, open its UI, prompt
it through the API, open a shell, and destroy it.

## 1. Sign in

Open `http://console.<your-domain>` and sign in with the console user and
password the installer printed. The first account is the break-glass
`CONSOLE_PASSWORD` account; it is always an admin and cannot be removed. Create
real people later in [Access](../guides/people-roles-tokens.md).

## 2. Make a provider available (only if you want a paid model)

The console ships a small set of free `opencode/*` models that need no key. On a
fresh deployment with no provider configured, this is the fastest path: skip to
step 3 and create with `--model opencode/big-pickle`.

For any other model, open **Providers**, choose a preset (or **Custom
(OpenAI-compatible)**), paste the key, and press **Test connection**. It reads
the model list from the endpoint and fills the form. Save.

The key is stored in the console's secret store and handed to the broker, not to
the sandbox. If the endpoint has no key yet, the model picker is empty for that
provider — that is the intended behaviour, not a bug. A failed test reports the
HTTP status and a hint instead of saving a provider that cannot answer.

## 3. Create the sandbox

Press **New instance**, or use the `atum` client the installer configured (see
[use the command line](../guides/use-the-cli.md)). This is the shortest path,
and it needs no provider key:

```bash
atum create demo --model opencode/big-pickle
```

```
==> creating demo

  demo is live
  url      http://code.demo.example.com
  password <generated>
```

For a paid model, name both the provider and the model id as the provider lists
it — do not prefix the model with the provider id:

```bash
atum create demo --provider <provider-id> --model <model-id>
```

The console's provider form shows both: the provider id and the models it
discovered from the endpoint. `GET /api/models` is not that list; it returns
only the free `opencode/*` models.

The card appears immediately. It shows `starting` while the pod schedules, then
`ok` with the OpenCode version it is actually running. `atum list` is the same
state without the browser:

```
demo                   starting  31001   31002   http://code.demo.example.com
demo                   ready     31001   31002   http://code.demo.example.com
```

The first instance on a fresh cluster also waits for the binary cache to be
seeded once; later instances skip that. A `Pending` pod is usually a missing
default StorageClass (for a persistent instance) or a node with no free
capacity; `kubectl describe pod` and `kubectl get pvc` say which. The
[troubleshooting runbook](../guides/troubleshoot.md) has the recovery.

## 4. Open it

Press **Open**. The console asks the instance for a pairing code and redirects
your browser into a session, so you never see the instance password. That is
also why the URL you land on is `code.demo.<your-domain>` — a host of its own,
not a path under the console.

## 5. Prompt it through the API

The browser is one client. The API is the other:

```bash
# a token limited to this instance and to prompting - shown once
TOKEN=$(curl -s -u "$CONSOLE_USER:$CONSOLE_PASSWORD" -X POST \
  -H 'content-type: application/json' \
  -d '{"name":"demo-agent","role":"agent","instances":["demo"]}' \
  http://console.<your-domain>/api/tokens | jq -r .token)

curl -s -H "authorization: Bearer $TOKEN" -X POST \
  -H 'content-type: application/json' \
  -d '{"text":"list the files here and summarise them",
       "provider":"opencode","model":"big-pickle",
       "agent":"build","wait":true,"timeoutSeconds":120}' \
  http://console.<your-domain>/api/v1/instances/demo/prompt
```

`role` and `instances` keep the token to prompting that one sandbox; omitting
them would inherit the minting account's role and allowlist every instance. The
token is printed once; store it then. See
[people, roles and tokens](../guides/people-roles-tokens.md).

`agent` is `build` (may change files) or `plan` (reads and proposes only).

Both `provider` and `model` are required. The provider must be one the instance
carries: an instance carries every provider configured on the console when it
was created, and a provider the instance does not carry is refused with `409`.
An instance created with no provider configured is checked against its
configured model, so pass provider `opencode` and the model it was created with.
Once the provider matches, the model only has to be non-empty. Neither switches
the model for the call: the agent runs the model fixed in the instance's
configuration at creation. To use a different model, create a new instance.

For the free quickstart model on a deployment with no provider configured, the
provider is `opencode` and the model is `big-pickle`; the call works without a
key. `GET /api/v1/models` lists only providers with a key on file, so it does
not list the free `opencode/*` models.

## 6. Open a shell

On the card, press **Shell**. It is the instance's own pty, relayed by the
console; there is no extra agent in the container. Type `ls`, then `exit`.

The draggable, resizable desktop window and the pop-out route are implemented on
`main` and **not in a tagged release**; the geometry and font are remembered.

## 7. Destroy it

Press **Destroy**, or:

```bash
atum destroy demo
```

The Deployment and its pod, its volumes, Services, Ingresses, Secrets and node
ports go away. So do its files and its live sessions — that is the point of a
disposable sandbox. (On `main`, the unreleased session archive keeps a copy of
the transcript when archiving is on.) If you want the files to survive, create
the next one with `--persistent`, which gives it volumes of its own.

## Where to go next

- [Publish a port](../guides/publish-a-port.md) so an app the agent serves has a host.
- [Connect over SSH](../guides/ssh-and-keys.md) for a real terminal.
- [Secrets and providers](../guides/secrets-and-providers.md) for keys the agent may use
  but never read.
- [Read the audit trail](../guides/audit-trail.md) to see what just happened.
