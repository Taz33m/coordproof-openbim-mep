import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const sample = (name) => new URL('../../docs/app/sample/' + name + '.ifc', import.meta.url);
const example = async (name) =>
  JSON.parse(await readFile(new URL('../../examples/revisions/' + name + '.json', import.meta.url)));
const input = async (name) => ({
  name: name + '.ifc',
  mimeType: 'application/octet-stream',
  buffer: await readFile(sample(name)),
});

test('local IFC comparison in Chrome', { timeout: 90000 }, async (t) => {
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
  t.after(() => server.kill());
  const [message] = await once(server.stdout, 'data');
  const port = message.toString().match(/port (\d+)/)[1];
  const url = process.env.COORDPROOF_APP_URL || 'http://127.0.0.1:' + port + '/app/';
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const visit = async () => {
    await page.goto(url);
    await page.waitForSelector('body[data-ready]');
  };
  await visit();
  await page.click('#sample');
  await page.waitForSelector('#view canvas');
  assert.equal(await page.locator('.row').count(), 4);
  assert.equal(await page.innerText('#counts'), 'Baseline 3 → Current 3');
  const extension = await page.locator('#view canvas').evaluateHandle((canvas) =>
    canvas.getContext('webgl2').getExtension('WEBGL_lose_context'),
  );
  if (await extension.evaluate((ext) => !!ext)) {
    await extension.evaluate((ext) => ext.loseContext());
    await page.waitForSelector('#graphics:visible');
    await extension.evaluate((ext) => ext.restoreContext());
    await page.waitForSelector('#view canvas:visible');
    assert.equal(await page.isVisible('.tools'), true);
  }
  await page.click('[data-status=resolved]');
  assert.equal(await page.locator('.row').count(), 1);
  assert.equal(await page.innerText('#revision [aria-pressed=true]'), 'Baseline');
  await page.click('#revision button:last-child');
  assert.match(await page.textContent('#state'), /No clash/);
  await page.click('#isolate');
  await page.click('#all');
  await page.fill('#search', 'missing name');
  assert.equal(await page.locator('.row').count(), 0);
  const downloaded = page.waitForEvent('download');
  await page.click('#save');
  const report = JSON.parse(await readFile(await (await downloaded).path()));
  for (const name of ['baseline', 'current']) {
    const expected = (await example(name)).clashes.map((c) => [c.a.global_id, c.b.global_id]);
    const actual = report.changes
      .filter((c) => c.status !== (name === 'baseline' ? 'new' : 'resolved'))
      .map((c) => c.ids);
    assert.deepEqual(actual.sort(), expected.sort());
  }
  await page.click('#reset');
  await page.waitForSelector('body[data-ready]');
  await page.setViewportSize({ width: 375, height: 812 });
  const requests = [];
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) requests.push(r.method() + ' ' + r.url());
  });
  await page.context().setOffline(true);
  await page.click('#mode button:last-child');
  await page.setInputFiles('#slot0 input', await input('mechanical'));
  const drop = await page.evaluateHandle(
    (raw) => {
      const transfer = new DataTransfer();
      raw.forEach(([name, text]) => transfer.items.add(new File([text], name + '.ifc')));
      return transfer;
    },
    await Promise.all(['baseline', 'current'].map(async (n) => [n, await readFile(sample(n), 'utf8')])),
  );
  await page.dispatchEvent('#slot2 label', 'drop', { dataTransfer: drop });
  // An invalid optional revision must never silently become "reuse baseline".
  await page.setInputFiles('#slot1 input', {
    name: 'invalid.ifc',
    mimeType: 'text/plain',
    buffer: Buffer.alloc(0),
  });
  assert.equal(await page.isDisabled('#run'), true);
  await page.click('#slot1 button');
  assert.equal(await page.isDisabled('#run'), false);
  await page.click('#run');
  await page.waitForSelector('#view canvas');
  assert.equal(await page.textContent('#counts'), 'Baseline 13 → Current 11');
  for (const status of ['new', 'resolved', 'persistent']) {
    await page.click('[data-status=' + status + ']');
    assert.ok((await page.locator('.row').count()) > 0);
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
  assert.deepEqual(requests, []);
  await page.context().setOffline(false);
  await visit();
  for (const i of [0, 1]) await page.setInputFiles('#slot' + i + ' input', await input('mechanical'));
  await page.click('#run');
  await page.waitForSelector('#view canvas');
  assert.equal(await page.locator('.row:not(:has(.persistent))').count(), 0);
  assert.ok((await page.locator('.row').count()) > 0);
  await visit();
  await page.setInputFiles('#slot0 input', await input('baseline'));
  await page.setInputFiles('#slot1 input', await input('current'));
  await page.click('#run');
  await page.waitForSelector('#view canvas');
  assert.match(await page.textContent('#counts'), /^Baseline 0 → Current [1-9]/);
  assert.equal(await page.locator('.row:not(:has(.new))').count(), 0);
  await page.click('#revision button:first-child');
  assert.match(await page.textContent('#state'), /No clash/);
  for (const [file, pattern] of [
    [await input('baseline'), /Project IDs/],
    [{ name: 'bad.ifc', mimeType: 'text/plain', buffer: Buffer.from('not IFC') }, /IFC STEP/],
  ]) {
    await visit();
    await page.setInputFiles('#slot0 input', await input('mechanical'));
    await page.setInputFiles('#slot1 input', file);
    await page.click('#run');
    await page.waitForSelector('#notice:not(:empty)');
    assert.match(await page.textContent('#notice'), pattern);
  }
  assert.deepEqual(errors, []);
});
