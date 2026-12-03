// A small live tank for the Guides and About pages: glass, water, sand, real fish that live their own lives.
// Knobs the pages can turn: cloud (dirty water), pace (cold = slow), width (tank size), food, fish list.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Fish, personality, collide } from './fishkit.js?v=3';

const MOTION = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.3 : 1;
const PR = Math.min(devicePixelRatio, 1.5);
const H = 1, D = 0.9;   // half height, half depth of every mini tank
// small stick pellets (rounded rods), like real sinking goldfish food
const FOOD_GEO = new THREE.CapsuleGeometry(0.006, 0.022, 3, 8), FOOD_MAT = new THREE.MeshStandardMaterial({ color: '#a8582a', roughness: 0.75 });
const tanks = new Set();

/* the same look as the catalog tanks: green-edged glass, grainy sand with caustics, a wavy waterline, a wood stand */
const WALL = 0.04, STAND = 0.42;
const canvasTex = (w, h, draw, repeat) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); } return t; };
const WOOD_MAP = canvasTex(1024, 512, (g, w, h) => {
  const b = g.createLinearGradient(0, 0, 0, h); b.addColorStop(0, '#5b3622'); b.addColorStop(1, '#3f2415'); g.fillStyle = b; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 260; i++) {
    const y0 = Math.random() * h, amp = 2 + Math.random() * 7, f = 0.004 + Math.random() * 0.01, ph = Math.random() * 6;
    g.strokeStyle = Math.random() < 0.75 ? `rgba(22,10,4,${0.12 + Math.random() * 0.2})` : `rgba(170,110,65,${0.06 + Math.random() * 0.12})`;
    g.lineWidth = 0.6 + Math.random() * 1.8; g.beginPath();
    for (let x = 0; x <= w; x += 8) { const y = y0 + Math.sin(x * f + ph) * amp + Math.sin(x * f * 3.1) * amp * 0.25; x ? g.lineTo(x, y) : g.moveTo(x, y); }
    g.stroke();
  }
});
const SAND_MAP = canvasTex(512, 512, (c) => {
  c.fillStyle = '#e9e2d6'; c.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 26000; i++) { const v = 185 + Math.random() * 65 | 0; c.fillStyle = `rgb(${v},${v - 5},${v - 14})`; c.fillRect(Math.random() * 512, Math.random() * 512, 1.6, 1.6); }
}, [2, 2]);
const SHADOW_MAP = canvasTex(256, 128, (g) => { g.filter = 'blur(10px)'; g.fillStyle = 'rgba(95,45,15,0.55)'; g.beginPath(); g.roundRect(22, 22, 212, 84, 14); g.fill(); });
const EDGE_MAT = new THREE.MeshBasicMaterial({ color: '#3fae8a', transparent: true, opacity: 0.9, depthWrite: false });
const SEAM_MAT = new THREE.MeshPhysicalMaterial({ color: '#d9e2df', roughness: 0.35, transparent: true, opacity: 0.55, depthWrite: false });
const FACE_MAT = new THREE.MeshPhysicalMaterial({ color: '#d4f1e7', transparent: true, opacity: 0.1, roughness: 0.03, envMapIntensity: 1.2, depthWrite: false });
const SIDE_MAT = new THREE.MeshPhysicalMaterial({ color: '#7fd0b4', transparent: true, opacity: 0.3, roughness: 0.03, envMapIntensity: 1.2, depthWrite: false });
const WATER_TOP_MAT = new THREE.MeshPhysicalMaterial({ color: '#dff3f6', transparent: true, opacity: 0.5, roughness: 0.02, envMapIntensity: 1.8, depthWrite: false, side: THREE.DoubleSide });
const LINE_MAT = new THREE.MeshBasicMaterial({ color: '#fff', transparent: true, opacity: 0.75, depthWrite: false });
const CAUSTIC = { uniforms: { t: { value: 0 } } };
const causticMat = () => new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: CAUSTIC.uniforms,
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
  fragmentShader: `uniform float t; varying vec2 vUv;
    float caustic(vec2 uv){ vec2 p = mod(uv*6.28318, 6.28318) - 250.0; vec2 i = p; float c = 1.0; float inten = .005;
      for (int n = 0; n < 5; n++) { float tt = t*(1.0 - (3.5/float(n+1)));
        i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
        c += 1.0/length(vec2(p.x/(sin(i.x+tt)/inten), p.y/(cos(i.y+tt)/inten))); }
      c /= 5.0; c = 1.17 - pow(c, 1.4); return pow(abs(c), 8.0); }
    void main(){ float c = caustic(vUv*vec2(1.6, 1.0));
      float e = smoothstep(0., .05, vUv.x)*smoothstep(0., .08, vUv.y)*smoothstep(0., .05, 1.-vUv.x)*smoothstep(0., .08, 1.-vUv.y);
      gl_FragColor = vec4(vec3(1., .99, .94)*c*0.35*e, 1.); }`,
});

export class MiniTank {
  // opts: { canvas, hx (half width), fish: [{ model, id, inches }], onEat(), onTick(dt) }
  constructor(opts) {
    Object.assign(this, { canvas: opts.canvas, hx: opts.hx || 1.6, onEat: opts.onEat, onTick: opts.onTick, pace: 1, cloud: 0, food: [], sim: [], visible: true, mood: {} });
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(PR); this.renderer.toneMapping = THREE.NoToneMapping;   // same flat, true colours as the catalog
    const scene = (this.scene = new THREE.Scene());
    scene.environment = new THREE.PMREMGenerator(this.renderer).fromScene(new RoomEnvironment(this.renderer), 0.04).texture;
    const sun = new THREE.DirectionalLight('#fff', 1.6); sun.position.set(1, 5, 3); scene.add(sun);
    this.cam = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
    this.glassMat = new THREE.MeshPhysicalMaterial({ color: '#cfe9df', transparent: true, opacity: 0.16, roughness: 0.05, metalness: 0, envMapIntensity: 1.4, depthWrite: false, side: THREE.DoubleSide });
    this.edgeMat = new THREE.LineBasicMaterial({ color: '#5aa58e' });
    this.waterMat = new THREE.MeshPhysicalMaterial({ color: '#bfe3ea', transparent: true, opacity: 0.06, roughness: 0.1, depthWrite: false });
    this.sandMat = new THREE.MeshStandardMaterial({ color: '#d6ccbd', roughness: 0.95, map: SAND_MAP });
    this.standMat = new THREE.MeshStandardMaterial({ roughness: 0.5, map: WOOD_MAP });
    this.shell = new THREE.Group(); scene.add(this.shell);
    this.build();
    this.setFish(opts.fish || []);
    this.ray = new THREE.Raycaster();
    this.canvas.addEventListener('click', (e) => {   // click the water to drop a pinch of food there
      const r = this.canvas.getBoundingClientRect(), ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      this.ray.setFromCamera(ndc, this.cam); const p = new THREE.Vector3();
      if (this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), p)) this.dropFood(new THREE.Vector3(THREE.MathUtils.clamp(p.x, -this.hx + 0.2, this.hx - 0.2), H * 0.7, 0));
    });
    new IntersectionObserver((es) => es.forEach((en) => { this.visible = en.isIntersecting; })).observe(this.canvas);
    new ResizeObserver(() => this.resize()).observe(this.canvas); this.resize();
    tanks.add(this);
  }
  build() {
    this.shell.clear();
    const hx = this.hx, INX = hx - WALL, INZ = D - WALL, y0 = -H + WALL;
    const rb = (x, y, z) => new RoundedBoxGeometry(x, y, z, 3, 0.012), add = (g, m, x = 0, y = 0, z = 0, order = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.renderOrder = order; this.shell.add(o); return o; };
    // glass panels: faces nearly clear, the side panels read green edge-on, like real glass
    add(rb(2 * hx, 2 * H, WALL), FACE_MAT, 0, 0, D - WALL / 2, 5); add(rb(2 * hx, 2 * H, WALL), FACE_MAT, 0, 0, -D + WALL / 2, 1);
    add(rb(WALL, 2 * H, 2 * D - 2 * WALL), SIDE_MAT, hx - WALL / 2, 0, 0, 4); add(rb(WALL, 2 * H, 2 * D - 2 * WALL), SIDE_MAT, -hx + WALL / 2, 0, 0, 4);
    add(rb(2 * hx, WALL, 2 * D), SIDE_MAT, 0, -H + WALL / 2, 0, 1);
    // green glass edges along the rim and the front corners, and silicone seams in the corners
    const e = 0.005, strip = (sx, sy, sz, x, y, z) => add(new THREE.BoxGeometry(sx, sy, sz), EDGE_MAT, x, y, z, 6);
    strip(2 * hx - 0.02, e, WALL * 0.8, 0, H + e / 2, D - WALL / 2); strip(2 * hx - 0.02, e, WALL * 0.8, 0, H + e / 2, -D + WALL / 2);
    strip(WALL * 0.8, e, 2 * D - 2 * WALL, hx - WALL / 2, H + e / 2, 0); strip(WALL * 0.8, e, 2 * D - 2 * WALL, -hx + WALL / 2, H + e / 2, 0);
    strip(WALL * 0.6, 2 * H - 0.03, e, hx - WALL / 2, 0, D + 0.002); strip(WALL * 0.6, 2 * H - 0.03, e, -hx + WALL / 2, 0, D + 0.002);
    strip(2 * hx - 0.03, WALL * 0.6, e, 0, -H + WALL / 2, D + 0.002);
    const cyl = (len) => new THREE.CylinderGeometry(0.02, 0.02, len, 6);
    for (const x of [-INX, INX]) for (const z of [-INZ, INZ]) add(cyl(2 * H - WALL), SEAM_MAT, x, WALL / 2, z, 3);
    // sand: grainy texture, gently wavy top, sloping up toward the back
    this.top = H * 0.78; this.floor = -H + 0.14;
    const sandH = (x, z) => this.floor + Math.sin(x * 3.1 + z * 1.3) * 0.015 + Math.sin(z * 4.7 - x) * 0.01 - z * 0.03;
    const sg = new THREE.BoxGeometry(2 * INX, 0.14, 2 * INZ, Math.round(40 * hx), 1, 40); sg.translate(0, y0 + 0.07, 0);
    const sp = sg.attributes.position; for (let i = 0; i < sp.count; i++) if (sp.getY(i) > y0 + 0.13) sp.setY(i, sandH(sp.getX(i), sp.getZ(i)));
    sg.computeVertexNormals(); this.sandMat.map.repeat.set(hx * 1.2, 1); add(sg, this.sandMat);
    const cg = new THREE.PlaneGeometry(2 * INX, 2 * INZ, Math.round(30 * hx), 30).rotateX(-Math.PI / 2), cp = cg.attributes.position;
    for (let i = 0; i < cp.count; i++) cp.setY(i, sandH(cp.getX(i), cp.getZ(i)) + 0.004);
    add(cg, causticMat(), 0, 0, 0, 2);
    // water: a faint body (tinted when it gets dirty), a shiny surface and a bright waterline on the front glass
    add(new THREE.BoxGeometry(2 * INX, this.top + H - WALL, 2 * INZ), this.waterMat, 0, (this.top - H + WALL) / 2, 0, 2);
    this.surface = add(new THREE.PlaneGeometry(2 * INX, 2 * INZ, Math.round(24 * hx), 16).rotateX(-Math.PI / 2), WATER_TOP_MAT, 0, this.top, 0, 3);
    this.surfaceBase = this.surface.geometry.attributes.position.array.slice();
    add(new THREE.BoxGeometry(2 * INX, 0.012, 0.004), LINE_MAT, 0, this.top, D - WALL - 0.003, 6);
    // the wood stand and its soft shadow
    add(new RoundedBoxGeometry(2 * hx, STAND, 2 * D, 4, 0.03), this.standMat, 0, -H - STAND / 2, 0);
    const sh = new THREE.Mesh(new THREE.PlaneGeometry(2 * hx + 0.6, 2 * D + 0.5).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: SHADOW_MAP, transparent: true, depthWrite: false }));
    sh.position.y = -H - STAND - 0.002; this.shell.add(sh);
    this.resize();
  }
  setWidth(hx) { this.hx = hx; this.build(); for (const s of this.sim) s.pos.x = THREE.MathUtils.clamp(s.pos.x, -hx + 0.3, hx - 0.3); }
  setFish(list) {
    for (const s of this.sim) { this.scene.remove(s.fish.group); s.fish.dispose(); }
    this.sim = list.map((f) => {
      const fish = new Fish(f.model, f.id), P = personality(f.id), scale = THREE.MathUtils.clamp(f.inches * 0.18, 0.05, 0.9);   // true size: a fry really is tiny
      fish.group.scale.setScalar(scale); this.scene.add(fish.group);
      return { fish, P, scale, wave: P.a, gulp: 0, goal: null, goalAt: 0, dash: 1, target: null, foodCheck: 0, restAt: 3 + Math.random() * P.restEvery, restUntil: 0,
        pos: new THREE.Vector3((Math.random() * 2 - 1) * (this.hx - 0.4), (Math.random() - 0.3) * 0.6, (Math.random() - 0.5) * 0.6), vel: new THREE.Vector3() };
    });
  }
  // mood: { depth: 0 (on the sand) .. 1 (at the surface) or null, front: 0..1 pull toward the front glass, noseUp: radians, gulpEvery: seconds, restMore: 0..1 }
  setMood(m) {
    const key = JSON.stringify(m); if (key === this.moodKey) return; this.moodKey = key; this.mood = m;
    for (const s of this.sim) s.goalAt = 0;   // everyone picks a new spot that suits the new water right away
  }
  setCloud(v) {   // 0 clear .. 1 green and murky
    this.cloud = v;
    this.waterMat.color.set('#bfe3ea').lerp(new THREE.Color('#7f9a3c'), v); this.waterMat.opacity = 0.06 + v * 0.74;
  }
  dropFood(at) {
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(FOOD_GEO, FOOD_MAT), p = at.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.35, Math.random() * 0.1, (Math.random() - 0.5) * 0.5));
      m.position.copy(p); m.rotation.set(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28); this.scene.add(m); this.food.push({ m, pos: p, ph: Math.random() * 6, sink: 0.12 + Math.random() * 0.08, landed: 0, dead: false });
    }
  }
  resize() {
    const w = this.canvas.clientWidth || 300, h = this.canvas.clientHeight || 200;
    this.renderer.setSize(w, h, false); this.cam.aspect = w / h;
    // frame the whole tank and stand, whatever its width
    const need = Math.max((this.hx + 0.3) / this.cam.aspect, H + STAND / 2 + 0.3) / Math.tan(THREE.MathUtils.degToRad(15));
    this.cam.position.set(0, 0.45, need + D); this.cam.lookAt(0, -STAND / 2 - 0.05, 0); this.cam.updateProjectionMatrix();
  }
  step(t, dt) {
    if (this.onTick) this.onTick(dt);
    if (this.surface) { const a = this.surface.geometry.attributes.position, b = this.surfaceBase;
      for (let i = 0; i < a.count; i++) { const x = b[i * 3], z = b[i * 3 + 2]; a.array[i * 3 + 1] = (Math.sin(x * 4 + t * 1.6) + Math.sin(z * 5 - t * 1.2)) * 0.008 * MOTION; }
      a.needsUpdate = true; this.surface.geometry.computeVertexNormals(); }
    for (const f of this.food) {
      if (f.dead) continue;
      if (f.pos.y > this.floor + 0.03) { f.pos.y -= f.sink * dt * MOTION; f.pos.x += Math.sin(t * 2 + f.ph) * 0.0015; } else if (!f.landed) f.landed = t;
      f.m.position.copy(f.pos);
    }
    for (let i = this.food.length - 1; i >= 0; i--) if (this.food[i].dead) { this.scene.remove(this.food[i].m); this.food.splice(i, 1); }
    const fwd = new THREE.Vector3(), tmp = new THREE.Vector3();
    for (const s of this.sim) {
      const P = s.P, pace = P.pace * this.pace, hh = s.fish.hh * s.scale, rx = this.hx - 0.5 * s.scale - 0.04, rz = D - 0.5 * s.scale - 0.04;
      const lowY = this.floor + hh + 0.03, topY = Math.max(lowY, this.top - hh);
      if (s.target && s.target.dead) s.target = null;
      const gliding = t < (s.glideUntil || 0);   // just ate: coasting, not after more food yet
      if (!s.target && !gliding && this.food.length && t > s.foodCheck) {
        s.foodCheck = t + (0.4 + Math.random() * 1.5) / Math.max(0.3, this.pace);
        if (Math.random() < 0.35 + P.curious * 0.55) { let best = null, bd = 1e9; for (const f of this.food) if (!f.dead) { const d = f.pos.distanceTo(s.pos); if (d < bd) { bd = d; best = f; } } s.target = best; }
      }
      const resting = !s.target && !gliding && t < s.restUntil;
      if (!s.target && !gliding && t > s.restAt) { s.restUntil = t + P.restFor * (1 + 3 * (this.mood.restMore || 0)) / Math.max(0.4, this.pace); s.restAt = t + P.restEvery * (0.6 + Math.random() * 0.8) * (1 - 0.6 * (this.mood.restMore || 0)); }
      let goal, speed, face = null;
      if (s.target) {   // straight at the pellet along the fish-to-food line, so it never circles it
        face = fwd.subVectors(s.target.pos, s.pos); const dist = face.length(); face.divideScalar(dist || 1);
        goal = tmp.copy(s.target.pos).addScaledVector(face, -0.45 * s.scale); speed = (0.7 + 0.5 * P.pace) * this.pace;
        if (dist < 0.5 * s.scale + 0.08) { s.target.dead = true; s.target = null; s.gulp = 1; face = null; s.glideUntil = t + 1 + Math.random() * 2.5; if (this.onEat) this.onEat(); }
      }
      if (gliding || (!s.target && t < (s.glideUntil || 0))) { goal = null; }
      else if (s.target) { /* chasing, set above */ }
      else if (resting) { goal = tmp.copy(s.pos); speed = 0.05;   // resting fish still drift to where the water mood puts them (the sand when cold, the surface when hot)
        if (this.mood.depth != null) { goal.y = THREE.MathUtils.lerp(lowY, topY, this.mood.depth); speed = 0.12; } }
      else {
        if (!s.goal || t > s.goalAt || s.pos.distanceTo(s.goal) < 0.1) {
          const r = Math.random(); s.dash = r < 0.1 ? 2 : r < 0.35 ? 0.5 : 1;
          const M = this.mood, depth = M.depth != null ? M.depth + (Math.random() - 0.5) * 0.12 : P.depth + (Math.random() - 0.5) * 0.8;
          const z = M.front ? THREE.MathUtils.lerp((Math.random() * 2 - 1) * rz, rz * (0.6 + Math.random() * 0.4), M.front) : (Math.random() * 2 - 1) * rz;
          s.goal = new THREE.Vector3((Math.random() * 2 - 1) * rx, THREE.MathUtils.lerp(lowY, topY, THREE.MathUtils.clamp(depth, 0, 1)), z);
          s.goalAt = t + 2.5 + (Math.random() * 6) / pace;
        }
        goal = s.goal; speed = 0.28 * pace * s.dash;
      }
      const coasting = !goal;
      let want;
      if (coasting) want = tmp.copy(s.vel).multiplyScalar(0.15);   // glide: momentum slowly bleeds away
      else { want = tmp.subVectors(goal, s.pos); const d = want.length(); if (d > 1e-4) want.multiplyScalar(Math.min(speed, d * 1.5) / d); else want.set(0, 0, 0); }
      for (const o of this.sim) if (o !== s) { const away = s.pos.clone().sub(o.pos), dd = away.length(), gap = (s.scale + o.scale) * 0.45; if (dd < gap && dd > 1e-3) want.addScaledVector(away, ((gap - dd) / dd) * (s.target ? 0.3 : 0.8)); }
      s.vel.lerp(want, Math.min(1, dt * (coasting ? 0.7 : 2)));
      s.pos.addScaledVector(s.vel, dt * MOTION);
      s.pos.set(THREE.MathUtils.clamp(s.pos.x, -rx, rx), THREE.MathUtils.clamp(s.pos.y, lowY, topY), THREE.MathUtils.clamp(s.pos.z, -rz, rz));
      const g = s.fish.group; g.position.copy(s.pos);
      const hv = Math.hypot(s.vel.x, s.vel.z);
      // face the food while chasing, else the way it swims; hold heading while gliding; turning speed is capped
      const head = face ? Math.atan2(-face.z, face.x) : hv > 0.03 && !resting && !coasting ? Math.atan2(-s.vel.z, s.vel.x) : null;
      if (head !== null) { let df = head - g.rotation.y; df = Math.atan2(Math.sin(df), Math.cos(df)); g.rotation.y += THREE.MathUtils.clamp(df * dt * 3, -3 * dt, 3 * dt); }
      const atTop = s.pos.y > topY - 0.06, noseUp = !s.target && atTop ? this.mood.noseUp || 0 : 0;   // too hot: noses up at the surface
      g.rotation.z += (THREE.MathUtils.clamp(Math.atan2(face ? face.y : s.vel.y, Math.max(face ? Math.hypot(face.x, face.z) : hv, 0.06)) * 0.6, -0.5, 0.5) + P.tilt + noseUp - g.rotation.z) * Math.min(1, dt * (coasting ? 1 : 2.5));
      if (this.mood.gulpEvery && atTop && !s.gulp && Math.random() < dt / this.mood.gulpEvery) s.gulp = 1;   // gulping air at the surface
      const effort = coasting ? 0.15 : resting ? 0.2 : THREE.MathUtils.clamp(0.45 + s.vel.length() * 2.2, 0.45, 1.6);
      s.wave += dt * P.beat * 6.283 * (0.35 + effort * 0.55) * Math.min(1.3, this.pace) * MOTION;
      s.fish.update(s.wave, 0.045 * P.wiggle * effort);
      s.gulp = Math.max(0, s.gulp - dt * 4); g.scale.setScalar(s.scale * (1 + Math.sin(s.gulp * Math.PI) * 0.06));
    }
    collide(this.sim, this.food, this.floor + 0.02);   // solid fish: they ram each other for the food
    this.renderer.render(this.scene, this.cam);
  }
}

let last = performance.now(), clock = 0;
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now; clock += dt; CAUSTIC.uniforms.t.value = clock * 0.5 * MOTION;
  for (const t of tanks) if (t.visible) t.step(clock, dt);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
