// 게임 엔진: 낙하·충돌·점수·생명·연출·HUD
import { CONFIG, RULES, DIFFICULTY } from './config.js';
import { TAU, clamp, rand, choice, easeOutBack, formatNum } from './util.js';
import { getSprite, spriteDrawSize, BOMB_SPARK, validateSprites, clearSpriteCache, loadItemSheet } from './sprites.js';
import { CatchFx, isBig } from './catch-fx.js';
import { getBackground, themeForStage, clearBackgroundCache, backgroundLost } from './stages.js';

const FONT = 'Pretendard, system-ui, "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", sans-serif';
const INK = '#12264f';

export class Engine {
  constructor(canvas, sound) {
    this.cv = canvas; this.ctx = canvas.getContext('2d');
    this.W = CONFIG.W; this.H = CONFIG.H;
    this.sound = sound;
    this.input = null; this.stage = null; this.bg = null; this.prevBg = null; this.fade = 1;
    this.difficulty = 'normal';
    this.state = 'title';
    this.items = []; this.parts = []; this.texts = []; this.booms = []; this.ambient = [];
    this.fx = new CatchFx(this);
    this.retryTarget = null; this.retryProg = 0;
    this.cb = {};
    this.debug = false;
    this._last = performance.now();
    this._raf = requestAnimationFrame(this._frame);
    this.reset();
  }

  on(name, fn) { this.cb[name] = fn; }
  emit(name, ...a) { try { this.cb[name]?.(...a); } catch (e) { console.error(e); } }

  reset() {
    this.items.length = 0; this.parts.length = 0; this.texts.length = 0; this.booms.length = 0; this.fx.clear();
    this.lives = RULES.LIVES; this.catches = 0; this.catchPoints = 0; this.combo = 0; this.bestCombo = 0;
    this.misses = 0; this.missPoints = 0; this.missCount = 0; this.missFlash = 0;
    this.lastCatchAt = -1e9; this.lastBombAt = -1e9;
    this.t = 0; this.spawnIn = 0.8; this.level = 1; this.shake = 0;
    this.stageNum = 1; this.stageT = 0; this.rest = 0; this.cleared = 0; this.clearBonus = 0; this._switched = false;
    this.absentMs = 0; this.absent = false; this.backMs = 0;
    this.lastSpawnX = -999; this.banner = null; this.countT = 0; this.startProg = 0;
  }

  get score() { return Math.max(0, this.catchPoints - this.missPoints + Math.floor(this.t) * RULES.TIME_POINTS_PER_SEC + this.clearBonus); }
  get diff() { return DIFFICULTY[this.difficulty] || DIFFICULTY.normal; }
  setDifficulty(d) { this.difficulty = DIFFICULTY[d] ? d : 'normal'; }
  levelFor(stageNum, stageT) { return stageNum + Math.min(4, Math.floor(stageT / RULES.LEVEL_SEC)); }

  setInput(input) { if (this.input && this.input !== input) this.input.destroy?.(); this.input = input; }

  setStage(stage, fade = false) {
    if (fade && this.bg) { this.prevBg = this.bg; this.fade = 0; } else { this.prevBg = null; this.fade = 1; }
    this.stage = stage;
    this.bg = getBackground(stage, this.W, this.H);
    this.ambient.length = 0;
    this._loadSheet(stage);
  }
  refreshBackground() { if (this.stage) this.bg = getBackground(this.stage, this.W, this.H); }

  // 화면 크기 바꾸기 (폰 모드는 폰 화면비 그대로 꽉 채움, 카메라 모드는 16:9 고정)
  //  짧은 쪽이 항상 720 이라 친구 크기·떨어지는 시간은 어느 화면이든 같음
  resize(W, H) {
    W = Math.round(W); H = Math.round(H);
    if (W === this.W && H === this.H) return false;
    const kx = W / this.W, ky = H / this.H;
    for (const it of this.items) { it.x *= kx; it.x0 *= kx; it.y *= ky; }
    for (const p of this.parts) { p.x *= kx; p.y *= ky; }
    for (const t of this.texts) { t.x *= kx; t.y *= ky; }
    for (const b of this.booms) { b.x *= kx; b.y *= ky; }
    this.fx.resize(kx, ky);
    this.ambient.length = 0;
    this.W = W; this.H = H; this.cv.width = W; this.cv.height = H;
    this.prevBg = null; this.fade = 1;
    if (this.stage) this.bg = getBackground(this.stage, W, H);
    return true;
  }
  // 가운데 안내 글씨 크기 (좁은 화면에서는 줄임)
  get uiScale() { return Math.min(1, this.W / 1100); }

  showTitle(stage) { this.setStage(stage); this.reset(); this.state = 'title'; this.spawnIn = 0.2; }
  enterLobby() { this.setStage(this.themeFor(1)); this.reset(); this.state = 'lobby'; this.emit('state', 'lobby'); }
  // 시작 테마 (스테이지 번호·난이도·점수는 그대로라 랭킹은 공평)
  themeFor(n) { return themeForStage(n, this.themeOffset || 0); }

  // 처음이면 놀이 대신 따라 하기부터 (js/learn.js). 다 하면 startCountdown(true) 로 진짜 놀이 시작
  startCountdown(learned = false) {
    if (this.state !== 'lobby') return;
    if (!learned && this.wantLearn?.()) { this.reset(); this.state = 'learn'; this.emit('learn'); this.emit('state', 'learn'); return; }
    this.reset(); this.state = 'countdown'; this.countT = 3.999; this._lastBeep = 4;
    this.emit('countdown'); this.emit('state', 'countdown');
  }
  pause() { if (this.state === 'play') { this.state = 'paused'; this.emit('state', 'paused'); } }
  resume() { if (this.state === 'paused') { this.state = 'play'; this._last = performance.now(); this.emit('state', 'play'); } }
  toLobby() { this.enterLobby(); }

  // ── 메인 루프 ──
  _frame = (now) => {
    const raw = (now - this._last) / 1000;
    const dt = Math.min(0.05, raw);
    this._last = now;
    this._watchFps(raw, now);
    try { this.update(dt, now); this.render(now); } catch (e) { console.error(e); }
    this._raf = requestAnimationFrame(this._frame);
  };

  // 화면이 버벅이면(초당 40프레임 미만이 3초) 카메라 합성을 가벼운 방식으로 바꿈
  _watchFps(raw, now) {
    if (raw > 0 && raw < 0.5) this._fpsEma = this._fpsEma ? this._fpsEma * 0.95 + (1 / raw) * 0.05 : 1 / raw;
    const inp = this.input;
    if (!(inp?.kind === 'camera' && inp.live && ['lobby', 'countdown', 'play'].includes(this.state))) { this._slowSince = 0; return; }
    if (this._fpsEma < 40) { if (!this._slowSince) this._slowSince = now; else if (now - this._slowSince > 3000) { inp.blockLive(); this._slowSince = 0; } }
    else this._slowSince = 0;
  }

  // 화면이 가려졌다 돌아오면 그려둔 이미지 전부 새로 (안드로이드 메모리 정리 대비)
  rebuildGraphics() {
    clearSpriteCache(); clearBackgroundCache();
    this.prevBg = null; this.fade = 1;
    if (this.stage) { this.bg = getBackground(this.stage, this.W, this.H); this._loadSheet(this.stage); }
  }
  _loadSheet(st) { if (CONFIG.CUSTOM_ITEMS && st) loadItemSheet(st); }
  _checkGraphics(now) {
    if (now - (this._lastCheck || 0) < 3000) return;
    this._lastCheck = now;
    const ids = ['bomb', 'heart', ...(this.stage?.items || []).map((it) => it.id)];
    if (validateSprites(ids)) this._loadSheet(this.stage);
    if (this.bg && backgroundLost(this.bg)) this.rebuildGraphics();
  }

  update(dt, now) {
    this._checkGraphics(now);
    this._updateAmbient(dt);
    this._updateFx(dt);
    if (this.fade < 1) { this.fade = Math.min(1, this.fade + dt / 0.8); if (this.fade >= 1) this.prevBg = null; }
    const inp = this.input;
    switch (this.state) {
      case 'title':
        this._spawnLoop(dt, true);
        this._moveItems(dt, false);
        this._demoCatch(dt);
        break;
      case 'lobby': {
        const B = this.lobbyBubble();
        const hit = inp && inp.hitTest(B.x, B.y, B.r * 0.85, 2);
        const prev = this.startProg;
        this.startProg = clamp(this.startProg + (hit ? dt / 0.9 : -dt / 0.6), 0, 1);
        if (hit && Math.floor(this.startProg * 6) !== Math.floor(prev * 6)) this.sound.tick();
        if (this.startProg >= 1) { this.sound.beep(true); this._burst(B.x, B.y, 24, ['#ffd93d', '#ff6b6b', '#4d96ff', '#6bcb77']); this.startCountdown(); }
        break;
      }
      case 'learn': this.coach?.update(dt); break;
      case 'countdown': {
        this.countT -= dt;
        const n = Math.ceil(this.countT);
        if (n !== this._lastBeep && n > 0) { this._lastBeep = n; this.sound.beep(false); }
        if (this.countT <= 0) {
          this.state = 'play'; this.sound.beep(true);
          this.banner = { text: '스테이지 1 시작!', sub: this.stage.fullName, t: 0, max: 1.4 };
          this.emit('state', 'play'); this.emit('stageStart', 1, this.stage);
        }
        break;
      }
      case 'play': this._updatePlay(dt, now); break;
      case 'over': {
        const T = this.retryTarget;
        if (T && inp) {
          const hit = inp.kind === 'camera' && inp.hitTest(T.x, T.y, T.r * 0.85, 2);
          this.retryProg = clamp(this.retryProg + (hit ? dt / 1.1 : -dt / 0.6), 0, 1);
          this.emit('retryProgress', this.retryProg);
          if (this.retryProg >= 1) { this.retryProg = 0; this.retryTarget = null; this.emit('retry'); }
        }
        break;
      }
      default: break;
    }
    if (this.banner) { this.banner.t += dt; if (this.banner.t > this.banner.max) this.banner = null; }
  }

  _updatePlay(dt, now) {
    const inp = this.input;
    // 스테이지 사이 휴식: 아무것도 안 떨어지고 시간도 안 감
    if (this.rest > 0) {
      this.rest -= dt;
      if (!this._switched && this.rest <= RULES.REST_SEC * 0.5) this._switchStage();
      if (this.rest <= 0) { this.rest = 0; this.spawnIn = 0.5; }
      this._moveItems(dt, false, now);
      return;
    }
    // 화면에 사람이 없으면 잠시 멈춤 (가만히 시간점수만 쌓는 것 방지)
    if (inp?.kind === 'camera') {
      if (!inp.present) { this.absentMs += dt * 1000; this.backMs = 0; }
      else { this.backMs += dt * 1000; if (this.backMs > 600) this.absentMs = 0; }
      if (!this.absent && this.absentMs > RULES.ABSENT_PAUSE_MS) { this.absent = true; this.emit('absent', true); }
      if (this.absent && this.backMs > 800) { this.absent = false; this.absentMs = 0; this.banner = { text: '다시 시작!', t: 0, max: 0.9 }; this.emit('absent', false); }
      if (this.absent) return;
    }

    this.t += dt; this.stageT += dt;
    if (this.stageT >= RULES.STAGE_SEC) { this._stageClear(); return; }

    const prevLevel = this.level;
    this.level = this.levelFor(this.stageNum, this.stageT);
    if (this.level > prevLevel) { this.banner = { text: `속도 UP! Lv.${this.level}`, t: 0, max: 1.4 }; this.sound.levelUp(); this.emit('level', this.level); }
    if (now - this.lastCatchAt > RULES.COMBO_WINDOW_MS) this.combo = 0;

    this._spawnLoop(dt, false);
    this._moveItems(dt, true, now);
  }

  // 스테이지 클리어: 남은 물체 정리 → 보너스 → 3초 휴식
  _stageClear() {
    this.cleared++;
    this.t = this.cleared * RULES.STAGE_SEC; // 경계에 정확히 맞춤 (서버 검증과 일치)
    this.stageT = RULES.STAGE_SEC;
    const bonus = this.stageNum * RULES.CLEAR_BONUS;
    this.clearBonus += bonus;
    for (const it of this.items) {
      if (it.state !== 'fall') continue;
      it.state = 'caught'; it.st = 0;
      this._burst(it.x, it.y, 6, it.kind === 'bomb' ? ['#c9c9d6', '#ffffff'] : ['#ffd93d', '#ffffff']);
    }
    this.combo = 0;
    this.rest = RULES.REST_SEC; this._switched = false;
    this.banner = { text: `스테이지 ${this.stageNum} 클리어!`, sub: `보너스 +${formatNum(bonus)}`, t: 0, max: RULES.REST_SEC * 0.5 };
    this._burst(this.W / 2, this.H * 0.4, 40, ['#ffd93d', '#ff6b6b', '#4d96ff', '#6bcb77', '#9b5de5']);
    this.sound.fanfare();
    this.emit('stageClear', this.stageNum, bonus);
  }

  _switchStage() {
    this._switched = true;
    this.stageNum++; this.stageT = 0;
    this.level = this.levelFor(this.stageNum, 0);
    this.setStage(this.themeFor(this.stageNum), true);
    this.banner = { text: `스테이지 ${this.stageNum}`, sub: `${this.stage.fullName} · Lv.${this.level}`, t: 0, max: RULES.REST_SEC * 0.5 + 0.4 };
    this.emit('stageStart', this.stageNum, this.stage);
  }

  // 난이도 곡선: 레벨(스테이지 N → Lv.N~N+4)이 오를수록 빨라지고 자주 떨어지며 폭탄이 늘어남
  speedMul() { const d = this.diff; return Math.min((1 + (this.level - 1) * 0.12) * d.speed, d.speedCap); }
  spawnInterval() { return Math.max(0.38, 1.25 / (1 + (this.level - 1) * 0.14)) * this.diff.interval; }
  graceSec() { return RULES.NO_BOMB_FIRST_SEC * (this.difficulty === 'baby' ? 2 : 1); }
  bombChance() {
    const d = this.diff;
    if (this.t < this.graceSec()) return 0;
    return Math.min((0.12 + (this.level - 1) * 0.022) * d.bomb, d.bombCap);
  }

  _spawnLoop(dt, demo) {
    this.spawnIn -= dt;
    if (this.spawnIn > 0) return;
    const interval = demo ? 0.55 : this.spawnInterval();
    this.spawnIn = interval * rand(0.7, 1.3);
    this._spawn(demo);
  }

  // 첫 화면 뒤: 떨어지는 친구를 가끔 하나씩 톡 잡는 모습 (소리 없음)
  _demoCatch(dt) {
    this.demoT = (this.demoT || 0) + dt;
    if (this.demoT < 1.1) return;
    const near = this.items.filter((i) => i.state === 'fall' && i.kind === 'char' && i.y > this.H * 0.25 && i.y < this.H * 0.85);
    if (!near.length) return;
    this.demoT = 0;
    const it = choice(near);
    it.state = 'caught'; it.st = 0;
    this._burst(it.x, it.y, 14, ['#ffd93d', '#ffffff', '#ff8fab', '#7ae7c7']);
  }

  _spawn(demo) {
    const st = this.stage; if (!st) return;
    let kind = 'char';
    if (!demo) {
      const r = Math.random();
      if (r < this.bombChance()) kind = 'bomb';
      else if (this.lives < RULES.LIVES && r < this.bombChance() + this.diff.heart) kind = 'heart';
    } else if (Math.random() < 0.15) kind = 'bomb';
    const r = (kind === 'bomb' ? 54 : kind === 'heart' ? 50 : rand(54, 64)) + (demo ? 0 : this.diff.radius);
    // 사람이 있는 쪽으로 더 자주 떨어지게 (구석에 숨어서 피하기 방지)
    let x;
    const inp = this.input;
    if (!demo && inp?.kind === 'camera' && inp.coverage > 0.01 && Math.random() < 0.55) {
      const prof = inp.colProfile; let sum = 0; for (const v of prof) sum += v;
      let pick = Math.random() * sum, i = 0;
      for (; i < prof.length - 1; i++) { pick -= prof[i]; if (pick <= 0) break; }
      x = (i + Math.random()) / prof.length * this.W;
    } else if (demo && this.W > this.H) x = Math.random() < 0.5 ? rand(r + 10, this.W * 0.26) : rand(this.W * 0.74, this.W - r - 10); // 가운데 제목을 피해 양옆으로
    else x = rand(r + 30, this.W - r - 30);
    if (!demo && Math.abs(x - this.lastSpawnX) < 110) x = (x + this.W / 2) % this.W;
    x = clamp(x, r + 20, this.W - r - 20);
    this.lastSpawnX = x;
    const sprite = kind === 'char' ? choice(st.items).id : kind;
    this.items.push({
      kind, sprite, x, y: -r - 10, r,
      vy: 165 * rand(0.85, 1.15), rot: rand(-0.3, 0.3), vr: rand(-0.8, 0.8),
      swayA: rand(10, 30), swayF: rand(1, 2.2), ph: rand(0, TAU), x0: x, age: 0,
      state: 'fall', st: 0,
    });
  }

  _moveItems(dt, collide, now = performance.now()) {
    const mul = collide ? this.speedMul() : 0.9;
    const inp = this.input;
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      it.age += dt;
      if (it.state !== 'fall') { it.st += dt; if (it.st > 0.28) this.items.splice(i, 1); continue; }
      it.y += it.vy * mul * dt * (this.H / 720);
      it.x = it.x0 + Math.sin(it.age * it.swayF + it.ph) * it.swayA;
      it.rot += it.vr * dt;
      if (it.y - it.r > this.H + 10) { this.items.splice(i, 1); if (collide && it.kind === 'char') this._miss(it, now); continue; }
      if (!collide || !inp || it.y < it.r * 0.3) continue;
      const need = it.kind === 'bomb' ? 3 : 2;
      if (inp.hitTest(it.x, it.y, it.r, need)) this._hit(it, now);
    }
  }

  _hit(it, now) {
    if (it.kind === 'char') {
      this.combo = now - this.lastCatchAt <= RULES.COMBO_WINDOW_MS ? this.combo + 1 : 1;
      this.lastCatchAt = now;
      this.bestCombo = Math.max(this.bestCombo, this.combo);
      const pts = RULES.CATCH_BASE + Math.min(this.combo - 1, RULES.COMBO_MAX_STEPS);
      this.catches++; this.catchPoints += pts;
      it.state = 'caught'; it.st = 0; it.fx = true;
      this.fx.friend(it, this.combo, pts);
      this.sound.catch(this.combo, isBig(this.combo));
      if (this.input?.kind === 'touch') this._buzz(isBig(this.combo) ? [18, 40, 30] : 14);
    } else if (it.kind === 'heart') {
      it.state = 'caught'; it.st = 0; it.fx = true;
      const gained = this.lives < RULES.LIVES;
      if (gained) this.lives++;
      this.fx.heart(it, gained);
      this.sound.heart();
    } else {
      it.state = 'boom'; it.st = 0;
      this.booms.push({ x: it.x, y: it.y, t: 0 });
      this._smoke(it.x, it.y);
      this.shake = 0.35; this.combo = 0;
      this.sound.boom();
      if (now - this.lastBombAt > RULES.BOMB_GRACE_MS) {
        this.lastBombAt = now;
        this.lives--;
        this.emit('lifeLost', this.lives);
        if (this.lives <= 0) this._gameOver();
      }
    }
  }

  // 폰 모드: 잡는 순간 손끝에 '톡' (안 되는 기기는 그냥 넘어감)
  _buzz(ms) { try { navigator.vibrate?.(ms); } catch { /* noop */ } }

  // 친구를 놓침: 감점 + 콤보 끊김, 일정 수 놓치면 생명 −1
  _miss(it, now) {
    if (this.state !== 'play' || this.t < this.graceSec()) return;
    const d = this.diff;
    // 감점은 지금 점수까지만 (0점 아래로 빚이 쌓이면 잡아도 점수가 안 올라 보여서)
    const pts = Math.min(d.missPoints, this.score);
    this.misses++; this.missPoints += pts; this.combo = 0;
    this.missCount++; this.missFlash = 1;
    const x = clamp(it.x, 60, this.W - 60), y = this.H - 46;
    this.texts.push({ x, y, text: pts > 0 ? `−${pts}` : '놓쳤어요', life: 0, max: 0.9, size: pts > 0 ? 46 : 36, color: '#ff6b6b' });
    this._burst(x, this.H - 10, 8, ['#c9bfd8', '#ffffff', '#ff8fab']);
    if (this.missCount >= d.missPerHeart) {
      this.missCount = 0;
      this.lives--;
      this.shake = 0.25;
      this.texts.push({ x, y: y - 56, text: '앗! 생명 −1', life: 0, max: 1.1, size: 44, color: '#ff4d6d' });
      this.sound.missHeart();
      this.emit('lifeLost', this.lives);
      if (this.lives <= 0) this._gameOver();
    } else this.sound.miss();
  }

  _gameOver() {
    this.state = 'over';
    this.retryProg = 0;
    const res = {
      score: this.score, catches: this.catches, catchPoints: this.catchPoints, misses: this.misses, missPoints: this.missPoints,
      survivalMs: Math.floor(this.t * 1000 + 1e-6), bestCombo: this.bestCombo, input: this.input?.kind || 'touch',
      difficulty: this.difficulty, reachedStage: this.stageNum, cleared: this.cleared, clearBonus: this.clearBonus,
      themeKey: this.stage.key,
    };
    this.sound.over();
    setTimeout(() => this.emit('gameOver', res), 1100);
    this.emit('state', 'over');
  }

  lobbyBubble() { return { x: this.W / 2, y: Math.max(230, this.H * 0.34), r: 92 }; }

  // ── 연출 ──
  _burst(x, y, n, colors) {
    for (let i = 0; i < n; i++) {
      const a = rand(0, TAU), s = rand(160, 420);
      this.parts.push({ type: Math.random() < 0.5 ? 'star' : 'dot', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 80, life: 0, max: rand(0.5, 0.8), size: rand(8, 16), color: choice(colors), rot: rand(0, TAU), vr: rand(-6, 6), g: 500 });
    }
  }
  _smoke(x, y) {
    for (let i = 0; i < 10; i++) {
      const a = rand(0, TAU), s = rand(40, 140);
      this.parts.push({ type: 'smoke', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 40, life: 0, max: rand(0.6, 1.0), size: rand(22, 40), color: '#6b6b80', g: -40 });
    }
  }
  _updateFx(dt) {
    this.fx.update(dt);
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i]; p.life += dt;
      if (p.life > p.max) { this.parts.splice(i, 1); continue; }
      p.vy += (p.g || 0) * dt; p.x += p.vx * dt; p.y += p.vy * dt; if (p.vr) p.rot += p.vr * dt;
    }
    for (let i = this.texts.length - 1; i >= 0; i--) { const t = this.texts[i]; t.life += dt; t.y -= 70 * dt; if (t.life > t.max) this.texts.splice(i, 1); }
    for (let i = this.booms.length - 1; i >= 0; i--) { const b = this.booms[i]; b.t += dt; if (b.t > 0.55) this.booms.splice(i, 1); }
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt);
    if (this.missFlash > 0) this.missFlash = Math.max(0, this.missFlash - dt * 3);
  }

  _updateAmbient(dt) {
    const type = this.stage?.ambient; if (!type || type === 'none') return;
    const A = this.ambient, W = this.W, H = this.H;
    const target = type === 'twinkle' ? 26 : type === 'sparkle' ? 14 : 30;
    while (A.length < target) {
      const p = { x: rand(0, W), y: rand(0, H), s: rand(4, 10), ph: rand(0, TAU), v: rand(20, 60), c: choice(['#ff6b6b', '#ffd93d', '#6bcb77', '#4d96ff', '#9b5de5', '#ffffff']) };
      if (type === 'bubbles') { p.y = H + rand(0, H); p.v = rand(40, 90); }
      if (type === 'snow' || type === 'leaves' || type === 'petals' || type === 'confetti') { p.y = rand(-H, 0); }
      if (type === 'twinkle') { p.y = rand(0, H * 0.55); }
      A.push(p);
    }
    for (const p of A) {
      p.ph += dt * 2;
      if (type === 'bubbles') { p.y -= p.v * dt; p.x += Math.sin(p.ph) * 0.4; if (p.y < -20) { p.y = H + 20; p.x = rand(0, W); } }
      else if (type === 'snow' || type === 'leaves' || type === 'petals' || type === 'confetti') { p.y += p.v * dt; p.x += Math.sin(p.ph) * 0.6; if (p.y > H + 20) { p.y = -20; p.x = rand(0, W); } }
    }
  }

  // ── 그리기 ──
  render(now) {
    const c = this.ctx, W = this.W, H = this.H;
    c.save();
    if (this.shake > 0) c.translate(rand(-1, 1) * this.shake * 26, rand(-1, 1) * this.shake * 26);
    this.fx.punch(c);
    if (this.prevBg && this.fade < 1) { c.drawImage(this.prevBg, 0, 0, W, H); c.globalAlpha = this.fade; }
    if (this.bg) c.drawImage(this.bg, 0, 0, W, H); else { c.fillStyle = '#1b1640'; c.fillRect(0, 0, W, H); }
    c.globalAlpha = 1;
    this._drawAmbient(c, now);

    const inp = this.input;
    const showPerson = this.state !== 'title' && inp?.kind === 'camera' && inp.hasFrame;
    if (showPerson) { inp.updatePerson?.(); c.drawImage(inp.person, 0, 0, W, H); }
    this.fx.drawHits(c);
    if (showPerson && inp.poseOk) this._drawHands(c, now);

    this.fx.drawWords(c);
    for (const it of this.items) this._drawItem(c, it, now);
    this._drawFx(c);
    if (inp?.kind === 'touch' && this.state !== 'title') this._drawTouch(c, now);
    c.restore();

    if (this.state === 'lobby') this._drawLobby(c, now);
    else if (this.state === 'countdown') this._drawCountdown(c);
    if (this.hudShown) this._drawHud(c, now);
    this.fx.drawTop(c);
    if (this.state === 'play' && this.absent) this._drawAbsent(c);
    if (inp?.kind === 'camera' && inp.close?.on && ['lobby', 'countdown', 'play'].includes(this.state) && !this.absent) this._drawTooClose(c, now);
    if (this.banner) this._drawBanner(c);
    if (this.debug && inp?.kind === 'camera') {
      c.fillStyle = 'rgba(0,0,0,0.5)'; c.fillRect(W / 2 - 400, 132, 800, 26);
      c.fillStyle = '#fff'; c.font = `600 16px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(`화면 ${Math.round(this._fpsEma || 0)}fps · 인식 ${inp.fps.toFixed(0)}fps · 분리 ${inp.segMs.toFixed(0)}ms · 자세 ${inp.poseMs.toFixed(0)}ms · ${inp.delegate}/${inp.poseDelegate}${inp.threaded ? ' · 별도처리' : ' · 화면처리'} · ${inp.live ? '영상부드럽게' : '영상가볍게'} · ${inp.people}명 손${inp.hands.length}`, W / 2, 145);
    }
  }

  _drawItem(c, it, now) {
    const spr = getSprite(it.sprite);
    let d = spriteDrawSize(it.r), alpha = 1;
    if (it.state === 'caught') { const k = it.st / 0.28; d *= 1 + k * 0.6; alpha = 1 - k; }
    if (it.state === 'boom' || it.fx) return; // 잡은 친구는 catch-fx.js 가 그림
    c.save(); c.globalAlpha = alpha; c.translate(it.x, it.y); c.rotate(it.rot);
    if (it.kind === 'bomb') {
      const pulse = 0.5 + 0.5 * Math.sin(now / 90);
      c.fillStyle = `rgba(255,70,70,${0.18 + pulse * 0.18})`; c.beginPath(); c.arc(0, 0, it.r * 1.15, 0, TAU); c.fill();
    }
    c.drawImage(spr, -d / 2, -d / 2, d, d);
    if (it.kind === 'bomb') {
      const k = it.r / 60, sx = (BOMB_SPARK.x - 80) * k, sy = (BOMB_SPARK.y - 80) * k;
      c.translate(sx, sy); c.rotate(now / 80);
      const s = 12 + 5 * Math.sin(now / 50);
      c.fillStyle = '#ffd93d'; this._star(c, 0, 0, s * 1.4, s * 0.5, 8); c.fill();
      c.fillStyle = '#ff6b3d'; this._star(c, 0, 0, s * 0.8, s * 0.35, 8); c.fill();
    }
    c.restore();
  }

  _star(c, x, y, R, r, n = 5) {
    c.beginPath();
    for (let i = 0; i < n * 2; i++) { const a = -Math.PI / 2 + i * Math.PI / n, rr = i % 2 ? r : R; c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
    c.closePath();
  }

  _drawFx(c) {
    for (const p of this.parts) {
      const k = 1 - p.life / p.max;
      c.globalAlpha = p.type === 'smoke' ? k * 0.55 : k;
      c.fillStyle = p.color;
      if (p.type === 'star') { c.save(); c.translate(p.x, p.y); c.rotate(p.rot); this._star(c, 0, 0, p.size, p.size * 0.45); c.fill(); c.restore(); }
      else if (p.type === 'paper') { c.save(); c.translate(p.x, p.y); c.rotate(p.rot); c.globalAlpha = Math.min(1, k * 2.5); c.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2); c.restore(); }
      else { c.beginPath(); c.arc(p.x, p.y, p.type === 'smoke' ? p.size * (1.4 - k * 0.4) : p.size * 0.5, 0, TAU); c.fill(); }
    }
    c.globalAlpha = 1;
    for (const b of this.booms) {
      const k = b.t / 0.55, s = easeOutBack(Math.min(1, k * 2.2));
      c.save(); c.translate(b.x, b.y); c.scale(s, s); c.globalAlpha = 1 - Math.max(0, (k - 0.6) / 0.4);
      c.fillStyle = '#ffd93d'; this._star(c, 0, 0, 110, 62, 11); c.fill();
      c.lineWidth = 6; c.strokeStyle = INK; c.stroke();
      c.fillStyle = '#ff6b3d'; this._star(c, 0, 0, 70, 40, 9); c.fill();
      c.fillStyle = '#fff'; c.font = `900 52px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.lineWidth = 8; c.strokeStyle = INK; c.strokeText('펑!', 0, 2); c.fillText('펑!', 0, 2);
      c.restore();
    }
    c.textAlign = 'center'; c.textBaseline = 'middle';
    for (const t of this.texts) {
      c.globalAlpha = 1 - Math.max(0, (t.life / t.max - 0.6) / 0.4);
      c.font = `900 ${t.size}px ${FONT}`; c.lineWidth = 8; c.strokeStyle = INK; c.lineJoin = 'round';
      c.strokeText(t.text, t.x, t.y); c.fillStyle = t.color; c.fillText(t.text, t.x, t.y);
    }
    c.globalAlpha = 1;
  }

  _drawAmbient(c, now) {
    const type = this.stage?.ambient; if (!type || type === 'none') return;
    for (const p of this.ambient) {
      if (type === 'bubbles') { c.strokeStyle = 'rgba(255,255,255,0.6)'; c.lineWidth = 2; c.beginPath(); c.arc(p.x, p.y, p.s, 0, TAU); c.stroke(); }
      else if (type === 'snow') { c.fillStyle = 'rgba(255,255,255,0.9)'; c.beginPath(); c.arc(p.x, p.y, p.s * 0.6, 0, TAU); c.fill(); }
      else if (type === 'twinkle' || type === 'sparkle') {
        const a = 0.5 + 0.5 * Math.sin(p.ph * 1.6); c.globalAlpha = a * (type === 'sparkle' ? 0.8 : 1);
        c.fillStyle = type === 'sparkle' ? '#fffbe0' : '#fff'; this._star(c, p.x, p.y, p.s * 0.9, p.s * 0.25, 4); c.fill(); c.globalAlpha = 1;
      } else if (type === 'leaves' || type === 'petals') {
        c.save(); c.translate(p.x, p.y); c.rotate(p.ph); c.fillStyle = type === 'leaves' ? 'rgba(90,170,80,0.8)' : 'rgba(255,170,190,0.85)';
        c.beginPath(); c.ellipse(0, 0, p.s, p.s * 0.5, 0, 0, TAU); c.fill(); c.restore();
      } else if (type === 'confetti') {
        c.save(); c.translate(p.x, p.y); c.rotate(p.ph); c.fillStyle = p.c; c.globalAlpha = 0.85; c.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); c.restore();
      }
    }
  }

  // 인식된 손 표시: 아이들이 '내 손'이 어디인지 보이게 (잡기는 손으로만)
  _drawHands(c, now) {
    const pulse = 0.5 + 0.5 * Math.sin(now / 160);
    // 인식이 느린 폰에서도 손 표시가 툭툭 튀지 않게 화면에서는 부드럽게 따라가게 (판정은 실제 위치로)
    const hs = this.input.hands, vz = this._handViz || (this._handViz = []);
    const k = 1 - Math.exp(-Math.min(0.1, (now - (this._handT || now)) / 1000) * 22); this._handT = now;
    if (vz.length !== hs.length) { vz.length = 0; for (const h of hs) vz.push({ x: h.x, y: h.y, r: h.r }); }
    else hs.forEach((h, i) => { const v = vz[i]; v.x += (h.x - v.x) * k; v.y += (h.y - v.y) * k; v.r = h.r; });
    for (const h of vz) {
      const g = this.fx.grip(h.x, h.y); // 잡은 손은 동그라미가 확 커졌다 돌아옴
      c.fillStyle = `rgba(255,${Math.round(255 - 38 * g)},${Math.round(255 - 194 * g)},${0.16 + g * 0.4})`; c.beginPath(); c.arc(h.x, h.y, h.r * (1 + g * 0.35), 0, TAU); c.fill();
      c.lineWidth = 4 + pulse * 2 + g * 8; c.strokeStyle = 'rgba(255,217,61,0.9)'; c.stroke();
      c.save(); c.translate(h.x, h.y); c.rotate(now / 600);
      c.fillStyle = '#ffd93d'; this._star(c, 0, 0, 14, 6); c.fill();
      c.restore();
    }
  }

  _drawTouch(c, now) {
    for (const p of this.input.active) {
      if (!p.up && now - p.t > 1500) continue;
      const g = this.fx.grip(p.x, p.y), R = this.input.R * (1 + g * 0.35);
      c.fillStyle = 'rgba(255,255,255,0.25)'; c.beginPath(); c.arc(p.x, p.y, R, 0, TAU); c.fill();
      c.lineWidth = 5; c.strokeStyle = 'rgba(255,255,255,0.9)'; c.stroke();
      c.fillStyle = '#ffd93d'; this._star(c, p.x, p.y, 18, 8); c.fill();
    }
  }

  _panel(c, x, y, w, h, r = 22, fill = '#fff') {
    c.fillStyle = 'rgba(18,38,79,0.28)'; c.beginPath(); c.roundRect(x, y + 5, w, h, r); c.fill();
    c.fillStyle = fill; c.beginPath(); c.roundRect(x, y, w, h, r); c.fill();
  }

  _text(c, s, x, y, size, color = INK, align = 'center', weight = 900, outline = null) {
    c.font = `${weight} ${size}px ${FONT}`; c.textAlign = align; c.textBaseline = 'middle';
    if (outline) { c.lineJoin = 'round'; c.lineWidth = Math.max(4, size / 7); c.strokeStyle = outline; c.strokeText(s, x, y); }
    c.fillStyle = color; c.fillText(s, x, y);
  }

  // TV로 멀리서 보기 좋게 큼직하게. 화면 폭에 따라 배치가 바뀜
  //  넓은 화면: 한 줄(점수 · 스테이지 · 생명) / 조금 좁은 가로: 한 줄을 줄여서 / 세로: 두 줄(점수·생명 / 스테이지)
  hudLayout() {
    const W = this.W, H = this.H, ONE = 1300;
    if (W >= ONE) return { s: 1, two: false };
    if (W >= H) return { s: W / ONE, two: false };
    return { s: Math.min(1, W / 760), two: true };
  }
  get hudShown() { return ['play', 'paused', 'countdown', 'over'].includes(this.state); }
  hudBottom() { const { s, two } = this.hudLayout(); return this.hudShown ? (two ? 14 + 132 + 14 + 112 : 14 + 132) * s : 0; }
  // 잡은 친구가 들어갈 자리: 점수 숫자 / 방금 찬 하트 칸
  hudSpot(what) {
    const { s } = this.hudLayout();
    if (what === 'score') return { x: (16 + 120) * s, y: (14 + 76) * s };
    const hw = 68 * RULES.LIVES + 28;
    return { x: this.W - (hw + 16 - 48 - (Math.max(1, this.lives) - 1) * 68) * s, y: (14 + 44) * s };
  }
  font(size, weight = 900) { return `${weight} ${size}px ${FONT}`; }
  _drawHud(c, now) {
    const { s, two } = this.hudLayout(), VW = this.W / s;
    const hw = 68 * RULES.LIVES + 28;
    c.save(); c.scale(s, s);
    this._hudScore(c, 16, 14);
    this._hudLives(c, VW - hw - 16, 14, hw, now);
    this._hudStage(c, VW / 2, two ? 14 + 132 + 14 : 14);
    c.restore();
  }
  _hudScore(c, x, y) {
    // 친구가 쏙 들어오면 통 커지면서 숫자가 올라감
    const p = this.fx.scorePop, s = 1 + 0.12 * p * p;
    c.save(); c.translate(x, y); c.scale(s, s); c.translate(-x, -y);
    this._panel(c, x, y, 330, 116, 26);
    if (p > 0) { c.globalAlpha = p; c.lineWidth = 7; c.strokeStyle = '#ffc93c'; c.beginPath(); c.roundRect(x, y, 330, 116, 26); c.stroke(); c.globalAlpha = 1; }
    this._text(c, '점수', x + 26, y + 36, 28, '#4f6489', 'left', 800);
    this._text(c, formatNum(Math.max(0, this.score - this.fx.waitingPoints)), x + 26, y + 84, 58, p > 0.25 ? '#f07a00' : INK, 'left');
    if (this.combo >= 2 && this.state === 'play') this._text(c, `콤보 x${this.combo}`, x + 314, y + 36, 28, '#ff6b6b', 'right', 900);
    c.restore();
  }
  _hudLives(c, x0, y0, hw, now) {
    const step = 68;
    this._panel(c, x0, y0, hw, 132, 26);
    for (let i = 0; i < RULES.LIVES; i++) {
      const x = x0 + 48 + i * step, y = y0 + 44, on = i < this.lives - this.fx.waitingHearts;
      const s = (on && i === this.lives - 1 && this.lives <= 2 ? 1 + 0.08 * Math.sin(now / 120) : 1) + (i === this.lives - 1 ? this.fx.heartPop * 0.45 : 0);
      this._heart(c, x, y, 31 * s, on ? '#ff4d6d' : 'rgba(120,110,140,0.35)');
    }
    // 놓침 칸: 다 차면 생명 −1
    const per = this.diff.missPerHeart, px = x0 + 26, py = y0 + 98;
    this._text(c, '놓침', px, py, 22, '#4f6489', 'left', 800);
    const gx = px + 70, gw = hw - 70 - 46, gap = gw / per;
    const danger = this.missCount === per - 1;
    const pulse = danger ? 1 + 0.15 * Math.sin(now / 110) : 1;
    for (let i = 0; i < per; i++) {
      const on = i < this.missCount;
      const rr = (per > 6 ? 9 : 11) * (on && i === this.missCount - 1 && this.missFlash > 0 ? 1 + this.missFlash * 0.6 : 1) * (danger && !on ? pulse : 1);
      c.beginPath(); c.arc(gx + gap * (i + 0.5), py, rr, 0, TAU);
      c.fillStyle = on ? '#ff6b6b' : (danger ? '#ffd6dc' : '#e0ebfa'); c.fill();
      c.lineWidth = 2.5; c.strokeStyle = on ? '#c8261a' : '#bcd0ea'; c.stroke();
    }
  }
  _hudStage(c, cx, y0) {
    const pw = 490;
    this._panel(c, cx - pw / 2, y0, pw, 112, 26);
    this._text(c, `스테이지 ${this.stageNum}${this.difficulty === 'baby' ? ' · 아기' : ''}`, cx, y0 + 38, 36);
    const remainSec = Math.max(0, Math.ceil(RULES.STAGE_SEC - this.stageT));
    this._text(c, `남은 ${remainSec}초 · Lv.${this.level}`, cx, y0 + 78, 27, remainSec <= 10 && this.rest <= 0 ? '#e8505a' : '#4f6489', 'center', 800);
    const k = clamp(this.stageT / RULES.STAGE_SEC, 0, 1);
    c.fillStyle = '#e0ebfa'; c.beginPath(); c.roundRect(cx - pw / 2 + 22, y0 + 96, pw - 44, 8, 4); c.fill();
    c.fillStyle = k > 0.8 ? '#ff6b6b' : '#3ecfb2'; c.beginPath(); c.roundRect(cx - pw / 2 + 22, y0 + 96, (pw - 44) * k, 8, 4); c.fill();
  }

  // 카메라 바로 앞에 붙은 사람에게 말풍선
  _drawTooClose(c, now) {
    const cl = this.input.close, W = this.W, H = this.H;
    const bw = 380, bh = 86;
    const x = clamp(cl.x - bw / 2, 20, W - bw - 20);
    const y = clamp(cl.y - 230, 150, H - bh - 140) + Math.sin(now / 220) * 6;
    c.save();
    c.fillStyle = 'rgba(30,20,60,0.35)'; c.beginPath(); c.roundRect(x, y + 6, bw, bh, 40); c.fill();
    c.fillStyle = '#fff7c2'; c.beginPath(); c.roundRect(x, y, bw, bh, 40); c.fill();
    const tx = clamp(cl.x, x + 60, x + bw - 60);
    c.beginPath(); c.moveTo(tx - 22, y + bh - 2); c.lineTo(tx, y + bh + 30); c.lineTo(tx + 22, y + bh - 2); c.closePath(); c.fill();
    this._text(c, '한 걸음 뒤로!', x + bw / 2, y + bh / 2 + 2, 40, '#e8505a');
    c.restore();
  }

  _heart(c, x, y, s, color) {
    c.save(); c.translate(x, y); c.scale(s / 24, s / 24);
    c.beginPath(); c.moveTo(0, 20); c.bezierCurveTo(-30, 0, -22, -24, 0, -10); c.bezierCurveTo(22, -24, 30, 0, 0, 20); c.closePath();
    c.fillStyle = color; c.fill(); c.lineWidth = 3.5; c.strokeStyle = INK; c.stroke();
    c.fillStyle = 'rgba(255,255,255,0.6)'; c.beginPath(); c.ellipse(-9, -8, 4, 6, -0.6, 0, TAU); c.fill();
    c.restore();
  }

  _drawLobby(c, now) {
    const W = this.W, H = this.H, st = this.stage, inp = this.input, us = this.uiScale;
    c.save(); c.translate(W / 2, 0); c.scale(us, us);
    this._panel(c, -320, 22, 640, 96, 48);
    this._text(c, `스테이지 1 · ${st.fullName || st.name}`, 0, 70, 44);
    c.restore();
    const B = this.lobbyBubble();
    const bob = Math.sin(now / 400) * 8;
    c.save(); c.translate(B.x, B.y + bob);
    c.fillStyle = 'rgba(255,255,255,0.35)'; c.beginPath(); c.arc(0, 0, B.r + 14, 0, TAU); c.fill();
    const g = c.createRadialGradient(-30, -30, 10, 0, 0, B.r);
    g.addColorStop(0, '#fff7c2'); g.addColorStop(1, '#ffc93c');
    c.fillStyle = g; c.beginPath(); c.arc(0, 0, B.r, 0, TAU); c.fill();
    if (this.startProg > 0) {
      c.lineWidth = 16; c.strokeStyle = '#ff6b6b'; c.lineCap = 'round';
      c.beginPath(); c.arc(0, 0, B.r + 2, -Math.PI / 2, -Math.PI / 2 + TAU * this.startProg); c.stroke();
    }
    this._text(c, inp?.kind === 'camera' ? '손으로' : '눌러서', 0, -18, 30);
    this._text(c, '시작!', 0, 22, 44, '#ff4d6d');
    c.restore();
    let msg;
    if (inp?.kind === 'camera') {
      if (!inp.present) msg = '카메라에 몸이 다 보이게 2~3걸음 뒤로 서 주세요';
      else if (inp.close?.on && !inp.hands.length) msg = '카메라에 너무 가까워요! 팔이 보이게 뒤로 가 주세요';
      else if (inp.poseOk && !inp.hands.length) msg = `${inp.people}명 인식! 손이 보이게 팔을 들어 주세요`;
      else msg = inp.poseOk ? `${inp.people}명 인식! 손을 들어 노란 풍선을 터치하면 시작` : '준비 완료! 노란 풍선을 손으로 터치하면 시작해요';
    }
    else msg = '풍선을 눌러서 시작! (폰 모드)';
    const tw = Math.min(W / us - 60, msg.length * 34 + 90);
    c.save(); c.translate(W / 2, H - (H > W ? 150 : 62)); c.scale(us, us); // 세로 화면은 아래 버튼과 안 겹치게 조금 위로
    this._panel(c, -tw / 2, -116, tw, 84, 42);
    this._text(c, msg, 0, -74, 34);
    c.restore();
  }

  _drawCountdown(c) {
    const n = Math.ceil(this.countT), f = this.countT - Math.floor(this.countT);
    const s = 1 + (1 - f) * 0.15 + easeOutBack(Math.min(1, (1 - f) * 3)) * 0.2;
    const us = this.uiScale;
    c.save(); c.translate(this.W / 2, this.H / 2); c.scale(us, us);
    c.save(); c.scale(s, s);
    this._text(c, String(n), 0, 0, 220, '#ffd93d', 'center', 900, INK);
    c.restore();
    this._text(c, '준비~', 0, 150, 46, '#fff', 'center', 900, INK);
    c.restore();
  }

  _drawBanner(c) {
    const b = this.banner, k = b.t / b.max;
    const s = easeOutBack(Math.min(1, k * 4)), a = 1 - Math.max(0, (k - 0.7) / 0.3);
    const us = this.uiScale;
    c.save(); c.globalAlpha = a; c.translate(this.W / 2, this.H * 0.4); c.scale(s * us, s * us);
    this._text(c, b.text, 0, 0, 88, '#ffd93d', 'center', 900, INK);
    if (b.sub) this._text(c, b.sub, 0, 82, 44, '#ffffff', 'center', 900, INK);
    c.restore();
  }

  _drawAbsent(c) {
    c.fillStyle = 'rgba(20,10,50,0.45)'; c.fillRect(0, 0, this.W, this.H);
    const us = this.uiScale;
    c.save(); c.translate(this.W / 2, this.H / 2); c.scale(us, us);
    this._panel(c, -340, -80, 680, 160, 40);
    this._text(c, '사람이 안 보여요!', 0, -28, 48, '#ff4d6d');
    this._text(c, '화면 안으로 들어오면 이어서 해요', 0, 32, 32);
    c.restore();
  }
}
