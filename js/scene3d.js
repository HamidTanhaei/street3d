// Build a three.js street-level scene from OSM features + satellite colours.
import * as THREE from 'three';
import { hash01, pointInPolygon } from './geo.js';
import { roadPieceColours, polygonColour } from './sat.js';
import * as TX from './textures.js';

const V = (e, n, y = 0) => [e, y, -n];
const srgb = (c) => new THREE.Color().setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace);
// satellite colour casts (haze, canopy bleed) → pull asphalt halfway to neutral grey
const asphaltCol = (c) => { const m = (c[0] + c[1] + c[2]) / 3; return srgb(c.map((v) => m + (v - m) * 0.45)); };

const FACADES = [[226, 211, 186], [236, 228, 212], [205, 190, 168], [214, 214, 210], [184, 120, 92], [240, 236, 228], [196, 176, 150]];
const DEFAULT_ASPHALT = [92, 94, 98];

// ---------- geometry helpers ----------
class Buf {
  constructor() { this.p = []; this.c = []; this.uv = []; this.n = []; this.i = []; }
  get count() { return this.p.length / 3; }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    if (this.c.length) g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    if (this.uv.length) g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.i.length && this.n.length) {
      // make every triangle front-face along its intended normal (DoubleSide flips back-face normals)
      const P = this.p, N = this.n, I = this.i;
      for (let t = 0; t < I.length; t += 3) {
        const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
        const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
        const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        if (nx * N[a] + ny * N[a + 1] + nz * N[a + 2] < 0) { const s = I[t + 1]; I[t + 1] = I[t + 2]; I[t + 2] = s; }
      }
    }
    if (this.i.length) g.setIndex(this.i);
    if (this.n.length) g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); else g.computeVertexNormals();
    return g;
  }
}

function resample(pts, step) {
  const out = [{ x: pts[0][0], y: pts[0][1], d: 0 }]; let d = 0;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; const L = Math.hypot(x1 - x0, y1 - y0);
    if (L < 1e-3) continue;
    const k = Math.max(1, Math.ceil(L / step));
    for (let s = 1; s <= k; s++) out.push({ x: x0 + ((x1 - x0) * s) / k, y: y0 + ((y1 - y0) * s) / k, d: d + (L * s) / k });
    d += L;
  }
  return out;
}

// flat ribbon along a polyline; colourAt(dist) → THREE.Color
function ribbon(buf, pts, width, y, colourAt, { uScale = 4, vScale = 4, offset = 0 } = {}) {
  const rs = resample(pts, 4); if (rs.length < 2) return;
  const h = width / 2; const base = buf.count;
  for (let i = 0; i < rs.length; i++) {
    const a = rs[Math.max(0, i - 1)], b = rs[Math.min(rs.length - 1, i + 1)];
    let dx = b.x - a.x, dy = b.y - a.y; const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
    const nx = -dy, ny = dx; const p = rs[i];
    const cx = p.x + nx * offset, cy = p.y + ny * offset;
    const col = colourAt(p.d);
    buf.p.push(...V(cx + nx * h, cy + ny * h, y), ...V(cx - nx * h, cy - ny * h, y));
    buf.c.push(col.r, col.g, col.b, col.r, col.g, col.b);
    buf.uv.push(0, p.d / vScale, width / uScale, p.d / vScale);
    buf.n.push(0, 1, 0, 0, 1, 0);
    if (i) { const k = base + 2 * i; buf.i.push(k - 2, k, k - 1, k - 1, k, k + 1); }
  }
}

function disc(buf, x, yN, r, y, col, seg = 14) {
  const base = buf.count;
  buf.p.push(...V(x, yN, y)); buf.c.push(col.r, col.g, col.b); buf.uv.push(0, 0); buf.n.push(0, 1, 0);
  for (let s = 0; s <= seg; s++) {
    const a = (s / seg) * Math.PI * 2; const px = x + Math.cos(a) * r, py = yN + Math.sin(a) * r;
    buf.p.push(...V(px, py, y)); buf.c.push(col.r, col.g, col.b); buf.uv.push(px / 4, py / 4); buf.n.push(0, 1, 0);
    if (s) buf.i.push(base, base + s + 1, base + s);
  }
}

function flatPolygon(buf, pts, y, col, uvScale = 6) {
  const contour = pts.map(([x, yy]) => new THREE.Vector2(x, yy));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  const base = buf.count;
  for (const [x, yy] of pts) { buf.p.push(...V(x, yy, y)); buf.c.push(col.r, col.g, col.b); buf.uv.push(x / uvScale, yy / uvScale); buf.n.push(0, 1, 0); }
  for (const [a, b, c] of tris) buf.i.push(base + a, base + c, base + b);
}

// walls: one quad per edge, UV in metres → facade texture repeats per bay/floor
function building(walls, roofs, b, wallCol, roofCol) {
  const pts = b.pts, y0 = b.minH, y1 = b.h;
  let u = 0;
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
    const L = Math.hypot(bx - ax, by - ay); if (L < 0.05) continue;
    // outward normal for CCW polygon (east/north): (dy, -dx)
    const nx = (by - ay) / L, ny = -(bx - ax) / L;
    const base = walls.count;
    walls.p.push(...V(ax, ay, y0), ...V(bx, by, y0), ...V(bx, by, y1), ...V(ax, ay, y1));
    for (let k = 0; k < 4; k++) { walls.c.push(wallCol.r, wallCol.g, wallCol.b); walls.n.push(nx, 0, -ny); }
    const bays = Math.max(1, Math.round(L / 3.4)); // whole bays per wall so windows aren't cut
    walls.uv.push(u, y0 / 3.2, u + bays, y0 / 3.2, u + bays, y1 / 3.2, u, y1 / 3.2);
    walls.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  flatPolygon(roofs, pts, y1, roofCol, 4);
}

// ---------- scene ----------
export function createScene(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(1.75, devicePixelRatio));
  renderer.setSize(container.clientWidth, container.clientHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, container.clientWidth / container.clientHeight, 0.3, 3000);
  scene.fog = new THREE.Fog(0xcfdbe6, 180, 650);

  // sky dome
  const sky = new THREE.Mesh(new THREE.SphereGeometry(2000, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color(0x6f9fd8) }, mid: { value: new THREE.Color(0xc4d8ec) }, bot: { value: new THREE.Color(0xe3e9ee) } },
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
    fragmentShader: 'uniform vec3 top,mid,bot; varying vec3 vP; void main(){ float h=vP.y; vec3 c = h>0.0? mix(mid,top,pow(clamp(h,0.0,1.0),0.6)) : bot; gl_FragColor=vec4(c,1.0);}',
  }));
  scene.add(sky);

  scene.add(new THREE.HemisphereLight(0xdfeaff, 0x8a7f70, 1.15));
  const sun = new THREE.DirectionalLight(0xfff1dc, 2.6);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -110, right: 110, top: 110, bottom: -110, near: 1, far: 600 });
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.6;
  scene.add(sun, sun.target);
  const sunDir = new THREE.Vector3(-0.55, 0.62, 0.45).normalize();

  const tex = {
    asphalt: TX.asphaltTexture(renderer), paving: TX.pavingTexture(renderer),
    facade: TX.facadeTexture(renderer), roof: TX.roofTexture(renderer), grass: TX.grassTexture(renderer),
  };
  const world = new THREE.Group(); scene.add(world);
  const layers = {};

  function clear() {
    world.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material && o.material.map && o.material.map.userData.own) o.material.map.dispose(); });
    world.clear(); for (const k in layers) delete layers[k];
  }

  function build(data, sat, opts = {}) {
    clear();
    const stats = { buildings: data.buildings.length, roads: data.roads.length, satTrees: 0, osmTrees: data.trees.length, roadPieces: 0, roofsFromSat: 0 };
    const R = opts.radius || 300;

    // ground: satellite drape + neutral outer ground
    const outer = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), new THREE.MeshLambertMaterial({ color: 0xb9b2a4 }));
    outer.rotation.x = -Math.PI / 2; outer.position.y = -0.05; outer.receiveShadow = true; world.add(outer);
    if (sat) {
      const t = new THREE.CanvasTexture(sat.canvas); t.colorSpace = THREE.SRGBColorSpace; t.userData.own = true;
      t.anisotropy = renderer.capabilities.getMaxAnisotropy();
      const { west, east, north, south } = sat.bounds;
      const g = new THREE.Mesh(new THREE.PlaneGeometry(east - west, north - south), new THREE.MeshLambertMaterial({ map: t }));
      g.rotation.x = -Math.PI / 2; g.position.set((west + east) / 2, 0, -(north + south) / 2); g.receiveShadow = true;
      world.add(g); layers.satGround = g;
    }
    // stylised ground: paving + green areas
    const plainGround = new THREE.Mesh(new THREE.CircleGeometry(R * 1.3, 48), new THREE.MeshLambertMaterial({ map: tex.paving, color: 0xd9d3c7 }));
    tex.paving.repeat.set(R / 3, R / 3);
    plainGround.rotation.x = -Math.PI / 2; plainGround.position.y = 0.002; plainGround.receiveShadow = true; world.add(plainGround); layers.plainGround = plainGround;
    const greens = new Buf();
    for (const a of data.areas) flatPolygon(greens, a.pts, 0, a.kind === 'water' ? new THREE.Color(0x4f86b5) : new THREE.Color(a.kind === 'wood' ? 0x7aa064 : 0xffffff), 6);
    const greenMesh = new THREE.Mesh(greens.geometry(), new THREE.MeshLambertMaterial({ map: tex.grass, vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
    greenMesh.receiveShadow = true; world.add(greenMesh); layers.greens = greenMesh;

    // roads
    const carRoads = new Buf(), walkRoads = new Buf(), marks = new Buf(), sidewalks = new Buf();
    const asphaltDefault = srgb(DEFAULT_ASPHALT);
    const roadColours = [];
    for (const r of data.roads) {
      if (r.pts.length < 2) continue;
      let colourAt;
      if (sat && r.kind !== 'walk') {
        const pcs = roadPieceColours(r, sat, null); stats.roadPieces += pcs.length;
        const cols = pcs.map((c) => (c ? asphaltCol(c) : null));
        const known = cols.filter(Boolean);
        const fb = known.length ? known[0] : asphaltDefault;
        const filled = cols.map((c) => c || fb);
        roadColours.push(...pcs.filter(Boolean));
        colourAt = (d) => { // smooth between 12 m piece centres
          const f = d / 12 - 0.5, i = Math.max(0, Math.min(filled.length - 1, Math.floor(f))), j = Math.min(filled.length - 1, i + 1);
          const t = Math.max(0, Math.min(1, f - i)); return filled[i].clone().lerp(filled[j], t);
        };
      } else if (r.kind === 'walk') {
        let c = [200, 194, 182];
        if (sat) { const pc = roadPieceColours(r, sat, null).filter(Boolean); if (pc.length) c = pc[Math.floor(pc.length / 2)]; }
        const col = srgb(c); colourAt = () => col;
      } else colourAt = () => asphaltDefault;
      const target = r.kind === 'walk' || r.kind === 'cycle' ? walkRoads : carRoads;
      ribbon(target, r.pts, r.w, 0, colourAt);
      const first = r.pts[0], last = r.pts[r.pts.length - 1];
      disc(target, first[0], first[1], r.w / 2, 0, colourAt(0));
      disc(target, last[0], last[1], r.w / 2, 0, colourAt(1e9));
      if (r.kind === 'car') {
        for (const s of [1, -1]) ribbon(sidewalks, r.pts, 2.6, 0, () => new THREE.Color(0xffffff), { offset: s * (r.w / 2 + 1.3), uScale: 2.6, vScale: 2.6 });
        if (r.w >= 6 && r.hw !== 'service') {
          const white = new THREE.Color(0xf4f4f0), lanes = r.lanes || (r.w >= 10 ? 4 : 2);
          const offs = [];
          if (r.oneway) { for (let k = 1; k < lanes; k++) offs.push(-r.w / 2 + (k * r.w) / lanes); }
          else { offs.push(0); const per = lanes / 2; for (let k = 1; k < per; k++) { offs.push((k * r.w) / lanes); offs.push((-k * r.w) / lanes); } }
          for (const o of offs) dashes(marks, r.pts, o, o === 0 && !r.oneway && lanes >= 4 ? 0 : 3, white);
          for (const s of [1, -1]) dashes(marks, r.pts, s * (r.w / 2 - 0.35), 0, white, 0.12);
        }
      }
    }
    const mat = (o) => new THREE.MeshLambertMaterial(Object.assign({ vertexColors: true, polygonOffset: true, side: THREE.DoubleSide }, o));
    tex.asphalt.repeat.set(1, 1);
    const sideMesh = new THREE.Mesh(sidewalks.geometry(), mat({ map: tex.paving, color: 0xd8d2c6, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    const walkMesh = new THREE.Mesh(walkRoads.geometry(), mat({ map: tex.paving, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
    const carMesh = new THREE.Mesh(carRoads.geometry(), mat({ map: tex.asphalt, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
    const markMesh = new THREE.Mesh(marks.geometry(), mat({ polygonOffsetFactor: -6, polygonOffsetUnits: -6 }));
    for (const m of [sideMesh, walkMesh, carMesh, markMesh]) { m.receiveShadow = true; world.add(m); }
    Object.assign(layers, { sidewalks: sideMesh, walkRoads: walkMesh, carRoads: carMesh, marks: markMesh });

    // buildings
    const walls = new Buf(), roofs = new Buf();
    const occ = new Set(); const cell = (x, y) => `${Math.floor(x / 3)},${Math.floor(y / 3)}`;
    for (const b of data.buildings) {
      if (b.estimated) b.h = b.h * (0.75 + 0.6 * hash01(b.id));
      const fa = FACADES[Math.floor(hash01(b.id * 7) * FACADES.length)];
      let wallCol = b.colour ? safeColour(b.colour, fa) : srgb(fa);
      let roofCol = b.roofColour ? safeColour(b.roofColour, [150, 140, 130]) : null;
      if (!roofCol && sat) { const c = polygonColour(b.pts, sat); if (c) { roofCol = srgb(c); stats.roofsFromSat++; } }
      if (!roofCol) roofCol = srgb([158, 150, 140]);
      building(walls, roofs, b, wallCol, roofCol);
      // occupancy grid for satellite tree placement
      let minx = 1e9, miny = 1e9, maxx = -1e9, maxy = -1e9;
      for (const [x, y] of b.pts) { minx = Math.min(minx, x); maxx = Math.max(maxx, x); miny = Math.min(miny, y); maxy = Math.max(maxy, y); }
      for (let x = minx; x <= maxx + 3; x += 3) for (let y = miny; y <= maxy + 3; y += 3) occ.add(cell(x, y));
    }
    tex.facade.repeat.set(1, 1);
    const wallMesh = new THREE.Mesh(walls.geometry(), new THREE.MeshLambertMaterial({ map: tex.facade, vertexColors: true, side: THREE.DoubleSide }));
    const roofMesh = new THREE.Mesh(roofs.geometry(), new THREE.MeshLambertMaterial({ map: tex.roof, vertexColors: true, side: THREE.DoubleSide }));
    for (const m of [wallMesh, roofMesh]) { m.castShadow = true; m.receiveShadow = true; world.add(m); }
    Object.assign(layers, { walls: wallMesh, roofs: roofMesh });

    // trees: OSM trees + street trees detected from satellite (green canopy beside roads)
    const treePts = data.trees.map(([x, y]) => [x, y]);
    if (sat) {
      const seen = new Set(data.trees.map(([x, y]) => `${Math.round(x / 6)},${Math.round(y / 6)}`));
      for (const r of data.roads) {
        if (r.kind !== 'car') continue;
        for (const s of [1, -1]) {
          const rs = resample(r.pts, 9);
          for (let i = 1; i < rs.length - 1; i++) {
            const a = rs[i - 1], b = rs[i + 1]; let dx = b.x - a.x, dy = b.y - a.y; const L = Math.hypot(dx, dy) || 1;
            const nx = -dy / L, ny = dx / L, off = r.w / 2 + 1.6;
            const x = rs[i].x + nx * off * s, y = rs[i].y + ny * off * s;
            const key = `${Math.round(x / 6)},${Math.round(y / 6)}`; if (seen.has(key) || occ.has(cell(x, y))) continue;
            let green = 0, n = 0;
            for (const [ox, oy] of [[0, 0], [1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5]]) {
              const c = sat.pix(x + ox, y + oy); if (!c) continue; n++;
              if (c[1] > c[0] + 4 && c[1] > c[2] - 4 && c[1] < 170) green++;
            }
            if (n && green / n >= 0.6) { seen.add(key); treePts.push([x, y]); stats.satTrees++; }
          }
        }
      }
    }
    addTrees(treePts);

    // summary of sampled asphalt colours
    if (roadColours.length) {
      const m = [0, 0, 0]; for (const c of roadColours) for (let k = 0; k < 3; k++) m[k] += c[k] / roadColours.length;
      stats.avgRoad = m.map(Math.round);
    }
    setMode(opts.mode || 'hybrid');
    return stats;
  }

  function addTrees(pts) {
    if (!pts.length) return;
    const trunkG = new THREE.CylinderGeometry(0.14, 0.2, 3, 6); trunkG.translate(0, 1.5, 0);
    const crownG = new THREE.IcosahedronGeometry(2.4, 1); crownG.scale(1, 1.15, 1); crownG.translate(0, 4.6, 0);
    const trunk = new THREE.InstancedMesh(trunkG, new THREE.MeshLambertMaterial({ color: 0x5b4636 }), pts.length);
    const crown = new THREE.InstancedMesh(crownG, new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }), pts.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), c = new THREE.Color();
    pts.forEach(([x, y], i) => {
      const h = hash01(Math.round(x * 13 + y * 7919)); const sc = 0.75 + h * 0.6;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), h * 6.28); s.set(sc, sc * (0.9 + h * 0.3), sc); p.set(x, 0, -y);
      m.compose(p, q, s); trunk.setMatrixAt(i, m); crown.setMatrixAt(i, m);
      crown.setColorAt(i, c.setHSL(0.24 + h * 0.08, 0.42, 0.26 + h * 0.1));
    });
    trunk.castShadow = crown.castShadow = true; crown.receiveShadow = true;
    world.add(trunk, crown); layers.trees = [trunk, crown];
  }

  function dashes(buf, pts, offset, dash, col, w = 0.15) {
    // dash=0 → solid line
    const rs = resample(pts, 1); if (rs.length < 2) return;
    const total = rs[rs.length - 1].d; const trim = 8; // keep markings out of junctions
    let seg = [];
    const flush = () => { if (seg.length > 1) ribbon(buf, seg.map((p) => [p.x, p.y]), w, 0, () => col, { offset }); seg = []; };
    for (const p of rs) {
      const on = p.d > trim && p.d < total - trim && (!dash || (p.d % (dash * 2.6)) < dash);
      if (on) seg.push(p); else flush();
    }
    flush();
  }

  // hybrid = satellite ground + sampled-colour asphalt roads; satellite = raw drape only;
  // stylised = no imagery on the ground, roads keep their sampled colours
  function setMode(mode) {
    const has = (k) => layers[k];
    if (has('satGround')) layers.satGround.visible = mode !== 'stylised';
    layers.plainGround.visible = mode === 'stylised' || !has('satGround');
    layers.greens.visible = mode === 'stylised' || !has('satGround');
    layers.sidewalks.visible = mode === 'stylised';
    for (const k of ['carRoads', 'walkRoads', 'marks']) layers[k].visible = mode !== 'satellite';
    if (mode === 'stylised') layers.walkRoads.visible = true;
  }

  function setShadows(on) { renderer.shadowMap.enabled = on; sun.castShadow = on; world.traverse((o) => { if (o.material) o.material.needsUpdate = true; }); }

  function resize() {
    camera.aspect = container.clientWidth / container.clientHeight; camera.updateProjectionMatrix();
    renderer.setSize(container.clientWidth, container.clientHeight);
  }
  addEventListener('resize', resize);

  function render(target) {
    // keep the shadow frustum around what the user looks at
    const t = new THREE.Vector3(); camera.getWorldDirection(t);
    const focus = target ? new THREE.Vector3(target.x, 0, target.z) : camera.position.clone().addScaledVector(t.setY(0).normalize(), 40); focus.y = 0;
    sun.target.position.copy(focus); sun.position.copy(focus).addScaledVector(sunDir, 300);
    sky.position.copy(camera.position);
    renderer.render(scene, camera);
  }

  return { renderer, scene, camera, build, setMode, setShadows, render, resize, layers };
}

function safeColour(str, fb) {
  try { const c = new THREE.Color(); c.setStyle(str, THREE.SRGBColorSpace); return c; } catch { return srgb(fb); }
}

export function nearestRoadStart(data, x, y) {
  let best = null;
  for (const r of data.roads) {
    if (r.kind !== 'car') continue;
    for (let i = 1; i < r.pts.length; i++) {
      const [x0, y0] = r.pts[i - 1], [x1, y1] = r.pts[i]; const dx = x1 - x0, dy = y1 - y0; const L2 = dx * dx + dy * dy || 1e-9;
      const t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / L2)); const px = x0 + dx * t, py = y0 + dy * t;
      const d = Math.hypot(px - x, py - y);
      if (!best || d < best.d) best = { d, x: px, y: py, heading: Math.atan2(dx, dy), road: r };
    }
  }
  return best;
}
