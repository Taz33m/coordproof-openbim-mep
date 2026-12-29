// From web/: node successive.mjs ../build/salon 3 [--download]
// Consecutive commits touching the actual project IFC, oldest first.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const versions = [
  [
    '1c4c59194e9c7922533a91a8c8aa6d3450fa159e',
    'd16d4e4ee1af6dd1bc10726dffd8499f1c5d150c0bc79c60fc1f79ae9ee75536',
  ],
  [
    '61bd4d6ab8ff626e598ab8e9251b5f4bdd917766',
    'f9c32815a2473fbdbc38076be6188648b093798fe1e97713f63c267539a74b27',
  ],
  [
    '242213df13f4497f5ea3f6562e1c0c4a0822abe8',
    '3793ef82860f84da5e07153861768a22d1cbf683cf6885f1462b3f8f0e59066f',
  ],
  [
    '3ee9f8334384efb21d9c2d14a3ae2459b6922f1f',
    '4ecf3576008b46d7e3b998caa8c86ef96f6c573ff087a14923743447d242be0e',
  ],
  [
    'b8945ba33420f8ed106b4c1e273672c6d74efa51',
    '827502d2ea99a9697ebe0c53849b2af12992dc5730aca22c0b56167cf15a1e2b',
  ],
  [
    'e4db2ddccb7b71e2eb8e3f4853aa8352e1fa83bd',
    '98a26911be61dfd5b1887e530d23c6448678424025370c3a35970f0afeedfae4',
  ],
];
const expected = [
  [3, 0, 673, 313],
  [6, 4, 669, 317],
  [86, 0, 196, 794],
  [40, 0, 282, 62],
  [1, 1, 316, 53],
];
const root = resolve(process.argv[2] ?? '../build/salon');
const runs = Number(process.argv[3] ?? 3);
assert.ok(Number.isSafeInteger(runs) && runs > 0);
await mkdir(root, { recursive: true });
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const files = [];
for (const [commit, hash] of versions) {
  const path = join(root, commit.slice(0, 8) + '.ifc');
  if (
    process.argv.includes('--download') &&
    !(await access(path).then(
      () => true,
      () => false,
    ))
  ) {
    const file = encodeURIComponent('Models and CAD/BlenderBIM/Salon_Studios.ifc');
    const url =
      'https://gitlab.com/api/v4/projects/47282026/repository/files/' +
      file +
      '/raw?ref=' +
      commit +
      '&lfs=true';
    const response = await fetch(url);
    assert.ok(response.ok, 'GitLab returned ' + response.status);
    const bytes = new Uint8Array(await response.arrayBuffer());
    assert.equal(sha(bytes), hash);
    await writeFile(path, bytes, { flag: 'wx' });
  }
  assert.equal(sha(await readFile(path)), hash, path);
  files.push(path);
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
  const [msg] = await once(server.stdout, 'data');
  const url = 'http://127.0.0.1:' + msg.toString().match(/port (\d+)/)[1] + '/app/';
  browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  console.log(browser.version());
  for (let i = 0; i < files.length - 1; i++) {
    let reference;
    for (let run = 1; run <= runs; run++) {
      const page = await browser.newPage();
      try {
        await page.goto(url);
        await page.waitForSelector('body[data-ready]');
        await page.context().setOffline(true);
        for (const side of [0, 1]) await page.setInputFiles('#slot' + side + ' input', files[i + side]);
        const start = performance.now();
        await page.click('#run');
        await page.waitForSelector('#view canvas, #notice:not(:empty)');
        assert.equal(await page.textContent('#notice'), '');
        await page.evaluate(
          () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
        );
        const seconds = +((performance.now() - start) / 1000).toFixed(3);
        const event = page.waitForEvent('download');
        await page.click('#save');
        const { changes, ignored, partial, models, toleranceMm } = JSON.parse(
          await readFile(await (await event).path()),
        );
        const counts = ['new', 'resolved', 'persistent', 'unverified'].map(
          (s) => changes.filter((c) => c.status === s).length,
        );
        assert.deepEqual(counts, expected[i]);
        assert.equal(toleranceMm, 0.1);
        const subset = changes.filter((c) => c.status === 'new' || c.status === 'resolved');
        for (const { status, depths } of subset) {
          assert.deepEqual(
            depths.map((d) => !!d && d.mm > toleranceMm),
            [status === 'resolved', status === 'new'],
          );
        }
        // Both controls are ignored. Only the furniture has positive volume.
        function control(key, mm) {
          const pair = ignored.find((c) => c.ids.join('/') === key);
          assert.deepEqual(
            pair.depths.map((d) => d.mm),
            [mm, mm],
          );
          subset.push(pair);
        }
        if (i === 0) control('305xAgWzL4a8NKKtmqQZQO/3nkL0xHeL8WAU6tB3Dpl20', 0.01);
        if (i === 3) control('139SZXAQ57rP9h71Cyg2Fo/23ohdSQkD3uwwKiX0VWGkj', 0);
        assert.equal(models[0].project, models[1].project);
        assert.ok(partial && models.every((m) => m.excluded.length > 0));
        assert.equal(
          changes.length,
          counts.reduce((a, b) => a + b),
        );
        assert.ok(changes.filter((c) => c.status === 'resolved').every((c) => c.current.every(Boolean)));
        assert.ok(changes.filter((c) => c.status === 'unverified').every((c) => c.reason && !c.decision));
        assert.equal(await page.isVisible('#approve'), false);
        const missing = changes.filter((c) => c.current.includes(null)).length;
        assert.ok(changes.filter((c) => c.current.includes(null)).every((c) => c.status === 'unverified'));
        assert.equal(missing, [0, 3, 731, 3, 5][i]);
        if (run === 1 && process.argv.includes('--solids')) {
          const child = spawn('python3', ['../benchmarks/revision_solids.py', files[i], files[i + 1]], {
            stdio: ['pipe', 'inherit', 'inherit'],
          });
          child.stdin.end(JSON.stringify(subset.map(({ ids, depths }) => [ids, depths])));
          const [code] = await once(child, 'close');
          assert.equal(code, 0, 'Independent solid checks failed');
        }
        const fingerprint = sha(
          JSON.stringify(changes.map((c) => [c.ids, c.status, c.depths, c.reason]).sort()),
        );
        reference ??= fingerprint;
        assert.equal(fingerprint, reference);
        await page.click('#group');
        const groups = Number((await page.textContent('#group')).split(' ')[0].replaceAll(',', ''));
        assert.ok(groups > 0 && groups <= changes.length);
        console.log(
          JSON.stringify({
            from: versions[i][0].slice(0, 8),
            to: versions[i + 1][0].slice(0, 8),
            run,
            counts,
            missing,
            groups,
            excluded: models.map((m) => m.excluded.length),
            seconds,
            fingerprint,
          }),
        );
      } finally {
        await page.close();
      }
    }
  }
} finally {
  await browser?.close();
  server.kill();
}
