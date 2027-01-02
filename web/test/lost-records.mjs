import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { unzipSync, strFromU8 } from 'fflate';
import { serve } from '../serve.mjs';
import { example } from '../../docs/app/envelope-example.js';
import { complete, referenceScan } from '../../docs/app/step.js';

function dangling(text, size = text.length) {
  const scan = referenceScan();
  const bytes = Buffer.from(text, 'latin1');
  for (let i = 0; i < bytes.length; i += size) scan.push(bytes.subarray(i, i + size));
  return scan.dangling();
}

test('finds references to records that do not exist, wherever the chunks split', () => {
  const whole = '#1=IFCDIRECTION((0.,1.));\n#20 = IFCAXIS2PLACEMENT2D(#1,$);\n#70000=IFCLIST((#1,#20));';
  for (const [text, expected] of [
    [whole, false],
    [whole.replace('#1=', '#2='), true],
    [whole.replace('(#1,$)', '(#3,$)'), true],
    // IDs in text or a comment are not references. Doubled quotes stay text.
    [whole.replace('$', "'Ref #99 and it''s #98'"), false],
    [whole.replace('$', "'',#99"), true],
    ['/* was #55 */' + whole + '/* #56 = old */', false],
    ['#1/* first */ = IFCDIRECTION($);#2 /**/=IFCLIST(#1 /* again */,#1/**/);', false],
    ['#1/* first */ = IFCDIRECTION($);#2 /**/=IFCLIST(#3 /* again */);', true],
    ['#4294967301=IFCDIRECTION($);#2=IFCLIST(#4294967301);', false],
    ['#2=IFCLIST(#4294967301);#5=IFCDIRECTION($);', true],
  ])
    for (const size of [1, 2, 3, 7, text.length]) assert.equal(dangling(text, size), expected, text + size);
});

test('finds the first number that two records share', () => {
  const repeated = (text) => {
    const scan = referenceScan();
    scan.push(Buffer.from(text));
    return scan.repeated();
  };
  assert.equal(repeated("#1=A(#2);#2=A('#1=');/* #1=A(); */"), 0);
  assert.equal(repeated('#1=A(#2);#2=A(#1,#1);#40000=A();#2 = B();#1=A();'), 2);
});

test('IDs too sparse to track are reported instead of passing unchecked', () => {
  const sparse = (count, gap) => {
    const scan = referenceScan();
    for (let i = 0; i < count; i++) scan.push(Buffer.from('#' + (i * gap + 1) + '=IFCDIRECTION($);'));
    // A repeat after the limit can no longer be found.
    scan.push(Buffer.from('#1=IFCDIRECTION($);'));
    return [scan.sparse(), scan.repeated()];
  };
  assert.deepEqual(sparse(30000, 40000), [true, 0]);
  assert.deepEqual(sparse(30000, 20000), [false, 1]);
});

test('a file without its closing keyword was cut off', () => {
  assert.ok(complete('ENDSEC;\r\nEND-ISO-10303-21;\r\n'));
  assert.ok(complete('END-ISO-10303-21 ;'));
  for (const tail of ['', '#12=IFCWALL(', 'ENDSEC;', 'END-ISO-10303-21', 'END-ISO-10303-21;\n#1=A();'])
    assert.ok(!complete(tail));
});

test('lost records never turn into a clean result', { timeout: 60000 }, async (t) => {
  const sample = unzipSync(await readFile(new URL('../../docs/app/sample.zip', import.meta.url)));
  const [mechanical, baseline, current] = ['mechanical.ifc', 'baseline.ifc', 'current.ifc'].map((name) =>
    strFromU8(sample[name], true),
  );
  const server = await serve();
  t.after(() => server.close());
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  async function compare(revised, services = mechanical) {
    await page.goto(server.url);
    await page.waitForSelector('body[data-ready]');
    await page.click('#mode button:last-child');
    for (const [slot, text] of [
      [0, services],
      [2, baseline],
      [3, revised],
    ])
      await page.setInputFiles('#slot' + slot + ' input', {
        name: slot + '.ifc',
        mimeType: 'application/octet-stream',
        buffer: Buffer.from(text, 'latin1'),
      });
    await page.click('#run');
    await page.waitForSelector('#view canvas, #notice:not(:empty)');
    const notice = await page.innerText('#notice');
    if (notice) return { notice };
    const pending = page.waitForEvent('download');
    await page.click('#save');
    return JSON.parse(await readFile(await (await pending).path(), 'utf8'));
  }
  const without = (id) => {
    const line = current.split('\n').find((l) => l.startsWith('#' + id + '='));
    assert.ok(line, 'Sample has no record #' + id);
    return current.replace(line, '');
  };
  const count = (report, status) => report.changes.filter((row) => row.status === status).length;
  const clean = await compare(current);
  assert.equal(clean.partial, false);
  assert.ok(count(clean, 'persistent') > 5);

  // The mesher would place these at the origin and report other clashes.
  const placement = (id) =>
    +current.match(new RegExp("'" + id.replace('$', '\\$') + "',(?:[^#]*)#(\\d+)"))[1];
  const cabinet = '20KRfja0rGo8vP_xKa054P',
    panelboard = '03UupG$V5Jz9MOlF27tTG0';
  for (const element of [cabinet, panelboard]) {
    const report = await compare(without(placement(element)));
    const others = (r) => r.changes.filter((row) => !row.ids.includes(element));
    assert.equal(report.partial, true);
    assert.deepEqual(
      report.models.at(-1).excluded.map((e) => e.id),
      [element],
    );
    assert.deepEqual(others(report), others(clean));
    const before = clean.changes.filter((r) => r.ids.includes(element) && r.depths[0]);
    const after = report.changes.filter((r) => r.ids.includes(element));
    assert.equal(before.length > 0, element === cabinet);
    assert.deepEqual(after.map((r) => r.ids).sort(), before.map((r) => r.ids).sort());
    assert.ok(after.every((r) => r.status === 'unverified'));
  }
  // A wall keeps its opening only if the whole opening survives.
  const wall = mechanical.match(/=IFCWALL\('([^']+)'[^\n]*#(\d+),#(\d+),/);
  const voided = (lost) => {
    const text = mechanical.replace(
      'ENDSEC;\nEND-ISO',
      `#900001=IFCCARTESIANPOINT((0.,0.,0.));
#900002=IFCAXIS2PLACEMENT3D(#900001,$,$);
#900003=IFCLOCALPLACEMENT(#${wall[2]},#900002);
#900004=IFCOPENINGELEMENT('0CPopening00000000001',$,'Opening',$,$,#900003,#${wall[3]},$,$);
#900005=IFCRELVOIDSELEMENT('0CPopening00000000002',$,$,$,#${mechanical.match(/#(\d+)=IFCWALL\(/)[1]},#900004);
ENDSEC;\nEND-ISO`,
    );
    return lost ? text.replace(new RegExp('\\n#' + lost + '=[^\\n]*'), '') : text;
  };
  const hostExcluded = async (lost) => {
    const report = await compare(current, voided(lost));
    return [report.partial, report.models[0].excluded.map((e) => e.id)];
  };
  for (const lost of [900001, 900003, 900004]) assert.deepEqual(await hostExcluded(lost), [true, [wall[1]]]);

  // web-ifc keeps the last of two records and IfcOpenShell keeps the first.
  const moved = `#${placement(cabinet)}=IFCLOCALPLACEMENT($,$);\n`;
  for (const repeated of [
    current.replace('\nENDSEC;\nEND-ISO', '\n' + moved + 'ENDSEC;\nEND-ISO'),
    current.replace('\nDATA;\n', '\nDATA;\n' + moved),
  ]) {
    assert.notEqual(repeated, current);
    assert.match((await compare(repeated)).notice, new RegExp(`#${placement(cabinet)} is defined twice`));
  }

  // Without the millimetre record every clash used to look resolved.
  assert.match((await compare(without(1))).notice, /unit definitions are missing/);
  assert.match((await compare(without(4))).notice, /unit definitions are missing/);
  assert.match((await compare(current.slice(0, current.length / 2))).notice, /ends early/);

  // A lost property cannot move anything, so the result stays complete.
  const property = current.match(/\n#(\d+)=IFCPROPERTYSINGLEVALUE/)[1];
  const report = await compare(without(property));
  assert.equal(report.partial, false);
  assert.deepEqual(report.changes, clean.changes);
});

test('envelope review keeps every pair on a wall unverified when its opening is lost', async (t) => {
  const server = await serve();
  t.after(() => server.close());
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  const revised = example(true);
  const opening = revised.match(/\n#\d+=IFCOPENINGELEMENT[^\n]*/)[0];
  for (const [text, statuses] of [
    [revised, ['new', 'persistent', 'persistent', 'persistent']],
    [revised.replace(opening, ''), ['unverified', 'unverified', 'unverified', 'unverified']],
  ]) {
    await page.goto(server.url + '?envelope');
    await page.waitForSelector('body[data-ready]');
    for (const [slot, source] of [example(false), text].entries())
      await page.setInputFiles('#slot' + slot + ' input', {
        name: slot + '.ifc',
        mimeType: 'application/octet-stream',
        buffer: Buffer.from(source, 'latin1'),
      });
    await page.click('#run');
    await page.waitForSelector('#view canvas');
    const pending = page.waitForEvent('download');
    await page.click('#save');
    const report = JSON.parse(await readFile(await (await pending).path(), 'utf8'));
    assert.deepEqual(report.changes.map((row) => row.status).sort(), statuses);
  }
});
