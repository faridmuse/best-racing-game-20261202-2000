// physics.js — one arcade car: throttle, steering, drift and the walls.
//
// The model is deliberately simple and readable: a speed along the car's
// heading, a heading that turns faster the slower you go (and barely at a
// standstill), and a velocity that chases the heading — loosely when the
// handbrake is down, so the tail steps out and the car drifts. Grass
// drags, walls push back and scrape.

import { nearestOn, TRACK_WIDTH } from './tracks.js';

export const CAR_HALF = { w: 13, l: 22 }; // half extents of a car body, px

export function makeCar(def, x, y, angle) {
  return {
    def, x, y, angle,
    vx: 0, vy: 0, speed: 0,
    steer: 0, // -1..1, smoothed in stepCar
    offTrack: false, scraping: false, drifting: false,
    skid: 0, // 0..1, how hard the tyres are sliding this frame
    nearIdx: 0, along: 0, progress: 0, lap: 0,
    finished: false, finishTime: null,
  };
}

/** Advance one car one frame. `input` is {throttle, brake, steer, handbrake}. */
export function stepCar(car, input, track, dt) {
  const def = car.def;
  // Steering smooths toward the input so the wheel feels weighted.
  const targetSteer = Math.max(-1, Math.min(1, input.steer || 0));
  car.steer += (targetSteer - car.steer) * Math.min(1, dt * 10);

  const forward = car.speed;
  const speedAbs = Math.abs(forward);

  // Throttle / brake / reverse.
  if (input.throttle) car.speed += def.accel * dt;
  if (input.brake) {
    car.speed -= (forward > 20 ? def.brake : def.reverseAccel) * dt;
    if (forward > 0 && forward - def.brake * dt < 0 && !input.throttle) car.speed = 0;
  }
  if (!input.throttle && !input.brake) car.speed -= Math.sign(car.speed) * def.drag * dt;
  if (Math.abs(car.speed) < 4 && !input.throttle && !input.brake) car.speed = 0;

  // Top speed and reverse cap.
  if (car.speed > def.topSpeed) car.speed = def.topSpeed;
  if (car.speed < -def.reverseSpeed) car.speed = -def.reverseSpeed;

  // Turning: quick at low speed, calmer at full chat; none when stopped.
  const steerAuthority = Math.min(1, speedAbs / 90) * (1 - Math.min(0.45, speedAbs / def.topSpeed * 0.45));
  const turnRate = def.turn * steerAuthority * Math.sign(car.speed || 1);
  car.angle += car.steer * turnRate * dt;

  // Handbrake: grip falls away, the car slides and scrubs speed.
  const handbrake = !!input.handbrake;
  const grip = handbrake ? def.driftGrip : def.grip;
  car.speed *= (1 - (handbrake ? 0.55 : 0.02) * dt);

  // Velocity chases the heading. Low grip = drift: velocity lags behind.
  const hx = Math.cos(car.angle), hy = Math.sin(car.angle);
  const blend = Math.min(1, grip * dt);
  car.vx += (hx * car.speed - car.vx) * blend;
  car.vy += (hy * car.speed - car.vy) * blend;
  car.x += car.vx * dt;
  car.y += car.vy * dt;

  // How sideways is the car travelling? That is the skid amount.
  const vMag = Math.hypot(car.vx, car.vy);
  const along = vMag > 1 ? (car.vx * hx + car.vy * hy) / vMag : 1;
  const slide = Math.max(0, 1 - along);
  car.skid = Math.max(0, Math.min(1, slide * 3 + (handbrake && speedAbs > 120 ? 0.7 : 0)));
  car.drifting = car.skid > 0.35 && speedAbs > 140;

  // Track limits: grass drags, the wall pushes back.
  car.prevAlong = car.along;
  const near = nearestOn(track.pts, track.cum, car.x, car.y, car.nearIdx);
  car.nearIdx = near.idx;
  car.along = near.along;
  const halfW = TRACK_WIDTH / 2;
  car.offTrack = near.dist > halfW - 6;
  car.dist = near.dist;
  car.scraping = false;
  if (near.dist > halfW - 6) {
    // Grass: heavy drag, capped speed.
    car.speed *= (1 - 1.6 * dt);
    car.vx *= (1 - 1.2 * dt);
    car.vy *= (1 - 1.2 * dt);
    if (Math.abs(car.speed) > def.grassSpeed) car.speed = Math.sign(car.speed) * def.grassSpeed;
  }
  if (near.dist > halfW + 26) {
    // The wall: shove the car back onto the asphalt, kill the outward speed.
    const nx = (car.x - near.point[0]) / (near.dist || 1);
    const ny = (car.y - near.point[1]) / (near.dist || 1);
    car.x = near.point[0] + nx * (halfW + 26);
    car.y = near.point[1] + ny * (halfW + 26);
    const outward = car.vx * nx + car.vy * ny;
    if (outward > 0) {
      car.vx -= nx * outward * 1.4;
      car.vy -= ny * outward * 1.4;
      car.speed *= 0.55;
    }
    car.scraping = true;
  }
  return near;
}

/** Soft car-car collision: push apart, trade a little speed. */
export function collideCars(cars) {
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i], b = cars[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      const min = 44;
      if (d > 0.01 && d < min) {
        const push = (min - d) / 2;
        const nx = dx / d, ny = dy / d;
        a.x -= nx * push; a.y -= ny * push;
        b.x += nx * push; b.y += ny * push;
        // Bounce a touch of speed across.
        const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        if (rel < 0) {
          const imp = -rel * 0.35;
          a.vx -= nx * imp; a.vy -= ny * imp;
          b.vx += nx * imp; b.vy += ny * imp;
        }
      }
    }
  }
}
