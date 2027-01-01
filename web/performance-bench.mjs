import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

if (process.env.COORDPROOF_OFFICE)
  assert.ok(
    process.env.ENERGYPLUS && process.env.COORDPROOF_EPW,
    'COORDPROOF_OFFICE requires ENERGYPLUS and COORDPROOF_EPW',
  );

async function energy(page, download, weather) {
  const dir = await mkdtemp(join(tmpdir(), 'coordproof-cell-'));
  try {
    await page.selectOption('#period', weather ? 'year' : 'day');
    const input = await download('#exportCell');
    const path = join(dir, 'panel.epJSON');
    await writeFile(path, input);
    execFileSync(process.env.ENERGYPLUS, ['-d', dir, ...(weather ? ['-w', weather] : []), path], {
      timeout: 120000,
    });
    const log = await readFile(join(dir, 'eplusout.err'), 'utf8');
    assert.match(log, /Completed Successfully-- 0 Warning; 0 Severe Errors/);
    await page.setInputFiles('#energyFile', join(dir, 'eplusout.csv'));
    await page.waitForSelector('#energySave:visible,#energyError:not(:empty)');
    assert.equal(await page.textContent('#energyError'), '');
    const report = JSON.parse(await download('#energySave'));
    assert.equal(report.result.hours, weather ? 8760 : 24);
    assert.ok(Math.abs(report.result.meanAirC - 20) < 0.1 && report.result.heatingKWh > 0);
    if (!weather)
      assert.ok(Math.abs(report.result.peakAbsW / (report.run.area * report.run.u * 20) - 1) < 0.0001);
    return report;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// The 26.2 Small Office example ships with the annual run disabled.
// Apply each browser variant to the same outdoor wall and retain the log.
async function office(page, download, name, root) {
  const model = JSON.parse(await readFile(process.env.COORDPROOF_OFFICE));
  Object.values(model.SimulationControl)[0].run_simulation_for_weather_file_run_periods = 'Yes';
  const source = Buffer.from(JSON.stringify(model));
  await page.setInputFiles('#epModel', {
    name: 'office.epJSON',
    mimeType: 'application/json',
    buffer: source,
  });
  const wall = 'Perimeter_ZN_1_wall_south';
  await page.selectOption('#epWall', wall);
  const variant = await download('#epApply');
  const edited = JSON.parse(variant);
  assert.match(edited['BuildingSurface:Detailed'][wall].construction_name, /^CoordProof /);
  assert.deepEqual(edited['FenestrationSurface:Detailed'], model['FenestrationSurface:Detailed']);
  const cases = [[name, variant]];
  if (name === 'digital_hub') cases.unshift(['original', source]);
  for (const [label, buffer] of cases) {
    const dir = await mkdtemp(join(tmpdir(), 'coordproof-office-'));
    try {
      const target = join(dir, 'office.epJSON');
      await writeFile(target, buffer);
      execFileSync(process.env.ENERGYPLUS, ['-w', process.env.COORDPROOF_EPW, '-d', dir, target], {
        timeout: 120000,
      });
      const log = await readFile(join(dir, 'eplusout.err'), 'utf8');
      assert.match(log, /Completed Successfully-- +[0-9]+ Warning; 0 Severe Errors/);
      if (root) await writeFile(join(root, label + '.office.err'), log);
      console.log('Office', label, log.trim().split('\n').at(-1));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}

export async function performanceBench(page, download, name, id) {
  await page.selectOption('#dimension', '3');
  const start = performance.now();
  await page.click('#simulate');
  await page.waitForSelector('#thermalSave:enabled,#thermalError:not(:empty)');
  assert.equal(await page.textContent('#thermalError'), '');
  const ms = Math.round(performance.now() - start);
  const volume = await download('#thermalSave');
  const { host, solution } = JSON.parse(volume);
  assert.equal(host.id, id);
  assert.ok(solution.chi > 0 && solution.imbalance < 1e-6);
  console.log('Point', name, ms, solution.chi, solution.minInsideC);
  const root = process.env.COORDPROOF_ENVELOPE;
  if (root) await writeFile(join(root, name + '.volume.json'), volume);
  if (process.env.ENERGYPLUS) {
    await page.click('#energyTab');
    if (process.env.COORDPROOF_OFFICE) await office(page, download, name, root);
    for (const weather of [null, process.env.COORDPROOF_EPW].filter((w) => w !== undefined)) {
      const report = await energy(page, download, weather);
      assert.equal(report.host.id, id);
      console.log('EnergyPlus', name, JSON.stringify(report.result));
      if (root)
        await writeFile(join(root, name + (weather ? '.year.json' : '.day.json')), JSON.stringify(report));
    }
  }
  if (name === 'digital_hub' && process.env.COORDPROOF_LOGGER) {
    await page.click('#fieldTab');
    await page.fill('#fieldRef', '10.17632/3gms2zvykb.2');
    await page.fill('#observer', 'Hani Alkhatib · published dataset');
    await page.fill('#fieldDate', '2025-04-18');
    await page.fill(
      '#findings',
      'Greenway Hub NW window. Independent logger series, no site inspection by CoordProof.',
    );
    await page.setInputFiles('#logger', process.env.COORDPROOF_LOGGER);
    await page.click('#inspect');
    await page.waitForSelector('#fieldSave:enabled,#fieldError:not(:empty)');
    assert.equal(await page.textContent('#fieldError'), '');
    const report = JSON.parse(await download('#fieldSave'));
    assert.deepEqual(report.projects, []);
    assert.equal(report.host, null);
    const { u, valid, missing, status } = report.result;
    assert.deepEqual([valid, missing, status], [1006, 2, 'Inconclusive']);
    assert.ok(Math.abs(u - 1.3076231959322149) < 1e-10);
    console.log('Greenway', JSON.stringify(report.result));
  }
}
