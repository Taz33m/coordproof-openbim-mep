import { IfcAPI, LogLevel, IFCELEMENT, IFCPROJECT, REF, IFCCONNECTEDFACESET } from './vendor/ifc.js';
import { Box3 } from './vendor/geometry.js';
import { changes, detect, validate } from './engine.js';

import { definition, place } from './placement.js';
import { elbow, usesDegrees } from './elbow.js';

const api = new IfcAPI();
const windowBytes = 4 * 1024 * 1024;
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

function equal(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// Preserve the IFC representation kind even when a tessellation has seam
// edges that prevent a watertight solid test. Never infer a solid from a box.
const solids = new Set(['IfcExtrudedAreaSolid', 'IfcFacetedBrep', 'IfcBooleanClippingResult']);
function partFrom(model, placed, limits, previous, cache, type) {
  const id = placed.geometryExpressID,
    g = api.GetGeometry(model, id);
  try {
    let raw = api.GetIndexArray(g.GetIndexData(), g.GetIndexDataSize());
    let vertices = api.GetVertexArray(g.GetVertexData(), g.GetVertexDataSize());
    const known = cache.meshes.get(id),
      recovered = !raw.length;
    if (recovered) {
      if (type !== 'IfcDuctFitting' && type !== 'IfcPipeFitting') return null;
      if (known?.recovered) return place(limits, known, placed.flatTransformation, previous);
      cache.degrees ??= usesDegrees(api, model, cache.projectLine);
      if (!cache.degrees) return null;
      const bend = elbow(api, model, id);
      if (!bend) return null;
      vertices = bend.vertices;
      raw = bend.indices;
    }
    const source = api.GetLineType(model, id);
    const kind =
      source === IFCCONNECTEDFACESET ? 'sheet' : solids.has(api.GetNameFromTypeCode(source)) ? 'solid' : null;
    const mesh = definition(limits, vertices, raw, kind, known, previous?.geometry, recovered);
    cache.meshes.set(id, mesh);
    return place(limits, mesh, placed.flatTransformation, previous);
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

// web-ifc seeks in the STEP file. Keep one read-ahead window in JS instead
// of allocating a second, file-sized buffer alongside the WASM heap.
function fileSource(file, integrity) {
  const reader = new FileReaderSync();
  let start = 0,
    bytes = new Uint8Array();
  return (offset, size) => {
    const end = Math.min(file.size, offset + size);
    if (offset >= end) return new Uint8Array();
    if (offset < start || end > start + bytes.length) {
      start = offset;
      const chunk = file.slice(start, Math.max(end, start + windowBytes));
      bytes = new Uint8Array(reader.readAsArrayBuffer(chunk));
      if (integrity && bytes.includes(0)) integrity.damaged = true;
    }
    return bytes.subarray(offset - start, end - start);
  };
}

function openModel(file, integrity) {
  const source = fileSource(file, integrity);
  if (!new TextDecoder().decode(source(0, 128)).trimStart().startsWith('ISO-10303-21;'))
    throw Error('Expected an IFC STEP file. Unzip compressed models first.');
  const model = api.OpenModelFromCallback(source, {
    COORDINATE_TO_ORIGIN: false,
    // web-ifc includes the closing point. Twelve equal sides retain all
    // four cardinal extrema of an axis-aligned circular profile.
    CIRCLE_SEGMENTS: 13,
    ALLOW_INCOMPATIBLE_SCHEMA_ALIASES: false,
    TAPE_SIZE: windowBytes,
    MEMORY_LIMIT: 512 * 1024 * 1024,
  });
  if (model < 0) throw Error('Cannot open this IFC. Use an uncompressed IFC STEP export.');
  return model;
}

// A filtered class may be entirely new, removed or replaced. Only in that
// case, scan element IDs outside the mesh scope, one file at a time.
function shareElement(before, after) {
  status('Checking element IDs across the full models');
  const seen = new Set();
  for (const [revision, file] of [before, after].entries()) {
    const model = openModel(file);
    try {
      for (const index of lineIds(model, IFCELEMENT, true)) {
        const type = api.GetNameFromTypeCode(api.GetLineType(model, index));
        if (excluded.has(type) || type.startsWith('IfcOpening')) continue;
        const line = api.GetLine(model, index);
        if (!line.Representation) continue;
        const id = idOf(line);
        if (!revision) seen.add(id);
        else if (seen.has(id)) return true;
      }
    } finally {
      api.CloseModel(model);
    }
  }
  return false;
}

// A NUL block in a STEP file can erase thousands of coordinate records.
// Walk only placement and geometry dependencies before invoking the mesher.
// Memoize both complete subgraphs and the first broken reference per branch.
function integrityCheck(model) {
  const checked = new Map();
  let visits = 0;
  function missing(id, depth = 0) {
    if (!Number.isSafeInteger(id) || id <= 0) throw Error('Invalid STEP reference.');
    if (depth > 128 || ++visits > 6000000 || checked.size >= 1500000)
      throw Error('Geometry validation limit reached. Re-export a smaller area.');
    if (checked.has(id)) return checked.get(id);
    checked.set(id, id); // a cycle cannot establish a valid solid
    const line = api.GetRawLineData(model, id);
    if (!line?.arguments) return id;
    function scan(args, level) {
      if (level > 16) throw Error('Invalid STEP nesting.');
      for (const arg of args) {
        const bad = Array.isArray(arg)
          ? scan(arg, level + 1)
          : arg?.type === REF
            ? missing(arg.value, depth + 1)
            : 0;
        if (bad) return bad;
      }
      return 0;
    }
    const bad = scan(line.arguments, 0);
    checked.set(id, bad);
    return bad;
  }
  return missing;
}

function read(file, limits, filter, baseline) {
  const integrity = { damaged: false, excluded: [] };
  const model = openModel(file, integrity);
  try {
    const projects = lineIds(model, IFCPROJECT);
    if (projects.length !== 1) throw Error('Each file needs one IfcProject.');
    const projectLine = api.GetLine(model, projects[0]);
    const project = idOf(projectLine);
    const missing = integrity.damaged ? integrityCheck(model) : null;
    if (missing) status(file.name + ' · Checking damaged geometry references');
    const previous = new Map(baseline?.items.map((item) => [item.id, item]));
    const typeCode = filter ? api.GetTypeCodeFromName(filter.toUpperCase()) : IFCELEMENT;
    const all = lineIds(model, typeCode, true);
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
      if (missing) {
        const broken =
          missing(line.Representation.value) || (line.ObjectPlacement && missing(line.ObjectPlacement.value));
        if (broken) {
          integrity.excluded.push({ id, type, expressId: index, missing: broken });
          continue;
        }
      }
      expected.set(index, { type, id, name: value(line.Name) || type, parts: [], box: new Box3() });
    }
    const items = [];
    const cache = { meshes: new Map(), projectLine };
    let emptyParts = 0,
      recovered = 0,
      triangles = 0;
    const selected = [...expected.keys()];
    for (let i = 0; i < selected.length; i += 500) {
      status(file.name + ' · Meshing ' + i.toLocaleString() + ' / ' + selected.length.toLocaleString());
      api.StreamMeshes(model, selected.slice(i, i + 500), (mesh) => {
        const item = expected.get(mesh.expressID);
        if (!item) return;
        const old = previous.get(item.id);
        for (let i = 0; i < mesh.geometries.size(); i++) {
          const placed = mesh.geometries.get(i);
          if (placed.geomType !== 0) continue;
          const part = partFrom(model, placed, limits, old?.parts[item.parts.length], cache, item.type);
          if (!part) {
            emptyParts++;
            continue;
          }
          triangles += part.geometry.indices.length / 3;
          if (++limits.parts > 125000 || triangles > 20000000)
            throw Error('Too many placed meshes or triangles. Choose a narrower scope.');
          item.parts.push(part);
          item.box.union(part.box);
        }
        if (item.parts.length) {
          if (old && equal(item.parts, old.parts)) item.parts = old.parts;
          if (item.parts.some((p) => p.geometry.recovered)) recovered++;
          items.push(item);
          expected.delete(mesh.expressID);
        }
      });
    }
    if (expected.size)
      throw Error(
        expected.size +
          ' represented elements could not be meshed, including ' +
          expected.values().next().value.type +
          '. Check body geometry or narrow the class.',
      );
    if (!items.length && integrity.damaged)
      throw Error('No verifiable geometry remains. Re-export the damaged IFC.');
    if (!items.length && !filter)
      throw Error('No physical elements with triangle geometry in this scope. Check the IFC class.');
    return { project, items, unrepresented, emptyParts, recovered, triangles, ...integrity };
  } finally {
    api.CloseModel(model);
  }
}

const sampleTypes = [['IfcUnitaryEquipment', 'IfcElementAssembly'], ['IfcElectricDistributionBoard']];
async function compare({ files, layout, sample, filters = [] }) {
  const models = [],
    limits = { parts: 0, bytes: 0 };
  for (const [index, file] of files.entries()) {
    status('Reading ' + file.name);
    const side = layout.find((row) => row.includes(index)).indexOf(index);
    try {
      models.push({ ...read(file, limits, filters[side], models[layout[0][side]]), name: file.name });
    } catch (error) {
      const message =
        (WebAssembly.Exception && error instanceof WebAssembly.Exception) || !(error instanceof Error)
          ? 'IFC engine could not mesh this scope. Check for missing geometry references or re-export a smaller zone.'
          : error.message;
      throw Error(file.name + ' — ' + message);
    }
  }
  layout[0].forEach((idx, side) => {
    const next = layout[1][side];
    if (!models[idx].items.length && !models[next].items.length)
      throw Error('No triangle geometry for ' + filters[side] + ' in either revision. Choose another class.');
    // An element absent from a damaged revision cannot establish a change.
    // Compare only counterparts that can actually be checked on that side.
    for (const [source, other] of [
      [idx, next],
      [next, idx],
    ]) {
      if (source === other || !models[source].damaged) continue;
      const known = new Set(models[source].items.map((item) => item.id));
      models[other].items = models[other].items.filter((item) => {
        if (known.has(item.id)) return true;
        models[other].excluded.push({ id: item.id, type: item.type, reason: 'unverified counterpart' });
        return false;
      });
    }
    if (!models[idx].items.length && !models[next].items.length)
      throw Error('No comparable geometry after excluding damaged elements.');
    validate(
      models[idx],
      models[next],
      filters[side] ? () => shareElement(files[idx], files[next]) : undefined,
    );
  });
  for (const indices of layout) {
    if (indices.length === 2 && models[indices[0]].project === models[indices[1]].project) {
      throw Error(
        'Use distinct project IDs for disciplines A and B. For revisions of the same project, choose One model.',
      );
    }
  }
  function check(indices, baseline) {
    const sets = indices.map((idx, side) =>
      models[idx].items.filter((item) => !sample || sampleTypes[side].includes(item.type)),
    );
    return detect(sets[0], sets[1], baseline);
  }
  status('Checking baseline geometry');
  const before = check(layout[0]);
  // The baseline acceleration cache leaves scope after detect. Current elements
  // with exactly the same placed parts can reuse both hits and misses.
  const unchanged = new Set();
  for (const [side, i] of layout[0].entries()) {
    const current = models[layout[1][side]];
    const parts = new Set(current.items.map((item) => item.parts));
    for (const item of models[i].items) {
      if (parts.has(item.parts)) unchanged.add(item.parts);
    }
  }
  status('Checking current geometry');
  const after = check(layout[1], sample ? null : { unchanged, before });
  const rows = changes(before, after);
  const buffers = new Set();
  for (const model of models)
    for (const item of model.items) {
      item.bounds = [...item.box.min.toArray(), ...item.box.max.toArray()];
      delete item.box;
      for (const part of item.parts) {
        delete part.box;
        buffers.add(part.geometry.positions.buffer).add(part.geometry.indices.buffer);
      }
    }
  const scope = sample
    ? sampleTypes
    : filters.some(Boolean)
      ? filters.map((type) => [type || 'All supported'])
      : null;
  postMessage(
    {
      result: {
        models,
        layout,
        rows,
        sample,
        scope,
        partial: models.some((m) => m.damaged),
        bytes: limits.bytes,
        origin: limits.origin.toArray(),
      },
    },
    [...buffers],
  );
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
