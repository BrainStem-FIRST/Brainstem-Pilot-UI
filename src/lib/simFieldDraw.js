/** Shared BioBuzz field drawing for the turret and shooting simulators. */

export const SIM_COLORS = {
  fieldBg: 'hsl(222 18% 10%)',
  tile: 'hsl(222 15% 14%)',
  grid: 'hsl(220 12% 24%)',
  robot: 'hsl(42 92% 58%)',
  robotFill: 'hsl(42 70% 42%)',
  target: 'hsl(207 88% 58%)',
  path: 'hsl(202 70% 66%)',
  turret: 'hsl(190 78% 52%)',
  compensated: 'hsl(226 72% 63%)',
  hit: 'hsl(152 50% 48%)',
  miss: 'hsl(358 65% 52%)',
  text: 'hsl(210 16% 93%)',
  muted: 'hsl(215 12% 62%)',
  ball: 'hsl(42 92% 70%)',
};

export function biobuzzImageUrl() {
  return `${import.meta.env.BASE_URL}fields/ftc/biobuzz_2027.png`;
}

export function layoutField(width, height, pad = 16) {
  const size = Math.min(width, height) - pad * 2;
  const scale = size / 144;
  return {
    scale,
    ox: (width - size) / 2,
    oy: (height - size) / 2,
    size,
  };
}

export function fieldToCanvas(x, y, layout) {
  return {
    cx: layout.ox + (x + 72) * layout.scale,
    cy: layout.oy + (72 - y) * layout.scale,
  };
}

export function drawField(ctx, layout, image) {
  ctx.fillStyle = SIM_COLORS.fieldBg;
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  if (image?.naturalWidth) {
    ctx.drawImage(image, layout.ox, layout.oy, layout.size, layout.size);
    ctx.fillStyle = 'rgba(10, 14, 22, 0.28)';
    ctx.fillRect(layout.ox, layout.oy, layout.size, layout.size);
  } else {
    ctx.fillStyle = SIM_COLORS.tile;
    ctx.fillRect(layout.ox, layout.oy, layout.size, layout.size);
    ctx.strokeStyle = SIM_COLORS.grid;
    ctx.lineWidth = 1;
    for (let i = 1; i < 6; i++) {
      const p = layout.ox + (i * layout.size) / 6;
      const q = layout.oy + (i * layout.size) / 6;
      ctx.beginPath();
      ctx.moveTo(p, layout.oy);
      ctx.lineTo(p, layout.oy + layout.size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(layout.ox, q);
      ctx.lineTo(layout.ox + layout.size, q);
      ctx.stroke();
    }
  }
  ctx.strokeStyle = SIM_COLORS.grid;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(layout.ox, layout.oy, layout.size, layout.size);
}

export function drawRobot(ctx, layout, pose, turretDeg, targetDeg) {
  const { cx, cy } = fieldToCanvas(pose.x, pose.y, layout);
  const s = layout.scale;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-pose.heading);
  ctx.fillStyle = SIM_COLORS.robotFill;
  ctx.strokeStyle = SIM_COLORS.robot;
  ctx.lineWidth = 2;
  roundRect(ctx, -9 * s, -8 * s, 18 * s, 16 * s, 4);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = SIM_COLORS.fieldBg;
  roundRect(ctx, 4 * s, -2.2 * s, 5 * s, 4.4 * s, 2);
  ctx.fill();

  if (targetDeg != null) {
    ctx.strokeStyle = SIM_COLORS.target;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(16 * s * Math.cos((targetDeg * Math.PI) / 180), -16 * s * Math.sin((targetDeg * Math.PI) / 180));
    ctx.stroke();
  }
  ctx.strokeStyle = SIM_COLORS.turret;
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(16 * s * Math.cos((turretDeg * Math.PI) / 180), -16 * s * Math.sin((turretDeg * Math.PI) / 180));
  ctx.stroke();
  ctx.restore();
}

export function drawGoal(ctx, layout, goal, radiusIn = 5) {
  const { cx, cy } = fieldToCanvas(goal.x, goal.y, layout);
  ctx.beginPath();
  ctx.arc(cx, cy, radiusIn * layout.scale, 0, Math.PI * 2);
  ctx.fillStyle = 'hsla(207 88% 58% / 0.25)';
  ctx.fill();
  ctx.strokeStyle = SIM_COLORS.target;
  ctx.lineWidth = 2;
  ctx.stroke();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
