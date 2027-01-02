import { compareTopics, readExport, kinds, fields, csv, limit } from './topics.js';
import { strToU8, zipSync } from './vendor/archive.js';

const $ = (s) => document.querySelector(s);
function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
const inputs = Array.from($('#inputs').querySelectorAll('input'));
const selected = [null, null];
const hints = inputs.map((el) => el.closest('.slot').querySelector('small').textContent);
let report,
  filtered = [],
  page = 0,
  kind = 'All',
  busy = false;
const pageSize = 50;
const caption = { assigned: 'Assignee', due: 'Due date' };
const label = (k) => caption[k] ?? k[0].toUpperCase() + k.slice(1);
const focus = [
  'Marked closed',
  'Marked resolved',
  'Reopened',
  'Still open',
  'status',
  'assigned',
  'priority',
  'due',
  'comments',
  'labels',
];
const matches = (r, key) => !key || r.transition === key || r.changed.includes(key);

function update() {
  $('#run').disabled = busy || selected.some((f) => !f);
  $('#example').disabled = busy;
  for (const el of inputs) el.disabled = busy;
}
function choose(i, file) {
  const el = inputs[i],
    slot = el.closest('.slot');
  const ok = file?.size && file.size <= limit && /\.(bcf|bcfzip|zip)$/i.test(file.name);
  selected[i] = ok ? file : null;
  slot.classList.toggle('filled', Boolean(ok));
  slot.classList.toggle('invalid', !ok);
  slot.querySelector('small').textContent = ok ? file.name : 'Invalid file · choose another';
  el.value = '';
  $('#notice').textContent = document.querySelector('.slot.invalid')
    ? 'Choose a .bcf, .bcfzip or .zip up to 128 MiB.'
    : '';
  update();
}
inputs.forEach((el, i) => {
  el.onchange = () => choose(i, el.files[0]);
  const drop = el.closest('.drop');
  drop.ondragover = (e) => {
    e.preventDefault();
    drop.classList.add('over');
  };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    if (busy) return;
    const files = e.dataTransfer.files;
    if (files.length === 2 && i === 0) {
      choose(0, files[0]);
      choose(1, files[1]);
    } else choose(i, files.length === 1 ? files[0] : null);
  };
});

async function run(files, sample = false) {
  if (busy) return;
  busy = true;
  update();
  $('#notice').textContent = 'Reading topic records locally…';
  let side = 'Baseline';
  try {
    const baseline = await readExport(files[0]);
    side = 'Current';
    const current = await readExport(files[1]);
    side = '';
    report = compareTopics(baseline, current);
    $('#notice').textContent = '';
    $('#source').textContent =
      (sample ? 'Example' : '02') +
      ' / ' +
      report.shared +
      (report.shared === 1 ? ' matching ID' : ' matching IDs');
    const describe = (s) =>
      s.name + ' · BCF ' + s.version + ' · ' + s.count + (s.count === 1 ? ' topic' : ' topics');
    $('#files').textContent = describe(report.baseline) + ' → ' + describe(report.current);
    $('#notes').textContent = report.notes.join(' ');
    $('#setup').hidden = true;
    $('#results').hidden = false;
    $('#search').value = '';
    $('#focus').length = 1;
    $('#focus').selectedIndex = 0;
    for (const key of focus) {
      const n = report.rows.filter((r) => matches(r, key)).length;
      const title = fields.includes(key) ? label(key) + ' changed' : key;
      $('#focus').add(new Option(title + ' · ' + n, key));
    }
    const tabs = $('#kinds');
    tabs.replaceChildren();
    kind = 'All';
    for (const k of ['All', ...kinds]) {
      const button = node('button', k);
      button.append(node('strong', k === 'All' ? report.rows.length : report.counts[k]));
      button.dataset.kind = k;
      button.onclick = () => {
        kind = k;
        render();
      };
      tabs.append(button);
    }
    render();
    $('#results h1').focus();
    window.scrollTo(0, 0);
  } catch (error) {
    $('#notice').textContent = (side ? side + ' · ' : '') + error.message;
  } finally {
    busy = false;
    update();
  }
}

function value(t, key) {
  const cell = node('div');
  if (key === 'comments' && t?.comments.length) {
    for (const c of [...t.comments].sort((a, b) => a.date.localeCompare(b.date))) {
      const item = node('article');
      item.append(
        node('small', [c.author, c.date, c.status, c.verbalStatus].filter(Boolean).join(' · ')),
        node('span', c.text || '—'),
        node('small', c.guid),
      );
      cell.append(item);
    }
  } else
    cell.textContent = (key === 'labels' ? t?.labels.join(', ') : key === 'comments' ? '' : t?.[key]) || '—';
  return cell;
}
function issue(r) {
  const { before: a, after: b, changed } = r,
    t = b ?? a;
  const details = node('details'),
    summary = node('summary');
  const name = node('span', t.title || 'Untitled topic');
  if (!t.status && t.comments.length) name.append(node('small', t.comments[0].text.slice(0, 140)));
  name.append(node('small', [t.assigned || 'Unassigned', t.priority, t.due].filter(Boolean).join(' · ')));
  const status = node('span', (a?.status || '—') + ' → ' + (b?.status || '—'));
  const updates = changed.filter((k) => k !== 'status' || !r.transition).map(label);
  status.append(node('small', [r.transition, ...updates].filter(Boolean).join(' · ')));
  const tone = { Changed: 'blue', New: 'good', Absent: 'warn' };
  summary.append(node('strong', r.kind, tone[r.kind]), name, status);
  details.append(summary);
  details.ontoggle = () => {
    if (!details.open || details.children.length > 1) return;
    details.append(node('p', r.guid));
    const head = node('div', null, 'record');
    head.append(node('b', 'Field'), node('span', 'Baseline'), node('span', 'Current'));
    details.append(head);
    for (const key of fields) {
      if (![a, b].some((s) => s?.[key]?.length) && key !== 'status') continue;
      const line = node('div', null, 'record' + (changed.includes(key) ? ' changed' : ''));
      line.append(node('b', label(key)), value(a, key), value(b, key));
      details.append(line);
    }
  };
  return details;
}
function render(index = 0) {
  page = index;
  const q = $('#search').value.trim().toLowerCase();
  filtered = report.rows.filter(
    (r) =>
      (kind === 'All' || r.kind === kind) &&
      matches(r, $('#focus').value) &&
      (!q ||
        r.guid.includes(q) ||
        [r.before, r.after].some((t) => t && [t.title, t.assigned].some((s) => s.toLowerCase().includes(q)))),
  );
  for (const button of $('#kinds').children)
    button.setAttribute('aria-pressed', String(button.dataset.kind === kind));
  const start = page * pageSize,
    visible = filtered.slice(start, start + pageSize);
  $('#summary').textContent = filtered.length
    ? start +
      1 +
      '–' +
      (start + visible.length) +
      ' of ' +
      filtered.length +
      ' · Expand a topic for both revisions.'
    : 'No topics match these filters.';
  $('#topics').replaceChildren(...visible.map(issue));
  $('#csv').disabled = !filtered.length;
  $('#paging').hidden = filtered.length <= pageSize;
  $('#previous').disabled = page === 0;
  $('#next').disabled = start + pageSize >= filtered.length;
}
function move(delta) {
  render(page + delta);
  $('#summary').scrollIntoView();
}
function download(ext, body, type) {
  const a = node('a');
  a.href = URL.createObjectURL(new Blob([body], { type }));
  a.download = 'coordproof-bcf-changes.' + ext;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
$('#previous').onclick = () => move(-1);
$('#next').onclick = () => move(1);
$('#focus').onchange = $('#search').oninput = () => render();
$('#csv').onclick = () => download('csv', '\uFEFF' + csv(filtered), 'text/csv;charset=utf-8');
$('#json').onclick = () => download('json', JSON.stringify(report, null, 2), 'application/json');
$('#reset').onclick = () => {
  report = null;
  filtered = [];
  $('#topics').replaceChildren();
  $('#results').hidden = true;
  $('#setup').hidden = false;
  $('#method').open = false;
  $('#files').textContent = $('#search').value = '';
  inputs.forEach((el, i) => {
    selected[i] = null;
    const slot = el.closest('.slot');
    slot.classList.remove('filled', 'invalid');
    slot.querySelector('small').textContent = hints[i];
  });
  update();
  inputs[0].focus();
  window.scrollTo(0, 0);
};
$('#run').onclick = () => run(selected);

// The built-in example uses the same archive reader as dropped files.
function example(current) {
  const files = {
    'bcf.version': strToU8('<Version VersionId="3.0"/>'),
    'project.bcfp': strToU8('<ProjectInfo><Project ProjectId="example"/></ProjectInfo>'),
  };
  const issues = [
    ['Riser sleeve', 'Active', 'Closed'],
    ['Supply duct', 'Active', null],
    ['Roof drain', 'Closed', 'Open'],
    ['Cable tray', null, 'Open'],
    ['Plant access', 'Open', 'Open'],
    ['Pipe clearance', 'Active', 'Active'],
  ];
  issues.forEach(([title, previous, next], i) => {
    const status = current ? next : previous;
    if (!status) return;
    const guid = 'af54a418-cd4b-457a-9114-fa536cd28d1' + i;
    const assignee = i === 4 && current ? 'Architecture' : 'Mechanical';
    files[guid + '/markup.bcf'] = strToU8(
      `<Markup><Topic Guid="${guid}" TopicType="Issue" TopicStatus="${status}"><Title>${title}</Title><CreationDate>2026-01-05T08:00:00Z</CreationDate><CreationAuthor>sample@example.org</CreationAuthor><AssignedTo>${assignee}</AssignedTo></Topic></Markup>`,
    );
  });
  return new File([zipSync(files)], current ? 'This week.bcf' : 'Last week.bcf');
}
$('#example').onclick = () => run([example(false), example(true)], true);
if (new URLSearchParams(location.search).has('sample')) $('#example').click();
dispatchEvent(new Event('coordproof-started'));
