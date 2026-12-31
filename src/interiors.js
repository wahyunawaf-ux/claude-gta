// Enterable businesses near spawn: original sushi counter, cafe, pizzeria, cocktail bar.
// Each has unique name/theme/colors/layout, solid counters, and dynamic furniture
// (chairs/stools/tables with real mass) that can be bumped and knocked over.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { mulberry32, canvasTexture, clamp } from "./util.js";

export const SHOP_DEFS = [
  { key: "sushi", name: "UMI COUNTER", sub: "sushi · robata · sake", color: "#20303a", accent: "#e4572e", price: 18, robYield: 180 },
  { key: "cafe", name: "CAFÉ BRISA", sub: "espresso · pastries", color: "#efe3cc", accent: "#b5522d", price: 7, robYield: 90 },
  { key: "pizza", name: "FORNO VIVO", sub: "wood-fired pizza", color: "#3a241c", accent: "#ff8c2e", price: 14, robYield: 140 },
  { key: "bar", name: "BARREL & BLOOM", sub: "cocktails · vinyl nights", color: "#241a2e", accent: "#c9a45c", price: 16, robYield: 260 },
];

function pickPoi(data, pred, cx, czN, used) {
  let best = null, bd = 1e18;
  for (const [x, zN, type, cuisine] of data.pois) {
    const k = x.toFixed(0) + "," + zN.toFixed(0);
    if (used.has(k)) continue;
    if (!pred(type, cuisine)) continue;
    const d = (x - cx) ** 2 + (zN - czN) ** 2;
    if (d < bd) { bd = d; best = { x, zN, type, cuisine: cuisine || "" }; }
  }
  if (best) used.add(best.x.toFixed(0) + "," + best.zN.toFixed(0));
  return best;
}

export function chooseInteriorSites(data, spawn) {
  const used = new Set();
  const preds = [
    (t, c) => /sushi|japanese/i.test(c) || t === "restaurant",
    (t, c) => t === "cafe" || /coffee/i.test(c),
    (t, c) => /pizza|italian/i.test(c) || t === "fast_food",
    (t, c) => t === "bar" || /cocktail/i.test(c),
  ];
  const sites = [];
  for (let i = 0; i < 4; i++) {
    const poi = pickPoi(data, preds[i], spawn.x, spawn.zN, used) || pickPoi(data, () => true, spawn.x, spawn.zN, used);
    if (!poi) continue;
    // suppress nearest building (replace it with the custom unit)
    let bi = -1, bd = 1e18;
    data.buildings.forEach((b, idx) => {
      const d = (b[0] - poi.x) ** 2 + (b[1] - poi.zN) ** 2;
      if (d < bd) { bd = d; bi = idx; }
    });
    // face nearest road point
    let yaw = 0, bd2 = 1e18, rx = poi.x + 10, rz = poi.zN;
    for (const road of data.roads) {
      for (const [x, zN] of road.p) {
        const d = (x - poi.x) ** 2 + (zN - poi.zN) ** 2;
        if (d < bd2) { bd2 = d; rx = x; rz = zN; }
      }
    }
    const dirx = rx - poi.x, dirz = -(rz - poi.zN); // three coords
    yaw = Math.atan2(dirx, dirz);
    // Suppress the nearest building when it plausibly overlaps the shop unit footprint.
    // (Was gated on bd2 = road distance: 3 of 4 sites got -1 and kept a ghost building
    // collider + mesh over the shop, freezing the player at the door.)
    sites.push({ ...SHOP_DEFS[i], x: poi.x, zN: poi.zN, yaw, buildingIndex: bd < 4900 ? bi : -1, poiType: poi.type });
  }
  return sites;
}

function signTexture(def) {
  return canvasTexture(512, 128, (g, w, h) => {
    g.fillStyle = def.color; g.fillRect(0, 0, w, h);
    g.fillStyle = def.accent; g.fillRect(0, h - 14, w, 14);
    g.fillStyle = def.key === "cafe" ? "#4a2c17" : "#f5ecd7";
    g.font = "900 52px Georgia, serif"; g.textAlign = "center";
    g.fillText(def.name, w / 2, 58);
    g.font = "600 25px Georgia, serif"; g.fillStyle = def.accent;
    g.fillText(def.sub, w / 2, 96);
  }, { THREE });
}

export function buildInteriors(scene, RB, phys, sites, heightAt) {
  const rnd = mulberry32(99);
  const dynamics = []; // {body, mesh}
  const seats = [];    // {x,zThree,yaw,role}
  const updaters = [];
  const interact = [];
  const root = new THREE.Group();
  scene.add(root);
  const fixedBody = phys.createRigidBody(RB.RigidBodyDesc.fixed().setTranslation(0, 0, 0));

  function worldBox(group, mesh, w, h, d, lx, ly, lz, mat, opts = {}) {
    mesh.position.set(lx, ly, lz);
    group.add(mesh);
    if (!opts.noCollider) {
      group.updateMatrixWorld(true);
      const wp = new THREE.Vector3(lx, ly, lz).applyMatrix4(group.matrixWorld);
      const q = new THREE.Quaternion();
      group.getWorldQuaternion(q);
      phys.createCollider(
        RB.ColliderDesc.cuboid(w / 2, h / 2, d / 2).setTranslation(wp.x, wp.y, wp.z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }),
        fixedBody
      );
    }
    return mesh;
  }
  function dynProp(group, mesh, lx, ly, lz, hw, hh, hd, mass = 3) {
    group.updateMatrixWorld(true);
    const wp = new THREE.Vector3(lx, ly, lz).applyMatrix4(group.matrixWorld);
    const q = new THREE.Quaternion(); group.getWorldQuaternion(q);
    scene.add(mesh);
    mesh.position.copy(wp); mesh.quaternion.copy(q);
    const body = phys.createRigidBody(
      RB.RigidBodyDesc.dynamic().setTranslation(wp.x, wp.y, wp.z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
        .setLinearDamping(0.35).setAngularDamping(0.7).setCcdEnabled(true)
    );
    phys.createCollider(RB.ColliderDesc.cuboid(hw, hh, hd).setDensity(mass / Math.max(0.01, 8 * hw * hh * hd)), body);
    dynamics.push({ body, mesh });
    return mesh;
  }
  function box(w, h, d, mat) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.castShadow = true; m.receiveShadow = true;
    return m;
  }

  for (const site of sites) {
    const gy = Math.max(heightAt(site.x, site.zN), 0);
    const g = new THREE.Group();
    g.position.set(site.x, gy, -site.zN);
    g.rotation.y = site.yaw;
    root.add(g);
    const W = 13, D = 11, Hh = 4.3;
    const wallMat = new THREE.MeshStandardMaterial({ color: site.key === "cafe" ? 0xf0e2c4 : site.key === "sushi" ? 0xd8cfc0 : site.key === "pizza" ? 0x8a5c40 : 0x453354, roughness: 0.9 });
    const trimMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(site.accent), roughness: 0.55 });
    const woodMat = new THREE.MeshStandardMaterial({ color: site.key === "bar" ? 0x5d3d24 : 0x9a7248, roughness: 0.8 });
    const floorMat = new THREE.MeshStandardMaterial({ color: site.key === "cafe" ? 0xd9c9a8 : site.key === "sushi" ? 0x8f8a80 : site.key === "pizza" ? 0xa08a72 : 0x3d2f4a, roughness: 0.7 });

    // floor + back/side walls + roof
    worldBox(g, box(W, 0.12, D, floorMat), W, 0.12, D, 0, 0.06, 0, floorMat);
    worldBox(g, box(W, Hh, 0.35, wallMat), W, Hh, 0.35, 0, Hh / 2, -D / 2 + 0.18, wallMat);
    worldBox(g, box(0.35, Hh, D, wallMat), 0.35, Hh, D, -W / 2 + 0.18, Hh / 2, 0, wallMat);
    worldBox(g, box(0.35, Hh, D, wallMat), 0.35, Hh, D, W / 2 - 0.18, Hh / 2, 0, wallMat);
    worldBox(g, box(W + 0.5, 0.3, D + 0.5, trimMat), W + 0.5, 0.3, D + 0.5, 0, Hh + 0.1, 0, trimMat);
    // front facade: two segments + lintel, door gap at x=-2.2 (1.9 wide, 2.7 high), glass windows
    const doorX = -2.2;
    const leftW = (doorX - 0.95) - (-W / 2);
    worldBox(g, box(leftW, Hh, 0.35, wallMat), leftW, Hh, 0.35, (-W / 2 + (doorX - 0.95)) / 2, Hh / 2, D / 2 - 0.18, wallMat);
    // right segment from doorX+0.95 to W/2
    worldBox(g, box(W / 2 - (doorX + 0.95), Hh, 0.35, wallMat), W / 2 - (doorX + 0.95), Hh, 0.35, (doorX + 0.95 + W / 2) / 2, Hh / 2, D / 2 - 0.18, wallMat);
    worldBox(g, box(1.9, Hh - 2.7, 0.35, wallMat), 1.9, Hh - 2.7, 0.35, doorX, 2.7 + (Hh - 2.7) / 2, D / 2 - 0.18, wallMat);
    const glassMat = new THREE.MeshStandardMaterial({ color: 0xbfe3ea, transparent: true, opacity: 0.38, roughness: 0.1, metalness: 0.2 });
    worldBox(g, new THREE.Mesh(new THREE.BoxGeometry(W - 3.4, 1.5, 0.06), glassMat), W - 3.4, 1.5, 0.06, 0.6, 1.85, D / 2 - 0.05, glassMat, { noCollider: true });
    // sign
    const sign = new THREE.Mesh(new THREE.BoxGeometry(6.4, 1.5, 0.18), [
      woodMat, woodMat, woodMat, woodMat,
      new THREE.MeshStandardMaterial({ map: signTexture(site), emissive: 0xffffff, emissiveMap: signTexture(site), emissiveIntensity: 0.35, roughness: 0.6 }),
      woodMat,
    ]);
    sign.position.set(0, 3.55, D / 2 + 0.15);
    g.add(sign);
    // interior light
    const pl = new THREE.PointLight(site.key === "pizza" ? 0xff9a3d : site.key === "bar" ? 0xffc98a : 0xfff1d6, 30, 13, 1.8);
    pl.position.set(0, 3.3, 0.5);
    g.add(pl);

    const localToWorldSeat = (lx, ly, lz, yawLocal, role) => {
      g.updateMatrixWorld(true);
      const wp = new THREE.Vector3(lx, ly, lz).applyMatrix4(g.matrixWorld);
      seats.push({ x: wp.x, y: wp.y, z: wp.z, yaw: site.yaw + yawLocal, role, shop: site.key });
    };

    if (site.key === "sushi") {
      const counterMat = new THREE.MeshStandardMaterial({ color: 0x6e4a2f, roughness: 0.5 });
      worldBox(g, box(7.5, 1.05, 0.95, counterMat), 7.5, 1.05, 0.95, -1, 0.52, -3.1, counterMat);
      worldBox(g, box(7.7, 0.09, 1.15, new THREE.MeshStandardMaterial({ color: 0xe8e0cc, roughness: 0.35 })), 7.7, 0.09, 1.15, -1, 1.09, -3.1, counterMat);
      // conveyor belt with moving nigiri/maki pieces
      const belt = new THREE.Group(); belt.position.set(-1, 1.22, -2.35); g.add(belt);
      const beltMesh = box(6.8, 0.07, 0.5, new THREE.MeshStandardMaterial({ color: 0x333a40, roughness: 0.4 }));
      belt.add(beltMesh);
      const pieces = [];
      const riceMat = new THREE.MeshStandardMaterial({ color: 0xf6f1e2, roughness: 0.8 });
      const fishMats = [0xe4572e, 0xd94f6a, 0x7fb069, 0xe8a13a].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.45 }));
      for (let i = 0; i < 14; i++) {
        const piece = new THREE.Group();
        const rice = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.07, 0.1), riceMat);
        const topMat = fishMats[i % 4];
        if (i % 3 === 2) { // maki roll
          const roll = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.09, 10), new THREE.MeshStandardMaterial({ color: 0x22301f, roughness: 0.6 }));
          roll.rotation.x = Math.PI / 2; roll.position.y = 0.05; piece.add(roll);
        } else {
          const fish = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.035, 0.11), topMat);
          fish.position.y = 0.055; piece.add(fish);
        }
        rice.position.y = 0.035;
        piece.add(rice);
        piece.position.set(-3.2 + i * 0.48, 0.06, 0);
        belt.add(piece); pieces.push(piece);
      }
      updaters.push((dt) => {
        for (const p of pieces) { p.position.x += dt * 0.35; if (p.position.x > 3.3) p.position.x = -3.3; }
      });
      // stools (dynamic) + seated patrons + chef
      for (let i = 0; i < 5; i++) {
        const sx = -4 + i * 1.5;
        const stool = new THREE.Group();
        const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.09, 12), new THREE.MeshStandardMaterial({ color: 0x8a2f26, roughness: 0.55 }));
        seat.position.y = 0.62; seat.castShadow = true;
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.58, 8), new THREE.MeshStandardMaterial({ color: 0x555b61, metalness: 0.7, roughness: 0.4 }));
        leg.position.y = 0.3;
        stool.add(seat, leg);
        dynProp(g, stool, sx, 0.0, -2.1, 0.22, 0.34, 0.22, 4);
        localToWorldSeat(sx, 0.67, -2.1, Math.PI, "patron");
      }
      localToWorldSeat(-1.5, 0, -4.3, 0, "chef");
      // hanging lanterns
      for (let i = 0; i < 3; i++) {
        const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffd9a0 }));
        lamp.position.set(-3.5 + i * 2.4, 2.9, -3.0); g.add(lamp);
      }
      interact.push({ shop: site.key, name: site.name, price: site.price, robYield: site.robYield, x: site.x, zN: site.zN });
    }

    if (site.key === "cafe") {
      const counterMat = new THREE.MeshStandardMaterial({ color: 0xcfb98d, roughness: 0.6 });
      worldBox(g, box(5.2, 1.02, 0.85, counterMat), 5.2, 1.02, 0.85, -2.4, 0.51, -3.4, counterMat);
      // espresso machine
      const machine = new THREE.Group(); machine.position.set(-3.4, 1.05, -3.5); g.add(machine);
      const mBody = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.55, 0.55), new THREE.MeshStandardMaterial({ color: 0xb9c0c6, metalness: 0.85, roughness: 0.25 }));
      mBody.position.y = 0.28; machine.add(mBody);
      for (let i = 0; i < 2; i++) {
        const pf = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.16, 8), new THREE.MeshStandardMaterial({ color: 0x2c2c2c, metalness: 0.6, roughness: 0.4 }));
        pf.rotation.z = Math.PI / 2.4; pf.position.set(-0.25 + i * 0.5, 0.16, 0.32); machine.add(pf);
        const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.035, 0.07, 10), new THREE.MeshStandardMaterial({ color: 0xf4efe4, roughness: 0.5 }));
        cup.position.set(-0.25 + i * 0.5, 0.03, 0.36); machine.add(cup);
      }
      // pastry case with croissants & cakes
      const caseGlass = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.5, 0.6), new THREE.MeshStandardMaterial({ color: 0xcfe8ee, transparent: true, opacity: 0.32, roughness: 0.08 }));
      caseGlass.position.set(-1.2, 1.28, -3.35); g.add(caseGlass);
      const pastryMat = new THREE.MeshStandardMaterial({ color: 0xd99b4e, roughness: 0.7 });
      for (let i = 0; i < 8; i++) {
        const cr = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.038, 6, 10, Math.PI * 1.25), pastryMat);
        cr.rotation.x = Math.PI / 2; cr.rotation.z = i;
        cr.position.set(-1.95 + (i % 4) * 0.45, 1.12, -3.5 + Math.floor(i / 4) * 0.3);
        g.add(cr);
      }
      // menu board
      const menuTex = canvasTexture(256, 192, (ctx, w, h) => {
        ctx.fillStyle = "#2b2118"; ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = "#ffcf4d"; ctx.font = "900 26px Georgia"; ctx.textAlign = "center"; ctx.fillText("CAFÉ BRISA", w / 2, 34);
        ctx.fillStyle = "#f0e6d2"; ctx.font = "19px Georgia"; ctx.textAlign = "left";
        ["espresso ....... 4", "cortado ........ 5", "croissant ...... 4", "guava tart ..... 6", "cold brew ...... 6"].forEach((s, i) => ctx.fillText(s, 22, 72 + i * 24));
      }, { THREE });
      const menu = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 1.5), new THREE.MeshStandardMaterial({ map: menuTex, roughness: 0.85 }));
      menu.position.set(-2.4, 2.6, -5.28); g.add(menu);
      // tables + chairs (dynamic)
      for (const [tx, tz] of [[1.8, -1], [3.6, 1.2], [0.6, 2.2]]) {
        const table = new THREE.Group();
        const top = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.05, 16), new THREE.MeshStandardMaterial({ color: 0xf3ead8, roughness: 0.5 }));
        top.position.y = 0.74; top.castShadow = true;
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.72, 8), new THREE.MeshStandardMaterial({ color: 0x6b6f74, metalness: 0.6, roughness: 0.4 }));
        leg.position.y = 0.37;
        table.add(top, leg);
        dynProp(g, table, tx, 0, tz, 0.5, 0.38, 0.5, 6);
        for (let ci = 0; ci < 2; ci++) {
          const chair = makeChair(new THREE.MeshStandardMaterial({ color: 0xb5522d, roughness: 0.6 }));
          dynProp(g, chair, tx + (ci ? 0.95 : -0.95), 0, tz + (ci ? 0.4 : -0.3), 0.24, 0.45, 0.24, 2.5);
        }
        localToWorldSeat(tx + 0.95, 0.46, tz + 0.4, Math.PI * 0.85, "patron");
      }
      localToWorldSeat(-2.9, 0, -4.5, 0, "barista");
      interact.push({ shop: site.key, name: site.name, price: site.price, robYield: site.robYield, x: site.x, zN: site.zN });
    }

    if (site.key === "pizza") {
      const ovenMat = new THREE.MeshStandardMaterial({ color: 0x6e4630, roughness: 0.95 });
      worldBox(g, box(3.6, 2.5, 1.5, ovenMat), 3.6, 2.5, 1.5, -1.5, 1.25, -4.2, ovenMat);
      const fireMat = new THREE.MeshBasicMaterial({ color: 0xff7b24 });
      const fire = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 0.95), fireMat);
      fire.position.set(-1.5, 0.85, -3.42); g.add(fire);
      const ovenLight = new THREE.PointLight(0xff8c2e, 18, 9, 1.8);
      ovenLight.position.set(-1.5, 1.1, -2.9); g.add(ovenLight);
      updaters.push((dt, t) => {
        const f = 0.82 + Math.sin(t * 11) * 0.1 + Math.sin(t * 23.7) * 0.08;
        fireMat.color.setHSL(0.07, 1, 0.45 + f * 0.12);
        ovenLight.intensity = 15 + f * 7;
      });
      // wood pile
      const logMat = new THREE.MeshStandardMaterial({ color: 0x8a6a45, roughness: 1 });
      for (let i = 0; i < 7; i++) {
        const log = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.9, 7), logMat);
        log.rotation.z = Math.PI / 2; log.rotation.y = (rnd() - 0.5) * 0.4;
        log.position.set(1.6 + (i % 3) * 0.22, 0.12 + Math.floor(i / 3) * 0.18, -4.3);
        log.castShadow = true; g.add(log);
      }
      // pizza counter with pizzas
      const cMat = new THREE.MeshStandardMaterial({ color: 0xb9a68a, roughness: 0.7 });
      worldBox(g, box(4.6, 1.0, 1.0, cMat), 4.6, 1.0, 1.0, -1.2, 0.5, -2.6, cMat);
      for (let i = 0; i < 3; i++) {
        const pz = new THREE.Group(); pz.position.set(-2.6 + i * 1.4, 1.04, -2.6); g.add(pz);
        const crust = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.36, 0.05, 18), new THREE.MeshStandardMaterial({ color: 0xe3b978, roughness: 0.8 }));
        const sauce = new THREE.Mesh(new THREE.CylinderGeometry(0.29, 0.29, 0.02, 18), new THREE.MeshStandardMaterial({ color: 0xc23b22, roughness: 0.6 }));
        sauce.position.y = 0.03; pz.add(crust, sauce);
        for (let j = 0; j < 5; j++) {
          const top = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.015, 10), new THREE.MeshStandardMaterial({ color: j % 2 ? 0xf2e3b3 : 0x8f2f1d, roughness: 0.6 }));
          top.position.set((rnd() - 0.5) * 0.4, 0.05, (rnd() - 0.5) * 0.4); pz.add(top);
        }
      }
      for (const [tx, tz] of [[2.6, -0.6], [2.4, 2.2]]) {
        const table = new THREE.Group();
        const top = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.06, 0.85), new THREE.MeshStandardMaterial({ color: 0x9a7248, roughness: 0.7 }));
        top.position.y = 0.76; top.castShadow = true;
        table.add(top);
        for (const lx of [-0.55, 0.55]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.74, 0.7), new THREE.MeshStandardMaterial({ color: 0x6e5133, roughness: 0.8 }));
          leg.position.set(lx, 0.37, 0); table.add(leg);
        }
        dynProp(g, table, tx, 0, tz, 0.62, 0.4, 0.42, 7);
        for (let ci = 0; ci < 2; ci++) {
          dynProp(g, makeChair(new THREE.MeshStandardMaterial({ color: 0x7a4a2b, roughness: 0.7 })), tx + (ci ? 1.0 : -1.0), 0, tz, 0.24, 0.45, 0.24, 2.5);
        }
      }
      localToWorldSeat(-1.5, 0, -3.6, 0, "chef");
      interact.push({ shop: site.key, name: site.name, price: site.price, robYield: site.robYield, x: site.x, zN: site.zN });
    }

    if (site.key === "bar") {
      const barMat = new THREE.MeshStandardMaterial({ color: 0x3d2b1c, roughness: 0.45 });
      worldBox(g, box(6.4, 1.12, 0.95, barMat), 6.4, 1.12, 0.95, -1, 0.56, -3.2, barMat);
      worldBox(g, box(6.6, 0.07, 1.2, new THREE.MeshStandardMaterial({ color: 0xc9a45c, metalness: 0.55, roughness: 0.35 })), 6.6, 0.07, 1.2, -1, 1.16, -3.2, barMat);
      // back-bar shelves with distinct bottles (instanced)
      const bottleGeo = mergeGeometries([
        new THREE.CylinderGeometry(0.045, 0.05, 0.3, 8).translate(0, 0.15, 0).toNonIndexed(),
        new THREE.CylinderGeometry(0.016, 0.045, 0.14, 8).translate(0, 0.36, 0).toNonIndexed(),
      ]);
      const bottleMat = new THREE.MeshStandardMaterial({ roughness: 0.25, metalness: 0.1 });
      const bottles = new THREE.InstancedMesh(bottleGeo, bottleMat, 72);
      const palette = [0x7a2f1d, 0x2f6b4f, 0xc9a45c, 0xffffff, 0x35507a, 0x8a3324, 0xd9d3c3];
      const bm = new THREE.Matrix4(), bq = new THREE.Quaternion(), bs = new THREE.Vector3(1, 1, 1);
      let bidx = 0;
      for (let shelf = 0; shelf < 3; shelf++) {
        const sy = 1.75 + shelf * 0.55;
        const shelfMesh = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.05, 0.32), barMat);
        shelfMesh.position.set(-1, sy, -5.15); g.add(shelfMesh);
        for (let i = 0; i < 24 && bidx < 72; i++) {
          bm.compose(new THREE.Vector3(-4 + i * 0.26, sy + 0.03, -5.15), bq, bs);
          // bottles are children of rotated group: set local matrix via group-local coords
          bottles.setMatrixAt(bidx, bm);
          bottles.setColorAt(bidx, new THREE.Color(palette[Math.floor(rnd() * palette.length)]));
          bidx++;
        }
      }
      bottles.count = bidx;
      g.add(bottles);
      // beer taps on counter
      for (let i = 0; i < 3; i++) {
        const tap = new THREE.Group(); tap.position.set(-2.6 + i * 0.7, 1.2, -3.35); g.add(tap);
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.34, 8), new THREE.MeshStandardMaterial({ color: 0xb9c0c6, metalness: 0.85, roughness: 0.25 }));
        col.position.y = 0.17; tap.add(col);
        const handle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.2, 0.05), new THREE.MeshStandardMaterial({ color: [0xc22e2e, 0x2e7ac2, 0xe0a52e][i], roughness: 0.5 }));
        handle.position.set(0, 0.36, -0.06); handle.rotation.x = -0.5; tap.add(handle);
      }
      // velvet booths along right wall (solid)
      const boothMat = new THREE.MeshStandardMaterial({ color: 0x6e2438, roughness: 0.95 });
      for (let i = 0; i < 2; i++) {
        const bz = -1.4 + i * 2.6;
        worldBox(g, box(0.75, 1.15, 2.2, boothMat), 0.75, 1.15, 2.2, 5.6, 0.57, bz, boothMat);
        const table = new THREE.Group();
        const top = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.05, 1.5), new THREE.MeshStandardMaterial({ color: 0x2e2018, roughness: 0.4 }));
        top.position.y = 0.72; top.castShadow = true; table.add(top);
        dynProp(g, table, 4.7, 0, bz, 0.35, 0.38, 0.72, 5);
      }
      // bar stools (dynamic, round vinyl seats)
      for (let i = 0; i < 5; i++) {
        const sx = -3.6 + i * 1.3;
        const stool = new THREE.Group();
        const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.23, 0.1, 12), new THREE.MeshStandardMaterial({ color: 0x7a2436, roughness: 0.5 }));
        seat.position.y = 0.78; seat.castShadow = true;
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.74, 8), new THREE.MeshStandardMaterial({ color: 0xc9a45c, metalness: 0.8, roughness: 0.3 }));
        leg.position.y = 0.37;
        stool.add(seat, leg);
        dynProp(g, stool, sx, 0, -2.35, 0.21, 0.4, 0.21, 4);
        if (i % 2 === 0) localToWorldSeat(sx, 0.83, -2.35, Math.PI, "patron");
      }
      localToWorldSeat(-1.2, 0, -4.3, 0, "bartender");
      interact.push({ shop: site.key, name: site.name, price: site.price, robYield: site.robYield, x: site.x, zN: site.zN });
    }

    site.center = { x: site.x, zThree: -site.zN };
    site.interactPoint = (() => {
      g.updateMatrixWorld(true);
      const wp = new THREE.Vector3(doorX, 0, D / 2 - 1.6).applyMatrix4(g.matrixWorld);
      return { x: wp.x, z: wp.z };
    })();
  }

  return {
    seats, interact, sites,
    update(dt, t) {
      for (const u of updaters) u(dt, t);
      for (const d of dynamics) {
        const p = d.body.translation(), r = d.body.rotation();
        d.mesh.position.set(p.x, p.y, p.z);
        d.mesh.quaternion.set(r.x, r.y, r.z, r.w);
      }
    },
    dynamicsCount: dynamics.length,
  };
}

function makeChair(mat) {
  const chair = new THREE.Group();
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.05, 0.44), mat);
  seat.position.y = 0.46; seat.castShadow = true;
  const back = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.52, 0.05), mat);
  back.position.set(0, 0.74, -0.2); back.castShadow = true;
  chair.add(seat, back);
  for (const [lx, lz] of [[-0.19, -0.18], [0.19, -0.18], [-0.19, 0.18], [0.19, 0.18]]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.46, 0.045), mat);
    leg.position.set(lx, 0.23, lz);
    chair.add(leg);
  }
  return chair;
}
