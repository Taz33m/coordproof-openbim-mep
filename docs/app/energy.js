// Quantities stay separate per host. Summing multi-layer walls, curtain
// assemblies and their parts could double-count a building's fabric.
import { Vector3, Matrix4 } from './vendor/geometry.js';
import { projectPoint } from './envelope.js';

export function layers(a) {
  return (
    a?.layers.map((l) => (l.name || 'Unnamed') + (l.mm == null ? '' : ' ' + l.mm + ' mm')).join(' / ') || ''
  );
}

function cell(value) {
  if (typeof value === 'number') return String(value);
  const text = String(value ?? '').replace(/[\r\n\t]/g, ' ');
  return '"' + (/^\s*[=+@-]/.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"';
}
export function takeoff({ schedule, snapshot, partial, joints = [] }) {
  const gaps = new Map();
  for (const joint of joints)
    for (const key of ['baseline', 'current']) {
      const gap = joint[key];
      if (!gap) continue;
      for (const [i, id] of joint.ids.entries()) {
        const k = key + id;
        if (!gaps.has(k)) gaps.set(k, []);
        gaps
          .get(k)
          .push(
            joint.ids[1 - i] +
              ' · ' +
              gap.widthMm +
              ' mm over ' +
              gap.spanMm +
              ' mm at XYZ ' +
              gap.xyzM.join(' ') +
              ' m',
          );
      }
    }
  const rows = [
    [
      'Revision',
      'Discipline',
      'GlobalId',
      'Class',
      'Name',
      'Exposure',
      'Panel area estimate m2',
      'Thickness mm',
      'U W/m2K',
      'U x A estimate W/K',
      'Insulation clue',
      'Materials',
      'Review',
      'Coverage',
      'Usable insulation ends',
      'Linear bridge candidates (neighbour and gap)',
    ],
  ];
  for (const record of schedule) {
    for (const key of ['baseline', 'current']) {
      const a = record[key];
      if (!a) continue;
      rows.push([
        snapshot ? 'snapshot' : key,
        'ABCD'[record.side],
        record.id,
        record.type,
        record.name,
        a.external ? 'Exterior' : 'Unknown',
        a.areaM2,
        a.thicknessMm,
        a.u,
        a.external && a.u && a.areaM2 ? +(a.u * a.areaM2).toFixed(5) : null,
        a.insulated ? 'Yes' : 'Unknown',
        layers(a),
        record.flags.join(' / '),
        partial ? 'Partial' : 'Scoped',
        a.continuity?.located ? a.continuity.ends : null,
        gaps.get(key + record.id)?.join(' / '),
      ]);
    }
  }
  return rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

// Honeybee context geometry only. Keep the original project coordinates,
// including the single shared rebase. No zones, constructions or loads.
export function contextModel(data) {
  const meshes = [];
  let count = 0;
  const v = new Vector3(),
    matrix = new Matrix4();
  for (const item of data.scenes[1]) {
    if (!item.assembly?.external || item.incomplete) continue;
    const vertices = [],
      faces = [];
    for (const { geometry, matrix: transform } of item.parts) {
      const { indices, positions } = geometry;
      count += (indices.length + positions.length) / 3;
      if (count > 1000000) throw Error('Context mesh too large. Export a smaller zone.');
      matrix.fromArray(transform);
      const offset = vertices.length;
      for (let i = 0; i < positions.length; i += 3)
        vertices.push(projectPoint(v.fromArray(positions, i).applyMatrix4(matrix).toArray(), data.origin));
      for (let i = 0; i < indices.length; i += 3)
        faces.push([offset + indices[i], offset + indices[i + 1], offset + indices[i + 2]]);
    }
    meshes.push({
      type: 'ShadeMesh',
      identifier: 'IFC_' + item.id.replaceAll('_', '_u').replaceAll('$', '_s'),
      display_name: item.name,
      user_data: { globalId: item.id, ...item.assembly },
      properties: { type: 'ShadeMeshPropertiesAbridged' },
      geometry: { type: 'Mesh3D', vertices, faces },
    });
  }
  if (!meshes.length) throw Error('No complete, explicitly exterior mesh in this revision.');
  return {
    type: 'Model',
    identifier: 'CoordProof_Context',
    units: 'Meters',
    properties: { type: 'ModelProperties' },
    user_data: { partial: data.partial },
    shade_meshes: meshes,
    tolerance: 0.01,
    angle_tolerance: 1,
  };
}
