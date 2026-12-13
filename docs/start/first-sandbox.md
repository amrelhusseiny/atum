# Your first sandbox

**Status:** released in v2.0.0. Applies to `main`.

Ten minutes, start to finish. You will create one sandbox, open its UI, prompt
it through the API, open a shell, and destroy it.

## 1. Sign in

Open `http://console.<your-domain>` and sign in with the console user and
password the installer printed. The first account is the break-glass
`CONSOLE_PASSWORD` account; it is always an admin and cannot be removed. Create
real people later in [Access](../guides/people-roles-tokens.md).

## 2. Make a provider available

A sandbox needs a model, and a model needs a provider key. Open **Providers**,
choose a preset (or **Custom (OpenAI-compatible)**), paste the key, and press
**Test connection**. It reads the model list from the endpoint and fills the
form. Save.

The key is stored in the console's secret store and handed to the broker, not to
the sandbox. If the endpoint has no key yet, the model picker is empty — that is
the intended behaviour, not a bug.

## 3. Create the sandbox

Press **New instance**, or use the CLI:

```bash
oc create demo --provider <provider-id> --model <model-id>
```

You can find both ids in the console's provider form, or ask the API:

```bash
curl -s -u "$CONSOLE_USER:$CONSOLE_PASSWORD" \
  http://console.<your-domain>/api/models
```

The card appears immediately. It shows `starting` while the pod schedules, then
`ok` with the OpenCode version it is actually running. The first instance on a
fresh cluster also waits for the binary cache to be seeded once; later instances
skip that.

## 4. Open it

Press **Open**. The console asks the instance for a pairing code and redirects
your browser into a session, so you never see the instance password. That is
also why the URL you land on is `code.demo.<your-domain>` — a host of its own,
not a path under the console.

## 5. Prompt it through the API

The browser is one client. The API is the other:

```bash
TOKEN=$(curl -s -u "$CONSOLE_USER:$CONSOLE_PASSWORD" -X POST \
  -H 'content-type: application/json' -d '{"name":"demo","scopes":["read","write"]}' \
  http://console.<your-domain>/api/v1/tokens | jq -r .token)

curl -s -H "authorization: Bearer $TOKEN" -X POST \
  -H 'content-type: application/json' \
  -d '{"text":"list the files here and summarise them",
       "provider":"<provider-id>","model":"<model-id>",
       "agent":"build","wait":true,"timeoutSeconds":120}' \
  http://console.<your-domain>/api/v1/instances/demo/prompt
```

`agent` is `build` (may change files) or `plan` (reads and proposes only). The
provider must be one the instance carries — every configured provider is
carried — or the call is refused with `409`. The model is the caller's choice
from what that provider offers.

## 6. Open a shell

On the card, press **Shell**. It is the instance's own pty, relayed by the
console; there is no extra agent in the container. Type `ls`, then `exit`.

The draggable, resizable desktop window and the pop-out route are implemented on
`main` and **not in a tagged release**; the geometry and font are remembered.

## 7. Destroy it

Press **Destroy**, or:

```bash
oc destroy demo
```

The pod, its volumes, its Service, its Ingress, its Secret and its node ports
go away. So do its files and its live sessions — that is the point of a
disposable sandbox. (On `main`, the unreleased session archive keeps a copy of
the transcript when archiving is on.) If you want the files to survive, create
the next one with `--persistent`, which gives it volumes of its own.

## Where to go next

- [Publish a port](../guides/publish-a-port.md) so an app the agent serves has a host.
- [Connect over SSH](../guides/ssh-and-keys.md) for a real terminal.
- [Secrets and providers](../guides/secrets-and-providers.md) for keys the agent may use
  but never read.
- [Read the audit trail](../guides/audit-trail.md) to see what just happened.
