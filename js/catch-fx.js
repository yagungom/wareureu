// 잡는 순간의 손맛: 탁! 하고 찌그러졌다가 → 통 튀어 올라 → 점수판(하트는 생명 칸)으로 쏙 들어감
//  규칙·점수 계산은 game.js 그대로. 여기는 보이는 것만 (점수판 숫자는 친구가 도착할 때 올라감)
import { TAU, clamp, lerp, rand, easeOutBack, easeOutCubic } from './util.js';
import { getSprite, spriteDrawSize } from './sprites.js';

const HOLD = 0.09, HOP = 0.17, FLY = 0.36;    // 찌그러짐 · 튀어 오름 · 날아감 (초)
const HIT = 0.36, WORD = 0.8, GRIP = 0.3, POP = 0.32;
const INK = '#12264f', GOLD = '#ffd93d';
const PARTY = ['#ff6b6b', '#ffd93d', '#6bcb77', '#4d96ff', '#ff8fab', '#ffffff'];
const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// 이어 잡을수록 말이 커짐. 5콤보마다는 숫자를 크게
export const isBig = (combo) => combo >= 5 && combo % 5 === 0;
function cheer(combo) {
  if (isBig(combo)) return { text: `${combo}콤보!`, size: 104, color: GOLD };
  if (combo >= 10) return { text: '최고!', size: 92, color: '#ff9fc0' };
  if (combo >= 6) return { text: '좋아!', size: 86, color: '#8df0d2' };
  if (combo >= 3) return { text: '착착!', size: 82, color: GOLD };
  return { text: '탁!', size: 80, color: '#ffffff' };
}

export class CatchFx {
  constructor(game) {
    this.G = game; this.clear();
    document.fonts?.load(game.font(80), '탁착좋아최고콤보생명+0123456789!').catch(() => {}); // 첫 번째로 잡을 때부터 제 글씨로
  }
  clear() { this.fly = []; this.hits = []; this.words = []; this.grips = []; this.scorePop = 0; this.heartPop = 0; this.kick = 0; }

  // 아직 날아가는 중이라 점수판에 안 더한 점수 / 생명 칸에 안 채운 하트
  get waitingPoints() { return this.fly.reduce((n, f) => n + f.pts, 0); }
  get waitingHearts() { return this.fly.reduce((n, f) => n + f.life, 0); }

  resize(kx, ky) {
    for (const list of [this.fly, this.hits, this.words, this.grips]) for (const o of list) { o.x *= kx; o.y *= ky; }
  }

  // 친구를 잡음
  friend(it, combo, pts) {
    const big = isBig(combo), w = cheer(combo);
    this._grab(it, big);
    this.fly.push({ ...this._from(it), pts, life: 0, combo });
    this._word(it, w, `+${pts}`, combo >= 3 && !big ? `콤보 ${combo}` : '');
    this.G._burst(it.x, it.y, big ? 18 : 14, ['#ffd93d', '#ffffff', '#ff8fab', '#7ae7c7']);
    if (big) this._confetti(it.x, it.y, 28);
  }
  // 하트를 잡음 (gained: 생명이 실제로 늘었는지)
  heart(it, gained) {
    this._grab(it, false);
    this.fly.push({ ...this._from(it), pts: 0, life: gained ? 1 : 0, combo: 0 });
    this._word(it, { text: '생명 +1', size: 66, color: '#ff8fab' });
    this.G._burst(it.x, it.y, 16, ['#ff4d6d', '#ffb3c6', '#ffffff']);
  }

  _from(it) { return { kind: it.kind, sprite: it.sprite, x: it.x, y: it.y, r: it.r, rot: it.rot, t: 0, spark: 0, turn: it.x > this.G.W / 2 ? -1 : 1 }; }
  _grab(it, big) {
    this.hits.push({ x: it.x, y: it.y, r: it.r * (big ? 1.3 : 1), rot: rand(0, TAU), big, t: 0 });
    this.grips.push({ x: it.x, y: it.y, t: 0 });
    this.kick = big ? 1 : 0.6;
  }
  _word(it, w, sub = '', tag = '') {
    const G = this.G, c = G.ctx, top = G.hudBottom() + w.size * 0.6;
    c.font = G.font(w.size);
    const half = Math.max(c.measureText(w.text).width / 2 + 14, tag ? 118 : 0), gap = it.r * 1.15 + half;
    // 친구 얼굴을 안 가리게 옆에. 오른쪽이 좁으면 왼쪽
    const x = clamp(it.x + gap + half < G.W ? it.x + gap : it.x - gap, half, G.W - half), y = Math.max(top, it.y - it.r * 0.9);
    this.words.push({ ...w, x, y, sub, tag, tilt: rand(0.05, 0.14) * (Math.random() < 0.5 ? -1 : 1), t: 0 });
  }
  _confetti(x, y, n) {
    for (let i = 0; i < n; i++) {
      const a = rand(-Math.PI * 0.95, -Math.PI * 0.05), s = rand(320, 720);
      this.G.parts.push({ type: 'paper', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0, max: rand(0.8, 1.2), size: rand(12, 20), color: PARTY[i % PARTY.length], rot: rand(0, TAU), vr: rand(-12, 12), g: 900 });
    }
  }

  update(dt) {
    for (const [list, max] of [[this.hits, HIT], [this.words, WORD], [this.grips, GRIP]]) {
      for (let i = list.length - 1; i >= 0; i--) { list[i].t += dt; if (list[i].t > max) list.splice(i, 1); }
    }
    this.kick = Math.max(0, this.kick - dt * 7);
    this.scorePop = Math.max(0, this.scorePop - dt / POP); this.heartPop = Math.max(0, this.heartPop - dt / POP);
    for (let i = this.fly.length - 1; i >= 0; i--) {
      const f = this.fly[i]; f.t += dt;
      if (f.t > HOLD + HOP && f.t - f.spark > 0.035) { // 날아가는 길에 별가루
        f.spark = f.t; const p = this._at(f);
        this.G.parts.push({ type: 'star', x: p.x, y: p.y, vx: rand(-40, 40), vy: rand(-20, 60), life: 0, max: 0.4, size: rand(7, 12), color: f.kind === 'heart' ? '#ff8fab' : GOLD, rot: rand(0, TAU), vr: rand(-5, 5), g: 0 });
      }
      if (f.t < HOLD + HOP + FLY) continue;
      this.fly.splice(i, 1);
      if (!this._goal(f)) continue;
      if (f.kind === 'heart') this.heartPop = 1; else { this.scorePop = 1; this.G.sound.collect(f.combo); }
    }
  }

  // 어디로 날아가나 (점수판이 안 보이는 따라 하기에서는 null → 제자리에서 통 튀고 사라짐)
  _goal(f) { return this.G.hudShown ? this.G.hudSpot(f.kind === 'heart' ? 'heart' : 'score') : null; }

  // 지금 자리와 모양
  _at(f) {
    const up = Math.min(86, f.r * 1.4), y0 = f.y - up;
    if (f.t < HOLD) { const k = f.t / HOLD; return { x: f.x, y: f.y, sx: lerp(1.42, 1.25, k), sy: lerp(0.62, 0.8, k), rot: f.rot, a: 1 }; }
    if (f.t < HOLD + HOP) {
      const k = (f.t - HOLD) / HOP, e = easeOutCubic(k), st = Math.sin(k * Math.PI) * 0.28;
      return { x: f.x, y: f.y - up * e, sx: lerp(1.1, 1.3, e) - st, sy: lerp(1, 1.3, e) + st, rot: f.rot * (1 - e), a: 1 };
    }
    const k = Math.min(1, (f.t - HOLD - HOP) / FLY), to = this._goal(f);
    if (!to) return { x: f.x, y: y0 - 30 * k, sx: 1.3 + k * 0.3, sy: 1.3 + k * 0.3, rot: 0, a: 1 - k };
    const e = k * k * (1.6 - 0.6 * k), q = 1 - e, mx = lerp(f.x, to.x, 0.35), my = Math.min(y0, to.y) - 40, s = lerp(1.3, 0.42, e);
    return { x: q * q * f.x + 2 * q * e * mx + e * e * to.x, y: q * q * y0 + 2 * q * e * my + e * e * to.y, sx: s, sy: s, rot: -f.turn * TAU * e, a: 1 };
  }

  // 손 동그라미가 움켜쥐듯 커졌다 돌아옴 (0~1)
  grip(x, y) {
    let g = 0;
    for (const o of this.grips) if ((o.x - x) ** 2 + (o.y - y) ** 2 < 260 * 260) g = Math.max(g, 1 - o.t / GRIP);
    return g;
  }

  // 화면이 아주 살짝 앞으로 쿵 (움직임 줄이기를 켠 기기에서는 안 함)
  punch(c) {
    const o = this.hits[this.hits.length - 1]; if (!o || this.kick <= 0 || calm()) return;
    const s = 1 + 0.016 * this.kick;
    c.translate(o.x, o.y); c.scale(s, s); c.translate(-o.x, -o.y);
  }

  // 손·친구 뒤: 부딪힌 자국 (뾰족 별 + 퍼지는 고리 + 바깥으로 튀는 줄)
  drawHits(c) {
    const G = this.G;
    for (const o of this.hits) {
      const k = o.t / HIT, e = easeOutCubic(k);
      c.save(); c.translate(o.x, o.y);
      const f = 1 - o.t / 0.2;
      if (f > 0) {
        const R = o.r * lerp(1.65, 2.5, 1 - f);
        c.save(); c.rotate(o.rot); c.globalAlpha = Math.min(1, f * 1.6);
        c.fillStyle = o.big ? '#ff8a3d' : GOLD; G._star(c, 0, 0, R, R * 0.62, 12); c.fill();
        c.fillStyle = '#fff'; G._star(c, 0, 0, R * 0.78, R * 0.5, 12); c.fill();
        c.restore();
      }
      c.globalAlpha = 1 - k; c.lineWidth = 16 * (1 - k) + 1; c.strokeStyle = '#fff';
      c.beginPath(); c.arc(0, 0, o.r * lerp(1.1, 2.9, e), 0, TAU); c.stroke();
      c.lineCap = 'round'; c.lineWidth = 9 * (1 - k) + 1;
      const n = o.big ? 14 : 10;
      for (let i = 0; i < n; i++) {
        const a = o.rot + i * TAU / n, r1 = o.r * lerp(1.5, 3.1, e), r2 = r1 + o.r * 0.6 * (1 - k);
        c.strokeStyle = o.big ? PARTY[i % 5] : i % 2 ? GOLD : '#fff';
        c.beginPath(); c.moveTo(Math.cos(a) * r1, Math.sin(a) * r1); c.lineTo(Math.cos(a) * r2, Math.sin(a) * r2); c.stroke();
      }
      c.restore();
    }
  }

  // 점수판 위까지: 날아가는 친구
  drawTop(c) {
    for (const f of this.fly) {
      const p = this._at(f), d = spriteDrawSize(f.r);
      c.save(); c.globalAlpha = p.a; c.translate(p.x, p.y);
      if (f.t < HOLD) c.scale(p.sx, p.sy); // 위에서 떨어져 눌린 모양이라 화면 기준으로 납작하게
      c.rotate(p.rot); if (f.t >= HOLD) c.scale(p.sx, p.sy);
      c.drawImage(getSprite(f.sprite), -d / 2, -d / 2, d, d);
      c.restore();
    }
    c.globalAlpha = 1;
  }

  // 말은 떨어지는 친구·폭탄 뒤에 (폭탄을 가리면 안 되니까)
  drawWords(c) {
    const G = this.G;
    for (const w of this.words) {
      const s = 0.35 + 0.65 * easeOutBack(Math.min(1, w.t / 0.13));
      c.save(); c.globalAlpha = clamp((WORD - w.t) / 0.2, 0, 1);
      c.translate(w.x, w.y - w.t * 26); c.rotate(w.tilt); c.scale(s, s);
      G._text(c, w.text, 0, 0, w.size, w.color, 'center', 900, INK);
      if (w.sub) {
        const y = w.size * 0.5 + 28;
        if (w.tag) { G._text(c, w.sub, -8, y, 46, '#fff', 'right', 900, INK); G._text(c, w.tag, 8, y + 2, 34, GOLD, 'left', 900, INK); }
        else G._text(c, w.sub, 0, y, 46, '#fff', 'center', 900, INK);
      }
      c.restore();
    }
    c.globalAlpha = 1;
  }
}
