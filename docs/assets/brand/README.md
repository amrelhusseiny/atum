# Brand assets

The canonical artwork is raster. Hand-edited sources live in `source/`; every
other file in this folder is a generated derivative.

## Sources (`source/`)

| File | Role |
|---|---|
| `atum-reference.png` | Recovered 1024×1024 RGBA reference, kept verbatim. SHA-256 `552e06d7ee2e10c466b30c1cdf0827af1490a3e4035a630bd03b2383a53d6b59`. |
| `atum-reference-clean.png` | Approved cleaned canonical raster: the reference thresholded to crisp alpha and snapped to lapis `#10182B` and paper `#F7F3E8`. |

The cleaned source is the approval gate: `scripts/docs/brand-assets.mjs check`
recomputes the cleanup from the reference and verifies the pixels match.

## Derivatives

| File | Role |
|---|---|
| `mark-512.png`, `mark-256.png`, `mark-128.png`, `mark-64.png`, `mark-32.png` | Transparent light mark at each approved size |
| `mark-dark-512.png` | Transparent dark mark (lapis and paper swapped) |
| `avatar-512.png` | Opaque lapis avatar with the dark mark in the safe zone |
| `social-preview.png` | 1200×630 repository social preview |
| `console/public/mark-light.png`, `console/public/mark-dark.png` | Theme-switched console mark |
| `console/public/favicon-16.png`, `favicon-32.png` and `-dark` variants | Browser tab icons for light and dark colour schemes |
| `console/public/icon-192.png`, `icon-512.png` | Opaque PWA icons |
| `console/public/icon-maskable-512.png` | Maskable PWA icon with the mark in the safe zone |
| `console/public/apple-touch-icon.png` | Opaque 180px Apple touch icon |

Generate everything else with:

```bash
make brand-assets   # needs a Chromium binary for the social preview
```

The script derives the light and dark variants from the cleaned raster using
premultiplied-alpha block averaging, writes every favicon/PWA mark in
`console/public/`, and records SHA-256 hashes and dimensions in `manifest.json`.
`node scripts/docs/brand-assets.mjs check` (inside `./scripts/check.sh`)
verifies the cleaned source against the reference and the committed
derivatives against the manifest. Chromium is review tooling, not a product
dependency; `check` does not need it.

## Provenance and licensing

The reference was recovered from the maintainer's local OpenCode database and
saved verbatim as `source/atum-reference.png` (original filename
`Gemini_Generated_Image_9d500dc67e4ecfaf.png`, 1024×1024 RGBA, transparent
background with a noisy low-alpha fringe). Its embedded C2PA manifest records
`Created by Google Generative AI` with digital source type
`trainedAlgorithmicMedia`. The cleaned raster is a pixel-level threshold and
palette snap of that reference; the dark variant swaps lapis and paper. The
later raster derivatives are resampled from the cleaned source. No vector
reinterpretation remains in the current tree; the earlier unapproved vector
work remains only in git history.

**Licence status: UNVERIFIED.** The maintainer supplied the reference and must
confirm that they hold the rights to adapt and redistribute it — including its
AI-generated provenance and raster derivatives — before public distribution.
Until that confirmation is recorded, treat the brand assets as
maintainer-supplied artwork under the project's MIT licence only to the extent
the maintainer confirms those rights.
