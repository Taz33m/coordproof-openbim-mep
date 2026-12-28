import { createViewer } from './viewer.js';
const $ = (s) => document.querySelector(s);
function node(tag, text, cls) {
  const e = document.createElement(tag);
  if (text != null) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
const pressed = (button, on) => button.setAttribute('aria-pressed', String(on));
const MiB = 1024 * 1024,
  fields = ['Baseline A', 'Current A', 'Baseline B', 'Current B'];
let dual = false,
  files = [],
  worker,
  ready = false,
  request,
  timer;
const invalid = new Set();
const notice = (message) => ($('#notice').textContent = message);
$('#help').onclick = () => $('dialog').showModal();
function screen(id) {
  for (const section of document.querySelectorAll('main>section')) section.hidden = section.id !== id;
  $('#reset').hidden = id !== 'review';
  window.scrollTo(0, 0);
}
function update() {
  $('#run').disabled =
    invalid.size > 0 || !(files[0] && (dual ? files[2] && (files[1] || files[3]) : files[1]));
}
function choose(index, file) {
  if (file && (!/\.ifc$/i.test(file.name) || !file.size || file.size > 50 * MiB)) {
    invalid.add(index);
    file = null;
  } else invalid.delete(index);
  notice(invalid.size ? 'Remove or replace invalid inputs. Choose a non-empty .ifc file up to 50 MiB.' : '');
  files[index] = file;
  const slot = $('#slot' + index);
  slot.classList.toggle('filled', !!file || invalid.has(index));
  slot.querySelector('small').textContent = invalid.has(index)
    ? 'Invalid file'
    : file
      ? file.name
      : dual && index % 2
        ? 'Reuse baseline'
        : 'Drop IFC or browse';
  slot.querySelector('button').hidden = !file && !invalid.has(index);
  slot.querySelector('input').value = '';
  update();
}
function inputs() {
  const target = $('#inputs');
  invalid.clear();
  target.replaceChildren();
  target.classList.toggle('dual', dual);
  [...$('#mode').children].forEach((button, i) => pressed(button, Boolean(i) === dual));
  $('#scope').textContent = dual
    ? 'Check A against B. Leave one current slot empty to reuse its baseline.'
    : 'Check elements within each revision of one model.';
  for (let row = 0; row < (dual ? 2 : 1); row++) {
    const group = node('div', null, 'group');
    if (dual) group.append(node('b', 'Discipline ' + (row ? 'B' : 'A')));
    target.append(group);
    for (let col = 0; col < 2; col++) {
      const index = 2 * row + col,
        slot = node('div', null, 'slot');
      slot.id = 'slot' + index;
      const drop = node('label', null, 'drop'),
        input = node('input');
      input.type = 'file';
      input.accept = '.ifc';
      input.setAttribute('aria-label', fields[index]);
      const remove = node('button', '×');
      remove.setAttribute('aria-label', 'Remove ' + fields[index]);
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
[...$('#mode').children].forEach(
  (button, i) =>
    (button.onclick = () => {
      if (dual === Boolean(i)) return;
      dual = Boolean(i);
      files.length = Math.min(files.length, 2);
      inputs();
    }),
);
inputs();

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
    if (worker === current) fail('The IFC engine stopped. Reload or try a smaller export.');
  };
  current.onmessage = ({ data }) => {
    if (current !== worker) return;
    if (data.ready) {
      ready = true;
      document.body.dataset.ready = 'true';
      if (request) send();
    }
    if (data.error) fail(data.error);
    if (data.message) $('#progress').textContent = data.message;
    if (data.result) {
      stop();
      files = [];
      inputs();
      review(data.result);
    }
  };
}
async function send() {
  const job = request;
  if (!job || job.sent) return;
  job.sent = true;
  try {
    let payload;
    if (job.sample) {
      const demo = await Promise.all(
        ['mechanical', 'baseline', 'current'].map(async (name) => {
          const url = 'sample/' + name + '.ifc';
          const r = await fetch(url, { signal: job.signal });
          if (!r.ok) throw Error('Sample unavailable. Reconnect to load the example.');
          return new File([await r.blob()], name + '.ifc');
        }),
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
      const chosen = files.filter(Boolean);
      const layout = dual
        ? [
            [0, 2],
            [files[1] ? 1 : 0, files[3] ? 3 : 2],
          ]
        : [[0], [1]];
      payload = {
        files: chosen,
        layout: layout.map((row) => row.map((index) => chosen.indexOf(files[index]))),
        sample: false,
      };
    }
    if (job === request) worker.postMessage(payload);
  } catch (error) {
    if (job === request) fail(error.message);
  }
}
function start(sample) {
  if (!sample && files.reduce((sum, file) => sum + (file?.size || 0), 0) > 120 * MiB)
    return notice('Choose up to 120 MiB in total.');
  screen('busy');
  $('#progress').textContent = sample ? 'Opening sample IFCs' : 'Starting IFC engine';
  request = new AbortController();
  request.sample = sample;
  timer = setTimeout(() => fail('Two-minute limit reached. Compare a smaller zone.'), 120000);
  if (!worker) prepare();
  if (ready) send();
}
$('#run').onclick = () => start(false);
$('#sample').onclick = () => start(true);
$('#cancel').onclick = () => {
  stop();
  screen('setup');
  prepare();
};
prepare();

const statuses = ['all', 'new', 'resolved', 'persistent'];
const labels = { all: 'All', new: 'New', resolved: 'Resolved', persistent: 'Persistent' };
const pageSize = 50;
let result, maps, viewer, matches, page, filter, selected, revision, isolated;
function elements(row, rev) {
  return row.ids.map((id, i) => maps[result.layout[rev][i] ?? result.layout[rev][0]].get(id));
}
function preferred(row) {
  return row.status === 'resolved' ? 0 : 1;
}
function namePair(row) {
  return elements(row, preferred(row));
}
function review(data) {
  result = data;
  result.scenes = data.layout.map((indices) => indices.flatMap((index) => data.models[index].items));
  screen('review');
  maps = data.models.map((model) => new Map(model.items.map((item) => [item.id, item])));
  const counts = Object.fromEntries(statuses.map((key) => [key, 0]));
  counts.all = data.rows.length;
  for (const row of data.rows) counts[row.status]++;
  $('#source').textContent = data.sample
    ? 'Example / Filtered scope'
    : data.layout[0].length === 2
      ? 'Discipline A × B'
      : 'Single model';
  $('#total').textContent = counts.all;
  $('#counts').textContent =
    'Baseline ' + (counts.persistent + counts.resolved) + ' → Current ' + (counts.persistent + counts.new);
  const scope = $('#models div');
  scope.replaceChildren();
  $('#models').open = false;
  for (const [idx, indices] of data.layout.entries()) {
    const description = indices.map((i) => data.models[i].name).join(' × ');
    scope.append(node('p', (idx ? 'Current · ' : 'Baseline · ') + description));
  }
  scope.append(
    node(
      'p',
      data.sample
        ? 'Sample only · ' + data.scope.map((types) => types.join(' + ')).join(' × ')
        : 'All supported physical elements · mesh overlap',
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
    const button = node('button', labels[status]);
    button.append(node('b', counts[status], status));
    button.dataset.status = status;
    button.onclick = () => {
      filter = status;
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
  isolated = false;
  filter = 'all';
  apply();
}
function apply() {
  page = 0;
  const term = $('#search').value.trim().toLowerCase();
  matches = result.rows.filter(
    (row) =>
      (filter === 'all' || row.status === filter) &&
      (!term ||
        [0, 1].some((rev) =>
          elements(row, rev).some(
            (item) => item && [item.name, item.id, item.type].some((v) => v.toLowerCase().includes(term)),
          ),
        )),
  );
  for (const button of $('.filters').children) pressed(button, button.dataset.status === filter);
  showPage();
}
function showPage() {
  const list = $('#list');
  list.replaceChildren();
  const start = page * pageSize;
  const entries = matches.slice(start, start + pageSize);
  if (!entries.length)
    list.append(
      node(
        'p',
        result.rows.length ? 'No matching pairs.' : 'No clashes detected. Verify model alignment and scope.',
      ),
    );
  for (const row of entries) {
    const button = node('button', null, 'row');
    button.append(node('small', labels[row.status], row.status));
    namePair(row).forEach((item, i) => button.append(node('span', (i ? 'B · ' : 'A · ') + item.name)));
    button.onclick = () => {
      select(row);
      if (matchMedia('(max-width:800px)').matches) window.scrollTo(0, 0);
    };
    list.append(button);
  }
  list.scrollTop = 0;
  $('#pages').hidden = matches.length <= pageSize;
  $('#pages span').textContent = page + 1 + ' / ' + Math.ceil(matches.length / pageSize);
  $('#prev').disabled = page === 0;
  $('#next').disabled = start + pageSize >= matches.length;
  select(entries[0]);
}
function select(row) {
  selected = row;
  revision = row ? preferred(row) : 1;
  [...$('#list').children].forEach((button, i) =>
    pressed(button, !!row && matches[page * pageSize + i] === row),
  );
  draw(true);
}
function draw(reframe) {
  const pair = selected ? elements(selected, revision) : [];
  const active = selected && (selected.status === 'persistent' || preferred(selected) === revision);
  const items = result.scenes[revision];
  [...$('#revision').children].forEach((button, i) => pressed(button, i === revision));
  $('#isolate').disabled = $('#fit').disabled = !pair.some(Boolean);
  pressed($('#isolate'), isolated && pair.some(Boolean));
  $('#state').className = selected?.status || '';
  $('#state').textContent = selected
    ? labels[selected.status] + ' · ' + (active ? 'Clash detected' : 'No clash in this revision')
    : 'Model overview';
  const container = $('#pair');
  container.replaceChildren();
  pair.forEach((item, i) => {
    const card = node('div', null, 'names');
    card.append(
      node('small', (i ? 'B · ' : 'A · ') + (item?.type || 'Missing')),
      node('strong', item?.name || 'Absent in this revision'),
      node('code', selected.ids[i]),
    );
    card.title = item?.name || '';
    container.append(card);
  });
  $('#advice').textContent =
    selected?.status === 'resolved'
      ? 'Check deletions and changed IDs before treating this pair as fixed.'
      : '';
  viewer?.show(items, pair, isolated, reframe);
}
[...$('#revision').children].forEach(
  (button, i) =>
    (button.onclick = () => {
      revision = i;
      draw(true);
    }),
);
$('#isolate').onclick = () => {
  isolated = !isolated;
  draw(true);
};
$('#fit').onclick = () => viewer?.fit();
$('#all').onclick = () => {
  if (isolated) {
    isolated = false;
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
$('#search').oninput = apply;
$('#reset').onclick = () => {
  viewer?.dispose();
  viewer = maps = result = selected = matches = null;
  for (const el of ['#list', '#models div', '#pair']) $(el).replaceChildren();
  $('#search').value = '';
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
    return { ...row, baseline: records(0), current: records(1) };
  });
  const report = {
    format: 'coordproof-browser-v1',
    engine: 'web-ifc 0.0.81 / mesh overlap',
    scope,
    models: models.map(({ name, project, unrepresented, emptyParts }) => ({
      name,
      project,
      unrepresented,
      emptyParts,
    })),
    baseline: layout[0],
    current: layout[1],
    changes,
  };
  const link = node('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
  link.download = 'coordproof-browser.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
};
if (new URLSearchParams(location.search).has('sample')) start(true);
