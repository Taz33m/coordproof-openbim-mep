import { Vector3, Matrix4 } from './vendor/geometry.js';

// Read the small subset of IFC relationships needed for fabric review. Keep
// occurrence properties distinct from inherited type defaults.
export const hostType = (type) =>
  /^Ifc(Wall(StandardCase|ElementedCase)?|CurtainWall|Slab(StandardCase|ElementedCase)?|Roof|Covering)$/.test(
    type,
  );
const structure = /^Ifc(Beam|Column|Member|Pile|Footing|Plate|BuildingElementPart)(StandardCase)?$/;
const insulation = /insulat|dämm|isolant|isolatie|isolierung|mineral wool|rockwool|\b(EPS|XPS|PIR)\b/i;
// IfcSIPrefix, shared by project length units and conversion factors.
const prefixes = {
  EXA: 1e18,
  PETA: 1e15,
  TERA: 1e12,
  GIGA: 1e9,
  MEGA: 1e6,
  KILO: 1e3,
  HECTO: 1e2,
  DECA: 1e1,
  DECI: 1e-1,
  CENTI: 1e-2,
  MILLI: 1e-3,
  MICRO: 1e-6,
  NANO: 1e-9,
  PICO: 1e-12,
  FEMTO: 1e-15,
  ATTO: 1e-18,
};

export function assemblyIndex(api, model, project, ids, all) {
  let work = 0;
  function line(ref) {
    if (++work > 1500000) throw Error('Too many envelope references. Export a smaller area.');
    return ref?.value ? api.GetLine(model, ref.value) : null;
  }
  const ofType = (name, inherited) => ids(model, api.GetTypeCodeFromName(name), inherited);
  const services = new Set(ofType('IFCDISTRIBUTIONELEMENT', true));
  function member(index, type) {
    if (services.has(index)) return { role: 'service' };
    if (structure.test(type)) return { role: 'structure' };
  }

  const units = (line(project.UnitsInContext)?.Units ?? []).map(line);
  function metres(unit, depth = 0) {
    if (unit?.Name?.value === 'METRE') return unit.Prefix ? prefixes[unit.Prefix.value] : 1;
    const factor = line(unit?.ConversionFactor);
    if (depth < 2 && factor)
      return factor.ValueComponent.value * metres(line(factor.UnitComponent), depth + 1);
    return NaN;
  }
  const scale = metres(units.find((u) => u?.UnitType?.value === 'LENGTHUNIT'));
  function isSI(unit) {
    if (unit?.UnitType?.value !== 'THERMALTRANSMITTANCEUNIT') return false;
    const factors = (unit.Elements ?? []).map((ref) => {
      const element = line(ref),
        base = line(element?.Unit);
      return (base?.Prefix?.value || '') + base?.Name?.value + element?.Exponent?.value;
    });
    return factors.sort().join('/') === 'KELVIN-1/KILOGRAM1/SECOND-3';
  }
  const si = isSI(units.find((u) => u?.UnitType?.value === 'THERMALTRANSMITTANCEUNIT'));
  const types = new Map(),
    props = new Map(),
    materials = new Map(),
    voids = new Map();
  const filled = new Set();
  function relate(name, callback) {
    for (const index of ofType(name)) {
      const rel = api.GetLine(model, index);
      for (const obj of rel?.RelatedObjects ?? []) {
        if (++work > 1500000) throw Error('Too many envelope assignments.');
        callback(obj.value, rel);
      }
    }
  }
  const parents = new Map(),
    children = new Map();
  relate('IFCRELDEFINESBYTYPE', (id, rel) => types.set(id, rel.RelatingType));
  relate('IFCRELASSOCIATESMATERIAL', (id, rel) => {
    const prev = materials.get(id);
    materials.set(
      id,
      materials.has(id) && prev?.value !== rel.RelatingMaterial?.value ? null : rel.RelatingMaterial,
    );
  });
  // Large services-only files can contain many unrelated property sets.
  if (!all.some((id) => hostType(api.GetNameFromTypeCode(api.GetLineType(model, id))))) return describe;
  relate('IFCRELAGGREGATES', (id, rel) => {
    const parent = rel.RelatingObject?.value;
    if (!parent) return;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(id);
    parents.set(id, parents.has(id) ? null : parent);
  });
  relate('IFCRELDEFINESBYPROPERTIES', (id, rel) => {
    if (!props.has(id)) props.set(id, []);
    props.get(id).push(rel.RelatingPropertyDefinition);
  });
  for (const index of ofType('IFCRELVOIDSELEMENT')) {
    const rel = api.GetLine(model, index);
    voids.set(rel.RelatedOpeningElement?.value, rel.RelatingBuildingElement?.value);
  }
  for (const index of ofType('IFCRELFILLSELEMENT'))
    filled.add(api.GetLine(model, index).RelatingOpeningElement?.value);

  function properties(refs, stair = false) {
    const result = {};
    for (const ref of refs ?? []) {
      const set = line(ref);
      if (
        stair
          ? set?.Name?.value !== 'Pset_StairCommon'
          : !/^Pset_(Wall|Slab|Roof|Covering|CurtainWall)Common$/i.test(set?.Name?.value)
      )
        continue;
      for (const prop of set.HasProperties ?? []) {
        const p = line(prop),
          key = p?.Name?.value,
          v = p?.NominalValue?.value;
        if (key !== 'IsExternal' && key !== 'ThermalTransmittance') continue;
        const valid =
          key === 'IsExternal'
            ? typeof v === 'boolean'
            : Number.isFinite(v) && v > 0 && (p.Unit ? isSI(line(p.Unit)) : si);
        result[key] = valid && (!(key in result) || result[key] === v) ? v : null;
      }
    }
    return result;
  }
  function layers(ref) {
    const material = line(ref);
    const stack = line(material?.ForLayerSet) ?? material;
    if (!stack) return [];
    const refs = stack.MaterialLayers ?? stack.MaterialConstituents ?? stack.Materials ?? [ref];
    if (refs.length > 128) throw Error('Too many materials on an envelope element.');
    return refs.map((entry) => {
      const layer = line(entry),
        mat = line(layer?.Material) ?? layer;
      const name = String(mat?.Name?.value ?? '').slice(0, 180);
      const mm = layer?.LayerThickness?.value * scale * 1000;
      return {
        name,
        mm: Number.isFinite(mm) && mm > 0 ? +mm.toFixed(3) : null,
        insulation: insulation.test(name) || insulation.test(mat?.Category?.value ?? ''),
      };
    });
  }
  // Compose local frames from the occurrence outwards. A layer usage
  // locates its first face relative to the product, in project length units.
  function layerFrame(ref, usage) {
    const axis = usage?.LayerSetDirection?.value;
    const sense = usage?.DirectionSense?.value;
    const offset = usage?.OffsetFromReferenceLine?.value * scale;
    if (
      !ref ||
      !['AXIS2', 'AXIS3'].includes(axis) ||
      !['POSITIVE', 'NEGATIVE'].includes(sense) ||
      !Number.isFinite(offset)
    )
      return;
    const direction = axis === 'AXIS2' ? new Vector3(0, 1, 0) : new Vector3(0, 0, 1);
    const start = direction.clone().multiplyScalar(offset);
    if (sense === 'NEGATIVE') direction.negate();
    const values = (xs) => xs?.map((x) => x?.value);
    const vector = (xs) => (xs?.length === 3 && xs.every(Number.isFinite) ? new Vector3(...xs) : null);
    for (let depth = 0; ref; depth++) {
      if (depth === 32) return;
      const placement = line(ref);
      const frame = line(placement?.RelativePlacement);
      const origin = vector(values(line(frame?.Location)?.Coordinates));
      if (!origin) return;
      const z = frame.Axis ? vector(line(frame.Axis)?.DirectionRatios) : new Vector3(0, 0, 1);
      const x = frame.RefDirection ? vector(line(frame.RefDirection)?.DirectionRatios) : new Vector3(1, 0, 0);
      if (!z?.length() || !x?.length()) return;
      z.normalize();
      const y = new Vector3().crossVectors(z, x.normalize());
      if (y.length() < 1e-8) return;
      y.normalize();
      x.crossVectors(y, z);
      const basis = new Matrix4().makeBasis(x, y, z);
      start.applyMatrix4(basis).addScaledVector(origin, scale);
      direction.transformDirection(basis);
      ref = placement.PlacementRelTo;
    }
    // web-ifc returns Y-up coordinates. Keep start in absolute metres here.
    const world = ({ x, y, z }) => [x, z, -y];
    return { start: world(start), direction: world(direction) };
  }
  function inherited(id, definition, stair = false) {
    return { ...properties(definition?.HasPropertySets, stair), ...properties(props.get(id), stair) };
  }
  const classOf = (id) => api.GetNameFromTypeCode(api.GetLineType(model, id));
  function describe(index, type, obj) {
    if (voids.has(index) && type.startsWith('IfcOpening'))
      return { voidHost: voids.get(index), filled: filled.has(index) };
    const typeRef = types.get(index);
    const assignment = materials.get(materials.has(index) ? index : typeRef?.value);
    if (!hostType(type)) {
      const result = member(index, type);
      if (result && assignment) {
        const names = layers(assignment)
          .map((l) => l.name)
          .filter(Boolean);
        if (names.length) result.materials = names;
      }
      return result;
    }
    const definition = line(typeRef);
    const values = inherited(index, definition);
    const stack = layers(assignment);
    const predefined = obj.PredefinedType?.value ?? definition?.PredefinedType?.value;
    const parent = parents.get(index);
    // Only the explicitly internal stair's own landing belongs outside
    // the envelope. A missing or conflicting parent leaves exposure unknown.
    let stair;
    if (
      type.startsWith('IfcSlab') &&
      predefined === 'LANDING' &&
      !('IsExternal' in values) &&
      parent &&
      classOf(parent) === 'IfcStair' &&
      inherited(parent, line(types.get(parent)), true).IsExternal === false
    ) {
      stair = line({ value: parent })?.GlobalId?.value;
      if (stair) values.IsExternal = false;
    }
    const insulated = predefined === 'INSULATION' || stack.some((l) => l.insulation);
    if (type === 'IfcCovering' && !insulated) return;
    const layerOrigin = insulated && stack.length > 1 && layerFrame(obj.ObjectPlacement, line(assignment));
    const parts = !obj.Representation && children.get(index);
    const components = parts?.length && parts.every((child) => parents.get(child) === index) ? parts : null;
    return {
      ...(stair && { stair }),
      ...(layerOrigin && { layerOrigin }),
      ...(insulated &&
        (predefined === 'INSULATION' ||
          (assignment?.value && classOf(assignment.value) === 'IfcMaterial')) && { insulationBody: true }),
      ...(components && { components }),
      assembly: {
        external: values.IsExternal ?? null,
        u: values.ThermalTransmittance ?? null,
        layers: stack,
        insulated,
      },
    };
  }
  return describe;
}

// Only promote complete, uniquely owned children in their native world
// coordinates. No bounding-box substitutes and no duplicate roof/slab mesh.
export function assemble(groups, items, meshed, unrepresented) {
  const consumed = new Set(),
    assembled = [];
  for (const group of groups) {
    const { components, ...host } = group;
    const parts = components.map((i) => meshed.get(i));
    if (parts.some((item) => !item || item.incomplete || item.missingOpening)) {
      unrepresented.push(host.id);
      continue;
    }
    const ids = parts.map((p) => p.id);
    if (parts.some((p) => p.assembly || p.role === 'service' || p.voidHost)) {
      // Keep an independently represented roof slab's stable review ID.
      if (
        host.type !== 'IfcRoof' ||
        parts.length !== 1 ||
        !parts[0].type.startsWith('IfcSlab') ||
        host.assembly.external == null ||
        host.assembly.external !== parts[0].assembly.external ||
        host.missingOpening ||
        host.hasOpening
      ) {
        unrepresented.push(host.id);
        continue;
      }
      assembled.push({ id: host.id, children: ids, via: 'slab' });
      continue;
    }
    for (const part of parts) {
      consumed.add(part);
      host.box.union(part.box);
      for (const mesh of part.parts) host.parts.push(mesh);
    }
    host.assembly.components = ids;
    items.push(host);
    assembled.push({ id: host.id, children: ids, via: 'parts' });
  }
  return { assembled, items: items.filter((item) => !consumed.has(item) && !item.infill) };
}
