// 시작 배경 고르기 — 누른 다음 뜨는 팝업에서 그림 타일을 눌러 어느 배경부터 할지 정함
//   배경만 다르고 놀이는 같은 게임에만 씀. 갈수록 어려워지는 단계 게임에는 넣지 않음 (형 결정 2026-12-23)
//   와르르·퐁퐁이 같은 파일을 씀(css/stage-pick.css 도) → 고칠 땐 두 저장소에 똑같이
//   items: [{ name, img: '그림 주소' } 또는 { name, draw(c, w, h) }]
//   opts: title · cols('many' = 많아서 밀어 보기) · onPick(i)
const TW = 180, TH = 120; // 그림 타일 크기 (3:2)

export function stagePicker(box, items, { title, cols = '', onPick }) {
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const grid = make('div', `stage-grid ${cols}`), note = make('p', 'stage-note');
  grid.setAttribute('role', 'radiogroup'); grid.setAttribute('aria-label', title);
  const tiles = items.map((it, i) => {
    const b = make('button', `stage-tile${it.fit ? ' fit' : ''}`); b.type = 'button'; b.setAttribute('role', 'radio');
    let pic;
    if (it.draw) { pic = make('canvas'); pic.width = TW; pic.height = TH; pic.setAttribute('aria-hidden', 'true'); }
    else { pic = make('img'); pic.alt = ''; pic.decoding = 'async'; if (cols === 'many') pic.loading = 'lazy'; pic.src = it.img; }
    b.append(pic, make('span', 'stage-name', it.name));
    b.addEventListener('click', () => onPick(i));
    grid.append(b);
    return { b, pic, it };
  });
  box.classList.add('stage-pick');
  box.replaceChildren(make('h3', 'stage-title', title), grid, note);

  return {
    // i = 고른 칸, text = 아래 안내 글
    render(i, text = '') {
      tiles.forEach(({ b }, k) => b.setAttribute('aria-checked', String(k === i)));
      note.textContent = text;
    },
    // draw 로 그리는 칸 그리기
    paint() {
      for (const { pic, it } of tiles) if (it.draw) { const c = pic.getContext('2d'); c.clearRect(0, 0, TW, TH); c.save(); it.draw(c, TW, TH); c.restore(); }
    },
    // 고른 칸이 가려져 있으면 보이는 곳으로
    reveal() {
      const b = grid.querySelector('[aria-checked="true"]');
      if (b && grid.scrollHeight > grid.clientHeight) grid.scrollTop = b.offsetTop - grid.offsetTop - (grid.clientHeight - b.offsetHeight) / 2;
    },
  };
}
