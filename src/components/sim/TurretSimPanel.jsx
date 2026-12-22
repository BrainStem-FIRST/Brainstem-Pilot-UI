import React, { useEffect, useRef, useState } from 'react';
import { GainField, FlagToggle, Readout } from './GainFields';
import {
  DEFAULT_TURRET_GAINS,
  DEFAULT_TURRET_PLANT,
  TURRET_DT,
  createTurretState,
  stepTurretSim,
} from '../../lib/turretSim';
import {
  SIM_COLORS,
  biobuzzImageUrl,
  drawField,
  drawGoal,
  drawRobot,
  fieldToCanvas,
  layoutField,
} from '../../lib/simFieldDraw';
import { goalPose, resetLaunchZone, DEFAULT_SHOOT_PARAMS } from '../../lib/shootingSim';
import { createAutoTune, stepAutoTuneSim, tunerGains } from '../../lib/turretAutoTune';

const GAIN_FIELDS = [
  ['kP', 'kP', '', 'Proportional gain. Power per degree of remaining angle error.'],
  ['kI', 'kI', '', 'Integral gain. Builds power while a leftover error sits still.'],
  ['kD', 'kD', '', 'Derivative gain. Damps error that is changing quickly.'],
  ['kStatic', 'kStatic', '', 'Feedforward to break static friction and start the turret moving.'],
  ['kKinetic', 'kKinetic', '', 'Feedforward that holds speed once the turret is already moving toward the target.'],
  ['kV', 'kV', '', 'Velocity feedforward. Power per deg/s of commanded turret speed.'],
  ['kA', 'kA', '', 'Acceleration feedforward. Power per deg/s² of the motion profile.'],
  ['kVelPrevent', 'kVel FB', '', 'Pushes turret speed toward the commanded speed when error is still large.'],
  ['kSDeadbandDeg', 'kS deadband', 'deg', 'Inside this error, kStatic and kKinetic turn off so the turret can settle.'],
  ['kSMovingVelDeg', 'kS moving vel', 'deg/s', 'Above this speed toward the target, kS uses kKinetic instead of kStatic.'],
  ['dampeningRadiusDeg', 'damp radius', 'deg', 'Inside this error, kS is scaled down by the damp factor.'],
  ['dampeningFactor', 'damp factor', '', 'Multiplier on kS near the target. Lower values settle softer.'],
  ['profileMaxSpeedDeg', 'max speed', 'deg/s', 'Cap on commanded turret speed from the motion profile.'],
  ['profileAccelDeg', 'profile accel', 'deg/s²', 'How fast the profile is allowed to speed up.'],
  ['profileDeccelDeg', 'profile decel', 'deg/s²', 'How fast the profile slows down as it approaches the target.'],
  ['profileLookAheadDeg', 'look ahead', 'deg', 'Profile starts slowing this far before the target.'],
  ['maxPidInputDeg', 'PID clip', 'deg', 'PID only sees error up to this many degrees.'],
  ['integralClampDegSec', 'I clamp', '', 'Limits how large the integral term can grow.'],
  ['minAngleDeg', 'min angle', 'deg', 'Lowest allowed turret angle.'],
  ['maxAngleDeg', 'max angle', 'deg', 'Highest allowed turret angle.'],
  ['softStopMarginDeg', 'soft stop', 'deg', 'Starts cutting outward power this far from a hard stop.'],
  ['softStopDecelDeg', 'soft decel', '', 'Decel used to decide how early the soft stop begins.'],
];

const PLANT_FIELDS = [
  ['trueStatic', 'plant static', '', 'Simulated static friction. Power below this will not start a stopped turret.'],
  ['trueKinetic', 'plant kinetic', '', 'Simulated kinetic friction while the turret is already moving.'],
  ['trueKv', 'plant kV', '', 'Simulated drag. Higher values need more power to hold a speed.'],
  ['trueAccel', 'plant accel', '', 'How quickly the simulated turret changes speed for a given power.'],
];

const FLAGS = [
  ['enablePid', 'PID', 'Turns the PID angle loop on.'],
  ['enableKs', 'kS', 'Adds static/kinetic friction feedforward.'],
  ['enableKv', 'kV', 'Adds velocity feedforward from the profile and goal rate.'],
  ['enableKa', 'kA', 'Adds acceleration feedforward from the profile.'],
  ['enableMotionProfile', 'profile', 'Uses a trapezoid-style speed profile instead of jumping to the target.'],
  ['enableGoalRate', 'goal rate', 'Adds the goal’s angular rate so the turret tracks while the robot moves.'],
  ['enableVelFeedback', 'vel FB', 'Corrects turret speed toward the commanded speed.'],
  ['pidOnly', 'PID only', 'Ignores the profile path and runs a clipped PID plus optional kS/kV.'],
];

export default function TurretSimPanel() {
  const canvasRef = useRef(null);
  const keysRef = useRef({});
  const stateRef = useRef(createTurretState());
  const gainsRef = useRef({ ...DEFAULT_TURRET_GAINS });
  const plantRef = useRef({ ...DEFAULT_TURRET_PLANT });
  const allianceRef = useRef('blue');
  const imageRef = useRef(null);
  const goalRef = useRef({ x: -12, y: 15 });
  const tuneRef = useRef(null);
  const tuneAppliedRef = useRef(false);
  const [gains, setGains] = useState({ ...DEFAULT_TURRET_GAINS });
  const [plant, setPlant] = useState({ ...DEFAULT_TURRET_PLANT });
  const [alliance, setAlliance] = useState('blue');
  const [hud, setHud] = useState({ target: 0, angle: 20, error: 0, vel: 0, power: 0 });
  const [tune, setTune] = useState(null);

  const tuningNow = !!(tuneRef.current && tuneRef.current.step !== 'DONE' && tuneRef.current.step !== 'FAULT');
  if (!tuneRef.current || (!tuningNow && tuneAppliedRef.current)) gainsRef.current = gains;
  plantRef.current = plant;
  allianceRef.current = alliance;

  useEffect(() => {
    const img = new Image();
    img.src = biobuzzImageUrl();
    img.onload = () => { imageRef.current = img; };
  }, []);

  useEffect(() => {
    resetLaunchZone();
  }, [alliance]);

  useEffect(() => {
    const down = e => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      keysRef.current[e.key] = true;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
    };
    const up = e => { keysRef.current[e.key] = false; };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    let hudClock = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    const loop = now => {
      try {
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        acc += dt;
        const params = { ...DEFAULT_SHOOT_PARAMS, alliance: allianceRef.current };
        while (acc >= TURRET_DT) {
          const state = stateRef.current;
          const goal = goalPose(params, state.y);
          goalRef.current = goal;
          const tuner = tuneRef.current;
          if (tuner && tuner.step !== 'DONE' && tuner.step !== 'FAULT') {
            stepAutoTuneSim(state, keysRef.current, tuner, plantRef.current, gainsRef.current, goal, TURRET_DT);
          } else {
            stepTurretSim(state, keysRef.current, gainsRef.current, plantRef.current, goal, TURRET_DT);
          }
          acc -= TURRET_DT;
        }

        const rect = canvas.getBoundingClientRect();
        const layout = layoutField(rect.width, rect.height);
        drawField(ctx, layout, imageRef.current);
        const state = stateRef.current;
        const goal = goalRef.current;
        drawGoal(ctx, layout, goal, 5);
        const aim = fieldToCanvas(goal.x, goal.y, layout);
        const robotPx = fieldToCanvas(state.x, state.y, layout);
        ctx.strokeStyle = SIM_COLORS.path;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(robotPx.cx, robotPx.cy);
        ctx.lineTo(aim.cx, aim.cy);
        ctx.setLineDash([]);
        ctx.stroke();
        drawRobot(ctx, layout, state, state.angle, state.target);
        drawSpark(ctx, rect.width, rect.height, state);

        hudClock += dt;
        if (hudClock > 0.08) {
          hudClock = 0;
          setHud({
            target: state.target,
            angle: state.angle,
            error: state.target - state.angle,
            vel: state.vel,
            power: state.power,
            targetVel: state.targetVel,
          });
          const tuner = tuneRef.current;
          if (tuner) {
            setTune({ ...tuner, points: tuner.points });
            const running = tuner.step !== 'DONE' && tuner.step !== 'FAULT';
            if (running) {
              const nextGains = tuner.step === 'DRIVE' || tuner.step === 'TRACK'
                ? tunerGains(tuner, gainsRef.current)
                : {
                  ...tunerGains(tuner, gainsRef.current),
                  enablePid: gainsRef.current.enablePid,
                  enableKs: gainsRef.current.enableKs,
                  enableKv: gainsRef.current.enableKv,
                  enableKa: gainsRef.current.enableKa,
                  enableMotionProfile: gainsRef.current.enableMotionProfile,
                  enableGoalRate: gainsRef.current.enableGoalRate,
                  kSDeadbandDeg: gainsRef.current.kSDeadbandDeg,
                };
              gainsRef.current = nextGains;
              setGains(nextGains);
            } else if (!tuneAppliedRef.current) {
              tuneAppliedRef.current = true;
              const nextGains = tunerGains(tuner, gainsRef.current);
              gainsRef.current = nextGains;
              setGains(nextGains);
            }
          }
        }
      } catch (err) {
        console.error(err);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, []);

  const setGain = (key, value) => {
    setGains(prev => {
      const next = { ...prev, [key]: value };
      const tuner = tuneRef.current;
      const running = tuner && tuner.step !== 'DONE' && tuner.step !== 'FAULT';
      if (!running) gainsRef.current = next;
      return next;
    });
  };
  const setPlantVal = (key, value) => setPlant(prev => ({ ...prev, [key]: value }));
  const tuning = tune && tune.step !== 'DONE' && tune.step !== 'FAULT';

  const startTune = () => {
    const next = createAutoTune(gainsRef.current);
    stateRef.current = createTurretState();
    resetLaunchZone();
    tuneRef.current = next;
    tuneAppliedRef.current = false;
    setTune(next);
  };

  const stopTune = () => {
    const tuner = tuneRef.current;
    if (tuner) {
      const nextGains = tunerGains(tuner, gainsRef.current);
      gainsRef.current = nextGains;
      setGains(nextGains);
    }
    tuneRef.current = null;
    tuneAppliedRef.current = false;
    setTune(null);
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3">
      <div className="flex items-center gap-3 shrink-0">
        <button
          type="button"
          onClick={tuning ? stopTune : startTune}
          className={`px-3 py-1.5 rounded-md text-xs font-semibold ${
            tuning ? 'bg-secondary text-foreground' : 'bg-primary text-primary-foreground'
          }`}
        >
          {tuning ? 'Stop Auto Tune' : 'Auto Tune'}
        </button>
        {tune ? (
          <p className="text-xs text-muted-foreground min-w-0 truncate">
            <span className="font-semibold text-foreground">{tune.step}</span>
            {' · '}
            {tune.note}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">Parked steps run on their own. Drive when the banner asks.</p>
        )}
      </div>
    <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_340px] gap-4">
      <div className="surface min-h-[420px] h-[min(72vh,720px)] md:h-auto relative overflow-hidden">
        <canvas ref={canvasRef} className="w-full h-full block" tabIndex={0} />
        <p className="absolute left-3 bottom-3 text-[11px] text-muted-foreground">
          Arrows drive and strafe · A / D spin · click the field first if keys do nothing
        </p>
        {tune?.step === 'DRIVE' || tune?.step === 'TRACK' ? (
          <p className="absolute left-1/2 top-4 -translate-x-1/2 text-sm font-semibold text-primary">
            START DRIVING
          </p>
        ) : null}
      </div>
      <aside className="surface p-4 overflow-y-auto max-h-[calc(100vh-9rem)] space-y-4">
        <div>
          <p className="label-eyebrow mb-2">Live</p>
          <div className="space-y-1.5">
            <Readout label="target" value={`${hud.target.toFixed(1)}°`} />
            <Readout label="angle" value={`${hud.angle.toFixed(1)}°`} />
            <Readout label="error" value={`${hud.error.toFixed(1)}°`} />
            <Readout label="speed" value={`${hud.vel.toFixed(1)} deg/s`} />
            <Readout label="target vel" value={`${(hud.targetVel ?? 0).toFixed(1)} deg/s`} />
            <Readout label="power" value={hud.power.toFixed(2)} />
          </div>
        </div>
        <div className="flex gap-2">
          {['blue', 'red'].map(side => (
            <button
              key={side}
              type="button"
              onClick={() => setAlliance(side)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold capitalize ${
                alliance === side ? 'bg-primary text-primary-foreground' : 'bg-secondary text-muted-foreground'
              }`}
            >
              {side}
            </button>
          ))}
          <button
            type="button"
            onClick={() => { stateRef.current = createTurretState(); resetLaunchZone(); stopTune(); }}
            className="ml-auto px-3 py-1.5 rounded-md text-xs font-semibold bg-secondary text-foreground"
          >
            Reset
          </button>
        </div>
        <div>
          <p className="label-eyebrow mb-2">Flags</p>
          <div className="grid grid-cols-2 gap-2">
            {FLAGS.map(([key, label, hint]) => (
              <FlagToggle key={key} label={label} hint={hint} checked={!!gains[key]} onChange={v => setGain(key, v)} />
            ))}
          </div>
        </div>
        <div>
          <p className="label-eyebrow mb-2">Gains</p>
          <div className="grid grid-cols-2 gap-2">
            {GAIN_FIELDS.map(([key, label, unit, hint]) => (
              <GainField key={key} label={label} unit={unit} hint={hint} value={gains[key]} onChange={v => setGain(key, v)} />
            ))}
          </div>
        </div>
        <div>
          <p className="label-eyebrow mb-2">Plant</p>
          <div className="grid grid-cols-2 gap-2">
            {PLANT_FIELDS.map(([key, label, unit, hint]) => (
              <GainField key={key} label={label} unit={unit} hint={hint} value={plant[key]} onChange={v => setPlantVal(key, v)} />
            ))}
          </div>
        </div>
      </aside>
    </div>
    </div>
  );
}

function drawSpark(ctx, width, height, state) {
  const w = 180;
  const h = 48;
  const x = 16;
  const y = height - h - 28;
  ctx.fillStyle = 'hsla(222 15% 12% / 0.85)';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = SIM_COLORS.grid;
  ctx.strokeRect(x, y, w, h);
  ctx.strokeStyle = SIM_COLORS.path;
  ctx.beginPath();
  const n = state.errorTrail.length;
  for (let i = 0; i < n; i++) {
    const e = state.errorTrail[(state.trailAt + i) % n];
    const px = x + 4 + (w - 8) * (i / (n - 1));
    const py = y + h / 2 - Math.max(-30, Math.min(30, e)) / 30 * (h / 2 - 4);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();
  ctx.fillStyle = SIM_COLORS.muted;
  ctx.font = '11px IBM Plex Sans, sans-serif';
  ctx.fillText('error deg', x + 6, y + 12);
}
