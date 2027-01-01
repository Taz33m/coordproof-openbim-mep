// Run from web/. The downloader only requests the public, pinned benchmark data.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const root = resolve(process.argv[2] ?? '../build/bcf');
const runs = Number(process.argv[3] ?? 3);
assert.ok(Number.isSafeInteger(runs) && runs > 0);
const base =
  'https://raw.githubusercontent.com/semantecture/DataSetSchependomlaan/bf8af38030697bfe3b0871600447d628e71172f0/Coordination%20model%20and%20subcontractors%20models/Checks/BCF/';
const rwth =
  'https://raw.githubusercontent.com/Design-Computation-RWTH/federated-issue-management/44ea5c53d71ec545fa9285aca79149462716aef2/sample_data/';
const example = 'https://raw.githubusercontent.com/podestplatz/bcf/fc87a0dd355a434f4a9424be7fbdfd5511095282/';
const urls = new Map([
  ['Example.bcf', rwth + 'Example.bcf'],
  ['Example_updated.bcf', rwth + 'Example_updated.bcf'],
  ['BIMcollab.bcf', example + 'bcf-examples/Issues_BIMcollab_Example_pr_2018-01-31_17.08.bcf'],
  ['Subset.bcf', example + 'bcfplugin/rdwr/test_data/Issues_BIMcollab_Example.bcf'],
]);
function source(name) {
  if (urls.has(name)) return name;
  const file = 'Controle ' + name + '-2015.bcfzip';
  urls.set(file, base + encodeURIComponent(file));
  return file;
}
// New, changed, absent, unchanged. Null expects a refusal for zero shared IDs.
const cases = [
  ['FEK 16-04', 'FEK 07-05', [2, 1, 2, 0]],
  ['Geelen V1 20-03', 'Geelen V2 20-03', [0, 2, 3, 0]],
  ['Geelen V2 20-03', 'Geelen V3+Dak 20-03', null],
  ['Linden 11-05', 'Linden 18-05', [0, 1, 4, 0]],
  ['Multicom 26-03', 'Multicom 31-03', null],
  ['Multicom 31-03', 'Multicom 01-04', null],
  ['Multicom 01-04', 'Multicom 10-04', [3, 0, 1, 1]],
  ['Waardo 18-03', 'Waardo 26-03', [0, 2, 15, 0]],
  ['Willemsen 26-05', 'Willemsen 17-06', null],
  ['Willemsen 17-06', 'Willemsen 19-06', [0, 0, 7, 2]],
  ['Example.bcf', 'Example_updated.bcf', [0, 1, 0, 0]],
  ['BIMcollab.bcf', 'Subset.bcf', [0, 0, 20, 2]],
].map(([a, b, expected]) => [source(a), source(b), expected]);

await mkdir(root, { recursive: true });
for (const [name, url] of urls) {
  const path = join(root, name);
  if (
    process.argv.includes('--download') &&
    !(await access(path).then(
      () => true,
      () => false,
    ))
  ) {
    const response = await fetch(url);
    assert.ok(response.ok, 'Download failed for ' + name);
    await writeFile(path, new Uint8Array(await response.arrayBuffer()), { flag: 'wx' });
  }
  await access(path);
}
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
  const [line] = await once(server.stdout, 'data');
  const url = 'http://127.0.0.1:' + line.toString().match(/port (\d+)/)[1] + '/app/bcf.html';
  browser = await chromium.launch({ channel: 'chrome' });
  console.log(browser.version());
  for (const [a, b, expected] of cases) {
    const times = [];
    let reference;
    for (let i = 0; i < runs; i++) {
      const p = await browser.newPage();
      const errors = [];
      p.on('pageerror', (e) => errors.push(e.message));
      await p.goto(url);
      await p.context().setOffline(true);
      await p.setInputFiles('#baseline', join(root, a));
      await p.setInputFiles('#current', join(root, b));
      const ms = await p.evaluate(async () => {
        const start = performance.now();
        const run = document.getElementById('run');
        run.click();
        const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
        do {
          await frame();
        } while (run.disabled && performance.now() - start < 10000);
        await frame();
        return Math.round(performance.now() - start);
      });
      times.push(ms);
      const notice = await p.textContent('#notice');
      if (!expected) {
        assert.match(notice, /No shared topic IDs/);
        assert.ok(await p.isHidden('#results'));
      } else {
        assert.equal(notice, '');
        const event = p.waitForEvent('download');
        await p.click('#json');
        const report = JSON.parse(await readFile(await (await event).path(), 'utf8'));
        assert.deepEqual(
          ['New', 'Changed', 'Absent', 'Unchanged'].map((k) => report.counts[k]),
          expected,
        );
        assert.equal(report.shared, expected[1] + expected[3]);
        assert.equal(
          report.rows.filter((r) => r.transition === 'Marked closed').length,
          a === 'Example.bcf' ? 1 : 0,
        );
        if (a.startsWith('Controle '))
          assert.equal(report.rows.filter((r) => r.changed.includes('comments')).length, expected[1]);
        reference ??= report;
        assert.deepEqual(report, reference);
      }
      assert.deepEqual(errors, []);
      await p.close();
    }
    console.log(
      JSON.stringify({
        a,
        b,
        expected,
        times,
        median: times.toSorted((x, y) => x - y)[Math.floor(runs / 2)],
      }),
    );
  }
} finally {
  await browser?.close();
  server.kill();
}
