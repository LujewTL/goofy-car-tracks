// Obstacles players put on their section. Each one is stored in the frame of
// the tile it sits on ({tile, x, y, z, th}), so it moves with the section when
// the sections are joined. Local frame: +z = along the road, +x = left.
import * as THREE from 'three';
import { compose } from './tiles.js';

export const OBSTACLES = {
  barrier: { label: 'Barrier', tip: 'Solid wall across part of the road' },
  bumper:  { label: 'Bumper', tip: 'Bounces cars away' },
  spinner: { label: 'Spinner', tip: 'Rotating arm that swats cars' },
  slider:  { label: 'Moving wall', tip: 'Slides across the road' },
  boost:   { label: 'Boost pad', tip: 'Speeds cars up' },
  oil:     { label: 'Oil slick', tip: 'Cars lose grip and spin' },
  launch:  { label: 'Launch pad', tip: 'Throws cars into the air' },
};
export const OBSTACLES_PER_SECTION = 3;

// World pose of an obstacle, given the placed tile it belongs to.
export function obstaclePose(ob, tilePose) {
  return compose(tilePose, { x: ob.x, y: ob.y, z: ob.z, th: ob.th });
}

// World point -> local frame of a tile pose (inverse of compose).
export function toLocal(P, w) {
  const c = Math.cos(P.th), s = Math.sin(P.th);
  const dx = w.x - P.x, dz = w.z - P.z;
  return { x: dx * c - dz * s, y: w.y - P.y, z: dx * s + dz * c };
}

const SPIN_RATE = 1.8, SPIN_LEN = 5.5;
const SLIDE_RANGE = 4.2, SLIDE_PERIOD = 3.2;

function mat(color, extra = {}) { return new THREE.MeshStandardMaterial(Object.assign({ color, roughness: 0.5 }, extra)); }

export function obstacleMesh(type) {
  const g = new THREE.Group();
  const add = (geo, m, x, y, z) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = true; o.receiveShadow = true; g.add(o); return o; };
  if (type === 'barrier') {
    for (let i = 0; i < 5; i++) add(new THREE.BoxGeometry(0.9, 1.4, 1), mat(i % 2 ? 0xffffff : 0xe0242b), -1.8 + i * 0.9, 0.7, 0);
  } else if (type === 'bumper') {
    add(new THREE.CylinderGeometry(1.2, 1.3, 1.2, 24), mat(0xff4fa3, { emissive: 0x551133 }), 0, 0.6, 0);
    add(new THREE.CylinderGeometry(0.7, 0.7, 0.25, 24), mat(0xffffff), 0, 1.3, 0);
  } else if (type === 'spinner') {
    add(new THREE.CylinderGeometry(0.4, 0.5, 2.2, 16), mat(0x444a55), 0, 1.1, 0);
    const arm = new THREE.Group(); arm.position.y = 0.9; g.add(arm);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(SPIN_LEN * 2, 0.45, 0.45), mat(0xffb020));
    bar.castShadow = true; arm.add(bar);
    for (const sx of [-1, 1]) { const tip = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.7, 0.7), mat(0xe0242b)); tip.position.x = sx * SPIN_LEN; arm.add(tip); }
    g.userData.arm = arm;
  } else if (type === 'slider') {
    const wall = new THREE.Group(); g.add(wall);
    const w = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.6, 0.8), mat(0x7a5cff));
    w.position.y = 0.8; w.castShadow = true; wall.add(w);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(3.42, 0.3, 0.82), mat(0xffd23f)); stripe.position.y = 1.2; wall.add(stripe);
    for (const sx of [-1, 1]) add(new THREE.BoxGeometry(0.25, 0.1, 0.25), mat(0x333333), sx * SLIDE_RANGE, 0.05, 0);
    g.userData.wall = wall;
  } else if (type === 'boost') {
    add(new THREE.BoxGeometry(4, 0.08, 6), mat(0x0d2f45), 0, 0.04, 0);
    for (let i = 0; i < 3; i++) {
      const chev = new THREE.Mesh(new THREE.ConeGeometry(1.2, 1.2, 3), mat(0x36c5ff, { emissive: 0x36c5ff, emissiveIntensity: 0.9 }));
      chev.rotation.x = Math.PI / 2; chev.scale.y = 0.6; chev.scale.z = 0.08;
      chev.position.set(0, 0.1, -1.8 + i * 1.8); g.add(chev);
    }
  } else if (type === 'oil') {
    add(new THREE.CylinderGeometry(3, 3, 0.04, 32), mat(0x111114, { roughness: 0.05, metalness: 0.6 }), 0, 0.03, 0);
    add(new THREE.CylinderGeometry(1.3, 1.3, 0.05, 24), mat(0x2a2240, { roughness: 0.05, metalness: 0.8 }), 0.9, 0.04, 0.6);
  } else if (type === 'launch') {
    add(new THREE.BoxGeometry(4, 0.3, 4), mat(0x2fbf5a), 0, 0.15, 0);
    add(new THREE.BoxGeometry(3, 0.06, 0.4), mat(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.4 }), 0, 0.33, -0.8);
    add(new THREE.BoxGeometry(3, 0.06, 0.4), mat(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.4 }), 0, 0.33, 0.8);
  }
  return g;
}

// Animate the moving parts (editor and race use the same clock).
export function animateObstacle(mesh, type, time) {
  if (type === 'spinner') mesh.userData.arm.rotation.y = time * SPIN_RATE;
  if (type === 'slider') mesh.userData.wall.position.x = Math.sin(time * 2 * Math.PI / SLIDE_PERIOD) * SLIDE_RANGE;
}

const quatY = th => ({ x: 0, y: Math.sin(th / 2), z: 0, w: Math.cos(th / 2) });

// Race-time behaviour. `list` = [{type, pose}] in world space.
export class ObstacleSim {
  constructor(RAPIER, world, list, scene) {
    this.items = list.map(o => {
      const it = { ...o, cool: 0, mesh: obstacleMesh(o.type) };
      it.mesh.position.set(o.pose.x, o.pose.y, o.pose.z);
      it.mesh.rotation.y = o.pose.th;
      scene.add(it.mesh);
      const P = o.pose;
      const at = (lx, ly, lz) => compose(P, { x: lx, y: ly, z: lz });
      if (o.type === 'barrier') {
        const c = at(0, 0.7, 0);
        world.createCollider(RAPIER.ColliderDesc.cuboid(2.25, 0.7, 0.5).setTranslation(c.x, c.y, c.z).setRotation(quatY(P.th)));
      } else if (o.type === 'bumper') {
        const c = at(0, 0.6, 0);
        world.createCollider(RAPIER.ColliderDesc.cylinder(0.6, 1.2).setTranslation(c.x, c.y, c.z).setRestitution(0));
      } else if (o.type === 'spinner') {
        const c = at(0, 1.1, 0);
        world.createCollider(RAPIER.ColliderDesc.cylinder(1.1, 0.45).setTranslation(c.x, c.y, c.z));
      } else if (o.type === 'slider') {
        it.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(P.x, P.y + 0.8, P.z).setRotation(quatY(P.th)));
        world.createCollider(RAPIER.ColliderDesc.cuboid(1.7, 0.8, 0.4), it.body);
      }
      return it;
    });
    this.scene = scene;
  }

  dispose() { for (const it of this.items) this.scene.remove(it.mesh); }

  // Called every physics step with the race clock.
  step(time, dt, car) {
    const st = car.state();
    for (const it of this.items) {
      const P = it.pose;
      animateObstacle(it.mesh, it.type, time);
      it.cool = Math.max(0, it.cool - dt);
      if (it.type === 'slider') {
        const x = Math.sin(time * 2 * Math.PI / SLIDE_PERIOD) * SLIDE_RANGE;
        const w = compose(P, { x, y: 0.8, z: 0 });
        it.body.setNextKinematicTranslation({ x: w.x, y: w.y, z: w.z });
      }
      const l = toLocal(P, st.pos);
      if (l.y < -1.5 || l.y > 3) continue;
      const toWorld = (lx, lz) => compose({ x: 0, y: 0, z: 0, th: P.th }, { x: lx, y: 0, z: lz });
      switch (it.type) {
        case 'bumper': {
          const d = Math.hypot(l.x, l.z);
          if (d < 2.1 && it.cool <= 0) {
            const k = toWorld(l.x / d * 11, l.z / d * 11);
            car.kick({ x: k.x, y: 3, z: k.z }, 0.3); it.cool = 0.3;
            it.mesh.scale.setScalar(1.25); setTimeout(() => it.mesh.scale.setScalar(1), 120);
          }
          break;
        }
        case 'spinner': {
          const a = time * SPIN_RATE;
          const ax = Math.cos(a), az = -Math.sin(a);          // arm direction (local, matches rotation.y)
          const along = l.x * ax + l.z * az;
          const perp = -l.x * az + l.z * ax;
          if (Math.abs(along) < SPIN_LEN + 0.5 && Math.abs(perp) < 1.1 && l.y < 2.2 && it.cool <= 0) {
            const dir = Math.sign(along) || 1;
            const sp = SPIN_RATE * Math.abs(along) + 14;
            const k = toWorld(az * dir * sp, -ax * dir * sp);     // along the arm's motion
            car.kick({ x: k.x, y: 6, z: k.z }, 0.6); it.cool = 0.6;
          }
          break;
        }
        case 'slider': {
          const x = Math.sin(time * 2 * Math.PI / SLIDE_PERIOD) * SLIDE_RANGE;
          const vx = Math.cos(time * 2 * Math.PI / SLIDE_PERIOD) * SLIDE_RANGE * 2 * Math.PI / SLIDE_PERIOD;
          if (Math.abs(l.x - x) < 2.4 && Math.abs(l.z) < 1.3 && it.cool <= 0) {
            const k = toWorld(Math.sign(vx || 1) * 14, 0);
            car.kick({ x: k.x, y: 2, z: k.z }, 0.35); it.cool = 0.4;
          }
          break;
        }
        case 'boost':
          if (Math.abs(l.x) < 2.2 && Math.abs(l.z) < 3.2 && l.y < 1.6) car.padBoost = 0.9;
          break;
        case 'oil':
          if (Math.hypot(l.x, l.z) < 3 && l.y < 1.6 && car.grounded) {
            if (car.stun < 0.2) car.spin = (Math.random() < 0.5 ? -1 : 1) * 1.7;
            car.stun = Math.max(car.stun, 0.6);
          }
          break;
        case 'launch':
          if (Math.abs(l.x) < 2.2 && Math.abs(l.z) < 2.2 && l.y < 1.8 && it.cool <= 0 && car.grounded) {
            const f = car.fwd();
            car.kick({ x: f.x * 6, y: 17, z: f.z * 6 }, 0); it.cool = 1;
          }
          break;
      }
    }
  }
}

// For the self test: a few random obstacles per section, on the centre line.
export function randomObstacles(sections, r) {
  const types = Object.keys(OBSTACLES);
  return sections.map(tiles => {
    const out = [];
    for (let i = 0; i < Math.min(OBSTACLES_PER_SECTION, tiles.length); i++) {
      const tile = Math.floor(r() * tiles.length);
      const t = tiles[tile];
      if (t.profile === 'ramp' || t.profile === 'bridge' || t.shape !== 'straight') continue;
      out.push({ type: types[Math.floor(r() * types.length)], tile, x: (r() - 0.5) * 6, y: 0, z: 6 + r() * 8, th: 0 });
    }
    return out;
  });
}
