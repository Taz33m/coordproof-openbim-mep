# Browser workspace

[Compare your files](https://taz33m.github.io/coordproof-openbim-mep/app/) · [Try the sample](https://taz33m.github.io/coordproof-openbim-mep/app/?sample) · [Project overview](../README.md)

## Run it locally

From the repository root, serve the static folder over HTTP and open
[localhost](http://127.0.0.1:8000/app/). The checkout includes the runtime
and sample files. No npm install or internet connection is needed to use it.

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory docs
```

Use a current desktop browser with JavaScript, WebAssembly and WebGL 2.
If WebGL is unavailable the list and JSON export still work. For confidential
data use a reviewed local checkout and a trusted browser profile.
The app does not upload or persist models and has no analytics. Choosing
**Export all JSON** downloads a report to your device.
Opening the hosted page loads code, fonts and images. Only the example button
or sample URL fetches the three public IFCs. Exported JSON contains names,
IDs and relationships. Treat it like the source files.

## Model inputs

| Mode | Baseline | Current |
| --- | --- | --- |
| One model | One IFC | Its revised IFC |
| Two disciplines | Separate IFCs for A and B | One or both revised files. Each empty slot reuses that side's baseline. |

In each row, drop one file per slot or drop two onto **Baseline** in baseline,
current order. Check both filenames before comparing. Use uncompressed IFC
STEP files with a single project and stable GlobalIds. Keep the coordinate
frame and export settings consistent. Two disciplines requires distinct
IfcProject IDs. The app checks for matching projects and at least one common
element per side. It cannot detect reused IDs, misalignment or a partial export.

The bundled example uses the [same class filters as the CLI regression](../tests/test_revision_comparison.py).
A is the mechanical model restricted to IfcUnitaryEquipment and IfcElementAssembly.
B is the electrical model restricted to IfcElectricDistributionBoard.
The surrounding objects are visible for context. Custom uploads include **all**
supported physical elements, so manually loading those same files also tests
walls, pipes and other equipment. More pairs are expected.

## How comparison works

1. [The worker](../docs/app/compute.js) parses each file with web-ifc, expands
   placed triangles into metres and subtracts a single shared origin before
   storing float buffers. There is no map conversion or automatic registration.
   Openings, virtual elements and feature geometry are excluded. Elements with
   no representation and empty submeshes are counted under **Models and scope**.
   A represented element with no usable triangle mesh stops comparison.
2. [The detector](../docs/app/engine.js) sweeps along the longest world axis
   and rejects pairs with at most 0.1 mm of bounding overlap on any axis.
   Triangle intersections are tested with bounding volume hierarchies.
   For containment, the detector groups triangles by shared vertex indices.
   It probes one vertex per index-connected component and checks ray parity
   in three directions for points inside the other mesh's bounds. This assumes
   closed solids. Exports that duplicate vertices for different face normals
   can split one solid into several groups and use up the two-million-probe
   budget sooner.
3. Each within-model pair is sorted by GlobalId. Cross-model pairs retain
   discipline order. Set differences give new and resolved pairs, while
   membership in both sets gives persistent pairs. A change in location,
   penetration or name can leave a pair persistent.
4. [The WebGL viewer](../docs/app/viewer.js) shows the selected elements in
   blue and orange. Switch revisions to see the same IDs, including when the
   collision is absent. Orbit with the pointer or arrow keys. Pinch or use
   the wheel or +/- to zoom. **Home** fits the model.
5. **Export all JSON** writes every pair regardless of filters.
   `coordproof-browser-v1` records zero-based model indices, scope and both
   element identities, with null for a missing element. A present element
   does not imply a collision. Read the pair status. The CLI accepts its own
   clash reports and uses IfcOpenShell, so counts can differ.

### Review limits

This is a mesh preview. Tessellation, open shells, coplanar contacts, nested
components and very large coordinate extents can yield false positives or
missed clashes. Intentional joints may appear. Thin geometry can be excluded
by the bounds test. Check results against the source before sign-off.
For clearance tests, contact coordinates, class selection and automation,
use the [CLI](../README.md#installable-cli).

The app stops at 50 MiB per file, 120 MiB total, 30,000 IFC elements per file,
50,000 placed meshes and 96 MiB of positions and indices per comparison.
Per revision it stops above 25 million sweep visits, one million mesh
candidates, two million component probes or 20,000 pairs. The worker times
out after two minutes. Browsers can run out of memory sooner. Split large
projects into aligned zones.
Only open trusted files. These budgets do not sandbox a hostile parser input.

## Development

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
that deployment with the synthetic fixtures.
