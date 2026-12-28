"""Compare checking N copied deliveries separately and in one Rust process."""

from __future__ import annotations

import argparse
import json
import platform
import shutil
import statistics
import subprocess
import tempfile
import time
from pathlib import Path


def measure(binary: Path, inputs: list[Path], *, copies: int, runs: int) -> dict:
    if not inputs or copies < 1 or runs < 1:
        raise ValueError("Provide deliveries and positive counts")
    times = {"individual": [], "batch": []}
    with tempfile.TemporaryDirectory() as temporary:
        paths = []
        for number in range(copies):
            for i, source in enumerate(inputs):
                dest = Path(temporary).resolve() / f"copy-{number}-{i}"
                shutil.copytree(source, dest, symlinks=True)
                paths.append(dest)
        for repeat in range(runs + 1):
            for mode in ["individual", "batch"] if repeat % 2 == 0 else ["batch", "individual"]:
                start = time.perf_counter()
                if mode == "batch":
                    output = subprocess.run(
                        [binary, "--batch", *paths],
                        check=True,
                        capture_output=True,
                        text=True,
                        timeout=90,
                    ).stdout
                    batch = [
                        line.split()[-1] for line in output.splitlines() if line.startswith("OK ")
                    ]
                else:
                    individual = []
                    for path in paths:
                        output = subprocess.run(
                            [binary, path], check=True, capture_output=True, text=True, timeout=30
                        ).stdout
                        (digest,) = [
                            line.split()[-1]
                            for line in output.splitlines()
                            if line.startswith("Manifest SHA-256:")
                        ]
                        individual.append(digest)
                if repeat:
                    times[mode].append(time.perf_counter() - start)
            if individual != batch or len(batch) != len(paths):
                raise ValueError("Manifest digests or ordering differed")
    return {
        "platform": platform.platform(),
        "deliveries": len(paths),
        "measured_runs": runs,
        "median_ms": {
            key: round(statistics.median(value) * 1000, 3) for key, value in times.items()
        },
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=Path)
    parser.add_argument("bundles", type=Path, nargs="+")
    parser.add_argument("--copies", type=int, default=16)
    parser.add_argument("--runs", type=int, default=7)
    args = parser.parse_args()
    print(
        json.dumps(
            measure(args.binary.resolve(), args.bundles, copies=args.copies, runs=args.runs),
            indent=2,
        )
    )
