// 개발용: 추산 화면 자동 시험 (실제 Chromium, file://) — samples/ 예시 파일 필요
// 국세청 API 는 클라우드에서 접속이 안 되므로 가짜 응답으로 대신한다(회사 PC에서는 실제 API 사용).
// 사용: node build.mjs && node scripts/verify-estimate.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const XLSX = require('xlsx');
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const S = path.join(root, 'samples');
const out = path.join(root, 'test-output');
await fs.mkdir(out, { recursive: true });

let failed = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ` — ${extra}` : ''}`);
  if (!cond) failed++;
};

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1300, height: 1000 }, deviceScaleFactor: 1, acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && console.log('  [console]', m.text().slice(0, 300)));
page.on('dialog', (d) => d.accept());
let ntsCalls = 0;
await page.route('https://api.odcloud.kr/**', async (route) => {
  ntsCalls++;
  const body = JSON.parse(route.request().postData() || '{}');
  const data = (body.b_no || []).map((b) => ({ b_no: b, b_stt: '계속사업자', b_stt_cd: '01', tax_type: '부가가치세 일반과세자', tax_type_cd: '01', end_dt: '', utcc_yn: 'N' }));
  await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ status_code: 'OK', request_cnt: data.length, match_cnt: data.length, data }) });
});
// 실행 방식: 기본 file://, --http 이면 localhost 정적 서버 (폴더 저장 시험은 http 에서만: 시험용 OPFS 가 file:// 에서는 막힘)
const HTTP = process.argv.includes('--http');
let server = null;
let baseUrl = `file://${path.join(root, 'dist')}`;
if (HTTP) {
  const http = await import('node:http');
  server = http.createServer(async (req, res) => {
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
  baseUrl = `http://127.0.0.1:${server.address().port}`;
}
console.log(`[${HTTP ? 'http://localhost' : 'file://'}]`);
await page.goto(`${baseUrl}/estimate.html`);
await page.waitForFunction(() => window.__estimateReady);

// 작성자 정보
check('수신·국세청 키 칸 없음', !(await page.$('#i-recv')) && !(await page.$('#i-nts')));
await page.fill('#i-s-name', '홍길순');
await page.selectOption('#i-s-rank', '5급');
await page.fill('#i-c-name', '김갑동');
await page.selectOption('#i-c-rank', '2급');
// 이름만 써도 직급 자동: 조사자를 다른 사람으로 바꿨다가 다시 홍길순로 쓰면 5급이 돌아와야 함
await page.fill('#i-s-name', '김테스트');
await page.selectOption('#i-s-rank', '7급');
await page.fill('#i-s-name', '홍길순');
check('이름만 써도 기억한 직급 자동 입력', (await page.inputValue('#i-s-rank')) === '5급');
await page.fill('#i-s-name', '김테스트');
check('다른 사람도 기억', (await page.inputValue('#i-s-rank')) === '7급');
await page.fill('#i-s-name', '홍길순');
// 확인자는 새로고침해도 그대로 (고정)
await page.reload();
await page.waitForFunction(() => window.__estimateReady);
check('확인자 고정(새로고침 후 유지)', (await page.inputValue('#i-c-name')) === '김갑동' && (await page.inputValue('#i-c-rank')) === '2급');
check('조사자도 지난번 값 유지', (await page.inputValue('#i-s-name')) === '홍길순' && (await page.inputValue('#i-s-rank')) === '5급');

// 1) 서류 6개 한꺼번에 (비교업체를 먼저 넣어도 선정이 맞아야 함)
const files = ['2.2 비교견적서(다나전기).xlsx', '2.2 비교견적서.pdf', '2.1 견적서.pdf', '2.1 견적서(가나건설).xls', '3.사업자등록증.jpg', '4.통장사본.pdf'].map((f) => path.join(S, f));
// (Playwright 의 setInputFiles 는 한글 이름 파일을 넘기지 못함 → 브라우저 안에서 File 을 만들어 끌어다 놓기로 넣음)
const payload = await Promise.all(files.map(async (f) => ({ name: path.basename(f), b64: (await fs.readFile(f)).toString('base64') })));
await page.evaluate((list) => {
  const dt = new DataTransfer();
  for (const { name, b64 } of list) {
    const bin = atob(b64);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    dt.items.add(new File([u8], name));
  }
  const drop = document.querySelector('#drop');
  drop.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
  drop.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
}, payload);
await page.waitForFunction(() => window.__estimate.files.length === 6 && window.__estimate.files.every((f) => !f.busy), null, { timeout: 60000 });
await page.waitForSelector('#review:not([hidden])');
const kinds = await page.evaluate(() => window.__estimate.files.map((f) => [f.name, f.kind]));
check('종류 추정 (견적서 4 / 사업자등록증 / 통장사본)', JSON.stringify(kinds.map((k) => k[1])) === JSON.stringify(['quote', 'quote', 'quote', 'quote', 'bizreg', 'bank']), JSON.stringify(kinds.map((k) => k[1])));
let s = await page.evaluate(() => ({
  groups: window.__estimate.groups.map((g) => [g.primary.name, g.files.length]),
  sel: window.__estimate.model.선정.업체명,
  totals: [window.__estimate.model.소계, window.__estimate.model.부가세, window.__estimate.model.총계],
  rows: window.__estimate.rows.length,
  warns: window.__estimate.model.경고,
}));
check('업체별 묶기: 2개 업체, 숫자는 엑셀에서', JSON.stringify(s.groups) === JSON.stringify([['2.2 비교견적서(다나전기).xlsx', 2], ['2.1 견적서(가나건설).xls', 2]]), JSON.stringify(s.groups));
check('선정업체 = 가나건설 (총계가 낮음)', s.sel === '가나건설');
check('소계·부가세·총계', JSON.stringify(s.totals) === '[3733637,373363,4107000]', JSON.stringify(s.totals));
check('품목 16줄, 경고 없음', s.rows === 16 && s.warns.length === 0, JSON.stringify(s.warns));
const okMarks = await page.$$eval('.tot .c.ok', (els) => els.length);
check('검산 표시: 소계·부가세·총계 모두 견적서와 같음', okMarks === 3);
await page.screenshot({ path: path.join(out, 'estimate-review.png'), fullPage: true });

// 1-1) 화면 개선: 상태 칩·선정/비교 배지·체크리스트·진행 표시줄·빈 머리글 없음·줄 삭제 되돌리기
{
  const chips = await page.$$eval('#files .chip', (els) => els.map((e) => e.textContent));
  check('파일 상태 칩: 모두 읽음', chips.length === 6 && chips.every((c) => c === '읽음'), chips.join(','));
  const roles = await page.$$eval('#files .role', (els) => els.map((e) => e.textContent).sort().join(','));
  check('견적서에 선정·비교 배지(업체별 2개씩)', roles === '비교,비교,선정,선정', roles);
  check('필요 서류 체크리스트 4개 모두 ✔', (await page.$$eval('#checklist li.ok', (els) => els.length)) === 4);
  const heads = await page.$$eval('#items thead th', (els) => els.map((e) => e.textContent.trim()));
  check('표 머리글에 빈 칸 없음', heads.every(Boolean) && heads.at(-1) === '삭제', heads.join('|'));
  const stepsDone = await page.$$eval('#steps a.done', (els) => els.map((e) => e.dataset.step));
  check('진행 표시줄: ① ② 완료 표시', stepsDone.includes('1') && stepsDone.includes('2'), stepsDone.join(','));
  await page.click('#items tr[data-i="0"] [data-delrow]');
  check('줄 삭제 → 15줄 + 되돌리기 알림', (await page.evaluate(() => window.__estimate.rows.length)) === 15 && (await page.isVisible('.toast-act')));
  await page.click('.toast-act');
  check('되돌리기 → 원래 자리로', (await page.evaluate(() => [window.__estimate.rows.length, window.__estimate.rows[0].규격].join())) === '16,900*900*1.5T');
}

// 2) 표 고치기: 수량 바꾸면 금액·합계가 즉시 바뀌고, 되돌리면 원래대로
const qty = '#items tr[data-i="0"] input[data-f="수량"]';
await page.fill(qty, '2');
let changed = await page.evaluate(() => [window.__estimate.model.rows[0].금액, window.__estimate.model.항목합계]);
check('표 수정 → 금액 즉시 반영', changed[0] === 722000, JSON.stringify(changed));
await page.fill(qty, '1');

// 2-1) 공문 텍스트: 초안 → 예시 공문 내용으로 고쳐 쓰면 예시와 같은 글
await page.waitForSelector('#gm-card:not([hidden])');
const draft = await page.inputValue('#gm-out');
const dlg = [];
page.on('dialog', (d) => dlg.push(d.message()));
check('빈 은행·계좌 칸 빨간 테두리', (await page.$('#gm-bank.need')) && (await page.$('#gm-account.need')) && !(await page.$('#gm-holder.need')));
check('빈 계좌 → "계좌이체(, …)" 대신 자리표시', draft.includes('계좌이체([은행] [계좌번호], ') && !/계좌이체\(\s*,/.test(draft));
await page.click('#btn-gm-copy');
check('빈 계좌로 [복사] → 경고 확인창', dlg.some((m) => m.includes('은행·계좌번호 칸이 비어 있습니다')), dlg.join(' / '));
check('공문 초안 자동 채움', draft.startsWith('제목: 소액경비집행(STS 누수유도)') && draft.includes('STS 누수유도를 진행하고') && draft.includes('금4,107,000원(금사백일십만칠천원)') && draft.includes('     ① STS 유도판'), draft.split('\n').slice(0, 3).join(' / '));
await page.fill('#gm-title', '시험시설 유도배수판설치 등 보수 작업');
await page.fill('#gm-purpose', '시험시설 누수 유도배수판 설치 공사를 진행하고, 시설물 보수를 통해 시민 안전사고를 예방하고자');
await page.fill('#gm-work', '장비반입구 유도배수판 2차 보강 설치\n2층 체험관, 3층 복도 천장 누수 유도배수판 설치\n부출입구 경사면 단차 보수 작업\n2층 외벽 탈거된 유리창 재 고정 작업');
await page.fill('#gm-bank', '국민은행');
await page.fill('#gm-account', '000000-00-000000');
await page.fill('#gm-holder', '홍길동');
const gm = await page.inputValue('#gm-out');
const GM_EXPECTED = ['제목: 소액경비집행(시험시설 유도배수판설치 등 보수 작업)', '1. 시험본부-123(`26.01.02)「2026년 시험시설 유지관리 계획」관련입니다.', '2. 위 호와 관련하여 시험시설 누수 유도배수판 설치 공사를 진행하고, 시설물 보수를 통해 시민 안전사고를 예방하고자 아래와 같이 소액경비 집행하고자 합니다.', '  가. 건    명 : 시험시설 유도배수판설치 등 보수 작업', '  나. 보수내용', '     ① 장비반입구 유도배수판 2차 보강 설치', '     ② 2층 체험관, 3층 복도 천장 누수 유도배수판 설치', '     ③ 부출입구 경사면 단차 보수 작업', '     ④ 2층 외벽 탈거된 유리창 재 고정 작업', '  다. 소요예산 : 금4,107,000원(금사백일십만칠천원)', '  라. 예산과목 : 시험시설, 대행사업비, 수선유지비, 수선유지비(기타수선유지비)', '  마. 집행방법 : 계좌이체(국민은행 000000-00-000000, 홍길동(가나건설))', '', '붙임  1. 산출기초조사서 및 견적서 각 1부', '      2. 사업자 등록증, 통장사본 각 1부.  끝.'].join('\n');
check('공문 텍스트 = 예시 공문 형식 (계좌만 가짜)', gm === GM_EXPECTED, gm === GM_EXPECTED ? '' : gm.split('\n').find((l, i) => l !== GM_EXPECTED.split('\n')[i]));
{
  const ref = await page.inputValue('#gm-ref');
  const work = await page.inputValue('#gm-work');
  await page.fill('#gm-ref', '');
  await page.fill('#gm-work', '손상된 유리 해체 및 철거 후 접합유리 설치');
  await page.fill('#gm-purpose', '건물 내 손상된 유리창 교체 보수를 통해 시민 안전사고를 예방하고자합니다.');
  await page.fill('#gm-holder', '홍길동(가나건설)');
  const t = (await page.inputValue('#gm-out')).split('\n');
  check('공문: 관련근거 없으면 한 문단', t[1] === '건물 내 손상된 유리창 교체 보수를 통해 시민 안전사고를 예방하고자 아래와 같이 소액경비 집행하고자 합니다.', t[1]);
  check('공문: 보수내용 1개면 한 줄', t.includes('  나. 보수내용 : 손상된 유리 해체 및 철거 후 접합유리 설치'));
  check('공문: 예금주에 상호 중복 안 됨', t.some((l) => l.endsWith(', 홍길동(가나건설))')));
  await page.fill('#gm-account', '00000000000000');
  await page.dispatchEvent('#gm-account', 'change');
  check('국민은행 계좌 하이픈 자동', (await page.inputValue('#gm-account')) === '000000-00-000000');
  const shown = await page.$('#gm-bank-view:not([hidden]) canvas');
  check('공문 칸 옆 통장사본 보기', !!shown);
  await page.fill('#gm-ref', ref);
  await page.fill('#gm-work', work.split('\n').length > 1 ? work : '장비반입구 유도배수판 2차 보강 설치\n2층 체험관, 3층 복도 천장 누수 유도배수판 설치\n부출입구 경사면 단차 보수 작업\n2층 외벽 탈거된 유리창 재 고정 작업');
  await page.fill('#gm-purpose', '시험시설 누수 유도배수판 설치 공사를 진행하고, 시설물 보수를 통해 시민 안전사고를 예방하고자');
  await page.fill('#gm-holder', '홍길동');
}
const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('sogaek:settings:v1')).vendors?.['1234567890']);
await page.locator('#gm-card').screenshot({ path: path.join(out, 'estimate-gongmun.png') });
check('업체 계좌 저장(다음에 자동)', saved?.계좌번호 === '000000-00-000000' && saved?.예금주 === '홍길동');

// 2-2) 업체 관리: [이 업체 정보 저장] → 다음 건에서 업체 정보·계좌·서류 자동
check('업체 저장 상자 없음(설정에서 관리)', !(await page.$('#btn-reg-save')) && !(await page.$('#reg-status')));
// 추산 서류를 저장(ZIP)하면 업체 관리에 자동 저장
await page.click('#btn-zip');
await page.waitForFunction(() => window.__lastZip, null, { timeout: 60000 });
await page.waitForFunction(() => JSON.parse(localStorage.getItem('sogaek:settings:v1')).vendors?.['1234567890']?.대표자 === '박을동', null, { timeout: 10000 });
await page.evaluate(() => (window.__lastZip = null));
const reg = await page.evaluate(async () => {
  const v = JSON.parse(localStorage.getItem('sogaek:settings:v1')).vendors['1234567890'];
  const db = await new Promise((r) => { const q = indexedDB.open('sogaek'); q.onsuccess = () => r(q.result); });
  const keys = await new Promise((r) => { const q = db.transaction('vendorFiles').objectStore('vendorFiles').getAllKeys(); q.onsuccess = () => r(q.result); });
  db.close();
  return { v, keys };
});
check('업체 저장: 정보·계좌·서류 2개', reg.v.상호 === '가나건설' && reg.v.대표자 === '박을동' && reg.v.계좌번호 === '000000-00-000000' && JSON.stringify(reg.keys.sort()) === JSON.stringify(['1234567890:bank', '1234567890:bizreg']), JSON.stringify(reg));
{
  // 새 건: 견적서만 넣어도 계좌·사업자등록증·통장사본이 자동으로
  const p4 = await ctx.newPage();
  p4.on('pageerror', (e) => errors.push(e.message));
  await p4.goto(`${baseUrl}/estimate.html`);
  await p4.waitForFunction(() => window.__estimateReady);
  const quotesOnly = payload.filter((x) => /견적/.test(x.name));
  await p4.evaluate((list) => {
    const dt = new DataTransfer();
    for (const { name, b64 } of list) dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name));
    document.querySelector('#drop').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, quotesOnly);
  await p4.waitForFunction(() => window.__estimate.files.filter((f) => f.registryBno).length === 2, null, { timeout: 60000 });
  check('다음 건: 사업자등록증·통장사본 자동 첨부', (await p4.evaluate(() => window.__estimate.files.filter((f) => f.registryBno).map((f) => f.kind).sort().join(','))) === 'bank,bizreg');
  check('다음 건: 계좌 자동', (await p4.inputValue('#gm-account')) === '000000-00-000000' && (await p4.inputValue('#gm-bank')) === '국민은행');
  check('다음 건: 등록된 업체 표시', (await p4.textContent('#vendors')).includes('등록된 업체'));
  const plan4 = await p4.$$eval('#sv-list li', (els) => els.map((e) => e.textContent).join(' | '));
  check('다음 건: 저장 목록에 3·4번 (저장된 파일)', /3\.사업자등록증\.pdf.*업체 관리에 저장된 파일/.test(plan4) && /4\.통장사본\.pdf.*업체 관리에 저장된 파일/.test(plan4));
  await p4.waitForSelector('#gm-bank-view:not([hidden]) canvas', { timeout: 20000 });
  // 자동으로 붙은 서류를 빼면 다시 붙지 않음
  const bizId = await p4.evaluate(() => window.__estimate.files.find((f) => f.registryBno && f.kind === 'bizreg').id);
  await p4.click(`.file[data-id="${bizId}"] [data-del]`);
  await p4.waitForTimeout(500);
  check('자동 첨부 서류를 빼면 다시 안 붙음', (await p4.evaluate(() => window.__estimate.files.filter((f) => f.registryBno).length)) === 1);
  await p4.close();
}

// 3) 국세청 상태조회 (가짜 응답)
await page.click('#btn-nts');
// 저장된 키가 없으면 처음 한 번만 묻는 칸이 뜸
await page.waitForSelector('#nts-key-box:not([hidden])');
await page.fill('#nts-key-once', 'TEST-KEY');
await page.click('#btn-nts-key');
await page.waitForFunction(() => document.querySelectorAll('#nts-result canvas').length === 2, null, { timeout: 20000 });
check('인증키 저장 후 입력 칸 안 보임', !(await page.isVisible('#nts-key-box')));
check('4번 칸: 내려받기·미리보기·참고용 PDF 버튼 없음', !(await page.$('#btn-xlsx')) && !(await page.$('#btn-preview')) && !(await page.$('#btn-pdf')) && !(await page.$('#sv-pdf')));
await page.waitForFunction(() => document.querySelectorAll('#nts-result canvas').length === 2, null, { timeout: 20000 });
check('상태조회 1회 요청으로 두 업체', ntsCalls === 1, `${ntsCalls}회`);
const ntsText = await page.$$eval('#nts-result .t', (els) => els.map((e) => e.textContent));
check('상태 문구', ntsText.every((t) => t.includes('부가가치세 일반과세자 입니다.')), ntsText.join(' / '));

// 4) PDF 미리보기 → 엑셀·PDF 바이트
// 작성 날짜: 기본은 오늘(사용자 요청) → 예시와 비교하려고 예시 날짜로 바꿔 넣음
const todayIso = await page.evaluate(() => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; });
check('작성 날짜 기본값 = 오늘', (await page.inputValue('#i-date')) === todayIso, await page.inputValue('#i-date'));
await page.fill('#i-date', '2026-07-27');
await page.dispatchEvent('#i-date', 'input');
await page.evaluate(async () => {
  window.__lastXlsx = await window.__buildXlsx();
});
const b64 = (name) =>
  page.evaluate((name) => {
    const u8 = window[name];
    let s2 = '';
    for (let i = 0; i < u8.length; i += 0x8000) s2 += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s2);
  }, name);
const xlsx = Buffer.from(await b64('__lastXlsx'), 'base64');
await fs.writeFile(path.join(out, 'browser-estimate.xlsx'), xlsx);

// 5) 예시 산출기초조사서와 칸 비교 (품목 16줄 A~H, 머리·아래쪽 문구)
const ws = XLSX.read(xlsx, { type: 'buffer' }).Sheets['가격산출조사서'];
const ex = XLSX.readFile(path.join(S, '1.산출기초조사서.xlsx')).Sheets['가격산출조사서'];
let diff = [];
for (let r = 10; r <= 25; r++) {
  for (const c of 'ABCDEFGH') {
    const a = ws[`${c}${r}`]?.v;
    const b = ex[`${c}${r}`]?.v;
    const same = typeof b === 'number' ? Math.abs(a - b) < 1e-6 : String(a ?? '').replace(/\s/g, '') === String(b ?? '').replace(/\s/g, '');
    if (!same) diff.push(`${c}${r}: ${a} ≠ ${b}`);
  }
}
for (const [g, e] of [['A4', 'A4'], ['A5', 'A5'], ['E9', 'E9'], ['F9', 'F9'], ['A28', 'A28'], ['E30', 'E30'], ['A33', 'A33'], ['A35', 'A35'], ['A37', 'A37'], ['A38', 'A38'], ['A39', 'A39'], ['A41', 'A41']]) {
  if (ws[g]?.v !== ex[e]?.v) diff.push(`${g}(${ws[g]?.v}) ≠ 예시 ${e}(${ex[e]?.v})`);
}
check('브라우저에서 만든 엑셀 = 예시 산출기초조사서 (품목 128칸 + 문구 12칸, 같은 위치)', diff.length === 0, diff.slice(0, 5).join(' | '));
check('합계 칸 (예시와 같은 H28·H29·G30)', ws.H28?.v === 3733637 && ws.H29?.v === 373363 && ws.G30?.v === 4107000);
check('상태조회 그림 교체됨', (await (await import('jszip')).default.loadAsync(xlsx).then((z) => z.file('xl/media/image1.png').async('uint8array'))).length > 5000);
if (HTTP) {
// 6) 폴더 저장 — 폴더 선택 창 대신 브라우저 내부 저장공간(OPFS)을 돌려주도록 바꿔 끼움
await page.keyboard.press('Escape');
await page.click('.overlay [data-close]').catch(() => {});
// (시험용 크롬의 OPFS 는 한글 파일 이름을 못 받음 → 이름을 바꿔 넣는 포장. 실제 윈도우 폴더는 회사 PC 환경점검에서 한글 이름 저장 확인)
await page.evaluate(() => {
  const wrap = (d) => ({
    name: d.name,
    kind: 'directory',
    async getDirectoryHandle(n, o) { return wrap(await d.getDirectoryHandle(encodeURIComponent(n), o)); },
    async getFileHandle(n, o) { return d.getFileHandle(encodeURIComponent(n), o); },
    async queryPermission() { return 'granted'; },
    async requestPermission() { return 'granted'; },
  });
  window.showDirectoryPicker = async () => wrap(await navigator.storage.getDirectory());
});
check('폴더 이름 자동 (날짜_건명)', (await page.inputValue('#sv-folder')) === '2026.07.27_시험시설 유도배수판설치 등 보수 작업', await page.inputValue('#sv-folder'));
const planNames = await page.$$eval('#sv-list li .n', (els) => els.map((e) => e.textContent.replace(/^[✔✘] /, '')));
check('저장 계획 목록', JSON.stringify(planNames) === JSON.stringify(['1.산출기초조사서.xlsx', '2.1 견적서.pdf', '2.2 비교견적서.pdf', '3.사업자등록증.pdf', '4.통장사본.pdf', '공문.txt', '건정보.json']), planNames.join(', '));
let dialogs = 0;
page.removeAllListeners('dialog');
page.on('dialog', (d) => {
  dialogs++;
  d.accept();
});
await page.click('#btn-save');
await page.waitForSelector('#sv-result .sv-ok', { timeout: 30000 }).catch(async () => {
  console.log('  저장 결과 없음. 알림:', await page.$$eval('.toast', (els) => els.map((e) => e.textContent)));
});
const folderSaved = await page.evaluate(async () => {
  const root = await navigator.storage.getDirectory();
  const E = encodeURIComponent;
  const d0 = await (await root.getDirectoryHandle(E('2026.07.27_시험시설 유도배수판설치 등 보수 작업'))).getDirectoryHandle(E('추산'));
  const d = { getFileHandle: (n) => d0.getFileHandle(E(n)) };
  const out = {};
  for await (const [enc, h] of d0.entries()) {
    const name = decodeURIComponent(enc);
    const f = await h.getFile();
    const head = new Uint8Array(await f.slice(0, 4).arrayBuffer());
    out[name] = { size: f.size, head: String.fromCharCode(...head) };
  }
  const info = JSON.parse(await (await (await d.getFileHandle('건정보.json')).getFile()).text());
  const txt = new Uint8Array(await (await (await d.getFileHandle('공문.txt')).getFile()).arrayBuffer());
  return { out, info: { 총계: info.산출기초조사서.총계, 선정: info.선정업체.업체명, 비교: info.비교업체.업체명, 줄: info.산출기초조사서.줄.length, 계좌: info.공문.계좌.계좌번호, 조사자: info.작성자.조사자.성명, 상태: info.선정업체.상태조회?.문구 }, bom: [...txt.slice(0, 3)], crlf: new TextDecoder().decode(txt).includes('\r\n') };
});
check('폴더에 7개 파일 저장', Object.keys(folderSaved.out).length === 7, Object.keys(folderSaved.out).join(', '));
check('사업자등록증(그림) → PDF 변환', folderSaved.out['3.사업자등록증.pdf']?.head === '%PDF' && folderSaved.out['3.사업자등록증.pdf'].size > 30000, JSON.stringify(folderSaved.out['3.사업자등록증.pdf']));
check('견적서는 받은 PDF 그대로', folderSaved.out['2.1 견적서.pdf']?.size === (await fs.stat(path.join(S, '2.1 견적서.pdf'))).size && folderSaved.out['2.2 비교견적서.pdf']?.size === (await fs.stat(path.join(S, '2.2 비교견적서.pdf'))).size);
check('산출기초조사서 엑셀', folderSaved.out['1.산출기초조사서.xlsx']?.head === 'PK\u0003\u0004');
check('건정보.json 내용', folderSaved.info.총계 === 4107000 && folderSaved.info.선정 === '가나건설' && folderSaved.info.비교 === '다나전기' && folderSaved.info.줄 === 16 && folderSaved.info.계좌 === '000000-00-000000' && folderSaved.info.조사자 === '홍길순' && /일반과세자/.test(folderSaved.info.상태), JSON.stringify(folderSaved.info));
check('공문.txt 메모장 호환(BOM·CRLF)', JSON.stringify(folderSaved.bom) === '[239,187,191]' && folderSaved.crlf);
// 같은 폴더에 다시 저장 → 덮어쓰기 확인 질문
await page.evaluate(() => (document.querySelector('#sv-result').innerHTML = ''));
await page.click('#btn-save');
await page.waitForSelector('#sv-result .sv-ok', { timeout: 60000 });
{
  const rc = await page.evaluate(() => JSON.parse(localStorage.getItem('sogaek:settings:v1')).recentCases || {});
  const c = rc['2026.07.27_시험시설 유도배수판설치 등 보수 작업'];
  check('저장하면 처음 화면 "진행 중인 건"에 기록(계좌 입력됨 → 추산 완료)', Object.keys(rc).length <= 5 && c?.상태 === '추산 완료' && c.업체 === '가나건설' && c.총계 === 4107000, JSON.stringify(c));
}
check('두 번째 저장 시 덮어쓰기 확인', dialogs === 1, `${dialogs}번`);
// ZIP
await page.click('#btn-zip');
await page.waitForFunction(() => window.__lastZip, null, { timeout: 60000 });
const zipB64 = await page.evaluate(async () => {
  const u8 = new Uint8Array(await window.__lastZip.arrayBuffer());
  let s2 = '';
  for (let i = 0; i < u8.length; i += 0x8000) s2 += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s2);
});
const JSZip = (await import('jszip')).default;
const zz = await JSZip.loadAsync(Buffer.from(zipB64, 'base64'));
const zipNames = Object.keys(zz.files).filter((n) => !n.endsWith('/'));
check('ZIP: 같은 폴더 구조·7개 파일', zipNames.length === 7 && zipNames.every((n) => n.startsWith('2026.07.27_시험시설 유도배수판설치 등 보수 작업/추산/')), zipNames.slice(0, 2).join(', '));

// 7) 엑셀로만 받은 견적서(태안 xls + 효성 xlsx, PDF 없음) → 앱이 PDF 로 바꿔 저장
const p3 = await ctx.newPage();
p3.on('pageerror', (e) => errors.push(e.message));
p3.on('dialog', (d) => d.accept());
await p3.route('https://api.odcloud.kr/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ status_code: 'OK', data: [] }) }));
await p3.goto(`${baseUrl}/estimate.html`);
await p3.waitForFunction(() => window.__estimateReady);
const excelOnly = await Promise.all(['2.1 견적서(가나건설).xls', '2.2 비교견적서(다나전기).xlsx', '3.사업자등록증.jpg', '4.통장사본.pdf'].map(async (f) => ({ name: f, b64: (await fs.readFile(path.join(S, f))).toString('base64') })));
await p3.evaluate((list) => {
  const dt = new DataTransfer();
  for (const { name, b64 } of list) dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name));
  document.querySelector('#drop').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
}, excelOnly);
await p3.waitForSelector('#save-card:not([hidden])', { timeout: 60000 });
await p3.waitForFunction(() => document.querySelector('#btn-nts').textContent === '다시 조회', null, { timeout: 20000 });
check('인증키가 있으면 견적서 인식 직후 상태조회 자동 실행', (await p3.textContent('#nts-msg')).includes('자동'), await p3.textContent('#nts-msg'));
const plan3 = await p3.$$eval('#sv-list li', (els) => els.map((e) => e.textContent));
check('엑셀만 받은 견적서 → "PDF로 변환" 계획', plan3.some((t) => t.includes('2.1 견적서.pdf') && t.includes('PDF로 변환')) && plan3.some((t) => t.includes('2.2 비교견적서.pdf') && t.includes('PDF로 변환')), plan3.slice(1, 3).join(' / '));
await p3.click('#sv-list [data-pv="1"]');
await p3.waitForSelector('.overlay iframe', { timeout: 60000 });
check('변환 미리보기', await p3.evaluate(() => window.__lastQuotePdf?.length > 20000));
await p3.click('.overlay [data-close]');
await p3.evaluate(() => {
  const wrap = (d) => ({
    name: d.name,
    kind: 'directory',
    async getDirectoryHandle(n, o) { return wrap(await d.getDirectoryHandle(encodeURIComponent(n), o)); },
    async getFileHandle(n, o) { return d.getFileHandle(encodeURIComponent(n), o); },
    async queryPermission() { return 'granted'; },
    async requestPermission() { return 'granted'; },
  });
  window.showDirectoryPicker = async () => wrap(await navigator.storage.getDirectory());
});
await p3.fill('#sv-folder', '엑셀견적시험');
await p3.dispatchEvent('#sv-folder', 'input');
await p3.click('#btn-save');
await p3.waitForSelector('#sv-result .sv-ok', { timeout: 120000 });
const conv = await p3.evaluate(async () => {
  const E = encodeURIComponent;
  const root = await navigator.storage.getDirectory();
  const d = await (await root.getDirectoryHandle(E('엑셀견적시험'))).getDirectoryHandle(E('추산'));
  const out = {};
  for (const n of ['2.1 견적서.pdf', '2.2 비교견적서.pdf']) {
    const f = await (await d.getFileHandle(E(n))).getFile();
    const u8 = new Uint8Array(await f.arrayBuffer());
    let s2 = '';
    for (let i = 0; i < u8.length; i += 0x8000) s2 += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    out[n] = btoa(s2);
  }
  return out;
});
const { execFileSync } = await import('node:child_process');
for (const [n, b] of Object.entries(conv)) {
  const f = path.join(out, `converted-${n}`);
  await fs.writeFile(f, Buffer.from(b, 'base64'));
  const txt = execFileSync('pdftotext', ['-layout', f, '-']).toString();
  const want = n.startsWith('2.1') ? ['見', '一金', '가나건설', '4,107,000', '361,000'] : ['見', '다나전기', '4,488,000', '370,000'];
  check(`변환된 ${n}: PDF·글자(한자 포함)`, Buffer.from(b, 'base64').slice(0, 4).toString() === '%PDF' && want.every((w) => txt.includes(w)), want.filter((w) => !txt.includes(w)).join(','));
}

}
check('페이지 오류 없음', errors.length === 0, errors.join(' | '));

await page.keyboard.press('Escape');
await page.click('.overlay [data-close]', { timeout: 3000 }).catch(() => {});
await page.evaluate(() => window.scrollTo(0, 0));
const shot = await browser.newContext({ viewport: { width: 1300, height: 1000 }, deviceScaleFactor: 2 });
await shot.close();
await browser.close();
server?.close();
console.log(failed ? `\n${failed}개 실패` : '\n모두 통과');
process.exit(failed ? 1 : 0);
