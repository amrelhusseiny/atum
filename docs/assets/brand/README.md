# Brand assets

Canonical, hand-edited sources (edit these, never the derivatives):

| Source | Role |
|---|---|
| `mark.svg` | Primary Atum mark — lapis profile silhouette with paper negative-space details: Double Crown dome cut-out, front spiral, brow band and stylised eye, ear/jaw lines, false beard bands, double broad collar |
| `icon.svg` | Simplified head-and-crown icon for app surfaces |
| `icon-16.svg` | Dedicated 16px favicon redraw (heavier eye/collar strokes) |

Generate everything else with:

```bash
make brand-assets   # needs a Chromium binary (CHROME env to override)
```

That writes the dark and monochrome variants, both wordmarks, the social
preview and avatar, all favicon/PWA PNGs in `console/public/`, and
`manifest.json` with SHA-256 hashes. `scripts/docs/brand-assets.mjs check`
(inside `./scripts/check.sh`) verifies the committed derivatives match the
canonical sources and the manifest.

## Provenance and licensing

The current artwork was drawn for this project in December 2026 from a
reference image supplied by the maintainer with the redesign task
(profile silhouette, crown dome, spiral curl, brow/eye lines, beard
bands, double collar). The geometry is original hand-authored vector
paths; the reference raster is not embedded in any asset.

**Licence status: UNVERIFIED.** The maintainer supplied the reference and
must confirm that they hold the rights to adapt and redistribute it
(including as a derivative vector logo) before public distribution. Until
that confirmation is recorded, treat the brand assets as
maintainer-supplied artwork under the project's MIT licence only to the
extent the maintainer confirms those rights. The previous V1/V2 artwork
was original geometry after ancient Egyptian depictions (KV16 tomb
painting; Harris Papyrus facsimile) and was not traced from modern
vectors; it remains in git history (`38dfbc0` and earlier).
