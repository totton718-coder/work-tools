// 개발용: 사진대지 편집기 자동 시험 (실제 Chromium, file://)
// 사용: python3 -I scripts/make-test-photos.py test-output/photos <폰트.ttf> && node build.mjs && node scripts/verify-photo-sheet.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(root, 'test-output');
const photos = path.join(out, 'photos');
const url = `file://${path.join(root, 'dist/photo-sheet.html')}`;

let failed = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ` — ${extra}` : ''}`);
  if (!cond) failed++;
};

const browser = await chromium.launch();
// 저장소(IndexedDB) 유지 확인을 위해 같은 컨텍스트에서 새로고침
const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => d.accept()); // confirm() 자동 승인
await page.goto(url);
await page.waitForFunction(() => window.__photoSheet);

const S = () => page.evaluate(() => {
  const s = window.__photoSheet.state;
  return {
    order: s.order.map((id) => s.photos.get(id).name),
    slots: s.slots.map((x) => (x.photoId ? s.photos.get(x.photoId).name : null)),
    captions: s.slots.map((x) => x.caption),
    rotations: s.slots.map((x) => x.rotation),
    pages: s.slots.length / 6,
  };
});

// 1) 사진 올리기 (이미지 아닌 파일·HEIC 섞음)
const files = (await fs.readdir(photos)).map((f) => path.join(photos, f));
await page.setInputFiles('.ps input[type=file]', files);
await page.waitForFunction(() => window.__photoSheet.state.order.length >= 8, null, { timeout: 30000 });
await page.waitForTimeout(300);
let s = await S();
check('이미지 8장만 보관함에 들어감 (txt 제외, HEIC 오류)', s.order.length === 8, s.order.join(', '));
const toasts = await page.$$eval('.toast', (els) => els.map((e) => e.textContent));
// (파일 선택 창은 accept=image/* 로 txt 를 걸러서 넘기지 않음 → 이미지 아닌 파일은 13번 끌어놓기 시험에서 확인)
check('HEIC 안내', toasts.some((t) => t.includes('HEIC')));
check('이름순 정렬', s.order[0] === '20261104_090101.jpg' && s.order[7] === '20261104_120000_exif.jpg');
const exifDims = await page.evaluate(() => {
  const p = [...window.__photoSheet.state.photos.values()].find((x) => x.name.includes('exif'));
  return [p.thumb.width, p.thumb.height];
});
check('EXIF 회전 반영 (세로 사진으로 인식)', exifDims[0] < exifDims[1], `${exifDims.join('×')}`);

// 2) 드래그&드롭: 보관함 첫 사진 → 1번 칸
const thumb = (i) => `.ps-lib-grid .ps-thumb:nth-child(${i})`;
const cell = (i) => `.ps-cell[data-slot="${i}"]`;
await page.dragAndDrop(thumb(1), `${cell(0)} .ps-photo`);
s = await S();
check('드래그로 1번 칸 배치', s.slots[0] === '20261104_090101.jpg');

// 3) 클릭 배치: 2번째 사진 클릭 → 2번 칸 클릭 → (다음 안 쓴 사진 자동 선택) → 3번 칸 클릭
await page.click(thumb(2));
await page.click(`${cell(1)} .ps-photo`);
await page.click(`${cell(2)} .ps-photo`);
s = await S();
check('클릭 배치 + 다음 사진 자동 선택', s.slots[1] === '20261104_090205.jpg' && s.slots[2] === '20261104_101530.jpg', `${s.slots[1]}, ${s.slots[2]}`);
await page.keyboard.press('Escape');

// 4) 빈 칸에 순서대로 채우기 → 8장 → 2쪽 + 빈 쪽 1개
await page.click('[data-act=autofill]');
s = await S();
check('자동 채우기 8장', s.slots.filter(Boolean).length === 8);
check('페이지 자동 추가 (내용 2쪽 + 빈 쪽 1)', s.pages === 3, `${s.pages}쪽`);

// 4-1) 자동 맞춤: 칸 왼쪽 가장자리가 흰색이면 '전체 보이기', 사진색이면 '꽉 채우기'
const edgeWhite = (i) => page.evaluate((i) => {
  const cv = document.querySelector(`.ps-cell[data-slot="${i}"] canvas`);
  const [r, g, b] = cv.getContext('2d').getImageData(2, Math.floor(cv.height / 2), 1, 1).data;
  return r > 245 && g > 245 && b > 245;
}, i);
check('자동: 4:3 가로 사진은 꽉 채우기', !(await edgeWhite(0)));
check('자동: 세로 사진은 전체 보이기', await edgeWhite(2));
check('자동: 파노라마(2:1)·정사각형은 전체 보이기', (await edgeWhite(3)) && (await edgeWhite(5)));
check('자동: EXIF 세로 사진도 전체 보이기', await edgeWhite(7));
await page.hover(cell(2));
await page.click(`${cell(2)} [data-tool=fit]`);
check('칸별 [꽉 채우기] 버튼', !(await edgeWhite(2)));
await page.hover(cell(2));
check('버튼이 반대 동작으로 바뀜', (await page.textContent(`${cell(2)} [data-tool=fit]`)) === '전체 보기');

// 5) 칸끼리 드래그 → 자리 바꿈 (설명도 함께 이동)
await page.fill(`${cell(0)} .ps-caption`, '작업 전 — 누수 부위');
await page.dragAndDrop(`${cell(0)} .ps-photo`, `${cell(3)} .ps-photo`);
s = await S();
check('칸끼리 자리 바꿈', s.slots[3] === '20261104_090101.jpg' && s.slots[0] === '20261104_101610.jpg', `${s.slots[0]} ↔ ${s.slots[3]}`);
check('설명도 함께 이동', s.captions[3] === '작업 전 — 누수 부위' && s.captions[0] === '');

// 6) 칸 → 보관함으로 끌기 = 칸 비우기
await page.dragAndDrop(`${cell(6)} .ps-photo`, '.ps-lib-drop');
s = await S();
check('보관함으로 끌어서 칸 비우기', s.slots[6] === null && s.slots[7] === '20261104_120000_exif.jpg');

// 7) 회전 버튼, ✕ 버튼
await page.hover(cell(1));
await page.click(`${cell(1)} [data-tool=rotate]`);
s = await S();
check('회전 버튼', s.rotations[1] === 90);

// 8) 설명 입력 (아주 긴 설명 포함), 건명
await page.fill(`${cell(1)} .ps-caption`, '작업 전 2');
await page.fill(`${cell(2)} .ps-caption`, '작업 중 — 기존 STS 유도판 철거 및 신규 900*900*1.5T 유도판 설치, 실리콘 코킹 마감 처리 완료');
await page.fill(`${cell(4)} .ps-caption`, '작업 후');
await page.fill(`${cell(5)} .ps-caption`, '아주아주긴설명'.repeat(12));
const capState = await page.evaluate(() => [...document.querySelectorAll('.ps-caption')].slice(0, 6).map((t) => ({ size: t.style.fontSize, long: t.classList.contains('too-long') })));
check('미리보기 설명: 긴 글은 글자 줄임', capState[2].size !== capState[1].size, `${capState[1].size} → ${capState[2].size}`);
check('미리보기 설명: 너무 긴 글은 경고 표시', capState[5].long && !capState[2].long);
await page.fill(`${cell(5)} .ps-caption`, '');
await page.fill('.ps-in-case', 'STS 누수유도');
await page.waitForTimeout(600); // 자동 저장(0.3초 지연) 대기

// 9) 새로고침 후 복원
const before = await S();
await page.reload();
await page.waitForFunction(() => window.__photoSheet && window.__photoSheet.state.order.length === 8, null, { timeout: 30000 });
const after = await S();
check('새로고침 후 사진·배치·설명 복원', JSON.stringify(before) === JSON.stringify(after));
check('건명 복원', (await page.inputValue('.ps-in-case')) === 'STS 누수유도');

// 11) PDF 미리보기 → PDF 바이트 확보
await page.click('[data-act=preview]');
await page.waitForSelector('.ps-overlay iframe', { timeout: 60000 });
const pdfB64 = await page.evaluate(() => {
  const u8 = window.__photoSheetLastPdf;
  let s2 = '';
  for (let i = 0; i < u8.length; i += 0x8000) s2 += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s2);
});
const pdf = Buffer.from(pdfB64, 'base64');
await fs.writeFile(path.join(out, 'photo-sheet.pdf'), pdf);
check('PDF 생성', pdf.length > 10000, `${Math.round(pdf.length / 1024)}KB`);
await page.keyboard.press('Escape');

// 12) 맞춤 방식 바꿔서 한 번 더 (contain)
await page.check('input[name=ps-fit][value=contain]');
await page.click('[data-act=preview]');
await page.waitForSelector('.ps-overlay iframe', { timeout: 60000 });
const pdf2 = await page.evaluate(() => window.__photoSheetLastPdf.length);
check('사진 전체 보이기(contain) PDF 생성', pdf2 > 10000);
const pdf2B64 = await page.evaluate(() => {
  const u8 = window.__photoSheetLastPdf;
  let s2 = '';
  for (let i = 0; i < u8.length; i += 0x8000) s2 += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s2);
});
await fs.writeFile(path.join(out, 'photo-sheet-contain.pdf'), Buffer.from(pdf2B64, 'base64'));

// 13) 탐색기에서 칸으로 파일 끌어다 놓기 (이미지 + 이미지 아닌 파일 섞어서)
await page.keyboard.press('Escape');
const dropped = await page.evaluate(async () => {
  const cv = document.createElement('canvas');
  cv.width = 800; cv.height = 600;
  const g = cv.getContext('2d'); g.fillStyle = '#c33'; g.fillRect(0, 0, 800, 600);
  const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
  const dt = new DataTransfer();
  dt.items.add(new File(['x'], '메모.txt', { type: 'text/plain' }));
  dt.items.add(new File([blob], 'zz_끌어놓기.png', { type: 'image/png' }));
  const el = document.querySelector('.ps-cell[data-slot="5"] .ps-photo');
  el.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
  el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 1500));
  const st = window.__photoSheet.state;
  return { slot5: st.slots[5].photoId && st.photos.get(st.slots[5].photoId).name, toasts: [...document.querySelectorAll('.toast')].map((t) => t.textContent) };
});
check('탐색기에서 칸으로 끌어놓기 → 그 칸에 배치', dropped.slot5 === 'zz_끌어놓기.png', String(dropped.slot5));
check('이미지 아닌 파일 안내', dropped.toasts.some((t) => t.includes('이미지가 아닌 파일 1개')));

check('페이지 오류 없음', errors.length === 0, errors.join(' | '));

// 13-1) 예전(v1) 저장본: 기본값이 '꽉 채우기'였음 → 불러오면 '자동'으로 바뀌어야 함
await page.evaluate(() => new Promise((res, rej) => {
  const r = indexedDB.open('sogaek');
  r.onsuccess = () => {
    const tx = r.result.transaction('kv', 'readwrite');
    const st = tx.objectStore('kv');
    const g = st.get('photoSheet:current');
    g.onsuccess = () => st.put({ ...g.result, v: 1, fit: 'cover' }, 'photoSheet:current');
    tx.oncomplete = () => { r.result.close(); res(); };
    tx.onerror = () => rej(tx.error);
  };
}));
await page.reload();
await page.waitForFunction(() => window.__photoSheet && window.__photoSheet.state.order.length >= 8, null, { timeout: 30000 });
check('예전 저장본은 자동 맞춤으로 옮겨짐', await page.isChecked('input[name=ps-fit][value=auto]'));

// 14) 안내용 스크린샷 (새 화면에서 사진 넣고 설명 쓴 상태, 고해상도)
const shotCtx = await browser.newContext({ viewport: { width: 1400, height: 1050 }, deviceScaleFactor: 2 });
const sp = await shotCtx.newPage();
await sp.goto(url);
await sp.waitForFunction(() => window.__photoSheet);
await sp.setInputFiles('.ps input[type=file]', files.filter((f) => /\.(jpg|png)$/.test(f)));
await sp.waitForFunction(() => window.__photoSheet.state.order.length === 8, null, { timeout: 30000 });
await sp.click('[data-act=autofill]');
const caps = ['작업 전 — 누수 부위', '작업 전 — 주변 상태', '작업 중 — 기존 유도판 철거', '작업 중 — 신규 STS 유도판 설치', '작업 후 — 실리콘 코킹 마감', '작업 후 — 전경'];
for (let i = 0; i < caps.length; i++) await sp.fill(`.ps-cell[data-slot="${i}"] .ps-caption`, caps[i]);
await sp.fill('.ps-in-case', 'STS 누수유도');
await sp.click('.ps-lib-grid .ps-thumb:nth-child(8)'); // 선택 상태도 보이게
await sp.evaluate(() => {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  document.querySelector('.ps-status').classList.remove('show');
  document.activeElement?.blur();
  window.scrollTo(0, 0);
});
await sp.screenshot({ path: path.join(out, 'photo-sheet-editor.png') });
// 아래로 내렸을 때 보관함 제목줄이 도구 막대에 가려지지 않는지
await sp.evaluate(() => window.scrollTo(0, 900));
await sp.waitForTimeout(200);
const overlap = await sp.evaluate(() => {
  const tb = document.querySelector('.ps-toolbar').getBoundingClientRect();
  const head = document.querySelector('.ps-lib-head').getBoundingClientRect();
  return { toolbarBottom: Math.round(tb.bottom), libHeadTop: Math.round(head.top) };
});
check('스크롤해도 보관함 제목줄이 가려지지 않음', overlap.libHeadTop >= overlap.toolbarBottom, JSON.stringify(overlap));
await sp.screenshot({ path: path.join(out, 'photo-sheet-editor-scrolled.png') });
await shotCtx.close();
await browser.close();
console.log(failed ? `\n${failed}개 실패` : '\n모두 통과');
process.exit(failed ? 1 : 0);
