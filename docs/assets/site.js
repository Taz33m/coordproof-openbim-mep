const $ = (selector) => document.querySelector(selector);
const menu = $('.menu');
function closeMenu() {
  menu.setAttribute('aria-expanded', 'false');
}
menu.onclick = () =>
  menu.setAttribute('aria-expanded', String(menu.getAttribute('aria-expanded') !== 'true'));
document.addEventListener('click', (e) => {
  if (!menu.contains(e.target)) closeMenu();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
    closeMenu();
    menu.focus();
  }
});
for (const button of document.querySelectorAll('[data-filter]')) {
  button.onclick = () => {
    const { filter } = button.dataset;
    for (const target of document.querySelectorAll('[data-filter]'))
      target.setAttribute('aria-pressed', String(button === target));
    for (const pair of document.querySelectorAll('.pair'))
      pair.hidden = filter !== 'all' && !pair.classList.contains(filter);
  };
}
const copy = $('#copycode');
let message;
copy.onclick = async () => {
  const code = $('pre code');
  try {
    await navigator.clipboard.writeText(code.textContent);
    $('#copycode span').textContent = 'Copied';
  } catch {
    const selection = window.getSelection();
    selection.selectAllChildren(code);
    $('#copycode span').textContent = 'Selected';
  }
  clearTimeout(message);
  message = setTimeout(() => ($('#copycode span').textContent = 'Copy'), 2400);
};
const dialog = $('dialog'),
  movie = $('video');
$('#film').onclick = (e) => {
  if (!dialog.showModal) return;
  e.preventDefault();
  dialog.showModal();
  movie.currentTime = 0;
  movie.play().catch(() => {
    /* Native play control remains available. */
  });
};
$('.movie-bar button').onclick = () => dialog.close();
dialog.onclick = (e) => {
  if (e.target === dialog) dialog.close();
};
dialog.onclose = () => movie.pause();

async function viewer() {
  const canvas = $('#plant');
  const { createPlant } = await import('./plant.js');
  const draw = createPlant(canvas);
  if (!draw) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const buttons = document.querySelectorAll('[data-rev]');
  const defaults = { yaw: 0.59, pitch: 0.51, revision: 1 };
  const camera = { ...defaults };
  const state = { ...defaults };
  let frame, drag;
  const note = $('.note');
  function paint() {
    const project = draw(camera);
    const [x, y] = project([
      1.2 + camera.revision * 2.95,
      0.78 - 0.13 * camera.revision,
      1.46 - 1.06 * camera.revision,
    ]);
    const stage = $('.stage');
    const end = (note.offsetLeft / stage.offsetWidth) * 1000;
    const sx = x * 1000,
      sy = y * 825;
    $('#contact').setAttribute('cx', sx);
    $('#contact').setAttribute('cy', sy);
    $('#leader').setAttribute(
      'd',
      'M' + sx + ' ' + sy + ' L' + Math.min(end - 35, sx + Math.abs(sy - 701)) + ' 701 H' + end,
    );
  }
  function animate() {
    frame = null;
    let go = false;
    for (const key of Object.keys(state)) {
      const d = state[key] - camera[key];
      if (reduced.matches || Math.abs(d) < 0.0008) camera[key] = state[key];
      else {
        camera[key] += d * (key === 'revision' ? 0.105 : 0.24);
        go = true;
      }
    }
    paint();
    if (go) request();
  }
  function request() {
    if (!frame) frame = requestAnimationFrame(animate);
  }
  function reset() {
    state.yaw = defaults.yaw;
    state.pitch = defaults.pitch;
    request();
  }
  function move(yaw, pitch) {
    state.yaw = Math.max(-1.5, Math.min(1.5, yaw));
    state.pitch = Math.max(0.24, Math.min(0.85, pitch));
    request();
  }
  for (const button of buttons) {
    button.onclick = () => {
      state.revision = Number(button.dataset.rev);
      for (const target of buttons) target.setAttribute('aria-pressed', String(button === target));
      const status = state.revision ? 'new' : 'resolved';
      note.href = 'revision-review.html#' + status;
      note.querySelector('span').textContent = state.revision ? 'New clash' : 'Resolved';
      reset();
    };
  }
  canvas.onpointerdown = (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    drag = { x: e.clientX, y: e.clientY, ...state };
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = (e) => {
    if (!drag || !canvas.hasPointerCapture(e.pointerId)) return;
    move(drag.yaw - (e.clientX - drag.x) * 0.008, drag.pitch + (e.clientY - drag.y) * 0.004);
  };
  canvas.onlostpointercapture = () => {
    drag = null;
  };
  canvas.onkeydown = (e) => {
    if (e.key === 'Home') reset();
    else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      move(
        state.yaw + (e.key === 'ArrowLeft' ? 0.15 : e.key === 'ArrowRight' ? -0.15 : 0),
        state.pitch + (e.key === 'ArrowUp' ? 0.1 : e.key === 'ArrowDown' ? -0.1 : 0),
      );
    } else return;
    e.preventDefault();
  };
  $('.reset').onclick = reset;
  canvas.addEventListener('webglcontextlost', () => {
    $('#fallback').hidden = false;
    canvas.hidden = true;
    $('figcaption').hidden = true;
    note.href = 'revision-review.html#new';
    note.querySelector('span').textContent = 'New clash';
  });
  paint();
  $('#fallback').hidden = true;
  canvas.hidden = false;
  $('figcaption').hidden = false;
  new ResizeObserver(request).observe($('.stage'));
}
viewer().catch(() => {
  /* The static room and the report link also work without WebGL. */
});

// Miniature isometric diagrams with the same ordered screen as the room.
function diagram(canvas, index) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const bit = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  const hues = [
    ['#122b61', '#409aff', '#a4d9ff'],
    ['#272f3d', '#8493a8', '#eff3f4'],
    ['#923c16', '#ff8929', '#ffcf84'],
  ];
  // Cache one four-pixel-wide strip per shade. Repeat horizontally to
  // retain the vertical falloff and the pixel alignment across faces.
  const patterns = new Map();
  function shade(k, t) {
    const key = k + '/' + t;
    if (patterns.has(key)) return patterns.get(key);
    const [lo, mid, hi] = hues[k];
    const tile = document.createElement('canvas');
    tile.width = 4;
    tile.height = canvas.height;
    const brush = tile.getContext('2d');
    if (!brush) return mid;
    brush.fillStyle = t >= 1 ? mid : lo;
    brush.fillRect(0, 0, 4, tile.height);
    brush.fillStyle = t >= 1 ? hi : mid;
    for (let y = 0; y < tile.height; y++) {
      const threshold = 16 * ((t % 1) + 0.15 - y * 0.0028);
      for (let x = 0; x < 4; x++) {
        if (bit[(y % 4) * 4 + x] < threshold) brush.fillRect(x, y, 1, 1);
      }
    }
    const pattern = ctx.createPattern(tile, 'repeat-x') || mid;
    patterns.set(key, pattern);
    return pattern;
  }
  function face(points, k, t) {
    ctx.beginPath();
    for (const [x, y] of points) ctx.lineTo(x, y);
    ctx.closePath();
    ctx.fillStyle = shade(k, t);
    ctx.fill();
  }
  function block(x, y, w, d, h, k) {
    const a = [x, y],
      b = [x + w, y - w / 2],
      c = [x + w - d, y - (w + d) / 2],
      e = [x - d, y - d / 2];
    const raise = ([x, y]) => [x, y - h];
    face([a, b, raise(b), raise(a)], k, 0.56);
    face([a, e, raise(e), raise(a)], k, 0.92);
    face([a, b, c, e].map(raise), k, 1.47);
  }
  if (index === 0) {
    block(108, 100, 49, 49, 5, 1);
    block(108, 83, 49, 49, 6, 0);
    block(108, 65, 49, 49, 6, 1);
    block(112, 52, 18, 22, 8, 0);
    block(88, 41, 18, 6, 9, 0);
  } else if (index === 1) {
    block(106, 96, 44, 44, 4, 1);
    block(104, 78, 28, 48, 20, 0);
    block(117, 86, 28, 28, 25, 2);
    block(135, 62, 23, 56, 16, 0);
  } else {
    block(110, 98, 45, 48, 9, 0);
    block(110, 82, 45, 48, 5, 1);
    block(110, 69, 45, 48, 4, 1);
    block(91, 52, 31, 5, 2, 0);
    block(102, 58, 31, 5, 2, 0);
    block(113, 63, 19, 5, 2, 2);
  }
}
document.querySelectorAll('.diagram').forEach(diagram);
