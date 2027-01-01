"""Independent nodal reference for CoordProof's three point bridge scenarios."""

import argparse
import json
import math
from pathlib import Path

import numpy as np
import pyamg
from scipy.sparse import coo_matrix


def reference(case, scale):
    """Quarter domain. Linear tetrahedra averaged over the four body diagonals."""
    dx, conductivity = [], []
    for layer in case["layers"]:
        n = math.ceil(layer["mm"] / 4 * scale)
        dx.extend([layer["mm"] / 1000 / n] * n)
        conductivity.extend([layer["k"]] * n)

    def flank(mm):
        half = mm / 2000
        return np.diff(
            np.r_[
                np.linspace(0, half, 8 * scale, endpoint=False),
                half + (0.5 - half) * np.linspace(0, 1, 18 * scale + 1) ** 2,
            ]
        )

    dy, dz = flank(case["bridgeMm"]), flank(case["bridgeHeight"])
    axes = [np.asarray(dx), dy, dz]
    nodes = np.arange(math.prod(len(axis) + 1 for axis in axes)).reshape(
        tuple(len(axis) + 1 for axis in axes)
    )
    conductivity = np.broadcast_to(
        np.array(conductivity)[:, None, None], np.subtract(nodes.shape, 1)
    ).copy()
    if case["bridgeLayer"] != -1:
        raise ValueError("Expected full-depth bridge")
    conductivity[:, : 8 * scale, : 8 * scale] = case["bridgeK"]
    rows, cols, values = [], [], []
    # Each orthoscheme has three axial edges, weighted by volume / length².
    # Average over diagonal choices: each of four parallel edges gets 1/4.
    for dim, step in enumerate(axes):
        g = np.zeros(np.subtract(nodes.shape, np.eye(3, dtype=int)[dim]))
        local = conductivity * np.ix_(*axes)[dim] ** -2
        local *= axes[0][:, None, None] * dy[None, :, None] * dz[None, None, :] / 4
        source = np.moveaxis(local, dim, 0)
        target = np.moveaxis(g, dim, 0)
        for a in range(2):
            for b in range(2):
                target[:, a : a + source.shape[1], b : b + source.shape[2]] += source
        start, end = [
            np.take(nodes, np.arange(len(step)) + offset, axis=dim).ravel() for offset in [0, 1]
        ]
        rows.extend([start, end, start, end])
        cols.extend([start, end, end, start])
        values.extend([g.ravel(), g.ravel(), -g.ravel(), -g.ravel()])
    matrix = coo_matrix(
        (np.concatenate(values), (np.concatenate(rows), np.concatenate(cols))),
        shape=(nodes.size, nodes.size),
    ).tocsc()

    # Lumped nodal areas on each film.
    def weights(edges):
        return (np.r_[0, edges] + np.r_[edges, 0]) / 2

    area = np.outer(weights(dy), weights(dz))
    load = np.zeros_like(nodes, dtype=float)
    load[0] = area / case["rsi"]
    diagonal = load.copy()
    diagonal[-1] = area / case["rse"]
    matrix.setdiag(matrix.diagonal() + diagonal.ravel())
    t = (
        pyamg.ruge_stuben_solver(matrix.tocsr())
        .solve(load.ravel(), tol=1e-11, accel="cg")
        .reshape(nodes.shape)
    )
    inlet = 4 * np.sum((1 - t[0]) * load[0])
    if not abs(inlet - 4 * np.sum(t[-1] * diagonal[-1])) < 1e-7:
        raise ValueError("Reference solution failed heat balance")
    u = 1 / (
        case["rsi"] + case["rse"] + sum(layer["mm"] / 1000 / layer["k"] for layer in case["layers"])
    )
    return inlet - u, (case["outside"] + (case["inside"] - case["outside"]) * t[0]).min()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("path", type=Path)
    args = parser.parse_args()
    for name in ("digital_hub", "dental_clinic", "west_riverside_hospital"):
        data = json.loads((args.path / f"{name}.volume.json").read_text())
        solution = data["solution"]
        chi, cold = reference(data["inputs"], 2)
        error = abs(solution["chi"] / chi - 1)
        diff = abs(solution["minInsideC"] - cold)
        print(name, chi, cold, error, diff, flush=True)
        if not (error < 0.02 and diff < 0.05 and 0 <= solution["imbalance"] < 1e-6):
            raise ValueError(f"{name} exceeded point bridge regression limits")
