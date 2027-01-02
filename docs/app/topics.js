// Compare issue records only. No IFC engine, viewpoints or attachment payloads.
import { unpack, parse, id, field } from './import.js';

const maxTopics = 2000;
export const limit = 128 * 1024 * 1024;
export const fields = [
  'status',
  'assigned',
  'priority',
  'due',
  'title',
  'type',
  'stage',
  'description',
  'labels',
  'comments',
];
export const kinds = ['New', 'Changed', 'Absent', 'Unchanged'];
const lower = (s) => s.toLowerCase();
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
function attribute(el, name) {
  const s = el.getAttribute(name)?.trim() || '';
  if (s.length > 512) throw Error('Oversized BCF ' + name + '.');
  return s;
}

function readTopic(bytes, version) {
  const v3 = version === '3.0',
    legacy = version === 'legacy';
  const markup = parse(bytes, 'Markup');
  const topics = markup.querySelectorAll(':scope > Topic');
  if (topics.length !== 1) throw Error('Expected a single topic per markup.');
  const t = topics[0],
    title = field(t, 'Title', 4096);
  if (!title && !legacy) throw Error('Missing topic title.');
  // Unversioned Schependomlaan exports store status on each comment.
  // Require that exact layout to avoid reading a damaged v3 as a v2.
  if (legacy) {
    const comments = markup.querySelectorAll(':scope > Comment');
    if (
      !comments.length ||
      t.hasAttribute('TopicStatus') ||
      t.querySelector(':scope > Comments') ||
      [...comments].some((c) => !field(c, 'Status') || id(c.querySelector(':scope > Topic')) !== id(t))
    )
      throw Error('Missing bcf.version or unsupported legacy topic.');
  }
  if (v3 ? markup.querySelector(':scope > Comment') : t.querySelector(':scope > Comments'))
    throw Error('Comment layout conflicts with the BCF version.');
  const labels = Array.from(t.querySelectorAll(v3 ? ':scope > Labels > Label' : ':scope > Labels'), (l) =>
    l.textContent.trim(),
  )
    .filter(Boolean)
    .sort();
  const comments = Array.from(
    (v3 ? t : markup).querySelectorAll(v3 ? ':scope > Comments > Comment' : ':scope > Comment'),
    (c) => ({
      guid: id(c),
      author: field(c, 'Author'),
      date: field(c, 'Date'),
      text: field(c, 'Comment', 65536),
      status: field(c, 'Status'),
      verbalStatus: field(c, 'VerbalStatus'),
    }),
  ).sort((a, b) => a.guid.localeCompare(b.guid));
  if (new Set(comments.map((c) => c.guid)).size !== comments.length) throw Error('Duplicate comment ID.');
  return {
    guid: id(t),
    title,
    status: attribute(t, 'TopicStatus'),
    type: attribute(t, 'TopicType'),
    assigned: field(t, 'AssignedTo'),
    priority: field(t, 'Priority'),
    due: field(t, 'DueDate'),
    stage: field(t, 'Stage'),
    description: field(t, 'Description', 65536),
    labels,
    comments,
  };
}

export async function readExport(file) {
  if (!file.size || file.size > limit) throw Error('Choose a non-empty BCF archive up to 128 MiB.');
  const listed = [];
  const files = unpack(new Uint8Array(await file.arrayBuffer()), {
    listed,
    entries: 20000,
    include: (name) => /(^|\/)(bcf\.version|project\.bcfp|markup\.bcf)$/i.test(name),
  });
  const paths = Object.keys(files);
  const versions = paths.filter((n) => /(^|\/)bcf\.version$/i.test(n));
  if (versions.length > 1) throw Error('Expected one bcf.version. Select a single BCF export.');
  const version = versions.length ? parse(files[versions[0]], 'Version').getAttribute('VersionId') : 'legacy';
  if (versions.length && !['2.0', '2.1', '3.0'].includes(version)) throw Error('Use BCF 2.0, 2.1 or 3.0.');
  // Some authoring tools wrap the entire archive in an extra folder.
  const markups = paths.filter((n) => /(^|\/)markup\.bcf$/i.test(n));
  if (!markups.length || markups.length > maxTopics) throw Error('Expected 1–2,000 topics per export.');
  // For legacy files infer one common prefix from <root>/<guid>/markup.bcf.
  // All other markups and the optional project record must agree with it.
  const prefix = markups[0].split('/').slice(0, -2);
  const root = versions[0]?.slice(0, -'bcf.version'.length) ?? (prefix.length ? prefix.join('/') + '/' : '');
  // A topic folder without its markup would otherwise look absent.
  const folders = new Set(markups.map((path) => lower(path.slice(0, -'markup.bcf'.length))));
  const orphan = listed.find((path) => {
    const [folder, ...inside] = path.slice(root.length).split('/');
    // An empty folder is listed as "<guid>/".
    if (!path.startsWith(root) || !inside.length || !uuid.test(folder)) return false;
    return !folders.has(lower(root + folder + '/'));
  });
  if (orphan) throw Error('A topic folder has no markup.bcf. Export the issues again. ' + orphan);
  const v3 = version === '3.0';
  const projectPaths = paths.filter((n) => /(^|\/)project\.bcfp$/i.test(n));
  let projectId = '';
  if (projectPaths.length) {
    if (projectPaths.length !== 1 || lower(projectPaths[0]) !== lower(root + 'project.bcfp'))
      throw Error('Inconsistent BCF project paths.');
    const project = parse(files[projectPaths[0]], v3 ? 'ProjectInfo' : 'ProjectExtension').querySelectorAll(
      ':scope > Project',
    );
    if (project.length > 1 || (v3 && !project.length)) throw Error('Expected a single BCF project.');
    if (project.length) projectId = attribute(project[0], 'ProjectId');
    if (uuid.test(projectId)) projectId = lower(projectId);
  }
  const topics = new Map();
  let folderMismatches = 0;
  for (const path of markups) {
    const parts = path.slice(root.length).split('/');
    if (!path.startsWith(root) || parts.length !== 2) throw Error('Inconsistent BCF topic paths.');
    const topic = readTopic(files[path], version);
    if (topic.guid === '00000000-0000-0000-0000-000000000000') throw Error('Empty BCF topic ID.');
    if (lower(parts[0]) !== topic.guid) folderMismatches++;
    if (topics.has(topic.guid)) throw Error('Duplicate topic ID in one export.');
    topics.set(topic.guid, topic);
    if (topics.size % 100 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return { source: { name: file.name, version, projectId, folderMismatches, count: topics.size }, topics };
}

// Keep the source status verbatim. Unknown workflows never imply reopening or closure.
function phase(status) {
  if (/^(closed|resolved)$/i.test(status)) return lower(status);
  if (/^(open|active|new|in progress|reopened)$/i.test(status)) return 'open';
}
function transition(a, b) {
  if (!a || !b) return '';
  const from = phase(a.status),
    to = phase(b.status);
  if (!from || !to) return '';
  if (to === 'closed' && from !== 'closed') return 'Marked closed';
  if (to === 'resolved' && from !== 'resolved') return 'Marked resolved';
  if (from !== 'open' && to === 'open') return 'Reopened';
  if (from === 'open' && to === 'open') return 'Still open';
  return '';
}

// Tools write one instant with Z, an offset or extra decimals. Compare whole
// seconds when both the time and zone are known. Keep any other text as is.
function instant(value) {
  const parts = /^(\d{4})-(\d\d)-(\d\d)T\d.*(?:Z|[+-]\d\d:?\d\d)$/i.exec(value);
  if (!parts) return value;
  // Date.parse rolls 30 February into March. Keep an impossible day as text.
  const [year, month, day] = parts.slice(1).map(Number);
  if (new Date(Date.UTC(year, month - 1, day)).getUTCDate() !== day) return value;
  const time = Date.parse(value);
  return Number.isFinite(time) ? Math.floor(time / 1000) : value;
}
function comparable(topic, key) {
  const value = topic[key];
  if (key === 'due') return instant(value);
  if (key === 'comments') return JSON.stringify(value.map((c) => ({ ...c, date: instant(c.date) })));
  return Array.isArray(value) ? JSON.stringify(value) : value;
}

export function compareTopics(baseline, current) {
  const a = baseline.source,
    b = current.source;
  if (a.projectId && b.projectId && a.projectId !== b.projectId)
    throw Error('BCF project IDs differ. Check the project and export settings.');
  const rows = [],
    counts = Object.fromEntries(kinds.map((k) => [k, 0]));
  let shared = 0;
  for (const guid of new Set([...baseline.topics.keys(), ...current.topics.keys()])) {
    const before = baseline.topics.get(guid) ?? null,
      after = current.topics.get(guid) ?? null;
    const changed = [];
    if (before && after) {
      shared++;
      for (const key of fields) if (comparable(before, key) !== comparable(after, key)) changed.push(key);
    }
    const kind = !before ? 'New' : !after ? 'Absent' : changed.length ? 'Changed' : 'Unchanged';
    counts[kind]++;
    rows.push({ guid, kind, transition: transition(before, after), changed, before, after });
  }
  if (!shared)
    throw Error('No shared topic IDs. Check the project, filters and whether IDs were regenerated.');
  const notes = ['Absent means missing from this export. Issue status alone cannot verify a geometry fix.'];
  if (a.version === 'legacy' || b.version === 'legacy')
    notes.push('Legacy markup. Comment statuses do not establish topic status.');
  if (a.folderMismatches || b.folderMismatches)
    notes.push('Topic folders differ from markup IDs. Matched by the IDs in markup.bcf.');
  if (!a.projectId || !b.projectId)
    notes.push('Project ID missing. Confirm both exports cover the same project.');
  if (shared < Math.max(a.count, b.count) / 2)
    notes.push('Low ID overlap. Check the export filters and whether topic IDs changed.');
  rows.sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind) || a.guid.localeCompare(b.guid));
  return { format: 'coordproof-bcf-v1', baseline: a, current: b, shared, counts, notes, rows };
}

export function csv(rows) {
  function cell(value) {
    let s = String(value ?? '');
    if (/^[\s\u0000-\u001f]*[=+@\-]/.test(s)) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  }
  const columns = ['title', 'status', 'assigned', 'priority', 'due', 'type', 'stage', 'labels', 'comments'];
  const sides = ['Baseline', 'Current'];
  const values = (t) =>
    columns.map((k) =>
      k === 'comments' ? t?.comments.length : k === 'labels' ? t?.labels.join(' | ') : t?.[k],
    );
  const header = [
    'Topic GUID',
    'Change',
    'Workflow',
    'Changed fields',
    ...sides.flatMap((side) => columns.map((k) => side + ' ' + k)),
  ];
  return (
    [
      header,
      ...rows.map((r) => [
        r.guid,
        r.kind === 'Absent' ? 'Absent from current export' : r.kind,
        r.transition,
        r.changed.join(', '),
        ...values(r.before),
        ...values(r.after),
      ]),
    ]
      .map((row) => row.map(cell).join(','))
      .join('\r\n') + '\r\n'
  );
}
