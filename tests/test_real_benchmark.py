"""Offline contract tests for the opt-in Sixty5 benchmark."""

import hashlib
import io
import json
import urllib.request
from pathlib import Path

import pytest

from benchmarks import sixty5


def test_download_checks_before_publication(tmp_path, monkeypatch):
    target = tmp_path / "str.ifc"
    monkeypatch.setitem(sixty5.MODELS, "str", (4, hashlib.sha256(b"data").hexdigest()))

    def provide(data):
        monkeypatch.setattr(urllib.request, "urlopen", lambda *a, **kw: io.BytesIO(data))

    for data in (b"bad", b"junk", b"extra"):
        provide(data)
        with pytest.raises(ValueError):
            sixty5.download(tmp_path, "str")
        assert not target.exists()
    provide(b"data")
    sixty5.download(tmp_path, "str")
    assert target.read_bytes() == b"data"
    target.write_bytes(b"junk")
    with pytest.raises(ValueError, match="checksum"):
        sixty5.download(tmp_path, "str")
    assert target.read_bytes() == b"junk"


def test_report_rejects_changed_pair_at_same_count(monkeypatch):
    digest = hashlib.sha256(b'[["A","B"]]').hexdigest()
    monkeypatch.setitem(sixty5.CASES, "ventilation", (1, 1, digest))
    report = {
        "configuration": {"mode": "collision", "parameters": {"allow_touching": False}},
        "summary": {
            "geometry_candidate_pair_count": 354,
            "selected_candidate_pair_count": 354,
            "clash_count": 1,
        },
        "inputs": [
            {
                "sha256": sixty5.MODELS[name][1],
                "selected_classes": ["IfcBeam" if name == "str" else "IfcFlowSegment"],
                "selected_element_count": count,
                "geometry_element_count": count,
            }
            for name, count in [("ventilation", 1), ("str", 354)]
        ],
        "clashes": [{"a": {"global_id": "A"}, "b": {"global_id": "B"}}],
    }
    assert sixty5.check_report(report, "ventilation") == digest
    for side in report["inputs"]:
        original = side["selected_classes"]
        side["selected_classes"] = ["IfcElement"]
        with pytest.raises(ValueError, match="Input selection"):
            sixty5.check_report(report, "ventilation")
        side["selected_classes"] = original
    report["clashes"][0]["b"]["global_id"] = "C"
    with pytest.raises(ValueError, match="colliding pairs"):
        sixty5.check_report(report, "ventilation")
    report["inputs"][0]["geometry_element_count"] = 0
    with pytest.raises(ValueError, match="geometry coverage"):
        sixty5.check_report(report, "ventilation")


def test_recorded_measurements_cover_both_worker_counts():
    folder = Path(sixty5.__file__).parent
    records = [json.loads(p.read_text()) for p in folder.glob("sixty5-macos-arm64*.json")]
    assert sorted(r["workers"] for r in records) == [1, 4]
    for record in records:
        assert record["dataset_revision"] == sixty5.REVISION
        assert record["runs"] >= 3
        assert {row["system"] for row in record["results"]} == set(sixty5.CASES)
        for row in record["results"]:
            count, hits, digest = sixty5.CASES[row["system"]]
            assert row["candidate_pairs"] == count * 354
            assert row["pair_sha256"] == digest
            assert row["clashes"] == hits
            assert row["median_seconds"] > 0 and row["peak_mib"] > 0
            if record["workers"] == 1:
                assert row["min_overlap_mm3"] > 0


def test_depth_audit_requires_the_original_pair_and_two_finite_depths(tmp_path, monkeypatch):
    from benchmarks import sixty5_depth

    name = "electrical"
    digest = hashlib.sha256(b'[["A","B"]]').hexdigest()
    monkeypatch.setitem(sixty5_depth.ORIGINAL, name, (1, digest))
    previous = tmp_path / "electrical-before.json"
    current = tmp_path / "electrical-after.json"
    previous.write_text('[["A","B"]]')
    depth = {"mm": 15.75, "method": "surface"}
    row = {"ids": ["A", "B"], "depths": [depth, depth], "status": "persistent"}
    current.write_text(json.dumps([row]))
    assert sixty5_depth.reports(tmp_path, name) == {("A", "B"): depth}
    for rows in (
        [],
        [row, row],
        [dict(row, depths=[depth, None])],
        [dict(row, depths=[dict(depth, mm=None)] * 2)],
        [dict(row, ids=["A", "C"])],
    ):
        current.write_text(json.dumps(rows))
        with pytest.raises(ValueError):
            sixty5_depth.reports(tmp_path, name)
    previous.write_text('[["A","C"]]')
    with pytest.raises(ValueError, match="identities changed"):
        sixty5_depth.reports(tmp_path, name)


def test_depth_reference_finds_edge_contacts_and_rejects_disjoint_coplanar_triangles():
    import numpy as np

    from benchmarks.sixty5_depth import axial, enclosed, intervals

    # A sloping triangle crosses the cube sides away from its vertices.
    sheet = np.array([[[-1, 0.2, -0.5], [2, 0.8, 1], [-1, 0.2, 2]]], dtype=float)
    corners = np.array([[i & 1, (i >> 1) & 1, i >> 2] for i in range(8)], dtype=float)
    faces = []
    for axis in (1, 2, 4):
        for i in (0, axis):
            u, v = sorted({1, 2, 4} - {axis})
            # Orient the two face triangles outwards for the containment test.
            if bool(i) == (axis == 2):
                u, v = v, u
            faces.extend([[i, i + u, i + v], [i + u, i + u + v, i + v]])
    cube = corners[faces]
    assert axial(sheet, cube) == pytest.approx(600)
    assert axial(cube, sheet) == pytest.approx(600)
    assert axial(cube * 0.5 + 0.25, cube) == pytest.approx(750)
    seam = cube.copy()
    seam[0, 0, 0] += 1e-5
    assert not enclosed(np.full(3, 0.5), seam)
    assert not enclosed(np.full(3, 0.5), cube[1:])
    assert enclosed(np.full(3, 0.5), cube[:, ::-1])
    assert not enclosed(np.full(3, 1.5), cube)
    # Contacts in every sweep direction, but none at the original placement.
    separated = np.concatenate(
        [cube + offset for offset in np.vstack([np.eye(3), -np.eye(3)]) * 1.5]
    )
    assert axial(separated, cube) == 0
    # Only the second connected shell is enclosed, with no triangle crossing.
    multi = np.concatenate([cube + 2, cube * 0.5 + 0.25])
    assert axial(multi, cube) == pytest.approx(750)
    assert axial(cube, multi) == pytest.approx(750)
    triangle = np.array([[[0, 0, 0], [1, 0, 0], [0, 1, 0]]], dtype=float)
    assert np.isneginf(intervals(triangle, triangle + [0.6, 0.6, 0], 2)).all()
