// Run from web/ with a local IFC-Bench projects directory. Never send model data over HTTP.
import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const root = resolve(process.argv[2] ?? '../build/projects');
const runs = Number(process.argv[3] ?? 3);
assert(Number.isSafeInteger(runs) && runs > 0, 'Expected a positive number of runs');
const all = process.argv.includes('--all');
const inputs = {
  'dental_clinic/mep.ifc': '72bdbfeb104d044bcd1ae644f9a5c6e72fd7750c2fd15fe98de2c53a04850e8d',
  'dental_clinic/str.ifc': '3351ee3bd19aea39167ba466237fe06de64ea391b0a31b0aacc017c84311e14d',
  'sixty5/electrical.ifc': 'adb8d5eda2c706a1fded2a00bd38d845e35f513e2f6ba048fc6228274dfb3986',
  'sixty5/str.ifc': '79f294c643438ac7a494e4871857244c2de0eefa536eda5977af20640a301a22',
  'sixty5/ventilation.ifc': 'c78f6ad085961500f0890bbffda9e171c1342c5865ca152f64098dd4da644cca',
  'west_riverside_hospital/mech_ifc4.ifc': '04a29bc312fe0b026634ad86390e8b72c1d1c1765255351f787503d3d8ce1c13',
  'west_riverside_hospital/str_ifc4.ifc': '7eed88eb21dafdc5a5950d9b1ee18df3fd00fcd376a14fd1bae80658e371975e',
};
for (const [file, expected] of Object.entries(inputs)) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(join(root, file))) digest.update(chunk);
  assert.equal(digest.digest('hex'), expected, file);
}
const dir = await mkdtemp(join(tmpdir(), 'coordproof-'));
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

// Same controlled placement and representation swap as sixty5_revision.py.
async function revision(file) {
  const text = (await readFile(file)).toString('latin1');
  const refs = ['1pfTq3AHL9GPxAqiCdMg7v', '3igRO4ckn8pgaXEITR_Frq'].map((id) => {
    const line = text.match(new RegExp("IFCFLOWSEGMENT\\('" + id + "'.*"))?.[0];
    const pair = line?.match(/,#\d+,#\d+,/);
    if (!pair) throw Error('Unexpected Sixty5 ventilation input');
    return { line, pair: pair[0] };
  });
  const revised = join(dir, 'revised.ifc');
  let data = text;
  for (const [i, ref] of refs.entries())
    data = data.replace(ref.line, () => ref.line.replace(ref.pair, refs[1 - i].pair));
  await writeFile(revised, data, 'latin1');
  return revised;
}

// Only these pinned inputs have known meshing failures. A different failure,
// a different file, or an unexpected success requires reviewing the benchmark.
const limits = {
  sixty5: 'Geometry budget exceeded.',
  west_riverside_hospital: '1649 represented elements could not be meshed, including IfcDuctFitting.',
  dental_clinic: 'IFC engine could not mesh this scope.',
};
const expected = {
  ventilation: [[1, 1, 3], '4e58b504048e6d400de438e0eb6e98adf6766f8ff818a5f15e5c6bd8dd7dbc70'],
  electrical: [[0, 0, 20], 'd44a7c8eeb86a4617bd6092e9ddcbf2407dd1c106adc5b3faebbcc7b9f22575c'],
  mech_ifc4: [[0, 0, 31], '3b5aedd0afa3ac42ccd5ea8825d5394a82604f52de0cf24f2ac0ff470fff1e04'],
};

const server = spawn('python3', [
  '-u',
  '-m',
  'http.server',
  '0',
  '--bind',
  '127.0.0.1',
  '--directory',
  '../docs',
]);
let browser;
try {
  const [msg] = await once(server.stdout, 'data');
  const port = msg.toString().match(/port (\d+)/)[1];
  browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  console.log(browser.version());
  for (const [project, discipline, structure] of [
    ['sixty5', 'ventilation', 'str'],
    ['sixty5', 'electrical', 'str'],
    ['west_riverside_hospital', 'mech_ifc4', 'str_ifc4'],
    ['dental_clinic', 'mep', 'str'],
  ]) {
    const mep = join(root, project, discipline + '.ifc'),
      str = join(root, project, structure + '.ifc');
    const files = discipline === 'ventilation' ? [mep, await revision(mep), str] : [mep, null, str, str];
    let reference;
    for (let run = 1; run <= runs; run++) {
      const page = await browser.newPage();
      try {
        await page.goto('http://127.0.0.1:' + port + '/app/');
        await page.waitForSelector('body[data-ready]');
        await page.context().setOffline(true);
        await page.click('#mode button:last-child');
        if (!all) {
          await page.selectOption('#inputs .group:first-child select', 'IfcFlowSegment');
          await page.selectOption('#inputs .group:last-child select', 'IfcBeam');
        }
        for (const [i, file] of files.entries())
          if (file) await page.setInputFiles('#slot' + i + ' input', file);
        const start = performance.now();
        await page.click('#run');
        await page.waitForSelector('#view canvas, #notice:not(:empty)', { timeout: 130000 });
        const error = await page.innerText('#notice');
        const limit = all || project === 'dental_clinic' ? limits[project] : null;
        if (limit) {
          assert.ok(
            error.startsWith(discipline + '.ifc — ' + limit),
            error || 'Unexpected success for ' + discipline,
          );
          console.log({ project, discipline, expectedLimit: error });
          break;
        }
        if (error) throw Error(error);
        await page.evaluate(
          () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
        );
        const seconds = +((performance.now() - start) / 1000).toFixed(3);
        const event = page.waitForEvent('download');
        await page.click('#save');
        const { changes, ignored, toleranceMm } = JSON.parse(await readFile(await (await event).path()));
        assert.equal(toleranceMm, 0.1);
        if (discipline === 'electrical') {
          assert.equal(ignored.length, 1);
          assert.deepEqual(ignored[0].ids, ['2vM2qjVqT7t9C60xauaSSe', '3BkEVBCnD0AgU7rjkPHeOO']);
          assert.deepEqual(
            ignored[0].depths.map((d) => d.mm),
            [0, 0],
          );
        }
        const unmeasured = changes.filter((c) => c.depths.some((d) => d?.mm === null)).length;
        assert.equal(unmeasured, discipline === 'mech_ifc4' ? 4 : 0);
        const baseline = changes
          .filter((c) => c.status !== 'new')
          .map((c) => c.ids)
          .sort();
        const counts = ['new', 'resolved', 'persistent'].map(
          (status) => changes.filter((c) => c.status === status).length,
        );
        const meshes = await page.locator('#models p').filter({ hasText: 'mesh buffers' }).textContent();
        const fingerprint = hash(JSON.stringify(changes.map((c) => [c.ids, c.status, c.depths]).sort()));
        reference ??= fingerprint;
        assert.equal(fingerprint, reference, 'Pair set changed between runs');
        const [expectedCounts, expectedHash] = expected[discipline];
        assert.deepEqual(counts, expectedCounts);
        const digest = hash(JSON.stringify(baseline));
        assert.equal(digest, expectedHash);
        if (discipline === 'ventilation') {
          assert.deepEqual(changes.find((c) => c.status === 'new').ids, [
            '3igRO4ckn8pgaXEITR_Frq',
            '0PlwGGcLHCAQLNhDCdAa0W',
          ]);
        }
        // Threshold changes and issue exchange are outside the timed interval.
        await page.fill('#limit', '10');
        const at10 = Number(await page.textContent('#total'));
        assert.equal(at10, { ventilation: 3, electrical: 18, mech_ifc4: 26 }[discipline]);
        await page.fill('#limit', '0.1');
        const download = page.waitForEvent('download');
        await page.click('#bcf');
        const file = join(dir, discipline + '.bcf');
        await (await download).saveAs(file);
        await page.setInputFiles('#bcfFile', file);
        await page.waitForSelector('#importNote:not(:empty)');
        assert.ok((await page.textContent('#importNote')).startsWith(changes.length + ' linked · 0 skipped'));
        console.log(
          JSON.stringify({
            project,
            discipline,
            run,
            seconds,
            meshes,
            counts,
            at10,
            unmeasured,
            linked: changes.length,
            baseline: digest,
          }),
        );
      } finally {
        await page.close();
      }
    }
  }
} finally {
  server.kill();
  await browser?.close();
  await rm(dir, { recursive: true, force: true });
}
