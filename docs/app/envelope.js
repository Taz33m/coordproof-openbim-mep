// Envelope findings are member/host pairs. A modelled void may remove
// every wall triangle at the crossing, so test voids separately.
import { insulationBand, screenJoints } from './continuity.js';
import { Box3, Vector3 } from './vendor/geometry.js';
import { detect, changes, revisionBudget, spatialIndex } from './engine.js';

const round = (x) => +x.toFixed(5);
export function projectPoint([x, y, z], origin) {
  return [x + origin[0], -z - origin[2], y + origin[1]].map(round);
}

// Use opposing outer face planes of a single panel. Keep the smaller
// triangulated face area (net of modelled holes) as a takeoff estimate.
export function panel(host, world) {
  if (host.parts.length !== 1 || host.incomplete) return null;
  const { positions, indices } = world(host.parts[0]);
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3();
  const normal = new Vector3();
  let largest = 0;
  function triangle(i) {
    a.fromArray(positions, indices[i] * 3);
    b.fromArray(positions, indices[i + 1] * 3).sub(a);
    c.fromArray(positions, indices[i + 2] * 3).sub(a);
    return b.cross(c).length() / 2;
  }
  for (let i = 0; i < indices.length; i += 3) {
    const area = triangle(i);
    if (area > largest) {
      largest = area;
      normal.copy(b).normalize();
    }
  }
  if (!largest) return null;
  let low = Infinity,
    high = -Infinity;
  for (const i of indices) {
    const d = a.fromArray(positions, i * 3).dot(normal);
    low = Math.min(low, d);
    high = Math.max(high, d);
  }
  if (high - low < 0.002) return null;
  let front = 0,
    back = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const area = triangle(i);
    if (Math.abs(b.normalize().dot(normal)) < 0.99999) continue;
    const d = a.dot(normal);
    if (d - low < 0.0005) front += area;
    if (high - d < 0.0005) back += area;
  }
  const area = Math.min(front, back);
  if (!area || area < Math.max(front, back) * 0.9 || area < (high - low) ** 2) return null;
  return { normal, low, high, areaM2: round(area), thicknessMm: +((high - low) * 1000).toFixed(2) };
}

function trace(profile, origin, budget) {
  const segment = { start: new Vector3(), end: new Vector3() },
    box = new Box3();
  let front = false,
    back = false;
  return {
    segment,
    record() {
      if (++budget.segments > 2000000) throw Error('Too many contact edges. Export a smaller area.');
      // The BVH returns a zero length segment for coplanar triangles.
      if (segment.start.distanceToSquared(segment.end) < 1e-12) return;
      for (const point of [segment.start, segment.end]) {
        box.expandByPoint(point);
        if (profile) {
          const d = point.dot(profile.normal);
          front ||= Math.abs(d - profile.low) < 0.0005;
          back ||= Math.abs(d - profile.high) < 0.0005;
        }
      }
    },
    finish() {
      return {
        through: front && back,
        xyzM: box.isEmpty() ? null : projectPoint(box.getCenter(new Vector3()).toArray(), origin),
      };
    },
  };
}

export function prepareEnvelope(models, origin) {
  const { world } = revisionBudget();
  for (const model of models) {
    model.panels = new Map();
    model.hosts = model.items.filter((x) => x.assembly && x.assembly.external !== false);
    model.members = model.items.filter((x) => x.role);
    for (const host of model.hosts) {
      const profile = panel(host, world);
      if (profile) {
        profile.band = insulationBand(host, profile, origin);
        model.panels.set(host.id, profile);
        host.assembly.areaM2 = profile.areaM2;
        host.assembly.thicknessMm = profile.thicknessMm;
      }
      delete host.layerOrigin;
      delete host.insulationBody;
    }
    model.gaps = screenJoints(model, world, (point) => projectPoint(point, origin));
  }
}

// Preserve both identities. Replacing a slab with a roof in an export
// can look like a new penetration against the same pipe (or vice versa).
function replacements(before, after, sides, lookups) {
  const suspect = new Set();
  for (const changed of [0, 1]) {
    const lost = new Map();
    const side = sides[changed];
    for (const { ids } of before.values()) {
      if (lookups[1][side].has(ids[changed])) continue;
      const item = lookups[0][side].get(ids[changed]);
      const peer = ids[1 - changed];
      if (!lost.has(peer)) lost.set(peer, []);
      lost.get(peer).push(item);
    }
    // A pair of lost walls may bracket a genuinely new wall. Test their
    // individual bounds, never the union across an entire pipe run.
    for (const [peer, items] of lost) lost.set(peer, spatialIndex(items));
    function intersects(node, box) {
      if (!node?.box.intersectsBox(box)) return false;
      return node.items
        ? node.items.some((item) => box.intersectsBox(item.box))
        : intersects(node.left, box) || intersects(node.right, box);
    }
    for (const [key, { ids }] of after) {
      if (lookups[0][side].has(ids[changed])) continue;
      const index = lost.get(ids[1 - changed]);
      if (intersects(index, lookups[1][side].get(ids[changed]).box)) suspect.add(key);
    }
  }
  return suspect;
}

export function contacts(memberModel, hostModel, origin, budget) {
  budget.segments ??= 0;
  const pairs = detect(memberModel.members, hostModel.hosts, null, budget, (host) =>
    trace(hostModel.panels.get(host.id), origin, budget),
  );

  const hosts = new Map(hostModel.hosts.map((h) => [h.id, h]));
  const members = new Map(memberModel.members.map((m) => [m.id, m]));
  for (const { ids, contact, depth } of pairs.values()) {
    contact.solid = true;
    const member = members.get(ids[0]);
    const band = hostModel.panels.get(ids[1])?.band;
    // SAT and section both require the welded closed-edge test on both
    // meshes. Surface separation can also measure an open sheet.
    const closed = depth.method === 'sat' || depth.method === 'section';
    if (
      contact.through &&
      band &&
      closed &&
      !member.incomplete &&
      member.parts.length === 1 &&
      depth.mm > 0
    ) {
      contact.bridge = {
        kind: 'penetration',
        insulationMm: +((band[1] - band[0]) * 1000).toFixed(2),
        materials: member.materials ?? [],
      };
    }
  }
  const openings = new Map(hostModel.voids.map((v) => [v.id, v]));
  const hits = detect(memberModel.members, hostModel.voids, null, budget, (v) =>
    trace(hostModel.panels.get(v.host), origin, budget),
  );
  for (const { ids, depth, contact } of hits.values()) {
    const opening = openings.get(ids[1]);
    // A cutting tool can extend beyond the actual assembly.
    const host = hosts.get(opening.host);
    if (!host || !host.box.intersectsBox(members.get(ids[0]).box)) continue;
    const key = ids[0] + '/' + opening.host;
    if (!pairs.has(key)) pairs.set(key, { ids: [ids[0], opening.host], depth, contact });
    const pair = pairs.get(key);
    // For overlapping body and void, retain both measurements. Threshold
    // the maximum overlap so a large opening cannot hide a small wall hit.
    if (pair.contact.solid) pair.contact.bodyDepth ??= pair.depth;
    (pair.contact.openings ??= []).push({ id: opening.id, filled: opening.filled, depth });
    if (pair.depth.mm !== null && (depth.mm === null || depth.mm > pair.depth.mm)) pair.depth = depth;
  }
  return pairs;
}

export function envelopeRows(before, after, sides, lookups) {
  const ambiguous = before === after ? new Set() : replacements(before, after, sides, lookups);
  return changes(before, after).map((row) => {
    const key = row.ids.join('/');
    const points = [before.get(key)?.contact ?? null, after.get(key)?.contact ?? null];
    const members = lookups.map((rev) => rev[sides[0]].get(row.ids[0]));
    const hosts = lookups.map((rev) => rev[sides[1]].get(row.ids[1]));
    const role = (members[1] ?? members[0]).role;
    const [a, b] = points.map((p) => p?.xyzM);
    const shiftMm = a && b ? +(1000 * Math.hypot(...a.map((v, i) => v - b[i]))).toFixed(2) : null;
    const insulated = hosts.map((h) => h?.assembly?.insulated ?? null);
    const detail = { role, points, shiftMm, insulated };
    if (ambiguous.has(key))
      row.reason = 'Possible replacement ID at an existing contact. Verify the revision.';
    if (hosts.some((h) => h && h.assembly?.external !== true))
      row.reason = 'Check exterior designation or a change of host class';
    if (members.some((m) => m && m.role !== role)) row.reason = 'Member class changed';
    if (hosts.some((h) => h?.missingOpening)) row.reason = 'Opening geometry unavailable';
    return { ...row, sides, detail };
  });
}

function insulationMm(a) {
  const layers = a.layers.filter((l) => l.insulation);
  if (layers.length && layers.every((l) => l.mm != null))
    return +layers.reduce((n, l) => n + l.mm, 0).toFixed(3);
  return null;
}

export function fabric(models, layout, snapshot) {
  const records = [];
  for (const [side, idx] of layout[1].entries()) {
    const collect = (i) => new Map(models[i].hosts.map((item) => [item.id, item]));
    const current = collect(idx),
      baseline = snapshot ? new Map() : collect(layout[0][side]);
    for (const id of new Set([...current.keys(), ...baseline.keys()])) {
      const a = baseline.get(id),
        b = current.get(id);
      const old = a?.assembly,
        now = b?.assembly;
      const flags = [];
      if (!b) flags.push('Missing or reclassified');
      if (!a && !snapshot) flags.push('Added to scope');
      if (a && b) {
        if (old.external !== now.external) flags.push('Exposure changed');
        if (old.u !== now.u) flags.push('U-value changed');
        if (old.insulated !== now.insulated || JSON.stringify(old.layers) !== JSON.stringify(now.layers))
          flags.push(old.insulated && !now.insulated ? 'Insulation evidence lost' : 'Materials changed');
        const before = insulationMm(old),
          after = insulationMm(now);
        if (before != null && after != null && after < before)
          flags.push('Insulation reduced by ' + +(before - after).toFixed(3) + ' mm');
        if (old.thicknessMm !== now.thicknessMm || old.areaM2 !== now.areaM2)
          flags.push('Dimensions changed');
      }
      if ((b ?? a).assembly.external == null) flags.push('Check exposure');
      if ((b ?? a).incomplete || (b ?? a).missingOpening) flags.push('Incomplete geometry');
      const item = b ?? a;
      records.push({ side, id, name: item.name, type: item.type, flags, baseline: old, current: now });
    }
  }
  return records.sort((a, b) => b.flags.length - a.flags.length);
}
