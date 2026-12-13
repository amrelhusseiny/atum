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
   publishes a tarball.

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

## Nothing to publish from here

This repository has no remote in the sanitized copy. Tagging and pushing are
actions for the maintainer's own fork; the documentation never assumes a remote
exists.
