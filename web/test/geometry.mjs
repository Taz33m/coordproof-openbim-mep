import test from 'node:test';
import assert from 'node:assert/strict';
import { Box3, Matrix4, Vector3 } from '../../docs/app/vendor/geometry.js';
import { classify, changes, detect, validate } from '../../docs/app/engine.js';
import { surfaceDepth } from '../../docs/app/surface.js';
import { definition, place } from '../../docs/app/placement.js';

function cube(id, x, y = 0, z = 0, width = 1) {
  const positions = new Float32Array(
    [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1].map(
      (v, i) => v * width + [x, y, z][i % 3],
    ),
  );
  const indices = new Uint32Array([
    0, 1, 2, 2, 3, 0, 4, 5, 6, 6, 7, 4, 0, 4, 5, 5, 1, 0, 2, 6, 7, 7, 3, 2, 0, 3, 7, 7, 4, 0, 1, 2, 6, 6, 5,
    1,
  ]);
  const box = new Box3().setFromArray(positions);
  return { id, box, parts: [{ positions, indices, box }] };
}
test('triangle check rejects empty space inside intersecting bounds', () => {
  const first = cube('a', 0);
  const second = cube('b', 2);
  first.parts.push(...second.parts);
  first.box = first.box.clone().union(second.box);
  assert.equal(detect([first], [cube('gap', 1.25, 0.25, 0.25, 0.5)]).size, 0);
  const tri = cube('tri', 0);
  tri.parts[0].indices = new Uint32Array([0, 1, 3, 0, 1, 4, 1, 3, 4, 3, 4, 0]);
  assert.equal(detect([tri], [cube('outside', 0.7, 0.7, 0.7, 0.2)]).size, 0);
});
test('flush faces, penetrations and fully enclosed solids', () => {
  const wall = cube('a', 0);
  assert.equal(detect([wall], [cube('touch', 1)]).size, 0);
  assert.equal(detect([wall], [cube('through', 0.5)]).size, 1);
  assert.equal(detect([wall], [cube('inside', 0.25, 0.25, 0.25, 0.5)]).size, 1);
});
test('self checks canonicalize identities while cross checks preserve sides', () => {
  const a = cube('z', 0),
    b = cube('b', 0.5),
    c = cube('c', 0.7);
  assert.deepEqual(
    [...detect([a, b]).values()].map((hit) => hit.ids),
    [['b', 'z']],
  );
  assert.deepEqual(
    [...detect([a], [b]).values()].map((hit) => hit.ids),
    [['z', 'b']],
  );
  const rows = classify(changes(detect([a, b, c]), detect([b, c, cube('z', 5), cube('x', 1.6)])), 0.1);
  assert.deepEqual(
    rows.map((r) => r.status),
    ['new', 'resolved', 'resolved', 'persistent'],
  );
});
test('do not compare unrelated IDs', () => {
  const old = { project: 'one', items: [cube('a', 0)] };
  assert.throws(() => validate(old, { ...old, project: 'other' }), /Project/);
  assert.throws(() => validate(old, { ...old, items: [cube('b', 0)] }), /GlobalIds/);
});

test('enclosed component counts even when a sibling is outside, in either triangle order', () => {
  for (const reverse of [false, true]) {
    const outside = cube('multi', 5),
      inside = cube('part', 0.2, 0.2, 0.2, 0.1);
    const [a, b] = reverse ? [inside.parts[0], outside.parts[0]] : [outside.parts[0], inside.parts[0]];
    const positions = new Float32Array([...a.positions, ...b.positions]);
    const indices = new Uint32Array([...a.indices, ...b.indices.map((i) => i + a.positions.length / 3)]);
    const box = new Box3().setFromArray(positions);
    const compound = { id: 'multi', box, parts: [{ positions, indices, box }] };
    const [hit] = detect([compound], [cube('shell', 0)]).values();
    // A sample on a shared triangle diagonal must count the crossing once.
    assert.deepEqual(hit.depth, { mm: 300, method: 'section' });
  }
});

test('the spatial tree preserves brute-force results across partitions and revisions', () => {
  const a = Array.from({ length: 45 }, (_, i) => cube('a' + i, (i % 7) * 0.87, Math.floor(i / 7) * 0.92));
  const b = Array.from({ length: 38 }, (_, i) => cube('b' + i, (i % 9) * 1.08, Math.floor(i / 9)));
  const brute = (items, others) =>
    items
      .flatMap((left) =>
        (others ?? items)
          .filter(
            (right) =>
              (others || left.id < right.id) &&
              ['x', 'y', 'z'].every(
                (axis) =>
                  Math.min(left.box.max[axis], right.box.max[axis]) -
                    Math.max(left.box.min[axis], right.box.min[axis]) >
                  0.0001,
              ),
          )
          .map((right) => left.id + '/' + right.id),
      )
      .sort();
  assert.deepEqual([...detect(a).keys()].sort(), brute(a));
  const before = detect(a, b);
  assert.deepEqual([...before.keys()].sort(), brute(a, b));
  const current = [cube('a0', 3), ...a.slice(1)];
  const unchanged = new Set([...a.slice(1), ...b].map((item) => item.parts));
  assert.deepEqual([...detect(current, b, { before, unchanged }).keys()].sort(), brute(current, b));
});

test('10,000 disjoint runs sharing the longest axis fit the candidate budget', () => {
  const parts = Array.from({ length: 10000 }, (_, i) => {
    const box = new Box3();
    box.min.set(0, i % 100, Math.floor(i / 100));
    box.max.copy(box.min);
    box.max.x += 200;
    box.max.y += 0.5;
    box.max.z += 0.5;
    return { id: String(i), box, parts: [] };
  });
  assert.equal(detect(parts).size, 0);
});

test('depth measures separating translation for contained and rotated cubes', () => {
  const a = cube('a', 0);
  const depth = (a, b) => [...detect([a], [b]).values()][0].depth;
  assert.deepEqual(depth(cube('outer', 0), cube('inner', 0.25, 0.25, 0.25, 0.5)), { mm: 750, method: 'sat' });
  function rotate(box) {
    const p = box.parts[0].positions;
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i],
        y = p[i + 1];
      p[i] = (x + y) * Math.SQRT1_2;
      p[i + 1] = (x - y) * Math.SQRT1_2;
    }
    box.box.setFromArray(p);
    return box;
  }
  const b = rotate(cube('b', 0.993));
  assert.deepEqual(depth(rotate(a), b), { mm: 7, method: 'sat' });
  assert.deepEqual(depth(b, a), { mm: 7, method: 'sat' });
});

test('each revision is thresholded independently and inconclusive depths stay visible', () => {
  const pairs = (x) => detect([cube('a', 0)], [cube('b', x)]);
  const rows = changes(pairs(0.995), pairs(0.99));
  assert.deepEqual(
    rows[0].depths.map((d) => d.mm),
    [5, 10],
  );
  assert.equal(classify(rows, 0)[0].status, 'persistent');
  assert.equal(classify(rows, 5)[0].status, 'new');
  assert.equal(classify(changes(pairs(0.99), pairs(0.995)), 5)[0].status, 'resolved');
  assert.deepEqual(classify(rows, 10), []);
  const open = cube('x', 0.1);
  open.parts[0].indices = open.parts[0].indices.slice(3);
  const review = classify(changes(new Map(), detect([cube('y', 0)], [open])), 10000);
  assert.equal(review[0].depths[1].mm, null);
});

test('a finer section grid recovers thin features between coarse samples', () => {
  // Two narrow closed components span 0.9 m. Both sit between the first
  // and last coarse grid lines. Shear the second along X to avoid the
  // axis-aligned grid shortcut.
  const a = cube('left', 0.05, 0.05, 0.05, 0.04).parts[0];
  const b = cube('right', 0.9, 0.9, 0.9, 0.04).parts[0];
  for (let i = 0; i < b.positions.length; i += 3) b.positions[i] += 0.1 * (b.positions[i + 1] - 0.9);
  const positions = new Float32Array([...a.positions, ...b.positions]);
  const indices = new Uint32Array([...a.indices, ...b.indices.map((i) => i + 8)]);
  const box = new Box3().setFromArray(positions);
  const pair = { id: 'tabs', box, parts: [{ positions, indices, box }] };
  const hit = [...detect([pair], [cube('shell', 0)]).values()][0];
  assert.deepEqual(hit.depth, { mm: 940, method: 'section' });
});

test('a face set within a solid uses surface separation without closing the sheet', () => {
  const positions = new Float32Array([0.2, 0.2, 0.2, 0.8, 0.2, 0.4, 0.2, 0.8, 0.4]);
  const box = new Box3().setFromArray(positions);
  const sheet = {
    id: 'sheet',
    box,
    parts: [{ positions, box, indices: new Uint16Array([0, 1, 2]), kind: 'sheet' }],
  };
  const wall = cube('wall', 0);
  for (const [left, right] of [
    [sheet, wall],
    [wall, sheet],
  ]) {
    const [hit] = detect([left], [right]).values();
    assert.deepEqual(hit.depth, { mm: 400, method: 'surface' });
  }
  const rows = changes(new Map(), detect([sheet], [wall]));
  assert.equal(classify(rows, 399).length, 1);
  assert.equal(classify(rows, 400).length, 0);
});

test('surface separation includes projected edge crossings with no enclosed corner', () => {
  const positions = new Float32Array([-1, 0.2, -0.5, 2, 0.8, 1, -1, 0.2, 2]);
  const box = new Box3().setFromArray(positions);
  const sheet = {
    id: 'sheet',
    box,
    parts: [{ positions, box, indices: new Uint16Array([0, 1, 2]), kind: 'sheet' }],
  };
  const [hit] = detect([sheet], [cube('wall', 0)]).values();
  assert.deepEqual(hit.depth, { mm: 600, method: 'surface' });
});

test('two open face sets stay unmeasured', () => {
  const sheet = cube('sheet', 0.2);
  const other = cube('other', 0);
  for (const part of [sheet.parts[0], other.parts[0]]) {
    part.kind = 'sheet';
    part.indices = part.indices.slice(3);
  }
  const [hit] = detect([sheet], [other]).values();
  assert.deepEqual(hit.depth, { mm: null, method: 'unmeasured' });
});

test('a declared solid with an open seam can use the projected surface estimate', () => {
  const part = cube('part', 0.75);
  const wall = cube('wall', 0);
  part.parts[0].kind = 'solid';
  part.parts[0].indices = part.parts[0].indices.slice(3);
  const [hit] = detect([part], [wall]).values();
  assert.deepEqual(hit.depth, { mm: 250, method: 'surface' });
  // The traversal must discard any partial result when its allowance runs out.
  const budget = { surfaceVisits: 149999999 };
  assert.equal(surfaceDepth(part.parts[0], wall.parts[0], budget), null);
  assert.equal(budget.surfaceVisits, 150000000);
  assert.equal(surfaceDepth(part.parts[0], wall.parts[0], budget), null);
});

test('dense projected faces give the same depth in either order', () => {
  // A grid on the sloped plane z = x / 2 inside a unit cube.
  const vertices = [],
    faces = [];
  const n = 36;
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= n; j++) {
      const x = 0.2 + (0.6 * i) / n;
      vertices.push(x, 0.2 + (0.6 * j) / n, x / 2);
      if (i && j) {
        const k = i * (n + 1) + j;
        faces.push(k - n - 2, k - n - 1, k, k - n - 2, k, k - 1);
      }
    }
  }
  const positions = new Float32Array(vertices);
  const box = new Box3().setFromArray(positions);
  const sheet = {
    id: 'dense',
    box,
    parts: [{ positions, box, indices: new Uint16Array(faces), kind: 'sheet' }],
  };
  const wall = cube('wall', 0);
  for (const [a, b] of [
    [sheet, wall],
    [wall, sheet],
  ]) {
    const [hit] = detect([a], [b]).values();
    assert.deepEqual(hit.depth, { mm: 400, method: 'surface' });
  }
});

test('shallow curved or sloped sections get a surface check before tolerance filtering', () => {
  // The broad flange penetrates 0.09 mm. A second tab between grid lines
  // reaches 0.19 mm. Its sloped back keeps the grid from using planar cuts.
  const flange = cube('a', 0.99991, 0, 0, 0.9).parts[0];
  const tab = cube('b', 0.99981, 0.94, 0.94, 0.02).parts[0];
  for (let i = 0; i < tab.positions.length; i += 3)
    if (tab.positions[i] > 1) tab.positions[i] += 0.01 * (tab.positions[i + 1] - 0.94);
  const positions = new Float32Array([...flange.positions, ...tab.positions]);
  const indices = new Uint32Array([...flange.indices, ...tab.indices.map((i) => i + 8)]);
  const box = new Box3().setFromArray(positions);
  const fitting = { id: 'bend', box, parts: [{ positions, indices, box }] };
  const hits = detect([fitting], [cube('wall', 0)]);
  const rows = changes(new Map(), hits);
  assert.deepEqual(rows[0].depths[1], { mm: 0.19, method: 'surface' });
  assert.equal(classify(rows, 0.1)[0].status, 'new');
  assert.equal(classify(rows, 0.19).length, 0);
});

test('tiny normal differences at a wall opening do not turn flush faces into a deep clash', () => {
  // Two solids on either side of a unit opening, with a few micrometres
  // of tessellation drift on the far face. Neither crosses the door.
  const a = cube('left', -1).parts[0];
  const b = cube('right', 1).parts[0];
  b.positions[2] += 0.000006;
  const positions = new Float32Array([...a.positions, ...b.positions]);
  const indices = new Uint32Array([...a.indices, ...b.indices.map((i) => i + 8)]);
  const box = new Box3().setFromArray(positions);
  const wall = { id: 'wall', box, parts: [{ positions, indices, box }] };
  const [hit] = detect([wall], [cube('door', 0)]).values();
  assert.deepEqual(hit.depth, { mm: 0, method: 'section' });
});

test('a shallow axis-aligned grid above the cut limit also checks full surfaces', () => {
  const pieces = [cube('flange', 0.99991, 0, 0, 0.9).parts[0]];
  // Seven thin, separate tabs provide fourteen more cuts along Y.
  for (let i = 0; i < 7; i++) pieces.push(cube('tab', 0.99981, 0.91 + i * 0.01, 0.94, 0.005).parts[0]);
  const positions = new Float32Array(pieces.flatMap((piece) => [...piece.positions]));
  const indices = new Uint32Array(pieces.flatMap((piece, n) => [...piece.indices].map((i) => i + n * 8)));
  const box = new Box3().setFromArray(positions);
  const fitting = { id: 'fitting', box, parts: [{ positions, indices, box }] };
  const [hit] = detect([fitting], [cube('wall', 0)]).values();
  assert.deepEqual(hit.depth, { mm: 0.19, method: 'surface' });
});

test('insulation joints use complete mesh ends, oriented coverage and intervening geometry', async () => {
  const { prepareEnvelope } = await import('../../docs/app/envelope.js');
  function board(id, x, z = 0, width = 1, rotation = 0) {
    const item = cube(id, 0);
    const { positions } = item.parts[0];
    for (let i = 0; i < positions.length; i += 3) {
      const u = x + width * positions[i],
        v = z + positions[i + 2] * 0.12;
      positions[i] = Math.cos(rotation) * u - Math.sin(rotation) * v;
      positions[i + 2] = Math.sin(rotation) * u + Math.cos(rotation) * v;
    }
    item.box.setFromArray(positions);
    return { ...item, assembly: { insulated: true, external: true, layers: [] }, insulationBody: true };
  }
  function gaps(items, voids = []) {
    const model = { items, voids };
    prepareEnvelope([model], [0, 0, 0]);
    return model.gaps;
  }
  for (const x of [0.999, 1, 1.0003, 1.051]) {
    assert.deepEqual(gaps([board('a', 0), board('b', x)]), []);
  }
  for (const [first, second] of [
    ['a', 'b'],
    ['b', 'a'],
  ]) {
    const corner = gaps([board(first, 0), board(second, 0, -1.145, 1, Math.PI / 2)]);
    assert.equal(corner.length, 1);
    assert.ok(corner[0].corner);
    assert.equal(corner[0].widthMm, 25);
    assert.equal(corner[0].spanMm, 1000);
  }
  const rotated = gaps([board('a', 0, 0, 1, 0.7), board('b', 1.035, 0, 1, 0.7)]);
  assert.equal(rotated.length, 1);
  assert.equal(rotated[0].widthMm, 35);
  assert.equal(rotated[0].spanMm, 1000);
  assert.deepEqual(gaps([board('a', 0), board('b', 1.01, 0.3)]), []);
  const cut = board('a', 0);
  cut.parts[0].indices = cut.parts[0].indices.slice(0, -3);
  assert.deepEqual(gaps([cut, board('b', 1.025)]), []);
  const voidBox = cube('opening', 1, 0.1, 0.055, 0.01);
  assert.deepEqual(gaps([board('a', 0), board('b', 1.02)], [voidBox]), []);
  assert.deepEqual(gaps([board('a', 0), board('b', 1.025), board('fill', 1, 0, 0.025)]), []);
});

test('an open sheet can cross both host faces without qualifying as a bridge', async () => {
  const { contacts, prepareEnvelope } = await import('../../docs/app/envelope.js');
  const { revisionBudget } = await import('../../docs/app/engine.js');
  for (const open of [false, true]) {
    const host = cube('wall', 0);
    host.assembly = { insulated: true, external: true, layers: [] };
    host.insulationBody = true;
    const member = cube('service', 0.3, 0.3, -0.25, 0.4);
    member.role = 'service';
    const part = member.parts[0];
    for (let i = 2; i < part.positions.length; i += 3) if (part.positions[i] > 0) part.positions[i] = 1.25;
    member.box.setFromArray(part.positions);
    if (open) {
      part.indices = part.indices.slice(12);
      part.kind = 'sheet';
    }
    const model = { items: [member, host], voids: [] };
    prepareEnvelope([model], [0, 0, 0]);
    const pair = contacts(model, model, [0, 0, 0], revisionBudget()).get('service/wall');
    assert.ok(pair.contact.through && pair.depth.mm > 0, JSON.stringify({ open, pair }));
    assert.equal(!!pair.contact.bridge, !open);
  }
});

// A long duct and a beam, both turned away from the axes, as the worker places
// them: one local mesh per part and a double precision transform.
function turned(id, size, yaw, tilt, at) {
  const local = cube(id, -0.5, -0.5, -0.5).parts[0];
  const vertices = [];
  for (let i = 0; i < local.positions.length; i += 3)
    vertices.push(...[0, 1, 2].map((k) => local.positions[i + k] * size[k]), 0, 0, 1);
  const spin = new Matrix4().set(
    Math.cos(yaw),
    -Math.sin(yaw),
    0,
    0,
    Math.sin(yaw),
    Math.cos(yaw),
    0,
    0,
    0,
    0,
    1,
    0,
    0,
    0,
    0,
    1,
  );
  const lean = new Matrix4().set(
    1,
    0,
    0,
    0,
    0,
    Math.cos(tilt),
    -Math.sin(tilt),
    0,
    0,
    Math.sin(tilt),
    Math.cos(tilt),
    0,
    0,
    0,
    0,
    1,
  );
  const transform = spin.multiply(lean);
  at.forEach((value, i) => (transform.elements[12 + i] = value));
  const limits = { bytes: 0, origin: new Vector3() };
  const mesh = definition(limits, vertices, local.indices, 'solid');
  const part = place(limits, mesh, transform.elements);
  return { id, box: part.box.clone(), parts: [part] };
}
test('depth does not depend on the distance from the model origin', () => {
  const measured = [0, 30, 100, 1000, 5000].map((x) => {
    const duct = turned('duct', [6, 0.4, 0.3], 0.41, 0.17, [x, -x, 3]);
    const beam = turned('beam', [0.2, 5, 0.35], 0.36, -0.08, [x + 0.3, -x + 0.2, 3.2]);
    const [pair] = detect([duct], [beam]).values();
    return pair.depth;
  });
  assert.equal(measured[0].method, 'sat');
  for (const depth of measured) assert.deepEqual(depth, measured[0]);
});
test('rounding allowance keeps an L-shaped solid out of the convex depth', () => {
  // A 20 mm notch in a 2 m block, 1 km from the origin.
  const section = [
    [0, 0],
    [2, 0],
    [2, 1],
    [1.98, 1],
    [1.98, 1.02],
    [0, 1.02],
  ];
  const points = [0, 1].flatMap((z) => section.map(([x, y]) => [x, y, z]));
  const vertices = points.flatMap((p) => [...p, 0, 0, 1]);
  const faces = [];
  for (const [a, b, c] of [
    [0, 1, 2],
    [0, 2, 3],
    [0, 3, 4],
    [0, 4, 5],
  ])
    faces.push(a, c, b, a + 6, b + 6, c + 6);
  for (let i = 0; i < 6; i++) {
    const j = (i + 1) % 6;
    faces.push(i, j, j + 6, i, j + 6, i + 6);
  }
  const limits = { bytes: 0, origin: new Vector3() };
  const mesh = definition(limits, vertices, new Uint16Array(faces), 'solid');
  const part = place(limits, mesh, new Matrix4().makeTranslation(1000, 1000, 0).elements);
  const notched = { id: 'notched', box: part.box.clone(), parts: [part] };
  const inNotch = turned('pin', [0.01, 0.01, 2], 0, 0, [1001.992, 1001.012, 0.5]);
  assert.equal(detect([notched], [inNotch]).size, 0);
  const through = turned('pipe', [0.1, 3, 0.1], 0, 0, [1001, 1000.5, 0.5]);
  const [pair] = detect([notched], [through]).values();
  // The pipe leaves through the nearer end cap: 0.5 m plus its half width.
  assert.deepEqual(pair.depth, { mm: 550, method: 'section' });
});
