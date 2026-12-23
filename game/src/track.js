// Circuit geometry for Sunset Kart Grand Prix.
// The track is a closed Catmull-Rom spline through hand-placed control
// points, resampled into evenly spaced centreline samples. Every gameplay
// question (nearest point, lap progress, AI steering target, off-track
// test) is answered from those samples, so the road the player sees is
// exactly the road the physics believes in.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Control points (world units). The loop runs counter-clockwise on screen:
// a long start straight along the bottom, a fast sweeper up the right side,
// an S-bend across the top, a hairpin on the left, then home.
const CONTROL = [
  [420, 1180], [900, 1240], [1420, 1240], [1880, 1160], [2120, 920],
  [2060, 640], [2220, 400], [1980, 210], [1580, 300], [1240, 190],
  [900, 300], [620, 210], [360, 360], [470, 620], [300, 880], [330, 1080],
];

export const TRACK_WIDTH = 168;
export const WORLD = { w: 2520, h: 1480 };

function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return [
    0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
    0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
  ];
}

export function buildTrack() {
  const raw = [];
  const n = CONTROL.length;
  for (let i = 0; i < n; i++) {
    const p0 = CONTROL[(i - 1 + n) % n], p1 = CONTROL[i];
    const p2 = CONTROL[(i + 1) % n], p3 = CONTROL[(i + 2) % n];
    for (let j = 0; j < 60; j++) raw.push(catmull(p0, p1, p2, p3, j / 60));
  }
  // Resample to near-even spacing (~14 world units) with arc length.
  const pts = [raw[0]];
  let acc = 0;
  for (let i = 1; i <= raw.length; i++) {
    const a = raw[i - 1], b = raw[i % raw.length];
    acc += Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (acc >= 14) { pts.push(b); acc = 0; }
  }
  const m = pts.length;
  const samples = [];
  let length = 0;
  for (let i = 0; i < m; i++) {
    const p = pts[i], q = pts[(i + 1) % m], r = pts[(i - 1 + m) % m];
    const seg = Math.hypot(q[0] - p[0], q[1] - p[1]);
    let tx = q[0] - r[0], ty = q[1] - r[1];
    const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
    samples.push({ x: p[0], y: p[1], tx, ty, nx: -ty, ny: tx, s: length, seg });
    length += seg;
  }
  // Rotate the sample ring so s = 0 sits mid-way along the bottom start
  // straight (near x=1150), keeping the starting grid and gantry on flat,
  // straight road with the grandstands alongside.
  let startIdx = 0, startD = Infinity;
  samples.forEach((sm, i) => {
    const d = (sm.x - 1150) ** 2 + (sm.y - 1245) ** 2;
    if (d < startD) { startD = d; startIdx = i; }
  });
  const rotated = samples.slice(startIdx).concat(samples.slice(0, startIdx));
  let accS = 0;
  for (const sm of rotated) { sm.s = accS; accS += sm.seg; }
  samples.length = 0;
  samples.push(...rotated);
  // Curvature ahead of each sample (heading change over the next ~90 units),
  // used by the AI to brake for corners and by decor placement for tires.
  for (let i = 0; i < m; i++) {
    const a = samples[i], b = samples[(i + 7) % m];
    const cross = a.tx * b.ty - a.ty * b.tx;
    const dot = a.tx * b.tx + a.ty * b.ty;
    a.curve = Math.atan2(cross, dot);
  }
  return { samples, length };
}

export function sampleAt(track, s) {
  const L = track.length;
  let wrapped = ((s % L) + L) % L;
  const samples = track.samples;
  // Binary search on arc length.
  let lo = 0, hi = samples.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (samples[mid].s <= wrapped) lo = mid; else hi = mid - 1;
  }
  const a = samples[lo], b = samples[(lo + 1) % samples.length];
  const f = a.seg > 0 ? Math.min(1, (wrapped - a.s) / a.seg) : 0;
  return {
    x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f,
    tx: a.tx, ty: a.ty, nx: a.nx, ny: a.ny, idx: lo, curve: a.curve,
  };
}

// Nearest centreline sample to (x, y), searching a window around a hint
// index first (karts move continuously) and falling back to a full scan.
export function nearest(track, x, y, hint = -1) {
  const samples = track.samples, m = samples.length;
  let best = -1, bestD = Infinity;
  const scan = (from, to) => {
    for (let k = from; k <= to; k++) {
      const i = ((k % m) + m) % m;
      const dx = x - samples[i].x, dy = y - samples[i].y;
      const d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = i; }
    }
  };
  if (hint >= 0) {
    scan(hint - 45, hint + 45);
    if (bestD > 260 * 260) { best = -1; bestD = Infinity; scan(0, m - 1); }
  } else scan(0, m - 1);
  const sm = samples[best];
  const lateral = (x - sm.x) * sm.nx + (y - sm.y) * sm.ny;
  return { idx: best, s: sm.s, dist: Math.sqrt(bestD), lateral, sample: sm };
}

// Deterministic scenery: trees, tire stacks on corner outsides, tents,
// grandstands by the start straight, flags and flower patches. Nothing is
// placed within the road corridor, so decor never blocks a racing line.
export function buildDecor(track, seed) {
  const rng = mulberry32(seed);
  const trees = [], tires = [], tents = [], flowers = [], cones = [];
  let guard = 0;
  while (trees.length < 150 && guard++ < 4000) {
    const x = 40 + rng() * (WORLD.w - 80), y = 40 + rng() * (WORLD.h - 80);
    const near = nearest(track, x, y);
    if (near.dist < TRACK_WIDTH / 2 + 52) continue;
    trees.push({ x, y, r: 20 + rng() * 26, hue: rng(), pine: rng() < 0.4 });
  }
  guard = 0;
  while (flowers.length < 90 && guard++ < 3000) {
    const x = 30 + rng() * (WORLD.w - 60), y = 30 + rng() * (WORLD.h - 60);
    if (nearest(track, x, y).dist < TRACK_WIDTH / 2 + 16) continue;
    flowers.push({ x, y, c: ['#ffd166', '#ff8fab', '#ffffff', '#c77dff'][Math.floor(rng() * 4)], r: 2 + rng() * 3 });
  }
  // Tire stacks hug the outside of the sharper corners.
  for (let i = 0; i < track.samples.length; i += 9) {
    const sm = track.samples[i];
    if (Math.abs(sm.curve) < 0.16) continue;
    const side = sm.curve > 0 ? -1 : 1; // outside of the turn
    const d = TRACK_WIDTH / 2 + 26;
    tires.push({ x: sm.x + sm.nx * side * d, y: sm.y + sm.ny * side * d, c: tires.length % 2 ? '#e63946' : '#f1faee' });
  }
  // Cones mark the inside of a few apexes.
  for (let i = 20; i < track.samples.length; i += 55) {
    const sm = track.samples[i];
    const side = sm.curve > 0 ? 1 : -1;
    const d = TRACK_WIDTH / 2 - 12;
    cones.push({ x: sm.x + sm.nx * side * d, y: sm.y + sm.ny * side * d });
  }
  // Tents and grandstands sit south of the start straight, facing the grid.
  for (let i = 0; i < 5; i++) {
    tents.push({ x: 560 + i * 150, y: 1405, c: ['#e63946', '#4361ee', '#ffb703', '#2a9d8f', '#9d4edd'][i] });
  }
  const stands = [
    { x: 980, y: 1362, w: 330, h: 74 }, { x: 1400, y: 1362, w: 330, h: 74 },
    { x: 1150, y: 96, w: 300, h: 66 },
  ];
  return { trees, tires, tents, flowers, cones, stands };
}
