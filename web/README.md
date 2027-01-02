# Browser workspace

[Compare your files](https://taz33m.github.io/coordproof-openbim-mep/app/) · [Try the sample](https://taz33m.github.io/coordproof-openbim-mep/app/?sample) · [Project overview](../README.md)

## Run it locally

From the repository root, serve the static folder over HTTP and open
[localhost](http://127.0.0.1:8000/app/). The checkout includes the runtime
and sample files. No npm install or internet connection is needed to use it.
The command needs Python 3.11 or later. HTTP/1.1 lets the browser reuse its
connections, because Python's server can drop some when many open at once.

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --protocol HTTP/1.1 --directory docs
```

Use a current desktop browser with JavaScript, WebAssembly and WebGL 2.
If WebGL is unavailable the list and exports still work. For confidential
data use a reviewed local checkout and a trusted browser profile.
The app does not upload or persist models and has no analytics. Choosing
**All JSON** downloads a report to your device.
Opening the hosted page loads code, fonts and images. Only the example button
or sample URL fetches the compressed public example. Exports include filenames,
IDs and relationships. Treat it like the source files.

## Compare BCF revisions

[Open BCF review](https://taz33m.github.io/coordproof-openbim-mep/app/bcf.html) ·
[Try a weekly review](https://taz33m.github.io/coordproof-openbim-mep/app/bcf.html?sample) ·
[Benchmark results](../benchmarks/README.md#bcf-revision-comparison)

1. Export issues for the same project and filters on both dates. Include
   closed topics. Keep the original topic GUIDs when exporting again.
2. Drop the earlier archive on **Baseline** and the later one on **Current**.
   You can also drop both on Baseline. Check the order before comparing.
3. Select **Compare topics**. Check the matching ID count and any warnings.
   Choose **Changed** and filter by status, assignment or comments. Expand
   a topic to read both versions. Search matches both titles, assignees and GUIDs.
4. **Filtered CSV** gives the meeting list across all matching pages, including
   old and new statuses, assignees, priorities, deadlines, labels and comment
   counts. **All JSON** includes both records, descriptions, comment bodies,
   authors and comparison warnings. Protect these downloads like the originals.

| Result | What the two exports establish |
| --- | --- |
| New | Only the current export contains this GUID. |
| Changed | A tracked field differs on the same GUID. |
| Unchanged | All tracked fields agree on the same GUID. |
| Absent | Only the baseline contains this GUID. Check filters and ID changes before acting. |

**Issue status and geometry are separate.** Open, Active, In Progress, New
and Reopened count as open, ignoring case. Marked closed and Marked resolved
use the explicit Closed and Resolved topic statuses. Reopened requires a transition
from either of those to an open status. Still open requires an open status
in both. Custom or missing statuses are compared literally without guessing
a transition. Check the models to verify a physical fix.

The reader supports zipped BCF 2.0, 2.1 and 3.0, including a single wrapping
folder. It also recognizes unversioned legacy markups with comment statuses
and matching topic references, as seen in Schependomlaan. Comment statuses
remain on the comments. A missing project ID, a folder that differs from the
markup GUID, or fewer than half the larger export's topics in common triggers
a warning. Conflicting project IDs, duplicate topic IDs, empty exports and
zero shared GUIDs stop comparison. No automatic matches by title or location.

The comparison checks title, status, type, assignee, priority, due date,
stage, description, labels and comments. Comment identity, text, author,
date and legacy status fields are compared. Dates with a zone match when they
name the same second. Label and comment ordering,
topic timestamps, attachments, cameras and geometry are ignored. This path
runs independently of [BCF 3.0 exchange with IFC models](#share-issues).
It reads UTF-8 XML locally and skips attachment payloads. Per export the
limits are 128 MiB compressed, 20,000 ZIP entries, 2,000 topics, 16 MiB
of selected XML and 1 MiB per XML file.

## Model inputs

| Mode | Baseline | Current |
| --- | --- | --- |
| One model | One IFC | Its revised IFC |
| Disciplines | One IFC per discipline, two to four | At least one revision. Empty slots reuse the corresponding baseline. |

In each row, drop one file per slot or drop two onto **Baseline** in baseline,
current order. Check both filenames before comparing. Use uncompressed IFC
STEP files with a single project and stable GlobalIds. Keep the coordinate
frame and export settings consistent. In clash mode use distinct IfcProject IDs
across disciplines. With three or four disciplines, represented element IDs
must also be unique across models so BCF selections remain unambiguous. The app checks for matching projects and at least one common
represented element per side. If a selected class has no shared IDs, the worker
checks for a shared element in the full exports. This allows a whole class
to appear or disappear. A class empty in both revisions is rejected.
The app cannot detect reused IDs, misalignment or a partial export.

The bundled example uses the [same class filters as the CLI regression](../tests/test_revision_comparison.py).
A is the mechanical model restricted to IfcUnitaryEquipment and IfcElementAssembly.
B is the electrical model restricted to IfcElectricDistributionBoard.
The surrounding objects are visible for context. Custom inputs default to all supported
physical elements. Choosing a class includes its subclasses in both revisions
and excludes everything else before meshing. For example, **Flow segments**
includes pipes, ducts and cable carriers. Pick **Beams** for the other side
to reproduce the [browser benchmark](../benchmarks/README.md#browser-comparison).

## Building envelope review

[Try the facade example](https://taz33m.github.io/coordproof-openbim-mep/app/?envelope&sample)
or [open an empty workspace](https://taz33m.github.io/coordproof-openbim-mep/app/?envelope).
Use **One model** for an integrated export. With **Disciplines**, put the
architectural file on one row and services or structure on other rows. Each
enabled matrix cell checks across those two files in both directions.
One model checks within the file. The envelope selection replaces class filters.

Supply only Baseline files for a **snapshot**. Present means observed in
that export. Add a Current file for revision tracking. Unchanged rows reuse
their baseline. Envelope mode accommodates disciplines with the same
IfcProject ID, as in Digital Hub, provided loaded elements have distinct
GlobalIds across disciplines. Keep each discipline on the same row.
Saved rules remember the review type. Approvals are separate from clash mode.

A changed GlobalId can make the same penetration appear twice. When one
element keeps its identity, its old partner disappears and a new partner
has overlapping bounds with the old one, both records stay **Unverified**.
This check uses the detected pairs before tolerance filtering. It keeps the
original IDs separate. Check the export history before counting new work.
If both partners change IDs, this check cannot link them.

### Inspect a crossing

1. Choose **Through** to see contact edges at both estimated outer planes
   of one panel. Choose **Opening** for member meshes intersecting an
   IfcOpeningElement linked to the host by IfcRelVoidsElement. A filling
   relationship is flagged. A contact with both the cutout and solid
   appears once with both kinds of evidence. Confirm the intended opening,
   dimensions and air or water seal against the construction detail.
2. Choose **Shift** to find persistent pairs whose contact centre changed.
   Toggle Baseline and Current. **Section** focuses on the measured location.
   XYZ is the centre of the bounding box of nonzero triangle intersection
   segments, in project metres. A shape change can shift it too. Pure
   containment may have no centre. Multiple crossings on the same pair
   share one result. A cutout can extend beyond its panel. These checks
   cannot establish that a route or a seal is correct.
3. Choose **Bridge risk** for structural overlaps with solid fabric or
   contacts across both panel faces. Check conductive connections and
   thermal breaks. **Insulation** selects contacts on hosts with insulation
   clues. **Bridge candidate** narrows the list to a single complete member
   mesh contacting both faces of an exterior panel with located insulation.
   Both meshes must pass the closed-edge test and have positive SAT or
   section depth. An opening or a surface estimate alone does not qualify.
   Check the member material, insulation thickness and section in 3D.
   A mesh can include disconnected pieces. Even a crossing through both
   faces may have a thermal break. Confirm the construction detail before
   modeling heat flow.
4. Export filtered pairs to BCF. **All JSON** includes the entire schedule,
   contact evidence, exclusions and ignored pairs as `coordproof-envelope-v1`.
   Keep this separate from browser v2 clash reports used by the CLI gate.
   A snapshot reuses one set of inputs in both geometry slots and marks
   `snapshot: true`. It has no historical baseline.

The member side includes distribution elements, beams, columns, members,
plates, building element parts, footings and piles. Hosts include walls,
curtain walls, slabs, roofs and insulation coverings with mesh geometry.
Standard common property sets supply IsExternal, with occurrence values
taking precedence over type defaults. Explicit interior hosts are excluded.
Missing or conflicting exposure stays unverified. An incomplete export,
including an unrepresented assembly, can make the entire review partial
and disable approvals. Proxies and walls modeled as generic solids can be missed.
A contact is a member/host pair. Ignore ≤ applies to the greatest measured
separation depth of body and linked void overlaps. It does not measure
wall thickness, opening clearance or the distance a component moved.

### Check insulation and transfer geometry

Open **Envelope schedule** even when no contacts are found. Search by
material, ID or name. Select **Needs checking** to see changed material
layers, decreased insulation thickness, changed U-values, missing hosts
and uncertain exposure. Select a record to inspect the assembly in 3D.
Insulation is inferred from the IFC covering type or material names and
categories. Check the original specification, especially for abbreviations,
translated names, missing assignments or ambiguous materials.

Choose **Insulation gaps** to compare adjoining hosts in the same IFC file.
Select a joint to section both panels at its measured centre. Toggle revisions
to review the same pair of IDs. A gap reported on just one side can also
mean the other export lacks usable edges. No closure is inferred.

- A single insulating body can supply both face positions. For layered
  panels, the browser follows the local placement, offset, AXIS2 or AXIS3
  and direction sense of IfcMaterialLayerSetUsage. Both stack ends must
  match the measured panel within 0.5 mm. Missing thickness, separated
  insulation layers, uncertain exposure and incomplete geometry limit coverage.
- The screen compares full rectangular mesh ends in line or against the
  face of a perpendicular panel. It reports separations over 0.5 mm through
  50 mm across at least 100 mm of shared length and 2 mm of shared depth.
  A third insulated host or linked opening whose bounds cross the seam can
  suppress a result. Oblique joints, partial edges, larger separations,
  missing layers and insulation in another file can be missed.
- A joint is a potential linear thermal bridge. A penetration is a separate
  candidate. Neither establishes thermal performance, leakage or design intent.
  Check coverage even if no gaps appear. JSON stores joint measurements in
  `joints`, per-host edge coverage in `continuity` and penetration evidence
  in `detail.points[].bridge`. BCF covers member contacts only.
- **All quantities CSV** lists each scoped host by revision. Area is the
  smaller triangulated area at opposite extremes along the largest triangle's
  normal on a single mesh. The two areas must agree within 10%. Verify the
  estimate on complex, stepped or curved panels. U comes from the IFC
  ThermalTransmittance property with supported SI units. U × area is a
  per-panel estimate in W/K. Blank means unknown. Check overlapping hosts
  and layered models before summing quantities. Each joint appears on both
  neighbouring records. Count unique pairs in JSON for totals.
- **Honeybee context** exports current explicitly exterior meshes with complete
  parts as [HBJSON ShadeMesh objects](https://www.ladybug.tools/honeybee-schema/model.html)
  in project metres, with IFC IDs in user data. Load as surrounding shading
  geometry in Honeybee. Review its alignment and avoid shading the same
  building twice. There are no zones, construction assignments or energy
  simulation results. The export caps combined face and vertex count at one million.

### Recovering coverage

Envelope review follows direct, uniquely owned IfcRelAggregates children
for hosts that have no body of their own. Curtain walls and glazed roofs
use their actual frame and infill meshes, including doors and windows.
The parent ID identifies the contact. Constituent IDs are in the JSON
`assembled` records. Members folded into an assembly are no longer
standalone structural candidates. A roof represented by a single slab
with matching explicit exposure keeps the slab ID. Missing, conflicting
or incomplete children leave coverage partial. A landing with no exposure
of its own can inherit an explicit interior designation from its one
parent stair. See `landings` for both IDs.

If **Models and scope** reports erased STEP bytes, choose a trusted backup
of that exact file. CoordProof checks the length and compares all surviving
bytes locally. It rejects backups with NUL bytes. This comparison cannot
establish the authenticity of replacement bytes. Save any notes and choose
**Review backup** to run a fresh review on the intact file. The original
file stays untouched. The report names the files and counts the replaced
bytes. Without a matching copy, keep the partial result or request a fresh
export. Never assume a missing element was removed deliberately.

### Heat flow and airtightness

Open **Envelope performance** in an envelope review. Save the JSON evidence
from each tab before resetting. These studies leave coordination status,
approvals and model coverage unchanged.

**Heat flow.** Pick a revision and exterior assembly. Review the layer order
from inside to outside, add missing layers and enter conductivity λ in W/mK.
For a single material with no thickness, the initial thickness is the panel
estimate when available. An assembly with no material data starts with a blank
material. Check all dimensions against construction details. The example is
a separate illustrative section. The default temperatures and inside/outside
surface resistances are editable assumptions.

For **2D**, enter a central strip width and conductivity to replace one or all layers,
or use zero width to check the plain section. **Solve heat flow** gives the
steady-state temperature field for a 1 m wide section per metre of continuous
junction. The horizontal axis runs from inside to outside. The two axes
scale separately. The finite-volume grid follows layer and strip boundaries,
with constant conductivities, insulated side edges and surface films. The
solver uses harmonic face conductances and a banded Cholesky solve. See
[implementation](../docs/app/performance.js) and the [linear thermal
bridge method](https://passipedia.org/basics/building_physics_-_basics/thermal_bridges/tbcalculation/basic_principle_for_calculating_thermal_bridges).

- Plane U = 1 / (Rsi + sum of thickness in metres divided by λ + Rse).
- L₂D is the conductance per metre at unit temperature difference. Extra
  ψ = L₂D − U × 1 m. Negative ψ indicates a less conductive strip.
  Heat flow = L₂D × (inside − outside). Positive means heat leaves the room.
- The displayed inside temperatures are cell-face estimates. The JSON
  includes grid widths in metres, temperatures in °C ordered by depth then
  across the strip, material assumptions and relative heat imbalance.
  The solver rejects imbalance above its numerical tolerance. Check mesh
  sensitivity for thin strips or large conductivity contrasts.
- The separate IFC panel sum uses only explicit exterior hosts with both
  supported U and estimated area. It excludes junction corrections and
  leakage. Verify exposed areas and possible overlaps. Missing U or area
  never contributes a fabricated value.

**3D point bridge.** Select **3D** and enter both width and height. The
[solver](../docs/app/volume.js) evaluates a centred rectangular inclusion
through a selected layer or all layers in a 1 × 1 m panel. Move the slider
from the centre towards an edge to view parallel slices. The two symmetry
planes reduce the mesh to a quarter panel. The solver uses graded cells,
harmonic face conductances and conjugate gradients with incomplete Cholesky
preconditioning. Each layer uses at least three cells. The solver caps the
total through-thickness count at 160 and rejects unconverged solutions or
relative heat imbalance of 10⁻⁶ or more.

L₃D is total W/K for the panel. The extra point conductance χ is L₃D
minus plain U times 1 m². Heat flow in W is L₃D times the signed inside
minus outside temperature. The volume JSON contains the quarter grid in
metres, temperatures ordered through thickness, across width, then height
(fastest), and the inside surface in the same lateral order. These studies
assume flat layers and steady temperatures. Model curved pipes, penetrations
with voids, closely spaced fixings and irregular junctions separately.

**EnergyPlus.** Solve a 2D or 3D detail first. Enter a checked net area A
and either length L in metres or point count N. Use zero for the plain
panel. Equivalent U is the plain U plus ψL/A or χN/A. Allow at least
1 m² for each point or metre of strip to respect the assumed spacing.
The equivalent massless material uses R = 1/U minus both film resistances.

- **Test cell epJSON** generates a local [EnergyPlus 26.2](https://github.com/NatLabRockies/EnergyPlus/releases/tag/v26.2.0)
  input without project identifiers. Run the displayed command locally
  with the same tab open. Choose a constant day or supply a local EPW for
  the annual run. Check the engine log, then load the native hourly
  `eplusout.csv`. Each export uses a unique wall name. Changing the study,
  boundary, quantity or area invalidates the run. The importer checks
  timestamps, units and wall conduction against surface temperatures.
  Save the summary with your EPW, input and log.
- The cube has one exposed wall. The remaining faces are adiabatic, with
  a 100 mm reference concrete floor. The room uses ideal sensible loads
  and a constant 10–35 °C setpoint. Both film coefficients are fixed.
  Inside thermal absorptance is 0.00001 to avoid double counting radiation
  already included in Rsi. The annual boundary follows outdoor dry bulb.
  Solar loads, ventilation, leakage and occupancy are excluded. Ideal loads
  and wall conduction can differ because the cell stores heat.
- **Apply to an existing model** loads a trusted 26.2 epJSON. Select one
  outdoor detailed wall and save a separate variant. This transfers only
  the equivalent resistance at the source bridge density. The copy replaces one
  wall construction with a massless resistance. It keeps the model's
  geometry, surface assignments, film settings, schedules and systems.
  Check the selected wall and compare both versions in EnergyPlus. Only
  test-cell CSVs can be imported here. Neither workflow derives zones from IFC.

**Field review.** Select the observed assembly and revision or keep the
report independent. Enter the observer, date, evidence reference, condition
and location. Keep the original photographs or test report. To compare a
logger with a solved IFC panel's plain U, choose **Use solved panel and
plain U**. Changing that study clears the copied reference and its result.
Compare a clear area away from local bridges.

Optional logger CSV uses regular intervals on a fixed clock. Each timestamp
starts an interval. Use inside and outside **air** temperatures and heat
flux in W/m² positive outwards. Keep missing readings empty.

```csv
timestamp,inside_c,outside_c,flux_w_m2
2025-04-12T00:00:00,21,8,5.2
2025-04-12T00:10:00,21,8,5.1
```

Apparent U is summed flux divided by summed air temperature difference
over complete rows. See the [in-situ U-value study](https://assets.publishing.service.gov.uk/government/uploads/system/uploads/attachment_data/file/409428/In-situ_u-values_final_report.pdf#page=51).
CoordProof screens for at least 72 hours in complete days, no gaps, steps
up to an hour, absolute mean difference ≥5 K and positive U. The
final 24 hours must agree with the preceding 24 hours within 5%.
Across three consecutive, non-overlapping thirds of the recording, the
highest U must be within 5% of the lowest.
Failure makes the comparison **Inconclusive**. Otherwise the reference
and user tolerance determine the comparison. Missing references remain
explicit. The field JSON includes the supplied CSV. Keep it private.
These screens cannot validate sensor placement, calibration, weather
exposure, certification or installed airtightness.

**Airtightness.** Use the field report's test reference, tested volume and
corrected flow. Set a project target in ACH50. SI pairs m³ with m³/h.
US pairs ft³ with cubic feet per minute. Enter one pair per line or load
a two-column CSV with optional `pressure_pa,flow` header. Pressure is in
pascals. Keep pressurization and depressurization tests separate. For example,
these illustrative readings give 0.6 ACH50 for 400 m³.

```csv
pressure_pa,flow
50,240
```

A single 50 Pa magnitude gives a direct comparison. For a series, enter
5–100 different pressure magnitudes spanning at least 25 Pa and enclosing
50 Pa. CoordProof fits log(flow) against log(|pressure| / 50). It requires
exponent 0.5–1 and log R² ≥ 0.98 before comparing Q50 divided by volume
(multiply CFM by 60 first). These are application screening rules. Keep
the source report for calibration, uncertainty, test boundary, weather
and correction records. Only a physical test can establish as-built leakage.
See the [field data check](../benchmarks/README.md#building-envelope-review).

## Coordination rules

Choose **+ Discipline** for more files. **Clash matrix** enables checks
between disciplines. Keep every loaded discipline in at least one check.
Each enabled combination can use a fixed limit in mm. Leave it blank to
follow the adjustable **Ignore ≤** value. Limits and work budgets apply
across the whole federation. The default checks every combination.

Set **Ignore ≤** from 0 to 10,000 mm in 0.01 mm increments. The default is
0.1 mm. In setup, choose **Saved rules**, name the current configuration
and save. Selecting a saved name restores the comparison mode, class filters
and threshold, including the matrix. The list holds up to 50 named rules in this browser's local
storage. Delete them from the same dialog. A rule contains no files, issue
data or model IDs. The example always opens with its own scope and 0.1 mm.

In review, changing the threshold reclassifies both revisions immediately
using the measured depths. A pair going from 4 to 8 mm is **New** at 5 mm
and **Persistent** at 2 mm. A change to **Resolved** can mean a remaining
overlap now falls within tolerance. Both measurements remain visible.
Open **Models and scope** to see how many active pairs have a depth
at the current threshold. This includes estimates and counts all active
pairs before search or status filters.

[Depth calculation](../docs/app/depth.js) uses the shared metre frame and
rounds to 0.01 mm before thresholding. It measures separation of colliding
parts. Multi-part elements show the deepest part pair only when every
intersecting part pair can be measured. An inconclusive part puts the
whole element pair into **Verify depth**.

- **mm** shows the minimum separating translation along convex face normals
  and edge cross products for closed convex triangle meshes. Containment
  uses the distance to exit the enclosing solid.
- **≈** indicates a section estimate. For non-convex parts, the worker casts
  rays along each world axis. It projects each triangle once per grid,
  tests sample points inside its footprint, merges translation intervals across
  the sampled sections and takes the shortest axis exit. It uses cell
  midpoints for small axis-aligned grids. Otherwise a 7 × 7 grid gets
  denser only if the first pass is inconclusive. Refinement stops when two
  consecutive positive estimates agree within 0.1 mm or the grid reaches
  127 × 127. This is a convergence check. It does not bound the true error.
  Samples can miss local features or overstate oblique penetration.
  The worker retries inconclusive axis-aligned cuts after merging gaps
  up to 0.01 mm to reduce edge grazing. For a positive grid sample at or
  below 0.2 mm, the worker checks the complete projected surfaces. This
  includes axis-aligned shapes that exceed the 13-cut limit. An exhausted check leaves an
  unknown depth. This fixed refinement range does not bound sampling error
  around other user-selected limits.
- **Surface ≈** estimates the shortest move past the last triangle contact
  in six axis directions. [Surface separation](../docs/app/surface.js)
  searches projected vertices and edge crossings in both triangle trees.
  It can measure a connected or triangulated face set against a solid, two closed parts
  with inconclusive sections, or an IFC solid with tessellation seams.
  [Eligible representations](../docs/app/placement.js) include swept solids,
  faceted and advanced BReps, CSG primitives and boolean results. An open
  sheet has no volume. Moving past the last contact can overstate the move
  needed to clear a gap.
- **Verify depth** keeps the pair visible when a hit has no reliable
  depth, including two open sheets, ambiguous contacts and exhausted
  work limits. A dash means no hit. No clearance is inferred.

## Review groups and approvals

**Group pairs** collects the current matches by host, IFC class and type
(falling back to the name), change status, depths, method and local decision.
A six-metre grid in world coordinates separates distant overlap centres.
The second discipline is the host. Within one model the longer element
is the host. Groups are a review aid. Adjacent contacts can straddle a
cell boundary, and similar contacts may require different decisions.

Open a group to inspect each member in 3D. **Approve group** applies to all
matching members across pages after confirmation. **BCF** exports the open
group or the whole filtered list. **All JSON** always includes all pairs.

**Approve pair** remembers an active current clash on HTTPS or localhost.
Approval is separate from geometric status and BCF issue status. Matching
the same ordered projects and pair IDs restores the decision after reload
or on a later run. Both revisions must match the recorded meshes, placement,
name, type, depth and method, with the same scope and rule matrix. The
approved current pair can become the next baseline if both sides match
that pair. Unverified evidence reopens an approval. Even retessellation can
reopen a pair. A previous approval can match again when the exact inputs
are restored. Use **Revoke approval** or **Models and scope → Clear saved
approvals** to remove records for this project combination.

The browser stores fingerprints, rule and depth metadata and approval times
under this origin, up to 20,000 records per project combination or the local
storage quota. No IFC files, project or element names or raw IDs are saved.
These records are local preferences, not authenticated sign-offs. BCF
decision labels communicate state without granting approval on import.

**Unverified** identifies an unknown depth, an incomplete counterpart or
a missing current ID. A genuinely new element in a readable export can
still create a new clash. A resolved pair requires both current elements.
Damaged inputs, missing representations, excluded elements and empty
geometry parts make the comparison partial and disable approvals. Restore missing geometry before
closing issues or relying on the result.

## Share issues

On HTTPS or localhost, filter the results and choose **BCF**. The button
counts matching pairs across all pages. Narrow the search if there are more
than 500 matches. Load the matching IFCs in a [BCF 3.0](https://github.com/buildingSMART/BCF-XML/tree/v3.0)
viewer and import the downloaded `.bcf` archive. It contains filenames and
issues. Newly created topics include selected, colored components and an
orthographic viewpoint in world metres. CoordProof does not attach your
source models or capture screenshots.

Use **Import BCF** after comparing models. The browser reads BCF 3.0
`.bcf` or `.bcfzip` archives of up to 16 MiB and 500 topics. It matches a
single, unambiguous selection of two IFC GlobalIds per topic, checks project
IDs where supplied and skips unmatched or previously linked pairs. Issues
linked to ignored candidates become visible if you lower the threshold.
Import a fresh copy after a new comparison to pick up external edits.

**Issue details** lets you edit status and assignment and append comments.
Filter by status, name or assignee to narrow the export. Changes live in the
tab until you reset. Export before starting over. A round trip retains the
topic ID, title, description, type, priority, custom labels, creator, status,
assignee and comments, including links to specific viewpoints. CoordProof
updates comparison labels on all topics. It refreshes the depth summary
on topics it generated and keeps external descriptions intact.

For linked topics, the original viewpoint files travel byte for byte with
their camera, clipping and annotations. The in-app viewer still frames the
pair in the local models. **Issue details** shows how many viewpoints and
files will accompany the issue. BCF export includes referenced snapshots,
bitmaps, BIM snippets and documents, including shared documents only once.
URLs remain references. The app never follows them. **All JSON** omits
binary payloads. Keep the original archive for unmatched topics, unlinked
files and vendor-specific fields.

Import and export allow up to 4,000 entries and 16 MiB compressed or
expanded. Each parsed or generated XML file can be up to 1 MiB. The workspace
keeps up to 16 MiB of viewpoints and attachments. Missing linked files,
unsafe paths and conflicting documents stop import before any issues change.

New and persistent issues open on Current. Resolved issues show Baseline
and default to **Review** so a missing ID cannot automatically close a ticket.
Imported issue status is independent of the geometric clash status.
The exported revision follows the clash even if you switched the viewer.
Topic IDs stay stable for a given ordered set of project and element IDs.
Keep discipline order consistent when re-exporting. **All JSON** always
includes every pair.

## How comparison works

1. [The worker](../docs/app/compute.js) reads STEP data on demand in 4 MiB
   windows with web-ifc. [Mesh definitions](../docs/app/placement.js)
   retain local vertices and indices. Each placement has a transform
   in metres relative to a common origin. There is no map conversion or automatic registration.
   Openings, virtual elements and feature geometry are excluded. Elements with
   no representation and empty submeshes are counted under **Models and scope**.
   [One pass over the bytes](../docs/app/step.js) finds references to records
   that the file does not contain. If there are any, or a read window contains
   NUL bytes, the worker checks each element's placement and representation
   before meshing. A file that ends early or lacks unit definitions is
   refused, since the mesher would assume metres. So is a file that uses one
   record number twice. The check tracks up to 20,000 occupied blocks of
   32,768 numbers each, counted separately for records and for references.
   A file that needs more is refused too. **Partial comparison** identifies
   incomplete files. **All JSON** lists excluded elements with the first
   broken STEP reference or the reason. A usable counterpart remains visible. A missing ID
   in the damaged file cannot establish a new or resolved clash. This cannot
   restore lost coordinates or detect every form of IFC corruption.
   When web-ifc returns an empty pipe or duct fitting, the worker can
   [rebuild a round elbow](../docs/app/elbow.js) from a degree-based
   trimmed inner arc and offset circular profile. The mesh has 24 sides,
   capped ends and at most 6° per bend step. An unmeshable element makes a comparison partial. When no usable
   mesh remains for represented elements the comparison stops.
2. [The detector](../docs/app/engine.js) indexes element boxes in a spatial
   tree. A cross-discipline check searches only the opposite discipline.
   It expands placements only for overlapping part bounds and builds
   acceleration trees with private index buffers. Reusing a baseline
   decision requires matching element IDs, vertices, indices, geometry
   kind and placement transforms on both sides.
   It rejects pairs with at most 0.005 mm of bounding overlap on any axis.
   Triangle intersections are tested with bounding volume hierarchies.
   For containment, the detector groups triangles by shared vertex indices.
   It probes one vertex per index-connected component and checks ray parity
   in three directions for points inside the other mesh's bounds. This assumes
   closed solids. Exports that duplicate vertices for different face normals
   can split one solid into several groups and use up the two-million-probe
   budget sooner.
3. Each within-model pair is sorted by GlobalId. Cross-model pairs retain
   discipline order. After thresholding, compare both sets and flag unverified
   evidence before assigning a new, persistent or resolved status. A change in location,
   penetration or name can leave a pair persistent.
4. [The WebGL viewer](../docs/app/viewer.js) shows the selected elements in
   blue and orange. The surroundings use GPU instances for repeated
   meshes and a single batch for unique placements. Switch revisions to see the same IDs,
   including when the collision is absent. Orbit with the pointer or arrow keys. Pinch or use
   the wheel or +/- to zoom. **Section** clips surroundings 0.5 m beyond
   the selected pair’s bounds. **Isolate** hides them. **Fit model** clears both.
5. **All JSON** writes every pair regardless of filters.
   `coordproof-browser-v2` records zero-based model indices, scope and both
   element identities, with null for a missing element. Each pair has
   `depths` in baseline/current order. A null entry means no hit. A null
   `mm` means the depth could not be determined. `changes` holds active
   results, `ignored` holds pairs suppressed in both revisions and
   `toleranceMm` records the applied threshold. `geometryBytes` counts
   reserved positions, indices and transforms. Each model records element,
   placed triangle and recovered fitting counts. A present element
   does not imply a collision. Read the pair status and any `reason`.
   The report contains the `matrix`, zero-based `sides` for three or more
   disciplines and `limit` for a fixed override. A local `decision` can
   be approved or reopened. [CLI review](../README.md#check-a-browser-review-in-ci)
   summarizes either comparison format up to 256 MiB. The CLI clash detector
   uses IfcOpenShell, so counts can differ.

### Review limits

This is a mesh preview. Tessellation, open shells, coplanar contacts, nested
components and very large coordinate extents can yield false positives or
missed clashes. Intentional joints may appear. Thin geometry can be excluded
by the bounds test. Check results against the source before sign-off.
For clearance tests, contact coordinates and automation,
use the [CLI](../README.md#installable-cli).

The app stops at 150 MiB per file, 320 MiB total, 30,000 entities returned
for the selected class per file (including subtypes, before exclusions),
20 million placed triangles per file, 125,000 placed meshes per comparison
and 192 MiB for retained positions, indices and placement matrices.
A separate 32 MiB cache retains transformed candidate buffers per pass.
Larger candidates are processed without caching. Temporary meshes, parsing,
trees and rendering use extra memory.
If a class has no shared IDs, the fallback identity scan applies the same
30,000-entity limit to all IfcElement records per file before scanning.
Per revision it stops above 25 million candidate element visits, one million mesh
candidates, two million component probes, 100 million projected vertices
or 20,000 candidate clashes. Initial sections have four million samples
per revision and refinements have another 500,000. Each part can supply
up to 131,072 intersections per axis per grid. Parts over 2,048
triangles skip solid profiling and can use the surface estimate if the
source representation qualifies. Surface traversal allows 300,000 node
and triangle visits per part pair per axis and 150 million per revision.
An interrupted search discards its partial estimate.
The worker times out after two minutes. Browsers can run out of memory sooner.
Split large projects into aligned zones.
Only open trusted files. These budgets do not sandbox a hostile parser input.

## Development

The [batched loader](https://github.com/xyzbety/IFCFlux/blob/789774a9f745bcf52e7716fe41fe167b680e8abd/src/utils/loader/IfcLoaderParser.ts)
and [section box](https://github.com/xyzbety/IFCFlux/blob/789774a9f745bcf52e7716fe41fe167b680e8abd/src/utils/analysis/slice/sliceBox.ts)
in IFCFlux inspired the progress updates and context clipping. CoordProof
implements both in its own worker and Three.js viewer.

Edit the ES modules under [docs/app](../docs/app/). Use Node.js 24, Python 3
and Google Chrome for tests. From the checkout root, run

```sh
npm ci --prefix web --ignore-scripts
npm run build --prefix web
npm test --prefix web
git diff --exit-code -- docs/app/vendor
```

[The build](vendor.mjs) regenerates only third-party dependencies from the
lockfile. Commit regenerated files when updating packages. Preserve the
[license notices](../THIRD_PARTY_NOTICES.md#browser-app). The tests exercise
triangle rejection, containment, identity matching, actual IFC parsing,
file drops, the sample's equality with the CLI pair sets, offline mode and
export. Set `COORDPROOF_APP_URL` to a deployed app URL ending in `/` to test
that deployment with the synthetic fixtures. Set `COORDPROOF_SITE` to the
`website` folder of an extracted release package to run every browser page
from that copy.
