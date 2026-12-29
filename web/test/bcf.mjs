import test from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync, strFromU8 } from 'fflate';
import { archive, maxTopics, resources } from '../../docs/app/bcf.js';

test('BCF escapes untrusted text and restores metre coordinates in the Z-up frame', async () => {
  const data = {
    layout: [[0], [0]],
    models: [{ name: 'a&b.ifc', project: '2XSFmNqCbMsh3FM1c$bur7' }],
    origin: [100, 20, -50],
  };
  const items = ['0H5fkjlFb099o634A$8ILX', '02GkOQJZz4x9WAhoWHfvTp'].map((id) => ({
    id,
    type: 'IfcBeam',
    name: '<A> & "B"\x00',
    bounds: [-1, -1, -1, 1, 1, 1],
  }));
  const topic = { items, revision: 1, label: 'New' };
  const files = unzipSync(await archive(data, [topic]));
  const key = Object.keys(files).find((k) => k.endsWith('markup.bcf'));
  assert.match(strFromU8(files[key]), /a&amp;b.ifc/);
  assert.match(strFromU8(files[key]), /&lt;A&gt; &amp; &quot;B&quot;�/);
  const view = strFromU8(files[key.replace('markup.bcf', 'viewpoint.bcfv')]);
  const xyz = (tag) =>
    Array.from(
      view.match(new RegExp('<' + tag + '>(.*?)</' + tag + '>'))[1].matchAll(/<[XYZ]>(.*?)<\/[XYZ]>/g),
      (m) => Number(m[1]),
    );
  const camera = xyz('CameraViewPoint'),
    direction = xyz('CameraDirection');
  assert.deepEqual(
    camera.map((x, i) => Math.round(x + direction[i] * Math.sqrt(12) * 2)),
    [100, 50, 20],
  );
  const second = unzipSync(await archive(data, [{ ...topic, label: 'Persistent' }]));
  assert.ok(second[key]);
  for (const description of ['', 'External note']) {
    const imported = { ...topic, issue: { description }, depths: [null, { mm: 4, method: 'sat' }] };
    const output = unzipSync(await archive({ ...data, toleranceMm: 0.1 }, [imported]));
    const markup = strFromU8(output[key]);
    if (description) assert.match(markup, /<Description>External note<\/Description>/);
    else assert.doesNotMatch(markup, /<Description>/);
  }
  await assert.rejects(archive(data, Array(maxTopics + 1).fill(topic)), /Filter/);
});

test('merged document metadata must fit the XML import limit after UTF-8 encoding', async () => {
  const documents = new Map();
  for (let i = 0; i < 40; i++) {
    documents.set(crypto.randomUUID(), { filename: 'plans/review.pdf', description: '詳'.repeat(10000) });
  }
  const issue = { [resources]: { documents, files: new Map(), views: [], links: [] } };
  await assert.rejects(
    archive({ layout: [[0]], models: [{ project: 'test' }] }, [{ issue }]),
    /1 MiB.*documents\.xml/,
  );
});
