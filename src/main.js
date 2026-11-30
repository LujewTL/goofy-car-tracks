import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import RAPIER from 'rapier';
import { SHAPES, PROFILES, isTurn, pipeSide, compose, rng } from './tiles.js';
import { assemble, assembleSolo, previewInsert, randomSections, buildTrackGroup, tileMesh, addColliders, placeObstacles, SECTION_COLORS, SECTION_NAMES } from './track.js';
import { OBSTACLES, OBSTACLES_PER_SECTION, obstacleMesh, animateObstacle, toLocal, ObstacleSim, randomObstacles } from './obstacles.js';
import { Car, CAR } from './car.js';

const params = new URLSearchParams(location.search);
const AUTOTEST = params.has('autotest');
const STORE = 'trackparty-v3';
const MAX_TILES = 8;

await RAPIER.init();

// ---- Scene ------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x8fc7ff);
scene.fog = new THREE.Fog(0x8fc7ff, 250, 900);
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.2, 2000);
camera.position.set(-60, 70, -40);

scene.add(new THREE.HemisphereLight(0xdff0ff, 0x4a5560, 1.6));
const sun = new THREE.DirectionalLight(0xfff2dd, 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
const sc = sun.shadow.camera; sc.near = 1; sc.far = 600;
sun.shadow.bias = -0.0005;
scene.add(sun, sun.target);
function aimSun(at, size) {
  sun.position.set(at.x + 120, at.y + 220, at.z + 60);
  sun.target.position.copy(at);
  sc.left = -size; sc.right = size; sc.top = size; sc.bottom = -size; sc.updateProjectionMatrix();
}

const water = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), new THREE.MeshStandardMaterial({ color: 0x2f6fa8, roughness: 0.35, metalness: 0.1 }));
water.rotation.x = -Math.PI / 2;
scene.add(water);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.49;

addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
});

// ---- State ------------------------------------------------------------------
// sections[k] = tiles, obstacles[k] = [{type, tile, x, y, z, th}], submitted[k]
function blank() { return { sections: [[], [], [], []], obstacles: [[], [], [], []], submitted: [false, false, false, false] }; }
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE));
    if (s && s.sections?.length === 4 && s.obstacles?.length === 4 && s.submitted?.length === 4) return s;
  } catch {}
  return blank();
}
let S = load();
// ?demo=1: a sample section with obstacles (not saved), for screenshots.
if (params.has('demo')) {
  S = blank();
  S.sections[0] = [{ shape: 'straight', profile: 'road' }, { shape: 'straight', profile: 'ramp' }, { shape: 'turn90', profile: 'half', dir: 'L' }, { shape: 'straight', profile: 'road' }, { shape: 'slight', profile: 'quarter', dir: 'R' }, { shape: 'uturn', profile: 'bridge', dir: 'R' }, { shape: 'straight', profile: 'ramp', down: true }, { shape: 'straight', profile: 'road' }];
  S.obstacles[0] = [{ type: 'spinner', tile: 0, x: 0, y: 0, z: 10, th: 0 }, { type: 'boost', tile: 3, x: 2, y: 0, z: 8, th: 0 }, { type: 'barrier', tile: 7, x: -3, y: 0, z: 10, th: 0 }];
}
const save = () => { if (!AUTOTEST && !params.has('demo')) try { localStorage.setItem(STORE, JSON.stringify(S)); } catch {} };
let active = Math.max(0, S.submitted.indexOf(false));
let sel = null, tool = null;
const pal = { shape: 'straight', profile: 'road', dir: 'L', down: false, side: 'auto' };
let mode = 'edit';
let assembled = null, trackGroup = null, trackMeshes = [], ghost = null;
let obGroup = new THREE.Group(), obPlaced = [], hover = null;
scene.add(obGroup);

function paletteTile() {
  const t = { shape: pal.shape, profile: pal.profile };
  if (isTurn(t)) t.dir = pal.dir;
  if (t.profile === 'ramp') t.down = pal.down;
  if (t.profile === 'quarter' && pal.side !== 'auto') t.side = pal.side;
  return t;
}
function describe(t) {
  let s = SHAPES[t.shape].label;
  if (t.dir) s += t.dir === 'L' ? ' ←' : ' →';
  s += ' · ' + PROFILES[t.profile];
  if (t.profile === 'ramp') s += t.down ? ' ↓' : ' ↑';
  if (t.profile === 'quarter') s += pipeSide(t) === 'L' ? ' (wall L)' : ' (wall R)';
  return s;
}
const hexOf = c => '#' + c.toString(16).padStart(6, '0');
const tiles = () => S.sections[active];
const obs = () => S.obstacles[active];
const locked = () => S.submitted[active];
const allIn = () => S.submitted.every(Boolean);

// ---- Editor UI ----------------------------------------------------------------
const $ = id => document.getElementById(id);
function btn(parent, label, on, click, style, title) {
  const b = document.createElement('button');
  b.textContent = label; if (on) b.classList.add('on');
  if (style) Object.assign(b.style, style);
  if (title) b.title = title;
  b.onclick = click; parent.appendChild(b); return b;
}

function renderUI() {
  const tabs = $('tabs'); tabs.innerHTML = '';
  SECTION_NAMES.forEach((n, k) => {
    const hex = hexOf(SECTION_COLORS[k]);
    btn(tabs, n + (S.submitted[k] ? ' ✓' : ''), k === active, () => { active = k; sel = null; setTool(null); refresh(true); },
      k === active ? { background: hex, borderColor: hex } : { borderColor: hex });
  });
  $('panel').classList.toggle('is-locked', locked());
  $('race').style.display = allIn() ? '' : 'none';
  if (locked()) return;

  const shapes = $('shapes'); shapes.innerHTML = '';
  for (const [k, s] of Object.entries(SHAPES)) btn(shapes, s.label, pal.shape === k, () => { pal.shape = k; refresh(); });
  const profiles = $('profiles'); profiles.innerHTML = '';
  for (const [k, s] of Object.entries(PROFILES)) btn(profiles, s, pal.profile === k, () => { pal.profile = k; refresh(); });
  const opts = $('options'); opts.innerHTML = '';
  const t = paletteTile();
  if (isTurn(t)) { btn(opts, '← Left', pal.dir === 'L', () => { pal.dir = 'L'; refresh(); }); btn(opts, 'Right →', pal.dir === 'R', () => { pal.dir = 'R'; refresh(); }); }
  if (t.profile === 'ramp') { btn(opts, 'Up ↑', !pal.down, () => { pal.down = false; refresh(); }); btn(opts, 'Down ↓', pal.down, () => { pal.down = true; refresh(); }); }
  if (t.profile === 'quarter') for (const [v, l] of [['auto', 'Wall: auto'], ['L', 'Wall L'], ['R', 'Wall R']]) btn(opts, l, pal.side === v, () => { pal.side = v; refresh(); });
  if (!opts.children.length) opts.innerHTML = '<span class="sub">—</span>';

  const list = $('tiles'); list.innerHTML = '';
  const mine = assembled.placed.filter(p => p.kind === 'section');
  tiles().forEach((tile, i) => {
    const c = document.createElement('div');
    c.className = 'chip' + (i === sel ? ' sel' : '') + (mine[i]?.bad ? ' bad' : '');
    c.textContent = (i + 1) + '. ' + describe(tile);
    c.onclick = () => { sel = sel === i ? null : i; refresh(); };
    list.appendChild(c);
  });
  $('count').textContent = tiles().length + ' / ' + MAX_TILES;
  $('add').disabled = tiles().length >= MAX_TILES;
  $('replace').disabled = sel === null; $('del').disabled = sel === null;

  const obt = $('obtypes'); obt.innerHTML = '';
  const full = obs().length >= OBSTACLES_PER_SECTION;
  for (const [k, o] of Object.entries(OBSTACLES)) {
    const b = btn(obt, o.label, tool === k, () => setTool(tool === k ? null : k), null, o.tip);
    b.disabled = full || !tiles().length;
  }
  const ol = $('obs'); ol.innerHTML = '';
  obs().forEach((o, i) => {
    const c = document.createElement('div'); c.className = 'chip';
    c.innerHTML = `${OBSTACLES[o.type].label} · piece ${o.tile + 1}<b>✕</b>`;
    c.title = 'Remove';
    c.onclick = () => { obs().splice(i, 1); refresh(); };
    ol.appendChild(c);
  });
  $('obcount').textContent = obs().length + ' / ' + OBSTACLES_PER_SECTION;

  const bad = assembled.placed.filter(p => p.bad).length;
  $('warn').textContent = bad ? `${bad} piece(s) run into your own track (red). Change or move them.` : '';
  $('submit').disabled = !tiles().length || bad > 0;
  $('test').disabled = !tiles().length;
}

function setTool(t) {
  tool = t;
  $('toolhint').style.display = t ? 'block' : 'none';
  if (t) $('toolhint').textContent = `Click your track to place: ${OBSTACLES[t].label} · ESC to cancel`;
  if (hover) { scene.remove(hover); hover = null; }
  if (mode === 'edit' && assembled) refresh();
}

function insertAt() { return sel === null ? tiles().length : sel + 1; }

function clearTrack() {
  if (trackGroup) { scene.remove(trackGroup); disposeGroup(trackGroup); trackGroup = null; }
  trackMeshes = [];
  if (ghost) { scene.remove(ghost); ghost.geometry.dispose(); ghost = null; }
  scene.remove(obGroup); obGroup = new THREE.Group(); scene.add(obGroup); obPlaced = [];
}

function refresh(frame = false) {
  clearTrack();
  assembled = assembleSolo(locked() ? [] : tiles(), active);
  if (!locked()) {
    const built = buildTrackGroup(assembled, { selected: sel === null ? null : { section: active, index: sel } });
    trackGroup = built.group; trackMeshes = built.meshes;
    scene.add(trackGroup);
    water.position.y = assembled.minY - 28;
    if (tiles().length < MAX_TILES && !tool) {
      const pv = previewInsert(S.sections, active, insertAt(), paletteTile());
      ghost = tileMesh(pv.item, { material: new THREE.MeshBasicMaterial({ color: pv.item.bad ? 0xff3030 : 0x3dff7a, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false }) });
      ghost.castShadow = false; ghost.position.y += 0.05;
      scene.add(ghost);
    }
    for (const o of placeObstacles(assembled, S.obstacles)) {
      const m = obstacleMesh(o.type);
      m.position.set(o.pose.x, o.pose.y, o.pose.z); m.rotation.y = o.pose.th;
      obGroup.add(m); obPlaced.push({ mesh: m, type: o.type });
    }
  }
  renderUI();
  if (frame) frameSection();
  save();
}

function frameSection() {
  const use = assembled.line;
  const c = new THREE.Vector3();
  for (const p of use) c.add(new THREE.Vector3(p.x, p.y, p.z));
  c.divideScalar(use.length);
  let radius = 20;
  for (const p of use) radius = Math.max(radius, c.distanceTo(new THREE.Vector3(p.x, p.y, p.z)));
  const off = camera.position.clone().sub(controls.target);
  controls.target.copy(c);
  camera.position.copy(c).add(off.setLength(radius * 2.6 + 40));
  aimSun(c, Math.max(160, radius * 1.5));
}

function disposeGroup(g) { g.traverse(o => { if (o.geometry) o.geometry.dispose(); }); }

// Tile edits keep obstacles attached to their piece.
$('add').onclick = () => {
  if (tiles().length >= MAX_TILES) return;
  const at = insertAt();
  tiles().splice(at, 0, paletteTile());
  for (const o of obs()) if (o.tile >= at) o.tile++;
  sel = at; refresh();
};
$('replace').onclick = () => {
  if (sel === null) return;
  tiles()[sel] = paletteTile();
  S.obstacles[active] = obs().filter(o => o.tile !== sel);
  refresh();
};
$('del').onclick = () => {
  if (sel === null) return;
  const gone = sel;
  tiles().splice(gone, 1);
  S.obstacles[active] = obs().filter(o => o.tile !== gone).map(o => o.tile > gone ? { ...o, tile: o.tile - 1 } : o);
  sel = tiles().length ? Math.min(gone, tiles().length - 1) : null;
  refresh();
};
$('clear').onclick = () => { S.sections[active] = []; S.obstacles[active] = []; sel = null; refresh(); };
$('submit').onclick = () => {
  S.submitted[active] = true; sel = null; tool = null;
  $('toolhint').style.display = 'none';
  const next = S.submitted.indexOf(false);
  if (next >= 0) active = next;
  refresh(true);
};
$('test').onclick = () => startDrive('test');
$('race').onclick = () => startDrive('race');

// ---- Picking in the world -----------------------------------------------------
const raycaster = new THREE.Raycaster();
function pick(e, objects) {
  raycaster.setFromCamera(new THREE.Vector2(e.clientX / innerWidth * 2 - 1, -e.clientY / innerHeight * 2 + 1), camera);
  return raycaster.intersectObjects(objects, true)[0];
}
// Where an obstacle would go: on a flat-ish part of one of my pieces, facing along the road.
function obstacleSpot(e) {
  const hit = pick(e, trackMeshes.filter(m => m.userData.kind === 'section'));
  if (!hit) return null;
  const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
  const item = assembled.placed[hit.object.userData.gi];
  let best = null, bd = Infinity;
  for (const p of assembled.line) {
    if (p.gi !== item.gi) continue;
    const d = (p.x - hit.point.x) ** 2 + (p.z - hit.point.z) ** 2;
    if (d < bd) { bd = d; best = p; }
  }
  const th = best ? best.th : item.pose.th;
  const l = toLocal(item.pose, hit.point);
  return { ok: Math.abs(n.y) > 0.85, point: hit.point, th, ob: { type: tool, tile: item.index, x: l.x, y: l.y, z: l.z, th: th - item.pose.th } };
}

let downAt = null;
renderer.domElement.addEventListener('pointerdown', e => { downAt = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointermove', e => {
  if (mode !== 'edit' || !tool) return;
  const spot = obstacleSpot(e);
  if (hover) { scene.remove(hover); hover = null; }
  if (!spot) return;
  hover = obstacleMesh(tool);
  hover.traverse(o => { if (o.material) { o.material = o.material.clone(); o.material.transparent = true; o.material.opacity = 0.55; if (!spot.ok) o.material.color.set(0xff3030); } });
  hover.position.copy(spot.point); hover.rotation.y = spot.th;
  scene.add(hover);
});
renderer.domElement.addEventListener('pointerup', e => {
  if (mode !== 'edit' || locked() || !downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 5) return;
  if (tool) {
    const spot = obstacleSpot(e);
    if (spot && spot.ok && obs().length < OBSTACLES_PER_SECTION) {
      obs().push(spot.ob);
      if (obs().length >= OBSTACLES_PER_SECTION) setTool(null); else refresh();
    }
    return;
  }
  const hit = pick(e, trackMeshes);
  if (hit && hit.object.userData.kind === 'section') sel = hit.object.userData.index; else sel = null;
  refresh();
});

// ---- Driving ------------------------------------------------------------------
const keys = new Set();
addEventListener('keydown', e => {
  keys.add(e.code);
  if (mode === 'drive') {
    if (e.code === 'Escape') stopDrive();
    if (e.code === 'KeyR' && drive && !drive.done) respawn();
    if (e.code === 'Enter' && drive && drive.done) startDrive(drive.kind, true);
    if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
  } else {
    if (e.code === 'Escape' && tool) setTool(null);
    if (e.code === 'Delete' && sel !== null) $('del').onclick();
  }
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

function keyInput() {
  const k = c => keys.has(c);
  const l = k('ArrowLeft') || k('KeyA'), r = k('ArrowRight') || k('KeyD');
  return {
    throttle: k('ArrowUp') || k('KeyW') ? 1 : 0, brake: k('ArrowDown') || k('KeyS') ? 1 : 0, steer: (l ? 1 : 0) - (r ? 1 : 0),
    handbrake: k('Space'),
  };
}

let drive = null;
const STEP = 1 / 120;

// kind 'race' = all 4 sections joined, 'test' = only my section.
function startDrive(kind, again = false) {
  const prev = drive && again ? drive.a : null;
  if (drive) endWorld();
  mode = 'drive';
  tool = null; $('toolhint').style.display = 'none';
  if (hover) { scene.remove(hover); hover = null; }
  clearTrack();
  const a = prev || (kind === 'race' ? assemble(S.sections) : assembleSolo(tiles(), active));
  const g = buildTrackGroup(a);
  water.position.y = a.minY - 28;
  $('panel').style.display = 'none'; $('hud').style.display = 'block';
  controls.enabled = false;
  const world = new RAPIER.World({ x: 0, y: -CAR.gravity, z: 0 });
  world.timestep = STEP;
  const handles = addColliders(RAPIER, world, a);
  const startPose = compose(a.placed[0].pose, { x: 0, y: 0, z: 3 });
  const car = new Car(RAPIER, world, startPose);
  scene.add(car.mesh, g.group);
  const sim = new ObstacleSim(RAPIER, world, placeObstacles(a, S.obstacles), scene);
  drive = { kind, a, group: g.group, world, handles, car, sim, t: -3, raceT: 0, done: false, acc: 0, prog: 0, respawns: 0, stuck: 0, camYaw: startPose.th, finishSide: -1 };
  camera.position.copy(car.state().pos).add(new THREE.Vector3(-Math.sin(startPose.th) * 5, 2.2, -Math.cos(startPose.th) * 5));
}

function endWorld() {
  if (!drive) return;
  scene.remove(drive.car.mesh, drive.group);
  disposeGroup(drive.group);
  drive.sim.dispose();
  drive.world.free();
  drive = null;
}

function stopDrive() {
  const kind = drive?.kind;
  endWorld();
  mode = 'edit';
  // After a race everyone edits their section again (next round).
  if (kind === 'race') { S.submitted = [false, false, false, false]; active = 0; }
  $('panel').style.display = ''; $('hud').style.display = 'none';
  controls.enabled = true;
  refresh(true);
}

function respawnPose() {
  // Anti soft-lock: fell off the same piece twice in a row (say a launch pad
  // right before a bend)? Put the car on the next piece instead.
  let gi = drive.car.lastGi;
  if (gi === drive.lastFallGi) drive.fallCount = (drive.fallCount || 0) + 1; else drive.fallCount = 0;
  drive.lastFallGi = gi;
  if (drive.fallCount >= 1) gi = Math.min(drive.a.placed.length - 1, gi + drive.fallCount);
  drive.car.lastGi = gi;
  const it = drive.a.placed[gi] || drive.a.placed[0];
  return compose(it.pose, { x: 0, y: 0, z: 1 });
}
function respawn() {
  if (AUTOTEST && drive.respawns < 4) { const st = drive.car.state(); const p = drive.a.line[drive.prog]; const fl = [Math.cos(p.th), -Math.sin(p.th)]; (globalThis.__rs ||= []).push({ t: +drive.t.toFixed(2), why: st.pos.y < drive.a.minY - 25 ? 'fell' : 'stuck', lat: +((st.pos.x - p.x) * fl[0] + (st.pos.z - p.z) * fl[1]).toFixed(1), dy: +(st.pos.y - p.y).toFixed(1), kmh: Math.round(drive.car.speed * 3.6), hist: drive.hist?.slice(-22) }); }
  drive.car.respawn(respawnPose()); drive.respawns++; drive.stuck = 0;
  const gi = drive.car.lastGi;
  const i = drive.a.line.findIndex(p => p.gi === gi);
  if (i >= 0) drive.prog = i;
}

// Follow the centre line (used by the self test; later the bots).
function autopilot() {
  const st = drive.car.state();
  const line = drive.a.line;
  let best = drive.prog, bd = Infinity;
  for (let i = Math.max(0, drive.prog - 6); i < Math.min(line.length, drive.prog + 40); i++) {
    const p = line[i];
    const d = (p.x - st.pos.x) ** 2 + (p.z - st.pos.z) ** 2 + ((p.y - st.pos.y) * 2) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  drive.prog = best;
  const speed = Math.abs(drive.car.speed);
  const tgt = line[Math.min(line.length - 1, best + Math.round(7 + speed * 0.4))];
  const dx = tgt.x - st.pos.x, dz = tgt.z - st.pos.z;
  const fx = st.fwd.x, fz = st.fwd.z;
  const ang = Math.atan2(fz * dx - fx * dz, fx * dx + fz * dz);
  // Slow down for tight bends ahead, like a player would.
  let vmax = 99;
  for (let k = 4; k <= 40; k += 4) {
    const a0 = line[Math.min(line.length - 1, best)], a1 = line[Math.min(line.length - 1, best + k)];
    let dth = Math.abs(Math.atan2(Math.sin(a1.th - a0.th), Math.cos(a1.th - a0.th)));
    if (dth > 0.05) vmax = Math.min(vmax, Math.sqrt(30 * k / dth) + k * 0.35);
  }
  const over = speed - vmax;
  return { throttle: over > -1 || (Math.abs(ang) > 0.45 && speed > 26) ? 0 : 1, brake: over > 2 ? 1 : 0,
    steer: THREE.MathUtils.clamp(ang * 2.4, -1, 1), handbrake: false };
}

function physicsStep(input) {
  const d = drive, car = d.car;
  d.t += STEP;
  const racing = d.t >= 0 && !d.done;
  const inp = racing ? input : { throttle: 0, brake: 0, steer: 0, handbrake: d.t < 0 };
  d.sim.step(d.t + 3, STEP, car);
  car.step(STEP, inp, h => d.handles.get(h));
  d.world.step();
  if (racing) d.raceT += STEP;

  const st = car.state();
  if (AUTOTEST && Math.round(d.t * 120) % 12 === 0) { const p = d.a.line[d.prog]; const fl = [Math.cos(p.th), -Math.sin(p.th)]; (d.hist ||= []).push([+d.t.toFixed(1), +((st.pos.x - p.x) * fl[0] + (st.pos.z - p.z) * fl[1]).toFixed(1), +(st.pos.y - p.y).toFixed(1), car.grounded, Math.round(car.speed * 3.6), +st.up.y.toFixed(2), car.launched ? 1 : 0, +car.stun.toFixed(1), +car.spin.toFixed(1)]); }
  if (st.pos.y < d.a.minY - 25) respawn();
  if (racing && Math.abs(car.speed) < 0.6 && car.grounded) d.stuck += STEP * 0.4; else d.stuck = 0;
  if (d.stuck > 2.5) respawn();

  const F = d.a.finishPose;
  if (!F) return;
  const ff = new THREE.Vector3(Math.sin(F.th), 0, Math.cos(F.th)), fl = new THREE.Vector3(Math.cos(F.th), 0, -Math.sin(F.th));
  const rel = st.pos.clone().sub(new THREE.Vector3(F.x, F.y, F.z));
  const side = rel.dot(ff) >= 0 ? 1 : -1;
  if (racing && side > 0 && d.finishSide < 0 && Math.abs(rel.dot(fl)) < 14 && Math.abs(rel.y) < 10) { d.done = true; d.finalT = d.raceT; }
  d.finishSide = side;
}

function updateCamera(dt) {
  const car = drive.car, st = car.state();
  const lv = car.body.linvel();
  const flatSpeed = Math.hypot(lv.x, lv.z);
  const f3 = car.fwd3;
  const fh = Math.hypot(f3.x, f3.z);
  let want = drive.camYaw;
  if (car.grounded && fh > 0.5) want = Math.atan2(f3.x, f3.z);
  else if (flatSpeed > 3) want = Math.atan2(lv.x, lv.z);
  let dy = want - drive.camYaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
  drive.camYaw += dy * (1 - Math.exp(-5 * dt));
  const back = new THREE.Vector3(-Math.sin(drive.camYaw), 0, -Math.cos(drive.camYaw));
  const desired = st.pos.clone().addScaledVector(back, 5).add(new THREE.Vector3(0, 2, 0));
  camera.position.lerp(desired, 1 - Math.exp(-9 * dt));
  camera.lookAt(st.pos.clone().add(new THREE.Vector3(0, 0.6, 0)));
  aimSun(st.pos, 70);
}

function updateHud() {
  const d = drive;
  $('time').textContent = (d.done ? d.finalT : Math.max(0, d.raceT)).toFixed(3);
  $('speed').innerHTML = Math.round(Math.abs(d.car.speed) * 3.6) + '<small>KM/H</small>';
  const it = d.a.placed[d.car.lastGi];
  const sec = it && it.kind === 'section' ? it.section : -1;
  $('section').textContent = sec >= 0 ? SECTION_NAMES[sec] + "'S SECTION" : '';
  $('section').style.color = sec >= 0 ? hexOf(SECTION_COLORS[sec]) : '';
  const big = $('big');
  if (d.t < 0) big.textContent = String(Math.ceil(-d.t));
  else if (d.t < 0.8) big.textContent = 'GO!';
  else if (d.done) big.innerHTML = d.finalT.toFixed(3) + `<small>FINISHED · ENTER drive again · ESC ${d.kind === 'race' ? 'next round' : 'editor'}</small>`;
  else big.textContent = '';
}

// ---- Main loop --------------------------------------------------------------
let last = performance.now();
const clock0 = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (mode === 'drive' && drive && drive.frozen) {
    // self test finished: keep showing the last frame
  } else if (mode === 'drive' && drive) {
    drive.acc += dt;
    let n = 0;
    while (drive.acc >= STEP && n < 10) { physicsStep(keyInput()); drive.acc -= STEP; n++; }
    drive.car.syncMesh();
    updateCamera(dt);
    updateHud();
  } else {
    const time = (now - clock0) / 1000;
    for (const o of obPlaced) animateObstacle(o.mesh, o.type, time);
    controls.update();
  }
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

if (AUTOTEST) runAutotest();
else { refresh(true); requestAnimationFrame(frame); }

// ---- Self test: a bot drives a generated track without rendering -------------
function runAutotest() {
  const seed = +(params.get('seed') || 7);
  S = blank();
  S.sections = randomSections(seed);
  if (params.has('obs')) S.obstacles = randomObstacles(S.sections, rng(seed * 31 + 1));
  // ?pipe=1: long straight half pipe; drive fast, then swerve into the left wall.
  const pipe = params.has('pipe');
  if (pipe) S.sections = [[{ shape: 'straight', profile: 'road' }, ...Array(7).fill({ shape: 'straight', profile: 'half' })], [], [], []];
  // ?obtest=<type>: one obstacle in the middle of a straight road, driven straight through.
  const obtest = params.get('obtest');
  const hb = params.get('hb');
  if (hb) S.sections = [Array(8).fill({ shape: 'straight', profile: 'road' }), [], [], []];
  if (obtest) {
    S.sections = [[0, 1, 2, 3].map(() => ({ shape: 'straight', profile: 'road' })), [], [], []];
    S.obstacles = [[{ type: obtest, tile: 1, x: +(params.get('ox') || 0), y: 0, z: 10, th: 0 }], [], [], []];
  }
  startDrive('race');
  const maxT = pipe ? 9 : +(params.get('maxt') || 240);
  const samples = [];
  const pt = { maxRise: 0, minUp: 1, air: 0, baseY: null };
  const pipeInput = () => {
    const t = drive.t, s = +(params.get('steer') || 0.6), at = +(params.get('at') || 3);
    return { throttle: 1, brake: 0, steer: t > at && t < at + s ? 1 : 0, handbrake: false };
  };
  const chunk = () => {
    for (let i = 0; i < 1200 && !drive.done && drive.t < maxT; i++) {
      physicsStep(hb ? { throttle: 1, brake: 0, steer: drive.t > 2 && drive.t < 3 ? 1 : 0, handbrake: hb === '1' && drive.t > 2 && drive.t < 3 } : pipe ? pipeInput() : obtest ? { throttle: 1, brake: 0, steer: params.has('airsteer') && !drive.car.grounded ? 1 : 0, handbrake: false } : autopilot());
      if (hb && drive.t > 1.99 && drive.t < 3.6 && Math.round(drive.t * 120) % 12 === 0) { const lv = drive.car.body.linvel(), f = drive.car.fwd(); const slip = Math.atan2(f.x * lv.z - f.z * lv.x, f.x * lv.x + f.z * lv.z); (pt.hb ||= []).push([+drive.t.toFixed(1), Math.round(Math.hypot(lv.x, lv.z) * 3.6), Math.round(slip * 57.3), Math.round(Math.atan2(f.x, f.z) * 57.3), drive.car.grounded]); }
      if (obtest && drive.t > 0) { const st = drive.car.state(), lv = drive.car.body.linvel(); pt.ob ||= { maxY: -9, maxSide: 0, minKmh: 999, maxKmh: 0, z0: null }; const o = pt.ob; if (o.z0 === null) o.z0 = st.pos.y; o.maxY = Math.max(o.maxY, st.pos.y - o.z0); if (!(o.landed)) o.maxSide = Math.max(o.maxSide, Math.abs(st.pos.x)); if (o.wasAir && drive.car.grounded) o.landed = 1; if (!drive.car.grounded && st.pos.y - o.z0 > 1) o.wasAir = 1; const k = Math.hypot(lv.x, lv.z) * 3.6; if (st.pos.z > 52 && st.pos.z < 75) { o.minKmh = Math.min(o.minKmh, k); o.maxKmh = Math.max(o.maxKmh, k); } }
      if (i % 120 === 0) samples.push(Math.round(Math.abs(drive.car.speed) * 3.6));
      if (pipe && drive.t > 0) {
        const st = drive.car.state();
        if (pt.baseY === null) pt.baseY = st.pos.y;
        pt.maxRise = Math.max(pt.maxRise, st.pos.y - pt.baseY);
        pt.minUp = Math.min(pt.minUp, st.up.y);
        if (!drive.car.grounded) pt.air += STEP;
        if (Math.round(drive.t * 120) % 6 === 0 && drive.t > 2.9 && drive.t < 5.5) (pt.trace ||= []).push([+drive.t.toFixed(1), +(st.pos.y - pt.baseY).toFixed(2), +st.up.y.toFixed(2), drive.car.grounded, Math.round(drive.car.speed * 3.6), +st.pos.x.toFixed(2), +drive.car.body.linvel().x.toFixed(2)]);
      }
    }
    if (!drive.done && drive.t < maxT) return setTimeout(chunk, 0);
    drive.car.syncMesh();
    for (let i = 0; i < 60; i++) updateCamera(1 / 60);
    updateHud();
    const res = {
      finished: drive.done, time: drive.done ? +drive.finalT.toFixed(3) : null, simSeconds: +drive.t.toFixed(1),
      respawns: drive.respawns, progress: drive.prog + '/' + drive.a.line.length,
      tiles: drive.a.placed.length, obstacles: drive.sim.items.length,
      badTiles: drive.a.placed.filter(p => p.bad).length,
      rs: globalThis.__rs,
      obsNear: (() => { const gi = drive.a.line[drive.prog].gi; return drive.sim.items.filter(it => Math.hypot(it.pose.x - drive.a.line[drive.prog].x, it.pose.z - drive.a.line[drive.prog].z) < 30).map(it => it.type + '@' + it.ob.x.toFixed(1)); })(),
      stuckOn: (() => { const gi = drive.a.line[drive.prog].gi; const p = drive.a.placed[gi]; return [gi, p.kind, JSON.stringify(p.t), drive.a.placed[gi - 1] && JSON.stringify(drive.a.placed[gi - 1].t), drive.a.placed[gi + 1] && JSON.stringify(drive.a.placed[gi + 1].t)]; })(),
      avgKmh: Math.round(samples.reduce((x, y) => x + y, 0) / Math.max(1, samples.length)), maxKmh: Math.max(...samples),
    };
    if (hb) res.hb = pt.hb;
    if (obtest) res.ob = Object.fromEntries(Object.entries(pt.ob).map(([k, v]) => [k, +(+v).toFixed(1)]));
    if (pipe) Object.assign(res, { maxRise: +pt.maxRise.toFixed(2), minUpY: +pt.minUp.toFixed(2), airSeconds: +pt.air.toFixed(2), endUpY: +drive.car.state().up.y.toFixed(2), trace: pt.trace });
    const pre = document.createElement('pre'); pre.id = 'result'; pre.textContent = JSON.stringify(res);
    document.body.appendChild(pre);
    document.title = 'RESULT ' + JSON.stringify(res);
    drive.frozen = true;
    requestAnimationFrame(frame);
  };
  chunk();
}
