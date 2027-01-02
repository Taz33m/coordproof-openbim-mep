import { IfcAPI, LogLevel, IFCELEMENT, IFCPROJECT, REF, IFCCONNECTEDFACESET } from './vendor/ifc.js';
import { Box3 } from './vendor/geometry.js';
import { changes, detect, revisionBudget, validate } from './engine.js';

import { axisPolylines, circleSegments, definition, isSolidType, place } from './placement.js';
import { elbow, usesDegrees } from './elbow.js';
import { complete, referenceScan } from './step.js';

import { assemblyIndex, assemble } from './assembly.js';
import { prepareEnvelope, contacts, envelopeRows, fabric } from './envelope.js';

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
      source === IFCCONNECTEDFACESET || api.GetNameFromTypeCode(source) === 'IfcTriangulatedFaceSet'
        ? 'sheet'
        : isSolidType(api.GetNameFromTypeCode(source))
          ? 'solid'
          : null;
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
  const scan = integrity && referenceScan();
  let start = 0,
    scanned = 0,
    bytes = new Uint8Array();
  function source(offset, size) {
    const end = Math.min(file.size, offset + size);
    if (offset >= end) return new Uint8Array();
    if (offset < start || end > start + bytes.length) {
      start = offset;
      const chunk = file.slice(start, Math.max(end, start + windowBytes));
      bytes = new Uint8Array(reader.readAsArrayBuffer(chunk));
      if (integrity && bytes.includes(0)) integrity.damaged = true;
      // The parser reads front to back once. Scan each byte on that pass.
      if (scan && start <= scanned && start + bytes.length > scanned) {
        scan.push(bytes.subarray(scanned - start));
        scanned = start + bytes.length;
      }
    }
    return bytes.subarray(offset - start, end - start);
  }
  source.references = () => {
    while (scanned < file.size) source(scanned, windowBytes);
    return { sparse: scan.sparse(), dangling: scan.dangling(), repeated: scan.repeated() };
  };
  return source;
}

function openModel(file, integrity) {
  const source = fileSource(file, integrity);
  if (!new TextDecoder().decode(source(0, 128)).trimStart().startsWith('ISO-10303-21;'))
    throw Error('Expected an IFC STEP file. Unzip compressed models first.');
  const tail = Math.min(file.size, 256);
  if (!complete(new TextDecoder().decode(source(file.size - tail, tail)).replace(/\0+$/, '')))
    throw Error('The file ends early. Copy or export it again.');
  const model = api.OpenModelFromCallback(source, {
    COORDINATE_TO_ORIGIN: false,
    CIRCLE_SEGMENTS: circleSegments,
    ALLOW_INCOMPATIBLE_SCHEMA_ALIASES: false,
    TAPE_SIZE: windowBytes,
    MEMORY_LIMIT: 512 * 1024 * 1024,
  });
  if (model < 0) throw Error('Cannot open this IFC. Use an uncompressed IFC STEP export.');
  if (integrity) Object.assign(integrity, source.references());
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

// The mesher assumes metres and radians when a unit record is lost. A
// millimetre model then grows a thousandfold and every old clash looks
// resolved. A lost record cannot say which unit it held, so refuse the file.
function checkUnits(model, project, missing) {
  const reference = project.UnitsInContext?.value;
  const units = reference && !missing(reference) ? (api.GetLine(model, reference).Units ?? []) : [];
  if (!units.some((unit) => unit?.value && api.GetLine(model, unit.value)?.UnitType?.value === 'LENGTHUNIT'))
    throw Error('The unit definitions are missing. Export the model again.');
}

const lostShape = (line, missing) =>
  (line.Representation && missing(line.Representation.value)) ||
  (line.ObjectPlacement && missing(line.ObjectPlacement.value));

// A wall is meshed solid when the record that describes its opening is lost.
// A pipe through that opening would then look like a new clash.
function* lostOpenings(model, missing) {
  for (const index of lineIds(model, api.GetTypeCodeFromName('IFCRELVOIDSELEMENT'))) {
    const relation = api.GetLine(model, index);
    const host = relation?.RelatingBuildingElement?.value,
      opening = relation?.RelatedOpeningElement?.value;
    if (!host || !opening) continue;
    const line = api.GetRawLineData(model, opening)?.arguments ? api.GetLine(model, opening) : null;
    const lost = line ? lostShape(line, missing) : opening;
    if (lost) yield [host, lost];
  }
}

function read(file, limits, filter, baseline, envelope) {
  const integrity = { damaged: false, excluded: [] };
  const opened = { damaged: false };
  const model = openModel(file, opened);
  integrity.damaged = opened.damaged;
  try {
    if (opened.sparse) throw Error('The record numbers are too far apart to check. Export the model again.');
    // Parsers disagree about which of the two records counts.
    if (opened.repeated)
      throw Error('Record #' + opened.repeated + ' is defined twice. Export the model again.');
    const projects = lineIds(model, IFCPROJECT);
    if (projects.length !== 1) throw Error('Each file needs one IfcProject.');
    const projectLine = api.GetLine(model, projects[0]);
    const project = idOf(projectLine);
    const broken = integrityCheck(model);
    checkUnits(model, projectLine, broken);
    const missing = opened.damaged || opened.dangling ? broken : null;
    if (missing) status(file.name + ' · Checking damaged geometry references');
    const previous = new Map(baseline?.items.map((item) => [item.id, item]));
    const typeCode = filter ? api.GetTypeCodeFromName(filter.toUpperCase()) : IFCELEMENT;
    const all = lineIds(model, typeCode, true);
    const expected = new Map(),
      ids = new Set();
    const unrepresented = [];
    const describe = envelope && assemblyIndex(api, model, projectLine, lineIds, all);
    const groups = new Map(),
      componentIds = new Set(),
      meshed = new Map(),
      landings = [];
    const openings = [];
    const voids = [];
    for (const index of all) {
      const type = api.GetNameFromTypeCode(api.GetLineType(model, index));
      if (!envelope && (excluded.has(type) || type.startsWith('IfcOpening'))) continue;
      const line = api.GetLine(model, index);
      const meta = describe ? describe(index, type, line) : null;
      if (envelope && !meta) continue;
      const id = idOf(line);
      if (ids.has(id)) throw Error('Duplicate element GlobalId. Check the export.');
      ids.add(id);
      if (meta?.voidHost) openings.push([index, meta.voidHost]);
      if (meta?.stair) landings.push({ id, stair: meta.stair });
      if (meta?.components) {
        groups.set(index, { ...meta, type, id, name: value(line.Name) || type, parts: [], box: new Box3() });
        for (const child of meta.components) componentIds.add(child);
        continue;
      }
      if (!line.Representation) {
        unrepresented.push(id);
        continue;
      }
      if (missing) {
        const lost = lostShape(line, missing);
        if (lost) {
          integrity.excluded.push({ id, type, expressId: index, missing: lost });
          continue;
        }
      }
      expected.set(index, { ...meta, type, id, name: value(line.Name) || type, parts: [], box: new Box3() });
    }
    // Some facade panels are doors or windows, outside the standalone
    // service and structure scope. Only include them in a complete group.
    for (const index of componentIds) {
      if (expected.has(index)) continue;
      const type = api.GetNameFromTypeCode(api.GetLineType(model, index));
      if (!/^Ifc(Door|Window)(StandardCase)?$/.test(type)) continue;
      const line = api.GetLine(model, index);
      if (!line?.Representation || (missing && lostShape(line, missing))) continue;
      const id = idOf(line);
      if (ids.has(id)) throw Error('Duplicate element GlobalId. Check the export.');
      ids.add(id);
      expected.set(index, { type, id, infill: true, parts: [], box: new Box3() });
    }
    for (const [host, lost] of missing ? lostOpenings(model, missing) : []) {
      const item = expected.get(host) ?? groups.get(host);
      if (!item) continue;
      // Envelope review keeps the host visible. Its pairs stay unverified.
      if (envelope) item.missingOpening = true;
      else if (expected.delete(host))
        integrity.excluded.push({ id: item.id, type: item.type, expressId: host, missing: lost });
    }
    const openingHosts = new Map();
    for (const [index, host] of openings) {
      const panel = expected.get(host) ?? groups.get(host);
      if (!panel?.assembly || panel.assembly.external === false) {
        expected.delete(index);
        continue;
      }
      if (panel.components && panel.type === 'IfcRoof') panel.hasOpening = true;
      if (!expected.has(index)) panel.missingOpening = true;
      else {
        expected.get(index).host = panel.id;
        openingHosts.set(index, panel);
      }
    }
    // RelatingType is a stable IFC identity. Names and express IDs are not.
    const types = new Map();
    const relations = api.GetTypeCodeFromName('IFCRELDEFINESBYTYPE');
    let assignments = 0;
    for (const ref of lineIds(model, relations)) {
      const relation = api.GetLine(model, ref);
      const index = relation?.RelatingType?.value;
      if (!index) continue;
      if (!types.has(index)) types.set(index, value(api.GetLine(model, index)?.GlobalId));
      for (const obj of relation.RelatedObjects ?? []) {
        if (++assignments > 500000) throw Error('Too many IFC type assignments. Narrow the export.');
        const item = expected.get(obj?.value);
        if (item) {
          const type = types.get(index);
          item.typeId = item.typeId === undefined && /^[0-3][0-9a-zA-Z_$]{21}$/.test(type) ? type : null;
        }
      }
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
        let axes;
        for (let i = 0; i < mesh.geometries.size(); i++) {
          const placed = mesh.geometries.get(i);
          if (placed.geomType !== 0) continue;
          const part = partFrom(model, placed, limits, old?.parts[item.parts.length], cache, item.type);
          if (!part) {
            axes ??= axisPolylines(api, model, mesh.expressID);
            if (!axes.has(placed.geometryExpressID)) {
              emptyParts++;
              item.incomplete = true;
            }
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
          if (item.voidHost) {
            voids.push(item);
            if (item.incomplete) openingHosts.get(mesh.expressID).missingOpening = true;
          } else {
            items.push(item);
            if (componentIds.has(mesh.expressID)) meshed.set(mesh.expressID, item);
          }
          expected.delete(mesh.expressID);
        }
      });
    }
    for (const id of expected.keys()) {
      const panel = openingHosts.get(id);
      if (panel) panel.missingOpening = true;
    }
    if (expected.size && !items.length)
      throw Error(
        expected.size +
          ' represented elements could not be meshed, including ' +
          expected.values().next().value.type +
          '. Check body geometry or narrow the class.',
      );
    for (const [expressId, { id, type }] of expected)
      integrity.excluded.push({ id, type, expressId, reason: 'No triangle geometry' });
    if (!items.length && integrity.damaged)
      throw Error('No verifiable geometry remains. Re-export the damaged IFC.');
    if (!items.length && !filter)
      throw Error('No physical elements with triangle geometry in this scope. Check the IFC class.');
    const review = envelope ? assemble(groups.values(), items, meshed, unrepresented) : { items };
    return {
      project,
      ...review,
      ...(envelope && { landings }),
      voids: voids.filter((v) => !expected.has(v.voidHost)),
      unrepresented,
      emptyParts,
      recovered,
      triangles,
      ...integrity,
    };
  } finally {
    api.CloseModel(model);
  }
}

const sampleTypes = [['IfcUnitaryEquipment', 'IfcElementAssembly'], ['IfcElectricDistributionBoard']];
async function compare({ files, layout, sample, filters = [], rules, envelope = false }) {
  const models = [],
    limits = { parts: 0, bytes: 0 };
  for (const [index, file] of files.entries()) {
    status('Reading ' + file.name);
    const side = layout.find((row) => row.includes(index)).indexOf(index);
    try {
      models.push({
        ...read(file, limits, filters[side], models[layout[0][side]], envelope),
        name: file.name,
      });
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
    validate(
      models[idx],
      models[next],
      filters[side] ? () => shareElement(files[idx], files[next]) : undefined,
    );
  });
  const width = layout[0].length;
  for (const indices of layout) {
    if (!envelope && new Set(indices.map((i) => models[i].project)).size !== width)
      throw Error(
        'Use distinct project IDs for each discipline. For revisions of the same project, choose One model.',
      );
  }
  // Pair and BCF keys must remain unambiguous across the federation.
  if (width > 2 || envelope) {
    const owners = new Map();
    for (const indices of layout)
      indices.forEach((index, side) => {
        for (const { id } of models[index].items) {
          if (owners.has(id) && owners.get(id) !== side)
            throw Error('Duplicate element GlobalId across disciplines. Check the federation.');
          owners.set(id, side);
        }
      });
  }
  const snapshot = envelope && layout[0].every((index, side) => index === layout[1][side]);
  const checks = rules ?? [{ sides: width === 1 ? [0, 0] : [0, 1] }];
  const matrix = envelope
    ? checks.flatMap((rule) => {
        const [a, b] = rule.sides;
        return a === b ? [rule] : [rule, { ...rule, sides: [b, a] }];
      })
    : checks;
  if (envelope) {
    prepareEnvelope(models, limits.origin.toArray());
    if (!models.some((m) => m.hosts.length))
      throw Error('No exterior or unclassified walls, slabs, roofs or insulation with geometry.');
  }
  const sets = layout.map((indices) =>
    indices.map((idx, side) =>
      models[idx].items.filter((item) => !sample || sampleTypes[side].includes(item.type)),
    ),
  );
  const lookups = sets.map((sides) => sides.map((items) => new Map(items.map((i) => [i.id, i]))));
  const missing = models.map(
    (model) => new Set([...model.unrepresented, ...model.excluded.map((i) => i.id)]),
  );
  const unchanged = new Set();
  for (const [side, items] of sets[0].entries())
    for (const item of items)
      if (lookups[1][side].get(item.id)?.parts === item.parts) unchanged.add(item.parts);
  function run(rev, previous) {
    const budget = revisionBudget();
    return matrix.map(({ sides: [a, b] }, index) =>
      envelope
        ? contacts(models[layout[rev][a]], models[layout[rev][b]], limits.origin.toArray(), budget)
        : detect(
            sets[rev][a],
            a === b ? null : sets[rev][b],
            previous && !sample ? { unchanged, before: previous[index] } : null,
            budget,
          ),
    );
  }
  status('Checking baseline geometry');
  const before = run(0);
  status('Checking current geometry');
  const after = snapshot ? before : run(1, before);
  const rows = [];
  matrix.forEach(({ sides, limit }, index) => {
    const delta = envelope
      ? envelopeRows(before[index], after[index], sides, lookups)
      : changes(before[index], after[index]);
    for (const row of delta) {
      if (width > 2 || envelope) row.sides = sides;
      if (limit != null) row.limit = limit;
      // A newly added element in a readable baseline is a new pair. Losing
      // an ID or a body can never prove that an existing clash was fixed.
      for (const [i, id] of row.ids.entries()) {
        const side = sides[i];
        for (const rev of [0, 1]) {
          const model = layout[rev][side];
          const item = lookups[rev][side].get(id);
          if (item?.incomplete || (!item && (missing[model].has(id) || models[model].damaged)))
            row.reason = (rev ? 'Current' : 'Baseline') + ' geometry is incomplete';
          else if (!item && rev === 1) row.reason = 'Current ID missing or outside the selected class';
        }
      }
      rows.push(row);
    }
  });
  const schedule = envelope ? fabric(models, layout, snapshot) : null;
  const joints =
    envelope &&
    layout[1].flatMap((idx, side) => {
      const collect = (i) => new Map(models[i].gaps.map((g) => [g.ids.join('/'), g]));
      const current = collect(idx),
        baseline = snapshot ? new Map() : collect(layout[0][side]);
      return Array.from(new Set([...current.keys(), ...baseline.keys()]), (key) => ({
        side,
        ids: key.split('/'),
        baseline: baseline.get(key),
        current: current.get(key),
      }));
    });
  const uncertain = envelope && models.some((m) => m.hosts.some((h) => h.assembly.external == null));
  for (const model of models) {
    if (envelope) model.unrepresentedIds = model.unrepresented;
    model.unrepresented = model.unrepresented.length;
    delete model.gaps;
    delete model.panels;
    delete model.hosts;
    delete model.members;
    delete model.voids;
  }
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
        matrix,
        ...(envelope && { schedule, snapshot, joints }),
        partial:
          uncertain || models.some((m) => m.damaged || m.excluded.length || m.emptyParts || m.unrepresented),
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
