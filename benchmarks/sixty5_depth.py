"""Audit the formerly unmeasured Sixty5 pairs with IfcOpenShell and continuous SAT."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
from pathlib import Path

import ifcopenshell
import ifcopenshell.geom as geom
import ifcopenshell.util.shape as shape_util
import numpy as np

if __package__:
    from .sixty5 import check_input
else:
    from sixty5 import check_input

# Sorted [discipline GlobalId, structural GlobalId] rows exported from a8ccd88.
ORIGINAL = {
    "ventilation": (1104, "ab6dad292070924b11c82bf17e37bfbb37f90b76d9d0e057f41c07d6262de0cb"),
    "electrical": (983, "f444b69b6b66760715abb95b68495a87565e047683bc3410c014639f5aff7b9a"),
}


def reports(folder, name):
    previous = json.loads((folder / f"{name}-before.json").read_text())
    encoded = json.dumps(sorted(previous), separators=(",", ":")).encode()
    pairs = {tuple(pair) for pair in previous}
    if (len(pairs), hashlib.sha256(encoded).hexdigest()) != ORIGINAL[name]:
        raise ValueError(f"{name} reference pair identities changed")
    current = json.loads((folder / f"{name}-after.json").read_text())
    matched = {}
    for row in current:
        key = tuple(row["ids"])
        if key not in pairs:
            continue
        before, after = row["depths"]
        if (
            key in matched
            or row["status"] != "persistent"
            or not before
            or before != after
            or before["method"] not in {"section", "surface", "sat"}
            or type(before["mm"]) not in (float, int)
            or not math.isfinite(before["mm"])
            or before["mm"] <= 0.1
        ):
            raise ValueError(f"Expected one persistent measured pair in both revisions: {key}")
        matched[key] = before
    if pairs != matched.keys():
        raise ValueError(f"{name} missing {len(pairs - matched.keys())} historical pairs")
    return matched


def rebuild(model, ids, tree, *, reorient=False):
    """Use the Open CASCADE iterator. Keep mapped geometry local until placement."""
    elements = [model.by_guid(guid) for guid in sorted(ids)]
    settings = geom.settings()
    settings.set("mesher-linear-deflection", 0.00005)
    settings.set("reorient-shells", reorient)
    iterator = geom.iterator(settings, model, 4, include=elements, geometry_library="opencascade")
    meshes = {}
    if iterator.initialize():
        while True:
            element = iterator.get()
            tree.add_element(element)
            geometry = element.geometry
            points = shape_util.get_shape_vertices(element, geometry)
            faces = shape_util.get_faces(geometry)
            items = np.frombuffer(geometry.item_ids_buffer, dtype=np.int32)
            meshes[element.guid] = [points[faces[items == item]] for item in np.unique(items)]
            if not iterator.next():
                break
    if meshes.keys() != ids:
        raise ValueError("Incomplete independent mesh coverage")
    return elements, meshes


def projections(a, b):
    """Find the translation bounds on every separating axis for triangle pairs.

    Intersect the allowed translations on both face normals, all crossed
    edge directions and in-plane edge normals for coplanar triangles.
    """
    ea = np.roll(a, -1, axis=1) - a
    eb = np.roll(b, -1, axis=1) - b
    na = np.cross(ea[:, 0], ea[:, 1])[:, None, :]
    nb = np.cross(eb[:, 0], eb[:, 1])[:, None, :]
    crossed = np.cross(ea[:, :, None, :], eb[:, None, :, :]).reshape(-1, 9, 3)
    axes = np.concatenate([na, nb, crossed, np.cross(ea, na), np.cross(eb, nb)], axis=1)
    length = np.linalg.norm(axes, axis=2)
    axes /= np.where(length > 1e-15, length, 1)[:, :, None]
    p = a @ axes.transpose(0, 2, 1)
    q = b @ axes.transpose(0, 2, 1)
    low = p.min(1) - q.max(1) - 1e-10
    high = p.max(1) - q.min(1) + 1e-10
    return axes, low, high


def intervals(a, b, axis):
    """Intersect the allowable translations along one world axis."""
    axes, low, high = projections(a, b)
    rate = axes[:, :, axis]
    fixed = np.abs(rate) < 1e-10
    divisor = np.where(fixed, 1, rate)
    lower = np.where(fixed, -np.inf, np.minimum(low / divisor, high / divisor)).max(axis=1)
    upper = np.where(fixed, np.inf, np.maximum(low / divisor, high / divisor)).min(axis=1)
    possible = (upper >= lower) & ~(fixed & ((low > 0) | (high < 0))).any(axis=1)
    return np.array([-lower[possible].min(initial=np.inf), upper[possible].max(initial=-np.inf)])


def closed_boundary(mesh):
    """Require every oriented edge to cancel, including shared edges."""
    _, indices = np.unique(mesh.reshape(-1, 3), axis=0, return_inverse=True)
    heads = indices.reshape(-1).astype(np.int64)
    tails = np.roll(heads.reshape(-1, 3), 1, axis=1).ravel()
    size = len(heads)
    return np.array_equal(np.sort(heads * size + tails), np.sort(tails * size + heads))


def enclosed(point, mesh):
    """An oriented closed surface subtends a solid angle of ±4π inside."""
    vectors = mesh - point
    radii = np.linalg.norm(vectors, axis=2)
    if np.any(radii < 1e-10):
        return True
    x, y, z = (vectors / radii[:, :, None]).transpose(1, 0, 2)
    angle = 2 * np.arctan2((x * np.cross(y, z)).sum(1), 1 + (x * y + y * z + z * x).sum(1)).sum()
    # A winding number alone can assign an interior to an open sheet.
    return abs(angle) > 2 * math.pi and closed_boundary(mesh)


def any_enclosed(mesh, other, low, high):
    # An IFC item can contain disconnected shells. After testing surface
    # crossings, only vertices within the other part's bounds need a probe.
    points = mesh.reshape(-1, 3)
    within = ((points >= low) & (points <= high)).all(axis=1)
    return any(enclosed(point, other) for point in np.unique(points[within], axis=0))


def touches(a, b, amin, amax, bmin, bmax):
    # The clash tree confirms elements. Require a witness on the individual
    # parts too, so a separate fitting component cannot inflate the result.
    if enclosed(a[0, 0], b) or enclosed(b[0, 0], a):
        return True
    for j, triangle in enumerate(b):
        mask = ((amax >= bmin[j]) & (amin <= bmax[j])).all(axis=1)
        if mask.any():
            batch = a[mask]
            _, low, high = projections(batch, np.broadcast_to(triangle, batch.shape))
            if ((low <= 0) & (high >= 0)).all(axis=1).any():
                return True
    return any_enclosed(a, b, bmin.min(0), bmax.max(0)) or any_enclosed(
        b, a, amin.min(0), amax.max(0)
    )


def axial(a, b):
    """Shortest axial last contact in mm on the independent triangulation."""
    amin, amax = a.min(axis=1), a.max(axis=1)
    bmin, bmax = b.min(axis=1), b.max(axis=1)
    bot, top = amin.min(0), amax.max(0)
    exits = np.stack([bmax.max(0) - bot, top - bmin.min(0)])
    if exits.min() <= 0 or not touches(a, b, amin, amax, bmin, bmax):
        return 0
    best = np.inf
    for k in exits.min(0).argsort():
        u, v = (k + 1) % 3, (k + 2) % 3
        target = np.minimum(best, exits[:, k])
        seen = np.array([-np.inf, -np.inf])
        # Bounds only prune work. Each update comes from triangle SAT.
        candidates = np.flatnonzero(
            (bmax[:, u] >= bot[u])
            & (bmin[:, u] <= top[u])
            & (bmax[:, v] >= bot[v])
            & (bmin[:, v] <= top[v])
        )
        for j in candidates:
            if np.all(seen >= target - 1e-9):
                break
            mask = (
                (amax[:, u] >= bmin[j, u])
                & (amin[:, u] <= bmax[j, u])
                & (amax[:, v] >= bmin[j, v])
                & (amin[:, v] <= bmax[j, v])
            )
            mask &= ((seen[0] < target[0]) & (bmax[j, k] - amin[:, k] > seen[0])) | (
                (seen[1] < target[1]) & (amax[:, k] - bmin[j, k] > seen[1])
            )
            ix = np.flatnonzero(mask)
            if ix.size:
                batch = a[ix]
                seen = np.maximum(seen, intervals(batch, np.broadcast_to(b[j], batch.shape), k))
        best = min(best, seen.min())
    return max(0, best * 1000)


def audit(folder, name, measurements):
    tree = geom.tree()
    models = [ifcopenshell.open(str(folder / f"{file}.ifc")) for file in (name, "str")]
    left, a = rebuild(models[0], {i for i, _ in measurements}, tree)
    right, b = rebuild(models[1], {j for _, j in measurements}, tree, reorient=True)
    hits = tree.clash_intersection_many(left, right, tolerance=0.000005, check_all=False)
    confirmed = {frozenset([hit.a.get_argument(0), hit.b.get_argument(0)]) for hit in hits}
    rows = []
    for (i, j), depth in sorted(measurements.items()):
        if frozenset([i, j]) not in confirmed:
            raise ValueError(f"Independent engine did not confirm {i} / {j}")
        mm = depth["mm"]
        reference = max(axial(part, other) for part in a[i] for other in b[j])
        error = abs(mm - reference)
        if (
            not math.isfinite(reference)
            or error > 0.1
            or any((mm > t) != (reference > t) for t in (0.1, 10))
        ):
            raise ValueError(f"{i} / {j}: browser {mm}, reference {reference} mm")
        rows.append((name, i, j, depth["method"], mm, round(reference, 6), round(error, 6)))
    print(
        f"{name}: {len(rows)} confirmed, max difference {max(row[-1] for row in rows):.6f} mm",
        flush=True,
    )
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("models", type=Path)
    parser.add_argument("reports", type=Path)
    args = parser.parse_args()
    for name in (*ORIGINAL, "str"):
        check_input(args.models / f"{name}.ifc", name)
    rows = []
    for name in ORIGINAL:
        rows.extend(audit(args.models, name, reports(args.reports, name)))
    with (args.reports / "sixty5-depths.csv").open("w", newline="", encoding="utf-8") as output:
        writer = csv.writer(output)
        writer.writerow(
            [
                "Discipline",
                "MEP GlobalId",
                "Structure GlobalId",
                "Browser method",
                "Browser mm",
                "Reference mm",
                "Absolute error mm",
            ]
        )
        writer.writerows(rows)


if __name__ == "__main__":
    main()
