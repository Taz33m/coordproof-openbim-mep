import { strToU8, zipSync } from './vendor/archive.js';

export const maxTopics = 500;
// Binary review material belongs only in BCF, never in the JSON report.
export const resources = Symbol('BCF resources');
export const maxXmlBytes = 1024 * 1024;
export const maxBytes = 16 * maxXmlBytes;
export const maxEntries = 4000;
const element = (tag, value) => (value ? '<' + tag + '>' + xml(value) + '</' + tag + '>' : '');

export function collectResources(issues) {
  const documents = new Map(),
    files = new Map(),
    names = new Set(),
    snippetTypes = new Set();
  let size = 0;
  for (const issue of issues) {
    const data = issue?.[resources];
    if (!data) continue;
    if (data.snippet) snippetTypes.add(data.snippet.type);
    for (const [id, doc] of data.documents) {
      const prev = documents.get(id);
      if (prev && (prev.filename !== doc.filename || prev.description !== doc.description))
        throw Error('Conflicting BCF document metadata.');
      documents.set(id, doc);
    }
    for (const [name, bytes] of data.files) {
      const prev = files.get(name);
      if (prev === bytes) continue;
      if (prev) {
        if (prev.length !== bytes.length || !prev.every((value, i) => value === bytes[i]))
          throw Error('Conflicting BCF attachments.');
        continue;
      }
      if (names.has(name.toLowerCase())) throw Error('Conflicting BCF filenames.');
      names.add(name.toLowerCase());
      size += bytes.length;
      if (size > maxBytes || files.size >= maxEntries) throw Error('BCF files exceed the workspace limit.');
      files.set(name, bytes);
    }
  }
  return { files, documents, snippetTypes, size };
}

function references({ snippet, links }) {
  const bim = snippet
    ? `<BimSnippet SnippetType="${xml(snippet.type)}" IsExternal="${snippet.external}">${element('Reference', snippet.name)}${element('ReferenceSchema', snippet.schema)}</BimSnippet>`
    : '';
  const refs = links
    .map(
      (link) =>
        `<DocumentReference Guid="${link.guid}">${element('DocumentGuid', link.document)}${element('Url', link.url)}${element('Description', link.description)}</DocumentReference>`,
    )
    .join('');
  return bim + (refs ? '<DocumentReferences>' + refs + '</DocumentReferences>' : '');
}
function viewList(views) {
  return views
    .map(
      (v) =>
        `<ViewPoint Guid="${v.guid}">${element('Viewpoint', v.name)}${element('Snapshot', v.snapshot)}${element('Index', v.index)}</ViewPoint>`,
    )
    .join('');
}
export const author = 'coordproof@openbim.invalid';
const xml = (value) =>
  String(value)
    .replace(/[^\t\n\r\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '\uFFFD')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

async function uuid(key) {
  // UUIDv8. The same pair keeps its topic when it changes status.
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', strToU8(JSON.stringify(key))));
  bytes[6] = (bytes[6] & 15) | 128;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes.subarray(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

function vector(name, [x, y, z]) {
  return '<' + name + '><X>' + x + '</X><Y>' + y + '</Y><Z>' + z + '</Z></' + name + '>';
}

function viewpoint(guid, items, origin) {
  // Undo the single shared rebase and web-ifc's (X,Z,-Y) axis convention.
  const [a, b] = items.map((item) => item.bounds);
  const size = [],
    center = origin.map((offset, i) => {
      const min = Math.min(a[i], b[i]),
        max = Math.max(a[i + 3], b[i + 3]);
      size.push(max - min);
      return offset + (min + max) / 2;
    });
  const span = Math.max(0.1, Math.hypot(...size));
  const target = [center[0], -center[2], center[1]];
  const direction = [-1, 1, -1].map((x) => x / Math.sqrt(3));
  const camera = target.map((x, i) => x - direction[i] * span * 2);
  const components = items.map((item) => '<Component IfcGuid="' + xml(item.id) + '"/>');
  const colors = components.map(
    (c, i) => '<Color Color="' + (i ? 'FF8026' : '247AFB') + '"><Components>' + c + '</Components></Color>',
  );
  return `<VisualizationInfo Guid="${guid}">
    <Components><Selection>${components.join('')}</Selection>
    <Visibility DefaultVisibility="false"><Exceptions>${components.join('')}</Exceptions></Visibility>
    <Coloring>${colors.join('')}</Coloring></Components>
    <OrthogonalCamera>${vector('CameraViewPoint', camera)}${vector('CameraDirection', direction)}
    ${vector(
      'CameraUpVector',
      [-1, 1, 2].map((x) => x / Math.sqrt(6)),
    )}
    <ViewToWorldScale>${span * 1.2}</ViewToWorldScale><AspectRatio>1.6</AspectRatio>
    </OrthogonalCamera></VisualizationInfo>`;
}

export async function archive({ models, layout, scope, origin, toleranceMm, partial }, topics) {
  if (!topics.length || topics.length > maxTopics) throw Error('Filter to 1–' + maxTopics + ' pairs.');
  if (!crypto.subtle) throw Error('Open over HTTPS or localhost to create BCF topic IDs.');
  const project = await uuid(['coordproof', ...layout[0].map((i) => models[i].project)]);
  const created = new Date().toISOString();
  const retained = collectResources(topics.map((t) => t.issue));
  const files = Object.fromEntries(retained.files);
  let size = retained.size,
    entries = retained.files.size;
  const overLimit = 'BCF export exceeds archive limits. Filter to fewer issues.';
  if (retained.documents.size) {
    const docs = Array.from(
      retained.documents,
      ([id, doc]) =>
        `<Document Guid="${id}">${element('Filename', doc.filename)}${element('Description', doc.description)}</Document>`,
    );
    add('documents.xml', '<DocumentInfo><Documents>' + docs.join('') + '</Documents></DocumentInfo>');
  }
  function add(path, body) {
    const bytes = strToU8('<?xml version="1.0" encoding="UTF-8"?>\n' + body);
    if (bytes.length > maxXmlBytes)
      throw Error('BCF export exceeds 1 MiB of XML in ' + path + '. Filter to fewer issues.');
    size += bytes.length;
    if (size > maxBytes || ++entries > maxEntries) throw Error(overLimit);
    files[path] = bytes;
  }
  add('bcf.version', '<Version VersionId="3.0"/>');
  add(
    'project.bcfp',
    `<ProjectInfo><Project ProjectId="${project}"><Name>CoordProof</Name></Project></ProjectInfo>`,
  );
  const types = new Set(['Clash']),
    statuses = new Set(['Open', 'Review']),
    users = new Set([author]),
    priorities = new Set();
  const labels = new Set(['New', 'Resolved', 'Persistent']);
  const topicIds = new Set();
  function list(tag, entry, values) {
    return values.size
      ? '<' +
          tag +
          '>' +
          [...values].map((v) => '<' + entry + '>' + xml(v) + '</' + entry + '>').join('') +
          '</' +
          tag +
          '>'
      : '';
  }
  for (const { items, label, revision, issue = {}, depths, limit, decision, findings } of topics) {
    const topic =
      issue.guid ??
      (await uuid([project, ...(findings ? ['envelope'] : []), ...items.map((item) => item.id)]));
    if (topicIds.has(topic)) throw Error('Duplicate BCF topic ID. Review the imported issues.');
    topicIds.add(topic);
    const data = issue[resources];
    let views = data?.views;
    if (!views) {
      const guid = await uuid([topic, revision]);
      views = [{ guid, name: 'viewpoint.bcfv' }];
      add(topic + '/viewpoint.bcfv', viewpoint(guid, items, origin));
    }
    const type = issue.type || 'Clash',
      status = issue.status || (revision && label !== 'Unverified' ? 'Open' : 'Review');
    const tags = new Set([
      label,
      ...(issue.labels ?? []).filter(
        (t) =>
          ![
            'New',
            'Persistent',
            'Present',
            'Resolved',
            'Unverified',
            'CoordProof approved',
            'CoordProof reopened',
            'Partial comparison',
          ].includes(t),
      ),
    ]);
    if (decision) tags.add('CoordProof ' + decision);
    if (partial) tags.add('Partial comparison');
    types.add(type);
    statuses.add(status);
    tags.forEach((t) => labels.add(t));
    users.add(issue.author || author);
    if (issue.assigned) users.add(issue.assigned);
    if (issue.modifier) users.add(issue.modifier);
    if (issue.priority) priorities.add(issue.priority);
    const comments = (issue.comments ?? [])
      .map((c) => {
        users.add(c.author);
        return `<Comment Guid="${c.guid}"><Date>${c.date}</Date><Author>${xml(c.author)}</Author>${c.text ? '<Comment>' + xml(c.text) + '</Comment>' : ''}${c.viewpoint ? '<Viewpoint Guid="' + c.viewpoint + '"/>' : ''}</Comment>`;
      })
      .join('');
    const header = layout[revision]
      .map(
        (i) =>
          `<File IfcProject="${xml(models[i].project)}" IsExternal="true"><Filename>${xml(models[i].name)}</Filename></File>`,
      )
      .join('');
    const measure = (d) =>
      !d
        ? 'absent'
        : d.mm === null
          ? 'unmeasured'
          : (d.method === 'surface' ? 'surface approx. ' : d.method === 'section' ? 'approx. ' : '') +
            d.mm +
            ' mm';
    const previous =
      issue.author === author
        ? issue.description?.replace(
            /\nCoordProof depth \(baseline to current\) [^\n]* · Ignore ≤ [0-9.]+ mm(?=\n|$)/,
            '',
          )
        : issue.description;
    const generated =
      issue.author === author &&
      /^(New|Resolved|Persistent|Unverified|Present) · (Baseline|Current) · (mesh overlap\n|envelope review · )/.test(
        previous,
      );
    const summary =
      label +
      ' · ' +
      (revision ? 'Current' : 'Baseline') +
      (findings ? ' · envelope review · ' + findings.join(' · ') : ' · mesh overlap');
    // Only refresh our own summary line. External reviewers can append notes
    // to a generated description without changing the original author.
    const description =
      (generated ? previous.replace(/^[^\n]+/, summary) : previous) ??
      [
        summary,
        ...items.map((item) => item.type + ' · ' + item.name + ' · ' + item.id),
        scope ? scope.map((types) => types.join(' + ')).join(' × ') : 'All supported elements',
        findings
          ? 'Check openings, sealing and insulation continuity in the source models.'
          : revision
            ? 'Confirm the overlap in the source models.'
            : 'Check class changes, deletions and changed IDs before closing this issue.',
      ].join('\n');
    const comparison =
      depths && (generated || previous == null)
        ? 'CoordProof depth (baseline to current) ' +
          depths.map(measure).join(' → ') +
          ' · Ignore ≤ ' +
          (limit ?? toleranceMm) +
          ' mm'
        : '';
    const body = description + (comparison ? '\n' + comparison : '');
    const title =
      issue.title?.replace(
        /^(New|Resolved|Persistent|Unverified|Present) · /,
        generated ? label + ' · ' : '$&',
      ) || label + ' · ' + items.map((item) => item.name).join(' × ');
    add(
      topic + '/markup.bcf',
      `<Markup><Header><Files>${header}</Files></Header>
      <Topic Guid="${topic}" TopicType="${xml(type)}" TopicStatus="${xml(status)}">
      <Title>${xml(title)}</Title>${issue.priority ? '<Priority>' + xml(issue.priority) + '</Priority>' : ''}${list('Labels', 'Label', tags)}
      <CreationDate>${issue.created || created}</CreationDate><CreationAuthor>${xml(issue.author || author)}</CreationAuthor>
      ${issue.modified ? '<ModifiedDate>' + issue.modified + '</ModifiedDate><ModifiedAuthor>' + xml(issue.modifier || author) + '</ModifiedAuthor>' : ''}
      ${issue.assigned ? '<AssignedTo>' + xml(issue.assigned) + '</AssignedTo>' : ''}
      ${body ? '<Description>' + xml(body) + '</Description>' : ''}${data ? references(data) : ''}${comments ? '<Comments>' + comments + '</Comments>' : ''}<Viewpoints>${viewList(views)}</Viewpoints></Topic></Markup>`,
    );
  }
  add(
    'extensions.xml',
    '<Extensions>' +
      list('TopicTypes', 'TopicType', types) +
      list('TopicStatuses', 'TopicStatus', statuses) +
      list('Priorities', 'Priority', priorities) +
      list('TopicLabels', 'TopicLabel', labels) +
      list('Users', 'User', users) +
      list('SnippetTypes', 'SnippetType', retained.snippetTypes) +
      '</Extensions>',
  );
  const bytes = zipSync(files, { level: 1 });
  if (bytes.length > maxBytes) throw Error(overLimit);
  return bytes;
}
