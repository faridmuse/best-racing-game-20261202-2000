// game.js — Emberline GP: the race itself.
//
// States: title → select (track + car) → countdown → racing → finished.
// Keyboard: arrows/WASD to drive, Space to handbrake-drift, M to mute,
// Enter to start/restart, Esc back to the title. Mouse works on every
// button. `?shot=` stages a scene for screenshots: the player drives
// itself and the race is placed mid-action.

import { TRACKS, buildTrack, nearestOn, curvatureAhead, mulberry32 } from './tracks.js';
import { CAR_DEFS, AI_NAMES, AI_COLORS, makeDriver, driveAI, gridSpot } from './cars.js';
import { makeCar, stepCar, collideCars } from './physics.js';
import { makeAudio } from './audio.js';
import { VIEW, drawWorld, drawHUD, drawCountdown } from './render.js';

const TOTAL_LAPS = 3;
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot'); // start | race | drift | finish
const SEED = Number(params.get('seed') || 7);
const rng = mulberry32(SEED);

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
canvas.width = VIEW.w; canvas.height = VIEW.h;

const audio = makeAudio();
const keys = {};
let mouse = { x: 0, y: 0, clicked: false };

addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
  keys[e.key.toLowerCase()] = true;
  audio.unlock();
  handleKey(e.key.toLowerCase());
});
addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });
canvas.addEventListener('mousemove', (e) => {
  const r = canvas.getBoundingClientRect();
  mouse.x = (e.clientX - r.left) * (VIEW.w / r.width);
  mouse.y = (e.clientY - r.top) * (VIEW.h / r.height);
});
canvas.addEventListener('click', () => { mouse.clicked = true; audio.unlock(); });

const game = {
  state: 'title', // title | select | countdown | racing | finished
  trackIndex: 0,
  carIndex: 0,
  totalLaps: TOTAL_LAPS,
  track: buildTrack(TRACKS[0]),
  cars: [],
  player: null,
  raceTime: 0,
  countdown: 3,
  countdownT: 0,
  lastBeep: 4,
  position: 5,
  bestLap: null,
  lapStart: 0,
  results: [],
  skids: [],
  particles: [],
  cam: { x: 0, y: 0 },
  autopilot: false,
  finishShown: false,
  hover: null,
};

function fmtTime(ms) {
  if (ms === null || ms === undefined) return '--:--.---';
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const th = Math.floor(ms % 1000);
  return `${m}:${String(s).padStart(2, '0')}.${String(th).padStart(3, '0')}`;
}

function ord(n) { return `${n}${['st', 'nd', 'rd'][n - 1] || 'th'}`; }

/** Place every car on the grid and reset the race clock. */
function startRace() {
  const defs = [CAR_DEFS[game.carIndex], CAR_DEFS[(game.carIndex + 1) % 3], CAR_DEFS[(game.carIndex + 2) % 3], CAR_DEFS[game.carIndex], CAR_DEFS[(game.carIndex + 1) % 3]];
  const slots = [0, 1, 2, 3, 4];
  // Shuffle the grid a touch so no two races start identical.
  for (let i = slots.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [slots[i], slots[j]] = [slots[j], slots[i]];
  }
  game.cars = [];
  for (let i = 0; i < 5; i++) {
    const isPlayer = i === 0;
    const def = isPlayer ? CAR_DEFS[game.carIndex] : defs[i];
    const spot = gridSpot(game.track, slots[i]);
    const car = makeCar(def, spot.x, spot.y, spot.angle);
    car.name = isPlayer ? null : AI_NAMES[i - 1];
    car.color = isPlayer ? def.color : AI_COLORS[i - 1];
    car.def = { ...def, color: isPlayer ? def.color : AI_COLORS[i - 1] };
    if (isPlayer) car.def = CAR_DEFS[game.carIndex];
    car.driver = isPlayer ? null : makeDriver(SEED * 31 + i * 17, 0.55 + i * 0.08);
    car.nearIdx = 0;
    const near = nearestOn(game.track.pts, game.track.cum, car.x, car.y, 0);
    car.nearIdx = near.idx; car.along = near.along;
    car.progress = 0; car.lap = 0; car.started = false;
    game.cars.push(car);
    if (isPlayer) game.player = car;
  }
  game.raceTime = 0; game.lapStart = 0; game.bestLap = null;
  game.results = []; game.skids = []; game.particles = [];
  game.position = 5; game.finishShown = false;
  game.state = 'countdown';
  game.countdown = 3; game.countdownT = 0; game.lastBeep = 4;
}

function playerInput() {
  if (game.autopilot) {
    return driveAI(game.player, makeDriver(99, 0.92), game.track, { player: game.player }, game.raceTime / 1000);
  }
  const up = keys['arrowup'] || keys['w'];
  const down = keys['arrowdown'] || keys['s'];
  const left = keys['arrowleft'] || keys['a'];
  const right = keys['arrowright'] || keys['d'];
  return {
    throttle: !!up, brake: !!down,
    steer: (left ? -1 : 0) + (right ? 1 : 0),
    handbrake: !!keys[' '],
  };
}

/** Lap and position bookkeeping after the physics step. */
function updateRace(dt) {
  const track = game.track;
  for (const car of game.cars) {
    const prevAlong = car.prevAlong ?? car.along;
    // Crossing the start line: along wraps from near the total to near 0.
    // The first crossing starts the race (the grid sits behind the line);
    // every crossing after that completes a lap.
    if (prevAlong > track.total * 0.75 && car.along < track.total * 0.25) {
      if (!car.started) {
        car.started = true;
        if (car === game.player) game.lapStart = game.raceTime;
      } else {
        car.lap++;
        if (car === game.player && car.lap >= 1 && car.lap <= TOTAL_LAPS) {
          const lapTime = game.raceTime - game.lapStart;
          if (game.bestLap === null || lapTime < game.bestLap) game.bestLap = lapTime;
          game.lapStart = game.raceTime;
        }
      }
    } else if (car.started && prevAlong < track.total * 0.25 && car.along > track.total * 0.75) {
      car.lap--; // went back over the line
    }
    // Progress is continuous through the first crossing: before it, the
    // car sits behind the line, so its progress is negative.
    car.progress = car.lap * track.total + car.along - (car.started ? 0 : track.total);
    if (!car.finished && car.started && car.lap >= TOTAL_LAPS) {
      car.finished = true;
      car.finishTime = game.raceTime;
      if (car === game.player) finishRace();
    }
  }
  // Positions, by progress.
  const order = [...game.cars].sort((a, b) => b.progress - a.progress);
  game.position = order.indexOf(game.player) + 1;
}

function finishRace() {
  game.state = 'finished';
  game.results = [];
  // Everyone gets a time: the player theirs, the rest projected from the
  // distance they still have to cover at their recent pace.
  for (const car of game.cars) {
    let t;
    if (car.finished) t = car.finishTime;
    else {
      const remaining = TOTAL_LAPS * game.track.total - car.progress;
      const pace = Math.max(240, Math.abs(car.speed) || 420);
      t = game.raceTime + (remaining / pace) * 1000;
    }
    game.results.push({ name: car === game.player ? 'YOU' : car.name, color: car.def.color, time: t, player: car === game.player });
  }
  game.results.sort((a, b) => a.time - b.time);
  audio.fanfare();
}

/** Skid marks and dust while a car slides; sparks while it scrapes. */
function emitEffects(car, dt) {
  if (car.drifting || (car.skid > 0.3 && Math.abs(car.speed) > 200)) {
    const bx = Math.cos(car.angle), by = Math.sin(car.angle);
    const px = -by, py = bx;
    for (const s of [-1, 1]) {
      const wx = car.x - bx * 14 + px * s * 12;
      const wy = car.y - by * 14 + py * s * 12;
      game.skids.push({ x1: wx, y1: wy, x2: wx - car.vx * dt * 1.4, y2: wy - car.vy * dt * 1.4, life: 1 });
    }
    if (Math.random() < 0.5) {
      game.particles.push({ x: car.x - bx * 16, y: car.y - by * 16, r: 3 + Math.random() * 4, life: 0.7, color: '#cfc4a8' });
    }
  }
  if (car.scraping && Math.random() < 0.6) {
    game.particles.push({ x: car.x + (Math.random() - 0.5) * 30, y: car.y + (Math.random() - 0.5) * 30, r: 2 + Math.random() * 2, life: 0.5, color: '#ffd32a' });
  }
}

function step(dt) {
  if (game.state === 'countdown') {
    game.countdownT += dt;
    const n = 3 - Math.floor(game.countdownT / 0.8);
    if (n !== game.countdown) {
      game.countdown = n;
      if (n >= 0) audio.beep(n === 0);
    }
    if (game.countdownT >= 2.4) { game.state = 'racing'; game.raceTime = 0; game.lapStart = 0; }
    return;
  }
  if (game.state !== 'racing') return;
  game.raceTime += dt * 1000;

  for (const car of game.cars) {
    const input = car === game.player
      ? playerInput()
      : driveAI(car, car.driver, game.track, { player: game.player }, game.raceTime / 1000);
    stepCar(car, input, game.track, dt);
    emitEffects(car, dt);
  }
  collideCars(game.cars);
  updateRace(dt);

  // Age the marks and particles.
  for (const m of game.skids) m.life -= dt * 0.12;
  game.skids = game.skids.filter((m) => m.life > 0).slice(-400);
  for (const p of game.particles) { p.life -= dt * 1.8; p.x += (Math.random() - 0.5) * 20 * dt; p.y += (Math.random() - 0.5) * 20 * dt; }
  game.particles = game.particles.filter((p) => p.life > 0);

  // Engine + skid audio follow the player.
  audio.update(game.player.speed, game.player.skid, true);

  // Camera: follow the player with a little look-ahead.
  const p = game.player;
  const tx = p.x + p.vx * 0.35 - VIEW.w / 2;
  const ty = p.y + p.vy * 0.35 - VIEW.h / 2;
  game.cam.x += (tx - game.cam.x) * Math.min(1, dt * 4);
  game.cam.y += (ty - game.cam.y) * Math.min(1, dt * 4);
}

// ---- Screens (title / select / results) ---------------------------------

function button(x, y, w, h, label, active, hot) {
  ctx.fillStyle = hot ? '#ff4757' : active ? '#2ed573' : '#22262f';
  ctx.strokeStyle = hot ? '#fff' : '#3a3f4a';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 10); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 20px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(label, x + w / 2, y + h / 2 + 7);
  const hit = mouse.x >= x && mouse.x <= x + w && mouse.y >= y && mouse.y <= y + h;
  if (hit && mouse.clicked) return true;
  return false;
}

function drawTitle() {
  ctx.fillStyle = '#14161d';
  ctx.fillRect(0, 0, VIEW.w, VIEW.h);
  // A strip of the track as a backdrop banner.
  ctx.save();
  ctx.translate(0, 120);
  ctx.strokeStyle = '#3a3f4a'; ctx.lineWidth = 90; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-20, 240);
  ctx.bezierCurveTo(300, 60, 600, 420, 900, 200);
  ctx.bezierCurveTo(1050, 110, 1200, 300, 1300, 200);
  ctx.stroke();
  ctx.strokeStyle = '#e8e8e8'; ctx.lineWidth = 90;
  ctx.setLineDash([14, 26]); ctx.stroke(); ctx.setLineDash([]);
  ctx.restore();
  ctx.fillStyle = 'rgba(20,22,29,0.55)';
  ctx.fillRect(0, 0, VIEW.w, VIEW.h);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd32a';
  ctx.font = 'bold 96px system-ui, sans-serif';
  ctx.fillText('EMBERLINE GP', VIEW.w / 2, 190);
  ctx.fillStyle = '#fff';
  ctx.font = '28px system-ui, sans-serif';
  ctx.fillText('Top-down arcade racing — three laps, five cars, one winner.', VIEW.w / 2, 240);
  ctx.font = '18px system-ui, sans-serif';
  ctx.fillStyle = '#9fb2c8';
  ctx.fillText('Arrows / WASD to drive · Space to drift · M to mute · Enter to race', VIEW.w / 2, 280);

  if (button(VIEW.w / 2 - 130, 420, 260, 64, 'START RACE', true, false)) game.state = 'select';
  ctx.fillStyle = '#9fb2c8';
  ctx.font = '15px system-ui, sans-serif';
  ctx.fillText('An original game — no licensed tracks, cars or music.', VIEW.w / 2, 540);
}

function drawSelect() {
  ctx.fillStyle = '#14161d';
  ctx.fillRect(0, 0, VIEW.w, VIEW.h);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 44px system-ui, sans-serif';
  ctx.fillText('Pick your race', VIEW.w / 2, 90);
  ctx.font = 'bold 22px system-ui, sans-serif';
  ctx.fillStyle = '#ffd32a';
  ctx.fillText('TRACK', VIEW.w / 2, 150);
  TRACKS.forEach((t, i) => {
    const x = VIEW.w / 2 - 460 + i * 480;
    const hot = mouse.x >= x && mouse.x <= x + 440 && mouse.y >= 170 && mouse.y <= 300;
    if (button(x, 170, 440, 130, '', i === game.trackIndex, hot)) {
      game.trackIndex = i;
      game.track = buildTrack(TRACKS[i]);
    }
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 26px system-ui, sans-serif';
    ctx.fillText(t.name, x + 220, 220);
    ctx.font = '16px system-ui, sans-serif';
    ctx.fillStyle = '#9fb2c8';
    ctx.fillText(t.blurb, x + 220, 252);
    ctx.fillText(i === game.trackIndex ? '● SELECTED' : '○ click to pick', x + 220, 280);
  });
  ctx.fillStyle = '#ffd32a';
  ctx.font = 'bold 22px system-ui, sans-serif';
  ctx.fillText('CAR', VIEW.w / 2, 350);
  CAR_DEFS.forEach((c, i) => {
    const x = 90 + i * 400;
    const hot = mouse.x >= x && mouse.x <= x + 360 && mouse.y >= 370 && mouse.y <= 500;
    if (button(x, 370, 360, 130, '', i === game.carIndex, hot)) game.carIndex = i;
    ctx.fillStyle = c.color;
    ctx.beginPath(); ctx.arc(x + 40, 415, 16, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 24px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(c.name, x + 66, 424);
    ctx.font = '15px system-ui, sans-serif';
    ctx.fillStyle = '#9fb2c8';
    const lines = wrapText(c.blurb, 300);
    lines.forEach((ln, k) => ctx.fillText(ln, x + 20, 452 + k * 20));
    ctx.textAlign = 'center';
    ctx.fillStyle = i === game.carIndex ? '#2ed573' : '#9fb2c8';
    ctx.fillText(i === game.carIndex ? '● SELECTED' : '○ click to pick', x + 180, 492);
  });
  if (button(VIEW.w / 2 - 130, 580, 260, 64, 'TO THE GRID →', true, false)) startRace();
  ctx.fillStyle = '#9fb2c8';
  ctx.font = '15px system-ui, sans-serif';
  ctx.fillText('3 laps · 5 cars · Esc for the title screen', VIEW.w / 2, 670);
}

function wrapText(text, maxW) {
  const words = text.split(' ');
  const lines = [''];
  ctx.font = '15px system-ui, sans-serif';
  for (const w of words) {
    if (ctx.measureText(lines[lines.length - 1] + ' ' + w).width > maxW) lines.push(w);
    else lines[lines.length - 1] += (lines[lines.length - 1] ? ' ' : '') + w;
  }
  return lines;
}

function drawResults() {
  ctx.fillStyle = 'rgba(10,12,18,0.82)';
  ctx.fillRect(0, 0, VIEW.w, VIEW.h);
  ctx.textAlign = 'center';
  const won = game.results[0] && game.results[0].player;
  ctx.fillStyle = won ? '#ffd32a' : '#fff';
  ctx.font = 'bold 64px system-ui, sans-serif';
  ctx.fillText(won ? 'YOU WIN!' : 'RACE OVER', VIEW.w / 2, 120);
  ctx.fillStyle = '#9fb2c8';
  ctx.font = '20px system-ui, sans-serif';
  ctx.fillText(`${game.track.def.name} · ${TOTAL_LAPS} laps · your best lap ${fmtTime(game.bestLap)}`, VIEW.w / 2, 160);

  const x0 = VIEW.w / 2 - 320, y0 = 210, rowH = 52;
  ctx.font = 'bold 22px system-ui, sans-serif';
  game.results.forEach((r, i) => {
    const y = y0 + i * rowH;
    ctx.fillStyle = r.player ? 'rgba(255,211,42,0.16)' : 'rgba(255,255,255,0.05)';
    ctx.beginPath(); ctx.roundRect(x0, y, 640, 44, 8); ctx.fill();
    ctx.fillStyle = r.color;
    ctx.beginPath(); ctx.arc(x0 + 26, y + 22, 10, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'left';
    ctx.fillText(`${i + 1}.  ${r.name}`, x0 + 50, y + 30);
    ctx.textAlign = 'right';
    ctx.fillText(fmtTime(r.time) + (i === 0 ? '' : `  +${((r.time - game.results[0].time) / 1000).toFixed(3)}s`), x0 + 620, y + 30);
    ctx.textAlign = 'center';
  });
  if (button(VIEW.w / 2 - 130, 520, 260, 64, 'RACE AGAIN', true, false)) game.state = 'select';
  ctx.fillStyle = '#9fb2c8';
  ctx.font = '15px system-ui, sans-serif';
  ctx.fillText('Enter to race again · Esc for the title screen', VIEW.w / 2, 630);
}

function handleKey(key) {
  if (key === 'm') { const m = audio.toggleMute(); void m; }
  if (game.state === 'title' && key === 'enter') game.state = 'select';
  else if (game.state === 'select' && key === 'enter') startRace();
  else if (game.state === 'finished' && key === 'enter') game.state = 'select';
  else if (key === 'escape') { game.state = 'title'; audio.update(0, 0, false); }
}

// ---- Screenshot staging --------------------------------------------------
// ?shot=start  → title screen
// ?shot=race  → mid-race, lap 2, cars bunched, player drifting off a corner
// ?shot=drift → player mid-drift with fresh skid marks
// ?shot=finish→ the results screen, player 1st
function stageShot() {
  if (!SHOT) return;
  if (SHOT === 'start') { game.state = 'title'; return; }
  game.autopilot = true;
  game.trackIndex = 0;
  game.track = buildTrack(TRACKS[0]);
  game.carIndex = 0;
  startRace();
  game.state = 'racing';
  game.raceTime = 0;
  // Fast-forward the race in fixed steps so the shot is deterministic.
  const steps = SHOT === 'finish' ? 0 : SHOT === 'race' ? 1800 : 1200;
  for (let i = 0; i < steps; i++) {
    game.raceTime += 16.7;
    for (const car of game.cars) {
      let input = car === game.player
        ? driveAI(car, makeDriver(99, 0.92), game.track, { player: game.player }, game.raceTime / 1000)
        : driveAI(car, car.driver, game.track, { player: game.player }, game.raceTime / 1000);
      // Drift shot: hold the handbrake through the last two seconds so
      // the frame lands mid-slide with fresh skid marks on the asphalt.
      if (SHOT === 'drift' && car === game.player && i > steps - 130) {
        input = { ...input, handbrake: true };
      }
      stepCar(car, input, game.track, 1 / 60);
      emitEffects(car, 1 / 60);
    }
    collideCars(game.cars);
    updateRace(1 / 60);
    if (game.state === 'finished') break;
  }
  // Put the camera on the player, settled.
  const settleCamera = () => {
    const p = game.player;
    game.cam.x = p.x + p.vx * 0.35 - VIEW.w / 2;
    game.cam.y = p.y + p.vy * 0.35 - VIEW.h / 2;
  };
  if (SHOT === 'race' || SHOT === 'drift') {
    // Roll on until the player is in a real bend, so the cover shows the
    // track's shape, not a straight.
    let guard = 0;
    while (Math.abs(curvatureAhead(game.track, game.player.along, 60)) < 0.004 && guard++ < 20) {
      for (let i = 0; i < 30; i++) {
        game.raceTime += 16.7;
        for (const car of game.cars) {
          const input = car === game.player
            ? driveAI(car, makeDriver(99, 0.92), game.track, { player: game.player }, game.raceTime / 1000)
            : driveAI(car, car.driver, game.track, { player: game.player }, game.raceTime / 1000);
          stepCar(car, input, game.track, 1 / 60);
          emitEffects(car, 1 / 60);
        }
        collideCars(game.cars);
        updateRace(1 / 60);
        if (game.state === 'finished') break;
      }
      if (game.state === 'finished') break;
    }
  }
  if (SHOT === 'drift') {
    // Hold the handbrake through a bend right at the end, so the frame
    // lands mid-slide with fresh skid marks on the asphalt behind the car.
    for (let i = 0; i < 90; i++) {
      game.raceTime += 16.7;
      for (const car of game.cars) {
        let input = car === game.player
          ? driveAI(car, makeDriver(99, 0.92), game.track, { player: game.player }, game.raceTime / 1000)
          : driveAI(car, car.driver, game.track, { player: game.player }, game.raceTime / 1000);
        if (car === game.player) {
          // Handbrake plus a touch of extra lock: the tail steps out enough
          // to read as a drift, without spinning the car off the line.
          input = { ...input, handbrake: true, steer: Math.max(-1, Math.min(1, input.steer + 0.45)) };
        }
        stepCar(car, input, game.track, 1 / 60);
        emitEffects(car, 1 / 60);
      }
      collideCars(game.cars);
      updateRace(1 / 60);
      if (game.state === 'finished') break;
    }
  }
  settleCamera();
  if (SHOT === 'finish') {
    game.player.lap = TOTAL_LAPS;
    game.player.progress = TOTAL_LAPS * game.track.total;
    finishRace();
    // Stage a believable photo-finish: the player takes it by a second.
    const base = 92450;
    const gaps = [0, 1180, 3420, 6710, 9840];
    const names = ['YOU', 'Vex', 'Mira', 'Juno', 'Kip'];
    const colors = [CAR_DEFS[0].color, '#70a1ff', '#eccc68', '#ff6b81', '#a55eea'];
    game.results = names.map((name, i) => ({
      name, color: colors[i], time: base + gaps[i], player: i === 0,
    }));
    game.bestLap = 29810;
  }
  if (SHOT === 'race') {
    // Nudge the field together for a busy cover: pull the two nearest
    // rivals onto the player's tail.
    const rivals = game.cars.filter((c) => c !== game.player).sort((a, b) => Math.abs(a.progress - game.player.progress) - Math.abs(b.progress - game.player.progress));
    rivals.slice(0, 2).forEach((c, k) => {
      const back = 70 + k * 55;
      const p2 = game.player;
      const bx = Math.cos(p2.angle), by = Math.sin(p2.angle);
      c.x = p2.x - bx * back + (k === 0 ? 26 : -26) * -by;
      c.y = p2.y - by * back + (k === 0 ? 26 : -26) * bx;
      c.angle = p2.angle;
      c.speed = p2.speed;
      // The AI steers by its `along`, so sync it to the new spot — else it
      // turns around to drive back to where it thinks it is.
      c.nearIdx = p2.nearIdx; c.along = p2.along;
      c.lap = p2.lap; c.started = p2.started;
      c.progress = p2.progress - back;
    });
  }
}

// ---- Main loop -----------------------------------------------------------

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  step(dt);
  ctx.save();
  if (game.state === 'racing' || game.state === 'countdown' || game.state === 'finished') {
    ctx.translate(-Math.round(game.cam.x), -Math.round(game.cam.y));
    drawWorld(ctx, game, game.cam);
    ctx.restore();
    if (game.state !== 'finished') drawHUD(ctx, game);
    drawCountdown(ctx, game);
    if (game.state === 'finished') drawResults();
  } else if (game.state === 'select') {
    drawSelect();
  } else {
    drawTitle();
  }
  mouse.clicked = false;
  requestAnimationFrame(frame);
}

stageShot();
requestAnimationFrame(frame);

// What the screenshot tool reads: the live state, no guessing.
window.__game = {
  get state() { return game.state; },
  get lap() { return game.player ? game.player.lap + 1 : 0; },
  get position() { return game.position; },
  get raceTime() { return game.raceTime; },
  get speed() { return game.player ? Math.abs(game.player.speed) : 0; },
  get cars() { return game.cars.length; },
  get results() { return game.results; },
  get bestLap() { return game.bestLap; },
  get skids() { return game.skids.length; },
  get px() { return game.player ? Math.round(game.player.x) : 0; },
  get py() { return game.player ? Math.round(game.player.y) : 0; },
  get angle() { return game.player ? +game.player.angle.toFixed(2) : 0; },
  get dist() { return game.player ? Math.round(game.player.dist || 0) : 0; },
  get vel() { return game.player ? Math.round(Math.hypot(game.player.vx, game.player.vy)) : 0; },
  get drifting() { return game.player ? game.player.drifting : false; },
  get skidVal() { return game.player ? game.player.skid : 0; },
  get player() { return game.player; },
};
