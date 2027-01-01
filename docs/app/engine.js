// Both revisions share one metre-based frame. Element IDs, never names or
// geometry hashes, determine whether a pair persisted.
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  MeshBVH,
  Ray,
  Vector3,
} from './vendor/geometry.js';

import { placementCache } from './placement.js';
import { measure } from './depth.js';
const epsilon = 0.000005; // Half a 0.01 mm measurement unit
const axes = ['x', 'y', 'z'];
const directions = [
  [1, 0.317, 0.159],
  [-0.492, 1, 0.263],
  [0.117, -0.379, 1],
].map((v) => new Vector3(...v).normalize());

function bvh(part) {
  if (!part.tree) {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(part.positions, 3));
    geometry.setIndex(new BufferAttribute(part.indices, 1));
    geometry.boundingBox = part.box;
    geometry.boundsTree = part.tree = new MeshBVH(geometry);
  }
  return part.tree;
}

// Web-IFC may put disconnected solids in one mesh. Union triangles by
// shared indices. Split normals may create extra probes, never fewer.
// Keep the lowest referenced index of each component independent of BVH order.
function representatives(part) {
  if (part.probes) return part.probes;
  const parents = new Int32Array(part.positions.length / 3).fill(-1);
  function root(index) {
    if (parents[index] === -1) parents[index] = index;
    while (parents[index] !== index) {
      parents[index] = parents[parents[index]];
      index = parents[index];
    }
    return index;
  }
  for (let i = 0; i < part.indices.length; i += 3) {
    const a = root(part.indices[i]),
      b = root(part.indices[i + 1]),
      c = root(part.indices[i + 2]);
    parents[a] = parents[b] = parents[c] = Math.min(a, b, c);
  }
  return (part.probes = parents.filter((parent, index) => parent === index));
}

// After rejecting surface intersections each closed component is either
// inside or outside. Its siblings need not fit in the other mesh's bounds.
function inside(inner, outer, budget) {
  const p = new Vector3();
  for (const index of representatives(inner)) {
    if (++budget.probes > 2000000) throw Error('Too many mesh components. Compare a smaller zone.');
    p.fromArray(inner.positions, index * 3);
    if (!outer.box.containsPoint(p)) continue;
    const enclosed = directions.every((direction) => {
      const hits = bvh(outer).raycast(new Ray(p, direction), DoubleSide);
      hits.sort((a, b) => a.distance - b.distance);
      const unique = hits.filter((hit, i) => !i || hit.distance - hits[i - 1].distance > 1e-7);
      return unique.length % 2 === 1;
    });
    if (enclosed) return true;
  }
  return false;
}

function overlap(a, b) {
  return axes.every((k) => Math.min(a.max[k], b.max[k]) - Math.max(a.min[k], b.min[k]) > epsilon);
}

// A slab triangle can span the boxes of thousands of small fittings.
// Reject it against the whole fitting before descending its BVH, then
// test only the triangles in leaves crossed by the actual slab face.
function crosses(a, b, trace) {
  const box = a.geometry.boundingBox;
  let face,
    found = false;
  const inner = {
    intersectsBounds: (bounds) => bounds.intersectsTriangle(face),
    intersectsTriangle: (tri) => {
      if (!trace) return face.intersectsTriangle(tri);
      if (face.intersectsTriangle(tri, trace.segment, true)) {
        found = true;
        trace.record();
      }
      return false;
    },
  };
  return (
    b.shapecast({
      intersectsBounds: (bounds) => bounds.intersectsBox(box),
      intersectsTriangle: (tri) => {
        if (!box.intersectsTriangle(tri)) return false;
        face = tri;
        return a.shapecast(inner);
      },
    }) || found
  );
}
function penetration(a, b, budget, trace) {
  let deepest;
  for (const first of a.parts)
    for (const second of b.parts) {
      if (++budget.checks > 1000000) throw Error('Too many candidate meshes. Use a smaller area.');
      if (!overlap(first.box, second.box)) continue;
      const part = budget.world(first),
        other = budget.world(second);
      const left = bvh(part),
        right = bvh(other);
      if (crosses(left, right, trace) || inside(part, other, budget) || inside(other, part, budget)) {
        const depth = measure(part, other, budget);
        if (depth.mm === null) return depth;
        if (!deepest || depth.mm > deepest.mm) deepest = depth;
      }
    }
  return deepest;
}

export function validate(oldModel, newModel, checkFullModels) {
  if (oldModel.project !== newModel.project)
    throw Error('Project IDs changed between revisions. Use two exports of the same project in each row.');
  const ids = new Set(oldModel.items.map((item) => item.id));
  if (!newModel.items.some((item) => ids.has(item.id)) && !checkFullModels?.())
    throw Error('No common element GlobalIds. Check the model order and preserve IDs on export.');
}

// Index only the candidate side. Split by centre spread, so that long ducts
// or a stack of identical floor plans cannot force a scan of an entire axis.
export function spatialIndex(items) {
  const box = new Box3(),
    centres = new Box3(),
    point = new Vector3();
  for (const item of items) {
    box.union(item.box);
    centres.expandByPoint(item.box.getCenter(point));
  }
  if (items.length <= 8) return { box, items };
  const size = centres.getSize(point);
  const axis = axes.reduce((x, y) => (size[x] > size[y] ? x : y));
  const centre = ({ box }) => box.min[axis] + box.max[axis];
  items.sort((a, b) => centre(a) - centre(b));
  const mid = items.length >> 1;
  return { box, left: spatialIndex(items.slice(0, mid)), right: spatialIndex(items.slice(mid)) };
}

export function revisionBudget() {
  return { world: placementCache(), checks: 0, probes: 0, rays: 0, projections: 0, scanned: 0, hits: 0 };
}

export function detect(a, b, baseline, budget = revisionBudget(), traceFor) {
  const index = spatialIndex([...(b ?? a)]);
  const pairs = new Map();
  function visit(left, node) {
    if (!overlap(left.box, node.box)) return;
    if (!node.items) {
      visit(left, node.left);
      visit(left, node.right);
      return;
    }
    for (const right of node.items) {
      if (++budget.scanned > 25000000)
        throw Error('Too many neighbouring elements. Split this model into smaller zones.');
      if (!b && left.id >= right.id) continue;
      if (!overlap(left.box, right.box)) continue;
      const ids = [left.id, right.id],
        key = ids.join('/');
      const reuse = baseline && baseline.unchanged.has(left.parts) && baseline.unchanged.has(right.parts);
      const trace = traceFor?.(right);
      const depth = reuse ? baseline.before.get(key)?.depth : penetration(left, right, budget, trace);
      if (!depth) continue;
      pairs.set(key, { ids, depth, ...(trace && { contact: trace.finish() }) });
      if (++budget.hits > 20000) throw Error('More than 20,000 clashes. Compare a smaller area.');
    }
  }
  for (const item of a) visit(item, index);
  return pairs;
}

export function changes(before, after) {
  const rows = [];
  for (const [key, { ids, depth }] of after)
    rows.push({ ids, depths: [before.get(key)?.depth ?? null, depth] });
  for (const [key, { ids, depth }] of before) if (!after.has(key)) rows.push({ ids, depths: [depth, null] });
  return rows;
}

// Use the same threshold on both revisions before classifying a pair.
// An inconclusive measurement stays in review even at high tolerances.
export function classify(rows, toleranceMm) {
  const kept = [];
  for (const row of rows) {
    const passes = (d) => d && (d.mm === null || d.mm > (row.limit ?? toleranceMm));
    const [old, current] = row.depths.map(passes);
    if (!old && !current) continue;
    const reason =
      row.reason || (row.depths.some((d) => d?.mm === null) ? 'Depth could not be verified' : '');
    const status = reason ? 'unverified' : !old ? 'new' : current ? 'persistent' : 'resolved';
    kept.push(reason ? { ...row, reason, status } : { ...row, status });
  }
  const rank = { new: 0, unverified: 1, resolved: 2, persistent: 3 };
  return kept.sort(
    (a, b) => rank[a.status] - rank[b.status] || a.ids.join('/').localeCompare(b.ids.join('/')),
  );
}
