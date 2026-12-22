/** Desktop turret visualizer: MotorTurret control law on the TurretTuneSim plant. */

export const TURRET_DT = 0.01;
export const FIELD_HALF = 72;

export const DEFAULT_TURRET_GAINS = {
  kP: 0.012,
  kI: 0.0,
  kD: 0.0006,
  kStatic: 0.22,
  kKinetic: 0.12,
  kV: 0.0016,
  kA: 0.00005,
  kVelPrevent: 0.0005,
  kSDeadbandDeg: 2,
  kSMovingVelDeg: 10,
  integralClampDegSec: 11.46,
  maxPidInputDeg: 40,
  profileMaxSpeedDeg: 400,
  maxReadSpeedDeg: 400,
  profileAccelDeg: 400,
  profileDeccelDeg: 100,
  profileLookAheadDeg: 15,
  dampeningRadiusDeg: 10,
  dampeningFactor: 0.85,
  minAngleDeg: -80,
  maxAngleDeg: 210,
  softStopMarginDeg: 15,
  softStopDecelDeg: 2500,
  enablePid: true,
  enableKs: true,
  enableKv: true,
  enableKa: false,
  enableMotionProfile: true,
  enableGoalRate: true,
  enableVelFeedback: true,
  pidOnly: false,
};

export const DEFAULT_TURRET_PLANT = {
  trueStatic: 0.16,
  trueKinetic: 0.09,
  trueKv: 0.0016,
  trueAccel: 2200,
};

export function clip(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function wrapPi(rad) {
  let a = rad % (2 * Math.PI);
  if (a > Math.PI) a -= 2 * Math.PI;
  if (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

export function createTurretState() {
  return {
    x: 24,
    y: -48,
    heading: Math.atan2(33, -36),
    vx: 0,
    vy: 0,
    yaw: 0,
    angle: 8,
    vel: 0,
    target: 20,
    targetVel: 0,
    power: 0,
    pidPower: 0,
    ksPower: 0,
    kvPower: 0,
    kaPower: 0,
    velFbPower: 0,
    profileVel: 0,
    profileAccel: 0,
    integral: 0,
    lastError: 0,
    pidReady: false,
    errorTrail: new Array(160).fill(0),
    trailAt: 0,
  };
}

function fitToRange(deg, angle, min, max) {
  const candidate = min + ((((deg - min) % 360) + 360) % 360);
  let best = NaN;
  for (let c = candidate; c <= max; c += 360) {
    if (Number.isNaN(best) || Math.abs(c - angle) < Math.abs(best - angle)) best = c;
  }
  if (!Number.isNaN(best)) return best;
  return (candidate - max) <= (min + 360 - candidate) ? max : min;
}

function limitApproach(power, room, vel, outwardPositive, margin, decel) {
  let outward = outwardPositive ? power : -power;
  const outwardVel = outwardPositive ? vel : -vel;
  if (outward <= 0 && outwardVel <= 0) return power;
  if (room <= 0) return outwardPositive ? Math.min(power, 0) : Math.max(power, 0);
  let zone = Math.max(margin, 0);
  if (margin > 0) {
    const stopping = outwardVel > 0 ? (outwardVel * outwardVel) / (2 * Math.max(decel, 1)) : 0;
    zone = Math.max(margin, Math.min(stopping, 3 * margin));
  }
  if (zone > 0 && room < zone && outward > 0) outward *= room / zone;
  return outwardPositive ? Math.min(power, outward) : Math.max(power, -outward);
}

function applySoftStop(power, angle, vel, gains) {
  power = limitApproach(power, gains.maxAngleDeg - angle, vel, true, gains.softStopMarginDeg, gains.softStopDecelDeg);
  power = limitApproach(power, angle - gains.minAngleDeg, vel, false, gains.softStopMarginDeg, gains.softStopDecelDeg);
  return clip(power, -1, 1);
}

function motionProfile(angle, target, gains) {
  const travel = target - angle;
  const direction = Math.sign(travel);
  let distance = Math.max(0, Math.abs(travel) - gains.profileLookAheadDeg);
  const room = direction > 0 ? gains.maxAngleDeg - angle : angle - gains.minAngleDeg;
  distance = Math.min(distance, Math.max(0, room));
  if (distance <= 0 || direction === 0) return [0, 0];
  let speed = Math.sqrt(2 * Math.abs(gains.profileDeccelDeg) * distance);
  const stop = Math.sqrt(2 * Math.max(gains.softStopDecelDeg, 1) * Math.max(0, room));
  speed = Math.min(speed, stop);
  const cap = Math.min(gains.profileMaxSpeedDeg, gains.maxReadSpeedDeg);
  if (speed > cap) return [cap * direction, 0];
  return [speed * direction, Math.abs(gains.profileAccelDeg) * (-direction)];
}

function ksFor(errorDeg, vel, gains) {
  if (Math.abs(errorDeg) <= gains.kSDeadbandDeg) return 0;
  const dir = Math.sign(errorDeg);
  const movingToward = Math.abs(vel) > gains.kSMovingVelDeg && Math.sign(vel) === dir;
  return dir * (movingToward ? gains.kKinetic : gains.kStatic);
}

export function plantStep(state, power, dt, plant, gains) {
  power = clip(power, -1, 1);
  if (Math.abs(state.vel) < 8) {
    if (Math.abs(power) <= plant.trueStatic && Math.abs(state.vel) < 1.5) {
      state.vel = 0;
    } else {
      const resist = plant.trueStatic * Math.sign(power || 1);
      state.vel += (power - resist - plant.trueKv * state.vel) * plant.trueAccel * dt;
    }
  } else {
    const resist = plant.trueKinetic * Math.sign(state.vel);
    state.vel += (power - resist - plant.trueKv * state.vel) * plant.trueAccel * dt;
  }
  state.angle += state.vel * dt;
  if (state.angle > gains.maxAngleDeg) {
    state.angle = gains.maxAngleDeg;
    if (state.vel > 0) state.vel = 0;
  }
  if (state.angle < gains.minAngleDeg) {
    state.angle = gains.minAngleDeg;
    if (state.vel < 0) state.vel = 0;
  }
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
  state.yaw += (spin * 1.4 - state.yaw) * Math.min(1, dt * 18);

  const nextX = clip(state.x + state.vx * dt, -FIELD_HALF + 16, FIELD_HALF - 16);
  const nextY = clip(state.y + state.vy * dt, -FIELD_HALF + 16, FIELD_HALF - 16);
  if (nextX !== state.x + state.vx * dt) state.vx = 0;
  if (nextY !== state.y + state.vy * dt) state.vy = 0;
  state.x = nextX;
  state.y = nextY;
  state.heading += state.yaw * dt;
}

function commandTurret(state, gains, dt) {
  const error = state.target - state.angle;
  state.pidPower = 0;
  state.ksPower = 0;
  state.kvPower = 0;
  state.kaPower = 0;
  state.velFbPower = 0;

  if (gains.pidOnly) {
    const clipped = clip(error, -gains.maxPidInputDeg, gains.maxPidInputDeg);
    if (!state.pidReady) {
      state.lastError = clipped;
      state.pidReady = true;
    }
    state.integral = clip(state.integral + clipped * dt, -gains.integralClampDegSec, gains.integralClampDegSec);
    const derivative = (clipped - state.lastError) / dt;
    state.lastError = clipped;
    state.pidPower = clip(gains.kP * clipped + gains.kI * state.integral + gains.kD * derivative, -1, 1);
    state.ksPower = gains.enableKs ? ksFor(error, state.vel, gains) : 0;
    state.kvPower = gains.enableKv ? gains.kV * state.targetVel : 0;
    state.profileVel = 0;
    state.profileAccel = 0;
  } else {
    const profile = gains.enableMotionProfile ? motionProfile(state.angle, state.target, gains) : [0, 0];
    state.profileVel = profile[0];
    state.profileAccel = profile[1];
    let ffVel = state.profileVel;
    const ffAccel = state.profileAccel;
    if (gains.enableGoalRate) ffVel += state.targetVel;

    if (gains.enablePid) {
      const clipped = clip(error, -gains.maxPidInputDeg, gains.maxPidInputDeg);
      if (!state.pidReady) {
        state.lastError = clipped;
        state.pidReady = true;
      }
      state.integral = clip(state.integral + clipped * dt, -gains.integralClampDegSec, gains.integralClampDegSec);
      const derivative = (clipped - state.lastError) / dt;
      state.lastError = clipped;
      state.pidPower = clip(gains.kP * clipped + gains.kI * state.integral + gains.kD * derivative, -1, 1);
    }
    if (gains.enableKs) {
      state.ksPower = ksFor(error, state.vel, gains);
      if (Math.abs(error) < gains.dampeningRadiusDeg) state.ksPower *= gains.dampeningFactor;
    }
    if (gains.enableKv) state.kvPower = gains.kV * ffVel;
    if (gains.enableKa) state.kaPower = gains.kA * ffAccel;
    if (gains.enableVelFeedback && Math.abs(error) > gains.profileLookAheadDeg) {
      state.velFbPower = gains.kVelPrevent * (ffVel - state.vel);
    }
  }

  let power = state.pidPower + state.ksPower + state.kvPower + state.kaPower + state.velFbPower;
  power = applySoftStop(power, state.angle, state.vel, gains);
  const cap = Math.max(Math.min(gains.profileMaxSpeedDeg, gains.maxReadSpeedDeg), 1);
  if (state.vel > cap && power > 0) power = 0;
  if (state.vel < -cap && power < 0) power = 0;
  state.power = power;
  return power;
}

export function goalRate(rx, ry, rvx, rvy, spin, goalX, goalY) {
  const dx = goalX - rx;
  const dy = goalY - ry;
  const dist2 = dx * dx + dy * dy;
  const trans = dist2 < 1e-6 ? 0 : (dy * rvx - dx * rvy) / dist2;
  return trans - spin;
}

export function desiredTurretDeg(rx, ry, heading, goalX, goalY) {
  return (wrapPi(Math.atan2(goalY - ry, goalX - rx) - heading) * 180) / Math.PI;
}

export function stepTurretSim(state, keys, gains, plant, goal, dt = TURRET_DT) {
  driveRobot(state, keys, dt);

  const fieldVx = state.vx;
  const fieldVy = state.vy;
  const desired = desiredTurretDeg(state.x, state.y, state.heading, goal.x, goal.y);
  state.target = fitToRange(desired, state.angle, gains.minAngleDeg, gains.maxAngleDeg);
  state.targetVel = (goalRate(state.x, state.y, fieldVx, fieldVy, state.yaw, goal.x, goal.y) * 180) / Math.PI;

  const power = commandTurret(state, gains, dt);
  plantStep(state, power, dt, plant, gains);

  state.errorTrail[state.trailAt % state.errorTrail.length] = state.target - state.angle;
  state.trailAt += 1;
  return state;
}
