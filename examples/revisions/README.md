# Review a changed IFC pair

[Open the interactive report](https://taz33m.github.io/coordproof-openbim-mep/revision-review.html)
or use the [installed CLI](../../README.md#installable-cli) from the checkout root.

```sh
.venv/bin/coordproof compare examples/revisions/baseline.json examples/revisions/current.json -o build/review.html
.venv/bin/coordproof compare examples/revisions/baseline.json examples/revisions/current.json -o build/changes.json
```

Each report contains three collisions. Select **New**, then expand the pair
to see the pump skid, the cabinet and the reported contact points. Search
for `Utility_Service` under **All** to see both changes involving the same cabinet.

The [current review](https://taz33m.github.io/coordproof-openbim-mep/revision-review.html#new)
opens directly on new pairs. Reviews generated from the latest source show
up to 50 pairs at a time. Search covers every page of the selected status
and both revisions. Printing includes every match across pages. **Download all
pairs as JSON** saves the complete comparison even if a filter is active.
The file works offline. With JavaScript disabled,
expand **All comparison data (JSON)** to read the records.

| Pair | Baseline | Current | Status |
| --- | --- | --- | --- |
| Pump skid × utility service | Absent | Present | New |
| Pump skid × switchboard | Present | Present | Persistent |
| Air handling unit × switchboard | Present | Present | Persistent |
| Air handling unit × utility service | Present | Absent | Resolved |

This is a controlled overlay of the bundled examples in a shared coordinate
frame. In the [electrical contract](../electrical_room/electrical_room.project.json)
only the origin of `utility_service_001` changes, from [400, 700, 0] to
[3350, 450, 0] mm. The [regression test](../../tests/test_revision_comparison.py)
builds both IFCs and checks the four pair identities against the two reports.
The electrical design is illustrative.

## Use your own revisions

Run the same test on both federations with the same side order, labels,
class filters, mode, parameters, IfcOpenShell version and alignment.

```sh
coordproof clash structural-R1.ifc services-R1.ifc --a-label Structural --b-label MEP \
  --a-class IfcBeam --b-class IfcFlowSegment --output baseline.json
coordproof clash structural-R2.ifc services-R2.ifc --a-label Structural --b-label MEP \
  --a-class IfcBeam --b-class IfcFlowSegment --output current.json
coordproof compare baseline.json current.json --output review.html
coordproof compare baseline.json current.json --output changes.json --fail-on-new
```

- **Exit 0** means the comparison succeeded and the requested gate passed.
- **Exit 1** means at least one new pair was found with `--fail-on-new`.
  The complete report is still written. Persistent pairs alone do not fail this gate.
- **Exit 2** means invalid input, incompatible scope or a write failure.
  Discard any stale output from earlier jobs.

## Interpret the result

The clash IDs in each source report incorporate both IFC file hashes. They
change when either file changes. Comparison instead matches the ordered
pair of element GlobalIds within the same ordered project IDs and test.
Names, contact points, distances, report ordering and worker counts do not
control identity. A persistent pair may still have moved. Inspect its two
measurements. Collision mode does not measure penetration depth.

The JSON comparison contains the model fingerprints and report SHA-256
digests, settings, counts and a `changes` array. Each row has a stable
`pair_id`, a `status`, and the full `baseline` and `current` records. A
missing record is `null`. Output is ordered by status, then A and B GlobalIds.
Use `pair_id` only within the same project and comparison scope. Retain
the source files separately to verify provenance.

**Resolved means absent from the current report.** A deletion, reclassification
or regenerated identifier can make a pair disappear. Validate persistent
identities and model alignment before concluding a design problem was fixed.
Reused GlobalIds cannot be distinguished from the same element moving.
The comparison reads reports and does not independently inspect IFC geometry.

Inputs must be complete CoordProof schema 1.0 clash JSON files, each up to
32 MiB with at most 100,000 pairs. Each side needs one stable IfcProject
GlobalId and all selected elements must have geometry. A and B must have
distinct project IDs, even if their labels differ. Exports sharing an
IfcProject ID lack an unambiguous side identity in the report. A missing project,
skipped geometry, changed test settings or incompatible engine versions
require regenerating comparable reports. Use a dedicated output path.
The HTML file is self-contained and contains model names, IDs and coordinates.
Share it only with authorized reviewers.
