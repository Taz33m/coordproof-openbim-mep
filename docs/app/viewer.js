import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  EdgesGeometry,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshStandardMaterial,
  OrbitControls,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderer,
} from './vendor/geometry.js';

// One draw call for the surroundings, plus two highlighted meshes.
// Keep original geometry on the CPU so switching revisions is reversible.
function merge(items) {
  let vertices = 0,
    faces = 0;
  for (const item of items)
    for (const part of item.parts) {
      vertices += part.positions.length;
      faces += part.indices.length;
    }
  const positions = new Float32Array(vertices),
    indices = new Uint32Array(faces);
  let v = 0,
    f = 0;
  for (const item of items)
    for (const part of item.parts) {
      positions.set(part.positions, v);
      for (const index of part.indices) indices[f++] = index + v / 3;
      v += part.positions.length;
    }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setIndex(new BufferAttribute(indices, 1));
  geometry.computeBoundingBox();
  return geometry;
}

export function createViewer(host, onLoss) {
  const scene = new Scene(),
    camera = new PerspectiveCamera(38, 1, 0.001, 10000);
  const renderer = new WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const canvas = renderer.domElement;
  host.append(canvas);
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', 'IFC model. Arrow keys orbit, plus and minus zoom, Home fits the model.');
  canvas.addEventListener('webglcontextlost', onLoss);
  const controls = new OrbitControls(camera, canvas);
  controls.zoomToCursor = true;
  const sun = new DirectionalLight(0xfff5e7, 2.2);
  sun.position.set(3, 8, 5);
  const rim = new DirectionalLight(0x93cfff, 2);
  rim.position.set(-4, 2, -4);
  scene.add(new HemisphereLight(0xf5faff, 0x9badcf, 1.7), sun, rim);
  const solids = [],
    focus = new Box3(),
    all = new Box3();
  let frame,
    full = false;
  function redraw() {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        renderer.render(scene, camera);
      });
  }
  controls.addEventListener('change', redraw);
  function clear() {
    for (const mesh of solids) {
      scene.remove(mesh);
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    solids.length = 0;
    focus.makeEmpty();
    all.makeEmpty();
  }
  function add(mesh) {
    solids.push(mesh);
    scene.add(mesh);
  }
  function layer(items, color, highlight, ghost) {
    if (!items.length) return;
    const geometry = merge(items);
    all.union(geometry.boundingBox);
    if (highlight) focus.union(geometry.boundingBox);
    const material = new MeshStandardMaterial({
      color: new Color(color),
      side: DoubleSide,
      flatShading: true,
      roughness: 0.74,
      transparent: ghost,
      opacity: ghost ? 0.12 : 1,
      depthWrite: !ghost,
    });
    const mesh = new Mesh(geometry, material);
    add(mesh);
    if (highlight && geometry.index.count < 150000) {
      const edges = new LineSegments(
        new EdgesGeometry(geometry, 28),
        new LineBasicMaterial({ color, transparent: true, opacity: 0.52, depthTest: false }),
      );
      edges.renderOrder = 2;
      add(edges);
    }
  }
  function fit(overview = false) {
    full = overview;
    const box = full || focus.isEmpty() ? all : focus;
    if (box.isEmpty()) return;
    const center = box.getCenter(new Vector3());
    const radius = Math.max(0.001, box.getSize(new Vector3()).length() / 2);
    const distance = (radius * 3.4) / Math.min(1, camera.aspect);
    camera.near = distance / 2500;
    camera.far = Math.max(distance * 100, all.getSize(new Vector3()).length() * 5);
    camera.updateProjectionMatrix();
    camera.position.set(0.85, 0.71, 1.25).setLength(distance).add(center);
    controls.target.copy(center);
    controls.minDistance = distance / 250;
    controls.maxDistance = camera.far / 2;
    controls.update();
    redraw();
  }
  function resize() {
    if (!host.clientWidth || !host.clientHeight) return;
    camera.aspect = host.clientWidth / host.clientHeight;
    renderer.setSize(host.clientWidth, host.clientHeight);
    camera.updateProjectionMatrix();
    fit(full);
  }
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();
  canvas.onkeydown = (e) => {
    const d = 0.13;
    if (e.key === 'Home') fit(true);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
      controls.rotateLeft(e.key === 'ArrowLeft' ? d : -d);
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') controls.rotateUp(e.key === 'ArrowUp' ? d : -d);
    else if (['+', '=', '-'].includes(e.key))
      camera.position
        .sub(controls.target)
        .multiplyScalar(e.key === '-' ? 1.2 : 0.82)
        .add(controls.target);
    else return;
    e.preventDefault();
    controls.update();
  };
  return {
    fit,
    show(items, pair, isolated, reframe) {
      clear();
      const selected = pair.filter(Boolean);
      if (!isolated || !selected.length)
        layer(
          items.filter((i) => !selected.includes(i)),
          0x97abbf,
          false,
          !!selected.length,
        );
      if (pair[0]) layer([pair[0]], 0x247afb, true, false);
      if (pair[1]) layer([pair[1]], 0xff8026, true, false);
      if (reframe || focus.isEmpty()) fit();
      redraw();
    },
    dispose() {
      observer.disconnect();
      cancelAnimationFrame(frame);
      controls.dispose();
      clear();
      renderer.dispose();
      canvas.removeEventListener('webglcontextlost', onLoss);
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
