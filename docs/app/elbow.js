// Revit exports some round elbows as a circle swept round a trimmed
// inner arc. web-ifc returns an empty mesh but supplies the composed
// placement, including the swept solid's Position and the model scale.
// Restrict this fallback to the offset, degree-parameterized convention.
export function usesDegrees(api, model, project) {
  const read = (ref) => ref && api.GetLine(model, ref.value);
  const units = read(project.UnitsInContext)?.Units ?? [];
  for (const ref of units) {
    const unit = read(ref);
    if (unit?.UnitType?.value !== 'PLANEANGLEUNIT') continue;
    const factor = read(unit.ConversionFactor);
    const base = read(factor?.UnitComponent);
    return (
      base?.Name?.value === 'RADIAN' &&
      !base.Prefix &&
      Math.abs(factor.ValueComponent?.value - Math.PI / 180) < 1e-12
    );
  }
  return false;
}

export function elbow(api, model, id) {
  const get = (ref, name) =>
    ref && api.GetNameFromTypeCode(api.GetLineType(model, ref.value)) === name
      ? api.GetLine(model, ref.value)
      : null;
  const xy = (axis) =>
    get(get(axis, 'IfcAxis2Placement2D')?.Location, 'IfcCartesianPoint')?.Coordinates.map((c) => c.value);
  const solid = get({ value: id }, 'IfcSurfaceCurveSweptAreaSolid');
  const profile = get(solid?.SweptArea, 'IfcCircleProfileDef');
  const trim = get(solid?.Directrix, 'IfcTrimmedCurve');
  const curve = get(trim?.BasisCurve, 'IfcCircle');
  const surface = get(solid?.ReferenceSurface, 'IfcSurfaceOfLinearExtrusion');
  const path = get(surface?.SweptCurve, 'IfcArbitraryOpenProfileDef');
  const normal = get(surface?.ExtrudedDirection, 'IfcDirection')?.DirectionRatios;
  const frame = get(surface?.Position, 'IfcAxis2Placement3D');
  // The reference surface supplies the profile orientation. Translating
  // its origin along the extrusion normal leaves that orientation unchanged.
  // The solid's own directrix and composed placement locate the two ports.
  const origin = get(frame?.Location, 'IfcCartesianPoint')?.Coordinates;
  if (
    profile?.ProfileType?.value !== 'AREA' ||
    origin?.length !== 3 ||
    origin[0].value !== 0 ||
    origin[1].value !== 0 ||
    !Number.isFinite(origin[2].value) ||
    frame.Axis ||
    frame.RefDirection ||
    !curve ||
    path?.Curve?.value !== trim.expressID ||
    normal?.length !== 3 ||
    normal[0].value !== 0 ||
    normal[1].value !== 0 ||
    normal[2].value !== -1
  )
    return null;
  const offset = xy(profile.Position),
    center = xy(curve.Position);
  const ref = get(get(curve.Position, 'IfcAxis2Placement2D')?.RefDirection, 'IfcDirection')?.DirectionRatios;
  const r = profile.Radius.value,
    inner = curve.Radius.value,
    angle = solid.EndParam?.value;
  const near = (a, b) => Math.abs(a - b) < 1e-7;
  if (
    !(r > 0 && inner > 0 && angle > 0 && angle <= 180) ||
    offset?.length !== 2 ||
    center?.length !== 2 ||
    ref?.length !== 2 ||
    !near(offset[0], 0) ||
    !near(offset[1], r) ||
    !near(center[0], -inner) ||
    !near(center[1], 0) ||
    solid.StartParam?.value !== 0 ||
    trim.MasterRepresentation?.value !== 'PARAMETER' ||
    !trim.SenseAgreement?.value ||
    trim.Trim1?.length !== 1 ||
    trim.Trim2?.length !== 1 ||
    trim.Trim1[0].name !== 'IFCPARAMETERVALUE' ||
    trim.Trim2[0].name !== 'IFCPARAMETERVALUE' ||
    !near(trim.Trim1[0].value + angle, 360) ||
    trim.Trim2[0].value !== 0 ||
    !near(Math.atan2(ref[1].value, ref[0].value), (angle * Math.PI) / 180)
  )
    return null;
  return roundBend(inner, r, (angle * Math.PI) / 180);
}

// The profile centre is one section radius outside the inner arc. Closed
// rings share their seam vertices and the end caps use the same boundary.
export function roundBend(inner, r, angle) {
  const sides = 24,
    steps = Math.max(1, Math.ceil(angle / (Math.PI / 30) - 1e-9));
  const vertices = [],
    indices = [];
  const vertex = (x, y, z) => vertices.push(x, y, z, 0, 0, 0);
  for (let j = 0; j <= steps; j++) {
    const t = (angle * j) / steps,
      c = Math.cos(t),
      s = Math.sin(t);
    for (let i = 0; i < sides; i++) {
      const u = (2 * Math.PI * i) / sides,
        rho = inner + r + r * Math.cos(u);
      vertex(rho * c - inner, rho * s, r * Math.sin(u));
      if (j) {
        const a = (j - 1) * sides + i,
          b = (j - 1) * sides + ((i + 1) % sides);
        indices.push(a, a + sides, b, b, a + sides, b + sides);
      }
    }
  }
  const end = steps * sides,
    cap = end + sides;
  vertex(r, 0, 0);
  vertex((inner + r) * Math.cos(angle) - inner, (inner + r) * Math.sin(angle), 0);
  for (let i = 0; i < sides; i++) {
    const next = (i + 1) % sides;
    indices.push(cap, i, next, cap + 1, end + next, end + i);
  }
  return { vertices: new Float32Array(vertices), indices: new Uint16Array(indices) };
}
