// 개발용: 환경 점검 화면 자동 시험 (file:// 와 http://localhost). 이 개발 환경은 외부망이 막혀 있어
// 로그인 연동 서버·국세청 항목은 "끝까지 진행되는지"만 본다.
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const dist = path.join(root, 'dist');
let failed = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ` — ${extra}` : ''}`);
  if (!cond) failed++;
};

const server = http.createServer(async (req, res) => {
  try {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const data = await fs.readFile(path.join(dist, p));
    res.writeHead(200, { 'Content-Type': p.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/javascript' });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch();

for (const [label, url, key] of [
  ['file://', `file://${path.join(dist, 'env-check.html')}`, null],
  ['http', `http://127.0.0.1:${server.address().port}/env-check.html`, 'TEST-KEY'],
]) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url);
  if (key) {
    await page.evaluate((k) => localStorage.setItem('sogaek:settings:v1', JSON.stringify({ ntsServiceKey: k })), key);
    await page.reload();
  }
  await page.waitForFunction(() => window.__envAutoDone, null, { timeout: 90_000 });
  const r = await page.evaluate(() => window.__envResults);
  console.log(`[${label}]`);
  for (const [id, v] of Object.entries(r)) console.log(`   ${id.padEnd(8)} ${v.status.padEnd(4)} ${v.detail.split('\n')[0]}`);
  check(`${label}: 브라우저·저장 공간·폴더 기능 성공`, r.browser.status === 'ok' && r.storage.status === 'ok' && r['fs-api'].status === 'ok');
  check(`${label}: 로그인 서버·국세청 항목 끝까지 진행`, !['run', 'wait'].includes(r.cloud.status) && !['run', 'wait'].includes(r.nts.status));
  check(`${label}: 인증키 없으면 안내`, key ? true : r.nts.status === 'warn');
  const report = await page.inputValue('#report');
  check(`${label}: 결과 복사 텍스트에 인증키 없음`, !key || !report.includes(key));
  check(`${label}: 화면 오류 없음`, !errors.length, errors.join(' | '));
  await page.close();
}
await browser.close();
server.close();
console.log(failed ? `\n${failed}개 실패` : '\n모두 통과');
process.exit(failed ? 1 : 0);
