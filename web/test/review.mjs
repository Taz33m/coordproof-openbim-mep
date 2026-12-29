import assert from 'node:assert/strict';
import test from 'node:test';
import { classify } from '../../docs/app/engine.js';
import { approvals, groupPairs } from '../../docs/app/review.js';

const hit = { mm: 20, method: 'section' };
const candidate = (a, b = 'slab') => ({ ids: [a, b], depths: [null, hit] });

test('unverified always takes priority over a closure, matrix limits apply on both sides', () => {
  const missing = { ...candidate('duct'), depths: [hit, null], reason: 'Current ID missing' };
  const unknown = { ...candidate('fitting'), depths: [hit, { mm: null, method: 'unmeasured' }] };
  assert.deepEqual(
    classify([missing, unknown], 0.1).map((r) => r.status),
    ['unverified', 'unverified'],
  );
  assert.equal(classify([unknown], 500)[0].status, 'unverified');
  assert.equal(classify([{ ...missing, limit: 20 }], 0.1).length, 0);
  assert.equal(classify([{ ...candidate('duct'), limit: 10 }], 500)[0].status, 'new');
});

test('groups respect host identity, space, IFC type, depths, status and local review', () => {
  const rows = Array.from({ length: 10 }, (_, i) => candidate(String(i), i === 2 ? 'other' : 'slab'));
  rows[5].depths = [hit, hit];
  rows[6].depths = [null, { ...hit, mm: 21 }];
  rows[8].depths = [null, { ...hit, method: 'surface' }];
  const items = ({ ids: [a, b] }) => {
    const x = a === '3' ? 12 : 1;
    return [
      {
        id: a,
        type: a === '9' ? 'IfcFlowSegment' : 'IfcFlowTerminal',
        typeId: a === '4' ? 'two' : 'one',
        bounds: [x, 1, 1, x + 1, 2, 2],
      },
      { id: b, type: 'IfcSlab', bounds: [0, 0, 0, 20, 2, 2] },
    ];
  };
  const active = classify(rows, 0);
  const groups = groupPairs(active, items, (r) => (r.ids[0] === '7' ? 'approved' : null), [0, 0, 0], false);
  assert.equal(groups.length, 9);
  assert.deepEqual(
    groups[0].map((r) => r.ids[0]),
    ['0', '1'],
  );
  assert.deepEqual(new Set(groups.flat()), new Set(active));
});

test('approval follows a persistent pair, checks exact mesh, placement, scope and project', async (t) => {
  const db = new Map();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k) => db.get(k),
      setItem: (k, v) => db.set(k, v),
      removeItem: (k) => db.delete(k),
    },
  });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else delete globalThis.localStorage;
  });
  const data = {
    candidates: [candidate('duct'), candidate('elbow')],
    models: [{ project: 'projectA' }],
    layout: [[0], [0]],
    origin: [0, 0, 0],
    toleranceMm: 1,
    matrix: [{ sides: [0, 0] }],
    partial: false,
  };
  const geometry = { positions: new Float32Array([0, 1, 2]), indices: new Uint16Array([0, 1, 2]) };
  const item = {
    name: 'Supply duct',
    type: 'IfcFlowSegment',
    parts: [{ geometry, matrix: Array(16).fill(0) }],
  };
  const baseline = structuredClone(item);
  const load = async () => {
    const l = approvals(data, (_, rev) => (rev ? [item, item] : [baseline, item]));
    await l.load();
    return l;
  };
  const store = await load();
  const rows = classify(data.candidates, 1);
  await store.update(rows, true);
  assert.equal(store.size, 2);
  assert.doesNotMatch(JSON.stringify([...db]), /projectA|duct|elbow|IfcFlowSegment/);
  const row = { ...rows[0], status: 'persistent', depths: [hit, hit] };
  assert.equal((await load()).decision(rows[0]), 'approved');
  assert.equal((await load()).decision(row), 'approved');
  assert.equal((await load()).decision({ ...row, status: 'unverified' }), 'reopened');
  assert.equal((await load()).decision({ ...row, depths: [{ ...hit, mm: 10 }, hit] }), 'reopened');
  assert.equal((await load()).decision({ ...row, depths: [hit, { ...hit, method: 'sat' }] }), 'reopened');
  for (const [obj, prop, val] of [
    [baseline.parts[0].geometry.positions, 1, 9],
    [data, 'matrix', [{ sides: [0, 0], limit: 1 }]],
    [item, 'name', 'Return duct'],
    [item, 'type', 'IfcFlowTerminal'],
    [data, 'scope', ['IfcFlowSegment']],
    [data, 'toleranceMm', 2],
    [geometry.positions, 1, 3],
    [geometry.indices, 1, 0],
    [item.parts[0].matrix, 12, 10],
    [data, 'partial', true],
  ]) {
    const old = obj[prop];
    obj[prop] = val;
    assert.equal((await load()).decision(row), 'reopened');
    obj[prop] = old;
  }
  data.models[0].project = 'different';
  assert.equal((await load()).decision(row), undefined);
  data.models[0].project = 'projectA';
  await assert.rejects(store.update([{ ...row, status: 'unverified' }], true));
  await store.update([row], false);
  const remaining = await load();
  assert.equal(remaining.size, 1);
  assert.equal(remaining.decision(rows[1]), 'approved');
  const [[key, value]] = db;
  const [[id, proof, date]] = JSON.parse(value);
  const [settings, , current] = JSON.parse(proof);
  db.set(key, JSON.stringify([[id, JSON.stringify([...settings, ...current]), date]]));
  const preview = await load();
  assert.equal(preview.date(rows[1]), date);
  assert.equal(preview.decision(rows[1]), 'reopened');
  await preview.update([rows[1]], true);
  assert.equal((await load()).decision(rows[1]), 'approved');
  preview.clear();
  assert.equal((await load()).size, 0);
});
