// Screen opposing insulation faces in one IFC. All geometry here uses
// the same rebased, metre-based frame as the triangle contact tests.
import { Box3, Vector3 } from './vendor/geometry.js';
import { spatialIndex } from './engine.js';

const epsilon = 0.0005;
const maxGap = 0.05;
const parallel = 1 - 1e-8;

export function insulationBand(host, panel, origin) {
  const { assembly, layerOrigin, missingOpening } = host;
  if (!assembly.external || !assembly.insulated || !panel || missingOpening) return;
  const { layers } = assembly;
  const { low, high, normal } = panel;
  if (layers.length <= 1) {
    const thickness = layers[0]?.mm;
    if (thickness ? Math.abs(thickness / 1000 - (high - low)) <= epsilon : host.insulationBody)
      return [low, high];
    return;
  }
  if (!layerOrigin || !layers.every((l) => l.mm > 0)) return;
  const dot = normal.dot(new Vector3(...layerOrigin.direction));
  if (Math.abs(dot) < parallel) return;
  const sign = Math.sign(dot);
  let pos = new Vector3(...layerOrigin.start).sub(new Vector3(...origin)).dot(normal);
  if (Math.abs(pos - (sign > 0 ? low : high)) > epsilon) return;
  let band;
  for (const layer of layers) {
    const end = pos + (sign * layer.mm) / 1000;
    if (layer.insulation) {
      if (band && band[1] !== pos) return; // Separated insulation runs.
      band = [band?.[0] ?? pos, end];
    }
    pos = end;
  }
  if (Math.abs(pos - (sign > 0 ? high : low)) > epsilon) return;
  return band?.sort((a, b) => a - b);
}

// Find an orthogonal basis in the panel plane using the largest side
// triangle. A bounding box alone would bridge door notches and bevels.
// Admit an end only when triangles cover its whole supporting rectangle.
function faces({ positions, indices }, { normal, band }) {
  const p = new Vector3(),
    q = new Vector3(),
    r = new Vector3();
  function triangle(i) {
    p.fromArray(positions, indices[i] * 3);
    q.fromArray(positions, indices[i + 1] * 3).sub(p);
    r.fromArray(positions, indices[i + 2] * 3).sub(p);
    return q.cross(r).length() / 2;
  }
  let side,
    largest = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const area = triangle(i);
    if (area > largest && Math.abs(q.normalize().dot(normal)) < 1e-5) {
      largest = area;
      side = q.clone();
    }
  }
  if (!side) return [];
  const along = new Vector3().crossVectors(normal, side).normalize();
  const axes = [normal, side.crossVectors(along, normal), along];
  const bounds = axes.map((axis) => {
    let lo = Infinity,
      hi = -Infinity;
    for (const i of indices) {
      const d = p.fromArray(positions, i * 3).dot(axis);
      lo = Math.min(lo, d);
      hi = Math.max(hi, d);
    }
    return [lo, hi];
  });
  const areas = axes.map(() => [0, 0]);
  for (let i = 0; i < indices.length; i += 3) {
    const area = triangle(i);
    if (!area) continue;
    q.normalize();
    for (let j = 0; j < 3; j++) {
      if (Math.abs(q.dot(axes[j])) < parallel) continue;
      const d = p.dot(axes[j]);
      for (const end of [0, 1]) if (Math.abs(d - bounds[j][end]) < epsilon) areas[j][end] += area;
    }
  }
  const result = [];
  const spans = bounds.map(([lo, hi]) => hi - lo);
  bounds[0] = band;
  for (const [j, axis] of axes.entries()) {
    const area = spans[(j + 1) % 3] * spans[(j + 2) % 3];
    if (!area) continue;
    for (const end of [0, 1]) {
      if (Math.abs(areas[j][end] / area - 1) > 1e-5) continue;
      const center = new Vector3();
      const edges = [];
      for (const [i, [lo, hi]] of bounds.entries()) {
        center.addScaledVector(axes[i], i === j ? bounds[i][end] : (lo + hi) / 2);
        if (i !== j) edges.push({ axis: axes[i], half: (hi - lo) / 2 });
      }
      result.push({ center, out: axis.clone().multiplyScalar(end ? 1 : -1), edges, broad: j === 0 });
    }
  }
  return result;
}

function separation(a, b) {
  // Compare the outward normals of the two *facing rectangles*. At a
  // square corner the panels are perpendicular, but an end and its
  // neighbour's broad face must still oppose one another.
  if (a.broad || a.out.dot(b.out) > -parallel) return;
  const delta = b.center.clone().sub(a.center);
  const width = delta.dot(a.out);
  if (width <= epsilon || width > maxGap + 1e-7) return;
  const center = a.center.clone().addScaledVector(a.out, width / 2);
  let span;
  for (const [i, { axis, half }] of a.edges.entries()) {
    const other = b.edges.find((e) => Math.abs(e.axis.dot(axis)) >= parallel);
    if (!other || (!i && !b.broad && other !== b.edges[0])) return;
    const offset = delta.dot(axis);
    const lo = Math.max(-half, offset - other.half),
      hi = Math.min(half, offset + other.half);
    if (hi - lo < (i ? 0.1 : 0.002) - 1e-7) return;
    if (i) span = hi - lo;
    center.addScaledVector(axis, (lo + hi) / 2);
  }
  // Conservatively reject a third insulation board or linked opening
  // anywhere along the seam, including away from its centre.
  const bounds = new Box3();
  for (const i of [-1, 1])
    for (const j of [-1, 1])
      bounds.expandByPoint(
        center
          .clone()
          .addScaledVector(a.out, (i * width) / 2)
          .addScaledVector(a.edges[1].axis, j * (span / 2 - epsilon)),
      );
  return { center, width, span, corner: b.broad, bounds };
}

export function screenJoints(model, world, projectPoint) {
  const panels = [];
  for (const host of model.hosts) {
    const panel = model.panels.get(host.id);
    if (!host.assembly.insulated) continue;
    const ends = panel?.band ? faces(world(host.parts[0]), panel) : [];
    host.assembly.continuity = {
      located: !!panel?.band,
      ends: ends.filter((e) => !e.broad).length,
    };
    if (ends.length) panels.push({ id: host.id, box: host.box, ends });
  }
  const index = spatialIndex([...panels]);
  const obstacles = spatialIndex([...model.voids, ...model.items.filter((h) => h.assembly?.insulated)]);
  let checks = 0;
  function query(node, box, visit) {
    if (!node.box.intersectsBox(box)) return false;
    if (!node.items) return query(node.left, box, visit) || query(node.right, box, visit);
    for (const item of node.items) {
      if (++checks > 2500000) throw Error('Too many adjacent panels. Review a smaller area.');
      if (item.box.intersectsBox(box) && visit(item)) return true;
    }
    return false;
  }
  const gaps = [];
  for (const a of panels) {
    query(index, a.box.clone().expandByScalar(maxGap + epsilon), (b) => {
      if (b.id <= a.id) return;
      for (const left of a.ends)
        for (const right of b.ends) {
          const gap = left.broad ? separation(right, left) : separation(left, right);
          if (!gap) continue;
          const { center, width, span, corner } = gap;
          if (query(obstacles, gap.bounds, (x) => x.id !== a.id && x.id !== b.id)) continue;
          if (gaps.length >= 20000) throw Error('Too many insulation gaps. Review a smaller area.');
          // Look along the insulation depth so neither panel hides a narrow seam.
          const { x, y, z } = (left.broad ? right : left).edges[0].axis;
          gaps.push({
            ids: [a.id, b.id],
            viewFrom: [x, -z, y],
            widthMm: +(width * 1000).toFixed(2),
            spanMm: +(span * 1000).toFixed(2),
            corner,
            xyzM: projectPoint(center.toArray()),
          });
          return false;
        }
    });
  }
  return gaps;
}
