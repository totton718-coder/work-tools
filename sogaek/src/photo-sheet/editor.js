// 사진대지 편집기
// 좌: A4 미리보기(쪽당 2열×3행), 우: 사진 보관함(썸네일 격자)
// - 보관함 → 칸: 드래그&드롭 또는 [사진 클릭 → 칸 클릭]
// - 칸 → 칸: 드래그하면 서로 자리 바꿈(설명도 함께 이동)
// - 칸 → 보관함: 드래그하면 칸 비우기
// - 작업 내용은 브라우저 저장소(IndexedDB)에 자동 저장 → 새로고침해도 유지
import { geometry, PAGE, SLOTS_PER_PAGE, PHOTO_ASPECT, pctX, pctY, TEXT, fitCaption, CAPTION_LINE_H, CAPTION_PAD_MM } from './layout.js';
import { CANVAS_FONT } from '../shared/fonts.js';
import { makeThumb, drawFitted, resolveFit } from './images.js';
import { buildPhotoSheetPdf, contentPageCount } from './pdf.js';
import { idbGet, idbSet, idbDel, idbAll, idbClear, debounce, uid, downloadBlob } from '../shared/util.js';
import { fileName } from '../shared/naming.js';

const KV_KEY = 'photoSheet:current';
const MT_PHOTO = 'application/x-sogaek-photo';
const MT_SLOT = 'application/x-sogaek-slot';
const IMAGE_EXT = /\.(jpe?g|png|gif|webp|bmp|heic|heif|avif)$/i;
const CANVAS_W = 640;
const CANVAS_H = Math.round(CANVAS_W / PHOTO_ASPECT);

export function defaultDate(d = new Date()) {
  return `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.`;
}

/** pt 글자 크기 → 페이지 너비 기준 cqw (미리보기를 PDF 와 같은 비율로) */
const cq = (ptSize) => `${((ptSize * 25.4) / 72 / PAGE.w) * 100}cqw`;

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

// fit: null 이면 위쪽 '사진 맞춤' 설정을 따름, 'cover'/'contain' 이면 그 칸만 따로 지정
const emptySlot = () => ({ photoId: null, caption: '', rotation: 0, fit: null });

// 설명 칸 미리보기: PDF 와 같은 규칙(layout.fitCaption)으로 글자 크기·줄 수를 맞춤
let measureCtx = null;
function measurePt(text, sizePt) {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  measureCtx.font = `100px ${CANVAS_FONT}, "Malgun Gothic", sans-serif`;
  return (measureCtx.measureText(text).width * sizePt) / 100;
}
const mmToCq = (mm) => `${(mm / PAGE.w) * 100}cqw`;
function styleCaption(ta) {
  const text = ta.value.trim();
  const { size, lines, truncated } = text ? fitCaption(measurePt, text) : { size: TEXT.captionSize, lines: [''], truncated: false };
  const lineMm = ((size * 25.4) / 72) * CAPTION_LINE_H;
  const capH = geometry.cells[0].caption.h;
  ta.style.fontSize = cq(size);
  ta.style.lineHeight = String(CAPTION_LINE_H);
  ta.style.paddingTop = mmToCq(Math.max(0, (capH - lineMm * lines.length) / 2));
  ta.style.paddingLeft = ta.style.paddingRight = mmToCq(CAPTION_PAD_MM);
  ta.classList.toggle('too-long', truncated);
  ta.title = truncated ? '설명이 길어서 PDF에서는 끝부분이 …로 잘립니다. 조금 줄여 주세요.' : '';
}

export async function mountPhotoSheet(root, { toast = (m) => alert(m) } = {}) {
  const state = {
    title: '사진 대지',
    caseName: '',
    date: defaultDate(),
    fit: 'auto',
    filter: 'all', // 보관함 보기: all 전체 | left 남은 사진 | used 배치한 사진
    slots: Array.from({ length: SLOTS_PER_PAGE }, emptySlot),
    order: [], // 보관함 순서 (사진 id)
    photos: new Map(), // id → { id, name, blob, thumb }
    selected: null, // 클릭 배치용으로 고른 사진 id
    busy: false,
  };

  // ───────────── 화면 뼈대 ─────────────
  const fileInput = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
  const titleIn = h('input', { type: 'text', class: 'ps-in-title', value: state.title });
  const caseIn = h('input', { type: 'text', class: 'ps-in-case', placeholder: '비워 두면 표시 안 됨' });
  const dateIn = h('input', { type: 'text', class: 'ps-in-date', value: state.date });
  const fitAuto = h('input', { type: 'radio', name: 'ps-fit', value: 'auto', checked: true });
  const thumbsEl = h('nav', { class: 'ps-thumbs', 'aria-label': '쪽 바로가기' });
  const filterEl = h('div', { class: 'ps-filter', role: 'tablist' });
  const fitCover = h('input', { type: 'radio', name: 'ps-fit', value: 'cover' });
  const fitContain = h('input', { type: 'radio', name: 'ps-fit', value: 'contain' });
  const fitRadios = { auto: fitAuto, cover: fitCover, contain: fitContain };
  const pagesEl = h('div', { class: 'ps-pages' });
  const gridEl = h('div', { class: 'ps-lib-grid' });
  const countEl = h('span', { class: 'ps-lib-count' });
  const selHint = h('div', { class: 'ps-sel-hint', hidden: true });
  const statusEl = h('div', { class: 'ps-status', role: 'status' });
  const btn = (text, act, cls) => h('button', { type: 'button', class: cls, dataset: { act } }, text);

  const libEl = h(
    'aside',
    { class: 'ps-lib' },
    h('div', { class: 'ps-lib-head' }, h('b', {}, '사진 보관함'), countEl, btn('사진 추가', 'add')),
    filterEl,
    selHint,
    gridEl,
    h('div', { class: 'ps-lib-drop' }, '사진 파일을 여기에 끌어다 놓거나, 칸의 사진을 이쪽으로 끌어 빼세요'),
    fileInput,
  );

  root.replaceChildren(
    h(
      'div',
      { class: 'ps' },
      h(
        'div',
        { class: 'ps-toolbar' },
        h('label', { class: 'ps-field' }, h('span', {}, '날짜'), dateIn),
        h(
          'div',
          { class: 'ps-fit', role: 'radiogroup', 'aria-label': '사진 맞춤' },
          h('span', {}, '사진 맞춤'),
          h('div', { class: 'ps-seg' },
            h('label', { title: '가로 사진은 칸에 꽉 채우고, 세로·정사각형·파노라마 사진은 잘리지 않게 전체를 보여줍니다(추천)' }, fitAuto, h('span', {}, '자동')),
            h('label', { title: '모든 사진을 칸에 꽉 채웁니다(가장자리가 잘림)' }, fitCover, h('span', {}, '꽉 채우기')),
            h('label', { title: '모든 사진 전체가 보이게 합니다(여백이 생김)' }, fitContain, h('span', {}, '전체 보이기')),
          ),
        ),
        h('label', { class: 'ps-field meta' }, h('span', {}, '양식 제목'), titleIn),
        h('label', { class: 'ps-field meta' }, h('span', {}, '건명'), caseIn),
        h(
          'div',
          { class: 'ps-buttons' },
          btn('새로 시작', 'reset', 'secondary plain'),
          btn('빈 칸에 순서대로 채우기', 'autofill', 'secondary'),
          btn('미리보기', 'preview', 'secondary'),
          btn('PDF 저장', 'save'),
        ),
      ),
      h('div', { class: 'ps-main' }, h('div', { class: 'ps-left' }, thumbsEl, pagesEl), libEl),
      statusEl,
    ),
  );

  // 보관함이 위에 고정된 도구 막대에 가려지지 않도록 막대 높이를 CSS 변수로 전달
  const toolbarEl = root.querySelector('.ps-toolbar');
  const psEl = root.querySelector('.ps');
  new ResizeObserver(() => psEl.style.setProperty('--ps-toolbar-h', `${toolbarEl.offsetHeight}px`)).observe(toolbarEl);

  const setStatus = (msg) => {
    statusEl.textContent = msg || '';
    statusEl.classList.toggle('show', !!msg);
  };

  // ───────────── 상태 도우미 ─────────────
  const pageCount = () => state.slots.length / SLOTS_PER_PAGE;

  /** 내용이 있는 마지막 쪽 뒤에 빈 쪽을 하나만 유지 (페이지 자동 추가/정리) */
  function normalizeSlots() {
    const want = (contentPageCount(state.slots) + 1) * SLOTS_PER_PAGE;
    if (state.slots.length > want) state.slots.length = want;
    while (state.slots.length < want) state.slots.push(emptySlot());
  }

  function usage() {
    const m = new Map();
    state.slots.forEach((s, i) => {
      if (!s.photoId) return;
      const pos = String(i + 1); // 칸 번호(1쪽 1~6, 2쪽 7~12 …)
      if (!m.has(s.photoId)) m.set(s.photoId, []);
      m.get(s.photoId).push(pos);
    });
    return m;
  }

  const save = debounce(async () => {
    try {
      await idbSet(
        KV_KEY,
        { v: 2, title: state.title, caseName: state.caseName, date: state.date, fit: state.fit, filter: state.filter, slots: state.slots, order: state.order },
        'kv',
      );
    } catch {
      toast('브라우저 저장 공간에 작업 내용을 저장하지 못했습니다. PDF를 먼저 저장해 두세요.', 'warn');
    }
  }, 300);

  function changed({ pages = true, library = true } = {}) {
    normalizeSlots();
    if (pages) renderPages();
    if (library) renderLibrary();
    save();
  }

  function place(idx, photoId) {
    if (!state.photos.has(photoId)) return;
    while (idx >= state.slots.length) state.slots.push(emptySlot());
    state.slots[idx] = { ...state.slots[idx], photoId, rotation: 0, fit: null };
  }

  function swap(a, b) {
    if (a === b) return;
    while (Math.max(a, b) >= state.slots.length) state.slots.push(emptySlot());
    [state.slots[a], state.slots[b]] = [state.slots[b], state.slots[a]];
  }

  function nextUnused(afterId) {
    const used = usage();
    const start = afterId ? state.order.indexOf(afterId) + 1 : 0;
    for (let i = 0; i < state.order.length; i++) {
      const id = state.order[(start + i) % state.order.length];
      if (!used.has(id) && id !== afterId) return id;
    }
    return null;
  }

  function select(id) {
    state.selected = id && state.selected !== id ? id : null;
    root.querySelector('.ps').classList.toggle('placing', !!state.selected);
    selHint.hidden = !state.selected;
    if (state.selected) selHint.textContent = `“${state.photos.get(state.selected).name}” 선택됨 — 왼쪽 칸을 클릭하면 들어갑니다 (Esc: 취소)`;
    for (const t of gridEl.children) t.classList.toggle('selected', t.dataset.id === state.selected);
  }

  // ───────────── 사진 추가/삭제 ─────────────
  async function addFiles(files, targetIdx = null) {
    const all = [...files];
    const imgs = all.filter((f) => (f.type && f.type.startsWith('image/')) || IMAGE_EXT.test(f.name));
    const skipped = all.length - imgs.length;
    if (skipped) toast(`이미지가 아닌 파일 ${skipped}개는 건너뛰었습니다.`, 'warn');
    if (!imgs.length) return [];
    imgs.sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));
    const added = [];
    const errors = [];
    for (let i = 0; i < imgs.length; i++) {
      const f = imgs[i];
      setStatus(`사진 불러오는 중… ${i + 1}/${imgs.length}`);
      try {
        const thumb = await makeThumb(f);
        const id = uid();
        state.photos.set(id, { id, name: f.name, blob: f, thumb });
        state.order.push(id);
        added.push(id);
        idbSet(id, { id, name: f.name, blob: f }, 'photos').catch(() => toast('브라우저 저장 공간이 부족해 일부 사진은 새로고침 후 사라질 수 있습니다.', 'warn'));
      } catch (e) {
        errors.push(`${f.name}: ${e.message}`);
      }
    }
    setStatus('');
    if (errors.length) toast(`열지 못한 사진 ${errors.length}개\n${errors.join('\n')}`, 'error');
    if (targetIdx !== null && added.length) {
      // 놓은 칸부터 차례로 빈 칸에 채움
      place(targetIdx, added[0]);
      let k = targetIdx + 1;
      for (const id of added.slice(1)) {
        while (k < state.slots.length && state.slots[k].photoId) k++;
        place(k, id);
        k++;
      }
    }
    changed();
    return added;
  }

  async function removePhoto(id) {
    const used = usage().get(id);
    if (used && !confirm(`이 사진은 ${used.length}개 칸(${used.join(', ')})에 들어가 있습니다. 보관함과 칸에서 모두 뺄까요?`)) return;
    state.slots.forEach((s) => {
      if (s.photoId === id) {
        s.photoId = null;
        s.rotation = 0;
      }
    });
    const p = state.photos.get(id);
    if (p?.thumb) {
      URL.revokeObjectURL(p.thumb.url);
      p.thumb.bitmap.close?.();
    }
    state.photos.delete(id);
    state.order = state.order.filter((x) => x !== id);
    if (state.selected === id) select(null);
    idbDel(id, 'photos').catch(() => {});
    changed();
  }

  function autofill() {
    const used = usage();
    const pending = state.order.filter((id) => !used.has(id));
    if (!pending.length) return toast(state.order.length ? '보관함의 사진이 이미 모두 칸에 들어가 있습니다.' : '먼저 보관함에 사진을 추가해 주세요.', 'info');
    let k = 0;
    for (const id of pending) {
      while (k < state.slots.length && state.slots[k].photoId) k++;
      place(k, id);
      k++;
    }
    changed();
    setStatus(`사진 ${pending.length}장을 빈 칸에 순서대로 넣었습니다.`);
    setTimeout(() => setStatus(''), 3000);
  }

  // ───────────── 그리기 ─────────────
  function drawSlotCanvas(slot) {
    const p = state.photos.get(slot.photoId);
    const cv = h('canvas', { width: CANVAS_W, height: CANVAS_H });
    if (p?.thumb) drawFitted(cv.getContext('2d'), p.thumb.bitmap, CANVAS_W, CANVAS_H, slot.fit || state.fit, slot.rotation);
    return cv;
  }

  function renderHeader(pageEl) {
    pageEl.querySelector('.ps-p-title').textContent = state.title.replace(/\s+/g, '');
    pageEl.querySelector('.ps-p-case').textContent = state.caseName.trim() ? `건명 : ${state.caseName.trim()}` : '';
    pageEl.querySelector('.ps-p-date').textContent = state.date.trim();
  }

  function renderPages() {
    const contentPages = contentPageCount(state.slots);
    const n = pageCount();
    const frag = document.createDocumentFragment();
    for (let p = 0; p < n; p++) {
      const blank = p >= contentPages;
      const pageEl = h(
        'div',
        { class: `ps-page${blank ? ' is-blank' : ''}`, dataset: { page: p } },
        h('div', {
          class: 'ps-p-title',
          style: { top: pctY(geometry.title.y), height: pctY(geometry.title.h), fontSize: cq(TEXT.titleSize), letterSpacing: `${TEXT.titleSpacing}em` },
        }),
        h('div', { class: 'ps-p-case', style: { left: pctX(geometry.meta.left), top: pctY(geometry.meta.y), height: pctY(geometry.meta.h), fontSize: cq(TEXT.metaSize) } }),
        h('div', {
          class: 'ps-p-date',
          style: { right: pctX(PAGE.w - geometry.meta.right), top: pctY(geometry.meta.y), height: pctY(geometry.meta.h), fontSize: cq(TEXT.metaSize) },
        }),
      );
      renderHeader(pageEl);
      geometry.cells.forEach((cell, c) => {
        const idx = p * SLOTS_PER_PAGE + c;
        const slot = state.slots[idx];
        const photoEl = h('div', { class: 'ps-photo', style: { height: `${(cell.photo.h / cell.h) * 100}%` } });
        if (slot.photoId && state.photos.has(slot.photoId)) {
          photoEl.draggable = true;
          photoEl.classList.add('filled');
          photoEl.title = state.photos.get(slot.photoId).name;
          photoEl.append(
            drawSlotCanvas(slot),
            h(
              'div',
              { class: 'ps-tools' },
              (() => {
                // 이 칸만 맞춤 방식 바꾸기: 지금 보이는 방식의 반대를 버튼으로 제공
                const t = state.photos.get(slot.photoId).thumb;
                const now = t ? resolveFit(slot.fit || state.fit, t.width, t.height, slot.rotation, CANVAS_W, CANVAS_H) : 'cover';
                const next = now === 'cover' ? 'contain' : 'cover';
                return h(
                  'button',
                  { type: 'button', class: 'ps-tool ps-tool-text', title: next === 'contain' ? '이 사진만 잘리지 않게 전체 보이기' : '이 사진만 칸에 꽉 채우기', dataset: { tool: 'fit', next } },
                  next === 'contain' ? '전체 보기' : '꽉 채우기',
                );
              })(),
              h('button', { type: 'button', class: 'ps-tool', title: '오른쪽으로 90° 회전', dataset: { tool: 'rotate' } }, '↻'),
              h('button', { type: 'button', class: 'ps-tool', title: '칸 비우기', dataset: { tool: 'clear' } }, '✕'),
            ),
          );
        } else {
          photoEl.append(h('div', { class: 'ps-empty' }, '사진을 끌어다 놓으세요'));
        }
        const capIn = h('textarea', {
          class: 'ps-caption',
          rows: 2,
          spellcheck: false,
          placeholder: '설명 입력 (예: 작업 전)',
          'aria-label': `${p + 1}쪽 ${c + 1}번째 칸 설명`,
        });
        capIn.value = slot.caption || '';
        styleCaption(capIn);
        capIn.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') e.preventDefault(); // 설명은 한 문단 (PDF 가 알아서 줄을 나눔)
        });
        capIn.addEventListener('input', () => {
          capIn.value = capIn.value.replace(/[\r\n]+/g, ' ');
          state.slots[idx].caption = capIn.value;
          styleCaption(capIn);
          save();
        });
        capIn.addEventListener('change', () => {
          // 빈 쪽에 설명만 쓴 경우에도 쪽 수가 바뀔 수 있음
          if (contentPageCount(state.slots) !== contentPages) changed({ library: false });
        });
        pageEl.append(
          h(
            'div',
            { class: 'ps-cell', dataset: { slot: idx }, style: { left: pctX(cell.x), top: pctY(cell.y), width: pctX(cell.w), height: pctY(cell.h) } },
            photoEl,
            capIn,
          ),
        );
      });
      if (contentPages > 1 && !blank) {
        pageEl.append(h('div', { class: 'ps-p-no', style: { top: pctY(geometry.pageNo.y), fontSize: cq(TEXT.pageNoSize) } }, `- ${p + 1} -`));
      }
      frag.append(h('div', { class: 'ps-page-label' }, blank && p > 0 ? `${p + 1}쪽 (빈 쪽)` : `${p + 1}쪽`), pageEl);
    }
    pagesEl.replaceChildren(frag);
    renderThumbs(n, contentPages);
  }

  /** 왼쪽 쪽 썸네일 — 칸이 찬 곳은 회색, 누르면 그 쪽으로 */
  function renderThumbs(n, contentPages) {
    const items = [];
    for (let p = 0; p < n; p++) {
      const cells = state.slots.slice(p * SLOTS_PER_PAGE, (p + 1) * SLOTS_PER_PAGE).map((sl) => h('i', { class: sl.photoId ? 'f' : '' }));
      items.push(h('button', { type: 'button', class: `ps-thumbpage${p >= contentPages ? ' blank' : ''}`, dataset: { goto: p }, title: `${p + 1}쪽으로` }, h('span', { class: 'mini' }, ...cells), h('span', { class: 'lbl' }, `${p + 1}쪽`)));
    }
    thumbsEl.replaceChildren(...items);
  }

  function renderLibrary() {
    const used = usage();
    const nUsed = state.order.filter((id) => used.has(id)).length;
    countEl.textContent = `${state.order.length}장 중 ${nUsed}장 배치`;
    const tabs = [
      ['all', `전체 ${state.order.length}`],
      ['left', `남은 사진 ${state.order.length - nUsed}`],
      ['used', `배치한 사진 ${nUsed}`],
    ];
    filterEl.replaceChildren(...tabs.map(([k, l]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(state.filter === k), class: state.filter === k ? 'on' : '', dataset: { filter: k } }, l)));
    const items = state.order
      .filter((id) => (state.filter === 'left' ? !used.has(id) : state.filter === 'used' ? used.has(id) : true))
      .map((id) => {
        const p = state.photos.get(id);
        const pos = used.get(id);
        return h(
          'div',
          { class: `ps-thumb${pos ? ' used' : ''}${state.selected === id ? ' selected' : ''}`, draggable: true, dataset: { id }, title: `${p.name}\n클릭: 선택 / 끌기: 칸에 넣기` },
          h('img', { src: p.thumb?.url || '', alt: p.name, draggable: false }),
          h('span', { class: 'ps-thumb-name' }, p.name),
          pos ? h('span', { class: 'ps-badge', title: `${pos.join(', ')}번 칸에 넣음` }, pos.join('·')) : null,
          h('button', { type: 'button', class: 'ps-thumb-del', title: '보관함에서 빼기', dataset: { del: id } }, '✕'),
        );
      });
    gridEl.replaceChildren(...items);
    gridEl.classList.toggle('empty', !items.length);
  }

  // ───────────── 이벤트 ─────────────
  titleIn.addEventListener('input', () => {
    state.title = titleIn.value;
    pagesEl.querySelectorAll('.ps-page').forEach(renderHeader);
    save();
  });
  caseIn.addEventListener('input', () => {
    state.caseName = caseIn.value;
    pagesEl.querySelectorAll('.ps-page').forEach(renderHeader);
    save();
  });
  dateIn.addEventListener('input', () => {
    state.date = dateIn.value;
    pagesEl.querySelectorAll('.ps-page').forEach(renderHeader);
    save();
  });
  for (const r of Object.values(fitRadios)) {
    r.addEventListener('change', () => {
      state.fit = r.value;
      // 전체 설정을 바꾸면 칸별로 따로 바꾼 것은 초기화 (헷갈리지 않게)
      state.slots.forEach((s) => (s.fit = null));
      changed({ library: false });
    });
  }
  filterEl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-filter]');
    if (!b) return;
    state.filter = b.dataset.filter;
    changed({ pages: false });
  });
  thumbsEl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-goto]');
    if (b) pagesEl.querySelector(`.ps-page[data-page="${b.dataset.goto}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  fileInput.addEventListener('change', async () => {
    await addFiles(fileInput.files);
    fileInput.value = '';
  });

  root.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act || state.busy) return;
    if (act === 'add') fileInput.click();
    else if (act === 'autofill') autofill();
    else if (act === 'preview') previewPdf();
    else if (act === 'save') savePdf();
    else if (act === 'reset') resetAll(true);
  });

  // 보관함: 클릭 선택, 삭제
  gridEl.addEventListener('click', (e) => {
    const del = e.target.closest('[data-del]');
    if (del) return removePhoto(del.dataset.del);
    const t = e.target.closest('.ps-thumb');
    if (t) select(t.dataset.id);
  });
  gridEl.addEventListener('dragstart', (e) => {
    const t = e.target.closest('.ps-thumb');
    if (!t) return;
    e.dataTransfer.setData(MT_PHOTO, t.dataset.id);
    e.dataTransfer.effectAllowed = 'copyMove';
  });

  // 칸: 클릭 배치, 도구 버튼
  pagesEl.addEventListener('click', (e) => {
    const cellEl = e.target.closest('.ps-cell');
    if (!cellEl) return;
    const idx = Number(cellEl.dataset.slot);
    const tool = e.target.closest('[data-tool]')?.dataset.tool;
    if (tool === 'rotate') {
      state.slots[idx].rotation = ((state.slots[idx].rotation || 0) + 90) % 360;
      return changed({ library: false });
    }
    if (tool === 'fit') {
      state.slots[idx].fit = e.target.closest('[data-tool]').dataset.next;
      return changed({ library: false });
    }
    if (tool === 'clear') {
      state.slots[idx] = { ...state.slots[idx], photoId: null, rotation: 0, fit: null };
      return changed();
    }
    if (e.target.closest('.ps-caption')) return;
    if (state.selected) {
      const id = state.selected;
      place(idx, id);
      changed();
      select(nextUnused(id)); // 다음 안 쓴 사진을 자동으로 선택
    }
  });

  // 드래그&드롭
  const kinds = (dt) => ({ photo: dt.types.includes(MT_PHOTO), slot: dt.types.includes(MT_SLOT), files: dt.types.includes('Files') });
  pagesEl.addEventListener('dragstart', (e) => {
    const cellEl = e.target.closest('.ps-cell');
    if (!cellEl || !e.target.closest('.ps-photo.filled')) return;
    e.dataTransfer.setData(MT_SLOT, cellEl.dataset.slot);
    e.dataTransfer.effectAllowed = 'move';
    cellEl.classList.add('dragging');
  });
  pagesEl.addEventListener('dragend', () => pagesEl.querySelectorAll('.dragging').forEach((x) => x.classList.remove('dragging')));
  pagesEl.addEventListener('dragover', (e) => {
    const cellEl = e.target.closest('.ps-cell');
    const k = kinds(e.dataTransfer);
    if (!cellEl || !(k.photo || k.slot || k.files)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = k.slot ? 'move' : 'copy';
    pagesEl.querySelectorAll('.ps-cell.over').forEach((x) => x !== cellEl && x.classList.remove('over'));
    cellEl.classList.add('over');
  });
  pagesEl.addEventListener('dragleave', (e) => {
    const cellEl = e.target.closest('.ps-cell');
    if (cellEl && !cellEl.contains(e.relatedTarget)) cellEl.classList.remove('over');
  });
  pagesEl.addEventListener('drop', async (e) => {
    const cellEl = e.target.closest('.ps-cell');
    if (!cellEl) return;
    e.preventDefault();
    cellEl.classList.remove('over');
    const idx = Number(cellEl.dataset.slot);
    const dt = e.dataTransfer;
    if (dt.types.includes(MT_SLOT)) {
      swap(Number(dt.getData(MT_SLOT)), idx);
      changed();
    } else if (dt.types.includes(MT_PHOTO)) {
      place(idx, dt.getData(MT_PHOTO));
      changed();
    } else if (dt.files?.length) {
      await addFiles(dt.files, idx);
    }
  });

  libEl.addEventListener('dragover', (e) => {
    const k = kinds(e.dataTransfer);
    if (!(k.slot || k.files)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = k.slot ? 'move' : 'copy';
    libEl.classList.add('over');
  });
  libEl.addEventListener('dragleave', (e) => {
    if (!libEl.contains(e.relatedTarget)) libEl.classList.remove('over');
  });
  libEl.addEventListener('drop', async (e) => {
    e.preventDefault();
    libEl.classList.remove('over');
    const dt = e.dataTransfer;
    if (dt.types.includes(MT_SLOT)) {
      const idx = Number(dt.getData(MT_SLOT));
      state.slots[idx] = { ...state.slots[idx], photoId: null, rotation: 0, fit: null };
      changed();
    } else if (dt.files?.length) {
      await addFiles(dt.files);
    }
  });

  // 편집기 밖에 파일을 떨어뜨려도 브라우저가 사진을 열어버리지 않도록
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      select(null);
      closePreview();
    }
  });

  // ───────────── PDF ─────────────
  const sheetData = () => ({ title: state.title, caseName: state.caseName, date: state.date, fit: state.fit, slots: state.slots });

  async function makePdf() {
    state.busy = true;
    root.querySelectorAll('[data-act]').forEach((b) => (b.disabled = true));
    try {
      setStatus('PDF 만드는 중…');
      const bytes = await buildPhotoSheetPdf(sheetData(), (id) => state.photos.get(id).blob, (d, t) => setStatus(`PDF 만드는 중… 사진 ${d}/${t}`));
      window.__photoSheetLastPdf = bytes; // 자동 테스트용
      return new Blob([bytes], { type: 'application/pdf' });
    } catch (e) {
      toast(e.message, 'error');
      return null;
    } finally {
      state.busy = false;
      root.querySelectorAll('[data-act]').forEach((b) => (b.disabled = false));
      setStatus('');
    }
  }

  let previewUrl = null;
  let overlay = null;
  function closePreview() {
    overlay?.remove();
    overlay = null;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
  }
  async function previewPdf() {
    const blob = await makePdf();
    if (!blob) return;
    closePreview();
    previewUrl = URL.createObjectURL(blob);
    overlay = h(
      'div',
      { class: 'ps-overlay', onclick: (e) => e.target === overlay && closePreview() },
      h(
        'div',
        { class: 'ps-overlay-box' },
        h(
          'div',
          { class: 'ps-overlay-bar' },
          h('b', {}, 'PDF 미리보기'),
          h('span', { class: 'grow' }),
          h('button', { type: 'button', onclick: () => downloadBlob(blob, fileName('photoSheet', 'pdf')) }, 'PDF 저장'),
          h('button', { type: 'button', class: 'secondary', onclick: closePreview }, '닫기'),
        ),
        h('iframe', { src: previewUrl, title: 'PDF 미리보기' }),
      ),
    );
    document.body.append(overlay);
  }
  async function savePdf() {
    const blob = await makePdf();
    if (!blob) return;
    downloadBlob(blob, fileName('photoSheet', 'pdf'));
    toast(`“${fileName('photoSheet', 'pdf')}”로 내려받았습니다.`, 'ok');
  }

  async function resetAll(ask = true) {
    if (ask && !confirm('보관함의 사진과 모든 칸·설명을 지우고 새로 시작할까요? (되돌릴 수 없습니다)')) return;
    for (const p of state.photos.values()) {
      if (p.thumb) {
        URL.revokeObjectURL(p.thumb.url);
        p.thumb.bitmap.close?.();
      }
    }
    state.photos.clear();
    state.order = [];
    state.slots = [];
    state.selected = null;
    state.caseName = '';
    caseIn.value = '';
    await Promise.allSettled([idbClear('photos'), idbDel(KV_KEY, 'kv')]);
    select(null);
    changed();
  }

  // ───────────── 이전 작업 불러오기 ─────────────
  async function restore() {
    let saved;
    let rows;
    try {
      [saved, rows] = await Promise.all([idbGet(KV_KEY, 'kv'), idbAll('photos')]);
    } catch {
      return;
    }
    if (!saved && !rows?.length) return;
    const byId = new Map((rows || []).map((r) => [r.id, r]));
    const order = [...(saved?.order || []).filter((id) => byId.has(id)), ...[...byId.keys()].filter((id) => !(saved?.order || []).includes(id))];
    let i = 0;
    for (const id of order) {
      setStatus(`지난 작업 불러오는 중… 사진 ${++i}/${order.length}`);
      const r = byId.get(id);
      try {
        state.photos.set(id, { id, name: r.name, blob: r.blob, thumb: await makeThumb(r.blob) });
        state.order.push(id);
      } catch {
        /* 열 수 없는 사진은 건너뜀 */
      }
    }
    if (saved) {
      Object.assign(state, {
        title: saved.title ?? state.title,
        caseName: saved.caseName ?? '',
        date: saved.date ?? state.date,
        // v1 저장본은 기본값이 'cover' 였음 → 새 기본값 'auto' 로 옮김
        fit: saved.v >= 2 && fitRadios[saved.fit] ? saved.fit : saved.fit === 'contain' ? 'contain' : 'auto',
        filter: ['all', 'left', 'used'].includes(saved.filter) ? saved.filter : saved.hideUsed ? 'left' : 'all',
        slots: (saved.slots || []).map((s) => ({ ...emptySlot(), ...s, photoId: s.photoId && state.photos.has(s.photoId) ? s.photoId : null })),
      });
    }
    titleIn.value = state.title;
    caseIn.value = state.caseName;
    dateIn.value = state.date;
    fitRadios[state.fit].checked = true;
    setStatus('');
    const placed = state.slots.filter((s) => s.photoId).length;
    if (state.order.length) toast(`지난 작업을 불러왔습니다 (사진 ${state.order.length}장, 칸에 ${placed}장).`, 'info');
  }

  await restore();
  changed();

  // 다른 화면(지급결의)에서 쓸 수 있는 조작 함수
  const api = {
    state,
    addFiles,
    place: (i, id) => {
      place(i, id);
      changed();
    },
    swap: (a, b) => {
      swap(a, b);
      changed();
    },
    autofill,
    makePdf,
    reset: () => resetAll(false),
    setCaseInfo({ caseName, date } = {}) {
      if (caseName !== undefined) caseIn.value = state.caseName = caseName;
      if (date !== undefined) dateIn.value = state.date = date;
      changed({ library: false });
    },
  };
  return api;
}
