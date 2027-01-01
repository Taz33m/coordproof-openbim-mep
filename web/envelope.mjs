// Run from web/. See benchmarks/README.md for the pinned inputs.
import { performanceBench } from './performance-bench.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { serve } from './serve.mjs';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { chromium } from 'playwright-core';
import { versions } from './salon.mjs';

const root = resolve(process.argv[2] ?? '../build/projects');
const salon = resolve(process.argv[3] ?? '../build/salon');
const runs = Number(process.argv[4] ?? 3);
assert(Number.isSafeInteger(runs) && runs > 0);
const hash = (buffer) => createHash('sha256').update(buffer).digest('hex');
async function check(path, digest) {
  assert.equal(hash(await readFile(path)), digest, path);
  return path;
}
const projects = {
  digital_hub: {
    arc: '19d7d02d53c2b88e86890ee236297b12bbb0f7748030cd32ff6a22762e9966bb',
    ventilation: 'c0a1807875957c4154d45d14a3b5ed480dd3178a5bdc3262302a7eccf76d5cb1',
    plumbing: '0b1d6b0abd8d4cc3f5f798c7581bed2b39b40110ba6348d5470bbef646cfed79',
  },
  dental_clinic: {
    arc: 'b90fe57b8aa9329d762a564770e697d4f7357677484e3a78ede4ab6d2163c0c0',
    intact: '42891896e8b538ef9ad2b37fa9e22c8958724fb5c15e1735b100adcc440a9f06',
    mep: '72bdbfeb104d044bcd1ae644f9a5c6e72fd7750c2fd15fe98de2c53a04850e8d',
  },
  west_riverside_hospital: {
    arc_ifc4: '230afa4d72a59c9ce18cdd9a7bc7c5c3e409a46078de6e14b19741b4cf92cf09',
    mech_ifc4: '04a29bc312fe0b026634ad86390e8b72c1d1c1765255351f787503d3d8ce1c13',
  },
};
// Current contacts, both-plane candidates, modelled voids and unverified union.
const expected = {
  hub_revisions: [103, 28, 10, 22],
  hub_spaces: [103, 28, 10, 0],
  hub_control: [38, 0, 38, 0],
  digital_hub: [103, 28, 10, 0],
  dental_clinic: [242, 29, 0, 0],
  damaged: [201, 25, 0, 0],
  west_riverside_hospital: [110, 12, 34, 0],
  '61bd4d6a': [53, 24, 4, 53],
  '242213df': [53, 24, 4, 53],
  '3ee9f833': [17, 9, 0, 56],
  b8945ba3: [11, 7, 0, 14],
  e4db2ddc: [11, 7, 0, 11],
};
const cases = [];
for (const [name, models] of Object.entries(projects)) {
  const files = [];
  for (const [file, digest] of Object.entries(models))
    files.push(await check(join(root, name, file + '.ifc'), digest));
  if (name === 'dental_clinic')
    cases.push({ name: 'damaged', files: [files[0], files.pop()], snapshot: true });
  cases.push({ name, files, snapshot: true });
}
// Use the two published architectural versions, then the commit adding
// spaces. Keep the same services on each side. Their V1 project IDs differ.
const [latest, vent, plumbing] = cases.find((c) => c.name === 'digital_hub').files;
const hub = join(root, 'digital_hub');
const v1 = await check(
  join(hub, 'arc_v1.ifc'),
  'eff9b18a0a2fce6180d8f25c8cfe0e986d4d2e4a7a3ee69f375a105b20ca593c',
);
const v2 = await check(
  join(hub, 'arc_v2.ifc'),
  '7e5a7a0df3f07834daaaffebe6537634ed26631e464fc9d3bc8a0dc69901aba0',
);
cases.push(
  { name: 'hub_revisions', files: [v1, v2, vent, null, plumbing], snapshot: false },
  { name: 'hub_spaces', files: [v2, latest, vent, null, plumbing], snapshot: false },
);
// Controlled movement in memory only. Shift one board 25 mm along -X.
const original = await readFile(latest);
const moved = Buffer.from(
  original
    .toString('latin1')
    .replace('#219299= IFCCARTESIANPOINT((6.774954', '#219299= IFCCARTESIANPOINT((6.749954'),
  'latin1',
);
assert.ok(!moved.equals(original));
cases.push({
  name: 'hub_control',
  files: [latest, { name: 'control.ifc', mimeType: 'application/octet-stream', buffer: moved }],
  snapshot: false,
});
// Representative IFC sections. The conductivities are benchmark inputs,
// not material properties inferred from names or field measurements.
const scenarios = {
  digital_hub: ['23Np8uMAvEN9H6Ds49debS', [1.7]],
  dental_clinic: ['3LbNSBzHHBSuzhUUvuwAbw', [0.04, 0.18, 0.13, 0.12, 0.25]],
  west_riverside_hospital: ['3eq15PZlbCi8$6xdXFtxz7', [0.8]],
};
const history = [];
for (const [revision, digest] of versions)
  history.push(await check(join(salon, revision.slice(0, 8) + '.ifc'), digest));
for (let i = 1; i < history.length; i++)
  cases.push({ name: versions[i][0].slice(0, 8), files: history.slice(i - 1, i + 1), snapshot: false });
const server = await serve();
let browser;
try {
  const url = server.url + '?envelope';
  browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  console.log(browser.version());
  for (const { name, files, snapshot } of cases) {
    const times = [];
    let reference, summary;
    for (let run = 0; run < runs; run++) {
      const page = await browser.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(url);
      await page.waitForSelector('body[data-ready]');
      await page.context().setOffline(true);
      if (snapshot || files.length > 2) {
        await page.click('#mode button:last-child');
        if (files.length >= 3) await page.click('#addModel');
      }
      for (const [i, file] of files.entries())
        if (file) await page.setInputFiles('#slot' + (snapshot ? 2 * i : i) + ' input', file);
      const start = performance.now();
      await page.click('#run');
      await page.waitForSelector('#view canvas, #notice:not(:empty)', { timeout: 130000 });
      assert.equal(await page.textContent('#notice'), '');
      await page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
      );
      times.push(+((performance.now() - start) / 1000).toFixed(3));
      async function download(id) {
        const event = page.waitForEvent('download');
        await page.click(id);
        return readFile(await (await event).path());
      }
      const raw = await download('#save');
      const report = JSON.parse(raw);
      assert.equal(report.format, 'coordproof-envelope-v1');
      assert.equal(report.snapshot, snapshot);
      assert.equal(report.partial, !scenarios[name] && !['hub_spaces', 'hub_control'].includes(name));
      if (scenarios[name]) {
        for (const m of report.models) {
          assert.equal(m.excluded.length + m.emptyParts + m.unrepresented, 0);
          assert.ok(!m.damaged);
        }
      }
      if (name === 'damaged') assert.equal(report.models[1].excluded.length, 5660);
      const { changes, schedule } = report;
      const active = changes.filter(
        (c) => c.detail.points[1] && (c.depths[1].mm === null || c.depths[1].mm > 0.1),
      );
      assert.ok(changes.every((c) => c.status !== 'resolved' || c.current.every(Boolean)));
      assert.ok(changes.every((c) => !c.decision));
      const hosts = schedule.filter((r) => r.current);
      const count = (f) => active.filter((r) => r.detail.points[1][f]).length;
      summary = {
        name,
        assemblies: report.models[0].assembled.length,
        hosts: hosts.length,
        exterior: hosts.filter((r) => r.current.external).length,
        areas: hosts.filter((r) => r.current.areaM2).length,
        u: hosts.filter((r) => r.current.u).length,
        flags: schedule.filter(
          (r) => r.flags.includes('Materials changed') || r.flags.includes('Insulation evidence lost'),
        ).length,
        contacts: active.length,
        through: count('through'),
        bridges: count('bridge'),
        located: hosts.filter((r) => r.current.continuity?.located).length,
        usable: hosts.filter((r) => r.current.continuity?.ends).length,
        gaps: report.joints.length,
        void: count('openings'),
        risks: active.filter((c) => c.findings.includes('Bridge risk')).length,
        statuses: ['present', 'new', 'persistent', 'resolved', 'unverified'].map(
          (s) => changes.filter((c) => c.status === s).length,
        ),
        digest: hash(raw),
      };
      assert.deepEqual(
        [summary.contacts, summary.through, summary.void, summary.statuses[4]],
        expected[name],
      );
      const clinic = name === 'dental_clinic' || name === 'damaged';
      const isHub = name === 'digital_hub' || name.startsWith('hub_');
      assert.deepEqual([summary.located, summary.usable], clinic ? [76, 74] : isHub ? [14, 14] : [0, 0]);
      assert.equal(summary.bridges, name === 'dental_clinic' ? 29 : name === 'damaged' ? 25 : 0);
      assert.equal(summary.gaps, name === 'hub_control' ? 2 : 0);
      if (name === 'hub_control') {
        for (const joint of report.joints) {
          assert.ok(!joint.baseline && joint.current.corner);
          assert.deepEqual([joint.current.widthMm, joint.current.spanMm], [25, 820]);
        }
        assert.deepEqual(report.joints.map((j) => j.current.xyzM).sort(), [
          [6.8625, 26.825, -0.41],
          [6.8625, 6.775, -0.41],
        ]);
      }
      if (name.startsWith('hub_')) {
        assert.equal(summary.exterior, 107);
        assert.equal(summary.statuses[2], name === 'hub_revisions' ? 92 : summary.contacts);
        assert.equal(summary.statuses[1] + summary.statuses[3], 0);
        if (name === 'hub_revisions') {
          assert.equal(report.models[0].emptyParts, 4);
          assert.equal(changes.filter((c) => c.reason?.includes('replacement')).length, 11);
        }
      }
      if (run) assert.deepEqual(summary, reference);
      else {
        reference = summary;
        let thermal;
        if (scenarios[name]) {
          const [id, conductivities] = scenarios[name];
          await page.click('#performanceOpen');
          const value = await page
            .locator('#sectionHost option')
            .filter({ hasText: id })
            .getAttribute('value');
          await page.selectOption('#sectionHost', value);
          const fields = page.getByLabel('Conductivity in W/mK', { exact: true });
          assert.equal(await fields.count(), conductivities.length);
          for (const [i, k] of conductivities.entries()) await fields.nth(i).fill(String(k));
          await page.fill('#strip', '40');
          await page.fill('#stripK', '15');
          await page.click('#simulate');
          assert.equal(await page.textContent('#thermalError'), '');
          thermal = await download('#thermalSave');
          const { host, solution } = JSON.parse(thermal);
          assert.equal(host.id, id);
          assert.ok(solution.imbalance < 1e-6 && solution.psi > 0);
          await performanceBench(page, download, name, id);
          await page.keyboard.press('Escape');
          const bcf = await download('#bcf');
          await page.setInputFiles('#bcfFile', {
            name: 'review.bcf',
            mimeType: 'application/zip',
            buffer: bcf,
          });
          await page.waitForSelector('#importNote:not(:empty)');
          assert.ok(
            (await page.textContent('#importNote')).startsWith(changes.length + ' linked · 0 skipped'),
          );
        }
        await page.click('#schedule');
        const csv = await download('#takeoff');
        assert.match(csv.toString(), /Panel area estimate/);
        if (process.env.COORDPROOF_ENVELOPE) {
          const dest = join(process.env.COORDPROOF_ENVELOPE, name);
          await writeFile(dest + '.json', raw);
          if (thermal) await writeFile(dest + '.thermal.json', thermal);
          await writeFile(dest + '.csv', csv);
          if (summary.exterior) await writeFile(dest + '.hbjson', await download('#context'));
        }
      }
      if (!run && name === 'damaged') {
        await page.keyboard.press('Escape');
        await page.context().setOffline(false);
        await page.setInputFiles('#models input[type=file]', join(root, 'dental_clinic/intact.ifc'));
        await page.getByText('Review backup', { exact: true }).click();
        await page.waitForSelector('#view canvas');
        const clean = JSON.parse(await download('#save'));
        assert.equal(clean.partial, false);
        assert.equal(clean.models[1].backup.replacedBytes, 655360);
        assert.equal(clean.changes.length, expected.dental_clinic[0]);
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log(
      JSON.stringify({ ...summary, times, median: times.sort((a, b) => a - b)[Math.floor(runs / 2)] }),
    );
  }
} finally {
  await browser?.close();
  server.close();
}
