"""Reproduce bounded IFC2X3 collision checks from a pinned public Sixty5 dataset."""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import math
import os
import platform
import statistics
import subprocess
import sys
import tempfile
import time
from pathlib import Path

REVISION = "2cf7ed638dda9e2e5ab8ffbf235d66c938ad6bc1"
SOURCE = f"https://huggingface.co/datasets/ifc-bench/ifc-bench/resolve/{REVISION}/projects/sixty5"
MODELS = {
    "str": (7422441, "79f294c643438ac7a494e4871857244c2de0eefa536eda5977af20640a301a22"),
    "ventilation": (114891068, "c78f6ad085961500f0890bbffda9e171c1342c5865ca152f64098dd4da644cca"),
    "electrical": (97058912, "adb8d5eda2c706a1fded2a00bd38d845e35f513e2f6ba048fc6228274dfb3986"),
}
CASES = {
    "ventilation": (5234, 4, "4e58b504048e6d400de438e0eb6e98adf6766f8ff818a5f15e5c6bd8dd7dbc70"),
    "electrical": (7389, 20, "d44a7c8eeb86a4617bd6092e9ddcbf2407dd1c106adc5b3faebbcc7b9f22575c"),
}


def check_input(path: Path, name: str) -> None:
    size, digest = MODELS[name]
    if path.is_symlink() or not path.is_file() or path.stat().st_size != size:
        raise ValueError(
            f"Missing or invalid benchmark input {path}. See the dataset instructions."
        )
    with path.open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != digest:
            raise ValueError(f"Input checksum mismatch for {path}")


def download(folder: Path, name: str) -> None:
    import urllib.request

    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{name}.ifc"
    if path.exists() or path.is_symlink():
        check_input(path, name)
        return
    size, _ = MODELS[name]
    with tempfile.TemporaryDirectory(dir=folder) as stage:
        temp = Path(stage) / path.name
        with (
            urllib.request.urlopen(f"{SOURCE}/{name}.ifc", timeout=90) as response,
            temp.open("xb") as file,
        ):
            while chunk := response.read(1024 * 1024):
                if file.tell() + len(chunk) > size:
                    raise ValueError(f"Unexpected file size for {name}")
                file.write(chunk)
        check_input(temp, name)
        os.link(temp, path)


def check_report(report: dict, case: str) -> str:
    count, hits, fingerprint = CASES[case]
    if report["configuration"] != {"mode": "collision", "parameters": {"allow_touching": False}}:
        raise ValueError("Expected strict collision checks")
    for key in ("geometry_candidate_pair_count", "selected_candidate_pair_count"):
        if report["summary"][key] != count * 354:
            raise ValueError(f"Unexpected pair coverage for {case}")
    first, second = report["inputs"]
    for side, name, expected, ifc_class in (
        (first, case, count, "IfcFlowSegment"),
        (second, "str", 354, "IfcBeam"),
    ):
        if (
            side["sha256"] != MODELS[name][1]
            or side["selected_classes"] != [ifc_class]
            or side["geometry_element_count"] != expected
            or side["selected_element_count"] != expected
        ):
            raise ValueError(f"Input selection or geometry coverage changed for {name}")
    pairs = sorted([c["a"]["global_id"], c["b"]["global_id"]] for c in report["clashes"])
    actual = hashlib.sha256(json.dumps(pairs, separators=(",", ":")).encode()).hexdigest()
    if len(pairs) != hits or actual != fingerprint or report["summary"]["clash_count"] != hits:
        raise ValueError(f"Unexpected colliding pairs for {case}: {actual}")
    return actual


def check_intersections(folder: Path, case: str, report: dict) -> float:
    """Test positive overlaps with OCCT booleans on explicit world-space solids."""
    import ifcopenshell
    import ifcopenshell.geom

    import cadquery as cq

    settings = ifcopenshell.geom.settings()
    settings.set("use-world-coords", True)
    settings.set("reorient-shells", True)
    settings.set("iterator-output", ifcopenshell.ifcopenshell_wrapper.SERIALIZED)

    def shape(model, entry):
        product = model.by_guid(entry["global_id"])
        if product.is_a() != entry["ifc_class"]:
            raise ValueError("Reported IFC class does not match the exchange")
        result = ifcopenshell.geom.create_shape(settings, product)
        return cq.Shape.importBrep(io.BytesIO(result.geometry.brep_data.encode()))

    a = ifcopenshell.open(folder / f"{case}.ifc")
    b = ifcopenshell.open(folder / "str.ifc")
    volumes = []
    for clash in report["clashes"]:
        solid = shape(a, clash["a"]).intersect(shape(b, clash["b"]))
        volume = solid.Volume() * 1e9
        if not solid.isValid() or not solid.Solids() or not math.isfinite(volume) or volume <= 0:
            raise ValueError(f"No solid overlap for {clash['clash_id']}")
        volumes.append(volume)
    return min(volumes)


def measure(folder: Path, case: str, runs: int, workers: int, solids: bool) -> dict:
    elapsed, peak = [], []
    first = None
    with tempfile.TemporaryDirectory(prefix="coordproof-benchmark-") as temp:
        for index in range(runs):
            output = Path(temp) / f"report-{index}.json"
            # A fresh interpreter per run gives each process its own peak RSS.
            cmd = [
                sys.executable,
                "-c",
                """import resource, sys
from coordproof.cli import main
code = main()
print(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss)
sys.exit(code)
""",
                "clash",
                str(folder / f"{case}.ifc"),
                str(folder / "str.ifc"),
                "--a-class",
                "IfcFlowSegment",
                "--b-class",
                "IfcBeam",
                "--max-elements-per-side",
                "8000",
                "--workers",
                str(workers),
                "-o",
                str(output),
            ]
            start = time.perf_counter()
            result = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
            if result.returncode:
                raise RuntimeError(f"Clash run failed for {case}: {result.stderr.strip()}")
            elapsed.append(time.perf_counter() - start)
            peak.append(
                int(result.stdout.splitlines()[-1])
                / (1024**2 if sys.platform == "darwin" else 1024)
            )
            data = output.read_bytes()
            report = json.loads(data)
            pairs = check_report(report, case)
            if first is not None and data != first:
                raise ValueError(f"Non-deterministic report for {case} on run {index + 1}")
            first = data
    record = {
        "system": case,
        "candidate_pairs": report["summary"]["geometry_candidate_pair_count"],
        "clashes": len(report["clashes"]),
        "pair_sha256": pairs,
        "report_sha256": hashlib.sha256(data).hexdigest(),
        "median_seconds": round(statistics.median(elapsed), 3),
        "peak_mib": round(max(peak), 1),
        "ifcopenshell": report["generator"]["ifcopenshell_version"],
    }
    if solids:
        record["min_overlap_mm3"] = round(check_intersections(folder, case, report), 3)
    return record


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("models", type=Path)
    parser.add_argument(
        "--download", action="store_true", help="Fetch missing pinned files (219 MB)"
    )
    parser.add_argument("--runs", type=int, default=3)
    parser.add_argument("--workers", type=int, default=1)
    parser.add_argument(
        "--solids", action="store_true", help="Verify each reported overlap using CadQuery"
    )
    args = parser.parse_args()
    if sys.platform not in ("linux", "darwin") or args.runs < 1 or not 1 <= args.workers <= 16:
        parser.error("Use Linux or macOS, positive runs, and 1 to 16 workers")
    for model in MODELS:
        if args.download:
            download(args.models, model)
        check_input(args.models / f"{model}.ifc", model)
    print(
        json.dumps(
            {
                "dataset_revision": REVISION,
                "platform": platform.platform(),
                "python": platform.python_version(),
                "runs": args.runs,
                "workers": args.workers,
                "results": [
                    measure(args.models, name, args.runs, args.workers, args.solids)
                    for name in CASES
                ],
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
