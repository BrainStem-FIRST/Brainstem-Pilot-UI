/** Port of TurretTuneSim.Tuner: parked gain search, then drive-and-track. */

import { clip, wrapPi, plantStep, TURRET_DT } from './turretSim.js';

const STEPS = ['DIRECTION', 'STATIC', 'SYSID', 'DAMP', 'KV', 'PROFILE', 'KA', 'PID', 'DRIVE', 'TRACK', 'DONE', 'FAULT'];

export function createAutoTune(gains) {
  return {
    step: 'DIRECTION',
    note: 'checking that positive power raises the angle',
    target: 0,
    applied: 0,
    kStatic: 0.05,
    kKinetic: 0,
    kV: 0,
    kA: 0,
    kP: 0.0001,
    kD: 0,
    dampeningFactor: 0.4,
    dampeningRadius: 10,
    profileMaxSpeed: 400,
    profileAccel: 800,
    profileDecel: 100,
    profileLookAhead: 15,
    trackPerDeg: 24,
    enableKs: true,
    enableKv: false,
    enableKa: false,
    enablePid: false,
    enableProfile: false,
    enableGoalRate: false,
    integral: 0,
    lastPidError: 0,
    pidReady: false,
    dir: 1,
    phaseTime: 0,
    moved: 0,
    dirPower: 0.2,
    dirBumps: 0,
    staticSawMotion: false,
    staticReversals: 0,
    staticLastVel: 0,
    points: [],
    sweep: 0,
    sinceReverse: 0,
    recording: false,
    recStartAngle: 0,
    recStartTime: 0,
    recLastAngle: 0,
    recLastTime: 0,
    sweepClock: 0,
    moveLive: false,
    moveTime: 0,
    moveSign: 1,
    peakPast: 0,
    endPast: 0,
    cruiseMeas: 0,
    cruiseCmd: 0,
    cruiseN: 0,
    flips: 0,
    lastErrSign: 0,
    nearTime: 0,
    errAtCheck: 0,
    sawStallCheck: false,
    attempts: 0,
    driveTime: 0,
    trackTime: 0,
    errSum: 0,
    absErrSum: 0,
    peakAbs: 0,
    caughtGoal: false,
    trackN: 0,
    trackNudges: 0,
    goodTime: 0,
    rateHold: 0,
    targetVelDeg: 0,
    minAngle: gains.minAngleDeg,
    maxAngle: gains.maxAngleDeg,
    margin: gains.softStopMarginDeg,
  };
}

function round(value, digits) {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

export function tunerGains(tuner, base) {
  return {
    ...base,
    kStatic: round(tuner.kStatic, 3),
    kKinetic: round(tuner.kKinetic, 3),
    kV: round(tuner.kV, 5),
    kA: round(tuner.kA, 5),
    kP: round(tuner.kP, 5),
    kD: round(tuner.kD, 5),
    dampeningFactor: round(tuner.dampeningFactor, 2),
    dampeningRadiusDeg: tuner.dampeningRadius,
    profileMaxSpeedDeg: tuner.profileMaxSpeed,
    profileAccelDeg: tuner.profileAccel,
    profileDeccelDeg: tuner.profileDecel,
    profileLookAheadDeg: tuner.profileLookAhead,
    kSDeadbandDeg: 5,
    enableKs: true,
    enableKv: tuner.kV > 0,
    enableKa: tuner.enableKa,
    enablePid: tuner.kP > 0,
    enableMotionProfile: true,
    enableGoalRate: true,
    enableVelFeedback: true,
    pidOnly: false,
  };
}

function limitApproach(power, room, vel, outwardPositive, margin) {
  let outward = outwardPositive ? power : -power;
  const outwardVel = outwardPositive ? vel : -vel;
  if (outward <= 0 && outwardVel <= 0) return power;
  if (room <= 0) return outwardPositive ? Math.min(power, 0) : Math.max(power, 0);
  let zone = margin;
  if (outwardVel > 0) zone = Math.max(margin, Math.min((outwardVel * outwardVel) / (2 * 2500), 3 * margin));
  if (room < zone && outward > 0) outward *= room / zone;
  return outwardPositive ? Math.min(power, outward) : Math.max(power, -outward);
}

function soft(tuner, power, angle, vel) {
  power = limitApproach(power, tuner.maxAngle - angle, vel, true, tuner.margin);
  power = limitApproach(power, angle - tuner.minAngle, vel, false, tuner.margin);
  return clip(power, -1, 1);
}

function farther(tuner, angle) {
  const low = tuner.minAngle + tuner.margin;
  const high = tuner.maxAngle - tuner.margin;
  return (angle - low) > (high - angle) ? low : high;
}

function profile(tuner, angle) {
  const travel = tuner.target - angle;
  const direction = Math.sign(travel);
  let distance = Math.max(0, Math.abs(travel) - tuner.profileLookAhead);
  const room = direction > 0 ? tuner.maxAngle - angle : angle - tuner.minAngle;
  distance = Math.min(distance, Math.max(0, room));
  if (distance <= 0 || direction === 0) return [0, 0];
  let speed = Math.sqrt(2 * Math.abs(tuner.profileDecel) * distance);
  const stop = Math.sqrt(2 * 2500 * Math.max(0, room));
  speed = Math.min(speed, stop);
  if (speed > tuner.profileMaxSpeed) return [tuner.profileMaxSpeed * direction, 0];
  return [speed * direction, Math.abs(tuner.profileAccel) * (-direction)];
}

function command(tuner, angle, vel) {
  const error = tuner.target - angle;
  if (tuner.enableGoalRate) return trackPower(tuner, error, vel);
  const prof = tuner.enableProfile ? profile(tuner, angle) : [0, 0];
  const ffVel = prof[0];
  const ffAcc = prof[1];
  let pidPower = 0;
  if (tuner.enablePid) {
    const clipped = clip(error, -40, 40);
    if (!tuner.pidReady) {
      tuner.lastPidError = clipped;
      tuner.pidReady = true;
    }
    tuner.integral = clip(tuner.integral + clipped * TURRET_DT, -20, 20);
    const derivative = (clipped - tuner.lastPidError) / TURRET_DT;
    tuner.lastPidError = clipped;
    pidPower = clip(tuner.kP * clipped + tuner.kD * derivative, -1, 1);
  }
  let ks = 0;
  if (tuner.enableKs && Math.abs(error) > 5) {
    const movingToward = Math.abs(vel) > 10 && Math.sign(vel) === Math.sign(error);
    ks = Math.sign(error) * (movingToward ? tuner.kKinetic : tuner.kStatic);
    if (Math.abs(error) < tuner.dampeningRadius) ks *= tuner.dampeningFactor;
  }
  const kv = tuner.enableKv ? tuner.kV * ffVel : 0;
  const ka = tuner.enableKa ? tuner.kA * ffAcc : 0;
  const velFb = Math.abs(error) > tuner.profileLookAhead ? 0.0005 * (ffVel - vel) : 0;
  tuner.targetVelDeg = ffVel;
  return clip(pidPower + ks + kv + ka + velFb, -1, 1);
}

function trackPower(tuner, errorDeg, vel) {
  const goalDeg = clip((tuner.rateHold * 180) / Math.PI, -400, 400);
  const targetVel = goalDeg + tuner.trackPerDeg * clip(errorDeg, -15, 15);
  tuner.targetVelDeg = targetVel;
  let ks = 0;
  if (Math.abs(targetVel) > 8) ks = Math.sign(targetVel) * tuner.kKinetic;
  else if (Math.abs(errorDeg) > 5) ks = Math.sign(errorDeg) * tuner.kStatic;
  const kv = tuner.kV * targetVel;
  const velFb = 0.015 * (targetVel - vel);
  const pid = tuner.kP * clip(errorDeg, -40, 40);
  return clip(pid + ks + kv + velFb, -1, 1);
}

function desiredDeg(state, goal) {
  return (wrapPi(Math.atan2(goal.y - state.y, goal.x - state.x) - state.heading) * 180) / Math.PI;
}

function rate(state, goal) {
  const dx = goal.x - state.x;
  const dy = goal.y - state.y;
  const dist2 = dx * dx + dy * dy;
  const trans = dist2 < 1 ? 0 : (dy * state.vx - dx * state.vy) / dist2;
  return trans - state.yaw;
}

function aim(tuner, state, goal) {
  tuner.rateHold = rate(state, goal);
  const desired = desiredDeg(state, goal);
  tuner.target = clip(desired, tuner.minAngle + tuner.margin, tuner.maxAngle - tuner.margin);
}

function fail(tuner, why) {
  tuner.step = 'FAULT';
  tuner.note = why;
  tuner.applied = 0;
}

function nextStep(step) {
  if (step === 'DAMP') return 'KV';
  if (step === 'KV') return 'PROFILE';
  if (step === 'PROFILE') return 'KA';
  if (step === 'KA') return 'PID';
  if (step === 'PID') return 'DRIVE';
  return 'DONE';
}

function enter(tuner, next) {
  tuner.step = next;
  tuner.attempts = 0;
  tuner.moveLive = false;
  tuner.phaseTime = 0;
  tuner.moved = 0;
  tuner.pidReady = false;
  tuner.integral = 0;
  tuner.driveTime = 0;
  tuner.goodTime = 0;
  if (next === 'STATIC') {
    tuner.enableKs = true; tuner.enableKv = false; tuner.enableKa = false; tuner.enablePid = false;
    tuner.enableProfile = false; tuner.enableGoalRate = false;
    tuner.note = 'finding the power that breaks friction';
  } else if (next === 'SYSID') {
    tuner.note = 'open-loop sweeps for kKinetic and kV. Robot stays parked.';
  } else if (next === 'DAMP') {
    tuner.enableKs = true; tuner.enableKv = true; tuner.enableProfile = true;
    tuner.note = 'checking the soft end of the move';
  } else if (next === 'KV') {
    tuner.profileAccel = 2000;
    tuner.profileMaxSpeed = 180;
    tuner.note = 'comparing cruise speed to the profile';
  } else if (next === 'PROFILE') {
    tuner.note = 'shaping decel and look-ahead';
  } else if (next === 'KA') {
    tuner.note = 'kA only acts while the profile is slowing down';
  } else if (next === 'PID') {
    tuner.enablePid = true;
    tuner.note = 'closing the last degrees with kP';
  } else if (next === 'DRIVE') {
    tuner.enableGoalRate = false;
    tuner.note = 'START DRIVING. Strafe with the arrows and spin with A and D.';
  } else if (next === 'TRACK') {
    tuner.enableGoalRate = true;
    tuner.enableProfile = true;
    tuner.note = 'scoring the turret against the goal while you drive';
  } else if (next === 'DONE') {
    tuner.note = 'COMPLETE. Gains are in the boxes. Keep driving to watch tracking.';
  }
}

function tickDirection(tuner, dt, angle, vel) {
  const low = tuner.minAngle + tuner.margin;
  const high = tuner.maxAngle - tuner.margin;
  if (high - low < 40) {
    fail(tuner, 'min/max window is too small');
    return;
  }
  if (tuner.phaseTime === 0) tuner.dir = angle > (low + high) / 2 ? -1 : 1;
  tuner.phaseTime += dt;
  tuner.moved += vel * dt;
  tuner.applied = soft(tuner, tuner.dir * tuner.dirPower, angle, vel);
  if (tuner.moved * tuner.dir > 6) {
    enter(tuner, 'STATIC');
    return;
  }
  if (tuner.moved * tuner.dir < -6) {
    fail(tuner, 'positive power moved the angle the wrong way');
    return;
  }
  if (tuner.phaseTime > 0.55 && Math.abs(tuner.moved) < 3) {
    tuner.phaseTime = 0.01;
    tuner.moved = 0;
    tuner.dirBumps += 1;
    tuner.dirPower = tuner.dirBumps === 1 ? 0.35 : 0.5;
    tuner.note = `no motion yet, trying power ${tuner.dirPower.toFixed(2)}`;
    if (tuner.dirBumps > 2) fail(tuner, 'turret did not move');
  }
}

function tickStatic(tuner, dt, angle, vel) {
  if (!tuner.moveLive) {
    tuner.target = farther(tuner, angle);
    tuner.moveLive = true;
    tuner.phaseTime = 0;
    tuner.moved = 0;
    tuner.staticSawMotion = false;
    tuner.staticReversals = 0;
    tuner.staticLastVel = 0;
    tuner.note = `kStatic ${tuner.kStatic.toFixed(2)} — waiting for a sustained move`;
  }
  tuner.phaseTime += dt;
  const error = tuner.target - angle;
  tuner.applied = Math.abs(error) > 5 ? soft(tuner, Math.sign(error) * tuner.kStatic, angle, vel) : 0;
  if (vel * Math.sign(error === 0 ? 1 : error) > 25) tuner.staticSawMotion = true;
  if (tuner.staticLastVel * vel < 0 && Math.abs(error) < 12) tuner.staticReversals += 1;
  tuner.staticLastVel = vel;
  if (tuner.phaseTime < dt * 1.5) tuner.endPast = angle;
  const travel = Math.abs(angle - tuner.endPast);
  if (tuner.phaseTime < 0.8 && travel < 12) return;
  if (!tuner.staticSawMotion || travel < 8) {
    tuner.kStatic = Math.min(0.45, tuner.kStatic + 0.08);
    tuner.moveLive = false;
    if (tuner.kStatic >= 0.45) fail(tuner, 'kStatic hit its cap and the turret still did not keep moving');
    return;
  }
  if (tuner.staticReversals > 3) tuner.kStatic = Math.max(0.02, tuner.kStatic * 0.6);
  tuner.note = `kStatic ${tuner.kStatic.toFixed(2)} holds a move`;
  enter(tuner, 'SYSID');
}

function powerForSweep(n) {
  return 0.3 + 0.2 * ((Math.floor(n / 2) % 3));
}

function addPoint(tuner, power) {
  const dt = tuner.recLastTime - tuner.recStartTime;
  if (dt < 0.2) return;
  tuner.points.push([Math.abs(power), Math.abs(tuner.recLastAngle - tuner.recStartAngle) / dt]);
}

function fit(tuner) {
  const n = tuner.points.length;
  let sumV = 0; let sumP = 0; let sumVV = 0; let sumVP = 0;
  for (const p of tuner.points) {
    sumP += p[0];
    sumV += p[1];
    sumVV += p[1] * p[1];
    sumVP += p[1] * p[0];
  }
  const denom = n * sumVV - sumV * sumV;
  if (n < 2 || Math.abs(denom) < 1e-6) {
    tuner.kV = 0;
    tuner.kKinetic = 0;
    return;
  }
  tuner.kV = (n * sumVP - sumV * sumP) / denom;
  tuner.kKinetic = (sumP - tuner.kV * sumV) / n;
}

function tickSysid(tuner, dt, angle, vel) {
  const low = tuner.minAngle + tuner.margin;
  const high = tuner.maxAngle - tuner.margin;
  if (tuner.phaseTime === 0 && tuner.sweep === 0 && !tuner.recording) {
    tuner.dir = angle > (low + high) / 2 ? -1 : 1;
    tuner.sinceReverse = 1;
  }
  tuner.phaseTime += dt;
  tuner.sweepClock += dt;
  tuner.sinceReverse += dt;
  let level = powerForSweep(tuner.sweep);
  let reversed = false;
  if (tuner.dir > 0 && angle >= high) { tuner.dir = -1; reversed = true; }
  else if (tuner.dir < 0 && angle <= low) { tuner.dir = 1; reversed = true; }
  if (reversed) {
    if (tuner.recording) addPoint(tuner, level);
    tuner.recording = false;
    tuner.sweep += 1;
    tuner.sinceReverse = 0;
    level = powerForSweep(tuner.sweep);
  }
  tuner.applied = soft(tuner, tuner.dir * level, angle, vel);
  const settled = tuner.sinceReverse >= 0.15;
  const rightWay = vel * tuner.dir >= 30;
  if (settled && angle > low && angle < high && rightWay) {
    if (!tuner.recording) {
      tuner.recording = true;
      tuner.recStartAngle = angle;
      tuner.recStartTime = tuner.sweepClock;
    }
    tuner.recLastAngle = angle;
    tuner.recLastTime = tuner.sweepClock;
  }
  tuner.note = `sysid sweep ${tuner.sweep}  power ${level.toFixed(2)}  points ${tuner.points.length}`;
  let powersSeen = 0;
  const seen = [false, false, false, false];
  for (const p of tuner.points) {
    const band = Math.round((p[0] - 0.3) / 0.2);
    if (band >= 0 && band < 4 && !seen[band]) {
      seen[band] = true;
      powersSeen += 1;
    }
  }
  if ((tuner.points.length >= 4 && powersSeen >= 2) || tuner.sweep >= 10) {
    if (tuner.recording) addPoint(tuner, level);
    fit(tuner);
    if (!(tuner.kV > 0)) {
      fail(tuner, 'sysid could not fit kV. The sweeps never reached two different speeds.');
      return;
    }
    tuner.kKinetic = Math.max(0, tuner.kKinetic);
    tuner.note = `fit kKinetic ${tuner.kKinetic.toFixed(3)}  kV ${tuner.kV.toFixed(5)}`;
    enter(tuner, 'DAMP');
  }
}

function beginMove(tuner, goal) {
  tuner.target = clip(goal, tuner.minAngle + tuner.margin, tuner.maxAngle - tuner.margin);
  tuner.moveLive = true;
  tuner.moveTime = 0;
  tuner.moveSign = 0;
  tuner.sawStallCheck = false;
  tuner.peakPast = 0;
  tuner.endPast = 0;
  tuner.cruiseMeas = 0;
  tuner.cruiseCmd = 0;
  tuner.cruiseN = 0;
  tuner.flips = 0;
  tuner.lastErrSign = 0;
  tuner.nearTime = 0;
  tuner.pidReady = false;
  tuner.integral = 0;
}

function sample(tuner, dt, angle, vel) {
  tuner.moveTime += dt;
  if (tuner.step === 'PID' && !tuner.sawStallCheck && tuner.moveTime >= 0.35) {
    tuner.errAtCheck = Math.abs(tuner.target - angle);
    tuner.sawStallCheck = true;
  }
  if (tuner.moveSign === 0 && Math.abs(tuner.target - angle) > 1) tuner.moveSign = Math.sign(tuner.target - angle);
  if (tuner.moveSign === 0) tuner.moveSign = 1;
  const past = (angle - tuner.target) * tuner.moveSign;
  if (past > tuner.peakPast) tuner.peakPast = past;
  tuner.endPast = past;
  const prof = profile(tuner, angle);
  if (Math.abs(prof[0]) > 0.75 * tuner.profileMaxSpeed && Math.abs(tuner.target - angle) > tuner.profileLookAhead + 8) {
    tuner.cruiseMeas += vel * tuner.moveSign;
    tuner.cruiseCmd += prof[0] * tuner.moveSign;
    tuner.cruiseN += 1;
  }
  const err = tuner.target - angle;
  if (Math.abs(err) < 12 && tuner.moveTime > 0.2) {
    const s = Math.sign(err);
    if (s !== 0 && tuner.lastErrSign !== 0 && s !== tuner.lastErrSign) tuner.flips += 1;
    if (s !== 0) tuner.lastErrSign = s;
  }
  if (Math.abs(err) < 2 && Math.abs(vel) < 30) tuner.nearTime += dt;
  else tuner.nearTime = 0;
}

function moveFinished(tuner, angle, vel) {
  if (tuner.nearTime > 0.25) return true;
  if (tuner.step === 'PID' && tuner.moveTime > 0.7 && tuner.sawStallCheck) {
    const err = Math.abs(tuner.target - angle);
    if (err > 2 && err > tuner.errAtCheck - 0.5) return true;
  }
  return tuner.moveTime > 2.0;
}

function scoreDamp(tuner) {
  if (tuner.peakPast > 3) {
    if (tuner.dampeningFactor > 0.25) tuner.dampeningFactor -= 0.1;
    else tuner.dampeningRadius = Math.min(25, tuner.dampeningRadius + 2);
    tuner.note = `kicked past the target by ${tuner.peakPast.toFixed(1)}, dampening ${tuner.dampeningFactor.toFixed(2)}`;
    return false;
  }
  if (tuner.endPast < -tuner.dampeningRadius) {
    tuner.note = 'short of the dampening zone. Profile and kV own that miss.';
    return true;
  }
  if (tuner.endPast < -3) {
    if (tuner.attempts < 2 && tuner.dampeningFactor < 1) {
      tuner.dampeningFactor = Math.min(1, tuner.dampeningFactor + 0.2);
      tuner.note = `died inside the radius, dampening ${tuner.dampeningFactor.toFixed(2)}`;
      return false;
    }
    tuner.note = 'dampening will not close the rest. Profile and PID will.';
    return true;
  }
  tuner.note = 'dampening holds the end of the move';
  return true;
}

function scoreKv(tuner) {
  if (tuner.cruiseN < 5) {
    tuner.profileMaxSpeed = Math.max(100, tuner.profileMaxSpeed * 0.7);
    tuner.note = `no flat cruise, speed cap now ${tuner.profileMaxSpeed.toFixed(0)}`;
    return false;
  }
  const ratio = tuner.cruiseMeas / tuner.cruiseCmd;
  if (ratio < 0.85) {
    tuner.kV *= 1.8;
    tuner.note = `speed low (${(ratio * 100).toFixed(0)}%), kV ${tuner.kV.toFixed(5)}`;
    return false;
  }
  if (ratio > 1.15) {
    tuner.kV *= 0.6;
    tuner.note = `speed high (${(ratio * 100).toFixed(0)}%), kV ${tuner.kV.toFixed(5)}`;
    return false;
  }
  tuner.note = `cruise matches (${(ratio * 100).toFixed(0)}%)`;
  return true;
}

function scoreProfile(tuner) {
  const kvPower = tuner.kV * tuner.profileMaxSpeed;
  if (kvPower > 0.85) {
    tuner.profileMaxSpeed = Math.max(80, 0.8 / Math.max(tuner.kV, 1e-6));
    tuner.note = `kV * speed was ${kvPower.toFixed(2)}, cap is now ${tuner.profileMaxSpeed.toFixed(0)}`;
    return false;
  }
  if (tuner.peakPast > 6) {
    tuner.profileDecel *= 0.8;
    tuner.profileLookAhead = Math.min(60, tuner.profileLookAhead + 4);
    tuner.note = `overshoot ${tuner.peakPast.toFixed(1)}, decel ${tuner.profileDecel.toFixed(0)}, look ${tuner.profileLookAhead.toFixed(0)}`;
    return false;
  }
  if (tuner.endPast < -6) {
    if (tuner.profileLookAhead > 8) tuner.profileLookAhead -= 4;
    else tuner.profileDecel = Math.min(400, tuner.profileDecel * 1.25);
    tuner.note = `short ${tuner.endPast.toFixed(1)}, decel ${tuner.profileDecel.toFixed(0)}, look ${tuner.profileLookAhead.toFixed(0)}`;
    return tuner.profileLookAhead <= 8 && tuner.profileDecel >= 400 && tuner.endPast > -12;
  }
  tuner.note = 'profile reaches the target';
  return true;
}

function scoreKa(tuner) {
  tuner.enableKa = true;
  if (tuner.peakPast > 4) {
    tuner.kA = Math.min(0.001, tuner.kA + 0.00005);
    tuner.note = `still past the target, kA ${tuner.kA.toFixed(5)}`;
    return false;
  }
  if (tuner.endPast < -4 && tuner.kA > 0) {
    tuner.kA = Math.max(0, tuner.kA - 0.00005);
    tuner.note = `braking early, kA ${tuner.kA.toFixed(5)}`;
    return false;
  }
  if (tuner.kA === 0) tuner.enableKa = false;
  tuner.note = tuner.enableKa ? 'kA is on for the slowdown' : 'slowdown was already fine, kA stays off';
  return true;
}

function scorePid(tuner, angle, vel) {
  tuner.enablePid = true;
  const err = Math.abs(tuner.target - angle);
  if (tuner.flips >= 3) {
    tuner.kP = Math.max(0.0001, tuner.kP * 0.5);
    tuner.kD = tuner.kD === 0 ? 0.0004 : Math.min(0.002, tuner.kD * 2);
    tuner.note = `too hot, backing off. kP ${tuner.kP.toFixed(5)} kD ${tuner.kD.toFixed(5)}`;
    return false;
  }
  if (err <= 5 && Math.abs(vel) < 15 && tuner.kP >= 0.02) {
    tuner.note = 'inside the kS deadband. More kP would only buzz.';
    return true;
  }
  if (err > 2 || Math.abs(vel) > 30) {
    tuner.kP = Math.min(0.02, Math.max(tuner.kP * 4, tuner.kP + 0.002));
    tuner.note = `still ${err.toFixed(1)} deg off, kP ${tuner.kP.toFixed(5)}`;
    return false;
  }
  tuner.note = 'PID holds inside the ready tolerance';
  return true;
}

function tickClosed(tuner, dt, angle, vel) {
  if (!tuner.moveLive) beginMove(tuner, farther(tuner, angle));
  sample(tuner, dt, angle, vel);
  tuner.applied = soft(tuner, command(tuner, angle, vel), angle, vel);
  if (!moveFinished(tuner, angle, vel)) return;
  let pass = true;
  if (tuner.step === 'DAMP') pass = scoreDamp(tuner);
  else if (tuner.step === 'KV') pass = scoreKv(tuner);
  else if (tuner.step === 'PROFILE') pass = scoreProfile(tuner);
  else if (tuner.step === 'KA') pass = scoreKa(tuner);
  else if (tuner.step === 'PID') pass = scorePid(tuner, angle, vel);
  if (pass) {
    enter(tuner, nextStep(tuner.step));
    return;
  }
  tuner.attempts += 1;
  const cap = tuner.step === 'PID' ? 10 : 6;
  if (tuner.attempts >= cap) {
    fail(tuner, `${tuner.step} did not pass. Last check: ${tuner.note}`);
    return;
  }
  beginMove(tuner, farther(tuner, angle));
}

function tickDrive(tuner, dt, angle, vel, moving) {
  if (tuner.phaseTime === 0) tuner.target = angle;
  tuner.phaseTime += dt;
  tuner.applied = soft(tuner, command(tuner, angle, vel), angle, vel);
  tuner.note = 'START DRIVING. Strafe with the arrows and spin with A and D.';
  tuner.driveTime = moving ? tuner.driveTime + dt : 0;
  if (tuner.driveTime > 1.0) enter(tuner, 'TRACK');
}

function tickTrack(tuner, dt, angle, vel, state, goal, moving) {
  aim(tuner, state, goal);
  tuner.applied = soft(tuner, command(tuner, angle, vel), angle, vel);
  if (!moving) {
    tuner.note = 'keep driving so tracking can be scored';
    tuner.goodTime = 0;
    return;
  }
  const desired = desiredDeg(state, goal);
  if (desired < tuner.minAngle + tuner.margin || desired > tuner.maxAngle - tuner.margin) {
    tuner.note = 'goal is outside the turret limits from here';
    tuner.goodTime = 0;
    return;
  }
  if (!tuner.caughtGoal && Math.abs(angle - tuner.target) > 20) {
    tuner.note = 'slewing onto the goal';
    return;
  }
  tuner.caughtGoal = true;
  const err = angle - desired;
  tuner.trackTime += dt;
  tuner.errSum += err;
  tuner.absErrSum += Math.abs(err);
  tuner.peakAbs = Math.max(tuner.peakAbs, Math.abs(err));
  tuner.trackN += 1;
  tuner.note = `error ${err.toFixed(1)}  target vel ${tuner.targetVelDeg.toFixed(0)} deg/s`;
  if (tuner.trackTime < 2.0 || tuner.trackN < 20) return;
  const meanAbs = tuner.absErrSum / tuner.trackN;
  if (meanAbs < 3 && tuner.peakAbs < 3) {
    tuner.note = `tracking held, mean ${meanAbs.toFixed(1)} peak ${tuner.peakAbs.toFixed(1)}`;
    enter(tuner, 'DONE');
    return;
  }
  if (tuner.peakAbs > 3 && tuner.trackPerDeg < 28 && tuner.trackNudges < 6) {
    tuner.trackPerDeg += 3;
    tuner.trackNudges += 1;
    tuner.note = `peak ${tuner.peakAbs.toFixed(1)}, track gain now ${tuner.trackPerDeg.toFixed(0)} deg/s per deg`;
  }
  tuner.trackTime = 0;
  tuner.errSum = 0;
  tuner.absErrSum = 0;
  tuner.peakAbs = 0;
  tuner.trackN = 0;
}

export function updateAutoTune(tuner, dt, state, goal) {
  const angle = state.angle;
  const vel = state.vel;
  if (tuner.step === 'FAULT' || tuner.step === 'DONE') {
    if (tuner.step === 'DONE') {
      aim(tuner, state, goal);
      tuner.applied = command(tuner, angle, vel);
    } else {
      tuner.applied = 0;
    }
    return tuner.applied;
  }
  const moving = Math.hypot(state.vx, state.vy) > 6 || Math.abs(state.yaw) > 0.35;
  if (STEPS.indexOf(tuner.step) < STEPS.indexOf('DRIVE') && moving) {
    tuner.note = 'stop driving — this step needs the robot parked';
    tuner.applied = 0;
    return 0;
  }
  if (tuner.step === 'DIRECTION') tickDirection(tuner, dt, angle, vel);
  else if (tuner.step === 'STATIC') tickStatic(tuner, dt, angle, vel);
  else if (tuner.step === 'SYSID') tickSysid(tuner, dt, angle, vel);
  else if (tuner.step === 'DRIVE') tickDrive(tuner, dt, angle, vel, moving);
  else if (tuner.step === 'TRACK') tickTrack(tuner, dt, angle, vel, state, goal, moving);
  else tickClosed(tuner, dt, angle, vel);
  if (angle > tuner.maxAngle + 0.5 || angle < tuner.minAngle - 0.5) {
    fail(tuner, 'angle left the min/max limits');
    return 0;
  }
  return tuner.applied;
}

export function stepAutoTuneSim(state, keys, tuner, plant, gains, goal, dt = TURRET_DT) {
  const drive = tuner.step === 'DRIVE' || tuner.step === 'TRACK' || tuner.step === 'DONE';
  let ax = 0; let ay = 0; let spin = 0;
  if (drive) {
    if (keys.ArrowUp || keys.w) ay += 1;
    if (keys.ArrowDown || keys.s) ay -= 1;
    if (keys.ArrowLeft) ax -= 1;
    if (keys.ArrowRight) ax += 1;
    if (keys.d) spin += 1;
    if (keys.a) spin -= 1;
  }
  state.vx += (ax * 42 - state.vx) * Math.min(1, dt * 18);
  state.vy += (ay * 42 - state.vy) * Math.min(1, dt * 18);
  state.yaw += (spin * 1.4 - state.yaw) * Math.min(1, dt * 18);
  const nextX = clip(state.x + state.vx * dt, -56, 56);
  const nextY = clip(state.y + state.vy * dt, -56, 56);
  if (nextX !== state.x + state.vx * dt) state.vx = 0;
  if (nextY !== state.y + state.vy * dt) state.vy = 0;
  state.x = nextX;
  state.y = nextY;
  state.heading += state.yaw * dt;

  const power = updateAutoTune(tuner, dt, state, goal);
  plantStep(state, power, dt, plant, gains);
  state.target = tuner.target;
  state.targetVel = tuner.targetVelDeg;
  state.power = tuner.applied;
  state.errorTrail[state.trailAt % state.errorTrail.length] = state.target - state.angle;
  state.trailAt += 1;
  return state;
}
