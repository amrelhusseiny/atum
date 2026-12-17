# Design decisions

**Status:** Released in v2.0.0. Applies to `main`.

## Speed

Measured on a single-node k3s cluster, ten instances:

| | before | now |
|---|---|---|
| the page, first load | 805 KB uncompressed, no caching | **227 KB gzipped, ETag** |
| the page, repeat load | 805 KB again | **304, nothing** |
| a refresh (⟳) | 348 ms of cluster calls | **~28 ms** |
| a deploy where nothing changed | re-sent the payload | **~2 s, nothing sent** |

What did it: the UI is sent as the gzip the ConfigMap already holds, with an
ETag; `/api/state` asks the cluster once per *kind* instead of once per
instance and no longer probes each pod for its version; the ssh config is
written when the set changes, not on every read; the payload ConfigMap is only
sent when its bytes change.


## The look

The interface borrows its visual language from [ondine.sh](https://ondine.sh/):
a light **desk** background, a white **sheet** on it, black ink, sharp
corners with no rounding, hairline rules, a dotted rule under the masthead,
outlined rectangular buttons, a solid black active tab, and a deep green
primary action.

| | |
|---|---|
| paper / desk / tint | `#ffffff` / `#ececec` / `#f3f3f3` |
| ink / muted / faint | `#000000` / `#4d4d4d` / `#c8c8c8` |
| accent | `#00704a` |
| signal | `#e4202b` |
| chip | `#fff3a8` |
| link | `#0047ab` |

The type is the same stack: a grotesque sans for text, a mono for labels,
values and code. The mark — the Atum profile wearing the Double Crown in
lapis and paper — doubles as the favicon and app icon, with light and dark
variants for the theme.

**Dark mode** is a toggle in the masthead. It follows the system preference
until you pick one, and the address bar on mobile follows along.

## Installable

The console is a **PWA**. Chrome/Edge show an install affordance, and iOS
Safari can add it from **Share → Add to Home Screen**. The manifest, icons and
service worker are public; the app itself shows the standard login screen and
the API remains protected by an HttpOnly session cookie. HTTP Basic stays
available for CLI clients.

The interface keeps working offline; the API always goes to the cluster, so
you never see stale state — and neither does the shell itself: the panel comes
from the network first, so a redeploy reaches the browser on the next reload
instead of leaving you with yesterday's console.

Phones use the native shape and spacing rules: a bottom tab bar, safe-area
padding, 44pt touch targets on iOS and 48dp on Android. Desktop keeps the
sharp editorial corners; an installed Chrome window gets a subtle radius. The
palette, ink borders, hard shadows and mono labels stay the same.


## Light and dark

Each instance carries a **state** and a **reason**, computed by the console
rather than left for the reader to infer from a row of numbers:

| State | Means |
|---|---|
| `ok` | ready, and has been |
| `starting` | a fresh pod, not ready yet — not a fault |
| `degraded` | ready, but it crashed and recovered; an OOM is worth saying even once |
| `crashloop` | ready right now, but restarting over and over |
| `down` | no ready replica |
| `asleep` | deliberately stopped, not broken |

A transition is written to the audit trail (`instance.health.down`,
`instance.health.ok`, …), so "when did this break" is answerable from the trail
rather than from a screenshot someone happened to take. `starting` is not
recorded: every create and restart passes through it.
