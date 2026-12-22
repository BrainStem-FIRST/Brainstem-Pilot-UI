/** 2D BioBuzz shooting sim: static aim is tuned; TOF lead is what you test while moving. */

export const SHOOT_DT = 0.01;
export const FIELD_HALF = 72;
/** Parked shots land in the goal. Flight time is distance / this speed. */
export const STATIC_SHOT_SPEED_IN_PER_SEC = 90;

export const DEFAULT_SHOOT_PARAMS = {
  enableTof: false,
  maxTimeOfFlightSec: 2.0,
  alliance: 'blue',
  yPreventionIn: 3,
  posGoalX: -12,
  posGoalY: 15,
  negGoalX: -12,
  negGoalY: -15,
  goalRadiusIn: 3,
};

/** Distance → TOF points. Interpolated the same way as RegressionLookup. */
export const DEFAULT_TOF_LUT = [
  { dist: 40, tof: 0.44 },
  { dist: 50, tof: 0.56 },
  { dist: 60, tof: 0.67 },
  { dist: 75, tof: 0.83 },
];

function sortedLut(points) {
  return [...points]
    .map(p => ({ x: Number(p.dist), y: Number(p.tof) }))
    .filter(p => Number.isFinite(p.x) && Number.isFinite(p.y))
    .sort((a, b) => a.x - b.x);
}

export function lutGet(points, dist) {
  const lut = sortedLut(points);
  if (!lut.length) return 0;
  if (dist <= lut[0].x) return lut[0].y;
  if (dist >= lut[lut.length - 1].x) return lut[lut.length - 1].y;
  for (let i = 1; i < lut.length; i++) {
    if (dist <= lut[i].x) {
      const span = lut[i].x - lut[i - 1].x;
      const t = span === 0 ? 0 : (dist - lut[i - 1].x) / span;
      return lut[i - 1].y + t * (lut[i].y - lut[i - 1].y);
    }
  }
  return lut[lut.length - 1].y;
}

export function clip(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function wrapRads(angle) {
  angle %= 2 * Math.PI;
  if (angle > Math.PI) angle -= 2 * Math.PI;
  if (angle < -Math.PI) angle += 2 * Math.PI;
  return angle;
}

let lastPositiveY = null;

export function resetLaunchZone() {
  lastPositiveY = null;
}

export function goalPose(params, robotY) {
  const positiveY = (lastPositiveY != null && Math.abs(robotY) < params.yPreventionIn)
    ? lastPositiveY
    : robotY >= 0;
  lastPositiveY = positiveY;
  let x = positiveY ? params.posGoalX : params.negGoalX;
  const y = positiveY ? params.posGoalY : params.negGoalY;
  if (params.alliance === 'red') x = -x;
  return { x, y, positiveY };
}

function classifyMiss(ball, miss, goalRadiusIn) {
  if (miss <= goalRadiusIn) return 'hit';
  const speed = Math.hypot(ball.launchVx, ball.launchVy);
  if (speed < 2) return 'miss';
  const along = ((ball.closestX - ball.goal.x) * ball.launchVx + (ball.closestY - ball.goal.y) * ball.launchVy) / speed;
  if (along > 1.5) return 'overshoot';
  if (along < -1.5) return 'undershoot';
  return 'miss';
}

export function calculateTargeting(robot, goal, params, tofLut = DEFAULT_TOF_LUT) {
  const rawDx = goal.x - robot.x;
  const rawDy = goal.y - robot.y;
  const currentDistanceIn = Math.hypot(rawDx, rawDy);
  const staticTof = currentDistanceIn / STATIC_SHOT_SPEED_IN_PER_SEC;
  const lookupTof = lutGet(tofLut, currentDistanceIn);
  const usedTof = params.enableTof
    ? clip(lookupTof, 0.05, params.maxTimeOfFlightSec)
    : 0;

  // Parked / TOF off: aim the muzzle at the goal. Static speed is tuned so that hits.
  // TOF on: choose the muzzle direction so robot velocity plus shot velocity would
  // reach the goal in `usedTof`. A wrong time misses; matching flight time hits.
  let aimDx = rawDx;
  let aimDy = rawDy;
  if (params.enableTof) {
    aimDx = rawDx / usedTof - robot.vx;
    aimDy = rawDy / usedTof - robot.vy;
  }

  const targetTurretAngleRad = wrapRads(Math.atan2(aimDy, aimDx) - robot.heading);
  const fieldAim = robot.heading + targetTurretAngleRad;
  const aimLen = Math.max(currentDistanceIn, 1);
  return {
    currentDistanceIn,
    compensatedDistanceIn: Math.hypot(aimDx, aimDy) * (params.enableTof ? usedTof : 1),
    timeOfFlightSec: usedTof,
    lookupTof,
    staticTof,
    targetTurretAngleRad,
    compensatedGoal: {
      x: robot.x + Math.cos(fieldAim) * aimLen,
      y: robot.y + Math.sin(fieldAim) * aimLen,
    },
    rawGoal: { x: goal.x, y: goal.y },
  };
}

export function createShootState() {
  return {
    x: 24,
    y: -48,
    heading: Math.atan2(33, -36),
    vx: 0,
    vy: 0,
    omega: 0,
    turretDeg: 0,
    ball: null,
    lastShot: null,
    shotCount: 0,
    hitCount: 0,
  };
}

function driveRobot(state, keys, dt) {
  let ax = 0;
  let ay = 0;
  let spin = 0;
  if (keys.ArrowUp || keys.w) ay += 1;
  if (keys.ArrowDown || keys.s) ay -= 1;
  if (keys.ArrowLeft) ax -= 1;
  if (keys.ArrowRight) ax += 1;
  if (keys.d) spin += 1;
  if (keys.a) spin -= 1;

  state.vx += (ax * 42 - state.vx) * Math.min(1, dt * 18);
  state.vy += (ay * 42 - state.vy) * Math.min(1, dt * 18);
  state.omega += (spin * 1.4 - state.omega) * Math.min(1, dt * 18);

  const nextX = clip(state.x + state.vx * dt, -FIELD_HALF + 16, FIELD_HALF - 16);
  const nextY = clip(state.y + state.vy * dt, -FIELD_HALF + 16, FIELD_HALF - 16);
  if (nextX !== state.x + state.vx * dt) state.vx = 0;
  if (nextY !== state.y + state.vy * dt) state.vy = 0;
  state.x = nextX;
  state.y = nextY;
  state.heading += state.omega * dt;
}

export function fireShot(state, targeting) {
  const turretField = state.heading + targeting.targetTurretAngleRad;
  const speed = STATIC_SHOT_SPEED_IN_PER_SEC;
  state.ball = {
    x: state.x,
    y: state.y,
    vx: state.vx + speed * Math.cos(turretField),
    vy: state.vy + speed * Math.sin(turretField),
    age: 0,
    tof: targeting.timeOfFlightSec,
    staticTof: targeting.staticTof,
    goal: { ...targeting.rawGoal },
    compensatedGoal: { ...targeting.compensatedGoal },
    launchX: state.x,
    launchY: state.y,
    launchVx: state.vx,
    launchVy: state.vy,
    usedTof: targeting.timeOfFlightSec > 0,
    closestMiss: Infinity,
    closestTime: 0,
    closestX: state.x,
    closestY: state.y,
    prevDist: Math.hypot(targeting.rawGoal.x - state.x, targeting.rawGoal.y - state.y),
  };
}

function finishShot(state, params) {
  const ball = state.ball;
  const miss = Number.isFinite(ball.closestMiss) ? ball.closestMiss : Math.hypot(ball.x - ball.goal.x, ball.y - ball.goal.y);
  const result = classifyMiss(ball, miss, params.goalRadiusIn);
  const hit = result === 'hit';
  state.shotCount += 1;
  if (hit) state.hitCount += 1;
  state.lastShot = {
    missIn: miss,
    hit,
    result,
    landX: ball.closestX ?? ball.x,
    landY: ball.closestY ?? ball.y,
    goal: ball.goal,
    tof: ball.tof,
    staticTof: ball.staticTof,
    usedTof: ball.usedTof,
    flight: ball.closestTime ?? ball.age,
    tofError: (ball.closestTime ?? ball.age) - (ball.usedTof ? ball.tof : ball.staticTof),
  };
  state.ball = null;
}

export function stepShootSim(state, keys, params, tofLut = DEFAULT_TOF_LUT, dt = SHOOT_DT) {
  driveRobot(state, keys, dt);
  const goal = goalPose(params, state.y);
  const targeting = calculateTargeting(state, goal, params, tofLut);
  state.turretDeg = (targeting.targetTurretAngleRad * 180) / Math.PI;

  if (state.ball) {
    const ball = state.ball;
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    ball.age += dt;
    const dist = Math.hypot(ball.x - ball.goal.x, ball.y - ball.goal.y);
    if (dist < ball.closestMiss) {
      ball.closestMiss = dist;
      ball.closestTime = ball.age;
      ball.closestX = ball.x;
      ball.closestY = ball.y;
    }
    const movingAway = dist > ball.prevDist + 1e-6;
    ball.prevDist = dist;
    if ((movingAway && ball.age > 0.05) || ball.age >= params.maxTimeOfFlightSec) {
      finishShot(state, params);
    }
  }

  return { goal, targeting };
}
