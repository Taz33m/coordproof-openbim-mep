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

    for ids, status in rows:
        prior = all(i in elements[0] for i in ids)
        if not prior and status != "new":
            raise ValueError(f"Missing baseline element for {ids}")
        result = (prior and overlap(0, ids), overlap(1, ids))
        expected = {"new": (False, True), "resolved": (True, False), "contact": (False, False)}
        if result != expected[status]:
            raise ValueError(f"Solid check {result} disagrees with {status} for {ids}")


if __name__ == "__main__":
    check(sys.argv[1], sys.argv[2], json.load(sys.stdin))
