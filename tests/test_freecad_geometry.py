"""Prove the new assembly gate detects identity, placement and shape regressions."""

from __future__ import annotations

import math
import zipfile
from dataclasses import replace
from pathlib import Path

import ifcopenshell
import pytest
from freecad_geometry import read_fcstd, read_step
from freecad_projection import project_parts
from generate_observed_geometry_matrix import observe_freecad
from project_spec import load_project_spec

ROOT = Path(__file__).resolve().parents[1]
PROJECT = load_project_spec()
PATHS = {
    key: ROOT / value
    for key, value in PROJECT.asset_types_by_id[PROJECT.spatial.space_type_id].exports.items()
}


def test_every_occurrence_except_space_has_one_primary_solid() -> None:
    parts = project_parts(PROJECT)
    primary = [part for part in parts if part.role == "occurrence"]
    expected = set(PROJECT.occurrences_by_id) - {PROJECT.spatial.space_occurrence_id}
    assert len(primary) == len(expected) == 39
    assert {part.occurrence_id for part in primary} == expected
    assert len(parts) == 61
    rows = observe_freecad(PROJECT)
    assert len(rows) == 4 * len(parts) + 1
    assert {row["status"] for row in rows} == {"PASS"}
    assert {row["format"] for row in rows} == {"fcstd", "fcstd_bim", "step", "ifc_review"}


def test_native_roundtrip_preserves_doorway_bore_and_tray() -> None:
    native = read_fcstd(PATHS["freecad_bim"])
    step = read_step(PATHS["step"])
    assert len(step) == len(native) == 61
    assert native["CableTray_Drop_01"].occurrence_id == "cable_tray_drop_001"
    assert native["CableTray_Overhead_01"].shape.BoundingBox().zmin == pytest.approx(2150)
    assert step["CableTray_Drop_01"].BoundingBox().zmax == pytest.approx(2170)
    assert step["Wall_South_01"].Volume() == pytest.approx((6000 * 3000 - 1000 * 2100) * 200)
    assert step["Sleeve_WallPenetration_01"].Volume() == pytest.approx(
        math.pi * (85**2 - 79**2) * 220
    )
    # Both a point in the opening and one in the surviving lintel are needed.
    assert not step["Wall_South_01"].Solids()[0].isInside((3000, 100, 1200))
    assert step["Wall_South_01"].Solids()[0].isInside((3000, 100, 2800))


def test_project_change_moves_parent_and_details_only() -> None:
    original = PROJECT.occurrences_by_id["cable_tray_overhead_001"]
    moved = replace(original, origin_mm=(*original.origin_mm[:2], 2225))
    project = replace(
        PROJECT,
        occurrences=tuple(moved if item == original else item for item in PROJECT.occurrences),
    )
    before = {part.label: part for part in project_parts(PROJECT)}
    for part in project_parts(project):
        previous = before[part.label]
        if part.occurrence_id == moved.occurrence_id:
            assert part.origin_mm[2] == previous.origin_mm[2] + 75
        else:
            assert part == previous


def test_invalid_opening_cannot_erase_a_wall() -> None:
    door = PROJECT.occurrences_by_id["door_access_001"]
    project = replace(
        PROJECT,
        occurrences=tuple(
            replace(door, dimensions_mm=(6000, 70, 2100)) if item == door else item
            for item in PROJECT.occurrences
        ),
    )
    with pytest.raises(ValueError, match="door_access_001"):
        project_parts(project)


def test_native_asset_swap_fails_even_with_identical_geometry(tmp_path: Path) -> None:
    changed = tmp_path / "swapped.FCStd"
    with zipfile.ZipFile(PATHS["freecad"]) as source, zipfile.ZipFile(changed, "w") as output:
        for name in source.namelist():
            data = source.read(name)
            if name == "Document.xml":
                data = data.replace(b"cable_tray_drop_001", b"cable_tray_overhead_001")
            output.writestr(name, data)
    rows = observe_freecad(PROJECT, staged={**PATHS, "freecad": changed})
    (bad,) = [row for row in rows if row["status"] == "FAIL"]
    assert bad["occurrence_id"] == "cable_tray_drop_001"
    assert bad["max_delta_mm"] == "0"
    assert "native occurrence" in bad["diagnostic"]


def test_review_ifc_checks_bore_even_when_envelope_matches(tmp_path: Path) -> None:
    changed = tmp_path / "wrong-bore.ifc"
    model = ifcopenshell.open(PATHS["freecad_review_ifc"])
    sleeve = next(p for p in model.by_type("IfcElement") if p.Name == "Sleeve_WallPenetration_01")
    body = sleeve.Representation.Representations[0].Items[0]
    assert body.SweptArea.is_a("IfcCircleHollowProfileDef")
    body.SweptArea.WallThickness *= 2
    model.write(str(changed))
    rows = observe_freecad(PROJECT, staged={**PATHS, "freecad_review_ifc": changed})
    (bad,) = [row for row in rows if row["status"] == "FAIL"]
    assert bad["format"] == "ifc_review"
    assert float(bad["max_delta_mm"]) < 1e-6
    assert "volume" in bad["diagnostic"]


@pytest.mark.parametrize(
    "project_names", [[], ["Unrelated"], ["Unrelated", "Project_CoordProof_MechanicalRoom"]]
)
def test_ifc_export_rejects_missing_unrelated_or_multiple_projects(monkeypatch, project_names):
    import runpy
    import sys
    from types import SimpleNamespace

    parts = [SimpleNamespace(TypeId="Part::Feature", Shape=object())]
    projects = [
        SimpleNamespace(IfcType="Project", TypeId="App::DocumentObjectGroup", Label=name)
        for name in project_names
    ]
    document = SimpleNamespace(Objects=projects + parts)
    fake = SimpleNamespace(ActiveDocument=document, getResourceDir=lambda: str(ROOT))
    monkeypatch.delenv("COORDPROOF_FREECAD_BIM_PATH", raising=False)
    monkeypatch.setattr(sys, "path", sys.path.copy())
    monkeypatch.setitem(sys.modules, "FreeCAD", fake)
    monkeypatch.setitem(sys.modules, "exportIFC", SimpleNamespace())
    with pytest.raises(RuntimeError, match="Expected exactly one FreeCAD project"):
        runpy.run_path(str(ROOT / "freecad" / "export_bim_ifc.FCMacro"))


def test_freecad_plan_retains_pipe_systems_for_review_colors():
    from freecad_projection import build_plan

    systems = build_plan(PROJECT)["systems"]
    assert systems["pipe_supply_001"] == ("System_CHWS",)
    assert systems["pipe_return_001"] == ("System_CHWR",)
