"""Cross-check the public envelope benchmark outputs with IfcOpenShell.

Run after web/envelope.mjs with COORDPROOF_ENVELOPE pointing to an empty
scratch directory. Use the intact and damaged files specified in the benchmark guide.
"""

import argparse
import json
from dataclasses import dataclass
from pathlib import Path

import ifcopenshell
import ifcopenshell.geom as geom
import ifcopenshell.util.element as element
import ifcopenshell.util.placement as placement
import ifcopenshell.util.shape as shape


@dataclass(frozen=True)
class Project:
    files: tuple[str, ...]
    hosts: int
    through: int
    openings: int
    opening_contacts: int


PROJECTS = {
    "digital_hub": Project(("arc", "ventilation", "plumbing"), 107, 28, 1, 10),
    "west_riverside_hospital": Project(("arc_ifc4", "mech_ifc4"), 407, 12, 24, 72),
    "dental_clinic": Project(("arc", "intact"), 103, 29, 0, 0),
}


def check_repair(source, intact):
    raw, copy = source.read_bytes(), intact.read_bytes()
    start, end = raw.index(b"\0"), raw.rindex(b"\0") + 1
    assert end - start == raw.count(b"\0") == 655360
    assert len(raw) == len(copy) and not copy.count(b"\0")
    assert raw[:start] == copy[:start] and raw[end:] == copy[end:]


def check_aggregates(report, model):
    data = report["models"][0]
    hosts = {row["id"]: row["current"] for row in report["schedule"]}
    for row in data["assembled"]:
        parent = model.by_guid(row["id"])
        children = {p for rel in parent.IsDecomposedBy for p in rel.RelatedObjects}
        assert not parent.Representation and children and all(p.Representation for p in children)
        assert {p.GlobalId for p in children} == set(row["children"])
        if row["via"] == "slab":
            assert row["id"] not in hosts and row["children"][0] in hosts
        elif row["id"] in hosts:
            assert hosts[row["id"]]["components"] == row["children"]
        else:
            assert element.get_psets(parent)["Pset_CurtainWallCommon"]["IsExternal"] is False
    for row in data["landings"]:
        landing = model.by_guid(row["id"])
        (rel,) = landing.Decomposes
        assert landing.PredefinedType == "LANDING" and rel.RelatingObject.GlobalId == row["stair"]
        assert element.get_psets(rel.RelatingObject)["Pset_StairCommon"]["IsExternal"] is False


def check_host_data(report, model, expected):
    hosts = {row["id"]: row["current"] for row in report["schedule"] if row.get("current")}
    assert len(hosts) == len(report["schedule"]) == expected, "Host count or duplicate GlobalId"
    for guid, assembly in hosts.items():
        common = {
            k: v
            for name, props in element.get_psets(model.by_guid(guid)).items()
            if name.startswith("Pset_") and name.endswith("Common")
            for k, v in props.items()
        }
        assert common.get("IsExternal") == assembly["external"], guid
        assert common.get("ThermalTransmittance") == assembly["u"], guid
    return len(hosts)


def check_contacts(report, models, expected, rev=1):
    # Count unique member/host and member/opening contacts separately.
    through = set()
    cutouts = set()
    for row in report["changes"]:
        member, host = row["ids"]
        side, host_side = row["sides"]
        assert host_side == 0 and side > 0
        point = row["detail"]["points"][rev]
        if not point:
            continue
        if point["through"]:
            through.add((side, member, host))
        for opening in point.get("openings", []):
            guid = opening["id"]
            (rel,) = models[0].by_guid(guid).VoidsElements
            assert rel.RelatingBuildingElement.GlobalId == host
            cutouts.add((side, member, guid))
    assert len(through) == expected.through
    assert len(cutouts) == expected.opening_contacts
    assert len({guid for _, _, guid in cutouts}) == expected.openings
    elements = [set() for _ in models]
    for side, member, target in through | cutouts:
        elements[side].add(models[side].by_guid(member))
        elements[0].add(models[0].by_guid(target))
    tree = geom.tree()
    settings = geom.settings()
    for model, items in zip(models, elements, strict=True):
        if not items:
            continue
        iterator = geom.iterator(settings, model, 2, include=items)
        assert iterator.initialize()
        while True:
            tree.add_element(iterator.get())
            if not iterator.next():
                break
    hits = tree.clash_intersection_many(
        list(set.union(*elements[1:])), list(elements[0]), tolerance=0.0001, check_all=True
    )
    found = {frozenset((h.a.get_argument(0), h.b.get_argument(0))) for h in hits}
    for _, member, target in through | cutouts:
        assert frozenset((member, target)) in found, (member, target)


def check_clinic_layers(report, models):
    # Both exports use metres. Independently project the IFC shapes into
    # the wall's local Y coordinate system and check the first layer.
    settings = geom.settings()
    settings.set("use-world-coords", True)

    def extent(obj, frame):
        mesh = geom.create_shape(settings, obj)
        distances = (shape.get_vertices(mesh.geometry) - frame[:3, 3]) @ frame[:3, 1]
        return distances.min(), distances.max()

    count = 0
    for row in report["changes"]:
        bridge = row["detail"]["points"][1].get("bridge")
        if not bridge:
            continue
        member, host = row["ids"]
        wall = models[0].by_guid(host)
        usage = element.get_material(wall)
        assert usage.LayerSetDirection == "AXIS2"
        layer = usage.ForLayerSet.MaterialLayers[0]
        assert "Insulation" in layer.Material.Name
        assert abs(layer.LayerThickness * 1000 - bridge["insulationMm"]) < 0.001
        frame = placement.get_local_placement(wall.ObjectPlacement)
        sign = 1 if usage.DirectionSense == "POSITIVE" else -1
        start = usage.OffsetFromReferenceLine
        finish = start + sign * sum(part.LayerThickness for part in usage.ForLayerSet.MaterialLayers)
        low, high = extent(wall, frame)
        assert abs(low - min(start, finish)) < 0.0005 and abs(high - max(start, finish)) < 0.0005
        left, right = extent(models[1].by_guid(member), frame)
        assert left <= low + 0.0005 and right >= high - 0.0005
        count += 1
    assert count == 29
    print(f"Dental Clinic — {count} insulated wall and member extents confirmed")


def check_revisions(args, services):
    directory = args.projects / "digital_hub"
    v1, v2, latest = [
        ifcopenshell.open(directory / (name + ".ifc")) for name in ("arc_v1", "arc_v2", "arc")
    ]
    for name, pair in (("hub_revisions", (v1, v2)), ("hub_spaces", (v2, latest))):
        report = json.loads((args.results / (name + ".json")).read_text())
        assert (
            pair[0].by_type("IfcProject")[0].GlobalId == pair[1].by_type("IfcProject")[0].GlobalId
        )
        for rev, (model, key) in enumerate(zip(pair, ("baseline", "current"), strict=True)):
            hosts = [r for r in report["schedule"] if key in r]
            assert len(hosts) == 107
            for row in hosts:
                obj = model.by_guid(row["id"])
                assert row[key]["external"] and any(
                    p.get("IsExternal") is True
                    for k, p in element.get_psets(obj).items()
                    if k.startswith("Pset_") and k.endswith("Common")
                )
            if model != latest:
                expected = Project((), 107, 30 if model == v1 else 28, 1, 10)
                check_contacts(report, [model, *services], expected, rev)
        if name == "hub_revisions":
            lost, added = [
                {
                    tuple(c["ids"])
                    for c in report["changes"]
                    if c["status"] == "unverified" and c["detail"]["points"][rev]
                }
                for rev in (0, 1)
            ]
            assert len(lost) == len(added) == 11
            assert {m for m, _ in lost} == {m for m, _ in added}
            assert all(v1.by_guid(h).is_a("IfcSlab") for _, h in lost)
            assert all(v2.by_guid(h).is_a("IfcRoof") for _, h in added)
    print("Digital Hub — exterior flags, both-face contacts and 11 slab/roof ID changes confirmed")


def check(args, name, expected):
    report = json.loads((args.results / (name + ".json")).read_text())
    paths = [args.projects / name / (f + ".ifc") for f in expected.files]
    if name == "dental_clinic":
        check_repair(paths[1].with_name("mep.ifc"), paths[1])
    models = [ifcopenshell.open(path) for path in paths]
    assert not report["partial"]
    check_aggregates(report, models[0])
    count = check_host_data(report, models[0], expected.hosts)
    check_contacts(report, models, expected)
    if name == "dental_clinic":
        check_clinic_layers(report, models)
    if name == "digital_hub":
        check_revisions(args, models[1:])
    if args.honeybee:
        from honeybee.model import Model

        context = Model.from_hbjson(str(args.results / (name + ".hbjson")))
        actual = {mesh.user_data["globalId"] for mesh in context.shade_meshes}
        assert actual == {r["id"] for r in report["schedule"] if r["current"]["external"]}
    print(
        f"{name} — {count} hosts, {expected.through} member/host and "
        f"{expected.opening_contacts} member/opening mesh intersections confirmed"
    )


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Run this audit with Python assertions enabled")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("projects", type=Path)
    parser.add_argument("results", type=Path)
    parser.add_argument("--honeybee", action="store_true")
    args = parser.parse_args()
    for project, expected in PROJECTS.items():
        check(args, project, expected)
