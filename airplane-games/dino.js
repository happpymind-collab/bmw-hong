(function () {
'use strict';

var C = window.DINO_CORE;
var W = C.W, H = C.H, GY = C.GROUND_Y;
var HOME = C.HOME, PIVOT = C.PIVOT;
var TAU = Math.PI * 2;
var INK = '#241F1A';

var $ = function (id) { return document.getElementById(id); };

/* =====================  상태  ===================== */
var S = {
  lv: 0, data: null, world: null, rock: null,
  rocksTotal: 3, rocksUsed: 0, score: 0,
  phase: 'aim',            // aim | fly | done
  pull: null, dragging: false,
  sound: true, hintT: 0, fired: 0,
  ghosts: [], parts: [], floats: [],
  shake: 0, winT: 0
};

/* =====================  저장  ===================== */
var Store = {
  get: function (k, d) { try { var v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } },
  set: function (k, v) { try { localStorage.setItem(k, String(v)); } catch (e) {} },
  cleared: function (i) { return this.get('ds1_clear_' + i, '0') === '1'; },
  best: function (i) { return parseInt(this.get('ds1_best_' + i, '0'), 10) || 0; }
};

/* =====================  소리  ===================== */
var Sfx = {
  ac: null, master: null,
  init: function () {
    if (this.ac) { if (this.ac.state === 'suspended') { try { this.ac.resume(); } catch (e) {} } return; }
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ac = new AC();
      this.master = this.ac.createGain();
      this.master.gain.value = 0.42;
      this.master.connect(this.ac.destination);
    } catch (e) { this.ac = null; }
  },
  ok: function () { return !!(this.ac && S.sound && this.ac.state === 'running'); },
  tone: function (f, dur, type, vol, to, delay) {
    if (!this.ok()) return;
    var t0 = this.ac.currentTime + (delay || 0);
    var o = this.ac.createOscillator(), g = this.ac.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(f, t0);
    if (to) o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t0 + Math.min(0.02, dur * 0.3));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(this.master);
    o.start(t0); o.stop(t0 + dur + 0.03);
  },
  noise: function (dur, vol, freq, delay) {
    if (!this.ok()) return;
    var t0 = this.ac.currentTime + (delay || 0);
    var n = Math.floor(this.ac.sampleRate * dur);
    if (n <= 0) return;
    var buf = this.ac.createBuffer(1, n, this.ac.sampleRate), d = buf.getChannelData(0);
    for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2);
    var src = this.ac.createBufferSource(); src.buffer = buf;
    var bp = this.ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = freq || 900; bp.Q.value = 1;
    var g = this.ac.createGain();
    g.gain.setValueAtTime(Math.max(0.0002, vol), t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(bp); bp.connect(g); g.connect(this.master);
    src.start(t0); src.stop(t0 + dur + 0.03);
  },
  creak: function (p) { this.tone(120 + p * 90, 0.05, 'triangle', 0.025, 70 + p * 60); },
  launch: function (p) { this.noise(0.18, 0.17, 700 + p * 700); this.tone(340 + p * 220, 0.14, 'triangle', 0.07, 95); },
  thud: function (s) { this.tone(120 * (0.85 + s * 0.3), 0.08, 'sine', 0.08 + s * 0.05, 52); },
  crack: function () { this.noise(0.14, 0.15, 1800); this.tone(240, 0.06, 'square', 0.04, 120); },
  dino: function () { this.tone(520, 0.09, 'square', 0.07, 230); this.tone(320, 0.16, 'triangle', 0.08, 110, 0.09); },
  win: function () { [523, 659, 784, 1046].forEach(function (f, i) { Sfx.tone(f, 0.2, 'triangle', 0.09, null, i * 0.1); }); },
  fail: function () { [430, 350, 260].forEach(function (f, i) { Sfx.tone(f, 0.2, 'sine', 0.08, null, i * 0.13); }); }
};

/* =====================  캔버스  ===================== */
var cv = $('cv'), ctx = cv.getContext('2d');
var stageEl = $('stage');
var cw = 360, ch = 560, dpr = 1, sc = 1, ox = 0, oy = 0;
var bg = document.createElement('canvas'), bgx = bg.getContext('2d');
var boil = 0;
var pvKey = '', pvPts = null;

/* 세로 화면: 폭을 꽉 채우고, 남는 높이만큼 하늘이 길어진다 */
var running = false, booted = false, rafId = 0, ro = null;

function resize() {
  var r = stageEl.getBoundingClientRect();
  if (!running || r.width < 40 || r.height < 40) return;   /* 숨은 탭에서는 크기를 재지 않는다 */
  cw = Math.max(1, Math.round(r.width || stageEl.clientWidth || 320));
  ch = Math.max(1, Math.round(r.height || stageEl.clientHeight || 480));
  dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  cv.width = Math.round(cw * dpr);
  cv.height = Math.round(ch * dpr);
  sc = cw / C.W;
  var oldG = C.GROUND_Y;
  C.setWorldHeight(ch / sc);
  W = C.W; H = C.H; GY = C.GROUND_Y;
  /* 화면이 바뀌어 땅 높이가 달라지면 이미 세워둔 요새도 같이 옮긴다 */
  var dG = GY - oldG;
  if (dG && S.world) {
    for (var i = 0; i < S.world.bodies.length; i++) S.world.bodies[i].y += dG;
    if (S.rock) S.rock.y += dG;
    for (var j = 0; j < S.ghosts.length; j++) S.ghosts[j].y += dG;
  }
  ox = 0; oy = Math.round(ch - C.H * sc);
  pvKey = ''; pvPts = null;
  drawBG();
}

/* ---------------- 스케치 도구 ---------------- */
function nz(s) { var v = Math.sin(s * 12.9898 + 4.1414) * 43758.5453; return v - Math.floor(v); }
function jt(s, amp) { return (nz(s) - 0.5) * 2 * amp; }

function skLine(g, x1, y1, x2, y2, seed, w, color) {
  var dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1;
  var nx = -dy / L, ny = dx / L;
  var bow = jt(seed * 1.31, Math.min(1.5, L * 0.02));
  g.beginPath();
  g.moveTo(x1 + jt(seed + 1, 0.8), y1 + jt(seed + 2, 0.8));
  g.quadraticCurveTo((x1 + x2) / 2 + nx * bow, (y1 + y2) / 2 + ny * bow,
    x2 + jt(seed + 3, 0.8), y2 + jt(seed + 4, 0.8));
  g.strokeStyle = color || INK;
  g.lineWidth = w || 1.8;
  g.lineCap = 'round'; g.lineJoin = 'round';
  g.stroke();
}
/* 겹쳐 그려 손으로 두 번 그은 느낌 */
function skLine2(g, x1, y1, x2, y2, seed, w, color) {
  skLine(g, x1, y1, x2, y2, seed, w, color);
  skLine(g, x1, y1, x2, y2, seed + 97, Math.max(0.9, (w || 1.8) * 0.62), color);
}
function skRect(g, x, y, w, h, seed, fill, lw) {
  if (fill) {
    g.fillStyle = fill;
    g.beginPath();
    g.moveTo(x + 1, y + 1); g.lineTo(x + w - 1, y + 1);
    g.lineTo(x + w - 1, y + h - 1); g.lineTo(x + 1, y + h - 1);
    g.closePath(); g.fill();
  }
  var o = 1.4;
  skLine2(g, x - o, y, x + w + o, y, seed + 1, lw);
  skLine2(g, x + w, y - o, x + w, y + h + o, seed + 2, lw);
  skLine2(g, x + w + o, y + h, x - o, y + h, seed + 3, lw);
  skLine2(g, x, y + h + o, x, y - o, seed + 4, lw);
}
function skCircle(g, cx, cy, r, seed, fill, lw) {
  if (fill) { g.fillStyle = fill; g.beginPath(); g.arc(cx, cy, Math.max(0.5, r - 0.6), 0, TAU); g.fill(); }
  for (var k = 0; k < 2; k++) {
    var a0 = jt(seed + k * 5, 0.12), a1 = TAU - jt(seed + k * 5 + 2, 0.12);
    var steps = Math.max(8, Math.min(18, Math.round(r * 1.4)));
    g.beginPath();
    for (var i = 0; i <= steps; i++) {
      var a = a0 + (a1 - a0) * (i / steps);
      var rr = r + jt(seed + k * 31 + i, 0.45);
      var px = cx + Math.cos(a) * rr, py = cy + Math.sin(a) * rr;
      if (i) g.lineTo(px, py); else g.moveTo(px, py);
    }
    if (k === 1) g.closePath();
    g.strokeStyle = INK; g.lineWidth = (lw || 1.8) * (k ? 0.62 : 1);
    g.lineCap = 'round'; g.lineJoin = 'round';
    g.stroke();
  }
}
function skEllipse(g, cx, cy, rx, ry, seed, fill, rot) {
  if (fill) { g.fillStyle = fill; g.beginPath(); g.ellipse(cx, cy, Math.max(0.5, rx - 0.5), Math.max(0.5, ry - 0.5), rot || 0, 0, TAU); g.fill(); }
  for (var k = 0; k < 2; k++) {
    var a0 = jt(seed + k * 3, 0.1), a1 = TAU - jt(seed + k * 3 + 1, 0.1);
    g.beginPath();
    for (var i = 0; i <= 16; i++) {
      var a = a0 + (a1 - a0) * (i / 16);
      var px = cx + Math.cos(a) * (rx + jt(seed + i + k * 17, 0.4));
      var py = cy + Math.sin(a) * (ry + jt(seed + i + k * 17 + 5, 0.4));
      if (i) g.lineTo(px, py); else g.moveTo(px, py);
    }
    g.closePath();
    g.strokeStyle = INK; g.lineWidth = (k ? 1.1 : 1.7);
    g.stroke();
  }
}
function skPoly(g, pts, seed, fill, close) {
  if (fill) {
    g.fillStyle = fill; g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (var p = 1; p < pts.length; p++) g.lineTo(pts[p][0], pts[p][1]);
    g.closePath(); g.fill();
  }
  for (var i = 0; i < pts.length - (close ? 0 : 1); i++) {
    var a = pts[i], b = pts[(i + 1) % pts.length];
    skLine(g, a[0], a[1], b[0], b[1], seed + i * 7, 1.7);
  }
}

/* =====================  배경 (한 번만) ===================== */
function drawBG() {
  bg.width = Math.round(cw * dpr); bg.height = Math.round(ch * dpr);
  bgx.setTransform(dpr, 0, 0, dpr, 0, 0);
  var g = bgx;
  g.clearRect(0, 0, cw, ch);

  /* 종이 */
  g.fillStyle = '#F6F1E4';
  g.fillRect(0, 0, cw, ch);

  /* 모눈종이 */
  var step = 20 * sc, i, x, y;
  g.strokeStyle = 'rgba(96,104,86,.135)';
  g.lineWidth = 1;
  for (x = ox % step; x < cw; x += step) {
    g.beginPath(); g.moveTo(Math.round(x) + .5, 0); g.lineTo(Math.round(x) + .5, ch); g.stroke();
  }
  for (y = oy % step; y < ch; y += step) {
    g.beginPath(); g.moveTo(0, Math.round(y) + .5); g.lineTo(cw, Math.round(y) + .5); g.stroke();
  }
  /* 살짝 진한 큰 격자 */
  g.strokeStyle = 'rgba(96,104,86,.10)';
  for (x = ox % (step * 5); x < cw; x += step * 5) {
    g.beginPath(); g.moveTo(Math.round(x) + .5, 0); g.lineTo(Math.round(x) + .5, ch); g.stroke();
  }
  for (y = oy % (step * 5); y < ch; y += step * 5) {
    g.beginPath(); g.moveTo(0, Math.round(y) + .5); g.lineTo(cw, Math.round(y) + .5); g.stroke();
  }

  /* 월드 좌표로 전환 */
  g.save();
  g.translate(ox, oy); g.scale(sc, sc);
  var k = 1 / sc;                       /* 1 화면 px → 월드 단위 */

  /* 위로 갈수록 밝은 하늘 */
  var grd = g.createLinearGradient(0, Math.min(0, oy / sc), 0, GY * 0.9);
  grd.addColorStop(0, 'rgba(255,252,242,.92)');
  grd.addColorStop(0.6, 'rgba(248,244,232,.18)');
  grd.addColorStop(1, 'rgba(246,241,228,0)');
  g.fillStyle = grd;
  g.fillRect(0, Math.min(0, oy / sc), W, GY - Math.min(0, oy / sc));

  /* 먼 산 (점선) */
  g.setLineDash([5 * k, 6 * k]);
  g.lineDashOffset = 0;
  var ridge = [[-10, GY - 54], [60, GY - 78], [120, GY - 62], [186, GY - 96], [250, GY - 74],
    [318, GY - 92], [392, GY - 66], [460, GY - 86], [512, GY - 70]];
  g.strokeStyle = 'rgba(120,124,108,.42)'; g.lineWidth = 1.4 * k;
  g.beginPath();
  for (var r = 0; r < ridge.length; r++) {
    if (r) g.lineTo(ridge[r][0], ridge[r][1]); else g.moveTo(ridge[r][0], ridge[r][1]);
  }
  g.stroke();
  g.setLineDash([]);

  /* 더 먼 능선 — 허전한 하늘을 살짝 채운다 */
  g.setLineDash([3 * k, 7 * k]);
  var ridge2 = [[-10, GY - 132], [80, GY - 168], [160, GY - 148], [250, GY - 186],
    [340, GY - 158], [430, GY - 176], [520, GY - 150]];
  g.strokeStyle = 'rgba(120,124,108,.26)'; g.lineWidth = 1.3 * k;
  g.beginPath();
  for (var r2 = 0; r2 < ridge2.length; r2++) {
    if (r2) g.lineTo(ridge2[r2][0], ridge2[r2][1]); else g.moveTo(ridge2[r2][0], ridge2[r2][1]);
  }
  g.stroke();
  g.setLineDash([]);
  /* 해 — 하늘 높이에 맞춰 자리잡음 */
  var sunX = 56, sunY = Math.max(40, Math.min(130, GY * 0.13)), sunR = 20;
  skCircle(g, sunX, sunY, sunR, 11, '#FFF0B8', 1.9 * k);
  g.strokeStyle = INK; g.lineWidth = 1.5 * k; g.lineCap = 'round';
  for (i = 0; i < 8; i++) {
    var a = (i / 8) * TAU + 0.18;
    var r1 = sunR + 5, r2 = sunR + 12 + (i % 2) * 3;
    g.beginPath();
    g.moveTo(sunX + Math.cos(a) * r1, sunY + Math.sin(a) * r1);
    g.lineTo(sunX + Math.cos(a) * r2, sunY + Math.sin(a) * r2);
    g.stroke();
  }

  /* 구름 — 길어진 하늘에 띄엄띄엄 */
  var skyTop = 26, skyBot = Math.max(skyTop + 40, GY - 190);
  var clouds = [[0.16, 0.02, 0.92, 21], [0.74, 0.10, 1.02, 31], [0.42, 0.24, 0.80, 41],
    [0.92, 0.33, 0.70, 51], [0.22, 0.43, 0.86, 61], [0.64, 0.54, 0.72, 71], [0.38, 0.68, 0.66, 81]];
  for (i = 0; i < clouds.length; i++) {
    drawCloud(g, clouds[i][0] * W, skyTop + (skyBot - skyTop) * clouds[i][1], clouds[i][2], clouds[i][3]);
  }

  /* 날아가는 새 */
  var birdY0 = skyTop + (skyBot - skyTop) * 0.34;
  drawBird(g, 250, birdY0, 0.9, 51);
  drawBird(g, 292, birdY0 - 18, 0.7, 61);
  drawBird(g, 340, birdY0 + 8, 0.55, 71);

  /* 땅 */
  g.strokeStyle = INK; g.lineWidth = 1.9 * k;
  g.beginPath();
  g.moveTo(4, GY);
  for (x = 4; x <= W - 4; x += 22) g.lineTo(x, GY + jt(x, 0.8));
  g.stroke();
  /* 흙 해칭 */
  g.strokeStyle = 'rgba(36,31,26,.50)'; g.lineWidth = 1.05 * k;
  for (x = 2; x < W; x += 9) {
    var hh = 5 + nz(x * 3) * 5;
    g.beginPath();
    g.moveTo(x, GY + 2.5 + nz(x) * 2);
    g.lineTo(x - 2.2 - nz(x * 7) * 2, GY + 2.5 + hh);
    g.stroke();
  }
  /* 아래 두 번째 흙선 */
  g.strokeStyle = 'rgba(36,31,26,.30)'; g.lineWidth = 1.2 * k;
  g.beginPath();
  g.moveTo(2, GY + 22);
  for (x = 2; x <= W; x += 18) g.lineTo(x, GY + 22 + jt(x * 2, 1.6));
  g.stroke();
  g.strokeStyle = 'rgba(36,31,26,.18)';
  for (x = 10; x < W; x += 37) {
    g.beginPath();
    g.moveTo(x, GY + 34 + nz(x) * 6);
    g.lineTo(x + 9, GY + 34 + nz(x) * 6);
    g.stroke();
  }

  /* 잔디 */
  var tufts = [24, 96, 170, 232, 300, 356, 420, 470, 496];
  for (i = 0; i < tufts.length; i++) if (tufts[i] < W) drawGrass(g, tufts[i], GY, 1);

  /* 잔돌 */
  g.fillStyle = 'rgba(36,31,26,.45)';
  g.beginPath(); g.ellipse(196, GY - 1.5, 2.6, 1.4, 0, 0, TAU); g.fill();
  g.beginPath(); g.ellipse(244, GY - 1.2, 2.1, 1.2, 0, 0, TAU); g.fill();

  /* 테두리 (손그림) — 캔버스 가장자리 */
  g.lineWidth = 2.4 * k;
  g.strokeStyle = INK;
  var topY = Math.min(4, -oy / sc + 4);
  var corners = [[4, topY], [W - 4, topY], [W - 4, GY + 40], [4, GY + 40]];
  for (i = 0; i < 4; i++) {
    var a1 = corners[i], b1 = corners[(i + 1) % 4];
    skLine(g, a1[0], a1[1], b1[0], b1[1], 900 + i * 13, 2.4 * k);
    skLine(g, a1[0], a1[1], b1[0], b1[1], 960 + i * 13, 1.4 * k);
  }
  g.restore();
}

function drawCloud(g, cx, cy, s, seed) {
  var r = 13 * s;
  var pts = [[cx - r * 1.9, cy + r * 0.5], [cx - r * 0.8, cy - r * 0.7], [cx + r * 0.2, cy - r * 0.95],
    [cx + r * 1.1, cy - r * 0.5], [cx + r * 1.9, cy + r * 0.5]];
  g.fillStyle = '#FDFBF3';
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (var i = 1; i < pts.length; i++) {
    var a = pts[i - 1], b = pts[i];
    g.quadraticCurveTo(b[0] - r * 0.4, b[1] - r * 0.9, b[0], b[1]);
  }
  g.quadraticCurveTo(cx, cy + r * 1.0, pts[0][0], pts[0][1]);
  g.closePath(); g.fill();
  g.strokeStyle = INK; g.lineWidth = 1.6;
  g.stroke();
  /* 밑변 */
  g.beginPath();
  g.moveTo(pts[0][0] + 1, pts[0][1]);
  g.lineTo(pts[4][0] - 1, pts[4][1]);
  g.stroke();
  /* 안쪽 점선 */
  g.setLineDash([2, 3]);
  g.strokeStyle = 'rgba(36,31,26,.35)'; g.lineWidth = 1;
  g.beginPath(); g.moveTo(pts[0][0] + 4, pts[0][1] + 5); g.lineTo(pts[4][0] - 5, pts[4][1] + 5); g.stroke();
  g.setLineDash([]);
}
function drawBird(g, x, y, s, seed) {
  g.strokeStyle = 'rgba(36,31,26,.62)'; g.lineWidth = 1.4; g.lineCap = 'round';
  var w = 7 * s, h = 4.5 * s;
  g.beginPath();
  g.moveTo(x - w, y);
  g.quadraticCurveTo(x - w * 0.45, y - h, x, y);
  g.quadraticCurveTo(x + w * 0.45, y - h, x + w, y);
  g.stroke();
}
function drawGrass(g, x, y, s) {
  g.strokeStyle = 'rgba(44,52,36,.68)'; g.lineWidth = 1.2; g.lineCap = 'round';
  for (var i = -1; i <= 1; i++) {
    g.beginPath();
    g.moveTo(x + i * 2 * s, y);
    g.quadraticCurveTo(x + i * 4 * s, y - 5 * s, x + i * 6.5 * s, y - (10 - Math.abs(i) * 2.5) * s);
    g.stroke();
  }
}

/* =====================  오브젝트 그리기 ===================== */
function drawWood(b, seed) {
  var w = b.hw * 2, h = b.hh * 2;
  ctx.save();
  ctx.translate(b.x, b.y); ctx.rotate(b.angle);
  skRect(ctx, -b.hw, -b.hh, w, h, seed, '#EBC996', 1.9);
  /* 나뭇결 */
  var along = w >= h;
  ctx.strokeStyle = 'rgba(150,105,50,.55)'; ctx.lineWidth = 1; ctx.lineCap = 'round';
  var i;
  if (along) {
    for (i = 0; i < 2; i++) {
      var yy = -h * 0.16 + i * h * 0.34;
      ctx.beginPath();
      ctx.moveTo(-b.hw + 3, yy);
      ctx.quadraticCurveTo(0, yy + jt(seed + i, 1.2), b.hw - 3, yy);
      ctx.stroke();
    }
    ctx.beginPath(); ctx.moveTo(-b.hw + 1.5, -b.hh + 2); ctx.lineTo(-b.hw + 1.5, b.hh - 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(b.hw - 1.5, -b.hh + 2); ctx.lineTo(b.hw - 1.5, b.hh - 2); ctx.stroke();
  } else {
    for (i = 0; i < 2; i++) {
      var xx = -w * 0.16 + i * w * 0.34;
      ctx.beginPath();
      ctx.moveTo(xx, -b.hh + 3);
      ctx.quadraticCurveTo(xx + jt(seed + i, 1.2), 0, xx, b.hh - 3);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawStone(b, seed) {
  var w = b.hw * 2, h = b.hh * 2;
  ctx.save();
  ctx.translate(b.x, b.y); ctx.rotate(b.angle);
  skRect(ctx, -b.hw, -b.hh, w, h, seed, '#C9CCD0', 2);
  ctx.strokeStyle = 'rgba(70,76,84,.55)'; ctx.lineWidth = 1;
  /* 대각 해칭 */
  var hx = -b.hw * 0.45, hy = b.hh * 0.15;
  for (var i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.moveTo(hx + i * 4, hy);
    ctx.lineTo(hx + i * 4 - 3.4, hy + 5);
    ctx.stroke();
  }
  /* 점 */
  ctx.fillStyle = 'rgba(70,76,84,.45)';
  for (var d = 0; d < 3; d++) {
    ctx.beginPath();
    ctx.arc(b.hw * 0.1 + jt(seed + d * 5, b.hw * 0.45), -b.hh * 0.25 + jt(seed + d * 9, b.hh * 0.4), 1.1, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function drawLog(b, seed) {
  ctx.save();
  ctx.translate(b.x, b.y); ctx.rotate(b.angle);
  skCircle(ctx, 0, 0, b.r, seed, '#E6C595', 2);
  ctx.strokeStyle = 'rgba(150,105,50,.6)'; ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(jt(seed, 0.8), jt(seed + 1, 0.8), b.r * 0.62, 0.3, 0.3 + TAU * 0.92);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, b.r * 0.28, 0.6, 0.6 + TAU * 0.85);
  ctx.stroke();
  for (var i = 0; i < 3; i++) {
    var a = -0.5 + i * 0.55;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * b.r * 0.72, Math.sin(a) * b.r * 0.72);
    ctx.lineTo(Math.cos(a) * b.r * 0.94, Math.sin(a) * b.r * 0.94);
    ctx.stroke();
  }
  ctx.restore();
}

function drawRock(x, y, r, seed) {
  ctx.save();
  ctx.translate(x, y);
  skCircle(ctx, 0, 0, r, seed, '#B3B9C1', 2);
  ctx.fillStyle = 'rgba(70,76,84,.30)';
  ctx.beginPath(); ctx.arc(-r * 0.3, r * 0.25, r * 0.15, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.arc(r * 0.34, -r * 0.1, r * 0.12, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.arc(r * 0.05, r * 0.45, r * 0.1, 0, TAU); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,.65)'; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.arc(0, 0, r * 0.62, -2.5, -1.7); ctx.stroke();
  ctx.restore();
}

/* ---------------- 요새 언덕(절벽) ---------------- */
function drawCliff(b, seed) {
  var x0 = Math.max(-24, b.x - b.hw), x1 = b.x + b.hw;
  var top = b.y - b.hh, bot = b.y + b.hh;
  var i, x, y;
  ctx.save();

  /* 돌벽 몸통 — 위는 밝고 아래로 갈수록 짙게 */
  var gr = ctx.createLinearGradient(0, top, 0, Math.max(top + 60, bot));
  gr.addColorStop(0, '#D9DCDA');
  gr.addColorStop(0.45, '#CBD0D2');
  gr.addColorStop(1, '#B6BCC0');
  ctx.beginPath();
  ctx.moveTo(x0, top + 3);
  ctx.lineTo(x1, top);
  ctx.lineTo(x1, bot + 4);
  ctx.lineTo(x0, bot + 4);
  ctx.closePath();
  ctx.fillStyle = gr;
  ctx.fill();

  /* 큰 돌덩이 몇 개 (면이 나뉜 느낌) */
  var blocks = [[0.12, 0.18, 0.34, 0.16], [0.55, 0.30, 0.40, 0.14], [0.20, 0.52, 0.30, 0.15],
    [0.62, 0.66, 0.36, 0.13], [0.06, 0.82, 0.26, 0.12]];
  for (i = 0; i < blocks.length; i++) {
    var bk = blocks[i];
    var bw = (x1 - x0) * bk[2], bh = Math.min(38, (bot - top) * bk[3]);
    var bx = x0 + (x1 - x0) * bk[0], by = top + (bot - top) * bk[1];
    if (by + bh > bot) continue;
    ctx.fillStyle = i % 2 ? 'rgba(255,255,255,.16)' : 'rgba(90,98,104,.10)';
    ctx.beginPath();
    ctx.moveTo(bx + jt(seed + i, 2), by + jt(seed + i * 3, 2));
    ctx.lineTo(bx + bw + jt(seed + i * 5, 2), by + jt(seed + i * 7, 2));
    ctx.lineTo(bx + bw + jt(seed + i * 11, 2), by + bh + jt(seed + i * 13, 2));
    ctx.lineTo(bx + jt(seed + i * 17, 2), by + bh + jt(seed + i * 19, 2));
    ctx.closePath();
    ctx.fill();
  }

  /* 가로 층 */
  ctx.strokeStyle = 'rgba(70,76,84,.38)';
  ctx.lineWidth = 1.15;
  ctx.lineCap = 'round';
  for (y = top + 16; y < bot - 2; y += 19) {
    ctx.beginPath();
    ctx.moveTo(x0 + 3, y + jt(seed + y, 1.4));
    for (x = x0 + 30; x < x1; x += 30) ctx.lineTo(x, y + jt(seed + x + y, 2.4));
    ctx.stroke();
  }
  /* 세로 균열 */
  ctx.strokeStyle = 'rgba(70,76,84,.30)';
  for (i = 0; i < 6; i++) {
    x = x0 + 22 + i * 32;
    if (x > x1) break;
    ctx.beginPath();
    ctx.moveTo(x, top + 10 + jt(seed + i * 9, 10));
    ctx.lineTo(x + jt(seed + i * 7, 5), top + 60 + jt(seed + i * 5, 26));
    ctx.stroke();
  }
  /* 왼쪽 그늘 */
  var sh = ctx.createLinearGradient(x0, 0, x0 + 30, 0);
  sh.addColorStop(0, 'rgba(56,60,66,.30)');
  sh.addColorStop(1, 'rgba(56,60,66,0)');
  ctx.fillStyle = sh;
  ctx.fillRect(x0, top + 2, 30, bot - top);

  /* 발치의 돌맹이 */
  ctx.strokeStyle = 'rgba(70,76,84,.5)'; ctx.lineWidth = 1.3;
  for (i = 0; i < 4; i++) {
    x = x0 + 14 + i * 46;
    if (x > Math.min(x1, W)) break;
    ctx.beginPath();
    ctx.ellipse(x, bot - 4, 9 + (i % 3) * 3, 5 + (i % 2) * 2, 0.2, 0, TAU);
    ctx.fillStyle = 'rgba(150,157,162,.85)';
    ctx.fill();
    ctx.stroke();
  }

  /* 윗면 풀밭 (살짝 내민 돌턱) */
  ctx.beginPath();
  ctx.moveTo(x0 - 3, top + 5);
  ctx.lineTo(x1, top + 1);
  ctx.lineTo(x1, top + 8);
  ctx.lineTo(x0 - 3, top + 12);
  ctx.closePath();
  ctx.fillStyle = '#C9D8A6';
  ctx.fill();
  ctx.strokeStyle = 'rgba(74,96,52,.55)'; ctx.lineWidth = 1.3;
  ctx.stroke();
  for (i = 0; i < 10; i++) {
    x = x0 + 6 + i * 23;
    if (x > x1) break;
    ctx.strokeStyle = 'rgba(74,96,52,.75)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(x, top + 6);
    ctx.quadraticCurveTo(x + 2, top - 3, x + 4, top - 8);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x + 3, top + 6);
    ctx.quadraticCurveTo(x + 6, top - 2, x + 9, top - 6);
    ctx.stroke();
  }

  /* 손그림 테두리 */
  skLine(ctx, x0, top + 4, x0, bot + 3, seed + 21, 2.1);
  skLine(ctx, x0 - 2, top + 4, x1, top, seed + 22, 2.1);
  skLine(ctx, x0, top + 4, x0, bot + 3, seed + 23, 1.2);
  ctx.restore();
}

/* ---------------- 공룡 ---------------- */
var DINOC = { tri: '#E9A45E', green: '#7CC25E', stego: '#B39BE0', boss: '#9E8BF2' };

function drawDinoBody(b, ghost) {
  var r = b.r, s = r / 17;
  var type = b.dinoType || 'tri';
  var pal = {
    tri:   { c: '#E9A45E', d: '#D08B45', l: '#F6C48C' },
    green: { c: '#7CC25E', d: '#5CA544', l: '#A5DC8A' },
    stego: { c: '#B39BE0', d: '#8E74CF', l: '#CFBEF2' },
    boss:  { c: '#9E8BF2', d: '#7C63D8', l: '#C3B6FA' }
  }[type] || { c: '#E9A45E', d: '#D08B45', l: '#F6C48C' };
  var seed = (b.seed || 31) + boil * 7 + (ghost ? ghost.t * 40 : 0);

  function limb(x1, y1, x2, y2, w1, col) {
    ctx.strokeStyle = INK; ctx.lineWidth = w1 + 2.4;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    ctx.strokeStyle = col; ctx.lineWidth = w1;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  }
  function horn(x1, y1, cx, cy, x2, y2, w) {
    ctx.strokeStyle = INK; ctx.lineWidth = w + 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.quadraticCurveTo(cx, cy, x2, y2); ctx.stroke();
    ctx.strokeStyle = '#FBF3E2'; ctx.lineWidth = w;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.quadraticCurveTo(cx, cy, x2, y2); ctx.stroke();
  }

  ctx.save();
  ctx.translate(b.x, b.y);
  ctx.rotate(b.angle + (ghost ? ghost.spin : 0));
  ctx.scale(s, s);
  ctx.globalAlpha = ghost ? Math.max(0, 1 - ghost.t / 0.7) : 1;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';

  /* 꼬리 */
  ctx.strokeStyle = INK; ctx.lineWidth = 8.4;
  ctx.beginPath(); ctx.moveTo(-8, 1); ctx.quadraticCurveTo(-18, 4, -25, 8.5); ctx.stroke();
  ctx.strokeStyle = pal.c; ctx.lineWidth = 5.6;
  ctx.beginPath(); ctx.moveTo(-8, 1); ctx.quadraticCurveTo(-18, 4, -25, 8.5); ctx.stroke();

  /* 다리 */
  limb(-6.5, 4, -7, 14, 4.2, pal.d);
  limb(3.5, 4, 4, 14, 4.2, pal.d);

  if (type === 'green') {
    /* 목 */
    ctx.strokeStyle = INK; ctx.lineWidth = 11.5;
    ctx.beginPath(); ctx.moveTo(4, -2); ctx.quadraticCurveTo(11, -9, 12, -16); ctx.stroke();
    ctx.strokeStyle = pal.c; ctx.lineWidth = 8;
    ctx.beginPath(); ctx.moveTo(4, -2); ctx.quadraticCurveTo(11, -9, 12, -16); ctx.stroke();
    /* 몸통 */
    skEllipse(ctx, -1.5, 0, 13, 9.4, seed + 1, pal.c, -0.03);
    ctx.fillStyle = pal.l;
    ctx.beginPath(); ctx.ellipse(-2.5, 2.6, 7.2, 4, 0, 0, TAU); ctx.fill();
    /* 등 가시 (몸통 위쪽 테두리에) */
    for (var i = 0; i < 3; i++) {
      var px = -8.5 + i * 6;
      skPoly(ctx, [[px - 3.2, -7.4], [px, -14.6], [px + 3.2, -7.4]], seed + 20 + i, pal.d);
    }
    /* 머리 */
    skEllipse(ctx, 13, -18, 7.4, 5.6, seed + 12, pal.c);
    /* 입 */
    ctx.strokeStyle = INK; ctx.lineWidth = 1.1;
    ctx.beginPath(); ctx.moveTo(18.4, -16.6); ctx.lineTo(20.6, -15.6); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.40)';
    ctx.beginPath(); ctx.arc(11.6, -16.8, 2.3, 0, TAU); ctx.fill();
    eye(14.6, -19, ghost);
  } else if (type === 'stego') {
    skEllipse(ctx, -1.5, 0, 13, 9.4, seed + 1, pal.c, -0.03);
    ctx.fillStyle = pal.l;
    ctx.beginPath(); ctx.ellipse(-2.5, 2.6, 7.2, 4, 0, 0, TAU); ctx.fill();
    /* 등 판 */
    for (var p2 = 0; p2 < 4; p2++) {
      var qx = -10 + p2 * 6.2;
      var tall = (p2 === 1 || p2 === 2) ? 3.4 : 0;
      skPoly(ctx, [[qx - 4.4, -6.4], [qx, -15.4 - tall], [qx + 4.4, -6.4]], seed + 30 + p2, pal.d);
    }
    /* 머리 */
    skEllipse(ctx, 13, -3.4, 7, 5.2, seed + 13, pal.c);
    ctx.strokeStyle = INK; ctx.lineWidth = 1.1;
    ctx.beginPath(); ctx.moveTo(18.6, -2.2); ctx.lineTo(20.8, -1.2); ctx.stroke();
    eye(14.4, -5.2, ghost);
    skPoly(ctx, [[-24, 6.4], [-31, 1.6], [-24, 0.4]], seed + 44, pal.d);
  } else {
    /* 프릴 (머리 뒤 반원 부채) */
    var frill = [];
    for (var i3 = 0; i3 <= 8; i3++) {
      var ang = Math.PI * 0.94 + (Math.PI * 0.94 * i3 / 8);
      var rr = (type === 'boss' ? 13.5 : 12) + (i3 % 2 ? 1.8 : 0);
      frill.push([5.5 + Math.cos(ang) * rr, -3 + Math.sin(ang) * rr]);
    }
    frill.push([5.5, -3]);
    skPoly(ctx, frill, seed + 40, type === 'boss' ? '#B4A4FF' : '#F3C089', true);
    /* 몸통 */
    skEllipse(ctx, -2.5, 1, 12.6, 9.2, seed + 1, pal.c, -0.03);
    ctx.fillStyle = pal.l;
    ctx.beginPath(); ctx.ellipse(-3.5, 3.4, 6.8, 3.8, 0, 0, TAU); ctx.fill();
    /* 머리 */
    skEllipse(ctx, 14.5, -2, 9, 7, seed + 14, pal.c);
    /* 뿔 두 개 */
    horn(15.5, -7.2, 19.5, -10.6, 22.6, -12.6, 3.8);
    horn(10.6, -8.0, 12.2, -12.0, 13.8, -15.4, 3.4);
    /* 코뿔 */
    horn(19.4, -2.4, 21.4, -1.6, 23.6, -0.6, 2.6);
    /* 입 */
    ctx.strokeStyle = INK; ctx.lineWidth = 1.1;
    ctx.beginPath(); ctx.moveTo(19.8, 2.2); ctx.lineTo(22.4, 2.8); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.40)';
    ctx.beginPath(); ctx.arc(12.6, 0.4, 2.6, 0, TAU); ctx.fill();
    eye(17.2, -3.2, ghost);
    if (type === 'boss') {
      skPoly(ctx, [[4, -15], [6.5, -22.5], [10, -17.6], [13.4, -22.4], [16.4, -15.2]], seed + 55, '#FFD34E');
      ctx.strokeStyle = INK; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(13.6, -6.6); ctx.lineTo(19.4, -4.2); ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}
function eye(x, y, ghost) {
  if (ghost) {
    ctx.strokeStyle = INK; ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.moveTo(x - 2, y - 2); ctx.lineTo(x + 2, y + 2);
    ctx.moveTo(x + 2, y - 2); ctx.lineTo(x - 2, y + 2); ctx.stroke();
    return;
  }
  ctx.fillStyle = '#FFFDF6';
  ctx.beginPath(); ctx.arc(x, y, 2.4, 0, TAU); ctx.fill();
  ctx.strokeStyle = INK; ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = INK;
  ctx.beginPath(); ctx.arc(x + 0.5, y + 0.2, 1.15, 0, TAU); ctx.fill();
}

/* ---------------- 원시인 + 투석기 ---------------- */
var clubSwing = 0;

function drawCatapult(cupX, cupY, pullLen) {
  var pivot = PIVOT;
  var px = pivot.x;                 /* 투석기 좌표는 팔 축(PIVOT.x) 기준 — 월드 폭이 좁아져도 같은 모양 */
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';

  /* 바퀴 */
  wheel(px - 16, GY - 8, 8.5, pullLen);
  wheel(px + 14, GY - 8, 8.5, pullLen);
  /* 차체 */
  skRect(ctx, px - 25, GY - 25, 48, 13, 301, '#E3BE86', 1.9);
  skLine(ctx, px - 22, GY - 18, px + 20, GY - 18, 311, 1.1, 'rgba(150,105,50,.6)');

  /* A자 기둥 */
  skPoly(ctx, [[px - 18, GY - 22], [pivot.x - 4, pivot.y], [pivot.x + 4, pivot.y], [px - 2, GY - 22]], 321, '#D9AE72');
  skLine(ctx, pivot.x, pivot.y, PIVOT.x + 16, GY - 23, 331, 1.6);

  /* 팔 */
  var dx = cupX - pivot.x, dy = cupY - pivot.y;
  var L = Math.hypot(dx, dy) || 1;
  var ux = dx / L, uy = dy / L;
  var nx = -uy, ny = ux;
  var wide = 4.6, narrow = 2.4;
  ctx.beginPath();
  ctx.moveTo(pivot.x + nx * wide, pivot.y + ny * wide);
  ctx.lineTo(cupX + nx * narrow, cupY + ny * narrow);
  ctx.lineTo(cupX - nx * narrow, cupY - ny * narrow);
  ctx.lineTo(pivot.x - nx * wide, pivot.y - ny * wide);
  ctx.closePath();
  ctx.fillStyle = '#C9954F'; ctx.fill();
  ctx.strokeStyle = INK; ctx.lineWidth = 1.7; ctx.stroke();

  /* 컵 */
  ctx.save();
  ctx.translate(cupX, cupY);
  ctx.rotate(Math.atan2(uy, ux) - Math.PI / 2);
  ctx.beginPath();
  ctx.arc(0, 0, 6.5, Math.PI * 0.08, Math.PI * 0.92);
  ctx.strokeStyle = INK; ctx.lineWidth = 2.2; ctx.stroke();
  ctx.restore();

  /* 고무줄 */
  ctx.strokeStyle = 'rgba(120,80,45,.85)'; ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(pivot.x - 2, pivot.y - 8);
  ctx.quadraticCurveTo((pivot.x + cupX) / 2 - 6, (pivot.y + cupY) / 2 + 4, cupX - 3, cupY + 2);
  ctx.stroke();

  /* 축 */
  ctx.fillStyle = INK;
  ctx.beginPath(); ctx.arc(pivot.x, pivot.y, 2.4, 0, TAU); ctx.fill();

  ctx.restore();

  /* 원시인 */
  drawCaveman(clubSwing);
}

function wheel(cx, cy, r, pullLen) {
  skCircle(ctx, cx, cy, r, 351, '#E3BE86', 1.8);
  ctx.strokeStyle = 'rgba(36,31,26,.75)'; ctx.lineWidth = 1.1; ctx.lineCap = 'round';
  var rot = pullLen * 0.05;
  for (var i = 0; i < 4; i++) {
    var a = rot + i * Math.PI / 4;
    ctx.beginPath();
    ctx.moveTo(cx - Math.cos(a) * (r - 1.5), cy - Math.sin(a) * (r - 1.5));
    ctx.lineTo(cx + Math.cos(a) * (r - 1.5), cy + Math.sin(a) * (r - 1.5));
    ctx.stroke();
  }
  ctx.fillStyle = INK;
  ctx.beginPath(); ctx.arc(cx, cy, 1.5, 0, TAU); ctx.fill();
}

function drawCaveman(swing) {
  var k = 1.16;                     /* 전체 크기 */
  var bx = PIVOT.x - 52, by = GY;
  ctx.save();
  ctx.translate(bx, by);
  ctx.scale(k, k);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  /* 다리 */
  skLine(ctx, -2.5, -14, -5, -1, 701, 2.4);
  skLine(ctx, 3, -14, 5.5, -1, 711, 2.4);
  /* 가죽 옷 */
  skPoly(ctx, [[-7.5, -28], [7.5, -28], [9, -12], [-8, -12]], 721, '#D98F3E');
  /* 벨트 */
  ctx.strokeStyle = INK; ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.moveTo(-7.4, -17); ctx.lineTo(8, -17); ctx.stroke();
  /* 왼팔 */
  ctx.strokeStyle = INK; ctx.lineWidth = 2.2;
  ctx.beginPath(); ctx.moveTo(-5, -25); ctx.lineTo(-11, -16); ctx.stroke();
  /* 오른팔 + 몽둥이 */
  var a1 = -0.85 + swing;
  var ex = 5 + Math.cos(a1) * 9, ey = -26 + Math.sin(a1) * 9;
  ctx.beginPath(); ctx.moveTo(5, -26); ctx.lineTo(ex, ey); ctx.stroke();
  ctx.strokeStyle = '#8A5E33'; ctx.lineWidth = 3.6;
  ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(ex + Math.cos(a1) * 9, ey + Math.sin(a1) * 9); ctx.stroke();
  ctx.fillStyle = '#8A5E33';
  ctx.beginPath();
  ctx.arc(ex + Math.cos(a1) * 9.5, ey + Math.sin(a1) * 9.5, 2.4, 0, TAU);
  ctx.fill();
  /* 머리 */
  skCircle(ctx, 0, -37, 7.4, 731, '#F3D2AF', 1.9);
  /* 머리카락 + 묶은 머리 */
  ctx.fillStyle = '#3A2A1C';
  ctx.beginPath(); ctx.arc(0, -38, 7.6, Math.PI * 1.02, Math.PI * 1.98); ctx.fill();
  ctx.beginPath(); ctx.arc(-2.6, -45.4, 3.6, 0, TAU); ctx.fill();
  /* 눈 */
  ctx.fillStyle = INK;
  ctx.beginPath(); ctx.arc(2.8, -36.4, 1.15, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.arc(-1.8, -36.4, 1.15, 0, TAU); ctx.fill();
  /* 입 */
  ctx.strokeStyle = INK; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.arc(0.5, -33.2, 2.2, 0.2, Math.PI - 0.2); ctx.stroke();
  ctx.restore();
}

/* =====================  파티클 ===================== */
function puff(x, y, n, opt) {
  opt = opt || {};
  for (var i = 0; i < n; i++) {
    var a = opt.dir != null ? opt.dir + (Math.random() - 0.5) * 1.8 : Math.random() * TAU;
    var sp = (opt.spdMin || 30) + Math.random() * ((opt.spdMax || 150) - (opt.spdMin || 30));
    S.parts.push({
      x: x + (Math.random() - 0.5) * 6, y: y + (Math.random() - 0.5) * 6,
      vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - (opt.lift || 0),
      life: (0.3 + Math.random() * 0.4) * (opt.lifeMul || 1), max: 0.7,
      r: 1.2 + Math.random() * 2.6,
      col: opt.col || 'rgba(120,112,96,.75)',
      chip: !!opt.chip, rot: Math.random() * TAU, spin: (Math.random() - 0.5) * 12
    });
  }
}
function updateParts(dt) {
  for (var i = S.parts.length - 1; i >= 0; i--) {
    var p = S.parts[i];
    p.life -= dt;
    if (p.life <= 0) { S.parts.splice(i, 1); continue; }
    p.vy += 900 * dt;
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.rot += p.spin * dt;
    if (p.y > GY - 1 && p.vy > 0) { p.y = GY - 1; p.vy *= -0.28; p.vx *= 0.7; }
  }
  for (var j = S.floats.length - 1; j >= 0; j--) {
    var f = S.floats[j];
    f.life -= dt;
    f.y -= 26 * dt;
    if (f.life <= 0) S.floats.splice(j, 1);
  }
  for (var k = S.ghosts.length - 1; k >= 0; k--) {
    S.ghosts[k].t += dt;
    if (S.ghosts[k].t > 0.7) S.ghosts.splice(k, 1);
  }
}
function drawParts() {
  for (var i = 0; i < S.parts.length; i++) {
    var p = S.parts[i];
    var a = Math.max(0, p.life / p.max);
    ctx.globalAlpha = Math.min(1, a * 1.4);
    if (p.chip) {
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
      ctx.fillStyle = p.col;
      ctx.fillRect(-p.r, -p.r * 0.45, p.r * 2, p.r * 0.9);
      ctx.restore();
    } else {
      ctx.fillStyle = p.col;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r * (0.6 + a * 0.8), 0, TAU); ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}
function drawFloats() {
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (var i = 0; i < S.floats.length; i++) {
    var f = S.floats[i];
    var a = Math.min(1, f.life * 2);
    ctx.globalAlpha = a;
    ctx.fillStyle = f.col;
    ctx.font = '700 ' + f.size + 'px Gaegu, Pretendard, sans-serif';
    ctx.save();
    ctx.translate(f.x, f.y); ctx.rotate(f.rot || 0);
    ctx.fillText(f.text, 0, 0);
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

/* =====================  게임  ===================== */
function startLevel(i, keep) {
  i = Math.max(0, Math.min(99, i));
  S.lv = i;
  S.data = C.LEVELS[i];
  var st = C.build(i);
  S.world = st.world;
  S.rocksTotal = st.level.rocks;
  S.rocksUsed = 0;
  S.score = keep ? S.score : 0;
  S.phase = 'aim';
  S.pull = null; S.dragging = false;
  S.ghosts.length = 0; S.parts.length = 0; S.floats.length = 0;
  S.hintT = 0; S.fired = 0; S.winT = 0;
  pvKey = ''; pvPts = null;
  S.rock = C.makeRock(S.world);
  S.rock.x = HOME.x; S.rock.y = HOME.y;
  S.rock.wake(); S.rock.sleep();
  Store.set('ds1_level', i);
  updateHUD();
  buildLevelGrid();
}

function loadRock() {
  S.rock = C.makeRock(S.world);
  S.rock.x = HOME.x; S.rock.y = HOME.y;
  S.phase = 'aim';
  S.pull = null;
  updateHUD();
}

function updateHUD() {
  $('lvNum').textContent = S.lv + 1;
  $('lvNum2').textContent = S.lv + 1;
  $('lvName').textContent = S.data.name;
  $('scoreVal').textContent = S.score;
  var dn = S.world ? S.world.aliveDinos() : 0;
  $('dinoN').textContent = dn;
  var icons = '';
  for (var i = 0; i < S.rocksTotal; i++) {
    icons += '<i class="' + (i < S.rocksUsed ? 'used' : '') + '">🪨</i>';
  }
  $('rockIcons').innerHTML = icons;
  $('bNextRock').disabled = !(S.phase === 'fly');
}

function fire() {
  if (!S.pull) return;
  var p = S.pull;
  var d = Math.hypot(p.x, p.y);
  if (d < C.MINPULL) { S.pull = null; return; }
  S.rock.x = HOME.x - p.x;
  S.rock.y = HOME.y - p.y;
  C.launch(S.world, S.rock, p);
  S.phase = 'fly';
  S.rocksUsed++;
  S.fired++;
  S.pull = null;
  S.dragging = false;
  clubSwing = -0.9;
  Sfx.launch(Math.min(1, d / C.MAXPULL));
  puff(HOME.x - p.x * 0.6, HOME.y - p.y * 0.6, 5, { col: 'rgba(160,150,130,.6)', spdMax: 60 });
  updateHUD();
}

function drainEvents() {
  var ev = S.world.events;
  if (!ev.length) return;
  for (var i = 0; i < ev.length; i++) {
    var e = ev[i];
    if (e.t === 'hit') {
      Sfx.thud(Math.min(1, e.sp / 800));
      puff(e.x, e.y, 3, { col: 'rgba(160,150,130,.55)', spdMax: 90 });
    } else if (e.t === 'break') {
      S.score += e.score;
      Sfx.crack();
      var col = e.kind === 'stone' ? '#C9CCD0' : (e.kind === 'log' ? '#E6C595' : '#EBC996');
      puff(e.x, e.y, 9, { col: col, chip: true, spdMax: 210 });
      puff(e.x, e.y, 6, { col: 'rgba(160,150,130,.5)', spdMax: 90 });
      S.shake = Math.min(5, S.shake + 1.6);
    } else if (e.t === 'dinoDown') {
      S.score += e.score;
      Sfx.dino();
      S.ghosts.push({ x: e.x, y: e.y, r: e.r, angle: e.angle, dinoType: e.dinoType, t: 0, spin: (Math.random() - 0.5) * 3.4 });
      puff(e.x, e.y, 12, { col: '#FFD34E', spdMax: 190, lift: 40 });
      S.floats.push({ x: e.x, y: e.y - e.r - 8, text: e.boss ? '왕 퇴치!' : '퇴치!', col: '#B4442F', size: e.boss ? 22 : 18, life: 1.1, rot: -0.1 });
      S.shake = Math.min(7, S.shake + 3);
    }
  }
  ev.length = 0;
  updateHUD();
}

function endShot() {
  if (S.phase !== 'fly') return;
  if (S.world.aliveDinos() === 0) { win(); return; }
  if (S.rocksUsed >= S.rocksTotal) { S.phase = 'done'; fail(); return; }
  S.phase = 'aim';
  loadRock();
  toast(S.rocksTotal - S.rocksUsed + '개 남았어요!');
}

function win() {
  S.phase = 'done';
  var left = S.rocksTotal - S.rocksUsed;
  S.score += left * 150;
  if (left > 0) S.floats.push({ x: 250, y: 120, text: '남은 돌 +' + (left * 150), col: '#4E8C3F', size: 16, life: 1.3 });
  var best = Store.best(S.lv);
  var isBest = S.score > best;
  if (isBest) Store.set('ds1_best_' + S.lv, S.score);
  Store.set('ds1_clear_' + S.lv, '1');
  updateHUD();
  Sfx.win();
  setTimeout(function () {
    $('clearTitle').textContent = S.data.name + ' 클리어!';
    $('clearSub').textContent = (S.rocksTotal - S.rocksUsed) + '개 남기고 공룡을 모두 물리쳤어요';
    $('clearScore').textContent = S.score;
    $('clearBest').textContent = '최고 ' + Math.max(best, S.score) + '점';
    $('clearStamp').hidden = !isBest;
    $('sheetClear').hidden = false;
    buildLevelGrid();
  }, 520);
}

function fail() {
  Sfx.fail();
  $('failSub').textContent = '공룡 ' + S.world.aliveDinos() + '마리가 아직 살아있어요. 각도를 바꿔 다시!';
  setTimeout(function () { $('sheetFail').hidden = false; }, 400);
}

function toast(msg) {
  var t = $('toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(t._tm);
  t._tm = setTimeout(function () { t.classList.remove('on'); }, 1400);
}

/* ---------------- 입력 ---------------- */
function ptWorld(e) {
  var r = cv.getBoundingClientRect();
  var px = (e.clientX - r.left) * (cw / r.width);
  var py = (e.clientY - r.top) * (ch / r.height);
  return { x: (px - ox) / sc, y: (py - oy) / sc };
}
function setPull(p) {
  var v = C.clampPull({ x: HOME.x - p.x, y: HOME.y - p.y });
  if (Math.hypot(v.x, v.y) < C.MINPULL) v = { x: 0, y: 0, d: 0 };
  S.pull = v;
}

cv.addEventListener('pointerdown', function (e) {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  Sfx.init();
  if (S.phase !== 'aim') return;
  var wp = ptWorld(e);
  if (Math.hypot(wp.x - HOME.x, wp.y - HOME.y) > 215) return;   /* 너무 먼 곳 탭은 무시 */
  e.preventDefault();
  try { cv.setPointerCapture(e.pointerId); } catch (err) {}
  S.dragging = true;
  setPull(wp);
});
cv.addEventListener('pointermove', function (e) {
  if (!S.dragging) return;
  e.preventDefault();
  var p1 = ptWorld(e), p0 = S.pull || { x: 0, y: 0 };
  setPull(p1);
  if (Math.hypot(S.pull.x - p0.x, S.pull.y - p0.y) > 7) {
    Sfx.creak(Math.min(1, Math.hypot(S.pull.x, S.pull.y) / C.MAXPULL));
  }
});
cv.addEventListener('pointerup', function (e) {
  if (!S.dragging) return;
  e.preventDefault();
  S.dragging = false;
  if (S.pull && Math.hypot(S.pull.x, S.pull.y) >= C.MINPULL) fire();
  else S.pull = null;
});
cv.addEventListener('pointercancel', function () { S.dragging = false; S.pull = null; });

/* ---------------- 버튼 ---------------- */
$('bPrev').onclick = function () { Sfx.init(); startLevel(S.lv - 1); };
$('bNext').onclick = function () { Sfx.init(); startLevel(S.lv + 1); };
$('bRestart').onclick = function () { Sfx.init(); startLevel(S.lv); toast('다시 시작!'); };
$('bNextRock').onclick = function () {
  if (S.phase !== 'fly') return;
  S.phase = 'fly';
  endShot();
};
$('bSound').onclick = function () {
  S.sound = !S.sound;
  Store.set('ds1_sound', S.sound ? '1' : '0');
  $('bSound').textContent = S.sound ? '🔊' : '🔇';
  Sfx.init();
  if (S.sound) Sfx.tone(660, 0.1, 'triangle', 0.08);
};
$('bLevels').onclick = function () { Sfx.init(); openLevels(); };
$('bSelect').onclick = function () { Sfx.init(); openLevels(); };
$('bCloseLevels').onclick = function () { $('sheetLevels').hidden = true; };
$('bSelect3').onclick = function () { $('sheetFail').hidden = true; openLevels(); };
$('bRetry2').onclick = function () { $('sheetClear').hidden = true; startLevel(S.lv); };
$('bRetry3').onclick = function () { $('sheetFail').hidden = true; startLevel(S.lv); };
$('bNextLevel').onclick = function () { $('sheetClear').hidden = true; startLevel(S.lv + 1); };

/* ---------------- 레벨 그리드 ---------------- */
function buildLevelGrid() {
  var g = $('lvGrid');
  if (!g) return;
  if (g.children.length !== 100) {
    g.innerHTML = '';
    for (var n = 0; n < 100; n++) {
      var btn = document.createElement('button');
      btn.className = 'lvBtn';
      btn.dataset.i = n;
      btn.onclick = function () {
        var idx = parseInt(this.dataset.i, 10);
        $('sheetLevels').hidden = true;
        startLevel(idx);
      };
      g.appendChild(btn);
    }
  }
  for (var i = 0; i < 100; i++) {
    var el = g.children[i];
    var best = Store.best(i);
    el.innerHTML = '<span>' + (i + 1) + '</span>'
      + (Store.cleared(i) ? '<span class="ck">✓</span>' : '')
      + '<span class="bs">' + (best || '') + '</span>';
    el.classList.toggle('cur', i === S.lv);
  }
}
function openLevels() {
  buildLevelGrid();
  $('sheetLevels').hidden = false;
  var cur = $('lvGrid').children[S.lv];
  if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'center' });
}

/* ---------------- 렌더 ---------------- */
var hintWords = '돌을 뒤로 당겨보세요!';

/* 손가락이 멈춰 있으면 계산해 둔 궤적을 그대로 */
function previewPts() {
  var key = Math.round(S.pull.x * 10) + ':' + Math.round(S.pull.y * 10) + ':' + S.lv;
  if (key !== pvKey || !pvPts) {
    pvPts = C.preview(S.world, S.pull, { maxT: 3.0, rock: S.rock });
    pvKey = key;
  }
  return pvPts;
}

function render(t) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cw, ch);
  ctx.drawImage(bg, 0, 0, cw, ch);

  var sh = S.shake;
  var sx = sh ? (Math.random() - 0.5) * sh * sc : 0;
  var sy = sh ? (Math.random() - 0.5) * sh * sc : 0;
  ctx.save();
  ctx.translate(ox + sx, oy + sy);
  ctx.scale(sc, sc);

  var w = S.world;
  if (w) {
    /* 요새 언덕 */
    for (var c = 0; c < w.bodies.length; c++) {
      var cb = w.bodies[c];
      if (cb.kind === 'cliff' && cb.alive) drawCliff(cb, 501);
    }

    /* 예상 궤적 — 실제 비행과 같은 스텝으로 계산된다 */
    if (S.phase === 'aim' && S.pull && S.pull.d > C.MINPULL) {
      var pts = previewPts();
      var last = pts.length - 1;
      ctx.setLineDash([4.5, 5]);
      ctx.strokeStyle = 'rgba(176,63,42,.72)';
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      for (var q = 0; q < pts.length; q++) {
        if (q) ctx.lineTo(pts[q].x, pts[q].y);
        else ctx.moveTo(pts[q].x, pts[q].y);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      for (var i = 2; i < last; i += 3) {
        ctx.globalAlpha = 0.34 + 0.55 * (i / Math.max(1, last));
        ctx.fillStyle = '#B4442F';
        ctx.beginPath();
        ctx.arc(pts[i].x, pts[i].y, 1.9 + (i / Math.max(1, last)) * 1.6, 0, TAU);
        ctx.fill();
      }
      /* 도착 지점 표시 */
      if (last > 0) {
        var e2 = pts[last];
        ctx.globalAlpha = 0.92; ctx.strokeStyle = '#B4442F'; ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(e2.x - 3.4, e2.y - 3.4); ctx.lineTo(e2.x + 3.4, e2.y + 3.4);
        ctx.moveTo(e2.x + 3.4, e2.y - 3.4); ctx.lineTo(e2.x - 3.4, e2.y + 3.4);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    /* 블록 */
    for (var b = 0; b < w.bodies.length; b++) {
      var o = w.bodies[b];
      if (!o.alive) continue;
      if (o.kind === 'wood') drawWood(o, o.seed + boil);
      else if (o.kind === 'stone') drawStone(o, o.seed + boil);
      else if (o.kind === 'log') drawLog(o, o.seed + boil);
    }
    /* 공룡 */
    for (var d = 0; d < w.bodies.length; d++) {
      var dd = w.bodies[d];
      if (dd.kind === 'dino' && dd.alive) drawDinoBody(dd, null);
    }
    /* 유령 (퇴치된 공룡) */
    for (var gh = 0; gh < S.ghosts.length; gh++) drawDinoBody(S.ghosts[gh], S.ghosts[gh]);

    /* 투석기 + 원시인 */
    var cupX = HOME.x, cupY = HOME.y, pullLen = 0;
    if (S.phase === 'aim' && S.pull && S.pull.d) {
      cupX = HOME.x - S.pull.x; cupY = HOME.y - S.pull.y;
      pullLen = S.pull.d;
    }
    drawCatapult(cupX, cupY, pullLen);

    /* 돌 */
    for (var rb = 0; rb < w.bodies.length; rb++) {
      var rk = w.bodies[rb];
      if (rk.kind !== 'rock' || !rk.alive) continue;
      if (rk === S.rock && S.phase === 'aim') drawRock(cupX, cupY, rk.r, 77 + boil);
      else drawRock(rk.x, rk.y, rk.r, 77 + boil);
    }

    /* 안내 글씨 */
    var showHint = S.phase === 'aim' && S.fired === 0 && !S.dragging && S.lv < 3;
    if (showHint && S.phase === 'aim') {
      drawHintArrow(cupX, cupY);
    }
  }

  drawParts();
  drawFloats();
  ctx.restore();
}

function drawHintArrow(cupX, cupY) {
  var tx = Math.min(W - 60, cupX + 72), ty = cupY - 86;
  ctx.save();
  ctx.globalAlpha = 0.92;
  ctx.fillStyle = INK;
  ctx.font = '700 12px Gaegu, Pretendard, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(hintWords, tx, ty);
  /* 손그림 화살표 */
  ctx.strokeStyle = INK; ctx.lineWidth = 1.3; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(tx - 26, ty + 8);
  ctx.quadraticCurveTo(tx - 44, ty + 26, cupX + 8, cupY + 4);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cupX + 8, cupY + 4);
  ctx.lineTo(cupX + 2, cupY - 1);
  ctx.moveTo(cupX + 8, cupY + 4);
  ctx.lineTo(cupX + 11, cupY - 2);
  ctx.stroke();
  ctx.restore();
}

/* ---------------- 루프 ---------------- */
var FIXED = 1 / 120;
var lastT = 0, acc = 0, boilT = 0;

function frame(ts) {
  if (!running) return;
  step(ts);
  if (running) rafId = requestAnimationFrame(frame);
}

function step(ts) {
  var dt = lastT ? Math.min(0.06, (ts - lastT) / 1000) : 0.016;
  lastT = ts;

  boilT += dt;
  if (boilT > 0.22) { boilT = 0; boil++; }

  if (S.shake > 0) S.shake = Math.max(0, S.shake - dt * 14);
  clubSwing *= 0.86;

  if (S.world && S.phase !== 'done') {
    acc += dt;
    var guard = 0;
    while (acc >= FIXED && guard++ < 12) {
      S.world.step(FIXED);
      acc -= FIXED;
    }
    drainEvents();
    if (S.phase === 'fly' && C.isSettled(S.world, S.rock)) { acc = 0; endShot(); }
  } else {
    acc = 0;
  }

  updateParts(dt);
  render(ts);
}

/* ---------------- 시작 / 탭 전환 ---------------- */
var started = false;
function boot() {
  if (booted) return;
  booted = true;
  if (window.ResizeObserver) {
    ro = new ResizeObserver(function () { if (running) resize(); });
    ro.observe(stageEl);
  }
  window.addEventListener('resize', function () { if (running) setTimeout(resize, 60); });
  window.addEventListener('orientationchange', function () { if (running) setTimeout(resize, 200); });

  S.sound = Store.get('ds1_sound', '1') !== '0';
  $('bSound').textContent = S.sound ? '🔊' : '🔇';
}

/* 첫 레벨은 화면 크기(땅 높이)를 정한 뒤에 세운다 */
function startFirstLevel() {
  if (started) return;
  started = true;
  var lv = parseInt(Store.get('ds1_level', '0'), 10) || 0;
  startLevel(Math.max(0, Math.min(99, lv)));
}

/* 투석기 탭이 보일 때: 처음이면 준비하고, 루프와 소리를 다시 켠다 */
function activate() {
  boot();
  running = true;
  resize();
  startFirstLevel();
  if (Sfx.ac && Sfx.ac.state === 'suspended') { try { Sfx.ac.resume(); } catch (e) {} }
  if (!rafId) { lastT = 0; acc = 0; rafId = requestAnimationFrame(frame); }
}

/* 다른 탭으로 갈 때: 루프·드래그·소리를 모두 멈춘다 */
function deactivate() {
  running = false;
  if (rafId) { try { cancelAnimationFrame(rafId); } catch (e) {} rafId = 0; }
  S.dragging = false; S.pull = null;
  var t = document.getElementById('toast');
  if (t) { clearTimeout(t._tm); t.classList.remove('on'); }
  if (Sfx.ac && Sfx.ac.state === 'running') { try { Sfx.ac.suspend(); } catch (e) {} }
}

window.__dino = {
  S: S, startLevel: startLevel, C: C,
  activate: activate, deactivate: deactivate,
  isRunning: function () { return running; }
};

/* 다른 탭이 열려 있으면 아무것도 시작하지 않는다 */
function isPanelShown() {
  var p = document.getElementById('panel-dino');
  return !!p && !p.classList.contains('hidden');
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', function () { if (isPanelShown()) activate(); });
} else if (isPanelShown()) activate();

})();
