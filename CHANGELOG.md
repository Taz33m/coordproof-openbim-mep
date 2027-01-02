# Changelog

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and uses semantic versioning for source and evidence-contract releases.

## [Unreleased]

## [1.2.1] - 2027-01-02

### Fixed

- Stop reporting a false overlap, up to 146 mm in one public project, for
  doors and windows that fit flush in a wall. Version 1.2.0 made this more
  likely in some models. Depth sampling now uses exact positions and treats
  an overlap that is nowhere wider than 0.01 mm as a contact. Among 8,000
  generated flush doors, 9 gave a false depth in 1.2.0 and none do now.
- Measure the real overlap when a door is pushed into its wall. Beyond 64 m
  from the model origin the result could be the distance needed to leave the
  opening. This affected earlier versions too.
- Recover when a local web server drops a connection during loading. The
  page looked normal but no button worked. In a test of 30 openings from the
  offline start page, the app never started in 8. It now reloads up to three
  times and then explains the problem. The documented server command adds
  `--protocol HTTP/1.1`, which avoided the dropped connections in that test.
- Update the [Salon Studios comparison](benchmarks/README.md#successive-project-revisions).
  Per interval, 1 to 35 pairs that only touch have left the review list.
  New and resolved counts are unchanged.
- Refuse an IFC file that defines a record number twice, in the browser and
  the CLI. The two engines picked different records, which could hide a clash
  or show it as resolved.
- Keep every pair on a wall unverified in envelope review when the record of
  its opening is lost.
- Check every BCF file the app reads against its stored checksum, name a
  topic folder that has no markup and read UTF-16 markup. Damaged archives
  now get one clear message. BCF comparison skips viewpoints and attachments,
  so it does not check those.

## [1.2.0] - 2027-01-01

### Added

- Download the browser app as `coordproof-1.2.0-browser.zip` and run it
  offline. The release build packs it and checks that no asset is missing.
- Use the `ifc-clash-review` [agent skill](skills/ifc-clash-review/SKILL.md)
  with Codex or Claude Code to compare successive clash reports.

- Solve idealized 3D point bridges, export EnergyPlus test cells, import
  hourly results and apply equivalent wall resistance to existing epJSON.
  Keep field observations and heat-flux readings independent or link
  them to a revision.

- Screen exterior panels for insulation gaps and potential thermal bridges.
  Inspect both sides of a joint in 3D and compare measurements across revisions.
  Flag possible replacement IDs for review when a contact appears to move
  to a different element in the same place.

- Compare BCF issue exports locally without IFC files. Match topic GUIDs,
  inspect status, assignee and comment changes, and download CSV or JSON.
  Keep topics absent from an export separate from explicit closures.

- Simulate steady 2D heat flow for an envelope section and check
  measured blower-door readings against a project ACH50 target.
  Save inputs, temperature fields and results locally.
- Recover envelope assemblies from modeled children, recognize internal
  stair landings, compare intact backups against surviving STEP bytes and
  measure triangulated face sets against solids by surface separation.

- Review IFC building envelopes in a local snapshot or across revisions.
  Inspect service and structural contacts, linked openings, estimated shifts
  and insulation changes. Export BCF issues, envelope JSON, CSV quantities
  and Honeybee context meshes.

- Compare up to four disciplines with saved pairwise limits. Group related
  contacts, approve individual or grouped pairs locally and reopen changed
  evidence. Missing current IDs and uncertain results stay unverified.
- Summarize browser v2 and CLI comparison JSON with `coordproof review`.
  Its optional CI gate flags incomplete coverage even when no pair is new.
- Benchmark five consecutive [Salon Studios revisions](benchmarks/README.md#successive-project-revisions).
- Recheck shallow section estimates against projected triangles. The
  Sixty5 PVC bend now measures 0.19 mm and exceeds the default cutoff.
- See depth coverage for active pairs under Models and scope. Compare dense
  fittings and structural meshes with seams using projected triangle searches.
- Reproduce the [independent depth check](benchmarks/README.md#independent-depth-check)
  for all 2,087 formerly unmeasured Sixty5 pairs.
- Preserve the four axial extrema of circular profiles in local coordinates.
  This exposes an additional round duct clash at West Riverside Hospital.
- Compare all supported classes on both Sixty5 models within the existing
  geometry limit. Share repeated meshes across placements and use GPU
  instancing for the surrounding model.
- Rebuild round pipe and duct elbows from supported IFC sweeps when
  the mesher returns no triangles. Show recovered counts under Models and scope.
- Show conservative surface separation estimates for eligible face sets
  and inconclusive solid sections in the viewer, JSON and BCF.
- Review penetration depths in millimetres, adjust the threshold across both
  revisions and save named coordination rules in the browser.
- Link imported BCF 3.0 issues to clash pairs, update status, assignment
  and comments, then re-export with original topic IDs, custom viewpoints,
  linked comments, snapshots, bitmaps, documents and BIM snippets.
- Refine inconclusive depth estimates on thin features. Recover verifiable
  geometry from STEP files with NUL damage, mark partial comparisons and
  list excluded IDs in the browser JSON report.
- Compare local IFC revisions in a [browser workspace](https://taz33m.github.io/coordproof-openbim-mep/app/).
  Inspect new, resolved and persistent pairs in 3D. Clip the view around a
  pair, export filtered BCF 3.0 topics or save a complete JSON report.
  The browser preview has its own mesh engine and report format.

- Explore the cabinet move in a rotatable 3D illustration, filter the four
  example pairs and watch the [launch film](https://taz33m.github.io/coordproof-openbim-mep/assets/coordproof.mp4).
- Start from a shorter README with a [technical reference](docs/technical-reference.md)
  for the full build, validation and reproduction instructions.

### Changed

- Rewrite the [limitations](docs/limitations.md) to cover the browser app,
  BCF comparison, envelope review and thermal studies. The
  [roadmap](docs/roadmap.md) now puts coordinator trials before new features.
- Select IFC classes before meshing, read large files in windows and reuse
  unchanged geometry between revisions. See the [browser benchmarks](benchmarks/README.md#browser-comparison).
- Compress the example IFCs and reduce the size of the launch film.

- Page through 50 pairs at a time in large offline reviews. Search across
  pages, open the new pairs with `#new`, print all matches and download the
  complete comparison as JSON from the same file.
- Stream compact comparison output and reuse validated element metadata.
  JSON whitespace and object key order changed. Pair IDs, evidence values,
  row order, schema and exit codes are unchanged.

### Fixed

- Measure rotated box-shaped parts exactly at any distance from the model
  origin. Beyond about 30 m, rounding made the browser treat them as
  irregular and sample the depth, which could read low or high. On four
  real projects, 101 of 14,359 depths changed, by up to 12 mm. The detected
  pairs and the counts above 0.1 and 10 mm stayed the same.
- Compare BCF comment and due times that state a zone as instants. The same
  time written with `Z`, an offset or extra decimals no longer counts as a
  change. Dates without a zone still compare as text.
- Report lost IFC records instead of trusting the result. In the browser, an
  element whose placement, geometry or opening refers to a missing record is
  excluded and its pairs stay unverified. It used to move to the origin and
  show false new and resolved clashes. `coordproof clash` stops with exit
  code 2 and names the element and record.
- Refuse IFC files that end early or lack unit definitions, in the browser
  and the CLI. A lost millimetre record used to report zero clashes and pass
  `--fail-on-clash`.

## [1.1.0] - 2026-12-28

### Added

- Compare two CoordProof clash reports by ordered IFC GlobalId pair. Keep
  both revisions' measurements, model fingerprints and original clash IDs.
- Review new, persistent and resolved pairs in a searchable offline HTML
  report or export deterministic JSON. Gate CI on new pairs with
  `--fail-on-new`. Reject incomplete and incompatible checks.
- Ship a [revision example](examples/revisions/README.md) with equal clash
  counts and different results. Rebuild the review with the installed wheel.

### Changed

- Refresh the full reference build with ezdxf 1.4.5, ReportLab 5.2.0 and
  pytest 9.2.0. Track the pytest runtime in the checkout provenance record.
- Use CodeQL Action 4.39.7 for both Python and Rust.

## [1.0.0] - 2026-12-28

### Added

- Publish the Python CLI, source distribution, pinned portable runtime,
  electrical and mechanical samples and standalone verifiers for Apple
  Silicon and Linux x86-64 with a SHA-256 inventory.
- Check the installed wheel outside the repository, compare it with a
  wheel rebuilt from source, reproduce both deliveries and exercise the
  unpacked native binaries on intact and altered copies in CI.
- Define [v1 compatibility and upgrade checks](docs/release.md) for
  ProjectSpec, six-file evidence and both verification tools.

## [0.6.0] - 2026-12-28

### Added

- Check many directories in one Rust process with bounded parallelism.
  Batch mode reports every delivery in input order, preserves per-file
  checks and fails the whole command when any delivery fails.

## [0.5.0] - 2026-12-28

### Added

- Standalone Rust delivery verifier on macOS and Linux. Compare a separately
  trusted manifest digest, stream artifact hashes and cross-check summary
  counts without installing a CAD runtime. Test against actual Python builds.

## [0.4.0] - 2026-12-28

### Added

- Repeatable Sixty5 collision benchmarks with pinned real IFC2X3 inputs,
  measured memory and elapsed time, pair identity comparisons, and an
  optional solid intersection check for every reported overlap.

## [0.3.0] - 2026-12-28

### Security

- Pin a checksum-verified Pillow revision containing the 13.0.0 fixes and
  [the upstream ImageMath fix](https://github.com/python-pillow/Pillow/pull/10641)
  across the review toolchain and both optional CAD dependency sets.
  CI builds the source and renders all eight review images.

### Added

- Generate both native FreeCAD files, assembly STEP and review IFC from one
  validated projection. Read back all 61 named parts per file, check bounds
  and volumes, and measure the whole STEP assembly. The reference matrix
  now includes 314 observations with no exclusions.
- `coordproof verify DIRECTORY` checks v1 evidence bundles in place. Use
  `--project FILE` to match an independent source and `--rebuild` to reproduce
  the five artifacts without writing to the delivery.

### Fixed

- Corrected the tray and drop IDs and placements, aligned the remaining
  primary solids with the contract, cut the south-wall opening, preserved
  round profiles in IFC and removed duplicate BIM container solids from STEP.
- Portable builds now generate IFC from the published normalized ProjectSpec.
  Rebuilding either example preserves all six files. Checkout builds use the
  same portable GlobalIds as the released wheel. The tracked reference IFC
  keeps its legacy IDs. See [v0.2.0 compatibility](docs/workflow.md#verify-a-delivery).

## [0.2.0] - 2026-07-13

### Added

- Installable `coordproof` CLI with `validate`, `summary`, and deterministic
  `build` commands for supported, semantically valid ProjectSpec v1 files.
- Generic six-file OpenBIM evidence bundles containing a normalized contract,
  inventory summary, IFC, IFC entity summary, semantic inventory, and SHA-256
  manifest, published through a guarded staging boundary.
- Independent electrical-room ProjectSpec example with 12 asset types, 16
  occurrences, 3 artifacts, 4 systems, 12 connections, and 24 connected ports.
- Native IFC electrical distribution classes and formal EXPRESS validation for
  every generic evidence build before publication.
- Bounded external two-IFC clash pilot using IfcOpenShell's compiled geometry
  tree, with deterministic JSON, collision/intersection/clearance modes,
  resource limits, stable clash identities, and optional deterministic BCF 3.0.
- Direct observed-geometry CSV/Markdown evidence for IFC, STEP, STL, and selected
  DXF envelopes, currently reporting 69 PASS, 0 FAIL, and one explicit legacy
  FreeCAD assembly exclusion.
- Versioned ProjectSpec v1 and JSON Schema separating reusable asset types,
  placed occurrences, generated artifacts, systems, ports, and connections.
- Structural and semantic ProjectSpec validation with inventory summaries and
  early build/CI gates.
- Optional, pinned OpenCAD mounting-plate pilot with real STEP, feature-tree
  reconstruction, and CadQuery geometry-parity gates.
- Source-contract, geometry, IFC identity, and artifact-structure tests.
- Linux CI, CodeQL, Dependabot, issue forms, and a pull-request evidence template.
- Build doctor, portable core profile, and SHA-256 build provenance.
- Provenance schema v2 records sanitized desktop-tool versions and the OCCT and
  IfcOpenShell versions embedded by FreeCAD exports.
- Apache-2.0 licensing and community health documentation.
- Versioned cross-format reconciliation contract, deterministic CSV/Markdown
  evidence, safe derived relations, and mandatory override rationales.
- Complete reconciliation of 75/75 canonical engineering parameters across all
  required CadQuery and OpenSCAD producers, including ten previously undeclared
  OpenSCAD parameters.
- Complete accounting for 78/78 observed top-level producer numeric inputs,
  including three explicitly excluded OpenSCAD `$fn` facet controls.

### Changed

- Asset-catalog and OpenBIM schedules are compatibility projections of the
  authoritative mechanical-room ProjectSpec.
- OpenBIM generation accepts a validated ProjectSpec instance and scopes
  noncanonical IFC identities to that project while preserving the reviewed
  mechanical-room identity contract.
- The canonical mechanical-room ProjectSpec now declares 44 asset types, 40
  occurrences, 13 artifacts, and 57 catalog records.
- Dependency ranges now have tested upper bounds.
- IFC semantic GlobalIds are derived from stable keys.
- Desktop CAD executables can be supplied through environment variables or PATH.
- Validation is read-only with respect to the asset manifest.
- CadQuery and OpenSCAD generation now receive authoritative ProjectSpec
  parameters explicitly instead of relying on duplicated source defaults.
- Preflight export counts are minimums so legitimate new assets do not fail.
- ProjectSpec semantic validation now rejects unbuildable placed classes,
  unsupported box axes, ports on non-distribution elements, and ports on the
  spatial occurrence before generation.
- Manifest and export-index validation now require exact ProjectSpec catalog
  projection rather than only a minimum required subset.

### Fixed

- IFC box profiles are translated so ProjectSpec `origin_mm` denotes the lower
  minimum corner, matching reports, drawings, FreeCAD placement, and observed
  cross-format bounds instead of centering the box around its placement.
- Generated DXF rectangle entities now carry a real closed-polyline flag, and
  observed DXF certification rejects open outlines.
- CHWR topology now routes through both isolation and balancing valves instead
  of leaving the balancing valve outside the machine-readable network.
- Catalog parameters now cover every CadQuery builder input.
- Cable-tray range generation rejects zero, negative, and non-finite pitches.
- Export validation parses STEP/STL/DXF/PDF/FCStd structure instead of accepting
  every non-empty file.
- Reconciliation rejects shadowed CadQuery modules, unscanned OpenSCAD inputs,
  producer-mapping mutation, invalid relation topology, and status laundering.
- CadQuery producer checks require canonical ProjectSpec forwarding, bounded
  numeric-input consumption, and per-parameter geometry sensitivity.
- DXF class serialization is stable across Python hash seeds.
- Desktop exports normalize OpenSCAD facet order, volatile QCAD PDF metadata,
  FreeCAD containers, assembly STEP headers, and review-IFC identities before
  atomically replacing tracked artifacts.
- FCStd XML parsing rejects entity expansion and external references through a
  hardened parser.
- ASCII STL validation bounds numeric tokens, uses exact signed-volume
  predicates, and rejects disconnected inward-wound shells until strict cavity
  containment is proven.
- The development test range starts at pytest 9.0.3, which fixes
  CVE-2025-71176 temporary-directory handling on UNIX.

[Unreleased]: https://github.com/Taz33m/coordproof-openbim-mep/compare/v1.2.1...HEAD
[1.2.1]: https://github.com/Taz33m/coordproof-openbim-mep/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/Taz33m/coordproof-openbim-mep/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/Taz33m/coordproof-openbim-mep/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/Taz33m/coordproof-openbim-mep/compare/v0.6.0...v1.0.0
[0.6.0]: https://github.com/Taz33m/coordproof-openbim-mep/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/Taz33m/coordproof-openbim-mep/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/Taz33m/coordproof-openbim-mep/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/Taz33m/coordproof-openbim-mep/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/Taz33m/coordproof-openbim-mep/releases/tag/v0.2.0
