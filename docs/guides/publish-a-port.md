# Publish a port of an instance

**Status:** Released in v2.0.0. Applies to `main`.

## A host of its own, for your own browser

The console does not render the apps any more. Each app gets a **subdomain**
of its own instead, and you use your own browser: its own origin, its own
cookies and storage, websockets and HMR — no proxy, nothing rewritten.

```
blog.demo.example.com    →  the app on port 4321
api.demo.example.com     →  the app on port 8080
code.demo.example.com    →  the OpenCode UI itself
```

The port is a setting, not part of the name: publishing another port under
the same name re-points that host. The name is yours to pick — a DNS label,
unique within the instance — so one container can serve as many apps as you
want.

```bash
# from the host
atum expose demo 4321 --name blog
atum ports demo                  # every app with its url

# from inside the container, with the token it was created with
curl -s -X POST -H "authorization: Bearer $PUBLISH_TOKEN" \
     -H 'content-type: application/json' -d '{"port":4321,"name":"blog"}' \
     "$CONSOLE_URL/api/instances/$INSTANCE_NAME/ports"
```

Every instance carries an **`AGENTS.md`** in `/workspace` that tells the agent
exactly this, so an agent that builds an app knows how to show it to you —
and knows to ask first.

The answer carries the url and a **probe**: whether the app answers on the
pod's own address. An app that answers only on `127.0.0.1` or `::1` is not
reachable by an Ingress — the reply says so, and the fix is one flag:
`npm run dev -- --host 0.0.0.0`.

The host is removed when the port is unexposed and when the instance is
destroyed. Nothing is allocated per host beyond the Ingress itself.
