# Writing documentation

**Status:** describes this repository's rules, not a released feature.

The documentation is plain Markdown. GitHub renders it as it is, including
Mermaid diagrams, so there is no build step and no framework to keep alive.
That is a deliberate choice: the product has no runtime dependencies twice.

## The four kinds of page

| Kind | Directory | Answers | Shape |
|---|---|---|---|
| Tutorial | `docs/start/` | "teach me by doing it" | numbered steps, one path, no alternatives |
| How-to | `docs/guides/` | "how do I do X" | a task, its options, how to undo it |
| Reference | `docs/reference/` | "what exactly is X" | tables, generated where possible |
| Explanation | `docs/explanation/` | "why is it like this" | prose, trade-offs, what it does not protect |

A page in the wrong section is the most common review comment. A tutorial that
explains architecture is a guide; a guide that lists every parameter is
reference.

## Every page starts with a status line

```markdown
**Status:** released in v2.0.0. Applies to `main`.
```

or

```markdown
**Status:** implemented on `main`, **not in a tagged release**.
```

If a page mixes the two, say which parts are which. Never describe a planned
feature in the present tense; see
[feature status](../reference/feature-status.md) for the vocabulary.

## The rules that keep claims true

1. **Trace a claim to code or a manifest.** If you cannot point at the file
   that makes it true, it is not ready to write down.
2. **Do not turn a measurement into a specification.** "About 5 seconds on one
   cluster" is a measurement; "live in 5 seconds" is a promise. Say which.
3. **Name the limitation next to the capability.** A security control with its
   caveat three pages away is a control that will be misread.
4. **No counts in prose.** Tool counts, role counts, tab counts and route counts
   are generated. A number typed by hand is a number that will be wrong.
5. **Generated pages are not edited.** If `docs/reference/mcp-tools.md` is
   wrong, the fix is in `console/lib/tools.js` or `scripts/docs/generate.mjs`.
6. **The API reference has one definition.** The OpenAPI documents and every
   page under `docs/reference/api/` are generated from `console/lib/openapi.js`,
   which is also what the console serves at `/api/v1/openapi.json`. A route or
   a parameter is added there, never in prose. A route the source serves is
   either in the contract or in the declared gaps list, and the gate fails on a
   new one that is in neither.

## Links and anchors

- Link to a page, never to a line number.
- Link text says what the reader will find: "the broker allowlist", not "here".
- An anchor must be unique on its page. `make docs-check` fails on a duplicate
  heading and on a relative link that does not resolve.

## Diagrams

- The editable source is `docs/assets/diagrams/src/<name>.mmd`. The SVG beside
  it, `docs/assets/diagrams/<name>.svg`, is generated and committed. Never edit
  the SVG by hand; edit the source and render again.
- `scripts/docs/diagrams.mjs check` runs in `make check`. It fails when a source
  changed without a re-render, when an SVG has no source, when the accessible
  title or description is missing, or when an SVG is over 400 KiB.
- Render with `node scripts/docs/diagrams.mjs render` (add `--png <dir>` for a
  review copy). It invokes the pinned `@mermaid-js/mermaid-cli@11.12.0` through
  `npx`; Chromium is needed by the renderer but is not a runtime dependency of
  the product. Set `PUPPETEER_EXECUTABLE_PATH` when Chromium is not the one the
  CLI discovers. `docs/assets/diagrams/puppeteer.json` passes `--no-sandbox` and
  `--disable-dev-shm-usage` for container renders.
- The shared theme is in each source's `%%{init: ...}%%` line. Blue is
  management, green is execution, purple is security or identity, orange is
  external, grey is infrastructure or storage, and a red dashed border is a
  trust boundary. The render uses a fixed white background and pastel fills with
  dark ink, so the same SVG stays legible in GitHub light and dark; the color is
  never the only label.
- Every source carries `accTitle` and `accDescr`; the renderer turns them into
  the SVG's `<title>` and `<desc>`. The Markdown image has alt text, and the
  caption says what to notice. The source files each diagram was derived from
  are recorded with the diagram's verification record, not repeated in prose.
- A diagram that cannot be traced to code does not go in. Do not add a component,
  route, port or capability that the source does not contain.

## Screenshots

Screenshots are **evidence**, not decoration. The rules:

- Captured by `scripts/docs/capture.mjs` from the disposable demo deployment
  described in `docs/_meta/demo-environment.md`, never edited by hand, never
  assembled from parts that were not on screen.
- Synthetic data only: generated names, fake secret values, a local mock model
  endpoint. No real hostname, token, transcript or provider key.
- The script is versioned with the documentation and is the only way an image
  enters `docs/assets/`.
- An image must have alt text and a caption, and an entry in
  `docs/assets/screenshots.json` naming the script, the viewport and the state.
- A feature that cannot be demonstrated safely (a third-party provider, a
  tailnet, a certificate authority you do not own) gets a diagram and prose,
  never a mocked screenshot.

The capture script and the demo environment land with the screenshot milestone.
Until then this page describes the contract; no page references an image that
does not exist.

## Style

- Second person, present tense: "press **Open**", "the console asks".
- Imperative for steps: "Create the sandbox", not "You should create".
- UI labels in bold, code in backticks, filenames in backticks.
- One term per thing. It is a **sandbox** in prose, an **instance** in the API,
  a **pod** only when the Kubernetes object matters — and the first use of
  "sandbox" says it is an instance.
- No exclamation marks. No "simply", "just", "obviously".
- Say what happens, then why, then what it does not do.

## Running the checks

```bash
make docs-check
```

It does seven things, all without a network:

1. Markdown structure: one H1, no skipped heading levels, balanced fences, no
   duplicate headings on a page.
2. Links: every relative link and anchor resolves.
3. Generated pages: `node scripts/docs/generate.mjs --check` is clean.
4. Consistency: version, tool count, role names, tab list, CLI commands and
   configuration keys match the source; banned claims (a feature that does not
   exist) are absent.
5. Contract drift: the OpenAPI documents are valid 3.1, every `$ref` resolves,
   every documented operation has a capability rule with the same capability,
   and every route `console/server.js` serves is in the contract or in the
   known-gaps list. A documented route with no implementation fails too.
6. Diagrams: every Mermaid source in `docs/assets/diagrams/src/` has a
   rendered SVG whose hash matches `docs/assets/diagrams/manifest.json`, with
   accessible title and description metadata present.
7. Brand assets: the cleaned raster matches the reference, and every
   derivative in `docs/assets/brand/` and `console/public/` matches the hashes
   and dimensions in `docs/assets/brand/manifest.json`.
