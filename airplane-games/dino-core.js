/* =====================================================================
   투석기 공룡 대작전 · 스케치북 에디션 — 공용 코어
   레벨 100개 생성기 + 물리 엔진 + 발사 계산 + 검증용 봇
   (index.html 과 테스트 봇이 같은 코드를 씁니다)
   ===================================================================== */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.DINO_CORE = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ---------------- 세계 상수 ---------------- */
  var W = 370;                           // 화면 폭 (세로 모드) — 370으로 좁혀 오브젝트를 더 크게 보여준다
  var H = 700;                           // 월드 높이 — 화면 비율에 맞춰 setWorldHeight 로 갱신
  var GROUND_MARGIN = 58;                // 땅 윗면 아래 흙 두께
  var G = H - GROUND_MARGIN;             // 땅 윗면 y
  var GRAV = 1500;                       // 중력 (월드 단위/s²)
  var HOME = { x: 100, y: G - 84 };      // 돌이 놓이는 자리 (새총 홈)
  var PIVOT = { x: 76, y: G - 32 };      // 투석기 팔 축
  var ROCK_R = 11;                       // 돌 반지름
  var MAXPULL = 78, MINPULL = 12;        // 당길 수 있는 거리
  var KPOW = 16;                         // 당김 1단위당 발사 속도
  var DT = 1 / 120;                      // 고정 스텝 (점선 예상과 실제 비행이 같은 스텝)
  var G0 = G;                            // 레벨을 만들 때의 기준 땅 높이

  var MINA = -10 * Math.PI / 180;        // 조준각 허용 범위 (위쪽 +)
  var MAXA = 84 * Math.PI / 180;
  var MAXSPEED = MAXPULL * KPOW;

  /* ---------------- 작은 도구 ---------------- */
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function r2(v) { return Math.round(v * 100) / 100; }
  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  /* =====================================================================
     1) 물리 — 강체(사각/원) + 순차 임펄스
     ===================================================================== */
  var BODY_ID = 0;

  function Body(o) {
    this.id = ++BODY_ID;
    this.type = o.type || 'box';
    this.x = o.x; this.y = o.y;
    this.vx = o.vx || 0; this.vy = o.vy || 0;
    this.angle = o.angle || 0;
    this.av = o.av || 0;
    this.hw = o.hw || 8; this.hh = o.hh || 8;
    this.r = o.r || 10;
    this.mass = o.mass == null ? 1 : o.mass;
    this.isStatic = !!o.isStatic;
    if (this.isStatic) this.mass = 0;
    this.invMass = this.mass > 0 ? 1 / this.mass : 0;
    var I = this.type === 'box'
      ? this.mass * ((2 * this.hw) * (2 * this.hw) + (2 * this.hh) * (2 * this.hh)) / 12
      : 0.5 * this.mass * this.r * this.r;
    this.invI = I > 0 ? 1 / I : 0;
    this.restitution = o.restitution == null ? 0.06 : o.restitution;
    this.friction = o.friction == null ? 0.68 : o.friction;
    this.kind = o.kind || 'block';
    this.hp = o.hp == null ? 1 : o.hp;
    this.maxHp = this.hp;
    this.alive = true;
    this.hitCD = 0;
    this.age = 0;
    this.tag = o.tag || null;
    this.asleep = false;
    this.sleepT = 0;
    this.seed = (this.id * 977 + 13) % 100000;
  }
  Body.prototype.speed = function () { return Math.hypot(this.vx, this.vy); };
  Body.prototype.sleep = function () {
    if (this.isStatic || this.asleep) return;
    this.asleep = true;
    this._im = this.invMass; this._ii = this.invI;
    this.invMass = 0; this.invI = 0;
    this.vx = 0; this.vy = 0; this.av = 0;
  };
  Body.prototype.wake = function () {
    if (!this.asleep) return;
    this.asleep = false;
    this.invMass = this._im; this.invI = this._ii;
    this.sleepT = 0;
  };

  function boxVerts(b) {
    var c = Math.cos(b.angle), s = Math.sin(b.angle);
    var px = [b.hw, -b.hw, -b.hw, b.hw], py = [b.hh, b.hh, -b.hh, -b.hh];
    var out = [];
    for (var i = 0; i < 4; i++) out.push({ x: b.x + px[i] * c - py[i] * s, y: b.y + px[i] * s + py[i] * c });
    return out;
  }
  function faceInfo(verts, cx, cy, i) {
    var p1 = verts[i], p2 = verts[(i + 1) % 4];
    var ex = p2.x - p1.x, ey = p2.y - p1.y;
    var L = Math.hypot(ex, ey) || 1;
    var nx = ey / L, ny = -ex / L;
    if (nx * (p1.x - cx) + ny * (p1.y - cy) < 0) { nx = -nx; ny = -ny; }
    return { p1: p1, p2: p2, nx: nx, ny: ny, tx: ex / L, ty: ey / L };
  }
  function circleCircle(a, b) {
    var dx = b.x - a.x, dy = b.y - a.y, rr = a.r + b.r;
    var d2 = dx * dx + dy * dy;
    if (d2 >= rr * rr || d2 < 1e-9) return null;
    var d = Math.sqrt(d2), nx = dx / d, ny = dy / d;
    return { nx: nx, ny: ny, penetration: rr - d, points: [{ x: a.x + nx * a.r, y: a.y + ny * a.r, pen: rr - d }] };
  }
  function circleBox(c, b) {
    var cs = Math.cos(-b.angle), sn = Math.sin(-b.angle);
    var dx = c.x - b.x, dy = c.y - b.y;
    var lx = dx * cs - dy * sn, ly = dx * sn + dy * cs;
    var cx = clamp(lx, -b.hw, b.hw), cy = clamp(ly, -b.hh, b.hh);
    var nx, ny, pen;
    if (lx === cx && ly === cy) {
      var dl = b.hw - Math.abs(lx), dr = b.hh - Math.abs(ly);
      if (dl < dr) { nx = lx >= 0 ? 1 : -1; ny = 0; pen = c.r + dl; }
      else { nx = 0; ny = ly >= 0 ? 1 : -1; pen = c.r + dr; }
    } else {
      var ddx = lx - cx, ddy = ly - cy, d = Math.hypot(ddx, ddy);
      if (d >= c.r) return null;
      if (d < 1e-6) { ddx = 1; ddy = 0; d = 1; }
      nx = ddx / d; ny = ddy / d; pen = c.r - d;
    }
    var cw = Math.cos(b.angle), sw = Math.sin(b.angle);
    return {
      nx: nx * cw - ny * sw, ny: nx * sw + ny * cw, penetration: pen,
      points: [{ x: cx * cw - cy * sw + b.x, y: cx * sw + cy * cw + b.y, pen: pen }]
    };
  }
  function projectVerts(verts, ax, ay) {
    var mn = Infinity, mx = -Infinity;
    for (var i = 0; i < verts.length; i++) {
      var d = verts[i].x * ax + verts[i].y * ay;
      if (d < mn) mn = d;
      if (d > mx) mx = d;
    }
    return [mn, mx];
  }
  function clipSeg(p1, p2, nx, ny, c) {
    var d1 = p1.x * nx + p1.y * ny - c, d2 = p2.x * nx + p2.y * ny - c;
    var out = [];
    if (d1 <= 0) out.push(p1);
    if (d2 <= 0) out.push(p2);
    if (d1 * d2 < 0) {
      var t = d1 / (d1 - d2);
      out.push({ x: p1.x + (p2.x - p1.x) * t, y: p1.y + (p2.y - p1.y) * t });
    }
    return out.slice(0, 2);
  }
  function boxBox(A, B) {
    var va = boxVerts(A), vb = boxVerts(B);
    var axes = [
      { x: Math.cos(A.angle), y: Math.sin(A.angle), owner: 0 },
      { x: -Math.sin(A.angle), y: Math.cos(A.angle), owner: 0 },
      { x: Math.cos(B.angle), y: Math.sin(B.angle), owner: 1 },
      { x: -Math.sin(B.angle), y: Math.cos(B.angle), owner: 1 }
    ];
    var bestDepth = Infinity, bestAxis = null, owner = 0;
    for (var i = 0; i < 4; i++) {
      var ax = axes[i];
      var pa = projectVerts(va, ax.x, ax.y), pb = projectVerts(vb, ax.x, ax.y);
      var o = Math.min(pa[1], pb[1]) - Math.max(pa[0], pb[0]);
      if (o <= 0) return null;
      if (o < bestDepth) { bestDepth = o; bestAxis = ax; owner = ax.owner; }
    }
    var nx = bestAxis.x, ny = bestAxis.y;
    if (nx * (B.x - A.x) + ny * (B.y - A.y) < 0) { nx = -nx; ny = -ny; }
    var refIsA = owner === 0;
    var refVerts = refIsA ? va : vb, incVerts = refIsA ? vb : va;
    var refBox = refIsA ? A : B, incBox = refIsA ? B : A;
    var rnx = refIsA ? nx : -nx, rny = refIsA ? ny : -ny;
    var refFace = null, bestDot = -2;
    for (var i2 = 0; i2 < 4; i2++) {
      var f = faceInfo(refVerts, refBox.x, refBox.y, i2);
      var d = f.nx * rnx + f.ny * rny;
      if (d > bestDot) { bestDot = d; refFace = f; }
    }
    var incFace = null, worstDot = 2;
    for (var i3 = 0; i3 < 4; i3++) {
      var f2 = faceInfo(incVerts, incBox.x, incBox.y, i3);
      var d2 = f2.nx * rnx + f2.ny * rny;
      if (d2 < worstDot) { worstDot = d2; incFace = f2; }
    }
    var pts = clipSeg(incFace.p1, incFace.p2, -refFace.tx, -refFace.ty,
      -(refFace.p1.x * refFace.tx + refFace.p1.y * refFace.ty));
    if (pts.length < 2) return null;
    pts = clipSeg(pts[0], pts[1], refFace.tx, refFace.ty,
      refFace.p2.x * refFace.tx + refFace.p2.y * refFace.ty);
    if (pts.length < 2) return null;
    var outPts = [];
    for (var k = 0; k < pts.length; k++) {
      var p = pts[k];
      var sep = (p.x - refFace.p1.x) * rnx + (p.y - refFace.p1.y) * rny;
      if (sep <= 1.2) outPts.push({ x: p.x, y: p.y, pen: Math.max(0, -sep) });
    }
    if (!outPts.length) return null;
    var maxPen = 0;
    for (var m = 0; m < outPts.length; m++) if (outPts[m].pen > maxPen) maxPen = outPts[m].pen;
    if (maxPen <= 0) maxPen = bestDepth * 0.4;
    return { nx: nx, ny: ny, penetration: maxPen, points: outPts };
  }
  function collide(a, b) {
    if (a.type === 'circle' && b.type === 'circle') return circleCircle(a, b);
    if (a.type === 'circle' && b.type === 'box') {
      var m = circleBox(a, b);
      if (m) { m.nx = -m.nx; m.ny = -m.ny; }
      return m;
    }
    if (a.type === 'box' && b.type === 'circle') return circleBox(b, a);
    return boxBox(a, b);
  }

  /* =====================================================================
     공용 스텝 — 실제 비행과 예상 점선이 같은 코드를 지나도록 한 곳에 모음
     ===================================================================== */
  function spd(b) { return Math.hypot(b.vx, b.vy); }

  /* 한 스텝: 중력·공기저항(감쇠) */
  function stepVel(b, dt) {
    b.vy += GRAV * dt;
    b.vx *= 0.9995;
    b.av *= 0.997;
    b.age += dt;
    if (b.hitCD > 0) b.hitCD -= dt;
    if (spd(b) < 280) { b.vx *= 0.972; b.vy *= 0.982; b.av *= 0.962; }
    /* 안전장치 — 중첩이 깊어 생길 수 있는 폭주를 막는다 */
    var v2 = b.vx * b.vx + b.vy * b.vy;
    if (v2 > 7840000) {
      var kv = 2800 / Math.sqrt(v2);
      b.vx *= kv; b.vy *= kv;
    }
    if (b.av > 60) b.av = 60; else if (b.av < -60) b.av = -60;
  }

  /* 한 스텝: 위치 적분 */
  function stepPos(b, dt) {
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.angle += b.av * dt;
    if (Math.abs(b.av) < 0.3) b.av *= 0.9;
    /* 아주 작은 기울기는 0으로 — 누운 블록이 미세하게 기울어 생기는 옆 미끄러짐 방지 */
    if (Math.abs(b.angle) < 0.012) { b.angle = 0; if (Math.abs(b.av) < 0.08) b.av = 0; }
    if (Math.abs(b.vx) < 0.6) b.vx = 0;
    if (Math.abs(b.vy) < 0.6) b.vy = 0;
    if (spd(b) < 10 && Math.abs(b.av) < 0.14) b.sleepT += dt;
    else b.sleepT = 0;
    if (b.sleepT > 0.4) b.sleep();
  }

  /* ---------------- 세계 ---------------- */
  function World() {
    this.bodies = [];
    this.events = [];
    this.time = 0;
    this.onImpact = null;
  }
  World.prototype.add = function (b) { this.bodies.push(b); return b; };
  World.prototype.wakeAll = function () {
    for (var i = 0; i < this.bodies.length; i++) this.bodies[i].wake();
  };
  World.prototype.sleepAll = function () {
    for (var i = 0; i < this.bodies.length; i++) this.bodies[i].sleep();
  };
  World.prototype.aliveDinos = function () {
    var n = 0;
    for (var i = 0; i < this.bodies.length; i++) {
      var b = this.bodies[i];
      if (b.kind === 'dino' && b.alive) n++;
    }
    return n;
  };

  World.prototype.step = function (dt) {
    var bodies = this.bodies, i, j, b;
    this.time += dt;
    for (i = 0; i < bodies.length; i++) {
      b = bodies[i];
      if (b.invMass === 0 || !b.alive) continue;
      stepVel(b, dt);
    }

    /* 좁은 단계 */
    var manis = [];
    for (i = 0; i < bodies.length; i++) {
      var a = bodies[i];
      if (!a.alive) continue;
      for (j = i + 1; j < bodies.length; j++) {
        var c = bodies[j];
        if (!c.alive) continue;
        if (a.invMass === 0 && c.invMass === 0) continue;
        var m = collide(a, c);
        if (!m) continue;
        /* 돌이 공룡에 직접 닿으면 속도·각도와 무관하게 즉시 퇴치 (슬쩍 스치거나 굴러가다 닿아도 펑) */
        if (a.kind === 'rock' && c.kind === 'dino') { destroy(this, c); continue; }
        if (c.kind === 'rock' && a.kind === 'dino') { destroy(this, a); break; }
        /* 맞은 쪽이 잠들어 있으면 깨운다 (멈춰 있던 요새가 그 때부터 물리로 반응) */
        if (a.asleep && c.invMass > 0 && !c.asleep && c.vx * c.vx + c.vy * c.vy > 900) a.wake();
        if (c.asleep && a.invMass > 0 && !a.asleep && a.vx * a.vx + a.vy * a.vy > 900) c.wake();
        m.a = a; m.b = c;
        this.prepare(m, dt);
        manis.push(m);
      }
    }

    if (this.onImpact) {
      for (i = 0; i < manis.length; i++) {
        var mm = manis[i];
        if (mm.relVn < -90) this.onImpact(mm.a, mm.b, -mm.relVn, mm.points[0], mm);
      }
    }

    for (var it = 0; it < 12; it++) {
      for (i = 0; i < manis.length; i++) this.solve(manis[i]);
    }

    for (i = 0; i < bodies.length; i++) {
      b = bodies[i];
      if (b.invMass === 0 || !b.alive) continue;
      stepPos(b, dt);
      /* 무대 밖으로 완전히 날아간 것은 정리 (공룡은 추락으로 처리) */
      if (b.y > G + 320 || b.x < -320 || b.x > W + 320) {
        if (b.kind === 'dino') {
          b.alive = false;
          this.events.push({
            t: 'dinoDown', x: clamp(b.x, 0, W), y: G - 20, kind: 'dino',
            dinoType: b.dinoType, boss: !!b.boss, angle: 0, r: b.r,
            score: b.boss ? SCORE.boss : SCORE.dino
          });
        } else {
          b.alive = false;
        }
      }
    }
  };

  World.prototype.prepare = function (m, dt) {
    var a = m.a, b = m.b;
    var e = Math.min(a.restitution, b.restitution);
    m.mu = Math.sqrt(a.friction * b.friction);
    var tx = -m.ny, ty = m.nx;
    var relVn = 0;
    for (var k = 0; k < m.points.length; k++) {
      var p = m.points[k];
      p.rax = p.x - a.x; p.ray = p.y - a.y;
      p.rbx = p.x - b.x; p.rby = p.y - b.y;
      var rnA = p.rax * m.ny - p.ray * m.nx;
      var rnB = p.rbx * m.ny - p.rby * m.nx;
      var kn = a.invMass + b.invMass + rnA * rnA * a.invI + rnB * rnB * b.invI;
      p.massN = kn > 1e-9 ? 1 / kn : 0;
      var rtA = p.rax * ty - p.ray * tx;
      var rtB = p.rbx * ty - p.rby * tx;
      var kt = a.invMass + b.invMass + rtA * rtA * a.invI + rtB * rtB * b.invI;
      p.massT = kt > 1e-9 ? 1 / kt : 0;
      p.Pn = 0; p.Pt = 0;
      var rvx = (b.vx - b.av * p.rby) - (a.vx - a.av * p.ray);
      var rvy = (b.vy + b.av * p.rbx) - (a.vy + a.av * p.rax);
      p.vn0 = rvx * m.nx + rvy * m.ny;
      if (p.vn0 < relVn) relVn = p.vn0;
      var bounce = (-p.vn0 > 70) ? -e * p.vn0 : 0;
      var push = Math.min(900, Math.max(0, p.pen - 0.5) * (0.22 / dt));
      p.bias = bounce + push;
    }
    m.relVn = relVn;
  };

  World.prototype.solve = function (m) {
    var a = m.a, b = m.b;
    for (var k = 0; k < m.points.length; k++) {
      var p = m.points[k];
      var rvx = (b.vx - b.av * p.rby) - (a.vx - a.av * p.ray);
      var rvy = (b.vy + b.av * p.rbx) - (a.vy + a.av * p.rax);
      var vn = rvx * m.nx + rvy * m.ny;
      var dPn = (p.bias - vn) * p.massN;
      var newPn = Math.max(0, p.Pn + dPn);
      dPn = newPn - p.Pn;
      p.Pn = newPn;
      if (dPn !== 0) {
        var ix = m.nx * dPn, iy = m.ny * dPn;
        a.vx -= ix * a.invMass; a.vy -= iy * a.invMass;
        a.av -= (p.rax * iy - p.ray * ix) * a.invI;
        b.vx += ix * b.invMass; b.vy += iy * b.invMass;
        b.av += (p.rbx * iy - p.rby * ix) * b.invI;
      }
      rvx = (b.vx - b.av * p.rby) - (a.vx - a.av * p.ray);
      rvy = (b.vy + b.av * p.rbx) - (a.vy + a.av * p.rax);
      var tx = -m.ny, ty = m.nx;
      var vt = rvx * tx + rvy * ty;
      var dPt = -vt * p.massT;
      var maxT = m.mu * p.Pn;
      var newPt = clamp(p.Pt + dPt, -maxT, maxT);
      dPt = newPt - p.Pt;
      p.Pt = newPt;
      if (dPt !== 0) {
        var jx = tx * dPt, jy = ty * dPt;
        a.vx -= jx * a.invMass; a.vy -= jy * a.invMass;
        a.av -= (p.rax * jy - p.ray * jx) * a.invI;
        b.vx += jx * b.invMass; b.vy += jy * b.invMass;
        b.av += (p.rbx * jy - p.rby * jx) * b.invI;
      }
    }
  };

  /* =====================================================================
     2) 레벨 100개
     ===================================================================== */
  var HP = { wood: 110, stone: 330, log: 150, dino: 58, boss: 96 };

  function wood(x, bottom, w, h, o) { return { t: 'wood', x: x, bottom: bottom, w: w, h: h, o: o || {} }; }
  function stone(x, bottom, w, h, o) { return { t: 'stone', x: x, bottom: bottom, w: w, h: h, o: o || {} }; }
  function log(x, bottom, r, o) { return { t: 'log', x: x, bottom: bottom, r: r, o: o || {} }; }
  function dino(x, bottom, type, o) { return { t: 'dino', x: x, bottom: bottom, type: type || 'tri', o: o || {} }; }
  function top(p) { return p.bottom - (p.t === 'log' ? p.r * 2 : p.h); }

  var DINO_R = 17, BOSS_R = 23;

  /* --- 구조물 원형 --- */
  function aHut(rng, tier) {
    var x = 372 + (rng() - 0.5) * 18;
    var h = 46 + Math.round(tier * 16);
    var p = [wood(x - 30, G, 9, h), wood(x + 30, G, 9, h), wood(x, G - h, 88, 9)];
    var d = [dino(x, G - h - 9, rng() < 0.5 ? 'tri' : 'green')];
    p.push(stone(x + 74, G, 26, 26));
    d.push(dino(x + 74, G - 26, 'green'));
    if (tier > 0.62) p.push(stone(x - 74, G, 26, 26));
    return { name: '공룡 오두막', pieces: p, dinos: d };
  }

  function aWall(rng, tier) {
    var x = 356 + (rng() - 0.5) * 16;
    var p = [stone(x, G, 30, 30), stone(x + 30, G, 30, 30)];
    if (tier > 0.25) p.push(stone(x + 15, G - 30, 30, 30));
    if (tier > 0.6) p.push(stone(x + 15, G - 60, 30, 30));
    var d = [dino(x + 72, G, 'tri'), dino(x - 52, G, 'green')];
    if (tier > 0.75) p.push(log(x - 84, G, 12));
    return { name: '돌벽 요새', pieces: p, dinos: d };
  }

  function aTower(rng, tier) {
    var x = 372 + (rng() - 0.5) * 14;
    var h1 = 52, h2 = 40 + Math.round(tier * 8);
    var p = [
      wood(x - 34, G, 9, h1), wood(x + 34, G, 9, h1), wood(x, G - h1, 84, 9),
      wood(x - 26, G - h1 - 9, 8, h2), wood(x + 26, G - h1 - 9, 8, h2),
      wood(x, G - h1 - h2 - 18, 76, 9)
    ];
    var d = [dino(x, G - h1 - h2 - 27, 'green'), dino(x, G, 'tri')];
    if (tier > 0.68) p.push(log(x - 78, G, 13));
    return { name: '나무 망루', pieces: p, dinos: d };
  }

  function aBridge(rng, tier) {
    var x = 384 + (rng() - 0.5) * 14;
    var p = [log(x - 30, G, 13), log(x + 30, G, 13), wood(x, G - 26, 86, 9)];
    var d = [dino(x, G - 35, 'tri')];
    p.push(stone(x + 74, G, 28, 28));
    d.push(dino(x + 74, G - 28, 'stego'));
    if (tier > 0.66) p.push(log(x - 78, G, 14));
    return { name: '통나무 다리', pieces: p, dinos: d };
  }

  function aCliff(rng, tier) {
    var x = 374 + (rng() - 0.5) * 12;
    var n = 2 + (tier > 0.4 ? 1 : 0) + (tier > 0.8 ? 1 : 0);
    var p = [];
    for (var i = 0; i < n; i++) p.push(stone(x, G - i * 30, 30, 30));
    p.push(wood(x - 66, G, 9, 40), wood(x - 66, G - 40, 40, 9));
    var d = [dino(x, G - n * 30, 'stego'), dino(x - 66, G - 49, 'tri')];
    return { name: '절벽 둥지', pieces: p, dinos: d };
  }

  function aPlatform(rng, tier) {
    var x = 386 + (rng() - 0.5) * 12;
    var hg = 44;
    var p = [wood(x - 28, G, 8, hg), wood(x + 28, G, 8, hg), stone(x, G - hg, 78, 14)];
    var d = [dino(x, G - hg - 14, 'tri'), dino(x + 66, G, 'green')];
    if (tier > 0.28) {
      p.push(wood(x - 28, G - hg - 14, 8, 36), wood(x + 28, G - hg - 14, 8, 36), stone(x, G - hg - 50, 74, 12));
      d.push(dino(x, G - hg - 62, 'green'));
    }
    if (tier > 0.7) p.push(stone(x - 68, G, 26, 26));
    return { name: '돌판 요새', pieces: p, dinos: d };
  }

  function aTwins(rng, tier) {
    var x = 344 + (rng() - 0.5) * 10;
    var h = 42;
    var p = [wood(x - 26, G, 8, h), wood(x + 26, G, 8, h), wood(x, G - h, 74, 9),
      wood(x + 86, G, 8, h), wood(x + 138, G, 8, h), wood(x + 112, G - h, 74, 9)];
    var d = [dino(x, G - h - 9, 'tri'), dino(x + 112, G - h - 9, 'green')];
    if (tier > 0.5) p.push(stone(x + 56, G, 26, 26));
    return { name: '쌍둥이 오두막', pieces: p, dinos: d };
  }

  function aStairs(rng, tier) {
    var x = 350 + (rng() - 0.5) * 12;
    var p = [
      wood(x, G, 30, 9), wood(x + 30, G - 9, 30, 9), wood(x + 60, G - 18, 30, 9),
      wood(x + 88, G, 9, 40), wood(x + 36, G - 18, 8, 40)
    ];
    var d = [dino(x + 60, G - 27, 'tri'), dino(x + 114, G, 'green')];
    if (tier > 0.35) { p.push(stone(x - 42, G, 26, 26)); d.push(dino(x - 42, G - 26, 'stego')); }
    return { name: '계단 언덕', pieces: p, dinos: d };
  }

  function aPile(rng, tier) {
    var x = 360 + (rng() - 0.5) * 14;
    var p = [
      log(x - 18, G, 13), log(x + 18, G, 13), log(x, G - 26, 13),
      stone(x + 52, G, 30, 30), wood(x + 52, G - 30, 9, 34)
    ];
    var d = [dino(x + 52, G - 64, 'green'), dino(x - 50, G, 'tri')];
    if (tier > 0.4) p.push(log(x - 82, G, 13));
    return { name: '통나무 더미', pieces: p, dinos: d };
  }

  function aBoss(rng, tier) {
    var x = 386 + (rng() - 0.5) * 10;
    var p = [
      stone(x - 34, G, 28, 30), stone(x + 34, G, 28, 30),
      wood(x, G - 30, 100, 10),
      stone(x - 76, G, 26, 26)
    ];
    p.push(stone(x + 76, G, 26, 26));
    var d = [
      dino(x, G - 40, 'boss', { r: BOSS_R }),
      dino(x - 76, G - 26, 'tri'),
      dino(x + 76, G - 26, 'stego')
    ];
    return { name: '공룡 왕의 성', pieces: p, dinos: d };
  }

  var ARCH = [aHut, aWall, aTower, aBridge, aCliff, aPlatform, aTwins, aStairs, aPile, aBoss];
  var SUFFIX = ['', ' Ⅱ', ' Ⅲ', ' Ⅳ', ' Ⅴ', ' Ⅵ', ' Ⅶ', ' Ⅷ', ' Ⅸ', ' Ⅹ'];

  /* ---- 세로 모드 배치 ----
     요새는 오른쪽 절벽(언덕) 위에 올라간다. 그래서 하늘과 당기기 공간이 위로 길게 열린다. */
  var BAND_LO = 167, BAND_HI = W - 10;      // 요새가 놓이는 가로 구간 (좁아진 월드 폭에 맞춰 압축)
  var MESA_BASE = 102, MESA_TIER = 44;     // 절벽 높이 = MESA_BASE + tier * MESA_TIER

  function boundsOf(pieces, dinos) {
    var mn = Infinity, mx = -Infinity, i, r;
    for (i = 0; i < pieces.length; i++) {
      var p = pieces[i];
      r = p.t === 'log' ? p.r : p.w / 2;
      if (p.x - r < mn) mn = p.x - r;
      if (p.x + r > mx) mx = p.x + r;
    }
    for (i = 0; i < dinos.length; i++) {
      var d = dinos[i];
      r = d.type === 'boss' ? BOSS_R : DINO_R;
      if (d.x - r < mn) mn = d.x - r;
      if (d.x + r > mx) mx = d.x + r;
    }
    return { mn: mn, mx: mx };
  }

  /* 레벨 하나를 화면 폭에 맞추고(MESA 위로) 올린다. 이후 위치는 '땅 기준 높이(up)' 로 저장 */
  function finishLevel(lv, tier) {
    var bd = boundsOf(lv.pieces, lv.dinos);
    var dx = Math.round((BAND_LO + BAND_HI) / 2 - (bd.mn + bd.mx) / 2);
    if (bd.mn + dx < BAND_LO) dx = Math.round(BAND_LO - bd.mn);
    if (bd.mx + dx > BAND_HI) dx = Math.round(BAND_HI - bd.mx);
    var tv = TUNE[lv.index] || {};
    var mh = tv.mesa != null ? tv.mesa : Math.round(MESA_BASE + tier * MESA_TIER);
    lv.mesaH = mh;
    lv.mesaX0 = Math.round(Math.max(BAND_LO - 24, bd.mn + dx - 14));
    var i;
    for (i = 0; i < lv.pieces.length; i++) {
      var p = lv.pieces[i];
      p.x = p.x + dx;
      p.up = (G0 - p.bottom) + mh;
      delete p.bottom;
    }
    for (i = 0; i < lv.dinos.length; i++) {
      var d = lv.dinos[i];
      d.x = d.x + dx;
      d.up = (G0 - d.bottom) + mh;
      delete d.bottom;
    }
    return lv;
  }

  /* 1레벨은 스케치 원본과 같은 배치 */
  var LEVEL0 = {
    index: 0, name: '공룡 오두막', rocks: 3, tier: 0,
    pieces: [
      log(272, G, 13),
      stone(302, G, 26, 26),
      wood(326, G, 9, 44), wood(378, G, 9, 44), wood(352, G - 44, 72, 9),
      stone(436, G, 26, 26)
    ],
    dinos: [
      dino(352, G - 53, 'tri'),
      dino(404, G, 'green')
    ]
  };

  /* 레벨별 손질 (봇 검증 뒤 조정) */
  var TUNE = {
    9: { rocks: 6 }, 19: { rocks: 5 }, 29: { rocks: 5 }, 37: { rocks: 6 },
    39: { rocks: 6 }, 47: { rocks: 7 }, 49: { rocks: 6 }, 57: { rocks: 4 },
    59: { rocks: 5 }, 67: { rocks: 4 }, 69: { rocks: 5 }, 77: { rocks: 5 },
    79: { rocks: 6 }, 82: { rocks: 5 }, 85: { rocks: 4 }, 87: { rocks: 5 },
    89: { rocks: 5 }, 92: { rocks: 6 }, 95: { mesa: 128, rocks: 4 },
    97: { rocks: 5 }, 98: { rocks: 4 }, 99: { rocks: 6 }
  };

  function genLevel(i) {
    if (i === 0) return finishLevel(LEVEL0, 0);
    var rng = mulberry32(9176 + i * 7919);
    var tier = i / 99;
    var arch = ARCH[i % 10];
    var built = arch(rng, tier);
    var rocks = built.dinos.length >= 3 ? 4 : 3;
    var tune = TUNE[i] || {};
    if (tune.rocks) rocks = tune.rocks;
    var name = built.name + SUFFIX[Math.floor(i / 10) % 10];
    return finishLevel({
      index: i,
      name: name,
      rocks: rocks,
      pieces: built.pieces,
      dinos: built.dinos,
      tier: tier
    }, tier);
  }

  var LEVELS = [];
  for (var li = 0; li < 100; li++) LEVELS.push(genLevel(li));

  /* =====================================================================
     3) 레벨 만들기 / 피해 / 발사
     ===================================================================== */
  function build(levelIndex) {
    var lv = LEVELS[clamp(levelIndex, 0, LEVELS.length - 1)];
    var w = new World();
    w.level = lv;
    w.add(new Body({ type: 'box', x: W / 2, y: G + 200, hw: W / 2 + 170, hh: 200, isStatic: true, kind: 'ground', friction: 0.9 }));
    w.add(new Body({ type: 'box', x: -30, y: G - 200, hw: 20, hh: 420, isStatic: true, kind: 'wall' }));
    w.add(new Body({ type: 'box', x: W + 30, y: G - 200, hw: 20, hh: 420, isStatic: true, kind: 'wall' }));
    /* 요새 언덕 — 오른쪽 절벽 */
    if (lv.mesaH > 0) {
      var mh = lv.mesaH, mx0 = lv.mesaX0;
      w.add(new Body({
        type: 'box', x: (mx0 + W + 40) / 2, y: G - mh / 2,
        hw: (W + 40 - mx0) / 2, hh: mh / 2,
        isStatic: true, kind: 'cliff', hp: Infinity, friction: 0.92
      }));
    }

    var blocks = [], dinos = [];
    var i, p, b, bottom;
    for (i = 0; i < lv.pieces.length; i++) {
      p = lv.pieces[i];
      bottom = G - p.up;
      if (p.t === 'log') {
        b = new Body({
          type: 'circle', x: p.x, y: bottom - p.r, r: p.r,
          mass: 1.9, kind: 'log', hp: HP.log, friction: 0.72, restitution: 0.1
        });
        b.w = p.r * 2; b.h = p.r * 2;
      } else {
        var isStone = p.t === 'stone';
        b = new Body({
          type: 'box', x: p.x, y: bottom - p.h / 2, hw: p.w / 2, hh: p.h / 2,
          angle: p.o.angle || 0,
          mass: isStone ? 3.4 : 1.15,
          kind: isStone ? 'stone' : 'wood',
          hp: isStone ? HP.stone : HP.wood,
          friction: isStone ? 0.8 : 0.7,
          restitution: 0.05
        });
        b.w = p.w; b.h = p.h;
      }
      b.seed = (i * 131 + levelIndex * 37) % 9973;
      w.add(b); blocks.push(b);
    }
    for (i = 0; i < lv.dinos.length; i++) {
      p = lv.dinos[i];
      var boss = p.type === 'boss';
      bottom = G - p.up;
      b = new Body({
        type: 'circle', x: p.x, y: bottom - (boss ? BOSS_R : DINO_R),
        r: boss ? BOSS_R : DINO_R,
        mass: boss ? 7.5 : 2.8,
        kind: 'dino', hp: boss ? HP.boss : HP.dino,
        friction: 0.85, restitution: 0.12
      });
      b.dinoType = p.type;
      b.boss = boss;
      b.seed = 5000 + i * 77 + levelIndex * 13;
      b.blink = 1 + rngOf(i * 31 + levelIndex) * 3;
      w.add(b); dinos.push(b);
    }

    w.onImpact = function (a, b2, speed, pt) { impact(w, a, b2, speed, pt); };
    return { world: w, level: lv, blocks: blocks, dinos: dinos };
  }

  function rngOf(n) { var x = Math.sin(n * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); }

  var SCORE = { wood: 120, stone: 200, log: 80, dino: 500, boss: 1500 };

  function impact(w, a, b, speed, pt) {
    if (!pt) return;
    damage(w, b, a, speed, pt);
    damage(w, a, b, speed, pt);
  }

  /* 몸체 제거(공룡 퇴치·블록 파괴 공용) — 주변을 깨워 무너뜨리고 점수 이벤트를 남긴다 */
  function destroy(w, target) {
    if (!target.alive) return;
    target.alive = false;
    target.deadAt = w.time;
    /* 받침이 깨졌으면 주변도 깨워서 같이 무너지게 */
    for (var i = 0; i < w.bodies.length; i++) {
      var nb = w.bodies[i];
      if (!nb.asleep || !nb.alive) continue;
      if (Math.abs(nb.x - target.x) < 90 && Math.abs(nb.y - target.y) < 90) nb.wake();
    }
    w.events.push({
      t: target.kind === 'dino' ? 'dinoDown' : 'break',
      x: target.x, y: target.y, kind: target.kind,
      dinoType: target.dinoType, boss: !!target.boss,
      angle: target.angle, r: target.r,
      score: target.kind === 'dino' ? (target.boss ? SCORE.boss : SCORE.dino) : (SCORE[target.kind] || 0)
    });
  }

  function damage(w, target, other, speed, pt) {
    if (!target.alive) return;
    if (target.kind === 'ground' || target.kind === 'wall' || target.kind === 'rock' || target.kind === 'cliff') return;
    if (target.hp === Infinity) return;
    if (target.hitCD > 0) return;
    var otherMass = other ? (other.mass > 0 ? other.mass : 3) : 1;
    var mm = clamp(otherMass / Math.max(0.6, target.mass), 0.6, 2.6);
    var dmg = (speed - 80) * 0.115 * mm;
    if (dmg <= 0.6) return;
    target.hp -= dmg;
    target.hitCD = 0.06;
    w.events.push({ t: 'hit', x: pt.x, y: pt.y, kind: target.kind, sp: speed });
    if (target.hp <= 0) destroy(w, target);
  }

  /* --- 발사 --- */
  function makeRock(w) {
    var b = new Body({
      type: 'circle', x: HOME.x, y: HOME.y, r: ROCK_R,
      mass: 2.4, kind: 'rock', hp: Infinity,
      friction: 0.55, restitution: 0.22
    });
    b.spin = 0;
    w.add(b);
    return b;
  }

  function pullVec(dragX, dragY) {
    return { x: (HOME.x - dragX), y: (HOME.y - dragY) };
  }
  function velocityOf(pull) {
    return { vx: pull.x * KPOW, vy: pull.y * KPOW };
  }
  /* 발사 순간의 돌 — 위치·각속도까지 예상 궤적과 같은 식 */
  function makeProjectile(pull) {
    var b = new Body({
      type: 'circle', x: HOME.x - pull.x, y: HOME.y - pull.y, r: ROCK_R,
      mass: 2.4, kind: 'rock', hp: Infinity,
      friction: 0.55, restitution: 0.22
    });
    var v = velocityOf(pull);
    b.vx = v.vx; b.vy = v.vy;
    b.av = (pull.x * 0.02 + pull.y * 0.03);
    b.wake();
    return b;
  }
  function launch(w, rock, pull) {
    var v = velocityOf(pull);
    rock.wake();
    rock.vx = v.vx; rock.vy = v.vy;
    rock.av = (pull.x * 0.02 + pull.y * 0.03);
    /* 요새는 그대로 잠들어 있다 — 돌이 닿는 순간부터 그 부분만 깨어난다 */
  }

  function aimAngle(pull) { return Math.atan2(-pull.y, pull.x); }

  function clampPull(pull) {
    var d = Math.hypot(pull.x, pull.y);
    if (d < 1e-6) return { x: 0, y: 0, d: 0 };
    var a = Math.atan2(-pull.y, pull.x);
    a = clamp(a, MINA, MAXA);
    d = clamp(d, 0, MAXPULL);
    return { x: Math.cos(a) * d, y: -Math.sin(a) * d, d: d, angle: a };
  }

  /* =====================================================================
     예상 궤적 — 실제 월드를 복제해서 "똑같은 step()" 으로 돌린다
     → 점선 점 = 발사 후 그 스텝의 돌 위치 (오차 0)
     ===================================================================== */
  function cloneWorld(w) {
    var c = new World();
    c.level = w.level;
    c.time = w.time;
    c.map = [];
    c.onImpact = function (a, b, speed, pt) { impact(c, a, b, speed, pt); };
    for (var i = 0; i < w.bodies.length; i++) {
      var o = w.bodies[i];
      var b = new Body({
        type: o.type, x: o.x, y: o.y, vx: o.vx, vy: o.vy,
        angle: o.angle, av: o.av, hw: o.hw, hh: o.hh, r: o.r,
        mass: o.mass, isStatic: o.isStatic, restitution: o.restitution,
        friction: o.friction, kind: o.kind, hp: o.hp == null ? 1 : o.hp, tag: o.tag
      });
      b.hp = o.hp; b.maxHp = o.maxHp; b.alive = o.alive;
      b.asleep = false; b.sleepT = o.sleepT; b.hitCD = o.hitCD; b.age = o.age;
      if (o.asleep) b.sleep();
      b.seed = o.seed; b.dinoType = o.dinoType; b.boss = o.boss; b.blink = o.blink;
      b.w = o.w; b.h = o.h;
      c.bodies.push(b);
      c.map.push(b);
    }
    return c;
  }

  /* 돌이 무엇엔가 닿았는지 (스텝 시작 시점 기준) */
  function rockTouching(w, rock) {
    var bs = w.bodies, i, o, bd;
    for (i = 0; i < bs.length; i++) {
      o = bs[i];
      if (o === rock || !o.alive) continue;
      bd = o.type === 'circle' ? o.r : Math.hypot(o.hw, o.hh);
      if (Math.abs(o.x - rock.x) > bd + rock.r + 2) continue;
      if (Math.abs(o.y - rock.y) > bd + rock.r + 2) continue;
      if (collide(rock, o)) return o;
    }
    return null;
  }

  function preview(world, pull, opt) {
    opt = opt || {};
    var maxT = opt.maxT || 3.0;
    var pts = [];
    if (!world) return pts;
    var w = cloneWorld(world);
    /* 실제로 발사될 돌(대기 중인 돌)이 있으면 그것을 그대로 쓴다 — 월드 상태까지 같게 */
    var idx = opt.rock ? world.bodies.indexOf(opt.rock) : -1;
    var rock = (idx >= 0 && w.map[idx]) ? w.map[idx] : makeRock(w);
    rock.x = HOME.x - pull.x; rock.y = HOME.y - pull.y;
    rock.wake();
    launch(w, rock, pull);
    var n = Math.ceil(maxT / DT), i, hit = null;
    pts.push({ x: rock.x, y: rock.y });
    for (i = 0; i < n; i++) {
      hit = rockTouching(w, rock);
      if (hit) break;
      w.step(DT);
      pts.push({ x: rock.x, y: rock.y });
      if (rock.y > G + 40 || rock.x > W + 30 || rock.x < -40) break;
    }
    pts.hit = hit;
    return pts;
  }

  /* 테스트용: 실제 월드에서 발사 후 고정 스텝마다 돌 위치 기록 */
  function flyTrace(world, pull, opt) {
    opt = opt || {};
    var rock = opt.rock || makeRock(world);
    rock.x = HOME.x - pull.x; rock.y = HOME.y - pull.y;
    rock.wake();
    launch(world, rock, pull);
    var pts = [{ x: rock.x, y: rock.y }];
    var n = Math.ceil((opt.maxT || 1.2) / DT), i;
    for (i = 0; i < n; i++) {
      world.step(DT);
      pts.push({ x: rock.x, y: rock.y });
    }
    return pts;
  }

  /* =====================================================================
     4) 봇 (레벨 검증용) — 조준각·힘 탐색
     ===================================================================== */
  function solveAngle(p0, target, speed, high) {
    var dx = target.x - p0.x, dy = target.y - p0.y;
    if (dx < 12) return null;
    var s2 = speed * speed;
    var disc = s2 * s2 - GRAV * (GRAV * dx * dx + 2 * dy * s2);
    if (disc < 0) return null;
    var sq = Math.sqrt(disc);
    var t = (s2 + (high ? sq : -sq)) / (GRAV * dx);
    var ang = Math.atan(t);
    if (ang < MINA - 0.02 || ang > MAXA + 0.02) return null;
    return ang;
  }

  function shotAt(target, speed, high) {
    var p0 = { x: HOME.x, y: HOME.y }, ang = null, pull = null;
    for (var it = 0; it < 3; it++) {
      ang = solveAngle(p0, target, speed, high);
      if (ang == null) return null;
      pull = { x: Math.cos(ang) * speed / KPOW, y: -Math.sin(ang) * speed / KPOW };
      if (Math.hypot(pull.x, pull.y) > MAXPULL - 0.5) return null;
      p0 = { x: HOME.x - pull.x, y: HOME.y - pull.y };
    }
    pull.angle = ang; pull.speed = speed;
    return pull;
  }

  function simulate(w, pull, maxT) {
    var rock = makeRock(w);
    rock.x = HOME.x - pull.x;
    rock.y = HOME.y - pull.y;
    launch(w, rock, pull);
    var t = 0, dt = DT;
    maxT = maxT || 5.0;
    while (t < maxT) {
      w.step(dt); t += dt;
      if (isSettled(w, rock)) break;
    }
    return t;
  }

  function isSettled(w, rock) {
    if (rock && rock.alive && (rock.x > W + 40 || rock.y > G + 80 || rock.x < -40)) return true;
    for (var i = 0; i < w.bodies.length; i++) {
      var b = w.bodies[i];
      if (!b.alive || b.invMass === 0) continue;
      if (!b.asleep && (b.speed() > 18 || Math.abs(b.av) > 0.5)) return false;
    }
    return true;
  }

  function measure(w) {
    var dinos = 0, dinoHp = 0, blocks = 0, blockHp = 0;
    for (var i = 0; i < w.bodies.length; i++) {
      var b = w.bodies[i];
      if (b.kind === 'dino' && b.alive) { dinos++; dinoHp += Math.max(0, b.hp); }
      else if ((b.kind === 'wood' || b.kind === 'stone' || b.kind === 'log') && b.alive) {
        blocks++; blockHp += Math.max(0, b.hp);
      }
    }
    return { dinos: dinos, dinoHp: dinoHp, blocks: blocks, blockHp: blockHp };
  }

  function snapshot(w) {
    var out = [];
    for (var i = 0; i < w.bodies.length; i++) {
      var b = w.bodies[i];
      out.push({
        x: b.x, y: b.y, vx: b.vx, vy: b.vy, angle: b.angle, av: b.av,
        hp: b.hp, alive: b.alive, asleep: b.asleep, sleepT: b.sleepT,
        invMass: b.invMass, invI: b.invI, _im: b._im, _ii: b._ii, hitCD: b.hitCD
      });
    }
    return out;
  }
  function restore(w, s) {
    for (var i = 0; i < w.bodies.length; i++) {
      var b = w.bodies[i], d = s[i];
      if (!d) continue;
      b.x = d.x; b.y = d.y; b.vx = d.vx; b.vy = d.vy;
      b.angle = d.angle; b.av = d.av; b.hp = d.hp; b.alive = d.alive;
      b.asleep = d.asleep; b.sleepT = d.sleepT;
      b.invMass = d.invMass; b.invI = d.invI;
      b._im = d._im; b._ii = d._ii; b.hitCD = d.hitCD;
    }
    w.events.length = 0;
  }

  function candidates(w) {
    var out = [], seen = {};
    var speeds = [620, 720, 820, 930, 1040, 1160, 1245];
    var targets = [];
    for (var i = 0; i < w.bodies.length; i++) {
      var b = w.bodies[i];
      if (b.kind === 'dino' && b.alive) targets.push({ x: b.x, y: b.y - 2 });
    }
    /* 구조물 위쪽 모서리도 노려본다 */
    for (var j = 0; j < w.bodies.length && targets.length < 6; j++) {
      var bb = w.bodies[j];
      if ((bb.kind === 'wood' || bb.kind === 'stone') && bb.alive && bb.y < G - 30 && j % 2 === 0) {
        targets.push({ x: bb.x, y: bb.y - bb.hh - 2 });
      }
    }
    var push = function (p) {
      if (!p) return;
      var key = Math.round(p.angle * 180 / Math.PI) + ':' + Math.round(Math.hypot(p.x, p.y));
      if (seen[key]) return;
      seen[key] = 1; out.push(p);
    };
    for (var t = 0; t < targets.length; t++) {
      for (var s = 0; s < speeds.length; s++) {
        push(shotAt(targets[t], speeds[s], false));
        push(shotAt(targets[t], speeds[s], true));
      }
    }
    /* 격자 (안전망) — 절벽 너머로 넘기는 높은 각도까지 */
    var angs = [];
    for (var ag = 4; ag <= 86; ag += 6) angs.push(ag);
    var pow = [0.45, 0.6, 0.72, 0.84, 0.93, 1.0];
    for (var a = 0; a < angs.length; a++) {
      for (var p2 = 0; p2 < pow.length; p2++) {
        var ang = angs[a] * Math.PI / 180, d = MAXPULL * pow[p2];
        push({ x: Math.cos(ang) * d, y: -Math.sin(ang) * d, angle: ang });
      }
    }
    return out;
  }

  function bot(levelIndex, opt) {
    opt = opt || {};
    var st = build(levelIndex);
    var w = st.world;
    var maxRocks = opt.rocks || st.level.rocks;
    var shots = [];
    var log = [];

    for (var r = 0; r < maxRocks; r++) {
      if (w.aliveDinos() === 0) break;
      var baseLen = w.bodies.length;
      var base = snapshot(w);
      var before = measure(w);
      var cands = candidates(w);
      var best = null;
      for (var c = 0; c < cands.length; c++) {
        w.bodies.length = baseLen;
        restore(w, base);
        var mt = simulate(w, cands[c], 4.6);
        var after = measure(w);
        var val = (before.dinos - after.dinos) * 2000
          + (before.dinoHp - after.dinoHp) * 8
          + (before.blocks - after.blocks) * 220
          + (before.blockHp - after.blockHp) * 0.7;
        if (!best || val > best.val) best = { val: val, c: cands[c], t: mt };
      }
      w.bodies.length = baseLen;
      restore(w, base);
      if (!best) break;
      simulate(w, best.c, 4.6);
      shots.push({ angle: r2(best.c.angle * 180 / Math.PI), pull: r2(Math.hypot(best.c.x, best.c.y)), val: r2(best.val) });
      log.push(best.val);
    }
    return {
      level: levelIndex,
      cleared: w.aliveDinos() === 0,
      left: w.aliveDinos(),
      shots: shots,
      dinos: w.bodies.filter(function (b) { return b.kind === 'dino'; }).map(function (b) {
        return { x: Math.round(b.x), y: Math.round(b.y), hp: Math.round(b.hp), alive: b.alive, type: b.dinoType };
      }),
      level_n: st.level
    };
  }


  /* 디버그: 지금 상태의 모든 접촉 매니폴드 */
  function manifolds(w) {
    var out = [];
    for (var i = 0; i < w.bodies.length; i++) {
      for (var j = i + 1; j < w.bodies.length; j++) {
        var a = w.bodies[i], b = w.bodies[j];
        if (!a.alive || !b.alive) continue;
        if (a.invMass === 0 && b.invMass === 0) continue;
        var m = collide(a, b);
        if (m) out.push({ i: i, j: j, ak: a.kind, bk: b.kind, nx: +m.nx.toFixed(3), ny: +m.ny.toFixed(3), pen: +m.penetration.toFixed(2), n: m.points.length });
      }
    }
    return out;
  }

  function overlaps(levelIndex) {    var st = build(levelIndex), w = st.world, out = [];
    for (var i = 0; i < w.bodies.length; i++) {
      for (var j = i + 1; j < w.bodies.length; j++) {
        var a = w.bodies[i], b = w.bodies[j];
        if (a.invMass === 0 && b.invMass === 0) continue;
        var m = collide(a, b);
        if (m && m.penetration > 1.5) {
          out.push({ a: a.kind, b: b.kind, x: Math.round((a.x + b.x) / 2), pen: Math.round(m.penetration) });
        }
      }
    }
    return out;
  }

  /* 화면 비율에 맞춰 월드 높이를 바꾼다 (땅·투석기 위치가 따라 움직임) */
  function setWorldHeight(h) {
    h = Math.max(380, Math.min(1600, h));
    H = h;
    G = H - GROUND_MARGIN;
    HOME.y = G - 84;
    PIVOT.y = G - 32;
    api.H = H; api.GROUND_Y = G;
    return { W: W, H: H, G: G, HOME: HOME, PIVOT: PIVOT };
  }

  var api = {
    W: W, H: H, GROUND_Y: G, HOME: HOME, PIVOT: PIVOT,
    MAXPULL: MAXPULL, MINPULL: MINPULL, KPOW: KPOW, GRAV: GRAV, DT: DT,
    MINA: MINA, MAXA: MAXA, MAXSPEED: MAXSPEED, ROCK_R: ROCK_R,
    LEVELS: LEVELS,
    Body: Body, World: World,
    setWorldHeight: setWorldHeight,
    build: build, makeRock: makeRock, launch: launch, velocityOf: velocityOf,
    pullVec: pullVec, aimAngle: aimAngle, clampPull: clampPull, preview: preview,
    flyTrace: flyTrace, makeProjectile: makeProjectile,
    simulate: simulate, isSettled: isSettled, measure: measure,
    snapshot: snapshot, restore: restore, candidates: candidates,
    solveAngle: solveAngle, shotAt: shotAt, bot: bot, overlaps: overlaps, manifolds: manifolds,
    clone: function (w) { return null; }
  };
  return api;
});
