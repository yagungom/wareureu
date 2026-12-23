// 시작 배경 고르기 — 고른 배경이 화면 가득 펼쳐지고, 아래 그림 카드 줄에서 골라요
//   배경만 다르고 놀이는 같은 게임에만 씀. 갈수록 어려워지는 단계 게임에는 넣지 않음 (형 결정 2026-12-23)
//   와르르·퐁퐁이 같은 파일을 씀(css/bg-pick.css 도) → 고칠 땐 두 저장소에 똑같이
//   items: [{ name, img: '큰 그림', thumb: '작은 그림', pics: () => [그림 주소 또는 canvas] }] · 랜덤은 { name, random: true }
//   opts: title · note · onPick(i) · onBack() · onGo()
export function bgPicker(box, items, { title, note, onPick, onBack, onGo }) {
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const button = (cls, text, fn, label) => { const b = make('button', cls, text); b.type = 'button'; if (label) b.setAttribute('aria-label', label); b.addEventListener('click', fn); return b; };
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const places = items.filter((it) => !it.random);
  let now = -1, timer = 0, token = 0;

  const view = make('div', 'bgp-view'); view.setAttribute('aria-hidden', 'true');
  const name = make('p', 'bgp-name'), friends = make('div', 'bgp-friends'), strip = make('div', 'bgp-strip');
  name.setAttribute('aria-live', 'polite'); friends.setAttribute('aria-hidden', 'true');
  strip.setAttribute('role', 'radiogroup'); strip.setAttribute('aria-label', title);
  const cards = items.map((it, i) => {
    const b = button(`bgp-card${it.random ? ' random' : ''}`, '', () => onPick(i)); b.setAttribute('role', 'radio');
    let pic;
    if (it.random) { pic = make('span', 'bgp-q'); pic.append(make('b', '', '?')); }
    else { pic = make('img'); pic.alt = ''; pic.width = 360; pic.height = 240; pic.decoding = 'async'; pic.loading = 'lazy'; pic.src = it.thumb; }
    b.append(pic, make('span', '', it.name));
    strip.append(b);
    return b;
  });
  const step = (d) => onPick((now + d + items.length) % items.length);
  strip.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (!d) return;
    e.preventDefault(); step(d); cards[now].focus({ preventScroll: true });
  });
  const head = make('div', 'bgp-head'); head.append(make('h2', '', title), name);
  const row = make('div', 'bgp-row'); row.append(button('btn btn-round bgp-arrow', '◀', () => step(-1), '앞 배경'), strip, button('btn btn-round bgp-arrow', '▶', () => step(1), '다음 배경'));
  const foot = make('div', 'bgp-foot'); foot.append(button('btn', '뒤로', () => onBack()), button('btn btn-primary btn-big', '여기서 시작!', () => onGo()));
  box.classList.add('bgp');
  box.replaceChildren(view, head, friends, row, make('p', 'bgp-note', note), foot);

  // 큰 그림이 다 오면 앞 그림 위로 스르륵 겹쳐 보임
  async function paint(it) {
    const my = ++token, img = make('img'); img.alt = ''; img.src = it.img;
    try { await img.decode(); } catch { return; }
    if (my !== token) return;
    view.append(img);
    setTimeout(() => { while (view.firstChild !== img && img.parentNode) view.firstChild.remove(); }, 500);
  }
  function stop() { clearInterval(timer); token++; }

  return {
    // i = 고른 칸. open = 화면을 막 열었을 때
    render(i, open = false) {
      if (i === now && !open) return;
      now = i; stop();
      const it = items[i];
      cards.forEach((b, k) => { b.setAttribute('aria-checked', String(k === i)); b.tabIndex = k === i ? 0 : -1; });
      name.replaceChildren(make('span', '', it.random ? '어디가 나올까요?' : it.name));
      friends.replaceChildren(...(it.pics?.() || []).map((p) => { if (typeof p !== 'string') return p; const im = make('img'); im.alt = ''; im.src = p; return im; }));
      if (it.random) { // 여러 배경이 차례로 지나감
        let k = Math.floor(Math.random() * places.length); paint(places[k]);
        if (!calm.matches) timer = setInterval(() => { if (!box.offsetParent) return stop(); k = (k + 7) % places.length; paint(places[k]); }, 1500);
      } else paint(it);
      const c = cards[i];
      strip.scrollTo({ left: c.offsetLeft - (strip.clientWidth - c.offsetWidth) / 2, behavior: open || calm.matches ? 'auto' : 'smooth' });
    },
    stop,
  };
}
