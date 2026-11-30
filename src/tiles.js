// Track tiles: every tile = a path SHAPE x a cross-section PROFILE.
// A tile is built in its own frame: entry at the origin, driving towards +z,
// local +x is LEFT, +y is up. Placing a tile = moving that frame to a pose
// {x, y, z, th} (th = heading, same as three.js rotation.y).

export const TRACK_W = 12;            // drivable deck width
const W2 = TRACK_W / 2;
const PIPE_R = 5;                     // quarter/half pipe wall radius
const RISE = 5;                       // a ramp climbs (or drops) this much
const BRIDGE_H = 4;                   // max hump of a bridge

export const SHAPES = {
  straight: { label: 'Straight', len: 20 },
  slight:   { label: 'Slight turn', angle: Math.PI / 6, radius: 36 },
  turn90:   { label: '90° turn', angle: Math.PI / 2, radius: 18 },
  uturn:    { label: 'U-turn', angle: Math.PI, radius: 12 },
};

export const PROFILES = {
  road: 'Flat road',
  ramp: 'Ramp',
  bridge: 'Bridge',
  quarter: 'Quarter pipe',
  half: 'Half pipe',
};

export function isTurn(t) { return !!SHAPES[t.shape].angle; }

export function shapeLength(t) {
  const s = SHAPES[t.shape];
  return s.len ?? s.angle * s.radius;
}

// Which side a quarter pipe wall is on: chosen, else the outside of the turn.
export function pipeSide(t) {
  if (t.side) return t.side;
  if (!isTurn(t)) return 'R';
  return t.dir === 'R' ? 'L' : 'R';
}

function centerline(t, u) {
  const s = SHAPES[t.shape];
  if (!s.angle) return { x: 0, z: s.len * u, th: 0 };
  const sign = t.dir === 'R' ? -1 : 1;
  const a = s.angle * u, R = s.radius;
  return { x: sign * (R - R * Math.cos(a)), z: R * Math.sin(a), th: sign * a };
}

function heightAt(t, u) {
  if (t.profile === 'ramp') return (t.down ? -1 : 1) * RISE * (1 - Math.cos(Math.PI * u)) / 2;
  if (t.profile === 'bridge') {
    const h = Math.min(BRIDGE_H, 0.12 * shapeLength(t));
    return h * (1 - Math.cos(2 * Math.PI * u)) / 2;
  }
  return 0;
}

// Local pose along the tile, u in [0, 1].
export function tileSample(t, u) {
  const c = centerline(t, u);
  return { x: c.x, y: heightAt(t, u), z: c.z, th: c.th };
}

export function tileExit(t) { return tileSample(t, 1); }

// Local pose -> world, given the tile's entry pose P.
export function compose(P, l) {
  const c = Math.cos(P.th), s = Math.sin(P.th);
  return {
    x: P.x + l.x * c + l.z * s,
    y: P.y + l.y,
    z: P.z - l.x * s + l.z * c,
    th: P.th + (l.th || 0),
  };
}

// Cross-section from LEFT (+lat) to RIGHT (-lat): {lat, h, k(kind)}.
function arcDown(sign) {          // from the wall top down to the deck edge
  const pts = [], N = 8;
  for (let i = N; i >= 0; i--) {
    const a = (Math.PI / 2) * i / N;
    pts.push({ lat: sign * (W2 + PIPE_R * Math.sin(a)), h: PIPE_R * (1 - Math.cos(a)), k: 'pipe' });
  }
  return pts;
}

function crossSection(t) {
  const left = [], right = [];
  const side = pipeSide(t);
  const wallL = t.profile === 'half' || (t.profile === 'quarter' && side === 'L');
  const wallR = t.profile === 'half' || (t.profile === 'quarter' && side === 'R');
  const rail = t.profile === 'bridge';
  if (wallL) left.push(...arcDown(1));
  else if (rail) left.push({ lat: W2, h: 1.3, k: 'rail' }, { lat: W2, h: 0, k: 'rail' });
  else left.push({ lat: W2 + 0.8, h: 0.15, k: 'curb' }, { lat: W2, h: 0, k: 'curb' });
  if (wallR) right.push(...arcDown(-1).reverse());
  else if (rail) right.push({ lat: -W2, h: 0, k: 'rail' }, { lat: -W2, h: 1.3, k: 'rail' });
  else right.push({ lat: -W2, h: 0, k: 'curb' }, { lat: -W2 - 0.8, h: 0.15, k: 'curb' });
  const deck = [{ lat: 0.18, h: 0, k: 'line' }, { lat: -0.18, h: 0, k: 'deck' }];
  return [...left, ...deck, ...right];
}

const ASPHALT = [0.23, 0.24, 0.26];
function mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
export function hexRgb(hex) { return [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255]; }

// Geometry arrays in the tile's local frame (for both the mesh and the collider).
export function buildTile(t, colorHex) {
  const L = shapeLength(t);
  const n = Math.max(6, Math.ceil(L / 1.0));
  const cs = crossSection(t);
  const m = cs.length;
  const col = hexRgb(colorHex);
  const positions = new Float32Array((n + 1) * m * 3);
  const colors = new Float32Array((n + 1) * m * 3);
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    const c = centerline(t, u), y = heightAt(t, u);
    const lx = Math.cos(c.th), lz = -Math.sin(c.th);
    const stripe = Math.floor(u * L / 2) % 2;
    for (let j = 0; j < m; j++) {
      const p = cs[j], o = (i * m + j) * 3;
      positions[o] = c.x + lx * p.lat;
      positions[o + 1] = y + p.h;
      positions[o + 2] = c.z + lz * p.lat;
      let rgb;
      if (p.k === 'curb') rgb = stripe ? [0.88, 0.14, 0.17] : [0.95, 0.95, 0.95];
      else if (p.k === 'rail') rgb = stripe ? mix(col, [1, 1, 1], 0.55) : [0.92, 0.92, 0.92];
      else if (p.k === 'pipe') rgb = mix(col, [1, 1, 1], stripe ? 0.25 : 0.4);
      else if (p.k === 'line') rgb = mix(ASPHALT, col, 0.35 + stripe * 0.15);
      else rgb = mix(ASPHALT, col, 0.35);
      // Vertex colours are linear in three.js: convert from sRGB.
      colors[o] = rgb[0] ** 2.2; colors[o + 1] = rgb[1] ** 2.2; colors[o + 2] = rgb[2] ** 2.2;
    }
  }
  const indices = new Uint32Array(n * (m - 1) * 6);
  const quadColors = new Float32Array(n * (m - 1) * 3);   // one crisp colour per quad
  const seg = [];
  for (let j = 0; j < m - 1; j++) {
    const a = cs[j], b = cs[j + 1];
    seg.push(a.h === 0 && b.h === 0 ? (a.k === 'line' ? 'line' : 'deck') : (a.k === 'line' || a.k === 'deck' ? b.k : a.k));
  }
  const deck = mix(ASPHALT, col, 0.22);
  let k = 0, qc = 0;
  for (let i = 0; i < n; i++) {
    const stripe = Math.floor((i + 0.5) / n * L / 2) % 2;
    for (let j = 0; j < m - 1; j++) {
      const a = i * m + j, b = a + 1, c = a + m, d = c + 1;
      indices[k++] = a; indices[k++] = b; indices[k++] = c;
      indices[k++] = b; indices[k++] = d; indices[k++] = c;
      let rgb;
      switch (seg[j]) {
        case 'curb': rgb = stripe ? [0.88, 0.14, 0.17] : [0.95, 0.95, 0.95]; break;
        case 'rail': rgb = stripe ? mix(col, [1, 1, 1], 0.3) : [0.93, 0.93, 0.93]; break;
        case 'pipe': rgb = mix(col, [1, 1, 1], stripe ? 0.12 : 0.3); break;
        case 'line': rgb = stripe ? [0.95, 0.85, 0.3] : deck; break;
        default: rgb = deck;
      }
      quadColors[qc++] = rgb[0] ** 2.2; quadColors[qc++] = rgb[1] ** 2.2; quadColors[qc++] = rgb[2] ** 2.2;
    }
  }
  return { positions, colors, indices, quadColors, exit: tileExit(t) };
}

// ---- Seeded random + random sections ----------------------------------------

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(r, weights) {
  const keys = Object.keys(weights);
  let total = 0; for (const k of keys) total += weights[k];
  let x = r() * total;
  for (const k of keys) { x -= weights[k]; if (x <= 0) return k; }
  return keys[keys.length - 1];
}

export function randomTile(r, height = 0) {
  const t = {
    shape: pick(r, { straight: 34, slight: 30, turn90: 26, uturn: 10 }),
    profile: pick(r, { road: 30, ramp: 22, bridge: 12, quarter: 16, half: 20 }),
  };
  if (isTurn(t)) t.dir = r() < 0.5 ? 'L' : 'R';
  if (t.profile === 'ramp') t.down = height > 10 ? true : height < 2 ? false : r() < 0.45;
  if (t.profile === 'quarter' && !isTurn(t)) t.side = r() < 0.5 ? 'L' : 'R';
  return t;
}
