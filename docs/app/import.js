import { unzipSync } from './vendor/archive.js';
import { maxTopics, maxBytes, maxXmlBytes, maxEntries, resources, collectResources } from './bcf.js';

const guid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
export function unpack(bytes, { include, entries = maxEntries } = {}) {
  const names = new Set();
  let size = 0;
  return unzipSync(bytes, {
    filter(entry) {
      const { name, originalSize } = entry;
      if (
        names.size >= entries ||
        name.length > 300 ||
        !name ||
        name.includes('//') ||
        names.has(name.toLowerCase()) ||
        /(^|\/)\.\.?(\/|$)|^\/|[\\:\0]/.test(name)
      )
        throw Error('Unsafe or duplicate BCF entry.');
      names.add(name.toLowerCase());
      if (name.endsWith('/') || Object.hasOwn(Object.prototype, name)) return false;
      if (include && !include(name)) return false;
      // The file itself has already passed the compressed size check.
      const length = entry.compression === 0 ? entry.size : originalSize;
      size += length;
      if (!Number.isSafeInteger(length) || size > maxBytes)
        throw Error('BCF contents exceed the 16 MiB import limit.');
      return true;
    },
  });
}

export function parse(bytes, tag) {
  if (!bytes) throw Error('Missing BCF ' + tag + '.');
  if (bytes.length > maxXmlBytes) throw Error('BCF XML exceeds 1 MiB.');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  if (/<!DOCTYPE|<!ENTITY|\0/i.test(text)) throw Error('Unsupported XML in BCF.');
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror') || doc.documentElement.localName !== tag)
    throw Error('Invalid BCF ' + tag + '.');
  return doc.documentElement;
}
export function id(node) {
  const value = node?.getAttribute('Guid');
  if (!guid.test(value)) throw Error('Invalid BCF identifier.');
  return value.toLowerCase();
}
export function field(element, tag, max = 512) {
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
    viewpoint: c.querySelector(':scope > Viewpoint') ? id(c.querySelector(':scope > Viewpoint')) : undefined,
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

function fileName(name) {
  if (!name || name.length > 255 || /[\\/:\x00-\x1f]|[. ]$/.test(name) || /^markup\.bcf$/i.test(name))
    throw Error('Unsafe BCF attachment name.');
  return name;
}

function documentIndex(files) {
  const index = new Map();
  if (!files['documents.xml']) return index;
  const root = parse(files['documents.xml'], 'DocumentInfo');
  for (const doc of root.querySelectorAll(':scope > Documents > Document')) {
    const key = id(doc);
    if (index.has(key)) throw Error('Duplicate BCF document.');
    // Filename is display metadata. Only the document GUID locates its bytes.
    const filename = field(doc, 'Filename');
    if (!filename) throw Error('Missing BCF document filename.');
    index.set(key, {
      filename,
      description: field(doc, 'Description', 16000),
    });
  }
  for (const [path, bytes] of Object.entries(files)) {
    const [folder, key] = path.split('/');
    if (folder.toLowerCase() === 'documents' && index.has(key?.toLowerCase()) && path === folder + '/' + key)
      Object.assign(index.get(key.toLowerCase()), { bytes, path: folder + '/' + key.toLowerCase() });
  }
  return index;
}

// Preserve the original visualization XML including cameras, clipping and
// annotations. Only carry local files referenced by a linked topic. URLs are
// metadata and are never fetched, rendered or followed.
function attachments(topic, folder, files, index, views, local) {
  const payload = new Map(),
    documents = new Map();
  const prefix = folder.toLowerCase() + '/';
  function retain(path, bytes) {
    if (!(bytes instanceof Uint8Array)) throw Error('Missing BCF attachment.');
    payload.set(path, bytes);
  }
  const links = Array.from(
    topic.querySelectorAll(':scope > DocumentReferences > DocumentReference'),
    (ref) => {
      const document = field(ref, 'DocumentGuid').toLowerCase(),
        url = field(ref, 'Url', 8192);
      if (Boolean(document) === Boolean(url)) throw Error('Invalid BCF document reference.');
      if (document) {
        const doc = index.get(document);
        retain(doc?.path, doc?.bytes);
        documents.set(document, doc);
      }
      return { guid: id(ref), document, url, description: field(ref, 'Description', 16000) };
    },
  );
  const node = topic.querySelector(':scope > BimSnippet');
  let snippet;
  if (node) {
    const name = field(node, 'Reference', 8192),
      schema = field(node, 'ReferenceSchema', 8192);
    const type = node.getAttribute('SnippetType'),
      external = ['true', '1'].includes(node.getAttribute('IsExternal'));
    if (!type || !name || !schema) throw Error('Incomplete BCF snippet.');
    snippet = { name, schema, type, external };
    if (!external) {
      if (/^\.\.[\\/]/.test(name)) {
        const root = fileName(name.slice(3));
        if (/^(bcf\.version|project\.bcfp|documents\.xml|extensions\.xml|documents)$/i.test(root))
          throw Error('Reserved BCF attachment name.');
        retain(root, files[root]);
      } else local.add(name);
    }
  }
  for (const name of local) retain(prefix + fileName(name), files[folder + '/' + name]);
  return { files: payload, documents, views, snippet, links };
}

export async function importIssues(file, result) {
  if (!file.size || file.size > maxBytes) throw Error('Choose a BCF 3.0 file up to 16 MiB.');
  const files = unpack(new Uint8Array(await file.arrayBuffer()));
  if (parse(files['bcf.version'], 'Version').getAttribute('VersionId') !== '3.0')
    throw Error('Use a BCF 3.0 archive.');
  const markups = Object.keys(files).filter((n) => n.endsWith('/markup.bcf'));
  if (!markups.length || markups.length > maxTopics)
    throw Error('Choose an archive of 1–' + maxTopics + ' issues.');
  const index = documentIndex(files);
  const projects = [...new Set(result.layout[0].map((i) => result.models[i].project))].sort().join('/');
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
    const references = topic.querySelectorAll(':scope > Viewpoints > ViewPoint');
    if (references.length > 32) throw Error('Too many viewpoints for one topic.');
    const visited = new Set(),
      viewIds = new Set(),
      views = [],
      local = new Set();
    for (const ref of references) {
      const name = field(ref, 'Viewpoint');
      const snapshot = field(ref, 'Snapshot'),
        order = field(ref, 'Index'),
        viewId = id(ref);
      if (viewIds.has(viewId)) throw Error('Duplicate BCF viewpoint ID.');
      viewIds.add(viewId);
      views.push({ guid: viewId, name, snapshot, index: order });
      if (snapshot) local.add(snapshot);
      if (!name) continue;
      local.add(name);
      if (visited.has(name)) throw Error('Duplicate viewpoint.');
      visited.add(name);
      if (!/^[^/\\]+\.bcfv$/i.test(name)) throw Error('Invalid viewpoint path.');
      const doc = parse(files[folder + '/' + name], 'VisualizationInfo');
      if (id(doc) !== id(ref)) throw Error('Mismatched BCF viewpoint.');
      for (const bitmap of doc.querySelectorAll(':scope > Bitmaps > Bitmap'))
        local.add(field(bitmap, 'Reference'));
      const components = Array.from(
        doc.querySelectorAll(':scope > Components > Selection > Component'),
        (n) => n.getAttribute('IfcGuid'),
      );
      if (components.length) selections.add(components.length === 2 ? components.sort().join('/') : '');
    }
    if (selections.size !== 1) continue;
    const key = pairs.get([...selections][0]);
    if (!key) continue;
    if (additions.has(key)) duplicate.add(key);
    const issue = metadata(topic);
    if (issue.comments.some((c) => c.viewpoint && !viewIds.has(c.viewpoint)))
      throw Error('Missing BCF comment viewpoint.');
    issue[resources] = attachments(topic, folder, files, index, views, local);
    additions.set(key, issue);
  }
  // Commit only after the entire input has parsed. Never replace in-tab edits.
  const pending = new Map();
  const existing = new Set([...result.issues.values()].map((issue) => issue.guid));
  for (const [key, issue] of additions) {
    if (duplicate.has(key) || existing.has(issue.guid) || result.issues.has(key)) continue;
    pending.set(key, issue);
  }
  collectResources([...result.issues.values(), ...pending.values()]);
  for (const [key, issue] of pending) result.issues.set(key, issue);
  return { attached: pending.size, skipped: markups.length - pending.size };
}
