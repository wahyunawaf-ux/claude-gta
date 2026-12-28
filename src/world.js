// World construction: OSM terrain heightfield (+Rapier collider), roads & bridge decks,
// merged building masses with district facade textures, instanced palms/lamps, parks,
// marinas/docks, signs. One owner file for static city geometry.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { mulberry32, clamp, lerp, smoothstep, canvasTexture } from "./util.js";

const WATER_Y = -0.45;

export function lonLatToXZ(lon, lat, data) {
  const [lon0, lat0] = data.bbox;
  const mPerLon = 111320 * Math.cos((lat0 * Math.PI) / 180);
  return [(lon - lon0) * mPerLon, (lat - lat0) * 110540];
}

export function makeHeightAt(data) {
  const { heights, cols, rows, cell } = data;
  return (x, zN) => {
    if (!Number.isFinite(x) || !Number.isFinite(zN)) return 0;
    const fx = clamp(x / cell, 0, cols - 1.001);
    const fz = clamp(zN / cell, 0, rows - 1.001);
    const c0 = Math.floor(fx), r0 = Math.floor(fz);
    const tx = fx - c0, tz = fz - r0;
    const h00 = heights[r0][c0], h10 = heights[r0][c0 + 1];
    const h01 = heights[r0 + 1][c0], h11 = heights[r0 + 1][c0 + 1];
    return lerp(lerp(h00, h10, tx), lerp(h01, h11, tx), tz);
  };
}

// ---------- procedural canvas textures (all original artwork) ----------
function facadeTexture(kind, THREE_) {
  const W = 256, H = 256;
  const palettes = [
    { bg: "#f6d9b8", band: "#e88ca0", win: "#2e5a6b", trim: "#fff4e0" }, // 0 art deco pastel
    { bg: "#efe6d4", band: "#d9c7a7", win: "#3a6b7c", trim: "#ffffff" }, // 1 midrise stucco
    { bg: "#e8ddc8", band: "#b9a888", win: "#33555f", trim: "#f7efe0" }, // 2 causeway/island
    { bg: "#31465c", band: "#22384e", win: "#9fd4e8", trim: "#5b7d99" }, // 3 glass tower
    { bg: "#e3d3ae", band: "#c2a878", win: "#4a5d66", trim: "#f2e7cd" }, // 4 residential
    { bg: "#f3e3c2", band: "#e0975a", win: "#2f6d7a", trim: "#ffffff" }, // 5 hotel
  ];
  const P = palettes[kind] || palettes[1];
  return canvasTexture(W, H, (g) => {
    g.fillStyle = P.bg; g.fillRect(0, 0, W, H);
    const floors = kind === 3 ? 10 : 6;
    const fh = H / floors;
    for (let f = 0; f < floors; f++) {
      const y = f * fh;
      g.fillStyle = P.band; g.fillRect(0, y, W, Math.max(3, fh * 0.16));
      g.fillStyle = P.trim; g.fillRect(0, y + fh * 0.2, W, 2);
      const cols = 5;
      for (let cxi = 0; cxi < cols; cxi++) {
        const x = (cxi + 0.5) * (W / cols);
        const ww = W / cols * (kind === 3 ? 0.72 : 0.5);
        const wh = fh * (kind === 0 ? 0.52 : 0.58);
        g.fillStyle = P.win;
        if (kind === 0 && cxi === 2) { // deco porthole window
          g.beginPath(); g.arc(x, y + fh * 0.55, ww * 0.42, 0, Math.PI * 2); g.fill();
        } else {
          g.fillRect(x - ww / 2, y + fh * 0.3, ww, wh);
          g.fillStyle = "rgba(255,255,255,0.35)";
          g.fillRect(x - ww / 2, y + fh * 0.3, ww, wh * 0.3);
          g.fillStyle = P.win;
        }
        if (kind === 1 || kind === 2) { // balcony slab shadow line
          g.fillStyle = "rgba(0,0,0,0.18)"; g.fillRect(x - ww * 0.75, y + fh * 0.86, ww * 1.5, 3);
        }
      }
    }
    // ground-floor arcade shading
    g.fillStyle = "rgba(0,0,0,0.16)"; g.fillRect(0, H - 26, W, 26);
  }, { THREE: THREE_ });
}

function asphaltTexture(THREE_) {
  return canvasTexture(128, 128, (g, w, h) => {
    g.fillStyle = "#33363b"; g.fillRect(0, 0, w, h);
    const rnd = mulberry32(7);
    for (let i = 0; i < 900; i++) {
      g.fillStyle = rnd() > 0.5 ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.16)";
      g.fillRect(rnd() * w, rnd() * h, 2, 2);
    }
    g.fillStyle = "#e8c84a"; g.fillRect(0, h / 2 - 2, w / 2, 4); // center dash (u along road)
    g.fillStyle = "rgba(240,240,240,0.85)"; g.fillRect(0, 3, w, 3); g.fillRect(0, h - 6, w, 3);
  }, { THREE: THREE_ });
}

function grassTexture(THREE_) {
  return canvasTexture(128, 128, (g, w, h) => {
    g.fillStyle = "#4d8a3f"; g.fillRect(0, 0, w, h);
    const rnd = mulberry32(11);
    for (let i = 0; i < 1400; i++) {
      g.strokeStyle = rnd() > 0.5 ? "#5da34c" : "#3d7031";
      const x = rnd() * w, y = rnd() * h;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rnd() - 0.5) * 3, y - 3 - rnd() * 4); g.stroke();
    }
  }, { THREE: THREE_ });
}

function palmFrondTexture(THREE_) {
  const t = canvasTexture(128, 128, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.strokeStyle = "#2f7a34"; g.lineWidth = 3;
    for (let i = 0; i < 26; i++) {
      const y = 8 + i * 4.4;
      g.beginPath(); g.moveTo(6, y);
      g.quadraticCurveTo(w * 0.5, y + 8, w - 8 - (i % 5) * 5, y + 17 + (i % 4) * 3); g.stroke();
    }
  }, { THREE: THREE_, colorSpace: true });
  return t;
}

// ---------- ribbon builder for roads/paths/decks ----------
function ribbonGeometry(segments, uvScale = 0.14) {
  // segments: [{pts:[[x,zN,y],...], width}] -> merged indexed geometry
  const pos = [], uv = [], idx = [];
  let base = 0;
  for (const seg of segments) {
    const pts = seg.pts;
    let dist = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const pn = pts[Math.min(i + 1, pts.length - 1)];
      const pp = pts[Math.max(i - 1, 0)];
      let dx = pn[0] - pp[0], dz = pn[2] - pp[2];
      const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
      if (i > 0) dist += Math.hypot(p[0] - pts[i - 1][0], p[2] - pts[i - 1][2]);
      const nx = -dz, nz = dx; // left normal in xzN plane
      const hw = seg.width / 2;
      pos.push(p[0] + nx * hw, p[1], -(p[2] + nz * hw));
      pos.push(p[0] - nx * hw, p[1], -(p[2] - nz * hw));
      uv.push(dist * uvScale, 0, dist * uvScale, 1);
      if (i > 0) {
        const a = base + (i - 1) * 2, b = a + 1, c = a + 2, d = a + 3;
        idx.push(a, b, c, b, d, c);
      }
    }
    base += pts.length * 2;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function boxAt(w, h, d, x, y, z, rotY = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rotY) g.rotateY(rotY);
  g.translate(x, y, z);
  return g;
}

// ---------- main builder ----------
export async function buildWorld(scene, RB, physWorld, data, opts = {}) {
  const rnd = mulberry32(20261228);
  const { heightAt } = { heightAt: makeHeightAt(data) };
  const stats = { colliders: 0 };
  const group = new THREE.Group();
  scene.add(group);
  // Single shared fixed body for every static collider (terrain, decks, buildings, props).
  const fixedBody = physWorld.createRigidBody(RB.RigidBodyDesc.fixed().setTranslation(0, 0, 0));

  // ----- terrain mesh + heightfield collider -----
  {
    const { cols, rows, cell, heights } = data;
    const pos = new Float32Array(cols * rows * 3);
    const colArr = new Float32Array(cols * rows * 3);
    const cSand = new THREE.Color(0xd9c28f), cWet = new THREE.Color(0xb99a68),
      cConc = new THREE.Color(0x9b978c), cGrass = new THREE.Color(0x5d8a48),
      cSea = new THREE.Color(0x8a7a5c), tmp = new THREE.Color();
    const beachX = 7280; // east sand band on the barrier island
    let k = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = c * cell, zN = r * cell, h = heights[r][c];
        pos[k * 3] = x; pos[k * 3 + 1] = h; pos[k * 3 + 2] = -zN;
        const n = hashNoise(c, r);
        if (h < -1.2) tmp.copy(cSea).offsetHSL(0, 0, (n - 0.5) * 0.03);
        else if (h < -0.05) tmp.copy(cWet).offsetHSL(0, 0, (n - 0.5) * 0.03);
        else if (x > beachX && x < 7650) tmp.copy(cSand).offsetHSL(0, 0, (n - 0.5) * 0.04);
        else if (n > 0.86) tmp.copy(cGrass).offsetHSL(0, 0, (n - 0.5) * 0.05);
        else tmp.copy(cConc).offsetHSL(0, 0, (n - 0.5) * 0.045);
        colArr[k * 3] = tmp.r; colArr[k * 3 + 1] = tmp.g; colArr[k * 3 + 2] = tmp.b;
        k++;
      }
    }
    const idx = [];
    for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c, b = a + 1, d = a + cols, e = d + 1;
      idx.push(a, b, d, b, e, d); // CCW from above (+Y normals)
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.BufferAttribute(colArr, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const terrain = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0 }));
    terrain.receiveShadow = true;
    group.add(terrain);

    // Terrain collider: TriMesh built from the exact visual vertices/indices.
    // (ColliderDesc.heightfield panics in rapier3d-compat 0.21.0 for every input — verified in Node.)
    const desc = RB.ColliderDesc.trimesh(pos, new Uint32Array(idx), RB.TriMeshFlags.FIX_INTERNAL_EDGES);
    physWorld.createCollider(desc, fixedBody);
    stats.colliders++;
  }

  // ----- parks (flat green polys slightly above terrain) -----
  {
    const grassTex = grassTexture(THREE);
    const geos = [];
    for (const poly of data.parks) {
      if (poly.length < 3) continue;
      const shape = new THREE.Shape();
      poly.forEach(([x, zN], i) => { if (i === 0) shape.moveTo(x, zN); else shape.lineTo(x, zN); });
      const g = new THREE.ShapeGeometry(shape);
      g.rotateX(-Math.PI / 2); // shape (x, zN) -> world (x, 0, -zN) with +Y normals
      geos.push(g);
    }
    if (geos.length) {
      const merged = mergeGeometries(geos.map((g) => g.toNonIndexed()));
      const m = new THREE.Mesh(merged, new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1, side: THREE.DoubleSide }));
      m.position.y = 0.06; m.receiveShadow = true;
      group.add(m);
    }
  }

  // ----- water -----
  const waterTex = canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = "#1a6d8f"; g.fillRect(0, 0, w, h);
    const r2 = mulberry32(5);
    for (let i = 0; i < 500; i++) {
      g.fillStyle = r2() > 0.5 ? "rgba(255,255,255,0.06)" : "rgba(0,40,60,0.10)";
      g.fillRect(r2() * w, r2() * h, 6 + r2() * 14, 1.5);
    }
  }, { THREE });
  waterTex.repeat.set(60, 18);
  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(data.size[0] + 4000, data.size[1] + 4000),
    new THREE.MeshStandardMaterial({ map: waterTex, color: 0x7fb8cc, transparent: true, opacity: 0.82, roughness: 0.18, metalness: 0.05 })
  );
  water.rotation.x = -Math.PI / 2;
  water.position.set(data.size[0] / 2, WATER_Y, -data.size[1] / 2);
  group.add(water);

  // ----- roads: profile elevation (bridge decks over water), ribbons, piers, barriers, colliders -----
  const roadSegs = [], walkSegs = [], deckGeos = [], barrierGeos = [], pierGeos = [];
  const graphNodes = []; // {x, zN}
  const graphEdges = []; // [a, b]
  const roadSamples = []; // for lamps/parked: {x, zN, dx, dz, width}
  function roadProfile(pts, forceBridge) {
    // pts [[x,zN]...] -> [[x, y, zN]...] with deck elevation over water + slope-limited smoothing
    const ys = pts.map(([x, zN]) => {
      const h = heightAt(x, zN);
      if (h < -0.8 || forceBridge) return Math.max(h + 0.12, 3.3);
      return 0.12;
    });
    // slope clamp passes (max ~10% grade) so causeway ramps are drivable & smooth
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 1; i < pts.length; i++) {
        const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
        const maxDy = Math.max(1.2, d * 0.10);
        ys[i] = clamp(ys[i], ys[i - 1] - maxDy, ys[i - 1] + maxDy);
      }
      for (let i = pts.length - 2; i >= 0; i--) {
        const d = Math.hypot(pts[i][0] - pts[i + 1][0], pts[i][1] - pts[i + 1][1]);
        const maxDy = Math.max(1.2, d * 0.10);
        ys[i] = clamp(ys[i], ys[i + 1] - maxDy, ys[i + 1] + maxDy);
      }
    }
    return pts.map(([x, zN], i) => [x, ys[i], zN]);
  }
  for (const road of data.roads) {
    const prof = roadProfile(road.p, road.bridge === 1);
    roadSegs.push({ pts: prof, width: road.w });
    const base = graphNodes.length;
    prof.forEach(([x, y, zN]) => graphNodes.push({ x, zN, y }));
    for (let i = 1; i < prof.length; i++) graphEdges.push([base + i - 1, base + i]);
    // samples for lamps/parked cars
    let acc = 0;
    for (let i = 1; i < prof.length; i++) {
      const a = prof[i - 1], b = prof[i];
      const d = Math.hypot(b[0] - a[0], b[2] - a[2]);
      if (acc + d >= 30) {
        const t = (30 - acc) / (d || 1);
        roadSamples.push({
          x: lerp(a[0], b[0], t), zN: lerp(a[2], b[2], t), y: lerp(a[1], b[1], t),
          dx: (b[0] - a[0]) / (d || 1), dzN: (b[2] - a[2]) / (d || 1), width: road.w,
        });
        acc = 0;
      } else acc += d;
    }
    // bridge decks/piers/barriers/colliders per segment where elevated
    for (let i = 1; i < prof.length; i++) {
      const a = prof[i - 1], b = prof[i];
      const yAvg = (a[1] + b[1]) / 2;
      const mx = (a[0] + b[0]) / 2, mz = (a[2] + b[2]) / 2;
      const groundY = heightAt(mx, mz);
      const elevated = yAvg > groundY + 0.55; // any ramp/deck segment above terrain needs a collider (no holes)
      if (!elevated) continue;
      const fullDeck = yAvg >= 1.4; // slab+barriers visuals only on full decks; ramps use the road ribbon itself
      const segLen = Math.hypot(b[0] - a[0], b[2] - a[2]);
      if (segLen < 0.5) continue;
      const yaw = Math.atan2(-(b[2] - a[2]), b[0] - a[0]); // three rotY for +X along segment
      if (fullDeck) deckGeos.push(boxAt(segLen + 0.6, 0.55, road.w + 0.8, mx, yAvg - 0.28, -mz, -yaw));
      // barriers both edges
      const nx = -(b[2] - a[2]) / segLen, nz = (b[0] - a[0]) / segLen;
      if (fullDeck) for (const s of [-1, 1]) {
        barrierGeos.push(boxAt(segLen + 0.4, 0.6, 0.35, mx + nx * s * (road.w / 2 + 0.25), yAvg + 0.3, -(mz + nz * s * (road.w / 2 + 0.25)), -yaw));
      }
      // deck collider + barrier colliders (exact match to visuals)
      // Deck orientation from segment 3D direction basis (pitch follows ramp slope, no joints/gaps)
      const segDir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], -(b[2] - a[2])).normalize();
      const segZ = new THREE.Vector3().crossVectors(segDir, new THREE.Vector3(0, 1, 0)).normalize();
      const segY = new THREE.Vector3().crossVectors(segZ, segDir).normalize();
      const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(segDir, segY, segZ));
      const qArr = [q.x, q.y, q.z, q.w];
      physWorld.createCollider(
        RB.ColliderDesc.cuboid((segLen + 0.6) / 2, 0.28, (road.w + 0.8) / 2).setTranslation(mx, yAvg - 0.28, -mz).setRotation({ x: qArr[0], y: qArr[1], z: qArr[2], w: qArr[3] }),
        fixedBody
      );
      if (fullDeck) for (const s of [-1, 1]) {
        physWorld.createCollider(
          RB.ColliderDesc.cuboid((segLen + 0.4) / 2, 0.3, 0.18).setTranslation(mx + nx * s * (road.w / 2 + 0.25), yAvg + 0.3, -(mz + nz * s * (road.w / 2 + 0.25))).setRotation({ x: qArr[0], y: qArr[1], z: qArr[2], w: qArr[3] }),
          fixedBody
        );
      }
      stats.colliders += fullDeck ? 3 : 1;
      // piers every ~segment midpoint if segment long
      if (fullDeck && segLen > 16) {
        const pierH = yAvg - 0.55 - groundY;
        if (pierH > 1) pierGeos.push(boxAt(1.6, pierH, 1.6, mx, groundY + pierH / 2, -mz, -yaw));
      }
    }
  }
  // intersection edges via spatial hash (<=18m between nodes of any roads)
  {
    const cell = 18, map = new Map();
    graphNodes.forEach((n, i) => {
      const key = `${Math.floor(n.x / cell)},${Math.floor(n.zN / cell)}`;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(i);
    });
    for (let i = 0; i < graphNodes.length; i++) {
      const n = graphNodes[i];
      const cx = Math.floor(n.x / cell), cz = Math.floor(n.zN / cell);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        const arr = map.get(`${cx + a},${cz + b}`) || [];
        for (const j of arr) {
          if (j <= i) continue;
          const m = graphNodes[j];
          if (Math.hypot(m.x - n.x, m.zN - n.zN) <= 18) graphEdges.push([i, j]);
        }
      }
    }
  }
  const adj = graphNodes.map(() => []);
  for (const [a, b] of graphEdges) { adj[a].push(b); adj[b].push(a); }

  {
    const roadMesh = new THREE.Mesh(
      ribbonGeometry(roadSegs),
      new THREE.MeshStandardMaterial({ map: asphaltTexture(THREE), roughness: 0.94, side: THREE.DoubleSide })
    );
    roadMesh.receiveShadow = true;
    group.add(roadMesh);
    const conc = new THREE.MeshStandardMaterial({ color: 0xb5afa0, roughness: 1, side: THREE.DoubleSide });
    const walkSegs2 = [];
    data.roads.forEach((road, ri) => {
      // sidewalk underlay only where the road profile stays on land (not on bridge decks over water)
      const prof = roadSegs[ri].pts;
      if (Math.max(...prof.map((p) => p[1])) > 1.4) return;
      walkSegs2.push({ pts: prof.map(([x, y, zN]) => [x, y - 0.07, zN]), width: road.w + 3.2 });
    });
    const sideMesh = new THREE.Mesh(ribbonGeometry(walkSegs2), conc);
    sideMesh.position.y = -0.045;
    sideMesh.receiveShadow = true;
    group.add(sideMesh);
    for (const path of data.paths.slice(0, 2500)) {
      walkSegs.push({ pts: path.map(([x, zN]) => [x, Math.max(heightAt(x, zN) + 0.04, 0.04), zN]), width: 2.4 });
    }
    const pathMesh = new THREE.Mesh(ribbonGeometry(walkSegs), new THREE.MeshStandardMaterial({ color: 0xcbbfa4, roughness: 1, side: THREE.DoubleSide }));
    pathMesh.receiveShadow = true;
    group.add(pathMesh);
    if (deckGeos.length) {
      const deckMesh = new THREE.Mesh(mergeGeometries(deckGeos.map((g) => g.toNonIndexed())), new THREE.MeshStandardMaterial({ color: 0x8f8c84, roughness: 0.9 }));
      deckMesh.castShadow = true; deckMesh.receiveShadow = true;
      group.add(deckMesh);
    }
    if (barrierGeos.length) {
      group.add(new THREE.Mesh(mergeGeometries(barrierGeos.map((g) => g.toNonIndexed())), new THREE.MeshStandardMaterial({ color: 0xa9a49a, roughness: 0.85 })));
    }
    if (pierGeos.length) {
      group.add(new THREE.Mesh(mergeGeometries(pierGeos.map((g) => g.toNonIndexed())), new THREE.MeshStandardMaterial({ color: 0x8d897f, roughness: 0.95 })));
    }
  }

  // ----- buildings: merged by facade kind + exact cuboid colliders -----
  const suppress = opts.suppressBuildings || new Set(); // indices skipped (interior sites)
  {
    const byKind = new Map();
    let kept = 0;
    data.buildings.forEach(([cx, czN, w, d, h, rot, kind], bi) => {
      if (suppress.has(bi)) return;
      keepBuilding(cx, czN, w, d, h, rot, kind, bi);
      kept++;
    });
    function keepBuilding(cx, czN, w, d, h, rot, kind, bi) {
      if (!byKind.has(kind)) byKind.set(kind, []);
      const g = new THREE.BoxGeometry(w, h, d);
      // scale UVs so windows stay ~3m proportioned
      const uv = g.attributes.uv;
      const ru = Math.max(1, Math.round(Math.max(w, d) / 18)), rv = Math.max(1, Math.round(h / 18));
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * ru, uv.getY(i) * rv);
      g.rotateY(rot);
      g.translate(cx, h / 2, -czN);
      byKind.get(kind).push(g.toNonIndexed());
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rot, 0));
      physWorld.createCollider(
        RB.ColliderDesc.cuboid(w / 2, h / 2, d / 2).setTranslation(cx, h / 2, -czN).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }),
        fixedBody
      );
      stats.colliders++;
    }
    for (const [kind, geos] of byKind) {
      const tex = facadeTexture(kind, THREE);
      const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: kind === 3 ? 0.42 : 0.88, metalness: kind === 3 ? 0.35 : 0.02 });
      const mesh = new THREE.Mesh(mergeGeometries(geos), mat);
      mesh.castShadow = true; mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    }
    stats.buildingsKept = kept;
  }

  // ----- palms (instanced) along beach band, parks, Ocean Drive -----
  const palmPos = [];
  {
    for (let i = 0; i < 380; i++) { // beach band
      const x = 7240 + rnd() * 320, zN = rnd() * data.size[1];
      if (heightAt(x, zN) >= -0.1) palmPos.push([x, zN]);
    }
    for (const poly of data.parks) {
      if (!poly.length) continue;
      const c = poly.reduce((a, p) => [a[0] + p[0] / poly.length, a[1] + p[1] / poly.length], [0, 0]);
      const n = 2 + Math.floor(rnd() * 4);
      for (let i = 0; i < n; i++) palmPos.push([c[0] + (rnd() - 0.5) * 90, c[1] + (rnd() - 0.5) * 90]);
    }
    for (let i = 0; i < 400 && palmPos.length < 900; i++) {
      if (rnd() > 0.35) continue;
      const line = data.paths[Math.floor(rnd() * data.paths.length)];
      if (!line || !line.length) continue;
      const [x, zN] = line[Math.floor(rnd() * line.length)];
      palmPos.push([x + (rnd() - 0.5) * 6, zN + (rnd() - 0.5) * 6]);
    }
  }
  let lampMat = null;
  {
    // trunk
    const trunkGeo = new THREE.CylinderGeometry(0.13, 0.26, 7, 5);
    trunkGeo.translate(0, 3.5, 0);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x8a6f52, roughness: 1 });
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, palmPos.length);
    // fronds: 6 crossed planes at crown
    const frondGeos = [];
    for (let i = 0; i < 6; i++) {
      const p = new THREE.PlaneGeometry(4.6, 1.7);
      p.translate(0, 0.7, 0);
      p.rotateZ(0.5);
      p.rotateY((i / 6) * Math.PI * 2);
      p.translate(0, 6.7, 0);
      frondGeos.push(p);
    }
    const frondGeo = mergeGeometries(frondGeos.map((g) => g.toNonIndexed()));
    const frondMat = new THREE.MeshStandardMaterial({ map: palmFrondTexture(THREE), alphaTest: 0.45, side: THREE.DoubleSide, roughness: 1 });
    const fronds = new THREE.InstancedMesh(frondGeo, frondMat, palmPos.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
    let placed = 0;
    for (const [x, zN] of palmPos) {
      const h = heightAt(x, zN);
      if (h < -0.2) continue;
      const s = 0.8 + rnd() * 0.55;
      e.set((rnd() - 0.5) * 0.12, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.12);
      q.setFromEuler(e);
      v.set(x, h, -zN); sc.set(s, s, s);
      m4.compose(v, q, sc);
      trunks.setMatrixAt(placed, m4);
      fronds.setMatrixAt(placed, m4);
      physWorld.createCollider(
        RB.ColliderDesc.cylinder(3.2 * s, 0.22).setTranslation(x, h + 3.2 * s, -zN),
        fixedBody
      );
      stats.colliders++;
      placed++;
    }
    trunks.count = placed; fronds.count = placed;
    trunks.castShadow = true; fronds.castShadow = true;
    if (!opts.bench) { trunks.receiveShadow = true; }
    group.add(trunks, fronds);
  }

  // ----- street lamps (instanced pole + emissive head) -----
  {
    const lampPts = [];
    for (const s of roadSamples) {
      if (lampPts.length >= 850) break;
      if (s.y > 1.4) continue; // bridge lamps handled by deck barriers visually; skip colliders there
      const nx = -s.dzN, nz = s.dx;
      lampPts.push([s.x + nx * (s.width / 2 + 1.1), s.zN + nz * (s.width / 2 + 1.1)]);
    }
    const poleGeo = new THREE.CylinderGeometry(0.07, 0.1, 5.2, 5);
    poleGeo.translate(0, 2.6, 0);
    const poles = new THREE.InstancedMesh(poleGeo, new THREE.MeshStandardMaterial({ color: 0x4a5058, roughness: 0.6, metalness: 0.6 }), lampPts.length);
    const headGeo = new THREE.BoxGeometry(0.55, 0.14, 0.22);
    headGeo.translate(0, 5.15, 0);
    lampMat = new THREE.MeshBasicMaterial({ color: 0xffe9b0 });
    const heads = new THREE.InstancedMesh(headGeo, lampMat, lampPts.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(1, 1, 1);
    lampPts.forEach(([x, zN], i) => {
      const h = heightAt(x, zN);
      e.set(0, rnd() * Math.PI, 0); q.setFromEuler(e);
      m4.compose(new THREE.Vector3(x, h, -zN), q, sc);
      poles.setMatrixAt(i, m4); heads.setMatrixAt(i, m4);
      physWorld.createCollider(RB.ColliderDesc.cylinder(2.6, 0.11).setTranslation(x, h + 2.6, -zN), fixedBody);
      stats.colliders++;
    });
    poles.castShadow = true;
    group.add(poles, heads);
  }

  // ----- benches / hydrants / planters near POIs (instanced, no colliders: small street furniture) -----
  {
    const benchGeo = new THREE.BoxGeometry(1.8, 0.12, 0.55);
    benchGeo.translate(0, 0.45, 0);
    const backGeo = new THREE.BoxGeometry(1.8, 0.5, 0.08);
    backGeo.translate(0, 0.78, -0.26);
    const benchAll = mergeGeometries([benchGeo.toNonIndexed(), backGeo.toNonIndexed()]);
    const spots = [];
    for (const line of data.paths) {
      if (spots.length >= 260) break;
      if (rnd() > 0.08 || !line.length) continue;
      spots.push(line[Math.floor(rnd() * line.length)]);
    }
    const benches = new THREE.InstancedMesh(benchAll, new THREE.MeshStandardMaterial({ color: 0x7a5c3e, roughness: 0.9 }), Math.max(1, spots.length));
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(1, 1, 1);
    spots.forEach(([x, zN], i) => {
      const h = heightAt(x, zN);
      e.set(0, rnd() * Math.PI * 2, 0); q.setFromEuler(e);
      m4.compose(new THREE.Vector3(x, h, -zN), q, sc);
      benches.setMatrixAt(i, m4);
    });
    benches.count = spots.length;
    benches.castShadow = true;
    group.add(benches);
  }

  // ----- marina docks (walkable wood piers into water) -----
  const docks = [];
  for (const [mx, mzN] of data.marinas) {
    // walk toward deeper water (east/west by height gradient), place pier from land edge
    let dir = heightAt(mx + 30, mzN) < heightAt(mx - 30, mzN) ? 1 : -1;
    let sx = mx, sz = mzN;
    for (let i = 0; i < 40 && heightAt(sx, sz) >= -0.6; i++) { sx += dir * 8; }
    const len = 26;
    const px = sx + dir * (len / 2 - 4), pz = sz;
    const wood = new THREE.Mesh(new THREE.BoxGeometry(len, 0.35, 3.2), new THREE.MeshStandardMaterial({ color: 0x9a7a52, roughness: 0.95 }));
    wood.position.set(px, 0.25, -pz);
    wood.castShadow = true; wood.receiveShadow = true;
    group.add(wood);
    physWorld.createCollider(RB.ColliderDesc.cuboid(len / 2, 0.18, 1.6).setTranslation(px, 0.25, -pz), fixedBody);
    stats.colliders++;
    docks.push({ x: px + dir * (len / 2), zN: pz, dir });
  }

  // ----- ground probes for audit: compare mesh heightfield vs collider raycasts -----
  function heightAtThree(x, zThree) { return heightAt(x, -zThree); }

  return {
    data, heightAt, heightAtThree, graphNodes, adj, roadSamples, docks, stats,
    waterY: WATER_Y,
    isWaterAt: (x, zN) => heightAt(x, zN) < -0.8,
    setLampGlow(k) { if (lampMat) lampMat.color.setScalar(0).offsetHSL(0.11, 0.75, 0.35 + 0.5 * k); },
    updateWater(dt, t) {
      waterTex.offset.set((t * 0.008) % 1, (t * 0.005) % 1);
      water.position.y = WATER_Y + Math.sin(t * 0.7) * 0.03;
    },
    groundProbe(RB_) {
      // Probe along road graph nodes (no buildings there): raycast down vs expected
      // surface height (terrain 0.12 on land / bridge deck profile). Validates the
      // Rapier heightfield orientation (rows/cols) against the visual terrain.
      let maxErr = 0, misses = 0, checked = 0, skipped = 0, worst = null;
      const missSamples = [];
      const ray = new RB_.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
      const idxs = [];
      for (let i = 0; i < graphNodes.length; i += 7) idxs.push(i);
      for (const i of idxs) {
        const n = graphNodes[i];
        ray.origin.x = n.x; ray.origin.z = -n.zN; ray.origin.y = n.y + 1.4; // just above expected surface (below any crossing deck)
        const hit = physWorld.castRay(ray, 3.4, true);
        checked++;
        if (!hit) { misses++; if (missSamples.length < 6) missSamples.push({ x: Math.round(n.x), zN: Math.round(n.zN), expectY: Math.round(n.y * 100) / 100 }); continue; }
        if (hit.timeOfImpact < 0.05) { skipped++; continue; } // origin inside a collider (tower over road node) — not a terrain error
        const y = ray.origin.y - hit.timeOfImpact;
        if (y > n.y + 2.0) { skipped++; continue; } // hit a roof/structure above the road surface — not a terrain error
        const err = Math.abs(y - n.y);
        if (err > maxErr) { maxErr = err; worst = { x: Math.round(n.x), zN: Math.round(n.zN), expect: Math.round(n.y * 100) / 100, hit: Math.round(y * 10) / 10 }; }
      }
      return { checked, misses, skipped, maxErr: Math.round(maxErr * 1000) / 1000, worst, missSamples };
    },
  };
}

function hashNoise(c, r) {
  let h = (c * 374761393 + r * 668265263) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
