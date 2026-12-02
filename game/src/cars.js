// cars.js — the cars you can drive, and the drivers you race against.
//
// Three cars that play differently: one is quick everywhere, one is
// fastest on the straights, one grips and launches. The AI drivers share
// the same physics; they chase a point ahead on the racing line and brake
// for the bend they can see coming. A little rubber-banding keeps the
// field close for a whole race.

import { pointAhead, curvatureAhead } from './tracks.js';
import { mulberry32 } from './tracks.js';

export const CAR_DEFS = [
  {
    id: 'comet', name: 'Comet GT', color: '#ff4757', dark: '#c0392b',
    blurb: 'Balanced — quick everywhere, forgiving in the corners.',
    topSpeed: 640, accel: 430, brake: 760, reverseAccel: 320, reverseSpeed: 160,
    turn: 3.1, grip: 7.5, driftGrip: 2.2, drag: 60, grassSpeed: 300,
  },
  {
    id: 'falcon', name: 'Falcon S', color: '#ffa502', dark: '#e67e22',
    blurb: 'Top speed — fastest on the straights, lazier in the bends.',
    topSpeed: 715, accel: 370, brake: 700, reverseAccel: 300, reverseSpeed: 150,
    turn: 2.7, grip: 6.8, driftGrip: 2.0, drag: 55, grassSpeed: 280,
  },
  {
    id: 'badger', name: 'Badger R', color: '#2ed573', dark: '#1e9e4a',
    blurb: 'Grip — launches hard, sticks in the hairpins, tops out early.',
    topSpeed: 590, accel: 500, brake: 820, reverseAccel: 340, reverseSpeed: 170,
    turn: 3.4, grip: 8.6, driftGrip: 2.6, drag: 65, grassSpeed: 330,
  },
];

export const AI_NAMES = ['Vex', 'Mira', 'Juno', 'Kip'];
export const AI_COLORS = ['#70a1ff', '#eccc68', '#ff6b81', '#a55eea'];

/** One AI driver: a racing line offset, a skill level, a little noise. */
export function makeDriver(seed, skill) {
  const rng = mulberry32(seed);
  return {
    skill, // 0..1, scales target speed
    lineOffset: (rng() - 0.5) * 44, // metres off the centreline, per driver
    wobble: rng() * Math.PI * 2,
    aggression: 0.85 + rng() * 0.3,
  };
}

function angleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Drive a car: return {throttle, brake, steer, handbrake}.
 * `race` carries the player's progress for rubber-banding; `t` is race time.
 */
export function driveAI(car, driver, track, race, t) {
  const look = 90 + Math.abs(car.speed) * 0.35;
  const target = pointAhead(track, car.along, look);
  // Aim slightly inside the corner: offset toward the bend.
  const bend = curvatureAhead(track, car.along, look);
  const side = bend > 0 ? 1 : -1;
  const offset = driver.lineOffset + side * Math.min(26, Math.abs(bend) * 900);
  const px = -Math.sin(target.angle), py = Math.cos(target.angle);
  const tx = target.x + px * offset, ty = target.y + py * offset;

  const wantAngle = Math.atan2(ty - car.y, tx - car.x);
  const steer = Math.max(-1, Math.min(1, angleDiff(wantAngle, car.angle) * 2.2));

  // Corner speed from the lateral-grip limit: v = sqrt(a_lat / curvature).
  // A gentle sweeper stays flat-out; a hairpin demands real braking.
  const bendAhead = Math.abs(curvatureAhead(track, car.along, 130));
  const cornerSpeed = Math.sqrt(1500 / Math.max(0.0008, bendAhead));
  let targetSpeed = Math.min(car.def.topSpeed, cornerSpeed) * (0.86 + driver.skill * 0.14);

  // Rubber-band: a driver far behind the player gets a nudge, one far
  // ahead gets held back a touch, so the field stays close all race.
  if (race && race.player) {
    const gap = race.player.progress - car.progress;
    if (gap > 400) targetSpeed *= 1.07;
    else if (gap < -400) targetSpeed *= 0.94;
  }

  const wobble = Math.sin(t * 1.7 + driver.wobble) * 0.05;
  return {
    throttle: car.speed < targetSpeed,
    brake: car.speed > targetSpeed * 1.12,
    steer: Math.max(-1, Math.min(1, steer + wobble)),
    handbrake: false,
  };
}

/** Grid slot for a car: behind the start line, staggered two by two. */
export function gridSpot(track, slot) {
  const row = Math.floor(slot / 2);
  const col = slot % 2; // 0 = left, 1 = right
  const behind = 34 + row * 52;
  const side = (col === 0 ? -1 : 1) * 26;
  const p = pointAhead(track, -behind, 0);
  const px = -Math.sin(p.angle), py = Math.cos(p.angle);
  return { x: p.x + px * side, y: p.y + py * side, angle: p.angle };
}
