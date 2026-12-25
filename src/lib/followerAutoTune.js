/** Desktop port of FollowerAutoTune: spin check, axis sysid, then old vs new path scores. */

export const TUNE_DT = 0.01;

export const TUNE = {
  MIN_POWER: 0.25,
  MAX_POWER: 0.55,
  POWER_STEPS: 4,
  TRAVEL_IN: 40,
  TRAVEL_RAD: 2 * Math.PI,
  MAX_RUN_SEC: 2.5,
  STOP_SEC: 0.8,
  WINDOW_SEC: 0.2,
  MIN_SPEED_IN: 3,
  MIN_SPEED_RAD: 0.3,
  MIN_R_SQUARED: 0.95,
  SPIN_POWER: 0.3,
  SPIN_TURNS: 5,
  MAX_SPIN_SEC: 30,
  MAX_OFFSET_ERROR_IN: 0.5,
  VEL_RESPONSE_SEC: 0.12,
  CROSS_TRACK_DAMPING: 0.5,
  HEADING_RESPONSE: 8,
  TEST_CRUISE_VEL: 25,
  MAX_DRIFT_IN: 9,
  DIST_TOL: 2,
  HEADING_TOL_DEG: 5,
  MAX_TIME: 5,
};

export const DEFAULT_FOLLOWER_GAINS = {
  velKv: 0.0124,
  velKs: 0.01,
  velKp: 0.03,
  crossTrackKp: 0.05,
  headingkP: 0.1,
  headingkD: 0.005,
  headingkF: 0.03,
};

export const DEFAULT_FOLLOWER_PLANT = {
  kS: 0.09,
  kV: 0.012,
  kA: 0.004,
  strafeScale: 0.92,
  turnKS: 0.05,
  turnKV: 0.09,
  turnKA: 0.025,
  maxAngVel: Math.PI,
  podForwardIn: 0.15,
  podStrafeIn: -0.1,
};

export function clip(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function wrapPi(rad) {
  let a = rad;
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a <= -Math.PI) a += 2 * Math.PI;
  return a;
}

export function createRobot() {
  return {
    x: 0,
    y: 0,
    heading: 0,
    vx: 0,
    vy: 0,
    omega: 0,
    odoX: 0,
    odoY: 0,
    odoHeading: 0,
  };
}

export function resetRobot(robot, x, y, heading) {
  robot.x = x;
  robot.y = y;
  robot.heading = heading;
  robot.vx = 0;
  robot.vy = 0;
  robot.omega = 0;
  robot.odoX = x;
  robot.odoY = y;
  robot.odoHeading = heading;
}

export function robotPose(robot) {
  return { x: robot.odoX, y: robot.odoY, heading: robot.odoHeading };
}

function axisAccel(power, vel, kS, kV, kA) {
  const ka = Math.max(1e-4, kA);
  if (Math.abs(vel) < 0.08) {
    if (Math.abs(power) <= kS) return -vel / ka * 0.35;
    return (power - Math.sign(power) * kS - kV * vel) / ka;
  }
  return (power - Math.sign(vel) * kS - kV * vel) / ka;
}

function mecanumNormalize(cmd) {
  const lf = cmd.vx - cmd.vy - cmd.omega;
  const lb = cmd.vx + cmd.vy - cmd.omega;
  const rf = cmd.vx + cmd.vy + cmd.omega;
  const rb = cmd.vx - cmd.vy + cmd.omega;
  const max = Math.max(1, Math.abs(lf), Math.abs(lb), Math.abs(rf), Math.abs(rb));
  return { vx: cmd.vx / max, vy: cmd.vy / max, omega: cmd.omega / max };
}

export function stepPlant(robot, cmd, plant, dt) {
  const strafe = plant.strafeScale ?? 1;
  const power = mecanumNormalize(cmd);
  robot.vx += axisAccel(power.vx, robot.vx, plant.kS, plant.kV, plant.kA) * dt;
  robot.vy += axisAccel(power.vy, robot.vy, plant.kS * strafe, plant.kV / Math.max(0.2, strafe), plant.kA) * dt;
  robot.omega += axisAccel(power.omega, robot.omega, plant.turnKS, plant.turnKV, plant.turnKA) * dt;

  const c = Math.cos(robot.heading);
  const s = Math.sin(robot.heading);
  robot.x += (robot.vx * c - robot.vy * s) * dt;
  robot.y += (robot.vx * s + robot.vy * c) * dt;
  robot.heading = wrapPi(robot.heading + robot.omega * dt);

  // Pinpoint reports a pose that walks if the pod offsets are wrong.
  const walkF = (plant.podForwardIn ?? 0) * robot.omega * dt;
  const walkS = (plant.podStrafeIn ?? 0) * robot.omega * dt;
  robot.odoX += (robot.vx * c - robot.vy * s) * dt + walkF * c - walkS * s;
  robot.odoY += (robot.vx * s + robot.vy * c) * dt + walkF * s + walkS * c;
  robot.odoHeading = wrapPi(robot.odoHeading + robot.omega * dt);
}

function bezierPoint(curve, t) {
  const u = 1 - t;
  const u2 = u * u;
  const t2 = t * t;
  return {
    x: curve.x0 * u2 * u + 3 * curve.x1 * u2 * t + 3 * curve.x2 * u * t2 + curve.x3 * t2 * t,
    y: curve.y0 * u2 * u + 3 * curve.y1 * u2 * t + 3 * curve.y2 * u * t2 + curve.y3 * t2 * t,
  };
}

function bezierDeriv(curve, t) {
  const u = 1 - t;
  return {
    x: 3 * u * u * (curve.x1 - curve.x0) + 6 * u * t * (curve.x2 - curve.x1) + 3 * t * t * (curve.x3 - curve.x2),
    y: 3 * u * u * (curve.y1 - curve.y0) + 6 * u * t * (curve.y2 - curve.y1) + 3 * t * t * (curve.y3 - curve.y2),
  };
}

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function findClosestT(curve, pos) {
  let bestT = 0;
  let best = Infinity;
  for (let i = 0; i <= 40; i++) {
    const t = i / 40;
    const d = dist(bezierPoint(curve, t), pos);
    if (d < best) {
      best = d;
      bestT = t;
    }
  }
  let lo = Math.max(0, bestT - 1 / 40);
  let hi = Math.min(1, bestT + 1 / 40);
  for (let i = 0; i < 16; i++) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    if (dist(bezierPoint(curve, m1), pos) < dist(bezierPoint(curve, m2), pos)) hi = m2;
    else lo = m1;
  }
  return (lo + hi) / 2;
}

function remainingLength(curve, fromT) {
  let length = 0;
  let prev = bezierPoint(curve, fromT);
  for (let i = 1; i <= 30; i++) {
    const t = fromT + (1 - fromT) * i / 30;
    const curr = bezierPoint(curve, t);
    length += dist(curr, prev);
    prev = curr;
  }
  return length;
}

function lerpHeading(start, end, t) {
  return wrapPi(start + wrapPi(end - start) * t);
}

function fieldToRobot(fx, fy, heading) {
  const c = Math.cos(heading);
  const s = Math.sin(heading);
  return { x: fx * c + fy * s, y: -fx * s + fy * c };
}

function rotate(fx, fy, heading) {
  const c = Math.cos(heading);
  const s = Math.sin(heading);
  return { x: fx * c - fy * s, y: fx * s + fy * c };
}

export function fit(samples) {
  const m = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  for (const s of samples) {
    const row = [1, s[1], s[2], s[0]];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 4; j++) m[i][j] += row[i] * row[j];
    }
  }
  const det = (a, b, c) =>
    m[0][a] * (m[1][b] * m[2][c] - m[1][c] * m[2][b])
    - m[0][b] * (m[1][a] * m[2][c] - m[1][c] * m[2][a])
    + m[0][c] * (m[1][a] * m[2][b] - m[1][b] * m[2][a]);
  const d = det(0, 1, 2);
  if (samples.length < 10 || Math.abs(d) < 1e-9) return [0, 0, 0, 0];
  const kS = Math.max(0, det(3, 1, 2) / d);
  const kV = det(0, 3, 2) / d;
  const kA = det(0, 1, 3) / d;
  const mean = m[0][3] / samples.length;
  let residual = 0;
  let total = 0;
  for (const s of samples) {
    residual += (s[0] - kS - kV * s[1] - kA * s[2]) ** 2;
    total += (s[0] - mean) ** 2;
  }
  return [kS, kV, kA, total > 1e-12 ? 1 - residual / total : 0];
}

export function headingGains(turn, maxAngVel) {
  const kP = turn[2] * TUNE.HEADING_RESPONSE * TUNE.HEADING_RESPONSE;
  const kD = Math.sqrt(turn[1] * turn[1] + 2 * turn[2] * kP) - turn[1];
  return [kP / maxAngVel, kD / maxAngVel, turn[0] / maxAngVel];
}

function crossTrackKp(fitRow) {
  return ((fitRow[1] / (2 * TUNE.CROSS_TRACK_DAMPING)) ** 2) / fitRow[2];
}

export function driveGains(forward, strafe) {
  const velKp = Math.max(0, forward[2] / TUNE.VEL_RESPONSE_SEC - forward[1]);
  return [forward[1], forward[0], velKp, Math.min(crossTrackKp(forward), crossTrackKp(strafe))];
}

function roundGain(value) {
  return Math.round(value * 1e5) / 1e5;
}

export function gainsFromTune(tune) {
  return {
    velKv: roundGain(tune.tuned[0]),
    velKs: roundGain(tune.tuned[1]),
    velKp: roundGain(tune.tuned[2]),
    crossTrackKp: roundGain(tune.tuned[3]),
    headingkP: roundGain(tune.tuned[4]),
    headingkD: roundGain(tune.tuned[5]),
    headingkF: roundGain(tune.tuned[6]),
  };
}

function fitGood(row) {
  return row[1] > 0 && row[2] > 0 && row[3] >= TUNE.MIN_R_SQUARED;
}

export function createTune(oldGains) {
  return {
    step: 'SPIN',
    note: 'spinning in place to check Pinpoint offsets',
    phase: 'run',
    time: 0,
    run: 0,
    axis: 'TURN',
    samples: [],
    travel: 0,
    windowStart: 0,
    windowTravel: 0,
    windowSpeed: 0,
    lastSpeed: 0,
    holdHeading: 0,
    startX: 0,
    startY: 0,
    spinAngle: 0,
    spinForward: 0,
    spinLeft: 0,
    lastHeading: 0,
    lastX: 0,
    lastY: 0,
    spin: [0, 0, 0],
    turn: [0, 0, 0, 0],
    forward: [0, 0, 0, 0],
    strafe: [0, 0, 0, 0],
    heading: [0, 0, 0],
    old: [
      oldGains.velKv, oldGains.velKs, oldGains.velKp, oldGains.crossTrackKp,
      oldGains.headingkP, oldGains.headingkD, oldGains.headingkF,
    ],
    tuned: [0, 0, 0, 0, 0, 0, 0],
    activeGains: { ...oldGains },
    oldScore: null,
    newScore: null,
    path: null,
    pathIndex: 0,
    pathTime: 0,
    entryHeading: 0,
    score: [0, 0, 0, 0],
    leftLane: false,
    trail: [],
    fault: '',
  };
}

function beginMeasure(tune, robot, axis) {
  const pose = robotPose(robot);
  tune.axis = axis;
  tune.phase = 'run';
  tune.time = 0;
  tune.run = 0;
  tune.samples = [];
  tune.travel = 0;
  tune.windowStart = 0;
  tune.windowTravel = 0;
  tune.windowSpeed = 0;
  tune.lastSpeed = 0;
  tune.holdHeading = pose.heading;
  tune.startX = pose.x;
  tune.startY = pose.y;
  tune.note = `${axis.toLowerCase()} run 1`;
}

function beginCoast(tune) {
  tune.phase = 'coast';
  tune.time = 0;
}

function startPathTest(tune, robot, gains, label) {
  resetRobot(robot, 0, 0, 0);
  tune.activeGains = {
    velKv: gains[0],
    velKs: gains[1],
    velKp: gains[2],
    crossTrackKp: gains[3],
    headingkP: gains[4],
    headingkD: gains[5],
    headingkF: gains[6],
  };
  tune.pathIndex = 0;
  tune.pathTime = 0;
  tune.entryHeading = 0;
  tune.score = [0, 0, 0, 0];
  tune.leftLane = false;
  tune.trail = [];
  tune.phase = 'run';
  tune.time = 0;
  tune.note = label;
  tune.path = pathCurves()[0];
}

function pathCurves() {
  return [
    { x0: 0, y0: 0, x1: 16, y1: 10, x2: 32, y2: -10, x3: 48, y3: 0, endHeading: Math.PI / 2 },
    { x0: 48, y0: 0, x1: 32, y1: -10, x2: 16, y2: 10, x3: 0, y3: 0, endHeading: 0 },
  ];
}

function followCommand(robot, tune) {
  const pose = robotPose(robot);
  const curve = tune.path;
  const closestT = findClosestT(curve, pose);
  const closest = bezierPoint(curve, closestT);
  const end = { x: curve.x3, y: curve.y3 };
  const toEnd = { x: end.x - pose.x, y: end.y - pose.y };
  const headingError = Math.abs(wrapPi(tune.targetHeading - pose.heading));
  const inPos = Math.hypot(toEnd.x, toEnd.y) <= TUNE.DIST_TOL;
  const inHead = headingError < (TUNE.HEADING_TOL_DEG * Math.PI) / 180;
  const endTan = bezierDeriv(curve, 1);
  const passed = endTan.x * toEnd.x + endTan.y * toEnd.y < 0;
  const timedOut = tune.pathTime > TUNE.MAX_TIME;
  const reached = timedOut || passed || (inPos && inHead);

  const targetHeading = closestT >= 0.8
    ? curve.endHeading
    : lerpHeading(tune.entryHeading, curve.endHeading, closestT / 0.8);
  tune.targetHeading = targetHeading;
  tune.closest = closest;

  if (reached) {
    return { done: true, cmd: { vx: 0, vy: 0, omega: 0 } };
  }

  let remaining = Math.max(remainingLength(curve, closestT), Math.hypot(toEnd.x, toEnd.y));
  if (closestT >= 1 - 1e-3) {
    const tan = bezierDeriv(curve, closestT);
    const n = Math.hypot(tan.x, tan.y) || 1;
    remaining = (toEnd.x * tan.x + toEnd.y * tan.y) / n;
  }

  const tangent = bezierDeriv(curve, closestT);
  const tn = Math.hypot(tangent.x, tangent.y) || 1;
  const tx = tangent.x / tn;
  const ty = tangent.y / tn;
  const px = -ty;
  const py = tx;
  const cruise = TUNE.TEST_CRUISE_VEL;
  const decel = 40;
  const targetVel = Math.sign(remaining) * Math.max(0, Math.min(cruise, Math.sqrt(Math.max(0, 2 * decel * Math.abs(remaining)))));
  const fieldVel = rotate(robot.vx, robot.vy, pose.heading);
  const actualVel = fieldVel.x * tx + fieldVel.y * ty;
  const g = tune.activeGains;
  let tangential = g.velKv * targetVel + g.velKp * (targetVel - actualVel);
  if (Math.abs(tangential) > 1e-3) tangential += Math.sign(tangential) * g.velKs;
  tangential = clip(tangential, -1, 1);
  const cross = (pose.x - closest.x) * px + (pose.y - closest.y) * py;
  const fx = tx * tangential + px * (-g.crossTrackKp * cross);
  const fy = ty * tangential + py * (-g.crossTrackKp * cross);
  const robotLin = fieldToRobot(fx, fy, pose.heading);

  const err = wrapPi(targetHeading - pose.heading);
  let rot = err * g.headingkP - g.headingkD * robot.omega;
  if (g.headingkF !== 0 && Math.abs(err) > (2 * Math.PI) / 180) rot += Math.sign(err) * g.headingkF;
  rot = clip(rot, -1, 1);

  tune.score[0] += (closest.x - pose.x) ** 2 + (closest.y - pose.y) ** 2;
  tune.score[1] += wrapPi(targetHeading - pose.heading) ** 2;
  tune.score[2] += 1;
  tune.trail.push({ x: pose.x, y: pose.y });
  if (tune.trail.length > 400) tune.trail.shift();

  return {
    done: false,
    cmd: { vx: robotLin.x, vy: robotLin.y, omega: rot * DEFAULT_FOLLOWER_PLANT.maxAngVel },
  };
}

function finishFit(tune, key) {
  const row = fit(tune.samples);
  tune[key] = row;
  if (!fitGood(row)) {
    tune.step = 'FAULT';
    tune.fault = `${key} fit failed: kS ${row[0].toFixed(4)}, kV ${row[1].toFixed(5)}, kA ${row[2].toFixed(5)}, R² ${row[3].toFixed(3)}`;
    tune.note = tune.fault;
    return false;
  }
  return true;
}

function scoreFrom(tune) {
  if (tune.leftLane || tune.score[2] <= 0) {
    return { pathErr: Infinity, headingErr: Infinity, time: NaN, leftLane: true };
  }
  return {
    pathErr: Math.sqrt(tune.score[0] / tune.score[2]),
    headingErr: (Math.sqrt(tune.score[1] / tune.score[2]) * 180) / Math.PI,
    time: tune.score[3],
    leftLane: false,
  };
}

export function stepTune(tune, robot, plant, dt) {
  if (tune.step === 'DONE' || tune.step === 'FAULT' || tune.step === 'IDLE') {
    return { vx: 0, vy: 0, omega: 0 };
  }

  const pose = robotPose(robot);
  tune.time += dt;

  if (tune.phase === 'coast') {
    if (tune.time >= TUNE.STOP_SEC) {
      if (tune.step === 'SPIN') {
        const turns = tune.spin[2];
        const offset = Math.hypot(tune.spin[0], tune.spin[1]);
        if (turns < 1) {
          tune.step = 'FAULT';
          tune.fault = 'robot barely turned or drifted out of the lane';
          tune.note = tune.fault;
        } else if (offset > TUNE.MAX_OFFSET_ERROR_IN) {
          tune.step = 'FAULT';
          tune.fault = `pod offsets off by ${tune.spin[0].toFixed(2)}, ${tune.spin[1].toFixed(2)} in`;
          tune.note = tune.fault;
        } else {
          resetRobot(robot, 0, 0, 0);
          tune.step = 'TURN';
          beginMeasure(tune, robot, 'TURN');
        }
      } else if (tune.step === 'TURN' || tune.step === 'FORWARD' || tune.step === 'STRAFE') {
        const axis = tune.axis;
        tune.run += 1;
        if (tune.run >= 2 * TUNE.POWER_STEPS) {
          if (axis === 'TURN') {
            if (!finishFit(tune, 'turn')) return { vx: 0, vy: 0, omega: 0 };
            tune.heading = headingGains(tune.turn, plant.maxAngVel);
            resetRobot(robot, -20, 0, 0);
            tune.step = 'FORWARD';
            beginMeasure(tune, robot, 'FORWARD');
          } else if (axis === 'FORWARD') {
            if (!finishFit(tune, 'forward')) return { vx: 0, vy: 0, omega: 0 };
            resetRobot(robot, -20, 0, -Math.PI / 2);
            tune.step = 'STRAFE';
            beginMeasure(tune, robot, 'STRAFE');
          } else {
            if (!finishFit(tune, 'strafe')) return { vx: 0, vy: 0, omega: 0 };
            const translation = driveGains(tune.forward, tune.strafe);
            tune.tuned = [...translation, ...tune.heading];
            tune.step = 'TEST_OLD';
            startPathTest(tune, robot, tune.old, 'testing old gains');
          }
        } else {
          tune.phase = 'run';
          tune.time = 0;
          tune.travel = 0;
          tune.windowStart = 0;
          tune.windowTravel = 0;
          tune.windowSpeed = 0;
          tune.lastSpeed = 0;
          tune.note = `${axis.toLowerCase()} run ${tune.run + 1}`;
        }
      } else if (tune.step === 'TEST_OLD' || tune.step === 'TEST_NEW') {
        if (tune.pathIndex === 0) {
          tune.pathIndex = 1;
          tune.path = pathCurves()[1];
          tune.entryHeading = robotPose(robot).heading;
          tune.pathTime = 0;
          tune.phase = 'run';
          tune.time = 0;
        } else if (tune.step === 'TEST_OLD') {
          tune.oldScore = scoreFrom(tune);
          tune.step = 'TEST_NEW';
          startPathTest(tune, robot, tune.tuned, 'testing new gains');
        } else {
          tune.newScore = scoreFrom(tune);
          tune.step = 'DONE';
          tune.note = 'compare old vs new, then copy the gains you want';
        }
      }
    }
    return { vx: 0, vy: 0, omega: 0 };
  }

  if (tune.step === 'SPIN') {
    const turned = wrapPi(pose.heading - tune.lastHeading);
    const dx = pose.x - tune.lastX;
    const dy = pose.y - tune.lastY;
    const mid = tune.lastHeading + turned / 2;
    const moved = fieldToRobot(dx, dy, mid);
    if (tune.time > dt) {
      tune.spinAngle += turned;
      tune.spinForward += moved.x;
      tune.spinLeft += moved.y;
    }
    tune.lastHeading = pose.heading;
    tune.lastX = pose.x;
    tune.lastY = pose.y;
    tune.note = `spin check · ${(Math.abs(tune.spinAngle) / (2 * Math.PI)).toFixed(1)} / ${TUNE.SPIN_TURNS} turns`;
    const drifted = Math.hypot(pose.x - tune.startX, pose.y - tune.startY) >= TUNE.MAX_DRIFT_IN;
    if (Math.abs(tune.spinAngle) >= TUNE.SPIN_TURNS * 2 * Math.PI || tune.time >= TUNE.MAX_SPIN_SEC || drifted) {
      const angle = tune.spinAngle || 1e-6;
      tune.spin = [tune.spinForward / angle, tune.spinLeft / angle, Math.abs(tune.spinAngle) / (2 * Math.PI)];
      beginCoast(tune);
    }
    return { vx: 0, vy: 0, omega: TUNE.SPIN_POWER };
  }

  if (tune.step === 'TURN' || tune.step === 'FORWARD' || tune.step === 'STRAFE') {
    const axis = tune.axis;
    const direction = tune.run % 2 === 0 ? 1 : -1;
    const power = TUNE.MIN_POWER + (TUNE.MAX_POWER - TUNE.MIN_POWER) * Math.floor(tune.run / 2) / Math.max(1, TUNE.POWER_STEPS - 1);
    const speed = direction * (axis === 'TURN' ? robot.omega : axis === 'FORWARD' ? robot.vx : robot.vy);
    tune.travel += speed * dt;
    if (tune.time - tune.windowStart >= TUNE.WINDOW_SEC) {
      const minSpeed = axis === 'TURN' ? TUNE.MIN_SPEED_RAD : TUNE.MIN_SPEED_IN;
      if (tune.windowSpeed > minSpeed) {
        tune.samples.push([
          power,
          (tune.travel - tune.windowTravel) / (tune.time - tune.windowStart),
          (speed - tune.windowSpeed) / (tune.time - tune.windowStart),
        ]);
      }
      tune.windowStart = tune.time;
      tune.windowTravel = travelSafe(tune);
      tune.windowSpeed = speed;
    }

    const moved = fieldToRobot(pose.x - tune.startX, pose.y - tune.startY, tune.holdHeading);
    const drift = axis === 'TURN' ? Math.hypot(moved.x, moved.y) : axis === 'FORWARD' ? moved.y : moved.x;
    const limit = axis === 'TURN' ? TUNE.TRAVEL_RAD : TUNE.TRAVEL_IN;
    if (Math.abs(drift) > TUNE.MAX_DRIFT_IN) {
      tune.step = 'FAULT';
      tune.fault = `${axis.toLowerCase()} drifted out of the lane`;
      tune.note = tune.fault;
      return { vx: 0, vy: 0, omega: 0 };
    }
    if (Math.abs(tune.travel) >= limit || tune.time >= TUNE.MAX_RUN_SEC) {
      beginCoast(tune);
      return { vx: 0, vy: 0, omega: 0 };
    }

    const error = wrapPi(tune.holdHeading - pose.heading);
    const hold = clip(plant.maxAngVel * (tune.heading[0] * error - tune.heading[1] * robot.omega), -0.3, 0.3);
    const signed = direction * power;
    return {
      vx: axis === 'FORWARD' ? signed : 0,
      vy: axis === 'STRAFE' ? signed : 0,
      omega: axis === 'TURN' ? signed : hold,
    };
  }

  if (tune.step === 'TEST_OLD' || tune.step === 'TEST_NEW') {
    tune.pathTime += dt;
    if (Math.abs(pose.y) > TUNE.MAX_DRIFT_IN) {
      tune.leftLane = true;
      beginCoast(tune);
      return { vx: 0, vy: 0, omega: 0 };
    }
    const follow = followCommand(robot, tune);
    tune.score[3] += dt;
    if (follow.done) {
      beginCoast(tune);
      return { vx: 0, vy: 0, omega: 0 };
    }
    return follow.cmd;
  }

  return { vx: 0, vy: 0, omega: 0 };
}

function travelSafe(tune) {
  return tune.travel;
}

export function startTune(robot, gains) {
  resetRobot(robot, 0, 0, 0);
  const tune = createTune(gains);
  tune.lastHeading = 0;
  tune.lastX = 0;
  tune.lastY = 0;
  tune.startX = 0;
  tune.startY = 0;
  return tune;
}

export function formatGains(gains) {
  return [
    `velKv = ${gains.velKv.toFixed(5)};`,
    `velKs = ${gains.velKs.toFixed(5)};`,
    `velKp = ${gains.velKp.toFixed(5)};`,
    `crossTrackKp = ${gains.crossTrackKp.toFixed(5)};`,
    `headingkP = ${gains.headingkP.toFixed(5)};`,
    `headingkD = ${gains.headingkD.toFixed(5)};`,
    `headingkF = ${gains.headingkF.toFixed(5)};`,
  ].join('\n');
}
