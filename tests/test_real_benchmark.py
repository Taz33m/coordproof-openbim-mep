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
