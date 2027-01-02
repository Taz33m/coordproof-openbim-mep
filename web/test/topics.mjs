import test from 'node:test';
import assert from 'node:assert/strict';
import { serve } from '../serve.mjs';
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
test('one instant written two ways is not a change, and a real or unknown shift is', () => {
  const compare = (from, to, key = 'comments') => {
    const a = snapshot(['Open']),
      b = snapshot(['Open']);
    for (const [side, date] of [
      [a, from],
      [b, to],
    ])
      side.topics.get(guid(0))[key] = key === 'due' ? date : [{ guid: guid(9), text: 'Move', date }];
    const [row] = compareTopics(a, b).rows;
    return [row.kind, key === 'due' ? row.after.due : row.after.comments[0].date];
  };
  // Spellings in the benchmark archives, and an offset without a colon.
  for (const same of [
    '2015-04-16T08:12:30Z',
    '2015-04-16T10:12:30+02:00',
    '2015-04-16T08:12:30.1234567Z',
    '2015-04-16T03:12:30-0500',
  ])
    assert.deepEqual(compare('2015-04-16T08:12:30.000Z', same), ['Unchanged', same]);
  assert.equal(compare('2015-04-16T08:12:30Z', '2015-04-16T08:12:30+02:00')[0], 'Changed');
  assert.equal(compare('2015-04-16T08:12:30Z', '2015-04-16T08:12:31Z')[0], 'Changed');
  // Without a zone the two could be hours apart.
  assert.equal(compare('2015-04-16T08:12:30Z', '2015-04-16T08:12:30')[0], 'Changed');
  assert.equal(compare('2024-02-30T00:00:00Z', '2024-03-01T00:00:00Z')[0], 'Changed');
  assert.equal(compare('2024-02-29T00:00:00Z', '2024-02-29T01:00:00+01:00')[0], 'Unchanged');
  assert.equal(compare('2027-02-01T00:00:00Z', '2027-02-01T01:00:00+01:00', 'due')[0], 'Unchanged');
  assert.equal(compare('2027-02-01', '2027-02-02', 'due')[0], 'Changed');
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
// Change one byte of a file body and leave the directory as it was.
function corrupt(zip, text) {
  const stored = text
    ? Buffer.from(
        zipSync(
          { 'bcf.version': strToU8('<Version VersionId="2.1"/>'), ...bytesOf(entry(0, markup(0))) },
          { level: 0 },
        ),
      )
    : Buffer.from(zip);
  const at = text ? stored.indexOf(text) : stored.indexOf('markup.bcf') + 'markup.bcf'.length + 40;
  stored[at] ^= 1;
  return stored;
}
// The same archive with its directory located by ZIP64 records.
function zip64(zip) {
  const end = zip.length - 22,
    count = zip.readUInt16LE(end + 10),
    offset = zip.readUInt32LE(end + 16);
  const wide = Buffer.alloc(76);
  wide.writeUInt32LE(0x06064b50, 0);
  wide.writeBigUInt64LE(44n, 4);
  wide.writeUInt16LE(45, 12);
  wide.writeUInt16LE(45, 14);
  wide.writeBigUInt64LE(BigInt(count), 24);
  wide.writeBigUInt64LE(BigInt(count), 32);
  wide.writeBigUInt64LE(BigInt(zip.readUInt32LE(end + 12)), 40);
  wide.writeBigUInt64LE(BigInt(offset), 48);
  wide.writeUInt32LE(0x07064b50, 56);
  wide.writeBigUInt64LE(BigInt(end), 64);
  wide.writeUInt32LE(1, 72);
  const tail = Buffer.from(zip.subarray(end));
  tail.writeUInt16LE(0xffff, 8);
  tail.writeUInt16LE(0xffff, 10);
  tail.writeUInt32LE(0xffffffff, 16);
  return Buffer.concat([zip.subarray(0, end), wide, tail]);
}
const withFolder = (name) =>
  Buffer.from(
    zipSync({
      ...bytesOf({ 'bcf.version': '<Version VersionId="2.1"/>', ...entry(0, markup(0)) }),
      [name]: new Uint8Array(),
    }),
  );
const bytesOf = (files) => Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]));
test('offline BCF review across versions, metadata changes, filtered CSV, full JSON and invalid exports', async (t) => {
  const server = await serve();
  t.after(() => server.close());
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + 'bcf.html');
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
    // A deflated or stored entry that no longer matches its checksum.
    [corrupt(archive(entry(0, markup(0)))), /archive is damaged/],
    [corrupt(archive(entry(0, markup(0))), 'Duct'), /archive is damaged/],
    [archive(entry(0, markup(0))).subarray(0, 300), /archive is damaged/],
    [Buffer.from('not a zip'), /archive is damaged/],
    [corrupt(zip64(archive(entry(0, markup(0))))), /archive is damaged/],
    [withFolder(guid(1) + '/'), /no markup.bcf.*000000000001/],
    [archive({ ...entry(0, markup(0)), [guid(1) + '/viewpoint.bcfv']: 'x' }), /no markup.bcf.*000000000001/],
    [
      Buffer.from(
        zipSync({
          'bcf.version': strToU8('<Version VersionId="2.1"/>'),
          [guid(0) + '/markup.bcf']: new Uint8Array([60, 77, 255, 62]),
        }),
      ),
      /not valid UTF-8 or UTF-16/,
    ],
  ]) {
    await choose('current', invalid);
    await page.click('#run');
    await page.waitForSelector('#run:enabled');
    assert.match(await page.textContent('#notice'), expected);
    assert.ok(await page.isHidden('#results'));
  }
  await choose('current', zip64(archive(entry(0, markup(0)))));
  await page.click('#run');
  await page.waitForSelector('#results:visible');
  await page.click('#reset');
  await choose('baseline', base);
  // XML allows UTF-16 with a byte order mark. Some Windows tools write it.
  for (const swap of [false, true]) {
    const utf16 = Buffer.from('\uFEFF' + markup(0, '<AssignedTo>Zo\u00eb</AssignedTo>'), 'utf16le');
    if (swap) utf16.swap16();
    const files = { ...bytesOf({ 'bcf.version': '<Version VersionId="2.1"/>' }) };
    await choose('current', Buffer.from(zipSync({ ...files, [guid(0) + '/markup.bcf']: utf16 })));
    await page.click('#run');
    await page.waitForSelector('#results:visible');
    const report = JSON.parse(await download('json'));
    assert.equal(report.rows.find((r) => r.guid === guid(0)).after.assigned, 'Zo\u00eb');
    await page.click('#reset');
    await choose('baseline', base);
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
