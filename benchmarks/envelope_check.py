"""Cross-check the public envelope benchmark outputs with IfcOpenShell.

Run after web/envelope.mjs with COORDPROOF_ENVELOPE pointing to an empty
scratch directory. Only the independent check uses an intact-record copy.
"""

import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import ifcopenshell
import ifcopenshell.geom as geom
import ifcopenshell.util.element as element

PROJECTS = {
    "digital_hub": (["arc", "ventilation", "plumbing"], 28),
    "west_riverside_hospital": (["arc_ifc4", "mech_ifc4"], 12),
    "dental_clinic": (["arc", "mep"], 25),
}


def intact_copy(source: Path, folder: Path) -> Path:
    raw = source.read_bytes()
    start, end = raw.index(b"\0"), raw.rindex(b"\0") + 1
    assert end - start == raw.count(b"\0") == 655360
    left = raw.rindex(b"\n", 0, start) + 1
    right = raw.index(b"\n", end) + 1
    assert raw[left:start].startswith(b"#73829=IFCCARTESIANPOINT")
    assert raw[right:].startswith(b"#81428=")
    copy = folder / "retained.ifc"
    copy.write_bytes(raw[:left] + raw[right:])
    return copy


def check_host_data(report, model):
    hosts = {row["id"]: row["current"] for row in report["schedule"] if row.get("current")}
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


def check_contacts(report, models, expected):
    pairs = [row for row in report["changes"] if row["detail"]["points"][1]["through"]]
    assert len(pairs) == expected
    elements = [set() for _ in models]
    for pair in pairs:
        member, host = pair["sides"]
        assert host == 0 and member > 0
        elements[member].add(models[member].by_guid(pair["ids"][0]))
        elements[host].add(models[host].by_guid(pair["ids"][1]))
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
    for pair in pairs:
        assert frozenset(pair["ids"]) in found, pair["ids"]


def check(args, name, files, expected):
    report = json.loads((args.results / (name + ".json")).read_text())
    with TemporaryDirectory() as tmp:
        paths = [args.projects / name / (f + ".ifc") for f in files]
        if name == "dental_clinic":
            paths[1] = intact_copy(paths[1], Path(tmp))
        models = [ifcopenshell.open(path) for path in paths]
        count = check_host_data(report, models[0])
        check_contacts(report, models, expected)
        if args.honeybee:
            from honeybee.model import Model

            context = Model.from_hbjson(str(args.results / (name + ".hbjson")))
            actual = {mesh.user_data["globalId"] for mesh in context.shade_meshes}
            assert actual == {r["id"] for r in report["schedule"] if r["current"]["external"]}
        print(f"{name} — {count} host records, {expected} intersections confirmed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("projects", type=Path)
    parser.add_argument("results", type=Path)
    parser.add_argument("--honeybee", action="store_true")
    args = parser.parse_args()
    for project, (files, expected) in PROJECTS.items():
        check(args, project, files, expected)
