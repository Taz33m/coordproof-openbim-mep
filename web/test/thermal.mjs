import assert from 'node:assert/strict';
import test from 'node:test';
import { volume, slice } from '../../docs/app/volume.js';
import { section } from '../../docs/app/performance.js';
import { testCell, importEnergy, wallNames, wallVariant } from '../../docs/app/energyplus.js';
import { measurements, verifyField, columns } from '../../docs/app/field.js';

const panel = {
  layers: [
    { mm: 20, k: 0.25 },
    { mm: 70, k: 0.04 },
  ],
  inside: 20,
  outside: -5,
  rsi: 0.13,
  rse: 0.04,
  bridgeMm: 0,
};
const point = { ...panel, bridgeMm: 40, bridgeHeight: 25, bridgeK: 15, bridgeLayer: 1 };

test('3D conduction agrees with series resistance, including reversed heat flow', async () => {
  for (const inputs of [
    panel,
    { ...point, bridgeK: 0.04 },
    { ...panel, outside: 35 },
    { ...panel, outside: 20 },
  ]) {
    const a = await volume(inputs);
    assert.ok(Math.abs(a.l3d - 0.5) < 1e-8 && Math.abs(a.chi) < 1e-8);
    assert.ok(Math.abs(a.watts - 0.5 * (inputs.inside - inputs.outside)) < 1e-7);
    assert.ok(Math.abs(a.minInsideC - (inputs.inside - 0.13 * a.watts)) < 1e-7);
  }
});

test('3D point correction is rotation invariant and slices reflect the symmetry planes', async () => {
  const a = await volume(point),
    b = await volume({ ...point, bridgeMm: 25, bridgeHeight: 40 });
  assert.ok(a.chi > 0 && a.imbalance < 1e-6 && Math.abs(a.chi - b.chi) < 1e-7);
  const { field } = a;
  const centre = slice(field, 0),
    edge = slice(field, field.dz.length - 1);
  assert.equal(centre.temperatures.length, field.dx.length * field.dy.length * 2);
  assert.ok(Math.abs(centre.dy.reduce((s, v) => s + v, 0) - 1) < 1e-12);
  const y = field.dy.length;
  // The second solve interchanges width and height. Compare its
  // transposed plane against both halves of the first solve's slice.
  for (let x = 0; x < field.dx.length; x++)
    for (let j = 0; j < y; j++) {
      const value = b.field.temperatures[x * b.field.dy.length * b.field.dz.length + j];
      for (const index of [y - 1 - j, y + j])
        assert.ok(Math.abs(centre.temperatures[x * 2 * y + index] - value) < 1e-5);
    }
  assert.ok(centre.temperatures[y] < edge.temperatures[y]);
  await assert.rejects(volume({ ...point, bridgeHeight: 0 }), /height/);
  await assert.rejects(volume({ ...point, layers: [{ mm: 1000, k: 0.5 }], bridgeLayer: 0 }), /mesh/);
  await assert.rejects(volume({ ...point, bridgeLayer: 8 }), /layer/);
});

test('EnergyPlus case scales excess conduction once and isolates project identifiers', async () => {
  const thermal = { inputs: point, solution: await volume(point), host: { id: 'Private IFC identifier' } };
  const { epJSON, run } = testCell(thermal, 5, 2, true);
  assert.ok(Math.abs(1 / (run.resistance + 0.17) - (0.5 + (2 * thermal.solution.chi) / 5)) < 1e-10);
  assert.doesNotMatch(JSON.stringify(epJSON), /Private IFC/);
  assert.ok(epJSON.RunPeriod && !epJSON['SizingPeriod:DesignDay']);
  assert.throws(() => testCell(thermal, 5, 1.2, true), /whole/);
  assert.throws(() => testCell(thermal, 5, 6, true), /Allow/);
  assert.throws(() => testCell(thermal, NaN, 1, true), /area/);
  const strip = { inputs: point, solution: section(point) };
  assert.equal(testCell(strip, 10, 2.5, false).run.u, strip.solution.u + strip.solution.psi / 4);
});

test('EnergyPlus wall variants change only one exterior construction and preserve the source', () => {
  const wall = { surface_type: 'Wall', outside_boundary_condition: 'Outdoors', construction_name: 'Facade' };
  const source = {
    Version: { v: { version_identifier: '26.2' } },
    'BuildingSurface:Detailed': {
      east: wall,
      north: { ...wall },
      west: { ...wall, outside_boundary_condition: 'Surface' },
    },
  };
  const thermal = { inputs: panel, solution: section(panel) };
  assert.deepEqual(wallNames(source), ['east', 'north']);
  const copy = wallVariant(source, 'east', thermal, 1, 0);
  const name = copy['BuildingSurface:Detailed'].east.construction_name;
  assert.equal(copy['BuildingSurface:Detailed'].north.construction_name, 'Facade');
  assert.equal(wall.construction_name, 'Facade');
  assert.equal(copy.Construction[name].outside_layer, name);
  assert.ok(Math.abs(copy['Material:NoMass'][name].thermal_resistance - 1.83) < 1e-8);
  assert.throws(() => wallVariant(source, 'west', thermal, 1, 0), /outdoor/);
  assert.throws(() => wallNames({}), /26.2/);
});

test('EnergyPlus import binds the case, checks hourly conduction and sums joules', () => {
  const { run } = testCell({ inputs: panel, solution: section(panel) }, 1, 0, false);
  const header =
    'Date/Time,CELL:Zone Mean Air Temperature [C](Hourly),' +
    run.id +
    ':Surface Inside Face Temperature [C](Hourly),' +
    run.id +
    ':Surface Outside Face Temperature [C](Hourly),' +
    run.id +
    ':Surface Inside Face Conduction Heat Transfer Rate [W](Hourly),IDEAL:Zone Ideal Loads Zone Sensible Heating Energy [J](Hourly),IDEAL:Zone Ideal Loads Zone Sensible Cooling Energy [J](Hourly)';
  const rows = Array.from(
    { length: 24 },
    (_, i) => ' 01/21  ' + String(i + 1).padStart(2, '0') + ':00:00,20,18.375,-4.5,-12.5,45000,0',
  );
  const csv = [header, ...rows].join('\n');
  const result = importEnergy(csv, run);
  assert.equal(result.hours, 24);
  assert.equal(result.heatingKWh, 0.3);
  assert.equal(result.netIntoCellKWh, -0.3);
  for (const bad of [
    csv.replace(run.id, 'OTHER'),
    csv.replace('02:00', '01:00'),
    csv.replace('-12.5', ''),
    csv.replace('-12.5', '1'),
    csv.split('\n').slice(0, -1).join('\n'),
  ])
    assert.throws(() => importEnergy(bad, run));
  assert.throws(() => importEnergy(csv, { ...run, annual: true }));
});

function logger(count = 96) {
  return Array.from(
    { length: count },
    (_, i) => new Date(Date.UTC(2025, 0, 1, i)).toISOString().slice(0, 19) + ',20,0,10',
  );
}
const read = (rows) => measurements([columns, ...rows].join('\n'));
test('Field review compares measured flux with air temperature difference and screens incomplete evidence', () => {
  const rows = logger();
  const result = verifyField(read(rows), 0.5, 5);
  assert.equal(result.status, 'Within tolerance');
  assert.equal(result.u, 0.5);
  assert.equal(verifyField(read(rows), 0.7, 5).status, 'Outside tolerance');
  assert.equal(verifyField(read(rows), null, 5).status, 'No reference');
  for (const readings of [
    logger(24),
    rows.slice(1),
    rows.filter((_, i) => i !== 10),
    rows.map((r, i) => (i === 5 ? r.replace(',0,', ',,') : r)),
    rows.map((r) => r.replace(',0,', ',19,')),
    rows.map((r) => r.replace(',10', ',-10')),
    rows.map((r, i) => (i < 72 ? r : r.replace(',10', ',20'))),
  ]) {
    assert.equal(verifyField(read(readings), 0.5, 5).status, 'Inconclusive');
  }
  for (const bad of [rows[0], rows[1].replace('01-01', '02-31'), rows[1].replace(',20', ',oops')])
    assert.throws(() => read([rows[0], bad]));
});

test('Field stability rejects a middle excursion or a diluted final-day shift', () => {
  for (const [from, to] of [
    [48, 96],
    [120, 144],
  ]) {
    const rows = logger(144).map((r, i) => (i >= from && i < to ? r.replace(',10', ',11') : r));
    const result = verifyField(read(rows), 0.5, 20);
    assert.equal(result.status, 'Inconclusive');
    assert.ok((from === 48 ? result.windowPct : result.driftPct) > 5);
  }
});
