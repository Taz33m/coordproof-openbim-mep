// The pair list remains authoritative. Group the already filtered rows, so
// expanding a group never exposes or approves a member hidden by a filter.
export function groupPairs(rows, itemsFor, decision, origin, single) {
  const groups = new Map();
  for (const row of rows) {
    const items = itemsFor(row);
    // In a federation put the structural model last. For a single model
    // use the larger element as the host, independent of ID sort order.
    const span = ({ bounds: b }) => Math.max(b[3] - b[0], b[4] - b[1], b[5] - b[2]);
    const host = single && span(items[0]) > span(items[1]) ? 0 : 1;
    const member = items[1 - host];
    const family = member.typeId || member.name;
    // Six-metre world cells limit how far apart repeated details can be.
    // Use the overlap box, not the centre of a possibly building-wide slab.
    const cell = origin.map((offset, i) => {
      const lo = Math.max(items[0].bounds[i], items[1].bounds[i]);
      const hi = Math.min(items[0].bounds[i + 3], items[1].bounds[i + 3]);
      return Math.floor((offset + (lo + hi) / 2) / 6);
    });
    const key = JSON.stringify([
      row.sides,
      items[host].id,
      member.type,
      family,
      cell,
      row.status,
      row.depths,
      row.reason,
      row.detail?.role,
      row.detail?.insulated,
      row.detail?.shiftMm,
      row.detail?.points.map((p) => [p?.through, p?.solid, !!p?.openings, p?.bridge]),
      decision(row),
    ]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups.values()];
}

const encoder = new TextEncoder();
async function digest(input) {
  const bytes = ArrayBuffer.isView(input) ? input : encoder.encode(JSON.stringify(input));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return btoa(String.fromCharCode(...hash));
}

export const eligible = (row) => row.status === 'new' || row.status === 'persistent';
const prefix = 'coordproof.approvals.v1.';
const capacity = 20000;

// Store fingerprints, rule/depth metadata and dates locally. Hash coordinates,
// topology and placement, including the original origin, not just a box or ID.
// Memoize by mesh object. An unchanged slab can have hundreds of contacts.
export function approvals(data, itemsFor) {
  const meshes = new WeakMap(),
    elements = new WeakMap(),
    records = new Map();
  const projects = data.layout[1].map((i) => data.models[i].project);
  let storageKey,
    saved = new Map();
  const cached = (map, object, compute) => {
    if (!map.has(object)) map.set(object, compute());
    return map.get(object);
  };
  function itemHash(item) {
    return cached(elements, item, async () => {
      const parts = [];
      for (const { geometry: g, matrix } of item.parts) {
        const mesh = await cached(meshes, g, async () => [
          g.kind,
          g.recovered,
          await digest(g.positions),
          await digest(g.indices),
        ]);
        const transform = matrix.slice();
        data.origin.forEach((x, i) => (transform[i + 12] += x));
        parts.push([mesh, transform]);
      }
      return digest([item.type, item.typeId, item.name, parts, ...(item.assembly ? [item.assembly] : [])]);
    });
  }
  function geometryFor(row) {
    return Promise.all(
      [0, 1].map(async (rev) => {
        const hashes = await Promise.all(itemsFor(row, rev).map((item) => (item ? itemHash(item) : null)));
        if (row.detail) hashes.push(await digest(row.detail.points[rev]));
        return hashes;
      }),
    );
  }
  async function identify(row) {
    const key = row.ids.join('/');
    if (!records.has(key)) records.set(key, { id: await digest(row.ids) });
    const info = records.get(key);
    if (saved.has(info.id) && !info.geometry && row.depths[1] && !row.reason)
      info.geometry = await geometryFor(row);
    return info;
  }
  function evidence(row, geometry) {
    const settings = [data.scope, data.matrix, row.sides, row.limit ?? data.toleranceMm];
    return JSON.stringify([settings, ...geometry.map((pair, rev) => [row.depths[rev], pair])]);
  }
  // The previously approved current revision may become the new baseline.
  // It must match on both sides for that decision to carry forward.
  function entryFor(proof, date) {
    const fields = JSON.parse(proof);
    if (!Array.isArray(fields)) throw Error('Invalid saved approval');
    // The development preview recorded only current geometry. Preserve
    // its date and reopen for review instead of inventing baseline evidence.
    if (fields.length === 6) return { proof, date, next: null };
    if (fields.length !== 3) throw Error('Invalid saved approval');
    const [settings, , current] = fields;
    return { proof, date, next: JSON.stringify([settings, current, current]) };
  }
  function read() {
    const values = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
    if (
      !Array.isArray(values) ||
      values.length > capacity ||
      values.some(
        (v) =>
          !Array.isArray(v) ||
          v.length !== 3 ||
          v.some((x) => typeof x !== 'string') ||
          !Number.isFinite(Date.parse(v[2])),
      )
    )
      throw Error('Invalid saved approvals');
    return new Map(values.map(([id, proof, date]) => [id, entryFor(proof, date)]));
  }
  async function load() {
    if (!globalThis.crypto?.subtle) throw Error('Approvals require HTTPS or localhost.');
    storageKey = prefix + (await digest(data.schedule ? ['envelope', ...projects] : projects));
    saved = read();
    if (!saved.size) return;
    for (let i = 0; i < data.candidates.length; i += 64)
      await Promise.all(data.candidates.slice(i, i + 64).map(identify));
  }
  function decision(row) {
    const info = records.get(row.ids.join('/'));
    const entry = info && saved.get(info.id);
    if (!entry) return;
    if (row.status === 'unverified') return 'reopened';
    if (!eligible(row)) return;
    if (data.partial || !info.geometry) return 'reopened';
    const proof = evidence(row, info.geometry);
    return proof === entry.proof || proof === entry.next ? 'approved' : 'reopened';
  }
  async function update(rows, approve) {
    if (!storageKey) throw Error('Storage unavailable.');
    const writes = [];
    const tolerance = data.toleranceMm;
    for (const row of rows) {
      if (approve && (!eligible(row) || data.partial))
        throw Error('Only complete current clashes can be approved.');
      const info = await identify(row);
      if (approve) info.geometry ??= await geometryFor(row);
      writes.push([info.id, approve ? evidence(row, info.geometry) : null]);
    }
    if (data.toleranceMm !== tolerance) throw Error('Tolerance changed during approval.');
    const next = read();
    const date = new Date().toISOString();
    for (const [id, proof] of writes)
      if (proof) next.set(id, entryFor(proof, date));
      else next.delete(id);
    if (next.size > capacity) throw Error('Approval limit reached. Clear old decisions.');
    if (next.size)
      localStorage.setItem(
        storageKey,
        JSON.stringify([...next].map(([id, { proof, date }]) => [id, proof, date])),
      );
    else localStorage.removeItem(storageKey);
    saved = next;
  }
  return {
    load,
    decision,
    update,
    date(row) {
      return saved.get(records.get(row.ids.join('/'))?.id)?.date;
    },
    get size() {
      return saved.size;
    },
    clear() {
      localStorage.removeItem(storageKey);
      saved.clear();
    },
  };
}
