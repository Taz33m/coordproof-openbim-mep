import { testCell, importEnergy, wallNames, wallVariant } from './energyplus.js';
import { measurements, verifyField } from './field.js';

export function verificationView({ $, n, fmt, metrics, save, download, hosts, menu }) {
  let energy,
    run,
    thermal,
    field,
    energyVersion = 0,
    fieldVersion = 0,
    reference;
  const hostMenu = $('#fieldHost');
  for (const option of menu.options) if (option.value !== 'example') hostMenu.append(option.cloneNode(true));
  const message = (id, value) => ($(id).textContent = value);

  let model,
    modelVersion = 0;
  $('#epModel').onchange = async (event) => {
    const token = ++modelVersion;
    const file = event.target.files[0];
    model = null;
    $('#wallSelection').hidden = true;
    $('#epWall').replaceChildren();
    message('#modelError', '');
    if (!file) return;
    try {
      if (file.size > 32e6) throw Error('Choose an epJSON model under 32 MB.');
      const text = await file.text();
      if (token !== modelVersion) return;
      const data = JSON.parse(text);
      const names = wallNames(data);
      const select = $('#epWall');
      select.add(new Option('Select wall…', ''));
      for (const name of names) select.add(new Option(name, name));
      model = data;
      $('#wallSelection').hidden = false;
    } catch (e) {
      if (token === modelVersion) message('#modelError', e.message);
    }
  };
  $('#epApply').onclick = () => {
    message('#modelError', '');
    try {
      const variant = wallVariant(model, $('#epWall').value, thermal, n('#cellArea'), n('#cellCount'));
      download('coordproof-variant.epJSON', JSON.stringify(variant, null, 2), 'application/json');
    } catch (e) {
      message('#modelError', e.message);
    }
  };
  function resetEnergy() {
    energyVersion++;
    energy = run = null;
    $('#energyRun').hidden = $('#energyOutput').hidden = true;
    $('#energyFile').value = '';
    message('#energyError', '');
  }
  for (const id of ['#cellArea', '#cellCount', '#period']) $(id).oninput = resetEnergy;
  $('#exportCell').onclick = () => {
    resetEnergy();
    try {
      const cell = testCell(thermal, n('#cellArea'), n('#cellCount'), $('#period').value === 'year');
      run = cell.run;
      const filename = run.id + '.epJSON';
      download(filename, JSON.stringify(cell.epJSON, null, 2), 'application/json');
      message(
        '#energyCommand',
        'Equivalent U ' +
          fmt(run.u, 5) +
          ' W/m²K. Run locally' +
          (run.annual ? ' with your weather file in place of weather.epw' : '') +
          '. Keep this tab open.\nenergyplus -d ' +
          run.id +
          (run.annual ? ' -w weather.epw' : '') +
          ' ' +
          filename,
      );
      $('#energyRun').hidden = false;
    } catch (e) {
      message('#energyError', e.message);
    }
  };
  $('#energyFile').onchange = async (event) => {
    const file = event.target.files[0];
    const token = ++energyVersion;
    energy = null;
    $('#energyOutput').hidden = true;
    message('#energyError', '');
    if (!file || !run) return;
    try {
      if (file.size > 8e6) throw Error('Use an EnergyPlus CSV under 8 MB.');
      const text = await file.text();
      if (token !== energyVersion) return;
      const result = importEnergy(text, run);
      const { host, inputs, solution } = thermal;
      energy = {
        host,
        inputs,
        solution,
        run,
        result,
        source: file.name,
        model: 'EnergyPlus 26.2 equivalent wall test cell',
      };
      metrics('#energyValues', [
        ['Hours', result.hours],
        ['Ideal heat · kWh', fmt(result.heatingKWh)],
        ['Ideal cool · kWh', fmt(result.coolingKWh)],
        ['Net into cell · kWh', fmt(result.netIntoCellKWh)],
        ['Peak |flow| · W', fmt(result.peakAbsW)],
        ['Min surface · °C', fmt(result.minInsideC)],
      ]);
      $('#energyOutput').hidden = false;
      $('#energyOutput').scrollIntoView({ block: 'nearest' });
    } catch (e) {
      if (token === energyVersion) message('#energyError', e.message);
    }
  };
  $('#energySave').onclick = () => energy && save('energyplus', energy);

  function resetField() {
    fieldVersion++;
    field = null;
    $('#fieldOutput').hidden = $('#fieldSave').disabled = true;
    message('#fieldError', '');
  }
  $('#fieldPanel').oninput = resetField;
  $('#referenceU').oninput = () => {
    reference = null;
  };
  hostMenu.onchange = () => {
    reference = null;
    $('#referenceU').value = hosts[hostMenu.value]?.assembly.u ?? '';
    resetField();
  };
  $('#usePanel').onclick = () => {
    hostMenu.value = menu.value;
    reference = { inputs: thermal.inputs, u: thermal.solution.u };
    $('#referenceU').value = reference.u;
    resetField();
  };
  $('#inspect').onclick = async () => {
    resetField();
    const token = fieldVersion;
    try {
      const host = hosts[hostMenu.value] ?? null;
      const observation = {
        reference: $('#fieldRef').value.trim(),
        observer: $('#observer').value.trim(),
        date: $('#fieldDate').value,
        condition: $('#condition').value,
        findings: $('#findings').value.trim(),
      };
      if (!observation.reference || !observation.observer || !observation.date || !observation.findings)
        throw Error('Enter the reference, observer, date and findings.');
      const file = $('#logger').files[0];
      let logger = null,
        result = null;
      if (file) {
        if (file.size > 5e6) throw Error('Use a logger CSV under 5 MB.');
        const csv = await file.text();
        if (token !== fieldVersion) return;
        const expected = $('#referenceU').value ? n('#referenceU') : null,
          tolerance = n('#fieldTolerance');
        result = verifyField(measurements(csv), expected, tolerance);
        logger = { source: file.name, csv, expected, tolerance, solvedReference: reference ?? null };
      }
      const stats = [['Observation', observation.condition]];
      if (result)
        stats.push(
          ['Logger check', result.status],
          ['Valid samples', result.valid],
          ['Apparent U · W/m²K', result.u == null ? '—' : fmt(result.u, 4)],
          ['Mean ΔT · K', fmt(result.meanDeltaK)],
          ['Deviation', result.deviationPct == null ? '—' : fmt(result.deviationPct, 2) + '%'],
        );
      metrics('#fieldValues', stats);
      const note =
        (host ? host.revision + ' · ' + host.id : 'Independent report') +
        '\n' +
        (result
          ? result.first + ' – ' + result.last + ' · ' + result.hours + ' h\n' + result.reasons.join(' · ')
          : 'Site observation only. No heat-flow evidence supplied.');
      message('#fieldNote', note);
      field = { host, observation, logger, result, note, ...(host ? {} : { projects: [], partial: null }) };
      $('#fieldOutput').hidden = $('#fieldSave').disabled = false;
      $('#fieldOutput').scrollIntoView({ block: 'nearest' });
    } catch (e) {
      if (token === fieldVersion) message('#fieldError', e.message);
    }
  };
  $('#fieldSave').onclick = () => field && save('field', field);
  return {
    setPanel(panel) {
      resetEnergy();
      if (reference) {
        reference = null;
        $('#referenceU').value = '';
        resetField();
        message('#fieldError', 'The solved panel changed. Choose a new reference before comparing.');
      }
      thermal = panel;
      $('#epApply').disabled = $('#exportCell').disabled = !panel;
      $('#usePanel').disabled = !panel?.host;
      $('#cellArea').value = panel?.host?.assembly.areaM2 ?? (panel && !panel.host ? 1 : '');
      $('#cellCount').value = panel?.inputs.bridgeMm ? 1 : 0;
      message('#cellUnits', panel?.field.dz ? 'Point count' : 'Strip length · m');
      message(
        '#energySource',
        panel
          ? (panel.host ? panel.host.revision + ' · ' + panel.host.id : 'Illustrative section') +
              ' · Plain U ' +
              fmt(panel.solution.u, 4) +
              ' W/m²K · ' +
              panel.inputs.inside +
              ' °C inside'
          : 'Solve a section or panel in Heat flow first.',
      );
    },
    dispose() {
      energyVersion++;
      fieldVersion++;
      modelVersion++;
    },
  };
}
