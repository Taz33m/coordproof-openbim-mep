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
};
// Closed solids missed by the original coarse section grid. These are
// estimates in the common browser frame, not exact separating distances.
const hospital = [
  ['0183u0rwf0rQClyhlpGyVN', '0L5SjV4BjBEO27Tw$mhMQ9', 104.39],
  ['03qaNJULP1cvoRu8cCb_45', '3XDmli$x900hbE9CJrbhNv', 492.3],
  ['1I13TIA1f1sxjHt01dLJZx', '3W4UPvPfv6vOSdYhV7_Pmt', 55.76],
  ['1VdPTSg7P7VfeWKM6ZpCOr', '3W4UPvPfv6vOSdYhV7_Pmt', 56.13],
];
const expected = {
  mep: all
    ? [[0, 0, 719], '7be693d1e70dbb99b8b36e47a5253140aaa9dc2d98ac5dcd9bc6773775d4da18']
    : [[0, 0, 103], 'f222b9a71a1b4c465bb9a49e2fce0b16f1cf32ca8d3a577ee98c1097e6f4b616'],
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
        const limit = all ? limits[project] : null;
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
        const { changes, ignored, toleranceMm, models, partial } = JSON.parse(
          await readFile(await (await event).path()),
        );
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
        const dental = project === 'dental_clinic';
        assert.equal(unmeasured, all && dental ? 32 : 0);
        assert.equal(partial, dental);
        assert.equal(await page.isVisible('#partial'), dental);
        const excluded = models.flatMap((m) => m.excluded);
        assert.equal(excluded.length, dental ? (all ? 5660 : 814) : 0);
        assert.equal(models[0].damaged, dental);
        assert.ok(excluded.every((e) => e.missing > 0));
        const skipped = new Set(excluded.map((e) => e.id));
        assert.ok([...changes, ...ignored].every((row) => !row.ids.some((id) => skipped.has(id))));
        if (discipline === 'mech_ifc4') {
          for (const [a, b, mm] of hospital) {
            const pair = changes.find((c) => c.ids[0] === a && c.ids[1] === b);
            assert.ok(
              pair?.depths.every((d) => d.method === 'section' && Math.abs(d.mm - mm) < 0.1),
              a,
            );
          }
        }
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
        assert.equal(
          at10,
          { ventilation: 3, electrical: 18, mech_ifc4: 26, mep: all ? 684 : 89 }[discipline],
        );
        await page.fill('#limit', '0.1');
        // Larger sets fit in disjoint batches by structural class.
        const filters = changes.length > 500 ? new Set(changes.map((row) => row.baseline[1].type)) : [''];
        let linked = 0;
        for (const type of filters) {
          await page.fill('#search', type);
          const count = type ? changes.filter((row) => row.baseline[1].type === type).length : changes.length;
          const download = page.waitForEvent('download');
          await page.click('#bcf');
          const file = join(dir, discipline + type + '.bcf');
          await (await download).saveAs(file);
          await page.setInputFiles('#bcfFile', file);
          await page.waitForFunction(
            (n) => document.querySelector('#importNote').textContent.startsWith(n + ' linked · 0 skipped'),
            count,
          );
          linked += count;
        }
        assert.equal(linked, changes.length);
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
            linked,
            excluded: excluded.length,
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
