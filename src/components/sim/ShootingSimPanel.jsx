import React, { useEffect, useRef, useState } from 'react';
import { GainField, FlagToggle, Hint, Readout } from './GainFields';
import {
  DEFAULT_SHOOT_PARAMS,
  DEFAULT_TOF_LUT,
  SHOOT_DT,
  STATIC_SHOT_SPEED_IN_PER_SEC,
  createShootState,
  fireShot,
  resetLaunchZone,
  stepShootSim,
} from '../../lib/shootingSim';
import {
  SIM_COLORS,
  biobuzzImageUrl,
  drawField,
  drawGoal,
  drawRobot,
  fieldToCanvas,
  layoutField,
} from '../../lib/simFieldDraw';

function cloneLut(rows) {
  return rows.map(p => ({ ...p }));
}

export default function ShootingSimPanel() {
  const canvasRef = useRef(null);
  const keysRef = useRef({});
  const fireRef = useRef(false);
  const stateRef = useRef(createShootState());
  const paramsRef = useRef({ ...DEFAULT_SHOOT_PARAMS });
  const lutRef = useRef(cloneLut(DEFAULT_TOF_LUT));
  const imageRef = useRef(null);
  const targetingRef = useRef(null);
  const [params, setParams] = useState({ ...DEFAULT_SHOOT_PARAMS });
  const [tofLut, setTofLut] = useState(cloneLut(DEFAULT_TOF_LUT));
  const [hud, setHud] = useState(null);

  paramsRef.current = params;
  lutRef.current = tofLut;

  useEffect(() => {
    const img = new Image();
    img.src = biobuzzImageUrl();
    img.onload = () => { imageRef.current = img; };
  }, []);

  useEffect(() => {
    resetLaunchZone();
  }, [params.alliance]);

  useEffect(() => {
    const down = e => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      keysRef.current[e.key] = true;
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        fireRef.current = true;
      }
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) e.preventDefault();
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
        while (acc >= SHOOT_DT) {
          const result = stepShootSim(stateRef.current, keysRef.current, paramsRef.current, lutRef.current, SHOOT_DT);
          targetingRef.current = result;
          if (fireRef.current && !stateRef.current.ball) {
            fireShot(stateRef.current, result.targeting);
          }
          fireRef.current = false;
          acc -= SHOOT_DT;
        }

        const rect = canvas.getBoundingClientRect();
        const layout = layoutField(rect.width, rect.height);
        drawField(ctx, layout, imageRef.current);
        const state = stateRef.current;
        const result = targetingRef.current;
        if (result) {
          drawGoal(ctx, layout, result.goal, paramsRef.current.goalRadiusIn);
          drawShotOverlay(ctx, layout, state, result.targeting);
        }
        drawRobot(ctx, layout, state, state.turretDeg, state.turretDeg);

        hudClock += dt;
        if (hudClock > 0.08 && result) {
          hudClock = 0;
          setHud({
            dist: result.targeting.currentDistanceIn,
            tof: result.targeting.timeOfFlightSec,
            lookupTof: result.targeting.lookupTof,
            staticTof: result.targeting.staticTof,
            turret: state.turretDeg,
            last: state.lastShot,
            shots: state.shotCount,
            hits: state.hitCount,
            flying: !!state.ball,
            speed: Math.hypot(state.vx, state.vy),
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
  const updateLut = (index, key, value) => {
    setTofLut(prev => prev.map((row, i) => (i === index ? { ...row, [key]: value } : row)));
  };
  const addLutRow = () => {
    const dist = hud?.dist ?? 50;
    const tof = hud?.lookupTof ?? hud?.staticTof ?? 0.55;
    setTofLut(prev => [...prev, { dist: Number(dist.toFixed(1)), tof: Number(tof.toFixed(3)) }]);
  };
  const removeLutRow = index => {
    setTofLut(prev => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== index)));
  };

  const nearestIndex = hud
    ? tofLut.reduce((best, row, i) => (
      Math.abs(row.dist - hud.dist) < Math.abs(tofLut[best].dist - hud.dist) ? i : best
    ), 0)
    : -1;

  return (
    <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_360px] gap-4">
      <div className="surface min-h-[420px] h-[min(72vh,720px)] md:h-auto relative overflow-hidden">
        <canvas ref={canvasRef} className="w-full h-full block" />
        <p className="absolute left-3 bottom-3 text-[11px] text-muted-foreground">
          Parked shots hit. Drive to a distance, fire, then tune that row’s TOF until the miss goes away.
        </p>
      </div>
      <aside className="surface p-4 overflow-y-auto max-h-[calc(100vh-9rem)] space-y-4">
        <div>
          <p className="label-eyebrow mb-2">Shot</p>
          <div className="space-y-1.5">
            <Readout label="distance" value={hud ? `${hud.dist.toFixed(1)} in` : '—'} />
            <Readout label="static flight" value={hud ? `${hud.staticTof.toFixed(3)} s` : '—'} />
            <Readout label="table TOF" value={hud ? `${hud.lookupTof.toFixed(3)} s` : '—'} />
            <Readout label="used TOF" value={hud ? `${hud.tof.toFixed(3)} s` : '—'} />
            <Readout label="shot speed" value={`${STATIC_SHOT_SPEED_IN_PER_SEC} in/s`} />
            <Readout label="robot speed" value={hud ? `${hud.speed.toFixed(1)} in/s` : '—'} />
            <Readout label="turret" value={hud ? `${hud.turret.toFixed(1)}°` : '—'} />
            <Readout
              label="last shot"
              value={hud?.last ? `${hud.last.result} · ${hud.last.missIn.toFixed(1)} in` : '—'}
            />
            <Readout
              label="last flight"
              value={hud?.last?.flight != null ? `${hud.last.flight.toFixed(3)} s` : '—'}
            />
            <Readout label="hits" value={hud ? `${hud.hits} / ${hud.shots}` : '0 / 0'} />
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {['blue', 'red'].map(side => (
            <button
              key={side}
              type="button"
              onClick={() => setParam('alliance', side)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold capitalize ${
                params.alliance === side ? 'bg-primary text-primary-foreground' : 'bg-secondary text-muted-foreground'
              }`}
            >
              {side}
            </button>
          ))}
          <button
            type="button"
            onClick={() => { fireRef.current = true; }}
            className="px-3 py-1.5 rounded-md text-xs font-semibold bg-primary text-primary-foreground"
          >
            Fire
          </button>
          <button
            type="button"
            onClick={() => { stateRef.current = createShootState(); resetLaunchZone(); }}
            className="px-3 py-1.5 rounded-md text-xs font-semibold bg-secondary text-foreground"
          >
            Reset
          </button>
        </div>

        <div className="space-y-2">
          <FlagToggle
            label="TOF"
            hint="When off, the turret aims at the current goal. Parked shots still hit. While driving, shots miss until TOF is on and the table value for this distance is right."
            checked={params.enableTof}
            onChange={v => setParam('enableTof', v)}
          />
        </div>

        <div>
          <div className="flex items-center gap-1 mb-2">
            <p className="label-eyebrow">TOF table</p>
            <Hint text="Each row is a distance and the flight time used at that range. The sim interpolates between rows. Tune one distance at a time." />
          </div>
          <div className="space-y-2">
            {tofLut.map((row, i) => (
              <div
                key={`tof-${i}`}
                className={`grid grid-cols-[1fr_1fr_auto] gap-2 items-end rounded-md p-1 ${
                  i === nearestIndex ? 'bg-primary/10' : ''
                }`}
              >
                <GainField
                  label="dist"
                  unit="in"
                  hint="Shot distance for this TOF sample."
                  value={row.dist}
                  onChange={v => updateLut(i, 'dist', v)}
                />
                <GainField
                  label="TOF"
                  unit="s"
                  hint="Flight time used at this distance. Too small overshoots while driving; too large undershoots."
                  value={row.tof}
                  onChange={v => updateLut(i, 'tof', v)}
                />
                <button
                  type="button"
                  onClick={() => removeLutRow(i)}
                  className="mb-0.5 px-2 py-1.5 rounded text-[11px] font-semibold bg-secondary text-muted-foreground"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={addLutRow}
            className="mt-2 px-3 py-1.5 rounded-md text-xs font-semibold bg-secondary text-foreground"
          >
            Add point at current distance
          </button>
        </div>

        <div>
          <p className="label-eyebrow mb-2">Shooting</p>
          <GainField
            label="goal radius"
            unit="in"
            hint="A shot counts as a hit if it passes this close to the goal."
            value={params.goalRadiusIn}
            onChange={v => setParam('goalRadiusIn', v)}
          />
        </div>
      </aside>
    </div>
  );
}

function drawShotOverlay(ctx, layout, state, targeting) {
  const robot = fieldToCanvas(state.x, state.y, layout);
  const raw = fieldToCanvas(targeting.rawGoal.x, targeting.rawGoal.y, layout);
  const comp = fieldToCanvas(targeting.compensatedGoal.x, targeting.compensatedGoal.y, layout);

  ctx.strokeStyle = SIM_COLORS.path;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.moveTo(robot.cx, robot.cy);
  ctx.lineTo(raw.cx, raw.cy);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.strokeStyle = SIM_COLORS.compensated;
  ctx.beginPath();
  ctx.moveTo(robot.cx, robot.cy);
  ctx.lineTo(comp.cx, comp.cy);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(comp.cx, comp.cy, 4, 0, Math.PI * 2);
  ctx.fillStyle = SIM_COLORS.compensated;
  ctx.fill();

  if (state.ball) {
    const ball = fieldToCanvas(state.ball.x, state.ball.y, layout);
    ctx.beginPath();
    ctx.arc(ball.cx, ball.cy, 5, 0, Math.PI * 2);
    ctx.fillStyle = SIM_COLORS.ball;
    ctx.fill();
  }

  if (state.lastShot) {
    const land = fieldToCanvas(state.lastShot.landX, state.lastShot.landY, layout);
    ctx.beginPath();
    ctx.arc(land.cx, land.cy, 6, 0, Math.PI * 2);
    ctx.strokeStyle = state.lastShot.hit ? SIM_COLORS.hit : SIM_COLORS.miss;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}
