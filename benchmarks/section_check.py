"""Independent fine-grid triangular finite elements for the three benchmark sections.

Run on the browser exports with SciPy. These are controlled conductivity
scenarios on real IFC geometry, not predictions for the actual buildings.
"""

import argparse
import json
import math
from pathlib import Path

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.linalg import spsolve


def junction(case):
    """Linear triangles split each rectangle. Use lumped film boundary nodes."""
    layers = case["layers"]
    width = case["bridgeMm"] / 1000
    if not 0 < width < 1 or case["bridgeLayer"] != -1:
        raise ValueError("Reference mesh requires a full-depth strip inside the section")
    # At most 1 mm along each edge, with exact layer and strip interfaces.
    x = []
    for layer in layers:
        length = layer["mm"] / 1000
        count = math.ceil(length / 0.001)
        x.extend([(length / count, layer["k"])] * count)
    y = []
    for length, strip in [((1 - width) / 2, False), (width, True), ((1 - width) / 2, False)]:
        count = math.ceil(length / 0.001)
        y.extend([(length / count, strip)] * count)
    ny = len(y) + 1
    size = (len(x) + 1) * ny
    rows, cols, values = [], [], []

    def edge(i, j, g):
        rows.extend((i, i, j, j))
        cols.extend((i, j, i, j))
        values.extend((g, -g, -g, g))

    for i, (dx, material) in enumerate(x):
        for j, (dy, strip) in enumerate(y):
            k = case["bridgeK"] if strip else material
            a = i * ny + j
            # The diagonal of each pair of right triangles has zero stiffness.
            for node in (a, a + 1):
                edge(node, node + ny, k * dy / (2 * dx))
            for node in (a, a + ny):
                edge(node, node + 1, k * dx / (2 * dy))

    load = np.zeros(size)
    lengths = np.zeros(ny)
    lengths[:-1] += np.array([dy / 2 for dy, _ in y])
    lengths[1:] += np.array([dy / 2 for dy, _ in y])
    for offset, film, air in [(0, "rsi", 1), (size - ny, "rse", 0)]:
        for i, length in enumerate(lengths):
            rows.append(offset + i)
            cols.append(offset + i)
            values.append(length / case[film])
            load[offset + i] = air * length / case[film]
    system = coo_matrix((values, (rows, cols)), shape=(size, size)).tocsc()
    t = spsolve(system, load)
    inside = case["outside"] + (case["inside"] - case["outside"]) * t[:ny]
    return np.dot(lengths, 1 - t[:ny]) / case["rsi"], min(inside)


def check(folder, name):
    report = json.loads((folder / f"{name}.thermal.json").read_text())
    inputs, result = report["inputs"], report["solution"]
    host = report["host"]["assembly"]
    if not math.isclose(
        sum(row["mm"] for row in inputs["layers"]), host["thicknessMm"], abs_tol=0.01
    ):
        raise ValueError(f"{name} section thickness differs from the IFC panel")
    u = 1 / (
        inputs["rsi"]
        + inputs["rse"]
        + sum(layer["mm"] / (1000 * layer["k"]) for layer in inputs["layers"])
    )
    if not math.isclose(u, result["u"]) or not 0 <= result["imbalance"] < 1e-6:
        raise ValueError(f"{name} section failed U-value or heat balance check")
    conductance, cold = junction(inputs)
    error = abs(result["l2d"] / conductance - 1)
    temp = abs(result["minInsideC"] - cold)
    print(
        f"{name} — U {u:.5f}, L2D {result['l2d']:.5f} vs {conductance:.5f}, "
        f"relative error {error:.3%}, cold spot difference {temp:.3f} K"
    )
    if not (error < 0.02 and temp < 0.3):
        raise ValueError(f"{name} exceeds 2% conductance or 0.3 K temperature tolerance")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    args = parser.parse_args()
    for project in ("digital_hub", "dental_clinic", "west_riverside_hospital"):
        check(args.folder, project)
