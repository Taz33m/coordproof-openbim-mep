import { Box3 } from './vendor/geometry.js';

// A face set can be an open sheet: parity cannot tell us its interior.
// For each of the six axial translations, find the last contact between
// actual triangles. Report the shortest such move as a conservative estimate.
// The last contact can exceed the first exit through a gap in a concave part.
const axes = ['x', 'y', 'z'];
const maxVisits = 150000000;

function extent(left, right, k, best, budget) {
  const u = axes[(k + 1) % 3],
    v = axes[(k + 2) % 3],
    w = axes[k];
  let low = Infinity,
    high = -Infinity;
  let remaining = Math.min(300000, maxVisits - budget.surfaceVisits);
  const initial = remaining;
  // A stopped traversal must never return its partial extrema as a depth.
  function exhausted() {
    return --remaining < 0;
  }
  function include(d) {
    low = Math.min(low, d);
    high = Math.max(high, d);
  }
  function onEdge(points, start, end, sign) {
    const dx = end.x - start.x,
      dy = end.y - start.y;
    for (const a of points) {
      const x = a.x - start.x,
        y = a.y - start.y;
      if (x * dy !== y * dx) continue;
      if (!dx && !dy) {
        if (!x && !y) include(sign * (a.z - start.z));
        continue;
      }
      const t = Math.abs(dx) > Math.abs(dy) ? x / dx : y / dy;
      if (t >= 0 && t <= 1) include(sign * (a.z - start.z - t * (end.z - start.z)));
    }
  }
  // Height difference is linear over a projected triangle intersection.
  // Its extrema are at projected vertices or crossings of projected edges.
  function vertices(points, [p, q, r], sign) {
    const ux = q.x - p.x,
      uy = q.y - p.y,
      vx = r.x - p.x,
      vy = r.y - p.y;
    const det = ux * vy - uy * vx;
    if (!det) {
      // Both projected faces may collapse to collinear edges. Endpoints
      // on the opposite edge still contribute to the height extrema.
      onEdge(points, p, q, sign);
      onEdge(points, q, r, sign);
      onEdge(points, r, p, sign);
      return;
    }
    for (const v of points) {
      const x = v.x - p.x,
        y = v.y - p.y;
      const s = (x * vy - y * vx) / det,
        t = (ux * y - uy * x) / det;
      if (s >= 0 && t >= 0 && s + t <= 1) include(sign * (v.z - p.z - s * (q.z - p.z) - t * (r.z - p.z)));
    }
  }

  // Descend the two existing BVHs in projection. A node cannot change
  // either extreme if its entire height range lies inside the known one.
  const p = [{}, {}, {}],
    q = [{}, {}, {}];
  const a = new Box3(),
    b = new Box3();
  function bounds(box, tri) {
    return box.makeEmpty().expandByPoint(tri.a).expandByPoint(tri.b).expandByPoint(tri.c);
  }
  function project(points, tri) {
    projectPoint(points[0], tri.a);
    projectPoint(points[1], tri.b);
    projectPoint(points[2], tri.c);
  }
  function projectPoint(point, vertex) {
    point.x = vertex[u];
    point.y = vertex[v];
    point.z = vertex[w];
  }
  function needed(l, r) {
    return (
      l.min[u] <= r.max[u] &&
      r.min[u] <= l.max[u] &&
      l.min[v] <= r.max[v] &&
      r.min[v] <= l.max[v] &&
      ((low > -best && l.min[w] - r.max[w] < low) || (high < best && l.max[w] - r.min[w] > high))
    );
  }
  // A long diagonal slab triangle can cover the whole fitting in its
  // bounding box. Test the projected edge normals before descending.
  function overlaps(box) {
    for (let i = 0; i < 3; i++) {
      const start = p[i],
        end = p[(i + 1) % 3],
        third = p[(i + 2) % 3];
      const nx = end.y - start.y,
        ny = start.x - end.x;
      const side = nx * (third.x - start.x) + ny * (third.y - start.y);
      const lo =
        nx * ((nx < 0 ? box.max : box.min)[u] - start.x) + ny * ((ny < 0 ? box.max : box.min)[v] - start.y);
      const hi =
        nx * ((nx < 0 ? box.min : box.max)[u] - start.x) + ny * ((ny < 0 ? box.min : box.max)[v] - start.y);
      if ((side <= 0 && lo > 1e-12) || (side >= 0 && hi < -1e-12)) return false;
    }
    return true;
  }
  const inner = {
    intersectsBounds: (box) => !exhausted() && needed(a, box) && overlaps(box),
    intersectsTriangle(tri) {
      if (exhausted()) return true;
      if (!needed(a, bounds(b, tri))) return false;
      project(q, tri);
      vertices(p, q, 1);
      vertices(q, p, -1);
      for (let i = 0; i < 3; i++) {
        const start = p[i],
          end = p[(i + 1) % 3];
        const ux = end.x - start.x,
          uy = end.y - start.y;
        for (let j = 0; j < 3; j++) {
          const from = q[j],
            to = q[(j + 1) % 3];
          const vx = to.x - from.x,
            vy = to.y - from.y;
          const det = ux * vy - uy * vx;
          if (!det) continue;
          const x = from.x - start.x,
            y = from.y - start.y;
          const s = (x * vy - y * vx) / det,
            t = (x * uy - y * ux) / det;
          if (s >= 0 && s <= 1 && t >= 0 && t <= 1)
            include(start.z + s * (end.z - start.z) - from.z - t * (to.z - from.z));
        }
      }

      return low <= -best && high >= best;
    },
  };
  left.tree.shapecast({
    intersectsBounds: (box) => !exhausted() && needed(box, right.box),
    intersectsTriangle(tri) {
      if (exhausted()) return true;
      if (!needed(bounds(a, tri), right.box)) return false;
      project(p, tri);
      return overlaps(right.box) && right.tree.shapecast(inner);
    },
  });
  budget.surfaceVisits += initial - Math.max(remaining, 0);
  if (remaining < 0) return null;
  return Math.min(-low, high);
}

export function surfaceDepth(left, right, budget) {
  budget.surfaceVisits ??= 0;
  if (!left.tree || !right.tree || budget.surfaceVisits >= maxVisits) return null;
  if (left.indices.length > right.indices.length) [left, right] = [right, left];
  // Start with the shortest box exit. Bounds only order the search.
  const span = axes.map((k) =>
    Math.min(left.box.max[k] - right.box.min[k], right.box.max[k] - left.box.min[k]),
  );
  let distance = Infinity;
  for (const k of [0, 1, 2].sort((a, b) => span[a] - span[b])) {
    const d = extent(left, right, k, distance, budget);
    if (!(d > 0.000005)) return null;
    distance = Math.min(distance, d);
  }
  return distance;
}
