// 개발용: 디자인 시안과 비교할 화면 3장(처음·추산·사진대지) — samples/, test-output/photos 필요
// 사용: node build.mjs && node scripts/screens-mock.mjs → test-output/screens/mock/*.png
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const S = path.join(root, 'samples');
const out = path.join(root, 'test-output', 'screens', 'mock');
await fs.mkdir(out, { recursive: true });
const server = http.createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const type = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' }[path.extname(p)] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type });
    res.end(await fs.readFile(path.join(root, 'dist', p)));
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();
const iso = (d) => new Date(Date.now() - d * 864e5).toISOString();
const SETTINGS = {
  dept: '시험관리소', surveyorName: '김조사', surveyorRank: '5급', checkerName: '이확인', checkerRank: '2급', people: { 김조사: '5급', 이확인: '2급' }, ntsServiceKey: 'TEST-KEY-0000000000',
  recentCases: {
    '2026.11.18_방화접합 유리교체': { 건명: '방화접합 유리교체', 업체: '가나건설', 총계: 1960000, 추산일: '2026-11-18', 상태: '추산 완료', 수정: iso(0) },
    '2026.07.27_시험시설 유도배수판설치 등 보수 작업': { 건명: '시험시설 유도배수판설치 등 보수 작업', 업체: '가나건설', 총계: 4107000, 추산일: '2026-07-27', 지급일: '2026-07-30', 상태: '지급결의 완료', 수정: iso(1) },
    '2026.11.10_2층 체험관 조명 교체': { 건명: '2층 체험관 조명 교체', 업체: '다나전기', 총계: 880000, 추산일: '2026-11-10', 상태: '계좌 미입력', 수정: iso(2) },
  },
};
async function newPage(width, height) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  await ctx.route('https://api.odcloud.kr/**', (r) =>
    r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ status_code: 'OK', data: [{ b_no: '1234567890', b_stt: '계속사업자', b_stt_cd: '01', tax_type: '부가가치세 일반과세자' }, { b_no: '2345678901', b_stt: '계속사업자', b_stt_cd: '01', tax_type: '부가가치세 일반과세자' }] }) }),
  );
  await ctx.route(/googleapis\.com/, (r) => r.abort());
  const page = await ctx.newPage();
  await page.goto(`${base}/index.html`);
  await page.evaluate((s) => {
    localStorage.setItem('sogaek:settings:v1', JSON.stringify(s));
    localStorage.setItem('sogaek:sync-later', '1');
  }, SETTINGS);
  return page;
}

// 1) 처음 화면
{
  const p = await newPage(1400, 880);
  await p.goto(`${base}/index.html`);
  await p.waitForTimeout(1500);
  await p.screenshot({ path: path.join(out, 'home.png') });
  await p.context().close();
}
// 2) 추산 (견적서 PDF 2 + 사업자등록증 + 통장사본, 계좌는 비워 둠)
{
  const p = await newPage(1230, 900);
  await p.goto(`${base}/estimate.html`);
  await p.waitForFunction(() => window.__estimateReady);
  const list = [];
  for (const f of ['2.1 견적서.pdf', '2.2 비교견적서.pdf', '3.사업자등록증.jpg', '4.통장사본.pdf']) list.push([f, (await fs.readFile(path.join(S, f))).toString('base64')]);
  await p.evaluate((list) => {
    const dt = new DataTransfer();
    for (const [name, b] of list) dt.items.add(new File([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], name));
    document.querySelector('#drop').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, list);
  await p.waitForFunction(() => window.__estimate.files.length === 4 && window.__estimate.files.every((f) => !f.busy), null, { timeout: 60000 });
  await p.waitForFunction(() => document.querySelector('#btn-nts').textContent === '다시 조회', null, { timeout: 20000 });
  await p.waitForTimeout(1500);
  await p.evaluate(() => window.scrollTo(0, 0));
  await p.screenshot({ path: path.join(out, 'estimate.png'), fullPage: true });
  await p.screenshot({ path: path.join(out, 'estimate-900.png'), fullPage: false });
  await p.setViewportSize({ width: 900, height: 900 });
  await p.waitForTimeout(500);
  await p.screenshot({ path: path.join(out, 'estimate-narrow.png') });
  await p.context().close();
}
// 3) 사진대지 (사진 12장, 4장 배치, 설명 입력 중, 끌어 놓을 칸 강조)
{
  const p = await newPage(1480, 920);
  await p.goto(`${base}/photo-sheet.html`);
  await p.waitForFunction(() => window.__photoSheet);
  const src = (await fs.readdir(path.join(root, 'test-output', 'photos'))).filter((f) => /\.(jpg|png)$/.test(f));
  const list = [];
  for (let i = 0; i < 12; i++) {
    const f = src[i % src.length];
    list.push([`IMG_${2041 + i * 2}.jpg`, (await fs.readFile(path.join(root, 'test-output', 'photos', f))).toString('base64')]);
  }
  await p.evaluate((list) => {
    const dt = new DataTransfer();
    for (const [name, b] of list) dt.items.add(new File([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], name, { type: 'image/jpeg' }));
    const el = document.querySelector('.ps-lib');
    el.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
    el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, list);
  await p.waitForFunction(() => document.querySelectorAll('.ps-lib-grid .ps-thumb').length === 12, null, { timeout: 60000 });
  // 첫 사진을 고르고 칸을 차례로 누르면 다음 사진이 자동으로 골라짐
  await p.click('.ps-lib-grid .ps-thumb:nth-child(1)');
  for (let i = 0; i < 4; i++) {
    await p.click(`.ps-cell[data-slot="${i}"] .ps-photo`);
    await p.waitForTimeout(300);
  }
  await p.keyboard.press('Escape');
  const caps = ['작업 전 TBM 실시', '비계 설치 작업', '접합 유리 철거 전', '방화접합 유리 설치 후(1)'];
  for (let i = 0; i < 4; i++) await p.fill(`.ps-cell[data-slot="${i}"] .ps-caption`, caps[i]);
  await p.focus('.ps-cell[data-slot="3"] .ps-caption');
  await p.evaluate(() => document.querySelector('.ps-cell[data-slot="4"]').classList.add('over'));
  await p.waitForTimeout(600);
  await p.screenshot({ path: path.join(out, 'photo.png') });
  await p.context().close();
}
await browser.close();
server.close();
console.log(`saved → ${out}`);
