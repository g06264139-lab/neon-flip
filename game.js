/* =====================================================================
   NEON FLIP - game.js  (Version 1.1 - Polish & Retention)
   Tap / click / SPACE flips gravity. Dodge obstacles, grab coins.
   Sections: 1 Settings  2 Helpers  3 Sound  4 State  5 Gameplay
             6 Drawing   7 Input & menus  8 Main loop
   ===================================================================== */
(() => {
'use strict';

/* ---------- 1. SETTINGS (tweak these to change the feel!) ---------- */
const LH = 540;                      // logical game height (the game is always 540 tall)
const CEIL = 40, FLOOR = LH - 40;    // y position of ceiling and floor lines
const BR = 14;                       // ball radius
const GRAVITY = 5600, VMAX = 1150;   // how hard the ball falls / its top speed
const START_SPEED = 300, MAX_SPEED = 720, ACCEL = 6.5; // scroll speed (px/sec) and its growth per second
const PALETTES = [                   // colors change every 25 seconds
  { obs: '#ff2bd6', fill: '#ff2bd633', line: '#00f0ff', grid: '#7a3cff' },
  { obs: '#a855ff', fill: '#a855ff33', line: '#ff2bd6', grid: '#00c8ff' },
  { obs: '#ff3b6b', fill: '#ff3b6b33', line: '#a855ff', grid: '#ff2bd6' }
];

/* ---------- 2. HELPERS ---------- */
const $ = id => document.getElementById(id);
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// localStorage can fail (private mode), so wrap it safely
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
};

const canvas = $('game'), ctx = canvas.getContext('2d');
let W = 0, H = 0, dpr = 1, LW = 960, scale = 1, offX = 0, offY = 0;

// Fit the canvas to the window. The game world is LH tall and LW wide (LW adapts to the screen shape).
function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = W * dpr; canvas.height = H * dpr;
  LW = clamp(LH * W / H, 700, 1200);
  scale = Math.min(W / LW, H / LH);
  offX = (W - LW * scale) / 2; offY = (H - LH * scale) / 2;
}
window.addEventListener('resize', resize);
resize();
const bx = () => Math.max(130, LW * 0.22);   // the ball's fixed x position

/* ---------- 3. SOUND (tiny synth, no audio files needed) ---------- */
let ac = null;
let muted = store.get('neonflip_muted', '0') === '1';
function audio() {   // created on first user action (browsers require this)
  if (!ac) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} }
  if (ac && ac.state === 'suspended') ac.resume();
  return ac;
}
function tone(f1, f2, dur, type, vol) {
  if (muted) return;
  const a = audio(); if (!a) return;
  const t = a.currentTime, o = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.setValueAtTime(f1, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(f2, 1), t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(a.destination); o.start(t); o.stop(t + dur);
}
const sfx = {
  flip:  () => tone(300, 620, .09, 'square', .05),
  coin:  n => { const k = 1 + Math.min(n || 1, 10) * .06; tone(800 * k, 1300 * k, .1, 'triangle', .09); },  // pitch climbs with combo
  die:   () => { tone(320, 40, .55, 'sawtooth', .12); tone(120, 30, .5, 'square', .08); },
  click: () => tone(500, 750, .07, 'square', .05),
  level: () => tone(400, 1000, .3, 'triangle', .09)
};

/* ---------- 4. GAME STATE ---------- */
let state = 'menu';            // 'menu' | 'play' | 'paused' | 'over'
let dist = 0, time = 0, speed = START_SPEED;   // dist = how far the world has scrolled
let score = 0, coins = 0, best = parseInt(store.get('neonflip_best', '0'), 10) || 0;
let y = FLOOR - BR, vy = 0, dir = 1;           // ball height, vertical speed, gravity (1 = down, -1 = up)
let nextX = 0, level = 0, shake = 0, flash = 0, overAt = 0, overTimer = 0, menuT = 0, trailT = 0, isNew = false;
let dyingT = 0, hitStop = 0, hitObs = null, pop = 0, glow = 0, streak = 0, streakT = 0, countVal = 0, confT = 0, beatFlag = false, slow = 0, lowFx = false;
let obs = [], pickups = [];
const elScore = $('score'), elFinal = $('finalScore');
const FONT = 'Orbitron, "Trebuchet MS", Arial, sans-serif';
const CONF = ['#ffe14d', '#00f0ff', '#ff2bd6'];
// Object pools: created ONCE and reused, so no garbage is created while playing
const P_MAX = 360;
const parts = Array.from({ length: P_MAX }, () => ({ x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 1, s: 2, c: '#fff', d: 0 }));
const rings = Array.from({ length: 10 }, () => ({ x: 0, y: 0, r: 0, life: 0, max: 1, c: '#fff' }));
const popups = Array.from({ length: 6 }, () => ({ x: 0, y: 0, life: 0, max: 1, t: '', c: '#fff' }));
let pIdx = 0, rIdx = 0, uIdx = 0;
// Gradients are created once (not every frame)
const bgGrad = ctx.createLinearGradient(0, 0, 0, LH);
bgGrad.addColorStop(0, '#0b0420'); bgGrad.addColorStop(1, '#14062e');
const ballGrad = ctx.createRadialGradient(0, 0, 1, 0, 0, BR);
ballGrad.addColorStop(0, '#ffffff'); ballGrad.addColorStop(.5, '#9ffcff'); ballGrad.addColorStop(1, '#00c8ff');
const stars = Array.from({ length: 70 }, () => ({ x: Math.random(), y: Math.random() * LH, z: rand(.1, .5), s: Math.random() < .2 ? 2 : 1 }));

function reset() {
  dist = 0; time = 0; speed = START_SPEED; score = 0; coins = 0; level = 0;
  y = FLOOR - BR; vy = 0; dir = 1; nextX = 800;
  obs = []; pickups = []; clearFx(); shake = 0; flash = 0; dyingT = 0; hitStop = 0; hitObs = null; pop = 0; glow = 0; streak = 0; beatFlag = false;
  setHud(true);
}

/* ---------- 5. GAMEPLAY ---------- */
// Create one obstacle (and some coins) at world position nextX
function spawn() {
  const midChance = clamp((time - 12) / 80, 0, .3);   // floating blocks appear after ~12s
  const type = Math.random() < midChance ? 'mid' : (Math.random() < .5 ? 'floor' : 'ceil');
  const w = rand(36, 64), h = type === 'mid' ? rand(80, 110) : rand(70, 170);
  const oy = type === 'floor' ? FLOOR - h : type === 'ceil' ? CEIL : LH / 2 - h / 2;
  obs.push({ x: nextX, y: oy, w, h, type });
  const gap = speed * rand(.85, 1.3) + w;               // space until the next obstacle (always dodgeable)
  if (Math.random() < .75) {                            // a row of 3 coins in the middle of the gap
    const cy = [CEIL + BR, FLOOR - BR, LH / 2][Math.floor(Math.random() * 3)];
    for (let k = -1; k <= 1; k++) pickups.push({ x: nextX + w + gap / 2 + k * 36, y: cy, r: 10, ph: rand(0, 6) });
  }
  nextX += w + gap;
}

function flip() {
  dir = -dir; sfx.flip(); pop = 1;                    // ball "pops" + ring + thrust sparks
  addRing(bx(), y, 42, '#00f0ff', .28);
  for (let i = 0; i < 9; i++)
    addP(bx() + rand(-6, 6), y, rand(-140, 40), -dir * rand(120, 340), rand(.25, .45), rand(2, 4), i % 2 ? '#ffffff' : '#00f0ff', 2.5);
}

// Ball movement: gravity pulls it to the floor or ceiling
function physics(dt) {
  vy = clamp(vy + dir * GRAVITY * dt, -VMAX, VMAX);
  y += vy * dt;
  const top = CEIL + BR, bot = FLOOR - BR;
  if (y > bot)      { if (vy > 450)  impact(FLOOR); y = bot; vy = 0; }
  else if (y < top) { if (-vy > 450) impact(CEIL);  y = top; vy = 0; }
}
function impact(py) {   // dust + tiny shake when the ball hits a wall hard
  burst(bx(), py, 10, '#a855ff', 170);
  if (state === 'play') shake = Math.max(shake, 3);
}

function calcScore() { score = Math.floor(time * 10) + coins * 50; }   // survival time + coins

// Check ball against obstacles and coins
function collide() {
  const cx = bx();
  for (let i = 0; i < obs.length; i++) {
    const o = obs[i], sx = o.x - dist;
    if (sx > cx + BR + 5 || sx + o.w < cx - BR - 5) continue;
    // closest point on the rectangle to the ball's center
    const nx = clamp(cx, sx, sx + o.w), ny = clamp(y, o.y, o.y + o.h);
    const dx = cx - nx, dy = y - ny, rr = BR - 2;     // -2 = small forgiveness
    if (dx * dx + dy * dy < rr * rr) { die(o, nx, ny); return; }
  }
  for (let i = pickups.length - 1; i >= 0; i--) {
    const p = pickups[i], dx = p.x - dist - cx, dy = p.y - y, rr = BR + p.r;
    if (dx * dx + dy * dy < rr * rr) { collect(p); pickups.splice(i, 1); }
    else if (p.x < dist - 100) pickups.splice(i, 1);
  }
  while (obs.length && obs[0].x + obs[0].w < dist - 100) obs.shift();   // obstacles are sorted by x
}

// Coin pickup: sparkle burst, ring, "+50" popup, ball glow, HUD pop
function collect(p) {
  coins++; calcScore(); setHud(false);
  streak++; streakT = 1.2; glow = 1;
  sfx.coin(streak);
  const sx = p.x - dist;
  burst(sx, p.y, 14, '#ffe14d', 240);
  addRing(sx, p.y, 36, '#ffe14d', .35);
  addPopup(sx, p.y - 16, '+50', '#ffe14d');
  elScore.classList.remove('pop'); void elScore.offsetWidth; elScore.classList.add('pop');
}

// Death: freeze for a split second, explode, then slow-mo until the Game Over screen (see update)
function die(o, hx, hy) {
  state = 'dying'; dyingT = 0; hitStop = .07; hitObs = o;
  sfx.die(); shake = 14; flash = .5;
  const col = PALETTES[Math.floor(time / 25) % PALETTES.length].obs;
  burst(bx(), y, 60, '#00f0ff', 420); burst(bx(), y, 36, '#ffffff', 300); burst(hx, hy, 30, col, 360);
  addRing(bx(), y, 150, '#00f0ff', .6); addRing(hx, hy, 90, col, .45);
  calcScore(); setHud(true);                            // final score is locked in here
  isNew = score > best;
  if (isNew) { best = score; store.set('neonflip_best', String(best)); }
  elFinal.textContent = '0'; $('finalBest').textContent = best; $('finalCoins').textContent = coins;
  $('newBest').classList.toggle('hidden', !isNew);
  $('pauseBtn').classList.add('hidden');
}

/* ---- effects (all pooled) ---- */
function addP(x, py, vx, vy2, life, size, c, drag) {
  const p = parts[pIdx]; pIdx = (pIdx + 1) % P_MAX;       // reuse the oldest slot
  p.x = x; p.y = py; p.vx = vx; p.vy = vy2; p.life = p.max = life; p.s = size; p.c = c; p.d = drag || 0;
}
function burst(x, py, n, color, spd) {
  if (lowFx) n >>= 1;
  for (let i = 0; i < n; i++) {
    const a = rand(0, 6.283), sp = rand(.2, 1) * spd;
    addP(x, py, Math.cos(a) * sp, Math.sin(a) * sp, rand(.3, .8), rand(2, 5), color, 2.2);
  }
}
function addRing(x, py, r, c, life) {
  const o = rings[rIdx]; rIdx = (rIdx + 1) % rings.length;
  o.x = x; o.y = py; o.r = r; o.life = o.max = life; o.c = c;
}
function addPopup(x, py, t, c) {
  const o = popups[uIdx]; uIdx = (uIdx + 1) % popups.length;
  o.x = x; o.y = py; o.life = o.max = .9; o.t = t; o.c = c;
}
function clearFx() {
  for (let i = 0; i < P_MAX; i++) parts[i].life = 0;
  for (let i = 0; i < rings.length; i++) rings[i].life = 0;
  for (let i = 0; i < popups.length; i++) popups[i].life = 0;
}
function updateFx(dt) {
  for (let i = 0; i < P_MAX; i++) {
    const p = parts[i]; if (p.life <= 0) continue;
    p.life -= dt;
    if (p.d) { const k = Math.max(0, 1 - p.d * dt); p.vx *= k; p.vy *= k; }   // drag = smooth slow-down
    p.x += p.vx * dt; p.y += p.vy * dt;
  }
  for (let i = 0; i < rings.length; i++) rings[i].life -= dt;
  for (let i = 0; i < popups.length; i++) { const o = popups[i]; if (o.life > 0) { o.life -= dt; o.y -= 55 * dt; } }
}
function trail(dt) {   // glowing tail behind the ball
  trailT += dt;
  while (trailT > .016) {
    trailT -= .016;
    addP(bx() - 6, y + rand(-4, 4), -speed * .5 - rand(0, 60), rand(-30, 30), .35, rand(2, 5), Math.random() < .5 ? '#00f0ff' : '#a855ff', 0);
  }
}

/* ---- one step of the game ---- */
function update(dt) {
  shake *= Math.exp(-7 * dt); if (shake < .2) shake = 0;
  flash = Math.max(0, flash - 2 * dt);
  pop *= Math.exp(-14 * dt); glow *= Math.exp(-6 * dt);
  let fdt = dt;                         // time used for effects (slowed during the death animation)

  if (state === 'play') {
    time += dt;
    speed = Math.min(MAX_SPEED, START_SPEED + time * ACCEL);
    dist += speed * dt;
    if (streakT > 0 && (streakT -= dt) <= 0) streak = 0;          // coin combo timer
    const lvl = Math.floor(time / 25);
    if (lvl !== level) { level = lvl; flash = .25; sfx.level(); } // new color theme
    while (nextX < dist + LW + 150) spawn();
    physics(dt); trail(dt);
    calcScore(); collide();
    if (state === 'play') {
      if (!beatFlag && best > 0 && score > best) {                // passed your record mid-run
        beatFlag = true; sfx.level(); flash = .2; addPopup(LW / 2, LH / 2 - 70, 'NEW BEST!', '#ffe14d');
      }
      setHud(false);
    }
  } else if (state === 'dying') {
    dyingT += dt;
    if (hitStop > 0) { hitStop -= dt; fdt = 0; }                  // brief freeze = impact feels heavy
    else { fdt = dt * .35; dist += speed * .2 * fdt; }            // then slow motion
    if (dyingT > 1) { state = 'over'; overAt = performance.now(); countVal = 0; confT = 0; showOverlay('over'); }
  } else if (state === 'over') {
    if (countVal < score) {                                       // score counts up on the Game Over screen
      countVal = Math.min(score, countVal + Math.max(1, score * dt / .7));
      elFinal.textContent = Math.floor(countVal);
    }
    if (isNew) {                                                  // confetti for a new record
      confT += dt;
      if (confT > .08) { confT = 0; addP(rand(0, LW), -6, rand(-40, 40), rand(120, 260), 1.6, rand(3, 5), CONF[Math.floor(Math.random() * 3)], 0); }
    }
  } else if (state === 'menu') {      // background demo: ball flips by itself
    dist += 110 * dt; menuT += dt; speed = START_SPEED;
    if (menuT > 1.3) { menuT = 0; dir = -dir; }
    physics(dt); trail(dt);
  }
  updateFx(fdt);
}

/* ---------- 6. DRAWING ---------- */
function draw(t) {
  const q = lowFx ? .3 : 1;                       // glow quality (auto-lowered on slow devices)
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#05020d'; ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.translate(offX, offY); ctx.scale(scale, scale);
  ctx.beginPath(); ctx.rect(0, 0, LW, LH); ctx.clip();               // only draw inside the game area
  if (shake > 0) ctx.translate(rand(-shake, shake), rand(-shake, shake)); // screen shake
  const pal = PALETTES[Math.floor(time / 25) % PALETTES.length];

  ctx.fillStyle = bgGrad; ctx.fillRect(-40, -40, LW + 80, LH + 80);

  // parallax stars
  ctx.fillStyle = '#fff';
  for (let i = 0; i < stars.length; i++) {
    const s = stars[i];
    ctx.globalAlpha = .25 + s.z;
    ctx.fillRect((((s.x * LW - dist * s.z * .3) % LW) + LW) % LW, s.y, s.s, s.s);
  }
  // scrolling grid
  ctx.globalAlpha = .16; ctx.strokeStyle = pal.grid; ctx.lineWidth = 1; ctx.beginPath();
  for (let x = -((dist * .35) % 80); x < LW; x += 80) { ctx.moveTo(x, CEIL); ctx.lineTo(x, FLOOR); }
  for (let gy = CEIL + 54; gy < FLOOR; gy += 54) { ctx.moveTo(0, gy); ctx.lineTo(LW, gy); }
  ctx.stroke(); ctx.globalAlpha = 1;

  // ceiling & floor
  ctx.fillStyle = '#04010a';
  ctx.fillRect(-40, -40, LW + 80, CEIL + 40); ctx.fillRect(-40, FLOOR, LW + 80, LH - FLOOR + 40);
  ctx.strokeStyle = pal.line; ctx.lineWidth = 3; ctx.shadowColor = pal.line; ctx.shadowBlur = 18 * q;
  ctx.beginPath(); ctx.moveTo(0, CEIL); ctx.lineTo(LW, CEIL); ctx.moveTo(0, FLOOR); ctx.lineTo(LW, FLOOR); ctx.stroke();

  // obstacles (the one you crashed into flashes white)
  ctx.shadowColor = pal.obs; ctx.shadowBlur = 20 * q; ctx.lineWidth = 2.5;
  for (let i = 0; i < obs.length; i++) {
    const o = obs[i], sx = o.x - dist; if (sx > LW + 60 || sx + o.w < -60) continue;
    const hit = o === hitObs;
    ctx.strokeStyle = hit ? '#fff' : pal.obs;
    ctx.fillStyle = hit && dyingT < .3 ? 'rgba(255,255,255,.7)' : pal.fill;
    ctx.fillRect(sx, o.y, o.w, o.h); ctx.strokeRect(sx, o.y, o.w, o.h);
    ctx.fillStyle = '#fff';                                  // bright "danger edge"
    if (o.type !== 'ceil') ctx.fillRect(sx, o.y, o.w, 3);
    if (o.type !== 'floor') ctx.fillRect(sx, o.y + o.h - 3, o.w, 3);
  }

  // coins (spinning)
  ctx.shadowColor = '#ffe14d'; ctx.fillStyle = '#ffe14d'; ctx.shadowBlur = 14 * q;
  for (let i = 0; i < pickups.length; i++) {
    const p = pickups[i], sx = p.x - dist; if (sx < -30 || sx > LW + 30) continue;
    ctx.beginPath(); ctx.ellipse(sx, p.y, 3 + (p.r - 3) * Math.abs(Math.cos(t * 4 + p.ph)), p.r, 0, 0, 6.283); ctx.fill();
  }

  // rings + particles (additive blending = extra glowy)
  ctx.shadowBlur = 0; ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < rings.length; i++) {
    const o = rings[i]; if (o.life <= 0) continue;
    const k = o.life / o.max, e = 1 - k * k;                 // ease-out growth
    ctx.globalAlpha = k; ctx.strokeStyle = o.c; ctx.lineWidth = 1 + 3 * k;
    ctx.beginPath(); ctx.arc(o.x, o.y, o.r * e, 0, 6.283); ctx.stroke();
  }
  for (let i = 0; i < P_MAX; i++) {
    const p = parts[i]; if (p.life <= 0) continue;
    const k = p.life / p.max, sz = p.s * (.4 + .6 * k);      // particles shrink as they fade
    ctx.globalAlpha = k; ctx.fillStyle = p.c; ctx.fillRect(p.x - sz / 2, p.y - sz / 2, sz, sz);
  }
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;

  // the ball: stretches with speed, "pops" on flip, glows gold after a coin
  if (state === 'play' || state === 'menu' || state === 'paused') {
    const st = Math.min(Math.abs(vy) / VMAX, 1) * .4, sp = 1 + pop * .3;
    ctx.save(); ctx.translate(bx(), y); ctx.scale((1 - st * .4) * sp, (1 + st) * sp);
    ctx.shadowColor = glow > .3 ? '#ffe14d' : '#00f0ff'; ctx.shadowBlur = (28 + glow * 30) * q;
    ctx.fillStyle = ballGrad; ctx.beginPath(); ctx.arc(0, 0, BR, 0, 6.283); ctx.fill();
    ctx.restore();
  }
  ctx.shadowBlur = 0;

  // floating popups ("+50", "NEW BEST!")
  ctx.textAlign = 'center';
  for (let i = 0; i < popups.length; i++) {
    const o = popups[i]; if (o.life <= 0) continue;
    const k = o.life / o.max;
    ctx.globalAlpha = Math.min(1, k * 2.2);
    ctx.font = '900 ' + (o.t.length > 3 ? 30 : 20) + 'px ' + FONT;
    ctx.shadowColor = o.c; ctx.shadowBlur = 10 * q; ctx.fillStyle = o.c;
    ctx.fillText(o.t, o.x, o.y);
  }
  ctx.globalAlpha = 1; ctx.shadowBlur = 0;

  if (flash > 0) { ctx.globalAlpha = flash * .6; ctx.fillStyle = '#fff'; ctx.fillRect(-40, -40, LW + 80, LH + 80); ctx.globalAlpha = 1; }
  ctx.restore();
}

/* ---------- 7. INPUT & MENUS ---------- */
const overlays = ['menu', 'pause', 'over'];
function showOverlay(name) { overlays.forEach(id => $(id).classList.toggle('hidden', id !== name)); }

let hudScore = -1, hudCoins = -1;
function setHud(force) {
  if (force || score !== hudScore) { hudScore = score; $('score').textContent = score; $('best').textContent = 'BEST ' + Math.max(best, score); }
  if (force || coins !== hudCoins) { hudCoins = coins; $('coins').textContent = coins; }
}

function startGame() {
  audio(); sfx.click();
  clearTimeout(overTimer);
  reset(); state = 'play'; showOverlay(null);
  $('hud').classList.remove('hidden'); $('pauseBtn').classList.remove('hidden');
}
function toMenu() {
  clearTimeout(overTimer);
  reset(); state = 'menu'; sfx.click(); showOverlay('menu');
  $('menuBest').textContent = best > 0 ? 'BEST ' + best : '';
  $('hud').classList.add('hidden'); $('pauseBtn').classList.add('hidden');
}
function togglePause() {
  if (state === 'play') { state = 'paused'; showOverlay('pause'); sfx.click(); }
  else if (state === 'paused') { state = 'play'; showOverlay(null); sfx.click(); }
}
function toggleMute() {
  muted = !muted; store.set('neonflip_muted', muted ? '1' : '0');
  $('muteBtn').textContent = muted ? '🔇' : '🔊';
  sfx.click();
}
// One "action" for tap / click / space, depending on the screen
function action() {
  if (state === 'menu') startGame();
  else if (state === 'play') flip();
  else if (state === 'paused') togglePause();
  else if (state === 'over' && performance.now() - overAt > 450) startGame();
}

canvas.addEventListener('pointerdown', e => { e.preventDefault(); action(); });
window.addEventListener('keydown', e => {
  if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') { e.preventDefault(); if (!e.repeat) action(); }
  else if (e.code === 'KeyP' || e.code === 'Escape') togglePause();
  else if (e.code === 'KeyM') toggleMute();
  else if (e.code === 'KeyR' && state !== 'menu') startGame();
});
// Buttons
document.querySelectorAll('button').forEach(b => b.addEventListener('click', () => b.blur()));  // so SPACE never "clicks" a button
$('playBtn').addEventListener('click', startGame);
$('restartBtn').addEventListener('click', startGame);
$('resumeBtn').addEventListener('click', togglePause);
$('pauseBtn').addEventListener('click', togglePause);
$('quitBtn').addEventListener('click', toMenu);
$('menuBtn').addEventListener('click', toMenu);
$('muteBtn').addEventListener('click', toggleMute);
// Auto-pause if the player switches tab/app
document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'play') togglePause(); });
window.addEventListener('blur', () => { if (state === 'play') togglePause(); });
// Mobile: block page scroll, pinch-zoom and long-press menus; refit on rotation / browser-bar changes
const noDefault = e => e.preventDefault();
document.addEventListener('touchmove', noDefault, { passive: false });
document.addEventListener('gesturestart', noDefault);
canvas.addEventListener('contextmenu', noDefault);
window.addEventListener('orientationchange', () => setTimeout(resize, 250));
if (window.visualViewport) window.visualViewport.addEventListener('resize', resize);

/* ---------- 8. MAIN LOOP ---------- */
let last = performance.now();
function frame(now) {
  const raw = (now - last) / 1000;
  const dt = Math.min(raw, .033);   // cap dt so a lag spike can't cause weird jumps
  last = now;
  if (raw > .026) { if (++slow > 60) lowFx = true; } else if (slow > 0) slow--;  // slow device? lower glow quality
  update(dt); draw(now / 1000);
  requestAnimationFrame(frame);
}
reset();
$('muteBtn').textContent = muted ? '🔇' : '🔊';
$('menuBest').textContent = best > 0 ? 'BEST ' + best : '';
requestAnimationFrame(frame);
})();
