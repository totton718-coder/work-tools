// 개발용: 화면 스크린샷(수정 전/후 비교) — samples/ 필요
// 사용: node build.mjs && node scripts/screens.mjs <이름>   → test-output/screens/<이름>/*.png
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const S = path.join(root, 'samples');
const label = process.argv[2] || 'now';
const out = path.join(root, 'test-output', 'screens', label);
await fs.mkdir(out, { recursive: true });

const server = http.createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const type = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(p)] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type });
    res.end(await fs.readFile(path.join(root, 'dist', p)));
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();
const shot = (page, name, opt = {}) => page.screenshot({ path: path.join(out, `${name}.png`), ...opt });
const b64 = async (f) => (await fs.readFile(path.join(S, f))).toString('base64');
const SETTINGS = { dept: '시험관리소', surveyorName: '김조사', surveyorRank: '6급', checkerName: '이확인', checkerRank: '4급', people: { 김조사: '6급', 이확인: '4급' }, ntsServiceKey: 'TEST-KEY-0000000000' };

async function newPage(width = 1280, height = 900) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  await ctx.route('https://api.odcloud.kr/**', (r) =>
    r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ status_code: 'OK', data: [{ b_no: '1234567890', b_stt: '계속사업자', b_stt_cd: '01', tax_type: '부가가치세 간이과세자' }, { b_no: '2345678901', b_stt: '계속사업자', b_stt_cd: '01', tax_type: '부가가치세 일반과세자' }] }) }),
  );
  await ctx.route(/googleapis\.com/, (r) => r.abort());
  const page = await ctx.newPage();
  await page.goto(`${base}/index.html`);
  await page.evaluate((s) => localStorage.setItem('sogaek:settings:v1', JSON.stringify(s)), SETTINGS);
  return page;
}
const drop = (page, sel, list) =>
  page.evaluate(
    ({ sel, list }) => {
      const dt = new DataTransfer();
      for (const [name, b] of list) dt.items.add(new File([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], name));
      const el = document.querySelector(sel);
      el.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
      el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    },
    { sel, list },
  );

// 처음 화면
{
  const p = await newPage();
  await p.goto(`${base}/index.html`);
  await p.waitForTimeout(500);
  await shot(p, '1-index');
  await p.context().close();
}
// 추산
const quoteFiles = [];
for (const f of ['2.1 견적서.pdf', '2.2 비교견적서.pdf', '3.사업자등록증.jpg', '4.통장사본.pdf']) quoteFiles.push([f, await b64(f)]);
for (const w of [1280, 900]) {
  const p = await newPage(w);
  await p.goto(`${base}/estimate.html`);
  await p.waitForFunction(() => window.__estimateReady);
  await p.waitForTimeout(600);
  if (w === 1280) await shot(p, '2-estimate-empty');
  await drop(p, '#drop', quoteFiles);
  await p.waitForFunction(() => window.__estimate.files.length === 4 && window.__estimate.files.every((f) => !f.busy), null, { timeout: 60000 });
  await p.waitForSelector('#review:not([hidden])');
  await p.waitForTimeout(1500);
  if (w === 1280) {
    await shot(p, '3-estimate-after-load');
    await p.evaluate(() => window.scrollTo(0, 0));
    await p.waitForTimeout(400);
    await shot(p, '3b-estimate-files');
    await shot(p, '4-estimate-full', { fullPage: true });
    await p.evaluate(() => document.querySelector('#gm-card')?.scrollIntoView());
    await p.waitForTimeout(400);
    await shot(p, '5-estimate-gongmun');
  } else {
    await p.evaluate(() => document.querySelector('#review')?.scrollIntoView());
    await p.waitForTimeout(300);
    await shot(p, '6-estimate-review-900px');
  }
  await p.context().close();
}
// 지급결의 (예전 건 폴더)
{
  const p = await newPage();
  await p.goto(`${base}/payment.html`);
  await p.waitForFunction(() => window.__paymentReady);
  const files = [];
  for (const [n, f] of [['산출기초조사서.xlsx', '1.산출기초조사서.xlsx'], ['견적서_가나건설.pdf', '2.1 견적서.pdf'], ['비교견적서_효성.pdf', '2.2 비교견적서.pdf'], ['사업자등록증.jpg', '3.사업자등록증.jpg'], ['통장사본.pdf', '4.통장사본.pdf'], ['세금계산서.pdf', '5.세금계산서.pdf']]) files.push([n, await b64(f)]);
  await p.evaluate(async (files) => {
    const E = encodeURIComponent;
    const D = decodeURIComponent;
    const wrapFile = (h, name) => ({ kind: 'file', name, async getFile() { const f = await h.getFile(); return new File([f], name, { type: f.type }); }, createWritable: () => h.createWritable() });
    const wrap = (d, name = d.name) => ({
      name: D(name),
      kind: 'directory',
      async getDirectoryHandle(n, o) { return wrap(await d.getDirectoryHandle(E(n), o), E(n)); },
      async getFileHandle(n, o) { return wrapFile(await d.getFileHandle(E(n), o), n); },
      async *entries() { for await (const [n, h] of d.entries()) yield [D(n), h.kind === 'directory' ? wrap(h, n) : wrapFile(h, D(n))]; },
      async removeEntry(n, o) { return d.removeEntry(E(n), o); },
      async queryPermission() { return 'granted'; },
      async requestPermission() { return 'granted'; },
    });
    const opfs = await navigator.storage.getDirectory();
    for await (const [n] of opfs.entries()) await opfs.removeEntry(n, { recursive: true });
    const root = wrap(opfs, '소액경비');
    const dir = await root.getDirectoryHandle('2026.08.10_2층 방화유리 교체', { create: true });
    window.showDirectoryPicker = async () => dir;
    for (const [name, b] of files) {
      const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await w.write(Uint8Array.from(atob(b), (c) => c.charCodeAt(0)));
      await w.close();
    }
  }, files);
  await p.click('#btn-pick-case');
  await p.waitForSelector('#tax-result .cmp', { timeout: 60000 });
  await p.waitForTimeout(800);
  await shot(p, '7-payment-full', { fullPage: true });
  await p.context().close();
}
// 사진대지
{
  const p = await newPage(1400);
  await p.goto(`${base}/photo-sheet.html`);
  await p.waitForTimeout(800);
  const photos = (await fs.readdir(path.join(root, 'test-output', 'photos')).catch(() => [])).filter((f) => /\.(jpg|png)$/.test(f)).slice(0, 5).map((f) => path.join(root, 'test-output', 'photos', f));
  if (photos.length) {
    await p.setInputFiles('input[type=file]', photos);
    await p.waitForTimeout(2500);
    await p.click('[data-act=autofill]').catch(() => {});
    await p.waitForTimeout(800);
  }
  await shot(p, '8-photo-sheet');
  await shot(p, '9-photo-sheet-full', { fullPage: true });
  await p.context().close();
}
// 설정
{
  const p = await newPage();
  await p.goto(`${base}/settings.html`);
  await p.waitForTimeout(1200);
  await shot(p, '10-settings', { fullPage: true });
  await p.context().close();
}
await browser.close();
server.close();
console.log(`saved → ${out}`);
