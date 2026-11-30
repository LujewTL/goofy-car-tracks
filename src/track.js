// Stitching the players' sections into one track, overlap checks, meshes, colliders.
import * as THREE from 'three';
import { buildTile, compose, tileSample, shapeLength, TRACK_W, rng, randomTile } from './tiles.js';
import { obstaclePose } from './obstacles.js';

export const SECTION_COLORS = [0xe0242b, 0x2f7df6, 0x2fbf5a, 0xffb020];
export const SECTION_NAMES = ['RED', 'BLUE', 'GREEN', 'GOLD'];
const NEUTRAL = 0x9aa0aa;

const START_TILES = [{ shape: 'straight', profile: 'road' }, { shape: 'straight', profile: 'road' }];
const FINISH_TILES = [{ shape: 'straight', profile: 'road' }, { shape: 'straight', profile: 'road' }];

// Connectors the stitcher may put in front of a section so it does not run
// into the track already built (tried in this order).
// Every heading change, then climbing as high as it takes (shortest first).
const R_UP = { shape: 'straight', profile: 'ramp' };
const HEADINGS = [
  [],
  [{ shape: 'slight', profile: 'road', dir: 'L' }],
  [{ shape: 'slight', profile: 'road', dir: 'R' }],
  [{ shape: 'turn90', profile: 'road', dir: 'L' }],
  [{ shape: 'turn90', profile: 'road', dir: 'R' }],
];
const CONNECTORS = [];
for (let lift = 0; lift <= 8; lift++) for (const h of HEADINGS) CONNECTORS.push([...h, ...Array(lift).fill(R_UP)]);

// Two pieces of track closer than this (centre lines) collide, unless one is
// clearly above the other.
const CLEAR_XZ = 19, CLEAR_Y = 6.5;

function samplesFor(t, P, step = 2) {
  const n = Math.max(2, Math.ceil(shapeLength(t) / step));
  const out = [];
  for (let i = 0; i <= n; i++) out.push(compose(P, tileSample(t, i / n)));
  return out;
}

function boxOf(s) {
  const b = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity, y0: Infinity, y1: -Infinity };
  for (const p of s) {
    b.x0 = Math.min(b.x0, p.x); b.x1 = Math.max(b.x1, p.x);
    b.z0 = Math.min(b.z0, p.z); b.z1 = Math.max(b.z1, p.z);
    b.y0 = Math.min(b.y0, p.y); b.y1 = Math.max(b.y1, p.y);
  }
  return b;
}

function touches(a, b) {
  if (a.box.x1 + CLEAR_XZ < b.box.x0 || b.box.x1 + CLEAR_XZ < a.box.x0) return false;
  if (a.box.z1 + CLEAR_XZ < b.box.z0 || b.box.z1 + CLEAR_XZ < a.box.z0) return false;
  if (a.box.y1 + CLEAR_Y < b.box.y0 || b.box.y1 + CLEAR_Y < a.box.y0) return false;
  const c2 = CLEAR_XZ * CLEAR_XZ;
  for (const p of a.s) for (const q of b.s) {
    const dx = p.x - q.x, dz = p.z - q.z;
    if (dx * dx + dz * dz < c2 && Math.abs(p.y - q.y) < CLEAR_Y) return true;
  }
  return false;
}

// Place tiles one after another from pose P; count overlaps with `placed`
// (and with each other). Neighbours within 2 tiles never count.
function tryChain(placed, P, tiles) {
  const out = [];
  let pose = P, bad = 0;
  for (const t of tiles) {
    const s = samplesFor(t, pose);
    const item = { t, pose, s, box: boxOf(s), bad: false };
    const all = placed.concat(out);
    for (let h = 0; h < all.length - 2; h++) {
      if (touches(item, all[h])) { item.bad = true; bad++; break; }
    }
    out.push(item);
    pose = compose(pose, tileSample(t, 1));
  }
  return { items: out, end: pose, bad };
}

// sections: array of 4 arrays of tiles. Returns everything the game needs.
export function assemble(sections) {
  const placed = [];
  const gates = [];
  const add = (items, extra) => { for (const it of items) placed.push(Object.assign(it, extra(it))); };
  let pose = { x: 0, y: 0, z: 0, th: 0 };

  let r = tryChain(placed, pose, START_TILES);
  add(r.items, () => ({ kind: 'start', color: NEUTRAL, section: -1 }));
  gates.push({ pose: compose(r.items[0].pose, { x: 0, y: 0, z: 8 }), color: 0xffffff, kind: 'start' });
  pose = r.end;

  sections.forEach((tiles, k) => {
    let best = null;
    for (const con of CONNECTORS) {
      const c = tryChain(placed, pose, con);
      const s = tryChain(placed.concat(c.items), c.end, tiles);
      const score = c.bad * 2 + s.bad;
      if (!best || score < best.score) best = { con, c, s, score };
      if (score === 0) break;
    }
    add(best.c.items, () => ({ kind: 'connector', color: NEUTRAL, section: -1 }));
    gates.push({ pose: best.c.end, color: SECTION_COLORS[k], kind: 'section', section: k });
    let i = 0;
    add(best.s.items, () => ({ kind: 'section', color: SECTION_COLORS[k], section: k, index: i++ }));
    pose = best.s.end;
  });

  let best = null;
  for (const con of CONNECTORS) {
    const c = tryChain(placed, pose, con);
    const f = tryChain(placed.concat(c.items), c.end, FINISH_TILES);
    const score = c.bad + f.bad;
    if (!best || score < best.score) best = { c, f, score };
    if (score === 0) break;
  }
  add(best.c.items, () => ({ kind: 'connector', color: NEUTRAL, section: -1 }));
  add(best.f.items, () => ({ kind: 'finish', color: NEUTRAL, section: -1 }));
  const finishPose = compose(best.f.items[0].pose, { x: 0, y: 0, z: 10 });
  gates.push({ pose: finishPose, color: 0xffffff, kind: 'finish' });

  // Dense centre line (1 unit) for progress, respawn and the test driver.
  const line = [];
  placed.forEach((p, gi) => {
    p.gi = gi;
    const n = Math.max(2, Math.ceil(shapeLength(p.t)));
    for (let i = 0; i < n; i++) line.push(Object.assign(compose(p.pose, tileSample(p.t, i / n)), { gi }));
  });
  let minY = Infinity;
  for (const p of line) minY = Math.min(minY, p.y);
  return { placed, gates, finishPose, line, minY };
}

// One player's own blank canvas: their section alone, from a start pad at the
// origin. Sections only meet in assemble() when the race starts.
export function assembleSolo(tiles, k) {
  const pad = tryChain([], { x: 0, y: 0, z: 0, th: 0 }, [{ shape: 'straight', profile: 'road' }]);
  const placed = pad.items.map(it => Object.assign(it, { kind: 'pad', color: NEUTRAL, section: -1 }));
  const s = tryChain(placed, pad.end, tiles);
  s.items.forEach((it, i) => placed.push(Object.assign(it, { kind: 'section', color: SECTION_COLORS[k], section: k, index: i })));
  const gates = [{ pose: pad.end, color: SECTION_COLORS[k], kind: 'section' }];
  const line = [];
  placed.forEach((p, gi) => {
    p.gi = gi;
    const n = Math.max(2, Math.ceil(shapeLength(p.t)));
    for (let i = 0; i < n; i++) line.push(Object.assign(compose(p.pose, tileSample(p.t, i / n)), { gi }));
  });
  line.push(Object.assign({}, s.end, { gi: placed.length - 1 }));
  let minY = 0;
  for (const p of line) minY = Math.min(minY, p.y);
  if (tiles.length) gates.push({ pose: s.end, color: 0xffffff, kind: 'finish' });
  return { placed, gates, line, minY, end: s.end, finishPose: s.end };
}

// Obstacles (stored per section, in their tile's frame) -> world poses.
export function placeObstacles(a, obstacles) {
  const out = [];
  for (const it of a.placed) {
    if (it.kind !== 'section') continue;
    for (const ob of obstacles[it.section] || []) {
      if (ob.tile === it.index) out.push({ type: ob.type, pose: obstaclePose(ob, it.pose), ob, section: it.section });
    }
  }
  return out;
}

// Where a new tile would go in a player's section and whether it hits itself.
export function previewInsert(sections, k, at, tile) {
  const tiles = sections[k].slice();
  tiles.splice(at, 0, tile);
  const a = assembleSolo(tiles, k);
  const item = a.placed.find(p => p.kind === 'section' && p.index === at);
  return { assembled: a, item };
}

export function randomSections(seed, perSection = 6) {
  const r = rng(seed);
  const sections = [[], [], [], []];
  const heightOf = tiles => tiles.reduce((h, t) => h + (t.profile === 'ramp' ? (t.down ? -5 : 5) : 0), 0);
  for (let k = 0; k < 4; k++) {
    let backtracks = 0;
    while (sections[k].length < perSection) {
      let tile = null;
      for (let tries = 0; tries < 12 && !tile; tries++) {
        const cand = randomTile(r, heightOf(sections[k]));
        const test = sections.map(s => s.slice());
        test[k].push(cand);
        if (!assemble(test).placed.some(p => p.bad)) tile = cand;
      }
      if (tile) sections[k].push(tile);
      else if (sections[k].length && backtracks++ < 8) sections[k].pop();   // boxed in: undo a step
      else break;                                                           // keep a shorter section
    }
  }
  return sections;
}

// ---- Meshes -----------------------------------------------------------------

const trackMat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.78, metalness: 0.02 });

export function tileMesh(item, opts = {}) {
  const g = buildTile(item.t, item.color);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(g.positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(g.colors, 3));
  geo.setIndex(new THREE.BufferAttribute(g.indices, 1));
  geo.computeVertexNormals();               // smooth normals from the shared vertices...
  const flat = geo.toNonIndexed();          // ...then split so each quad gets one colour
  geo.dispose();
  const ca = flat.getAttribute('color');
  for (let q = 0; q < g.quadColors.length / 3; q++) {
    for (let v = 0; v < 6; v++) ca.setXYZ(q * 6 + v, g.quadColors[q * 3], g.quadColors[q * 3 + 1], g.quadColors[q * 3 + 2]);
  }
  const mat = opts.material || trackMat;
  const mesh = new THREE.Mesh(flat, mat);
  mesh.position.set(item.pose.x, item.pose.y, item.pose.z);
  mesh.rotation.y = item.pose.th;
  mesh.castShadow = true; mesh.receiveShadow = true;
  return mesh;
}

function checkerTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 32;
  const x = c.getContext('2d');
  for (let i = 0; i < 16; i++) for (let j = 0; j < 2; j++) {
    x.fillStyle = (i + j) % 2 ? '#111' : '#fff'; x.fillRect(i * 16, j * 16, 16, 16);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
let checker = null;

export function gateMesh(gate) {
  const grp = new THREE.Group();
  const col = new THREE.MeshStandardMaterial({ color: gate.color, roughness: 0.5 });
  const half = TRACK_W / 2 + 6.5;
  for (const sx of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.8, 8, 0.8), col);
    post.position.set(sx * half, 4, 0); post.castShadow = true; grp.add(post);
  }
  let bannerMat = col;
  if (gate.kind !== 'section') { checker ||= checkerTexture(); bannerMat = new THREE.MeshStandardMaterial({ map: checker, roughness: 0.6 }); }
  const banner = new THREE.Mesh(new THREE.BoxGeometry(half * 2 + 0.8, 1.6, 0.4), bannerMat);
  banner.position.set(0, 8, 0); banner.castShadow = true; grp.add(banner);
  grp.position.set(gate.pose.x, gate.pose.y, gate.pose.z);
  grp.rotation.y = gate.pose.th;
  return grp;
}

const badMat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.8, emissive: 0x880000, emissiveIntensity: 0.9 });
const selMat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.8, emissive: 0x666600, emissiveIntensity: 0.9 });

export function buildTrackGroup(a, opts = {}) {
  const grp = new THREE.Group();
  const meshes = [];
  for (const item of a.placed) {
    const sel = opts.selected && item.kind === 'section' && item.section === opts.selected.section && item.index === opts.selected.index;
    const m = tileMesh(item, { material: item.bad ? badMat : sel ? selMat : undefined });
    m.userData = { section: item.section, index: item.index, kind: item.kind, gi: item.gi };
    grp.add(m); meshes.push(m);
  }
  for (const g of a.gates) grp.add(gateMesh(g));
  return { group: grp, meshes };
}

// ---- Physics ----------------------------------------------------------------

export function addColliders(RAPIER, world, a) {
  const byHandle = new Map();
  for (const item of a.placed) {
    const g = buildTile(item.t, item.color);
    const th = item.pose.th;
    const desc = RAPIER.ColliderDesc.trimesh(g.positions, g.indices)
      .setTranslation(item.pose.x, item.pose.y, item.pose.z)
      .setRotation({ x: 0, y: Math.sin(th / 2), z: 0, w: Math.cos(th / 2) })
      .setFriction(0.4);
    const c = world.createCollider(desc);
    byHandle.set(c.handle, item.gi);
  }
  return byHandle;
}
