import { range, validatePanel } from './performance.js';

// Cell-centred finite volumes. Symmetric centred rectangular inclusion, so
// only x through thickness, y >= 0 and z >= 0 need to be solved. Both cut
// planes and the outer perimeter are insulated. All dimensions in metres.
const coreCells = 8;
function axis(mm) {
  const half = mm / 2000,
    steps = 30;
  const core = half
    ? Array.from({ length: coreCells }, (_, i) => (half * (2 * (coreCells - i) - 1)) / coreCells ** 2)
    : [];
  return core.concat(Array.from({ length: steps }, (_, i) => ((2 * i + 1) * (0.5 - half)) / steps ** 2));
}

// The negative off-diagonals are stored as positive conductances on the
// three backward faces. A zero halo avoids branches in both triangular
// passes and the matrix product. IC(0) has the same sparsity on this grid.
async function solve({ n, plane, row, g, d, b, t }, active) {
  const end = plane + n;
  const [gx, gy, gz] = g;
  const vector = () => new Float64Array(n + 2 * plane);
  const inv = vector(),
    r = vector(),
    p = vector(),
    q = vector();
  function product(x, i) {
    return (
      d[i] * x[i] -
      gx[i] * x[i - plane] -
      gy[i] * x[i - row] -
      gz[i] * x[i - 1] -
      gx[i + plane] * x[i + plane] -
      gy[i + row] * x[i + row] -
      gz[i + 1] * x[i + 1]
    );
  }
  let norm = 0,
    residual = 0,
    previous = 0;
  for (let i = plane; i < end; i++) {
    inv[i] = 1 / (d[i] - gx[i] ** 2 * inv[i - plane] - gy[i] ** 2 * inv[i - row] - gz[i] ** 2 * inv[i - 1]);
    r[i] = b[i] - product(t, i);
    norm += b[i] ** 2;
    residual += r[i] ** 2;
  }
  let last = performance.now();
  for (let step = 0; step <= 1800; step++) {
    if (residual <= norm * 1e-20) return step;
    if (performance.now() - last > 24) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (!active()) throw Error('Calculation cancelled.');
      last = performance.now();
    }
    for (let i = plane; i < end; i++)
      q[i] = (r[i] + gx[i] * q[i - plane] + gy[i] * q[i - row] + gz[i] * q[i - 1]) * inv[i];
    let rho = 0;
    for (let i = end - 1; i >= plane; i--) {
      q[i] += inv[i] * (gx[i + plane] * q[i + plane] + gy[i + row] * q[i + row] + gz[i + 1] * q[i + 1]);
      rho += r[i] * q[i];
    }
    const beta = step ? rho / previous : 0;
    for (let i = plane; i < end; i++) p[i] = q[i] + beta * p[i];
    let denom = 0;
    for (let i = plane; i < end; i++) {
      q[i] = product(p, i);
      denom += p[i] * q[i];
    }
    const alpha = rho / denom;
    if (!Number.isFinite(alpha)) break;
    residual = 0;
    for (let i = plane; i < end; i++) {
      t[i] += alpha * p[i];
      r[i] -= alpha * q[i];
      residual += r[i] ** 2;
    }
    previous = rho;
  }
  throw Error('3D solve did not converge. Check dimensions and material contrast.');
}

export async function volume(inputs, active = () => true) {
  validatePanel(inputs);
  const { layers, inside, outside, rsi, rse, bridgeMm, bridgeHeight, bridgeK, bridgeLayer = -1 } = inputs;
  if (bridgeMm) range(bridgeHeight, 0.1, 500, 'Bridge height (mm)');
  const dy = axis(bridgeMm),
    dz = axis(bridgeMm ? bridgeHeight : 0);
  const dx = [],
    material = [];
  let resistance = rsi + rse;
  for (const [index, layer] of layers.entries()) {
    const count = Math.max(3, Math.ceil(layer.mm / 4));
    resistance += layer.mm / 1000 / layer.k;
    for (let i = 0; i < count; i++) {
      dx.push((layer.mm / 2000) * (Math.cos((Math.PI * i) / count) - Math.cos((Math.PI * (i + 1)) / count)));
      material.push(index);
    }
  }
  if (dx.length > 160) throw Error('3D mesh exceeds 160 cells through thickness. Simplify the layers.');
  const u = 1 / resistance,
    row = dz.length,
    plane = dy.length * row,
    n = dx.length * plane;
  const vector = () => new Float64Array(n + 2 * plane);
  const g = [vector(), vector(), vector()],
    d = vector(),
    b = vector(),
    t = vector(),
    k = vector();
  const exit = new Float64Array(plane);
  function face(i, axis, offset, area, width, other) {
    const value = (2 * area) / (width / k[i] + other / k[i - offset]);
    g[axis][i] = value;
    d[i] += value;
    d[i - offset] += value;
  }
  let fromInside = rsi;
  for (const [x, w] of dx.entries()) {
    const layer = material[x],
      plain = layers[layer].k;
    const replace = bridgeMm > 0 && (bridgeLayer === -1 || layer === bridgeLayer);
    for (const [y, h] of dy.entries())
      for (const [z, l] of dz.entries()) {
        const j = y * row + z,
          i = (x + 1) * plane + j;
        k[i] = replace && y < coreCells && z < coreCells ? bridgeK : plain;
        t[i] = 1 - u * (fromInside + (0.5 * w) / plain);
        if (x) face(i, 0, plane, h * l, w, dx[x - 1]);
        else {
          b[i] = (h * l) / (rsi + (0.5 * w) / k[i]);
          d[i] += b[i];
        }
        if (y) face(i, 1, row, w * l, h, dy[y - 1]);
        if (z) face(i, 2, 1, w * h, l, dz[z - 1]);
        if (x === dx.length - 1) {
          exit[j] = (h * l) / (rse + (0.5 * w) / k[i]);
          d[i] += exit[j];
        }
      }
    fromInside += w / plain;
  }
  const iterations = await solve({ n, plane, row, g, d, b, t }, active);
  const delta = inside - outside,
    surfaceC = [];
  let inlet = 0,
    outlet = 0;
  for (let j = 0; j < plane; j++) {
    const power = b[j + plane] * (1 - t[j + plane]);
    inlet += power;
    outlet += exit[j] * t[n + j];
    surfaceC.push(inside - (delta * rsi * power) / (dy[Math.floor(j / row)] * dz[j % row]));
  }
  const imbalance = Math.abs(inlet - outlet) / inlet;
  if (!(inlet > 0 && imbalance < 1e-6)) throw Error('3D heat balance failed. Check the layers.');
  const l3d = 4 * inlet;
  return {
    u,
    l3d,
    chi: l3d - u,
    watts: l3d * delta,
    iterations,
    imbalance,
    minInsideC: Math.min(...surfaceC),
    maxInsideC: Math.max(...surfaceC),
    field: {
      dx,
      dy,
      dz,
      domain: 'centred quarter, x/y/z, z fastest',
      surfaceC,
      temperatures: Array.from(t.subarray(plane, n + plane), (v) => outside + v * delta),
    },
  };
}

export function slice({ dx, dy, dz, temperatures }, z) {
  const values = [];
  for (let x = 0; x < dx.length; x++) {
    const half = dy.map((_, y) => temperatures[(x * dy.length + y) * dz.length + z]);
    values.push(...half.slice().reverse(), ...half);
  }
  return { dx, dy: [...dy].reverse().concat(dy), temperatures: values };
}
