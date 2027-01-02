import { Box3, Matrix4, Vector3 } from './vendor/geometry.js';

// In web-ifc 0.0.81 a circle profile includes the closing point. Twelve
// distinct vertices retain the four cardinal points in local profile space.
export const circleSegments = 13;

// IFC2X3 through IFC4X3 solid models, CSG primitives and boolean results.
// Face sets, shell models, unbounded half spaces and arbitrary tessellations
// cannot establish a finite solid by type alone. They still get a mesh test.
const solids = new Set([
  'IfcAdvancedBrep',
  'IfcAdvancedBrepWithVoids',
  'IfcBlock',
  'IfcBooleanClippingResult',
  'IfcBooleanResult',
  'IfcCsgSolid',
  'IfcDirectrixCurveSweptAreaSolid',
  'IfcDirectrixDerivedReferenceSweptAreaSolid',
  'IfcExtrudedAreaSolid',
  'IfcExtrudedAreaSolidTapered',
  'IfcFacetedBrep',
  'IfcFacetedBrepWithVoids',
  'IfcFixedReferenceSweptAreaSolid',
  'IfcRectangularPyramid',
  'IfcRevolvedAreaSolid',
  'IfcRevolvedAreaSolidTapered',
  'IfcRightCircularCone',
  'IfcRightCircularCylinder',
  'IfcSectionedSolidHorizontal',
  'IfcSphere',
  'IfcSurfaceCurveSweptAreaSolid',
  'IfcSweptDiskSolid',
  'IfcSweptDiskSolidPolygonal',
]);
export function isSolidType(name) {
  return solids.has(name);
}

// A wall axis is a layout reference. web-ifc may return its polyline as
// a mesh with no triangles after cutting openings. Only exempt direct
// Axis items and retain the warning if a body also uses the same item.
export function axisPolylines(api, model, element) {
  const representation = api.GetLine(model, element)?.Representation;
  const shapes = representation && api.GetLine(model, representation.value);
  const axes = new Set(),
    other = new Set();
  for (const ref of shapes?.Representations ?? []) {
    const shape = ref && api.GetLine(model, ref.value);
    if (!shape?.Items) return new Set();
    const axis = shape.RepresentationIdentifier?.value === 'Axis';
    for (const item of shape.Items) {
      if (!item?.value) return new Set();
      const { value } = item;
      if (!axis) other.add(value);
      else if (
        ['IfcPolyline', 'IfcIndexedPolyCurve', 'IfcTrimmedCurve'].includes(
          api.GetNameFromTypeCode(api.GetLineType(model, value)),
        )
      )
        axes.add(value);
    }
  }
  for (const id of other) axes.delete(id);
  return axes;
}

// Keep one local mesh per distinct definition. Express IDs identify candidates
// within a file, but geometry can differ after opening subtraction or re-export.
function same(mesh, vertices, indices) {
  if (!mesh || mesh.indices.length !== indices.length || mesh.positions.length * 2 !== vertices.length)
    return false;
  for (let i = 0; i < indices.length; i++) if (indices[i] !== mesh.indices[i]) return false;
  for (let i = 0, j = 0; i < vertices.length; i += 6, j += 3)
    if (
      mesh.positions[j] !== vertices[i] ||
      mesh.positions[j + 1] !== vertices[i + 1] ||
      mesh.positions[j + 2] !== vertices[i + 2]
    )
      return false;
  return true;
}
const maxBytes = 192 * 1024 * 1024;
function reserve(limits, bytes) {
  limits.bytes += bytes;
  if (limits.bytes > maxBytes)
    throw Error('Geometry budget exceeded. Choose a narrower IFC class or a smaller zone.');
}
export function definition(limits, vertices, indices, kind, known, old, recovered = false) {
  const n = vertices.length / 6;
  if (!n || !Number.isInteger(n) || indices.length % 3) throw Error('An element has incomplete geometry.');
  for (const candidate of [known, old]) {
    if (
      candidate &&
      candidate.kind === kind &&
      candidate.recovered === recovered &&
      same(candidate, vertices, indices)
    )
      return candidate;
  }
  const Index = n <= 65535 ? Uint16Array : Uint32Array;
  reserve(limits, n * 12 + indices.length * Index.BYTES_PER_ELEMENT);
  const positions = new Float32Array(n * 3);
  for (let i = 0, j = 0; i < vertices.length; i += 6) {
    positions[j++] = vertices[i];
    positions[j++] = vertices[i + 1];
    positions[j++] = vertices[i + 2];
  }
  if (!positions.every(Number.isFinite) || indices.some((i) => i >= n))
    throw Error('Invalid triangle data in the IFC.');
  return { positions, indices: new Index(indices), kind, recovered };
}

// All comparisons and the GPU use the same rebased metre frame. Bound the
// actual vertices (a transformed local box would inflate rotated members).
export function place(limits, geometry, transform, old) {
  const matrix = Array.from(transform);
  if (matrix.length !== 16 || !matrix.every(Number.isFinite)) throw Error('Invalid IFC placement.');
  limits.origin ??= new Vector3().setFromMatrixPosition(new Matrix4().fromArray(matrix));
  matrix[12] -= limits.origin.x;
  matrix[13] -= limits.origin.y;
  matrix[14] -= limits.origin.z;
  if (geometry === old?.geometry && matrix.every((v, i) => v === old.matrix[i])) return old;
  reserve(limits, 128);
  const box = new Box3(),
    v = new Vector3(),
    m = new Matrix4().fromArray(matrix);
  for (let i = 0; i < geometry.positions.length; i += 3)
    box.expandByPoint(v.fromArray(geometry.positions, i).applyMatrix4(m));
  for (const p of [box.min, box.max]) {
    p.set(Math.fround(p.x), Math.fround(p.y), Math.fround(p.z));
    if (!Number.isFinite(p.x + p.y + p.z)) throw Error('Invalid IFC coordinates.');
  }
  return { geometry, matrix, box };
}
export function writePositions(part, target, offset = 0) {
  const m = new Matrix4().fromArray(part.matrix),
    v = new Vector3(),
    src = part.geometry.positions;
  for (let i = 0; i < src.length; i += 3)
    v.fromArray(src, i)
      .applyMatrix4(m)
      .toArray(target, i + offset);
}

// Only spatial candidates need a world-space BVH. Keep a bounded working set
// per detection pass. MeshBVH reorders triangles, so never give it shared indices.
export function placementCache(capacity = 32 * 1024 * 1024) {
  const cache = new Map();
  let used = 0;
  return (part) => {
    if (!part.geometry) return part;
    const hit = cache.get(part);
    if (hit) {
      cache.delete(part);
      cache.set(part, hit);
      return hit;
    }
    const { positions, indices, kind } = part.geometry;
    const bytes = positions.byteLength + indices.byteLength;
    // Oversized candidates are transient. Keep smaller resident entries intact.
    const fits = bytes <= capacity;
    while (fits && cache.size && used + bytes > capacity) {
      const oldest = cache.keys().next().value;
      used -= cache.get(oldest).bytes;
      cache.delete(oldest);
    }
    const placed = {
      positions: new Float32Array(positions.length),
      indices: indices.slice(),
      box: part.box,
      kind,
      bytes,
      // Shape tests need more precision than the float32 world positions.
      source: part,
    };
    writePositions(part, placed.positions);
    if (fits) {
      cache.set(part, placed);
      used += bytes;
    }
    return placed;
  };
}
