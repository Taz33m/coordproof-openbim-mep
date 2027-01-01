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
  if (!all.some((id) => hostType(api.GetNameFromTypeCode(api.GetLineType(model, id))))) return member;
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
  relate('IFCRELAGGREGATES', (id, rel) => {
    const parent = rel.RelatingObject?.value;
    if (!parent) return;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(id);
    parents.set(id, parents.has(id) ? null : parent);
  });
  relate('IFCRELDEFINESBYTYPE', (id, rel) => types.set(id, rel.RelatingType));
  relate('IFCRELDEFINESBYPROPERTIES', (id, rel) => {
    if (!props.has(id)) props.set(id, []);
    props.get(id).push(rel.RelatingPropertyDefinition);
  });
  relate('IFCRELASSOCIATESMATERIAL', (id, rel) => materials.set(id, rel.RelatingMaterial));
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
  function inherited(id, definition, stair = false) {
    return { ...properties(definition?.HasPropertySets, stair), ...properties(props.get(id), stair) };
  }
  const classOf = (id) => api.GetNameFromTypeCode(api.GetLineType(model, id));
  function describe(index, type, obj) {
    if (voids.has(index) && type.startsWith('IfcOpening'))
      return { voidHost: voids.get(index), filled: filled.has(index) };
    if (!hostType(type)) return member(index, type);
    const typeRef = types.get(index);
    const definition = line(typeRef);
    const values = inherited(index, definition);
    const stack = layers(materials.get(index) ?? materials.get(typeRef?.value));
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
    const parts = !obj.Representation && children.get(index);
    const components = parts?.length && parts.every((child) => parents.get(child) === index) ? parts : null;
    return {
      ...(stair && { stair }),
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
