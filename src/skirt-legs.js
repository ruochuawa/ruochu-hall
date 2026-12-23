import * as THREE from 'three';

// Keeps the front of a skirt on top of the thighs.
// The spring bones only test the end point of each bone against the legs and push it away from the leg's axis,
// so a thigh that swings forward passes between two strands, or pushes the cloth out on the wrong side (behind the leg).
// After the spring simulation every front bone is checked again: whatever is inside or behind a leg is moved
// outwards (away from the body and a little up) until it lies on the leg. Leg thickness is measured from the mesh.
//
// A skirt with only a few strands (VRoid models have two in front) needs more: the cloth in the middle of a wide gap
// follows both strands, so one strand on top of the thigh is not enough. There the real skirt vertices are tested
// ("guards") and both strands are moved, each by its share of the vertex weight. The cloth is draped over the leg like
// a tent: right on top of it, falling off steeply on both sides and past the knee, so nothing snaps when a leg passes by.
//
// Must be created while the model is still in rest pose.

const BINS = 12; // slices along each leg bone
const MARGIN = 0.012; // the cloth stays this far above the skin, metres
const UP = 0.7; // how much of the push goes upwards; a thigh raised to horizontal needs it
const REACH = 0.32; // legs further out than this are not in the way
const PASSES = 3;
const GAP = 0.12; // strands further apart than this need the guards
const GUARD_TURN = Math.PI / 18; // one guard per 10 degrees around the body...
const GUARD_DROP = 0.035; // ...and per 3.5 cm of height, the vertex closest to the body
const SLOPE = 2.2; // how steeply the tent falls off beside the leg
const SLOPE_END = 1.6; // and past the ends of the bone
const NEAR = 0.04; // guards this close to the hinge can hardly be lifted by turning the strand; they fade in over the same distance
const MAX_TURN = 0.05; // radians per pass; more makes the cloth jump when a thigh comes up fast
const GUARD_PASSES = 4;
const SETTLE = 9; // cloth that was lifted sinks back at this rate (1/s) instead of snapping back
const SETTLE_BACK = 3; // the back only has to clear the heels and stays out between two steps instead of flapping

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _m = new THREE.Vector3();
const _p = new THREE.Vector3();
const _o = new THREE.Vector3();
const _tail = new THREE.Vector3();
const _goal = new THREE.Vector3();
const _push = new THREE.Vector3();
const _side = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _parentQ = new THREE.Quaternion();
const _worldQ = new THREE.Quaternion();
const _mat = new THREE.Matrix4();
const _at = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _out = new THREE.Vector3();

export function createSkirtLegs(vrm, pattern, { back = false } = {}) {
  const manager = vrm?.springBoneManager;
  const human = vrm?.humanoid;
  if (!manager || !human) return null;

  const strands = new Map();
  for (const joint of manager.joints) {
    const m = joint.bone.name.match(pattern); // 1: row from the waist down, 2: strand around the body
    if (!m || !joint.child) continue;
    const { row = m[1], strand = m[2] } = m.groups ?? {};
    if (!strands.has(strand)) strands.set(strand, []);
    strands.get(strand).push({ row: Number(row), bone: joint.bone, child: joint.child });
  }
  const legs = [];
  for (const side of ['left', 'right']) {
    for (const [from, to] of [['UpperLeg', 'LowerLeg'], ['LowerLeg', 'Foot']]) {
      const a = human.getRawBoneNode(side + from);
      const b = human.getRawBoneNode(side + to);
      if (!a || !b) return null;
      legs.push({ bone: a, end: b, thigh: to === 'Foot' ? legs[legs.length - 1] : null, radii: new Float32Array(BINS), from: new THREE.Vector3(), axis: new THREE.Vector3(), len: 0 });
    }
  }
  if (!strands.size) return null;

  vrm.scene.updateWorldMatrix(true, true);
  measureLegs(vrm, legs);
  // VRM 0 files face the other way inside the file
  const front = new THREE.Vector3(0, 0, vrm.meta?.metaVersion === '0' ? -1 : 1).applyQuaternion(vrm.scene.getWorldQuaternion(new THREE.Quaternion()));
  const up = new THREE.Vector3(0, 1, 0);

  const chains = [];
  for (const joints of strands.values()) {
    joints.sort((x, y) => x.row - y.row);
    const pelvis = joints[0].bone.parent;
    const centre = pelvis.getWorldPosition(new THREE.Vector3());
    const toPelvis = pelvis.getWorldQuaternion(new THREE.Quaternion()).invert();
    const out = joints[joints.length - 1].child.getWorldPosition(new THREE.Vector3()).sub(centre).setY(0).normalize();
    const facing = out.dot(front);
    if (facing < 0.3 && !(back && facing < -0.3)) continue; // the sides and a long back are fine with the spring colliders
    chains.push({
      joints,
      pelvis,
      front: facing > 0,
      push: out.clone().addScaledVector(up, UP).normalize().applyQuaternion(toPelvis),
      // Guards: legs swing straight ahead and back, so that is how the cloth is lifted, not along the strand's own slant
      lift: front.clone().multiplyScalar(Math.sign(facing) * 0.5).add(up).applyQuaternion(toPelvis),
      swing: new THREE.Vector3().crossVectors(front, up).multiplyScalar(Math.sign(facing)).normalize().applyQuaternion(toPelvis),
      side: new THREE.Vector3().crossVectors(up, out).normalize().applyQuaternion(toPelvis),
    });
  }

  // Half the distance to the neighbouring strand, so the cloth between two strands is covered as well
  for (const chain of chains) {
    for (const j of chain.joints) {
      const here = j.child.getWorldPosition(new THREE.Vector3());
      let near = GAP;
      let gap = Infinity;
      for (const other of chains) {
        const twin = other !== chain && other.joints.find((x) => x.row === j.row);
        if (twin) gap = Math.min(gap, here.distanceTo(twin.child.getWorldPosition(_v)));
      }
      near = Math.min(near, gap);
      if (gap > GAP && gap < Infinity) chain.wide = true;
      j.half = near * 0.5;
      j.margin = MARGIN;
    }
  }
  // Cloth that is modelled closer to the leg than the margin keeps its own distance, otherwise it would be pushed while standing
  readLegs();
  for (const chain of chains) {
    chain.push.applyQuaternion(chain.pelvis.getWorldQuaternion(_q));
    chain.side.applyQuaternion(_q);
    for (const j of chain.joints) {
      j.child.getWorldPosition(_tail);
      while (j.margin > -0.06 && exitDistance(_tail, chain.push, chain.side, j) > 0) j.margin -= 0.002;
    }
    _q.invert();
    chain.push.applyQuaternion(_q);
    chain.side.applyQuaternion(_q);
  }
  const wide = chains.filter((c) => c.wide);
  const guards = wide.length ? collectGuards(vrm, wide) : [];
  for (const g of guards) {
    guardPoint(g);
    while (g.margin > -0.06 && drape(_at, g.margin, g.front) > 0) g.margin -= 0.002;
  }
  const lastRow = Math.max(0, ...wide.map((c) => c.joints.length));

  // Where a guard vertex is right now (plain skinning) and which way it gets pushed
  function guardPoint(g) {
    _at.set(0, 0, 0);
    for (const b of g.bones) _at.addScaledVector(_v.copy(b.local).applyMatrix4(b.bone.matrixWorld), b.weight);
    _dir.set(0, 0, 0);
    for (const h of g.hold) _dir.addScaledVector(h.chain.liftNow, h.share);
  }

  // How far the cloth at `p` is below the tent over the legs. Leaves the way out in _out: across the leg, never along it.
  // For a hanging leg that is straight away from the body, for a raised one it is up.
  function drape(p, margin, front) {
    let far = 0;
    for (const leg of legs) {
      // A bent knee folds the lower leg away underneath the thigh; "on top of it" would be inside the bend
      const straight = front && leg.thigh ? Math.min(1, (leg.axis.dot(leg.thigh.axis) - 0.4) / 0.4) : 1;
      if (straight <= 0) continue;
      _v.subVectors(p, leg.from);
      const along = _v.dot(leg.axis);
      const past = Math.max(0, -along, along - leg.len);
      if (past > 0.1) continue;
      _m.copy(_dir).addScaledVector(leg.axis, -_dir.dot(leg.axis));
      const m = _m.length();
      if (m < 0.05) continue;
      _m.divideScalar(m);
      _v.addScaledVector(leg.axis, -along);
      const height = _v.dot(_m);
      const beside = Math.sqrt(Math.max(0, _v.lengthSq() - height * height));
      const t = Math.max(0, Math.min(BINS - 1, (along / leg.len) * BINS - 0.5));
      const k = Math.min(BINS - 2, Math.floor(t));
      const radius = leg.radii[k] * (1 - t + k) + leg.radii[k + 1] * (t - k) + margin;
      if (radius <= 0) continue;
      const turn = (radius * SLOPE) / Math.hypot(1, SLOPE); // where the round top goes over into the straight side
      const top = beside < turn ? Math.sqrt(radius * radius - beside * beside) : turn / SLOPE - (beside - turn) * SLOPE;
      const s = straight * Math.min(1, m / 0.3) * (top - height - past * SLOPE_END);
      if (s > far) {
        far = s;
        _out.copy(_m);
      }
    }
    return Math.min(far, REACH);
  }

  function readLegs() {
    for (const leg of legs) {
      leg.from.setFromMatrixPosition(leg.bone.matrixWorld);
      leg.axis.setFromMatrixPosition(leg.end.matrixWorld).sub(leg.from);
      leg.len = leg.axis.length();
      leg.axis.divideScalar(leg.len);
    }
  }

  // How far a point has to travel along `dir` to come out on the far side of every leg it meets
  function exitOne(p, dir, margin) {
    let far = 0;
    for (const leg of legs) {
      _v.subVectors(p, leg.from);
      const along = _v.dot(leg.axis);
      const slope = dir.dot(leg.axis);
      _w.copy(_v).addScaledVector(leg.axis, -along);
      _m.copy(dir).addScaledVector(leg.axis, -slope);
      const mm = _m.lengthSq();
      if (mm < 1e-4) continue;
      const wm = _w.dot(_m);
      const ww = _w.lengthSq();
      let s = 0;
      let radius = 0;
      for (let i = 0; i < 3; i++) {
        const t = ((along + s * slope) / leg.len) * BINS - 0.5;
        if (t < -0.5) { s = 0; break; }
        if (t > BINS - 0.5) { // leaves past the knee; only counts if the point started beside this bone
          s = along < leg.len && along > 0 && ww < radius * radius ? (leg.len - along) / slope : 0;
          break;
        }
        const k = Math.max(0, Math.min(BINS - 2, Math.floor(t)));
        const f = Math.max(0, Math.min(1, t - k));
        radius = leg.radii[k] * (1 - f) + leg.radii[k + 1] * f + margin;
        const disc = wm * wm - mm * (ww - radius * radius);
        if (radius <= 0 || disc <= 0) { s = 0; break; }
        s = (-wm + Math.sqrt(disc)) / mm;
        if (s <= 0) { s = 0; break; }
      }
      if (s > far && s < REACH) far = s;
    }
    return far;
  }
  function exitDistance(p, dir, side, j) {
    let far = exitOne(p, dir, j.margin);
    for (const k of [-0.5, 0.5, -1, 1]) far = Math.max(far, exitOne(_p.copy(p).addScaledVector(side, j.half * k), dir, j.margin));
    return far;
  }

  // Turn a bone so that its end points at `goal`; `tail` is where the end is now
  function aim(bone, origin, tail, goal) {
    turnBone(bone, _q.setFromUnitVectors(tail.sub(origin).normalize(), goal.sub(origin).normalize()));
  }
  function turnBone(bone, turn) {
    bone.parent.matrixWorld.decompose(_v, _parentQ, _w);
    bone.matrixWorld.decompose(_v, _worldQ, _w);
    bone.quaternion.copy(_parentQ.invert().multiply(turn).multiply(_worldQ)).normalize();
    placeBone(bone);
  }
  function placeBone(bone) {
    bone.updateMatrix();
    bone.matrixWorld.multiplyMatrices(bone.parent.matrixWorld, bone.matrix);
  }

  function pushGuards() {
    for (const chain of wide) {
      chain.liftNow.copy(chain.lift).applyQuaternion(chain.pelvis.getWorldQuaternion(_q));
      chain.hinge.copy(chain.swing).applyQuaternion(_q);
    }
    for (let i = 0; i < GUARD_PASSES; i++) {
      let moved = false;
      for (let row = 0; row < lastRow; row++) {
        for (const chain of wide) {
          chain.turn = 0;
          if (!chain.joints[row]) continue;
          chain.origin.setFromMatrixPosition(chain.joints[row].bone.matrixWorld);
        }
        for (const g of guards) {
          if (g.row !== row) continue;
          guardPoint(g);
          const s = drape(_at, g.margin, g.front);
          if (s < 5e-4) continue;
          // Turning the strands by `turn` lifts this vertex by about lift * turn + hang * turn^2 / 2
          let lift = 0;
          let hang = 0;
          let reach = 0;
          for (const h of g.hold) {
            _v.subVectors(_at, h.chain.origin);
            const part = h.share / g.most;
            hang -= h.share * part * part * _v.dot(_out);
            reach = Math.max(reach, _v.length());
            lift += h.share * part * _v.cross(_out).dot(h.chain.hinge);
          }
          const root = lift * lift + 2 * hang * s;
          let turn = Math.abs(hang) < 1e-3 ? s / Math.max(lift, 1e-3) : (Math.sqrt(Math.max(0, root)) - lift) / hang;
          turn = Math.min(turn, MAX_TURN) * Math.min(1, reach / NEAR - 1);
          if (!(turn > 0)) continue;
          for (const h of g.hold) h.chain.turn = Math.max(h.chain.turn, (turn * h.share) / g.most);
        }
        for (const chain of wide) {
          if (!chain.turn) continue;
          moved = true;
          turnBone(chain.joints[row].bone, _q.setFromAxisAngle(chain.hinge, chain.turn));
          for (let k = row; k < chain.joints.length; k++) {
            if (k > row) placeBone(chain.joints[k].bone);
            placeBone(chain.joints[k].child);
          }
        }
      }
      if (!moved) break;
    }
  }

  return {
    chains,
    legs,
    guards,
    update(delta) {
      // Without time passing the springs leave the bones as they are, i.e. already lifted; lifting again would add up
      if (!(delta > 0)) return;
      for (const leg of legs) leg.end.updateWorldMatrix(true, false);
      readLegs();
      for (const chain of chains) {
        chain.pelvis.updateWorldMatrix(true, false);
        if (chain.wide) {
          const keep = Math.exp(-delta * (chain.front ? SETTLE : SETTLE_BACK));
          for (const j of chain.joints) {
            j.free.copy(j.bone.quaternion);
            j.bone.quaternion.premultiply(j.lifted.slerp(_q.identity(), 1 - keep));
            placeBone(j.bone);
          }
          placeBone(chain.joints[chain.joints.length - 1].child);
          continue;
        }
        chain.pelvis.getWorldQuaternion(_q);
        _push.copy(chain.push).applyQuaternion(_q);
        _side.copy(chain.side).applyQuaternion(_q);
        for (const j of chain.joints) {
          const { bone, child } = j;
          bone.updateMatrix();
          bone.matrixWorld.multiplyMatrices(bone.parent.matrixWorld, bone.matrix);
          _o.setFromMatrixPosition(bone.matrixWorld);
          _tail.copy(child.position).applyMatrix4(bone.matrixWorld);
          const len = _tail.distanceTo(_o);
          if (len < 1e-5) continue;
          _goal.copy(_tail);
          let moved = false;
          for (let i = 0; i < PASSES; i++) {
            const s = exitDistance(_goal, _push, _side, j);
            if (s < 1e-4) break;
            moved = true;
            _goal.addScaledVector(_push, s).sub(_o).setLength(len).add(_o);
          }
          if (!moved) continue;
          aim(bone, _o, _tail, _goal);
        }
      }
      if (!guards.length) return;
      pushGuards();
      for (const chain of wide) for (const j of chain.joints) {
        j.lifted.copy(j.free).invert().premultiply(j.bone.quaternion).normalize();
        // This is carried over to the next frame, so a broken number must never get in
        if (!Number.isFinite(j.lifted.x + j.lifted.y + j.lifted.z + j.lifted.w)) {
          j.lifted.identity();
          j.bone.quaternion.copy(j.bone.userData.restTurn);
        }
      }
    },
  };
}

// Skirt vertices that stand for the cloth around the wide gaps. Called in rest pose.
function collectGuards(vrm, chains) {
  const owner = new Map();
  for (const chain of chains) {
    chain.liftNow = chain.lift.clone().applyQuaternion(chain.pelvis.getWorldQuaternion(_q));
    for (const v of ['origin', 'hinge']) chain[v] = new THREE.Vector3();
    chain.joints.forEach((j, row) => {
      owner.set(j.bone, { chain, row });
      j.bone.userData.restTurn = j.bone.quaternion.clone();
      j.free = new THREE.Quaternion(); // where the springs alone put it
      j.lifted = new THREE.Quaternion(); // what the legs added to that
    });
  }
  const centre = chains[0].pelvis.getWorldPosition(new THREE.Vector3());
  const cells = new Map();
  const p = new THREE.Vector3();
  vrm.scene.traverse((o) => {
    if (!o.isSkinnedMesh || o.material?.isOutline) return;
    const { bones, boneInverses } = o.skeleton;
    if (!bones.some((b) => owner.has(b))) return;
    const { position, skinIndex, skinWeight } = o.geometry.attributes;
    for (const i of new Set(o.geometry.index?.array ?? [])) {
      const parts = [];
      let onSkirt = 0;
      for (let k = 0; k < 4; k++) {
        const weight = skinWeight.getComponent(i, k);
        if (weight < 0.01) continue;
        const bi = skinIndex.getComponent(i, k);
        if (owner.has(bones[bi])) onSkirt += weight;
        parts.push({ bone: bones[bi], weight, bi });
      }
      if (onSkirt < 0.6) continue;
      p.set(0, 0, 0);
      for (const b of parts) {
        b.local = new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(o.bindMatrix).applyMatrix4(boneInverses[b.bi]);
        p.addScaledVector(_v.copy(b.local).applyMatrix4(b.bone.matrixWorld), b.weight);
      }
      const dx = p.x - centre.x;
      const dz = p.z - centre.z;
      const key = `${Math.round(Math.atan2(dx, dz) / GUARD_TURN)},${Math.round(p.y / GUARD_DROP)}`;
      const radius = Math.hypot(dx, dz);
      if (!cells.has(key) || radius < cells.get(key).radius) cells.set(key, { radius, bones: parts });
    }
  });

  const guards = [];
  for (const { bones } of cells.values()) {
    // The bone row that moves this vertex best: the lowest one it is attached to, unless it sits right at the top of that bone
    const lowest = Math.max(...bones.map((b) => owner.get(b.bone)?.row ?? 0));
    let hold = null;
    let row = lowest;
    for (; row >= 0 && !hold; row--) hold = holdAt(bones, row);
    if (hold) guards.push({ bones, row: row + 1, hold, most: Math.max(...hold.map((h) => h.share)), front: hold[0].chain.front, margin: MARGIN });
  }
  return guards;

  // How much the vertex follows when a strand is turned at `row`: weight times the position along the bone (0 top, 1 end)
  function holdAt(bones, row) {
    const byChain = new Map();
    for (const b of bones) {
      const own = owner.get(b.bone);
      if (!own || own.row < row) continue;
      byChain.set(own.chain, (byChain.get(own.chain) ?? 0) + b.weight);
    }
    p.set(0, 0, 0);
    for (const b of bones) p.addScaledVector(_v.copy(b.local).applyMatrix4(b.bone.matrixWorld), b.weight);
    const hold = [];
    let along = 0;
    for (const [chain, weight] of byChain) {
      const { bone, child } = chain.joints[row];
      _o.setFromMatrixPosition(bone.matrixWorld);
      child.getWorldPosition(_tail).sub(_o);
      along += (weight * _v.subVectors(p, _o).dot(_tail)) / _tail.lengthSq();
      hold.push({ chain, share: weight });
    }
    if (along < 0.3) return null;
    return hold;
  }
}

// Thickness of each leg slice: nearly the widest skin point, ignoring the few that stick out (straps, bows)
function measureLegs(vrm, legs) {
  const radii = legs.map(() => Array.from({ length: BINS }, () => []));
  vrm.scene.traverse((o) => {
    if (!o.isSkinnedMesh || o.material?.isOutline) return;
    const { position, skinIndex, skinWeight } = o.geometry.attributes;
    legs.forEach((leg, li) => {
      const bi = o.skeleton.bones.indexOf(leg.bone);
      if (bi < 0) return;
      // Straight from the bind pose into world units of the current (rest) pose
      _mat.copy(leg.bone.matrixWorld).multiply(o.skeleton.boneInverses[bi]).multiply(o.bindMatrix);
      const from = new THREE.Vector3().setFromMatrixPosition(leg.bone.matrixWorld);
      const axis = new THREE.Vector3().setFromMatrixPosition(leg.end.matrixWorld).sub(from);
      const len = axis.length();
      axis.divideScalar(len);
      for (const i of new Set(o.geometry.index?.array ?? [])) {
        let w = 0;
        for (let k = 0; k < 4; k++) if (skinIndex.getComponent(i, k) === bi) w += skinWeight.getComponent(i, k);
        if (w < 0.5) continue;
        _v.fromBufferAttribute(position, i).applyMatrix4(_mat).sub(from);
        const t = _v.dot(axis);
        const bin = Math.floor((t / len) * BINS);
        if (bin >= 0 && bin < BINS) radii[li][bin].push(Math.sqrt(Math.max(0, _v.lengthSq() - t * t)));
      }
    });
  });
  legs.forEach((leg, li) => {
    radii[li].forEach((list, k) => {
      list.sort((a, b) => a - b);
      leg.radii[k] = list.length ? list[Math.floor((list.length - 1) * 0.92)] : 0;
    });
    for (let k = 0; k < BINS; k++) { // slices without vertices take the nearest measured one
      for (let d = 1; !leg.radii[k] && d < BINS; d++) leg.radii[k] = leg.radii[k - d] || leg.radii[k + d] || 0;
    }
  });
}
