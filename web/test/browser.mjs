import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { IfcAPI } from 'web-ifc';
import { axisPolylines, circleSegments, isSolidType } from '../../docs/app/placement.js';
import { elbow, roundBend } from '../../docs/app/elbow.js';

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

test('web-ifc preserves all four cardinal points on the circular duct profile', async () => {
  const api = new IfcAPI();
  await api.Init();
  const text = sample('mechanical')
    .toString()
    .replace(/#1197=IFCRECTANGLEPROFILEDEF[^;]+;/, '#1197=IFCCIRCLEPROFILEDEF(.AREA.,$,$,100.);');
  const model = api.OpenModel(Buffer.from(text), { CIRCLE_SEGMENTS: circleSegments });
  try {
    const { geometries } = api.GetFlatMesh(model, 1206);
    const g = api.GetGeometry(model, geometries.get(0).geometryExpressID);
    try {
      const vertices = api.GetVertexArray(g.GetVertexData(), g.GetVertexDataSize());
      // Local profile coordinates are millimetres, before the placement transform.
      const mm = (v) => Number(v.toFixed(3));
      const xy = new Set();
      for (let i = 0; i < vertices.length; i += 6) xy.add([mm(vertices[i]), mm(vertices[i + 1])].join(','));
      assert.equal(xy.size, 12);
      for (const end of ['100,0', '-100,0', '0,100', '0,-100']) assert.ok(xy.has(end));
    } finally {
      g.delete();
      geometries.delete();
    }
  } finally {
    api.CloseModel(model);
  }
});

test('solid representation types exclude unbounded and unclassified geometry', () => {
  for (const type of [
    'IfcRevolvedAreaSolid',
    'IfcBooleanResult',
    'IfcCsgSolid',
    'IfcBlock',
    'IfcAdvancedBrep',
  ])
    assert.equal(isSolidType(type), true, type);
  for (const type of ['IfcConnectedFaceSet', 'IfcHalfSpaceSolid', 'IfcTriangulatedFaceSet', 'IfcUnknown'])
    assert.equal(isSolidType(type), false, type);
});

test('only polylines used exclusively as axes are exempt from empty body warnings', async () => {
  const api = new IfcAPI();
  await api.Init();
  for (const role of ['Axis', 'Body', 'both']) {
    const refs = role === 'both' ? '#86003,#86004' : role === 'Axis' ? '#86003' : '#86004';
    const text = sample('mechanical')
      .toString()
      .replace(
        '#1205=IFCPRODUCTDEFINITIONSHAPE($,$,(#1204));',
        `#86000=IFCCARTESIANPOINT((0.,0.));
#86001=IFCCARTESIANPOINT((3600.,0.));
#86002=IFCPOLYLINE((#86000,#86001));
#86003=IFCSHAPEREPRESENTATION(#9,'Axis','Curve2D',(#86002));
#86004=IFCSHAPEREPRESENTATION(#9,'Body','Curve2D',(#86002));
#1205=IFCPRODUCTDEFINITIONSHAPE($,$,(${refs},#1204));`,
      );
    const model = api.OpenModel(Buffer.from(text));
    try {
      assert.deepEqual([...axisPolylines(api, model, 1206)], role === 'Axis' ? [86002] : []);
    } finally {
      api.CloseModel(model);
    }
  }
});

function fittingModel(z) {
  // Replace one extrusion with the trimmed inner arc used by mapped Revit elbows.
  return sample('mechanical')
    .toString()
    .replace('#1206=IFCDUCTSEGMENT(', '#1206=IFCDUCTFITTING(')
    .replace('IFCUNITASSIGNMENT((#1,#2,#3))', 'IFCUNITASSIGNMENT((#1,#2,#3,#89014))')
    .replace(
      /#1203=IFCEXTRUDEDAREASOLID[^;]+;/,
      `#89000=IFCCARTESIANPOINT((0.,5.));
#89001=IFCAXIS2PLACEMENT2D(#89000,$);
#89002=IFCCIRCLEPROFILEDEF(.AREA.,$,#89001,5.);
#89003=IFCCARTESIANPOINT((-10.,0.));
#89004=IFCDIRECTION((0.707106781186553,0.707106781186553));
#89005=IFCAXIS2PLACEMENT2D(#89003,#89004);
#89006=IFCCIRCLE(#89005,10.);
#89007=IFCTRIMMEDCURVE(#89006,(IFCPARAMETERVALUE(315.)),(IFCPARAMETERVALUE(0.)),.T.,.PARAMETER.);
#89008=IFCARBITRARYOPENPROFILEDEF(.CURVE.,$,#89007);
#89009=IFCDIRECTION((0.,0.,-1.));
#89010=IFCSURFACEOFLINEAREXTRUSION(#89008,#89016,#89009,1.);
#89011=IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.);
#89012=IFCDIMENSIONALEXPONENTS(0,0,0,0,0,0,0);
#89013=IFCMEASUREWITHUNIT(IFCRATIOMEASURE(0.0174532925199433),#89011);
#89014=IFCCONVERSIONBASEDUNIT(#89012,.PLANEANGLEUNIT.,'DEGREE',#89013);
#89015=IFCCARTESIANPOINT((0.,0.,${z}));
#89016=IFCAXIS2PLACEMENT3D(#89015,$,$);
#1203=IFCSURFACECURVESWEPTAREASOLID(#89002,#1201,#89007,0.,45.,#89010);`,
    )
    .replace("'SweptSolid',(#1203)", "'AdvancedSweptSolid',(#1203)");
}

test('an axial reference surface offset leaves the solid and both port centres in place', async () => {
  const api = new IfcAPI();
  await api.Init();
  const expected = roundBend(10, 5, Math.PI / 4);
  for (const z of ['0.', '-304.8']) {
    const model = api.OpenModel(Buffer.from(fittingModel(z)));
    try {
      const bend = elbow(api, model, 1203);
      assert.deepEqual(bend.indices, expected.indices);
      assert.deepEqual(bend.vertices, expected.vertices);
    } finally {
      api.CloseModel(model);
    }
  }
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
  const exportFiles = async () => {
    const event = page.waitForEvent('download');
    await page.click('#bcf');
    const file = await event;
    assert.equal(file.suggestedFilename(), 'coordproof.bcf');
    return unzipSync(await readFile(await file.path()));
  };
  const exportBCF = async () => {
    const archive = await exportFiles();
    return Object.fromEntries(Object.entries(archive).map(([k, v]) => [k, new TextDecoder().decode(v)]));
  };
  await page.click('#approve');
  await page.click('#confirm');
  await page.waitForFunction(() => document.querySelector('#approve').textContent === 'Revoke approval');
  const approved = await exportBCF();
  assert.ok(
    Object.values(approved).some(
      (m) => m.includes('<Label>CoordProof approved</Label>') && m.includes('TopicStatus="Open"'),
    ),
  );
  await visit();
  await page.click('#sample');
  await page.waitForSelector('#view canvas');
  await page.waitForFunction(() => document.querySelector('#approve').textContent === 'Revoke approval');
  await page.selectOption('#decisions', 'approved');
  assert.equal(await page.locator('.row').count(), 1);
  await page.fill('#limit', '2');
  assert.equal(await page.locator('.row').count(), 0);
  await page.selectOption('#decisions', 'reopened');
  assert.equal(await page.locator('.row').count(), 1);
  await page.fill('#limit', '0.1');
  await page.selectOption('#decisions', 'all');
  await page.click('#approve');
  await page.click('#confirm');
  await page.waitForFunction(() => document.querySelector('#approve').textContent === 'Approve pair');
  await page.click('#group');
  await page.click('.row:first-child');
  assert.equal(await page.isVisible('#backGroups'), true);
  assert.equal(await page.textContent('#bcf'), 'BCF · 1 ↓');
  await page.click('#backGroups');
  await page.click('#group');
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
  assert.equal(await page.textContent('#coverage'), 'Depth available for 3 of 3 active pairs');
  await page.fill('#limit', '550');
  assert.equal(await page.textContent('#total'), '0');
  assert.equal(await page.textContent('#coverage'), '');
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
        zipSync(
          Object.fromEntries(
            Object.entries(files).map(([name, text]) => [
              name,
              typeof text === 'string' ? strToU8(text) : text,
            ]),
          ),
        ),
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
  const camera = '5b5d9113-87a8-4c2f-bad6-7446c1d0f122';
  const doc = 'c81ed49a-c2d8-4d60-84b2-57a8d9871911';
  const comment = '41ec94cc-657b-4931-8769-c82321853091';
  const ref = '3153734b-314d-4847-8cc7-cb8843e63ea6';
  const filename = issueGuid + '/review.bcfv';
  const custom = bcf[viewKey]
    .replace(/VisualizationInfo Guid="[^"]+"/, `VisualizationInfo Guid="${camera}"`)
    .replaceAll('OrthogonalCamera', 'PerspectiveCamera')
    .replace(/<ViewToWorldScale>.*?<\/ViewToWorldScale>/, '<FieldOfView>46</FieldOfView>')
    .replace(
      '</VisualizationInfo>',
      `<Bitmaps><Bitmap><Format>png</Format><Reference>mark.png</Reference>
    <Location><X>0</X><Y>0</Y><Z>0</Z></Location><Normal><X>1</X><Y>0</Y><Z>0</Z></Normal>
    <Up><X>0</X><Y>0</Y><Z>1</Z></Up><Height>0.2</Height></Bitmap></Bitmaps></VisualizationInfo>`,
    );
  const links = `<BimSnippet SnippetType="IFC" IsExternal="false"><Reference>note.ifc</Reference><ReferenceSchema>urn:example</ReferenceSchema></BimSnippet>
    <DocumentReferences><DocumentReference Guid="${ref}"><DocumentGuid>${doc}</DocumentGuid><Description>Redline</Description></DocumentReference></DocumentReferences>
    <Comments><Comment Guid="${comment}"><Date>2025-06-01T09:00:00Z</Date><Author>Sam</Author><Comment>Review</Comment><Viewpoint Guid="${camera}"/></Comment></Comments>`;
  const viewpoint = `<ViewPoint Guid="${camera}"><Viewpoint>review.bcfv</Viewpoint><Snapshot>review.png</Snapshot><Index>0</Index></ViewPoint>`;
  const binary = {
    [issueGuid + '/review.png']: new Uint8Array([137, 80, 78, 71, 0, 255]),
    [issueGuid + '/mark.png']: new Uint8Array([137, 80, 78, 71, 1, 222]),
    [issueGuid + '/note.ifc']: strToU8('ISO-10303-21;'),
    ['Documents/' + doc]: new Uint8Array([37, 80, 68, 70, 45, 0, 232]),
    [filename]: strToU8(custom),
    [viewKey]: strToU8(bcf[viewKey]),
  };
  const edited = {
    ...bcf,
    ...binary,
    [key.split('/')[0] + '/other.png']: 'other',
    'documents.xml': `<DocumentInfo><Documents><Document Guid="${doc}"><Filename>plans/Review &amp; mark.pdf</Filename></Document></Documents></DocumentInfo>`,
    [newKey]: bcf[newKey]
      .replace('<Viewpoints>', links + '<Viewpoints>')
      .replace('</Viewpoints>', viewpoint + '</Viewpoints>')
      .replace('TopicStatus="Open"', 'TopicStatus="In progress"')
      .replace('<Description>', '<AssignedTo>Sam &amp; Lee</AssignedTo><Description>')
      .replace('</Description>', '\nKeep this external note.</Description>'),
  };
  const incomplete = { ...edited };
  delete incomplete['Documents/' + doc];
  await loadBCF(incomplete, 'Import failed. Missing BCF attachment');
  await loadBCF(
    { ...edited, [newKey]: edited[newKey].replace('review.png', '../review.png') },
    'Import failed. Unsafe',
  );
  await loadBCF(edited, '4 linked');
  await page.click('#editIssue');
  assert.match(await page.textContent('#issueFiles'), /2 viewpoints · 4 attachments/);
  assert.equal(await page.inputValue('#assignee'), 'Sam & Lee');
  assert.equal(await page.inputValue('#issueStatus'), 'In progress');
  await page.fill('#comment', 'Shift <tray> & confirm');
  await page.selectOption('#issueStatus', 'Closed');
  await page.click('#updateIssue');
  await loadBCF(bcf, '0 linked');
  const archived = await exportFiles();
  for (const [name, bytes] of Object.entries(binary)) assert.deepEqual(archived[name], bytes, name);
  const updated = await exportBCF();
  assert.ok(updated[newKey].includes(viewpoint));
  assert.ok(updated[newKey].includes(`<Viewpoint Guid="${camera}"/>`));
  assert.ok(updated[newKey].includes('<DocumentGuid>' + doc + '</DocumentGuid>'));
  assert.ok(updated[newKey].includes('<Reference>note.ifc</Reference>'));
  assert.match(updated['documents.xml'], /plans\/Review &amp; mark.pdf/);
  assert.ok(!Object.keys(updated).some((name) => name.includes('other.png')));
  assert.match(updated[newKey], /TopicStatus="Closed"/);
  assert.ok(updated[newKey].includes('Shift &lt;tray&gt; &amp; confirm'));
  assert.ok(updated[newKey].includes('Keep this external note.'));
  assert.equal(updated[newKey].match(/CoordProof depth/g).length, 1);
  assert.match(updated[newKey], /<AssignedTo>Sam &amp; Lee<\/AssignedTo>/);
  assert.ok(updated[newKey].includes('Current') && updated[newKey].includes('300 mm'));
  await page.click('[data-status=resolved]');
  const filtered = await exportFiles();
  assert.ok(!filtered['documents.xml'] && Object.keys(binary).every((name) => !filtered[name]));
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
  const fitting = await input('mechanical');
  const sweep = fittingModel('-304.8');
  for (const validOffset of [true, false]) {
    await visit();
    fitting.buffer = Buffer.from(validOffset ? sweep : sweep.replace('((0.,5.))', '((0.,4.))'));
    for (const side of [0, 1]) await page.setInputFiles('#slot' + side + ' input', fitting);
    await page.click('#run');
    await page.waitForSelector('#view canvas, #notice:not(:empty)');
    if (validOffset) {
      assert.equal(await page.textContent('#notice'), '');
      assert.match(await page.textContent('#models div'), /1 round fitting rebuilt/);
    } else {
      assert.match(await page.textContent('#partial'), /Partial comparison.*2 excluded/);
      assert.match(await page.textContent('#models div'), /missing meshes/);
      assert.equal(await page.isVisible('#approve'), false);
    }
  }
  // Simulate lost STEP records inside a nested shape. Neither direction
  // may turn missing geometry into a change.
  const damaged = await input('mechanical');
  damaged.buffer = Buffer.from(
    damaged.buffer.toString().replace(/#1203=IFCEXTRUDEDAREASOLID[^;]+;/, '/*\0\0*/'),
  );
  for (const side of [0, 1]) {
    await visit();
    await page.setInputFiles('#slot' + side + ' input', damaged);
    await page.setInputFiles('#slot' + (1 - side) + ' input', await input('mechanical'));
    await page.click('#run');
    await page.waitForSelector('#view canvas, #notice:not(:empty)');
    assert.equal(await page.textContent('#notice'), '');
    assert.match(await page.innerText('#partial'), /Partial comparison.*1 excluded/);
    assert.ok(await page.isVisible('#models div'));
    const json = page.waitForEvent('download');
    await page.click('#save');
    const partial = JSON.parse(await readFile(await (await json).path()));
    assert.equal(partial.partial, true);
    assert.equal(partial.models[side].excluded[0].missing, 1203);
    assert.equal(partial.models[1 - side].excluded.length, 0);
    assert.ok(partial.changes.length);
    for (const row of partial.changes) {
      const affected = row.ids.includes(partial.models[side].excluded[0].id);
      assert.equal(row.status, affected ? 'unverified' : 'persistent');
    }
    assert.equal(await page.isVisible('#approve'), false);
    const archive = await exportBCF();
    assert.match(
      archive[Object.keys(archive).find((name) => name.endsWith('markup.bcf'))],
      /Partial comparison/,
    );
  }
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
    assert.equal(
      await page.locator(added ? '.row:not(:has(.new))' : '.row:not(:has(.unverified))').count(),
      0,
    );
    assert.match(await page.textContent('#models div'), /empty scope/);
    if (!added) {
      await page.click('[data-status=unverified]');
      const archive = await exportBCF();
      const topic = archive[Object.keys(archive).find((path) => path.endsWith('/markup.bcf'))];
      assert.match(topic, /<Label>Unverified<\/Label>/);
      assert.match(topic, /TopicStatus="Review"/);
      assert.equal(await page.isVisible('#approve'), false);
    }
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
  await visit();
  await page.click('#mode button:last-child');
  await page.click('#addModel');
  await page.click('#addModel');
  assert.equal(await page.locator('#matrix label').count(), 6);
  await page.click('#removeModel');
  await page.getByLabel('Check A × C').uncheck();
  await page.getByLabel('B × C limit in mm').fill('10000');
  await page.click('#rules');
  await page.fill('#ruleName', 'Three models');
  await page.click('#saveRule');
  await visit();
  await page.click('#rules');
  await page.click('.savedRule button:first-child');
  assert.equal(await page.locator('#inputs .group').count(), 3);
  assert.equal(await page.getByLabel('Check A × C').isChecked(), false);
  // Separately identified copies give the same geometry in another discipline.
  async function copyOf(name) {
    const copy = await input(name);
    copy.name = 'copy-' + copy.name;
    copy.buffer = Buffer.from(
      copy.buffer
        .toString()
        .replace(/'([0-3])([A-Za-z0-9_$]{21})'/g, (_, i, rest) => "'" + ((Number(i) + 1) % 4) + rest + "'"),
    );
    return copy;
  }
  const third = await copyOf('mechanical');
  for (const [j, file] of [
    [0, await input('mechanical')],
    [2, await input('baseline')],
    [3, await input('current')],
    [4, third],
  ])
    await page.setInputFiles('#slot' + j + ' input', file);
  await page.click('#run');
  await page.waitForSelector('#view canvas, #notice:not(:empty)');
  assert.equal(await page.textContent('#notice'), '');
  const exported = page.waitForEvent('download');
  await page.click('#save');
  const fed = JSON.parse(await readFile(await (await exported).path()));
  assert.equal(fed.format, 'coordproof-browser-v2');
  assert.deepEqual(fed.matrix, [{ sides: [0, 1] }, { sides: [1, 2], limit: 10000 }]);
  assert.ok(fed.changes.length && fed.changes.every((c) => c.sides.join() === '0,1'));
  assert.ok(fed.ignored.some((c) => c.limit === 10000 && c.sides.join() === '1,2'));
  await visit();
  await page.click('#mode button:last-child');
  await page.click('#addModel');
  await page.click('#addModel');
  for (const [j, file] of [
    [0, await input('mechanical')],
    [2, await input('baseline')],
    [3, await input('current')],
    [4, third],
    [6, await copyOf('baseline')],
  ])
    await page.setInputFiles('#slot' + j + ' input', file);
  await page.click('#run');
  await page.waitForSelector('#view canvas, #notice:not(:empty)');
  assert.equal(await page.textContent('#notice'), '');
  const fourExport = page.waitForEvent('download');
  await page.click('#save');
  const four = JSON.parse(await readFile(await (await fourExport).path()));
  assert.equal(four.matrix.length, 6);
  assert.equal(four.current.length, 4);
  assert.deepEqual(
    new Set(four.changes.map((c) => c.sides.join())),
    new Set(four.matrix.map((r) => r.sides.join())),
  );
  assert.deepEqual(errors, []);
});
