import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

import { unzipSync, zipSync, strToU8 } from 'fflate';

const fixtures = unzipSync(await readFile(new URL('../../docs/app/sample.zip', import.meta.url)));
const sample = (name) => Buffer.from(fixtures[name + '.ifc']);
const example = async (name) =>
  JSON.parse(await readFile(new URL('../../examples/revisions/' + name + '.json', import.meta.url)));
const input = async (name) => ({
  name: name + '.ifc',
  mimeType: 'application/octet-stream',
  buffer: sample(name),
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
  const exportBCF = async () => {
    const event = page.waitForEvent('download');
    await page.click('#bcf');
    const file = await event;
    assert.equal(file.suggestedFilename(), 'coordproof.bcf');
    const archive = unzipSync(await readFile(await file.path()));
    return Object.fromEntries(Object.entries(archive).map(([k, v]) => [k, new TextDecoder().decode(v)]));
  };
  const bcf = await exportBCF();
  assert.match(bcf['bcf.version'], /VersionId="3.0"/);
  const markups = Object.keys(bcf).filter((path) => path.endsWith('/markup.bcf'));
  assert.equal(markups.length, 4);
  for (const path of markups) {
    const view = bcf[path.replace('markup.bcf', 'viewpoint.bcfv')];
    assert.match(view, /<OrthogonalCamera>/);
    assert.ok(bcf[path].includes(view.match(/VisualizationInfo Guid="(.*?)"/)[1]));
    assert.equal(view.match(/<Selection>(.*?)<\/Selection>/)[1].match(/IfcGuid=/g).length, 2);
    assert.doesNotMatch(view, /NaN|Infinity/);
  }
  await page.click('#section');
  assert.equal(await page.getAttribute('#section', 'aria-pressed'), 'true');
  await page.click('#all');
  assert.equal(await page.getAttribute('#section', 'aria-pressed'), 'false');
  assert.match(await page.textContent('#depth'), /Current 300 mm/);
  await page.fill('#limit', '300');
  assert.equal(await page.textContent('#total'), '3');
  assert.equal(await page.textContent('#ignored'), '1 ignored');
  await page.fill('#limit', '550');
  assert.equal(await page.textContent('#total'), '0');
  await page.fill('#limit', '0.1');
  assert.equal(await page.textContent('#total'), '4');
  const extension = await page
    .locator('#view canvas')
    .evaluateHandle((canvas) => canvas.getContext('webgl2').getExtension('WEBGL_lose_context'));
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
  const resolved = await exportBCF();
  const key = markups.find((path) => bcf[path].includes('<Label>Resolved</Label>'));
  assert.deepEqual(
    Object.keys(resolved).filter((name) => name.endsWith('markup.bcf')),
    [key],
  );
  assert.match(resolved[key], /TopicStatus="Review"/);
  assert.match(resolved[key], /<Filename>baseline.ifc<\/Filename>/);
  await page.click('#isolate');
  await page.click('#all');
  await page.fill('#search', 'missing name');
  assert.equal(await page.locator('.row').count(), 0);
  assert.equal(await page.isDisabled('#bcf'), true);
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
  await page.fill('#search', '');
  await page.click('[data-status=new]');
  const newKey = markups.find((key) => bcf[key].includes('<Label>New</Label>'));
  const issueGuid = newKey.split('/')[0];
  function packed(files) {
    return {
      name: 'review.bcfzip',
      mimeType: 'application/zip',
      buffer: Buffer.from(
        zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)]))),
      ),
    };
  }
  async function loadBCF(files, expected) {
    await page.setInputFiles('#bcfFile', packed(files));
    await page.waitForFunction(
      (prefix) =>
        document.querySelector('#importNote').textContent.startsWith(prefix) &&
        !document.querySelector('#import').disabled,
      expected,
    );
  }
  const viewKey = issueGuid + '/viewpoint.bcfv';
  const one = { 'bcf.version': bcf['bcf.version'], [newKey]: bcf[newKey], [viewKey]: bcf[viewKey] };
  await loadBCF({ ...one, [newKey]: '<!DOCTYPE Markup><Markup/>' }, 'Import failed');
  await loadBCF(
    { ...one, [viewKey]: one[viewKey].replace(/IfcGuid="[^"]+"/, 'IfcGuid="0H5fkjlFb099o634A$8ILX"') },
    '0 linked',
  );
  await page.context().setOffline(true);
  const edited = {
    ...bcf,
    [newKey]: bcf[newKey]
      .replace('TopicStatus="Open"', 'TopicStatus="In progress"')
      .replace('<Description>', '<AssignedTo>Sam &amp; Lee</AssignedTo><Description>')
      .replace('</Description>', '\nKeep this external note.</Description>'),
  };
  await loadBCF(edited, '4 linked');
  await page.click('#editIssue');
  assert.equal(await page.inputValue('#assignee'), 'Sam & Lee');
  assert.equal(await page.inputValue('#issueStatus'), 'In progress');
  await page.fill('#comment', 'Shift <tray> & confirm');
  await page.selectOption('#issueStatus', 'Closed');
  await page.click('#updateIssue');
  await loadBCF(bcf, '0 linked');
  const updated = await exportBCF();
  assert.match(updated[newKey], /TopicStatus="Closed"/);
  assert.ok(updated[newKey].includes('Shift &lt;tray&gt; &amp; confirm'));
  assert.ok(updated[newKey].includes('Keep this external note.'));
  assert.equal(updated[newKey].match(/CoordProof depth/g).length, 1);
  assert.match(updated[newKey], /<AssignedTo>Sam &amp; Lee<\/AssignedTo>/);
  assert.ok(updated[newKey].includes('Current') && updated[newKey].includes('300 mm'));
  await page.context().setOffline(false);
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
    await Promise.all(['baseline', 'current'].map(async (n) => [n, sample(n).toString('utf8')])),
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
  await exportBCF();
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
  await visit();
  await page.getByRole('combobox', { name: 'Scope for both revisions' }).selectOption('IfcFlowSegment');
  // Push STEP entities past the first read window without storing large test data.
  const padded = await input('mechanical');
  padded.buffer = Buffer.from(
    padded.buffer.toString().replace('DATA;', 'DATA;\n' + '/* padding */\n'.repeat(310000)),
  );
  await page.setInputFiles('#slot0 input', await input('mechanical'));
  await page.setInputFiles('#slot1 input', padded);
  await page.click('#run');
  await page.waitForSelector('#view canvas');
  assert.match(await page.textContent('#models div'), /IfcFlowSegment/);
  assert.match(await page.textContent('#models div'), /18 elements/);
  // Keep the electrical slab, but reclassify every distribution element.
  // Project continuity must be checked outside the now-empty selection.
  const empty = await input('baseline');
  empty.buffer = Buffer.from(
    empty.buffer
      .toString()
      .replace(
        /IFC(ELECTRICDISTRIBUTIONBOARD|CABLECARRIERSEGMENT|ELECTRICAPPLIANCE|JUNCTIONBOX|SENSOR|TRANSFORMER)\(/g,
        'IFCBUILDINGELEMENTPROXY(',
      ),
  );
  for (const added of [false, true]) {
    await visit();
    await page.click('#mode button:last-child');
    await page
      .getByRole('combobox', { name: 'Discipline B IFC class' })
      .selectOption('IfcDistributionElement');
    await page.setInputFiles('#slot0 input', await input('mechanical'));
    await page.setInputFiles('#slot2 input', added ? empty : await input('baseline'));
    await page.setInputFiles('#slot3 input', added ? await input('baseline') : empty);
    await page.click('#run');
    await page.waitForSelector('#view canvas, #notice:not(:empty)');
    assert.equal(await page.textContent('#notice'), '');
    assert.ok((await page.locator('.row').count()) > 0);
    assert.equal(await page.locator(added ? '.row:not(:has(.new))' : '.row:not(:has(.resolved))').count(), 0);
    assert.match(await page.textContent('#models div'), /empty scope/);
    await page.click(added ? '#revision button:first-child' : '#revision button:last-child');
    assert.match(await page.textContent('#pair'), /No match in this revision/);
  }
  await visit();
  await page.click('#mode button:last-child');
  await page.selectOption('#inputs .group:first-child select', 'IfcFlowSegment');
  await page.selectOption('#inputs .group:last-child select', 'IfcBeam');
  await page.fill('#tolerance', '2.5');
  await page.click('#rules');
  await page.fill('#ruleName', 'MEP vs structure');
  await page.click('#saveRule');
  await visit();
  await page.click('#rules');
  await page.click('.savedRule button:first-child');
  assert.equal(await page.inputValue('#tolerance'), '2.5');
  assert.equal(await page.inputValue('#inputs .group:last-child select'), 'IfcBeam');
  assert.equal(await page.inputValue('#inputs .group:first-child select'), 'IfcFlowSegment');
  await page.click('#rules');
  await page.click('.savedRule button:last-child');
  assert.equal(await page.locator('.savedRule').count(), 0);
  assert.deepEqual(errors, []);
});
