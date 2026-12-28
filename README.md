# CoordProof

**Which IFC clashes need attention after a model update?**

[![CI](https://github.com/Taz33m/coordproof-openbim-mep/actions/workflows/ci.yml/badge.svg)](https://github.com/Taz33m/coordproof-openbim-mep/actions/workflows/ci.yml)
[![CodeQL](https://github.com/Taz33m/coordproof-openbim-mep/actions/workflows/codeql.yml/badge.svg)](https://github.com/Taz33m/coordproof-openbim-mep/actions/workflows/codeql.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Python 3.11–3.12](https://img.shields.io/badge/python-3.11%E2%80%933.12-3776AB.svg)](CONTRIBUTING.md)

Both revisions in the [worked example](examples/revisions/README.md) have
three clashes. Moving a cabinet cleared the air handler and introduced a
collision with the pump skid. [Open the new pair](https://taz33m.github.io/coordproof-openbim-mep/revision-review.html#new)
and expand it to see the two elements, their IDs and the contact points.

CoordProof compares two clash reports so an MEP coordinator can separate
new pairs from existing issues before a coordination meeting. Matching
requires stable IFC identifiers and the same test scope. A disappearing pair
can also mean an element was deleted or renumbered.

The CLI also builds formally validated, reproducible six-file IFC deliveries
from ProjectSpec v1 and verifies them offline. The mechanical-room reference
includes FreeCAD models, QCAD drawings, STEP/STL exports and automated checks.

[Download CoordProof 1.1.0](https://github.com/Taz33m/coordproof-openbim-mep/releases/tag/v1.1.0)
· [Verify the sample deliveries](docs/release.md)
· [Try the clash review](https://taz33m.github.io/coordproof-openbim-mep/revision-review.html)
· [Review real IFC benchmarks](benchmarks/README.md)

<p align="center">
  <a href="https://youtu.be/4Ww1gH0GFy8">
    <img src="https://img.youtube.com/vi/4Ww1gH0GFy8/maxresdefault.jpg" alt="CoordProof video overview thumbnail" width="920">
  </a>
</p>

<p align="center">
  <a href="https://taz33m.github.io/coordproof-openbim-mep/">Project page</a> ·
  <a href="https://youtu.be/4Ww1gH0GFy8">Video overview</a>
</p>

## System

CoordProof models coordination packages as traceable builds. A versioned
ProjectSpec is the authoritative contract for reusable asset types, placed
occurrences, deliverable artifacts, systems, ports, connections, and required
coverage. [`spec/project.schema.json`](spec/project.schema.json) and semantic
validation in [`tools/project_spec.py`](tools/project_spec.py) reject invalid or
dangling declarations before generators run. The installable `coordproof` CLI
validates, summarizes, and builds generic ProjectSpec files and verifies the
resulting bundles. The independent
[`examples/electrical_room/`](examples/electrical_room/) contract exercises that
path without adding a second loader or project-specific generator.

The canonical [`spec/mechanical_room.project.json`](spec/mechanical_room.project.json)
contains 44 asset types, 40 placed occurrences, 13 artifacts, and 57 catalog
records. It drives the repository's broader CadQuery, OpenSCAD, FreeCAD, QCAD,
reporting, and validation pipeline. Those `core` and `full` profiles remain tied
to this checkout while their adapters are generalized.

The versioned [`spec/reconciliation.contract.json`](spec/reconciliation.contract.json)
binds authoritative numeric values to producer inputs without copying expected
values. CadQuery and OpenSCAD currently reconcile 75/75 canonical engineering
parameters and account for 78/78 observed top-level numeric inputs. The three
additional inputs are explicit OpenSCAD `$fn` facet-control exclusions, not
engineering dimensions. Declared type-to-occurrence differences must be equal,
safely derived, or a justified override.

Reconciliation v1 verifies declared fallback values and the bounded plumbing
that forwards ProjectSpec inputs into CadQuery or OpenSCAD. Differential tests
also confirm that every current numeric CadQuery input changes generated
geometry. The [observed geometry matrix](reports/observed_geometry_matrix.md)
checks 314 envelopes across IFC, FCStd, STEP, STL and selected DXF entities.
Each of the 61 named FreeCAD parts has a placement, solid and volume check in
both native models, the assembly STEP and the review IFC.

The package connects geometry, drawings, IFC semantics, reports, and QA outputs as inspectable artifacts.

![CoordProof generated OpenBIM package](screenshots/00_coordproof_system_overview.png)

## Visual Outputs

| 3D coordination review | Drawing package | OpenBIM validation |
| --- | --- | --- |
| ![FreeCAD mechanical room overview](screenshots/01_freecad_mechanical_room_overview.png) | ![QCAD floor plan preview](screenshots/04_qcad_floor_plan.png) | ![IFC validation report](screenshots/05_ifc_validation_report.png) |

| Section + IFC connectivity | BIM hierarchy | Asset/export coverage |
| --- | --- | --- |
| ![Section and IFC connectivity](screenshots/07_qcad_section_and_riser.png) | ![FreeCAD BIM structure](screenshots/02_freecad_bim_structure.png) | ![Export formats overview](screenshots/06_export_formats_overview.png) |

## Evidence Summary

| Output | Count | Purpose |
| --- | ---: | --- |
| IFC models | 2 | Authoritative semantic IFC plus supporting FreeCAD review export. |
| IFC products | 43 | Named BIM objects in the authoritative IFC model. |
| Distribution systems | 5 | CHWS, CHWR, supply air, return air, and electrical routing. |
| Distribution ports | 51 | MEP connectivity graph. |
| Connected port pairs | 22 | Machine-readable relationships between systems/assets. |
| Building element proxies | 0 | No generic proxy fallback in the authoritative validation model. |
| ProjectSpec inventory | 44 types / 40 occurrences / 13 artifacts | Canonical mechanical-room source contract. |
| Manifest assets | 57 | Traceable catalog records across 15 categories. |
| DXF/PDF sheets | 7 + 7 | QCAD drawing package and review exports. |
| STEP/STL exports | 10 + 13 | Reusable CAD assets and mesh review/export layer. |
| Canonical engineering parameters | 75 / 75 | Default/input bindings reconciled across the required CadQuery/OpenSCAD producers. |
| Observed producer numeric inputs | 78 / 78 | Accounted for: 75 mapped values and 3 explicit OpenSCAD `$fn` technical exclusions. |
| Reconciliation relations | 17 | Equal, safely derived, or justified type-to-occurrence relationships. |
| Observed geometry bounds | 314 PASS / 0 FAIL / 0 EXCLUDED | Measurements from IFC, FCStd, STEP, STL and selected DXF entities. |
| Critical validation failures | 0 | Current automated QA status. |

## Generated Package

| Package Layer | Generated Artifacts |
| --- | --- |
| OpenBIM model | IFC4 project/site/building/storey/space hierarchy, MEP classes, systems, ports, property sets, and semantic inventory. |
| CAD review model | FreeCAD assembly files and supporting FreeCAD BIM organization for native model inspection. |
| Drawing package | QCAD-ready DXF sheets with matching PDF exports, title blocks, dimensions, sections, details, and system routing views. |
| Asset library | CadQuery and OpenSCAD assets exported to STEP/STL for reusable mechanical supports, routing components, bases, sleeves, and details. |
| Reports | Coordination report, bill of materials, clearance screen, parameter reconciliation and observed-geometry evidence, IFC entity summary, and validation report. |
| QA manifest | Asset manifest and export index linking generated objects to categories, parameters, file outputs, and validation status. |

## Architecture

```mermaid
flowchart LR
    P["ProjectSpec v1<br/>types + occurrences + systems + ports"] --> CLI["coordproof CLI<br/>validate + summary + build + verify"]
    CLI --> L["Schema + semantic validation"]
    P --> R["Reconciliation contract<br/>selectors + safe relations"]
    L --> A["openbim_core.py<br/>placed-occurrence projection"]
    L --> T["asset_catalog.py<br/>catalog projection"]
    A --> B["IFC4 model<br/>systems + ports + properties"]
    A --> D["QCAD-ready drawings<br/>DXF + PDF sheets"]
    A --> F["Reports<br/>BOM + clearance + coordination"]
    T --> E["CadQuery + OpenSCAD<br/>STEP/STL assets"]
    R --> E
    T --> G["Manifest<br/>asset/export inventory"]
    T -. "optional parameters" .-> I["OpenCAD pilot<br/>feature DAG + real OCCT"]
    L --> C["FreeCAD macros<br/>native review model"] --> K["FCStd + review STEP/IFC"]
    P --> V["Source-contract validation"]
    A --> V
    T --> V
    I --> J["Sidecar STEP + tree JSON<br/>geometry parity gate"]
    B --> H["Validation<br/>schema, systems, ports, proxies"]
    D --> H
    E --> H
    F --> H
    G --> H
    K --> H
    V --> H
    R --> H
    J --> H
    B --> O["Observed geometry<br/>IFC + STEP + STL + DXF bounds"]
    D --> O
    E --> O
    O --> H
    X["Two external IFC files"] --> Y["Bounded geometry-tree clash pilot"]
    Y --> Z["Deterministic JSON<br/>optional BCF 3.0"]
```

The authority and migration boundary are recorded in
[ADR 0002](docs/decisions/0002-versioned-projectspec.md); the optional OpenCAD
boundary remains documented in [ADR 0001](docs/decisions/0001-openbim-authority-and-opencad-boundary.md).
The reconciliation boundary and safe-transform policy are recorded in
[ADR 0003](docs/decisions/0003-versioned-parameter-reconciliation.md).

## Primary Artifacts

| Area | Files |
| --- | --- |
| Installable CLI | [`src/coordproof/`](src/coordproof/), [`pyproject.toml`](pyproject.toml) |
| Project contracts | [`spec/mechanical_room.project.json`](spec/mechanical_room.project.json), [`examples/electrical_room/electrical_room.project.json`](examples/electrical_room/electrical_room.project.json), [`spec/project.schema.json`](spec/project.schema.json) |
| Reconciliation | [`spec/reconciliation.contract.json`](spec/reconciliation.contract.json), [`tools/reconcile_parameters.py`](tools/reconcile_parameters.py), [`reports/parameter_reconciliation.md`](reports/parameter_reconciliation.md) |
| Generator projections | [`tools/asset_catalog.py`](tools/asset_catalog.py), [`tools/openbim_core.py`](tools/openbim_core.py), [`tools/build_all.py`](tools/build_all.py) |
| IFC/OpenBIM | [`bim/mechanical_room.ifc`](bim/mechanical_room.ifc), [`bim/mechanical_room_freecad_review.ifc`](bim/mechanical_room_freecad_review.ifc), [`bim/openbim_semantic_inventory.csv`](bim/openbim_semantic_inventory.csv) |
| Drawings | [`qcad/`](qcad/), [`qcad/pdf_exports/`](qcad/pdf_exports/) |
| Assets | [`cadquery/`](cadquery/), [`openscad/`](openscad/), [`exports/`](exports/) |
| Reports | [`reports/coordination_report.md`](reports/coordination_report.md), [`reports/bill_of_materials.csv`](reports/bill_of_materials.csv), [`reports/clash_clearance_report.csv`](reports/clash_clearance_report.csv), [`reports/observed_geometry_matrix.md`](reports/observed_geometry_matrix.md) |
| Validation | [`validation/validation_report.md`](validation/validation_report.md), [`tools/preflight_public_package.py`](tools/preflight_public_package.py) |
| Provenance | [`manifest/build_provenance.json`](manifest/build_provenance.json), [`tools/build_provenance.py`](tools/build_provenance.py) |
| External IFC clash pilot | [`tools/external_ifc_clash.py`](tools/external_ifc_clash.py) |
| Optional OpenCAD | [`integrations/opencad/`](integrations/opencad/) |

## Validation

| Check | Expected | Actual | Status |
| --- | ---: | ---: | --- |
| ProjectSpec schema + semantics | Version 1 valid | Version 1 valid | PASS |
| IFC schema | IFC4 | IFC4 | PASS |
| IFC EXPRESS validation errors | 0 | 0 | PASS |
| ProjectSpec-to-IFC semantic parity | Exact | Exact | PASS |
| Canonical engineering parameter coverage | 75 / 75 | 75 / 75 | PASS |
| Observed producer numeric inputs accounted | 78 / 78 | 78 / 78 | PASS |
| Explicit technical exclusions | 3 OpenSCAD `$fn` controls | 3 | PASS |
| Reconciliation evidence rows | 95 passing | 95 passing | PASS |
| Observed geometry envelopes | 314 passing, 0 failing | 314 passing, 0 failing | PASS |
| Explicit observed-geometry exclusions | 0 | 0 | PASS |
| Distribution systems | >= 5 | 5 | PASS |
| Port connections | >= 20 | 22 | PASS |
| Building element proxies | 0 | 0 | PASS |
| Required exports | 35+ | 46 | PASS |
| Critical failures | 0 | 0 | PASS |

Validation is implemented with IfcOpenShell inspection, manifest checks, export-count checks, and deterministic report generation. The generated report is available at [`validation/validation_report.md`](validation/validation_report.md).

## Installable CLI

Install the package from a checkout, then validate or build either included
ProjectSpec—or another contract within the supported v1 class, geometry, and
port-host vocabulary—without depending on the current working directory:

```bash
python3.11 -m venv .venv
.venv/bin/python -m pip install .
.venv/bin/coordproof validate spec/mechanical_room.project.json
.venv/bin/coordproof summary examples/electrical_room/electrical_room.project.json
.venv/bin/coordproof build examples/electrical_room/electrical_room.project.json \
  --output build/electrical-room-evidence
.venv/bin/coordproof build spec/mechanical_room.project.json \
  --output build/mechanical-room-evidence
.venv/bin/coordproof verify build/electrical-room-evidence \
  --project examples/electrical_room/electrical_room.project.json --rebuild
```

The default `evidence` profile publishes exactly six deterministic files into
a dedicated output directory:

- `project.normalized.json`
- `project-summary.json`
- `project.ifc`
- `ifc-entity-summary.md`
- `openbim-semantic-inventory.csv`
- `build-manifest.json`

The manifest records SHA-256 hashes for the other five files. Publication is
staged, stale manifests are invalidated before replacement, and symlinked output
paths or pre-existing unmanifested entries are rejected. The normalized contract
uses the schema's stable HTTPS ID, and generated IFC must pass formal EXPRESS
validation before publication.
Secure evidence publication currently requires POSIX directory-handle
primitives and fails closed on unsupported platforms; see
[`docs/limitations.md`](docs/limitations.md) for the explicit Windows boundary.
IfcOpenShell 0.8.x uses pytest's assertion rewriter for that runtime EXPRESS
gate, so pytest is an explicit base dependency rather than a hidden assumption.
`--profile core` and `--profile full` invoke the canonical
mechanical-room pipeline and are intentionally unavailable for arbitrary
ProjectSpec paths today.

### Verify a delivery without installing Python

Download the archive for Apple Silicon or Linux x86-64 and follow the
[checksum and extraction steps](docs/release.md#check-the-downloads).
Run the extracted executable directly or build it from source as shown below.

The [standalone verifier](verifier/README.md) checks six-file inventories,
hashes, byte counts, project identity and summary counts on Linux and macOS.
It works offline. Supply a manifest digest from a trusted source to detect a
delivery replaced along with its manifest.

From the repository root, build the verifier with a stable Rust toolchain
that supports edition 2024. Replace the two example paths with the directories
you received. The [Installable CLI example](#installable-cli) above generates
both samples for developers who want to create their own deliveries.

```sh
cargo build --locked --release --manifest-path verifier/Cargo.toml --target-dir build/rust
build/rust/release/coordproof-verify build/electrical-room-evidence
```

To check both directories in order, run the same binary in batch mode.

```sh
build/rust/release/coordproof-verify --batch build/electrical-room-evidence build/mechanical-room-evidence
```

See the [timing comparison](benchmarks/README.md#batch-verification).
Use the Python CLI below for ProjectSpec semantics and IFC reproduction.

### Check a delivered bundle

Run `coordproof verify DIRECTORY` to check the exact six-file layout, all five
artifact sizes and SHA-256 digests, the normalized ProjectSpec and its summary.
The directory stays read-only. A mismatch returns a nonzero exit code and names
the failing check.

Use `--project FILE` to compare with a trusted source contract. Add `--rebuild`
to regenerate the outputs in a temporary directory, run formal IFC validation
and compare bytes. The electrical example above prints

```text
Verified coordproof_electrical_room: 5 artifact hashes, ProjectSpec, summary, source match, byte-identical rebuild
```

The manifest is unsigned. See the [verification workflow](docs/workflow.md#verify-a-delivery)
for toolchain requirements and how to check v0.2.0 archives.

## Reproduction of the Reference Package

Python 3.11 is the reference environment. Python 3.12 is also supported.
The CAD and review-image tools currently build Pillow from a
[checksum-pinned source archive](SECURITY.md#temporary-pillow-source-pin).
Install a C/C++ compiler, JPEG, zlib and FreeType development libraries
before installing the reference toolchain. The base CLI has no Pillow dependency.

```bash
python3.11 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
make doctor
make spec-validate
make reconcile
```

For an intentional regeneration of committed golden evidence, use
`make install-release`. The [artifact policy](docs/artifacts.md) records the
desktop toolchain and the current Pillow source requirement.

`make spec-summary` prints the normalized type, occurrence, artifact, system,
port, and connection counts without generating artifacts.

Regenerate the portable core (manifests, DXF drawings, disposable PDF previews,
CadQuery, IFC, reports, validation, provenance, and review images):

```bash
make core
```

Portable drawing previews are written under `build/portable/`; they never
replace the tracked QCAD PDFs in `qcad/pdf_exports/`. Only the full desktop
build refreshes those canonical PDF exports.

The complete desktop build additionally requires FreeCAD, OpenSCAD, and QCAD's
`dwg2pdf`. Commands can be discovered from `PATH` or supplied through
`FREECAD_CMD`, `OPENSCAD_CMD`, and `QCAD_DWG2PDF`:

```bash
make doctor-full
make all
```

Desktop exporters publish through validated same-filesystem staging paths. The
build canonicalizes OpenSCAD facet ordering, QCAD's volatile PDF metadata,
FreeCAD ZIP/XML metadata and object IDs, the assembly STEP header, and review
IFC timestamps and GlobalIds before replacing tracked evidence. With the pinned
toolchain, a second `make all` must leave these artifacts byte-for-byte
unchanged; `SOURCE_DATE_EPOCH` defaults to `0` when it is not set.

Run validation and public-package preflight:

```bash
make validate
make preflight
```

Generate and verify direct cross-format bounds independently:

```bash
make observed-geometry
```

Contributor tooling:

```bash
make install-dev
make lint
make test
```

## Compare two revisions

Both [example reports](examples/revisions/README.md) show three collisions.
Moving the electrical service cabinet clears the air handling unit and
introduces a collision with the pump skid. Two other pairs persist.

```sh
.venv/bin/coordproof compare examples/revisions/baseline.json examples/revisions/current.json \
  --output build/review.html
```

Open [the offline review](https://taz33m.github.io/coordproof-openbim-mep/revision-review.html#new)
and expand the new pair to see the element IDs and coordinates.
Use `--output build/changes.json --fail-on-new` in CI. The comparison writes
the report before exiting 1 for new pairs. Incompatible inputs exit 2.

## External IFC Clash Pilot

[Reproduce the Sixty5 benchmark](benchmarks/README.md) on real IFC2X3 files.
Testing 5,234 ventilation and 7,389 electrical segments against 354 beams
returned four and twenty collisions respectively. Solid intersection tests
confirmed positive overlap for all 24 reported pairs.

`coordproof clash` runs a bounded A-versus-B clash set using IfcOpenShell's
compiled geometry tree and writes deterministic, path-free JSON. Collision,
intersection, and clearance modes are supported, with repeatable IFC-class
filters and explicit limits for files, elements, triangles, candidate pairs,
results, and workers. Triangle counts are enforced immediately after each
selected element is tessellated; they are not a peak-memory or execution-time
sandbox for hostile IFC geometry:

```bash
.venv/bin/coordproof clash architecture.ifc mep.ifc \
  --a-label Architecture --b-label MEP \
  --a-class IfcBuildingElement --b-class IfcDistributionElement \
  --mode intersection --output clashes.json --fail-on-clash
```

Optional deterministic BCF 3.0 issue output uses the tested `bcf-client` 0.8.x
API:

```bash
.venv/bin/python -m pip install -e '.[bcf]'
.venv/bin/coordproof clash architecture.ifc mep.ifc \
  --output clashes.json --bcf clashes.bcfzip
```

This is a deliberately narrow interoperability pilot, not a federation manager:
it accepts exactly two distinct uncompressed IFC STEP files in a shared
coordinate frame, performs only cross-model comparisons, rejects ambiguous
shared selected GlobalIds, and does not provide model alignment, selector-query
languages, rulesets, snapshots, a wall-clock deadline, or an interactive issue
workflow. With `--fail-on-clash`, the report is still written and a nonzero exit
status makes detected clashes usable as a CI gate. Requested JSON and BCF are
both staged before publication, so a BCF generation failure does not leave a
new JSON-only result; each final file replacement is individually atomic.

## OpenCAD Pilot

The optional pilot rebuilds `plate_mounting_type_a` as a 22-node OpenCAD
feature DAG using a real OCCT backend. It verifies direct and clean-rebuild
bounding-box/volume parity against the authoritative CadQuery solid, writes
sidecars under ignored `build/`, and never replaces the canonical STEP:

```bash
make install-opencad
make opencad-pilot
```

OpenCAD is pinned while its headless real-kernel and topology contracts mature.
See the [integration notes](integrations/opencad/README.md) and
[architecture decision](docs/decisions/0001-openbim-authority-and-opencad-boundary.md).

Current validation status:

```text
Overall Status: PASSED
Parameter Reconciliation Validation: PASSED
Observed Geometry Validation: PASSED (314 PASS, 0 FAIL, 0 EXCLUDED)
IFC Validation: PASSED
Manifest Validation: PASSED
Exports Validation: PASSED
```

## Engineering Scope

The implemented scope is CAD/BIM automation and OpenBIM package generation.

Excluded scopes: stamped engineering design, construction documents,
manufacturer fabrication modeling, code compliance, hydraulic calculation,
airflow calculation, and a full federation/clash-management workflow.

Major objects are named, classified, exported, documented, mapped, coordinated,
and validated from the versioned ProjectSpec contract. See
[`docs/limitations.md`](docs/limitations.md) for modeling assumptions and the
limits of the measured geometry and drawing checks.

## Project and Community

- [Contributing](CONTRIBUTING.md)
- [Roadmap](docs/roadmap.md)
- [Artifact policy](docs/artifacts.md)
- [Security policy](SECURITY.md)
- [Code of Conduct](CODE_OF_CONDUCT.md)
- [Changelog](CHANGELOG.md)
- [Apache-2.0 license](LICENSE)

The repository includes a synthetic golden mechanical-room package for
interoperability testing. It is not stamped engineering, construction
documentation, or code-compliance analysis.
