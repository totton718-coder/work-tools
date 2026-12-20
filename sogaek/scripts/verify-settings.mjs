// 개발용: 설정 화면 + 전체 오류 안내 자동 시험 (실제 Chromium, file://)
// 사용: node build.mjs && node scripts/verify-settings.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(root, 'test-output');
const url = (p) => `file://${path.join(root, 'dist', p)}`;
let failed = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ` — ${extra}` : ''}`);
  if (!cond) failed++;
};
const KEY = 'sogaek:settings:v1';

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1200, height: 1000 }, acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => d.accept());
await page.route('https://api.odcloud.kr/**', (route) =>
  route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ status_code: 'OK', data: [{ b_no: '1048300469', b_stt: '계속사업자', b_stt_cd: '01', tax_type: '부가가치세 일반과세자' }] }) }),
);
await page.goto(url('settings.html'));
await page.evaluate(
  (KEY) =>
    localStorage.setItem(
      KEY,
      JSON.stringify({ ntsServiceKey: 'SECRET-KEY-1234', vendors: { 1234567890: { 상호: '가나건설', 은행: '국민은행', 계좌번호: '000000-00-000000', 예금주: '홍길동' } }, people: { 홍길순: '5급' } }),
    ),
  KEY,
);
await page.reload();
await page.waitForFunction(() => window.__settingsReady);
const S = () => page.evaluate((KEY) => JSON.parse(localStorage.getItem(KEY) || '{}'), KEY);

check('공통 상단바: 처음·추산·지급결의·사진대지·설정, 현재 화면(설정) 강조', (await page.$$eval('.appnav a', (a) => a.map((x) => x.textContent))).join(',') === '처음,추산,지급결의,사진대지,설정' && (await page.textContent('.appnav a.on')) === '설정' && (await page.textContent('.appbar .brand')).endsWith('소액경비 서류') && (await page.textContent('.appbar .logo')) === '결');
check('설정 바로가기 탭 6개', (await page.$$eval('#sec-tabs a', (a) => a.map((x) => x.textContent))).join(',') === '계정,작성자,업체,목록,파일 이름,백업');
check('저장된 인증키는 가려서 표시', (await page.textContent('#nts-state')).includes('SECR…') && !(await page.content()).includes('SECRET-KEY-1234'));

// 작성자
await page.fill('#s-dept', '시험관리소');
await page.fill('#s-c-name', '김갑동');
await page.dispatchEvent('#s-c-name', 'change');
await page.selectOption('#s-c-rank', '2급');
let s = await S();
check('확인자 저장 + 사람 목록에 기억', s.checkerName === '김갑동' && s.checkerRank === '2급' && s.people.김갑동 === '2급' && s.people.홍길순 === '5급');
check('사람 목록 표', (await page.$$('#people tr[data-person]')).length === 2);

// 업체 관리: 표 → [수정] → 계좌 고치고 저장
await page.click('#vendors tr[data-vendor="1234567890"] [data-edit-vendor]');
await page.waitForSelector('#v-editor:not([hidden])');
check('업체 수정 창: 저장된 값', (await page.inputValue('#v-editor [data-vf="상호"]')) === '가나건설' && (await page.inputValue('#v-editor [data-vf="예금주"]')) === '홍길동');
await page.fill('#v-editor [data-vf="계좌번호"]', '111111-11-111111');
await page.fill('#v-editor [data-vf="주소"]', '경기도 부천시 지양로162번길 10');
await page.click('#btn-v-save');
await page.waitForSelector('#v-editor', { state: 'hidden' });
s = await S();
check('업체 계좌·주소 수정 저장', s.vendors['1234567890'].계좌번호 === '111111-11-111111' && s.vendors['1234567890'].주소.startsWith('경기도') && s.vendors['1234567890'].예금주 === '홍길동');
// 새 업체 등록 + 서류 파일(끌어다 놓기)
await page.click('#btn-v-new');
await page.fill('#v-editor [data-vf="상호"]', '다나전기');
await page.fill('#v-editor [data-vf="사업자등록번호"]', '234-56-78901');
await page.fill('#v-editor [data-vf="은행"]', '신한은행');
await page.fill('#v-editor [data-vf="계좌번호"]', '110-000-000000');
const pdfB64 = (await fs.readFile(path.join(root, 'samples', '4.통장사본.pdf'))).toString('base64');
const jpgB64 = (await fs.readFile(path.join(root, 'samples', '3.사업자등록증.jpg'))).toString('base64');
await page.evaluate(({ pdfB64, jpgB64 }) => {
  const dt = new DataTransfer();
  dt.items.add(new File([Uint8Array.from(atob(pdfB64), (c) => c.charCodeAt(0))], '효성_통장사본.pdf'));
  dt.items.add(new File([Uint8Array.from(atob(jpgB64), (c) => c.charCodeAt(0))], '효성_사업자등록증.jpg'));
  document.querySelector('#v-editor').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
}, { pdfB64, jpgB64 });
await page.waitForFunction(() => document.querySelector('#v-editor .v-file[data-kind="bank"] .v-fname').textContent.includes('효성_통장사본.pdf'));
await page.click('#btn-v-save');
await page.waitForSelector('#v-editor', { state: 'hidden' });
await page.waitForFunction(() => document.querySelectorAll('#vendors tr[data-vendor]').length === 2);
const vrow = await page.textContent('#vendors tr[data-vendor="2345678901"]');
check('새 업체 등록 + 서류 2개 저장', vrow.includes('다나전기') && vrow.includes('✔ 사업자등록증') && vrow.includes('✔ 통장사본'), vrow.replace(/\s+/g, ' '));

// 자주 쓰는 목록
await page.fill('#s-refs', '근거A「계획A」\n근거B「계획B」');
await page.dispatchEvent('#s-refs', 'change');
s = await S();
check('관련근거 목록 저장(한 줄에 하나)', JSON.stringify(s.refBases) === JSON.stringify(['근거A「계획A」', '근거B「계획B」']));

// 파일 이름
await page.fill('input[data-name="photoSheet"]', '6.사진대지(작업)');
await page.dispatchEvent('input[data-name="photoSheet"]', 'change');
await page.fill('input[data-name="taxInvoice"]', '5.세금/계산서');
await page.dispatchEvent('input[data-name="taxInvoice"]', 'change');
s = await S();
check('파일 이름 바꾸기 + 못 쓰는 글자 거부', s.fileNames?.photoSheet === '6.사진대지(작업)' && !s.fileNames?.taxInvoice && (await page.inputValue('input[data-name="taxInvoice"]')) === '5.세금계산서');

// 인증키: 화면을 열면 저장된 키로 한 번 조회해 확인(가짜 응답)
await page.waitForFunction(() => /인증 완료/.test(document.querySelector('#nts-pill').textContent), null, { timeout: 15000 });
check('인증키: "✔ 인증 완료" 표시, 입력칸 숨김', (await page.isVisible('#nts-done')) && (await page.isHidden('#nts-edit')));
await page.click('#btn-nts-change');
check('[키 바꾸기] → 입력칸', await page.isVisible('#s-nts'));
await page.click('#btn-nts-cancel');
check('[취소] → 다시 인증 완료 표시', (await page.isVisible('#nts-done')) && (await page.isHidden('#nts-edit')));

// 내보내기
const dl = async () => {
  const [d] = await Promise.all([page.waitForEvent('download'), page.click('#btn-export')]);
  return JSON.parse(await fs.readFile(await d.path(), 'utf8'));
};
const exp2 = await dl();
check('내보내기: 인증키·업체·서류 모두 포함', exp2.종류 === '소액경비 설정' && exp2.설정.ntsServiceKey === 'SECRET-KEY-1234' && exp2.설정.vendors['1234567890'] && exp2.설정.checkerName === '김갑동' && exp2.업체서류?.['2345678901']?.bank?.name === '효성_통장사본.pdf');
const expFile = path.join(out, 'settings-export.json');
await fs.writeFile(expFile, JSON.stringify(exp2));

// 모두 지우기 → 가져오기
await page.click('#btn-clear');
s = await S();
check('모든 설정 지우기', Object.keys(s).length === 0);
await page.setInputFiles('#import-file', expFile);
await page.waitForFunction((KEY) => JSON.parse(localStorage.getItem(KEY) || '{}').checkerName === '김갑동', KEY, { timeout: 10000 });
s = await S();
check('가져오기로 복원', s.vendors['1234567890'].계좌번호 === '111111-11-111111' && s.fileNames.photoSheet === '6.사진대지(작업)' && s.ntsServiceKey === 'SECRET-KEY-1234' && s.refBases.length === 2);
await page.waitForFunction(() => document.querySelector('#vendors tr[data-vendor="2345678901"]')?.textContent.includes('✔ 통장사본'), null, { timeout: 10000 });
check('가져오기로 업체 서류 파일도 복원', true);

// 다른 화면에 반영: 추산 화면 작성자 정보
await page.goto(url('estimate.html'));
await page.waitForFunction(() => window.__estimateReady);
check('추산 화면에 설정 반영(확인자)', (await page.inputValue('#i-c-name')) === '김갑동' && (await page.inputValue('#i-c-rank')) === '2급');

// 전체 오류 안내
await page.evaluate(() => setTimeout(() => { throw new Error('시험용 오류'); }, 0));
await page.evaluate(() => { Promise.reject(new Error('시험용 거부')); });
await page.waitForTimeout(500);
const toasts = await page.$$eval('.toast', (els) => els.map((e) => e.textContent));
check('예상 못한 오류 → 한국어 안내', toasts.some((t) => t.includes('예상하지 못한 오류') && t.includes('시험용 오류')) && toasts.some((t) => t.includes('시험용 거부')), toasts.join(' / ').slice(0, 160));
// 앱 파일이 빠진 경우
const tmp = path.join(out, 'missing-asset.html');
await fs.writeFile(tmp, `<!doctype html><meta charset=utf-8><link rel=stylesheet href="../dist/assets/base.css"><script src="../dist/assets/errors.js"></script><script src="../dist/assets/없는파일.js"></script><p>x`);
const p2 = await ctx.newPage();
await p2.goto(`file://${tmp}`);
await p2.waitForTimeout(500);
check('앱 파일 빠짐 안내', (await p2.$$eval('.toast', (els) => els.map((e) => e.textContent))).some((t) => t.includes('불러오지 못했습니다') && t.includes('통째로 복사')));
await page.screenshot({ path: path.join(out, 'settings-toasts.png') });
const p3 = await ctx.newPage();
await p3.goto(url('settings.html'));
await p3.waitForFunction(() => window.__settingsReady);
await p3.screenshot({ path: path.join(out, 'settings.png'), fullPage: true });

check('페이지 오류 없음(시험용 오류 제외)', errors.filter((e) => !e.includes('시험용')).length === 0, errors.join(' | '));
await browser.close();
console.log(failed ? `\n${failed}개 실패` : '\n모두 통과');
process.exit(failed ? 1 : 0);
