import test from 'node:test';
import assert from 'node:assert/strict';
import { Box3, Matrix4 } from '../../docs/app/vendor/geometry.js';
import { definition, place, placementCache } from '../../docs/app/placement.js';
import { roundBend } from '../../docs/app/elbow.js';
import { detect } from '../../docs/app/engine.js';

test('mapped elbows share buffers without sharing moved geometry or writable BVH indices', () => {
  const limits = { bytes: 0 };
  const { vertices, indices } = roundBend(10, 5, Math.PI / 2);
  const geometry = definition(limits, vertices, indices, false);
  const copy = definition(limits, vertices, indices, false, geometry);
  assert.equal(copy, geometry);
  const at = (x) => new Matrix4().makeTranslation(x, 0, 0).elements;
  const a = place(limits, geometry, at(1e6));
  const b = place(limits, copy, at(1e6 + 10), a);
  assert.equal(place(limits, copy, at(1e6), a), a);
  assert.notEqual(a, b);
  assert.equal(limits.bytes, geometry.positions.byteLength + geometry.indices.byteLength + 256);
  assert.equal(b.box.min.x - a.box.min.x, 10);
  const bytes = geometry.positions.byteLength + geometry.indices.byteLength;
  const read = placementCache(2 * bytes);
  const first = read(a),
    second = read(b);
  first.indices.fill(0);
  assert.equal(read(a), first);
  assert.equal(read(b), second);
  assert.deepEqual(second.indices, indices);
  assert.notEqual(second.indices.buffer, first.indices.buffer);
  const item = (id, part) => ({ id, box: part.box, parts: [part] });
  const c = place(limits, geometry, at(1e6 + 1));
  const hits = detect([item('a', a)], [item('c', c)]);
  assert.equal(hits.size, 1);
  assert.deepEqual(geometry.indices, indices);
  vertices[0] += 1;
  assert.notEqual(definition(limits, vertices, indices, false, geometry), geometry);
});

test('round bend has a watertight wall, both port centres and consistent winding', () => {
  const { vertices, indices } = roundBend(6.35, 14.2875, Math.PI / 2);
  assert.ok(Math.abs(vertices.at(-12) - 14.2875) < 1e-5);
  assert.ok(Math.abs(vertices.at(-6) + 6.35) < 1e-5);
  assert.ok(Math.abs(vertices.at(-5) - 20.6375) < 1e-5);
  const edges = new Set();
  for (let i = 0; i < indices.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const a = indices[i + j],
        b = indices[i + ((j + 1) % 3)];
      assert.notEqual(a, b);
      assert.ok(!edges.has(a + '/' + b));
      edges.add(a + '/' + b);
    }
  }
  for (const key of edges) assert.ok(edges.has(key.split('/').reverse().join('/')));
});

test('definition sharing respects geometry kind, transforms and the memory limit', () => {
  const limits = { bytes: 0 };
  const { vertices, indices } = roundBend(10, 5, Math.PI / 4);
  const mesh = definition(limits, vertices, indices, false);
  const sheet = definition(limits, vertices, indices, true, mesh);
  const rebuilt = definition(limits, vertices, indices, false, mesh, sheet, true);
  assert.notEqual(mesh, sheet);
  assert.notEqual(mesh, rebuilt);
  assert.equal(mesh.recovered, false);
  const transform = new Matrix4().makeRotationZ(Math.PI / 2).elements;
  const placed = place(limits, mesh, transform);
  const world = placementCache()(placed);
  assert.deepEqual(new Box3().setFromArray(world.positions), placed.box);
  const full = { bytes: 192 * 1024 * 1024 };
  assert.equal(place(full, mesh, transform, placed), placed);
  assert.throws(() => place(full, mesh, new Matrix4().elements, placed), /Geometry budget/);
});

test('oversized meshes bypass the cache without evicting resident placements', () => {
  const limits = { bytes: 0 };
  const bend = (angle, x) => {
    const { vertices, indices } = roundBend(10, 5, angle);
    const mesh = definition(limits, vertices, indices, false);
    return place(limits, mesh, new Matrix4().makeTranslation(x, 0, 0).elements);
  };
  const small = bend(Math.PI / 4, 0),
    large = bend(Math.PI / 2, 1);
  const other = bend(Math.PI / 4, 2);
  const read = placementCache(small.geometry.positions.byteLength + small.geometry.indices.byteLength);
  const first = read(small);
  assert.notEqual(read(large), read(large));
  assert.equal(read(small), first);
  read(other);
  assert.notEqual(read(small), first);
});
