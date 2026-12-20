// 개발용: 로그인 연동(Firebase) 자동 시험 — 로컬 Firebase 에뮬레이터 + 브라우저 창 2개(=PC 2대)
// 준비: firebase emulators:start --only auth,firestore --project demo-sogaek  (이 폴더에서, firestore.rules 적용)
// 사용: node build.mjs && node scripts/verify-cloud.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const KEY = 'sogaek:settings:v1';
const PROJECT = 'demo-sogaek';
const AUTH = 'http://127.0.0.1:9099';
const FS = 'http://127.0.0.1:8080';
let failed = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ` — ${extra}` : ''}`);
  if (!cond) failed++;
};

// 에뮬레이터 비우기 + 계정 2개
await fetch(`${FS}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
await fetch(`${AUTH}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
async function signUp(email) {
  const r = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'test-pw-1234', returnSecureToken: true }) });
  return (await r.json()).localId;
}
await signUp('a@test.kr');
const uidB = await signUp('b@test.kr');

// dist 를 localhost 로 (실제 사이트처럼 https 대신 http)
const server = http.createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const data = await fs.readFile(path.join(root, 'dist', p));
    const type = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(p)] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch();
const errors = [];
async function pc(name) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 1000 } });
  await ctx.addInitScript((p) => (window.__SOGAEK_EMULATOR = { auth: 'http://127.0.0.1:9099', host: '127.0.0.1', port: 8080, projectId: p }), PROJECT);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('dialog', (d) => d.accept());
  return page;
}
const S = (page) => page.evaluate((KEY) => JSON.parse(localStorage.getItem(KEY) || '{}'), KEY);
const waitText = (page, sel, re, timeout = 20000) =>
  page.waitForFunction(([s, src]) => new RegExp(src).test(document.querySelector(s)?.textContent || ''), [sel, re.source], { timeout }).then(() => page.textContent(sel));
const idbFile = (page, key) =>
  page.evaluate(async (key) => {
    const db = await new Promise((res) => (indexedDB.open('sogaek').onsuccess = (e) => res(e.target.result)));
    const v = await new Promise((res) => (db.transaction('vendorFiles').objectStore('vendorFiles').get(key).onsuccess = (e) => res(e.target.result)));
    if (!v) return null;
    const h = await crypto.subtle.digest('SHA-256', v.bytes);
    return { name: v.name, size: v.bytes.length, hash: [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('') };
  }, key);
async function login(page, email, pw = 'test-pw-1234') {
  await page.fill('#cloud-email', email);
  await page.fill('#cloud-pw', pw);
  await page.click('#btn-cloud-login');
}

// 큰 통장사본(1.5MB, 여러 조각으로 저장되는지) + 작은 사업자등록증
const big = crypto.randomBytes(1_500_000);
const bigHash = crypto.createHash('sha256').update(big).digest('hex');
const small = Buffer.from('%PDF-1.4 사업자등록증');

// ── PC1: 쓰던 PC ──
const p1 = await pc('PC1');
await p1.goto(`${base}/settings.html`);
await p1.evaluate(
  async ({ KEY, big, small }) => {
    localStorage.setItem(KEY, JSON.stringify({ dept: '시험관리소', checkerName: '김갑동', checkerRank: '2급', ntsServiceKey: 'SECRET-KEY-1234', geminiModel: 'pc1-only', people: { 홍길순: '5급' }, vendors: { 1234567890: { 상호: '가나건설', 계좌번호: '000000-00-000000' } } }));
    const db = await new Promise((res) => {
      const r = indexedDB.open('sogaek', 3);
      r.onupgradeneeded = () => ['handles', 'photos', 'kv', 'vendorFiles'].forEach((s) => r.result.createObjectStore(s));
      r.onsuccess = () => res(r.result);
    });
    const u8 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    await new Promise((res) => {
      const t = db.transaction('vendorFiles', 'readwrite');
      t.objectStore('vendorFiles').put({ name: '통장사본.pdf', bytes: u8(big), savedAt: '2026-01-05T00:00:00.000Z' }, '1234567890:bank');
      t.objectStore('vendorFiles').put({ name: '사업자등록증.jpg', bytes: u8(small), savedAt: '2026-01-05T00:00:00.000Z' }, '1234567890:bizreg');
      t.oncomplete = res;
    });
    db.close();
  },
  { KEY, big: big.toString('base64'), small: small.toString('base64') },
);
await p1.goto(`${base}/estimate.html`);
await p1.waitForSelector('.sync-bar:not([hidden])');
await p1.screenshot({ path: path.join(root, 'test-output', 'cloud-bar.png'), clip: { x: 0, y: 0, width: 1200, height: 260 } });
check('로그인 전: 추산 화면 위쪽에 로그인 안내 띠', (await p1.textContent('.sync-bar')).includes('로그인하면'));
await p1.goto(`${base}/settings.html`);
await p1.waitForFunction(() => window.__settingsReady);
check('설정 화면에도 같은 안내 띠, 상단바에 "로그인 안 됨"', (await p1.isVisible('.sync-bar')) && (await p1.textContent('#sync-state')).includes('로그인 안 됨'));
await login(p1, 'a@test.kr', 'wrong-password');
check('틀린 비밀번호 → 한국어 안내', (await waitText(p1, '#cloud-msg', /맞지 않습니다|못했습니다/)).includes('맞지 않습니다'));
await login(p1, 'a@test.kr');
let m = await waitText(p1, '.toasts', /연동했습니다|되지 않았습니다/);
check('PC1 로그인 → 올림(서류 2개)', m.includes('2개 올림'), m);
await (await p1.$('#cloud-card')).screenshot({ path: path.join(root, 'test-output', 'cloud-card.png') });
check('로그인 상태 표시', (await p1.isVisible('#cloud-in')) && (await p1.textContent('#cloud-user')) === 'a@test.kr' && (await p1.isHidden('.sync-bar')));
check('위쪽 "연동됨"', (await p1.textContent('.sync-state')).includes('연동됨'));

// ── PC2: 새 PC ──
const p2 = await pc('PC2');
await p2.goto(`${base}/photo-sheet.html`);
await p2.waitForSelector('.sync-bar:not([hidden])');
await p2.click('.sync-bar button');
await p2.reload();
await p2.waitForTimeout(1500);
check('"나중에"는 기억(다시 열어도 띠 안 뜸)', await p2.isHidden('.sync-bar'));
await p2.goto(`${base}/settings.html`);
await p2.waitForFunction(() => window.__settingsReady);
await login(p2, 'a@test.kr');
m = await waitText(p2, '.toasts', /연동했습니다|되지 않았습니다/);
check('PC2 로그인 → 받음(서류 2개)', m.includes('받았습니다') && m.includes('2개 받음'), m);
const s2 = await S(p2);
check('PC2: 인증키·작성자·사람·업체 받음, AI 설정은 안 옴', s2.ntsServiceKey === 'SECRET-KEY-1234' && s2.checkerName === '김갑동' && s2.people.홍길순 === '5급' && s2.vendors['1234567890'].계좌번호 === '000000-00-000000' && !s2.geminiModel);
const f2 = await idbFile(p2, '1234567890:bank');
check('PC2: 1.5MB 통장사본 그대로(조각 저장·복원)', f2?.hash === bigHash && f2.name === '통장사본.pdf', JSON.stringify(f2 && { size: f2.size }));
check('PC2: 인증키 입력칸 대신 등록 표시', (await p2.isVisible('#nts-done')) && (await p2.isHidden('#nts-edit')));
check('PC2 화면도 바뀜', (await p2.textContent('#nts-state')).includes('SECR…') && (await p2.textContent('#vendors')).includes('✔ 통장사본'));

// 보안 규칙: 다른 계정 데이터는 못 읽음
const denied = await p2.evaluate(async (uid) => {
  try {
    await window.__SOGAEK_CLOUD.readDoc(uid);
    return 'read-ok';
  } catch (e) {
    return e.code || e.message;
  }
}, uidB);
check('보안 규칙: 다른 계정 데이터 읽기 거부', denied === 'permission-denied', denied);

// ── PC2에서 고침 → 자동 올림 → PC1 다시 열면 받음(로그인 유지) ──
await p2.fill('#s-dept', '새부서');
await p2.waitForTimeout(400);
await p2.waitForFunction(() => /연동됨/.test(document.querySelector('.sync-state').textContent));
const t0 = Date.now();
let remote;
while (Date.now() - t0 < 15000) {
  remote = await p2.evaluate(async () => window.__SOGAEK_CLOUD.readDoc(window.__SOGAEK_CLOUD.user().uid));
  if (remote?.설정?.dept === '새부서') break;
  await new Promise((r) => setTimeout(r, 400));
}
check('PC2에서 고치면 자동으로 클라우드에 반영', remote?.설정?.dept === '새부서');
await p1.goto(`${base}/estimate.html`);
await p1.waitForFunction(() => window.__estimateReady);
await p1.waitForFunction(() => /연동됨/.test(document.querySelector('.sync-state')?.textContent || ''), null, { timeout: 20000 });
check('PC1 추산 화면 열면 자동 맞춤(로그인 유지)', (await S(p1)).dept === '새부서' && (await p1.inputValue('#i-dept')) === '새부서');

// ── PC1에서 업체 삭제 → PC2에서 사라짐 + 클라우드 서류 삭제 ──
await p1.goto(`${base}/settings.html`);
await p1.waitForFunction(() => window.__settingsReady);
await p1.click('#vendors tr[data-vendor="1234567890"] [data-edit-vendor]');
await p1.click('#btn-v-delete');
const t1 = Date.now();
let gone;
while (Date.now() - t1 < 15000) {
  gone = await p1.evaluate(async () => {
    const C = window.__SOGAEK_CLOUD;
    const d = await C.readDoc(C.user().uid);
    return !d.설정.vendors['1234567890'] && !(await C.getFile(C.user().uid, '1234567890:bank')) && !(await C.getFile(C.user().uid, '1234567890:bizreg'));
  });
  if (gone) break;
  await new Promise((r) => setTimeout(r, 400));
}
check('PC1 업체 삭제 → 클라우드 정보·서류도 삭제', gone);
await p2.click('#btn-cloud-now');
await p2.waitForFunction((KEY) => !JSON.parse(localStorage.getItem(KEY)).vendors['1234567890'], KEY, { timeout: 15000 });
check('PC2: 지운 업체·서류 사라짐', !(await S(p2)).vendors['1234567890'] && !(await idbFile(p2, '1234567890:bank')));

// ── 로그아웃 ──
await p2.click('#btn-cloud-logout');
await p2.waitForSelector('#cloud-out:not([hidden])');
check('로그아웃해도 이 PC 설정은 남음', (await S(p2)).ntsServiceKey === 'SECRET-KEY-1234');

for (const pg of ['payment.html', 'index.html']) await p1.goto(`${base}/${pg}`);
await p1.waitForTimeout(800);
check('화면 오류 없음', !errors.length, errors.join(' | '));
await browser.close();
server.close();
console.log(failed ? `\n${failed}개 실패` : '\n모두 통과');
process.exit(failed ? 1 : 0);
