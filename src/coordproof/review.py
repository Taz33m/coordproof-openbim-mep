"""A common CI summary for completed browser and CLI revision reviews."""

import json
from collections import Counter
from pathlib import Path

from .evidence import _unique_keys
from .revisions import GUID, Report, _integer, _number, _read_bytes, _require, validate_comparison

MAX_REVIEW_BYTES = 256 * 1024 * 1024


def _limit(value):
    _require(
        _number(value) and 0 <= value <= 10000 and round(value, 2) == value, "invalid tolerance"
    )
    return value


def _browser(data: Report, counts: Counter) -> bool:
    models = data["models"]
    baseline, current = data["baseline"], data["current"]
    width = len(baseline)
    _require(1 <= width <= 4 and len(current) == width, "invalid model layout")
    indices = baseline + current
    _require(
        all(_integer(i) for i in indices) and set(indices) == set(range(len(models))),
        "invalid model index",
    )
    projects = [models[i]["project"] for i in baseline]
    _require(
        len(set(projects)) == width
        and all(GUID.fullmatch(p) for p in projects)
        and projects == [models[i]["project"] for i in current],
        "inconsistent project identity",
    )
    for model in models:
        _require(
            type(model["damaged"]) is bool
            and isinstance(model["excluded"], list)
            and _integer(model["unrepresented"])
            and _integer(model["emptyParts"]),
            "invalid model coverage",
        )
    partial = data["partial"]
    _require(
        type(partial) is bool
        and partial
        == any(
            m["damaged"] or m["excluded"] or m["emptyParts"] or m["unrepresented"] for m in models
        ),
        "inconsistent coverage",
    )
    default = _limit(data["toleranceMm"])
    rules = {}
    for rule in data["matrix"]:
        a, b = rule["sides"]
        _require(
            _integer(a)
            and _integer(b)
            and (a < b < width or width == 1 and a == b == 0)
            and (a, b) not in rules,
            "invalid discipline matrix",
        )
        rules[a, b] = _limit(rule["limit"]) if "limit" in rule else None
    _require({i for pair in rules for i in pair} == set(range(width)), "missing discipline")
    seen = set()
    for collection in ("changes", "ignored"):
        rows = data[collection]
        _require(isinstance(rows, list), "invalid pair list")
        for row in rows:
            ids = tuple(row["ids"])
            _require(
                len(ids) == 2 and all(GUID.fullmatch(i) for i in ids) and ids not in seen,
                "invalid or duplicate pair",
            )
            seen.add(ids)
            sides = tuple(row["sides"]) if width > 2 else (0, width - 1)
            _require(sides in rules and row.get("limit") == rules[sides], "inconsistent pair rule")
            limit = default if rules[sides] is None else rules[sides]
            active = []
            unknown = False
            for d in row["depths"]:
                if d is None:
                    active.append(False)
                    continue
                mm = d["mm"]
                if mm is None:
                    _require(d["method"] == "unmeasured", "invalid unknown depth")
                    unknown = True
                else:
                    _require(
                        _number(mm) and mm >= 0 and d["method"] in ("sat", "section", "surface"),
                        "invalid depth",
                    )
                active.append(mm is None or mm > limit)
            old, new = active
            _require(
                bool(old or new) == (collection == "changes"), "inconsistent threshold decision"
            )
            if collection == "ignored":
                continue
            for side in ("baseline", "current"):
                items = row[side]
                _require(
                    len(items) == 2
                    and all(e is None or e["id"] == i for e, i in zip(items, ids, strict=True)),
                    "inconsistent element identity",
                )
            unknown |= bool(row.get("reason")) or None in row["current"]
            status = (
                "unverified"
                if unknown
                else "persistent"
                if old and new
                else "new"
                if new
                else "resolved"
            )
            _require(row["status"] == status, "inconsistent change status")
            counts[status] += 1
            if row.get("decision") == "approved":
                _require(not partial and status in ("new", "persistent"), "invalid approval")
                counts["approved"] += 1
    _require(len(seen) <= 40000, "too many pairs")
    return partial


def summarize(path: Path) -> Report:
    counts = Counter(dict.fromkeys(("new", "persistent", "resolved", "unverified", "approved"), 0))
    try:
        data = json.loads(
            _read_bytes(path, MAX_REVIEW_BYTES).decode("utf-8"), object_pairs_hook=_unique_keys
        )
        _require(isinstance(data, dict), "expected a comparison object")
        if data.get("format") == "coordproof-browser-v2":
            engine = "browser"
            partial = _browser(data, counts)
        else:
            _require(
                data.get("kind") == "coordproof.clash_comparison"
                and data["schema_version"] == "1.0",
                "expected All JSON v2 or compare JSON",
            )
            engine = "cli"
            partial = False
            validate_comparison(data)
            counts.update(row["status"] for row in data["changes"])
        return {"engine": engine, "partial": partial, **counts}
    except (TypeError, KeyError, AttributeError, IndexError, OverflowError, RecursionError) as exc:
        raise ValueError("invalid comparison data") from exc
