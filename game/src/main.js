// Sunset Kart Grand Prix — an original top-down kart racer.
// Eight karts, three laps, item boxes, boost pads, shells and bananas.
// Fully offline: canvas rendering, synthesized audio, no external assets.

import { buildTrack, buildDecor, sampleAt, nearest, mulberry32, TRACK_WIDTH, WORLD } from './track.js';
import { KartAudio } from './audio.js';

const W = 1280, H = 720, LAPS = 3;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed')) || 20261223;
const shot = params.get('shot');
const rng = mulberry32(seed);
const audio = new KartAudio();

const track = buildTrack();
const decor = buildDecor(track, seed ^ 0x9e3779b9);
const L = track.length;

const RACERS = [
  { name: 'YOU', color: '#e63946', dark: '#9d1b2e', helmet: '#ffd166' },
  { name: 'MILO', color: '#2a9d8f', dark: '#1c6b61', helmet: '#f1faee' },
  { name: 'ZARA', color: '#9d4edd', dark: '#6a2c9e', helmet: '#ffcf3f' },
  { name: 'FINN', color: '#43aa3c', dark: '#2c7228', helmet: '#ffffff' },
  { name: 'IVY', color: '#ff5d8f', dark: '#c22e63', helmet: '#caf0f8' },
  { name: 'REX', color: '#f77f00', dark: '#b35c00', helmet: '#22223b' },
  { name: 'LUNA', color: '#4361ee', dark: '#2b3fa3', helmet: '#e0aaff' },
  { name: 'OTTO', color: '#8d99ae', dark: '#5c677d', helmet: '#ef233c' },
];
const ITEMS = {
  boost: { label: 'TURBO', icon: '»', color: '#ffb703' },
  shield: { label: 'SHIELD', icon: '◎', color: '#4cc9f0' },
  banana: { label: 'BANANA', icon: '◐', color: '#ffe45e' },
  shell: { label: 'SHELL', icon: '●', color: '#52b788' },
};

let state = 'menu'; // menu | countdown | race | finish
let paused = false;
let raceTime = 0, countdownT = 0, lastCount = 4;
let message = '', messageT = 0;
let cam = { x: 700, y: 1180, zoom: 0.78 };
let particles = [], skids = [], shells = [], bananas = [];
let autopilot = false;
const keys = new Set();
const touchKeys = new Set();

const boxes = [];
for (const frac of [0.09, 0.31, 0.53, 0.75, 0.93]) {
  for (const lat of [-50, 0, 50]) {
    const sm = sampleAt(track, frac * L);
    boxes.push({ x: sm.x + sm.nx * lat, y: sm.y + sm.ny * lat, s: frac * L, active: true, respawn: 0, phase: rng() * 6.28 });
  }
}
const pads = [0.19, 0.43, 0.64, 0.86].map((frac, i) => {
  const sm = sampleAt(track, frac * L);
  const lat = [0, -42, 42, 0][i];
  return { x: sm.x + sm.nx * lat, y: sm.y + sm.ny * lat, angle: Math.atan2(sm.ty, sm.tx), s: frac * L };
});

function makeKart(def, i, gridSlot) {
  const row = Math.floor(gridSlot / 2), col = gridSlot % 2;
  const sOff = -46 - row * 58 - col * 18, lat = col === 0 ? -42 : 42;
  const sm = sampleAt(track, sOff);
  return {
    ...def, i, isPlayer: i === 0,
    x: sm.x + sm.nx * lat, y: sm.y + sm.ny * lat,
    vx: 0, vy: 0, angle: Math.atan2(sm.ty, sm.tx),
    idx: sm.idx, s: ((sOff % L) + L) % L, prevS: ((sOff % L) + L) % L,
    total: sOff, lateral: lat, offTrack: false,
    item: null, itemTimer: 0, shieldT: 0, boostT: 0, spinT: 0, padCool: 0,
    skill: i === 0 ? 1 : 0.88 + rng() * 0.09,
    phase: rng() * 6.28, lapTimes: [], nextLapAt: L, lapStart: 0,
    finished: false, finishTime: 0, place: gridSlot + 1, bumpCool: 0,
  };
}

// Player starts 6th on the grid: a field to chase, a race to win.
const gridOrder = [1, 2, 3, 4, 5, 0, 6, 7];
let karts = RACERS.map((def, i) => makeKart(def, i, gridOrder.indexOf(i)));
const player = () => karts[0];

function resetRace() {
  karts = RACERS.map((def, i) => makeKart(def, i, gridOrder.indexOf(i)));
  particles = []; skids = []; shells = []; bananas = [];
  for (const b of boxes) { b.active = true; b.respawn = 0; }
  raceTime = 0; message = ''; messageT = 0; paused = false;
  updatePlaces();
}

function fmtTime(t) {
  if (!isFinite(t) || t <= 0) return '--:--.-';
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}
function ordinal(n) { return n + (['th', 'st', 'nd', 'rd'][((n % 100) > 10 && (n % 100) < 14) ? 0 : Math.min(n % 10, 4)] || 'th'); }
function angleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
function showMessage(text, dur = 2.2) { message = text; messageT = dur; }

function updatePlaces() {
  const sorted = [...karts].sort((a, b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.total - a.total;
  });
  sorted.forEach((k, i) => { k.place = i + 1; });
  return sorted;
}

function grantItem(kart) {
  // Trailing karts draw stronger items, leaders draw defensive ones.
  const r = rng();
  if (kart.place <= 2) kart.item = r < 0.4 ? 'banana' : r < 0.75 ? 'shield' : 'shell';
  else if (kart.place >= 6) kart.item = r < 0.5 ? 'boost' : r < 0.8 ? 'shell' : 'shield';
  else kart.item = ['boost', 'shell', 'shield', 'banana'][Math.floor(r * 4)];
  kart.itemTimer = 0.8 + rng() * 2.6;
  if (kart.isPlayer) { audio.pickup(); showMessage(`${ITEMS[kart.item].label}!  [SPACE]`, 1.4); }
  burst(kart.x, kart.y, 14, '#ffe45e', 130);
}

function useItem(kart) {
  if (!kart.item || kart.spinT > 0 || kart.finished) return;
  const item = kart.item;
  kart.item = null;
  if (item === 'boost') {
    kart.boostT = Math.max(kart.boostT, 1.5);
    if (kart.isPlayer) audio.boost();
  } else if (item === 'shield') {
    kart.shieldT = 12;
    if (kart.isPlayer) audio.shield();
  } else if (item === 'banana') {
    const bx = kart.x - Math.cos(kart.angle) * 40, by = kart.y - Math.sin(kart.angle) * 40;
    bananas.push({ x: bx, y: by, owner: kart, arm: 1.0 });
    if (kart.isPlayer) audio.shell();
  } else if (item === 'shell') {
    shells.push({
      x: kart.x + Math.cos(kart.angle) * 38, y: kart.y + Math.sin(kart.angle) * 38,
      angle: kart.angle, speed: 660, owner: kart, life: 6, grace: 0.6,
    });
    if (kart.isPlayer) audio.shell();
  }
}

function spinOut(kart, cause) {
  if (kart.shieldT > 0) {
    kart.shieldT = 0;
    burst(kart.x, kart.y, 18, '#4cc9f0', 170);
    if (kart.isPlayer) { audio.shield(); showMessage('SHIELD SAVED YOU!', 1.6); }
    return;
  }
  if (kart.spinT > 0) return;
  kart.spinT = 1.35;
  burst(kart.x, kart.y, 16, '#ffffff', 150);
  if (kart.isPlayer) { audio.spin(); showMessage(cause === 'banana' ? 'BANANA! YOU SPUN OUT' : 'SHELL HIT! YOU SPUN OUT', 1.8); }
}

function burst(x, y, n, color, speed) {
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2, v = speed * (0.3 + rng() * 0.7);
    particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.5 + rng() * 0.5, max: 1, color, r: 2 + rng() * 3.5, grav: 0 });
  }
}

// ---------- driving ----------
function playerInput() {
  if (autopilot) return aiInput(player());
  const has = (c) => keys.has(c) || touchKeys.has(c);
  return {
    throttle: (has('up') ? 1 : 0) + (has('down') ? -1 : 0),
    steer: (has('right') ? 1 : 0) - (has('left') ? 1 : 0),
    item: has('item'),
  };
}

function aiInput(kart) {
  const speed = Math.hypot(kart.vx, kart.vy);
  const look = 95 + speed * 0.38;
  let latTarget = Math.sin(raceTime * 0.35 + kart.phase) * 40;
  // Sidestep a banana sitting on the racing line just ahead.
  for (const b of bananas) {
    const dx = b.x - kart.x, dy = b.y - kart.y;
    const ahead = dx * Math.cos(kart.angle) + dy * Math.sin(kart.angle);
    if (ahead > 20 && ahead < 150 && Math.abs(dx * -Math.sin(kart.angle) + dy * Math.cos(kart.angle)) < 34) {
      latTarget = kart.lateral > 0 ? -52 : 52;
    }
  }
  const sm = sampleAt(track, kart.s + look);
  const tx = sm.x + sm.nx * latTarget, ty = sm.y + sm.ny * latTarget;
  const want = Math.atan2(ty - kart.y, tx - kart.x);
  const steer = Math.max(-1, Math.min(1, angleDiff(want, kart.angle) * 2.4));
  // Brake for the sharpest curvature in the next stretch of road.
  let curve = 0;
  for (let k = 4; k < 26; k += 4) {
    curve = Math.max(curve, Math.abs(track.samples[(kart.idx + k) % track.samples.length].curve));
  }
  let top = 428 * kart.skill;
  // Gentle rubber-banding keeps the pack honest without deciding the race.
  if (!kart.isPlayer) {
    const gap = player().total - kart.total;
    top *= 1 + Math.max(-0.05, Math.min(0.07, gap / 9000));
  }
  const targetSpeed = top * Math.max(0.42, Math.min(1, 1.18 - curve * 1.55));
  const fwd = kart.vx * Math.cos(kart.angle) + kart.vy * Math.sin(kart.angle);
  const throttle = fwd < targetSpeed ? 1 : (fwd > targetSpeed + 55 ? -0.7 : 0.15);
  // Item discipline: shells only with a target in range, the rest on a timer.
  let item = false;
  if (kart.item && kart.itemTimer <= 0) {
    if (kart.item === 'shell') {
      item = karts.some((o) => o !== kart && o.total > kart.total && o.total - kart.total < 620);
      if (!item && kart.itemTimer < -6) item = true;
    } else item = true;
  }
  return { throttle, steer, item };
}

function driveKart(kart, input, dt) {
  const fx = Math.cos(kart.angle), fy = Math.sin(kart.angle);
  const rx = -fy, ry = fx;
  let vf = kart.vx * fx + kart.vy * fy;
  let vr = kart.vx * rx + kart.vy * ry;
  kart.padCool = Math.max(0, kart.padCool - dt);
  kart.bumpCool = Math.max(0, kart.bumpCool - dt);
  kart.shieldT = Math.max(0, kart.shieldT - dt);
  kart.boostT = Math.max(0, kart.boostT - dt);
  kart.itemTimer -= dt;

  if (kart.spinT > 0) {
    kart.spinT -= dt;
    kart.angle += dt * 9 * Math.max(0.25, kart.spinT);
    vf *= Math.exp(-2.6 * dt);
    vr *= Math.exp(-2.6 * dt);
  } else {
    const boosting = kart.boostT > 0;
    let top = (kart.isPlayer ? 438 : 428 * kart.skill) + (boosting ? 165 : 0);
    if (kart.offTrack && !boosting) top = Math.min(top, 195);
    if (input.throttle > 0) {
      vf += 395 * input.throttle * Math.max(0, 1 - vf / top) * dt + (boosting ? 300 * dt : 0);
    } else if (input.throttle < 0) {
      if (vf > 12) vf -= 640 * dt;                    // brake
      else vf = Math.max(-150, vf - 260 * dt);        // reverse
    }
    vf -= vf * (kart.offTrack ? 0.55 : 0.12) * dt;    // rolling drag
    if (boosting) vf = Math.min(vf + 260 * dt, top);
    // Steering bites with speed; hard steering at pace breaks the rear loose.
    const speedF = Math.max(-1, Math.min(1, vf / 170));
    kart.angle += input.steer * 2.75 * speedF * dt / (1 + Math.abs(vf) / 820);
    const drifting = Math.abs(input.steer) > 0.75 && Math.abs(vf) > 300 && !kart.offTrack;
    const grip = kart.offTrack ? 3.4 : drifting ? 3.1 : 7.5;
    vr *= Math.exp(-grip * dt);
    if (drifting && rng() < 0.75) {
      particles.push({ x: kart.x - fx * 16, y: kart.y - fy * 16, vx: -fx * 40 + (rng() - 0.5) * 60, vy: -fy * 40 + (rng() - 0.5) * 60, life: 0.55, max: 0.55, color: 'rgba(235,235,240,0.85)', r: 5 + rng() * 6, grav: 0 });
      skids.push({ x: kart.x - fx * 14, y: kart.y - fy * 14, a: kart.angle, life: 5 });
    }
    if (input.item) useItem(kart);
  }
  if (kart.boostT > 0) {
    for (let i = 0; i < 2; i++) {
      particles.push({ x: kart.x - fx * 26, y: kart.y - fy * 26, vx: -fx * (190 + rng() * 120), vy: -fy * (190 + rng() * 120), life: 0.3, max: 0.3, color: rng() < 0.5 ? '#ffb703' : '#fb8500', r: 4 + rng() * 5, grav: 0 });
    }
  }
  if (kart.offTrack && Math.abs(vf) > 90 && rng() < 0.6) {
    particles.push({ x: kart.x - fx * 14, y: kart.y - fy * 14, vx: (rng() - 0.5) * 90, vy: (rng() - 0.5) * 90, life: 0.5, max: 0.5, color: '#7fbf4d', r: 3 + rng() * 3, grav: 0 });
  }
  const nfx = Math.cos(kart.angle), nfy = Math.sin(kart.angle);
  kart.vx = nfx * vf + -nfy * vr;
  kart.vy = nfy * vf + nfx * vr;
  kart.x += kart.vx * dt;
  kart.y += kart.vy * dt;
  kart.x = Math.max(30, Math.min(WORLD.w - 30, kart.x));
  kart.y = Math.max(30, Math.min(WORLD.h - 30, kart.y));
  kart.speedF = vf;

  const near = nearest(track, kart.x, kart.y, kart.idx);
  kart.idx = near.idx; kart.s = near.s; kart.lateral = near.lateral;
  kart.offTrack = near.dist > TRACK_WIDTH / 2 - 4;
  let delta = kart.s - kart.prevS;
  if (delta > L / 2) delta -= L;
  if (delta < -L / 2) delta += L;
  kart.total += delta;
  kart.prevS = kart.s;

  if (!kart.finished && kart.total >= kart.nextLapAt) {
    const lapTime = raceTime - kart.lapStart;
    kart.lapTimes.push(lapTime);
    kart.lapStart = raceTime;
    const doneLap = kart.nextLapAt / L;
    kart.nextLapAt += L;
    if (kart.isPlayer) {
      if (doneLap >= LAPS) { /* finish handled below */ }
      else if (doneLap === LAPS - 1) { showMessage('FINAL LAP!', 2.4); audio.lap(); }
      else { showMessage(`LAP ${doneLap + 1} — ${fmtTime(lapTime)}`, 2.0); audio.lap(); }
    }
  }
  if (!kart.finished && kart.total >= LAPS * L) {
    kart.finished = true;
    kart.finishTime = raceTime;
    if (kart.isPlayer) finishRace();
  }
}

function finishRace() {
  state = 'finish';
  updatePlaces();
  audio.finish();
  const p = player();
  for (let i = 0; i < 130; i++) {
    particles.push({
      x: p.x + (rng() - 0.5) * 520, y: p.y - 260 - rng() * 160,
      vx: (rng() - 0.5) * 70, vy: 60 + rng() * 130, life: 2.6 + rng() * 1.6, max: 4,
      color: ['#e63946', '#ffb703', '#4cc9f0', '#52b788', '#ff5d8f'][i % 5],
      r: 3 + rng() * 4, grav: 55, confetti: true,
    });
  }
}

function stepRace(dt) {
  raceTime += dt;
  for (const kart of karts) {
    if (kart.finished) { // victory-lap autopilot so the field keeps moving
      driveKart(kart, aiInput(kart), dt);
    } else {
      driveKart(kart, kart.isPlayer ? playerInput() : aiInput(kart), dt);
    }
  }
  // Soft kart-to-kart collision: push apart, bleed a little speed.
  for (let i = 0; i < karts.length; i++) {
    for (let j = i + 1; j < karts.length; j++) {
      const a = karts[i], b = karts[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      if (d > 0.01 && d < 36) {
        const push = (36 - d) / 2, ux = dx / d, uy = dy / d;
        a.x -= ux * push; a.y -= uy * push;
        b.x += ux * push; b.y += uy * push;
        const rel = Math.abs((a.vx - b.vx) * ux + (a.vy - b.vy) * uy);
        a.vx -= ux * rel * 0.32; a.vy -= uy * rel * 0.32;
        b.vx += ux * rel * 0.32; b.vy += uy * rel * 0.32;
        if ((a.isPlayer || b.isPlayer) && rel > 90 && player().bumpCool <= 0) {
          audio.bump(); player().bumpCool = 0.4;
        }
      }
    }
  }
  // Item boxes and boost pads.
  for (const box of boxes) {
    if (!box.active) { box.respawn -= dt; if (box.respawn <= 0) box.active = true; continue; }
    for (const kart of karts) {
      if (!kart.item && !kart.finished && Math.hypot(kart.x - box.x, kart.y - box.y) < 34) {
        box.active = false; box.respawn = 6;
        grantItem(kart);
        break;
      }
    }
  }
  for (const pad of pads) {
    for (const kart of karts) {
      if (kart.padCool <= 0 && Math.hypot(kart.x - pad.x, kart.y - pad.y) < 44) {
        kart.boostT = Math.max(kart.boostT, 1.15);
        kart.padCool = 1.2;
        if (kart.isPlayer) { audio.boost(); showMessage('BOOST PAD!', 0.9); }
      }
    }
  }
  // Shells home gently on the nearest kart ahead of them.
  for (const sh of shells) {
    sh.life -= dt; sh.grace -= dt;
    let target = null, bestD = 460;
    for (const kart of karts) {
      if (kart === sh.owner && sh.grace > 0) continue;
      if (kart.finished) continue;
      const d = Math.hypot(kart.x - sh.x, kart.y - sh.y);
      if (d < bestD) { bestD = d; target = kart; }
    }
    if (target) {
      const want = Math.atan2(target.y - sh.y, target.x - sh.x);
      sh.angle += Math.max(-2.6 * dt, Math.min(2.6 * dt, angleDiff(want, sh.angle)));
    }
    sh.x += Math.cos(sh.angle) * sh.speed * dt;
    sh.y += Math.sin(sh.angle) * sh.speed * dt;
    if (target && bestD < 30) { spinOut(target, 'shell'); sh.life = 0; }
  }
  shells = shells.filter((s) => s.life > 0);
  for (const b of bananas) {
    b.arm -= dt;
    if (b.arm > 0) continue;
    for (const kart of karts) {
      if (kart.finished) continue;
      if (Math.hypot(kart.x - b.x, kart.y - b.y) < 27) {
        spinOut(kart, 'banana');
        b.arm = 999; b.dead = true;
        break;
      }
    }
  }
  bananas = bananas.filter((b) => !b.dead);
  updatePlaces();
}

// ---------- rendering ----------
const trackPath = new Path2D();
track.samples.forEach((sm, i) => { if (i === 0) trackPath.moveTo(sm.x, sm.y); else trackPath.lineTo(sm.x, sm.y); });
trackPath.closePath();
function edgePath(side) {
  const p = new Path2D();
  track.samples.forEach((sm, i) => {
    const x = sm.x + sm.nx * side * (TRACK_WIDTH / 2 - 7), y = sm.y + sm.ny * side * (TRACK_WIDTH / 2 - 7);
    if (i === 0) p.moveTo(x, y); else p.lineTo(x, y);
  });
  p.closePath();
  return p;
}
const edgeL = edgePath(1), edgeR = edgePath(-1);
const speckles = [];
for (let i = 0; i < 900; i++) {
  const sm = track.samples[Math.floor(rng() * track.samples.length)];
  const lat = (rng() - 0.5) * (TRACK_WIDTH - 24);
  speckles.push({ x: sm.x + sm.nx * lat, y: sm.y + sm.ny * lat, r: 1 + rng() * 2.4, light: rng() < 0.5 });
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawWorld(now) {
  const viewW = W / cam.zoom, viewH = H / cam.zoom;
  const vx = cam.x - viewW / 2, vy = cam.y - viewH / 2;
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.scale(cam.zoom, cam.zoom);
  ctx.translate(-cam.x, -cam.y);

  // Grass with mowing stripes.
  ctx.fillStyle = '#57a047';
  ctx.fillRect(vx - 60, vy - 60, viewW + 120, viewH + 120);
  ctx.fillStyle = '#4f9642';
  const stripe = 150;
  for (let x = Math.floor((vx - 60) / stripe) * stripe; x < vx + viewW + 60; x += stripe * 2) {
    ctx.fillRect(x, vy - 60, stripe, viewH + 120);
  }
  for (const f of decor.flowers) {
    if (f.x < vx - 20 || f.x > vx + viewW + 20 || f.y < vy - 20 || f.y > vy + viewH + 20) continue;
    ctx.fillStyle = f.c;
    ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.29); ctx.fill();
  }

  // Grandstands and tents (behind the road furniture, facing the grid).
  for (const st of decor.stands) drawStand(st, now);
  for (const t of decor.tents) drawTent(t);

  // Road: shadow, red/white kerbs, asphalt, edges, centre dashes.
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.save(); ctx.translate(7, 12);
  ctx.strokeStyle = 'rgba(20,40,20,0.28)'; ctx.lineWidth = TRACK_WIDTH + 40;
  ctx.stroke(trackPath); ctx.restore();
  ctx.strokeStyle = '#d90429'; ctx.lineWidth = TRACK_WIDTH + 30; ctx.setLineDash([]);
  ctx.stroke(trackPath);
  ctx.strokeStyle = '#f8f9fa'; ctx.setLineDash([48, 48]); ctx.lineDashOffset = 24;
  ctx.stroke(trackPath);
  ctx.setLineDash([]);
  ctx.strokeStyle = '#3d434e'; ctx.lineWidth = TRACK_WIDTH;
  ctx.stroke(trackPath);
  ctx.strokeStyle = 'rgba(255,255,255,0.05)'; ctx.lineWidth = TRACK_WIDTH - 44;
  ctx.stroke(trackPath);
  for (const sp of speckles) {
    if (sp.x < vx - 10 || sp.x > vx + viewW + 10 || sp.y < vy - 10 || sp.y > vy + viewH + 10) continue;
    ctx.fillStyle = sp.light ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.13)';
    ctx.beginPath(); ctx.arc(sp.x, sp.y, sp.r, 0, 6.29); ctx.fill();
  }
  ctx.strokeStyle = 'rgba(248,249,250,0.85)'; ctx.lineWidth = 4;
  ctx.stroke(edgeL); ctx.stroke(edgeR);
  ctx.strokeStyle = 'rgba(255,209,102,0.5)'; ctx.lineWidth = 5; ctx.setLineDash([30, 36]);
  ctx.stroke(trackPath); ctx.setLineDash([]);

  drawStartLineAndGrid();
  for (const pad of pads) drawPad(pad, now);
  for (const sk of skids) {
    ctx.save(); ctx.translate(sk.x, sk.y); ctx.rotate(sk.a);
    ctx.fillStyle = `rgba(18,18,22,${Math.min(0.4, sk.life * 0.12)})`;
    ctx.fillRect(-7, -13, 14, 5); ctx.fillRect(-7, 8, 14, 5);
    ctx.restore();
  }
  for (const cone of decor.cones) drawCone(cone);
  for (const tire of decor.tires) drawTire(tire);
  for (const b of bananas) drawBanana(b);
  for (const box of boxes) if (box.active) drawBox(box, now);
  for (const tree of decor.trees) {
    if (tree.x < vx - 70 || tree.x > vx + viewW + 70 || tree.y < vy - 70 || tree.y > vy + viewH + 70) continue;
    drawTree(tree);
  }
  for (const sh of shells) drawShell(sh);
  const sorted = [...karts].sort((a, b) => a.y - b.y);
  for (const kart of sorted) drawKart(kart, now);
  for (const p of particles) {
    ctx.globalAlpha = Math.max(0, Math.min(1, p.life / (p.max * 0.7)));
    ctx.fillStyle = p.color;
    if (p.confetti) ctx.fillRect(p.x - p.r / 2, p.y - p.r / 2, p.r, p.r * 0.6);
    else { ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.29); ctx.fill(); }
  }
  ctx.globalAlpha = 1;
  ctx.restore();

  // Warm sunset wash + vignette.
  const grad = ctx.createRadialGradient(W / 2, H * 0.42, H * 0.35, W / 2, H / 2, H * 0.95);
  grad.addColorStop(0, 'rgba(255,170,80,0.05)');
  grad.addColorStop(1, 'rgba(20,16,48,0.30)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
}

function drawStartLineAndGrid() {
  const sm = sampleAt(track, 0);
  const ang = Math.atan2(sm.ty, sm.tx);
  ctx.save(); ctx.translate(sm.x, sm.y); ctx.rotate(ang);
  const sq = 14, rows = 2, cols = Math.floor(TRACK_WIDTH / sq);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      ctx.fillStyle = (r + c) % 2 ? '#15161a' : '#f8f9fa';
      ctx.fillRect(-sq + r * sq, -TRACK_WIDTH / 2 + c * sq + (TRACK_WIDTH - cols * sq) / 2, sq, sq);
    }
  }
  ctx.restore();
  // Painted grid slots.
  ctx.strokeStyle = 'rgba(248,249,250,0.75)'; ctx.lineWidth = 3;
  for (let slot = 0; slot < 8; slot++) {
    const row = Math.floor(slot / 2), col = slot % 2;
    const g = sampleAt(track, -46 - row * 58 - col * 18);
    const lat = col === 0 ? -42 : 42;
    ctx.save();
    ctx.translate(g.x + g.nx * lat, g.y + g.ny * lat);
    ctx.rotate(Math.atan2(g.ty, g.tx));
    ctx.strokeRect(-26, -19, 52, 38);
    ctx.restore();
  }
  // Start gantry: two posts and a banner across the line.
  const gx = sm.x, gy = sm.y;
  ctx.fillStyle = '#22223b';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(gx + sm.nx * side * (TRACK_WIDTH / 2 + 24), gy + sm.ny * side * (TRACK_WIDTH / 2 + 24), 11, 0, 6.29);
    ctx.fill();
  }
  ctx.save(); ctx.translate(gx, gy); ctx.rotate(ang + Math.PI / 2);
  ctx.fillStyle = '#22223b';
  roundRect(-TRACK_WIDTH / 2 - 30, -17, TRACK_WIDTH + 60, 34, 8); ctx.fill();
  ctx.fillStyle = '#ffd166';
  ctx.font = '800 21px "Trebuchet MS", sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('SUNSET KART GP', 0, 1);
  ctx.restore();
}

function drawPad(pad, now) {
  ctx.save(); ctx.translate(pad.x, pad.y); ctx.rotate(pad.angle);
  const pulse = 0.75 + Math.sin(now * 6) * 0.25;
  ctx.fillStyle = `rgba(255,133,0,${0.35 * pulse})`;
  roundRect(-42, -34, 84, 68, 10); ctx.fill();
  ctx.strokeStyle = '#ffb703'; ctx.lineWidth = 3;
  for (let i = -1; i <= 1; i++) {
    ctx.beginPath();
    ctx.moveTo(i * 24 - 9, -20); ctx.lineTo(i * 24 + 9, 0); ctx.lineTo(i * 24 - 9, 20);
    ctx.stroke();
  }
  ctx.restore();
}

function drawBox(box, now) {
  const bob = Math.sin(now * 3.4 + box.phase) * 4;
  ctx.save(); ctx.translate(box.x, box.y + bob); ctx.rotate(Math.sin(now * 2 + box.phase) * 0.22);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath(); ctx.ellipse(0, 20 - bob, 17, 6, 0, 0, 6.29); ctx.fill();
  const g = ctx.createLinearGradient(-17, -17, 17, 17);
  g.addColorStop(0, '#ffe45e'); g.addColorStop(0.55, '#ffb703'); g.addColorStop(1, '#fb8500');
  ctx.fillStyle = g;
  roundRect(-17, -17, 34, 34, 7); ctx.fill();
  ctx.strokeStyle = '#fff3d6'; ctx.lineWidth = 2.5; ctx.stroke();
  ctx.fillStyle = '#7a3b00';
  ctx.font = '900 24px "Trebuchet MS", sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('?', 0, 1);
  ctx.restore();
}

function drawBanana(b) {
  ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(0.7);
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.beginPath(); ctx.ellipse(2, 4, 13, 6, 0, 0, 6.29); ctx.fill();
  ctx.strokeStyle = '#ffe45e'; ctx.lineWidth = 7; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.arc(0, -2, 11, 0.25 * Math.PI, 0.95 * Math.PI); ctx.stroke();
  ctx.strokeStyle = '#e9c46a'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(0, -2, 11, 0.35 * Math.PI, 0.85 * Math.PI); ctx.stroke();
  ctx.restore();
}

function drawShell(sh) {
  ctx.save(); ctx.translate(sh.x, sh.y); ctx.rotate(sh.angle);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath(); ctx.ellipse(2, 4, 15, 9, 0, 0, 6.29); ctx.fill();
  const g = ctx.createRadialGradient(-4, -5, 2, 0, 0, 16);
  g.addColorStop(0, '#95d5b2'); g.addColorStop(1, '#2d6a4f');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(0, 0, 15, 0, 6.29); ctx.fill();
  ctx.strokeStyle = '#f1faee'; ctx.lineWidth = 3; ctx.stroke();
  ctx.fillStyle = '#f1faee';
  for (const [x, y] of [[-5, -5], [6, -3], [0, 6]]) {
    ctx.beginPath(); ctx.arc(x, y, 3.4, 0, 6.29); ctx.fill();
  }
  ctx.restore();
}

function drawCone(c) {
  ctx.fillStyle = 'rgba(0,0,0,0.2)';
  ctx.beginPath(); ctx.ellipse(c.x + 2, c.y + 4, 9, 4, 0, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#f77f00';
  ctx.beginPath(); ctx.moveTo(c.x - 8, c.y + 7); ctx.lineTo(c.x, c.y - 11); ctx.lineTo(c.x + 8, c.y + 7); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#f8f9fa'; ctx.fillRect(c.x - 4.5, c.y - 1, 9, 4);
}
function drawTire(t) {
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.beginPath(); ctx.ellipse(t.x + 3, t.y + 5, 17, 8, 0, 0, 6.29); ctx.fill();
  ctx.fillStyle = t.c;
  ctx.beginPath(); ctx.arc(t.x, t.y, 16, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#22252c';
  ctx.beginPath(); ctx.arc(t.x, t.y, 8.5, 0, 6.29); ctx.fill();
}
function drawTree(t) {
  ctx.fillStyle = 'rgba(20,50,20,0.30)';
  ctx.beginPath(); ctx.ellipse(t.x + t.r * 0.35, t.y + t.r * 0.45, t.r, t.r * 0.55, 0, 0, 6.29); ctx.fill();
  if (t.pine) {
    ctx.fillStyle = '#1e5c38';
    ctx.beginPath();
    ctx.moveTo(t.x, t.y - t.r * 1.5); ctx.lineTo(t.x - t.r * 0.8, t.y + t.r * 0.7); ctx.lineTo(t.x + t.r * 0.8, t.y + t.r * 0.7);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#2a7a4a';
    ctx.beginPath();
    ctx.moveTo(t.x, t.y - t.r * 1.5); ctx.lineTo(t.x - t.r * 0.45, t.y + t.r * 0.1); ctx.lineTo(t.x + t.r * 0.45, t.y + t.r * 0.1);
    ctx.closePath(); ctx.fill();
  } else {
    const greens = ['#2e7d32', '#388e3c', '#43a047'];
    for (let i = 0; i < 4; i++) {
      const a = i * 1.7 + t.hue * 6, d = t.r * 0.42;
      ctx.fillStyle = greens[i % 3];
      ctx.beginPath(); ctx.arc(t.x + Math.cos(a) * d, t.y + Math.sin(a) * d, t.r * 0.72, 0, 6.29); ctx.fill();
    }
    ctx.fillStyle = '#66bb4a';
    ctx.beginPath(); ctx.arc(t.x - t.r * 0.2, t.y - t.r * 0.25, t.r * 0.5, 0, 6.29); ctx.fill();
  }
}
function drawStand(st, now) {
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  roundRect(st.x - st.w / 2 + 6, st.y - st.h / 2 + 10, st.w, st.h, 8); ctx.fill();
  ctx.fillStyle = '#e9ecef';
  roundRect(st.x - st.w / 2, st.y - st.h / 2, st.w, st.h, 8); ctx.fill();
  // Crowd rows of coloured dots, bobbing gently.
  const cols = Math.floor(st.w / 13), rows = Math.floor((st.h - 18) / 11);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const hsh = Math.sin((r * 131 + c * 57 + st.x) * 12.9898) * 43758.5453;
      const frac = hsh - Math.floor(hsh);
      ctx.fillStyle = ['#e63946', '#4361ee', '#ffb703', '#2a9d8f', '#ff5d8f', '#f8f9fa'][Math.floor(frac * 6)];
      const bob = Math.sin(now * 5 + frac * 20) * 1.4;
      ctx.beginPath();
      ctx.arc(st.x - st.w / 2 + 9 + c * 13, st.y - st.h / 2 + 12 + r * 11 + bob, 3.6, 0, 6.29);
      ctx.fill();
    }
  }
  ctx.fillStyle = '#22223b';
  roundRect(st.x - st.w / 2, st.y - st.h / 2 - 12, st.w, 14, 6); ctx.fill();
}
function drawTent(t) {
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.beginPath(); ctx.ellipse(t.x + 5, t.y + 16, 52, 14, 0, 0, 6.29); ctx.fill();
  ctx.fillStyle = t.c;
  ctx.beginPath(); ctx.moveTo(t.x - 52, t.y + 16); ctx.lineTo(t.x, t.y - 34); ctx.lineTo(t.x + 52, t.y + 16); ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.beginPath(); ctx.moveTo(t.x - 18, t.y + 16); ctx.lineTo(t.x, t.y - 34); ctx.lineTo(t.x + 18, t.y + 16); ctx.closePath(); ctx.fill();
}

function drawKart(kart, now) {
  ctx.save(); ctx.translate(kart.x, kart.y);
  // Name tag + player marker (unrotated).
  ctx.font = '800 13px "Trebuchet MS", sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const label = kart.isPlayer ? '▼ YOU' : kart.name;
  const tw = ctx.measureText(label).width + 14;
  ctx.fillStyle = kart.isPlayer ? 'rgba(255,209,102,0.95)' : 'rgba(16,19,28,0.62)';
  roundRect(-tw / 2, -46, tw, 19, 9); ctx.fill();
  ctx.fillStyle = kart.isPlayer ? '#5c2e00' : '#f8f9fa';
  ctx.fillText(label, 0, -36);
  ctx.rotate(kart.angle);
  // Shadow.
  ctx.fillStyle = 'rgba(0,0,0,0.30)';
  ctx.beginPath(); ctx.ellipse(3, 6, 27, 17, 0, 0, 6.29); ctx.fill();
  // Wheels.
  ctx.fillStyle = '#15161a';
  for (const [wx, wy, ww] of [[15, -17, 13], [15, 12, 13], [-17, -18, 15], [-17, 13, 15]]) {
    roundRect(wx - ww / 2, wy - 4.5, ww, 9, 4); ctx.fill();
  }
  ctx.fillStyle = '#ced4da';
  for (const [wx, wy] of [[15, -17], [15, 17], [-17, -18], [-17, 18]]) {
    ctx.beginPath(); ctx.arc(wx, wy, 2.6, 0, 6.29); ctx.fill();
  }
  // Body with a glossy gradient, nose cone and side pods.
  const g = ctx.createLinearGradient(0, -16, 0, 16);
  g.addColorStop(0, kart.color); g.addColorStop(1, kart.dark);
  ctx.fillStyle = g;
  roundRect(-24, -15, 46, 30, 11); ctx.fill();
  ctx.beginPath(); // nose
  ctx.moveTo(18, -10); ctx.lineTo(34, 0); ctx.lineTo(18, 10); ctx.closePath(); ctx.fill();
  ctx.fillStyle = kart.dark;
  roundRect(-6, -19, 22, 8, 4); ctx.fill();
  roundRect(-6, 11, 22, 8, 4); ctx.fill();
  // Spoiler.
  ctx.fillStyle = '#22223b';
  roundRect(-30, -19, 8, 38, 3); ctx.fill();
  ctx.fillStyle = kart.color;
  roundRect(-30, -19, 8, 7, 3); ctx.fill();
  roundRect(-30, 12, 8, 7, 3); ctx.fill();
  // Racing stripe + seat + driver.
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.fillRect(6, -3, 24, 6);
  ctx.fillStyle = '#22223b';
  roundRect(-16, -10, 18, 20, 6); ctx.fill();
  ctx.fillStyle = kart.color; // suit shoulders
  ctx.beginPath(); ctx.arc(-6, 0, 9.5, 0, 6.29); ctx.fill();
  const hg = ctx.createRadialGradient(-9, -4, 2, -6, 0, 10);
  hg.addColorStop(0, '#ffffff'); hg.addColorStop(0.35, kart.helmet); hg.addColorStop(1, kart.dark);
  ctx.fillStyle = hg;
  ctx.beginPath(); ctx.arc(-6, 0, 8.6, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#1b263b'; // visor
  ctx.beginPath(); ctx.ellipse(-1.5, 0, 4.2, 6.4, 0, 0, 6.29); ctx.fill();
  // Number roundel on the nose.
  ctx.fillStyle = '#f8f9fa';
  ctx.beginPath(); ctx.arc(17, 0, 7.5, 0, 6.29); ctx.fill();
  ctx.fillStyle = kart.dark;
  ctx.font = '900 11px "Trebuchet MS", sans-serif';
  ctx.fillText(String(kart.i + 1), 17, 0.5);
  ctx.restore();
  if (kart.shieldT > 0) {
    ctx.save(); ctx.translate(kart.x, kart.y);
    ctx.strokeStyle = `rgba(76,201,240,${0.65 + Math.sin(now * 7) * 0.25})`;
    ctx.lineWidth = 3.5;
    ctx.fillStyle = 'rgba(76,201,240,0.13)';
    ctx.beginPath(); ctx.arc(0, 0, 40, 0, 6.29); ctx.fill(); ctx.stroke();
    ctx.restore();
  }
  if (kart.isPlayer) {
    ctx.save(); ctx.translate(kart.x, kart.y);
    ctx.strokeStyle = 'rgba(255,209,102,0.85)'; ctx.lineWidth = 2.5;
    ctx.setLineDash([7, 7]); ctx.lineDashOffset = -now * 26;
    ctx.beginPath(); ctx.arc(0, 0, 37, 0, 6.29); ctx.stroke();
    ctx.restore();
  }
}

// ---------- HUD ----------
function panel(x, y, w, h, alpha = 0.72) {
  ctx.fillStyle = `rgba(13,16,26,${alpha})`;
  roundRect(x, y, w, h, 14); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.lineWidth = 1.5; ctx.stroke();
}
function drawHUD(now) {
  const p = player();
  const lap = Math.max(1, Math.min(LAPS, Math.floor(p.total / L) + 1));
  // Position / lap / time, top-left.
  panel(18, 16, 216, 118);
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#ffd166';
  ctx.font = '900 54px "Trebuchet MS", sans-serif';
  ctx.fillText(ordinal(p.place), 34, 72);
  ctx.fillStyle = '#f8f9fa';
  ctx.font = '800 19px "Trebuchet MS", sans-serif';
  ctx.fillText(`of 8`, 128, 72);
  ctx.font = '800 21px "Trebuchet MS", sans-serif';
  ctx.fillText(`LAP ${lap}/${LAPS}`, 34, 102);
  ctx.fillStyle = '#adb5bd';
  ctx.font = '700 17px "Trebuchet MS", sans-serif';
  ctx.fillText(fmtTime(raceTime), 132, 102);
  const best = p.lapTimes.length ? Math.min(...p.lapTimes) : 0;
  ctx.font = '600 13px "Trebuchet MS", sans-serif';
  ctx.fillText(best ? `best lap ${fmtTime(best)}` : 'first across the line wins', 34, 124);

  // Minimap + standings, top-right.
  panel(W - 262, 16, 244, 168);
  const mx = W - 262 + 14, my = 30, mw = 216, mh = 118;
  const sx = mw / WORLD.w, sy = mh / WORLD.h, sc = Math.min(sx, sy);
  const ox = mx + (mw - WORLD.w * sc) / 2, oy = my + (mh - WORLD.h * sc) / 2;
  ctx.strokeStyle = 'rgba(248,249,250,0.75)'; ctx.lineWidth = 5; ctx.lineJoin = 'round';
  ctx.beginPath();
  track.samples.forEach((sm, i) => {
    const x = ox + sm.x * sc, y = oy + sm.y * sc;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.closePath(); ctx.stroke();
  for (const kart of karts) {
    ctx.fillStyle = kart.color;
    ctx.beginPath(); ctx.arc(ox + kart.x * sc, oy + kart.y * sc, kart.isPlayer ? 6 : 4.5, 0, 6.29); ctx.fill();
    if (kart.isPlayer) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke(); }
  }
  ctx.fillStyle = '#adb5bd'; ctx.font = '700 12px "Trebuchet MS", sans-serif';
  ctx.fillText('SUNSET CIRCUIT', mx, my + mh + 24);

  const sorted = updatePlaces();
  panel(W - 262, 196, 244, 8 * 25 + 16);
  sorted.forEach((kart, i) => {
    const y = 196 + 26 + i * 25;
    if (kart.isPlayer) {
      ctx.fillStyle = 'rgba(255,209,102,0.20)';
      roundRect(W - 254, y - 17, 228, 23, 7); ctx.fill();
    }
    ctx.fillStyle = '#f8f9fa'; ctx.font = '800 15px "Trebuchet MS", sans-serif';
    ctx.fillText(`${i + 1}.`, W - 244, y);
    ctx.fillStyle = kart.color;
    ctx.beginPath(); ctx.arc(W - 214, y - 5, 6, 0, 6.29); ctx.fill();
    ctx.fillStyle = kart.isPlayer ? '#ffd166' : '#e9ecef';
    ctx.fillText(kart.name, W - 200, y);
    ctx.fillStyle = '#adb5bd'; ctx.font = '600 13px "Trebuchet MS", sans-serif'; ctx.textAlign = 'right';
    const gap = kart.finished ? fmtTime(kart.finishTime) : (i === 0 ? 'leader' : `-${Math.max(0, Math.round((sorted[0].total - kart.total) / 9))}m`);
    ctx.fillText(gap, W - 34, y);
    ctx.textAlign = 'left';
  });

  // Item slot, bottom-left.
  panel(18, H - 118, 196, 100);
  ctx.fillStyle = '#adb5bd'; ctx.font = '700 12px "Trebuchet MS", sans-serif';
  ctx.fillText('ITEM  [SPACE]', 34, H - 92);
  if (p.item) {
    const item = ITEMS[p.item];
    const pulse = 1 + Math.sin(now * 6) * 0.04;
    ctx.save(); ctx.translate(66, H - 52); ctx.scale(pulse, pulse);
    ctx.fillStyle = item.color;
    roundRect(-27, -27, 54, 54, 12); ctx.fill();
    ctx.fillStyle = '#22223b'; ctx.font = '900 32px "Trebuchet MS", sans-serif';
    ctx.textAlign = 'center'; ctx.fillText(item.icon, 0, 11); ctx.textAlign = 'left';
    ctx.restore();
    ctx.fillStyle = '#f8f9fa'; ctx.font = '900 22px "Trebuchet MS", sans-serif';
    ctx.fillText(item.label, 108, H - 44);
  } else {
    ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 2; ctx.setLineDash([6, 6]);
    roundRect(39, H - 79, 54, 54, 12); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = '#6c757d'; ctx.font = '700 15px "Trebuchet MS", sans-serif';
    ctx.fillText('grab a ? box', 108, H - 44);
  }
  if (p.shieldT > 0) {
    ctx.fillStyle = '#4cc9f0'; ctx.font = '800 13px "Trebuchet MS", sans-serif';
    ctx.fillText('SHIELD ACTIVE', 108, H - 24);
  }

  // Speedometer, bottom-right.
  const kmh = Math.round(Math.abs(p.speedF || 0) * 0.42);
  panel(W - 214, H - 118, 196, 100);
  ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.lineWidth = 10; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.arc(W - 116, H - 38, 52, Math.PI * 0.95, Math.PI * 2.05); ctx.stroke();
  const frac = Math.min(1, kmh / 260);
  ctx.strokeStyle = p.boostT > 0 ? '#fb8500' : '#ffd166';
  ctx.beginPath(); ctx.arc(W - 116, H - 38, 52, Math.PI * 0.95, Math.PI * (0.95 + 1.1 * frac)); ctx.stroke();
  ctx.fillStyle = '#f8f9fa'; ctx.font = '900 40px "Trebuchet MS", sans-serif'; ctx.textAlign = 'center';
  ctx.fillText(String(kmh), W - 116, H - 40);
  ctx.fillStyle = '#adb5bd'; ctx.font = '700 12px "Trebuchet MS", sans-serif';
  ctx.fillText(p.boostT > 0 ? 'km/h · TURBO!' : 'km/h', W - 116, H - 20);
  ctx.textAlign = 'left';

  // Controls hint, bottom-centre.
  ctx.fillStyle = 'rgba(13,16,26,0.55)';
  roundRect(W / 2 - 300, H - 42, 600, 30, 15); ctx.fill();
  ctx.fillStyle = '#dee2e6'; ctx.font = '600 14px "Trebuchet MS", sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('W / Up drive · S / Down brake · A D steer · SPACE item · P pause · R restart · M mute', W / 2, H - 22);
  ctx.textAlign = 'left';

  // Centre message + wrong-way warning.
  const near = track.samples[p.idx];
  const wrongWay = state === 'race' && (p.vx * near.tx + p.vy * near.ty) < -85;
  const banner = wrongWay ? '⚠ WRONG WAY!' : (messageT > 0 ? message : '');
  if (banner) {
    ctx.font = '900 40px "Trebuchet MS", sans-serif';
    const tw = ctx.measureText(banner).width + 56;
    ctx.fillStyle = wrongWay ? 'rgba(157,27,46,0.88)' : 'rgba(13,16,26,0.78)';
    roundRect(W / 2 - tw / 2, 104, tw, 62, 16); ctx.fill();
    ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center';
    ctx.fillText(banner, W / 2, 147);
    ctx.textAlign = 'left';
  }
}

function drawCountdown() {
  const n = Math.ceil(countdownT);
  const label = countdownT <= 0.25 ? 'GO!' : String(Math.min(3, Math.max(1, n)));
  ctx.fillStyle = 'rgba(13,16,26,0.35)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.font = '900 150px "Trebuchet MS", sans-serif';
  ctx.lineWidth = 14; ctx.strokeStyle = 'rgba(13,16,26,0.85)';
  ctx.strokeText(label, W / 2, 238);
  ctx.fillStyle = label === 'GO!' ? '#52b788' : '#ffd166';
  ctx.fillText(label, W / 2, 238);
  ctx.font = '800 24px "Trebuchet MS", sans-serif';
  ctx.fillStyle = '#f8f9fa';
  ctx.fillText('3 laps · 8 karts · first across the line wins', W / 2, H - 76);
  ctx.textAlign = 'left';
}

function drawMenu() {
  ctx.fillStyle = 'rgba(10,12,22,0.58)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  const g = ctx.createLinearGradient(0, 120, 0, 250);
  g.addColorStop(0, '#ffe45e'); g.addColorStop(0.55, '#ffb703'); g.addColorStop(1, '#fb8500');
  ctx.font = '900 92px "Trebuchet MS", sans-serif';
  ctx.lineWidth = 12; ctx.strokeStyle = 'rgba(20,16,40,0.9)';
  ctx.strokeText('SUNSET KART', W / 2, 196);
  ctx.fillStyle = g; ctx.fillText('SUNSET KART', W / 2, 196);
  ctx.font = '900 54px "Trebuchet MS", sans-serif';
  ctx.strokeText('GRAND PRIX', W / 2, 258);
  ctx.fillStyle = '#f8f9fa'; ctx.fillText('GRAND PRIX', W / 2, 258);
  ctx.font = '700 21px "Trebuchet MS", sans-serif';
  ctx.fillStyle = '#dee2e6';
  ctx.fillText('Eight karts. Three laps. Item boxes, boost pads, shells and bananas.', W / 2, 304);
  ctx.fillText('You start 6th on the grid — be first across the finish line.', W / 2, 334);
  // Start button.
  const bx = W / 2 - 150, by = 380;
  const bg = ctx.createLinearGradient(0, by, 0, by + 72);
  bg.addColorStop(0, '#e63946'); bg.addColorStop(1, '#9d1b2e');
  ctx.fillStyle = bg; roundRect(bx, by, 300, 72, 18); ctx.fill();
  ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 3; ctx.stroke();
  ctx.fillStyle = '#fff'; ctx.font = '900 34px "Trebuchet MS", sans-serif';
  ctx.fillText('▶ START RACE', W / 2, by + 48);
  panel(W / 2 - 330, 492, 660, 148, 0.8);
  ctx.fillStyle = '#ffd166'; ctx.font = '800 17px "Trebuchet MS", sans-serif';
  ctx.fillText('HOW TO PLAY', W / 2, 524);
  ctx.fillStyle = '#e9ecef'; ctx.font = '600 17px "Trebuchet MS", sans-serif';
  ctx.fillText('W / Up accelerate      S / Down brake & reverse      A D / arrows steer (hard steering drifts)', W / 2, 556);
  ctx.fillText('SPACE use item — TURBO · SHIELD · BANANA · homing SHELL', W / 2, 586);
  ctx.fillText('Orange chevron pads boost you. Grass slows you down. P pause · R restart · M mute', W / 2, 616);
  ctx.textAlign = 'left';
}

function drawFinish(now = 0) {
  const sorted = updatePlaces();
  const p = player();
  ctx.fillStyle = 'rgba(10,12,22,0.55)';
  ctx.fillRect(0, 0, W, H);
  panel(W / 2 - 300, 74, 600, 560, 0.92);
  ctx.textAlign = 'center';
  ctx.font = '900 58px "Trebuchet MS", sans-serif';
  ctx.fillStyle = p.place === 1 ? '#ffd166' : '#f8f9fa';
  ctx.fillText(p.place === 1 ? '🏆 YOU WIN!' : `FINISHED ${ordinal(p.place).toUpperCase()}`, W / 2, 152);
  ctx.font = '700 20px "Trebuchet MS", sans-serif';
  ctx.fillStyle = '#dee2e6';
  const best = p.lapTimes.length ? Math.min(...p.lapTimes) : 0;
  ctx.fillText(`Race time ${fmtTime(p.finishTime)} · best lap ${fmtTime(best)}`, W / 2, 188);
  sorted.forEach((kart, i) => {
    const y = 240 + i * 40;
    if (kart.isPlayer) {
      ctx.fillStyle = 'rgba(255,209,102,0.22)';
      roundRect(W / 2 - 262, y - 27, 524, 36, 10); ctx.fill();
    }
    ctx.textAlign = 'left';
    ctx.fillStyle = i === 0 ? '#ffd166' : '#f8f9fa';
    ctx.font = '900 22px "Trebuchet MS", sans-serif';
    ctx.fillText(`${i + 1}`, W / 2 - 238, y);
    ctx.fillStyle = kart.color;
    ctx.beginPath(); ctx.arc(W / 2 - 196, y - 7, 9, 0, 6.29); ctx.fill();
    ctx.fillStyle = kart.isPlayer ? '#ffd166' : '#e9ecef';
    ctx.fillText(kart.name, W / 2 - 176, y);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#adb5bd'; ctx.font = '700 18px "Trebuchet MS", sans-serif';
    ctx.fillText(kart.finished ? fmtTime(kart.finishTime) : `+${Math.max(1, Math.round((LAPS * L - kart.total) / 9))}m to go`, W / 2 + 238, y);
  });
  ctx.textAlign = 'center';
  const bx = W / 2 - 140, by = 556;
  const bg = ctx.createLinearGradient(0, by, 0, by + 58);
  bg.addColorStop(0, '#e63946'); bg.addColorStop(1, '#9d1b2e');
  ctx.fillStyle = bg; roundRect(bx, by, 280, 58, 16); ctx.fill();
  ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 3; ctx.stroke();
  ctx.fillStyle = '#fff'; ctx.font = '900 27px "Trebuchet MS", sans-serif';
  ctx.fillText('↻ RACE AGAIN (R)', W / 2, by + 39);
  ctx.textAlign = 'left';
  // Falling confetti over the results panel.
  for (let i = 0; i < 90; i++) {
    const h1 = Math.sin(i * 127.1) * 43758.5453, fx = h1 - Math.floor(h1);
    const h2 = Math.sin(i * 311.7) * 12543.123, fy = h2 - Math.floor(h2);
    const x = fx * W, y = ((fy * H + now * (46 + fy * 70)) % (H + 24)) - 12;
    ctx.save(); ctx.translate(x, y); ctx.rotate(now * 2 + i);
    ctx.fillStyle = ['#e63946', '#ffb703', '#4cc9f0', '#52b788', '#ff5d8f'][i % 5];
    ctx.fillRect(-4, -2.5, 8, 5);
    ctx.restore();
  }
}

function drawPaused() {
  ctx.fillStyle = 'rgba(10,12,22,0.55)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#f8f9fa'; ctx.font = '900 64px "Trebuchet MS", sans-serif';
  ctx.fillText('PAUSED', W / 2, H / 2);
  ctx.font = '700 20px "Trebuchet MS", sans-serif';
  ctx.fillText('Press P to resume · R to restart', W / 2, H / 2 + 44);
  ctx.textAlign = 'left';
}

// ---------- staged screenshot scenes ----------
function placeKart(kart, s, lat, total, speed) {
  const sm = sampleAt(track, s);
  kart.x = sm.x + sm.nx * lat; kart.y = sm.y + sm.ny * lat;
  kart.angle = Math.atan2(sm.ty, sm.tx);
  kart.vx = sm.tx * speed; kart.vy = sm.ty * speed;
  kart.speedF = speed;
  kart.idx = sm.idx; kart.s = ((s % L) + L) % L; kart.prevS = kart.s;
  kart.total = total; kart.lateral = lat; kart.offTrack = false;
  kart.nextLapAt = (Math.floor(total / L) + 1) * L;
}

function stageShot(name) {
  resetRace();
  if (name === 'grid') {
    state = 'countdown'; countdownT = 2.6; raceTime = 0;
    const sm = sampleAt(track, -110);
    cam = { x: sm.x + 40, y: sm.y + 30, zoom: 0.98 };
  } else if (name === 'race') {
    state = 'race'; raceTime = 47.3;
    const base = 0.40 * L;
    const layout = [ // [kart, sOffset, lateral, speed]
      [0, 0, -26, 520], [1, 95, 34, 430], [2, 55, -52, 445], [3, -80, 40, 438],
      [4, -150, -38, 425], [5, 170, 8, 452], [6, -235, 16, 418], [7, -320, -20, 405],
    ];
    for (const [i, off, lat, spd] of layout) placeKart(karts[i], base + off, lat, L + base + off, spd);
    player().boostT = 1.2; player().item = 'shell';
    player().lapTimes = [21.4];
    karts[2].shieldT = 8;
    const bp = sampleAt(track, base - 190);
    bananas.push({ x: bp.x + bp.nx * 20, y: bp.y + bp.ny * 20, owner: karts[3], arm: 0 });
    for (let i = 0; i < 26; i++) { // boost flames + drift smoke, frozen mid-frame
      const p = player();
      particles.push({ x: p.x - Math.cos(p.angle) * (30 + rng() * 55), y: p.y - Math.sin(p.angle) * (30 + rng() * 55) + (rng() - 0.5) * 22, vx: 0, vy: 0, life: 0.3, max: 0.3, color: rng() < 0.5 ? '#ffb703' : '#fb8500', r: 4 + rng() * 6, grav: 0 });
    }
    showMessage('LAP 2 — 21.4', 9);
    cam = { x: player().x + 60, y: player().y, zoom: 0.92 };
    updatePlaces();
  } else if (name === 'item') {
    state = 'race'; raceTime = 18.6;
    const base = 0.31 * L; // an item-box row
    const layout = [
      [0, 26, 0, 455], [1, 150, -44, 440], [2, -70, 46, 432], [3, -165, -30, 424],
      [4, 265, 30, 448], [5, -260, 8, 415], [6, -350, -44, 408], [7, 390, -12, 452],
    ];
    for (const [i, off, lat, spd] of layout) placeKart(karts[i], base + off, lat, base + off, spd);
    player().item = 'boost';
    karts[1].shieldT = 9;
    const sh = sampleAt(track, base + 300);
    shells.push({ x: sh.x + sh.nx * -18, y: sh.y + sh.ny * -18, angle: Math.atan2(sh.ty, sh.tx), speed: 660, owner: player(), life: 5, grace: 0 });
    const bp = sampleAt(track, base + 205);
    bananas.push({ x: bp.x + bp.nx * 42, y: bp.y + bp.ny * 42, owner: karts[4], arm: 0 });
    burst(player().x, player().y, 22, '#ffe45e', 160);
    showMessage('TURBO!  [SPACE]', 9);
    cam = { x: player().x + 70, y: player().y, zoom: 0.94 };
    updatePlaces();
  } else if (name === 'finish') {
    state = 'finish'; raceTime = 63.8;
    const layout = [
      [0, 130, 0, 380], [1, -60, -40, 420], [2, -190, 36, 415], [3, -330, -18, 405],
      [4, -470, 44, 398], [5, -610, -38, 392], [6, -760, 12, 386], [7, -920, -24, 378],
    ];
    for (const [i, off, lat, spd] of layout) {
      placeKart(karts[i], off, lat, LAPS * L + off, spd);
    }
    player().finished = true; player().finishTime = 63.8;
    player().lapTimes = [22.1, 20.9, 20.8];
    karts[1].finished = true; karts[1].finishTime = 65.2;
    karts[2].finished = true; karts[2].finishTime = 66.7;
    finishConfettiOnly();
    cam = { x: player().x + 40, y: player().y + 30, zoom: 0.8 };
    updatePlaces();
  }
}
function finishConfettiOnly() {
  const p = player();
  for (let i = 0; i < 150; i++) {
    particles.push({
      x: p.x + (rng() - 0.5) * 900, y: p.y + (rng() - 0.5) * 560,
      vx: 0, vy: 0, life: 3, max: 4,
      color: ['#e63946', '#ffb703', '#4cc9f0', '#52b788', '#ff5d8f'][i % 5],
      r: 3.5 + rng() * 4.5, grav: 0, confetti: true,
    });
  }
}

// ---------- main loop ----------
let lastTs = 0, simNow = 0;
function frame(ts) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.033, lastTs ? (ts - lastTs) / 1000 : 0.016);
  lastTs = ts;
  simNow += dt;
  if (!shot && !paused) {
    if (state === 'countdown') {
      countdownT -= dt;
      const n = Math.ceil(countdownT);
      if (n !== lastCount && n >= 1 && n <= 3) { audio.beep(false); lastCount = n; }
      if (countdownT <= 0) {
        state = 'race'; raceTime = 0; lastCount = 4;
        audio.beep(true); showMessage('GO!', 1.1);
        for (const k of karts) k.lapStart = 0;
      }
    } else if (state === 'race' || state === 'finish') {
      const steps = 2;
      for (let i = 0; i < steps; i++) stepRace(dt / steps);
    }
    // Particles, skids, messages, camera.
    for (const p of particles) {
      p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += (p.grav || 0) * dt;
    }
    particles = particles.filter((p) => p.life > 0);
    for (const sk of skids) sk.life -= dt;
    skids = skids.filter((s) => s.life > 0).slice(-700);
    messageT = Math.max(0, messageT - dt);
    const p = player();
    const targetZoom = state === 'menu' ? 0.74 : (p.boostT > 0 ? 0.88 : 0.96);
    const tx = state === 'menu' ? sampleAt(track, -120).x + 90 : p.x + p.vx * 0.22;
    const ty = state === 'menu' ? sampleAt(track, -120).y + 46 : p.y + p.vy * 0.22;
    const k = 1 - Math.exp(-4.5 * dt);
    cam.x += (tx - cam.x) * k; cam.y += (ty - cam.y) * k;
    cam.zoom += (targetZoom - cam.zoom) * k;
    audio.setEngine(Math.abs(p.speedF || 0) / 600, state === 'race' || state === 'countdown');
  }
  drawWorld(simNow);
  if (state !== 'menu') drawHUD(simNow);
  if (state === 'menu') drawMenu();
  else if (state === 'countdown') drawCountdown();
  else if (state === 'finish') drawFinish(simNow);
  if (paused) drawPaused();
}

function startRace() {
  audio.ensure();
  resetRace();
  state = 'countdown';
  countdownT = 3.4; lastCount = 4;
  const sm = sampleAt(track, -120);
  cam = { x: sm.x + 90, y: sm.y + 46, zoom: 0.78 };
}

const KEYMAP = {
  ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down',
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  Space: 'item', ShiftLeft: 'item', ShiftRight: 'item',
};
window.addEventListener('keydown', (e) => {
  if (KEYMAP[e.code]) { keys.add(KEYMAP[e.code]); e.preventDefault(); }
  audio.ensure();
  if (e.code === 'Enter' && state === 'menu') startRace();
  else if (e.code === 'KeyR' && state !== 'menu') startRace();
  else if (e.code === 'KeyP' && (state === 'race' || state === 'countdown')) paused = !paused;
  else if (e.code === 'KeyM') { const m = audio.toggleMute(); showMessage(m ? 'MUTED' : 'SOUND ON', 1); }
});
window.addEventListener('keyup', (e) => { if (KEYMAP[e.code]) keys.delete(KEYMAP[e.code]); });
canvas.addEventListener('pointerdown', (e) => {
  audio.ensure();
  const r = canvas.getBoundingClientRect();
  const x = (e.clientX - r.left) * (W / r.width), y = (e.clientY - r.top) * (H / r.height);
  if (state === 'menu' && x > W / 2 - 150 && x < W / 2 + 150 && y > 380 && y < 452) startRace();
  else if (state === 'finish' && x > W / 2 - 140 && x < W / 2 + 140 && y > 556 && y < 614) startRace();
});
for (const btn of document.querySelectorAll('.touch button')) {
  const k = btn.dataset.k;
  btn.addEventListener('pointerdown', (e) => { e.preventDefault(); audio.ensure(); touchKeys.add(k); if (state === 'menu') startRace(); });
  btn.addEventListener('pointerup', () => touchKeys.delete(k));
  btn.addEventListener('pointerleave', () => touchKeys.delete(k));
}

resetRace();
if (shot) stageShot(shot);
else {
  const sm = sampleAt(track, -120);
  cam = { x: sm.x + 90, y: sm.y + 46, zoom: 0.74 };
}
requestAnimationFrame(frame);

// Debug/testing surface: lets a headless check fast-forward a full race
// with the player on autopilot and verify laps, places and finishing.
window.__game = {
  get state() { return state; },
  get karts() { return karts; },
  get raceTime() { return raceTime; },
  get trackLength() { return L; },
  start: startRace,
  setAutopilot(v) { autopilot = !!v; },
  step(seconds) {
    if (state === 'menu') startRace();
    if (state === 'countdown') { state = 'race'; raceTime = 0; }
    const dt = 1 / 60;
    for (let t = 0; t < seconds; t += dt) stepRace(dt);
    return {
      state, raceTime,
      places: updatePlaces().map((k) => ({ name: k.name, total: Math.round(k.total), laps: k.lapTimes.length, finished: k.finished, finishTime: k.finishTime })),
    };
  },
};
