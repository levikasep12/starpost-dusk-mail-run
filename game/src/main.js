// Starpost — the dusk mail run.
// A side-view biplane flight game in one file, no assets, no network.
// Thread the beacon rings, drop parcels onto the lit pads (mind the
// wind and the parachute drift), ride thermals to save fuel, dodge the
// storm cells, then put her down gently on the home strip before dark.

const cv = document.getElementById('sky');
const ctx = cv.getContext('2d');
const W = 1280, H = 720;
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');

// ---------- deterministic world ----------
function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry(20261220);
const ROUTE_LEN = 9200;               // metres of route
const SEA = 0;                        // altitude datum
const islands = [];
for (let x = 500; x < ROUTE_LEN; x += 620 + rng() * 520) {
  islands.push({ x, w: 300 + rng() * 380, h: 46 + rng() * 96, seed: rng() * 100 });
}
islands.push({ x: ROUTE_LEN - 260, w: 760, h: 34, seed: 7 });   // home island
function groundAt(x) {
  // flat home airfield bench so the strip sits on the ground
  const homeD = Math.abs(x - (ROUTE_LEN - 420));
  if (homeD < 320) return 30;
  let g = SEA;
  for (const isl of islands) {
    const d = (x - isl.x) / isl.w;
    if (Math.abs(d) < 1.6) g = Math.max(g, isl.h * Math.exp(-d * d * 1.9));
  }
  return g;
}
const stars = Array.from({ length: 150 }, () => ({ x: rng(), y: rng() * 0.52, r: 0.6 + rng() * 1.5, tw: rng() * 6.28 }));
const clouds = Array.from({ length: 26 }, (_, i) => ({
  x: rng() * ROUTE_LEN, y: 250 + rng() * 190, s: 0.6 + rng() * 1.1,
  storm: i % 6 === 4, drift: 2 + rng() * 4,
}));
const thermals = islands.filter((_, i) => i % 3 === 1).map(i => ({ x: i.x, w: 90 }));
const birds = Array.from({ length: 5 }, (_, i) => ({
  x: 1400 + i * 1600 + rng() * 500, y: 190 + rng() * 130, ph: rng() * 6.28,
}));

// ---------- objectives ----------
function makeRoute(level) {
  const wind = (level - 1) * 2.2 + 1.5;               // m/s, tailwind
  return {
    level, wind,
    rings: [
      { x: 1500, y: 215, r: 34, done: false },
      { x: 3050, y: 300, r: 32, done: false },
      { x: 4700, y: 185, r: 30, done: false },
    ],
    pads: [
      { x: 2280, done: false }, { x: 3920, done: false }, { x: 5650, done: false },
    ].map(p => ({ ...p, y: groundAt(p.x) })),
    strip: { x: ROUTE_LEN - 420, y: groundAt(ROUTE_LEN - 420) },
  };
}

// ---------- state ----------
let route, plane, parcels, phase, score, clock, message, msgT, shake;
let keys = {};
function reset(level = 1) {
  route = makeRoute(level);
  plane = {
    x: 120, y: 230, vx: 34, vy: 0, pitch: 0, throttle: 0.62,
    fuel: 100, hull: 100, parcelsLeft: 6, prop: 0, stall: false,
  };
  parcels = [];
  phase = 'title'; score = 0; clock = 0; shake = 0;
  message = ''; msgT = 0;
}
reset(1);

function say(text) { message = text; msgT = 3.2; }
function objective() {
  const ring = route.rings.find(r => !r.done);
  const pad = route.pads.find(p => !p.done);
  const next = [ring && { kind: 'ring', ...ring }, pad && { kind: 'pad', ...pad }]
    .filter(Boolean).sort((a, b) => a.x - b.x)[0];
  if (next) return next;
  return { kind: 'strip', x: route.strip.x, y: route.strip.y };
}

// ---------- audio (synthesised, starts on first key) ----------
let AC = null, engineOsc = null, engineGain = null;
function audio() {
  if (AC) return;
  try {
    AC = new (window.AudioContext || window.webkitAudioContext)();
    engineOsc = AC.createOscillator(); engineOsc.type = 'sawtooth';
    const filt = AC.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 420;
    engineGain = AC.createGain(); engineGain.gain.value = 0.0;
    engineOsc.connect(filt).connect(engineGain).connect(AC.destination);
    engineOsc.start();
  } catch { AC = null; }
}
function chime(freq, dur = 0.35, type = 'sine', vol = 0.12) {
  if (!AC) return;
  const o = AC.createOscillator(), g = AC.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(vol, AC.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, AC.currentTime + dur);
  o.connect(g).connect(AC.destination); o.start(); o.stop(AC.currentTime + dur);
}

// ---------- input ----------
addEventListener('keydown', e => {
  audio();
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
  keys[e.key.toLowerCase()] = true;
  if (phase === 'title' && (e.key === 'Enter' || e.key === ' ')) { phase = 'fly'; say('Thread the first beacon ring'); }
  else if (phase === 'fly' && e.key === ' ') dropParcel();
  else if (e.key.toLowerCase() === 'p' && (phase === 'fly' || phase === 'pause')) phase = phase === 'fly' ? 'pause' : 'fly';
  else if (e.key.toLowerCase() === 'r') { const lv = route.level; reset(lv); phase = 'fly'; }
  else if (phase === 'debrief' && e.key === 'Enter') { reset(route.level + 1); phase = 'fly'; say('Route ' + route.level + ' — wind is up'); }
});
addEventListener('keyup', e => { keys[e.key.toLowerCase()] = false; });
cv.addEventListener('pointerdown', e => {
  audio();
  const r = cv.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
  if (phase === 'title') { phase = 'fly'; return; }
  if (phase !== 'fly') return;
  if (x > 0.8 && y > 0.75) dropParcel();
  else keys[y < 0.5 ? 'arrowup' : 'arrowdown'] = true;
});
addEventListener('pointerup', () => { keys.arrowup = keys.arrowdown = false; });

function dropParcel() {
  if (plane.parcelsLeft <= 0) { say('No parcels left in the rack'); chime(160, 0.2, 'square', 0.06); return; }
  plane.parcelsLeft--;
  parcels.push({ x: plane.x, y: plane.y - 4, vx: plane.vx, vy: plane.vy - 2, chute: 0, landed: false, hit: false });
  chime(520, 0.15, 'triangle', 0.08);
}

// ---------- simulation ----------
function step(dt) {
  clock += dt;
  if (msgT > 0) msgT -= dt;
  const p = plane;
  // controls
  if (keys.arrowright || keys.d) p.throttle = Math.min(1, p.throttle + dt * 0.55);
  if (keys.arrowleft || keys.a) p.throttle = Math.max(0, p.throttle - dt * 0.55);
  let lift = 0;
  if (keys.arrowup || keys.w) lift += 1;
  if (keys.arrowdown || keys.s) lift -= 1;
  // flight model: throttle sets target speed, pitch trades speed/height
  const targetVx = 16 + p.throttle * 44;
  p.vx += (targetVx - p.vx) * Math.min(1, dt * 0.55);
  p.stall = p.vx < 21;
  const climb = lift * (p.stall ? 3.5 : 11) - (p.stall ? 7 : 0);
  p.vy += (climb - p.vy) * Math.min(1, dt * 1.7);
  // thermals: free lift over warm islands
  for (const th of thermals) {
    if (Math.abs(p.x - th.x) < th.w && p.y < 330) {
      p.vy += dt * 15 * (1 - Math.abs(p.x - th.x) / th.w);
      if (Math.random() < dt * 0.7) say('Thermal — climbing for free');
    }
  }
  // storm cells: turbulence and hull wear
  for (const c of clouds) {
    if (c.storm && Math.abs(p.x - c.x) < 120 * c.s && Math.abs(p.y - c.y) < 62) {
      p.vy += Math.sin(clock * 17 + c.x) * dt * 46;
      p.hull -= dt * 2.4; shake = Math.min(7, shake + dt * 26);
      if (Math.random() < dt * 0.5) say('Storm cell — hull taking a beating');
    }
  }
  p.x += (p.vx + route.wind) * dt;
  p.y += p.vy * dt;
  p.pitch += ((Math.atan2(p.vy, Math.max(18, p.vx)) * 0.85) - p.pitch) * Math.min(1, dt * 4);
  p.prop += dt * (14 + p.throttle * 46);
  p.fuel -= dt * (0.32 + p.throttle * 0.85);
  shake = Math.max(0, shake - dt * 14);
  if (p.y > 430) { p.y = 430; p.vy = Math.min(p.vy, 0); }
  if (engineOsc) {
    engineOsc.frequency.value = 52 + p.throttle * 58;
    engineGain.gain.value = phase === 'fly' ? 0.028 + p.throttle * 0.03 : 0;
  }
  // rings
  for (const r of route.rings) {
    if (!r.done && Math.abs(p.x - r.x) < 9 && Math.abs(p.y - r.y) < r.r) {
      r.done = true; score += 200; say('Ring threaded  +200'); chime(880); setTimeout(() => chime(1318), 110);
    }
  }
  // parcels
  for (const pc of parcels) {
    if (pc.landed) continue;
    pc.chute = Math.min(1, pc.chute + dt * 1.4);
    const drag = pc.chute;
    pc.vy -= 26 * dt * (1 - drag * 0.82);
    pc.vy = Math.max(pc.vy, -(3.2 + (1 - drag) * 26));
    pc.vx += ((route.wind * 1.6) - pc.vx) * dt * (0.12 + drag * 0.75);
    pc.x += pc.vx * dt; pc.y += pc.vy * dt;
    const g = groundAt(pc.x);
    if (pc.y <= g + 2) {
      pc.y = g + 2; pc.landed = true;
      const pad = route.pads.find(pd => !pd.done && Math.abs(pd.x - pc.x) < 58);
      if (pad) {
        pad.done = true; pc.hit = true;
        const bull = Math.abs(pad.x - pc.x) < 18;
        score += bull ? 350 : 220;
        say(bull ? 'Bullseye delivery  +350' : 'Parcel delivered  +220');
        chime(1046); setTimeout(() => chime(1568), 120);
      } else if (g <= SEA + 1) { say('Parcel in the drink'); chime(220, 0.3, 'sine', 0.08); }
      else { say('Parcel down, but off the pad'); chime(330, 0.25, 'sine', 0.08); }
    }
  }
  // birds
  for (const b of birds) {
    b.x -= dt * 7; b.y += Math.sin(clock * 2 + b.ph) * dt * 3;
    if (Math.abs(p.x - b.x) < 16 && Math.abs(p.y - b.y) < 12) {
      p.hull -= 9; shake = 8; b.x -= 260; say('Bird strike!'); chime(140, 0.3, 'square', 0.1);
    }
  }
  // ground / landing / endings
  const g = groundAt(p.x);
  const onStrip = Math.abs(p.x - route.strip.x) < 190 && g > SEA + 4;
  if (p.y <= g + 6) {
    const gentle = p.vy > -6.5 && p.vx < 40;
    if (onStrip && gentle && objective().kind === 'strip') return finish(true, 'Home before dark');
    if (onStrip && gentle) { p.y = g + 6; p.vy = 0; p.vx *= 0.94; say('Not yet — finish the route, then land'); }
    else return finish(false, g <= SEA + 1 ? 'Ditched in the sea' : 'Came down hard on the island');
  }
  if (p.fuel <= 0) return finish(false, 'Tanks dry over the water');
  if (p.hull <= 0) return finish(false, 'The old girl shook apart');
  if (p.x > ROUTE_LEN + 500) return finish(false, 'Overshot home into the night');
}
let finalLine = '', finalWin = false;
function finish(win, line) {
  phase = 'debrief'; finalWin = win; finalLine = line;
  if (win) score += Math.round(plane.fuel) * 4 + Math.round(plane.hull) * 2;
  chime(win ? 784 : 196, 0.6, 'triangle', 0.14);
  if (engineGain) engineGain.gain.value = 0;
}

// ---------- rendering ----------
let camY = 210;
function sx(wx) { return (wx - (plane.x - 360)) * 2.05; }
function sy(wy) { return H * 0.52 - (wy - camY) * 1.42; }

function drawSky(t) {
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#1b1748'); grad.addColorStop(0.42, '#4a2a6e');
  grad.addColorStop(0.68, '#b34a6b'); grad.addColorStop(0.86, '#f08a4b');
  grad.addColorStop(1, '#f7b267');
  ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
  for (const s of stars) {
    ctx.globalAlpha = 0.35 + 0.4 * Math.abs(Math.sin(t * 0.8 + s.tw));
    ctx.fillStyle = '#e8ecff';
    ctx.beginPath(); ctx.arc(s.x * W, s.y * H, s.r, 0, 6.29); ctx.fill();
  }
  ctx.globalAlpha = 1;
  // low sun with halo, fixed on the horizon ahead
  const sunX = W * 0.78, sunY = sy(6);
  const halo = ctx.createRadialGradient(sunX, sunY, 8, sunX, sunY, 240);
  halo.addColorStop(0, 'rgba(255,214,140,0.85)'); halo.addColorStop(1, 'rgba(255,160,90,0)');
  ctx.fillStyle = halo; ctx.fillRect(sunX - 240, sunY - 240, 480, 480);
  ctx.fillStyle = '#ffd98c';
  ctx.beginPath(); ctx.arc(sunX, sunY, 44, 0, 6.29); ctx.fill();
  // parallax ridges
  for (const [par, base, amp, col] of [[0.16, 0.86, 64, '#3a2560'], [0.34, 0.90, 42, '#2c1c4e']]) {
    ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += 16) {
      const wx = plane.x * par + x * 0.9;
      const y = H * base - (Math.sin(wx * 0.004) * 0.6 + Math.sin(wx * 0.011 + 2) * 0.4) * amp - (camY - 210) * 0.22;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
  }
}

function drawSeaAndIslands(t) {
  const seaY = sy(SEA);
  const grad = ctx.createLinearGradient(0, seaY, 0, H);
  grad.addColorStop(0, '#7a3d63'); grad.addColorStop(0.25, '#46306e'); grad.addColorStop(1, '#241a4a');
  ctx.fillStyle = grad; ctx.fillRect(0, seaY, W, H - seaY);
  // sun glitter path
  ctx.fillStyle = 'rgba(255,196,110,0.5)';
  const gr = mulberry(99);
  for (let i = 0; i < 46; i++) {
    const gy = seaY + 6 + gr() * (H - seaY - 12);
    const gw = 12 + gr() * 64 * ((gy - seaY) / Math.max(1, H - seaY) + 0.25);
    const gx = W * 0.78 + (gr() - 0.5) * 210 - gw / 2 + Math.sin(t * 2 + i) * 4;
    ctx.globalAlpha = 0.16 + gr() * 0.4;
    ctx.fillRect(gx, gy, gw, 2.4);
  }
  ctx.globalAlpha = 1;
  // island silhouettes with lit windows and pines
  const camX = plane.x - 360;
  ctx.beginPath(); ctx.moveTo(-4, H + 4);
  for (let x = -4; x <= W + 4; x += 8) {
    const wx = camX + x / 2.05;
    ctx.lineTo(x, sy(groundAt(wx)));
  }
  ctx.lineTo(W + 4, H + 4); ctx.closePath();
  ctx.fillStyle = '#1e2b3a'; ctx.fill();
  ctx.strokeStyle = 'rgba(255,190,120,0.55)'; ctx.lineWidth = 2;
  ctx.beginPath();
  for (let x = -4; x <= W + 4; x += 8) {
    const wx = camX + x / 2.05, g = groundAt(wx);
    if (g > 2) { const y = sy(g); x === -4 ? ctx.moveTo(x, y) : ctx.lineTo(x, y); }
  }
  ctx.stroke();
  for (const isl of islands) {
    if (sx(isl.x) < -420 || sx(isl.x) > W + 420) continue;
    const r = mulberry(Math.floor(isl.seed * 977));
    for (let i = 0; i < 7; i++) {
      const tx = isl.x + (r() - 0.5) * isl.w * 1.15, g = groundAt(tx);
      if (g < 14) continue;
      const px = sx(tx), py = sy(g), th = 20 + r() * 22;
      ctx.fillStyle = '#14251f';
      ctx.beginPath();
      ctx.moveTo(px - th * 0.34, py); ctx.lineTo(px + th * 0.34, py); ctx.lineTo(px, py - th);
      ctx.closePath(); ctx.fill();
    }
    for (let i = 0; i < 4; i++) {
      const hx = isl.x + (r() - 0.5) * isl.w * 0.9, g = groundAt(hx);
      if (g < 10) continue;
      const px = sx(hx), py = sy(g);
      ctx.fillStyle = '#101826'; ctx.fillRect(px - 11, py - 13, 22, 13);
      ctx.beginPath(); ctx.moveTo(px - 14, py - 13); ctx.lineTo(px + 14, py - 13); ctx.lineTo(px, py - 24); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,205,110,0.95)';
      ctx.fillRect(px - 6, py - 9, 4, 5); ctx.fillRect(px + 3, py - 9, 4, 5);
    }
  }
  // home strip
  const st = route.strip, px = sx(st.x), py = sy(st.y);
  if (px > -500 && px < W + 500) {
    ctx.fillStyle = '#2c3444'; ctx.fillRect(px - 390, py - 5, 780, 8);
    ctx.fillStyle = '#f4e9c8';
    for (let i = -8; i <= 8; i++) ctx.fillRect(px + i * 44 - 12, py - 2, 24, 3);
    for (let i = -4; i <= 4; i++) {
      ctx.fillStyle = (Math.sin(t * 4 + i) > 0) ? '#ffd166' : '#8a6a30';
      ctx.beginPath(); ctx.arc(px + i * 92, py - 9, 4, 0, 6.29); ctx.fill();
    }
    // windsock
    ctx.strokeStyle = '#d8dee9'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(px - 330, py - 4); ctx.lineTo(px - 330, py - 58); ctx.stroke();
    ctx.fillStyle = '#f2762e';
    ctx.beginPath();
    ctx.moveTo(px - 330, py - 58); ctx.lineTo(px - 330 + 30 + route.wind * 5, py - 50);
    ctx.lineTo(px - 330, py - 44); ctx.closePath(); ctx.fill();
  }
}

function drawObjectives(t) {
  for (const r of route.rings) {
    const px = sx(r.x), py = sy(r.y);
    if (px < -120 || px > W + 160) continue;
    const pulse = 1 + Math.sin(t * 3.2) * 0.045;
    ctx.save(); ctx.translate(px, py); ctx.scale(0.42 * pulse, pulse);
    ctx.strokeStyle = r.done ? 'rgba(140,230,170,0.55)' : '#ffd166';
    ctx.lineWidth = 9; ctx.shadowColor = '#ffb347'; ctx.shadowBlur = r.done ? 0 : 22;
    ctx.beginPath(); ctx.arc(0, 0, r.r * 1.42, 0, 6.29); ctx.stroke();
    ctx.restore();
    if (!r.done) {
      ctx.fillStyle = '#ffe9b0';
      for (let i = 0; i < 6; i++) {
        const a = t * 1.6 + i * 1.047;
        ctx.beginPath();
        ctx.arc(px + Math.cos(a) * r.r * 0.6, py + Math.sin(a) * r.r * 1.42, 3.4, 0, 6.29);
        ctx.fill();
      }
    }
  }
  for (const pad of route.pads) {
    const px = sx(pad.x), py = sy(pad.y);
    if (px < -160 || px > W + 160) continue;
    ctx.fillStyle = pad.done ? '#2e7d52' : '#8c3b2e';
    ctx.beginPath(); ctx.ellipse(px, py - 3, 118, 13, 0, 0, 6.29); ctx.fill();
    ctx.strokeStyle = pad.done ? '#9fe8bb' : '#ffd166'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.ellipse(px, py - 3, 118, 13, 0, 0, 6.29); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(px, py - 3, 38, 6, 0, 0, 6.29); ctx.stroke();
    if (!pad.done) {
      const beam = ctx.createLinearGradient(0, py - 300, 0, py);
      beam.addColorStop(0, 'rgba(255,209,102,0)');
      beam.addColorStop(1, 'rgba(255,209,102,0.30)');
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(px - 14, py - 6); ctx.lineTo(px + 14, py - 6);
      ctx.lineTo(px + 66, py - 300); ctx.lineTo(px - 66, py - 300);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#fff3c4'; ctx.font = 'bold 17px Georgia'; ctx.textAlign = 'center';
      ctx.fillText('✉', px, py - 26 - Math.sin(t * 2.4) * 4);
    }
  }
  for (const th of thermals) {
    const px = sx(th.x);
    if (px < -160 || px > W + 160) continue;
    ctx.strokeStyle = 'rgba(255,230,180,0.35)'; ctx.lineWidth = 3;
    for (let i = 0; i < 3; i++) {
      const yy = sy(60 + ((t * 46 + i * 90) % 260));
      ctx.beginPath(); ctx.arc(px, yy, 26 + i * 12, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
    }
  }
}

function drawCloudsAndBirds(t) {
  for (const c of clouds) {
    const px = sx(c.x + Math.sin(t * 0.05 + c.x) * 8), py = sy(c.y);
    if (px < -260 || px > W + 260) continue;
    const s = c.s;
    ctx.fillStyle = c.storm ? 'rgba(52,44,84,0.92)' : 'rgba(255,214,190,0.78)';
    for (const [ox, oy, r] of [[-52, 8, 34], [-16, -12, 46], [30, -6, 40], [64, 10, 30], [4, 14, 42]]) {
      ctx.beginPath(); ctx.ellipse(px + ox * s, py + oy * s, r * s, r * 0.52 * s, 0, 0, 6.29); ctx.fill();
    }
    if (c.storm) {
      ctx.strokeStyle = 'rgba(255,240,170,0.9)'; ctx.lineWidth = 3;
      const lx = px + Math.sin(t * 7 + c.x) * 30;
      ctx.beginPath();
      ctx.moveTo(lx, py + 26 * s); ctx.lineTo(lx - 12, py + 58 * s);
      ctx.lineTo(lx + 2, py + 58 * s); ctx.lineTo(lx - 14, py + 92 * s);
      ctx.stroke();
    }
  }
  ctx.strokeStyle = '#241a3e'; ctx.lineWidth = 3; ctx.lineCap = 'round';
  for (const b of birds) {
    const px = sx(b.x), py = sy(b.y);
    if (px < -80 || px > W + 80) continue;
    for (let i = 0; i < 5; i++) {
      const bx = px + (i % 3) * 26 - 26, by = py + Math.floor(i / 3) * 18 + Math.sin(t * 6 + b.ph + i) * 3;
      const flap = Math.sin(t * 9 + b.ph + i * 1.3) * 7;
      ctx.beginPath();
      ctx.moveTo(bx - 11, by - flap); ctx.quadraticCurveTo(bx, by + 4, bx + 11, by - flap);
      ctx.stroke();
    }
  }
}

function drawParcels() {
  for (const pc of parcels) {
    const px = sx(pc.x), py = sy(pc.y);
    if (px < -60 || px > W + 60) continue;
    if (!pc.landed && pc.chute > 0.25) {
      ctx.fillStyle = '#f2762e';
      ctx.beginPath(); ctx.arc(px, py - 20, 19 * pc.chute, Math.PI, 0); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(255,240,220,0.85)'; ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(px - 18 * pc.chute, py - 20); ctx.lineTo(px - 6, py - 4);
      ctx.moveTo(px + 18 * pc.chute, py - 20); ctx.lineTo(px + 6, py - 4);
      ctx.stroke();
    }
    ctx.fillStyle = pc.hit ? '#7fc97f' : '#c98d4e';
    ctx.fillRect(px - 9, py - 7, 18, 14);
    ctx.strokeStyle = '#7a4d22'; ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px, py - 7); ctx.lineTo(px, py + 7);
    ctx.moveTo(px - 9, py); ctx.lineTo(px + 9, py);
    ctx.stroke();
  }
}

function drawPlane(t) {
  const px = sx(plane.x), py = sy(plane.y);
  ctx.save();
  ctx.translate(px + (shake ? (Math.random() - 0.5) * shake : 0),
                py + (shake ? (Math.random() - 0.5) * shake : 0));
  ctx.scale(1.28, 1.28);
  ctx.rotate(-plane.pitch);
  // tail
  ctx.fillStyle = '#b83a32';
  ctx.beginPath();
  ctx.moveTo(-52, -2); ctx.lineTo(-78, -26); ctx.lineTo(-64, -4); ctx.lineTo(-80, 8); ctx.lineTo(-52, 8);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#f4e9c8'; ctx.fillRect(-76, -24, 12, 7);
  // fuselage
  const body = ctx.createLinearGradient(0, -18, 0, 18);
  body.addColorStop(0, '#e8b34b'); body.addColorStop(0.55, '#d98e32'); body.addColorStop(1, '#b96a24');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(-58, 4);
  ctx.quadraticCurveTo(-30, -16, 18, -15);
  ctx.quadraticCurveTo(58, -13, 66, -2);
  ctx.quadraticCurveTo(58, 12, 16, 15);
  ctx.quadraticCurveTo(-34, 16, -58, 4);
  ctx.fill();
  ctx.fillStyle = '#b83a32'; ctx.fillRect(-56, 2, 112, 6);
  // mail roundel
  ctx.fillStyle = '#f7ead0'; ctx.beginPath(); ctx.arc(-24, -4, 11, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#b83a32'; ctx.font = 'bold 13px Georgia'; ctx.textAlign = 'center';
  ctx.fillText('✉', -24, 1);
  // cockpit + pilot + scarf
  ctx.fillStyle = '#3a2a20';
  ctx.beginPath(); ctx.ellipse(6, -15, 15, 8, 0, Math.PI, 0); ctx.fill();
  ctx.fillStyle = '#f0c297'; ctx.beginPath(); ctx.arc(8, -20, 8, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#6e4525'; ctx.beginPath(); ctx.arc(8, -23, 8.4, Math.PI * 0.95, Math.PI * 2.05); ctx.fill();
  ctx.strokeStyle = '#3f7fbf'; ctx.lineWidth = 5; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(2, -16);
  ctx.quadraticCurveTo(-18, -20 + Math.sin(t * 11) * 4, -36, -14 + Math.sin(t * 11 + 1.4) * 6);
  ctx.stroke();
  // biplane wings + struts
  ctx.fillStyle = '#b83a32';
  ctx.beginPath(); ctx.ellipse(16, -34, 40, 7.5, -0.06, 0, 6.29); ctx.fill();
  ctx.beginPath(); ctx.ellipse(14, 20, 36, 7, -0.04, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#f4e9c8';
  ctx.beginPath(); ctx.ellipse(-18, -36, 9, 6, -0.06, 0, 6.29); ctx.fill();
  ctx.beginPath(); ctx.ellipse(48, -32, 9, 6, -0.06, 0, 6.29); ctx.fill();
  ctx.strokeStyle = '#5d3a1e'; ctx.lineWidth = 3;
  for (const ox of [-12, 16, 42]) {
    ctx.beginPath(); ctx.moveTo(ox, -30); ctx.lineTo(ox - 3, 16); ctx.stroke();
  }
  // undercarriage + parcel rack
  ctx.strokeStyle = '#3a2a20'; ctx.lineWidth = 3.4;
  ctx.beginPath(); ctx.moveTo(2, 14); ctx.lineTo(-4, 30); ctx.moveTo(30, 14); ctx.lineTo(34, 30); ctx.stroke();
  ctx.fillStyle = '#241a14';
  ctx.beginPath(); ctx.arc(-4, 33, 8, 0, 6.29); ctx.fill();
  ctx.beginPath(); ctx.arc(34, 33, 8, 0, 6.29); ctx.fill();
  if (plane.parcelsLeft > 0) {
    ctx.fillStyle = '#c98d4e'; ctx.fillRect(6, 16, 17, 12);
    ctx.strokeStyle = '#7a4d22'; ctx.lineWidth = 1.6; ctx.strokeRect(6, 16, 17, 12);
  }
  // propeller blur
  ctx.fillStyle = 'rgba(240,230,210,0.35)';
  ctx.beginPath(); ctx.ellipse(70, -2, 5, 34, 0, 0, 6.29); ctx.fill();
  ctx.strokeStyle = 'rgba(90,58,30,0.85)'; ctx.lineWidth = 4;
  const pa = plane.prop;
  ctx.beginPath();
  ctx.moveTo(70, -2 - Math.cos(pa) * 32); ctx.lineTo(70, -2 + Math.cos(pa) * 32);
  ctx.stroke();
  ctx.fillStyle = '#8c2f28'; ctx.beginPath(); ctx.arc(68, -2, 6, 0, 6.29); ctx.fill();
  ctx.restore();
  // exhaust puffs
  if (phase === 'fly' && Math.random() < 0.5) {
    ctx.fillStyle = 'rgba(255,235,220,0.28)';
    ctx.beginPath();
    ctx.arc(px - 66 - Math.random() * 26, py + 8 + Math.random() * 6, 4 + Math.random() * 5, 0, 6.29);
    ctx.fill();
  }
}

function panel(x, y, w, h) {
  ctx.fillStyle = 'rgba(22,16,48,0.62)';
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 12); ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,102,0.35)'; ctx.lineWidth = 1.5; ctx.stroke();
}
function gauge(x, y, w, frac, col, label, val) {
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.beginPath(); ctx.roundRect(x, y, w, 10, 5); ctx.fill();
  ctx.fillStyle = col;
  ctx.beginPath(); ctx.roundRect(x, y, Math.max(6, w * Math.max(0, Math.min(1, frac))), 10, 5); ctx.fill();
  ctx.fillStyle = '#f7ead0'; ctx.font = '13px Georgia'; ctx.textAlign = 'left';
  ctx.fillText(label, x, y - 5);
  ctx.textAlign = 'right'; ctx.fillText(val, x + w, y - 5); ctx.textAlign = 'left';
}
function drawHUD(t) {
  // compass ribbon
  panel(W / 2 - 210, 14, 420, 40);
  const obj = objective();
  const bearing = Math.atan2(obj.y - plane.y, obj.x - plane.x);
  ctx.save();
  ctx.beginPath(); ctx.rect(W / 2 - 200, 18, 400, 32); ctx.clip();
  ctx.fillStyle = '#f7ead0'; ctx.font = 'bold 15px Georgia'; ctx.textAlign = 'center';
  const dirs = ['E', 'SE', 'S', 'SW', 'W', 'NW', 'N', 'NE'];
  for (let i = -8; i <= 8; i++) {
    const deg = Math.round((plane.x * 0.02 + i * 15) / 15) * 15;
    const x = W / 2 + i * 52 - ((plane.x * 0.02) % 15) * 3.4;
    if (((deg % 45) + 45) % 45 === 0) ctx.fillText(dirs[(((deg / 45) % 8) + 8) % 8], x, 40);
    else ctx.fillText('·', x, 40);
    ctx.fillRect(x - 1, 44, 2, 6);
  }
  ctx.restore();
  // objective marker on ribbon
  const mx = W / 2 + Math.max(-190, Math.min(190, Math.cos(bearing) * 190));
  ctx.fillStyle = '#ffd166';
  ctx.beginPath(); ctx.moveTo(mx, 56); ctx.lineTo(mx - 7, 68); ctx.lineTo(mx + 7, 68); ctx.closePath(); ctx.fill();

  panel(16, 14, 252, 128);
  gauge(34, 48, 216, plane.fuel / 100, plane.fuel < 22 ? '#e4572e' : '#ffd166', 'FUEL', Math.round(plane.fuel) + '%');
  gauge(34, 84, 216, plane.hull / 100, plane.hull < 35 ? '#e4572e' : '#8fd0a8', 'HULL', Math.round(plane.hull) + '%');
  ctx.fillStyle = '#f7ead0'; ctx.font = '15px Georgia';
  ctx.fillText('✉ parcels  ' + plane.parcelsLeft + '    wind  +' + route.wind.toFixed(1) + ' m/s', 34, 126);

  panel(W - 268, 14, 252, 128);
  ctx.fillStyle = '#ffd166'; ctx.font = 'bold 26px Georgia'; ctx.textAlign = 'right';
  ctx.fillText(score.toLocaleString(), W - 34, 50);
  ctx.fillStyle = '#f7ead0'; ctx.font = '15px Georgia';
  const mm = String(Math.floor(clock / 60)).padStart(2, '0');
  const ss = String(Math.floor(clock % 60)).padStart(2, '0');
  ctx.fillText('route ' + route.level + '   ' + mm + ':' + ss, W - 34, 76);
  ctx.fillText(Math.round(plane.vx * 3.6) + ' km/h   ' + Math.max(0, Math.round(plane.y)) + ' m', W - 34, 100);
  ctx.fillStyle = plane.stall ? '#ff8a5c' : '#b9c6e8'; ctx.font = 'bold 14px Georgia';
  ctx.fillText(plane.stall ? 'STALL — nose down!' : 'throttle ' + Math.round(plane.throttle * 100) + '%', W - 34, 124);
  ctx.textAlign = 'left';

  // route progress strip
  panel(W / 2 - 330, H - 44, 660, 30);
  ctx.strokeStyle = 'rgba(247,234,208,0.4)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(W / 2 - 310, H - 29); ctx.lineTo(W / 2 + 310, H - 29); ctx.stroke();
  const prog = x => W / 2 - 310 + (x / ROUTE_LEN) * 620;
  for (const r of route.rings) {
    ctx.strokeStyle = r.done ? '#8fd0a8' : '#ffd166'; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.arc(prog(r.x), H - 29, 6, 0, 6.29); ctx.stroke();
  }
  for (const pd of route.pads) {
    ctx.fillStyle = pd.done ? '#8fd0a8' : '#f2762e';
    ctx.fillRect(prog(pd.x) - 5, H - 34, 10, 10);
  }
  ctx.fillStyle = '#fff3c4'; ctx.font = '15px Georgia'; ctx.textAlign = 'center';
  ctx.fillText('✈', prog(Math.min(plane.x, ROUTE_LEN)), H - 23);
  ctx.fillText('⌂', prog(route.strip.x), H - 22);
  ctx.textAlign = 'left';

  // objective banner + off-screen arrow
  const label = obj.kind === 'ring' ? 'Thread the beacon ring'
    : obj.kind === 'pad' ? 'Drop a parcel on the lit pad  (SPACE)'
    : 'Land gently on the home strip';
  const dist = Math.max(0, Math.round(obj.x - plane.x));
  panel(W / 2 - 250, 66, 500, 36);
  ctx.fillStyle = '#ffe9b0'; ctx.font = 'bold 18px Georgia'; ctx.textAlign = 'center';
  ctx.fillText(label + '   ·   ' + dist + ' m', W / 2, 90);
  ctx.textAlign = 'left';
  const ox = sx(obj.x), oy = sy(obj.y);
  if (ox > W - 40 || ox < 40) {
    const ax = Math.max(46, Math.min(W - 46, ox));
    const ay = Math.max(120, Math.min(H - 90, oy));
    ctx.fillStyle = '#ffd166';
    ctx.save(); ctx.translate(ax, ay); ctx.rotate(ox > W / 2 ? 0 : Math.PI);
    ctx.beginPath(); ctx.moveTo(20, 0); ctx.lineTo(-12, -13); ctx.lineTo(-12, 13); ctx.closePath(); ctx.fill();
    ctx.restore();
  }
  if (msgT > 0 && message) {
    ctx.globalAlpha = Math.min(1, msgT);
    ctx.fillStyle = '#fff6dd'; ctx.font = 'bold 24px Georgia'; ctx.textAlign = 'center';
    ctx.shadowColor = 'rgba(20,10,40,0.8)'; ctx.shadowBlur = 8;
    ctx.fillText(message, W / 2, 148);
    ctx.shadowBlur = 0; ctx.globalAlpha = 1; ctx.textAlign = 'left';
  }
}

function drawTitle(t) {
  ctx.fillStyle = 'rgba(18,12,44,0.34)'; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd166'; ctx.font = 'bold 92px Georgia';
  ctx.shadowColor = 'rgba(255,140,60,0.65)'; ctx.shadowBlur = 34;
  ctx.fillText('STARPOST', W / 2, 208);
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#f7ead0'; ctx.font = 'italic 27px Georgia';
  ctx.fillText('the dusk mail run — every parcel home before dark', W / 2, 252);
  panel(W / 2 - 330, 452, 660, 176);
  ctx.fillStyle = '#f7ead0'; ctx.font = '20px Georgia';
  const lines = [
    '↑ ↓  climb and dive        ← →  throttle',
    'SPACE  drop a parcel (the chute drifts with the wind)',
    'Thread beacon rings · ride thermals · dodge storm cells',
    'Then land slow and gentle on the home strip',
  ];
  lines.forEach((l, i) => ctx.fillText(l, W / 2, 498 + i * 34));
  ctx.fillStyle = Math.sin(t * 3) > -0.2 ? '#ffd166' : '#a87f35';
  ctx.font = 'bold 24px Georgia';
  ctx.fillText('press ENTER to take off', W / 2, 676);
  ctx.textAlign = 'left';
}

function drawDebrief() {
  ctx.fillStyle = 'rgba(18,12,44,0.55)'; ctx.fillRect(0, 0, W, H);
  panel(W / 2 - 320, 168, 640, 384);
  ctx.textAlign = 'center';
  ctx.fillStyle = finalWin ? '#ffd166' : '#ff9a7a'; ctx.font = 'bold 54px Georgia';
  ctx.fillText(finalWin ? 'MAIL DELIVERED' : 'ROUTE LOST', W / 2, 252);
  ctx.fillStyle = '#f7ead0'; ctx.font = 'italic 24px Georgia';
  ctx.fillText(finalLine, W / 2, 296);
  const rings = route.rings.filter(r => r.done).length;
  const pads = route.pads.filter(p => p.done).length;
  ctx.font = '21px Georgia';
  ctx.fillText('rings  ' + rings + ' / 3        parcels  ' + pads + ' / 3', W / 2, 356);
  ctx.fillText('fuel left  ' + Math.max(0, Math.round(plane.fuel)) + '%        hull  ' + Math.max(0, Math.round(plane.hull)) + '%', W / 2, 394);
  ctx.fillStyle = '#ffd166'; ctx.font = 'bold 40px Georgia';
  ctx.fillText(score.toLocaleString() + ' pts', W / 2, 462);
  ctx.fillStyle = '#f7ead0'; ctx.font = '20px Georgia';
  ctx.fillText(finalWin ? 'ENTER — next route, stronger wind' : 'R — fly the route again', W / 2, 516);
  ctx.textAlign = 'left';
}

// ---------- shot staging (deterministic frames for screenshots) ----------
function stageShot(name) {
  phase = 'fly';
  if (name === 'cover') {
    plane.x = 1290; plane.y = 228; plane.vx = 42; plane.pitch = 0.06; score = 0; clock = 24;
    say('Thread the beacon ring');
  } else if (name === 'rings') {
    plane.x = 2820; plane.y = 296; plane.vx = 46; plane.pitch = 0.10; score = 420; clock = 71;
    route.rings[0].done = true; route.pads[0].done = true; plane.parcelsLeft = 5;
    say('Ring threaded  +200');
  } else if (name === 'drop') {
    plane.x = 3720; plane.y = 252; plane.vx = 38; plane.pitch = -0.03; score = 840; clock = 118;
    route.rings[0].done = route.rings[1].done = true; route.pads[0].done = true;
    plane.parcelsLeft = 4;
    parcels.push({ x: 3860, y: 168, vx: 9, vy: -4, chute: 1, landed: false, hit: false });
    say('Chute away — drift with the wind');
  } else if (name === 'landing') {
    plane.x = route.strip.x - 250; plane.y = route.strip.y + 58; plane.vx = 27;
    plane.pitch = -0.08; plane.throttle = 0.24; score = 1730; clock = 226;
    route.rings.forEach(r => r.done = true); route.pads.forEach(p => p.done = true);
    plane.parcelsLeft = 2; plane.fuel = 31;
    say('Home strip — slow and gentle');
  }
  camY = Math.max(90, Math.min(300, plane.y));
}
if (SHOT) stageShot(SHOT);

// ---------- main loop ----------
let last = performance.now(), simT = 0;
function frame(now) {
  requestAnimationFrame(frame);
  let dt = Math.min(0.05, (now - last) / 1000); last = now;
  simT += dt;
  if (phase === 'fly' && !SHOT) step(dt);
  else if (phase === 'title') {
    plane.x = 1180 + Math.sin(simT * 0.24) * 60;
    plane.y = 238 + Math.sin(simT * 0.9) * 9;
    plane.pitch = Math.cos(simT * 0.9) * 0.05;
    plane.prop += dt * 42;
  } else if (SHOT) {
    plane.prop += dt * 40;
  }
  camY += ((Math.max(90, Math.min(300, plane.y))) - camY) * Math.min(1, dt * 2.2);
  drawSky(simT);
  drawSeaAndIslands(simT);
  drawObjectives(simT);
  drawCloudsAndBirds(simT);
  drawParcels();
  drawPlane(simT);
  if (phase === 'title') drawTitle(simT);
  else if (phase === 'debrief') { drawHUD(simT); drawDebrief(); }
  else {
    drawHUD(simT);
    if (phase === 'pause') {
      ctx.fillStyle = 'rgba(18,12,44,0.45)'; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#f7ead0'; ctx.font = 'bold 44px Georgia'; ctx.textAlign = 'center';
      ctx.fillText('PAUSED — P to resume', W / 2, H / 2);
      ctx.textAlign = 'left';
    }
  }
}
requestAnimationFrame(frame);
// probe handle for automated checks
window.__starpost = { get phase() { return phase; }, get plane() { return plane; },
  get score() { return score; }, objective, dropParcel,
  start() { if (phase === 'title') phase = 'fly'; } };
