<p align="center"><a href="https://taz33m.github.io/coordproof-openbim-mep/app/"><img src="docs/assets/mark.svg" width="69" height="76" alt=""></a></p>
<h1 align="center">CoordProof</h1>
<p align="center"><strong>Find the IFC clashes a model update introduced, even when the total stays the same.</strong></p>

<p align="center">
  <a href="https://taz33m.github.io/coordproof-openbim-mep/app/"><strong>Open the app ↗</strong></a> ·
  <a href="https://taz33m.github.io/coordproof-openbim-mep/app/bcf.html">Compare BCF exports</a> ·
  <a href="https://taz33m.github.io/coordproof-openbim-mep/app/?sample">Try sample IFCs</a> ·
  <a href="https://taz33m.github.io/coordproof-openbim-mep/film.html">Watch the film</a> ·
  <a href="web/README.md">Browser guide</a> ·
  <a href="https://github.com/Taz33m/coordproof-openbim-mep/releases/latest">Releases</a>
</p>

<p align="center">
  <a href="https://github.com/Taz33m/coordproof-openbim-mep/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/Taz33m/coordproof-openbim-mep/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/Taz33m/coordproof-openbim-mep/actions/workflows/codeql.yml"><img alt="CodeQL" src="https://github.com/Taz33m/coordproof-openbim-mep/actions/workflows/codeql.yml/badge.svg"></a>
  <a href="CONTRIBUTING.md"><img alt="Python 3.11–3.12" src="https://img.shields.io/badge/Python-3.11–3.12-226ed2"></a>
  <a href="LICENSE"><img alt="Apache 2.0" src="https://img.shields.io/badge/License-Apache_2.0-444951"></a>
</p>

[![CoordProof comparing mechanical and electrical revisions. The new clash between the blue pump skid and the orange cabinet is selected in 3D.](docs/assets/workspace.png)](https://taz33m.github.io/coordproof-openbim-mep/app/?sample)

CoordProof is an open-source tool for **IFC clash detection and revision comparison**
in BIM and MEP coordination. Review new, resolved, persistent and unverified pairs
in 3D. **IFC files stay in your browser.** Import and export BCF 3.0 issues,
or run the Python CLI with IfcOpenShell to check clearances and flag new clashes in CI.

**Already have issue reports?** [Compare two BCF exports](https://taz33m.github.io/coordproof-openbim-mep/app/bcf.html)
without IFC files or uploads. Review changes to statuses, owners and comments.
A missing issue stays **Absent** until you check why it disappeared.
[Try the weekly review](https://taz33m.github.io/coordproof-openbim-mep/app/bcf.html?sample) ·
[See the project benchmarks](benchmarks/README.md#bcf-revision-comparison)

[Quick start](#quick-start) · [Self-host](#self-host) · [Offline example](#compare-reports-without-installing) · [Agent skill](#agent-skill) · [CLI](#installable-cli) · [Evidence packages](#build-and-verify-a-delivery) · [Documentation](#documentation) · [Contribute](#contributing)

<details>
<summary>Optional building envelope review</summary>

[Try the facade example](https://taz33m.github.io/coordproof-openbim-mep/app/?envelope&sample).
Select **Shift** to see a duct move 600 mm or **Bridge candidate** to
inspect a steel beam crossing the insulation. In **Envelope schedule**,
choose **Insulation gaps** to see a 20 mm joint open between revisions.
Open **Envelope performance** to simulate a 2D strip or a 3D point bridge,
test a wall in EnergyPlus, or link site observations and logger readings
to a revision. The browser works locally. EnergyPlus runs separately on
your machine.

[Use your IFCs](https://taz33m.github.io/coordproof-openbim-mep/app/?envelope) ·
[Methods and limits](web/README.md#building-envelope-review) ·
[Real project results](benchmarks/README.md#building-envelope-review)

</details>

## Quick start

1. [Open CoordProof](https://taz33m.github.io/coordproof-openbim-mep/app/).
   Choose **One model** for two exports of the same model or **Disciplines**
   to check, for example, structure against services.
2. Drop the earlier exports into **Baseline** and the revised files into
   **Current**. Add up to four disciplines. Leave unchanged current slots
   empty and choose the combinations to check in **Clash matrix**.
3. For large projects, narrow the scope in both revisions. **One model** has
   a single class filter. In **Disciplines**, try **Flow segments** on A
   and **Beams** on B. Choose **Compare in 3D**.
4. Pick a pair and use **Section** to cut away distant geometry. Change
   **Ignore ≤** to see which penetrations exceed your threshold in each
   revision. Use **Saved rules** on the input screen to reuse a scope and
   tolerance on your next project.
5. Use **Group pairs** to inspect repeated details together. Approve a pair
   or the visible group. The browser remembers the decision and reopens it
   if the geometry or rule changes.
6. Choose **Import BCF** to link an existing review by IFC IDs. Assign an
   issue, change its status or comment under **Issue details**. **BCF** exports
   the matching list with the reviewer’s original cameras and linked
   attachments. **All JSON** includes the ignored candidates and exclusions.

If **Partial comparison** appears, open **Models and scope** to see which
geometry could not be checked. Use the excluded GlobalIds in **All JSON** to request a
fresh export before closing issues.

[Browser benchmarks](benchmarks/README.md#browser-comparison) ·
[BCF 3.0 exchange](web/README.md#share-issues)

### What changed?

[Try the cabinet move](https://taz33m.github.io/coordproof-openbim-mep/app/?sample).
Both revisions have **three clashes**. Moving the service cabinet clears the
air handler and creates a new conflict at the pump skid. Set **Ignore ≤** to
**300 mm** to see the new pair drop out while the 350 mm baseline pair
remains resolved. Reset to **0.1 mm** to see all four pairs again.

| Status | Example | What to check |
| --- | --- | --- |
| **New** · 1 | Cabinet × pump skid | Start in Current. Switch to Baseline to see the previous placement. |
| **Resolved** · 1 | Cabinet × air handler | Check whether the move cleared the conflict or brought it within tolerance. |
| **Persistent** · 2 | Switchboard × each unit | Compare both placements. A persistent conflict can move. |
| **Unverified** · 0 | Missing current element or uncertain geometry | Request the missing geometry or check the depth before closing an issue. |

[Inspect the measured contacts](https://taz33m.github.io/coordproof-openbim-mep/revision-review.html#new) · [Reproduce the example](examples/revisions/README.md)

> [!IMPORTANT]
> Use aligned IFC STEP exports with stable project and element GlobalIds.
> The browser accepts up to 150 MiB per file and 320 MiB total. Detailed
> models can hit the 192 MiB geometry limit sooner. Class filters limit both
> detection and visible geometry. **≈** marks a depth estimate. **Verify depth**
> stays visible at any threshold. Intentional connections can appear,
> and thin or incomplete geometry can be missed. [See limits and scope](web/README.md#review-limits).

[See the real-project benchmarks](benchmarks/README.md#browser-comparison).
On Sixty5, the browser returned a depth for every active pair across
ventilation and electrical. An [independent check](benchmarks/README.md#independent-depth-check)
confirmed the 2,087 previously unmeasured overlaps. All agreed at the
0.1 mm and 10 mm thresholds. These results apply to the pinned exports.

[Five successive Salon Studios comparisons](benchmarks/README.md#successive-project-revisions)
also exercise real changes in scope. In one revision, 702 pairs lost a current
element. CoordProof marked all 702 **Unverified** and reported zero resolutions.

## Self-host

Serve the checked-in app on your computer with Python 3.11 or later. No package install, cloud account or API key is needed.

```sh
git clone https://github.com/Taz33m/coordproof-openbim-mep.git
cd coordproof-openbim-mep
python3 -m http.server 8000 --bind 127.0.0.1 --protocol HTTP/1.1 --directory docs
```

Open [127.0.0.1:8000/app/](http://127.0.0.1:8000/app/) in a browser with WebAssembly
and WebGL 2. To skip Git or pin a version, download `coordproof-1.2.1-browser.zip`
from the [release](https://github.com/Taz33m/coordproof-openbim-mep/releases/tag/v1.2.1). For confidential models, use a trusted local checkout.
[Run the browser tests](web/README.md#development).

## Compare reports without installing

From the root of a current checkout on macOS or Linux, use Python 3.11 or 3.12.
This example reads the two bundled clash reports without loading IFC geometry
or installing dependencies.

```sh
work=$(mktemp -d) &&
  PYTHONPATH=src python3 -m coordproof compare examples/revisions/baseline.json \
    examples/revisions/current.json -o "$work/changes.json" &&
  PYTHONPATH=src python3 -m coordproof review "$work/changes.json"
```

The review prints a JSON summary. Both reports contain three clashes, but one is new.

```json
{"approved": 0, "engine": "cli", "new": 1, "partial": false, "persistent": 2, "resolved": 1, "unverified": 0}
```

`coordproof review` needs v1.2.0 or later. See the [source map and tests](AGENTS.md)
or the [plain-text documentation index](https://taz33m.github.io/coordproof-openbim-mep/llms.txt).

## Agent skill

Give Codex or Claude Code two weeks of clash reports and ask what changed.
Install the [published skill](skills/ifc-clash-review/SKILL.md) in your project
with Node.js 22.20 or newer and npm.

```sh
npx skills@1.13.0 add Taz33m/coordproof-openbim-mep --skill ifc-clash-review --rename clash-report-diff
```

Choose your agent and start a fresh session. The package stays published as
`ifc-clash-review`. The local name `clash-report-diff` helps Codex select it
when several BIM skills are installed. [See the blind comparison](benchmarks/agent-skill.md#blind-skill-selection).

**Upgrading a project installation?** Back up local edits. From the project
root, run the command matching your installed name. The update keeps that name.

- Renamed copy — `npx skills@1.13.0 update clash-report-diff`
- Original copy — `npx skills@1.13.0 update ifc-clash-review`

Check that the updated skill includes “Check the local prerequisite” and
contains no setup script. Start a fresh agent session.

Prepare a trusted [local CLI](#installable-cli) yourself before starting
the agent. Activate its environment and verify `coordproof review --help`
works in the agent's shell. The command needs v1.2.0 or later. The skill stops
if the CLI is missing and performs no downloads or installs.

Try this from the checkout with that CLI available.

> Both MEP reports have three clashes. Compare `examples/revisions/baseline.json`
> and `examples/revisions/current.json` locally. Which equipment needs attention
> first? Save the comparison and run the no-new-clashes check.

The new pair is **pump skid × utility service**. The gate returns **1**. JSON review
works offline. Raw IFC checks require IfcOpenShell.
Keep confidential models and reports in an approved environment. An agent
may send context and tool outputs to its model provider.

[See the agent trials and tool comparison](benchmarks/agent-skill.md).

## Installable CLI

Use Python 3.11 or 3.12 on macOS or Linux. Use the CLI for class filters,
clearance checks, contact coordinates, HTML reports and CI. It uses IfcOpenShell
for geometry. The same review command summarizes browser and CLI comparisons.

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

### Check a browser review in CI

Save **All JSON** after comparing. Run this from the installed checkout.

```sh
.venv/bin/coordproof review coordproof-browser.json --fail-on-new
```

The command accepts browser v2 and CLI comparison JSON up to 256 MiB.
It prints the same status counts for either source. With the flag,
incomplete coverage or any unverified pair returns 2. Otherwise, a new
pair returns 1. Exit 0 requires complete coverage and no new or
unverified pairs. Local approvals do not bypass
this gate. Malformed reports return 2. The command reads the supplied
results without rerunning geometry or authenticating their origin.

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

## Contributing

[Report a reproducible bug](https://github.com/Taz33m/coordproof-openbim-mep/issues/new) or
[read the contribution guide](CONTRIBUTING.md). Include a minimal synthetic
model, expected pair IDs and observed results. Keep customer files private.

## License

CoordProof is distributed under [Apache 2.0](LICENSE). Bundled dependencies
retain their [own licenses](THIRD_PARTY_NOTICES.md).

The examples demonstrate coordination and interoperability. They do not establish
code compliance, fabrication readiness or engineering approval.

[Contribute](CONTRIBUTING.md) · [Security](SECURITY.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Changes](CHANGELOG.md) · [Apache 2.0](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
