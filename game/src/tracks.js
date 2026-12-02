// tracks.js — the two circuits: their shape, and the geometry every other
// file uses to ask "where on the track is this point?" and "how far along
// the lap is it?".
//
// A track is a closed loop of control points. We smooth it with a
// Catmull-Rom spline, sample it densely, and precompute the cumulative
// length so a car's race progress is a single number: metres along the
// centreline. That number is what lap counting, positions, the AI racing
// line and the minimap all read.

export const TRACK_WIDTH = 116; // asphalt half-width is 58
export const WORLD = { w: 4160, h: 2720 };

/** Deterministic PRNG (mulberry32) so staged screenshots repeat exactly. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return [
    0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
    0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
  ];
}

/** Sample a closed control-point loop into dense centreline points. */
function sampleLoop(control, step = 6) {
  const pts = [];
  const n = control.length;
  for (let i = 0; i < n; i++) {
    const p0 = control[(i - 1 + n) % n], p1 = control[i];
    const p2 = control[(i + 1) % n], p3 = control[(i + 2) % n];
    const segLen = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const count = Math.max(4, Math.round(segLen / step));
    for (let k = 0; k < count; k++) pts.push(catmullRom(p0, p1, p2, p3, k / count));
  }
  return pts;
}

export const TRACKS = [
  {
    id: 'ember-ring',
    name: 'Ember Ring',
    blurb: 'Fast sweepers, one hard chicane. Brake late, trust the grip.',
    // A rounded rectangle with a kinked chicane on the back straight.
    control: [
      [672, 512], [1440, 400], [2400, 416], [3280, 528], [3648, 992],
      [3584, 1568], [3168, 1888], [2496, 1760], [2208, 2080], [1888, 2368],
      [1216, 2336], [688, 1984], [480, 1440], [512, 896],
    ],
    decorSeed: 11,
  },
  {
    id: 'cinder-pass',
    name: 'Cinder Pass',
    blurb: 'Hairpins and S-curves. Momentum is everything here.',
    control: [
      [800, 672], [1680, 480], [2640, 528], [3440, 768], [3680, 1280],
      [3280, 1600], [2800, 1360], [2320, 1680], [2480, 2160], [1760, 2368],
      [1120, 2080], [1360, 1600], [768, 1520], [528, 1120],
    ],
    decorSeed: 29,
  },
];

/** Build the runtime geometry for a track definition. */
export function buildTrack(def) {
  const pts = sampleLoop(def.control);
  const cum = [0];
  for (let i = 1; i <= pts.length; i++) {
    const a = pts[i - 1], b = pts[i % pts.length];
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = cum[pts.length];
  // Start/finish sits on the first control point's sample.
  const startIdx = 0;
  const start = pts[startIdx];
  const next = pts[(startIdx + 1) % pts.length];
  const startAngle = Math.atan2(next[1] - start[1], next[0] - start[0]);

  // Decor: trees and tyre stacks scattered off the asphalt, seeded.
  const rng = mulberry32(def.decorSeed);
  const decor = [];
  for (let i = 0; i < 90; i++) {
    const x = 80 + rng() * (WORLD.w - 160);
    const y = 80 + rng() * (WORLD.h - 160);
    const near = nearestOn(pts, cum, x, y, 0);
    if (near.dist < TRACK_WIDTH * 0.95) continue; // keep off the road
    decor.push({ x, y, kind: rng() < 0.72 ? 'tree' : 'tyres', s: 0.7 + rng() * 0.7 });
  }

  return { def, pts, cum, total, start, startAngle, decor };
}

/** Nearest centreline sample to (x, y). hintIdx seeds a local search. */
export function nearestOn(pts, cum, x, y, hintIdx) {
  const n = pts.length;
  let best = -1, bestD2 = Infinity;
  const search = (i) => {
    const dx = pts[i][0] - x, dy = pts[i][1] - y;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestD2) { bestD2 = d2; best = i; }
  };
  if (hintIdx === undefined || hintIdx === null) {
    for (let i = 0; i < n; i += 2) search(i);
  } else {
    for (let k = -60; k <= 60; k++) search((hintIdx + k + n * 4) % n);
  }
  const i = best;
  const a = pts[i], b = pts[(i + 1) % n];
  const abx = b[0] - a[0], aby = b[1] - a[1];
  const len2 = abx * abx + aby * aby || 1;
  let t = ((x - a[0]) * abx + (y - a[1]) * aby) / len2;
  t = Math.max(0, Math.min(1, t));
  const px = a[0] + abx * t, py = a[1] + aby * t;
  const along = cum[i] + Math.hypot(px - a[0], py - a[1]);
  const tangent = Math.atan2(aby, abx);
  return { idx: i, dist: Math.hypot(x - px, y - py), along, point: [px, py], tangent };
}

/** Point `ahead` metres along the centreline from `along`, plus its tangent. */
export function pointAhead(track, along, ahead) {
  const target = ((along + ahead) % track.total + track.total) % track.total;
  // Binary search the cumulative array.
  let lo = 0, hi = track.cum.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (track.cum[mid] <= target) lo = mid; else hi = mid;
  }
  const i = lo % track.pts.length;
  const a = track.pts[i], b = track.pts[(i + 1) % track.pts.length];
  const segLen = track.cum[i + 1] - track.cum[i] || 1;
  const t = (target - track.cum[i]) / segLen;
  return {
    x: a[0] + (b[0] - a[0]) * t,
    y: a[1] + (b[1] - a[1]) * t,
    angle: Math.atan2(b[1] - a[1], b[0] - a[0]),
  };
}

/** Curvature ahead: how sharply the track bends `ahead` metres on. */
export function curvatureAhead(track, along, ahead) {
  const p1 = pointAhead(track, along, ahead);
  const p2 = pointAhead(track, along, ahead + 60);
  let d = p2.angle - p1.angle;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d / 60; // radians per metre
}
