/** Desktop collector sim: LimelightTracker + AutoCollector against a fake field. */

export const COLLECTOR_DT = 0.02;
export const FIELD_HALF = 72;
export const ROBOT_SIZE = 18;
export const INTAKE_FORWARD = 9;
export const INTAKE_WIDTH = 12;
export const MAX_CAPACITY = 4;
export const HIVE = { minX: -26, minY: -21, maxX: 25.5, maxY: 21 };
export const BALL_RADIUS = [1.4, 1.8, 1.8];
export const BALL_RGB = ['255,200,0', '220,40,40', '40,90,210'];

export const CAMERA = {
  heightIn: 5.75,
  pitchDeg: 35,
  yawDeg: 0,
  forwardIn: 6.15,
  leftIn: -3,
  halfFovXDeg: 27,
  halfFovYDeg: 21,
};

export const DEFAULT_COLLECTOR_PARAMS = {
  noiseDeg: 0.3,
  latencyMs: 40,
  fps: 30,
  dropPct: 10,
  falsePosPct: 2,
  odoDriftPct: 2,
  headingDriftDegS: 0.5,
  maxAccel: 80,
  slipPct: 5,
  powerScale: 0.5,
  sensorDelayMs: 150,
  intakeNeedsIn: 1.5,
  pitchErrDeg: 0,
  heightErrIn: 0,
  cameraPitch: CAMERA.pitchDeg,
  sweepVel: 26,
  approachKp: 2,
  headingKp: 6,
  strafeKp: 1.5,
  driveThrough: 2.5,
  turnCost: 12,
};

const MAX_VEL = 55;
const MAX_TURN = 4.5;
const MATCH_RADIUS = 4;
const MIN_HITS = 2;
const MAX_MISSES = 4;
const BALL_TIMEOUT_S = 6;
const NECTAR_PENALTY = 72;
const CLUSTER_BONUS = 6;
const STICKINESS = 8;
const CLUSTER_RADIUS = 18;
const TURN_IN_PLACE = (50 * Math.PI) / 180;
const ALIGN_LOCK = 2.5;
const SWEEP_ZONE = 5;
const INTAKE_RUN_ON_S = 0.6;
const NO_TARGET_DEBOUNCE_S = 0.3;

export function clip(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function wrapPi(rad) {
  let a = rad % (2 * Math.PI);
  if (a > Math.PI) a -= 2 * Math.PI;
  if (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

function gauss() {
  let u = 0;
  let v = 0;
  while (!u) u = Math.random();
  while (!v) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export function hiveBlocks(ax, ay, bx, by, margin = 0) {
  let t0 = 0;
  let t1 = 1;
  const axes = [
    [ax, bx - ax, HIVE.minX - margin, HIVE.maxX + margin],
    [ay, by - ay, HIVE.minY - margin, HIVE.maxY + margin],
  ];
  for (const [p, d, lo, hi] of axes) {
    if (Math.abs(d) < 1e-9) {
      if (p < lo || p > hi) return false;
      continue;
    }
    let u = (lo - p) / d;
    let v = (hi - p) / d;
    if (u > v) [u, v] = [v, u];
    t0 = Math.max(t0, u);
    t1 = Math.min(t1, v);
    if (t0 > t1) return false;
  }
  return true;
}

export function inHive(x, y, margin = 0) {
  return x > HIVE.minX - margin && x < HIVE.maxX + margin && y > HIVE.minY - margin && y < HIVE.maxY + margin;
}

function toRobot(pose, x, y) {
  const c = Math.cos(pose.heading);
  const s = Math.sin(pose.heading);
  const dx = x - pose.x;
  const dy = y - pose.y;
  return [dx * c + dy * s, -dx * s + dy * c];
}

function cameraTrig(pitchDeg) {
  const p = (pitchDeg * Math.PI) / 180;
  const y = (CAMERA.yawDeg * Math.PI) / 180;
  return { cosP: Math.cos(p), sinP: Math.sin(p), cosY: Math.cos(y), sinY: Math.sin(y) };
}

function cameraAngles(pose, ball, pitchDeg, heightIn) {
  const [fwd, left] = toRobot(pose, ball.x, ball.y);
  const f = fwd - CAMERA.forwardIn;
  const l = left - CAMERA.leftIn;
  const u = BALL_RADIUS[ball.t] - heightIn;
  const { cosP, sinP, cosY, sinY } = cameraTrig(pitchDeg);
  const fCam = cosY * f + sinY * l;
  const lCam = -sinY * f + cosY * l;
  const xc = cosP * fCam - sinP * u;
  const zc = sinP * fCam + cosP * u;
  if (xc <= 0.5) return null;
  return [(Math.atan(-lCam / xc) * 180) / Math.PI, (Math.atan(zc / xc) * 180) / Math.PI];
}

function project(tx, ty, radius, pitchDeg) {
  const tanX = Math.tan((tx * Math.PI) / 180);
  const tanY = Math.tan((ty * Math.PI) / 180);
  const { cosP, sinP, cosY, sinY } = cameraTrig(pitchDeg);
  const camFwd = cosP + tanY * sinP;
  const camLeft = -tanX;
  const rayFwd = camFwd * cosY - camLeft * sinY;
  const rayLeft = camFwd * sinY + camLeft * cosY;
  const rayUp = -sinP + tanY * cosP;
  if (rayUp >= -1e-3) return null;
  const depth = (radius - CAMERA.heightIn) / rayUp;
  return [depth * rayFwd + CAMERA.forwardIn, depth * rayLeft + CAMERA.leftIn];
}

function inFov(tx, ty, radius, range, marginDeg) {
  const angR = (Math.atan2(radius, Math.max(6, range)) * 180) / Math.PI;
  return Math.abs(tx) + angR + marginDeg <= CAMERA.halfFovXDeg
    && Math.abs(ty) + angR + marginDeg <= CAMERA.halfFovYDeg;
}

function cameraPose(robot) {
  return {
    x: robot.x + CAMERA.forwardIn * Math.cos(robot.heading) - CAMERA.leftIn * Math.sin(robot.heading),
    y: robot.y + CAMERA.forwardIn * Math.sin(robot.heading) + CAMERA.leftIn * Math.cos(robot.heading),
  };
}

function distToSegment(px, py, ax, ay, bx, by) {
  const sx = bx - ax;
  const sy = by - ay;
  const len = sx * sx + sy * sy;
  const f = len < 1e-9 ? 0 : clip(((px - ax) * sx + (py - ay) * sy) / len, 0, 1);
  return Math.hypot(px - ax - f * sx, py - ay - f * sy);
}

function defaultBalls() {
  return [
    { t: 0, x: 16, y: -48 },
    { t: 0, x: 17, y: -51 },
    { t: 0, x: 15, y: -45 },
    { t: 1, x: 15, y: -48 },
  ];
}

export function createCollectorState() {
  const state = {
    t: 0,
    world: defaultBalls(),
    robot: { x: 0, y: -45, heading: 0, vf: 0, vl: 0, w: 0 },
    odo: { x: 0, y: -45, heading: 0 },
    tracks: [],
    nextId: 1,
    frames: [],
    held: 0,
    due: [],
    hist: [],
    collectorState: 'SEARCH',
    committed: -1,
    noTargetSince: 0,
    lastSwept: -9,
    lastCapture: -1,
    running: false,
  };
  return state;
}

export function resetRobot(state) {
  state.robot = { x: 0, y: -45, heading: 0, vf: 0, vl: 0, w: 0 };
  state.odo = { x: 0, y: -45, heading: 0 };
  state.tracks = [];
  state.nextId = 1;
  state.frames = [];
  state.held = 0;
  state.due = [];
  state.hist = [];
  state.collectorState = 'SEARCH';
  state.committed = -1;
  state.noTargetSince = state.t;
  state.lastSwept = -9;
  state.lastCapture = -1;
}

export function randomBalls(state) {
  for (let i = 0; i < 10; i++) {
    let x;
    let y;
    do {
      x = (Math.random() * 2 - 1) * 64;
      y = (Math.random() * 2 - 1) * 64;
    } while (inHive(x, y, 3));
    state.world.push({ t: i < 7 ? 0 : 1 + (i % 2), x, y });
  }
}

export function clearBalls(state) {
  state.world = [];
  state.tracks = [];
}

export function addBall(state, type, x, y) {
  state.world.push({ t: type, x, y });
}

export function confirmedTracks(state) {
  return state.tracks.filter(k => k.hits >= MIN_HITS);
}

function poseAt(state, t) {
  if (!state.hist.length) return null;
  let i = state.hist.length - 1;
  while (i > 0 && state.hist[i].t > t) i--;
  return state.hist[i];
}

function inView(pose, ball, params) {
  const cam = cameraPose(pose);
  if (hiveBlocks(cam.x, cam.y, ball.x, ball.y, 0)) return false;
  const [f, l] = toRobot(pose, ball.x, ball.y);
  if (Math.hypot(f - CAMERA.forwardIn, l - CAMERA.leftIn) > 60) return false;
  const angles = cameraAngles(pose, ball, params.cameraPitch, CAMERA.heightIn);
  if (!angles) return false;
  return inFov(angles[0], angles[1], BALL_RADIUS[ball.t], Math.hypot(f, l), 4);
}

function capture(state, params) {
  if (Math.random() * 100 < params.dropPct) return;
  const dets = [];
  const list = state.world.slice();
  if (Math.random() * 100 < params.falsePosPct * 3) {
    list.push({
      t: 0,
      x: state.robot.x + 30 * Math.cos(state.robot.heading) + gauss() * 8,
      y: state.robot.y + 30 * Math.sin(state.robot.heading) + gauss() * 8,
    });
  }
  const cam = cameraPose(state.robot);
  const pitch = params.cameraPitch + params.pitchErrDeg;
  const height = CAMERA.heightIn + params.heightErrIn;
  for (const ball of list) {
    if (hiveBlocks(cam.x, cam.y, ball.x, ball.y, 0)) continue;
    const angles = cameraAngles(state.robot, ball, pitch, height);
    if (!angles) continue;
    const tx = angles[0] + gauss() * params.noiseDeg;
    const ty = angles[1] + gauss() * params.noiseDeg;
    const [fwd, left] = toRobot(state.robot, ball.x, ball.y);
    if (inFov(tx, ty, BALL_RADIUS[ball.t], Math.hypot(fwd, left), 1)) {
      dets.push({ t: ball.t, tx, ty });
    }
  }
  state.frames.push({ t: state.t, dets });
}

function track(state, frame, params) {
  const pose = poseAt(state, frame.t);
  if (!pose) return;
  const n = state.tracks.length;
  const seen = new Array(n).fill(false);
  for (const det of frame.dets) {
    const rel = project(det.tx, det.ty, BALL_RADIUS[det.t], params.cameraPitch);
    if (!rel) continue;
    if (!inFov(det.tx, det.ty, BALL_RADIUS[det.t], Math.hypot(rel[0], rel[1]), 1) || rel[0] > 72) continue;
    const c = Math.cos(pose.heading);
    const s = Math.sin(pose.heading);
    const x = pose.x + rel[0] * c - rel[1] * s;
    const y = pose.y + rel[0] * s + rel[1] * c;
    let best = -1;
    let bestD = MATCH_RADIUS;
    for (let i = 0; i < n; i++) {
      const trackBall = state.tracks[i];
      const d = Math.hypot(x - trackBall.x, y - trackBall.y);
      if (!seen[i] && trackBall.t === det.t && d < bestD) {
        best = i;
        bestD = d;
      }
    }
    if (best < 0) {
      state.tracks.push({ id: state.nextId++, t: det.t, x, y, hits: 1, miss: 0, seen: frame.t, conf: 0.5 });
      continue;
    }
    seen[best] = true;
    const trackBall = state.tracks[best];
    const alpha = Math.max(0.15, Math.min(0.75, 1 - Math.hypot(rel[0], rel[1]) / 72));
    trackBall.x += alpha * (x - trackBall.x);
    trackBall.y += alpha * (y - trackBall.y);
    trackBall.hits++;
    trackBall.miss = 0;
    trackBall.seen = frame.t;
  }
  for (let i = n - 1; i >= 0; i--) {
    if (seen[i]) continue;
    const trackBall = state.tracks[i];
    if (inView(pose, trackBall, params)) trackBall.miss++;
    if (trackBall.miss >= MAX_MISSES || frame.t - trackBall.seen > BALL_TIMEOUT_S) state.tracks.splice(i, 1);
  }
  for (const trackBall of state.tracks) {
    const maturity = Math.min(1, trackBall.hits / MIN_HITS);
    const inViewFrac = 1 - trackBall.miss / MAX_MISSES;
    const fresh = 1 - (frame.t - trackBall.seen) / BALL_TIMEOUT_S;
    trackBall.conf = Math.max(0, Math.min(1, maturity * inViewFrac * fresh));
  }
}

function wallRoomAhead(pose) {
  const c = Math.cos(pose.heading);
  const s = Math.sin(pose.heading);
  let room = Infinity;
  for (const side of [-1, 1]) {
    const cx = pose.x + (ROBOT_SIZE / 2) * c - side * (ROBOT_SIZE / 2) * s;
    const cy = pose.y + (ROBOT_SIZE / 2) * s + side * (ROBOT_SIZE / 2) * c;
    if (c > 1e-6) room = Math.min(room, (FIELD_HALF - cx) / c);
    if (c < -1e-6) room = Math.min(room, (-FIELD_HALF - cx) / c);
    if (s > 1e-6) room = Math.min(room, (FIELD_HALF - cy) / s);
    if (s < -1e-6) room = Math.min(room, (-FIELD_HALF - cy) / s);
  }
  return Math.max(0, room);
}

function collect(state, params) {
  const tracks = confirmedTracks(state);
  const odo = state.odo;
  const c = Math.cos(odo.heading);
  const s = Math.sin(odo.heading);

  for (const trackBall of tracks) {
    const [fwd, left] = toRobot(odo, trackBall.x, trackBall.y);
    if (Math.abs(left) < INTAKE_WIDTH / 2
      && fwd <= INTAKE_FORWARD - params.driveThrough
      && fwd >= INTAKE_FORWARD - SWEEP_ZONE) {
      state.tracks = state.tracks.filter(z => z !== trackBall);
      if (trackBall.id === state.committed) state.committed = -1;
      if (state.held < MAX_CAPACITY && trackBall.t === 0) state.lastSwept = state.t;
    }
  }

  if (state.held >= MAX_CAPACITY) {
    state.collectorState = 'DONE';
    return [0, 0, 0];
  }

  let best = null;
  let bestCost = 1e9;
  const limit = FIELD_HALF - params.driveThrough - 1;
  for (const ball of confirmedTracks(state)) {
    if (ball.t || Math.abs(ball.x) > limit || Math.abs(ball.y) > limit) continue;
    if (hiveBlocks(odo.x, odo.y, ball.x, ball.y, ROBOT_SIZE / 2)) continue;
    const dx = ball.x - odo.x;
    const dy = ball.y - odo.y;
    let cost = Math.hypot(dx, dy) + params.turnCost * Math.abs(wrapPi(Math.atan2(dy, dx) - odo.heading));
    let blocked = false;
    let clustered = false;
    for (const other of confirmedTracks(state)) {
      if (other === ball) continue;
      if (!other.t) clustered = clustered || Math.hypot(other.x - ball.x, other.y - ball.y) < CLUSTER_RADIUS;
      else blocked = blocked || distToSegment(other.x, other.y, odo.x, odo.y, ball.x, ball.y) < ROBOT_SIZE / 2 + BALL_RADIUS[other.t];
    }
    if (blocked) cost += NECTAR_PENALTY;
    if (clustered) cost -= CLUSTER_BONUS;
    if (ball.id === state.committed) cost -= STICKINESS;
    if (cost < bestCost) {
      bestCost = cost;
      best = ball;
    }
  }

  if (!best) {
    state.committed = -1;
    if (state.t - state.noTargetSince < NO_TARGET_DEBOUNCE_S) return [0, 0, 0];
    if (state.held > 0) {
      state.collectorState = 'DONE';
      return [0, 0, 0];
    }
    state.collectorState = 'SEARCH';
    return [0, 0, 0];
  }

  state.noTargetSince = state.t;
  state.committed = best.id;
  state.collectorState = 'COLLECT';
  const [fwd, left] = toRobot(odo, best.x, best.y);
  const distToIntake = fwd - INTAKE_FORWARD;
  const headingErr = Math.atan2(left, fwd);
  const locked = fwd > 0 && distToIntake < ALIGN_LOCK && Math.abs(left) < INTAKE_WIDTH / 2;
  const turn = locked ? 0 : clip(params.headingKp * headingErr, -MAX_TURN, MAX_TURN);
  const room = wallRoomAhead(odo);
  const turnClearance = Math.hypot(ROBOT_SIZE, ROBOT_SIZE) / 2 - ROBOT_SIZE / 2 + 0.5;
  if (!locked && Math.abs(turn) > 0.3 && room < turnClearance) {
    return [-params.sweepVel * 0.5, 0, 0];
  }
  if (!locked && Math.abs(headingErr) > TURN_IN_PLACE) return [0, 0, turn];
  const speed = Math.min(MAX_VEL, params.sweepVel + Math.max(0, distToIntake) * params.approachKp) * Math.cos(headingErr);
  const wallCap = room <= 0.5 ? 0 : Math.max(12, room * 5);
  return [Math.max(0, Math.min(speed, wallCap)), clip(params.strafeKp * left, -params.sweepVel * 0.7, params.sweepVel * 0.7), turn];
}

export function stepCollectorSim(state, params, dt = COLLECTOR_DT) {
  state.t += dt;
  if (state.t - state.lastCapture >= 1 / params.fps) {
    state.lastCapture = state.t;
    capture(state, params);
  }
  state.hist.push({ t: state.t, x: state.odo.x, y: state.odo.y, heading: state.odo.heading });
  if (state.hist.length > 400) state.hist.shift();
  while (state.frames.length && state.t - state.frames[0].t >= params.latencyMs / 1000) {
    track(state, state.frames.shift(), params);
  }
  for (let i = state.due.length - 1; i >= 0; i--) {
    if (state.t >= state.due[i]) {
      state.held++;
      state.due.splice(i, 1);
    }
  }

  const cmd = state.collectorState === 'DONE' || !state.running ? [0, 0, 0] : collect(state, params);
  const scale = params.powerScale;
  const target = [
    clip(cmd[0] / MAX_VEL, -1, 1) * scale * MAX_VEL,
    clip(cmd[1] / MAX_VEL, -1, 1) * scale * MAX_VEL,
    clip(cmd[2] / MAX_TURN, -1, 1) * scale * MAX_TURN,
  ];
  const accel = params.maxAccel * dt;
  state.robot.vf += clip(target[0] - state.robot.vf, -accel, accel);
  state.robot.vl += clip(target[1] - state.robot.vl, -accel, accel);
  state.robot.w += clip(target[2] - state.robot.w, -accel / 9, accel / 9);

  const slip = 1 - (params.slipPct / 100) * Math.random();
  const c = Math.cos(state.robot.heading);
  const s = Math.sin(state.robot.heading);
  const dx = (state.robot.vf * c - state.robot.vl * s) * dt * slip;
  const dy = (state.robot.vf * s + state.robot.vl * c) * dt * slip;
  const nx = clip(state.robot.x + dx, -FIELD_HALF + ROBOT_SIZE / 2, FIELD_HALF - ROBOT_SIZE / 2);
  const ny = clip(state.robot.y + dy, -FIELD_HALF + ROBOT_SIZE / 2, FIELD_HALF - ROBOT_SIZE / 2);
  if (!inHive(nx, ny, ROBOT_SIZE / 2)) {
    state.robot.x = nx;
    state.robot.y = ny;
  } else if (!inHive(nx, state.robot.y, ROBOT_SIZE / 2)) {
    state.robot.x = nx;
  } else if (!inHive(state.robot.x, ny, ROBOT_SIZE / 2)) {
    state.robot.y = ny;
  }
  state.robot.heading = wrapPi(state.robot.heading + state.robot.w * dt);

  const odoScale = 1 + params.odoDriftPct / 100;
  state.odo.x += dx * odoScale;
  state.odo.y += dy * odoScale;
  state.odo.heading = wrapPi(state.odo.heading + state.robot.w * dt + ((params.headingDriftDegS * Math.PI) / 180) * dt);

  const intakeOn = (state.collectorState === 'COLLECT' || state.t - state.lastSwept < INTAKE_RUN_ON_S)
    && state.held + state.due.length < MAX_CAPACITY;
  for (let i = state.world.length - 1; i >= 0; i--) {
    const ball = state.world[i];
    const [fwd, left] = toRobot(state.robot, ball.x, ball.y);
    if (intakeOn && ball.t === 0 && fwd > 0 && fwd <= INTAKE_FORWARD - params.intakeNeedsIn && Math.abs(left) < INTAKE_WIDTH / 2) {
      state.world.splice(i, 1);
      state.due.push(state.t + params.sensorDelayMs / 1000);
    } else if (!(intakeOn && ball.t === 0 && Math.abs(left) < INTAKE_WIDTH / 2)
      && fwd > -ROBOT_SIZE / 2 - BALL_RADIUS[ball.t]
      && fwd < ROBOT_SIZE / 2 + BALL_RADIUS[ball.t]
      && Math.abs(left) < ROBOT_SIZE / 2 + BALL_RADIUS[ball.t]) {
      if (fwd > 0) {
        ball.x += Math.cos(state.robot.heading) * (ROBOT_SIZE / 2 + BALL_RADIUS[ball.t] - fwd);
        ball.y += Math.sin(state.robot.heading) * (ROBOT_SIZE / 2 + BALL_RADIUS[ball.t] - fwd);
      }
    }
  }
}

export function canvasToField(px, py, layout) {
  return {
    x: (px - layout.ox) / layout.scale - FIELD_HALF,
    y: FIELD_HALF - (py - layout.oy) / layout.scale,
  };
}
