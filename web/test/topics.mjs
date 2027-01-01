import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { zipSync, strToU8 } from 'fflate';
import { compareTopics, csv } from '../../docs/app/topics.js';

const guid = (n) => 'cfe3f109-1eaa-4a60-a805-' + String(n).padStart(12, '0');
const topic = (n, status) => ({ guid: guid(n), status, title: 'Same title', labels: [], comments: [] });
function snapshot(statuses) {
  const topics = new Map(statuses.flatMap((s, i) => (s === null ? [] : [[guid(i), topic(i, s)]])));
  return { source: { projectId: 'project', count: topics.size }, topics };
}

test('issue membership is independent of workflow, with no title-based matches', () => {
  const a = snapshot(['Active', 'New', 'Resolved', 'Open', 'Approved', null, 'Active', 'Open', 'Review']);
  const b = snapshot(['Closed', 'Resolved', 'Active', 'Open', 'Open', 'Closed', null, 'In progress', '']);
  const result = compareTopics(a, b);
  const row = (i) => result.rows.find((r) => r.guid === guid(i));
  assert.deepEqual(result.counts, { New: 1, Changed: 6, Absent: 1, Unchanged: 1 });
  assert.equal(result.shared, 7);
  assert.equal(a.topics.size, 8);
  assert.deepEqual(
    Array.from({ length: 9 }, (_, i) => row(i).transition),
    ['Marked closed', 'Marked resolved', 'Reopened', 'Still open', '', '', '', 'Still open', ''],
  );
  assert.equal(row(5).kind, 'New');
  assert.equal(row(6).kind, 'Absent');
  assert.equal(row(6).after, null);
  assert.throws(() => compareTopics(snapshot([null, 'Active']), snapshot(['Active'])), /No shared/);
  assert.throws(() => compareTopics(a, { ...b, source: { projectId: 'elsewhere' } }), /project IDs differ/);
});
test('spreadsheet output quotes untrusted fields and keeps missing topics distinct', () => {
  const a = snapshot(['Open', 'Open']),
    b = snapshot(['Open']);
  a.topics.get(guid(1)).assigned = ' +1';
  b.topics.get(guid(0)).title = '=1,"duct"';
  const text = csv(compareTopics(a, b).rows);
  assert.ok(text.includes(`"'=1,""duct"""`));
  assert.ok(text.includes(`"' +1"`));
  assert.match(text, /Absent from current export/);
});

function archive(entries, version = '2.1') {
  const all = version ? { 'bcf.version': '<Version VersionId="' + version + '"/>', ...entries } : entries;
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(all).map(([k, v]) => [k, strToU8(v)]))));
}
const markup = (n, body = '', status = 'Open') =>
  `<Markup><Topic Guid="${guid(n)}" TopicStatus="${status}"><Title>Duct</Title>${body}</Topic></Markup>`;
const entry = (n, body) => ({ [guid(n) + '/markup.bcf']: body });
test('offline BCF review across versions, metadata changes, filtered CSV, full JSON and invalid exports', async (t) => {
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
  const [line] = await once(server.stdout, 'data');
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('http://127.0.0.1:' + line.toString().match(/port (\d+)/)[1] + '/app/bcf.html');
  await page.context().setOffline(true);
  const choose = async (id, buffer) =>
    page.setInputFiles('#' + id, { name: id + '.bcfzip', mimeType: 'application/zip', buffer });
  async function download(id) {
    const pending = page.waitForEvent('download');
    await page.click('#' + id);
    return readFile(await (await pending).path(), 'utf8');
  }
  const comment = (n, text) =>
    `<Comment Guid="${guid(n)}"><Author>Team</Author><Comment>${text}</Comment></Comment>`;
  const old = markup(0, '<Labels>B</Labels><Labels>A</Labels>').replace(
    '</Markup>',
    comment(111, 'a') + comment(112, 'b') + '</Markup>',
  );
  const after = markup(
    0,
    '<Labels><Label>A</Label><Label>B</Label></Labels><Comments>' +
      comment(112, 'b') +
      comment(111, 'a') +
      '</Comments>',
  ).replace(guid(0), guid(0).toUpperCase());
  const base = archive({ ...entry(0, old), ...entry(1, markup(1)), ...entry(2, markup(2)) }, '2.0');
  await choose('baseline', base);
  await choose(
    'current',
    archive(
      {
        ...entry(0, after),
        ...entry(
          1,
          markup(
            1,
            '<AssignedTo>MEP</AssignedTo><Comments>' + comment(123, '&lt;img&gt;') + '</Comments>',
            'Closed',
          ),
        ),
        ...entry(3, markup(3)),
        [guid(1) + '/viewpoint.bcfv']: 'unused',
      },
      '3.0',
    ),
  );
  await page.click('#run');
  await page.waitForSelector('#results');
  await page.selectOption('#focus', 'assigned');
  assert.equal(await page.locator('#topics details').count(), 1);
  await page.click('#topics summary');
  await page.waitForSelector('#topics article');
  assert.match(await page.innerText('#topics'), /<img>/);
  assert.equal(await page.locator('#topics img').count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
  const output = await download('csv');
  assert.equal(output.trim().split('\r\n').length, 2);
  assert.ok(output.includes(guid(1)) && !output.includes(guid(0)));
  const result = JSON.parse(await download('json'));
  assert.deepEqual(result.counts, { New: 1, Changed: 1, Absent: 1, Unchanged: 1 });
  assert.deepEqual(result.rows.find((r) => r.guid === guid(1)).changed, ['status', 'assigned', 'comments']);
  await page.fill('#search', 'other');
  assert.ok(await page.isDisabled('#csv'));
  await page.click('#reset');
  assert.ok(await page.isDisabled('#run'));
  await choose('baseline', base);
  for (const [invalid, expected] of [
    [archive({ ...entry(0, markup(0)), ...entry(2, markup(0)) }), /Duplicate topic/],
    [archive(entry(0, '<!DOCTYPE Markup>' + markup(0))), /Unsupported XML/],
    [archive(entry(0, markup(0)), null), /Missing bcf.version/],
    [archive(entry(0, markup(0)), '4.0'), /Use BCF/],
    [archive(entry(0, old), '3.0'), /Comment layout/],
    [
      archive(entry(0, markup(0).replace(guid(0), '00000000-0000-0000-0000-000000000000'))),
      /Empty BCF topic/,
    ],
    [archive(entry(0, markup(0).replace(guid(0), 'bad'))), /identifier/],
    [
      archive(entry(0, markup(0).replace('</Markup>', comment(1, 'a') + comment(1, 'a') + '</Markup>'))),
      /Duplicate comment/,
    ],
    [archive(entry(3, markup(3))), /No shared/],
    [archive({ '../markup.bcf': markup(0) }), /Unsafe/],
  ]) {
    await choose('current', invalid);
    await page.click('#run');
    await page.waitForSelector('#run:enabled');
    assert.match(await page.textContent('#notice'), expected);
    assert.ok(await page.isHidden('#results'));
  }
  const legacy = (text) =>
    `<Markup><Topic Guid="${guid(0)}"><Title/></Topic><Comment Guid="${guid(9)}"><Status>Closed</Status><Comment>${text}</Comment><Topic Guid="${guid(0)}"/></Comment></Markup>`;
  const wrapped = (root, text) => ({ [root + '/' + guid(0) + '/markup.bcf']: legacy(text) });
  await choose('baseline', archive(entry(0, legacy('A')), null));
  await choose('current', archive({ ...wrapped('First', 'B'), ...wrapped('Second', 'C') }, null));
  await page.click('#run');
  await page.waitForSelector('#run:enabled');
  assert.match(await page.textContent('#notice'), /Inconsistent BCF topic paths/);
  await choose('current', archive(wrapped('Issue export', 'B'), null));
  await page.click('#run');
  await page.waitForSelector('#results');
  const [row] = JSON.parse(await download('json')).rows;
  assert.deepEqual(row.changed, ['comments']);
  assert.equal(row.transition, '');
  assert.match(await page.textContent('#notes'), /Legacy/);
  await page.click('#reset');
  await page.click('#example');
  await page.waitForSelector('#results');
  await page.click('[data-kind=Absent]');
  assert.match(await page.innerText('#topics'), /Supply duct/);
  assert.deepEqual(errors, []);
});
