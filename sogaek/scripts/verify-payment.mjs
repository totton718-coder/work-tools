// 개발용: 지급결의 화면 자동 시험 (실제 Chromium, localhost) — samples/ 예시 파일 필요
// 폴더 선택 창 대신 브라우저 내부 저장공간(OPFS)을 쓰고, OPFS 가 한글 파일 이름을 못 받아 이름을 인코딩하는 포장을 씌운다.
// 사용: node build.mjs && node scripts/verify-payment.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const S = path.join(root, 'samples');
const out = path.join(root, 'test-output');

let failed = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ` — ${extra}` : ''}`);
  if (!cond) failed++;
};

const server = http.createServer(async (req, res) => {
  try {
    const p = path.join(root, 'dist', decodeURIComponent(new URL(req.url, 'http://x').pathname));
    const type = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(p)] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type });
    res.end(await fs.readFile(p));
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const CASE = '2026.07.27_시험시설 유도배수판설치 등 보수 작업';
const info = {
  종류: '소액경비 건정보',
  버전: 1,
  저장일시: '2026-07-27T05:00:00.000Z',
  폴더: CASE,
  선정업체: { 업체명: '가나건설', 사업자등록번호: '123-45-67890', 건명: 'STS 누수유도' },
  비교업체: { 업체명: '다나전기', 사업자등록번호: '234-56-78901' },
  산출기초조사서: { 소계: 3733637, 부가세: 373363, 총계: 4107000 },
  공문: { 건명: '시험시설 유도배수판설치 등 보수 작업' },
};
const b64 = async (f) => (await fs.readFile(f)).toString('base64');
const estFiles = [
  ['1.산출기초조사서.xlsx', await b64(path.join(out, 'browser-estimate.xlsx'))],
  ['2.1 견적서.pdf', await b64(path.join(S, '2.1 견적서.pdf'))],
  ['2.2 비교견적서.pdf', await b64(path.join(S, '2.2 비교견적서.pdf'))],
  ['3.사업자등록증.pdf', await b64(path.join(S, '4.통장사본.pdf'))],
  ['4.통장사본.pdf', await b64(path.join(S, '4.통장사본.pdf'))],
  ['공문.txt', Buffer.from('공문').toString('base64')],
  ['소액경비집행(유도배수판).hwp', Buffer.from('HWP').toString('base64')],
  ['건정보.json', Buffer.from(JSON.stringify(info)).toString('base64')],
];
const taxB64 = await b64(path.join(S, '5.세금계산서.pdf'));

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1300, height: 1000 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const dialogs = [];
page.on('dialog', (d) => {
  dialogs.push(d.message());
  d.accept();
});
await page.goto(`${base}/payment.html`);
await page.waitForFunction(() => window.__paymentReady);

// 시험용 폴더: OPFS + 한글 이름 포장, 그 안에 추산 폴더 만들어 두기
await page.evaluate(
  async ({ CASE, estFiles }) => {
    const E = encodeURIComponent;
    const D = decodeURIComponent;
    const wrapFile = (h, name) => ({ kind: 'file', name, async getFile() { const f = await h.getFile(); return new File([f], name, { type: f.type }); }, createWritable: () => h.createWritable() });
    const wrap = (d, name = d.name) => ({
      name: D(name),
      kind: 'directory',
      async getDirectoryHandle(n, o) { return wrap(await d.getDirectoryHandle(E(n), o), E(n)); },
      async getFileHandle(n, o) { return wrapFile(await d.getFileHandle(E(n), o), n); },
      async *entries() { for await (const [n, h] of d.entries()) yield [D(n), h.kind === 'directory' ? wrap(h, n) : wrapFile(h, D(n))]; },
      async queryPermission() { return 'granted'; },
      async requestPermission() { return 'granted'; },
    });
    const root = wrap(await navigator.storage.getDirectory(), '시험폴더');
    window.__testRoot = root;
    window.showDirectoryPicker = async () => root;
    const est = await (await root.getDirectoryHandle(CASE, { create: true })).getDirectoryHandle('추산', { create: true });
    for (const [name, b] of estFiles) {
      const bin = Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
      const w = await (await est.getFileHandle(name, { create: true })).createWritable();
      await w.write(bin);
      await w.close();
    }
    await root.getDirectoryHandle('관계없는 폴더', { create: true });
  },
  { CASE, estFiles },
);

// 1) 건 목록 → 불러오기
await page.click('#btn-list');
await page.waitForSelector('.case-item');
const items = await page.$$eval('.case-item .t', (els) => els.map((e) => e.textContent));
check('건 목록: 추산 건만 보임', JSON.stringify(items) === JSON.stringify([CASE]), items.join(', '));
await page.click('[data-case="0"]');
await page.waitForSelector('.case-sum');
const sum = await page.textContent('.case-sum');
check('건 요약 (건명·업체·총계)', sum.includes('시험시설 유도배수판설치 등 보수 작업') && sum.includes('가나건설') && sum.includes('4,107,000'), '');
const copyNames = await page.evaluate(() => window.__payment.caseData.copy.map((f) => f.name));
check('복사할 추산 서류 5개 (공문·건정보 제외)', JSON.stringify(copyNames) === JSON.stringify(['1.산출기초조사서.xlsx', '2.1 견적서.pdf', '2.2 비교견적서.pdf', '3.사업자등록증.pdf', '4.통장사본.pdf']), copyNames.join(', '));
const warns = await page.$$eval('#case-info .warn', (els) => els.map((e) => e.textContent));
check('산출기초조사서 PDF 없음 문구 안 나옴(엑셀로 충분)', !warns.some((w) => w.includes('산출기초조사서')), warns.join(' / '));
const caseName = await page.inputValue('.ps-in-case');
check('사진대지 건명 자동', caseName === '시험시설 유도배수판설치 등 보수 작업', caseName);

// 2) 세금계산서 (끌어다 놓기)
const dropFiles = (selector, list) =>
  page.evaluate(
    ({ selector, list }) => {
      const dt = new DataTransfer();
      for (const [name, b] of list) dt.items.add(new File([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], name));
      const el = document.querySelector(selector);
      el.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
      el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    },
    { selector, list },
  );
await dropFiles('#drop-tax', [['세금계산서_가나건설.pdf', taxB64]]);
await page.waitForSelector('#tax-result .cmp', { timeout: 30000 });
const marks = await page.$$eval('#tax-result td.ok, #tax-result td.bad', (els) => els.map((e) => e.textContent));
check('세금계산서 대조 4항목 모두 일치', marks.length === 4 && marks.every((m) => m.includes('일치')), marks.join(', '));
// 금액을 틀리게 고치면 경고(진행은 가능)
await page.fill('#tax-result input[data-tf="합계금액"]', '4,100,000');
await page.dispatchEvent('#tax-result input[data-tf="합계금액"]', 'change');
const bad = await page.$$eval('#tax-result td.bad', (els) => els.length);
check('금액 다르면 ✘ 표시', bad === 1);
await page.fill('#tax-result input[data-tf="합계금액"]', '4,107,000');
await page.dispatchEvent('#tax-result input[data-tf="합계금액"]', 'change');

// 3) 사진대지
const photos = (await fs.readdir(path.join(out, 'photos'))).filter((f) => /\.(jpg|png)$/.test(f)).slice(0, 4).map((f) => path.join(out, 'photos', f));
await page.setInputFiles('#photo-sheet input[type=file]', photos);
await page.waitForFunction(() => window.__payment.photo.state.order.length === 4, null, { timeout: 30000 });
await page.click('#photo-sheet [data-act=autofill]');
await page.fill('#photo-sheet .ps-cell[data-slot="0"] .ps-caption', '작업 전');
await page.hover('#save-card');
const planNames = await page.$$eval('#pv-list li .n', (els) => els.map((e) => e.textContent.replace(/^[✔✘] /, '')));
check('저장 계획 8개(추산 공문 맨 앞, 공문.txt 제외)', JSON.stringify(planNames) === JSON.stringify(['0.추산공문.hwp', '1.산출기초조사서.xlsx', '2.1 견적서.pdf', '2.2 비교견적서.pdf', '3.사업자등록증.pdf', '4.통장사본.pdf', '5.세금계산서.pdf', '6.사진대지.pdf']), planNames.join(', '));

// 4) 저장 → 건 폴더\지급결의\
await page.click('#btn-pay-save');
await page.waitForSelector('#pv-result .sv-ok', { timeout: 60000 });
const saved = await page.evaluate(async (CASE) => {
  const d = await (await window.__testRoot.getDirectoryHandle(CASE)).getDirectoryHandle('지급결의');
  const o = {};
  for await (const [name, h] of d.entries()) {
    const f = await h.getFile();
    o[name] = { size: f.size, head: String.fromCharCode(...new Uint8Array(await f.slice(0, 4).arrayBuffer())) };
  }
  return o;
}, CASE);
{
  const rc = await page.evaluate(() => JSON.parse(localStorage.getItem('sogaek:settings:v1')).recentCases || {});
  const c = rc['2026.07.27_시험시설 유도배수판설치 등 보수 작업'];
  check('처음 화면 "진행 중인 건"에 지급결의 완료로 기록', c?.상태 === '지급결의 완료' && c.총계 === 4107000 && !!c.지급일, JSON.stringify(c));
}
check('지급결의 폴더에 8개 파일', Object.keys(saved).length === 8, Object.keys(saved).sort().join(', '));
check('세금계산서·사진대지 PDF', saved['5.세금계산서.pdf']?.head === '%PDF' && saved['6.사진대지.pdf']?.head === '%PDF' && saved['5.세금계산서.pdf'].size === Buffer.from(taxB64, 'base64').length);
check('추산 서류 그대로 복사', saved['2.1 견적서.pdf']?.size === (await fs.stat(path.join(S, '2.1 견적서.pdf'))).size && saved['1.산출기초조사서.xlsx']?.head === 'PK\u0003\u0004');
await page.click('#btn-pay-save');
await page.waitForFunction(() => window.__lastPaySaved, null, { timeout: 60000 });
await page.waitForTimeout(1500);
check('다시 저장하면 덮어쓰기 확인', dialogs.some((m) => m.includes('덮어쓸까요')), dialogs.join(' / '));

// 5) ZIP
await page.click('#btn-pay-zip');
await page.waitForFunction(() => window.__lastPayZip, null, { timeout: 60000 });
const zipB64 = await page.evaluate(async () => {
  const u8 = new Uint8Array(await window.__lastPayZip.arrayBuffer());
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
});
const JSZip = (await import('jszip')).default;
const zz = await JSZip.loadAsync(Buffer.from(zipB64, 'base64'));
const zn = Object.keys(zz.files).filter((n) => !n.endsWith('/'));
check('ZIP: 건\\지급결의\\ 8개', zn.length === 8 && zn.every((n) => n.startsWith(`${CASE}/지급결의/`)), zn[0]);
await fs.writeFile(path.join(out, 'payment-photo-sheet.pdf'), await zz.file(`${CASE}/지급결의/6.사진대지.pdf`).async('nodebuffer'));
await page.screenshot({ path: path.join(out, 'payment.png'), fullPage: false });

// 6) 끌어다 놓기로 불러오기 (새 화면)
const p2 = await ctx.newPage();
p2.on('pageerror', (e) => errors.push(e.message));
p2.on('dialog', (d) => {
  dialogs.push(d.message());
  d.accept();
});
await p2.goto(`${base}/payment.html`);
await p2.waitForFunction(() => window.__paymentReady);
await p2.evaluate((list) => {
  const dt = new DataTransfer();
  for (const [name, b] of list) dt.items.add(new File([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], name));
  const el = document.querySelector('#drop-case');
  el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
}, estFiles);
await p2.waitForSelector('.case-sum', { timeout: 20000 });
check('파일 끌어다 놓기로 불러오기', (await p2.evaluate(() => window.__payment.caseData.copy.length)) === 5);
// 다른 건을 불러오면 남은 사진대지를 새로 시작할지 묻기
const info2 = { ...info, 폴더: '2026.08.01_다른 건', 공문: { 건명: '다른 건 보수' } };
const est2 = estFiles.map(([n, b]) => (n === '건정보.json' ? [n, Buffer.from(JSON.stringify(info2)).toString('base64')] : [n, b]));
const before = dialogs.length;
await p2.evaluate((list) => {
  const dt = new DataTransfer();
  for (const [name, b] of list) dt.items.add(new File([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], name));
  document.querySelector('#drop-case').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
}, est2);
await p2.waitForFunction(() => window.__payment.caseData.info.폴더 === '2026.08.01_다른 건', null, { timeout: 20000 });
await p2.waitForTimeout(500);
check('다른 건 → 남은 사진 새로 시작 질문 후 비움', (await p2.evaluate(() => window.__payment.photo.state.order.length)) === 0 && (await p2.inputValue('.ps-in-case')) === '다른 건 보수', `질문 ${dialogs.length - before}번`);

check('페이지 오류 없음', errors.length === 0, errors.join(' | '));
await browser.close();
server.close();
console.log(failed ? `\n${failed}개 실패` : '\n모두 통과');
process.exit(failed ? 1 : 0);
