import React, { useEffect, useRef, useState } from 'react';
import { GainField, Readout } from './GainFields';
import {
  BALL_RADIUS,
  BALL_RGB,
  CAMERA,
  COLLECTOR_DT,
  DEFAULT_COLLECTOR_PARAMS,
  FIELD_HALF,
  HIVE,
  INTAKE_FORWARD,
  INTAKE_WIDTH,
  ROBOT_SIZE,
  addBall,
  canvasToField,
  clearBalls,
  confirmedTracks,
  createCollectorState,
  randomBalls,
  resetRobot,
  stepCollectorSim,
  wrapPi,
} from '../../lib/collectorSim';
import {
  biobuzzImageUrl,
  drawField,
  fieldToCanvas,
  layoutField,
} from '../../lib/simFieldDraw';

const PARAM_FIELDS = [
  ['noiseDeg', 'noise', 'deg', 'Limelight angle noise on each detection.'],
  ['latencyMs', 'latency', 'ms', 'How late a camera frame arrives.'],
  ['fps', 'fps', '', 'Camera frames per second.'],
  ['dropPct', 'drop', '%', 'Chance a camera frame is skipped.'],
  ['falsePosPct', 'false pos', '%', 'Chance of a one-frame phantom pollen detection.'],
  ['odoDriftPct', 'odo drift', '%', 'Odometry distance error while driving.'],
  ['headingDriftDegS', 'heading drift', 'deg/s', 'Odometry heading drift while driving.'],
  ['maxAccel', 'max accel', 'in/s²', 'How quickly the robot can change speed.'],
  ['slipPct', 'slip', '%', 'Random drive slip each step.'],
  ['powerScale', 'power', '', 'Scales commanded speed, like a driver speed limit.'],
  ['sensorDelayMs', 'sensor delay', 'ms', 'Delay before a collected ball counts as held.'],
  ['intakeNeedsIn', 'intake need', 'in', 'How far into the intake a ball must go to count.'],
  ['pitchErrDeg', 'pitch err', 'deg', 'Camera pitch error versus the tracker model.'],
  ['heightErrIn', 'height err', 'in', 'Camera height error versus the tracker model.'],
  ['cameraPitch', 'camera pitch', 'deg', 'Downward camera pitch used by the tracker.'],
  ['sweepVel', 'sweep vel', 'in/s', 'Cruise speed while driving through a ball.'],
  ['approachKp', 'approach kP', '', 'Extra speed from remaining distance to the intake.'],
  ['headingKp', 'heading kP', '', 'Turn power per radian of heading error.'],
  ['strafeKp', 'strafe kP', '', 'Strafe power per inch of lateral error.'],
  ['driveThrough', 'drive through', 'in', 'How far past the intake a tracked ball is treated as collected.'],
  ['turnCost', 'turn cost', 'in/rad', 'Extra cost for turning toward a ball.'],
];

export default function CollectorSimPanel() {
  const canvasRef = useRef(null);
  const stateRef = useRef(createCollectorState());
  const paramsRef = useRef({ ...DEFAULT_COLLECTOR_PARAMS });
  const imageRef = useRef(null);
  const [params, setParams] = useState({ ...DEFAULT_COLLECTOR_PARAMS });
  const [running, setRunning] = useState(false);
  const [hud, setHud] = useState({ state: 'SEARCH', held: 0, tracked: 0, odoIn: 0, odoDeg: 0 });

  paramsRef.current = params;
  stateRef.current.running = running;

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
        acc += dt;
        while (acc >= COLLECTOR_DT) {
          if (stateRef.current.running) stepCollectorSim(stateRef.current, paramsRef.current, COLLECTOR_DT);
          acc -= COLLECTOR_DT;
        }

        const rect = canvas.getBoundingClientRect();
        const layout = layoutField(rect.width, rect.height);
        drawField(ctx, layout, imageRef.current);
        drawCollector(ctx, layout, stateRef.current);

        hudClock += dt;
        if (hudClock > 0.08) {
          hudClock = 0;
          const state = stateRef.current;
          setHud({
            state: state.collectorState,
            held: state.held,
            tracked: confirmedTracks(state).length,
            odoIn: Math.hypot(state.odo.x - state.robot.x, state.odo.y - state.robot.y),
            odoDeg: (wrapPi(state.odo.heading - state.robot.heading) * 180) / Math.PI,
          });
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

  const setParam = (key, value) => setParams(prev => ({ ...prev, [key]: value }));

  const onCanvasClick = e => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const layout = layoutField(rect.width, rect.height);
    const field = canvasToField(e.clientX - rect.left, e.clientY - rect.top, layout);
    if (Math.abs(field.x) > FIELD_HALF || Math.abs(field.y) > FIELD_HALF) return;
    addBall(stateRef.current, e.shiftKey ? 1 : e.altKey ? 2 : 0, field.x, field.y);
  };

  const startStop = () => {
    const state = stateRef.current;
    if (!running && state.collectorState === 'DONE') {
      state.collectorState = 'SEARCH';
      state.noTargetSince = state.t;
    }
    setRunning(v => !v);
  };

  return (
    <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_340px] gap-4">
      <div className="surface min-h-[420px] h-[min(72vh,720px)] md:h-auto relative overflow-hidden">
        <canvas ref={canvasRef} className="w-full h-full block" onClick={onCanvasClick} />
        <p className="absolute left-3 bottom-3 text-[11px] text-muted-foreground">
          Click = pollen · Shift+click = red nectar · Alt+click = blue nectar
        </p>
      </div>
      <aside className="surface p-4 overflow-y-auto max-h-[calc(100vh-9rem)] space-y-4">
        <div>
          <p className="label-eyebrow mb-2">Live</p>
          <div className="space-y-1.5">
            <Readout label="state" value={hud.state} />
            <Readout label="held" value={String(hud.held)} />
            <Readout label="tracked" value={String(hud.tracked)} />
            <Readout label="odo error" value={`${hud.odoIn.toFixed(1)} in, ${hud.odoDeg.toFixed(1)}°`} />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={startStop}
            className="px-3 py-1.5 rounded-md text-xs font-semibold bg-primary text-primary-foreground"
          >
            {running ? 'Pause' : 'Start'}
          </button>
          <button
            type="button"
            onClick={() => { resetRobot(stateRef.current); setRunning(false); }}
            className="px-3 py-1.5 rounded-md text-xs font-semibold bg-secondary text-foreground"
          >
            Reset robot
          </button>
          <button
            type="button"
            onClick={() => randomBalls(stateRef.current)}
            className="px-3 py-1.5 rounded-md text-xs font-semibold bg-secondary text-foreground"
          >
            Random balls
          </button>
          <button
            type="button"
            onClick={() => clearBalls(stateRef.current)}
            className="px-3 py-1.5 rounded-md text-xs font-semibold bg-secondary text-foreground"
          >
            Clear balls
          </button>
        </div>
        <p className="text-xs text-muted-foreground">
          Solid robot is the real pose. Faint robot is odometry. Rings are real balls; dots are tracked.
        </p>
        <div>
          <p className="label-eyebrow mb-2">Ball Collection</p>
          <div className="grid grid-cols-2 gap-2">
            {PARAM_FIELDS.map(([key, label, unit, hint]) => (
              <GainField key={key} label={label} unit={unit} hint={hint} value={params[key]} onChange={v => setParam(key, v)} />
            ))}
          </div>
        </div>
      </aside>
    </div>
  );
}

function drawCollector(ctx, layout, state) {
  const hiveA = fieldToCanvas(HIVE.minX, HIVE.maxY, layout);
  ctx.strokeStyle = '#e0b000';
  ctx.lineWidth = 2;
  ctx.strokeRect(hiveA.cx, hiveA.cy, (HIVE.maxX - HIVE.minX) * layout.scale, (HIVE.maxY - HIVE.minY) * layout.scale);

  for (const ball of state.world) {
    const p = fieldToCanvas(ball.x, ball.y, layout);
    ctx.beginPath();
    ctx.arc(p.cx, p.cy, BALL_RADIUS[ball.t] * layout.scale, 0, Math.PI * 2);
    ctx.strokeStyle = `rgb(${BALL_RGB[ball.t]})`;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  for (const track of state.tracks) {
    const p = fieldToCanvas(track.x, track.y, layout);
    ctx.beginPath();
    ctx.arc(p.cx, p.cy, BALL_RADIUS[track.t] * layout.scale, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${BALL_RGB[track.t]},${Math.max(0.15, track.conf || 0)})`;
    ctx.fill();
    if (track.id === state.committed) {
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  drawCollectorRobot(ctx, layout, state.odo, 'rgba(74,144,255,.4)');
  drawCollectorRobot(ctx, layout, state.robot, '#4a90ff');

  const camX = state.robot.x + CAMERA.forwardIn * Math.cos(state.robot.heading) - CAMERA.leftIn * Math.sin(state.robot.heading);
  const camY = state.robot.y + CAMERA.forwardIn * Math.sin(state.robot.heading) + CAMERA.leftIn * Math.cos(state.robot.heading);
  const cam = fieldToCanvas(camX, camY, layout);
  ctx.fillStyle = 'rgba(255,255,255,.07)';
  ctx.beginPath();
  ctx.moveTo(cam.cx, cam.cy);
  for (let a = -CAMERA.halfFovXDeg; a <= CAMERA.halfFovXDeg; a += 3) {
    const heading = state.robot.heading + (a * Math.PI) / 180;
    const edge = fieldToCanvas(camX + 60 * Math.cos(heading), camY + 60 * Math.sin(heading), layout);
    ctx.lineTo(edge.cx, edge.cy);
  }
  ctx.closePath();
  ctx.fill();
}

function drawCollectorRobot(ctx, layout, pose, color) {
  const { cx, cy } = fieldToCanvas(pose.x, pose.y, layout);
  const s = layout.scale;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-pose.heading);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.5;
  ctx.strokeRect((-ROBOT_SIZE / 2) * s, (-ROBOT_SIZE / 2) * s, ROBOT_SIZE * s, ROBOT_SIZE * s);
  ctx.strokeStyle = '#ff9a2e';
  ctx.beginPath();
  ctx.moveTo(INTAKE_FORWARD * s, (-INTAKE_WIDTH / 2) * s);
  ctx.lineTo(INTAKE_FORWARD * s, (INTAKE_WIDTH / 2) * s);
  ctx.stroke();
  ctx.restore();
}
