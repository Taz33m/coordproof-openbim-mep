import io
import json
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
    model = {"project": "2" * 22, "excluded": [], "damaged": False, "emptyParts": 0}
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
