"""Test a controlled coordination change on private copies of the pinned models."""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import tempfile
from pathlib import Path

import ifcopenshell
from sixty5 import check_input, check_report

# Swap geometry without reassigning identifiers. The original duct intersects
# one beam. The second duct initially has no collisions in this test.
ORIGINAL = "1pfTq3AHL9GPxAqiCdMg7v"
REPLACEMENT = "3igRO4ckn8pgaXEITR_Frq"
BEAM = "0PlwGGcLHCAQLNhDCdAa0W"


def check_revision(models: Path) -> None:
    for name in ("ventilation", "str"):
        check_input(models / f"{name}.ifc", name)
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp)
        source = models / "ventilation.ifc"
        revised = root / "revised.ifc"
        model = ifcopenshell.open(str(source))
        first, second = model.by_guid(ORIGINAL), model.by_guid(REPLACEMENT)
        first.ObjectPlacement, second.ObjectPlacement = (
            second.ObjectPlacement,
            first.ObjectPlacement,
        )
        first.Representation, second.Representation = second.Representation, first.Representation
        model.write(str(revised))
        del model, first, second
        cli = [sys.executable, "-m", "coordproof"]
        before, after, output = (root / f"{key}.json" for key in ("before", "after", "diff"))
        for path, dest in ((source, before), (revised, after)):
            subprocess.run(
                [
                    *cli,
                    "clash",
                    path,
                    models / "str.ifc",
                    "--a-class",
                    "IfcFlowSegment",
                    "--b-class",
                    "IfcBeam",
                    "--max-elements-per-side",
                    "8000",
                    "--workers",
                    "4",
                    "--output",
                    dest,
                ],
                check=True,
                timeout=180,
            )
        baseline = json.loads(before.read_bytes())
        check_report(baseline, "ventilation")
        subprocess.run([*cli, "compare", before, after, "-o", output], check=True, timeout=30)
        result = json.loads(output.read_bytes())
        expected = {
            (row["a"]["global_id"], row["b"]["global_id"]): "persistent"
            for row in baseline["clashes"]
        }
        expected[(ORIGINAL, BEAM)] = "resolved"
        expected[(REPLACEMENT, BEAM)] = "new"
        observed = {}
        for change in result["changes"]:
            row = change["current"] or change["baseline"]
            observed[(row["a"]["global_id"], row["b"]["global_id"])] = change["status"]
        if len(result["changes"]) != 5 or observed != expected:
            raise ValueError("Unexpected transitions in the controlled Sixty5 revision")
        print("All five pair identities and transitions matched.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("models", type=Path)
    check_revision(parser.parse_args().models)
