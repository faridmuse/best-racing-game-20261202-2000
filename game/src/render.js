// render.js — everything the eye sees: the track, the cars, the speed
// you can feel (skid marks, dust, speed lines) and the HUD that stays
// off the road. All drawing is plain canvas 2D, no images.

import { TRACK_WIDTH, WORLD } from './tracks.js';

export const VIEW = { w: 1280, h: 720 };

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fmtTime(ms) {
  if (ms === null || ms === undefined) return '--:--.---';
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const th = Math.floor(ms % 1000);
  return `${m}:${String(s).padStart(2, '0')}.${String(th).padStart(3, '0')}`;
}

/** Draw the world (track, decor, marks, cars) under the camera transform. */
export function drawWorld(ctx, game, cam) {
  const { track, skids, particles } = game;
  // Grass.
  ctx.fillStyle = '#2d6a2e';
  ctx.fillRect(cam.x - 80, cam.y - 80, VIEW.w + 160, VIEW.h + 160);
  // Mown stripes, for speed feel.
  ctx.fillStyle = '#2a632b';
  const stripe = 180;
  const ox = -((cam.x % (stripe * 2)) + stripe * 2) % (stripe * 2);
  const oy = -((cam.y % (stripe * 2)) + stripe * 2) % (stripe * 2);
  for (let x = ox; x < VIEW.w + stripe; x += stripe * 2) ctx.fillRect(cam.x + x, cam.y - 80, stripe, VIEW.h + 160);
  for (let y = oy; y < VIEW.h + stripe; y += stripe * 2) ctx.fillRect(cam.x - 80, cam.y + y, VIEW.w + 160, stripe);

  // Decor: trees and tyre stacks.
  for (const d of track.decor) {
    if (d.x < cam.x - 60 || d.x > cam.x + VIEW.w + 60 || d.y < cam.y - 60 || d.y > cam.y + VIEW.h + 60) continue;
    if (d.kind === 'tree') {
      ctx.fillStyle = '#1b4d1f';
      ctx.beginPath(); ctx.arc(d.x, d.y, 20 * d.s, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#2f8f3a';
      ctx.beginPath(); ctx.arc(d.x - 4, d.y - 4, 14 * d.s, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#6b4423';
      ctx.beginPath(); ctx.arc(d.x, d.y, 5 * d.s, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.fillStyle = '#16181d';
      for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.arc(d.x, d.y - k * 6, 11 * d.s, 0, Math.PI * 2); ctx.fill(); }
      ctx.strokeStyle = '#e8e8e8'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(d.x, d.y - 12, 5 * d.s, 0, Math.PI * 2); ctx.stroke();
    }
  }

  // Asphalt: wide dark stroke, then red-white curbs, then the centre dashes.
  const pts = track.pts;
  const strokeLoop = (width, style) => {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    ctx.lineWidth = width; ctx.strokeStyle = style;
    ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke();
  };
  strokeLoop(TRACK_WIDTH + 22, '#c0392b'); // outer curb base
  strokeLoop(TRACK_WIDTH + 10, '#e8e8e8'); // inner curb base
  strokeLoop(TRACK_WIDTH, '#3a3f4a'); // asphalt
  // Curb dashes: short red/white ticks along both edges.
  ctx.lineWidth = 8;
  for (let i = 0; i < pts.length; i += 4) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const nx = -Math.sin(ang), ny = Math.cos(ang);
    const red = (i / 4) % 2 === 0;
    ctx.strokeStyle = red ? '#e74c3c' : '#f5f5f5';
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(a[0] + nx * s * (TRACK_WIDTH / 2 + 2), a[1] + ny * s * (TRACK_WIDTH / 2 + 2));
      ctx.lineTo(b[0] + nx * s * (TRACK_WIDTH / 2 + 2), b[1] + ny * s * (TRACK_WIDTH / 2 + 2));
      ctx.stroke();
    }
  }
  // Centre dashes.
  ctx.setLineDash([26, 34]);
  strokeLoop(4, 'rgba(255,255,255,0.55)');
  ctx.setLineDash([]);

  // Start/finish: chequered band across the asphalt.
  const s = track.start, sa = track.startAngle;
  const nx = -Math.sin(sa), ny = Math.cos(sa);
  const cell = 11.6;
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 10; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? '#111' : '#fff';
      const cx = s[0] + Math.cos(sa) * (r * cell - cell) + nx * ((c - 5) * cell);
      const cy = s[1] + Math.sin(sa) * (r * cell - cell) + ny * ((c - 5) * cell);
      ctx.save();
      ctx.translate(cx, cy); ctx.rotate(sa);
      ctx.fillRect(-cell / 2, -cell / 2, cell, cell);
      ctx.restore();
    }
  }

  // Skid marks, fading.
  for (const m of skids) {
    ctx.strokeStyle = `rgba(20,20,20,${m.life * 0.55})`;
    ctx.lineWidth = 5; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(m.x1, m.y1); ctx.lineTo(m.x2, m.y2); ctx.stroke();
  }

  // Particles: dust, sparks, smoke.
  for (const p of particles) {
    ctx.globalAlpha = Math.max(0, p.life);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Cars, slowest first so the leader draws on top.
  const order = [...game.cars].sort((a, b) => a.progress - b.progress);
  for (const car of order) drawCar(ctx, car, car === game.player);

  // Speed lines at full chat.
  const player = game.player;
  const speedFrac = Math.min(1, Math.abs(player.speed) / player.def.topSpeed);
  if (speedFrac > 0.82 && game.state === 'racing') {
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 10; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 260 + Math.random() * 160;
      const x = player.x + Math.cos(a) * r, y = player.y + Math.sin(a) * r;
      ctx.beginPath(); ctx.moveTo(x, y);
      ctx.lineTo(x - player.vx * 0.05, y - player.vy * 0.05); ctx.stroke();
    }
  }
}

function drawCar(ctx, car, isPlayer) {
  const { def } = car;
  ctx.save();
  ctx.translate(car.x, car.y);
  ctx.rotate(car.angle);
  // Shadow.
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  roundRect(ctx, -21, -11, 44, 26, 7); ctx.fill();
  ctx.translate(-2, -2);
  // Body.
  ctx.fillStyle = def.color;
  roundRect(ctx, -22, -12, 44, 24, 7); ctx.fill();
  ctx.fillStyle = def.dark;
  roundRect(ctx, -22, -12, 44, 8, 7); ctx.fill();
  // Nose stripe and cockpit.
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillRect(8, -2, 12, 4);
  ctx.fillStyle = '#1a1d24';
  roundRect(ctx, -6, -8, 16, 16, 4); ctx.fill();
  ctx.fillStyle = '#9fd8ff';
  roundRect(ctx, -4, -6, 10, 12, 3); ctx.fill();
  // Wheels.
  ctx.fillStyle = '#111';
  for (const [wx, wy] of [[-14, -13], [12, -13], [-14, 13], [12, 13]]) {
    roundRect(ctx, wx - 5, wy - 3, 10, 6, 2); ctx.fill();
  }
  // Player marker.
  if (isPlayer) {
    ctx.fillStyle = '#ffd32a';
    ctx.beginPath();
    ctx.moveTo(0, -26); ctx.lineTo(6, -36); ctx.lineTo(-6, -36); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
  // Name tag above AI cars.
  if (car.name) {
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillText(car.name, car.x + 1, car.y - 33);
    ctx.fillStyle = '#fff';
    ctx.fillText(car.name, car.x, car.y - 34);
  }
}

/** The HUD: time, lap, position, speed, best lap — and the minimap. */
export function drawHUD(ctx, game) {
  const p = game.player;
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  // Top bar.
  ctx.fillStyle = 'rgba(10,12,18,0.72)';
  roundRect(ctx, 12, 12, 560, 54, 10); ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 15px system-ui, sans-serif';
  ctx.fillText('TIME', 28, 32);
  ctx.font = 'bold 24px system-ui, sans-serif';
  ctx.fillText(fmtTime(game.raceTime), 28, 56);
  ctx.font = 'bold 15px system-ui, sans-serif';
  ctx.fillText('LAP', 218, 32);
  ctx.font = 'bold 24px system-ui, sans-serif';
  ctx.fillText(`${Math.min(game.totalLaps, p.lap + 1)}/${game.totalLaps}`, 218, 56);
  ctx.font = 'bold 15px system-ui, sans-serif';
  ctx.fillText('POS', 330, 32);
  ctx.font = 'bold 28px system-ui, sans-serif';
  ctx.fillStyle = game.position === 1 ? '#ffd32a' : '#fff';
  ctx.fillText(`${game.position}${['st', 'nd', 'rd'][game.position - 1] || 'th'}`, 330, 57);
  ctx.fillStyle = '#fff';
  ctx.font = '15px system-ui, sans-serif';
  ctx.fillText(`BEST ${fmtTime(game.bestLap)}`, 430, 56);
  ctx.fillStyle = '#9fb2c8';
  ctx.font = '13px system-ui, sans-serif';
  ctx.fillText(game.track.def.name.toUpperCase(), 430, 32);

  // Speed, bottom right: big number, km/h, and a throttle bar.
  const kmh = Math.round(Math.abs(p.speed) * 0.32);
  ctx.fillStyle = 'rgba(10,12,18,0.72)';
  roundRect(ctx, VIEW.w - 212, VIEW.h - 92, 200, 80, 10); ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 44px system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(String(kmh), VIEW.w - 96, VIEW.h - 30);
  ctx.font = 'bold 15px system-ui, sans-serif';
  ctx.fillStyle = '#9fb2c8';
  ctx.fillText('km/h', VIEW.w - 24, VIEW.h - 30);
  ctx.textAlign = 'left';
  const frac = Math.min(1, Math.abs(p.speed) / p.def.topSpeed);
  ctx.fillStyle = '#222';
  roundRect(ctx, VIEW.w - 196, VIEW.h - 20, 168, 8, 4); ctx.fill();
  ctx.fillStyle = frac > 0.92 ? '#ff4757' : '#2ed573';
  roundRect(ctx, VIEW.w - 196, VIEW.h - 20, 168 * frac, 8, 4); ctx.fill();

  // Off-track / drift flashes.
  if (p.offTrack && game.state === 'racing') {
    ctx.fillStyle = '#ff6b81';
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('OFF TRACK — SLOWING', VIEW.w / 2, VIEW.h - 24);
  } else if (p.drifting) {
    ctx.fillStyle = '#ffd32a';
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('DRIFT!', VIEW.w / 2, VIEW.h - 24);
  }

  drawMinimap(ctx, game);
}

function drawMinimap(ctx, game) {
  const { track } = game;
  const mw = 210, mh = 138;
  const x0 = VIEW.w - mw - 14, y0 = 80;
  const sx = mw / WORLD.w, sy = mh / WORLD.h;
  ctx.fillStyle = 'rgba(10,12,18,0.72)';
  roundRect(ctx, x0 - 6, y0 - 6, mw + 12, mh + 12, 10); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x0 + track.pts[0][0] * sx, y0 + track.pts[0][1] * sy);
  for (let i = 1; i < track.pts.length; i++) ctx.lineTo(x0 + track.pts[i][0] * sx, y0 + track.pts[i][1] * sy);
  ctx.closePath();
  ctx.lineWidth = 7; ctx.strokeStyle = '#3a3f4a'; ctx.stroke();
  ctx.lineWidth = 2; ctx.strokeStyle = '#e8e8e8'; ctx.stroke();
  // Start line tick.
  ctx.fillStyle = '#fff';
  ctx.fillRect(x0 + track.start[0] * sx - 3, y0 + track.start[1] * sy - 3, 6, 6);
  for (const car of game.cars) {
    ctx.fillStyle = car.def.color;
    ctx.beginPath();
    ctx.arc(x0 + car.x * sx, y0 + car.y * sy, car === game.player ? 5 : 3.5, 0, Math.PI * 2);
    ctx.fill();
    if (car === game.player) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke(); }
  }
}

/** Countdown lights and the GO flash. */
export function drawCountdown(ctx, game) {
  if (game.state !== 'countdown') return;
  const n = game.countdown; // 3, 2, 1, 0 = GO
  ctx.fillStyle = 'rgba(10,12,18,0.55)';
  ctx.fillRect(0, 0, VIEW.w, VIEW.h);
  ctx.textAlign = 'center';
  if (n > 0) {
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = i < 3 - n + 1 ? '#ff4757' : '#333';
      ctx.beginPath(); ctx.arc(VIEW.w / 2 - 70 + i * 70, VIEW.h / 2 - 40, 26, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 84px system-ui, sans-serif';
    ctx.fillText(String(n), VIEW.w / 2, VIEW.h / 2 + 90);
  } else {
    ctx.fillStyle = '#2ed573';
    ctx.font = 'bold 110px system-ui, sans-serif';
    ctx.fillText('GO!', VIEW.w / 2, VIEW.h / 2 + 40);
  }
}
