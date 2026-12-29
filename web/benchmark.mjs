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
// Optionally capture the historical unknown IDs and current depths for the
// independent Open CASCADE audit. Historical results have separate checks.
const audit = process.env.COORDPROOF_AUDIT;
const referenceDocs = process.env.COORDPROOF_REFERENCE_DOCS;
if (referenceDocs || audit) assert.ok(all && audit, 'Depth audit needs --all and COORDPROOF_AUDIT');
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

// One round duct and four solids missed by the original coarse grid. These are
// estimates in the common browser frame, not exact separating distances.
const hospital = [
  ['1$6L2mWnXDBOwqbrWowxT9', '17FgWlBgH3PASDyB6ea2P6', 1.01],
  ['0183u0rwf0rQClyhlpGyVN', '0L5SjV4BjBEO27Tw$mhMQ9', 104.16],
  ['03qaNJULP1cvoRu8cCb_45', '3XDmli$x900hbE9CJrbhNv', 492.3],
  ['1I13TIA1f1sxjHt01dLJZx', '3W4UPvPfv6vOSdYhV7_Pmt', 55.76],
  ['1VdPTSg7P7VfeWKM6ZpCOr', '3W4UPvPfv6vOSdYhV7_Pmt', 56.13],
];
// Active counts, baseline pair digest, count at 10 mm, unknown depths.
const expected = all
  ? {
      ventilation: [
        [1, 1, 3212],
        'bc0a216fa5a6306dc6e77b28df66570d1a8e94823fa6e623dd3c3febeacd1f37',
        3205,
        0,
      ],
      electrical: [
        [0, 0, 10331],
        '46e3d25014efabefe4017ff204c500ed1bc3c3ae64cfa0ad99742f1f5cfe10c9',
        9191,
        0,
      ],
      mech_ifc4: [[0, 0, 82], '98848484d2124372361b3594912f1cccdf2be8bb7a9714638b1d56ad634b2c8d', 72, 0],
      mep: [[0, 0, 719], '7be693d1e70dbb99b8b36e47a5253140aaa9dc2d98ac5dcd9bc6773775d4da18', 683, 0],
    }
  : {
      mep: [[0, 0, 103], 'f222b9a71a1b4c465bb9a49e2fce0b16f1cf32ca8d3a577ee98c1097e6f4b616', 89, 0],
      ventilation: [[1, 1, 3], '4e58b504048e6d400de438e0eb6e98adf6766f8ff818a5f15e5c6bd8dd7dbc70', 3, 0],
      electrical: [[0, 0, 20], 'd44a7c8eeb86a4617bd6092e9ddcbf2407dd1c106adc5b3faebbcc7b9f22575c', 18, 0],
      mech_ifc4: [[0, 0, 32], '9e597fac20843f66e3964041b9fb005de17048e109a1258c7e096458496917c1', 26, 0],
    };

const server = spawn('python3', [
  '-u',
  '-m',
  'http.server',
  '0',
  '--bind',
  '127.0.0.1',
  '--directory',
  referenceDocs || '../docs',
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
    if (referenceDocs && project !== 'sixty5') continue;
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
        if (error) throw Error(error);
        await page.evaluate(
          () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
        );
        const seconds = +((performance.now() - start) / 1000).toFixed(3);
        const event = page.waitForEvent('download');
        await page.click('#save');
        const { changes, ignored, toleranceMm, models, partial, geometryBytes } = JSON.parse(
          await readFile(await (await event).path()),
        );
        assert.equal(toleranceMm, 0.1);
        if (discipline === 'electrical') {
          assert.equal(ignored.length, all ? (referenceDocs ? 8 : 7) : 1);
          if (!referenceDocs) {
            if (all) {
              // The 7 × 7 section alone returned 0.09 mm. Independent
              // triangulation gives 0.18873 mm on this PVC bend.
              const bend = changes.find(
                (r) => r.ids.join('/') === '3EyhfCtvL5SRkPYszrQ1is/2$GiA0FALCKuqNnxjNZIFj',
              );
              assert.ok(bend?.depths.every((d) => d.method === 'surface' && d.mm === 0.19));
            }
          }
          const contact = ignored.find((r) => r.ids[0] === '2vM2qjVqT7t9C60xauaSSe');
          assert.deepEqual(contact.ids, ['2vM2qjVqT7t9C60xauaSSe', '3BkEVBCnD0AgU7rjkPHeOO']);
          assert.deepEqual(
            contact.depths.map((d) => d.mm),
            [0, 0],
          );
        }
        const unmeasured = changes.filter((c) => c.depths.some((d) => d?.mm === null)).length;
        const dental = project === 'dental_clinic';
        const [expectedCounts, expectedHash, thresholdCount, unknown] = expected[discipline];
        if (referenceDocs) {
          const missing = changes.filter((c) => c.depths.some((d) => d?.mm === null)).map((c) => c.ids);
          assert.equal(missing.length, discipline === 'ventilation' ? 1104 : 983);
          await writeFile(join(audit, discipline + '-before.json'), JSON.stringify(missing));
          console.log(discipline, missing.length, 'historical unmeasured pairs');
          continue;
        }
        assert.equal(unmeasured, unknown);
        // The 251 structural wall axes are reference curves with no body triangles.
        if (project === 'sixty5') assert.ok(models.every((m) => m.emptyParts === 0));
        const recovered = models.reduce((total, m) => total + m.recovered, 0);
        assert.equal(recovered, all && discipline === 'mech_ifc4' ? 1649 : 0);
        if (all) {
          assert.equal(
            models[0].elements,
            { ventilation: 12034, electrical: 19875, mech_ifc4: 19670, mep: 10352 }[discipline],
          );
          // Count retained mesh buffers and transforms, not browser process RSS.
          assert.ok(geometryBytes > 0 && geometryBytes < 40 * 1024 * 1024);
          if (dental) {
            const surfaces = changes.filter((c) =>
              c.depths.every((d) => d?.method === 'surface' && d.mm > 0),
            );
            assert.equal(surfaces.length, 32);
            assert.equal(
              hash(JSON.stringify(surfaces.map((c) => c.ids).sort())),
              '339155f31dd109edf1a1864ef82771691bc5842d4069c630b8477ed89bb611b1',
            );
          }
        }
        // The full hospital structure includes one stair without its own representation.
        const incomplete = dental || (all && discipline === 'mech_ifc4');
        assert.equal(partial, incomplete);
        assert.equal(await page.isVisible('#partial'), incomplete);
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
        await page.click('#group');
        const groupCount = await page
          .locator('#group')
          .evaluate((el) => Number(el.textContent.replace(/[^0-9]/g, '')));
        assert.ok(groupCount > 0 && groupCount <= changes.length);
        await page.click('#group');
        const fingerprint = hash(JSON.stringify(changes.map((c) => [c.ids, c.status, c.depths]).sort()));
        reference ??= fingerprint;
        assert.equal(fingerprint, reference, 'Pair set changed between runs');
        assert.deepEqual(counts, expectedCounts);
        const digest = hash(JSON.stringify(baseline));
        assert.equal(digest, expectedHash);
        if (discipline === 'ventilation') {
          assert.deepEqual(changes.find((c) => c.status === 'new').ids, [
            '3igRO4ckn8pgaXEITR_Frq',
            '0PlwGGcLHCAQLNhDCdAa0W',
          ]);
        }
        if (audit && project === 'sixty5' && run === 1) {
          const rows = changes.map(({ ids, depths, status }) => ({ ids, depths, status }));
          await writeFile(join(audit, discipline + '-after.json'), JSON.stringify(rows));
        }
        // Threshold changes and issue exchange are outside the timed interval.
        await page.fill('#limit', '10');
        const at10 = Number(await page.textContent('#total'));
        assert.equal(at10, thresholdCount);
        await page.fill('#limit', '0.1');
        // Dental splits cleanly by class. The largest Sixty5 models exceed
        // the in-tab BCF resource cap. Exercise their busiest structural ID.
        const sample = all && project === 'sixty5';
        const groups = new Map();
        for (const row of changes) {
          const structure = row.current[1] ?? row.baseline[1];
          const filter = sample ? structure.id : changes.length > 500 ? structure.type : '';
          groups.set(filter, (groups.get(filter) ?? 0) + 1);
        }
        const batches = sample ? [[...groups].sort((a, b) => b[1] - a[1])[0]] : [...groups];
        let linked = 0;
        for (const [filter, count] of batches) {
          await page.fill('#search', filter);
          assert.ok(count <= 500);
          assert.equal(await page.textContent('#bcf'), 'BCF · ' + count + ' ↓');
          const download = page.waitForEvent('download');
          await page.click('#bcf');
          const file = join(dir, discipline + linked + '.bcf');
          await (await download).saveAs(file);
          await page.setInputFiles('#bcfFile', file);
          await page.waitForFunction(
            (n) => document.querySelector('#importNote').textContent.startsWith(n + ' linked · 0 skipped'),
            count,
          );
          linked += count;
        }
        assert.equal(linked, sample ? (discipline === 'electrical' ? 484 : 265) : changes.length);
        console.log(
          JSON.stringify({
            project,
            discipline,
            run,
            geometryBytes,
            recovered,
            seconds,
            meshes,
            counts,
            at10,
            unmeasured,
            groupCount,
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
