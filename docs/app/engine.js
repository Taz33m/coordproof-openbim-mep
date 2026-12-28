// Both revisions share one metre-based frame. Element IDs, never names or
// geometry hashes, determine whether a pair persisted.
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Matrix4,
  MeshBVH,
  Ray,
  Vector3,
} from './vendor/geometry.js';

const epsilon = 0.0001; // reject flush contacts along a world axis (0.1 mm)
const identity = new Matrix4();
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

function intersects(a, b, budget) {
  for (const part of a.parts)
    for (const other of b.parts) {
      if (++budget.checks > 1000000) throw Error('Too many candidate meshes. Use a smaller area.');
      if (!overlap(part.box, other.box)) continue;
      const left = bvh(part),
        right = bvh(other);
      if (
        left.intersectsGeometry(right.geometry, identity) ||
        inside(part, other, budget) ||
        inside(other, part, budget)
      )
        return true;
    }
  return false;
}

export function validate(oldModel, newModel) {
  if (oldModel.project !== newModel.project)
    throw Error('Project IDs changed between revisions. Use two exports of the same project in each row.');
  const ids = new Set(oldModel.items.map((item) => item.id));
  if (!newModel.items.some((item) => ids.has(item.id)))
    throw Error('No common element GlobalIds. Check the model order and preserve IDs on export.');
}

export function detect(a, b) {
  const items = b ? [...a, ...b] : [...a];
  const first = new Set(a);
  const bounds = new Box3();
  items.forEach((item) => bounds.union(item.box));
  const size = bounds.getSize(new Vector3());
  const axis = axes.reduce((x, y) => (size[x] > size[y] ? x : y));
  items.sort((l, r) => l.box.min[axis] - r.box.min[axis]);
  const pairs = new Map(),
    budget = { checks: 0, probes: 0 };
  let scanned = 0;
  for (let i = 0; i < items.length; i++) {
    const left = items[i];
    for (let j = i + 1; j < items.length && items[j].box.min[axis] < left.box.max[axis] - epsilon; j++) {
      if (++scanned > 25000000)
        throw Error('Too many neighbouring elements. Split this model into smaller zones.');
      const right = items[j];
      if (b && first.has(left) === first.has(right)) continue;
      if (!overlap(left.box, right.box) || !intersects(left, right, budget)) continue;
      const order = b ? first.has(left) : left.id < right.id;
      const ids = order ? [left.id, right.id] : [right.id, left.id];
      pairs.set(ids.join('/'), ids);
      if (pairs.size > 20000) throw Error('More than 20,000 clashes. Compare a smaller area.');
    }
  }
  return pairs;
}

export function changes(before, after) {
  const rows = [];
  for (const [key, ids] of after) rows.push({ ids, status: before.has(key) ? 'persistent' : 'new' });
  for (const [key, ids] of before) if (!after.has(key)) rows.push({ ids, status: 'resolved' });
  const rank = { new: 0, resolved: 1, persistent: 2 };
  return rows.sort(
    (a, b) => rank[a.status] - rank[b.status] || a.ids.join('/').localeCompare(b.ids.join('/')),
  );
}
