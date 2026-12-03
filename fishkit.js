// Shared by every page: loads the real fish models, gives each fish its own personality, and makes it swim.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

const draco = new DRACOLoader(); draco.setDecoderPath(new URL('draco/', import.meta.url).href);   // bundled copy of three.js's decoder (works offline and online)
const gltfLoader = new GLTFLoader(); gltfLoader.setDRACOLoader(draco);
export const MODELS = {};
// load each model once (e.g. { ranchu: 'models/ranchu_test.glb' }); every fish then clones it
// onProgress({ done, total, frac }) is called as bytes arrive, so pages can show a real loading percentage
export async function loadModels(map, onProgress) {
  const entries = Object.entries(map), got = {}, size = {}; let done = 0;
  const report = () => {
    if (!onProgress) return;
    const L = Object.values(got).reduce((a, b) => a + b, 0), T = Object.values(size).reduce((a, b) => a + b, 0);
    onProgress({ done, total: entries.length, frac: done === entries.length ? 1 : T ? Math.min(0.99, L / T) * (Object.keys(size).length / entries.length) : 0 });
  };
  await Promise.all(entries.map(async ([k, url]) => {
  const gltf = await gltfLoader.loadAsync(url, (e) => { got[k] = e.loaded; if (e.total) size[k] = e.total; report(); });
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    o.geometry.deleteAttribute('color');          // the body/head map from Blender is not a colour (scales are parked)
    outlineNormals(o.geometry);
    o.geometry.computeBoundingBox();
    o.material.vertexColors = false; o.material.envMapIntensity = 0.8;
  });
  MODELS[k] = gltf.scene;
  done++; report();
})); }

// The model is split at its texture seams, so the same point can have several normals. The outline pushes every point out
// along ONE averaged direction, otherwise it would tear open along the seams.
function outlineNormals(g) {
  if (!g.attributes.normal) g.computeVertexNormals();
  const p = g.attributes.position, n = g.attributes.normal, sum = new Map(), key = (i) => `${Math.round(p.getX(i) * 1e4)},${Math.round(p.getY(i) * 1e4)},${Math.round(p.getZ(i) * 1e4)}`;
  for (let i = 0; i < p.count; i++) { const k = key(i), a = sum.get(k) || [0, 0, 0]; a[0] += n.getX(i); a[1] += n.getY(i); a[2] += n.getZ(i); sum.set(k, a); }
  const out = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { const a = sum.get(key(i)), l = Math.hypot(...a) || 1; out[i * 3] = a[0] / l; out[i * 3 + 1] = a[1] / l; out[i * 3 + 2] = a[2] / l; }
  g.setAttribute('outlineNormal', new THREE.BufferAttribute(out, 3));
}

export function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// Each fish's own character, rolled from its own id (never from its breed): two ranchus can act nothing alike.
export function personality(seed) {
  const r = rng(seed * 7919 + 1), lerp = (a, b) => a + (b - a) * r();
  return {
    pace: lerp(0.55, 1.35),        // how fast it cruises
    depth: r(),                    // where it likes to hang: 0 near the floor, 1 near the surface
    roam: lerp(0.45, 1.15),        // how much of its stretch of tank it wanders
    curious: lerp(0.15, 1),        // how readily it comes over to the shopper's pointer
    front: lerp(-0.25, 0.35),      // likes the front glass (+) or the back (-)
    sipEvery: lerp(6, 26),         // seconds between trips up to sip at the surface
    restEvery: lerp(9, 40),        // seconds between rests (hovering still, fins barely moving)
    restFor: lerp(1.5, 6),
    beat: lerp(3.2, 5.6),          // tail beats per second when cruising
    wiggle: lerp(0.8, 1.25),       // how big its tail swing is
    tilt: lerp(-0.12, 0.12),       // nose up / down habit
    a: r() * 6.28, b: r() * 6.28, c: r() * 6.28,
  };
}

// the swim wave, shared by the fish and its outline so both bend together
const SWIM_GLSL = `
  float back = clamp((uX.y - position.x) / (uX.y - uX.x), 0.0, 1.0);      // 0 at the snout, 1 at the tail tip
  float bend = pow(max(back - 0.22, 0.0) / 0.78, 1.7);                     // head stays still, the tail swings most
  transformed.z += uAmp * (uX.y - uX.x) * (bend * sin(uWave - back * 4.5) - 0.08 * sin(uWave));`;
// a real fish model: 1 unit long, head toward +x, swimming by a wave that runs from behind the head to the tail tip
export class Fish {
  constructor(model, seed) {
    this.group = new THREE.Group();
    const inner = MODELS[model].clone(true);
    const box = new THREE.Box3().setFromObject(inner), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3()), k = 1 / size.x;
    inner.scale.multiplyScalar(k); inner.position.sub(c.multiplyScalar(k));
    this.hh = size.y * k / 2; this.hw = size.z * k / 2;   // its own half height / half width (twin tails make some fish nearly as tall as long)
    this.group.add(inner);
    this.u = { uWave: { value: 0 }, uAmp: { value: 0.05 }, uPx: { value: 4 }, uRes: { value: new THREE.Vector2(1, 1) } };
    this.mats = []; this.hulls = [];
    const meshes = []; inner.traverse((o) => { if (o.isMesh) meshes.push(o); });   // list first: the outlines added below are meshes too
    meshes.forEach((o) => {
      if (!o.isMesh) return;
      const bb = o.geometry.boundingBox, m = o.material.clone(), u = this.u;
      m.onBeforeCompile = (sh) => {
        sh.uniforms.uWave = u.uWave; sh.uniforms.uAmp = u.uAmp;
        sh.uniforms.uX = { value: new THREE.Vector2(bb.min.x, bb.max.x) };
        sh.vertexShader = 'uniform float uWave; uniform float uAmp; uniform vec2 uX;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>' + SWIM_GLSL);
      };
      m.customProgramCacheKey = () => 'swim';
      o.material = m; this.mats.push(m);
      // CARTOON OUTLINE. The fish marks its own pixels in the stencil buffer; the outline is the same shape pushed out by a
      // fixed number of screen pixels and drawn last, only where the fish did NOT mark. So it shows just around the outside,
      // never across the fins or body, with the same thickness for big and small fish.
      const om = new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide, depthTest: false, depthWrite: false, transparent: true,
        stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc,
        stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp, stencilZPass: THREE.KeepStencilOp });
      om.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, { uWave: u.uWave, uAmp: u.uAmp, uPx: u.uPx, uRes: u.uRes, uX: { value: new THREE.Vector2(bb.min.x, bb.max.x) } });
        sh.vertexShader = 'uniform float uWave; uniform float uAmp; uniform vec2 uX; uniform float uPx; uniform vec2 uRes; attribute vec3 outlineNormal;\n'
          + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>' + SWIM_GLSL)
            .replace('#include <project_vertex>', `#include <project_vertex>
  vec4 nc = projectionMatrix * vec4(normalize(normalMatrix * outlineNormal), 0.0);
  vec2 dpx = nc.xy * uRes; float l = length(dpx);
  if (l > 1e-5) gl_Position.xy += (dpx / l) * uPx * 2.0 / uRes * gl_Position.w;`);
      };
      om.customProgramCacheKey = () => 'swim-outline-px';
      // the fish itself marks the stencil everywhere it covers, even where another fish is in front of it
      Object.assign(m, { stencilRef: 1, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp, stencilZFail: THREE.ReplaceStencilOp, stencilWrite: false });
      const hull = new THREE.Mesh(o.geometry, om); hull.visible = false; hull.renderOrder = 20; hull.frustumCulled = false; hull.raycast = () => {};
      o.add(hull); this.hulls.push(hull); this.mats.push(om);
    });
  }
  // outline on/off; px = thickness in canvas pixels, w/h = canvas size
  outline(on, px, w, h) {
    this.u.uPx.value = px; this.u.uRes.value.set(w, h);
    for (const h_ of this.hulls) h_.visible = on;
    for (const m of this.mats) if (!m.isMeshBasicMaterial) m.stencilWrite = on;
  }
  // wave: running phase of the tail beat; amp: how hard it is swimming
  update(wave, amp) { this.u.uWave.value = wave; this.u.uAmp.value = amp; }
  dispose() { this.mats.forEach((m) => m.dispose()); }
}


// ---------------------------------------------------------------- solid fish (hitboxes)
// Each fish is two spheres along its body (front and back), so it can't pass through another fish.
// When two collide, the FASTER one (the one ramming in for food) shoves the slower one aside and knocks it back a little.
// Pellets are light: a fish's body nudges them away, so food is never hidden inside a fish.
// list: [{ pos, vel, scale, fish }]   food: [{ pos, dead }]   floorY: the lowest a pellet may be pushed
const _f = new THREE.Vector3();
function hitSpheres(s) {
  _f.set(1, 0, 0).applyQuaternion(s.fish.group.quaternion);
  const off = 0.17 * s.scale, r = 0.27 * s.scale;
  return [{ c: s.pos.clone().addScaledVector(_f, off), r }, { c: s.pos.clone().addScaledVector(_f, -off), r }];
}
export function collide(list, food = [], floorY = -1e9) {
  const hs = list.map(hitSpheres);
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i], b = list[j];
    for (const sa of hs[i]) for (const sb of hs[j]) {
      const n = sa.c.clone().sub(sb.c), d = n.length(), min = sa.r + sb.r;
      if (d >= min) continue;
      if (d < 1e-4) n.set(0, 1, 0); else n.divideScalar(d);
      const push = min - d, va = a.vel.length() + 0.05, vb = b.vel.length() + 0.05;
      const ka = vb / (va + vb), kb = va / (va + vb);      // the slower fish gets moved more
      a.pos.addScaledVector(n, push * ka); b.pos.addScaledVector(n, -push * kb);
      a.vel.addScaledVector(n, push * ka * 6); b.vel.addScaledVector(n, -push * kb * 6);   // a little knock-back
      sa.c.addScaledVector(n, push * ka); sb.c.addScaledVector(n, -push * kb);
    }
  }
  for (const f of food) {
    if (f.dead) continue;
    for (const h of hs) for (const sp of h) {
      const n = f.pos.clone().sub(sp.c), d = n.length(), min = sp.r + 0.02;
      if (d >= min) continue;
      if (d < 1e-4) n.set(0, 1, 0); else n.divideScalar(d);
      f.pos.addScaledVector(n, min - d); if (f.pos.y < floorY) f.pos.y = floorY;
    }
  }
  for (const s of list) s.fish.group.position.copy(s.pos);
}
