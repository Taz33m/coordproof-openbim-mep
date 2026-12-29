// Only dependency code is compiled. Pages serves the application modules directly.
import { build } from 'esbuild';
import { copyFile, mkdir, writeFile, chmod } from 'node:fs/promises';
const dir = '../docs/app/vendor';
await mkdir(dir, { recursive: true });
const modules = {
  geometry: `
    export {Box3,BufferAttribute,BufferGeometry,Color,DirectionalLight,
      DoubleSide,EdgesGeometry,HemisphereLight,LineBasicMaterial,
      InstancedMesh,LineSegments,Matrix4,Mesh,MeshStandardMaterial,PerspectiveCamera,Plane,Ray,
      Scene,Vector3,WebGLRenderer} from 'three';
    export {OrbitControls} from 'three/addons/controls/OrbitControls.js';
    export {MeshBVH} from 'three-mesh-bvh';`,
  archive: "export {zipSync, strToU8, unzipSync} from 'fflate';",
  ifc: "export {IfcAPI, LogLevel, IFCELEMENT, IFCPROJECT, REF, IFCCONNECTEDFACESET} from 'web-ifc';",
};
for (const [name, contents] of Object.entries(modules)) {
  const bundle = await build({
    write: false,
    stdin: { contents, resolveDir: process.cwd() },
    bundle: true,
    platform: 'browser',
    format: 'esm',
    target: 'es2022',
    minify: true,
    outfile: dir + '/' + name + '.js',
  });
  let code = bundle.outputFiles[0].text;
  if (name === 'geometry') {
    // Normalize whitespace in embedded GLSL for reproducible clean diffs.
    code = code.replace(/[ \t]+$/gm, '').replace(/^[ \t]+(?=\S)/gm, '');
  }
  if (name === 'ifc') {
    // Give Emscripten a dedicated in-memory home. Its Unix user directory
    // resembles a developer path to the public package preflight.
    const virtualHome = ['', 'home', 'web_user'].join('/');
    code = code.replaceAll(JSON.stringify(virtualHome), '"/web_ifc"');
  }
  await writeFile(dir + '/' + name + '.js', code);
}
for (const [file, target] of Object.entries({
  'fflate/LICENSE': 'fflate.txt',
  'web-ifc/web-ifc.wasm': 'web-ifc.wasm',
  'web-ifc/LICENSE.md': 'web-ifc.txt',
  'three/LICENSE': 'three.txt',
  'three-mesh-bvh/LICENSE': 'three-mesh-bvh.txt',
}))
  await copyFile('node_modules/' + file, dir + '/' + target);

await chmod(dir + '/web-ifc.wasm', 0o644);
