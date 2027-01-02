// Positions are in the shared metre frame. Compute only after the triangle
// intersection or containment test. Never substitute a bounding-box depth.
import { Matrix4, Vector3 } from './vendor/geometry.js';

import { surfaceDepth } from './surface.js';
const precision = 0.000005; // 0.005 mm, half a displayed unit
const profiles = new Map();
// Leave room for an initial 7x7 pass along each axis at the 20,000 pair limit.
// Refinements get their own, much smaller budget per revision.
const sampleLimit = 4000000,
  retryLimit = 500000;

function direction(list, v) {
  if (v.lengthSq() < 1e-22) return;
  v.normalize();
  if (!list.some((axis) => Math.abs(axis.dot(v)) > 1 - 1e-12)) list.push(v);
}

// World positions are float32, so a corner 100 m from the shared origin can be
// off by 0.004 mm. Place the local mesh in double precision instead and return
// a bound on the rounding that remains in each point.
function placed(part) {
  const { geometry, matrix } = part.source ?? {};
  const positions = geometry?.positions ?? part.positions;
  const transform = geometry && new Matrix4().fromArray(matrix);
  const point = (index) => {
    const p = new Vector3().fromArray(positions, index * 3);
    return transform ? p.applyMatrix4(transform) : p;
  };
  let extent = 0;
  for (const value of positions) extent = Math.max(extent, Math.abs(value));
  return { point, rounding: extent * 2 ** -23 * (transform?.getMaxScaleOnAxis() ?? 1) };
}

// Rounding tilts the plane of a sliver far more than that of a compact
// triangle. Scale the allowance by the barycentric weights at each vertex, so
// only a distance that rounding cannot explain counts as being off the plane.
function supports([a, b, c], points, rounding) {
  const u = b.clone().sub(a),
    v = c.clone().sub(a);
  const normal = u.clone().cross(v),
    area = normal.length();
  if (!area) return true;
  normal.divideScalar(area);
  const offset = normal.dot(a),
    w = new Vector3();
  let above = false,
    below = false;
  for (const p of points) {
    const distance = normal.dot(p) - offset;
    if (Math.abs(distance) <= precision) continue;
    w.copy(p).sub(a);
    const s = w.clone().cross(v).dot(normal) / area,
      t = u.clone().cross(w).dot(normal) / area;
    const weight = 1 + Math.abs(1 - s - t) + Math.abs(s) + Math.abs(t);
    if (Math.abs(distance) <= precision + rounding * weight) continue;
    if (distance > 0) above = true;
    else below = true;
    if (above && below) return false;
  }
  return true;
}

// IFC exporters can split each corner by face normal. Weld identical positions
// for the closed-edge test without changing display or BVH indices.
function profile(part) {
  const { indices, positions } = part;
  const { point, rounding } = placed(part);
  // Sampling reads these too. At 64 m a float32 corner can be 0.004 mm off,
  // enough to close the gap between two faces that only touch.
  const exact = new Float64Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) point(i / 3).toArray(exact, i);
  const points = [],
    vertices = new Map(),
    edges = new Map(),
    normals = [],
    directions = [];
  let aligned = true;
  const welded = new Int32Array(positions.length / 3).fill(-1);
  function vertex(index) {
    if (welded[index] !== -1) return welded[index];
    const p = new Vector3().fromArray(exact, index * 3);
    const key = p.toArray().join(',');
    if (!vertices.has(key)) vertices.set(key, points.push(p) - 1);
    return (welded[index] = vertices.get(key));
  }
  for (let i = 0; i < indices.length; i += 3) {
    const a = vertex(indices[i]),
      b = vertex(indices[i + 1]),
      c = vertex(indices[i + 2]);
    if (a === b || b === c || c === a) continue;
    for (const [j, k] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      const key = Math.min(j, k) * indices.length + Math.max(j, k);
      edges.set(key, (edges.get(key) ?? 0) + 1);
      if (directions.length <= 64) direction(directions, points[j].clone().sub(points[k]));
    }
    if (normals.length <= 64 || aligned) {
      const one = points[a],
        two = points[b],
        three = points[c];
      const n = two.clone().sub(one).cross(three.clone().sub(one));
      if (normals.length <= 64) direction(normals, n);
      else n.normalize();
      // Float32 rounding can split the normal of one flat face into several
      // near-parallel directions. Test the actual variation of each facet
      // along its dominant normal. Allow half a displayed unit at each end.
      if (aligned && n.lengthSq() > 1e-22) {
        const axis = Math.abs(n.x) > Math.abs(n.y) ? 'x' : 'y';
        const k = Math.abs(n.z) > Math.abs(n[axis]) ? 'z' : axis;
        aligned =
          Math.abs(n[k]) > 1 - 1e-9 &&
          Math.max(one[k], two[k], three[k]) - Math.min(one[k], two[k], three[k]) <= 2 * precision;
      }
    }
  }
  if (normals.length < 3 || !edges.size || [...edges.values()].some((n) => n !== 2)) return null;
  let convex = normals.length <= 64 && directions.length <= 64 && points.length <= 256;
  // Every face plane of a convex solid must support all of its vertices.
  for (let i = 0; convex && i < indices.length; i += 3) {
    const corners = [0, 1, 2].map((j) => points[vertex(indices[i + j])]);
    convex = supports(corners, points, rounding);
  }
  return {
    points,
    exact,
    range: [0, 1, 2].map((k) => project(points, new Vector3().setComponent(k, 1))),
    normals,
    directions,
    convex,
    orthogonal:
      aligned ||
      (normals.length === 3 && normals.every((n) => Math.max(...n.toArray().map(Math.abs)) > 1 - 1e-12)),
  };
}
function shape(part) {
  if (part.indices.length > 3 * 2048) return null;
  // Move hits to the end of the map so a frequently tested beam stays
  // resident even when it crosses more than 256 different parts.
  // Avoid retaining the placed mesh or its tree after the world cache evicts it.
  const key = (part.profileKey ??= {});
  const entry = profiles.has(key) ? profiles.get(key) : profile(part);
  profiles.delete(key);
  if (profiles.size >= 256) profiles.delete(profiles.keys().next().value);
  profiles.set(key, entry);
  return entry;
}
function project(points, axis) {
  let lo = Infinity,
    hi = -Infinity;
  for (const point of points) {
    const d = point.dot(axis);
    lo = Math.min(lo, d);
    hi = Math.max(hi, d);
  }
  return [lo, hi];
}

// Separating-axis theorem. Test both translations along each face normal
// and edge cross product. Intersection width alone fails for containment.
function convexDepth(a, b) {
  let distance = Infinity;
  function test(axis) {
    const [al, ah] = project(a.points, axis),
      [bl, bh] = project(b.points, axis);
    distance = Math.min(distance, ah - bl, bh - al);
  }
  for (const normal of [...a.normals, ...b.normals]) test(normal);
  const axis = new Vector3();
  for (const left of a.directions)
    for (const right of b.directions) {
      axis.crossVectors(left, right);
      if (axis.lengthSq() > 1e-12) test(axis.normalize());
    }
  return Math.max(distance, 0);
}

// Cast a whole grid of parallel rays together. Project each triangle once
// and test only sample centres inside its footprint. Signed areas give
// both the inside test and the barycentric height along the ray.
function grid(p, indices, k, xs, ys) {
  const u = (k + 1) % 3,
    v = (k + 2) % 3;
  const result = Array.from({ length: xs.length * ys.length }, () => []);
  let hits = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const a = 3 * indices[i],
      b = 3 * indices[i + 1],
      c = 3 * indices[i + 2];
    const x0 = p[a + u],
      x1 = p[b + u],
      x2 = p[c + u];
    const minX = Math.min(x0, x1, x2),
      maxX = Math.max(x0, x1, x2);
    if (minX > xs[xs.length - 1] || maxX < xs[0]) continue;
    const y0 = p[a + v],
      y1 = p[b + v],
      y2 = p[c + v];
    const minY = Math.min(y0, y1, y2),
      maxY = Math.max(y0, y1, y2);
    if (minY > ys[ys.length - 1] || maxY < ys[0]) continue;
    for (let j = 0; j < xs.length && xs[j] <= maxX; j++) {
      const x = xs[j];
      if (x < minX) continue;
      const ax = x0 - x,
        bx = x1 - x,
        cx = x2 - x;
      for (let n = 0; n < ys.length && ys[n] <= maxY; n++) {
        const y = ys[n];
        if (y < minY) continue;
        const ay = y0 - y,
          by = y1 - y,
          cy = y2 - y;
        const w0 = bx * cy - by * cx,
          w1 = cx * ay - cy * ax,
          w2 = ax * by - ay * bx;
        if ((w0 < 0 || w1 < 0 || w2 < 0) && (w0 > 0 || w1 > 0 || w2 > 0)) continue;
        const det = w0 + w1 + w2;
        if (det === 0) continue;
        if (++hits > 131072) return null;
        result[j * ys.length + n].push((w0 * p[a + k] + w1 * p[b + k] + w2 * p[c + k]) / det);
      }
    }
  }
  return result;
}

function intervals(hits) {
  hits.sort((a, b) => a - b);
  let count = 0;
  for (const height of hits) if (!count || height - hits[count - 1] > 1e-7) hits[count++] = height;
  hits.length = count;
  return count % 2 ? null : hits;
}

// For a closed concave mesh, a line cuts each solid into zero or more
// intervals. Each pair forbids a range of translations along that line.
// Merge those ranges to find the nearest exit from the union containing 0.
function exitDistance(ranges) {
  let start = Infinity,
    end = -Infinity;
  ranges.sort((a, b) => a[0] - b[0]);
  for (const [lo, hi] of ranges) {
    if (lo >= end - precision) {
      if (start < -precision && end > precision) break;
      start = lo;
      end = hi;
    } else end = Math.max(end, hi);
  }
  return start < -precision && end > precision ? Math.min(-start, end) : 0;
}

function sections(left, right, a, b, budget, resolution, sample, coalesce = false) {
  let complete = a.orthogonal && b.orthogonal;
  const points = complete ? [...a.points, ...b.points] : [];
  const samples = [0, 1, 2].map((k) => {
    const low = Math.max(a.range[k][0], b.range[k][0]);
    const high = Math.min(a.range[k][1], b.range[k][1]);
    const cuts = [
      low,
      ...new Set(points.map((p) => p.getComponent(k)).filter((x) => x > low && x < high)),
      high,
    ].sort((x, y) => x - y);
    // A sample in a sub-resolution sliver can graze an edge and give an
    // odd crossing count. Merge those cuts only on the second pass.
    if (complete && coalesce) {
      for (let i = cuts.length - 2; i > 0; i--) {
        if (cuts[i] - cuts[i - 1] <= 2 * precision || high - cuts[i] <= 2 * precision) cuts.splice(i, 1);
      }
    }
    if (complete && cuts.length <= 13) return cuts.slice(1).map((x, i) => (x + cuts[i]) / 2);
    complete = false;
    return Array.from({ length: resolution }, (_, i) => low + ((high - low) * (i + 0.5)) / resolution);
  });
  sample.complete = complete;
  let distance = Infinity;
  for (let k = 0; k < 3; k++) {
    const u = (k + 1) % 3,
      v = (k + 2) % 3;
    const count = samples[u].length * samples[v].length;
    if (budget.rays + count > sampleLimit) {
      budget.rays = sampleLimit + 1;
      return null;
    }
    budget.rays += count;
    const first = grid(a.exact, left.indices, k, samples[u], samples[v]),
      second = grid(b.exact, right.indices, k, samples[u], samples[v]);
    if (!first || !second) return null;
    const ranges = [];
    for (let point = 0; point < count; point++) {
      const one = intervals(first[point]),
        two = intervals(second[point]);
      if (!one || !two) return null;
      for (let i = 0; i < one.length; i += 2)
        for (let j = 0; j < two.length; j += 2) {
          if (ranges.length >= 32768) return null;
          ranges.push([two[j] - one[i + 1], two[j + 1] - one[i]]);
        }
    }
    const depth = exitDistance(ranges);
    if (depth === 0 && !complete) return null;
    distance = Math.min(distance, depth);
  }
  return distance;
}

// A coarse grid can miss an entire flange on a long diagonal beam. Only
// refine inconclusive closed solids. Require two positive estimates within
// 0.1 mm with a separate per-revision cap so retries cannot starve other pairs.
function sectionDepth(left, right, a, b, budget, sample) {
  // Flush faces can differ by a few micrometres after rounding. Sampling
  // inside such a sliver measures how far a door must move to leave its frame,
  // although nothing overlaps. Merge those cuts first. An overlap that is
  // nowhere wider than two precision steps is a contact.
  if (a.orthogonal && b.orthogonal) {
    const merged = sections(left, right, a, b, budget, 7, sample, true);
    if (merged > 0 || budget.rays > sampleLimit) return merged;
    if (merged === 0 && sample.complete) {
      // The merged result is already conclusive. This pass only looks for a
      // thin overlap to show. It is often inconclusive, because rays inside a
      // sliver graze edges. Returning null then sends flush doors to the
      // surface estimate, which reports the way out of the opening.
      const thin = sections(left, right, a, b, budget, 7, sample);
      sample.complete = true;
      return thin !== null && thin <= 2 * precision ? thin : 0;
    }
  }
  const initial = sections(left, right, a, b, budget, 7, sample);
  if (initial !== null || budget.rays > sampleLimit) return initial;
  const retries = (budget.retries ??= { rays: 0 });
  let previous = null;
  for (const resolution of [15, 31, 63, 127]) {
    if (retries.rays + 3 * resolution * resolution > retryLimit) return null;
    const next = sections(left, right, a, b, retries, resolution, sample);
    if (next > 0 && previous > 0 && Math.abs(next - previous) <= 0.0001) return next;
    previous = next;
  }
  return null;
}

export function measure(left, right, budget) {
  const a = shape(left),
    b = shape(right);
  const convex = a?.convex && b?.convex;
  if (convex) {
    budget.projections +=
      (a.normals.length + b.normals.length + a.directions.length * b.directions.length) *
      (a.points.length + b.points.length);
    if (budget.projections > 100000000)
      throw Error('Too much geometry for depth calculations. Choose a narrower scope.');
  }
  const sample = {};
  let method = convex ? 'sat' : 'section';
  let depth = convex ? convexDepth(a, b) : a && b ? sectionDepth(left, right, a, b, budget, sample) : null;
  // A small positive sample can be as misleading as an empty one. A curved
  // edge can peak between grid lines. Check shallow sections against the
  // full triangle surfaces, independent of the adjustable review threshold.
  // If that check runs out of work, retain the pair for manual review.
  if (method === 'section' && depth > 0 && depth <= 0.0002 && !sample.complete) {
    depth = surfaceDepth(left, right, budget);
    method = 'surface';
    if (depth === null) return { mm: null, method: 'unmeasured' };
  }
  // A declared solid can still have seams after tessellation. For the
  // surface estimate require a known representation on both sides and
  // at least one solid. Two open sheets have no defined inside.
  const supported = (a || left.kind) && (b || right.kind);
  const solid = a || b || left.kind === 'solid' || right.kind === 'solid';
  if (depth === null && supported && solid && (!(a && b) || budget.rays <= sampleLimit)) {
    depth = surfaceDepth(left, right, budget);
    method = 'surface';
  }
  if (depth === null) return { mm: null, method: 'unmeasured' };
  return { mm: Math.round(depth * 100000) / 100, method };
}
