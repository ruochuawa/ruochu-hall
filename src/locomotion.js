// Game-style locomotion generated for any VRM humanoid.
//
// Feet are planned first (a planted foot moves backward at exactly the gait speed), then the legs are
// solved with two-bone IK, so feet never slide as long as playback rate = actual speed / GAIT_SPEED.
//
// All poses are authored in one canonical frame: facing -Z, left = -X, up = +Y. In that frame
// +X rotation swings a limb forward and tips the torso back. toRig() converts to VRM 1.0 (facing +Z).
import * as THREE from 'three';

/** World speed (m/s) at which each gait's feet stay planted. */
export const GAIT_SPEED = { walk: 0.94, run: 4.2, sprint: 6.2 };

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const rot = (axis, a) => new THREE.Quaternion().setFromAxisAngle(axis, a);
const mul = (...qs) => qs.reduce((acc, q) => acc.multiply(q), new THREE.Quaternion());
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// ---------------------------------------------------------------- curves

/** Monotone cubic through [[t, v], ...]; never overshoots, holds the end values. */
function pchip(keys) {
  const n = keys.length;
  const h = [];
  const d = [];
  for (let i = 0; i < n - 1; i++) {
    h.push(keys[i + 1][0] - keys[i][0]);
    d.push((keys[i + 1][1] - keys[i][1]) / h[i]);
  }
  const m = new Array(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] > 0) {
      const w1 = 2 * h[i] + h[i - 1];
      const w2 = h[i] + 2 * h[i - 1];
      m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    }
  }
  return (t) => {
    if (t <= keys[0][0]) return keys[0][1];
    if (t >= keys[n - 1][0]) return keys[n - 1][1];
    let i = 0;
    while (t > keys[i + 1][0]) i++;
    return hermite(keys[i][1], keys[i + 1][1], m[i], m[i + 1], h[i], (t - keys[i][0]) / h[i]);
  };
}

/** C2 cubic spline with prescribed end slopes, so the swing leg leaves and meets the ground smoothly. */
function clampedSpline(keys, slope0, slope1) {
  const n = keys.length;
  const h = [];
  for (let i = 0; i < n - 1; i++) h.push(keys[i + 1][0] - keys[i][0]);
  const m = new Array(n).fill(0);
  m[0] = slope0;
  m[n - 1] = slope1;
  const cp = new Array(n).fill(0);
  const dp = new Array(n).fill(0);
  dp[0] = slope0;
  for (let i = 1; i < n - 1; i++) {
    const a = h[i];
    const b = 2 * (h[i - 1] + h[i]);
    const c = h[i - 1];
    const r =
      3 *
      ((h[i] * (keys[i][1] - keys[i - 1][1])) / h[i - 1] + (h[i - 1] * (keys[i + 1][1] - keys[i][1])) / h[i]);
    const w = b - a * cp[i - 1];
    cp[i] = c / w;
    dp[i] = (r - a * dp[i - 1]) / w;
  }
  for (let i = n - 2; i > 0; i--) m[i] = dp[i] - cp[i] * m[i + 1];
  return (t) => {
    let i = 0;
    while (i < n - 2 && t > keys[i + 1][0]) i++;
    return hermite(keys[i][1], keys[i + 1][1], m[i], m[i + 1], h[i], (t - keys[i][0]) / h[i]);
  };
}

function hermite(p0, p1, m0, m1, h, s) {
  const s2 = s * s;
  const s3 = s2 * s;
  return (
    (2 * s3 - 3 * s2 + 1) * p0 + (s3 - 2 * s2 + s) * h * m0 + (3 * s2 - 2 * s3) * p1 + (s3 - s2) * h * m1
  );
}

// ---------------------------------------------------------------- rig

function readRig(vrm) {
  const h = vrm.humanoid;
  if (!h) return null;
  const flip = vrm.meta?.metaVersion === '1' ? -1 : 1;
  const node = (b) => h.getNormalizedBoneNode(b);
  const off = (b) => {
    const n = node(b);
    return n ? new THREE.Vector3(n.position.x * flip, n.position.y, n.position.z * flip) : null;
  };
  const rest = h.normalizedRestPose?.hips?.position;
  if (!rest || !node('leftFoot') || !node('leftUpperLeg') || !node('leftLowerLeg')) return null;

  const legs = {};
  for (const side of ['left', 'right']) {
    const root = off(`${side}UpperLeg`);
    const knee = off(`${side}LowerLeg`);
    const ankle = off(`${side}Foot`);
    const toe = off(`${side}Toes`) || new THREE.Vector3(0, -0.04, -0.08);
    const restAnkle = new THREE.Vector3(0, rest[1], 0).add(root).add(knee).add(ankle);
    legs[side] = { root, knee, ankle, toe, restAnkle, len: knee.length() + ankle.length() };
  }
  return { node, flip, hipsY: rest[1], legs, scale: vrm.scene.scale.x || 1 };
}

/**
 * Solves one leg; `ankle` is the target in canonical space, `footQ` the world rotation of the foot, `kneeYaw` turns
 * the knee sideways. Thighs and shins usually slant a little in the rest pose: `exact` allows for that and puts the
 * ankle right on its target. Without it the feet end up 1-2 cm further in, which run, sprint and brake are tuned to.
 */
function solveLeg(leg, hipsPos, hipsQ, ankle, footQ, { kneeYaw = 0, exact = false } = {}) {
  const root = leg.root.clone().applyQuaternion(hipsQ).add(hipsPos);
  const to = ankle.clone().sub(root);
  const l1 = leg.knee.length();
  const l2 = leg.ankle.length();
  const dist = Math.min(to.length(), (l1 + l2) * 0.9995);
  to.normalize();
  const cosA = (l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist);
  const a = Math.acos(Math.min(1, Math.max(-1, cosA)));
  // Knee bends toward the character's front; `side` is the bend axis (character's right)
  const front = new THREE.Vector3(0, 0, -1).applyAxisAngle(Y, kneeYaw).applyQuaternion(hipsQ);
  const side = to.clone().cross(front).normalize();
  const thighDir = to.clone().applyAxisAngle(side, a);
  const kneePos = root.clone().addScaledVector(thighDir, l1);
  const shinDir = root.clone().addScaledVector(to, dist).sub(kneePos).normalize();

  // World rotation of a bone whose rest direction is straight down
  const basis = (dir, axis = side) => {
    const up = dir.clone().negate();
    return new THREE.Quaternion().setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(axis, up, axis.clone().cross(up))
    );
  };
  const thighQ = basis(thighDir);
  const shinQ = basis(shinDir);
  if (exact) {
    for (const [q, bone] of [[thighQ, leg.knee], [shinQ, leg.ankle]]) {
      const rest = bone.clone().normalize();
      q.multiply(basis(rest, X.clone().addScaledVector(rest, -rest.x).normalize()).invert());
    }
  }
  return {
    upper: hipsQ.clone().invert().multiply(thighQ),
    lower: thighQ.clone().invert().multiply(shinQ),
    foot: shinQ.clone().invert().multiply(footQ),
  };
}

const FINGER_CURL = [
  ['Index', 0.24, 0.22],
  ['Middle', 0.32, 0.3],
  ['Ring', 0.4, 0.36],
  ['Little', 0.48, 0.42],
];

/** k scales the relaxed curl; `fist` (0..1) closes the hand towards a loose fist. */
function addFingers(pose, k = 1, fist = 0) {
  for (const [side, s] of [['left', 1], ['right', -1]]) {
    for (const [name, a, b] of FINGER_CURL) {
      pose[`${side}${name}Proximal`] = rot(Z, s * (a * k * (1 - fist) + (0.75 + a * 0.5) * fist));
      pose[`${side}${name}Intermediate`] = rot(Z, s * (b * k * (1 - fist) + (1.05 + b * 0.5) * fist));
      pose[`${side}${name}Distal`] = rot(Z, s * 0.6 * fist);
    }
    pose[`${side}ThumbProximal`] = rot(Z, s * 0.18);
  }
}

/** lower: 0 = T-pose, PI/2 = hanging; swing: + forward; flex: elbow; twist: + turns the forearm outward. */
function setArm(pose, side, { swing, lower, flex, twist = 0, wrist = 0.08, shrug = 0.04 }) {
  const s = side === 'left' ? 1 : -1;
  pose[`${side}Shoulder`] = mul(rot(Y, -s * swing * 0.08), rot(Z, s * shrug));
  pose[`${side}UpperArm`] = mul(rot(X, swing), rot(Z, s * lower), rot(X, twist));
  pose[`${side}LowerArm`] = rot(Y, -s * flex);
  pose[`${side}Hand`] = rot(Z, -s * wrist);
}

function setTorso(pose, { lean, yaw = 0, roll = 0, look = 0 }) {
  // lean/yaw/roll are what the chest should add on top of the hips; the head cancels them to keep looking ahead
  pose.spine = mul(rot(Y, yaw * 0.4), rot(Z, roll * 0.5), rot(X, -lean * 0.45));
  pose.chest = mul(rot(Y, yaw * 0.35), rot(Z, roll * 0.3), rot(X, -lean * 0.35));
  pose.upperChest = mul(rot(Y, yaw * 0.25), rot(Z, roll * 0.2), rot(X, -lean * 0.2));
  pose.neck = rot(X, look * 0.45);
  pose.head = rot(X, look * 0.55);
}

/**
 * Pelvis to head for a running body. Every bone leans straight ahead first and then twists around its own spine
 * axis; twisting first would swing the leaning torso, and the head with it, from side to side.
 */
function setRunningTorso(pose, rig, g, cycle, mid) {
  const hipYaw = -g.hips.yaw * cycle;
  const hipRoll = -g.hips.roll * mid;
  const lean = g.hips.lean + g.chest.lean;
  const at = (l, y, r = 0) => mul(rot(X, -l * DEG), rot(Y, y * DEG), rot(Z, r * DEG));
  const between = (a, b, k) => a + (b - a) * k;
  const shoulderYaw = (g.chest.yaw - g.hips.yaw) * cycle;
  const shoulderRoll = (g.chest.roll - g.hips.roll) * mid;
  const spine = (k) => at(g.hips.lean + g.chest.lean * k, between(hipYaw, shoulderYaw, k), between(hipRoll, shoulderRoll, k));
  // Twisting a leaning chest dips one shoulder; turning it about the vertical instead keeps the shoulders level
  const level = mul(rot(Y, shoulderYaw * DEG), rot(X, -lean * DEG), rot(Z, shoulderRoll * DEG));
  const world = [
    ['spine', spine(0.45)],
    ['chest', spine(0.8)],
    ['upperChest', spine(1).slerp(level, 0.6)],
    ['neck', at(lean - g.look * 0.45, shoulderYaw * 0.3)],
    ['head', at(lean - g.look, 0)],
  ];
  pose.hips = at(g.hips.lean, hipYaw, hipRoll);
  let parent = pose.hips;
  let drift = 0;
  for (const [bone, q] of world) {
    const node = rig.node(bone);
    if (!node) continue;
    const p = node.position;
    drift += new THREE.Vector3(p.x * rig.flip, p.y, p.z * rig.flip).applyQuaternion(parent).x;
    pose[bone] = parent.clone().invert().multiply(q);
    parent = q;
  }
  return drift; // how far the head ends up beside the hips
}

function buildClip(rig, name, duration, frames, poseAt) {
  const times = [];
  const values = {};
  const hips = [];
  for (let i = 0; i <= frames; i++) {
    times.push((i / frames) * duration);
    const { hipsPos, pose } = poseAt(i / frames);
    hips.push(hipsPos.x * rig.flip, hipsPos.y, hipsPos.z * rig.flip);
    for (const [bone, q] of Object.entries(pose)) {
      const list = (values[bone] ||= []);
      const v = [q.x * rig.flip, q.y, q.z * rig.flip, q.w];
      // Keep neighbouring keys in the same hemisphere so interpolation takes the short way
      const k = list.length - 4;
      const flipSign = k >= 0 && v[0] * list[k] + v[1] * list[k + 1] + v[2] * list[k + 2] + v[3] * list[k + 3] < 0;
      list.push(...(flipSign ? v.map((c) => -c) : v));
    }
  }
  const tracks = [];
  const hipsNode = rig.node('hips');
  tracks.push(new THREE.VectorKeyframeTrack(`${hipsNode.name}.position`, times, hips));
  for (const [bone, list] of Object.entries(values)) {
    const n = rig.node(bone);
    if (n) tracks.push(new THREE.QuaternionKeyframeTrack(`${n.name}.quaternion`, times, list));
  }
  return new THREE.AnimationClip(name, duration, tracks);
}

// ---------------------------------------------------------------- gaits

// Lengths are fractions of leg length, angles in degrees, phases in fractions of a full (two-step) cycle.
const GAITS = {
  walk: {
    period: 1.04,
    // The standing knee must stay softly bent until the heel comes up, and the thigh must only travel backward:
    // a knee that straightens and folds again under the body reads as a shaky leg. From heel-off to mid-swing the
    // knee must keep folding without a pause, otherwise the leg seems to freeze for a frame as it leaves the ground
    duty: 0.516,
    front: 0.41, // share of the stance travel that lies ahead of the hips
    drop: 0.0131, // hips over the standing foot, below a fully straight leg; below the rest height in the other gaits
    bounce: 0.0147, // half of how far the hips sink between two steps, so that the legs stay nearly straight
    round: -0.0017, // shapes that rise and fall so that the standing knee holds still
    lag: -0.058, // the hips are already rising when the front foot takes the weight
    peel: 0.017, // the toes come loose this much before they leave the ground
    toeRelease: 0.24,
    exact: true,
    frames: 72,
    footX: 0.3,
    swingOut: 0.5, // the feet walk one line, so the passing leg goes around the standing one
    pitch: { even: 0.186, land: -2.2, flatFrom: 0.06, flatTo: 0.687, off: 14, swing: [[0.253, 60.9], [0.587, 23.7], [0.783, -0.3]] },
    swing: [[0.273, -0.3, 0.123], [0.587, 0.106, 0.065], [0.763, 0.273, 0.022]],
    hips: { lean: 1, yaw: 5.5, roll: 2.5, sway: 0.008 },
    chest: { lean: 1, yaw: 6.5, roll: 2.5 },
    arm: { bias: 1, amp: 15, lower: 68, flex: 14, flexAmp: 8, twist: 4, open: 8, out: 10 },
    look: 2,
    fist: 0,
    steady: 0, // 1: the pelvis moves instead of the head
  },
  run: {
    period: 0.66,
    duty: 0.235,
    front: 0.43,
    drop: 0.13,
    bounce: 0.045,
    footX: 0.3,
    pitch: { land: 3, flatFrom: 0.06, flatTo: 0.45, off: 58, swing: [[0.28, 94], [0.6, 58], [0.88, 10]] },
    swing: [[0.26, -0.52, 0.33], [0.6, -0.08, 0.3], [0.86, 0.34, 0.09]],
    hips: { lean: 11, yaw: 8, roll: 1.5, sway: 0.004 },
    chest: { lean: 14, yaw: 16, roll: 1.5 },
    // Arms stay close to the ribs; the elbow folds on the way forward and nearly opens behind the body
    arm: { bias: -5, amp: 27, lower: 74, flex: 57, flexAmp: 30, twist: -10, open: 4, out: 14 },
    look: 21,
    fist: 0.7,
    steady: 0.8,
  },
  sprint: {
    period: 0.51,
    duty: 0.215,
    front: 0.42,
    drop: 0.16,
    bounce: 0.04,
    footX: 0.28,
    pitch: { land: 8, flatFrom: 0.08, flatTo: 0.4, off: 66, swing: [[0.28, 106], [0.58, 72], [0.88, 14]] },
    swing: [[0.27, -0.58, 0.45], [0.58, -0.14, 0.43], [0.86, 0.36, 0.13]],
    hips: { lean: 21, yaw: 9, roll: 1.5, sway: 0.003 },
    chest: { lean: 25, yaw: 18, roll: 1.5 },
    // Behind the body the bent elbow keeps the hand down at the hip instead of up in the air
    arm: { bias: 3, amp: 38, lower: 74, flex: 65, flexAmp: 25, twist: -8, open: 6, out: 12 },
    look: 39,
    fist: 0.4,
    steady: 0.8,
  },
};

function createGaitClip(rig, name) {
  const g = GAITS[name];
  const L = rig.legs.left.len;
  const { period: P, duty: D } = g;
  const speed = GAIT_SPEED[name] / rig.scale; // rig units per second
  const travel = speed * P * D;
  const p = g.pitch;
  const toPhase = (s) => D + s * (1 - D);
  // A short foot has to roll further to bring the heel up as high; without that the leg straightens and hangs
  // for a moment just before the toes leave the ground
  const push = p.even ? THREE.MathUtils.clamp((p.even * L) / -rig.legs.left.toe.z, 1, 2.2) : 1;
  const pitch = pchip([
    [0, p.land],
    [D * p.flatFrom, 0],
    [D * p.flatTo, 0],
    [D, p.off * push],
    ...p.swing.map(([s, a]) => [toPhase(s), a]),
    [1, p.land],
  ]);

  const legs = rig.legs.left;
  const tall = g.exact ? legs.restAnkle.y - legs.root.y + L : rig.hipsY;
  // Straight legs: the hips ride highest over the standing foot and sink by what the step takes, so a character
  // with a longer step for its legs sinks more
  const sink = g.exact ? ((speed * P) / 2 / L / 0.64) ** 2 : 1;
  const hipHeight = (phase) => {
    const t = 2 * TAU * (phase - D / 2 - (g.lag || 0));
    if (!g.exact) return tall - g.drop * L - g.bounce * L * Math.cos(t);
    return tall - g.drop * L - g.bounce * sink * L * (1 - Math.cos(t)) - (g.round || 0) * sink * L * (1 - Math.cos(2 * t));
  };

  const makeFoot = (leg) => {
    const heel = new THREE.Vector3(0, -leg.restAnkle.y, 0.03);
    // Planted foot: rolls over the heel while the toes are up, over the toes while the heel is up
    const stance = (u) => {
      const a = pitch(u) * DEG;
      const flat = new THREE.Vector3(0, leg.restAnkle.y, -(travel * g.front - speed * P * u));
      const pivot = a >= 0 ? leg.toe : heel;
      flat.add(pivot).add(pivot.clone().negate().applyQuaternion(rot(X, -a)));
      flat.y += (g.peel || 0) * L * push * Math.max(0, 1 - (D - u) / 0.14) ** 2;
      return flat;
    };
    const e = 1e-4;
    const s0 = stance(D);
    const v0 = s0.clone().sub(stance(D - e)).divideScalar(e);
    const s1 = stance(0);
    const v1 = stance(e).sub(s1).divideScalar(e);
    const y0 = leg.restAnkle.y;
    const swingF = clampedSpline(
      [[D, -s0.z], ...g.swing.map(([s, f]) => [toPhase(s), f * L]), [1, -s1.z]],
      -v0.z,
      -v1.z
    );
    const swingY = clampedSpline(
      [[D, s0.y], ...g.swing.map(([s, , y]) => [toPhase(s), y0 + y * L]), [1, s1.y]],
      v0.y,
      Math.min(0, v1.y) - 0.15 * L
    );
    return (u) => {
      const pos = u <= D ? stance(u) : new THREE.Vector3(0, swingY(u), -swingF(u));
      const out = u <= D ? 0 : Math.sin((Math.PI * (u - D)) / (1 - D)) ** 2 * (g.swingOut || 0);
      pos.x = leg.restAnkle.x * (g.footX + out);
      if (g.exact) pos.z += leg.root.z; // steps are centred on the hip joint, which some characters have further forward
      return pos;
    };
  };
  const feet = { left: makeFoot(rig.legs.left), right: makeFoot(rig.legs.right) };

  let worst = { reach: 0, phase: 0 }; // above 1 the leg cannot reach its foothold and would slip
  const clip = buildClip(rig, `game_${name}`, P, g.frames || 36, (phase) => {
    const pose = {};
    const cycle = Math.cos(TAU * phase); // +1: left foot lands, right arm is forward
    const mid = Math.cos(TAU * (phase - D / 2)); // +1: weight on the left leg
    const hipsPos = new THREE.Vector3(
      -g.hips.sway * L * mid,
      hipHeight(phase),
      0
    );
    hipsPos.x -= setRunningTorso(pose, rig, g, cycle, mid) * g.steady;
    const hipsQ = pose.hips;

    for (const [side, offset, dir] of [['left', 0, -1], ['right', 0.5, 1]]) {
      const u = (phase + offset) % 1;
      const leg = rig.legs[side];
      const ankle = feet[side](u);
      const a = pitch(u) * DEG;
      const footQ = mul(rot(Y, dir * -3 * DEG), rot(X, -a));
      const reach = leg.root.clone().applyQuaternion(hipsQ).add(hipsPos).distanceTo(ankle) / leg.len;
      if (reach > worst.reach) worst = { reach, phase: u };
      const ik = solveLeg(leg, hipsPos, hipsQ, ankle, footQ, { exact: g.exact });
      pose[`${side}UpperLeg`] = ik.upper;
      pose[`${side}LowerLeg`] = ik.lower;
      pose[`${side}Foot`] = ik.foot;
      if (g.toeRelease) {
        // Eases into the full bend and out of it, so the toes do not snap back as they leave the ground
        const bend = 40 * DEG * Math.tanh(Math.max(a, 0) / (40 * DEG));
        pose[`${side}Toes`] = rot(X, bend * 0.7 * (1 - smooth(D - 0.02, D + g.toeRelease, u)));
      } else {
        const planted = u <= D ? 1 : 1 - smooth(D, D + 0.12, u);
        pose[`${side}Toes`] = rot(X, Math.min(Math.max(a, 0), 40 * DEG) * 0.7 * planted);
      }

      // Arms trail the opposite leg slightly for follow-through
      const armFwd = dir * Math.cos(TAU * (phase - 0.03));
      const elbow = dir * Math.cos(TAU * (phase - 0.08));
      // On the way back the elbow opens sideways so the hand passes outside the coat tails
      const back = ((1 - armFwd) / 2) ** 2;
      setArm(pose, side, {
        swing: (g.arm.bias + g.arm.amp * armFwd) * DEG,
        lower: (g.arm.lower - g.arm.open * back) * DEG,
        flex: (g.arm.flex + g.arm.flexAmp * elbow) * DEG,
        twist: (g.arm.twist * (0.6 + 0.4 * armFwd) + g.arm.out * back) * DEG,
      });
    }
    addFingers(pose, 1, g.fist);
    return { hipsPos, pose };
  });
  clip.userData = worst;
  return clip;
}

// ---------------------------------------------------------------- jump & landing

// Leg angles are measured from straight down in world space, + forward; knees are the bend. A jump lasts about
// 0.56 s (see JUMP in player.js), the last key only holds the pose if the fall takes longer.
const curvesOf = (k) => {
  const curve = {};
  for (const key of Object.keys(k)) if (key !== 't') curve[key] = pchip(k.t.map((t, i) => [t, k[key][i]]));
  return curve;
};

/** Pelvis takes part of the lean, so the thighs are turned back by the same amount to keep their world angle. */
function setAirLeg(pose, side, { thigh, knee, foot, lean, inward = 0 }) {
  const s = side === 'left' ? 1 : -1;
  pose[`${side}UpperLeg`] = mul(rot(X, (thigh + lean) * DEG), rot(Z, s * inward * DEG));
  pose[`${side}LowerLeg`] = rot(X, -knee * DEG);
  pose[`${side}Foot`] = rot(X, -foot * DEG);
}

// Standing jump: both knees come up together and the arms open to the sides; the left leg reaches down last.
const JUMP_KEYS = {
  //  take-off, rise,      apex,       falling,    touch-down
  t: [0, 0.11, 0.19, 0.28, 0.39, 0.47, 0.56, 0.8],
  lean: [8, 7, 5, 2, 3, 6, 9, 10],
  roll: [0, 1, 3, 4, 4, 3, 1, 0],
  thighL: [15, 27, 42, 55, 51, 48, 42, 40],
  kneeL: [25, 47, 76, 88, 80, 74, 66, 62],
  thighR: [13, 23, 37, 47, 23, 12, 12, 12],
  kneeR: [25, 45, 74, 87, 54, 32, 30, 30],
  foot: [34, 40, 40, 36, 32, 28, 16, 12],
  swing: [14, 26, 30, 24, 14, 4, -8, -12],
  lower: [66, 60, 54, 45, 38, 38, 44, 46],
  flex: [24, 66, 84, 76, 66, 58, 42, 38],
  twist: [0, 14, 40, 66, 72, 62, 34, 26],
};

function createJumpClip(rig) {
  const curve = curvesOf(JUMP_KEYS);
  const duration = JUMP_KEYS.t[JUMP_KEYS.t.length - 1];
  return buildClip(rig, 'game_jump', duration, 40, (f) => {
    const at = (key) => curve[key](f * duration);
    const pelvis = at('lean') * 0.4;
    const pose = { hips: mul(rot(Z, at('roll') * DEG), rot(X, -pelvis * DEG)) };
    setTorso(pose, { lean: at('lean') * 0.6 * DEG, roll: -at('roll') * 1.6 * DEG, look: at('lean') * 0.8 * DEG });
    setAirLeg(pose, 'left', { thigh: at('thighL'), knee: at('kneeL'), foot: at('foot'), lean: pelvis, inward: 3 });
    setAirLeg(pose, 'right', { thigh: at('thighR'), knee: at('kneeR'), foot: at('foot'), lean: pelvis, inward: 3 });
    // The left hand floats a little higher than the right one
    const up = smooth(0.1, 0.3, f * duration) * (1 - smooth(0.4, 0.6, f * duration));
    for (const [side, k] of [['left', 1], ['right', -1]]) {
      setArm(pose, side, {
        swing: at('swing') * DEG,
        lower: (at('lower') - 5 * k * up) * DEG,
        flex: at('flex') * DEG,
        twist: at('twist') * DEG,
        wrist: -0.12,
      });
    }
    addFingers(pose, 0.6);
    return { hipsPos: new THREE.Vector3(0, rig.hipsY, 0), pose };
  });
}

// Running jump: one leg strides ahead, the pushing leg trails and folds. "Near" is the arm opposite the front leg.
const LEAP_KEYS = {
  t: [0, 0.1, 0.18, 0.27, 0.36, 0.45, 0.54, 0.8],
  lean: [25, 21, 16, 13, 11, 9, 9, 10],
  yaw: [10, 11, 9, 7, 5, 3, 0, 0],
  thighF: [50, 61, 63, 60, 55, 45, 34, 30],
  kneeF: [90, 82, 74, 64, 46, 27, 18, 22],
  thighB: [-35, -39, -16, 0, 5, 9, 6, 6],
  kneeB: [10, 27, 68, 94, 86, 80, 80, 74],
  footF: [18, 24, 26, 26, 22, 14, 6, 6],
  footB: [44, 46, 42, 38, 34, 30, 28, 26],
  // near = opposite the front leg, swings forward with it; far = goes back
  swingN: [24, 44, 50, 46, 36, 24, 12, 8],
  flexN: [66, 96, 108, 104, 88, 68, 50, 44],
  swingB: [-34, -30, -24, -18, -14, -12, -12, -12],
  flexB: [38, 34, 34, 34, 36, 36, 36, 34],
  lowerN: [70, 66, 62, 58, 54, 52, 52, 52],
  lowerB: [66, 58, 52, 47, 44, 44, 48, 50],
  fist: [0.4, 0.25, 0.1, 0, 0, 0, 0, 0],
};

function createLeapClip(rig, name, front) {
  const curve = curvesOf(LEAP_KEYS);
  const duration = LEAP_KEYS.t[LEAP_KEYS.t.length - 1];
  const turn = front === 'left' ? -1 : 1; // the pelvis follows the front leg
  return buildClip(rig, name, duration, 40, (f) => {
    const at = (key) => curve[key](f * duration);
    const pelvis = at('lean') * 0.45;
    const yaw = turn * at('yaw') * DEG;
    const pose = { hips: mul(rot(Y, yaw), rot(X, -pelvis * DEG)) };
    setTorso(pose, { lean: at('lean') * 0.55 * DEG, yaw: -yaw * 1.6, look: at('lean') * 0.85 * DEG });
    pose.head.premultiply(rot(Y, yaw * 0.6));
    for (const side of ['left', 'right']) {
      const lead = side === front;
      setAirLeg(pose, side, {
        thigh: at(lead ? 'thighF' : 'thighB'),
        knee: at(lead ? 'kneeF' : 'kneeB'),
        foot: at(lead ? 'footF' : 'footB'),
        lean: pelvis,
      });
      setArm(pose, side, {
        swing: at(lead ? 'swingB' : 'swingN') * DEG,
        lower: at(lead ? 'lowerB' : 'lowerN') * DEG,
        flex: at(lead ? 'flexB' : 'flexN') * DEG,
        twist: (lead ? 12 : 6) * DEG,
      });
    }
    addFingers(pose, 0.7, at('fist'));
    return { hipsPos: new THREE.Vector3(0, rig.hipsY, 0), pose };
  });
}

// Landing on the spot: quickly down, then up again without holding the crouch. Fractions of leg length and degrees.
const LAND_KEYS = {
  t: [0, 0.09, 0.15, 0.32, 0.5],
  drop: [0.1, 0.31, 0.3, 0.1, 0.004],
  lean: [9, 14, 13, 6, 1],
  knees: [4, 12, 12, 7, 0], // turned inward
  swing: [-8, -20, -20, -9, 0],
  lower: [44, 50, 52, 62, 69],
  flex: [42, 30, 26, 14, 6],
  twist: [34, 14, 10, 4, 0],
};

function createLandClip(rig) {
  const curve = curvesOf(LAND_KEYS);
  const duration = LAND_KEYS.t[LAND_KEYS.t.length - 1];
  const L = rig.legs.left.len;
  let worst = { reach: 0, phase: 0 };
  const clip = buildClip(rig, 'game_land', duration, 25, (f) => {
    const at = (key) => curve[key](f * duration);
    const pose = {};
    const hipsPos = new THREE.Vector3(0, rig.hipsY - at('drop') * L, at('drop') * L * 0.32);
    pose.hips = rot(X, -at('lean') * 0.45 * DEG);
    setTorso(pose, { lean: at('lean') * 0.55 * DEG, look: at('lean') * 0.8 * DEG });
    for (const [side, dir] of [['left', -1], ['right', 1]]) {
      const leg = rig.legs[side];
      const ankle = leg.restAnkle.clone();
      ankle.x += dir * 0.02 * L;
      ankle.z += dir * 0.03 * L;
      const reach = leg.root.clone().applyQuaternion(pose.hips).add(hipsPos).distanceTo(ankle) / leg.len;
      if (reach > worst.reach) worst = { reach, phase: f };
      const ik = solveLeg(leg, hipsPos, pose.hips, ankle, rot(Y, dir * -4 * DEG), {
        kneeYaw: dir * at('knees') * DEG,
        exact: true,
      });
      pose[`${side}UpperLeg`] = ik.upper;
      pose[`${side}LowerLeg`] = ik.lower;
      pose[`${side}Foot`] = ik.foot;
      setArm(pose, side, {
        swing: at('swing') * DEG,
        lower: at('lower') * DEG,
        flex: at('flex') * DEG,
        twist: at('twist') * DEG,
      });
    }
    addFingers(pose, 0.8);
    return { hipsPos, pose };
  });
  clip.userData = worst;
  return clip;
}

// ---------------------------------------------------------------- stopping after a sprint

// Offsets are fractions of leg length, + forward. The front foot stays where the character will stand; the
// hips drop behind it and then rise over it. The character slides for about 0.33 s, so the rise starts before
// the slide ends: a lunge held after that reads as a frozen sprint.
const BRAKE_KEYS = {
  //         t:  sprint, lunge, lowest, rising, standing
  t: [0, 0.1, 0.19, 0.36, 0.56],
  hipsF: [0, -0.08, -0.085, -0.03, 0],
  drop: [0.16, 0.12, 0.11, 0.04, 0.004],
  lean: [34, 16, 12, 6, 1],
  look: [28, 12, 8, 4, 1],
  yaw: [0, 13, 12, 4, 0],
  frontF: [0.3, 0.1, 0.05, 0.015, 0],
  frontPitch: [4, -7, 0, 0, 0],
  rearF: [-0.6, -0.5, -0.45, -0.2, 0],
  rearLift: [0.2, 0, 0, 0.06, 0],
  rearPitch: [70, 58, 52, 32, 0],
  // front = the arm on the side of the front leg
  swingFront: [-20, -34, -27, -7, 0],
  swingRear: [30, 24, 20, 6, 0],
  lower: [74, 52, 54, 65, 70],
  fist: [0.4, 0.1, 0, 0, 0],
  flexFront: [26, 24, 22, 11, 6],
  flexRear: [70, 52, 46, 20, 6],
};

/** Lunge that catches a sprint, then rises to standing; `front` is the leading leg. */
function createBrakeClip(rig, name, front) {
  const k = BRAKE_KEYS;
  const curve = {};
  for (const key of Object.keys(k)) if (key !== 't') curve[key] = pchip(k.t.map((t, i) => [t, k[key][i]]));
  const duration = k.t[k.t.length - 1];
  const L = rig.legs.left.len;
  const turn = front === 'left' ? -1 : 1; // the pelvis follows the front leg
  let worst = { reach: 0, phase: 0 };
  const clip = buildClip(rig, name, duration, Math.round(duration * 50), (f) => {
    const at = (key) => curve[key](f * duration);
    const pose = {};
    const hipsPos = new THREE.Vector3(0, rig.hipsY - at('drop') * L, -at('hipsF') * L);
    pose.hips = mul(rot(Y, turn * at('yaw') * DEG), rot(X, -at('lean') * 0.45 * DEG));
    setTorso(pose, { lean: at('lean') * 0.55 * DEG, yaw: -turn * at('yaw') * DEG, look: at('look') * DEG });
    for (const [side, dir] of [['left', -1], ['right', 1]]) {
      const lead = side === front;
      const leg = rig.legs[side];
      const a = at(lead ? 'frontPitch' : 'rearPitch') * DEG;
      const heel = new THREE.Vector3(0, -leg.restAnkle.y, 0.03);
      const pivot = a >= 0 ? leg.toe : heel;
      const ankle = new THREE.Vector3(0, leg.restAnkle.y, 0)
        .add(pivot)
        .add(pivot.clone().negate().applyQuaternion(rot(X, -a)));
      ankle.x = leg.restAnkle.x;
      ankle.y += lead ? 0 : at('rearLift') * L;
      ankle.z += leg.restAnkle.z - at(lead ? 'frontF' : 'rearF') * L;
      const reach = leg.root.clone().applyQuaternion(pose.hips).add(hipsPos).distanceTo(ankle) / leg.len;
      if (reach > worst.reach) worst = { reach, phase: f };
      const ik = solveLeg(leg, hipsPos, pose.hips, ankle, mul(rot(Y, dir * -5 * DEG), rot(X, -a)));
      pose[`${side}UpperLeg`] = ik.upper;
      pose[`${side}LowerLeg`] = ik.lower;
      pose[`${side}Foot`] = ik.foot;
      pose[`${side}Toes`] = rot(X, Math.min(Math.max(a, 0), 40 * DEG) * 0.7);
      setArm(pose, side, {
        swing: at(lead ? 'swingFront' : 'swingRear') * DEG,
        lower: at('lower') * DEG,
        flex: at(lead ? 'flexFront' : 'flexRear') * DEG,
      });
    }
    addFingers(pose, 0.7, at('fist'));
    return { hipsPos, pose };
  });
  clip.userData = worst;
  return clip;
}

/** Which stop to play for a sprint interrupted at `phase` (0..1): the one whose front leg is already ahead. */
export function brakeFor(phase) {
  return phase < 0.25 || phase > 0.75 ? 'brakeLeft' : 'brakeRight';
}

/**
 * Which leap to play for a jump that leaves the ground at `phase` of a run or sprint: the leg that is pushing (or has
 * just pushed) stays behind, the other one leads.
 */
export function leapFor(phase) {
  return phase > 0.1 && phase < 0.6 ? 'leapRight' : 'leapLeft';
}

/** Creates walk / run / sprint (looping) and jump / leap / land / brake (one-shot) actions, or null for an incomplete rig. */
export function createLocomotionActions(mixer, vrm) {
  const rig = readRig(vrm);
  if (!rig) return null;
  const actions = {};
  for (const name of Object.keys(GAITS)) {
    actions[name] = mixer.clipAction(createGaitClip(rig, name)).setLoop(THREE.LoopRepeat, Infinity);
  }
  for (const [name, clip] of [
    ['jump', createJumpClip(rig)],
    ['leapLeft', createLeapClip(rig, 'game_leap_left', 'left')],
    ['leapRight', createLeapClip(rig, 'game_leap_right', 'right')],
    ['land', createLandClip(rig)],
    ['brakeLeft', createBrakeClip(rig, 'game_brake_left', 'left')],
    ['brakeRight', createBrakeClip(rig, 'game_brake_right', 'right')],
  ]) {
    actions[name] = mixer.clipAction(clip).setLoop(THREE.LoopOnce, 1);
    actions[name].clampWhenFinished = true;
  }
  return actions;
}
