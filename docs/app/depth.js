// Positions are in the shared metre frame. Compute only after the triangle
// intersection or containment test. Never substitute a bounding-box depth.
import { DoubleSide, Ray, Vector3 } from './vendor/geometry.js';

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

// IFC exporters can split each corner by face normal. Weld identical positions
// for the closed-edge test without changing display or BVH indices.
function profile(part) {
  const { indices, positions } = part;

  const points = [],
    vertices = new Map(),
    edges = new Map(),
    normals = [],
    directions = [];
  const welded = new Int32Array(positions.length / 3).fill(-1);
  function vertex(index) {
    if (welded[index] !== -1) return welded[index];
    const p = new Vector3().fromArray(positions, index * 3);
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
    if (normals.length <= 64)
      direction(normals, points[b].clone().sub(points[a]).cross(points[c].clone().sub(points[a])));
  }
  if (normals.length < 3 || !edges.size || [...edges.values()].some((n) => n !== 2)) return null;
  let convex = normals.length <= 64 && directions.length <= 64 && points.length <= 256;
  // Every face plane of a convex solid must support all of its vertices.
  for (let i = 0; convex && i < indices.length; i += 3) {
    const a = points[vertex(indices[i])],
      b = points[vertex(indices[i + 1])],
      c = points[vertex(indices[i + 2])];
    const normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    const offset = normal.dot(a),
      [min, max] = project(points, normal);
    if (min < offset - precision && max > offset + precision) convex = false;
  }
  return {
    points,
    normals,
    directions,
    convex,
    orthogonal:
      normals.length === 3 && normals.every((n) => Math.max(...n.toArray().map(Math.abs)) > 1 - 1e-12),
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

function intervals(part, ray) {
  const hits = part.tree.raycast(ray, DoubleSide).sort((a, b) => a.distance - b.distance);
  const crossings = [];
  for (const hit of hits)
    if (!crossings.length || hit.distance - crossings.at(-1) > 1e-7) crossings.push(hit.distance);
  return crossings.length % 2 ? null : crossings;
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

function sections(left, right, a, b, budget, resolution) {
  let complete = a.orthogonal && b.orthogonal;
  const points = [...a.points, ...b.points];
  const samples = [0, 1, 2].map((k) => {
    const low = Math.max(left.box.min.getComponent(k), right.box.min.getComponent(k));
    const high = Math.min(left.box.max.getComponent(k), right.box.max.getComponent(k));
    const cuts = [
      low,
      ...new Set(points.map((p) => p.getComponent(k)).filter((x) => x > low && x < high)),
      high,
    ].sort((x, y) => x - y);
    if (complete && cuts.length <= 13) return cuts.slice(1).map((x, i) => (x + cuts[i]) / 2);
    complete = false;
    return Array.from({ length: resolution }, (_, i) => low + ((high - low) * (i + 0.5)) / resolution);
  });
  let distance = Infinity;
  for (let k = 0; k < 3; k++) {
    const u = (k + 1) % 3,
      v = (k + 2) % 3;
    const ray = new Ray(new Vector3(), new Vector3().setComponent(k, 1));
    ray.origin.setComponent(k, Math.min(left.box.min.getComponent(k), right.box.min.getComponent(k)) - 1);
    const ranges = [];
    for (const x of samples[u])
      for (const y of samples[v]) {
        if (++budget.rays > sampleLimit) return null;
        ray.origin.setComponent(u, x).setComponent(v, y);
        const one = intervals(left, ray),
          two = intervals(right, ray);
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
function sectionDepth(left, right, a, b, budget) {
  const initial = sections(left, right, a, b, budget, 7);
  if (initial !== null || budget.rays > sampleLimit) return initial;
  const retries = (budget.retries ??= { rays: 0 });
  let previous = null;
  for (const resolution of [15, 31, 63, 127]) {
    if (retries.rays + 3 * resolution * resolution > retryLimit) return null;
    const next = sections(left, right, a, b, retries, resolution);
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
  let method = convex ? 'sat' : 'section';
  let depth = convex ? convexDepth(a, b) : a && b ? sectionDepth(left, right, a, b, budget) : null;
  // Use surface separation for unresolved closed sections, or explicit
  // IFC face sets against a closed partner. Never substitute it for a skipped initial pass.
  const canSeparate = a && b ? budget.rays <= sampleLimit : (a && right.surface) || (b && left.surface);
  if (depth === null && canSeparate) {
    depth = surfaceDepth(left, right, budget);
    method = 'surface';
  }
  if (depth === null) return { mm: null, method: 'unmeasured' };
  return { mm: Math.round(depth * 100000) / 100, method };
}
