import { unzipSync } from './vendor/archive.js';
import { importIssues } from './import.js';
import { archive, maxTopics, author, resources } from './bcf.js';
import { classify } from './engine.js';
import { installRules } from './rules.js';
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
    !$('#tolerance').validity.valid ||
    invalid.size > 0 ||
    !(files[0] && (dual ? files[2] && (files[1] || files[3]) : files[1]));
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
      : dual && index % 2
        ? 'Reuse baseline'
        : 'Drop IFC or browse';
  slot.querySelector('button').hidden = !file && !invalid.has(index);
  slot.querySelector('input').value = '';
  update();
}
function inputs() {
  const target = $('#inputs');
  $('#ruleNote').textContent = '';
  invalid.clear();
  target.replaceChildren();
  target.classList.toggle('dual', dual);
  [...$('#mode').children].forEach((button, i) => pressed(button, Boolean(i) === dual));
  $('#scope').textContent = dual
    ? 'Check A against B. Leave one current slot empty to reuse its baseline.'
    : 'Check elements within each revision of one model.';
  for (let row = 0; row < (dual ? 2 : 1); row++) {
    const group = node('div', null, 'group');
    const heading = node('label', null, 'classFilter');
    heading.append(node('b', dual ? 'Discipline ' + (row ? 'B' : 'A') : 'Scope'));
    const select = node('select');
    select.setAttribute(
      'aria-label',
      dual ? 'Discipline ' + (row ? 'B' : 'A') + ' IFC class' : 'Scope for both revisions',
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
$('#tolerance').oninput = () => {
  update();
  $('#ruleNote').textContent = '';
};
installRules(
  $,
  node,
  (two) => {
    if (dual !== two) {
      dual = two;
      files.length = Math.min(files.length, 2);
      inputs();
    }
  },
  update,
);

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
      const classes = [...document.querySelectorAll('#inputs select')].map((s) => s.value);
      inputs();
      document.querySelectorAll('#inputs select').forEach((s, i) => (s.value = classes[i]));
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
      const chosen = files.slice(0, dual ? 4 : 2).filter(Boolean);
      const layout = dual
        ? [
            [0, 2],
            [files[1] ? 1 : 0, files[3] ? 3 : 2],
          ]
        : [[0], [1]];
      payload = {
        files: chosen,
        filters: [...document.querySelectorAll('#inputs select')].map((select) => select.value),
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
  if (!sample && files.slice(0, dual ? 4 : 2).reduce((sum, file) => sum + (file?.size || 0), 0) > 320 * MiB)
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
let result, maps, viewer, matches, page, filter, selected, revision, isolated, section;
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
  result.candidates = data.rows;
  result.issues = new Map();
  $('#importNote').textContent = '';
  $('#limit').value = data.sample ? '0.1' : $('#tolerance').value;

  $('#source').textContent = data.sample
    ? 'Example / Filtered scope'
    : data.layout[0].length === 2
      ? 'Discipline A × B'
      : 'Single model';
  if (data.scope && !data.sample) $('#source').textContent = data.scope.flat().join(' × ');
  const scope = $('#models div');
  scope.replaceChildren();
  $('#models').open = data.partial;
  $('#partial').hidden = !data.partial;
  const excluded = data.models.reduce((n, m) => n + m.excluded.length, 0);
  $('#partial').textContent = data.partial
    ? 'Partial comparison · Damaged IFC · ' + excluded.toLocaleString() + ' excluded. See Models and scope.'
    : '';
  for (const m of data.models) {
    if (m.damaged || m.excluded.length) {
      scope.append(
        node(
          'p',
          m.name +
            ' · ' +
            m.excluded.length.toLocaleString() +
            ' excluded · ' +
            (m.damaged ? 'damaged STEP data' : 'unverified counterparts') +
            '. See All JSON for IDs.',
        ),
      );
    }
  }
  for (const [idx, indices] of data.layout.entries()) {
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
    const button = node('button', labels[status]);
    button.append(node('b', 0, status));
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
  isolated = section = false;
  filter = 'all';
  reclassify();
}
function reclassify() {
  const field = $('#limit');
  if (!field.validity.valid) return;
  result.toleranceMm = field.valueAsNumber;
  if (!result.sample) $('#tolerance').value = field.value;
  result.rows = classify(result.candidates, result.toleranceMm);
  const counts = { all: result.rows.length, new: 0, persistent: 0, resolved: 0 };
  let uncertain = 0;
  for (const row of result.rows) {
    counts[row.status]++;
    if (row.depths.some((d) => d?.mm === null)) uncertain++;
  }
  for (const button of $('.filters').children)
    button.querySelector('b').textContent = counts[button.dataset.status];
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
    'Baseline ' + (counts.persistent + counts.resolved) + ' → Current ' + (counts.persistent + counts.new);
  $('#ignored').textContent =
    result.candidates.length - counts.all + ' ignored' + (uncertain ? ' · ' + uncertain + ' to verify' : '');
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
const issueOf = (row) => result.issues.get(row.ids.join('/'));
function apply(retain) {
  page = 0;
  const term = $('#search').value.trim().toLowerCase();
  matches = result.rows.filter(
    (row) =>
      (filter === 'all' || row.status === filter) &&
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
  $('#bcf').textContent = 'BCF · ' + matches.length + ' ↓';
  $('#bcf').disabled = !matches.length || matches.length > maxTopics;
  $('#exportNote').textContent =
    matches.length > maxTopics ? 'Filter to ' + maxTopics + ' pairs or fewer for BCF.' : '';
  const index = retain ? matches.indexOf(retain) : -1;
  if (index >= 0) page = Math.floor(index / pageSize);
  showPage(index >= 0 ? retain : undefined);
}
function showPage(retain) {
  const list = $('#list');
  list.replaceChildren();
  const start = page * pageSize;
  const entries = matches.slice(start, start + pageSize);
  if (!entries.length)
    list.append(
      node(
        'p',
        result.rows.length
          ? 'No matching pairs.'
          : result.candidates.length
            ? 'All pairs are within tolerance.'
            : 'No clashes detected. Verify model alignment and scope.',
      ),
    );
  for (const row of entries) {
    const button = node('button', null, 'row');
    const issue = issueOf(row);
    button.append(
      node(
        'small',
        labels[row.status] +
          ' · ' +
          formatDepth(row.depths[preferred(row)]) +
          (issue ? ' · ' + issue.status : ''),
        row.status,
      ),
    );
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
  select(retain ?? entries[0]);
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
  $('#editIssue').hidden = !selected;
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
  const container = $('#pair');
  container.replaceChildren();
  pair.forEach((item, i) => {
    const card = node('div', null, 'names');
    card.append(
      node('small', (i ? 'B · ' : 'A · ') + (item?.type || 'Missing')),
      node('strong', item?.name || 'No match in this revision'),
      node('code', selected.ids[i]),
    );
    card.title = item?.name || '';
    container.append(card);
  });
  $('#advice').textContent =
    selected?.status === 'resolved'
      ? 'Check class changes, deletions and changed IDs before treating this pair as fixed.'
      : '';
  viewer?.show(items, pair, isolated, reframe, section);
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
  viewer = maps = result = selected = matches = null;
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
    return { ...row, issue: issueOf(row), baseline: records(0), current: records(1) };
  });
  const report = {
    format: 'coordproof-browser-v1',
    engine: 'web-ifc 0.0.81 / mesh overlap',
    toleranceMm: result.toleranceMm,
    partial: result.partial,
    geometryBytes: result.bytes,
    ignored: result.candidates
      .filter((row) => row.depths.every((d) => !d || (d.mm !== null && d.mm <= result.toleranceMm)))
      .map((row) => ({ ...row, issue: issueOf(row) })),
    scope,
    models: models.map(
      ({ name, project, unrepresented, emptyParts, damaged, excluded, recovered, triangles, items }) => ({
        recovered,
        triangles,
        elements: items.length,
        damaged,
        excluded,
        name,
        project,
        unrepresented,
        emptyParts,
      }),
    ),
    baseline: layout[0],
    current: layout[1],
    changes,
  };
  download('coordproof-browser.json', JSON.stringify(report, null, 2), 'application/json');
};
function download(name, data, type) {
  const link = node('a');
  link.href = URL.createObjectURL(new Blob([data], { type }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}
$('#bcf').onclick = async () => {
  const rows = matches;
  $('#bcf').disabled = true;
  try {
    const topics = rows.map((row) => ({
      items: namePair(row),
      revision: preferred(row),
      label: labels[row.status],
      issue: issueOf(row),
      depths: row.depths,
    }));
    const bytes = await archive(result, topics);
    if (rows === matches) download('coordproof.bcf', bytes, 'application/zip');
  } catch (error) {
    if (rows === matches) $('#exportNote').textContent = error.message;
  } finally {
    if (rows === matches) $('#bcf').disabled = false;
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

if (new URLSearchParams(location.search).has('sample')) start(true);
