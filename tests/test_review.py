import io
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from coordproof.cli import main
from coordproof.revisions import compare

SAMPLE = Path(__file__).resolve().parents[1] / "examples/revisions"


def gate(tmp_path, data, *flags):
    report = tmp_path / "review.json"
    report.write_text(json.dumps(data), encoding="utf-8")
    out, err = io.StringIO(), io.StringIO()
    code = main(["review", str(report), *flags], stdout=out, stderr=err)
    return code, json.loads(out.getvalue()) if out.getvalue() else None, err.getvalue()


@pytest.fixture
def browser():
    ids = ["0" * 22, "1" * 22]
    elements = [{"id": guid} for guid in ids]
    model = {
        "project": "2" * 22,
        "excluded": [],
        "damaged": False,
        "emptyParts": 0,
        "unrepresented": 0,
    }
    return {
        "format": "coordproof-browser-v2",
        "models": [model, model.copy()],
        "baseline": [0],
        "current": [1],
        "matrix": [{"sides": [0, 0]}],
        "partial": False,
        "toleranceMm": 0.1,
        "ignored": [],
        "changes": [
            {
                "ids": ids,
                "baseline": elements,
                "current": elements.copy(),
                "status": "new",
                "depths": [None, {"mm": 0.19, "method": "surface"}],
                "decision": "approved",
            }
        ],
    }


def test_cli_and_browser_use_the_same_gate(tmp_path, browser):
    cli = compare(SAMPLE / "baseline.json", SAMPLE / "current.json")
    for data, engine in ((browser, "browser"), (cli, "cli")):
        code, summary, err = gate(tmp_path, data, "--fail-on-new")
        assert code == 1 and summary["new"] == 1 and not err
        assert summary["engine"] == engine
        assert summary["approved"] == (engine == "browser")
        assert gate(tmp_path, data)[0] == 0
    cli["summary"]["new"] = 0
    assert gate(tmp_path, cli)[0:2] == (2, None)


def test_coverage_blocks_false_pass(tmp_path, browser):
    row = browser["changes"][0]
    del row["decision"]
    row.update(depths=row["depths"][::-1], current=[None, row["current"][1]], status="resolved")
    assert gate(tmp_path, browser, "--fail-on-new")[:2] == (2, None)
    row["status"] = "unverified"
    code, summary, _ = gate(tmp_path, browser, "--fail-on-new")
    assert code == 2 and summary["unverified"] == 1
    browser["changes"] = []
    assert gate(tmp_path, browser, "--fail-on-new")[0] == 0
    browser["partial"] = True
    browser["models"][0]["damaged"] = True
    assert gate(tmp_path, browser, "--fail-on-new")[0] == 2


def test_matrix_and_ignored_pair_checks(tmp_path, browser):
    row = browser["changes"].pop()
    row.pop("decision")
    row.pop("status")
    row["limit"] = 0.19
    browser["matrix"][0]["limit"] = 0.19
    browser["ignored"].append(row)
    assert gate(tmp_path, browser, "--fail-on-new")[0] == 0
    row["limit"] = 0.1
    assert gate(tmp_path, browser)[:2] == (2, None)
    browser["matrix"][0]["limit"] = 0.1
    assert gate(tmp_path, browser)[:2] == (2, None)


@pytest.mark.parametrize("data", [{}, [], {"format": "coordproof-browser-v2", "changes": None}])
def test_invalid_export_fails_closed(tmp_path, data):
    code, summary, err = gate(tmp_path, data)
    assert code == 2 and summary is None and "coordproof review" in err


def test_unknown_depth_even_with_both_ids(tmp_path, browser):
    row = browser["changes"][0]
    row.pop("decision")
    row.update(depths=[None, {"mm": None, "method": "unmeasured"}], status="unverified")
    code, summary, _ = gate(tmp_path, browser, "--fail-on-new")
    assert code == 2 and summary["unverified"] == 1 and not summary["partial"]
    row["status"] = "new"
    assert gate(tmp_path, browser)[:2] == (2, None)


def test_unrepresented_blocks_approvals(tmp_path, browser):
    browser["models"][0]["unrepresented"] = 1
    assert gate(tmp_path, browser)[:2] == (2, None)
    browser["partial"] = True
    assert gate(tmp_path, browser)[:2] == (2, None)
    browser["changes"][0].pop("decision")
    code, summary, _ = gate(tmp_path, browser, "--fail-on-new")
    assert code == 2 and summary["partial"]


@pytest.mark.parametrize("damage", ["inputs", "pair", "clash", "truncated", "summary"])
def test_incomplete_cli_fails_closed(tmp_path, damage):
    data = compare(SAMPLE / "baseline.json", SAMPLE / "current.json")
    if damage == "inputs":
        del data["baseline"]["inputs"]
    elif damage == "pair":
        data["changes"][0]["pair_id"] = "pair-invalid"
    elif damage == "clash":
        data["changes"][0]["current"].pop("clash_id")
    elif damage == "summary":
        data["summary"]["current_count"] = 0
    else:
        data = {
            "kind": data["kind"],
            "schema_version": "1.0",
            "changes": [],
            "summary": dict.fromkeys(("new", "resolved", "persistent"), 0),
        }
    assert gate(tmp_path, data, "--fail-on-new")[:2] == (2, None)


def test_review_has_its_own_read_limit(tmp_path, browser, monkeypatch):
    from coordproof import review, revisions

    assert review.MAX_REVIEW_BYTES > revisions.MAX_REPORT_BYTES
    monkeypatch.setattr(revisions, "MAX_REPORT_BYTES", 10)
    assert gate(tmp_path, browser)[0] == 0
    monkeypatch.setattr(review, "MAX_REVIEW_BYTES", 10)
    assert gate(tmp_path, browser)[:2] == (2, None)


def test_checkout_example_without_installed_packages(tmp_path):
    """Keep the README example runnable with only Python and the checkout."""

    def run(*args):
        return subprocess.run(
            [sys.executable, "-S", "-m", "coordproof", *args],
            cwd=SAMPLE.parents[1],
            env={**os.environ, "PYTHONPATH": "src"},
            check=True,
            capture_output=True,
            text=True,
        ).stdout

    report = tmp_path / "changes.json"
    run(
        "compare",
        "examples/revisions/baseline.json",
        "examples/revisions/current.json",
        "-o",
        report,
    )
    assert json.loads(run("review", report)) == {
        "approved": 0,
        "engine": "cli",
        "new": 1,
        "partial": False,
        "persistent": 2,
        "resolved": 1,
        "unverified": 0,
    }
