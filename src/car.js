// Arcade car that can never flip.
// The physics body never rotates; we keep our own orientation `q`. On the
// ground `q` follows the surface (so the car drives up quarter/half pipe walls
// and launches off the lip); in the air it settles back upright and turns to
// face where it is flying. 4 raycast wheels hold it off the surface.
import * as THREE from 'three';

export const CAR = {
  mass: 1000, gravity: 24,
  ball: 0.24,                                   // collision shape (slides along walls)
  wheels: [[0.4, 0, 0.6, true], [-0.4, 0, 0.6, true], [0.4, 0, -0.59, false], [-0.4, 0, -0.59, false]],
  rest: 0.27, radius: 0.18, spring: 60000, damper: 3800,
  accel: 30, top: 58, padTop: 76, reverse: 14, reverseTop: 15, brake: 42, coast: 3, drag: 0.001,
  turn: 2.4,            // max turn rate (rad/s)
  turnHigh: 0.5,        // share of the turn rate left at top speed
  steerRate: 7,
  grip: 16, stunGrip: 5,
  hbGrip: 1.6,          // handbrake: sideways grip while held (slides)
  hbTurn: 1.6,          // handbrake: turns this much harder
  hbBrake: 5,           // handbrake: speed it scrubs off (m/s per s)
  gripReturn: 5,        // how fast grip comes back after the handbrake (per s)
  airTurn: 0.25,        // left/right steering in the air (rad/s)
  stick: 0.006,         // downforce, keeps the car on pipe walls at speed
  wallSpeed: 12,        // slower than this on a steep wall = fall off it
  align: 45,            // how fast the car follows the surface
  airAlign: 3.2,        // how fast it rights itself in the air
  hug: 70,              // extra pull-down when the car pops off a crest
  lipLaunch: 20,        // max upward speed off a pipe lip (~8 units of air)
};

const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);

export class Car {
  constructor(RAPIER, world, pose, color = 0xffd23f) {
    this.R = RAPIER; this.world = world;
    this.q = new THREE.Quaternion().setFromAxisAngle(Y, pose.th);
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(pose.x, pose.y + 1, pose.z)
      .lockRotations().setCcdEnabled(true).setCanSleep(false));
    this.collider = world.createCollider(RAPIER.ColliderDesc.ball(CAR.ball).setTranslation(0, 0.12, 0)
      .setMass(CAR.mass).setFriction(0).setRestitution(0.1), body);
    this.body = body;
    this.steer = 0; this.grip = CAR.grip;
    this.grounded = 0; this.lastGi = 0; this.speed = 0;
    this.stun = 0; this.spin = 0; this.padBoost = 0;
    this.wheelOffset = [CAR.rest, CAR.rest, CAR.rest, CAR.rest];
    this.mesh = carMesh(color);
  }

  get up() { return Y.clone().applyQuaternion(this.q); }
  get fwd3() { return Z.clone().applyQuaternion(this.q); }
  fwd() { const f = this.fwd3; f.y = 0; return f.lengthSq() > 1e-4 ? f.normalize() : new THREE.Vector3(0, 0, 1); }

  respawn(pose) {
    this.q.setFromAxisAngle(Y, pose.th);
    this.steer = 0; this.stun = 0; this.spin = 0; this.padBoost = 0; this.lastN = null; this.launched = false;
    this.body.setTranslation({ x: pose.x, y: pose.y + 1, z: pose.z }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
  }

  // Obstacles call this: add a velocity and wobble the tyres for a moment.
  kick(dv, stun = 0.4) {
    const v = this.body.linvel();
    this.body.setLinvel({ x: v.x + dv.x, y: v.y + dv.y, z: v.z + dv.z }, true);
    this.stun = Math.max(this.stun, stun);
    if (dv.y > 1) this.launched = true;
  }

  // input: {throttle, brake, steer(+1 left, -1 right), handbrake}
  step(dt, input, trackOf) {
    const b = this.body, R = this.R;
    const t = b.translation();
    const pos = new THREE.Vector3(t.x, t.y, t.z);
    const lv = b.linvel();
    const v = new THREE.Vector3(lv.x, lv.y, lv.z);
    let up = this.up, fwd = this.fwd3;
    const left = X.clone().applyQuaternion(this.q);

    // Wheels: rays along the car's own "down", springs push along its "up".
    let grounded = 0, lift = 0;
    const nSum = new THREE.Vector3();
    const len = CAR.rest + CAR.radius;
    const down = up.clone().negate();
    CAR.wheels.forEach(([wx, wy, wz], i) => {
      const mount = pos.clone().addScaledVector(left, wx).addScaledVector(fwd, wz).addScaledVector(up, wy);
      const hit = this.world.castRayAndGetNormal(new R.Ray(mount, down), len, true, undefined, undefined, this.collider);
      if (!hit) { this.wheelOffset[i] = CAR.rest; return; }
      const toi = hit.timeOfImpact ?? hit.toi;
      this.wheelOffset[i] = Math.max(0, toi - CAR.radius);
      const gi = trackOf(hit.collider.handle);
      if (gi !== undefined) this.lastGi = gi;
      grounded++;
      nSum.add(new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z));
      lift += THREE.MathUtils.clamp(CAR.spring * (len - toi) - CAR.damper * v.dot(up), 0, CAR.spring * CAR.rest);
    });

    let n = grounded ? nSum.normalize() : null;

    // Glue: just left the surface? If it is still right below us, stay on it
    // (so the car follows curves instead of flying off them).
    this.groundT = grounded ? 0 : (this.groundT ?? 1) + dt;
    if (!grounded && this.groundT < 0.25) {
      const hit = this.world.castRayAndGetNormal(new R.Ray(pos, down), len + 1.1, true, undefined, undefined, this.collider);
      if (hit) { n = new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z); grounded = 1; this.groundT = 0; }
    }
    // Look ahead along the direction of travel: a curve rising in front of us
    // (pipe wall) tips the car onto it before the body hits it.
    const sp = v.length();
    let snap = false, look = null;
    if (n && sp > 3) {
      const dir = v.clone().divideScalar(sp);
      const reach = Math.max(1.4, sp * dt * 6);
      const from = pos.clone().addScaledVector(down, 0.15);
      const hit = this.world.castRayAndGetNormal(new R.Ray(from, dir), reach, true, undefined, undefined, this.collider);
      if (hit) {
        const hn = new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z);
        const ang = hn.angleTo(n);
        if (ang > 0.03 && ang < 1.25 && hn.dot(dir) < 0) { look = n.clone().lerp(hn, 0.5).normalize(); snap = true; }
      }
    }
    const planeSpeed = n ? v.clone().addScaledVector(n, -v.dot(n)).length() : 0;
    // Too slow on a steep wall: let go and fall back in.
    if (n && n.y < 0.45 && planeSpeed < CAR.wallSpeed) {
      b.applyImpulse(n.clone().multiplyScalar(CAR.mass * 6 * dt), true);
      grounded = 0; n = null;
    }
    this.grounded = grounded;
    // Springs: add their push to the velocity we set below (an impulse would be overwritten).
    if (grounded) { v.addScaledVector(up, lift * dt / CAR.mass); b.setLinvel(v, true); }

    this.steer += THREE.MathUtils.clamp(input.steer - this.steer, -CAR.steerRate * dt, CAR.steerRate * dt);
    const padding = this.padBoost > 0;
    const top = padding ? CAR.padTop : CAR.top;
    const stunned = this.stun > 0;

    if (grounded) {
      // Follow the surface.
      const target = up.clone().lerp(snap ? look : n, 1 - Math.exp(-CAR.align * dt)).normalize();
      this.q.premultiply(new THREE.Quaternion().setFromUnitVectors(up, target));
      up = this.up; fwd = this.fwd3;
      const f = fwd.clone().addScaledVector(n, -fwd.dot(n)).normalize();
      const s = new THREE.Vector3().crossVectors(n, f).normalize();
      // Driving into a curve that rises: turn that speed along the surface
      // (like a skateboard in a bowl) instead of bouncing off it.
      let vN = v.dot(n);
      if (vN < 0) {
        const tang = v.clone().addScaledVector(n, -vN);
        const tl = tang.length();
        if (tl > 0.5) v.copy(tang.multiplyScalar(Math.min(sp, tl + Math.abs(vN) * 0.85) / tl));
        vN = 0;
      }
      let vF = v.dot(f), vS = v.dot(s);

      let a;
      if (input.throttle > 0) a = vF < -0.5 ? CAR.brake : CAR.accel * Math.max(0, 1 - vF / top);
      else if (input.brake > 0) a = vF > 0.5 ? -CAR.brake : -CAR.reverse * Math.max(0, 1 + vF / CAR.reverseTop);
      else a = -THREE.MathUtils.clamp(vF * 4, -CAR.coast, CAR.coast);
      if (padding && vF < top) a += 45;
      if (input.handbrake) vF -= Math.sign(vF) * Math.min(Math.abs(vF), CAR.hbBrake * dt);
      vF += a * dt;
      // Grip drops at once on the handbrake and comes back smoothly after it.
      const want = stunned ? CAR.stunGrip : input.handbrake ? CAR.hbGrip : CAR.grip;
      this.grip = want < this.grip ? want : this.grip + (want - this.grip) * (1 - Math.exp(-CAR.gripReturn * dt));
      vS *= Math.exp(-this.grip * dt);

      const speedK = Math.min(1, Math.abs(vF) / 6);
      const highK = 1 - (1 - CAR.turnHigh) * Math.min(1, Math.abs(vF) / CAR.top);
      let yawRate = this.steer * CAR.turn * speedK * highK * Math.sign(vF || 1) * (input.handbrake ? CAR.hbTurn : 1);
      if (stunned) yawRate *= 0.4;
      yawRate += this.spin;
      this.q.premultiply(new THREE.Quaternion().setFromAxisAngle(n, yawRate * dt));

      const out = f.multiplyScalar(vF).addScaledVector(s, vS).addScaledVector(n, vN);
      out.addScaledVector(n, -CAR.stick * out.lengthSq() * dt);
      b.setLinvel(out, true);
      this.speed = vF;
      this.lastN = n.clone();
      if (vN < 2) this.launched = false;          // still being thrown up: keep the launch
    } else {
      // Leaving a steep wall (pipe lip): go straight up, not out, so the car
      // drops back into the pipe like a skateboard on a vert ramp.
      if (this.lastN && this.lastN.y < 0.6) {
        const inward = new THREE.Vector3(this.lastN.x, 0, this.lastN.z).normalize();
        const vn = v.dot(inward);
        if (vn < 1) v.addScaledVector(inward, 1 - vn);
        v.y = Math.min(v.y, CAR.lipLaunch);
        this.launched = true;
        b.setLinvel(v, true);
        // and clear the lip's edge so the body does not snag on it
        b.setTranslation(pos.clone().addScaledVector(inward, 0.6), true);
      }
      this.lastN = null;
      // Popped off a crest (not a real launch)? Pull back onto the road fast.
      if (!this.launched && this.groundT < 0.8 && v.y > -25) {
        const below = this.world.castRay(new R.Ray(pos, { x: 0, y: -1, z: 0 }), 5, true, undefined, undefined, this.collider);
        if (below) { v.y -= CAR.hug * dt; b.setLinvel(v, true); }
      }
      // A little left/right steering in the air: turns the flight path and the car.
      if (input.steer) {
        const a = input.steer * CAR.airTurn * dt, ca = Math.cos(a), sa = Math.sin(a);
        const x = v.x * ca + v.z * sa, z = -v.x * sa + v.z * ca;
        v.x = x; v.z = z; b.setLinvel(v, true);
        this.q.premultiply(new THREE.Quaternion().setFromAxisAngle(Y, a));
        fwd = this.fwd3;
      }
      // In the air: settle upright, nose follows the flight path.
      const vh = new THREE.Vector3(v.x, 0, v.z);
      let h;
      if (vh.length() > 4) h = vh;
      else { const fh = new THREE.Vector3(fwd.x, 0, fwd.z); h = fh.length() > 0.3 ? fh : new THREE.Vector3(up.x, 0, up.z); }
      if (h.lengthSq() < 1e-4) h.set(0, 0, 1);
      const yaw = Math.atan2(h.x, h.z);
      const pitch = THREE.MathUtils.clamp(Math.atan2(v.y, Math.max(vh.length(), 1)), -0.5, 0.5);
      const want = new THREE.Quaternion().setFromAxisAngle(Y, yaw).multiply(new THREE.Quaternion().setFromAxisAngle(X, -pitch));
      this.q.slerp(want, 1 - Math.exp(-CAR.airAlign * dt));
      this.speed = v.dot(this.fwd());
    }
    this.q.normalize();
    b.applyImpulse(v.clone().multiplyScalar(-CAR.drag * v.length() * CAR.mass * dt), true);

    this.stun = Math.max(0, this.stun - dt);
    this.padBoost = Math.max(0, this.padBoost - dt);
    if (this.stun <= 0) this.spin = 0;
  }

  syncMesh() {
    const t = this.body.translation();
    this.mesh.position.set(t.x, t.y, t.z);
    this.mesh.quaternion.copy(this.q);
    this.mesh.userData.wheels.forEach((w, i) => {
      const [wx, wy, wz, front] = CAR.wheels[i];
      w.position.set(wx, wy - this.wheelOffset[i], wz);
      w.rotation.y = front ? this.steer * 0.45 : 0;
      w.children[0].rotation.x += this.speed * 0.016 / CAR.radius;
    });
  }

  state() {
    const t = this.body.translation();
    return { pos: new THREE.Vector3(t.x, t.y, t.z), fwd: this.fwd(), up: this.up };
  }
}

function carMesh(color) {
  const g = new THREE.Group();
  const shell = new THREE.Group(); shell.scale.setScalar(0.6); g.add(shell);
  const paint = new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.3 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x15171b, roughness: 0.6 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x223344, roughness: 0.15, metalness: 0.5 });
  const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; shell.add(m); return m; };
  add(new THREE.BoxGeometry(1.45, 0.42, 3.0), paint, 0, 0.05, 0);
  add(new THREE.BoxGeometry(1.2, 0.38, 1.4), glass, 0, 0.44, -0.2);
  add(new THREE.BoxGeometry(1.5, 0.09, 0.38), dark, 0, 0.42, -1.38);       // spoiler
  add(new THREE.BoxGeometry(0.09, 0.22, 0.09), dark, 0.45, 0.29, -1.35);
  add(new THREE.BoxGeometry(0.09, 0.22, 0.09), dark, -0.45, 0.29, -1.35);
  const lamp = new THREE.MeshStandardMaterial({ color: 0xffffee, emissive: 0xffffcc, emissiveIntensity: 1 });
  add(new THREE.BoxGeometry(0.3, 0.11, 0.04), lamp, 0.45, 0.08, 1.51);
  add(new THREE.BoxGeometry(0.3, 0.11, 0.04), lamp, -0.45, 0.08, 1.51);
  const wheels = [];
  const tyreGeo = new THREE.CylinderGeometry(CAR.radius, CAR.radius, 0.16, 18);
  tyreGeo.rotateZ(Math.PI / 2);
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xcfd3d8, metalness: 0.6, roughness: 0.3 });
  for (const [wx, wy, wz] of CAR.wheels) {
    const holder = new THREE.Group();
    const spin = new THREE.Group();
    const tyre = new THREE.Mesh(tyreGeo, dark); tyre.castShadow = true;
    const rim = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.2, 0.05), rimMat);
    spin.add(tyre, rim);
    holder.add(spin);
    holder.position.set(wx, wy - CAR.rest, wz);
    g.add(holder); wheels.push(holder);
  }
  g.userData.wheels = wheels;
  return g;
}
