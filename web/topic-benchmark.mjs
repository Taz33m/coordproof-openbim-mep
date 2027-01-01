// Run from web/. The downloader only requests the public, pinned benchmark data.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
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

const digests = {
  'BIMcollab.bcf': '2981e24b5c46f03aaf95e6a33470f1dc6148f1c6042ba54df976a0a1556b61a4',
  'Controle FEK 07-05-2015.bcfzip': 'a80d6387bca809b07f53e213b10dbb7b1ecf78603fe22878845ae066ace1f55b',
  'Controle FEK 16-04-2015.bcfzip': '7f955f5112e86503f1677a4e97f74f246d0237a22bbabfcf7a34826e3536183e',
  'Controle Geelen V1 20-03-2015.bcfzip': '68c7b85f59c5446b37530362cce59313aa51e979e7795b2add74e58c77479a5a',
  'Controle Geelen V2 20-03-2015.bcfzip': 'c90d0b35de776589f7ce0e90df018e0c1ea2da6e38c39bcee4aab6d3c5ee504b',
  'Controle Geelen V3+Dak 20-03-2015.bcfzip':
    'fb51ce7b7f073508d6343552a2eafb76a25578ec42de3b608f600d088afde21b',
  'Controle Linden 11-05-2015.bcfzip': '8203d5430b0cd2479e8f6f76e0b624efccd3a7fef1802b3fd0636b77258c2020',
  'Controle Linden 18-05-2015.bcfzip': 'b9e84ce5f738f8e118d047b2d34ad2741e8661ee33a3f8efac9beebeb9d960bb',
  'Controle Multicom 01-04-2015.bcfzip': 'e6e5e1bbd81efeb4eca03fafda3c592d1fd422a158bbe6cd872c1c3b6f774c56',
  'Controle Multicom 10-04-2015.bcfzip': 'b058b9704b9025da882f5fd0add39f2902dd997094db11c1ea45d6ef3c2578ee',
  'Controle Multicom 26-03-2015.bcfzip': 'e81542cfc908f904b97e6958fc53b7a1b7f08cd1f48cdef567599e8cf367c841',
  'Controle Multicom 31-03-2015.bcfzip': 'f6c73b3c7c20a12acdad08f965258dc85c3f1c04d91deadcd91e6de019edc4d9',
  'Controle Waardo 18-03-2015.bcfzip': 'a5c0f9df691a23feb687541829cabb59d934b769ebda0b21b260f99f5f27bf43',
  'Controle Waardo 26-03-2015.bcfzip': '165b93dd54712c7330d6dd80cff40e4c7dc578999d6bede0a89181b1c97524c8',
  'Controle Willemsen 17-06-2015.bcfzip': 'aae8983232fb1c0bd370a5346ae8381bb270fdf613cb6b38b75eca834bc9a037',
  'Controle Willemsen 19-06-2015.bcfzip': 'e83bca3c64a346dfcfb60b08b452ecf4c12f7e61b65dcb1ce37a3dfd82001f14',
  'Controle Willemsen 26-05-2015.bcfzip': '5f62ee518ec8550c39cc3fbae83e0d475a2367e3346893397f414481e1daaf9a',
  'Example.bcf': '756a7570f9a6ed166dc69b219a536d29a26ce0953cdaf9d6c4f21c14487457ef',
  'Example_updated.bcf': '922ce355215f8e17b26e7de1625da95eb5082b81910608af43a1df81cdd5ccaf',
  'Subset.bcf': '492d7a099849306ff9227eafa60cc84da8c70b18bd03dfd6b44966803e880efc',
};
function verify(name, bytes) {
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    digests[name],
    'Unexpected archive contents for ' + name,
  );
}
await mkdir(root, { recursive: true });
for (const [name, url] of urls) {
  const path = join(root, name);
  try {
    verify(name, await readFile(path));
  } catch (error) {
    if (error.code !== 'ENOENT' || !process.argv.includes('--download')) throw error;
    const response = await fetch(url);
    assert.ok(response.ok, 'Download failed for ' + name);
    const bytes = new Uint8Array(await response.arrayBuffer());
    verify(name, bytes);
    await writeFile(path, bytes, { flag: 'wx' });
  }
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
    const ordered = times.toSorted((x, y) => x - y);
    const middle = Math.floor(runs / 2);
    console.log(
      JSON.stringify({
        a,
        b,
        expected,
        times,
        median: runs % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2,
      }),
    );
  }
} finally {
  await browser?.close();
  server.kill();
}
