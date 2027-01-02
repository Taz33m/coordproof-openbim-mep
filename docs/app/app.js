import { backups } from './intact.js';
import { unzipSync } from './vendor/archive.js';
import { importIssues } from './import.js';
import { archive, maxTopics, author, resources } from './bcf.js';
import { approvals, eligible, groupPairs } from './review.js';
import { classify } from './engine.js';
import { installRules } from './rules.js';
import { createViewer } from './viewer.js';
import { example } from './envelope-example.js';
import { flags, fabricView, gapText } from './fabric-view.js';

const $ = (s) => document.querySelector(s);
function node(tag, text, cls) {
  const e = document.createElement(tag);
  if (text != null) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
const pressed = (button, on) => button.setAttribute('aria-pressed', String(on));
const MiB = 1024 * 1024,
  letters = 'ABCD';
let width = 1,
  files = [],
  worker,
  ready = false,
  request,
  timer;
let clearFabric, inspecting;
const envelope = () => $('#envelope').getAttribute('aria-pressed') === 'true';
const invalid = new Set();
const notice = (message) => ($('#notice').textContent = message);
$('#help').onclick = () => $('dialog').showModal();
function screen(id) {
  for (const section of document.querySelectorAll('main>section')) section.hidden = section.id !== id;
  $('#reset').hidden = id !== 'review';
  window.scrollTo(0, 0);
}
function rules() {
  return [...document.querySelectorAll('#matrix label')]
    .filter((el) => el.firstChild.checked)
    .map((el) => ({
      sides: el.dataset.sides.split(',').map(Number),
      ...(el.lastChild.value ? { limit: el.lastChild.valueAsNumber } : {}),
    }));
}
function update() {
  const sides = Array.from({ length: width }, (_, i) => i);
  const active = new Set(rules().flatMap((r) => r.sides));
  $('#run').disabled =
    !$('#tolerance').validity.valid ||
    invalid.size > 0 ||
    !sides.every((i) => files[i * 2]) ||
    (!envelope() && !sides.some((i) => files[i * 2 + 1])) ||
    (width > 1 && (active.size !== width || !!$('#matrix input:enabled:invalid')));
}
function choose(index, file) {
  if (file && (!/\.ifc$/i.test(file.name) || !file.size || file.size > 150 * MiB)) {
    invalid.add(index);
    file = null;
  } else invalid.delete(index);
  notice(invalid.size ? 'Remove or replace invalid inputs. Choose a non-empty .ifc file up to 150 MiB.' : '');
  files[index] = file;
  const slot = $('#slot' + index);
  slot.classList.toggle('filled', !!file || invalid.has(index));
  slot.querySelector('small').textContent = invalid.has(index)
    ? 'Invalid file'
    : file
      ? file.name
      : (width > 1 || envelope()) && index % 2
        ? 'Reuse baseline'
        : 'Drop IFC or browse';
  slot.querySelector('button').hidden = !file && !invalid.has(index);
  slot.querySelector('input').value = '';
  update();
}
function inputs(saved, classes = []) {
  const dual = width > 1;
  $('#federation').hidden = !dual;
  $('#addModel').disabled = width === 4;
  $('#removeModel').disabled = width <= 2;
  const matrix = $('#matrix div');
  matrix.replaceChildren();
  for (let a = 0; a < width; a++)
    for (let b = a + 1; b < width; b++) {
      const key = [a, b].join(',');
      const rule = saved?.find((r) => r.sides.join(',') === key);
      const label = node('label');
      label.dataset.sides = key;
      const check = node('input'),
        limit = node('input');
      const name = letters[a] + ' × ' + letters[b];
      check.type = 'checkbox';
      check.checked = !saved || !!rule;
      check.setAttribute('aria-label', 'Check ' + name);
      limit.type = 'number';
      limit.min = 0;
      limit.max = 10000;
      limit.step = 0.01;
      limit.value = rule?.limit ?? '';
      limit.placeholder = 'Default';
      limit.setAttribute('aria-label', name + ' limit in mm');
      limit.disabled = !check.checked;
      check.onchange = () => {
        limit.disabled = !check.checked;
        update();
      };
      limit.oninput = update;
      label.append(check, node('span', name + ' · mm'), limit);
      matrix.append(label);
    }
  $('#matrix').open = width > 2 || !!saved?.some((r) => r.limit != null);

  const target = $('#inputs');
  $('#ruleNote').textContent = '';
  invalid.clear();
  target.replaceChildren();
  target.classList.toggle('dual', dual);
  [...$('#mode').children].forEach((button, i) => pressed(button, Boolean(i) === dual));
  $('#scope').textContent = dual
    ? 'Add each baseline. Leave unchanged current slots empty.'
    : 'Check elements within each revision of one model.';
  for (let row = 0; row < width; row++) {
    const group = node('div', null, 'group');
    const heading = node('label', null, 'classFilter');
    heading.append(node('b', dual ? 'Discipline ' + letters[row] : 'Scope'));
    const select = node('select');
    select.setAttribute(
      'aria-label',
      dual ? 'Discipline ' + letters[row] + ' IFC class' : 'Scope for both revisions',
    );
    for (const [value, label] of [
      ['', 'All supported elements'],
      ['IfcFlowSegment', 'Flow segments · ducts, pipes, cables'],
      ['IfcFlowFitting', 'Flow fittings'],
      ['IfcDistributionElement', 'Distribution elements'],
      ['IfcBeam', 'Beams'],
      ['IfcWall', 'Walls'],
      ['IfcSlab', 'Slabs'],
      ['IfcColumn', 'Columns'],
    ])
      select.append(new Option(label, value));
    select.value = classes[row] || '';
    select.hidden = envelope();
    heading.hidden = envelope() && !dual;
    select.onchange = () => ($('#ruleNote').textContent = '');
    heading.append(select);
    group.append(heading);
    target.append(group);
    for (let col = 0; col < 2; col++) {
      const index = 2 * row + col,
        slot = node('div', null, 'slot');
      slot.id = 'slot' + index;
      const drop = node('label', null, 'drop'),
        input = node('input');
      input.type = 'file';
      input.accept = '.ifc';
      const field = (col ? 'Current ' : 'Baseline ') + letters[row];
      input.setAttribute('aria-label', field);
      const remove = node('button', '×');
      remove.setAttribute('aria-label', 'Remove ' + field);
      remove.onclick = () => choose(index, null);
      drop.append(node('span', col ? 'Current' : 'Baseline'), node('small'), input);
      slot.append(drop, remove);
      group.append(slot);
      input.onchange = () => choose(index, input.files[0]);
      drop.ondragover = (e) => {
        e.preventDefault();
        drop.classList.add('over');
      };
      drop.ondragleave = () => drop.classList.remove('over');
      drop.ondrop = (e) => {
        e.preventDefault();
        drop.classList.remove('over');
        const dropped = e.dataTransfer.files;
        if (dropped.length === 2 && col === 0) {
          choose(index, dropped[0]);
          choose(index + 1, dropped[1]);
        } else if (dropped.length === 1) choose(index, dropped[0]);
        else notice('Drop one IFC per slot or both revisions onto Baseline in order.');
      };
      choose(index, files[index]);
    }
  }
}
for (const type of ['dragover', 'drop']) window.addEventListener(type, (event) => event.preventDefault());
function setEnvelope(enabled) {
  [...$('#kind').children].forEach((b, i) => pressed(b, Boolean(i) === enabled));
  $('#envelopeNote').hidden = !enabled;
  $('#scope').hidden = enabled;
  $('#run').firstChild.textContent = enabled ? 'Review envelope ' : 'Compare in 3D ';
  $('.label').textContent = enabled ? 'Building envelope' : 'Clash review';
}
[...$('#kind').children].forEach(
  (b, i) =>
    (b.onclick = () => {
      setEnvelope(!!i);
      inputs(rules(), selectedClasses());
    }),
);
const selectedClasses = () => [...document.querySelectorAll('#inputs select')].map((el) => el.value);
function resize(count, saved, classes = selectedClasses()) {
  width = count;
  files.length = Math.min(files.length, width * 2);
  inputs(saved, classes);
}
[...$('#mode').children].forEach(
  (button, i) =>
    (button.onclick = () => {
      if (Boolean(i) !== width > 1) resize(i + 1);
    }),
);
$('#addModel').onclick = () =>
  resize(width + 1, [...rules(), ...Array.from({ length: width }, (_, i) => ({ sides: [i, width] }))]);
$('#removeModel').onclick = () =>
  resize(
    width - 1,
    rules().filter((r) => r.sides[1] < width - 1),
  );
inputs();
$('#tolerance').oninput = () => {
  update();
  $('#ruleNote').textContent = '';
};
installRules($, node, resize, update, rules, envelope, setEnvelope);

function stop() {
  clearTimeout(timer);
  worker?.terminate();
  worker = null;
  document.body.removeAttribute('data-ready');
  request?.abort();
  request = null;
  ready = false;
}
function fail(message) {
  stop();
  screen('setup');
  notice(message);
}
function prepare() {
  const current = new Worker(new URL('./compute.js', import.meta.url), { type: 'module' });
  worker = current;
  current.onerror = () => {
    if (worker !== current) return;
    // Before the first start nothing is open yet, so a reload loses no work.
    if (!document.body.dataset.ready && !files.some(Boolean))
      dispatchEvent(new Event('coordproof-start-failed'));
    else fail('The IFC engine stopped. Reload or try a smaller export.');
  };
  current.onmessage = ({ data }) => {
    if (current !== worker) return;
    if (data.ready) {
      ready = true;
      document.body.dataset.ready = 'true';
      dispatchEvent(new Event('coordproof-started'));
      if (request) send();
    }
    if (data.error) fail(data.error);
    if (data.message) $('#progress').textContent = data.message;
    if (data.result) {
      const demo = request?.sample;
      const slots = demo ? [] : files;
      stop();
      files = [];
      inputs(rules(), selectedClasses());
      if (demo === 'envelope') data.result.sample = true;
      review(data.result, slots);
    }
  };
}
async function send() {
  const job = request;
  if (!job || job.sent) return;
  job.sent = true;
  try {
    let payload;
    if (job.sample === 'envelope') {
      payload = {
        envelope: true,
        layout: [[0], [1]],
        files: [false, true].map(
          (current) => new File([example(current)], current ? 'facade-current.ifc' : 'facade-baseline.ifc'),
        ),
      };
    } else if (job.sample) {
      const response = await fetch('sample.zip', { signal: job.signal });
      if (!response.ok) throw Error('Sample unavailable. Reconnect to load the example.');
      const data = unzipSync(new Uint8Array(await response.arrayBuffer()));
      const demo = ['mechanical.ifc', 'baseline.ifc', 'current.ifc'].map(
        (name) => new File([data[name]], name),
      );
      payload = {
        files: demo,
        layout: [
          [0, 1],
          [0, 2],
        ],
        sample: true,
      };
    } else {
      const slots = Array.from({ length: width }, (_, i) => 2 * i);
      const indices = [slots, slots.map((i) => (files[i + 1] ? i + 1 : i))];
      const positions = slots.flatMap((i) => (files[i + 1] ? [i, i + 1] : [i]));
      payload = {
        files: positions.map((i) => files[i]),
        envelope: envelope(),
        filters: envelope() ? [] : selectedClasses(),
        rules: width > 1 ? rules() : undefined,
        layout: indices.map((row) => row.map((i) => positions.indexOf(i))),
        sample: false,
      };
    }
    if (job === request) worker.postMessage(payload);
  } catch (error) {
    if (job === request) fail(error.message);
  }
}
function start(sample) {
  if (!sample && files.slice(0, width * 2).reduce((sum, file) => sum + (file?.size || 0), 0) > 320 * MiB)
    return notice('Choose up to 320 MiB in total.');
  screen('busy');
  $('#progress').textContent = sample ? 'Opening sample IFCs' : 'Starting IFC engine';
  request = new AbortController();
  request.sample = sample;
  timer = setTimeout(() => fail('Two-minute limit reached. Compare a smaller zone.'), 120000);
  if (!worker) prepare();
  if (ready) send();
}
$('#run').onclick = () => start(false);
$('#envelopeDemo').onclick = () => start('envelope');
$('#sample').onclick = () => start(true);
$('#cancel').onclick = () => {
  stop();
  screen('setup');
  prepare();
};
prepare();

const statuses = ['all', 'new', 'resolved', 'persistent', 'unverified'];
const labels = {
  all: 'All',
  new: 'New',
  resolved: 'Resolved',
  persistent: 'Persistent',
  unverified: 'Unverified',
};
const pageSize = 50;
let result, maps, viewer, matches, page, filter, selected, revision, isolated, section;
let ledger, canSave, grouped, groups, opened, groupPage;
const decision = (row) => ledger.decision(row);
const checked = (row, rev) => {
  const d = row.depths[rev];
  return !!d && (d.mm === null || d.mm > (row.limit ?? result.toleranceMm));
};
const reviewNote = (text) => ($('#reviewNote').textContent = text);
function elements(row, rev) {
  return row.ids.map((id, i) =>
    maps[result.layout[rev][row.sides?.[i] ?? i] ?? result.layout[rev][0]].get(id),
  );
}
function preferred(row) {
  return checked(row, 1) ? 1 : 0;
}
function namePair(row) {
  return elements(row, preferred(row));
}
function review(data, slots) {
  result = data;
  inspecting = null;
  labels.persistent = data.snapshot ? 'Present' : 'Persistent';
  $('#heading').textContent = data.schedule ? 'Contacts' : 'Clashes';
  $('.label').textContent = data.schedule ? 'Building envelope' : 'Clash review';
  $('#revision').hidden = !!data.snapshot;
  $('#risk').value = '';
  $('#envelopeTools').hidden = !data.schedule;
  $('#evidence').hidden = !data.schedule;
  if (data.schedule) {
    data.scope = [['Services + structure'], ['Envelope']];
    clearFabric = fabricView(data, $, node, download, (record) => {
      select(undefined);
      inspecting = record;
      if (record.joint) section = true;
      revision = record.current ? 1 : 0;
      draw(true);
      if (matchMedia('(max-width: 800px)').matches) $('.stage').scrollIntoView();
    });
  }
  result.scenes = data.layout.map((indices) => indices.flatMap((index) => data.models[index].items));
  screen('review');
  maps = data.models.map((model) => new Map(model.items.map((item) => [item.id, item])));
  result.candidates = data.rows;
  result.issues = new Map();
  ledger = approvals(data, elements);
  grouped = canSave = false;
  opened = groups = null;
  $('#decisions').value = 'all';
  reviewNote('');
  $('#importNote').textContent = '';
  $('#limit').value = data.sample ? '0.1' : $('#tolerance').value;

  $('#source').textContent = data.sample
    ? 'Example / Filtered scope'
    : data.layout[0].length > 1
      ? data.layout[0].length + ' disciplines'
      : 'Single model';
  if (data.scope && !data.sample) $('#source').textContent = data.scope.flat().join(' × ');
  if (data.schedule) $('#source').textContent = 'Envelope / ' + (data.snapshot ? 'Snapshot' : 'Revisions');
  const scope = $('#models div');
  scope.replaceChildren();
  $('#models').open = data.partial;
  $('#partial').hidden = !data.partial;
  const excluded = data.models.reduce((n, m) => n + m.excluded.length, 0);
  $('#partial').textContent = data.partial
    ? 'Partial comparison · ' +
      (excluded ? excluded.toLocaleString() + ' excluded' : 'Check geometry') +
      '. See Models and scope.'
    : '';
  if (data.schedule) {
    const unknown = data.schedule.filter((r) =>
      [r.current, r.baseline].some((a) => a?.external === null),
    ).length;
    if (unknown) $('#partial').textContent += ' ' + unknown + ' hosts need exterior checks.';
    scope.append(
      node('p', 'Exterior and unknown hosts · modeled openings included · bridge risks require review.'),
    );
  }
  if (data.schedule && slots.length) {
    backups(data, slots, scope, node, (next) => {
      if (result !== data) return;
      const limit = $('#limit').value;
      $('#reset').click();
      files = next;
      if (limit && Number.isFinite(Number(limit))) $('#tolerance').value = limit;
      inputs(rules(), selectedClasses());
      if (!$('#run').disabled) start(false);
    });
  }
  for (const m of data.models) {
    if (m.backup)
      scope.append(
        node(
          'p',
          m.name + ' · Backup matched outside ' + m.backup.replacedBytes.toLocaleString() + ' erased bytes.',
        ),
      );
    if (m.assembled?.length)
      scope.append(
        node('p', m.name + ' · ' + m.assembled.length + ' assemblies verified from child meshes.'),
      );
    if (m.landings?.length)
      scope.append(node('p', m.name + ' · ' + m.landings.length + ' landings scoped to interior stairs.'));
    if (m.damaged || m.excluded.length) {
      scope.append(
        node(
          'p',
          m.name +
            ' · ' +
            m.excluded.length.toLocaleString() +
            ' excluded · ' +
            (m.damaged ? 'damaged STEP data' : 'missing meshes') +
            '. See All JSON for IDs.',
        ),
      );
    }
  }
  for (const [idx, indices] of data.layout.entries()) {
    if (data.snapshot && !idx) continue;
    const description = indices
      .map((i) => {
        const model = data.models[i];
        if (model.items.length) return model.name;
        $('#models').open = true;
        return model.name + ' (empty scope)';
      })
      .join(' × ');
    scope.append(node('p', (idx ? 'Current · ' : 'Baseline · ') + description));
  }
  scope.append(
    node(
      'p',
      data.scope
        ? (data.sample ? 'Sample only · ' : 'Scope · ') +
            data.scope.map((types) => types.join(' + ')).join(' × ')
        : 'All supported physical elements · mesh overlap',
    ),
  );
  for (const {
    sides: [a, b],
    limit,
  } of data.matrix)
    if (a !== b && (!data.schedule || a < b) && (limit != null || data.layout[0].length > 2))
      scope.append(
        node(
          'p',
          letters[a] +
            ' × ' +
            letters[b] +
            ' · ' +
            (limit == null ? 'Default limit' : 'Ignore ≤ ' + limit + ' mm'),
        ),
      );
  const clear = node('button', 'Clear saved approvals');
  clear.id = 'clearApprovals';
  clear.hidden = true;
  clear.onclick = () =>
    confirmDecision(
      'Clear saved approvals?',
      'Remove every approval for these project IDs from this browser.',
      () => ledger.clear(),
    );
  scope.append(clear);
  const size =
    data.bytes < MiB ? Math.ceil(data.bytes / 1024) + ' KiB' : (data.bytes / MiB).toFixed(1) + ' MiB';
  const count = data.models.reduce((sum, m) => sum + m.items.length, 0);
  scope.append(node('p', count.toLocaleString() + ' elements · ' + size + ' mesh buffers'));
  const coverage = node('p', '');
  coverage.id = 'coverage';
  scope.append(coverage);
  for (const model of data.models)
    if (model.recovered)
      scope.append(
        node(
          'p',
          model.name +
            ' · ' +
            model.recovered.toLocaleString() +
            ' round fitting' +
            (model.recovered === 1 ? '' : 's') +
            ' rebuilt from IFC sweeps.',
        ),
      );
  const skipped = data.models.reduce((sum, m) => sum + m.unrepresented, 0);
  const empty = data.models.reduce((sum, m) => sum + m.emptyParts, 0);
  if (empty) {
    scope.append(node('p', empty + ' empty geometry parts ignored. Check source geometry.'));
    $('#models').open = true;
  }
  if (skipped) {
    scope.append(node('p', skipped + ' elements without representations excluded across files.'));
    $('#models').open = true;
  }
  const filters = $('.filters');
  filters.replaceChildren();
  for (const status of statuses) {
    if (data.snapshot && ['new', 'resolved'].includes(status)) continue;
    const button = node('button', labels[status]);
    button.append(node('b', 0, status));
    button.dataset.status = status;
    button.onclick = () => {
      filter = status;
      $('#models').open = false;
      apply();
    };
    filters.append(button);
  }
  const setAvailable = (available) => {
    $('#graphics').hidden = available;
    $('.tools').hidden = !available;
  };
  setAvailable(true);
  try {
    viewer = createViewer($('#view'), setAvailable);
  } catch {
    setAvailable(false);
  }
  $('#search').value = '';
  isolated = section = false;
  filter = 'all';
  reclassify();
  const pending = ledger;
  $('#save').disabled = true;
  ledger
    .load()
    .then(() => {
      if (result !== data) return;
      canSave = true;
      if (ledger.size) apply(selected);
      else showActions();
    })
    .catch(() => {
      if (result === data)
        reviewNote('Approvals unavailable. Use HTTPS or localhost and enable browser storage.');
    })
    .finally(() => {
      if (ledger === pending) $('#save').disabled = false;
    });
}
function reclassify() {
  const field = $('#limit');
  if (!field.validity.valid) return;
  result.toleranceMm = field.valueAsNumber;
  if (!result.sample) $('#tolerance').value = field.value;
  result.rows = classify(result.candidates, result.toleranceMm);
  const counts = { all: result.rows.length, new: 0, persistent: 0, resolved: 0, unverified: 0 };
  let uncertain = 0;
  for (const row of result.rows) {
    counts[row.status]++;
    if (row.depths.some((d) => d?.mm === null)) uncertain++;
  }
  if (!counts.unverified && filter === 'unverified') filter = 'all';
  for (const button of $('.filters').children) {
    button.hidden = button.dataset.status === 'unverified' && !counts.unverified;
    button.querySelector('b').textContent = counts[button.dataset.status];
  }
  const coverage = $('#coverage');
  coverage.hidden = !counts.all;
  coverage.textContent = counts.all
    ? 'Depth available for ' +
      (counts.all - uncertain).toLocaleString() +
      ' of ' +
      counts.all.toLocaleString() +
      ' active ' +
      (counts.all === 1 ? 'pair' : 'pairs')
    : '';
  $('#total').textContent = counts.all;
  $('#counts').textContent =
    'Baseline ' +
    result.rows.filter((r) => checked(r, 0)).length +
    ' → Current ' +
    result.rows.filter((r) => checked(r, 1)).length;
  if (result.snapshot) $('#counts').textContent = 'One snapshot · no revision history';
  $('#ignored').textContent =
    result.candidates.length -
    counts.all +
    ' ignored' +
    (uncertain ? ' · ' + uncertain + ' unknown depths' : '');
  apply();
}
$('#limit').onblur = () => {
  if (result && !$('#limit').validity.valid) $('#limit').value = result.toleranceMm;
};
$('#limit').oninput = () => {
  if (result) reclassify();
};
function formatDepth(d) {
  if (!d) return '—';
  if (d.mm === null) return 'Verify depth';
  if (d.mm === 0) return 'Contact';
  return (d.method === 'surface' ? 'Surface ≈ ' : d.method === 'section' ? '≈ ' : '') + d.mm + ' mm';
}
const tags = (row) => flags(row, preferred(row));
$('#risk').onchange = () => apply();
const issueOf = (row) => result.issues.get(row.ids.join('/'));
function apply(retain) {
  const saved = $('#decisions').value;
  const previous = opened;
  opened = null;
  const approved = result.rows.filter((r) => decision(r) === 'approved').length;
  $('#decisions option[value=approved]').textContent = 'Approved · ' + approved;
  $('#clearApprovals').hidden = !ledger.size;
  page = 0;
  const term = $('#search').value.trim().toLowerCase();
  const risk = $('#risk').value.toLowerCase();
  matches = result.rows.filter(
    (row) =>
      (!row.detail || !risk || tags(row).some((tag) => tag.toLowerCase().includes(risk))) &&
      (filter === 'all' || row.status === filter) &&
      (saved === 'all' ||
        (saved === 'pending'
          ? decision(row) !== 'approved' && row.status !== 'resolved'
          : saved === decision(row))) &&
      (!term ||
        [issueOf(row)?.title, issueOf(row)?.status, issueOf(row)?.assigned].some((v) =>
          v?.toLowerCase().includes(term),
        ) ||
        [0, 1].some((rev) =>
          elements(row, rev).some(
            (item) => item && [item.name, item.id, item.type].some((v) => v.toLowerCase().includes(term)),
          ),
        )),
  );
  for (const button of $('.filters').children) pressed(button, button.dataset.status === filter);
  groups = grouped
    ? groupPairs(
        matches,
        namePair,
        decision,
        result.origin,
        !result.schedule && result.layout[0].length === 1,
      )
    : null;
  if (groups && retain && previous) opened = groups.find((g) => g.includes(retain)) ?? null;
  groupPage = opened ? Math.floor(groups.indexOf(opened) / pageSize) : 0;
  const index = retain ? (opened ?? matches).indexOf(retain) : -1;
  if (index >= 0)
    page =
      groups && !opened
        ? Math.floor(groups.findIndex((g) => g.includes(retain)) / pageSize)
        : Math.floor(index / pageSize);
  showPage(index >= 0 ? retain : undefined);
}
function currentRows() {
  return opened ?? matches;
}
function showActions() {
  const enabled = canSave && !result.partial && selected && eligible(selected);
  $('#approve').hidden = !enabled || (grouped && !opened);
  $('#approve').textContent =
    enabled && decision(selected) === 'approved' ? 'Revoke approval' : 'Approve pair';
  $('#approveGroup').hidden = !enabled || !opened || opened.length < 2;
  $('#approveGroup').textContent =
    enabled && decision(selected) === 'approved' ? 'Revoke group' : 'Approve group';
}
function confirmDecision(title, text, action) {
  const dialog = $('#confirmDialog');
  const data = result;
  $('#prompt').textContent = title;
  $('#confirmText').textContent = text;
  dialog.returnValue = '';
  dialog.onclose = async () => {
    if (dialog.returnValue !== 'yes' || result !== data) return;
    canSave = false;
    showActions();
    $('#clearApprovals').disabled = true;
    try {
      await action();
      if (result === data) reviewNote('Decisions updated in this browser.');
    } catch {
      if (result === data) reviewNote('Decision not saved. Check browser storage and try again.');
    } finally {
      if (result === data) {
        canSave = true;
        $('#clearApprovals').disabled = false;
        apply(selected);
      }
    }
  };
  dialog.showModal();
}
function decide(rows) {
  const approve = decision(rows[0]) !== 'approved';
  const text = approve
    ? 'Save fingerprints and approval times on this browser. Geometry or rule changes require review.'
    : 'Remove these decisions from this browser.';
  const store = ledger;
  confirmDecision(
    (approve ? 'Approve ' : 'Revoke approval for ') +
      rows.length +
      (rows.length === 1 ? ' pair?' : ' pairs?'),
    text + ' BCF issue status stays unchanged.',
    () => store.update(rows, approve),
  );
}
$('#approve').onclick = () => decide([selected]);
$('#approveGroup').onclick = () => decide(opened);
$('#group').onclick = () => {
  grouped = !grouped;
  apply();
};
$('#backGroups').onclick = () => {
  page = groupPage;
  opened = null;
  showPage(selected);
};
$('#decisions').onchange = () => apply();
function showPage(retain) {
  const list = $('#list');
  list.replaceChildren();
  const start = page * pageSize;
  const rows = currentRows();
  const summary = groups && !opened;
  const entries = summary ? groups : rows;
  const visible = entries.slice(start, start + pageSize);
  pressed($('#group'), grouped);
  $('#group').textContent = groups
    ? groups.length.toLocaleString() + (groups.length === 1 ? ' group' : ' groups')
    : 'Group pairs';
  $('#groupInfo').hidden = !opened;
  $('#group').title = grouped ? 'Return to individual pairs' : 'Group similar pairs by host, type and area';
  $('#groupInfo span').textContent = opened ? rows.length + (rows.length === 1 ? ' pair' : ' pairs') : '';
  $('#bcf').textContent = 'BCF · ' + rows.length + ' ↓';
  $('#bcf').disabled = !rows.length || rows.length > maxTopics;
  $('#exportNote').textContent =
    rows.length > maxTopics ? 'Filter to ' + maxTopics + ' pairs or fewer for BCF.' : '';
  if (!entries.length)
    list.append(
      node(
        'p',
        result.rows.length
          ? 'No matching pairs.'
          : result.candidates.length
            ? 'All pairs are within tolerance.'
            : result.schedule
              ? 'No contacts detected. Open Envelope schedule to review assemblies and coverage.'
              : 'No clashes detected. Verify model alignment and scope.',
      ),
    );
  for (const entry of visible) {
    const row = summary ? entry[0] : entry;
    const button = node('button', null, 'row');
    const issue = issueOf(row);
    button.append(
      node(
        'small',
        (summary ? entry.length + (entry.length === 1 ? ' pair · ' : ' pairs · ') : '') +
          labels[row.status] +
          ' · ' +
          formatDepth(row.depths[preferred(row)]) +
          (decision(row) ? ' · ' + decision(row) : '') +
          (issue && !summary ? ' · ' + issue.status : ''),
        row.status,
      ),
    );
    if (row.detail) button.append(node('small', tags(row).join(' · '), 'unverified'));
    namePair(row).forEach((item, i) =>
      button.append(
        node(
          'span',
          (row.detail ? (i ? 'Host' : 'Member') : letters[row.sides?.[i] ?? i]) + ' · ' + item.name,
        ),
      ),
    );
    button.onclick = () => {
      if (summary) {
        opened = entry;
        groupPage = page;
        page = 0;
        showPage();
      } else select(row);
      if (matchMedia('(max-width:800px)').matches) window.scrollTo(0, 0);
    };
    list.append(button);
  }
  list.scrollTop = 0;
  $('#pages').hidden = entries.length <= pageSize;
  $('#pages span').textContent = page + 1 + ' / ' + Math.ceil(entries.length / pageSize);
  $('#prev').disabled = page === 0;
  $('#next').disabled = start + pageSize >= entries.length;
  select(retain ?? (summary ? visible[0]?.[0] : visible[0]));
}
function select(row) {
  inspecting = null;
  selected = row;
  revision = row ? preferred(row) : 1;
  [...$('#list').children].forEach((button, i) =>
    pressed(
      button,
      !!row &&
        (groups && !opened
          ? groups[page * pageSize + i].includes(row)
          : currentRows()[page * pageSize + i] === row),
    ),
  );
  draw(true);
}
function draw(reframe) {
  const pair = inspecting
    ? (inspecting.ids ?? [null, inspecting.id]).map((id) =>
        maps[result.layout[revision][inspecting.side]].get(id),
      )
    : selected
      ? elements(selected, revision)
      : [];
  const active = selected && checked(selected, revision);
  const items = result.scenes[revision];
  [...$('#revision').children].forEach((button, i) => pressed(button, i === revision));
  $('#section').disabled = !pair.some(Boolean);
  pressed($('#section'), section && pair.some(Boolean));
  $('#isolate').disabled = $('#fit').disabled = !pair.some(Boolean);
  pressed($('#isolate'), isolated && pair.some(Boolean));
  $('#state').className = selected?.status || '';
  $('#state').textContent = selected
    ? labels[selected.status] + ' · ' + (active ? 'Clash detected' : 'No clash in this revision')
    : items.length
      ? 'Model overview'
      : 'Empty scope in this revision';
  showActions();
  if (selected && grouped && !opened) $('#state').textContent += ' · Preview';
  $('#editIssue').hidden = !selected || (grouped && !opened);
  const issue = selected && issueOf(selected);
  $('#editIssue').textContent = issue ? 'Issue · ' + issue.status : 'Issue details';
  $('#depth').textContent = selected
    ? 'Baseline ' +
      formatDepth(selected.depths[0]) +
      ' → Current ' +
      formatDepth(selected.depths[1]) +
      (issue?.assigned ? ' · ' + issue.assigned : '')
    : '';
  if (selected && !active && selected.depths[revision])
    $('#state').textContent = labels[selected.status] + ' · Within tolerance';
  if (selected?.status === 'unverified' && !active)
    $('#state').textContent = 'Unverified · Check source geometry';
  if (selected?.limit != null) $('#depth').textContent += ' · Ignore ≤ ' + selected.limit + ' mm';
  if (selected?.sides && result.layout[0].length > 1)
    $('#depth').textContent += ' · ' + selected.sides.map((i) => letters[i]).join(' × ');
  const container = $('#pair');
  container.replaceChildren();
  if (!inspecting)
    pair.forEach((item, i) => {
      const card = node('div', null, 'names');
      card.append(
        node('small', letters[selected.sides?.[i] ?? i] + ' · ' + (item?.type || 'Missing')),
        node('strong', item?.name || 'No match in this revision'),
        node('code', selected.ids[i]),
      );
      card.title = item?.name || '';
      container.append(card);
    });
  $('#advice').textContent =
    selected?.reason ||
    (selected?.status === 'resolved'
      ? 'Both current elements were checked. Confirm before closing the issue.'
      : selected && decision(selected) === 'approved'
        ? 'Approved locally · ' + new Date(ledger.date(selected)).toLocaleDateString()
        : selected && decision(selected) === 'reopened'
          ? 'Reopened · Geometry, rule or coverage changed.'
          : result.partial
            ? 'Partial comparison · Local approval disabled.'
            : '');
  const gap = inspecting?.joint && inspecting[revision ? 'current' : 'baseline'];
  if (result.schedule) {
    const contact = selected?.detail.points[revision];
    $('#evidence').textContent = '';
    if (inspecting) {
      $('#state').textContent = pair[1]?.name || 'Host outside this revision';
      $('#depth').textContent = inspecting.id;
      $('#evidence').textContent = inspecting.flags.join(' · ');
      if (inspecting.joint) {
        $('#state').textContent = inspecting.name;
        $('#depth').textContent = inspecting.ids.join(' / ');
        $('#evidence').textContent = gap
          ? 'Linear bridge candidate · ' + gapText(gap) + ' · XYZ ' + gap.xyzM.join(', ') + ' m'
          : 'No comparable gap reported in this revision';
      }
    } else if (selected) {
      if (!selected.reason || active)
        $('#state').textContent =
          labels[selected.status] + (active ? ' · Envelope contact' : ' · No active contact');
      if (result.snapshot) $('#depth').textContent = 'Overlap ' + formatDepth(selected.depths[1]);
      if (contact)
        $('#evidence').textContent = [
          ...flags(selected, revision),
          contact.xyzM && 'XYZ ≈ ' + contact.xyzM.join(', ') + ' m',
          contact.bridge &&
            'Both faces · ' +
              contact.bridge.insulationMm +
              ' mm insulation · ' +
              (contact.bridge.materials.join(', ') || 'Member material unknown'),
          contact.openings && 'Check opening and seal',
          contact.solid && 'Check thermal continuity',
        ]
          .filter(Boolean)
          .join(' · ');
    }
  }
  const joint = inspecting?.joint && (gap ?? inspecting.current ?? inspecting.baseline);
  const point = joint?.xyzM ?? selected?.detail?.points[revision]?.xyzM;
  const center = point && [point[0], point[2], -point[1]].map((v, i) => v - result.origin[i]);
  viewer?.show(items, pair, isolated, reframe, section, center, joint?.viewFrom);
}
[...$('#revision').children].forEach(
  (button, i) =>
    (button.onclick = () => {
      revision = i;
      draw(true);
    }),
);
$('#isolate').onclick = () => {
  section = false;
  isolated = !isolated;
  draw(true);
};
$('#section').onclick = () => {
  isolated = false;
  section = !section;
  draw(true);
};
$('#fit').onclick = () => viewer?.fit();
$('#all').onclick = () => {
  if (isolated || section) {
    isolated = section = false;
    draw(false);
  }
  viewer?.fit(true);
};
$('#prev').onclick = () => {
  page--;
  showPage();
};
$('#next').onclick = () => {
  page++;
  showPage();
};
$('#search').oninput = () => apply();
$('#reset').onclick = () => {
  clearFabric?.();
  clearFabric = inspecting = null;
  $('#evidence').textContent = '';
  setEnvelope(envelope());
  viewer?.dispose();
  $('#importNote').textContent = '';
  for (const id of [
    'partial',
    'issueName',
    'issueDescription',
    'issueFiles',
    'history',
    'issueStatus',
    'depth',
    'advice',
  ])
    $('#' + id).replaceChildren();
  $('#assignee').value = $('#comment').value = '';
  ledger = opened = groups = viewer = maps = result = selected = matches = null;
  for (const el of ['#list', '#models div', '#pair']) $(el).replaceChildren();
  $('#search').value = '';
  $('#counts').textContent = '';
  $('#source').textContent = '';
  $('#progress').textContent = '';
  $('#models').open = false;
  screen('setup');
  prepare();
};
$('#save').onclick = () => {
  const { models, layout, scope, rows } = result;
  const changes = rows.map((row) => {
    const records = (rev) =>
      elements(row, rev).map((item) => (item ? { id: item.id, type: item.type, name: item.name } : null));
    return {
      ...row,
      ...(row.detail && {
        findings: tags(row),
        status: result.snapshot && row.status === 'persistent' ? 'present' : row.status,
      }),
      decision: decision(row),
      approvedAt: decision(row) === 'approved' ? ledger.date(row) : undefined,
      issue: issueOf(row),
      baseline: records(0),
      current: records(1),
    };
  });
  const report = {
    format: result.schedule ? 'coordproof-envelope-v1' : 'coordproof-browser-v2',
    ...(result.schedule && {
      schedule: result.schedule,
      joints: result.joints,
      snapshot: result.snapshot,
      coordinates: 'IFC XYZ metres',
    }),
    matrix: result.matrix,
    engine: 'web-ifc 0.0.81 / mesh overlap',
    toleranceMm: result.toleranceMm,
    partial: result.partial,
    geometryBytes: result.bytes,
    ignored: result.candidates
      .filter((row) =>
        row.depths.every((d) => !d || (d.mm !== null && d.mm <= (row.limit ?? result.toleranceMm))),
      )
      .map((row) => ({ ...row, issue: issueOf(row) })),
    scope,
    models: models.map(
      ({
        name,
        project,
        unrepresented,
        unrepresentedIds,
        assembled,
        landings,
        backup,
        emptyParts,
        damaged,
        excluded,
        recovered,
        triangles,
        items,
      }) => ({
        recovered,
        triangles,
        elements: items.length,
        damaged,
        excluded,
        name,
        project,
        unrepresented,
        unrepresentedIds,
        assembled,
        landings,
        backup,
        emptyParts,
      }),
    ),
    baseline: layout[0],
    current: layout[1],
    changes,
  };
  download(
    result.schedule ? 'coordproof-envelope.json' : 'coordproof-browser.json',
    JSON.stringify(report, null, 2),
    'application/json',
  );
};
function download(name, data, type) {
  const link = node('a');
  link.href = URL.createObjectURL(new Blob([data], { type }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}
$('#bcf').onclick = async () => {
  const rows = currentRows();
  $('#bcf').disabled = true;
  try {
    const topics = rows.map((row) => ({
      items: namePair(row),
      revision: preferred(row),
      label: labels[row.status],
      limit: row.limit,
      decision: decision(row),
      issue: issueOf(row),
      depths: row.depths,
      findings: row.detail && tags(row),
    }));
    const bytes = await archive(result, topics);
    if (rows === currentRows()) download('coordproof.bcf', bytes, 'application/zip');
  } catch (error) {
    if (rows === currentRows()) $('#exportNote').textContent = error.message;
  } finally {
    if (rows === currentRows()) $('#bcf').disabled = false;
  }
};
$('#import').onclick = () => $('#bcfFile').click();
$('#bcfFile').onchange = async (event) => {
  const input = event.target,
    file = input.files[0],
    data = result;
  input.value = '';
  if (!file || !data) return;
  $('#import').disabled = true;
  try {
    const { attached, skipped } = await importIssues(file, data);
    if (result !== data) return;
    $('#importNote').textContent =
      attached + ' linked · ' + skipped + ' skipped (unmatched, ambiguous or already linked).';
    apply(selected);
  } catch (error) {
    if (result === data) $('#importNote').textContent = 'Import failed. ' + error.message;
  } finally {
    $('#import').disabled = false;
  }
};

$('#editIssue').onclick = () => {
  const issue = issueOf(selected) ?? {};
  const status = issue.status || (preferred(selected) ? 'Open' : 'Review');
  $('#issueName').textContent =
    issue.title ||
    namePair(selected)
      .map((item) => item.name)
      .join(' × ');
  $('#issueDescription').textContent = issue.description || '';
  const kept = issue[resources];
  const count = (n, noun) => n + ' ' + noun + (n === 1 ? '' : 's');
  $('#issueFiles').textContent = kept
    ? 'Kept in BCF · ' +
      count(kept.views.length, 'viewpoint') +
      ' · ' +
      count(kept.files.size - kept.views.filter((v) => v.name).length, 'attachment')
    : '';
  const options = new Set(['Open', 'Review', 'In progress', 'Closed', status]);
  $('#issueStatus').replaceChildren(...[...options].map((value) => new Option(value, value)));
  $('#issueStatus').value = status;
  $('#assignee').value = issue.assigned || '';
  $('#comment').value = '';
  $('#history').replaceChildren(
    ...(issue.comments ?? []).map((c) =>
      node('p', c.author + ' · ' + new Date(c.date).toLocaleString() + '\n' + c.text),
    ),
  );
  $('#issueDialog').showModal();
};
$('#updateIssue').onclick = () => {
  const key = selected.ids.join('/');
  const date = new Date().toISOString();
  const issue = issueOf(selected) ?? { created: date, comments: [] };
  const text = $('#comment').value.trim();
  if (text && !crypto.randomUUID) {
    $('#issueDescription').textContent = 'Open on HTTPS or localhost to add a comment.';
    return;
  }
  if (text) issue.comments.push({ guid: crypto.randomUUID(), date, author, text });
  issue.assigned = $('#assignee').value.trim();
  issue.status = $('#issueStatus').value;
  issue.modified = date;
  issue.modifier = author;
  result.issues.set(key, issue);
  $('#issueDialog').close();
  apply(selected);
};

const query = new URLSearchParams(location.search);
if (query.has('envelope')) {
  setEnvelope(true);
  inputs();
  if (query.has('sample')) start('envelope');
} else if (query.has('sample')) start(true);
