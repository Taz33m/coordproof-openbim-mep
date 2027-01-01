import { section, transmission, leakage, readings } from './performance.js';
import { volume, slice } from './volume.js';
import { verificationView } from './verification-view.js';

const fmt = (v, d = 3) => Number(v.toFixed(d)).toString();
const palette = [
  [33, 71, 148],
  [54, 186, 218],
  [244, 223, 140],
  [237, 91, 61],
];
function paint(canvas, field, low, high) {
  const { dx, dy, temperatures } = field,
    ctx = canvas.getContext('2d');
  const length = dx.reduce((s, v) => s + v, 0);
  let x = 0;
  for (const [i, width] of dx.entries()) {
    let y = 0;
    const w = (width * canvas.width) / length;
    for (const [j, height] of dy.entries()) {
      const t = temperatures[i * dy.length + j];
      const r = high === low ? 1.5 : Math.min(3, Math.max(0, (3 * (t - low)) / (high - low)));
      const p = Math.min(2, Math.floor(r));
      const rgb = palette[p].map((v, c) => Math.round(v + (r - p) * (palette[p + 1][c] - v)));
      ctx.fillStyle = 'rgb(' + rgb.join(',') + ')';
      ctx.fillRect(x, y, w + 1, height * canvas.height + 1);
      y += height * canvas.height;
    }
    x += w;
  }
}

export function performanceView(data, $, node, download) {
  const dialog = $('#performance'),
    initial = dialog.cloneNode(true);
  const hosts = [],
    menu = $('#sectionHost'),
    stack = $('#layerInputs');
  const option = (el, label, value) => {
    const opt = node('option', label);
    opt.value = value;
    el.append(opt);
  };
  const n = (id) => $(id).valueAsNumber;
  const error = (id, err) => ($(id).textContent = err.message);
  const sources = data.layout[1].map((i) => data.models[i].project);
  let thermal,
    air,
    version = 0;
  const save = (name, analysis) =>
    download(
      'coordproof-' + name + '.json',
      JSON.stringify(
        {
          format: 'coordproof-' + name + '-v1',
          projects: sources,
          partial: data.partial,
          ...analysis,
        },
        null,
        2,
      ),
      'application/json',
    );
  function metrics(id, list) {
    const group = $(id);
    group.replaceChildren();
    for (const [label, value] of list) {
      const item = node('div', label);
      item.append(node('b', value));
      group.append(item);
    }
  }
  const scope = data.partial ? 'Partial IFC coverage. ' : '';
  $('#performanceNote').textContent =
    scope +
    'Results apply to the supplied inputs only. Save each analysis separately before resetting. Field testing and certification are separate.';
  const tabs = ['heat', 'energy', 'field', 'air'];
  for (const name of tabs)
    $('#' + name + 'Tab').onclick = () => {
      for (const key of tabs) {
        $('#' + key + 'Tab').setAttribute('aria-pressed', String(name === key));
        $('#' + key + 'Panel').hidden = name !== key;
      }
      dialog.scrollTop = 0;
    };
  $('#performanceOpen').onclick = () => dialog.showModal();
  const revisions = data.snapshot ? ['current'] : ['current', 'baseline'];
  function totals() {
    const delta = n('#insideC') - n('#outsideC');
    const values = {};
    $('#subtotals').textContent =
      revisions
        .map((rev) => {
          const a = transmission(data.schedule, delta, rev);
          values[rev] = a;
          const label = data.snapshot ? 'Snapshot' : rev === 'current' ? 'Current' : 'Baseline';
          return (
            label +
            ' · ' +
            a.used +
            ' of ' +
            a.hosts +
            ' exterior hosts with IFC U and panel area' +
            (a.used
              ? ' · ' + fmt(a.area, 1) + ' m² · ' + fmt(a.h, 2) + ' W/K · ' + fmt(a.watts, 1) + ' W'
              : ' · No subtotal')
          );
        })
        .join('\n') +
      '\n' +
      scope +
      'Panel sum only. Check overlapping hosts and areas. Junctions and air leakage excluded.';
    return values;
  }
  let heatVersion = 0;
  const isPoint = () => $('#dimension').value === '3';
  function invalidate() {
    heatVersion++;
    verification.setPanel(null);
    $('#simulate').disabled = false;
    $('#simulate').textContent = 'Solve heat flow →';
    $('#heightLabel').hidden = !isPoint();
    $('#bridgeGrid').className = 'measureGrid ' + (isPoint() ? 'four' : 'three');
    $('#bridgeHeight').disabled = !n('#strip');

    thermal = null;
    $('#thermalError').textContent = '';
    $('#thermalSave').disabled = $('#heatOutput').hidden = true;
    $('#stripK').disabled = $('#stripLayer').disabled = n('#strip') === 0;
    try {
      totals();
    } catch (e) {
      $('#subtotals').textContent = e.message;
    }
  }
  // Preserve the selected physical row across edits. If it was removed,
  // require a new choice instead of silently bridging the entire section.
  let layerOrder = [];
  function layerOptions(reset = false) {
    const choice = $('#stripLayer');
    const all = reset || choice.value === '-1';
    const previous = layerOrder[choice.value];
    layerOrder = [...stack.children];
    const index = layerOrder.indexOf(previous);
    choice.replaceChildren();
    if (!all && index < 0) option(choice, 'Select layer', '');
    option(choice, 'All layers', -1);
    layerOrder.forEach((_, i) => option(choice, 'Layer ' + (i + 1), i));
    choice.value = all ? '-1' : index < 0 ? '' : String(index);
  }
  function layer({ name = '', mm = '', k = '' } = {}) {
    const row = node('div', null, 'materialLine');
    for (const [label, value] of [
      ['Material', name],
      ['Thickness in mm', mm],
      ['Conductivity in W/mK', k],
    ]) {
      const input = node('input');
      if (label !== 'Material') {
        input.type = 'number';
        input.step = 'any';
      } else input.maxLength = 180;
      input.setAttribute('aria-label', label);
      input.value = value ?? '';
      row.append(input);
    }
    const remove = node('button', '×');
    remove.setAttribute('aria-label', 'Remove layer');
    remove.onclick = () => {
      row.remove();
      layerOptions();
      invalidate();
    };
    row.append(remove);
    stack.append(row);
  }
  function load() {
    const host = hosts[menu.value];
    stack.replaceChildren();
    const a = host?.assembly;
    if (a) {
      $('#layerInfo').textContent =
        host.id +
        ' · ' +
        (a.thicknessMm ? 'Panel ≈ ' + a.thicknessMm + ' mm' : 'Panel thickness unknown') +
        (a.u ? ' · IFC U ' + fmt(a.u) + ' W/m²K' : '') +
        '\nCheck order and enter λ. Single layers without thickness use the panel estimate.';
      if (a.layers.length > 16)
        $('#layerInfo').textContent += ' More than 16 layers. Enter equivalent layers manually.';
      if (a.layers.length && a.layers.length <= 16)
        for (const l of a.layers) layer({ ...l, mm: l.mm ?? (a.layers.length === 1 ? a.thicknessMm : null) });
      else layer({ mm: a.thicknessMm });
    } else {
      $('#layerInfo').textContent = 'Illustrative inputs only. The example is independent of the IFC.';
      layer({ name: 'Board', mm: 12, k: 0.25 });
      layer({ name: 'Insulation', mm: 120, k: 0.04 });
      layer({ name: 'Masonry', mm: 100, k: 0.8 });
    }
    $('#strip').value = a ? '0' : '40';
    $('#stripK').value = a ? '' : '0.15';
    layerOptions(true);
    if (!a) $('#stripLayer').value = '1';
    invalidate();
  }
  option(menu, 'Example · insulated wall and timber strip', 'example');
  let preferred;
  for (const rev of revisions) {
    for (const row of data.schedule) {
      const a = row[rev];
      if (!a?.external) continue;
      const v = hosts.length;
      hosts.push({ id: row.id, revision: data.snapshot ? 'snapshot' : rev, side: row.side, assembly: a });
      if (preferred == null && (a.thicknessMm || a.layers.some((l) => l.mm))) preferred = v;
      option(
        menu,
        (data.snapshot ? '' : rev + ' · ') + 'ABCD'[row.side] + ' · ' + row.name + ' · ' + row.id,
        v,
      );
    }
  }
  menu.value = String(data.sample ? 'example' : (preferred ?? (hosts.length ? 0 : 'example')));
  menu.onchange = load;
  $('#exampleSection').onclick = () => {
    menu.value = 'example';
    load();
  };
  $('#addLayer').onclick = () => {
    if (stack.children.length >= 16) {
      $('#thermalError').textContent = 'Use up to 16 layers.';
      return;
    }
    layer();
    layerOptions();
    invalidate();
  };
  $('#reverse').onclick = () => {
    stack.replaceChildren(...[...stack.children].reverse());
    layerOptions();
    invalidate();
  };
  const verification = verificationView({ $, n, fmt, metrics, save, download, hosts, menu });
  $('#heatPanel').oninput = (event) => {
    if (event.target.id !== 'slice') invalidate();
  };
  function draw() {
    const {
      field,
      inputs: { inside, outside },
    } = thermal;
    const z = n('#slice');
    const lo = Math.min(inside, outside),
      hi = Math.max(inside, outside);
    paint($('#heatmap'), field.dz ? slice(field, z) : field, lo, hi);
    $('#sliceControl').hidden = !field.dz;
    if (field.dz) {
      const offset = field.dz.slice(0, z).reduce((s, v) => s + v, 0) + field.dz[z] / 2;
      $('#sliceLabel').textContent = fmt(offset * 1000, 2) + ' mm';
    }
    $('#cold').textContent = lo + '°C';
    $('#warm').textContent = hi + '°C';
  }
  $('#slice').oninput = draw;
  $('#thermalSave').onclick = () => thermal && save(thermal.field.dz ? 'volume' : 'thermal', thermal);
  $('#simulate').onclick = async () => {
    invalidate();
    const token = heatVersion,
      point = isPoint();
    if (point) {
      $('#simulate').disabled = true;
      $('#simulate').textContent = 'Solving 3D…';
    }
    try {
      const inputs = {
        inside: n('#insideC'),
        outside: n('#outsideC'),
        rsi: n('#rsi'),
        rse: n('#rse'),
        layers: [...stack.children].map(({ children: [name, mm, k] }) => ({
          name: name.value,
          mm: mm.valueAsNumber,
          k: k.valueAsNumber,
        })),
        bridgeMm: n('#strip'),
        bridgeK: n('#strip') ? n('#stripK') : null,
        bridgeLayer: n('#strip') ? Number.parseInt($('#stripLayer').value, 10) : -1,
      };
      if (point) inputs.bridgeHeight = inputs.bridgeMm ? n('#bridgeHeight') : 0;
      const { field, ...solution } = point
        ? await volume(inputs, () => token === heatVersion)
        : section(inputs);
      if (token !== heatVersion) return;
      const host = hosts[menu.value];
      const thickness = inputs.layers.reduce((s, l) => s + l.mm, 0);
      const mismatch = !!host?.assembly.thicknessMm && Math.abs(host.assembly.thicknessMm - thickness) > 1;
      const note =
        (host ? 'User section' : 'Example section') +
        ' · ' +
        fmt(thickness) +
        ' mm · ' +
        field.dx.length +
        ' × ' +
        field.dy.length +
        (point
          ? ' × ' +
            field.dz.length +
            ' cells · quarter symmetry · 1 m² panel · ' +
            solution.iterations +
            ' iterations. '
          : ' cells · 1 m strip. ') +
        (mismatch ? 'Layer sum differs from the measured panel. ' : '') +
        'Steady state. Idealized rectangular detail. Check the assumed shape and materials.';
      $('#solverInfo').textContent = note;
      metrics('#thermalValues', [
        ['Plain U · W/m²K', fmt(solution.u, 4)],
        ...(point
          ? [
              ['L₃D · W/K', fmt(solution.l3d, 5)],
              ['Extra χ · W/K', fmt(solution.chi, 6)],
              ['Heat flow · W', fmt(solution.watts)],
            ]
          : [
              ['L₂D · W/mK', fmt(solution.l2d, 4)],
              ['Extra ψ · W/mK', fmt(solution.psi, 4)],
              ['Heat flow · W/m', fmt(solution.wattsPerMetre)],
            ]),
        ['Cold spot inside · °C', fmt(solution.minInsideC, 2)],
        ['Warmest inside · °C', fmt(solution.maxInsideC, 2)],
      ]);
      thermal = { host: host ?? null, note, inputs, solution, field, ifcPanelSums: totals() };
      $('#slice').max = point ? field.dz.length - 1 : 0;
      $('#slice').value = 0;
      draw();
      verification.setPanel(thermal);
      $('#thermalSave').disabled = $('#heatOutput').hidden = false;
      $('#heatOutput').scrollIntoView({ block: 'nearest' });
    } catch (e) {
      if (token === heatVersion) error('#thermalError', e);
    } finally {
      if (token === heatVersion) {
        $('#simulate').disabled = false;
        $('#simulate').textContent = 'Solve heat flow →';
      }
    }
  };
  load();
  function resetAir() {
    air = null;
    version++;
    $('#airSave').disabled = $('#airOutput').hidden = true;
    $('#airError').textContent = '';
  }
  $('#airPanel').oninput = resetAir;
  $('#airUnits').onchange = () => {
    const us = $('#airUnits').value === 'us';
    $('#volumeUnit').textContent = us ? 'ft³' : 'm³';
    $('#flowUnit').textContent = us ? 'CFM' : 'm³/h';
    $('#readings').value = $('#volume').value = $('#loadTest').value = '';
    resetAir();
  };
  $('#loadTest').onchange = async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    event.target.value = '';
    resetAir();
    const token = version;
    $('#readings').value = '';
    try {
      if (file.size > 12000) throw Error('Use a CSV under 12 kB.');
      const text = await file.text();
      if (token !== version) return;
      readings(text);
      $('#readings').value = text;
    } catch (e) {
      if (token === version) error('#airError', e);
    }
  };
  $('#airSave').onclick = () => air && save('airtightness', air);
  $('#verify').onclick = () => {
    resetAir();
    try {
      const inputs = {
        reference: $('#testRef').value.trim(),
        units: $('#airUnits').value,
        volume: n('#volume'),
        target: n('#target'),
        points: readings($('#readings').value),
      };
      if (!inputs.reference) throw Error('Add a test reference so the readings are traceable.');
      const result = leakage(inputs);
      metrics('#airValues', [
        ['Flow at 50 Pa · ' + $('#flowUnit').textContent, fmt(result.q50)],
        ['ACH50', fmt(result.ach50, 5)],
        ['Against ' + inputs.target + ' ACH50', result.withinTarget ? 'Within target' : 'Above target'],
      ]);
      const note =
        (result.fit
          ? 'Power law · n ' + fmt(result.fit.exponent, 4) + ' · log R² ' + fmt(result.fit.r2, 5)
          : 'Single reading · no fit quality check') +
        '. Numerical comparison only. Verify test boundary, volume, corrections and instrument calibration with the field report.';
      air = { inputs, result, note };
      $('#method').textContent = note;
      $('#airSave').disabled = $('#airOutput').hidden = false;
      $('#airOutput').scrollIntoView({ block: 'nearest' });
    } catch (e) {
      error('#airError', e);
    }
  };
  return () => {
    version++;
    heatVersion++;
    verification.dispose();
    $('#performanceOpen').onclick = null;
    dialog.replaceWith(initial);
  };
}
