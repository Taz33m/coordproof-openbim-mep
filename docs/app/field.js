import { range } from './performance.js';

export const columns = 'timestamp,inside_c,outside_c,flux_w_m2';

// One fixed clock per file, equal intervals. Empty readings remain explicit
// in the record and never contribute zeros to the average.
export function measurements(text) {
  const lines = text.trim().split(/\r?\n/);
  if (lines.shift().trim().toLowerCase() !== columns || lines.length < 2 || lines.length > 50000)
    throw Error('Use the CSV header shown and 2–50,000 samples.');
  let previous,
    step,
    missing = 0,
    omitted = 0;
  const samples = lines.map((line, i) => {
    const row = line.split(',').map((v) => v.trim());
    const stamp = row[0].replace(' ', 'T');
    const date = stamp.length === 16 ? stamp + ':00' : stamp;
    const time = Date.parse(date + 'Z');
    if (
      row.length !== 4 ||
      date.length !== 19 ||
      !Number.isFinite(time) ||
      new Date(time).toISOString().slice(0, 19) !== date
    )
      throw Error('Check the fixed-clock date and four columns at row ' + (i + 2) + '.');
    if (previous != null) {
      const gap = time - previous;
      step = step == null ? gap : Math.min(step, gap);
      if (gap <= 0) throw Error('Use unique timestamps in ascending order.');
    }
    previous = time;
    const values = row.slice(1).map((v, j) => {
      if (!v) return null;
      if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(v)) throw Error('Check row ' + (i + 2) + '.');
      const limit = j === 2 ? 10000 : 150;
      return range(Number(v), -limit, limit, 'Reading at row ' + (i + 2));
    });
    if (values.includes(null)) missing++;
    return { date, time, values };
  });
  for (let i = 1; i < samples.length; i++) {
    const count = (samples[i].time - samples[i - 1].time) / step;
    if (!Number.isInteger(count)) throw Error('Use evenly spaced readings on one clock.');
    omitted += count - 1;
  }
  return { samples, step, missing, omitted };
}

export function verifyField({ samples, step, missing, omitted }, expected, tolerance) {
  if (expected != null) range(expected, 0.001, 100, 'Reference U');
  range(tolerance, 0, 100, 'Tolerance (%)');
  const first = samples[0],
    last = samples.at(-1);
  const duration = last.time - first.time + step,
    day = 86400000;
  const reasons = [];
  function average(start, end) {
    let sumQ = 0,
      sumT = 0,
      n = 0;
    for (const { time, values } of samples) {
      if (time < start || time >= end || values.includes(null)) continue;
      const [inside, outside, q] = values;
      sumQ += q;
      sumT += inside - outside;
      n++;
    }
    return { q: sumQ, t: sumT, n, u: n && Math.abs(sumT / n) >= 1 ? sumQ / sumT : null };
  }
  const full = average(first.time, last.time + step);
  const { q: flux, t: delta, n: count } = full;
  if (!count) throw Error('No complete readings.');
  const meanDeltaK = delta / count;
  if (missing || omitted) reasons.push(missing + ' incomplete rows and ' + omitted + ' missing intervals');
  if (step > 3600000) reasons.push('interval over one hour');
  if (duration < 3 * day) reasons.push('less than 72 hours');
  if (duration % day) reasons.push('incomplete daily cycle');
  if (Math.abs(meanDeltaK) < 5) reasons.push('mean temperature difference below 5 K');
  if (!(full.u > 0)) reasons.push('check heat-flow direction and temperature difference');
  // Compare equally long, disjoint windows. Check the middle third too,
  // since the first and final portions alone can hide a temporary shift.
  const end = last.time + step;
  const previousDay = average(end - 2 * day, end - day).u;
  const finalDay = average(end - day, end).u;
  const driftPct = previousDay > 0 && finalDay > 0 ? Math.abs(finalDay / previousDay - 1) * 100 : null;
  const span = duration / 3;
  const thirds = [0, 1, 2].map((i) => average(first.time + i * span, first.time + (i + 1) * span).u);
  const windowPct = thirds.every((value) => value > 0)
    ? (Math.max(...thirds) / Math.min(...thirds) - 1) * 100
    : null;
  if (driftPct == null || driftPct > 5 + 1e-10) reasons.push('final two days differ or lack evidence');
  if (windowPct == null || windowPct > 5 + 1e-10) reasons.push('three periods differ or lack evidence');
  const u = full.u > 0 ? full.u : null;
  const deviationPct = u && expected != null ? (u / expected - 1) * 100 : null;
  const status = reasons.length
    ? 'Inconclusive'
    : expected == null
      ? 'No reference'
      : Math.abs(deviationPct) <= tolerance + 1e-10
        ? 'Within tolerance'
        : 'Outside tolerance';
  return {
    status,
    reasons,
    first: first.date,
    last: last.date,
    intervalSeconds: step / 1000,
    hours: duration / 3600000,
    valid: count,
    missing,
    omitted,
    meanDeltaK,
    meanFlux: flux / count,
    u,
    driftPct,
    windowPct,
    deviationPct,
  };
}
