# Release

**Status:** describes the process in `Makefile` and `CHANGELOG.md`.

The version is one file, `VERSION`. The console reports it and the manifests
carry it; the badge in the README repeats it, and `make docs-check` fails when
the badge and `VERSION` disagree.

## Cutting a release

```bash
make check          # the static gate must be green first
make release
```

`make release`:

1. refuses a dirty tree;
2. refuses a tag that already exists;
3. tags `v$(cat VERSION)` with an annotated tag;
4. pushes the tag, which triggers the workflow that builds the UI, checks the
   built assets match the tag, takes the notes from `CHANGELOG.md`, and
   publishes a tarball plus its SHA-256 checksum file
   (`atum-<version>.tar.gz.sha256`). Downloaders verify with
   `sha256sum -c atum-<version>.tar.gz.sha256`.

## Release engineering design

The invariants the pipeline is built around:

- **One version source.** `VERSION` alone decides the tag, the bundle name
  and the README badge; the docs gate fails if they disagree.
- **The tag is the artifact.** The bundle is `git archive` of the tagged
  tree — tracked files only, no `node_modules`, no local `config.env`, no
  uncommitted edits can leak into it. The committed `console/dist` must
  match a rebuild at the tag or the workflow stops.
- **The gate is release-blocking.** The workflow runs the same
  `./scripts/check.sh` developers run locally (unit tests, manifest
  rendering, docs/diagram/brand checks, credential scan) before anything
  is published. A red gate publishes nothing.
- **Least privilege.** The publish job is the only job with
  `contents: write`; CI runs read-only. Actions are pinned by commit SHA;
  dependency updates arrive as Dependabot pull requests.
- **Every external input is verified at fetch time.** The instance binary
  is seeded only when its tarball matches the npm registry integrity
  metadata, and the installer's k3d download is pinned to a version and
  checked against its published SHA-256.

Not yet implemented (design intent, not current behaviour): SBOM
generation, build-provenance attestation, and signed tags/bundles. Until
those exist, the checksum file above is the integrity story — it detects
corruption and substitution in transit, but it is published by the same
workflow as the bundle, so it is not a signature.

## Maintainer notes

Cut releases from the authoritative workspace on the repository's
object format (see the git history): a tag cut in a differently-hashed
clone belongs to a divergent history and will not fast-forward. Tagging
and pushing are maintainer actions; nothing in this repository publishes
itself.

## The notes

`CHANGELOG.md` follows Keep a Changelog. Two rules matter:

- **A section per change type, not per change.** `### Added`, `### Changed`,
  `### Fixed`, `### Security` each appear once under a version. The release
  workflow reads them; duplicate headings produce a broken note.
- **`## Unreleased` is the queue.** Anything under it is, by definition, not in
  a tagged release — and that is what
  [feature status](../reference/feature-status.md) reads.

When the tag is cut, `## Unreleased` becomes `## <version> — <date>` and a new
empty `Unreleased` section is added above it. The documentation status lines and
`feature-status.md` move with it.
