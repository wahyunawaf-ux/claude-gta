// Player character (articulated original figure, KinematicCharacterController, swim/climb/water)
// and instanced pedestrian crowd (130+ distinct agents: walkers, beach strollers, seated
// patrons, staff roles, swimmers, police-uniform figures) with flee/knockdown states.
import * as THREE from "three";
import { mulberry32, clamp, lerp, angleLerp, damp } from "./util.js";

export const SKIN = [0xf2c9a4, 0xe0ac84, 0xc6885a, 0x9a5f3c, 0x6f4226, 0xf7d7b8];
export const SHIRTS = [0xe8e3d8, 0xc23b2e, 0x2e6fc2, 0x3f8a4f, 0xe0a52e, 0x7a4fa3, 0x2ec4b6, 0x23262b, 0xd9c28f, 0xcc5e8a, 0xf2f0e9, 0x35507a];
export const PANTS = [0x2c3e57, 0x3a3a3a, 0x8a7a5c, 0xd9d4c5, 0x5a2e2e, 0x22443a, 0x10151c];
export const HAIR = [0x241a12, 0x3d2817, 0x6e4a2f, 0xa8895a, 0xc9c9c9, 0x111111];

function mat(color, rough = 0.85) { return new THREE.MeshStandardMaterial({ color, roughness: rough }); }

export function makeCharacterMesh(palette, female = false) {
  const g = new THREE.Group();
  const skinM = mat(palette.skin, 0.65), shirtM = mat(palette.shirt, 0.9), pantsM = mat(palette.pants, 0.95), hairM = mat(palette.hair, 0.95), shoeM = mat(0x2a2422, 0.8);
  const torso = new THREE.Mesh(new THREE.BoxGeometry(female ? 0.36 : 0.42, 0.62, 0.24), shirtM);
  torso.position.y = 1.14; torso.castShadow = true; g.add(torso);
  const pelvis = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.22, 0.23), pantsM);
  pelvis.position.y = 0.82; g.add(pelvis);
  const headG = new THREE.Group(); headG.position.y = 1.5; g.add(headG);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.155, 12, 10), skinM);
  head.scale.set(0.95, 1.12, 1.0); head.position.y = 0.15; head.castShadow = true; headG.add(head);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.163, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.52), hairM);
  hair.scale.set(0.98, 1.1, 1.02); hair.position.set(0, 0.17, -0.012); headG.add(hair);
  if (female) {
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.42, 0.08), hairM);
    back.position.set(0, -0.05, -0.13); headG.add(back);
  }
  function limb(w, len, m, shoeMat2) {
    const pivot = new THREE.Group();
    const geo = new THREE.BoxGeometry(w, len, w);
    geo.translate(0, -len / 2, 0);
    const mesh = new THREE.Mesh(geo, m);
    mesh.castShadow = true;
    pivot.add(mesh);
    if (shoeMat2) {
      const shoe = new THREE.Mesh(new THREE.BoxGeometry(w + 0.03, 0.09, 0.24), shoeMat2);
      shoe.position.set(0, -len + 0.045, 0.05);
      pivot.add(shoe);
    }
    return pivot;
  }
  const armL = limb(0.11, 0.6, shirtM, skinM); armL.position.set(-(female ? 0.22 : 0.27), 1.4, 0); g.add(armL);
  const armR = limb(0.11, 0.6, shirtM, skinM); armR.position.set((female ? 0.22 : 0.27), 1.4, 0); g.add(armR);
  const legL = limb(0.14, 0.8, pantsM, shoeM); legL.position.set(-0.11, 0.82, 0); g.add(legL);
  const legR = limb(0.14, 0.8, pantsM, shoeM); legR.position.set(0.11, 0.82, 0); g.add(legR);
  const pistol = new THREE.Group();
  const pm = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.09, 0.24), mat(0x1c1f24, 0.4));
  pm.position.set(0, -0.62, 0.1);
  pistol.add(pm); pistol.visible = false;
  armR.add(pistol);
  return { group: g, torso, headG, armL, armR, legL, legR, pistol };
}

export class PlayerController {
  constructor(scene, RB, phys, ctx, spawn) {
    this.ctx = ctx;
    this.body = phys.createRigidBody(
      RB.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, spawn.y, spawn.zThree).setCcdEnabled(true)
    );
    this.collider = phys.createCollider(
      RB.ColliderDesc.capsule(0.55, 0.34),
      this.body
    );
    this.controller = phys.createCharacterController(0.02);
    this.controller.enableAutostep(0.55, 0.25, true);
    this.controller.setApplyImpulsesToDynamicBodies(true);
    this.controller.setMaxSlopeClimbAngle(55 * Math.PI / 180);
    this.controller.setMinSlopeSlideAngle(62 * Math.PI / 180);
    const palette = { skin: SKIN[1], shirt: 0xe4572e, pants: 0x22443a, hair: HAIR[1] };
    const parts = makeCharacterMesh(palette, false);
    this.parts = parts;
    this.mesh = parts.group;
    scene.add(this.mesh);
    this.yaw = Math.PI; // face -Z? tuned by camera at spawn
    this.vy = 0;
    this.grounded = false;
    this.swimming = false;
    this.drownT = 0;
    this.dead = false;
    this.downT = 0;
    this.walkPhase = 0;
    this.speedNow = 0;
    this.velocity = new THREE.Vector3();
  }
  pos() { return this.body.translation(); }
  setPosition(x, y, zThree) {
    this.body.setTranslation({ x, y, z: zThree }, true);
    this.body.setNextKinematicTranslation({ x, y, z: zThree });
    this.vy = 0; this.downT = 0; this.dead = false; this.drownT = 0;
  }
  update(dt, wishDir, speedMul, jump, armed) {
    if (this.dead) { this.syncMesh(dt, true); return; }
    const { heightAt, waterY } = this.ctx;
    const p = this.pos();
    const feetGround = heightAt(p.x, -p.z);
    const inDeep = feetGround < waterY - 1.15;
    const wasSwim = this.swimming;
    this.swimming = inDeep && p.y < waterY + 0.85; // hysteresis so the surface bobbing doesn't flicker the state
    let vy = this.vy;
    let speed = 4.6 * speedMul;
    if (this.swimming) {
      speed = 2.3 * speedMul;
      // buoyancy toward floating height (capsule center ~ waterY+0.55)
      const targetY = waterY + 0.55;
      vy = clamp((targetY - p.y) * 3.2, -2.2, 2.4);
      // climb-out assist: if ground ahead is rising above water, lift
      const ahead = heightAt(p.x + wishDir.x * 1.1, -(p.z + wishDir.z * 1.1));
      if (ahead > feetGround + 0.25 && ahead > waterY - 0.9) vy = Math.max(vy, 2.4);
      this.drownT += (feetGround < waterY - 3.4) ? dt : -dt * 2;
      this.drownT = clamp(this.drownT, 0, 14);
      if (this.drownT >= 14) { this.dead = true; this.onDeath?.("drown"); }
    } else {
      this.drownT = Math.max(0, this.drownT - dt * 2);
      if (this.grounded) {
        vy = -1.5;
        if (jump) vy = 7.6;
      } else vy = Math.max(vy - 24 * dt, -20);
    }
    this.vy = vy;
    const move = { x: wishDir.x * speed * dt, y: vy * dt, z: wishDir.z * speed * dt };
    this.controller.computeColliderMovement(this.collider, move);
    const mv = this.controller.computedMovement();
    const cur = this.pos();
    const grounded = this.controller.computedGrounded();
    this.grounded = grounded || this.swimming;
    if (this.swimming) this.grounded = false;
    this.body.setNextKinematicTranslation({ x: cur.x + mv.x, y: cur.y + mv.y, z: cur.z + mv.z });
    this.velocity.set(mv.x / Math.max(dt, 1e-4), mv.y / Math.max(dt, 1e-4), mv.z / Math.max(dt, 1e-4));
    this.speedNow = Math.hypot(mv.x, mv.z) / Math.max(dt, 1e-4);
    if (Math.hypot(wishDir.x, wishDir.z) > 0.05) {
      const targetYaw = Math.atan2(wishDir.x, wishDir.z);
      this.yaw = angleLerp(this.yaw, targetYaw, 1 - Math.exp(-12 * dt));
      this.walkPhase += dt * this.speedNow * 2.1;
    }
    this.syncMesh(dt, false, armed);
    return { swimming: this.swimming, grounded: this.grounded, pos: this.pos() };
  }
  knockDown() { this.downT = 2.6; }
  syncMesh(dt, dead, armed = false) {
    const p = this.pos();
    this.mesh.position.set(p.x, p.y - 0.89, p.z);
    this.mesh.rotation.set(0, this.yaw, 0);
    const P = this.parts;
    P.pistol.visible = !!armed;
    if (this.downT > 0) {
      this.downT -= dt;
      this.mesh.rotation.x = -1.35;
      this.mesh.position.y = p.y - 0.55;
      P.armL.rotation.set(0.4, 0, 0.9); P.armR.rotation.set(-0.3, 0, -1.1);
      P.legL.rotation.set(0.15, 0, 0.15); P.legR.rotation.set(-0.1, 0, -0.1);
      return;
    }
    this.mesh.rotation.x = 0;
    if (this.swimming) {
      const s = this.walkPhase * 1.4;
      this.mesh.rotation.x = -0.45;
      P.armL.rotation.set(Math.sin(s) * 1.5 - 0.6, 0, 0.25);
      P.armR.rotation.set(Math.sin(s + Math.PI) * 1.5 - 0.6, 0, -0.25);
      P.legL.rotation.set(Math.sin(s * 0.9) * 0.5, 0, 0);
      P.legR.rotation.set(Math.sin(s * 0.9 + Math.PI) * 0.5, 0, 0);
      if (armed) P.armR.rotation.set(-1.35, 0, -0.1);
      return;
    }
    const amp = clamp(this.speedNow / 4, 0, 1.35);
    const s = Math.sin(this.walkPhase * 2.2);
    P.legL.rotation.set(s * 0.75 * amp, 0, 0);
    P.legR.rotation.set(-s * 0.75 * amp, 0, 0);
    if (armed) {
      P.armR.rotation.set(-1.45, 0, -0.05);
      P.armL.rotation.set(s * 0.5 * amp, 0, 0.12);
    } else {
      P.armL.rotation.set(-s * 0.7 * amp, 0, 0.06);
      P.armR.rotation.set(s * 0.7 * amp, 0, -0.06);
    }
    if (!this.grounded && !this.swimming) { P.legL.rotation.x = 0.35; P.legR.rotation.x = -0.25; }
  }
}

export class Pedestrians {
  constructor(scene, ctx) {
    this.ctx = ctx;
    this.rnd = mulberry32(777);
    const N = 132;
    this.N = N;
    const mk = (geo, colorable = true) => {
      const m = new THREE.MeshLambertMaterial({ color: 0xffffff });
      const im = new THREE.InstancedMesh(geo, m, N);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.castShadow = true;
      scene.add(im);
      return im;
    };
    const torsoGeo = new THREE.BoxGeometry(0.42, 0.62, 0.24); torsoGeo.translate(0, 1.14, 0);
    const headGeo = new THREE.SphereGeometry(0.155, 8, 6); headGeo.scale(0.95, 1.12, 1.0); headGeo.translate(0, 1.66, 0);
    const hairGeo = new THREE.BoxGeometry(0.3, 0.11, 0.3); hairGeo.translate(0, 1.8, -0.015);
    const armGeo = new THREE.BoxGeometry(0.11, 0.6, 0.11); armGeo.translate(0, -0.29, 0);
    const legGeo = new THREE.BoxGeometry(0.14, 0.8, 0.15); legGeo.translate(0, -0.4, 0);
    const capGeo = new THREE.BoxGeometry(0.32, 0.09, 0.34); capGeo.translate(0, 1.83, 0.03);
    this.parts = {
      torso: mk(torsoGeo), head: mk(headGeo), hair: mk(hairGeo),
      armL: mk(armGeo), armR: mk(armGeo), legL: mk(legGeo), legR: mk(legGeo), cap: mk(capGeo),
    };
    this.agents = [];
    const { data } = ctx;
    const paths = data.paths.filter((p) => p.length >= 2);
    for (let i = 0; i < N; i++) {
      const female = this.rnd() > 0.52;
      const role = i < 6 ? "police" : i < 26 ? "beach" : i < 36 ? "swim" : "walk";
      let mode = role === "swim" ? "swim" : role === "beach" ? "walk" : "walk";
      let x, zN2, yaw = this.rnd() * Math.PI * 2;
      let path = null, pi = 0, dirA = 1;
      if (role === "walk" || role === "police") {
        path = paths[Math.floor(this.rnd() * paths.length)];
        pi = Math.floor(this.rnd() * Math.max(1, path.length - 1));
        [x, zN2] = path[pi];
        if (role === "police") mode = "stand";
      } else if (role === "beach") {
        x = 7320 + this.rnd() * 260;
        zN2 = 150 + this.rnd() * (data.size[1] - 300);
        path = [[x, Math.max(30, zN2 - 220)], [x, Math.min(data.size[1] - 30, zN2 + 220)]];
      } else { // swimmer in ocean
        x = 7480 + this.rnd() * 240;
        zN2 = 200 + this.rnd() * (data.size[1] - 400);
      }
      const pal = role === "police"
        ? { skin: SKIN[Math.floor(this.rnd() * SKIN.length)], shirt: 0x1f2f52, pants: 0x16203a, hair: HAIR[Math.floor(this.rnd() * HAIR.length)] }
        : {
            skin: SKIN[Math.floor(this.rnd() * SKIN.length)],
            shirt: SHIRTS[Math.floor(this.rnd() * SHIRTS.length)],
            pants: PANTS[Math.floor(this.rnd() * PANTS.length)],
            hair: HAIR[Math.floor(this.rnd() * HAIR.length)],
          };
      this.agents.push({
        role, mode, x, zN: zN2, yaw, female, pal,
        scale: (female ? 0.93 : 0.98) + this.rnd() * 0.1,
        speed: 1.1 + this.rnd() * 0.9, phase: this.rnd() * 9,
        path, pi, dirA, baseYaw: yaw, downT: 0, fleeT: 0, fleeDx: 0, fleeDz: 0,
        hasCap: role === "police" || this.rnd() > 0.78, seated: false, seatYaw: 0, seatY: 0,
      });
    }
    // colors per part
    const tmpC = new THREE.Color();
    this.agents.forEach((a, i) => {
      this.parts.torso.setColorAt(i, tmpC.setHex(a.pal.shirt));
      this.parts.armL.setColorAt(i, tmpC.setHex(a.pal.shirt));
      this.parts.armR.setColorAt(i, tmpC.setHex(a.pal.shirt));
      this.parts.legL.setColorAt(i, tmpC.setHex(a.pal.pants));
      this.parts.legR.setColorAt(i, tmpC.setHex(a.pal.pants));
      this.parts.head.setColorAt(i, tmpC.setHex(a.pal.skin));
      this.parts.hair.setColorAt(i, tmpC.setHex(a.pal.hair));
      this.parts.cap.setColorAt(i, tmpC.setHex(a.role === "police" ? 0x16203a : a.pal.shirt));
    });
    for (const k in this.parts) {
      const im = this.parts[k];
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    }
    this._m = new THREE.Matrix4(); this._m2 = new THREE.Matrix4();
    this._q = new THREE.Quaternion(); this._q2 = new THREE.Quaternion();
    this._e = new THREE.Euler(); this._v = new THREE.Vector3(); this._s = new THREE.Vector3();
    this._v2 = new THREE.Vector3();
  }
  addSeated(seats) {
    // seats: {x,y,zThree,yaw,role,shop} from interiors; assign first free 'walk' agents
    let used = 0;
    for (const s of seats) {
      const a = this.agents.find((ag) => ag.mode === "walk" && ag.role === "walk" && !ag.seated);
      if (!a) break;
      a.seated = true;
      a.mode = s.role === "patron" ? "sit" : "stand";
      a.x = s.x; a.zN = -s.z; a.yaw = s.yaw; a.seatYaw = s.yaw;
      a.staffRole = s.role;
      // patron ly was seat-top height; convert to floor origin (hips at +0.82*scale)
      a.baseY = s.role === "patron" ? s.y - 0.5 : s.y;
      used++;
    }
    return used;
  }
  triggerFlee(x, zThree, dur = 3) {
    for (const a of this.agents) {
      if (a.seated || a.mode === "swim") continue;
      const d = Math.hypot(a.x - x, a.zN - (-zThree));
      if (d < 26) {
        a.fleeT = dur;
        const ang = Math.atan2(a.x - x, -(a.zN - (-zThree)));
        a.fleeDx = Math.sin(ang); a.fleeDzN = Math.cos(ang);
      }
    }
  }
  hitNear(x, zThree, r = 1.6) {
    let hit = 0;
    for (const a of this.agents) {
      if (a.mode !== "walk" && a.mode !== "stand") continue;
      if (Math.hypot(a.x - x, a.zN - (-zThree)) < r) { a.downT = 3; a.mode = "down"; hit++; }
    }
    return hit;
  }
  update(dt, t) {
    const { heightAt, waterY } = this.ctx;
    const M = this._m, M2 = this._m2;
    this.agents.forEach((a, i) => {
      let y;
      let swing = 0;
      if (a.mode === "down") {
        a.downT -= dt;
        y = heightAt(a.x, a.zN) + 0.18;
        if (a.downT <= 0) { a.mode = a.seated ? "sit" : "walk"; }
      } else if (a.mode === "swim") {
        y = waterY - 1.18 + Math.sin(t * 0.9 + a.phase) * 0.06;
        a.phase += dt * 2.2;
        a.x += Math.sin(a.yaw) * dt * 0.25;
        a.zN += Math.cos(a.yaw) * dt * 0.25;
        if (heightAt(a.x, a.zN) > -1.6) a.yaw += Math.PI * dt * 0.4;
      } else if (a.mode === "sit") {
        y = a.baseY ?? heightAt(a.x, a.zN);
      } else if (a.mode === "stand") {
        y = a.baseY ?? heightAt(a.x, a.zN);
        if (a.role === "police") a.yaw = a.baseYaw + Math.sin(t * 0.35 + a.phase) * 0.7;
        if (a.staffRole === "bartender" || a.staffRole === "chef" || a.staffRole === "barista") {
          a.phase += dt * 1.6;
        }
      } else { // walk / flee
        let sp = a.speed * (a.fleeT > 0 ? 2.1 : 1);
        if (a.fleeT > 0) {
          a.fleeT -= dt;
          a.x += a.fleeDx * sp * dt;
          a.zN += a.fleeDzN * dt * sp;
          a.yaw = Math.atan2(a.fleeDx, -a.fleeDzN);
        } else if (a.path && a.path.length > 1) {
          const target = a.path[a.pi + a.dirA] || a.path[a.pi];
          if (!target) { a.dirA *= -1; }
          else {
            const dx = target[0] - a.x, dzN = target[1] - a.zN;
            const d = Math.hypot(dx, dzN);
            if (d < 1.2) {
              a.pi += a.dirA;
              if (a.pi >= a.path.length - 1 || a.pi <= 0) a.dirA *= -1;
            } else {
              a.x += (dx / d) * sp * dt;
              a.zN += (dzN / d) * sp * dt;
              a.yaw = angleLerp(a.yaw, Math.atan2(dx, -dzN), 1 - Math.exp(-8 * dt));
            }
          }
        }
        y = heightAt(a.x, a.zN);
        a.phase += dt * sp * 3.4;
        swing = Math.sin(a.phase);
      }
      const sc = a.scale;
      const origin = this._v.set(a.x, y, -a.zN);
      const bob = a.mode === "walk" ? Math.abs(Math.sin(a.phase)) * 0.045 : 0;
      // whole-body matrix
      this._e.set(a.mode === "down" ? -1.25 : a.mode === "swim" ? -0.35 : 0, a.yaw, 0);
      this._q.setFromEuler(this._e);
      this._s.set(sc, sc, sc);
      origin.y += bob;
      const bodyM = M.compose(origin, this._q, this._s);
      // torso/head/hair/cap: body matrix with tiny idle sway for staff
      this.parts.torso.setMatrixAt(i, bodyM);
      this.parts.head.setMatrixAt(i, bodyM);
      this.parts.hair.setMatrixAt(i, bodyM);
      const capScale = a.hasCap && a.mode !== "down" ? 1 : 0.0001;
      M2.copy(bodyM).scale(new THREE.Vector3(capScale, capScale, capScale));
      this.parts.cap.setMatrixAt(i, M2);
      // limbs: shoulder/hip offsets in local space, swing rotations
      const limb = (arr, ox, oy, oz, rx, rz, geoScale = 1) => {
        this._v2.set(ox, oy, oz).applyQuaternion(this._q).multiplyScalar(sc).add(origin);
        // note: origin already includes scale via body compose; recompute properly:
        this._v2.set(ox * sc, oy * sc, oz * sc).applyQuaternion(this._q).add(origin);
        this._e.set(rx, a.yaw, rz, "YXZ");
        // rotation = yaw * swingX
        this._q2.setFromEuler(new THREE.Euler(0, a.yaw, 0)).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, rz)));
        const m = new THREE.Matrix4().compose(this._v2, this._q2, new THREE.Vector3(sc * geoScale, sc * geoScale, sc * geoScale));
        arr.setMatrixAt(i, m);
      };
      const seated = a.mode === "sit";
      const legRX = seated ? -1.3 : a.mode === "down" ? 0.15 : a.mode === "swim" ? Math.sin(a.phase) * 0.45 : swing * 0.65;
      let armLrx = -swing * 0.6, armRrx = swing * 0.6;
      if (a.mode === "swim") { armLrx = Math.sin(a.phase) * 1.5 - 0.7; armRrx = Math.sin(a.phase + Math.PI) * 1.5 - 0.7; }
      if (seated) { armLrx = -0.55; armRrx = -0.55; }
      if (a.staffRole === "bartender") armRrx = -0.9 + Math.sin(a.phase) * 0.5;
      if (a.staffRole === "chef") armRrx = -0.8 + Math.abs(Math.sin(a.phase * 1.7)) * 0.55;
      if (a.staffRole === "barista") armLrx = -0.85;
      if (a.mode === "down") { armLrx = 0.5; armRrx = -0.4; }
      const shX = a.female ? 0.22 : 0.27;
      limb(this.parts.armL, -shX, 1.4, 0, armLrx, 0.07);
      limb(this.parts.armR, shX, 1.4, 0, armRrx, -0.07);
      limb(this.parts.legL, -0.11, 0.82, 0, legRX, 0.02);
      limb(this.parts.legR, 0.11, 0.82, 0, seated ? -1.3 : a.mode === "down" ? -0.1 : a.mode === "swim" ? Math.sin(a.phase + Math.PI) * 0.45 : -swing * 0.65, -0.02);
    });
    for (const k in this.parts) this.parts[k].instanceMatrix.needsUpdate = true;
  }
}
