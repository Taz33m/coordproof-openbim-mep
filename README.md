<a href="https://taz33m.github.io/coordproof-openbim-mep/"><img width="100%" src="docs/assets/cover.png" alt="CoordProof — Catch new IFC clashes. A service cabinet overlaps the pump skid in an illustrated mechanical room."></a>

<p align="center">
  <a href="https://taz33m.github.io/coordproof-openbim-mep/"><strong>Explore the 3D demo</strong></a>　·　
  <a href="https://taz33m.github.io/coordproof-openbim-mep/film.html">Watch the film (22s)</a>　·　
  <a href="https://taz33m.github.io/coordproof-openbim-mep/revision-review.html#new">Open the review</a>　·　
  <a href="https://github.com/Taz33m/coordproof-openbim-mep/releases/tag/v1.1.0">Download v1.1.0</a>
</p>

<p align="center">
  <a href="https://github.com/Taz33m/coordproof-openbim-mep/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/Taz33m/coordproof-openbim-mep/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/Taz33m/coordproof-openbim-mep/actions/workflows/codeql.yml"><img alt="CodeQL" src="https://github.com/Taz33m/coordproof-openbim-mep/actions/workflows/codeql.yml/badge.svg"></a>
  <a href="CONTRIBUTING.md"><img alt="Python 3.11–3.12" src="https://img.shields.io/badge/Python-3.11–3.12-226ed2"></a>
  <a href="LICENSE"><img alt="Apache 2.0" src="https://img.shields.io/badge/License-Apache_2.0-444951"></a>
</p>

# CoordProof

Find the MEP conflicts introduced by a model update, even when the total stays the same.
Run the same clash test on two revisions, compare the results by IFC GlobalId,
and send the team a single searchable HTML file. The models stay on your machine.

## Compare two revisions

**Three clashes before. Three after.** Moving the electrical cabinet cleared
the air handler and put it in the way of the pump skid. The total hides the change.

| Mechanical element | Electrical element | Baseline | Current | Review |
| --- | --- | :---: | :---: | --- |
| Pump skid | Service cabinet | — | Clash | [**New** ↗](https://taz33m.github.io/coordproof-openbim-mep/revision-review.html#new) |
| Pump skid | Switchboard | Clash | Clash | [Persistent ↗](https://taz33m.github.io/coordproof-openbim-mep/revision-review.html#persistent) |
| Air handler | Switchboard | Clash | Clash | [Persistent ↗](https://taz33m.github.io/coordproof-openbim-mep/revision-review.html#persistent) |
| Air handler | Service cabinet | Clash | — | [Resolved ↗](https://taz33m.github.io/coordproof-openbim-mep/revision-review.html#resolved) |

[Switch between revisions](https://taz33m.github.io/coordproof-openbim-mep/)
in the illustrated room. In the [actual report](https://taz33m.github.io/coordproof-openbim-mep/revision-review.html),
search for `Utility_Service` under **All** to find both sides of the move.
Expand a pair to inspect its contact points, GlobalIds and source clash IDs.

> **Before sign-off** · Resolved means absent from the current report.
> Check for deleted, reclassified or renumbered elements. A persistent pair
> may have moved. The report relies on stable IDs and consistent model alignment.

## Installable CLI

Use Python 3.11 or 3.12 on macOS or Linux. For a quick look without Python,
[download the example review](https://taz33m.github.io/coordproof-openbim-mep/revision-review.html)
and save it locally.

```sh
git clone https://github.com/Taz33m/coordproof-openbim-mep.git
cd coordproof-openbim-mep
python3.11 -m venv .venv
.venv/bin/python -m pip install .
.venv/bin/coordproof compare examples/revisions/baseline.json \
  examples/revisions/current.json -o review.html
```

Open `review.html` in a browser. Expect **1 new, 2 persistent, 1 resolved**.
Use **Download all pairs as JSON** to keep the complete comparison.

### Use your own IFC models

Run both checks with the same side order, labels, filters, engine and settings.
The two sides need distinct, stable IfcProject GlobalIds and complete selected geometry.
See the [input requirements](examples/revisions/README.md#interpret-the-result).

```sh
. .venv/bin/activate
coordproof clash structural-R1.ifc services-R1.ifc --a-class IfcBeam --b-class IfcFlowSegment -o baseline.json
coordproof clash structural-R2.ifc services-R2.ifc --a-class IfcBeam --b-class IfcFlowSegment -o current.json
coordproof compare baseline.json current.json -o review.html
coordproof compare baseline.json current.json -o changes.json --fail-on-new
```

With `--fail-on-new`, exit **0** means no new pairs. Exit **1** means the
comparison found new pairs and saved the report. Exit **2** indicates an
input, compatibility or output error. Discard old output on exit 2.

## Build and verify a delivery

Generate a reproducible IFC delivery from a supported ProjectSpec v1 file.
The CLI validates the IFC before publishing the package.

```sh
.venv/bin/coordproof build examples/electrical_room/electrical_room.project.json -o build/electrical
.venv/bin/coordproof verify build/electrical --rebuild
```

| File | What to check |
| --- | --- |
| `project.normalized.json` | Canonical source contract |
| `project-summary.json` | Asset, occurrence and connection counts |
| `project.ifc` | Generated IFC4 model |
| `ifc-entity-summary.md` | Entity inventory by IFC class |
| `openbim-semantic-inventory.csv` | Named elements and systems |
| `build-manifest.json` | File sizes and SHA-256 digests for the five payloads |

For offline integrity checks without Python, use the [standalone Rust verifier](verifier/README.md).
For a byte-for-byte rebuild, follow the [release guide](docs/release.md).

## Mechanical-room reference

The synthetic reference project contains **43 IFC products**, **51 distribution
ports** and **22 connected port pairs**. It exercises the complete CAD, drawing
and validation workflow. The installable CLI also supports separate contracts
such as the [electrical room](examples/electrical_room/).

| [FreeCAD assembly](freecad/) | [QCAD drawings](qcad/) | [IFC validation](validation/validation_report.md) |
| --- | --- | --- |
| ![Mechanical room in FreeCAD](screenshots/01_freecad_mechanical_room_overview.png) | ![Coordinated floor plan](screenshots/04_qcad_floor_plan.png) | ![Validation report](screenshots/05_ifc_validation_report.png) |

[Browse the IFC](bim/mechanical_room.ifc) · [Inspect 314 measured envelopes](reports/observed_geometry_matrix.md) · [Reproduce the package](docs/technical-reference.md#reproduction-of-the-reference-package)

## Documentation

| Goal | Start here |
| --- | --- |
| Review the cabinet move | [Revision example](examples/revisions/README.md) · [Rebuild test](tests/test_revision_comparison.py) |
| Check performance and accuracy | [Sixty5 collision benchmark](benchmarks/README.md) · [Large review benchmark](benchmarks/README.md#large-revision-review) |
| Understand the implementation | [Technical reference](docs/technical-reference.md) · [Workflow](docs/workflow.md) · [ProjectSpec](spec/project.schema.json) |
| Evaluate adoption | [Modeling limits](docs/limitations.md) · [Roadmap and field test](docs/roadmap.md) · [Compatibility](docs/release.md) |

The examples demonstrate coordination and interoperability. They do not establish
code compliance, fabrication readiness or engineering approval.

[Contribute](CONTRIBUTING.md) · [Security](SECURITY.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Changes](CHANGELOG.md) · [Apache 2.0](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
