import { strToU8, zipSync } from './vendor/archive.js';

export const maxTopics = 500;
const author = 'coordproof@openbim.invalid';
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

export async function archive({ models, layout, scope, origin }, topics) {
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
  add(
    'extensions.xml',
    `<Extensions>
    <TopicTypes><TopicType>Clash</TopicType></TopicTypes>
    <TopicStatuses><TopicStatus>Open</TopicStatus><TopicStatus>Review</TopicStatus></TopicStatuses>
    <TopicLabels><TopicLabel>New</TopicLabel><TopicLabel>Resolved</TopicLabel><TopicLabel>Persistent</TopicLabel></TopicLabels>
    <Users><User>${author}</User></Users></Extensions>`,
  );
  for (const { items, label, revision } of topics) {
    const topic = await uuid([project, ...items.map((item) => item.id)]);
    const view = await uuid([topic, revision]);
    const header = layout[revision]
      .map(
        (i) =>
          `<File IfcProject="${xml(models[i].project)}" IsExternal="true"><Filename>${xml(models[i].name)}</Filename></File>`,
      )
      .join('');
    const description = [
      label + ' · ' + (revision ? 'Current' : 'Baseline') + ' · mesh overlap',
      ...items.map((item) => item.type + ' · ' + item.name + ' · ' + item.id),
      scope ? scope.map((types) => types.join(' + ')).join(' × ') : 'All supported elements',
      revision
        ? 'Confirm the overlap in the source models.'
        : 'Check class changes, deletions and changed IDs before closing this issue.',
    ].join('\n');
    const title = label + ' · ' + items.map((item) => item.name).join(' × ');
    add(
      topic + '/markup.bcf',
      `<Markup><Header><Files>${header}</Files></Header>
      <Topic Guid="${topic}" TopicType="Clash" TopicStatus="${revision ? 'Open' : 'Review'}">
      <Title>${xml(title)}</Title><Labels><Label>${xml(label)}</Label></Labels>
      <CreationDate>${created}</CreationDate><CreationAuthor>${author}</CreationAuthor>
      <Description>${xml(description)}</Description><Viewpoints><ViewPoint Guid="${view}">
      <Viewpoint>viewpoint.bcfv</Viewpoint></ViewPoint></Viewpoints></Topic></Markup>`,
    );
    add(topic + '/viewpoint.bcfv', viewpoint(view, items, origin));
  }
  return zipSync(files, { level: 1 });
}
