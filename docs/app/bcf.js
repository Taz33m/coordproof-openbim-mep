import { strToU8, zipSync } from './vendor/archive.js';

export const maxTopics = 500;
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

export async function archive({ models, layout, scope, origin, toleranceMm }, topics) {
  if (!topics.length || topics.length > maxTopics) throw Error('Filter to 1–' + maxTopics + ' pairs.');
  if (!crypto.subtle) throw Error('Open over HTTPS or localhost to create BCF topic IDs.');
  const project = await uuid(['coordproof', ...layout[0].map((i) => models[i].project)]);
  const created = new Date().toISOString();
  const files = {};
  function add(path, body) {
    files[path] = strToU8('<?xml version="1.0" encoding="UTF-8"?>\n' + body);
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
  for (const { items, label, revision, issue = {}, depths } of topics) {
    const topic = issue.guid ?? (await uuid([project, ...items.map((item) => item.id)]));
    if (topicIds.has(topic)) throw Error('Duplicate BCF topic ID. Review the imported issues.');
    topicIds.add(topic);
    const view = await uuid([topic, revision]);
    const type = issue.type || 'Clash',
      status = issue.status || (revision ? 'Open' : 'Review');
    const tags = new Set([
      label,
      ...(issue.labels ?? []).filter((t) => !['New', 'Persistent', 'Resolved'].includes(t)),
    ]);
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
        return `<Comment Guid="${c.guid}"><Date>${c.date}</Date><Author>${xml(c.author)}</Author>${c.text ? '<Comment>' + xml(c.text) + '</Comment>' : ''}</Comment>`;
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
          : (d.method === 'section' ? 'approx. ' : '') + d.mm + ' mm';
    const previous =
      issue.author === author
        ? issue.description?.replace(
            /\nCoordProof depth \(baseline to current\) [^\n]* · Ignore ≤ [0-9.]+ mm(?=\n|$)/,
            '',
          )
        : issue.description;
    const generated =
      issue.author === author &&
      /^(New|Resolved|Persistent) · (Baseline|Current) · mesh overlap\n/.test(previous);
    const summary = label + ' · ' + (revision ? 'Current' : 'Baseline') + ' · mesh overlap';
    // Only refresh our own summary line. External reviewers can append notes
    // to a generated description without changing the original author.
    const description =
      (generated ? previous.replace(/^[^\n]+/, summary) : previous) ??
      [
        summary,
        ...items.map((item) => item.type + ' · ' + item.name + ' · ' + item.id),
        scope ? scope.map((types) => types.join(' + ')).join(' × ') : 'All supported elements',
        revision
          ? 'Confirm the overlap in the source models.'
          : 'Check class changes, deletions and changed IDs before closing this issue.',
      ].join('\n');
    const comparison =
      depths && (generated || previous == null)
        ? 'CoordProof depth (baseline to current) ' +
          depths.map(measure).join(' → ') +
          ' · Ignore ≤ ' +
          toleranceMm +
          ' mm'
        : '';
    const body = description + (comparison ? '\n' + comparison : '');
    const title =
      issue.title?.replace(/^(New|Resolved|Persistent) · /, generated ? label + ' · ' : '$&') ||
      label + ' · ' + items.map((item) => item.name).join(' × ');
    add(
      topic + '/markup.bcf',
      `<Markup><Header><Files>${header}</Files></Header>
      <Topic Guid="${topic}" TopicType="${xml(type)}" TopicStatus="${xml(status)}">
      <Title>${xml(title)}</Title>${issue.priority ? '<Priority>' + xml(issue.priority) + '</Priority>' : ''}${list('Labels', 'Label', tags)}
      <CreationDate>${issue.created || created}</CreationDate><CreationAuthor>${xml(issue.author || author)}</CreationAuthor>
      ${issue.modified ? '<ModifiedDate>' + issue.modified + '</ModifiedDate><ModifiedAuthor>' + xml(issue.modifier || author) + '</ModifiedAuthor>' : ''}
      ${issue.assigned ? '<AssignedTo>' + xml(issue.assigned) + '</AssignedTo>' : ''}
      ${body ? '<Description>' + xml(body) + '</Description>' : ''}${comments ? '<Comments>' + comments + '</Comments>' : ''}<Viewpoints><ViewPoint Guid="${view}">
      <Viewpoint>viewpoint.bcfv</Viewpoint></ViewPoint></Viewpoints></Topic></Markup>`,
    );
    add(topic + '/viewpoint.bcfv', viewpoint(view, items, origin));
  }
  add(
    'extensions.xml',
    '<Extensions>' +
      list('TopicTypes', 'TopicType', types) +
      list('TopicStatuses', 'TopicStatus', statuses) +
      list('Priorities', 'Priority', priorities) +
      list('TopicLabels', 'TopicLabel', labels) +
      list('Users', 'User', users) +
      '</Extensions>',
  );
  return zipSync(files, { level: 1 });
}
