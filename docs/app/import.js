import { unzipSync } from './vendor/archive.js';
import { maxTopics } from './bcf.js';

const guid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const MiB = 1024 * 1024;
function unpack(bytes) {
  const names = new Set();
  let size = 0;
  return unzipSync(bytes, {
    filter(entry) {
      const { name, originalSize } = entry;
      if (
        names.size >= 4000 ||
        name.length > 300 ||
        names.has(name) ||
        /(^|\/)\.\.?(\/|$)|^\/|[\\:\0]/.test(name)
      )
        throw Error('Unsafe or duplicate BCF entry.');
      names.add(name);
      if (name !== 'bcf.version' && !/^[^/]+\/(markup\.bcf|[^/]+\.bcfv)$/i.test(name)) return false;
      const length = Math.max(entry.size, originalSize);
      size += length;
      if (!Number.isSafeInteger(length) || length > MiB || size > 16 * MiB)
        throw Error('BCF XML exceeds the import limits.');
      return true;
    },
  });
}

function parse(bytes, tag) {
  if (!bytes) throw Error('Missing BCF ' + tag + '.');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  if (/<!DOCTYPE|<!ENTITY|\0/i.test(text)) throw Error('Unsupported XML in BCF.');
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror') || doc.documentElement.localName !== tag)
    throw Error('Invalid BCF ' + tag + '.');
  return doc.documentElement;
}
function id(node) {
  const value = node?.getAttribute('Guid');
  if (!guid.test(value)) throw Error('Invalid BCF identifier.');
  return value.toLowerCase();
}
function field(element, tag, max = 512) {
  const value = element.querySelector(':scope > ' + tag)?.textContent?.trim() ?? '';
  if (value.length > max) throw Error('Oversized BCF ' + tag + '.');
  return value;
}
function date(value) {
  if (!Number.isFinite(Date.parse(value))) throw Error('Invalid BCF date.');
  return new Date(value).toISOString();
}

function metadata(topic) {
  const comments = Array.from(topic.querySelectorAll(':scope > Comments > Comment'), (c) => ({
    guid: id(c),
    text: field(c, 'Comment', 16000),
    date: date(field(c, 'Date')),
    author: field(c, 'Author'),
  }));
  const issue = {
    guid: id(topic),
    title: field(topic, 'Title', 4096),
    status: topic.getAttribute('TopicStatus'),
    type: topic.getAttribute('TopicType'),
    created: date(field(topic, 'CreationDate')),
    author: field(topic, 'CreationAuthor'),
    assigned: field(topic, 'AssignedTo', 256),
    priority: field(topic, 'Priority'),
    description: field(topic, 'Description', 65536),
    comments,
    modified: field(topic, 'ModifiedDate') ? date(field(topic, 'ModifiedDate')) : undefined,
    modifier: field(topic, 'ModifiedAuthor'),
    labels: Array.from(topic.querySelectorAll(':scope > Labels > Label'), (el) =>
      el.textContent.trim(),
    ).filter(Boolean),
  };
  if (
    !issue.title ||
    !issue.author ||
    !issue.status?.trim() ||
    !issue.type?.trim() ||
    issue.status.length > 100 ||
    issue.type.length > 100 ||
    issue.labels.length > 100 ||
    issue.labels.some((l) => l.length > 256) ||
    comments.some((c) => !c.author) ||
    new Set(comments.map((c) => c.guid)).size !== comments.length
  )
    throw Error('Invalid BCF issue fields.');
  return issue;
}

export async function importIssues(file, result) {
  if (!file.size || file.size > 16 * MiB) throw Error('Choose a BCF 3.0 file up to 16 MiB.');
  const files = unpack(new Uint8Array(await file.arrayBuffer()));
  if (parse(files['bcf.version'], 'Version').getAttribute('VersionId') !== '3.0')
    throw Error('Use a BCF 3.0 archive.');
  const markups = Object.keys(files).filter((n) => n.endsWith('/markup.bcf'));
  if (!markups.length || markups.length > maxTopics)
    throw Error('Choose an archive of 1–' + maxTopics + ' issues.');
  const projects = result.layout[0]
    .map((i) => result.models[i].project)
    .sort()
    .join('/');
  const pairs = new Map();
  for (const { ids } of result.candidates) {
    const key = [...ids].sort().join('/');
    pairs.set(key, pairs.has(key) ? null : ids.join('/'));
  }
  const additions = new Map(),
    used = new Set(),
    duplicate = new Set();
  for (const path of markups) {
    const folder = path.split('/')[0];
    const markup = parse(files[path], 'Markup');
    const topic = markup.querySelector(':scope > Topic');
    const guid = id(topic);
    if (folder.toLowerCase() !== guid || used.has(guid)) throw Error('Inconsistent topic IDs.');
    used.add(guid);
    const headers = Array.from(markup.querySelectorAll('Header > Files > File[IfcProject]'), (f) =>
      f.getAttribute('IfcProject'),
    );
    if (headers.length && [...new Set(headers)].sort().join('/') !== projects) continue;
    const selections = new Set();
    const references = topic.querySelectorAll('Viewpoints > ViewPoint');
    if (references.length > 32) throw Error('Too many viewpoints for one topic.');
    const visited = new Set();
    for (const ref of references) {
      const name = field(ref, 'Viewpoint');
      if (!name) continue;
      if (visited.has(name)) throw Error('Duplicate viewpoint.');
      visited.add(name);
      if (!/^[^/\\]+\.bcfv$/i.test(name)) throw Error('Invalid viewpoint path.');
      const doc = parse(files[folder + '/' + name], 'VisualizationInfo');
      if (id(doc) !== id(ref)) throw Error('Mismatched BCF viewpoint.');
      const components = Array.from(doc.querySelectorAll('Components > Selection > Component'), (n) =>
        n.getAttribute('IfcGuid'),
      );
      if (components.length) selections.add(components.length === 2 ? components.sort().join('/') : '');
    }
    if (selections.size !== 1) continue;
    const key = pairs.get([...selections][0]);
    if (!key) continue;
    if (additions.has(key)) duplicate.add(key);
    additions.set(key, metadata(topic));
  }
  // Commit only after the entire input has parsed. Never replace in-tab edits.
  let attached = 0;
  const existing = new Set([...result.issues.values()].map((issue) => issue.guid));
  for (const [key, issue] of additions) {
    if (duplicate.has(key) || existing.has(issue.guid) || result.issues.has(key)) continue;
    result.issues.set(key, issue);
    attached++;
  }
  return { attached, skipped: markups.length - attached };
}
