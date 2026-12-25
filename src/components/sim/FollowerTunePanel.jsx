import React, { useEffect, useRef, useState } from 'react';
import { GainField, Readout } from './GainFields';
import {
  DEFAULT_FOLLOWER_GAINS,
  DEFAULT_FOLLOWER_PLANT,
  TUNE,
  TUNE_DT,
  createRobot,
  formatGains,
  gainsFromTune,
  robotPose,
  startTune,
  stepPlant,
  stepTune,
} from '../../lib/followerAutoTune';
import {
  SIM_COLORS,
  biobuzzImageUrl,
  drawField,
  drawRobot,
  fieldToCanvas,
  layoutField,
} from '../../lib/simFieldDraw';

const GAIN_FIELDS = [
  ['velKv', 'vel kV', '', 'Power per in/s of commanded speed. Higher values drive slower for the same command.'],
  ['velKs', 'vel kS', '', 'Static feedforward added once the robot is asked to move.'],
  ['velKp', 'vel kP', '', 'Corrects speed error along the path.'],
  ['crossTrackKp', 'cross track', '', 'Pulls the robot back onto the curve. Higher values correct sideways error harder.'],
  ['headingkP', 'heading kP', '', 'Turn power per radian of heading error, before maxAngVel.'],
  ['headingkD', 'heading kD', '', 'Damps heading from measured turn rate.'],
  ['headingkF', 'heading kF', '', 'Static turn kick when heading error is outside the deadband.'],
];

const PLANT_FIELDS = [
  ['kS', 'plant kS', '', 'Simulated static friction. Power below this will not start the robot.'],
  ['kV', 'plant kV', '', 'Simulated drag. Higher values need more power to hold a speed.'],
  ['kA', 'plant kA', '', 'How quickly speed changes for leftover power.'],
  ['strafeScale', 'strafe scale', '', 'Strafe friction relative to forward. 1 is the same as driving forward.'],
  ['turnKS', 'turn kS', '', 'Simulated turn friction.'],
  ['turnKV', 'turn kV', '', 'Simulated turn drag.'],
  ['turnKA', 'turn kA', '', 'How quickly turn rate changes.'],
  ['podForwardIn', 'pod fwd', 'in', 'Pinpoint forward offset error. Nonzero values make a spin walk.'],
  ['podStrafeIn', 'pod strafe', 'in', 'Pinpoint strafe offset error. Nonzero values make a spin walk.'],
];

export default function FollowerTunePanel() {
  const canvasRef = useRef(null);
  const robotRef = useRef(createRobot());
  const plantRef = useRef({ ...DEFAULT_FOLLOWER_PLANT });
  const gainsRef = useRef({ ...DEFAULT_FOLLOWER_GAINS });
  const tuneRef = useRef(null);
  const imageRef = useRef(null);
  const speedRef = useRef(2);
  const [gains, setGains] = useState({ ...DEFAULT_FOLLOWER_GAINS });
  const [plant, setPlant] = useState({ ...DEFAULT_FOLLOWER_PLANT });
  const [tune, setTune] = useState(null);
  const [speed, setSpeed] = useState(2);
  const [hud, setHud] = useState({ x: 0, y: 0, heading: 0, vx: 0, omega: 0 });
  const [copied, setCopied] = useState('');

  plantRef.current = plant;
  speedRef.current = speed;
  const tuning = !!(tune && tune.step !== 'DONE' && tune.step !== 'FAULT');
  if (!tuning) gainsRef.current = gains;

  useEffect(() => {
    const img = new Image();
    img.src = biobuzzImageUrl();
    img.onload = () => { imageRef.current = img; };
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
        acc += dt * speedRef.current;
        while (acc >= TUNE_DT) {
          const tuner = tuneRef.current;
          const robot = robotRef.current;
          if (tuner && tuner.step !== 'DONE' && tuner.step !== 'FAULT') {
            const cmd = stepTune(tuner, robot, plantRef.current, TUNE_DT);
            stepPlant(robot, cmd, plantRef.current, TUNE_DT);
          }
          acc -= TUNE_DT;
        }

        const rect = canvas.getBoundingClientRect();
        const layout = layoutField(rect.width, rect.height);
        drawField(ctx, layout, imageRef.current);
        drawLane(ctx, layout);
        const tuner = tuneRef.current;
        if (tuner?.path) drawCurve(ctx, layout, tuner.path);
        if (tuner?.trail?.length) drawTrail(ctx, layout, tuner.trail);
        const pose = robotPose(robotRef.current);
        drawRobot(ctx, layout, pose, (pose.heading * 180) / Math.PI, null);

        hudClock += dt;
        if (hudClock > 0.08) {
          hudClock = 0;
          setHud({
            x: pose.x,
            y: pose.y,
            heading: (pose.heading * 180) / Math.PI,
            vx: robotRef.current.vx,
            omega: robotRef.current.omega,
          });
          if (tuner) setTune({ ...tuner, trail: tuner.trail, path: tuner.path });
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
      if (!tuneRef.current || tuneRef.current.step === 'DONE' || tuneRef.current.step === 'FAULT') {
        gainsRef.current = next;
      }
      return next;
    });
  };
  const setPlantVal = (key, value) => setPlant(prev => ({ ...prev, [key]: value }));

  const runTune = () => {
    const next = startTune(robotRef.current, gainsRef.current);
    tuneRef.current = next;
    setTune(next);
    setCopied('');
  };

  const stopTune = () => {
    tuneRef.current = null;
    setTune(null);
  };

  const applyNew = () => {
    const tuner = tuneRef.current;
    if (!tuner || tuner.step !== 'DONE') return;
    const next = { ...gainsRef.current, ...gainsFromTune(tuner) };
    gainsRef.current = next;
    setGains(next);
  };

  const copyGains = async which => {
    const tuner = tuneRef.current;
    const source = which === 'new' && tuner?.step === 'DONE' ? gainsFromTune(tuner) : gains;
    const text = formatGains(source);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(which);
    } catch {
      setCopied('');
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3">
      <div className="flex items-center gap-3 shrink-0 flex-wrap">
        <button
          type="button"
          onClick={tuning ? stopTune : runTune}
          className={`px-3 py-1.5 rounded-md text-xs font-semibold ${
            tuning ? 'bg-secondary text-foreground' : 'bg-primary text-primary-foreground'
          }`}
        >
          {tuning ? 'Stop Auto Tune' : 'Auto Tune'}
        </button>
        {[1, 2, 4].map(mult => (
          <button
            key={mult}
            type="button"
            onClick={() => setSpeed(mult)}
            className={`px-2 py-1.5 rounded-md text-xs font-semibold ${
              speed === mult ? 'bg-primary text-primary-foreground' : 'bg-secondary text-muted-foreground'
            }`}
          >
            {mult}x
          </button>
        ))}
        {tune ? (
          <p className="text-xs text-muted-foreground min-w-0 truncate">
            <span className="font-semibold text-foreground">{tune.step}</span>
            {' · '}
            {tune.note}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">
            Same sequence as Follower Auto Tune: spin, turn, forward, strafe, then old vs new path.
          </p>
        )}
      </div>
      <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_340px] gap-4">
        <div className="surface min-h-[420px] h-[min(72vh,720px)] md:h-auto relative overflow-hidden">
          <canvas ref={canvasRef} className="w-full h-full block" />
          <p className="absolute left-3 bottom-3 text-[11px] text-muted-foreground">
            Lane is ±{TUNE.MAX_DRIFT_IN} in. The sim repositions between steps.
          </p>
        </div>
        <aside className="surface p-4 overflow-y-auto max-h-[calc(100vh-9rem)] space-y-4">
          <div>
            <p className="label-eyebrow mb-2">Live</p>
            <div className="space-y-1.5">
              <Readout label="x" value={`${hud.x.toFixed(1)} in`} />
              <Readout label="y" value={`${hud.y.toFixed(1)} in`} />
              <Readout label="heading" value={`${hud.heading.toFixed(1)}°`} />
              <Readout label="forward" value={`${hud.vx.toFixed(1)} in/s`} />
              <Readout label="turn" value={`${hud.omega.toFixed(2)} rad/s`} />
            </div>
          </div>
          {tune?.spin?.[2] ? (
            <div>
              <p className="label-eyebrow mb-2">Spin check</p>
              <div className="space-y-1.5">
                <Readout label="turns" value={tune.spin[2].toFixed(2)} />
                <Readout label="fwd offset" value={`${tune.spin[0].toFixed(2)} in`} />
                <Readout label="strafe offset" value={`${tune.spin[1].toFixed(2)} in`} />
              </div>
            </div>
          ) : null}
          {tune?.turn?.[3] ? <FitReadout label="Turn fit" row={tune.turn} /> : null}
          {tune?.forward?.[3] ? <FitReadout label="Forward fit" row={tune.forward} /> : null}
          {tune?.strafe?.[3] ? <FitReadout label="Strafe fit" row={tune.strafe} /> : null}
          {tune?.oldScore ? <ScoreReadout label="Old gains" score={tune.oldScore} /> : null}
          {tune?.newScore ? <ScoreReadout label="New gains" score={tune.newScore} /> : null}
          {tune?.step === 'DONE' ? (
            <div className="space-y-2">
              <p className="label-eyebrow">Tuned gains</p>
              <pre className="text-[11px] font-num bg-secondary/40 rounded p-2 whitespace-pre-wrap">
                {formatGains(gainsFromTune(tune))}
              </pre>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={applyNew}
                  className="px-3 py-1.5 rounded-md text-xs font-semibold bg-primary text-primary-foreground"
                >
                  Use new gains
                </button>
                <button
                  type="button"
                  onClick={() => copyGains('new')}
                  className="px-3 py-1.5 rounded-md text-xs font-semibold bg-secondary text-foreground"
                >
                  {copied === 'new' ? 'Copied' : 'Copy new'}
                </button>
              </div>
            </div>
          ) : null}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => copyGains('current')}
              className="px-3 py-1.5 rounded-md text-xs font-semibold bg-secondary text-foreground"
            >
              {copied === 'current' ? 'Copied' : 'Copy current'}
            </button>
            <button
              type="button"
              onClick={() => {
                robotRef.current = createRobot();
                stopTune();
              }}
              className="ml-auto px-3 py-1.5 rounded-md text-xs font-semibold bg-secondary text-foreground"
            >
              Reset
            </button>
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

function FitReadout({ label, row }) {
  return (
    <div>
      <p className="label-eyebrow mb-2">{label}</p>
      <div className="space-y-1.5">
        <Readout label="kS" value={row[0].toFixed(4)} />
        <Readout label="kV" value={row[1].toFixed(5)} />
        <Readout label="kA" value={row[2].toFixed(5)} />
        <Readout label="R²" value={row[3].toFixed(3)} />
      </div>
    </div>
  );
}

function ScoreReadout({ label, score }) {
  return (
    <div>
      <p className="label-eyebrow mb-2">{label}</p>
      <div className="space-y-1.5">
        {score.leftLane || !Number.isFinite(score.pathErr) ? (
          <Readout label="result" value="left the lane" />
        ) : (
          <>
            <Readout label="path error" value={`${score.pathErr.toFixed(2)} in`} />
            <Readout label="heading error" value={`${score.headingErr.toFixed(1)}°`} />
            <Readout label="time" value={`${score.time.toFixed(2)} s`} />
          </>
        )}
      </div>
    </div>
  );
}

function drawLane(ctx, layout) {
  const a = fieldToCanvas(-60, TUNE.MAX_DRIFT_IN, layout);
  const b = fieldToCanvas(60, -TUNE.MAX_DRIFT_IN, layout);
  ctx.strokeStyle = SIM_COLORS.grid;
  ctx.setLineDash([6, 4]);
  ctx.strokeRect(a.cx, a.cy, b.cx - a.cx, b.cy - a.cy);
  ctx.setLineDash([]);
}

function drawCurve(ctx, layout, curve) {
  ctx.strokeStyle = SIM_COLORS.path;
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i <= 40; i++) {
    const t = i / 40;
    const u = 1 - t;
    const x = curve.x0 * u * u * u + 3 * curve.x1 * u * u * t + 3 * curve.x2 * u * t * t + curve.x3 * t * t * t;
    const y = curve.y0 * u * u * u + 3 * curve.y1 * u * u * t + 3 * curve.y2 * u * t * t + curve.y3 * t * t * t;
    const p = fieldToCanvas(x, y, layout);
    if (i === 0) ctx.moveTo(p.cx, p.cy);
    else ctx.lineTo(p.cx, p.cy);
  }
  ctx.stroke();
}

function drawTrail(ctx, layout, trail) {
  ctx.strokeStyle = SIM_COLORS.robot;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  trail.forEach((pt, i) => {
    const p = fieldToCanvas(pt.x, pt.y, layout);
    if (i === 0) ctx.moveTo(p.cx, p.cy);
    else ctx.lineTo(p.cx, p.cy);
  });
  ctx.stroke();
}
