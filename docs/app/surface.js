// A face set can be an open sheet: parity cannot tell us its interior.
// For each of the six axial translations, find the last contact between
// actual triangles. Report the shortest such move as a conservative estimate.
// The last contact can exceed the first exit through a gap in a concave part.
function triangles(part, other, u, v, w) {
  const minU = other.box.min.getComponent(u),
    maxU = other.box.max.getComponent(u);
  const minV = other.box.min.getComponent(v),
    maxV = other.box.max.getComponent(v);
  const { positions: p, indices } = part,
    faces = [];
  for (let i = 0; i < indices.length; i += 3) {
    const i0 = indices[i] * 3,
      i1 = indices[i + 1] * 3,
      i2 = indices[i + 2] * 3;
    const minX = Math.min(p[i0 + u], p[i1 + u], p[i2 + u]),
      maxX = Math.max(p[i0 + u], p[i1 + u], p[i2 + u]);
    if (minX > maxU || maxX < minU) continue;
    const minY = Math.min(p[i0 + v], p[i1 + v], p[i2 + v]),
      maxY = Math.max(p[i0 + v], p[i1 + v], p[i2 + v]);
    if (minY > maxV || maxY < minV) continue;
    const points = [i0, i1, i2].map((k) => ({ x: p[k + u], y: p[k + v], z: p[k + w] }));
    faces.push({ points, minX, maxX, minY, maxY });
  }
  return faces;
}

function extent(left, right, k, budget) {
  const a = triangles(left, right, (k + 1) % 3, (k + 2) % 3, k);
  const b = triangles(right, left, (k + 1) % 3, (k + 2) % 3, k);
  const pairs = a.length * b.length;
  if (pairs > 300000 || pairs + budget.facePairs > 150000000) return null;
  budget.facePairs += pairs;
  let low = Infinity,
    high = -Infinity;
  function include(d) {
    low = Math.min(low, d);
    high = Math.max(high, d);
  }
  // Height difference is linear over a projected triangle intersection.
  // Its extrema are at projected vertices or crossings of projected edges.
  function vertices(points, [p, q, r], sign) {
    const ux = q.x - p.x,
      uy = q.y - p.y,
      vx = r.x - p.x,
      vy = r.y - p.y;
    const det = ux * vy - uy * vx;
    if (!det) return;
    for (const v of points) {
      const x = v.x - p.x,
        y = v.y - p.y;
      const s = (x * vy - y * vx) / det,
        t = (ux * y - uy * x) / det;
      if (s >= 0 && t >= 0 && s + t <= 1) include(sign * (v.z - p.z - s * (q.z - p.z) - t * (r.z - p.z)));
    }
  }
  for (const p of a)
    for (const q of b) {
      if (p.minX > q.maxX || p.maxX < q.minX || p.minY > q.maxY || p.maxY < q.minY) continue;
      vertices(p.points, q.points, 1);
      vertices(q.points, p.points, -1);
      for (let i = 0; i < 3; i++) {
        const start = p.points[i],
          end = p.points[(i + 1) % 3];
        const ux = end.x - start.x,
          uy = end.y - start.y;
        for (let j = 0; j < 3; j++) {
          const from = q.points[j],
            to = q.points[(j + 1) % 3];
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
    }
  return Math.min(-low, high);
}

export function surfaceDepth(left, right, budget) {
  if (left.indices.length > 3 * 2048 || right.indices.length > 3 * 2048) return null;
  budget.facePairs ??= 0;
  let distance = Infinity;
  for (let k = 0; k < 3; k++) {
    const d = extent(left, right, k, budget);
    if (!(d > 0.000005)) return null;
    distance = Math.min(distance, d);
  }
  return distance;
}
