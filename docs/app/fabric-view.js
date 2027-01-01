import { performanceView } from './performance-view.js';
import { layers, takeoff, contextModel } from './energy.js';

export function flags(row, rev) {
  const { role, points, shiftMm, insulated } = row.detail;
  const p = points[rev];
  if (!p) return [];
  const tags = [];
  if (role === 'structure') tags.push('Structural');
  if (p.openings) tags.push(p.openings.some((o) => o.filled) ? 'Filled opening' : 'Opening');
  if (p.solid) tags.push(p.through ? 'Through' : 'Overlap');
  if (p.solid && (p.through || role === 'structure')) tags.push('Bridge risk');
  if (insulated[rev]) tags.push('Insulation');
  if (shiftMm > 0 && row.status === 'persistent') tags.push('Shift ≈ ' + shiftMm + ' mm');
  return tags;
}

export function fabricView(data, $, node, download, inspect) {
  const dialog = $('#fabric');
  const clearPerformance = performanceView(data, $, node, download);
  const schedule = data.schedule;
  const rows = $('#assemblies'),
    pageSize = 40;
  const current = schedule.filter((r) => r.current);
  const changes = schedule.filter((r) => r.flags.length);
  const unknown = current.filter((r) => !r.current.external).length;
  $('#fabricCount').textContent =
    current.length +
    (current.length === 1 ? ' host · ' : ' hosts · ') +
    unknown +
    ' unknown exposure · ' +
    changes.length +
    ' to check';
  $('#fabricNote').textContent =
    (data.partial ? 'Partial scope. ' : '') +
    'Panel areas are estimates. Verify layer names, units and overlaps before using quantities.';
  let start = 0;
  function render() {
    const term = $('#hostSearch').value.toLowerCase();
    const filtered = ($('#flagOnly').checked ? changes : schedule).filter((r) =>
      [r.id, r.name, r.type, ...r.flags, layers(r.baseline), layers(r.current)].some((s) =>
        s.toLowerCase().includes(term),
      ),
    );
    rows.replaceChildren();
    for (const record of filtered.slice(start, start + pageSize)) {
      const button = node('button', null, 'assembly');
      button.append(node('b', 'ABCD'[record.side] + ' · ' + record.name), node('code', record.id));
      if (record.flags.length) button.append(node('span', record.flags.join(' · '), 'unverified'));
      for (const key of ['baseline', 'current']) {
        const a = record[key];
        if (!a) continue;
        const info = [
          data.snapshot ? 'Snapshot' : key === 'baseline' ? 'Before' : 'Now',
          a.external ? 'Exterior' : 'Exposure unknown',
          a.areaM2 ? '≈ ' + a.areaM2 + ' m²' : 'Area unknown',
          a.thicknessMm && a.thicknessMm + ' mm',
          a.u ? 'U ' + a.u.toFixed(3) + ' W/m²K' : 'U unknown',
          layers(a) || 'Layers unknown',
        ];
        button.append(node('small', info.filter(Boolean).join(' · ')));
      }
      button.onclick = () => {
        dialog.close();
        inspect(record);
      };
      rows.append(button);
    }
    $('#hostPages').textContent = filtered.length
      ? start + 1 + '–' + Math.min(filtered.length, start + pageSize) + ' of ' + filtered.length
      : 'No matching hosts';
    $('#older').disabled = !start;
    $('#more').disabled = start + pageSize >= filtered.length;
  }
  $('#older').onclick = () => {
    start -= pageSize;
    render();
  };
  $('#more').onclick = () => {
    start += pageSize;
    render();
  };
  $('#hostSearch').oninput = $('#flagOnly').onchange = () => {
    start = 0;
    render();
  };
  $('#schedule').onclick = () => {
    $('#hostSearch').value = '';
    $('#flagOnly').checked = false;
    start = 0;
    render();
    dialog.showModal();
  };
  $('#takeoff').onclick = () => download('envelope.csv', takeoff(data), 'text/csv;charset=utf-8');
  $('#context').onclick = () => {
    try {
      download('coordproof-context.hbjson', JSON.stringify(contextModel(data)), 'application/json');
    } catch (err) {
      $('#fabricNote').textContent = err.message;
    }
  };
  return () => {
    clearPerformance();
    rows.replaceChildren();
    $('#hostSearch').value = '';
    $('#schedule').onclick =
      $('#takeoff').onclick =
      $('#context').onclick =
      $('#older').onclick =
      $('#more').onclick =
      $('#hostSearch').oninput =
      $('#flagOnly').onchange =
        null;
  };
}
