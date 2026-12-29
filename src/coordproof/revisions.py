"""Compare two complete CoordProof 1.0 clash reports without opening the IFCs."""

from __future__ import annotations

import hashlib
import json
import math
import os
import re
import stat
import tempfile
from collections.abc import Iterator
from functools import cache
from pathlib import Path
from typing import Any

from .evidence import _unique_keys

MAX_REPORT_BYTES = 32 * 1024 * 1024
MAX_PAIRS = 100_000
GUID = re.compile(r"[0-3][0-9a-zA-Z_$]{21}")
SHA256 = re.compile("[0-9a-f]{64}")
IFC_CLASS = re.compile("Ifc[A-Za-z0-9]+")
Report = dict[str, Any]
Pair = tuple[str, str]
_JSON = json.JSONEncoder(sort_keys=True, separators=(",", ":"), allow_nan=False)


def _require(ok: bool, message: str) -> None:
    if not ok:
        raise ValueError(message)


def _text(value: Any) -> bool:
    return isinstance(value, str) and bool(value.strip()) and value.isprintable()


def _number(value: Any) -> bool:
    return type(value) in (float, int) and math.isfinite(value)


def _integer(value: Any, minimum: int = 0) -> bool:
    return type(value) is int and value >= minimum


@cache
def _field_names(names: str) -> frozenset[str]:
    return frozenset(names.split())


def _fields(obj: Any, names: str, label: str) -> None:
    _require(isinstance(obj, dict) and obj.keys() == _field_names(names), f"invalid {label} fields")


def _pair_digest(template: str, pair: Pair) -> str:
    # Only validated GlobalIds vary. Their ASCII alphabet needs no JSON
    # escapes. The fixed fields are enums, numbers, booleans, IDs and hashes.
    return hashlib.sha256((template % pair).encode("ascii")).hexdigest()[:32]


def _validate_engine(report: Report) -> None:
    engine = report["generator"]
    _fields(engine, "name backend ifcopenshell_version", "generator")
    _require(
        engine["name"] == "coordproof.external_ifc_clash"
        and engine["backend"] == "ifcopenshell.geom.tree"
        and _text(engine["ifcopenshell_version"]),
        "invalid clash generator",
    )
    config = report["configuration"]
    _fields(config, "mode parameters", "configuration")
    mode, params = config["mode"], config["parameters"]
    if mode == "collision":
        _fields(params, "allow_touching", "collision")
        _require(type(params["allow_touching"]) is bool, "invalid allow_touching")
    else:
        _require(mode in ("intersection", "clearance"), "invalid clash mode")
        key = "tolerance_mm" if mode == "intersection" else "clearance_mm"
        _fields(params, f"check_all {key}", mode)
        value = params[key]
        _require(
            params["check_all"] is True
            and _number(value)
            and (value >= 0 if mode == "intersection" else value > 0),
            f"invalid {mode} parameters",
        )


def _validate_settings(report: Report) -> None:
    _fields(
        report, "schema_version generator configuration inputs summary limits clashes", "report"
    )
    _require(report["schema_version"] == "1.0", "unsupported clash report version")
    _validate_engine(report)
    limits = report["limits"]
    _fields(
        limits,
        "max_file_bytes max_elements_per_side max_triangles_per_side max_candidate_pairs max_results workers",
        "limits",
    )
    _require(all(_integer(n, 1) for n in limits.values()), "invalid report limits")


def _validate_side(side: Report, limits: Report | None) -> None:
    _fields(
        side,
        "label sha256 size_bytes ifc_schema project_global_ids selected_classes "
        "selected_element_count geometry_element_count triangle_count skipped_without_geometry_count",
        "input",
    )
    _require(_text(side["label"]) and _text(side["ifc_schema"]), "invalid side label or schema")
    _require(
        _text(side["sha256"]) and SHA256.fullmatch(side["sha256"]), "invalid model fingerprint"
    )
    ids = side["project_global_ids"]
    _require(
        isinstance(ids, list) and len(ids) == 1 and _text(ids[0]) and GUID.fullmatch(ids[0]),
        "each side needs one valid IfcProject GlobalId",
    )
    classes = side["selected_classes"]
    _require(
        isinstance(classes, list)
        and classes
        and all(_text(c) and IFC_CLASS.fullmatch(c) for c in classes),
        "invalid selected classes",
    )
    # The geometry iterator also yields shapes without tessellated faces.
    for field, limit, minimum in (
        ("size_bytes", "max_file_bytes", 1),
        ("selected_element_count", "max_elements_per_side", 1),
        ("triangle_count", "max_triangles_per_side", 0),
    ):
        _require(
            _integer(side[field], minimum) and (limits is None or side[field] <= limits[limit]),
            f"invalid {field}",
        )
    _require(
        _integer(side["geometry_element_count"], 1)
        and side["selected_element_count"] == side["geometry_element_count"]
        and _integer(side["skipped_without_geometry_count"])
        and side["skipped_without_geometry_count"] == 0,
        "incomplete geometry coverage, narrow the selected classes and rerun both checks",
    )


def _validate_counts(report: Report) -> None:
    rows, summary, limits = report["clashes"], report["summary"], report["limits"]
    _fields(
        summary,
        "clash_count status native_result_count selected_candidate_pair_count geometry_candidate_pair_count",
        "summary",
    )
    _require(isinstance(rows, list) and len(rows) <= MAX_PAIRS, "invalid or oversized clash list")
    pairs = math.prod(side["selected_element_count"] for side in report["inputs"])
    _require(
        all(_integer(value) for key, value in summary.items() if key != "status")
        and summary["status"] == ("clashes_found" if rows else "clear")
        and summary["clash_count"] == len(rows) <= pairs
        and len(rows) <= summary["native_result_count"] <= limits["max_results"]
        and bool(rows) == bool(summary["native_result_count"])
        and summary["selected_candidate_pair_count"]
        == summary["geometry_candidate_pair_count"]
        == pairs
        <= limits["max_candidate_pairs"],
        "inconsistent clash summary or limits",
    )


def _element(obj: Any, seen: dict[str, Report]) -> Report:
    # A recurring GlobalId must have exactly the same fields and values.
    # Validated element records contain only strings and null.
    guid = obj.get("global_id") if isinstance(obj, dict) else None
    _require(isinstance(guid, str), "invalid element GlobalId")
    previous = seen.get(guid)
    if previous is not None:
        _require(previous == obj, "inconsistent element metadata")
        return previous
    _fields(obj, "name ifc_class global_id", "element")
    _require(GUID.fullmatch(guid) is not None, "invalid element GlobalId")
    _require(
        _text(obj["ifc_class"])
        and IFC_CLASS.fullmatch(obj["ifc_class"])
        and (obj["name"] is None or isinstance(obj["name"], str)),
        "invalid element metadata",
    )
    seen[guid] = obj
    return obj


def _index(report: Report) -> dict[Pair, Report]:
    _validate_settings(report)
    inputs = report["inputs"]
    _validate_inputs(inputs, report["limits"])
    _validate_counts(report)
    return _index_rows(inputs, report["configuration"]["mode"], report["clashes"])


def _validate_inputs(inputs: list[Report], limits: Report | None = None) -> None:
    _require(isinstance(inputs, list) and len(inputs) == 2, "expected two model inputs")
    for side in inputs:
        _validate_side(side, limits)
    a, b = inputs
    _require(a["label"] != b["label"] and a["sha256"] != b["sha256"], "ambiguous model sides")
    _require(
        a["project_global_ids"] != b["project_global_ids"],
        "ambiguous side identity, A and B must have distinct IfcProject GlobalIds",
    )


def _index_rows(inputs: list[Report], mode: str, rows: list[Report]) -> dict[Pair, Report]:
    a, b = inputs
    _require(
        len(rows) <= min(MAX_PAIRS, a["selected_element_count"] * b["selected_element_count"]),
        "too many clashes",
    )
    clash_template = _JSON.encode(
        {
            "a_global_id": "%s",
            "a_sha256": a["sha256"],
            "b_global_id": "%s",
            "b_sha256": b["sha256"],
            "mode": mode,
        }
    )
    index = {}
    elements: dict[str, dict[str, Report]] = {"a": {}, "b": {}}
    for row in rows:
        _fields(row, "a b clash_type clash_id distance_mm point_a_mm point_b_mm", "clash")
        _require(
            _text(row["clash_type"]) and _number(row["distance_mm"]), "invalid clash measurement"
        )
        for key, point_key in (("a", "point_a_mm"), ("b", "point_b_mm")):
            row[key] = _element(row[key], elements[key])
            point = row[point_key]
            _require(
                isinstance(point, list) and len(point) == 3 and all(_number(n) for n in point),
                "invalid contact point",
            )
        pair = (row["a"]["global_id"], row["b"]["global_id"])
        _require(pair not in index, "duplicate clash pair")
        # A v1 clash_id is specific to the model bytes. Check it, but never use
        # it as a cross-revision identity.
        _require(
            row["clash_id"] == "clash-" + _pair_digest(clash_template, pair),
            "clash_id disagrees with models or GlobalIds",
        )
        index[pair] = row
    _require(elements["a"].keys().isdisjoint(elements["b"]), "GlobalId occurs on both sides")
    for key, side in zip(("a", "b"), inputs, strict=True):
        _require(
            len(elements[key]) <= side["selected_element_count"],
            "too many distinct clashing elements",
        )
    return index


def _read_bytes(path: Path, limit: int) -> bytes:
    initial = path.lstat()
    if not stat.S_ISREG(initial.st_mode):
        raise ValueError(f"expected a regular report file: {path}")
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    with os.fdopen(os.open(path, flags), "rb") as handle:
        info = os.fstat(handle.fileno())
        _require(
            stat.S_ISREG(info.st_mode) and os.path.samestat(initial, info),
            "report changed during open",
        )
        _require(info.st_size <= limit, f"{path.name} exceeds {limit} bytes")
        raw = handle.read(info.st_size + 1)
        final = os.fstat(handle.fileno())
        _require(
            (info.st_size, info.st_mtime_ns, info.st_ctime_ns)
            == (final.st_size, final.st_mtime_ns, final.st_ctime_ns),
            "report changed during read",
        )
    _require(len(raw) == info.st_size, "incomplete report read")
    return raw


def _read(path: Path) -> tuple[Report, str, dict[Pair, Report]]:
    raw = _read_bytes(path, MAX_REPORT_BYTES)
    try:
        data = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique_keys)
        fingerprint = hashlib.sha256(raw).hexdigest()
        del raw
        pairs = _index(data)
    except (ValueError, TypeError, RecursionError, OverflowError) as exc:
        raise ValueError(f"invalid clash report {path.name}: {exc}") from exc
    return data, fingerprint, pairs


def compare(baseline: Path, current: Path) -> Report:
    """Track ordered IFC GlobalId pairs only inside a comparable test scope."""
    return _compare(_read(baseline), _read(current))


def _compare(
    baseline: tuple[Report, str, dict[Pair, Report]],
    current: tuple[Report, str, dict[Pair, Report]],
) -> Report:
    old, old_sha, before = baseline
    new, new_sha, after = current
    for field in ("generator", "configuration"):
        _require(
            old[field] == new[field], f"{field} changed, rerun both models with matching settings"
        )
    for prev, now in zip(old["inputs"], new["inputs"], strict=True):
        for field in ("label", "ifc_schema", "project_global_ids"):
            _require(
                prev[field] == now[field], f"{field} changed, check model identity and A/B order"
            )
        _require(
            set(prev["selected_classes"]) == set(now["selected_classes"]),
            "selected classes changed",
        )
    for i in (0, 1):
        _require(
            old["inputs"][i]["sha256"] != new["inputs"][1 - i]["sha256"], "model switched sides"
        )
        _require(not ({p[i] for p in before} & {p[1 - i] for p in after}), "element switched sides")
    if all(x["sha256"] == y["sha256"] for x, y in zip(old["inputs"], new["inputs"], strict=True)):
        _require(before.keys() == after.keys(), "different clash sets for identical model inputs")

    pair_template = _JSON.encode(
        {
            "configuration": old["configuration"],
            "global_ids": ("%s", "%s"),
            "projects": [s["project_global_ids"][0] for s in old["inputs"]],
        }
    )
    changes = []
    summary = {
        "baseline_count": len(before),
        "current_count": len(after),
        "new": 0,
        "persistent": 0,
        "resolved": 0,
    }
    for status, pairs in (
        ("new", after.keys() - before.keys()),
        ("persistent", before.keys() & after.keys()),
        ("resolved", before.keys() - after.keys()),
    ):
        summary[status] = len(pairs)
        for pair in sorted(pairs):
            changes.append(
                {
                    "pair_id": "pair-" + _pair_digest(pair_template, pair),
                    "status": status,
                    "baseline": before.get(pair),
                    "current": after.get(pair),
                }
            )
    return {
        "schema_version": "1.0",
        "kind": "coordproof.clash_comparison",
        "generator": old["generator"],
        "configuration": old["configuration"],
        "baseline": {"report_sha256": old_sha, "inputs": old["inputs"]},
        "current": {"report_sha256": new_sha, "inputs": new["inputs"]},
        "summary": summary,
        "changes": changes,
    }


def validate_comparison(data: Report) -> None:
    """Rebuild the canonical comparison from the two embedded clash sets."""
    _fields(
        data,
        "schema_version kind generator configuration baseline current summary changes",
        "comparison",
    )
    _validate_engine(data)
    changes = data["changes"]
    _require(isinstance(changes, list) and len(changes) <= 2 * MAX_PAIRS, "invalid changes")
    _fields(data["summary"], "baseline_count current_count new persistent resolved", "summary")
    _require(all(_integer(n) for n in data["summary"].values()), "invalid counts")

    def snapshot(key: str) -> tuple[Report, str, dict[Pair, Report]]:
        model = data[key]
        _fields(model, "inputs report_sha256", key)
        _require(SHA256.fullmatch(model["report_sha256"]), "invalid report fingerprint")
        _validate_inputs(model["inputs"])
        rows = [row[key] for row in changes if row[key] is not None]
        pairs = _index_rows(model["inputs"], data["configuration"]["mode"], rows)
        report = {field: data[field] for field in ("generator", "configuration")}
        report["inputs"] = model["inputs"]
        return report, model["report_sha256"], pairs

    expected = _compare(snapshot("baseline"), snapshot("current"))
    _require(data == expected, "inconsistent comparison")


def _embedded_json(value: Any) -> str:
    # The CLI download and HTML text must be identical after HTML parsing.
    return _JSON.encode(value).replace("&", r"\u0026").replace("<", r"\u003c")


def _comparison_json(report: Report) -> Iterator[str]:
    """Stream one portable JSON document suitable for a preformatted text block."""
    # Use the fast encoder on bounded batches. Avoid building a second copy
    # of the entire report or allocating one string per pretty-printed token.
    metadata = {k: v for k, v in report.items() if k != "changes"}
    yield _embedded_json(metadata)[:-1] + ',"changes":['
    rows = report["changes"]
    batch = 256
    for start in range(0, len(rows), batch):
        if start:
            yield ","
        yield _embedded_json(rows[start : start + batch])[1:-1]
    yield "]}\n"


def write_comparison(baseline: Path, current: Path, output: Path) -> Report:
    suffix = output.suffix.lower()
    _require(suffix in (".json", ".html"), "comparison output must end in .json or .html")
    _require(not output.is_symlink(), "refusing a symlinked output")
    _require(
        output.resolve() not in {baseline.resolve(), current.resolve()},
        "output would overwrite an input",
    )
    if output.exists():
        _require(output.is_file(), "expected a regular output file")
        _require(
            not any(output.samefile(p) for p in (baseline, current)),
            "output would overwrite an input",
        )
    report = compare(baseline, current)
    payload = _comparison_json(report)
    if suffix == ".html":
        from .revision_html import render

        payload = render(report, payload)
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=output.parent, delete=False) as stage:
        try:
            for chunk in payload:
                stage.write(chunk.encode("utf-8"))
            stage.flush()
            os.fsync(stage.fileno())
            stage.close()
            os.replace(stage.name, output)
        finally:
            Path(stage.name).unlink(missing_ok=True)
    return report
