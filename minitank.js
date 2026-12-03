// A small live tank for the Guides and About pages: glass, water, sand, real fish that live their own lives.
// Knobs the pages can turn: cloud (dirty water), pace (cold = slow), width (tank size), food, fish list.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Fish, personality, collide } from './fishkit.js?v=3';

const MOTION = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.3 : 1;
const PR = Math.min(devicePixelRatio, 1.5);
const H = 1, D = 0.9;   // half height, half depth of every mini tank
// small stick pellets (rounded rods), like real sinking goldfish food
const FOOD_GEO = new THREE.CapsuleGeometry(0.006, 0.022, 3, 8), FOOD_MAT = new THREE.MeshStandardMaterial({ color: '#a8582a', roughness: 0.75 });
const tanks = new Set();

export class MiniTank {
  // opts: { canvas, hx (half width), fish: [{ model, id, inches }], onEat(), onTick(dt) }
  constructor(opts) {
    Object.assign(this, { canvas: opts.canvas, hx: opts.hx || 1.6, onEat: opts.onEat, onTick: opts.onTick, pace: 1, cloud: 0, food: [], sim: [], visible: true });
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(PR); this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    const scene = (this.scene = new THREE.Scene());
    scene.environment = new THREE.PMREMGenerator(this.renderer).fromScene(new RoomEnvironment(this.renderer), 0.04).texture;
    const sun = new THREE.DirectionalLight('#fff', 1.6); sun.position.set(1, 5, 3); scene.add(sun);
    this.cam = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
    this.glassMat = new THREE.MeshPhysicalMaterial({ color: '#cfe9df', transparent: true, opacity: 0.16, roughness: 0.05, metalness: 0, envMapIntensity: 1.4, depthWrite: false, side: THREE.DoubleSide });
    this.edgeMat = new THREE.LineBasicMaterial({ color: '#5aa58e' });
    this.waterMat = new THREE.MeshPhysicalMaterial({ color: '#bfe3ea', transparent: true, opacity: 0.18, roughness: 0.1, depthWrite: false });
    this.sandMat = new THREE.MeshStandardMaterial({ color: '#cdb58a', roughness: 0.95 });
    this.standMat = new THREE.MeshStandardMaterial({ color: '#4a2c1b', roughness: 0.55 });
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
    const hx = this.hx, W = 0.03;
    const box = new THREE.BoxGeometry(2 * hx, 2 * H, 2 * D);
    this.shell.add(new THREE.Mesh(box, this.glassMat));
    this.shell.add(new THREE.LineSegments(new THREE.EdgesGeometry(box), this.edgeMat));
    this.top = H * 0.78; this.floor = -H + 0.14;
    const water = new THREE.Mesh(new THREE.BoxGeometry(2 * hx - W, this.top + H - 0.02, 2 * D - W), this.waterMat);
    water.position.y = (this.top - H) / 2; water.renderOrder = 2; this.shell.add(water);
    const sand = new THREE.Mesh(new THREE.BoxGeometry(2 * hx - W, 0.14, 2 * D - W), this.sandMat); sand.position.y = -H + 0.07; this.shell.add(sand);
    const stand = new THREE.Mesh(new THREE.BoxGeometry(2 * hx + 0.04, 0.3, 2 * D + 0.04), this.standMat); stand.position.y = -H - 0.15; this.shell.add(stand);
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
  setCloud(v) {   // 0 clear .. 1 green and murky
    this.cloud = v;
    this.waterMat.color.set('#bfe3ea').lerp(new THREE.Color('#7f9a3c'), v); this.waterMat.opacity = 0.18 + v * 0.62;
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
    const need = Math.max((this.hx + 0.25) / this.cam.aspect, H + 0.45) / Math.tan(THREE.MathUtils.degToRad(15));
    this.cam.position.set(0, 0.35, need + D); this.cam.lookAt(0, -0.12, 0); this.cam.updateProjectionMatrix();
  }
  step(t, dt) {
    if (this.onTick) this.onTick(dt);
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
      if (!s.target && !gliding && t > s.restAt) { s.restUntil = t + P.restFor / Math.max(0.4, this.pace); s.restAt = t + P.restEvery * (0.6 + Math.random() * 0.8); }
      let goal, speed, face = null;
      if (s.target) {   // straight at the pellet along the fish-to-food line, so it never circles it
        face = fwd.subVectors(s.target.pos, s.pos); const dist = face.length(); face.divideScalar(dist || 1);
        goal = tmp.copy(s.target.pos).addScaledVector(face, -0.45 * s.scale); speed = (0.7 + 0.5 * P.pace) * this.pace;
        if (dist < 0.5 * s.scale + 0.08) { s.target.dead = true; s.target = null; s.gulp = 1; face = null; s.glideUntil = t + 1 + Math.random() * 2.5; if (this.onEat) this.onEat(); }
      }
      if (gliding || (!s.target && t < (s.glideUntil || 0))) { goal = null; }
      else if (s.target) { /* chasing, set above */ }
      else if (resting) { goal = tmp.copy(s.pos); speed = 0.05; }
      else {
        if (!s.goal || t > s.goalAt || s.pos.distanceTo(s.goal) < 0.1) {
          const r = Math.random(); s.dash = r < 0.1 ? 2 : r < 0.35 ? 0.5 : 1;
          s.goal = new THREE.Vector3((Math.random() * 2 - 1) * rx, THREE.MathUtils.lerp(lowY, topY, THREE.MathUtils.clamp(P.depth + (Math.random() - 0.5) * 0.8, 0, 1)), (Math.random() * 2 - 1) * rz);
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
      g.rotation.z += (THREE.MathUtils.clamp(Math.atan2(face ? face.y : s.vel.y, Math.max(face ? Math.hypot(face.x, face.z) : hv, 0.06)) * 0.6, -0.5, 0.5) + P.tilt - g.rotation.z) * Math.min(1, dt * (coasting ? 1 : 2.5));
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
  const dt = Math.min(0.05, (now - last) / 1000); last = now; clock += dt;
  for (const t of tanks) if (t.visible) t.step(clock, dt);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
