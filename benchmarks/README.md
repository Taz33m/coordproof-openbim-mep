# Sixty5 IFC collision benchmark

Compare ventilation and electrical flow segments with the same 354 structural
beams from the Sixty5 residential project. Both runs use the strict collision
mode of the public CLI with a shared coordinate frame. Only the element count
limit changes from the defaults, to 8,000 per side.

## Reference measurements

Three fresh processes per case on macOS arm64 with CPython 3.11.12 and
IfcOpenShell 0.8.5. Each cell shows median elapsed seconds and maximum peak
resident memory for the three CLI processes.

| IFC2X3 flow segments | Candidate pairs | Collisions | One worker | Four workers |
| --- | ---: | ---: | ---: | ---: |
| Ventilation, 5,234 | 1,852,836 | 4 | 9.344 s / 1,426 MiB | 6.716 s / 1,699 MiB |
| Electrical, 7,389 | 2,615,706 | 20 | 8.763 s / 1,218 MiB | 5.855 s / 1,445 MiB |

[One worker](sixty5-macos-arm64.json) and [four workers](sixty5-macos-arm64-4workers.json)
returned identical GlobalId pairs. Within each configuration the full JSON
reports matched byte for byte. The report records the worker count, so
its hash varies between configurations. Four workers reduced elapsed time
and increased memory in this sample. Host load and file caching affect
timing. These measurements are examples, not performance guarantees.

For all 24 reported pairs, a separate check loaded world-space boundary
representations and computed a solid intersection using Open CASCADE.
The smallest intersections were 32,170 mm³ for ventilation and 2,212 mm³
for electrical. This confirms overlap in the submitted geometry. The check
uses the same IFC reader and does not establish that every possible clash
has been found or that each overlap requires a design change.

## Reproduce

Use a disposable Linux or macOS environment with enough memory for large IFC
inputs. The first command installs the pinned toolchain, including CadQuery
for the solid check. See [build prerequisites](../SECURITY.md#temporary-pillow-source-pin).
From the checkout root, run the following in a virtual environment.

```sh
python -m pip install -c constraints-release.txt -r requirements.txt
python -m pip install --no-deps -e .
python benchmarks/sixty5.py build/sixty5 --download --solids
python benchmarks/sixty5.py build/sixty5 --workers 4
```

Only `--download` makes network requests. It fetches about 219 MB and checks
every input against a fixed size and SHA-256 before parsing. Keep the three
files under `build/sixty5` for offline runs. The normal test suite never
fetches external models. The benchmark checks the selected population,
candidate count, exact colliding pair set and report reproducibility.
Each CLI process has a 180-second deadline. The optional geometry check is
outside the timing and RSS measurements.

## Model attribution

The [Sixty5 model card](https://huggingface.co/datasets/ifc-bench/ifc-bench/blob/2cf7ed638dda9e2e5ab8ffbf235d66c938ad6bc1/projects/sixty5/model_card.md)
credits Selahattin Doelger and links to [SDK S1, buildingSMART Community](https://github.com/buildingsmart-community/Community-Sample-Test-Files/tree/main/IFC%202.3.0.1%20(IFC%202x3)/SDK%20-%20S1).
IFC-Bench lists the three unmodified models under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
See the [dataset notice](https://huggingface.co/datasets/ifc-bench/ifc-bench/blob/2cf7ed638dda9e2e5ab8ffbf235d66c938ad6bc1/projects/sixty5/license.txt).
The repository stores measurements and fingerprints only.

## Batch verification

On macOS arm64, the release build of the Rust verifier took 100.249 ms to
check 32 directories in separate processes and 9.595 ms in one batch.
These are medians over seven runs, following a warm-up, with 16 copies
of each sample bundle. The benchmark alternates execution order, excludes
copying time and requires identical manifest digests in input order.
The same checks run in both modes. The gain includes amortized process
startup and bounded concurrency. Larger models and slower storage can
change the result substantially.

After building both deliveries and the [Rust verifier](../verifier/README.md),
run the benchmark from the repository root.

```sh
python benchmarks/verify_batch.py build/rust/release/coordproof-verify \
  build/electrical build/mechanical
```

## Controlled revision check

With the models downloaded above and the CLI installed, run
`python benchmarks/sixty5_revision.py build/sixty5`. This test uses the
same pinned Sixty5 ventilation and structural inputs. In temporary storage
it swaps the shape and placement of two flow segments while retaining their
GlobalIds. It checks both versions against the same 354 beams, compares the
reports and checks the exact identities of one new, three persistent and
one resolved pair. Both versions have four collisions. The second version
is a controlled edit of the attributed dataset, not a field-issued revision.

## Successive project revisions

[OpeningDesign’s Salon Studios](https://gitlab.com/openingdesign/salon_studios)
has a public [history of the project IFC](https://gitlab.com/openingdesign/salon_studios/-/commits/main/Models%20and%20CAD/BlenderBIM/Salon_Studios.ifc).
The browser compared six successive saved versions from 16–25 August
2023 in chronological order, without editing any file. They cover a
permit set, work on links and a contractor review. These are architectural
project snapshots. They do not represent five approved MEP deliveries.

| Earlier → later commit | New | Resolved | Persistent | Unverified | Missing current element | Median |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1c4c5919 → 61bd4d6a | 3 | 0 | 666 | 285 | 0 | 1.358 s |
| 61bd4d6a → 242213df | 6 | 4 | 662 | 289 | 3 | 1.842 s |
| 242213df → 3ee9f833 | 86 | 0 | 198 | 757 | 702 | 1.363 s |
| 3ee9f833 → b8945ba3 | 40 | 0 | 282 | 52 | 3 | 0.874 s |
| b8945ba3 → e4db2ddc | 1 | 1 | 318 | 50 | 5 | 0.858 s |

Each comparison is **partial**. The first three files each have 47
represented elements without usable meshes. The last three each have two.
No pair with a missing current element was counted as resolved. The missing
column is a subset of Unverified, which also covers uncertain depths and
incomplete geometry. No approvals were allowed. The results measure
repeatability on real exports. There is no human-labelled ground truth
for which overlaps require action.

An [independent check](revision_solids.py) on the original IFC solids
confirmed the overlap transitions for all 136 new and five resolved pairs.
It tests for common volume above 0.001 mm³ using IfcOpenShell and Open
CASCADE, treating a missing baseline element as absent. The checker tests
for positive browser depths independently of the review tolerance.
Two ignored controls illustrate the difference.
A 0.01 mm furniture contact has positive volume in the first comparison.
A flush door and wall have zero overlap in the fourth comparison.
Tiny differences in coplanar mesh coordinates had produced a spurious
47.63 mm penetration there. This checks the sign of the change, without
validating penetration depths or measuring recall.

Version 1.2.1 lists 1 to 35 fewer active pairs per interval than the
figures first published here. Those parts only touch, and the older depth
estimate was wrong or missing. A separate one-off check covered all 122
pair readings that crossed 0.1 mm. Open CASCADE found a shared volume of
measurable thickness in only one pair, 0.024 mm by twice its volume over
its surface area. The committed solid checker tests for shared volume and
does not measure thickness.
Open CASCADE gave inconsistent results for five window and wall pairs,
because each window contains a zero-volume piece. Random points placed
where their bounds meet found none inside both parts.

Each row uses three fresh offline pages in Chrome 159 on macOS arm64,
all supported classes within one model, and a 0.1 mm threshold. The timing
starts at Compare and ends two frames after canvas creation. Other work
was running on the machine, so treat these times as noisy estimates. The
[runner](../web/successive.mjs) checks input hashes, status counts,
coverage and repeatable pair IDs and depths. Use the browser prerequisites
below. Only the explicit download option fetches models from GitLab.
The repository contains no Salon Studios models.

```sh
cd web
node successive.mjs ../build/salon 3 --download
node successive.mjs ../build/salon 3
# Optional solid checks with Python 3.11, IfcOpenShell 0.8.5 and CadQuery 2.5.2
node successive.mjs ../build/salon 3 --solids
```

## Large revision review

Two synthetic reports have 10,000 clashes each. Their overlap leaves 1,000
new, 9,000 persistent and 1,000 resolved pairs. This isolates comparison
and offline review after the geometry checks. The benchmark checks every
run for deterministic output and the complete JSON against v1.1.0 after
normalizing whitespace and key order.

| Measurement | v1.1.0 | Paged review |
| --- | ---: | ---: |
| CLI to JSON | 344 ms / 164.2 MiB | 149 ms / 70.4 MiB |
| CLI to HTML | 219 ms / 136.5 MiB | 149 ms / 70.5 MiB |
| HTML size | 10,761,324 bytes | 8,607,077 bytes |
| Open local HTML through initial layout | 636 ms | 55 ms |
| Browser elements after opening | 322,060 | 1,370 |
| Find the final pair by ID | 482 ms | 29 ms |

Times are medians of five runs after one warm-up on macOS arm64, CPython
3.11.12 and headless Chrome 159. Memory is maximum peak RSS across the
five fresh CLI processes. Browser runs open fresh offline pages in one
browser. Search includes the delay before filtering, layout and checking
the visible result. File size and parsing still scale with the full report.
The timings exclude IFC loading, geometry generation and human review.

From the repo root with the CLI installed, choose a fresh output directory.
The optional browser check uses Node, a local Chrome and Playwright Core.
It also checks mobile paging, filter history, printing, untrusted names,
large integer coordinates and downloading all records while a filter is active.

```sh
python benchmarks/revision_review.py build/review
npm install --prefix build/browser --ignore-scripts playwright-core@1.66.1
NODE_PATH="$PWD/build/browser/node_modules" node benchmarks/review_browser.cjs build/review
```

To repeat the baseline, run the same scripts in an environment with the
v1.1.0 wheel installed and a separate output directory. The browser check
skips pagination and download checks for the older format.

## Browser comparison

All four comparisons finish with all supported classes selected. The
second table limits both revisions to flow segments against beams. Counts use a 0.1 mm
threshold unless marked otherwise. Unmeasured pairs stay visible at both
thresholds.

**All supported classes**

| Comparison | Input MiB | Median | Mesh MiB | New / resolved / persistent | At 10 mm | Unmeasured |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Sixty5 ventilation | 226.2 | 11.85 s | 33.0 | 1 / 1 / 3,212 | 3,205 | 0 |
| Sixty5 electrical | 106.7 | 12.35 s | 29.0 | 0 / 0 / 10,331 | 9,191 | 0 |
| West Riverside Hospital (partial) | 82.0 | 2.34 s | 30.0 | 0 / 0 / 82 | 72 | 0 |
| Dental Clinic (partial) | 156.9 | 4.82 s | 23.4 | 0 / 0 / 719 | 683 | 0 |

**IfcFlowSegment × IfcBeam**

| Comparison | Input MiB | Median | Mesh MiB | New / resolved / persistent | At 10 mm | Unmeasured |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Sixty5 ventilation | 226.2 | 2.32 s | 14.2 | 1 / 1 / 3 | 3 | 0 |
| Sixty5 electrical | 106.7 | 1.32 s | 13.3 | 0 / 0 / 20 | 18 | 0 |
| West Riverside Hospital | 82.0 | 1.35 s | 21.4 | 0 / 0 / 32 | 26 | 0 |
| Dental Clinic (partial) | 156.9 | 3.84 s | 18.0 | 0 / 0 / 103 | 89 | 0 |

Headless Chrome 159 on an Apple M5 Pro, macOS arm64, using SwiftShader.
Each median covers three fresh pages with the engine ready and network
disabled. Timing starts at Compare and ends two animation frames after
the canvas appears. Mesh MiB counts local positions, indices and 16 doubles
per retained placement. It excludes parsing, temporary world meshes, trees,
JavaScript overhead and GPU memory. The comparison limit remains 192 MiB.

Input size includes both revisions. Ventilation reuses the structural model
and swaps the same two placement and representation references as the CLI
test. The other three cases reuse MEP and supply identical structural files
twice to check stability. None are field-issued revision pairs.

**Sixty5.** Both comparisons previously exceeded the geometry limit.
The scoped results retain the four ventilation baseline pairs and all 20
electrical CLI pairs. Cable tray `2vM2qjVqT7t9C60xauaSSe` × beam
`3BkEVBCnD0AgU7rjkPHeOO` stays in the JSON report under `ignored` at 0 mm.
Both all-class runs retain the scoped pair IDs at 0.1 mm.
The PVC bend `3EyhfCtvL5SRkPYszrQ1is` against wall
`2$GiA0FALCKuqNnxjNZIFj` was outside the historical depth audit. A
section sample returned 0.09 mm. Checking projected surfaces returned
0.19 mm, consistent with 0.18873 mm from separately tessellated IFC
geometry and an axial sweep. This adds one active electrical pair at
0.1 mm. Grouping those 10,331 pairs produces 4,918 review groups,
including singletons. This measures list length, not review time. At 10 mm,
129 formerly unmeasured electrical pairs now fall within tolerance.
The structural file contains 251 wall axis polylines alongside the wall
bodies. The worker skips those reference lines when counting empty parts.
Every represented wall still needs a mesh.

**West Riverside Hospital.** The worker recovered 1,644 pipe fittings and
five duct fittings from 41 round elbow definitions. In a separate check,
each of 3,294 available port positions from IfcOpenShell was within 0.001 mm
of a reconstructed end centre. This checks placement. The curved surface
is tessellated. Preserving the four cardinal points on circular profiles
exposed one more round duct crossing a beam. The section estimate is
1.01 mm. A separate Open CASCADE solid intersection found 6,051 mm³
of overlap. All 82 active pairs have depths. The full comparison remains
partial because one structural stair has no representation of its own.
The scoped comparison excludes stairs. The runner also checks the
four scoped section estimates of 104.16, 492.30, 55.76 and 56.13 mm.

**Dental Clinic.** A 640 KiB block of NUL bytes interrupts the MEP coordinate
records. Polyloop #1641100 references missing points #76504 and #78337.
The worker excluded 5,660 elements across all classes or 814 of 5,952 flow
segments in the scoped test. Both results remain partial. The 32 previously
unmeasured pairs now have surface estimates between 7.53 and 156.07 mm.
One falls below the 10 mm threshold. These estimates use the last contact
along a model axis and can overstate the movement needed to clear a gap.
They cannot restore missing geometry or establish the full clash count.

**Regression checks.** The [runner](../web/benchmark.mjs) verifies baseline
pair digests, the controlled change, stable depths across runs and results
at 10 mm. It also exports and re-imports all 160 scoped BCF topics, all 82
hospital topics and all 719 Dental Clinic topics in five class batches.
For each all-class Sixty5 case it exercises the busiest structural element
within the issue limits, linking 265 ventilation and 484 electrical topics.
Threshold changes and BCF exchange are untimed.

### Independent depth check

The [audit](sixty5_depth.py) pins the GlobalId pairs that lacked a depth in
[a8ccd88](https://github.com/Taz33m/coordproof-openbim-mep/commit/a8ccd88043714d9c029417c6b0dff18b26a1e73d).
It requires every pair to persist with the same positive depth in both
revisions. IfcOpenShell 0.8.5 rebuilds geometry from the original IFC files
with Open CASCADE at 0.05 mm linear deflection and reorients the structural
shells. Its clash tree checks intersection at 0.005 mm tolerance.

For a second depth calculation, the audit sweeps triangles along the three
world axes using the continuous separating axis theorem. It takes the
shortest move past the last contact in six directions for each part pair,
then the largest part result. Only part pairs with a triangle contact or
a vertex inside the other part qualify. Containment requires a closed
boundary with matching opposite edges. No browser vertices enter the
calculation.

| Sixty5 | Intersections confirmed | Largest absolute difference | Same decision at both 0.1 and 10 mm |
| --- | ---: | ---: | ---: |
| Ventilation | 1,104 / 1,104 | 0.006230 mm | 1,104 |
| Electrical | 983 / 983 | 0.024666 mm | 983 |

The browser used surface estimates for 1,994 pairs and section estimates
for 93. The audit fails if a pair disappears, remains unmeasured, differs
by more than 0.1 mm or changes its decision at either threshold. These
results cover the 2,087 historical pairs only. The shortest axial move
can exceed the minimum movement in an arbitrary direction.

To reproduce, use the Python environment [above](#reproduce), install the
[browser prerequisites](#reproduce-in-chrome) and place the seven files
in `build/projects`. Use regular files for the three Sixty5 models. From a
checkout with the historical commit available, run from the repository root

```sh
mkdir -p build/audit build/previous
git archive a8ccd88043714d9c029417c6b0dff18b26a1e73d docs/app docs/assets | tar -xf - -C build/previous
(
  cd web &&
  COORDPROOF_AUDIT=../build/audit COORDPROOF_REFERENCE_DOCS=../build/previous/docs node benchmark.mjs ../build/projects 1 --all &&
  COORDPROOF_AUDIT=../build/audit node benchmark.mjs ../build/projects 1 --all
)
python benchmarks/sixty5_depth.py build/projects/sixty5 build/audit
```

`build/audit/sixty5-depths.csv` lists both IDs, the browser method,
both depths and the absolute difference for each pair.

### Reproduce in Chrome

Use Node 24, Chrome and Python 3. Download the seven files listed in
[the runner](../web/benchmark.mjs) from the [pinned IFC-Bench projects](https://huggingface.co/datasets/ifc-bench/ifc-bench/tree/2cf7ed638dda9e2e5ab8ffbf235d66c938ad6bc1/projects)
under `build/projects/`, preserving the three project subdirectories.
The runner verifies SHA-256 before opening any model. From the repo root run

```sh
npm ci --prefix web --ignore-scripts
cd web
node benchmark.mjs ../build/projects 3
node benchmark.mjs ../build/projects 3 --all
```

Sixty5 attribution appears [above](#model-attribution).
[West Riverside Hospital](https://huggingface.co/datasets/ifc-bench/ifc-bench/blob/2cf7ed638dda9e2e5ab8ffbf235d66c938ad6bc1/projects/west_riverside_hospital/model_card.md)
is by W. Solihin, OpenIFC Model Repository, University of Auckland
([CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)).
[Dental Clinic](https://huggingface.co/datasets/ifc-bench/ifc-bench/blob/2cf7ed638dda9e2e5ab8ffbf235d66c938ad6bc1/projects/dental_clinic/model_card.md)
is from BSI Medical-Dental Test Files, 2020
([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)).

## Building envelope review

[Try the facade example](https://taz33m.github.io/coordproof-openbim-mep/app/?envelope&sample)
or read the [methods and limitations](../web/README.md#building-envelope-review).
Each snapshot combines architecture with services. Counts are unique member
and host pairs at 0.1 mm. The two face and linked opening columns can overlap.

| Snapshot | Recovered assemblies | Exterior hosts | Contacts | Both faces | Linked opening | Median |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Digital Hub | 3 | 107 | 103 | 28 | 10 | 2.849 s |
| Dental Clinic, intact | 31 | 103 | 242 | 29 | 0 | 4.937 s |
| West Riverside Hospital | 202 | 407 | 110 | 12 | 34 | 3.855 s |
| Dental Clinic, damaged control | 31 | 103 | 201 | 25 | 0 | 3.836 s |

The three intact snapshots have **zero unrepresented elements, excluded
elements or empty mesh parts in scope**. All 455 contacts have a depth
estimate. All 455 BCF topics linked again on import. This describes the
selected exports and supported types. Geometry absent from the author's
model, missed contacts and design intent remain unknown.

- The [previous run](https://github.com/Taz33m/coordproof-openbim-mep/blob/979984bd42fd958c0a3f7292e6af4a761563d2b8/benchmarks/README.md#building-envelope-review)
  found 404 contacts. The new assembly handling adds nine hospital contacts
  and one clinic contact even on the damaged file. Parent counts include
  interior curtain walls excluded from the final scope. Twenty-four hospital
  roofs reuse one independently modeled slab each. Three clinic landings
  belong to explicitly interior stairs. Four Digital Hub tee fittings
  now have surface separation estimates of 10.46–39.20 mm against solid walls.
- The original IFC-Bench clinic file remains partial with 5,660 excluded
  elements. We located an intact copy of the same optimized MEP export in
  the TIB archive. The two 125,780,663-byte files match exactly outside the
  655,360-byte NUL block at offset 7,340,032. Reviewing the intact file
  restores 41 further contacts. The browser also exercises this recovery
  starting from the damaged file. No coordinates were inferred or patched.
- [IfcOpenShell 0.8.5](envelope_check.py) checked all 236 aggregate relationships,
  the landing parent properties, and exterior and U-value evidence for 617
  scheduled hosts. Honeybee Core 1.64.99 loaded all 617 exterior mesh IDs.
  IfcOpenShell confirmed mesh intersections for **69 of 69** pairs reaching
  both estimated faces and **82 of 82** service contacts across 25 distinct
  openings. These positive checks establish intersection only. They do not
  validate traversal, depth accuracy, recall, sealing or thermal performance.

### Insulation continuity and thermal bridge screening

| Current snapshot | Insulation clues | Located insulation | At least one usable end | Penetration candidates | Gap candidates |
| --- | ---: | ---: | ---: | ---: | ---: |
| Digital Hub | 20 | 14 | 14 | 0 | 0 |
| Dental Clinic, intact | 80 | 76 | 74 | 29 | 0 |
| West Riverside Hospital | 2 | 0 | 0 | 0 | 0 |

The clinic's 29 service crossings reach both faces of insulated exterior walls.
[IfcOpenShell](envelope_check.py) independently checked the intersections,
projected each member and wall onto the wall's local Y axis and confirmed the
first layer is 42 mm of insulation. Member conductivity and thermal breaks
are unknown. No heat loss was inferred. The two hospital roof stacks lack
directional usage. Zero findings on unsupported geometry convey no assurance.

**Controlled gap test.** No qualifying gaps appeared in the untouched snapshots.
In memory, the [runner](../web/envelope.mjs) moves Digital Hub insulation wall
`3POx7FYsP3ahzOj_4LrJ9X` by 25 mm along negative X. Both expected corner gaps
measure 25 mm wide over 820 mm at X = 6.8625 m and Z = −0.41 m. The two
Y coordinates are 6.775 and 26.825 m. The original file stays unchanged.
The [geometry tests](../web/test/geometry.mjs) also cover rotation, cut ends,
a filling board and an intervening opening. Real defect recall remains unknown.

### Thermal sections and blower-door calculations

We selected one wall from each real export. The [runner](../web/envelope.mjs)
records the IDs, uses IFC layer thicknesses or the panel estimate for a
single layer, and supplies **illustrative** conductivities in W/mK. The three
scenarios use a 40 mm central strip of conductivity 15 through all layers
of a 1 m section, 20 and 0 °C air temperatures, and surface resistances
0.13 and 0.04 m²K/W. They test the numerical method. Actual wall properties,
thermal bridges and field performance require project evidence.

| Section | Assumed λ, inside out | Browser L₂D W/mK | Reference L₂D W/mK | Relative difference | Cold spot difference |
| --- | --- | ---: | ---: | ---: | ---: |
| Digital Hub | 1.7 | 3.11158 | 3.11189 | 0.010% | 0.001 K |
| Dental Clinic | 0.04, 0.18, 0.13, 0.12, 0.25 | 0.62496 | 0.62763 | 0.426% | 0.026 K |
| West Riverside Hospital | 0.8 | 2.72195 | 2.72266 | 0.026% | 0.001 K |

The browser uses cell-centred finite volumes. A separate [SciPy check](section_check.py)
solves the same boundary conditions on a triangular finite-element mesh
with at most 1 mm spacing along each coordinate. These are two implementations
by this project, without external certification. The separate IFC panel
sum has U and area for 90 Digital Hub hosts. Neither clinic nor hospital
supplies the required U-values. No building energy total is inferred.

The IFC inputs include no corresponding blower-door reports. Instead,
[regression tests](../web/test/performance.mjs) reproduce all nine measured
apartment ACH50 values at published precision using the volumes and CFM50
from [Building America, Table 25](https://www1.eere.energy.gov/buildings/publications/pdfs/building_america/ventilation_multifamily_buildings.pdf#page=56).
A controlled five-point series tests the power-law fit. The field comparison
covers the single-reading calculation only.

### 3D point bridges, EnergyPlus and field measurements

The same three IFC panels use the same illustrative conductivities and
films as above. A 40 × 40 mm square through the layers replaces the
continuous strip. The offline browser evaluates the 1 m² panel. A separate
[nodal solver](volume_check.py) uses a finer mesh, linear tetrahedra
averaged over diagonal choices, lumped film areas and PyAMG. Both apply
quarter symmetry. The regression limits are 2% on **extra** point conductance
and 0.05 K on the minimum inside temperature.

| IFC wall | Browser χ W/K | Reference χ W/K | Difference | Inside min °C | Min difference K |
| --- | ---: | ---: | ---: | ---: | ---: |
| Digital Hub | 0.013027 | 0.013065 | 0.29% | 10.828 | 0.008 |
| Dental Clinic | 0.016151 | 0.016442 | 1.77% | 8.067 | 0.037 |
| West Riverside Hospital | 0.017752 | 0.017881 | 0.72% | 9.884 | 0.013 |

We ran [EnergyPlus 26.2.0](https://github.com/NatLabRockies/EnergyPlus/releases/tag/v26.2.0)
on each browser export for one constant 20/0 °C day and an 8,760-hour
Chicago O'Hare TMY3 year. Each test cell used one point bridge and the full estimated
wall area shown below. All six runs
completed with zero warnings and zero severe errors. All six CSVs returned
to the offline browser. The constant-day peak wall conduction agreed with
U × area × 20 K to within 0.01%. The annual values are ideal sensible loads
for the [equivalent test cell](../web/README.md#heat-flow-and-airtightness).
Chicago is a shared weather scenario. The projects have different wall areas.
These are neither energy bills nor predictions for the buildings.

| Source wall | Area m² | Peak wall flow on constant day W | Annual heating kWh | Annual cooling kWh |
| --- | ---: | ---: | ---: | ---: |
| Digital Hub | 37.80 | 2182.27 | 10626.8 | 1047.6 |
| Dental Clinic | 224.89 | 1547.03 | 7547.5 | 738.1 |
| West Riverside Hospital | 25.19 | 1236.64 | 6020.4 | 594.1 |

Separately, we enabled annual weather in EnergyPlus's Chicago Small Office
reference file and mapped each assembly to its south perimeter wall.
The original and three variants finished with zero severe errors. Warnings
increased from 352 to 579, 566 and 563 respectively, including repeated DX
cooling coil warnings. Review the equipment and sizing before interpreting
loads. This checks compatibility only.

None of these IFCs has matching measured heat flux. For the field test we
used Hani Alkhatib's [Irish façade data, version 2](https://data.mendeley.com/datasets/3gms2zvykb/2)
(CC BY 4.0), Greenway Hub north-west window, 12–18 April 2025.
The [converter](field_check.py) preserves all 1,008 ten-minute rows,
selects the ambient columns and treats flux as W/m² positive outwards.
The browser and independent Python sums gave **1.307623 W/m²K** on
1,006 complete records. The result was **Inconclusive**. Two outdoor
temperatures were missing. The final day differed from the preceding day
by 11.74% and the three non-overlapping periods varied by 15.76%. Both
exceeded the 5% stability threshold. No IFC link or site visit was inferred.

### Successive enclosure reviews

We compared [Digital Hub](https://github.com/RWTH-E3D/DigitalHub) architecture
V1 to the first V2, then V2 to the update adding spaces. Each architectural
export has the same IfcProject ID and 107 explicitly exterior hosts.
The two V2 services files stay fixed because the published V1 services have
a different project ID. No identities or geometry were rewritten.

| Architecture | Persistent | New | Resolved | Unverified | Median |
| --- | ---: | ---: | ---: | ---: | ---: |
| V1 → V2 | 92 | 0 | 0 | 22 | 2.850 s |
| V2 → spaces update | 103 | 0 | 0 | 0 | 3.867 s |

V1 has four empty mesh parts and the first comparison remains partial.
Eleven services contacted an IfcSlab in V1 and an IfcRoof with a different
GlobalId in V2. The original comparison counted the 11 roof contacts as new. Both records for
each service now require review. The independent audit confirms the
exterior flags and the same 11 service IDs, plus mesh intersections for
all 30, 28 and 28 both-face candidates respectively. Neither interval
provides a confirmed new or resolved penetration.

The [six Salon Studios revisions](#successive-project-revisions) exercise
incomplete evidence. The contacted walls lack exterior flags. Every pair
in the union of both revisions stayed unverified, including contacts that
disappeared. The first interval also flagged a material change.

| From | To | Current contacts | Unverified across both | Median |
| --- | --- | ---: | ---: | ---: |
| 1c4c5919 | 61bd4d6a | 53 | 53 | 0.848 s |
| 61bd4d6a | 242213df | 53 | 53 | 0.842 s |
| 242213df | 3ee9f833 | 17 | 56 | 0.824 s |
| 3ee9f833 | b8945ba3 | 11 | 14 | 0.348 s |
| b8945ba3 | e4db2ddc | 11 | 11 | 0.343 s |

The [controlled tests](../web/test/envelope.mjs) exercise verified changes,
including a new drain, a 600 mm exhaust shift and a reduction from 120 to
80 mm of modeled insulation. A labeled production revision with known
added and removed penetrations would test recall.

### Reproduce the envelope measurements

Each row uses three fresh pages in Chrome 159 on macOS arm64. Once the
local app loads, the runner takes the page offline before selecting files.
It measures from the review click to two frames after canvas creation at
0.1 mm. All three JSON exports matched byte for byte within each case.

Download the following files from the [pinned IFC-Bench projects](https://huggingface.co/datasets/ifc-bench/ifc-bench/tree/2cf7ed638dda9e2e5ab8ffbf235d66c938ad6bc1/projects)
into matching directories under `build/projects/`. The [runner](../web/envelope.mjs)
checks all input hashes. [Digital Hub](https://github.com/RWTH-E3D/DigitalHub)
is by RWTH Aachen University, E3D (2020, MIT). See [above](#reproduce-in-chrome)
for Dental Clinic and West Riverside Hospital credits.

- `digital_hub/` — `arc.ifc`, `ventilation.ifc`, `plumbing.ifc`
- `dental_clinic/` — `arc.ifc`, `mep.ifc`
- `west_riverside_hospital/` — `arc_ifc4.ifc`, `mech_ifc4.ifc`

In `digital_hub/` also save RWTH's [V1 architecture](https://raw.githubusercontent.com/RWTH-E3D/DigitalHub/36565d529b4dadeca625de2b793d7e16700171e9/Version_1/FM_ARC_DigitalHub_v1.ifc)
as `arc_v1.ifc` and [initial V2 architecture](https://raw.githubusercontent.com/RWTH-E3D/DigitalHub/f8d9f2a39a13ecf5c8542a95e52fe8712746696f/Version_2/DigitalHub_FM-ARC_v2.ifc)
as `arc_v2.ifc`. The existing `arc.ifc` is the V2 update with spaces.

Keep the damaged `dental_clinic/mep.ifc` as downloaded above. Also extract
`NBU_MedicalClinic/NBU_MedicalClinic_Eng-MEP-Optimized.ifc` from the
[TIB DURAARK archive](https://tib.eu/data/duraark/BuildingData/01_IFC/NBU_MedicalClinic_ifc.zip)
to `build/projects/dental_clinic/intact.ifc`. The archive contains the
same public Medical-Dental Clinic test project credited above. The runner
checks both file hashes before opening them.

Use Node 24, Chrome and Python 3.11. The first runner downloads Salon Studios.
The second writes review files locally when COORDPROOF_ENVELOPE is set.
Run the optional Python audit in a fresh virtual environment.

```sh
npm ci --prefix web --ignore-scripts
mkdir -p build/envelope
(cd web && node successive.mjs ../build/salon 1 --download)
(cd web && COORDPROOF_ENVELOPE="$PWD/../build/envelope" node envelope.mjs ../build/projects ../build/salon 3)
python3.11 -m venv build/audit-env
build/audit-env/bin/python -m pip install ifcopenshell==0.8.5 honeybee-core==1.64.99 scipy==1.16.3
build/audit-env/bin/python benchmarks/envelope_check.py build/projects build/envelope --honeybee
build/audit-env/bin/python benchmarks/section_check.py build/envelope
(cd web && node --test test/performance.mjs)
```

For the optional [performance benchmark](../web/performance-bench.mjs),
set EP to the local EnergyPlus installation directory and LOGGER_XLSX to
the extracted workbook above. The converter checks its SHA-256. The
browser benchmark also runs without these options for just the IFC
and point studies. Keep all model and field files out of source control.

```sh
build/audit-env/bin/python -m pip install pyamg==5.4.1 openpyxl
build/audit-env/bin/python benchmarks/field_check.py "$LOGGER_XLSX" build/envelope/logger.csv
"$EP/ConvertInputFormat" -o build/envelope "$EP/ExampleFiles/RefBldgSmallOfficeNew2004_Chicago.idf"
export ENERGYPLUS="$EP/energyplus"
export COORDPROOF_EPW="$EP/WeatherData/USA_IL_Chicago-OHare.Intl.AP.725300_TMY3.epw"
export COORDPROOF_ENVELOPE="$PWD/build/envelope"
export COORDPROOF_OFFICE="$COORDPROOF_ENVELOPE/RefBldgSmallOfficeNew2004_Chicago.epJSON"
export COORDPROOF_LOGGER="$COORDPROOF_ENVELOPE/logger.csv"
(cd web && node envelope.mjs ../build/projects ../build/salon 3)
build/audit-env/bin/python benchmarks/volume_check.py build/envelope
```

## BCF revision comparison

[Open the comparison](https://taz33m.github.io/coordproof-openbim-mep/app/bcf.html) ·
[Matching rules and limits](../web/README.md#compare-bcf-revisions)

Ten within-trade comparisons use the original [Schependomlaan project
records](https://github.com/semantecture/DataSetSchependomlaan/tree/bf8af38030697bfe3b0871600447d628e71172f0/Coordination%20model%20and%20subcontractors%20models/Checks/BCF).
The source filenames give the dates and version order. The archives have
legacy comment statuses, so these changes describe issue records only.
A dash means the app stopped because the two sets had no shared topic GUID.

| 2015 exports (day/month) | New | Changed | Absent | Unchanged | Median |
| --- | ---: | ---: | ---: | ---: | ---: |
| FEK 16/04 → 07/05 | 2 | 1 | 2 | 0 | 33 ms |
| Geelen V1 → V2, 20/03 | 0 | 2 | 3 | 0 | 30 ms |
| Geelen V2 → V3+Dak, 20/03 | — | — | — | — | 33 ms |
| Linden 11/05 → 18/05 | 0 | 1 | 4 | 0 | 32 ms |
| Multicom 26/03 → 31/03 | — | — | — | — | 29 ms |
| Multicom 31/03 → 01/04 | — | — | — | — | 27 ms |
| Multicom 01/04 → 10/04 | 3 | 0 | 1 | 1 | 32 ms |
| Waardo 18/03 → 26/03 | 0 | 2 | 15 | 0 | 36 ms |
| Willemsen 26/05 → 17/06 | — | — | — | — | 34 ms |
| Willemsen 17/06 → 19/06 | 0 | 0 | 7 | 2 | 36 ms |

Six comparable pairs produced 5 new, 6 changed, 32 absent and 3 unchanged
rows in total. All six changed records included comment changes. No absent
topic was counted as closed. Four comparisons could not establish identity.
The archives alone cannot distinguish changed export scope from regenerated
IDs or entirely different issues.

Two external controls exercise the workflow rules.

- [RWTH Aachen's original and updated BCF](https://github.com/Design-Computation-RWTH/federated-issue-management/tree/44ea5c53d71ec545fa9285aca79149462716aef2/sample_data)
  preserved one GUID with different casing, changed the assignee, added a
  comment and changed Open to Closed (25 ms).
- The [BIMcollab example](https://github.com/podestplatz/bcf/tree/fc87a0dd355a434f4a9424be7fbdfd5511095282/bcf-examples)
  and its [two-topic subset](https://github.com/podestplatz/bcf/tree/fc87a0dd355a434f4a9424be7fbdfd5511095282/bcfplugin/rdwr/test_data)
  yielded two unchanged and 20 absent, with no closures (35 ms). These are
  sample exports, not evidence of completed construction work.

Run from `web/` with Node 24, Chrome, Python 3 and the dependencies in the
lockfile. The first run downloads 20 public archives at pinned commits to
the ignored build directory. The runner verifies SHA-256 digests for both
downloaded and cached inputs. Omit `--download` for repeat runs.

```sh
npm ci --ignore-scripts
node topic-benchmark.mjs ../build/bcf 3 --download
```

Each run opens a fresh page and takes it offline before selecting both files.
The timer starts at the compare click and ends after the result or warning
and two animation frames. The runner checks the exported JSON for repeatability.
These are three-run medians on Chrome 159, macOS arm64. The largest timed
input has 22 topics. The timings exclude startup, file selection and download.

A separate compatibility check compared 116 archives with themselves
(641 topic records). These included 23 Schependomlaan files, 71
[buildingSMART examples](https://github.com/buildingSMART/BCF-XML/tree/5834466b2477ac700d7a61990b4e67ec1005cc68/Test%20Cases),
six [TU Wien real-world model exports](https://researchdata.tuwien.at/records/yh1wr-8t679),
ten public tool and research samples and six BCF 3.0 exports generated by
CoordProof from the [Salon Studios IFC history](#successive-project-revisions).
Same-file checks test parsing and stability only. Across five successive
Salon snapshots compared with their predecessors, the largest change had
3 new, 11 unchanged and 42 absent topics. Those exports came from the
local envelope review, without human issue dispositions.
