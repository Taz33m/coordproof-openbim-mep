const key = 'coordproof.rules.v1';
export function installRules($, node, switchMode, update) {
  const dialog = $('#ruleDialog'),
    tolerance = $('#tolerance');
  const allowed = new Set([...$('#inputs select').options].map((o) => o.value));
  const filters = () => [...document.querySelectorAll('#inputs select')].map((select) => select.value);
  const valid = (r) =>
    r &&
    typeof r.name === 'string' &&
    r.name.trim() &&
    r.name.length <= 60 &&
    Array.isArray(r.classes) &&
    [1, 2].includes(r.classes.length) &&
    r.classes.every((c) => allowed.has(c)) &&
    Number.isFinite(r.mm) &&
    r.mm >= 0 &&
    r.mm <= 10000 &&
    Number(r.mm.toFixed(2)) === r.mm;
  const summary = (r) =>
    r.classes.map((c) => c || 'All supported').join(' × ') + ' · Ignore ≤ ' + r.mm + ' mm';
  let list = [];
  const message = (text) => ($('#ruleMessage').textContent = text);
  function save(next) {
    try {
      localStorage.setItem(key, JSON.stringify(next));
      list = next;
      render();
      message('');
      return true;
    } catch {
      message('This browser blocked saving rules. Comparisons still work.');
    }
  }
  function render() {
    const target = $('#saved');
    target.replaceChildren();
    for (const r of list) {
      const row = node('div', null, 'savedRule');
      const load = node('button', r.name);
      load.append(node('small', summary(r)));
      load.onclick = () => {
        switchMode(r.classes.length === 2);
        document.querySelectorAll('#inputs select').forEach((el, i) => (el.value = r.classes[i]));
        tolerance.value = r.mm;
        update();
        $('#ruleNote').textContent = r.name + ' applied. Check the selected files.';
        dialog.close();
      };
      const remove = node('button', 'Delete');
      remove.setAttribute('aria-label', 'Delete ' + r.name);
      remove.onclick = () => save(list.filter((other) => other !== r));
      row.append(load, remove);
      target.append(row);
    }
  }
  $('#rules').onclick = () => {
    if (!tolerance.reportValidity()) return;
    $('#ruleSummary').textContent = summary({ classes: filters(), mm: tolerance.valueAsNumber });
    $('#ruleName').value = '';
    list = [];
    message('');
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? '[]');
      if (Array.isArray(saved)) list = saved.filter(valid).slice(0, 50);
    } catch {
      message('Saved rules could not be read in this browser.');
    }
    render();
    dialog.showModal();
  };
  $('#saveRule').onclick = () => {
    const name = $('#ruleName').value.trim();
    if (!name) return message('Enter a rule name.');
    if (list.some((r) => r.name.toLowerCase() === name.toLowerCase()))
      return message('Use another name or delete the existing rule first.');
    if (list.length >= 50) return message('Delete a rule before saving another.');
    if (save([...list, { name, classes: filters(), mm: tolerance.valueAsNumber }])) $('#ruleName').value = '';
  };
}
