"""Exercise the installed command's contract using real checks and controlled edits."""

from __future__ import annotations

import base64
import hashlib
import io
import json
import os
from pathlib import Path

import pytest

from coordproof import revisions
from coordproof.cli import main

ROOT = Path(__file__).resolve().parents[1]
EXAMPLE = ROOT / "examples/revisions"
OLD, NEW = EXAMPLE / "baseline.json", EXAMPLE / "current.json"


def invoke(before, after, output, *flags):
    out, err = io.StringIO(), io.StringIO()
    result = main(
        ["compare", str(before), str(after), "-o", str(output), *flags],
        stdout=out,
        stderr=err,
    )
    return result, out.getvalue(), err.getvalue()


def test_rebuild_both_revisions_from_actual_ifcs(tmp_path, monkeypatch):
    monkeypatch.setenv("SOURCE_DATE_EPOCH", "0")
    design = json.loads(
        (ROOT / "examples/electrical_room/electrical_room.project.json").read_bytes()
    )
    for name, origin in [("baseline", [400, 700, 0]), ("current", [3350, 450, 0])]:
        service = next(
            o for o in design["occurrences"] if o["occurrence_id"] == "utility_service_001"
        )
        service["origin_mm"] = list(map(float, origin))
        contract = tmp_path / "service.json"
        contract.write_text(json.dumps(design))
        build = tmp_path / name
        assert main(["build", str(contract), "-o", str(build)]) == 0
        report = tmp_path / f"{name}.json"
        assert (
            main(
                [
                    "clash",
                    str(ROOT / "bim/mechanical_room.ifc"),
                    str(build / "project.ifc"),
                    "--a-label",
                    "Mechanical",
                    "--b-label",
                    "Electrical",
                    "--a-class",
                    "IfcUnitaryEquipment",
                    "--a-class",
                    "IfcElementAssembly",
                    "--b-class",
                    "IfcElectricDistributionBoard",
                    "-o",
                    str(report),
                ]
            )
            == 0
        )

        def pairs(path):
            return {
                (c["a"]["global_id"], c["b"]["global_id"])
                for c in json.loads(path.read_bytes())["clashes"]
            }

        assert pairs(report) == pairs(EXAMPLE / report.name)
    actual = revisions.compare(tmp_path / "baseline.json", tmp_path / "current.json")
    assert actual["summary"] == {
        "baseline_count": 3,
        "current_count": 3,
        "new": 1,
        "persistent": 2,
        "resolved": 1,
    }
    changed = [c for c in actual["changes"] if c["status"] != "persistent"]
    assert changed[0]["current"]["a"]["name"] == "Equipment_PumpSkid_01"
    assert changed[1]["baseline"]["a"]["name"] == "Equipment_AHU_01"


def test_equal_totals_are_not_a_clear_gate(tmp_path):
    dest = tmp_path / "changes.json"
    status, out, err = invoke(OLD, NEW, dest, "--fail-on-new")
    assert status == 1 and "1 new, 2 persistent, 1 resolved" in out and not err
    data = json.loads(dest.read_bytes())
    assert data["baseline"]["report_sha256"] == hashlib.sha256(OLD.read_bytes()).hexdigest()
    rows = data["changes"]
    assert [r["status"] for r in rows] == ["new", "persistent", "persistent", "resolved"]
    assert rows[0]["baseline"] is None and rows[-1]["current"] is None
    for row in rows[1:3]:
        assert row["baseline"]["clash_id"] != row["current"]["clash_id"]
    assert len({r["pair_id"] for r in rows}) == 4
    assert invoke(OLD, NEW, dest)[0] == 0
    assert json.loads(dest.read_bytes()) == data
    assert str(tmp_path) not in dest.read_text()
    reverse = revisions.compare(NEW, OLD)
    invert = {"new": "resolved", "resolved": "new", "persistent": "persistent"}
    assert {r["pair_id"]: r["status"] for r in reverse["changes"]} == {
        r["pair_id"]: invert[r["status"]] for r in rows
    }


def test_unchanged_pairs_keep_identity_when_order_positions_and_names_vary(tmp_path):
    current = json.loads(NEW.read_bytes())
    current["inputs"][0]["selected_classes"].reverse()
    current["limits"]["workers"] = 4
    current["clashes"].reverse()
    for row in current["clashes"]:
        row["a"]["name"] = "Renamed"
        row["point_a_mm"][1] += 10
    variant = tmp_path / "variant.json"
    variant.write_text(json.dumps(current))
    original = revisions.compare(OLD, NEW)
    updated = revisions.compare(OLD, variant)
    assert [(r["status"], r["pair_id"]) for r in updated["changes"]] == [
        (r["status"], r["pair_id"]) for r in original["changes"]
    ]
    assert invoke(NEW, variant, tmp_path / "changes.json", "--fail-on-new")[0] == 0


def test_clear_reports_and_one_sided_changes(tmp_path):
    empty = json.loads(NEW.read_bytes())
    empty["summary"].update(status="clear", clash_count=0, native_result_count=0)
    empty["clashes"] = []
    clean = tmp_path / "clear.json"
    clean.write_text(json.dumps(empty))
    assert revisions.compare(OLD, clean)["summary"]["resolved"] == 3
    assert revisions.compare(clean, OLD)["summary"]["new"] == 3
    assert revisions.compare(clean, clean)["changes"] == []
    with pytest.raises(ValueError, match="identical model"):
        revisions.compare(NEW, clean)


def test_clear_report_can_include_geometry_without_triangles(tmp_path):
    data = json.loads(NEW.read_bytes())
    data["clashes"] = []
    data["summary"].update(status="clear", clash_count=0, native_result_count=0)
    data["inputs"][1]["triangle_count"] = 0
    path = tmp_path / "lines.json"
    path.write_text(json.dumps(data))
    assert revisions.compare(path, path)["changes"] == []
    data["inputs"][1]["triangle_count"] = -1
    path.write_text(json.dumps(data))
    with pytest.raises(ValueError, match="triangle_count"):
        revisions.compare(path, path)


def test_reject_ambiguous_side_identity_even_with_different_labels(tmp_path):
    reports = []
    for name in ("baseline", "current"):
        data = json.loads((EXAMPLE / f"{name}.json").read_bytes())
        data["inputs"][1]["project_global_ids"] = data["inputs"][0]["project_global_ids"]
        path = tmp_path / f"{name}.json"
        path.write_text(json.dumps(data))
        reports.append(path)
    with pytest.raises(ValueError, match="distinct IfcProject"):
        revisions.compare(*reports)


@pytest.mark.parametrize(
    "edit,reason",
    [
        (lambda d: d.update(schema_version="2.0"), "unsupported"),
        (lambda d: d["inputs"].reverse(), "clash_id"),
        (lambda d: d["inputs"][0].update(label="Structural"), "label"),
        (lambda d: d["inputs"][0].update(project_global_ids=[]), "IfcProject"),
        (lambda d: d["inputs"][1].update(project_global_ids=["0" * 22]), "project_global_ids"),
        (lambda d: d["inputs"][1].update(ifc_schema="IFC2X3"), "ifc_schema"),
        (lambda d: d["inputs"][0].update(selected_classes=["IfcWall"]), "classes"),
        (lambda d: d["inputs"][1].update(skipped_without_geometry_count=1), "geometry"),
        (lambda d: d["inputs"][0].update(sha256="c" * 64), "clash_id"),
        (lambda d: d["configuration"]["parameters"].update(allow_touching=True), "configuration"),
        (lambda d: d["generator"].update(ifcopenshell_version="0.9.0"), "generator"),
        (lambda d: d["summary"].update(clash_count=True), "summary"),
        (lambda d: d["summary"].update(native_result_count=0), "summary"),
        (lambda d: d["clashes"].__setitem__(1, d["clashes"][0]), "duplicate"),
        (lambda d: d["clashes"][0].update(point_a_mm=[0, 1, float("inf")]), "point"),
        (lambda d: d["clashes"][0].update(distance_mm=float("nan")), "measurement"),
        (lambda d: d["clashes"][0]["a"].update(global_id="../"), "GlobalId"),
        (lambda d: d["clashes"][0].update(clash_id="clash-0"), "clash_id"),
        (lambda d: d.update(clashes=[{}] * 3), "clash"),
    ],
)
def test_reject_invalid_or_incompatible_without_replacing_prior_result(tmp_path, edit, reason):
    data = json.loads(NEW.read_bytes())
    edit(data)
    current = tmp_path / "bad.json"
    current.write_text(json.dumps(data))
    dest = tmp_path / "prior.json"
    dest.write_bytes(b"existing")
    status, out, err = invoke(OLD, current, dest, "--fail-on-new")
    assert status == 2 and not out and reason in err
    assert dest.read_bytes() == b"existing"


def test_bad_files_are_safe_and_bounded(tmp_path, monkeypatch):
    path = tmp_path / "bad.json"
    dest = tmp_path / "output.json"
    for raw in [b'{"k":1,"k":2}', b"{", b"\xff", b"[]"]:
        path.write_bytes(raw)
        assert invoke(OLD, path, dest)[0] == 2 and not dest.exists()
    path.unlink()
    os.mkfifo(path)
    assert invoke(OLD, path, dest)[0] == 2
    path.unlink()
    path.symlink_to(OLD)
    assert invoke(path, NEW, dest)[0] == 2
    monkeypatch.setattr(revisions, "MAX_REPORT_BYTES", 10)
    assert "exceeds" in invoke(OLD, NEW, dest)[2]


def test_refuse_output_aliases_and_preserve_previous_output_on_error(tmp_path, monkeypatch):
    previous = tmp_path / "input.json"
    previous.write_bytes(OLD.read_bytes())
    alias = tmp_path / "alias.json"
    alias.hardlink_to(previous)
    symlink = tmp_path / "out.html"
    symlink.symlink_to(previous)
    for dest in (previous, alias, symlink, tmp_path / "out.csv", tmp_path / "sub/../input.json"):
        assert invoke(previous, NEW, dest)[0] == 2
    assert previous.read_bytes() == OLD.read_bytes()

    def fail(*args):
        raise OSError("publish failed")

    monkeypatch.setattr(os, "replace", fail)
    orig = set(tmp_path.iterdir())
    assert invoke(OLD, NEW, tmp_path / "result.json")[0] == 2
    assert set(tmp_path.iterdir()) == orig


def test_html_is_reproducible_and_escapes_untrusted_names(tmp_path):
    output = tmp_path / "review.html"
    assert invoke(OLD, NEW, output)[0] == 0
    assert output.read_bytes() == (ROOT / "docs/revision-review.html").read_bytes()
    payload = json.loads(NEW.read_bytes())
    for row in payload["clashes"]:
        row["b"]["name"] = '</script></pre>&lt;<img src=x onerror="alert(1)">'
    source = tmp_path / "unsafe.json"
    source.write_text(json.dumps(payload))
    assert invoke(OLD, source, output, "--fail-on-new")[0] == 1
    html = output.read_text()
    assert "<img" not in html and r"\u003c/script>" in html
    assert html.count("<script>") == 1 and html.count("</script>") == 1
    script = html.split("<script>")[1].split("</script>")[0]
    digest = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
    assert f"script-src 'sha256-{digest}'" in html
    comparison = tmp_path / "report.json"
    assert invoke(OLD, source, comparison)[0] == 0
    embedded = html.split('<pre id="report">')[1].split("</pre>")[0]
    assert embedded.encode() == comparison.read_bytes()
    changes = json.loads(embedded)["changes"]
    assert len(changes) == 4
    assert changes[0]["current"]["b"]["name"] == payload["clashes"][0]["b"]["name"]


@pytest.mark.parametrize("count", [0, 1, 255, 256, 257, 512, 513])
def test_streamed_json_round_trips_across_batch_boundaries(count):
    report = {
        "label": "A < B &lt; C",
        "changes": [{"index": i, "text": "</SCRIPT> Δ"} for i in range(count)],
    }
    payload = "".join(revisions._comparison_json(report))
    assert "<" not in payload and "&" not in payload
    assert json.loads(payload) == report


def test_late_encoding_failure_keeps_prior_output(tmp_path, monkeypatch):
    def broken_stream(_report):
        yield '{"changes":['
        raise ValueError("failed mid-stream")

    monkeypatch.setattr(revisions, "_comparison_json", broken_stream)
    dest = tmp_path / "prior.html"
    dest.write_text("original")
    assert invoke(OLD, NEW, dest)[0] == 2
    assert dest.read_text() == "original"
    assert list(tmp_path.iterdir()) == [dest]


@pytest.mark.parametrize("edit", [{"name": None}, {"name": 0}, {"extra": "key"}])
def test_repeated_element_must_match_all_fields(tmp_path, edit):
    data = json.loads(OLD.read_bytes())
    data["clashes"][2]["a"].update(edit)
    path = tmp_path / "bad-metadata.json"
    path.write_text(json.dumps(data))
    with pytest.raises(ValueError, match="inconsistent element metadata"):
        revisions.compare(path, NEW)


@pytest.mark.parametrize(
    "mode,parameters",
    [
        ("collision", {"allow_touching": False}),
        ("intersection", {"check_all": True, "tolerance_mm": 0.1}),
        ("clearance", {"check_all": True, "clearance_mm": 25}),
    ],
)
def test_ids_match_canonical_encoding_in_all_modes(tmp_path, mode, parameters):
    def digest(obj):
        encoded = json.dumps(obj, sort_keys=True, separators=(",", ":")).encode()
        return hashlib.sha256(encoded).hexdigest()[:32]

    data = json.loads(OLD.read_bytes())
    a, b = data["inputs"]
    data["configuration"] = {"mode": mode, "parameters": parameters}
    pairs = {}
    for row in data["clashes"]:
        pair = row["a"]["global_id"], row["b"]["global_id"]
        row["clash_id"] = "clash-" + digest(
            {
                "a_global_id": pair[0],
                "a_sha256": a["sha256"],
                "b_global_id": pair[1],
                "b_sha256": b["sha256"],
                "mode": mode,
            }
        )
        pairs[row["clash_id"]] = "pair-" + digest(
            {
                "global_ids": pair,
                "configuration": data["configuration"],
                "projects": [side["project_global_ids"][0] for side in (a, b)],
            }
        )
    path = tmp_path / "source.json"
    path.write_text(json.dumps(data))
    rows = revisions.compare(path, path)["changes"]
    assert {r["current"]["clash_id"]: r["pair_id"] for r in rows} == pairs
