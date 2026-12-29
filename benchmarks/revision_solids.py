"""Cross-check Salon Studios changes on the original IFC solids, outside the browser."""

import io
import json
import sys
from functools import cache

import ifcopenshell
import ifcopenshell.geom as geom

import cadquery as cq


def check(before, after, rows):
    settings = geom.settings()
    settings.set("use-world-coords", True)
    settings.set("reorient-shells", True)
    settings.set("iterator-output", ifcopenshell.ifcopenshell_wrapper.SERIALIZED)
    files = [ifcopenshell.open(path) for path in (before, after)]
    elements = [{e.GlobalId: e for e in f.by_type("IfcElement")} for f in files]

    @cache
    def solid(revision, guid):
        shape = geom.create_shape(settings, elements[revision][guid])
        result = cq.Shape.importBrep(io.BytesIO(shape.geometry.brep_data.encode()))
        if not result.Solids() or not result.isValid():
            raise ValueError(f"Invalid solid for {guid}")
        return result

    def overlap(revision, ids):
        a, b = (solid(revision, i) for i in ids)
        common = a.intersect(b)
        if not common.isValid():
            raise ValueError(f"Invalid solid intersection for {ids}")
        return sum(abs(s.Volume()) for s in common.Solids()) * 1e9 > 0.001

    # Check physical overlap independently of the user's tolerance. Even
    # an ignored 0.01 mm contact can have positive intersection volume.
    for ids, depths in rows:
        for rev, depth in zip((0, 1), depths, strict=True):
            if not all(i in elements[rev] for i in ids):
                if rev == 0 and depth is None:
                    continue
                raise ValueError(f"Missing element for {ids} in revision {rev}")
            mm = 0 if depth is None else depth["mm"]
            if mm is None or overlap(rev, ids) != (mm > 0):
                raise ValueError(f"Solid check disagrees with {mm} mm for {ids} in revision {rev}")


if __name__ == "__main__":
    check(sys.argv[1], sys.argv[2], json.load(sys.stdin))
