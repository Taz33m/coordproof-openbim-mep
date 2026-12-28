import { IfcAPI, LogLevel, IFCELEMENT, IFCPROJECT } from './vendor/ifc.js';
import { Box3, Matrix4, Vector3 } from './vendor/geometry.js';
import { changes, detect, validate } from './engine.js';

const api = new IfcAPI();
const excluded = new Set([
  'IfcOpeningElement',
  'IfcOpeningStandardCase',
  'IfcVoidingFeature',
  'IfcVirtualElement',
  'IfcProjectionElement',
  'IfcSurfaceFeature',
]);
const status = (message) => postMessage({ message });
const value = (field) => String(field?.value ?? '').slice(0, 512);
function idOf(line) {
  const id = value(line?.GlobalId);
  if (!/^[0-3][0-9a-zA-Z_$]{21}$/.test(id))
    throw Error('Missing or invalid IFC GlobalId. Re-export with stable IDs.');
  return id;
}

function partFrom(model, placed, limits) {
  const g = api.GetGeometry(model, placed.geometryExpressID);
  try {
    const vertices = api.GetVertexArray(g.GetVertexData(), g.GetVertexDataSize());
    const raw = api.GetIndexArray(g.GetIndexData(), g.GetIndexDataSize());
    const n = vertices.length / 6;
    if (!raw.length) return null;
    if (!n || !Number.isInteger(n) || raw.length % 3) throw Error('An element has incomplete geometry.');
    limits.bytes += n * 12 + raw.byteLength;
    if (limits.bytes > 96 * 1024 * 1024 || ++limits.parts > 50000)
      throw Error('Geometry budget exceeded. Split the models into smaller zones.');
    const transform = new Matrix4().fromArray(placed.flatTransformation);
    // Rebase once in double precision, before casting to GPU buffers. Moving
    // each file to a separate origin would invalidate the comparison.
    limits.origin ??= new Vector3().setFromMatrixPosition(transform);
    const v = new Vector3(),
      positions = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      v.fromArray(vertices, i * 6)
        .applyMatrix4(transform)
        .sub(limits.origin)
        .toArray(positions, i * 3);
    }
    const box = new Box3().setFromArray(positions);
    if (!positions.every(Number.isFinite) || raw.some((i) => i >= n))
      throw Error('Invalid triangle data in the IFC.');
    return { positions, indices: raw.slice(), box };
  } finally {
    g.delete();
  }
}

function lineIds(model, type, includeInherited = false) {
  const ids = api.GetLineIDsWithType(model, type, includeInherited);
  try {
    if (ids.size() > 30000) throw Error('Over 30,000 elements. Export a smaller area.');
    return Array.from(ids);
  } finally {
    ids.delete();
  }
}

function read(bytes, limits) {
  const model = api.OpenModel(bytes, {
    COORDINATE_TO_ORIGIN: false,
    ALLOW_INCOMPATIBLE_SCHEMA_ALIASES: false,
    MEMORY_LIMIT: 512 * 1024 * 1024,
  });
  if (model < 0) throw Error('Cannot open this IFC. Use an uncompressed IFC STEP export.');
  try {
    const projects = lineIds(model, IFCPROJECT);
    if (projects.length !== 1) throw Error('Each file needs one IfcProject.');
    const project = idOf(api.GetLine(model, projects[0]));
    const all = lineIds(model, IFCELEMENT, true);
    const expected = new Map(),
      ids = new Set();
    let unrepresented = 0;
    for (const index of all) {
      const type = api.GetNameFromTypeCode(api.GetLineType(model, index));
      if (excluded.has(type) || type.startsWith('IfcOpening')) continue;
      const line = api.GetLine(model, index),
        id = idOf(line);
      if (ids.has(id)) throw Error('Duplicate element GlobalId. Check the export.');
      ids.add(id);
      if (!line.Representation) {
        unrepresented++;
        continue;
      }
      expected.set(index, { type, id, name: value(line.Name) || type, parts: [], box: new Box3() });
    }
    const items = [];
    let emptyParts = 0;
    api.StreamMeshes(model, [...expected.keys()], (mesh) => {
      const item = expected.get(mesh.expressID);
      if (!item) return;
      for (let i = 0; i < mesh.geometries.size(); i++) {
        const placed = mesh.geometries.get(i);
        if (placed.geomType !== 0) continue;
        const part = partFrom(model, placed, limits);
        if (!part) {
          emptyParts++;
          continue;
        }
        item.parts.push(part);
        item.box.union(part.box);
      }
      if (item.parts.length) {
        items.push(item);
        expected.delete(mesh.expressID);
      }
    });
    if (expected.size)
      throw Error(expected.size + ' represented elements could not be meshed. Check the IFC body geometry.');
    if (!items.length) throw Error('No physical elements with triangle geometry were found.');
    return { project, items, unrepresented, emptyParts };
  } finally {
    api.CloseModel(model);
  }
}

const sampleTypes = [['IfcUnitaryEquipment', 'IfcElementAssembly'], ['IfcElectricDistributionBoard']];
async function compare({ files, layout, sample }) {
  const models = [],
    limits = { parts: 0, bytes: 0 };
  for (const file of files) {
    status('Reading ' + file.name);
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!new TextDecoder().decode(bytes.subarray(0, 128)).trimStart().startsWith('ISO-10303-21;'))
      throw Error('Expected an IFC STEP file. Unzip compressed models first.');
    try {
      models.push({ ...read(bytes, limits), name: file.name });
    } catch (error) {
      throw Error(file.name + ' — ' + (error instanceof Error ? error.message : 'Failed to read geometry.'));
    }
  }
  layout[0].forEach((idx, side) => validate(models[idx], models[layout[1][side]]));
  for (const indices of layout) {
    if (indices.length === 2 && models[indices[0]].project === models[indices[1]].project) {
      throw Error(
        'Use distinct project IDs for disciplines A and B. For revisions of the same project, choose One model.',
      );
    }
  }
  function check(indices) {
    const sets = indices.map((idx, side) =>
      models[idx].items.filter((item) => !sample || sampleTypes[side].includes(item.type)),
    );
    return detect(...sets);
  }
  status('Checking baseline geometry');
  const before = check(layout[0]);
  status('Checking current geometry');
  const after = check(layout[1]);
  const rows = changes(before, after);
  const buffers = [];
  for (const model of models)
    for (const item of model.items) {
      delete item.box;
      for (const part of item.parts) {
        delete part.tree;
        delete part.probes;
        delete part.box;
        buffers.push(part.positions.buffer, part.indices.buffer);
      }
    }
  postMessage({ result: { models, layout, rows, sample, scope: sample ? sampleTypes : null } }, buffers);
}

api
  .Init(() => new URL('vendor/web-ifc.wasm', import.meta.url).href, true)
  .then(() => {
    api.SetLogLevel(LogLevel.LOG_LEVEL_OFF);
    self.onmessage = ({ data }) =>
      compare(data).catch((error) => postMessage({ error: error.message || 'Could not process this IFC.' }));
    postMessage({ ready: true });
  })
  .catch(() => postMessage({ error: 'Could not load the local IFC engine. Reload the page and try again.' }));
