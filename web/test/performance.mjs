import assert from 'node:assert/strict';
import test from 'node:test';
import { section, transmission, readings, leakage } from '../../docs/app/performance.js';
import { assemble } from '../../docs/app/assembly.js';
import { checkCopy } from '../../docs/app/intact.js';

test('plane wall agrees with series resistances and has no linear correction', () => {
  const input = {
    layers: [
      { mm: 20, k: 0.25 },
      { mm: 70, k: 0.04 },
    ],
    rsi: 0.13,
    rse: 0.04,
    inside: 20,
    outside: -5,
    bridgeMm: 0,
  };
  const a = section(input);
  assert.ok(Math.abs(a.l2d - 0.5) < 1e-9);
  assert.ok(Math.abs(a.psi) < 1e-9);
  assert.ok(Math.abs(a.wattsPerMetre - 12.5) < 1e-8);
  assert.ok(Math.abs(a.minInsideC - 18.375) < 1e-8);
  const b = section({ ...input, bridgeMm: 30, bridgeK: 0.25, bridgeLayer: 0 });
  assert.ok(Math.abs(b.psi) < 1e-8);
  const bridge = section({ ...input, bridgeMm: 30, bridgeK: 15, bridgeLayer: 1 });
  assert.ok(bridge.psi > 0 && bridge.minInsideC < a.minInsideC && bridge.imbalance < 1e-7);
  assert.equal(section({ ...input, inside: -5 }).wattsPerMetre, 0);
  assert.throws(() => section({ ...input, layers: [{ mm: 100, k: null }] }));
  assert.throws(() => section({ ...input, bridgeMm: 1, bridgeK: 0 }));
});

test('transmission sums only usable exterior panels and distinguishes missing evidence from zero', () => {
  const rows = [
    { external: true, areaM2: 5, u: 0.2 },
    { external: false, areaM2: 30, u: 2 },
    { external: true, u: 1 },
    { external: true, areaM2: 3 },
  ].map((current) => ({ current }));
  assert.deepEqual(transmission(rows, 0), { hosts: 3, used: 1, h: 1, area: 5, watts: 0 });
  assert.equal(transmission(rows, -10).watts, -10);
  assert.equal(transmission(rows.slice(1), 20).watts, null);
});

// DOE Building America, Evaluation of Ventilation Strategies in New
// Construction Multifamily Buildings, Table 25. CFM50, ft³, published ACH50.
// https://www1.eere.energy.gov/buildings/publications/pdfs/building_america/ventilation_multifamily_buildings.pdf#page=56
test('reproduce nine published apartment blower-door results at reported precision', () => {
  for (const [flow, volume, ach] of [
    [312, 6600, 2.8],
    [248, 5496, 2.7],
    [244, 7376, 2],
    [310, 9120, 2],
    [387, 6504, 3.6],
    [209, 7920, 1.6],
    [249, 7376, 2],
    [423, 10840, 2.3],
    [356, 5616, 3.8],
  ]) {
    const result = leakage({ units: 'us', points: [[-50, flow]], volume, target: 2.5 });
    assert.equal(+result.ach50.toFixed(1), ach);
    assert.equal(result.withinTarget, ach < 2.5);
    assert.equal(result.fit, null);
  }
});

test('pressure fit interpolates, rejects ambiguous input and refuses extrapolation', () => {
  const points = [10, 20, 30, 40, 60].map((p) => [-p, 240 * (p / 50) ** 0.65]);
  const input = { units: 'si', points, volume: 400, target: 0.6 };
  const result = leakage(input);
  assert.ok(Math.abs(result.ach50 - 0.6) < 1e-10 && result.withinTarget);
  assert.ok(Math.abs(result.fit.exponent - 0.65) < 1e-10);
  assert.deepEqual(readings('pressure_pa,flow\r\n-50,240\n'), [[-50, 240]]);
  for (const text of ['50,12,34', '50,', '', '40,1\n\n50,2']) assert.throws(() => readings(text));
  for (const bad of [
    [[45, 210]],
    [[50, 0]],
    points.slice(2),
    [...points, points[0]],
    [...points, [50, 20]],
    points.map(([p, q]) => [p - 50, q]),
    points.map(([p]) => [p, 2]),
    points.map(([p]) => [p, p * p]),
  ]) {
    assert.throws(() => leakage({ ...input, points: bad }));
  }
  assert.throws(() => leakage({ ...input, volume: 0 }));
});

test('intact-copy verifier requires matching surviving bytes across read boundaries', async () => {
  const head = 'a'.repeat(2 ** 20 - 1);
  const source = new File([head, '\0\0x'], 'input.ifc');
  const backup = (tail) => new File([head, tail], 'copy.ifc');
  assert.deepEqual(await checkCopy(source, backup('bcx')), { original: 'input.ifc', replacedBytes: 2 });
  for (const tail of ['bcy', 'b\0x', 'bcdx']) await assert.rejects(checkCopy(source, backup(tail)));
});

test('only complete assemblies replace their children, with no invented mesh', () => {
  const child = { id: 'panel', box: {}, parts: [{}], role: 'structure' };
  const host = { id: 'wall', box: { union() {} }, parts: [], assembly: { external: true }, components: [3] };
  const missing = [];
  const broken = assemble([host], [child], new Map([[3, { ...child, incomplete: true }]]), missing);
  assert.deepEqual(missing, ['wall']);
  assert.deepEqual(broken.items, [child]);
  const clean = assemble([host], [child], new Map([[3, child]]), []);
  assert.deepEqual(clean.assembled, [{ id: 'wall', children: ['panel'], via: 'parts' }]);
  assert.equal(clean.items.length, 1);
  assert.equal(clean.items[0].parts[0], child.parts[0]);
});
