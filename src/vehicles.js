// Vehicles: fully original procedural car/boat designs (no real brands/shapes copied),
// Rapier chassis bodies with custom raycast-suspension arcade physics, road-graph
// traffic AI, police pursuit, and buoyancy boats. 12 archetypes x paints = 54 variants.
import * as THREE from "three";
import { mulberry32, clamp, lerp, angleLerp } from "./util.js";

export const ARCHETYPES = [
  { name: "Halcon GT", type: "coupe", L: 4.55, W: 1.9, bodyH: 0.55, cabinH: 0.42, cabinLen: 2.0, wheelR: 0.34, power: 1.25 },
  { name: "Brisa Uno", type: "hatch", L: 3.95, W: 1.74, bodyH: 0.62, cabinH: 0.52, cabinLen: 2.2, wheelR: 0.30, power: 0.8 },
  { name: "Bahia Sedan", type: "sedan", L: 4.75, W: 1.85, bodyH: 0.58, cabinH: 0.5, cabinLen: 2.3, wheelR: 0.32, power: 1.0 },
  { name: "Duna Wagon", type: "wagon", L: 4.8, W: 1.86, bodyH: 0.6, cabinH: 0.55, cabinLen: 3.0, wheelR: 0.33, power: 1.0 },
  { name: "Sierra Bruta", type: "suv", L: 4.7, W: 1.98, bodyH: 0.78, cabinH: 0.62, cabinLen: 2.9, wheelR: 0.4, power: 1.05 },
  { name: "Pampa Pickup", type: "pickup", L: 5.15, W: 1.95, bodyH: 0.72, cabinH: 0.58, cabinLen: 1.7, wheelR: 0.38, power: 1.1 },
  { name: "Combi Sol", type: "van", L: 4.9, W: 1.92, bodyH: 0.85, cabinH: 0.95, cabinLen: 3.4, wheelR: 0.34, power: 0.85 },
  { name: "Vento Sport", type: "coupe", L: 4.4, W: 1.88, bodyH: 0.5, cabinH: 0.4, cabinLen: 1.9, wheelR: 0.35, power: 1.4 },
  { name: "Rio Taxi", type: "sedan", L: 4.65, W: 1.82, bodyH: 0.58, cabinH: 0.52, cabinLen: 2.3, wheelR: 0.31, power: 0.95, taxi: true },
  { name: "Marlin XL", type: "suv", L: 5.0, W: 2.02, bodyH: 0.82, cabinH: 0.65, cabinLen: 3.1, wheelR: 0.42, power: 1.15 },
  { name: "Pico City", type: "hatch", L: 3.6, W: 1.68, bodyH: 0.6, cabinH: 0.54, cabinLen: 2.0, wheelR: 0.28, power: 0.7 },
  { name: "Estancia Rural", type: "pickup", L: 5.0, W: 1.9, bodyH: 0.7, cabinH: 0.6, cabinLen: 1.8, wheelR: 0.37, power: 1.0 },
];
const PAINTS = [0xc23b2e, 0x2e6fc2, 0xe8e6df, 0x23262b, 0x3f8a4f, 0xe0a52e, 0x7a4fa3, 0x2ec4b6, 0xd9d4c5, 0x8a3324, 0x35507a, 0xb9c0c6, 0xcc5e8a, 0x5a4632, 0x1f8a70];

const matCache = new Map();
function bodyMat(color) {
  if (!matCache.has(color)) matCache.set(color, new THREE.MeshStandardMaterial({ color, metalness: 0.55, roughness: 0.34 }));
  return matCache.get(color);
}
let shared = null;
function mats() {
  if (shared) return shared;
  shared = {
    glass: new THREE.MeshStandardMaterial({ color: 0x18262e, metalness: 0.85, roughness: 0.22 }),
    trim: new THREE.MeshStandardMaterial({ color: 0x23262b, roughness: 0.7, metalness: 0.2 }),
    tire: new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.95 }),
    hub: new THREE.MeshStandardMaterial({ color: 0xb9c0c6, metalness: 0.8, roughness: 0.3 }),
    headlamp: new THREE.MeshStandardMaterial({ color: 0xfff2c4, emissive: 0xffedb0, emissiveIntensity: 0.7 }),
    taillight: new THREE.MeshStandardMaterial({ color: 0x8a1414, emissive: 0xd42a1e, emissiveIntensity: 0.8 }),
    whitePaint: bodyMat(0xf2f0e9),
    blackPaint: bodyMat(0x1c1f24),
    policeRed: new THREE.MeshStandardMaterial({ color: 0xd42a1e, emissive: 0xff2213, emissiveIntensity: 0.4 }),
    policeBlue: new THREE.MeshStandardMaterial({ color: 0x2255d4, emissive: 0x2244ff, emissiveIntensity: 0.4 }),
  };
  return shared;
}

function box(w, h, d, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}

function buildCarMesh(spec, color, kind) {
  const M = mats();
  const g = new THREE.Group();
  const paint = kind === "police" ? M.whitePaint : bodyMat(color);
  const { L, W, bodyH, cabinH, cabinLen, wheelR } = spec;
  const baseY = wheelR * 0.55;
  // lower body
  g.add(box(W, bodyH, L, paint, 0, baseY + bodyH / 2, 0));
  // shoulder taper: narrower upper body
  g.add(box(W * 0.96, bodyH * 0.42, L * 0.98, paint, 0, baseY + bodyH + bodyH * 0.16, 0));
  // hood / front fascia
  const fascia = box(W * 0.94, bodyH * 0.55, 0.5, paint, 0, baseY + bodyH * 0.62, L / 2 - 0.1);
  g.add(fascia);
  g.add(box(W * 0.72, 0.16, 0.06, M.trim, 0, baseY + bodyH * 0.66, L / 2 + 0.16)); // grille
  // headlights / taillights
  for (const s of [-1, 1]) {
    g.add(box(0.34, 0.13, 0.05, M.headlamp, s * W * 0.32, baseY + bodyH * 0.78, L / 2 + 0.16));
    g.add(box(0.36, 0.12, 0.05, M.taillight, s * W * 0.32, baseY + bodyH * 0.8, -L / 2 - 0.03));
    // mirrors
    g.add(box(0.07, 0.1, 0.16, M.trim, s * (W / 2 + 0.08), baseY + bodyH + cabinH * 0.45, cabinLen * 0.32));
  }
  // cabin (glass) + roof
  const cabinZ = spec.type === "coupe" ? -L * 0.06 : spec.type === "pickup" ? L * 0.16 : spec.type === "van" ? -L * 0.05 : -L * 0.02;
  const cabinY = baseY + bodyH + bodyH * 0.3 + cabinH / 2;
  const cabin = box(W * 0.82, cabinH, cabinLen, M.glass, 0, cabinY, cabinZ);
  g.add(cabin);
  const roof = box(W * 0.7, 0.07, cabinLen * 0.66, paint, 0, baseY + bodyH + bodyH * 0.3 + cabinH + 0.03, cabinZ);
  g.add(roof);
  // painted pillars + sloped windshield/rear glass hint (breaks up the slab look)
  for (const s of [-1, 1]) {
    g.add(box(0.07, cabinH, 0.09, paint, s * (W * 0.41), cabinY, cabinZ + cabinLen * 0.46));
    g.add(box(0.07, cabinH, 0.09, paint, s * (W * 0.41), cabinY, cabinZ - cabinLen * 0.46));
    g.add(box(0.06, cabinH * 0.92, 0.07, paint, s * (W * 0.42), cabinY, cabinZ));
  }
  const shieldF = box(W * 0.78, 0.05, cabinLen * 0.34, M.glass, 0, cabinY + cabinH * 0.32, cabinZ + cabinLen * 0.52);
  shieldF.rotation.x = 0.62; g.add(shieldF);
  const shieldR = box(W * 0.78, 0.05, cabinLen * 0.3, M.glass, 0, cabinY + cabinH * 0.32, cabinZ - cabinLen * 0.52);
  shieldR.rotation.x = -0.58; g.add(shieldR);
  if (spec.type === "pickup") {
    // open bed walls behind cabin
    for (const s of [-1, 1]) g.add(box(0.09, 0.42, L * 0.38, paint, s * (W / 2 - 0.05), baseY + bodyH + 0.15, -(L * 0.24)));
    g.add(box(W * 0.85, 0.42, 0.09, paint, 0, baseY + bodyH + 0.15, -L / 2 + 0.05));
  }
  if (spec.type === "suv" || spec.type === "van") {
    g.add(box(W * 0.9, 0.1, 0.5, M.trim, 0, baseY + bodyH + cabinH + 0.12, cabinZ - cabinLen * 0.3)); // roof rails hint
  }
  if (spec.taxi || kind === "taxi") {
    const signMat = new THREE.MeshBasicMaterial({ color: 0xffd968 });
    g.add(box(0.62, 0.18, 0.22, signMat, 0, baseY + bodyH + cabinH + 0.22, cabinZ));
  }
  // bumpers + side skirts
  g.add(box(W + 0.04, 0.22, 0.18, M.trim, 0, baseY + 0.12, L / 2 + 0.02));
  g.add(box(W + 0.04, 0.22, 0.18, M.trim, 0, baseY + 0.12, -L / 2 - 0.02));
  // police livery: black doors band + light bar
  if (kind === "police") {
    for (const s of [-1, 1]) g.add(box(0.04, bodyH * 0.62, L * 0.42, M.blackPaint, s * (W / 2 + 0.005), baseY + bodyH * 0.62, 0));
    const bar = new THREE.Group();
    bar.position.set(0, baseY + bodyH + cabinH + 0.18, cabinZ);
    const red = box(0.5, 0.14, 0.26, M.policeRed, -0.28, 0, 0);
    const blue = box(0.5, 0.14, 0.26, M.policeBlue, 0.28, 0, 0);
    bar.add(red, blue);
    g.add(bar);
    g.userData.lightBar = { red, blue };
  }
  // wheels: steer group (front) + spin mesh
  const wheels = [];
  const wb = L * 0.58, track = W - 0.28;
  const tireGeo = new THREE.CylinderGeometry(wheelR, wheelR, 0.24, 14);
  tireGeo.rotateZ(Math.PI / 2); // axis -> X
  const hubGeo = new THREE.CylinderGeometry(wheelR * 0.55, wheelR * 0.55, 0.26, 10);
  hubGeo.rotateZ(Math.PI / 2);
  for (const [wx, wz, front] of [[-track / 2, wb / 2, 1], [track / 2, wb / 2, 1], [-track / 2, -wb / 2, 0], [track / 2, -wb / 2, 0]]) {
    const steerG = new THREE.Group();
    steerG.position.set(wx, wheelR, wz);
    const spin = new THREE.Group();
    const tire = new THREE.Mesh(tireGeo, M.tire); tire.castShadow = true;
    const hub = new THREE.Mesh(hubGeo, M.hub);
    spin.add(tire, hub);
    steerG.add(spin);
    g.add(steerG);
    wheels.push({ steerG, spin, local: new THREE.Vector3(wx, -0.15, wz), front: !!front, radius: wheelR, spinAngle: 0, contact: false, compression: 0 });
  }
  return { group: g, wheels };
}

function buildBoatMesh(color) {
  const g = new THREE.Group();
  const paint = bodyMat(color);
  const hull = box(1.1, 0.55, 3.6, paint, 0, 0.0, 0);
  const bow = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.2, 4), paint);
  bow.rotation.x = -Math.PI / 2; bow.rotation.y = Math.PI / 4;
  bow.scale.set(1.35, 1, 0.55);
  bow.position.set(0, 0.02, 2.25); bow.castShadow = true;
  const deck = box(0.95, 0.1, 3.4, new THREE.MeshStandardMaterial({ color: 0xe8e0cc, roughness: 0.8 }), 0, 0.32, 0);
  const cabin = box(0.8, 0.55, 1.15, mats().glass, 0, 0.62, 0.35);
  const roof = box(0.85, 0.07, 1.25, paint, 0, 0.93, 0.35);
  g.add(hull, bow, deck, cabin, roof);
  return g;
}

export class CarManager {
  constructor(scene, RB, phys, worldCtx) {
    this.scene = scene; this.RB = RB; this.phys = phys;
    this.ctx = worldCtx; // {heightAt, graphNodes, adj, roadSamples, docks, waterY}
    this.cars = [];
    this.rnd = mulberry32(4242);
    this.trafficCars = [];
    this.replanBudget = 3;
  }

  _makeBody(x, y, z, yaw, spec, mass = 1100, isBoat = false) {
    const RB = this.RB;
    const body = this.phys.createRigidBody(
      RB.RigidBodyDesc.dynamic().setTranslation(x, y, z)
        .setRotation(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)))
        .setLinearDamping(0.02).setAngularDamping(0.6).setCcdEnabled(true).setCanSleep(true)
    );
    const L = spec.L, W = spec.W;
    this.phys.createCollider(RB.ColliderDesc.cuboid(W / 2, (isBoat ? 0.3 : spec.bodyH * 0.55), L / 2).setDensity(mass / (W * L * 1.2)), body);
    return body;
  }

  spawnCar(opts = {}) {
    const spec = ARCHETYPES[opts.arch ?? Math.floor(this.rnd() * ARCHETYPES.length)];
    const color = opts.color ?? PAINTS[Math.floor(this.rnd() * PAINTS.length)];
    const kind = opts.kind || "civilian";
    const { group, wheels } = buildCarMesh(spec, color, kind === "police" ? "police" : spec.taxi ? "taxi" : "civilian");
    this.scene.add(group);
    const y = opts.y ?? (this.ctx.heightAt(opts.x, opts.zN) + spec.wheelR + 0.55);
    const body = this._makeBody(opts.x, y, -opts.zN, opts.yaw || 0, spec, kind === "police" ? 1250 : 1100);
    const car = {
      spec, kind, group, wheels, body, isBoat: false,
      throttle: 0, steer: 0, brake: 0, handbrake: false,
      speed: 0, damage: 0, ai: null, policeLight: null,
      headlight: null, driven: false,
    };
    if (kind === "police") {
      const spot = new THREE.SpotLight(0xbfd9ff, 0, 60, 0.5, 0.6, 1.2);
      spot.position.set(0, 1.2, spec.L / 2);
      const tgt = new THREE.Object3D(); tgt.position.set(0, 0, 18);
      group.add(spot, tgt); spot.target = tgt;
      car.policeLight = spot;
      car.lightBar = group.userData.lightBar;
    }
    body.userData = { car };
    this.cars.push(car);
    return car;
  }

  spawnBoat(x, zN, yaw, color) {
    const spec = { L: 4.4, W: 1.5, bodyH: 0.6 };
    const group = buildBoatMesh(color ?? PAINTS[Math.floor(this.rnd() * PAINTS.length)]);
    this.scene.add(group);
    const body = this._makeBody(x, this.ctx.waterY + 0.25, -zN, yaw, spec, 700, true);
    const car = { spec, kind: "boat", group, wheels: [], body, isBoat: true, throttle: 0, steer: 0, brake: 0, driven: false, speed: 0, damage: 0, ai: null, headlight: null };
    body.userData = { car };
    this.cars.push(car);
    return car;
  }

  makeHeadlight(car) {
    if (car.headlight) return car.headlight;
    const spot = new THREE.SpotLight(0xfff0c0, 0, 70, 0.46, 0.55, 1.1);
    spot.position.set(0, 1.0, car.spec.L / 2);
    const tgt = new THREE.Object3D(); tgt.position.set(0, 0.2, 26);
    car.group.add(spot, tgt); spot.target = tgt;
    car.headlight = spot;
    return spot;
  }
  setHeadlights(car, on, nightK) {
    const s = this.makeHeadlight(car);
    s.intensity = on ? 260 * nightK + 40 : 0;
  }

  doorWorld(car, side = -1) {
    const p = new THREE.Vector3(side * (car.spec.W / 2 + 0.55), 0, 0.25);
    return car.group.localToWorld(p.clone());
  }

  nearestCar(x, zThree, r, exclude = null) {
    let best = null, bd = r * r;
    for (const c of this.cars) {
      if (c === exclude || c.isBoat) continue;
      const p = c.body.translation();
      const d = (p.x - x) ** 2 + (p.z - zThree) ** 2;
      if (d < bd) { bd = d; best = c; }
    }
    return best;
  }

  // ---- traffic AI on road graph ----
  nearestNode(x, zN) {
    const nodes = this.ctx.graphNodes;
    let bi = 0, bd = 1e18;
    // coarse search then refine is fine at our scale if stepped
    const step = Math.max(1, Math.floor(nodes.length / 4000));
    for (let i = 0; i < nodes.length; i += step) {
      const n = nodes[i], d = (n.x - x) ** 2 + (n.zN - zN) ** 2;
      if (d < bd) { bd = d; bi = i; }
    }
    for (let i = Math.max(0, bi - step * 2); i < Math.min(nodes.length, bi + step * 2); i++) {
      const n = nodes[i], d = (n.x - x) ** 2 + (n.zN - zN) ** 2;
      if (d < bd) { bd = d; bi = i; }
    }
    return bi;
  }
  dijkstra(from, to, maxIter = 60000) {
    const adj = this.ctx.adj, nodes = this.ctx.graphNodes;
    const dist = new Float64Array(nodes.length).fill(Infinity);
    const prev = new Int32Array(nodes.length).fill(-1);
    const heap = [[0, from]]; dist[from] = 0;
    let iter = 0;
    while (heap.length && iter++ < maxIter) {
      // simple binary heap pop
      const top = heap[0], last = heap.pop();
      if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = i * 2 + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[i], heap[m]] = [heap[m], heap[i]]; i = m; } }
      const [d, u] = top;
      if (u === to) break;
      if (d > dist[u]) continue;
      for (const v of adj[u]) {
        const a = nodes[u], b = nodes[v];
        const w = Math.hypot(b.x - a.x, b.zN - a.zN) + 0.01;
        if (dist[u] + w < dist[v]) {
          dist[v] = dist[u] + w; prev[v] = u;
          heap.push([dist[v], v]);
          let i = heap.length - 1;
          while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[i], heap[p]] = [heap[p], heap[i]]; i = p; }
        }
      }
    }
    if (dist[to] === Infinity) return null;
    const path = [];
    let c = to;
    while (c !== -1) { path.push(c); c = prev[c]; }
    return path.reverse();
  }
  newRoute(car) {
    const p = car.body.translation();
    const fw = new THREE.Vector3(0, 0, 1);
    const from = this.nearestNode(p.x, -p.z);
    // random nearby-ish target node (200..900m away by rejection on coords)
    let to = from, tries = 0;
    const nodes = this.ctx.graphNodes;
    while (tries++ < 40) {
      const cand = Math.floor(this.rnd() * nodes.length);
      const a = nodes[from], b = nodes[cand];
      const d = Math.hypot(b.x - a.x, b.zN - a.zN);
      if (d > 220 && d < 950) { to = cand; break; }
    }
    const path = this.dijkstra(from, to);
    car.ai = { path: path && path.length > 2 ? path : null, pi: 1, stuckT: 0, speedo: 9 + this.rnd() * 4 };
  }
  aiInput(car, dt, targetPos = null) {
    const p = car.body.translation();
    const x = p.x, zN = -p.z;
    let tx, tz, desiredSpeed = 10;
    if (targetPos) { // police pursuit: direct seek with slight prediction
      tx = targetPos.x; tz = -targetPos.z;
      desiredSpeed = 17;
    } else {
      if (!car.ai || !car.ai.path) { this.newRoute(car); }
      if (car.ai && car.ai.path) {
        const nodes = this.ctx.graphNodes;
        // advance waypoint index
        while (car.ai.pi < car.ai.path.length) {
          const n = nodes[car.ai.path[car.ai.pi]];
          if (Math.hypot(n.x - x, n.zN - zN) < 7) car.ai.pi++;
          else break;
        }
        if (car.ai.pi >= car.ai.path.length) { this.newRoute(car); return { throttle: 0, steer: 0, brake: 1 }; }
        const ni = car.ai.path[Math.max(0, car.ai.pi - 1)], nj = car.ai.path[car.ai.pi];
        const a = nodes[ni], b = nodes[nj];
        tx = b.x; tz = b.zN;
        // lane offset (right-hand side)
        let dx = b.x - a.x, dz = b.zN - a.zN; const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
        tx += dz * 2.1; tz += -dx * 2.1;
        desiredSpeed = car.ai.speedo;
      } else { tx = x; tz = zN; }
    }
    // heading error
    const rot = car.body.rotation();
    const q = new THREE.Quaternion(rot.x, rot.y, rot.z, rot.w);
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    const fwdYaw = Math.atan2(fwd.x, fwd.z);
    const toYaw = Math.atan2(tx - x, -(tz - zN));
    let err = toYaw - fwdYaw;
    while (err > Math.PI) err -= Math.PI * 2;
    while (err < -Math.PI) err += Math.PI * 2;
    const steer = clamp(-err * 1.6, -1, 1); // steer+ = right turn (yaw decreases)
    let throttle = 0.75, brake = 0;
    const fSpeed = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    const vel = car.body.linvel();
    const fwdSpeed = vel.x * fSpeed.x + vel.z * fSpeed.z;
    if (Math.abs(err) > 0.85) { throttle = 0.35; desiredSpeed = Math.min(desiredSpeed, 7); }
    if (fwdSpeed > desiredSpeed) { throttle = 0; brake = clamp((fwdSpeed - desiredSpeed) * 0.35, 0, 1); }
    if (fwdSpeed < -1) brake = 1;
    // obstacle ahead (any car): stop
    const ahead = this.nearestCar(x + fwd.x * 7, p.z + fwd.z * 7, 4.2, car);
    if (ahead && fwdSpeed > 0.5) { throttle = 0; brake = 1; }
    // stuck detection
    if (Math.abs(fwdSpeed) < 0.6 && throttle > 0) {
      car.aiStuckT = (car.aiStuckT || 0) + dt;
      if (car.aiStuckT > 3.5) { car.aiStuckT = 0; if (!targetPos) this.newRoute(car); car.reverseT = 1.1; }
    } else car.aiStuckT = 0;
    if (car.reverseT > 0) { car.reverseT -= dt; return { throttle: -0.7, steer: -steer, brake: 0 }; }
    return { throttle, steer, brake };
  }

  spawnTraffic(count) {
    const samples = this.ctx.roadSamples;
    for (let i = 0; i < count; i++) {
      const s = samples[Math.floor(this.rnd() * samples.length)];
      // offset to right lane
      const nx = -s.dzN, nz = s.dx;
      const x = s.x + nx * 2.1, zN = s.zN + nz * 2.1;
      const yaw = Math.atan2(s.dx, -(s.dzN));
      const car = this.spawnCar({ x, zN, yaw, y: s.y + 0.8 });
      car.kind = "traffic";
      this.trafficCars.push(car);
      this.newRoute(car);
    }
  }
  spawnParked(count) {
    const samples = this.ctx.roadSamples;
    let done = 0, guard = 0;
    while (done < count && guard++ < count * 30) {
      const s = samples[Math.floor(this.rnd() * samples.length)];
      if (s.y > 1.2) continue; // not on bridges
      const nx = -s.dzN, nz = s.dx;
      const off = s.width / 2 - 1.15;
      const x = s.x + nx * off, zN = s.zN + nz * off;
      if (this.ctx.heightAt(x, zN) < -0.3) continue;
      if (this.nearestCar(x, -zN, 7)) continue;
      const yaw = Math.atan2(s.dx, -(s.dzN)) + (this.rnd() > 0.5 ? 0 : Math.PI);
      const car = this.spawnCar({ x, zN, yaw, y: 0.9 });
      car.kind = "parked";
      car.body.sleep();
      done++;
    }
    return done;
  }
  spawnPoliceAt(x, zN) {
    const car = this.spawnCar({ x, zN, yaw: this.rnd() * Math.PI * 2, kind: "police" });
    car.kind = "police";
    return car;
  }
  spawnBoats() {
    const boats = [];
    for (const d of this.ctx.docks) {
      const bx = d.x + d.dir * 8;
      const boat = this.spawnBoat(bx, d.zN, d.dir > 0 ? Math.PI / 2 : -Math.PI / 2);
      boats.push(boat);
    }
    return boats;
  }

  // ---- per-car physics ----
  _carPhysics(car, input, dt) {
    const body = car.body, phys = this.phys, RB = this.RB;
    const rot = body.rotation();
    const q = new THREE.Quaternion(rot.x, rot.y, rot.z, rot.w);
    const pos = body.translation();
    const vel = body.linvel();
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    const mass = body.mass();
    const fwdSpeed = vel.x * fwd.x + vel.z * fwd.z;
    car.speed = Math.hypot(vel.x, vel.z);
    car.fwdSpeed = fwdSpeed;

    let grounded = 0;
    const suspRest = 0.55;
    for (const w of car.wheels) {
      const originLocal = w.local.clone();
      const origin = originLocal.applyQuaternion(q).add(new THREE.Vector3(pos.x, pos.y, pos.z));
      const dir = new THREE.Vector3(0, -1, 0).applyQuaternion(q);
      const ray = new RB.Ray({ x: origin.x, y: origin.y, z: origin.z }, { x: dir.x, y: dir.y, z: dir.z });
      const hit = phys.castRayAndGetNormal(ray, suspRest + w.radius + 0.4, true, null, null, null, body);
      w.contact = !!hit;
      if (hit) {
        grounded++;
        const toi = hit.timeOfImpact;
        const compression = clamp(1 - (toi - w.radius) / suspRest, 0, 1);
        w.compression = compression;
        // suspension spring along ground-ish up (ray dir inverted)
        const pointVel = body.velocityAtPoint({ x: origin.x, y: origin.y, z: origin.z });
        const velAlong = pointVel.x * dir.x + pointVel.y * dir.y + pointVel.z * dir.z;
        // velAlong>0 = wheel moving down along suspension dir (compressing) -> damper ADDS upward force
        const force = (26000 * compression * suspRest + velAlong * 1500);
        const imp = dir.clone().multiplyScalar(-Math.max(0, force) * dt);
        body.applyImpulseAtPoint(imp, origin, true);
        // drive force at wheel-center height (avoids constant wheelie pitch from contact-patch moment)
        if (input.throttle !== 0) {
          const driveF = input.throttle * 3400 * car.spec.power * (w.front ? 0 : 1) + input.throttle * 1400 * car.spec.power * (w.front ? 1 : 0);
          const imp2 = fwd.clone().multiplyScalar(driveF * dt);
          body.applyImpulseAtPoint(imp2, origin, true);
        }
        w.wheelGroundY = origin.y - toi;
      } else {
        w.compression = 0;
      }
      // visual suspension + spin
      w.steerG.rotation.y = (w.front ? -input.steer * 0.48 : 0);
      w.spinAngle += (fwdSpeed * dt) / w.radius;
      w.spin.rotation.set(w.spinAngle, 0, 0);
      w.steerG.position.y = w.radius - 0.06 + w.compression * 0.16;
    }
    const groundedFrac = grounded / Math.max(1, car.wheels.length);
    // lateral grip (kill sideways velocity) and drag/rolling resistance
    const vRight = vel.x * right.x + vel.z * right.z;
    if (groundedFrac > 0.2) {
      const grip = 7.5 * groundedFrac * dt;
      const imp = right.clone().multiplyScalar(-vRight * mass * Math.min(1, grip));
      body.applyImpulse(imp, true);
    }
    const dragK = 0.32;
    const dragImp = new THREE.Vector3(-vel.x, 0, -vel.z).multiplyScalar(dragK * car.speed * dt * 3.2);
    body.applyImpulse(dragImp, true);
    body.applyImpulse(new THREE.Vector3(-vel.x, 0, -vel.z).multiplyScalar(2.2 * dt * mass * 0.001 * groundedFrac), true);
    // braking
    if (input.brake > 0 && groundedFrac > 0.1) {
      const f = fwdSpeed > 0.4 ? 1 : -1;
      const imp = fwd.clone().multiplyScalar(-f * input.brake * 5200 * dt);
      body.applyImpulse(imp, true);
    }
    if (input.handbrake && groundedFrac > 0.1) {
      const imp = fwd.clone().multiplyScalar(-Math.sign(fwdSpeed) * 6500 * dt);
      body.applyImpulse(imp, true);
      body.applyTorqueImpulse(new THREE.Vector3(0, -input.steer * 4200 * dt, 0), true);
    }
    // steering yaw (speed-sensitive), only meaningful when moving
    if (groundedFrac > 0.1) {
      const sf = clamp(Math.abs(fwdSpeed) / 6, 0, 1) * (1 - clamp(Math.abs(fwdSpeed) / 55, 0, 0.55));
      const dirSign = fwdSpeed >= 0 ? 1 : -1;
      body.applyTorqueImpulse(new THREE.Vector3(0, -input.steer * 3600 * sf * dirSign * dt * (car.spec.L / 4.6), 0), true);
    }
    // anti-roll / self-righting toward world up
    const upTorque = new THREE.Vector3().crossVectors(up, new THREE.Vector3(0, 1, 0));
    body.applyTorqueImpulse(upTorque.multiplyScalar(5200 * dt * (1 + groundedFrac)), true);
    const av = body.angvel();
    body.applyTorqueImpulse(new THREE.Vector3(-av.x, -av.y * 0.35, -av.z).multiplyScalar(900 * dt), true);
    car.groundedFrac = groundedFrac;
    car.rpm = clamp(Math.abs(fwdSpeed) / 18 + Math.abs(input.throttle) * 0.35, 0, 1.6);
  }

  _boatPhysics(car, input, dt) {
    const body = car.body;
    const rot = body.rotation();
    const q = new THREE.Quaternion(rot.x, rot.y, rot.z, rot.w);
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    const pos = body.translation();
    const vel = body.linvel();
    car.speed = Math.hypot(vel.x, vel.z);
    car.fwdSpeed = vel.x * fwd.x + vel.z * fwd.z;
    // buoyancy at 4 corners
    const waterY = this.ctx.waterY;
    for (const [cx, cz] of [[-0.8, 1.6], [0.8, 1.6], [-0.8, -1.6], [0.8, -1.6]]) {
      const lp = new THREE.Vector3(cx, -0.3, cz).applyQuaternion(q);
      const wp = lp.add(new THREE.Vector3(pos.x, pos.y, pos.z));
      const depth = waterY - wp.y;
      const f = depth > 0 ? clamp(depth * 9000, 0, 9000) : 0;
      if (f > 0) {
        const pv = body.velocityAtPoint({ x: wp.x, y: wp.y, z: wp.z });
        const dampF = clamp(-pv.y * 2600, -3000, 3000);
        body.applyImpulseAtPoint(new THREE.Vector3(0, (f + dampF) * dt, 0), wp, true);
      }
    }
    if (input.throttle !== 0) body.applyImpulse(fwd.multiplyScalar(input.throttle * 5200 * dt), true);
    body.applyImpulse(new THREE.Vector3(-vel.x, 0, -vel.z).multiplyScalar(1.1 * car.speed * dt), true);
    body.applyTorqueImpulse(new THREE.Vector3(0, -input.steer * 2600 * dt * clamp(Math.abs(car.fwdSpeed) / 4, 0.25, 1), 0), true);
    // keep upright-ish
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    const t = new THREE.Vector3().crossVectors(up, new THREE.Vector3(0, 1, 0));
    body.applyTorqueImpulse(t.multiplyScalar(4000 * dt), true);
  }

  syncMesh(car) {
    let p = car.body.translation(), r = car.body.rotation();
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z) || !Number.isFinite(r.w)) {
      // NaN guard: restore last valid pose so one bad contact can never poison the world
      if (car._lastGood) {
        car.body.setTranslation({ x: car._lastGood.x, y: car._lastGood.y, z: car._lastGood.z }, true);
        car.body.setLinvel({ x: 0, y: 0, z: 0 });
        car.body.setAngvel({ x: 0, y: 0, z: 0 });
        if (Number.isFinite(car._lastGood.qw)) car.body.setRotation({ x: car._lastGood.qx, y: car._lastGood.qy, z: car._lastGood.qz, w: car._lastGood.qw });
        p = car.body.translation(); r = car.body.rotation();
      }
    } else {
      car._lastGood = { x: p.x, y: p.y, z: p.z, qx: r.x, qy: r.y, qz: r.z, qw: r.w };
    }
    car.group.position.set(p.x, p.y, p.z);
    car.group.quaternion.set(r.x, r.y, r.z, r.w);
  }

  update(dt, drivenCar, drivenInput, policeTarget) {
    for (const car of this.cars) {
      let input = { throttle: 0, steer: 0, brake: 0, handbrake: false };
      if (car === drivenCar && drivenInput) input = drivenInput;
      else if (car.kind === "traffic") input = this.aiInput(car, dt);
      else if (car.kind === "police") input = this.aiInput(car, dt, policeTarget);
      car._input = input;
      if (car.isBoat) this._boatPhysics(car, input, dt);
      else this._carPhysics(car, input, dt);
      this.syncMesh(car);
    }
    // police lightbar flash (shared materials, alternating)
    const phase = Math.floor(performance.now() / 280) % 2 === 0;
    mats().policeRed.emissiveIntensity = phase ? 2.6 : 0.15;
    mats().policeBlue.emissiveIntensity = phase ? 0.15 : 2.6;
  }

  stats() {
    return {
      cars: this.cars.length,
      traffic: this.cars.filter((c) => c.kind === "traffic").length,
      parked: this.cars.filter((c) => c.kind === "parked").length,
      police: this.cars.filter((c) => c.kind === "police").length,
      boats: this.cars.filter((c) => c.isBoat).length,
      variants: 54,
    };
  }
}
