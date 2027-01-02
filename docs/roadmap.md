# Roadmap

## Delivered through v1.2

| Version | Result |
| --- | --- |
| 0.3 | [314 measured geometry envelopes](../reports/observed_geometry_matrix.md), including the 61-part FreeCAD assembly |
| 0.4 | [Real-model regression cases](../benchmarks/README.md) with fixed inputs, clash pairs, time, memory and solid checks |
| 0.5 | [Offline Rust verifier](../verifier/README.md) for six-file deliveries |
| 0.6 | [Batch verification](../benchmarks/README.md#batch-verification) with ordered results and bounded parallelism |
| 1.0 | [Tested release packages and compatibility policy](release.md) for the portable workflow |
| 1.1 | [Compare clash reports](../examples/revisions/README.md), filter an offline review and flag new pairs in CI |
| 1.2 | [Browser app](../web/README.md) for IFC revisions, BCF exports and envelope review, [`coordproof review`](../README.md#check-a-browser-review-in-ci) for CI and an [agent skill](../skills/ifc-clash-review/SKILL.md) |

## Next field test

The features above were built from public models and our own assumptions.
No coordinator outside the project has completed a trial. New features wait
for the results below. Fixes, tests and compatibility work continue.

**Hypothesis.** An MEP coordinator preparing the weekly issue list loses time
matching last week's clashes to this week's export. The expensive mistake is
missing a new conflict because the total stayed flat. The
[cabinet example](../examples/revisions/README.md) and
[controlled Sixty5 edit](../benchmarks/README.md#controlled-revision-check)
show how that can happen. Neither tells us how often it happens on a job.

**Start with BCF.** Ask three coordinators to
[compare their last two issue exports](https://taz33m.github.io/coordproof-openbim-mep/app/bcf.html).
It needs no models and takes one sitting. Record whether the topic GUIDs
survived between exports, which changes they had missed, and whether they
open it again the following week without a reminder.

Then test the full IFC workflow with teams that want it.

1. Ask a coordinator to walk through the last issue they reopened. Where did
   they spend time, what did they send to the trade, and how did the recipient
   locate the elements? Check whether their existing tool already does this.
2. Use two completed reviews with known outcomes. Keep models local. Record the
   expected new issues, accepted exceptions and reissued IDs before each trial.
   Use the team's normal workflow on one review and CoordProof on the other.
   Have a second reviewer swap workflows to limit familiarity bias.
3. Time the work from receiving the IFCs through a handoff the other trade can
   locate. Include export, alignment, checks and manual triage. Count missed
   new issues, false alarms and mistaken closures. Record incompatible exports,
   including shared project IDs, even when no comparison can run.

Pursue this workflow if it shortens that handoff without increasing misses
or mistaken closures. If IDs change too often, test how to detect unreliable
matches first. If the team already finds changes quickly, observe what
delays assignment or confirmation before building more review features.

## Decide whether envelope review stays

[Envelope review](../web/README.md#building-envelope-review) was built before
anyone asked for it. Ask an enclosure consultant to try it on one real project
and name a decision it changed. Keep it in the main app if they would use it
on the next project. Otherwise move it to a separate page so that the clash
workflow stays simple. Hold further thermal and energy work until then.

## Changes since 0.2

- Rebuild portable IFC evidence from the published normalized contract with
  consistent project-scoped identities across installed and checkout builds.
- Check a delivered bundle with `coordproof verify`, optionally matching an
  independent source contract and reproducing the five artifacts byte for byte.

## Reference package and portable CLI

- Installable `coordproof validate`, `summary`, `build`, and `clash` commands
- Deterministic six-file IFC evidence bundles for supported, semantically valid
  ProjectSpec v1 contracts, with staged publication, formal IFC validation, and
  a SHA-256 manifest
- A substantially different electrical-room contract proving that generic
  validation and evidence generation do not require a second loader
- Portable source validation, IFC inspection, and format-aware artifact checks
- Stable IFC semantic identities
- Versioned ProjectSpec v1 separating reusable asset types, placed occurrences,
  generated artifacts, and system connectivity
- JSON Schema plus semantic validation for IDs, references, parameters, export
  paths, and port-to-system bindings
- Community health, CI, dependency bounds, and provenance
- Guarded OpenCAD feature-tree pilot for one canonical asset
- Versioned parameter-reconciliation contract with 75/75 canonical engineering
  parameters, 78/78 observed top-level producer numeric inputs accounted for,
  three explicit OpenSCAD `$fn` technical exclusions, and 17 declared
  type-to-occurrence relationships
- Bounded CadQuery input consumption plus differential geometry sensitivity for
  all 53 current numeric CadQuery inputs
- 314 passing geometry observations across IFC, FCStd, STEP, STL and selected
  DXF entities, including native and exported FreeCAD assembly checks
- A bounded external two-IFC clash pilot with deterministic JSON, optional BCF
  3.0, collision/intersection/clearance modes, and explicit resource limits
- Corrected IFC box placement so ProjectSpec lower-corner origins agree with
  reports, drawings, FreeCAD, and directly observed IFC bounds
- Versioned installable release assets: wheel, source distribution, mechanical
  and electrical evidence bundles, and a SHA-256 checksum manifest

## Generalize the full pipeline and extend geometry checks

The generic evidence profile now validates and builds supported ProjectSpec v1
files, while the multi-tool `core` and `full` profiles still know the canonical
mechanical-room adapters. The observed matrix closes the first direct-geometry
slice, but envelope parity is intentionally narrower than complete model parity.
Remaining work:

- replace fixed mechanical-room generator/output registries with project-scoped
  adapter discovery and clean output layouts;
- make report, drawing, CadQuery/OpenSCAD, and desktop-tool adapters selectable
  from generic ProjectSpec declarations rather than checkout globals;
- derive all engineering drawing geometry and annotations from declared type or
  occurrence values, then extend DXF observation beyond the seven selected
  floor-plan entities;
- expand the relation matrix until every type-to-occurrence dimension is
  classified;
- add topology- and feature-aware checks where axis-aligned bounds cannot detect
  void, wall-thickness, connectivity, or decomposition regressions;
- move remaining illustrative review-detail ratios and drawing constants into
  documented project-specific adapter settings;
- evolve the external clash pilot with alignment transforms, selector/ruleset
  configuration, intra-model and multi-model sets, snapshots, and workflow
  integration without weakening deterministic or resource-limit contracts;
- design a future ProjectSpec schema version with an extensible IFC-class
  vocabulary, producer kinds, routed geometry, and richer port/system metadata
  exposed by the electrical-room example.

This milestone is complete when a contributor can change a declared parameter,
regenerate the package, and receive either matching evidence everywhere or a
clear validation error identifying the intended override contract.

## Later milestones

- Multi-platform external-tool adapters and containerized portable builds
- AP242/IFC geometry and semantic round-trip inspection
- SBOMs and artifact signatures

## OpenCAD promotion criteria

OpenCAD stays optional until upstream offers a tested real-OCCT headless runtime,
reliable feature-tree reconstruction, a clarified license, stable supported
platforms, and passing upstream tests. CoordProof additionally requires geometry
parity, deterministic rebuilds, and no use of transient topology IDs for IFC
identity or ports.
