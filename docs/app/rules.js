const key = 'coordproof.rules.v1';
export function installRules($, node, resize, update, rules, envelope, setEnvelope) {
  const dialog = $('#ruleDialog'),
    tolerance = $('#tolerance');
  const allowed = new Set([...$('#inputs select').options].map((o) => o.value));
  const filters = () => [...document.querySelectorAll('#inputs select')].map((select) => select.value);
  function validMatrix(matrix, width) {
    if (matrix === undefined) return width <= 2;
    if (!Array.isArray(matrix) || matrix.length > 6) return false;
    const used = new Set(),
      pairs = new Set();
    for (const rule of matrix) {
      if (!Array.isArray(rule?.sides) || rule.sides.length !== 2) return false;
      const [a, b] = rule.sides;
      if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || a >= b || b >= width) return false;
      if (
        rule.limit != null &&
        !(
          Number.isFinite(rule.limit) &&
          rule.limit >= 0 &&
          rule.limit <= 10000 &&
          Number(rule.limit.toFixed(2)) === rule.limit
        )
      )
        return false;
      used.add(a).add(b);
      pairs.add(a + ',' + b);
    }
    return pairs.size === matrix.length && (width === 1 || used.size === width);
  }
  const valid = (r) =>
    r &&
    typeof r.name === 'string' &&
    r.name.trim() &&
    r.name.length <= 60 &&
    Array.isArray(r.classes) &&
    [1, 2, 3, 4].includes(r.classes.length) &&
    validMatrix(r.matrix, r.classes.length) &&
    r.classes.every((c) => allowed.has(c)) &&
    Number.isFinite(r.mm) &&
    r.mm >= 0 &&
    r.mm <= 10000 &&
    Number(r.mm.toFixed(2)) === r.mm;
  const summary = (r) =>
    (r.envelope === true
      ? 'Envelope · ' + r.classes.length + ' model(s)'
      : r.classes.map((c) => c || 'All supported').join(' × ')) +
    ' · Ignore ≤ ' +
    r.mm +
    ' mm' +
    (r.matrix?.length ? ' · ' + r.matrix.length + ' checks' : '');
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
        setEnvelope(r.envelope === true);
        resize(r.classes.length, r.matrix, r.classes);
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
    if (!validMatrix(rules(), filters().length) || $('#matrix input:enabled:invalid')) {
      $('#ruleNote').textContent = 'Check matrix limits and include each discipline.';
      return;
    }
    $('#ruleSummary').textContent = summary({
      envelope: envelope(),
      classes: filters(),
      matrix: rules(),
      mm: tolerance.valueAsNumber,
    });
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
    if (
      save([
        ...list,
        { name, envelope: envelope(), classes: filters(), matrix: rules(), mm: tolerance.valueAsNumber },
      ])
    )
      $('#ruleName').value = '';
  };
}
