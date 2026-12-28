"""Measure the CLI on two synthetic 10,000-pair reports without loading geometry."""

from __future__ import annotations

import argparse
import hashlib
import json
import statistics
import subprocess
import sys
import time
from pathlib import Path

EXAMPLE = Path(__file__).resolve().parents[1] / "examples/revisions/baseline.json"
# Sorted, compact JSON from v1.1.0. Includes ordered pairs, evidence and source digests.
REFERENCE = "c500adb609cd46989ed38a09534f0b5fad9050d63036561009b98b7a42b37920"
RUNNER = """import resource, sys
from coordproof.cli import main
code = main()
print(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss)
sys.exit(code)
"""


def fixture(path: Path, start: int) -> None:
    report = json.loads(EXAMPLE.read_bytes())
    a, b = report["inputs"]
    for side, count in ((a, 110), (b, 100)):
        side.update(
            selected_element_count=count, geometry_element_count=count, triangle_count=count * 12
        )
    a["sha256"] = "a" * 64
    b["sha256"] = ("b" if start == 0 else "c") * 64
    report["summary"].update(
        clash_count=10_000,
        native_result_count=10_000,
        geometry_candidate_pair_count=11_000,
        selected_candidate_pair_count=11_000,
    )
    template = report["clashes"][0]
    rows = []
    for index in range(start, start + 10_000):
        i, j = divmod(index, 100)
        first = dict(template["a"], global_id=f"0A{i:020d}", name=f"Equipment_{i:03d}")
        if i == 100:
            first["name"] = '</pre><img src=x onerror="alert(1)"> &lt; "Unit 100"'
        second = dict(template["b"], global_id=f"0B{j:020d}", name=f"Board_{j:03d}")
        identity = {
            "a_global_id": first["global_id"],
            "a_sha256": a["sha256"],
            "b_global_id": second["global_id"],
            "b_sha256": b["sha256"],
            "mode": "collision",
        }
        encoded = json.dumps(identity, sort_keys=True, separators=(",", ":")).encode()
        clash = "clash-" + hashlib.sha256(encoded).hexdigest()[:32]
        rows.append(dict(template, a=first, b=second, clash_id=clash))
    report["clashes"] = rows
    path.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def measure(inputs: list[Path], output: Path, runs: int) -> None:
    cmd = [sys.executable, "-c", RUNNER, "compare", *inputs, "-o", output]
    elapsed, peaks = [], []
    for index in range(runs + 1):
        start = time.perf_counter()
        result = subprocess.run(cmd, check=True, stdout=subprocess.PIPE, text=True, timeout=120)
        seconds = time.perf_counter() - start
        if "1000 new, 9000 persistent, 1000 resolved" not in result.stdout:
            raise ValueError("Unexpected review counts")
        with output.open("rb") as handle:
            digest = hashlib.file_digest(handle, "sha256").hexdigest()
        if index == 0:
            expected = digest
            continue
        if digest != expected:
            raise ValueError("Non-reproducible output")
        elapsed.append(seconds)
        peaks.append(
            int(result.stdout.splitlines()[-1]) / (2**20 if sys.platform == "darwin" else 1024)
        )
    print(
        f"{output.name}  {statistics.median(elapsed):.3f} s median  "
        f"{max(peaks):.1f} MiB peak  {output.stat().st_size:,} bytes",
        flush=True,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="new directory for the reports and review")
    parser.add_argument("--runs", type=int, default=5)
    args = parser.parse_args()
    if args.runs < 1:
        parser.error("--runs must be positive")
    folder = args.directory
    folder.mkdir(parents=True)
    inputs = [folder / "baseline.json", folder / "current.json"]
    fixture(inputs[0], 0)
    fixture(inputs[1], 1000)
    for suffix in ("json", "html"):
        measure(inputs, folder / f"review.{suffix}", args.runs)
    report = json.loads((folder / "review.json").read_bytes())
    encoded = json.dumps(report, sort_keys=True, separators=(",", ":")).encode()
    if hashlib.sha256(encoded).hexdigest() != REFERENCE:
        raise ValueError("Comparison differs from the v1.1.0 reference")


if __name__ == "__main__":
    main()
