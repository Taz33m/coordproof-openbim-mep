// A gap cannot be inferred from neighbouring geometry. Compare a second
// export locally in bounded chunks, then review that complete file afresh.
export async function checkCopy(damaged, copy) {
  if (!/\.ifc$/i.test(copy.name) || copy.size !== damaged.size)
    throw Error('Choose a matching .ifc backup with the same byte length.');
  let replaced = 0;
  const block = 2 ** 20;
  for (let offset = 0; offset < copy.size; offset += block) {
    const [a, b] = await Promise.all(
      [damaged, copy].map(
        async (file) => new Uint8Array(await file.slice(offset, offset + block).arrayBuffer()),
      ),
    );
    for (let i = 0; i < a.length; i++) {
      if (!b[i]) throw Error('This backup also has missing bytes.');
      if (a[i] === 0) replaced++;
      else if (a[i] !== b[i])
        throw Error('Surviving bytes differ. Use a separate review for a different export.');
    }
  }
  if (!replaced || replaced === copy.size) throw Error('Cannot verify the damaged region.');
  return { original: damaged.name, replacedBytes: replaced };
}

const verified = new WeakMap();
export function backups(data, slots, container, node, restart) {
  const positions = slots.flatMap((file, i) => (file ? [i] : []));
  data.models.forEach((model, i) => {
    const index = positions[i],
      file = slots[index];
    if (!file) return;
    model.backup = verified.get(file);
    if (!model.damaged) return;
    const label = node(
      'label',
      model.name + ' · Missing STEP bytes. Check a trusted backup of this exact export.',
    );
    const input = node('input');
    input.type = 'file';
    input.accept = '.ifc';
    const note = node('p', '');
    note.setAttribute('role', 'status');
    const run = node('button', 'Review backup');
    run.hidden = true;
    label.append(input);
    container.append(label, note, run);
    input.onchange = async () => {
      const copy = input.files[0];
      if (!copy) return;
      input.disabled = run.hidden = true;
      input.value = '';
      run.onclick = null;
      note.textContent = 'Comparing files locally…';
      try {
        const result = await checkCopy(file, copy);
        verified.set(copy, result);
        note.textContent =
          copy.name +
          ' matches outside ' +
          result.replacedBytes.toLocaleString() +
          ' erased bytes. Save any notes before starting a new review.';
        run.onclick = () => {
          const next = slots.slice();
          next[index] = copy;
          restart(next);
        };
        run.hidden = false;
      } catch (e) {
        note.textContent = e.message;
      } finally {
        input.disabled = false;
      }
    };
  });
}
