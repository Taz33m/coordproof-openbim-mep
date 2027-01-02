import assert from 'node:assert/strict';
import test from 'node:test';
import { detect } from '../../docs/app/engine.js';
import { definition, place } from '../../docs/app/placement.js';
import { Matrix4, Vector3 } from '../../docs/app/vendor/geometry.js';

// Doors and windows that exactly fill their opening, up to 80 m from the
// origin in both plan directions. The seed keeps every run identical.
function random(seed) {
  const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  return (low, high) => Math.round((low + (high - low) * next()) * 1000) / 1000;
}
const tidy = (value) => +value.toFixed(4);

function box([x0, x1], [y0, y1], [z0, z1]) {
  const vertices = [z0, z1].flatMap((z) => [
    [x0, y0, z],
    [x1, y0, z],
    [x1, y1, z],
    [x0, y1, z],
  ]);
  const faces = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    faces.push(i, j, j + 4, i, j + 4, i + 4);
  }
  return [vertices, faces];
}

// A rectangular ring in the XZ plane: a wall around its opening or a frame.
function ring([x0, x1, x2, x3], [z0, z1, z2, z3], [y0, y1]) {
  const outline = [
    [x0, z0],
    [x3, z0],
    [x3, z3],
    [x0, z3],
    [x1, z1],
    [x2, z1],
    [x2, z2],
    [x1, z2],
  ];
  const vertices = [y0, y1].flatMap((y) => outline.map(([x, z]) => [x, y, z]));
  const faces = [];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    faces.push(i, j, 4 + j, i, 4 + j, 4 + i, 8 + i, 12 + j, 8 + j, 8 + i, 12 + i, 12 + j);
    faces.push(i, 8 + j, j, i, 8 + i, 8 + j, 4 + i, 4 + j, 12 + j, 4 + i, 12 + j, 12 + i);
  }
  return [vertices, faces];
}

// Give each product its own local origin, as an IFC placement does.
function item(id, solids, transform, [x, y, z], push = 0) {
  const vertices = [],
    faces = [];
  for (const [points, triangles] of solids) {
    faces.push(...triangles.map((i) => i + vertices.length));
    vertices.push(...points);
  }
  const limits = { bytes: 0, origin: new Vector3() };
  const local = vertices.flatMap((p) => [p[0] - x + push, p[1] - y, p[2] - z, 0, 0, 1]);
  const mesh = definition(limits, local, new Uint16Array(faces), 'solid');
  const placed = transform.clone().multiply(new Matrix4().makeTranslation(x, y, z));
  const part = place(limits, mesh, placed.elements);
  return { id, box: part.box.clone(), parts: [part] };
}

function depth(pick, index, push) {
  const length = pick(2, 8),
    height = pick(2.5, 4),
    thickness = pick(0.1, 0.4);
  const left = pick(0.3, length - 1.5),
    right = tidy(left + pick(0.6, 1.1));
  const sill = pick(0.05, 0.9),
    head = tidy(sill + pick(0.8, 1.5));
  const front = pick(0, thickness / 3),
    back = tidy(front + pick(0.05, thickness - front));
  const rim = pick(0.03, 0.08);
  const wall = ring([0, left, right, length], [0, sill, head, height], [0, thickness]);
  const inner = [tidy(left + rim), tidy(right - rim)],
    opening = [tidy(sill + rim), tidy(head - rim)];
  const frame = ring([left, ...inner, right], [sill, ...opening, head], [front, back]);
  const leaf = [tidy(front + (back - front) / 3), tidy(front + (back - front) / 2)];
  // Exported directions are often a hair off a right angle.
  const turn = (index % 4) * (Math.PI / 2) + [0, 1e-9, 2e-8][index % 3];
  const transform = new Matrix4().makeRotationZ(turn).setPosition(pick(-80, 80), pick(-80, 80), pick(0, 30));
  const door = item('door', [frame, box(inner, leaf, opening)], transform, [left, front, sill], push);
  const [hit] = detect([item('wall', [wall], transform, [0, 0, 0])], [door]).values();
  return hit?.depth;
}

test('a door that exactly fills its opening has no depth at any position', () => {
  // Version 1.2.0 fails door 62 of the first set with a surface estimate of
  // 144 mm and door 39 of the second with a section depth of 121 mm.
  for (const seed of [8, 9]) {
    const pick = random(seed);
    for (let i = 0; i < 400; i++) {
      const measured = depth(pick, i, 0);
      if (measured)
        assert.ok(
          measured.mm !== null && measured.mm <= 0.01,
          `seed ${seed} door ${i}: ${JSON.stringify(measured)}`,
        );
    }
  }
});

test('a door pushed into its wall measures the push and not the way out of the opening', () => {
  const pick = random(5);
  for (let i = 0; i < 600; i++) {
    const push = [0.05, 0.15, 0.5, 2, 8][i % 5];
    const measured = depth(pick, i, ((i % 2 ? 1 : -1) * push) / 1000);
    assert.ok(
      measured && measured.mm !== null && Math.abs(measured.mm - push) <= 0.01,
      `door ${i}: ${JSON.stringify(measured)}`,
    );
  }
});
