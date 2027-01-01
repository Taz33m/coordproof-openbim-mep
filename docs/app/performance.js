// Steady 2D conduction per metre of junction. X runs from inside to outside,
// Y across a one-metre strip with insulated edges. Solve a unit temperature
// difference, then scale to the specified temperatures.
export function range(x, lo, hi, field) {
  if (!Number.isFinite(x) || x < lo || x > hi)
    throw Error(field + ' must be between ' + lo + ' and ' + hi + '.');
  return x;
}

// SPD conductance matrix, lower band only. Fixed grid limits bound memory and
// runtime. Cholesky avoids iteration tolerances for thin, conductive strips.
function solve(a, b, stride) {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    const p = i * stride;
    const left = Math.max(0, i - stride + 1);
    for (let j = left; j <= i; j++) {
      const q = j * stride;
      let v = a[p + i - j];
      for (let k = left; k < j; k++) v -= a[p + i - k] * a[q + j - k];
      if (j === i) {
        if (!(v > 0)) throw Error('Unstable section. Check the material inputs.');
        a[p] = Math.sqrt(v);
      } else {
        a[p + i - j] = v / a[q];
        b[i] -= a[p + i - j] * b[j];
      }
    }
    b[i] /= a[p];
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let j = i + 1; j < Math.min(n, i + stride); j++) b[i] -= a[j * stride + j - i] * b[j];
    b[i] /= a[i * stride];
  }
}

export function validatePanel({ layers, inside, outside, rsi, rse, bridgeMm, bridgeK, bridgeLayer = -1 }) {
  range(inside, -100, 100, 'Inside °C');
  range(outside, -100, 100, 'Outside °C');
  range(rsi, 0.001, 2, 'Inside film resistance');
  range(rse, 0.001, 2, 'Outside film resistance');
  range(bridgeMm, 0, 500, 'Strip width (mm)');
  if (bridgeMm > 0) {
    range(bridgeMm, 0.1, 500, 'Strip width (mm)');
    range(bridgeK, 0.001, 500, 'Strip conductivity');
  }
  if (!layers.length || layers.length > 16) throw Error('Use 1–16 layers.');
  if (!Number.isInteger(bridgeLayer) || bridgeLayer < -1 || bridgeLayer >= layers.length)
    throw Error('Choose a valid strip layer.');
  for (const [i, l] of layers.entries()) {
    range(l.mm, 0.01, 2000, 'Layer ' + (i + 1) + ' thickness (mm)');
    range(l.k, 0.001, 500, 'Layer ' + (i + 1) + ' conductivity (W/mK)');
  }
}

export function section(inputs) {
  validatePanel(inputs);
  const { layers, inside, outside, rsi, rse, bridgeMm, bridgeK, bridgeLayer = -1 } = inputs;
  const dx = [],
    dy = [],
    k = [];
  const strip = bridgeMm / 1000;
  // Keep all material interfaces on grid faces. Grade laterally toward
  // the strip where the largest surface temperature gradients occur.
  const flankCount = 40;
  const flank = Array.from(
    { length: flankCount },
    (_, i) => (((i + 1) ** 2 - i ** 2) * (1 - strip)) / 2 / flankCount ** 2,
  );
  dy.push(...flank.slice().reverse());
  if (strip) dy.push(...Array(16).fill(strip / 16));
  dy.push(...flank);
  const ny = dy.length;
  let resistance = rsi + rse;
  for (const [i, l] of layers.entries()) {
    const cells = Math.min(88, Math.max(3, Math.ceil(l.mm / 3)));
    resistance += l.mm / 1000 / l.k;
    for (let h = 0; h < cells; h++) {
      dx.push(l.mm / 1000 / cells);
      for (let j = 0; j < ny; j++)
        k.push(
          (bridgeLayer === -1 || bridgeLayer === i) && j >= flankCount && j < ny - flankCount ? bridgeK : l.k,
        );
    }
  }
  if (dx.length > 256) throw Error('Use a thinner section or combine similar layers.');
  const n = k.length,
    stride = ny + 1;
  const a = new Float64Array(n * stride),
    t = new Float64Array(n);
  const hot = [],
    cold = [];
  function link(i, j, conductance) {
    a[i * stride] += conductance;
    a[j * stride] += conductance;
    a[i * stride + i - j] = -conductance;
  }
  for (const [x, w] of dx.entries()) {
    for (const [y, h] of dy.entries()) {
      const i = x * ny + y;
      if (x) link(i, i - ny, (2 * h) / (w / k[i] + dx[x - 1] / k[i - ny]));
      else {
        const g = h / (rsi + w / 2 / k[i]);
        hot.push(g);
        a[i * stride] += g;
        t[i] = g;
      }
      if (y) link(i, i - 1, (2 * w) / (h / k[i] + dy[y - 1] / k[i - 1]));
      if (x === dx.length - 1) {
        const g = h / (rse + w / 2 / k[i]);
        cold.push(g);
        a[i * stride] += g;
      }
    }
  }
  solve(a, t, stride);
  const inlet = hot.reduce((s, g, i) => s + g * (1 - t[i]), 0);
  const outlet = cold.reduce((s, g, i) => s + g * t[n - ny + i], 0);
  const imbalance = Math.abs(inlet - outlet) / inlet;
  if (!(inlet > 0 && imbalance < 1e-6)) throw Error('Energy balance failed. Check section dimensions.');
  const delta = inside - outside;
  const surface = hot.map((g, i) => inside - (delta * rsi * g * (1 - t[i])) / dy[i]);
  return {
    u: 1 / resistance,
    l2d: inlet,
    psi: inlet - 1 / resistance,
    wattsPerMetre: inlet * delta,
    minInsideC: Math.min(...surface),
    maxInsideC: Math.max(...surface),
    imbalance,
    field: { dx, dy, temperatures: Array.from(t, (v) => outside + v * delta) },
  };
}

// Include only explicitly exterior, measured panels with a stated U-value.
// Unmodeled openings, adjacent surfaces and junction corrections are out of scope.
export function transmission(schedule, delta, revision = 'current') {
  range(delta, -200, 200, 'Temperature difference');
  let hosts = 0,
    used = 0,
    area = 0,
    h = 0;
  for (const row of schedule) {
    const a = row[revision];
    if (!a?.external) continue;
    hosts++;
    if (!(a.areaM2 > 0 && a.u > 0) || !Number.isFinite(a.areaM2 * a.u)) continue;
    used++;
    area += a.areaM2;
    h += a.areaM2 * a.u;
  }
  return { hosts, used, area, h: used ? h : null, watts: used ? h * delta : null };
}

export function readings(text) {
  const lines = text.trim().split(/\r?\n/);
  if (/^pressure(?:_pa)?[,\t ]+flow$/i.test(lines[0])) lines.shift();
  if (!lines.length || lines.length > 100) throw Error('Enter 1–100 pressure and flow pairs.');
  return lines.map((s, i) => {
    const pair = s.trim().split(/\s*[,\t]\s*| +/);
    if (pair.length !== 2 || pair.some((v) => !/^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(v)))
      throw Error('Expected two numbers on reading ' + (i + 1) + '.');
    return pair.map(Number);
  });
}

// Already corrected fan flow and building pressure from one test direction.
// Quality gates here are screening rules, not a test or compliance standard.
export function leakage({ points, units, volume, target }) {
  range(volume, 0.01, 1e9, 'Test volume');
  range(target, 0.001, 1000, 'Target ACH50');
  if (!['si', 'us'].includes(units)) throw Error('Select SI or US units.');
  if (!points.length || points.length > 100) throw Error('Enter 1–100 readings.');
  const sign = Math.sign(points[0][0]);
  for (const [p, q] of points) {
    range(Math.abs(p), 1, 1000, 'Absolute pressure (Pa)');
    range(q, 0.001, 1e9, 'Flow');
    if (Math.sign(p) !== sign) throw Error('Use one pressure direction per test.');
  }
  let q50,
    fit = null;
  if (points.length === 1) {
    if (Math.abs(points[0][0]) !== 50) throw Error('A single reading must be at +50 or −50 Pa.');
    q50 = points[0][1];
  } else {
    const pressures = points.map(([p]) => Math.abs(p));
    const low = Math.min(...pressures),
      high = Math.max(...pressures);
    if (
      new Set(pressures).size !== points.length ||
      points.length < 5 ||
      high - low < 25 ||
      low > 50 ||
      high < 50
    )
      throw Error(
        'Use at least 5 distinct pressures spanning 25 Pa or more and including or bracketing 50 Pa.',
      );
    const logs = points.map(([p, q]) => [Math.log(Math.abs(p) / 50), Math.log(q)]);
    const mean = (f) => logs.reduce((s, p) => s + f(...p), 0) / logs.length;
    const mx = mean((x) => x),
      my = mean((_, y) => y);
    const xx = mean((x) => (x - mx) ** 2),
      yy = mean((_, y) => (y - my) ** 2),
      xy = mean((x, y) => (x - mx) * (y - my));
    const exponent = xy / xx;
    const r2 = yy > 0 ? Math.min(1, (xy * xy) / (xx * yy)) : 0;
    if (exponent < 0.5 - 1e-10 || exponent > 1 + 1e-10 || r2 < 0.98)
      throw Error('Inconclusive fit. Check flow exponent (0.5–1) and log R² (at least 0.98).');
    q50 = Math.exp(my - exponent * mx);
    fit = { exponent, r2 };
  }
  const ach50 = (q50 * (units === 'us' ? 60 : 1)) / volume;
  return { q50, ach50, fit, withinTarget: ach50 <= target + 1e-12 * Math.max(ach50, target) };
}
