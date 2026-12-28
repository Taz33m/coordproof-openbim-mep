// Stylized mechanical room in metres. X east, Y north, Z up.
// Equipment and cabinet envelopes follow the example projects. Pipe fittings,
// cooling fins and frame details are illustrative, never clash-test inputs.
const steel = 0,
  blue = 1,
  orange = 2,
  iron = 3,
  chalk = 4;
const X = [1, 0, 0],
  Y = [0, 1, 0],
  Z = [0, 0, 1],
  tau = Math.PI * 2;
const cross = ([a, b, c], [d, e, f]) => [b * f - c * e, c * d - a * f, a * e - b * d];
const unit = (v) => v.map((x) => x / Math.hypot(...v));
const add = (a, b, s = 1) => a.map((v, i) => v + s * b[i]);
function room() {
  const data = [];
  let moving = 0;
  function quad(a, b, c, d, n, m, nb = n, nc = n, nd = n) {
    for (const [p, v] of [
      [a, n],
      [b, nb],
      [c, nc],
      [a, n],
      [c, nc],
      [d, nd],
    ])
      data.push(...p, ...v, m, moving);
  }
  function box(x, y, z, w, d, h, m = steel) {
    const p = [x, y, z],
      sides = [
        [w, 0, 0],
        [0, d, 0],
        [0, 0, h],
      ];
    for (let i = 0; i < 3; i++) {
      const a = sides[i],
        b = sides[(i + 1) % 3],
        c = sides[(i + 2) % 3];
      for (const sign of [1, -1]) {
        const o = sign === 1 ? add(p, a) : p;
        quad(
          o,
          add(o, b),
          add(add(o, b), c),
          add(o, c),
          unit(a).map((v) => v * sign),
          m,
        );
      }
    }
  }
  function pipe(p, q, r, m = steel, count = 24) {
    const axis = unit(add(q, p, -1)),
      u = unit(cross(axis, Math.abs(axis[2]) > 0.8 ? Y : Z)),
      v = cross(axis, u);
    const at = (t) => u.map((k, i) => k * Math.cos(t) + v[i] * Math.sin(t));
    for (let j = 0; j < count; j++) {
      const a = at((j * tau) / count),
        b = at(((j + 1) * tau) / count);
      const s = add(p, a, r),
        t = add(p, b, r),
        f = add(q, a, r),
        g = add(q, b, r);
      quad(s, t, g, f, a, m, b, b, a);
      quad(
        s,
        t,
        p,
        p,
        axis.map((x) => -x),
        m,
      );
      quad(f, g, q, q, axis, m);
    }
  }
  function drum(p, d, l, r, m = steel, n = 24) {
    pipe(p, add(p, d, l), r, m, n);
  }
  function bend(p, a, b, r, thick, m) {
    // Quarter torus from direction a to b, with continuous radial normals.
    const side = cross(a, b);
    function knot(i, j) {
      const t = (i * tau) / 40,
        phi = (j * tau) / 20;
      const out = a.map((k, h) => Math.sin(t) * k - Math.cos(t) * b[h]);
      const normal = out.map((k, h) => k * Math.cos(phi) + side[h] * Math.sin(phi));
      return [add(add(p, out, r), normal, thick), normal];
    }
    for (let i = 0; i < 10; i++)
      for (let j = 0; j < 20; j++) {
        const [s, n] = knot(i, j),
          [t, o] = knot(i + 1, j),
          [f, u] = knot(i + 1, j + 1),
          [g, v] = knot(i, j + 1);
        quad(s, t, f, g, n, m, o, u, v);
      }
  }
  function run(path, r, m, elbow = 0.25) {
    let start = path[0];
    for (let i = 1; i < path.length; i++) {
      const corner = path[i];
      if (i === path.length - 1) {
        pipe(start, corner, r, m);
        break;
      }
      const a = unit(add(corner, start, -1)),
        b = unit(add(path[i + 1], corner, -1));
      const end = add(corner, a, -elbow);
      pipe(start, end, r, m);
      bend(add(end, b, elbow), a, b, elbow, r, m);
      start = add(corner, b, elbow);
    }
  }
  function flange(p, dir, r, m) {
    drum(p, dir, 0.11, r * 1.37, m);
    drum(add(p, dir, 0.045), dir, 0.02, r * 1.4, iron);
    const u = dir === X ? Y : X,
      v = cross(dir, u);
    for (let j = 0; j < 8; j++) {
      const s = add(
        add(add(p, dir, -0.013), u, Math.sin((j * tau) / 8) * r * 1.18),
        v,
        Math.cos((j * tau) / 8) * r * 1.18,
      );
      drum(s, dir, 0.14, 0.015, chalk, 6);
    }
  }
  function fan(p, r, front = false) {
    const dir = front ? [0, -1, 0] : Z;
    drum(p, dir, 0.045, r, chalk, 40);
    drum(p, dir, 0.052, r * 0.93, iron, 40);
    drum(p, dir, 0.086, r * 0.22, steel);
    for (let i = 0; i < 10; i++) {
      const t = (tau * i) / 10,
        arm = [Math.cos(t), front ? 0 : Math.sin(t), front ? Math.sin(t) : 0];
      const s = add(p, dir, 0.068);
      pipe(add(s, arm, r * 0.23), add(s, arm, r * 0.82), 0.014, steel, 6);
    }
    for (let j = 1; j <= 3; j++)
      drum(add(p, dir, 0.053), dir, 0.007 * j, r * (0.92 - 0.15 * j), j % 2 ? steel : iron, 36);
  }
  // Sectioned plinth, perimeter frame and grating.
  box(0.18, 0.17, 0.02, 5.64, 3.85, 0.12, iron);
  box(0.12, 0.12, 0.14, 5.76, 3.94, 0.086, steel);
  box(0.23, 0.23, 0.226, 5.54, 3.72, 0.018, iron);
  for (let i = 0; i < 15; i++) box(0.25 + i * 0.37, 0.25, 0.246, 0.35, 3.66, 0.014, steel);
  for (let i = 0; i < 9; i++) box(0.34 + i * 0.62, 0.1, 0.035, 0.23, 0.025, 0.057, steel);
  for (let i = 0; i < 7; i++) box(5.82, 0.24 + i * 0.54, 0.04, 0.02, 0.22, 0.04, steel);
  // AHU on isolators with filter doors and front louvers.
  box(0.65, 0.58, 0.25, 1.8, 1.1, 0.11, iron);
  box(0.85, 0.78, 0.36, 1.5, 0.85, 1.1, steel);
  for (const x of [0.84, 1.56, 2.29]) box(x, 0.73, 0.36, 0.074, 0.97, 1.14, chalk);
  for (const z of [0.36, 1.42]) box(0.82, 0.73, z, 1.56, 0.95, 0.084, steel);
  for (const x of [0.96, 1.68]) {
    box(x, 0.75, 0.53, 0.55, 0.05, 0.8, iron);
    for (let i = 0; i < 14; i++) box(x, 0.7, 0.535 + i * 0.056, 0.55, 0.092, 0.021, steel);
  }
  fan([1.245, 1.2, 1.46], 0.32);
  fan([1.94, 1.2, 1.46], 0.32);
  box(2.35, 0.85, 0.5, 0.026, 0.68, 0.84, iron);
  for (let i = 0; i < 12; i++) box(2.385, 0.9 + i * 0.05, 0.53, 0.023, 0.018, 0.78, steel);
  // Supply and return ductwork, standing seams and exhaust terminal.
  box(0.61, 2.66, 0.26, 4.8, 1.02, 0.22, iron);
  box(0.72, 2.78, 0.48, 1.23, 0.86, 1.68, steel);
  box(0.72, 2.8, 2, 4.55, 0.8, 0.66, steel);
  for (let x = 0.68; x < 5.27; x += 0.63) box(x, 2.765, 1.97, 0.054, 0.88, 0.73, chalk);
  box(0.695, 2.75, 2.62, 4.57, 0.054, 0.05, chalk);
  box(5.27, 2.79, 1.99, 0.056, 0.83, 0.69, chalk);
  box(5.33, 2.81, 2.02, 0.02, 0.78, 0.63, iron);
  for (let j = 0; j < 10; j++) box(5.35, 2.86, 2.035 + j * 0.062, 0.036, 0.68, 0.018, steel);
  for (const x of [1.37, 2.68, 4.55]) {
    box(x, 2.7, 0.32, 0.077, 0.095, 1.67, steel);
    box(x, 3.63, 0.33, 0.076, 0.08, 1.74, steel);
    box(x - 0.04, 2.61, 1.91, 0.16, 1.16, 0.075, iron);
    box(x - 0.06, 2.66, 0.3, 0.2, 0.21, 0.17, iron);
  }
  for (let j = 0; j < 15; j++) box(0.8, 2.735, 0.58 + j * 0.083, 1.06, 0.055, 0.043, iron);
  // Pump set and two ribbed motor casings.
  box(3.6, 0.65, 0.22, 1.4, 0.8, 0.18, iron);
  for (const y of [0.64, 1.39]) box(3.58, y, 0.35, 1.48, 0.072, 0.08, chalk);
  for (const y of [0.88, 1.24]) {
    box(3.94, y - 0.13, 0.4, 0.92, 0.26, 0.09, blue);
    drum([4.01, y, 0.64], X, 0.83, 0.152, steel);
    for (let i = 0; i < 8; i++) drum([4.31 + i * 0.058, y, 0.64], X, 0.028, 0.18, iron);
    drum([4.84, y, 0.64], X, 0.08, 0.152, blue);
    drum([4.92, y, 0.64], X, 0.035, 0.091, chalk);
    drum([4.17, y, 0.66], Z, 0.34, 0.084, blue);
  }
  // A bank of flanged blue lines with smooth elbows.
  for (let i = 0; i < 2; i++) {
    const x = 0.74 + i * 0.49,
      y = 1.89 + i * 0.49,
      z = 2.27 + i * 0.48,
      e = 4.72 + i * 0.55;
    run(
      [
        [x, y, 0.32],
        [x, y, z],
        [e, y, z],
        [e, y, 0.41],
      ],
      0.148,
      blue,
      0.32,
    );
    for (const u of [x + 0.62, 2.95, e - 0.7]) flange([u, y, z], X, 0.15, blue);
    flange([e, y, 1.32], Z, 0.15, steel);
    flange([x, y, 0.9], Z, 0.15, blue);
    drum([e, y, 0.26], Z, 0.26, 0.205, iron);
    drum([2.42, y, z], Z, 0.34, 0.1, blue);
    drum([2.42, y, z + 0.33], Z, 0.055, 0.164, steel);
    drum([2.42, y, z + 0.38], Z, 0.116, 0.043, chalk);
    drum([2.42, y, z + 0.48], Z, 0.04, 0.18, blue);
    drum([2.42, y, z + 0.51], Z, 0.046, 0.06, steel);
  }
  run(
    [
      [1.68, 1.57, 0.86],
      [1.68, 2.58, 0.86],
      [5.4, 2.58, 0.86],
      [5.4, 1.18, 0.86],
      [4.43, 1.18, 0.86],
    ],
    0.095,
    blue,
    0.21,
  );
  // Valve tower with a pressure gauge and relief line.
  const cx = 3,
    cy = 1.46;
  drum([cx, cy, 0.27], Z, 0.12, 0.36, iron);
  drum([cx, cy, 0.38], Z, 1.05, 0.28, steel, 44);
  for (const z of [0.45, 1.31]) drum([cx, cy, z], Z, 0.058, 0.312, chalk);
  drum([cx, cy, 1.43], Z, 0.08, 0.248, steel);
  drum([cx, cy, 1.5], Z, 0.11, 0.123, blue);
  drum([cx, cy, 1.6], Z, 0.18, 0.038, chalk);
  drum([cx, cy, 1.78], Y, 0.066, 0.165, iron);
  drum([cx, cy - 0.01, 1.78], Y, 0.012, 0.134, chalk);
  pipe([cx, cy - 0.02, 1.78], [cx + 0.072, cy - 0.02, 1.86], 0.015, iron);
  // Cabinet locations from examples/revisions. GPU moves the whole group.
  moving = 1;
  box(0.4, 0.7, 0, 0.8, 0.5, 1.8, orange);
  box(0.39, 0.689, 1.77, 0.82, 0.523, 0.05, orange);
  box(0.428, 0.676, 0.31, 0.744, 0.026, 1.388, iron);
  box(0.442, 0.661, 0.332, 0.716, 0.027, 1.35, orange);
  box(0.52, 0.641, 1.35, 0.34, 0.021, 0.159, iron);
  box(0.55, 0.63, 1.4, 0.19, 0.02, 0.078, chalk);
  for (let i = 0; i < 5; i++) box(0.546, 0.645, 0.5 + i * 0.051, 0.51, 0.023, 0.022, iron);
  box(1.043, 0.603, 0.917, 0.05, 0.059, 0.227, iron);
  for (let i = 0; i < 8; i++) box(1.2, 0.79, 1.19 + i * 0.048, 0.012, 0.31, 0.021, iron);
  box(0.401, 0.67, 0.25, 0.802, 0.53, 0.053, iron);
  return new Float32Array(data);
}
// Orthographic depth and lighting pass. One batch for the entire assembly.
const solidVertex = `#version 300 es
in vec3 position, normal;
in float material, moving;
uniform vec3 right, up, eye, origin;
uniform vec2 extent;
uniform float revision;
out vec3 N;
out float M;
void main(){
 vec3 p=position+vec3(2.95,-.25,0.)*moving*revision-origin;
 gl_Position=vec4(dot(p,right)/extent.x,dot(p,up)/extent.y,-dot(p,eye)*.1,1.);
 N=normal;M=material;
}`;
const solidFragment = `#version 300 es
precision highp float;
in vec3 N;
in float M;
uniform vec3 eye;
out vec4 pixel;
void main(){
 vec3 n=normalize(N),l=normalize(vec3(-.38,-.55,.85));
 float key=max(0.,dot(n,l));
 float rim=pow(1.-abs(dot(n,eye)),3.);
 float spec=pow(max(0.,dot(n,normalize(l+eye))),28.);
 float k=.15+.55*key+.14*n.z+.22*rim+.46*spec+.08*abs(n.x);
 pixel=vec4(k,M*.2,0.,1.);
}`;
const screenVertex = `#version 300 es
void main(){
 vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);
 gl_Position=vec4(p,0.,1.);
}`;
const screenFragment = `#version 300 es
precision highp float;
uniform highp sampler2D frame, depthMap;
uniform float scale, ink;
out vec4 pixel;
const int bayer[16]=int[16](0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5);
const vec3 lo[5]=vec3[5](vec3(.07,.10,.16),vec3(.016,.065,.22),vec3(.52,.12,.035),vec3(.032,.043,.06),vec3(.25,.30,.37));
const vec3 mid[5]=vec3[5](vec3(.47,.54,.62),vec3(.08,.36,.98),vec3(1.,.435,.075),vec3(.17,.22,.29),vec3(.78,.82,.87));
const vec3 hi[5]=vec3[5](vec3(.97,.96,.9),vec3(.52,.86,1.),vec3(1.,.86,.52),vec3(.54,.62,.72),vec3(1.));
void main(){
 ivec2 p=ivec2(gl_FragCoord.xy);
 vec4 base=texelFetch(frame,p,0);
 if(base.a==0.){pixel=vec4(0.);return;}
 float z=texelFetch(depthMap,p,0).r;
 vec2 size=vec2(textureSize(frame,0));
 float shade=0.,edge=0.;
 vec2 v=vec2(1.,0.);
 for(int i=0;i<18;i++){
   float r=1.1+float(i*i)*.00075*scale;
   vec2 uv=(gl_FragCoord.xy+v*r)/size;
   float dz=(z-texture(depthMap,uv).r)*20.;
   shade+=smoothstep(.012,.09,dz)*(1.-smoothstep(.4,1.6,dz));
   if(i<5&&dz<-.06) edge+=.055;
   v=mat2(-.737,.676,-.676,-.737)*v;
 }
 float value=clamp(base.r-shade*.038+edge,.015,1.);
 int mat=int(round(base.g*5.));
 float d=(float(bayer[(p.y%4)*4+(p.x%4)])+.5)/16.;
 float light=mix(value,floor(value*3.+d)/3.,ink);
 vec3 col=mix(lo[mat],mid[mat],min(1.,light*2.));
 col=mix(col,hi[mat],max(0.,light*2.-1.));
 pixel=vec4(col,1.);
}`;

// All resources are local. Also used to render the film's moving camera plates.
export function createPlant(canvas) {
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, preserveDrawingBuffer: true });
  if (!gl) return null;
  function program(vs, fs) {
    const prog = gl.createProgram();
    for (const [type, src] of [
      [gl.VERTEX_SHADER, vs],
      [gl.FRAGMENT_SHADER, fs],
    ]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
      gl.attachShader(prog, s);
      gl.deleteShader(s);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(prog));
    return prog;
  }
  const solid = program(solidVertex, solidFragment),
    screen = program(screenVertex, screenFragment);
  const mesh = room(),
    buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, mesh, gl.STATIC_DRAW);
  for (const [name, size, start] of [
    ['position', 3, 0],
    ['normal', 3, 3],
    ['material', 1, 6],
    ['moving', 1, 7],
  ]) {
    const attr = gl.getAttribLocation(solid, name);
    gl.enableVertexAttribArray(attr);
    gl.vertexAttribPointer(attr, size, gl.FLOAT, false, 32, start * 4);
  }
  const fb = gl.createFramebuffer();
  const color = gl.createTexture(),
    depth = gl.createTexture();
  const loc = (prog, name) => gl.getUniformLocation(prog, name);
  const uniforms = Object.fromEntries(
    ['right', 'up', 'eye', 'origin', 'extent', 'revision'].map((k) => [k, loc(solid, k)]),
  );
  const scale = loc(screen, 'scale'),
    ink = loc(screen, 'ink');
  gl.useProgram(screen);
  gl.uniform1i(loc(screen, 'frame'), 0);
  gl.uniform1i(loc(screen, 'depthMap'), 1);
  let w = 0,
    h = 0;
  function allocate(tex, channel, attachment, format, channels, type) {
    gl.activeTexture(gl.TEXTURE0 + channel);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, format, w, h, 0, channels, type, null);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
      gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
      gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, attachment, gl.TEXTURE_2D, tex, 0);
  }
  return function render({
    yaw = 0.59,
    pitch = 0.51,
    revision = 1,
    span = 7.65,
    origin = [3, 2.05, 1.23],
    dither = 1,
  } = {}) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    if (w !== canvas.width || h !== canvas.height) {
      w = canvas.width;
      h = canvas.height;
      gl.viewport(0, 0, w, h);
      allocate(color, 0, gl.COLOR_ATTACHMENT0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE);
      allocate(depth, 1, gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT);
    }
    const sy = Math.sin(yaw),
      cy = Math.cos(yaw),
      sp = Math.sin(pitch),
      cp = Math.cos(pitch);
    const axes = { right: [cy, sy, 0], up: [-sy * sp, cy * sp, cp], eye: [sy * cp, -cy * cp, sp], origin };
    gl.enable(gl.DEPTH_TEST);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(solid);
    for (const key in axes) gl.uniform3fv(uniforms[key], axes[key]);
    gl.uniform2f(uniforms.extent, span / 2, ((span / 2) * h) / w);
    gl.uniform1f(uniforms.revision, revision);
    gl.drawArrays(gl.TRIANGLES, 0, mesh.length / 8);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(screen);
    gl.uniform1f(scale, w / span);
    gl.uniform1f(ink, dither);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return function project(point) {
      const pos = add(point, origin, -1);
      const dot = (axis) => axis.reduce((s, c, i) => s + c * pos[i], 0);
      return [0.5 + dot(axes.right) / span, 0.5 - (dot(axes.up) * w) / span / h];
    };
  };
}
