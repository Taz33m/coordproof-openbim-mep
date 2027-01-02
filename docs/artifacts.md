# Artifact policy

CoordProof separates editable sources, a small golden evidence package, and
local experimental outputs.

## Tracked source

- Python generators and validators
- FreeCAD macros and OpenSCAD source
- `spec/mechanical_room.project.json`, the independent electrical-room example,
  their shared JSON Schema, the versioned reconciliation contract/schema, and
  geometry-source implementations
- documentation, tests, and CI configuration

## Tracked golden evidence

The repository includes one synthetic mechanical-room package so IFC/CAD tools
can be evaluated without running every desktop exporter. It includes IFC, STEP,
STL, DXF, PDF, FCStd, reports, manifests, and review images. These files must be
regenerated from reviewed source changes and pass `make spec-validate`,
`make reconcile`, `make observed-geometry`, `make validate`, and
`make preflight`. The tracked observed-geometry CSV/Markdown pair must be
derived from the committed IFC, FCStd, STEP, STL and DXF files. Regenerate the
native files through `tools/generate_freecad_assets.py` to validate the complete
assembly before publication.

`manifest/build_provenance.json` records artifact SHA-256 hashes and the software
environment used to refresh the package. `source_date` uses
`SOURCE_DATE_EPOCH`, which defaults to the reproducible Unix epoch when unset.
Use `make install-release` with `constraints-release.txt` when refreshing this
golden package.

### Desktop toolchain

The [Pillow security update](../SECURITY.md#temporary-pillow-source-pin)
requires a source build. The full build uses FreeCAD 1.1.1, QCAD 3.32.9
and the OpenSCAD 2026.12.27 snapshot. On Apple Silicon, set `OPENSCAD_CMD`
to the native executable. The Intel-only 2021.01 application may fail to
launch. The Apple Silicon [disk image](https://files.openscad.org/snapshots/OpenSCAD-2026.12.27.dmg)
used here has SHA-256
`78e67e3914107b101ea157739eab41cde4aa55b7610f76021bb6647e9daa911a`.
The model sources remain portable. STL triangulation can vary with the
backend, so direct measurements and regeneration checks both matter.

## Untracked local outputs

`build/` is disposable and ignored. Generic six-file `coordproof build` evidence
bundles, portable drawing previews, and optional integrations such as OpenCAD
write there so fallback tools and experiments cannot silently replace
authoritative evidence. Release CI may upload full packages as workflow/release
artifacts.

Do not commit customer models, credentials, environment files, CAD backups, or
exports whose editable source is unavailable.

## Website and launch film

GitHub Pages serves `docs/` directly. Run `python3 -m http.server 4176 --directory docs --bind 127.0.0.1 --protocol HTTP/1.1`
and open [the local preview](http://127.0.0.1:4176/). The page needs no build
or external scripts. The 3D room illustrates the two cabinet positions. The
clash measurements come from the reports under `examples/revisions/`.

- `assets/plant.js` builds the geometry and applies ordered dithering. The
  page keeps a static room image for browsers without WebGL 2.
- Update the report template in `src/coordproof/revision_html.py`. Regenerate
  `docs/revision-review.html` with the installed CLI from the checkout root.
- Keep the compressed 720p film and its captions in `docs/assets/`. The
  player loads the video on demand. Keep the full-resolution master and
  working renders outside the repository.

```sh
.venv/bin/coordproof compare examples/revisions/baseline.json examples/revisions/current.json -o docs/revision-review.html
```
