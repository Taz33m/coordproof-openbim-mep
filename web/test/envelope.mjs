import test from 'node:test';
import assert from 'node:assert/strict';
import { serve } from '../serve.mjs';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { unzipSync, strFromU8 } from 'fflate';
import { example } from '../../docs/app/envelope-example.js';
import { takeoff } from '../../docs/app/energy.js';
import { assemblyIndex } from '../../docs/app/assembly.js';
import { fabric } from '../../docs/app/envelope.js';

test('insulation coverings can inherit a type and use prefixed length units', () => {
  const ref = (value) => ({ value });
  const records = {
    1: { Units: [ref(2)] },
    2: { UnitType: ref('LENGTHUNIT'), Name: ref('METRE'), Prefix: ref('MICRO') },
    3: { RelatedObjects: [ref(10)], RelatingType: ref(4) },
    4: { PredefinedType: ref('INSULATION') },
    5: { RelatedObjects: [ref(4)], RelatingMaterial: ref(6) },
    6: { MaterialLayers: [ref(7)] },
    7: { LayerThickness: ref(80000), Material: ref(8) },
    8: { Name: ref('Board') },
  };
  const ids = (_, type) => ({ IFCRELDEFINESBYTYPE: [3], IFCRELASSOCIATESMATERIAL: [5] })[type] ?? [];
  const api = {
    GetLine: (_, id) => records[id],
    GetTypeCodeFromName: (name) => name,
    GetNameFromTypeCode: () => 'IfcCovering',
    GetLineType: () => 1,
  };
  const describe = assemblyIndex(api, 0, { UnitsInContext: ref(1) }, ids, [10]);
  const { assembly } = describe(10, 'IfcCovering', {});
  assert.equal(assembly.insulated, true);
  assert.equal(assembly.layers[0].mm, 80);
  assert.equal(describe(10, 'IfcCovering', { PredefinedType: ref('CEILING') }), undefined);
});

test('fabric tracks lost insulation separately from missing or added assemblies', () => {
  const host = {
    id: 'one',
    name: '=1+2',
    type: 'IfcWall',
    assembly: {
      external: true,
      insulated: true,
      layers: [{ name: 'Wool', mm: 100, insulation: true }],
      u: 0.25,
      areaM2: 12,
    },
  };
  const next = { ...host, assembly: { ...host.assembly, insulated: false, layers: [] } };
  const schedule = fabric(
    [{ hosts: [host, { ...host, id: 'two' }] }, { hosts: [next, { ...next, id: 'three' }] }],
    [[0], [1]],
    false,
  );
  const flags = (id) => schedule.find((s) => s.id === id).flags;
  assert.ok(flags('one').includes('Insulation evidence lost'));
  assert.deepEqual(flags('two'), ['Missing or reclassified']);
  assert.deepEqual(flags('three'), ['Added to scope']);
  const csv = takeoff({ schedule });
  assert.ok(csv.includes('"\'=1+2"') && csv.includes('0.25,3,'));
});

test('offline envelope comparison, snapshot, BCF, material changes and energy context', async (t) => {
  const server = await serve();
  t.after(() => server.close());
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '?envelope');
  await page.waitForSelector('body[data-ready], #notice:not(:empty)');
  assert.equal(await page.textContent('#notice'), '');
  await page.context().setOffline(true);
  async function download(button) {
    const pending = page.waitForEvent('download');
    await page.click(button);
    return readFile(await (await pending).path());
  }
  async function report() {
    await page.waitForSelector('#review:not([hidden]), #notice:not(:empty)');
    assert.equal(await page.textContent('#notice'), '');
    return JSON.parse(await download('#save'));
  }
  await page.click('#envelopeDemo');
  const data = await report();
  await page.click('#performanceOpen');
  await page.click('#simulate');
  const ids = await page.locator('[id]').evaluateAll((elements) => elements.map((el) => el.id));
  assert.equal(ids.length, new Set(ids).size);
  const heat = JSON.parse(await download('#thermalSave'));
  assert.ok(heat.solution.psi > 0 && heat.solution.imbalance < 1e-6);
  assert.equal(heat.host, null);
  await page.selectOption('#dimension', '3');
  await page.click('#simulate');
  const point = JSON.parse(await download('#thermalSave'));
  assert.ok(point.solution.chi > 0);
  await page.fill('#slice', '12');
  assert.ok(await page.isEnabled('#thermalSave'));
  await page.click('#energyTab');
  const cell = JSON.parse(await download('#exportCell'));
  assert.equal(Object.keys(cell['BuildingSurface:Detailed']).length, 6);
  await page.fill('#cellArea', '3');
  assert.ok(await page.isHidden('#energyRun'));
  await page.click('#fieldTab');
  await page.selectOption('#fieldHost', { index: 1 });
  await page.fill('#fieldDate', '2025-04-18');
  await page.fill('#fieldRef', 'Site A');
  await page.fill('#observer', 'Test observer');
  await page.fill('#findings', 'Seal inaccessible');
  await page.selectOption('#condition', 'Inaccessible');
  await page.click('#inspect');
  const evidence = JSON.parse(await download('#fieldSave'));
  assert.equal(evidence.observation.condition, 'Inaccessible');
  assert.equal(evidence.host.revision, 'current');
  assert.equal(evidence.result, null);
  const rows = Array.from(
    { length: 96 },
    (_, i) => new Date(Date.UTC(2025, 0, 1, i)).toISOString().slice(0, 19) + ',20,0,10',
  );
  await page.setInputFiles('#logger', {
    name: 'test.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(['timestamp,inside_c,outside_c,flux_w_m2', ...rows].join('\n')),
  });
  await page.fill('#referenceU', '0.48');
  await page.fill('#fieldTolerance', '6');
  await page.click('#inspect');
  const measured = JSON.parse(await download('#fieldSave'));
  assert.equal(measured.logger.tolerance, 6);
  assert.equal(measured.result.status, 'Within tolerance');
  await page.fill('#fieldTolerance', '3');
  await page.click('#inspect');
  assert.equal(JSON.parse(await download('#fieldSave')).result.status, 'Outside tolerance');
  await page.fill('#findings', 'Correction');
  assert.ok(await page.isDisabled('#fieldSave'));
  await page.click('#heatTab');
  await page.selectOption('#sectionHost', { index: 1 });
  for (const input of await page.getByLabel('Conductivity in W/mK', { exact: true }).all())
    await input.fill('0.2');
  await page.click('#simulate');
  await page.waitForSelector('#thermalSave:enabled,#thermalError:not(:empty)');
  assert.equal(await page.textContent('#thermalError'), '');
  await page.click('#fieldTab');
  await page.click('#usePanel');
  await page.click('#inspect');
  const linked = JSON.parse(await download('#fieldSave'));
  assert.equal(linked.logger.solvedReference.u, linked.logger.expected);
  await page.click('#heatTab');
  await page.fill('#insideC', '15');
  assert.ok(await page.isDisabled('#fieldSave'));
  assert.equal(await page.inputValue('#referenceU'), '');
  await page.click('#exampleSection');
  assert.ok(await page.isDisabled('#exportCell'));
  await page.selectOption('#dimension', '2');
  assert.ok(await page.isDisabled('#thermalSave'));
  await page.click('#addLayer');
  assert.equal(await page.inputValue('#stripLayer'), '1');
  await page.click('#reverse');
  assert.equal(await page.inputValue('#stripLayer'), '2');
  const remove = page.locator('#layerInputs button');
  await remove.first().click();
  assert.equal(await page.inputValue('#stripLayer'), '1');
  await remove.nth(1).click();
  assert.equal(await page.inputValue('#stripLayer'), '');
  await page.click('#simulate');
  assert.match(await page.textContent('#thermalError'), /valid strip layer/);
  assert.ok(await page.isDisabled('#thermalSave'));
  await page.click('#airTab');
  await page.fill('#testRef', 'Meter report A');
  await page.fill('#target', '0.6');
  await page.fill('#volume', '400');
  await page.setInputFiles('#loadTest', {
    name: 'test.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('pressure,flow\n50,240'),
  });
  await page.waitForFunction(() => document.querySelector('#readings').value.includes('240'));
  await page.click('#verify');
  const air = JSON.parse(await download('#airSave'));
  assert.equal(air.result.ach50, 0.6);
  assert.ok(air.result.withinTarget);
  await page.selectOption('#airUnits', 'us');
  assert.ok(await page.isDisabled('#airSave'));
  assert.equal(await page.inputValue('#volume'), '');
  await page.keyboard.press('Escape');
  assert.equal(data.partial, false);
  assert.equal(data.format, 'coordproof-envelope-v1');
  assert.equal(data.changes.length, 4);
  assert.equal(data.changes.filter((r) => r.status === 'new')[0].current[0].name, 'Drain line');
  const shifted = data.changes.find((c) => c.detail.shiftMm);
  assert.equal(shifted.detail.shiftMm, 600);
  assert.deepEqual(shifted.detail.points[1].xyzM, [1, 0, 1.93]);
  assert.equal(data.changes.filter((c) => c.detail.points[1].through).length, 3);
  assert.equal(data.changes.filter((c) => c.findings.includes('Bridge risk')).length, 3);
  const beam = data.changes.find((c) => c.current[0].type === 'IfcBeam');
  assert.deepEqual(beam.detail.points[1].bridge, {
    kind: 'penetration',
    insulationMm: 80,
    materials: ['Steel'],
  });
  assert.equal(beam.detail.points[0].bridge.insulationMm, 120);
  assert.equal(data.joints.length, 1);
  assert.equal(data.joints[0].baseline, undefined);
  assert.deepEqual(data.joints[0].current.xyzM, [3.01, -0.11, 1.6]);
  assert.equal(data.joints[0].current.widthMm, 20);
  assert.equal(data.joints[0].current.spanMm, 3200);
  assert.equal(data.schedule[0].current.areaM2, 18.95);
  assert.ok(data.schedule[0].flags.includes('Insulation reduced by 40 mm'));
  await page.selectOption('#risk', 'Bridge candidate');
  assert.equal(await page.locator('#list .row').count(), 3);
  await page.selectOption('#risk', 'Opening');
  assert.equal(await page.locator('#list .row').count(), 1);
  assert.match(await page.textContent('#list'), /Supply duct/);
  assert.doesNotMatch(await page.textContent('#list'), /Bridge risk/);
  await page.selectOption('#risk', 'Shift');
  assert.match(await page.textContent('#evidence'), /600 mm/);
  const bytes = await download('#bcf');
  const zip = unzipSync(bytes);
  const markups = Object.keys(zip).filter((name) => name.endsWith('markup.bcf'));
  assert.equal(markups.length, 1);
  assert.match(strFromU8(zip[markups[0]]), /envelope review .*600 mm/);
  await page.setInputFiles('#bcfFile', { name: 'a.bcf', mimeType: 'application/zip', buffer: bytes });
  await page.waitForSelector('#importNote:not(:empty)');
  assert.match(await page.textContent('#importNote'), /1 linked/);
  await page.click('#approve');
  await page.click('#confirm');
  await page.waitForSelector('#approve:has-text("Revoke")');
  assert.ok(!(await page.evaluate(() => JSON.stringify(localStorage).includes('0CPenvelope'))));
  await page.click('#schedule');
  assert.match((await download('#takeoff')).toString(), /Mineral wool 80 mm/);
  const hb = JSON.parse(await download('#context'));
  assert.equal(hb.shade_meshes.length, 2);
  const mesh = hb.shade_meshes[0].geometry;
  assert.ok(mesh.faces.length > 12);
  assert.equal(Math.max(...mesh.vertices.map((v) => v[2])), 3.2);
  await page.click('.assembly');
  assert.equal(await page.textContent('#state'), 'Garden facade');
  await page.click('#schedule');
  await page.check('#gapOnly');
  assert.match(await page.textContent('#assemblies'), /20 mm gap over 3200 mm/);
  assert.match((await download('#takeoff')).toString(), /20 mm over 3200 mm/);
  await page.click('.assembly');
  assert.match(await page.textContent('#evidence'), /Linear bridge candidate/);
  assert.equal(await page.getAttribute('#section', 'aria-pressed'), 'true');
  await page.click('#revision button:first-child');
  assert.match(await page.textContent('#evidence'), /No comparable gap/);
  async function run(a, b) {
    // Each reset loads a fresh local worker and WASM before choosing any file.
    await page.context().setOffline(false);
    await page.click('#reset');
    await page.waitForSelector('body[data-ready]');
    await page.context().setOffline(true);
    for (const [i, text] of [a, b].entries())
      if (text)
        await page.setInputFiles('#slot' + i + ' input', {
          name: i + '.ifc',
          mimeType: 'application/octet-stream',
          buffer: Buffer.from(text),
        });
    await page.click('#run');
    return report();
  }
  const revised = example(true).replace('LAYER(#14,80.', 'LAYER(#14,70.');
  const changed = await run(example(false), revised);
  assert.equal(changed.changes.find((r) => r.detail.shiftMm).decision, 'reopened');
  assert.equal(changed.joints.length, 0);
  assert.ok(changed.changes.every((c) => !c.detail.points[1]?.bridge));
  const snapshot = await run(example(true));
  assert.equal(await page.inputValue('#testRef'), '');
  assert.ok(snapshot.snapshot && snapshot.changes.every((c) => c.status === 'present'));
  assert.ok(await page.isHidden('#revision'));
  const filled = example(true).replace(
    'ENDSEC;\nEND-ISO',
    "#90=IFCRELFILLSELEMENT('0CPenvelope00000000090',$,$,$,#40,#50);\nENDSEC;\nEND-ISO",
  );
  await run(filled);
  await page.selectOption('#risk', 'Opening');
  assert.equal(await page.locator('#list .row').count(), 1);
  assert.match(await page.textContent('#list'), /Filled opening/);
  const unknown = await run(example(false), example(true).replace("'IsExternal'", "'Unknown'"));
  assert.ok(unknown.partial && unknown.changes.every((c) => c.status === 'unverified'));
  assert.equal(unknown.joints.length, 0);
  assert.ok(unknown.changes.every((c) => !c.detail.points[1]?.bridge));
  const rekeyed = await run(
    example(true),
    example(true).replace('0CPenvelope00000000030', '0CPenvelope00000000230'),
  );
  assert.ok(rekeyed.changes.length === 8 && rekeyed.changes.every((c) => c.status === 'unverified'));
  assert.equal(rekeyed.changes.filter((c) => c.reason.includes('replacement')).length, 4);
  const missing = await run(
    example(true),
    example(true).replace('0CPenvelope00000000060', '0CPenvelope00000000260'),
  );
  assert.equal(missing.changes.find((r) => !r.current[0]).status, 'unverified');
  const disappeared = await run(example(true), example(false));
  assert.equal(disappeared.changes.find((r) => r.status === 'resolved').baseline[0].name, 'Drain line');
  assert.deepEqual(errors, []);
});

test('stair type exposure applies to a landing unless the occurrence overrides it', () => {
  const ref = (value) => ({ value });
  const records = {
    1: { GlobalId: ref('stair') },
    2: { RelatedObjects: [ref(10)], RelatingObject: ref(1) },
    3: { RelatedObjects: [ref(1)], RelatingType: ref(4) },
    4: { HasPropertySets: [ref(5)] },
    5: { Name: ref('Pset_StairCommon'), HasProperties: [ref(6)] },
    6: { Name: ref('IsExternal'), NominalValue: ref(false) },
    7: { RelatedObjects: [ref(1)], RelatingPropertyDefinition: ref(8) },
    8: { Name: ref('Pset_StairCommon'), HasProperties: [ref(9)] },
    9: { Name: ref('IsExternal'), NominalValue: ref(true) },
  };
  const api = {
    GetLine: (_, id) => records[id],
    GetNameFromTypeCode: (id) => (id === 1 ? 'IfcStair' : 'IfcSlab'),
    GetTypeCodeFromName: (n) => n,
    GetLineType: (_, id) => id,
  };
  const landing = { PredefinedType: ref('LANDING') };
  function classify(override) {
    const ids = (_, type) =>
      ({ IFCRELDEFINESBYTYPE: [3], IFCRELAGGREGATES: [2], IFCRELDEFINESBYPROPERTIES: override ? [7] : [] })[
        type
      ] ?? [];
    return assemblyIndex(api, 0, {}, ids, [10])(10, 'IfcSlab', landing);
  }
  assert.equal(classify(false).assembly.external, false);
  assert.equal(classify(true).assembly.external, null);
});
