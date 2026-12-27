// 따라 하기 (처음 한 번): 친구 잡기 → 폭탄 피하기 → 셋 이어 잡기.  틀은 js/coach.js
import { Coach, at, pop, disc, star } from './coach.js';
import { choice } from './util.js';

export const KEY = 'wc.learned';

export function startLearn(G, opts) {
  const cam = G.input.kind === 'camera';
  // 친구나 폭탄 하나. stop = 멈춰서 기다릴 높이 (없으면 그냥 지나감)
  const drop = (kind, x, stop, y = -70) => {
    const it = { kind, sprite: kind === 'char' ? choice(G.stage.items).id : kind, x: G.W * x, x0: G.W * x, y, stop: stop && G.H * stop, r: 66, rot: 0, vr: 0, age: Math.random() * 6, state: 'fall', st: 0 };
    G.items.push(it); return it;
  };
  const move = (dt) => {
    const now = performance.now();
    for (let i = G.items.length - 1; i >= 0; i--) {
      const it = G.items[i]; it.age += dt;
      if (it.state !== 'fall') { it.st += dt; if (it.st > 0.28) G.items.splice(i, 1); continue; }
      it.y = Math.min(it.stop || 1e9, it.y + G.H * (it.kind === 'bomb' ? 0.24 : 0.4) * dt);
      it.x = it.x0 + Math.sin(it.age * 2) * 10; it.rot = Math.sin(it.age * 2.4) * 0.16;
      if (it.y > G.H + 90) { it.state = 'gone'; G.items.splice(i, 1); continue; }
      if (it.y > it.r && G.input.hitTest(it.x, it.y, it.r, 2)) { G.lives = 5; G._hit(it, now); }
    }
  };
  const tick = (dt) => move(dt), y = G.H > G.W ? 0.42 : 0.4;
  let one, bomb, three = [];
  const near = () => { const it = three.find((q) => q.state === 'fall') || one; return { x: it.x / G.W, y: it.y / G.H }; };
  return G.coach = new Coach({
    ...opts, key: KEY, input: G.input.kind, here: () => G.input.present !== false,
    steps: [
      { id: cam ? 'catch' : 'catch-touch', say: cam ? '손으로 친구를 잡아요!' : '친구를 톡 눌러요!', side: 'R', enter() { one = drop('char', cam ? 0.27 : 0.4, y); }, tick, finger: () => (cam ? null : near()),
        kid: cam && ((q) => ({ L: at(q, 0.2, [-58, 70], 0.7, [-80, -62], 1.2, [-80, -62], 1.7, [-58, 70]), look: -0.8, face: q > 0.7 && q < 1.4 ? 'open' : 'smile' })),
        prop: (c, q) => { const k = 1 - pop(q, 0.72, 0.2); if (k > 0) star(c, 58, 60, 26 * k); }, done: () => one.state !== 'fall', help() { G._hit(one, performance.now()); } },
      { id: 'bomb', say: '폭탄은 만지면 안 돼요!', side: 'R', loop: 2.4, enter() { bomb = drop('bomb', cam ? 0.2 : 0.5); }, leave() { bomb.stop = 0; },
        tick(dt) { move(dt); if (bomb.state === 'boom' && !G.items.includes(bomb)) bomb = drop('bomb', cam ? 0.2 : 0.5, 0, -G.H * 0.3); },
        kid: (q) => ({ L: [-30, 60], R: [30, 60], lean: at(q, 0.3, 0, 0.9, 0.24, 1.7, 0.24, 2.2, 0), look: -1, face: 'oh' }),
        prop: (c, q) => { const by = -30 + q * 130; disc(c, 52, by, 27, '#3a3f63', 5); disc(c, 44, by - 9, 6, '#fff', 0); star(c, 70, by - 34, 13, '#ff8a2a', q * 6, 4); }, done: () => bomb.state === 'gone' },
      { id: 'three', say: '셋을 이어서 잡아요!', side: 'R', enter() { three = (cam ? [0.22, 0.36, 0.64] : [0.24, 0.5, 0.76]).map((x, i) => drop('char', x, y + (i % 2 ? 0.1 : 0), -70 - i * G.H * 0.1)); }, tick, finger: () => (cam ? null : near()),
        kid: cam && ((q) => ({ L: at(q, 0.1, [-58, 70], 0.5, [-80, -62], 0.9, [-58, 70]), R: at(q, 0.8, [58, 70], 1.2, [80, -62], 1.6, [58, 70]), look: q < 0.8 ? -0.8 : 0.8, face: 'open' })),
        done: () => three.every((q) => q.state !== 'fall'), help() { for (const q of three) if (q.state === 'fall') G._hit(q, performance.now()); } },
    ],
  });
}
