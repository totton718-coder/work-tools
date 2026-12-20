// 산출기초조사서 생성 시험
// 1) 예시 견적서 2개(samples/) → 생성 → 사람이 만든 예시 산출기초조사서와 숫자 비교 (예시 파일이 있을 때만)
// 2) 품목 수가 양식(17줄)보다 적을 때/많을 때 줄 삭제·추가 후에도 합계 수식·위치가 맞는지 (항상 실행)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { parseQuoteFile } from '../src/estimate/quote-load.js';
import { buildEstimate, supplyForTotal } from '../src/estimate/estimate-model.js';
import { fillEstimateTemplate } from '../src/estimate/estimate-xlsx.js';

globalThis.DOMParser = DOMParser;
globalThis.XMLSerializer = XMLSerializer;
const require = createRequire(import.meta.url);
const XLSX = require('xlsx');
const root = new URL('../', import.meta.url).pathname;
const S = `${root}samples/`;
const OUT = `${root}test-output/`;
fs.mkdirSync(OUT, { recursive: true });
const TEMPLATE = new Uint8Array(fs.readFileSync(`${root}templates/estimate-template.xlsx`));
const has = (f) => fs.existsSync(S + f);
const INFO = { 부서명: '시험관리소', 조사자: { 직급: '5급', 성명: '홍길순' }, 확인자: { 직급: '2급', 성명: '김갑동' } };

const sheetOf = (bytes) => {
  const wb = XLSX.read(bytes, { type: 'array', cellFormula: true });
  return { ws: wb.Sheets[wb.SheetNames[0]], wb };
};
const v = (ws, ref) => ws[ref]?.v;
const f = (ws, ref) => ws[ref]?.f;

test('예시 견적서 → 산출기초조사서: 예시와 숫자 일치', { skip: !has('2.1 견적서(가나건설).xls') || !has('1.산출기초조사서.xlsx') }, async () => {
  const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const load = (file) => parseQuoteFile(file, new Uint8Array(fs.readFileSync(S + file)), { XLSX, pdfjsLib });
  // 일부러 비교업체를 먼저 넣어도 총계가 낮은 가나건설이 선정되어야 함
  const qB = await load('2.2 비교견적서(다나전기).xlsx');
  const qA = await load('2.1 견적서(가나건설).xls');
  const model = buildEstimate(qB, qA, { ...INFO, 날짜: qA.견적일자 });
  assert.equal(model.선정.업체명, '가나건설');
  assert.deepEqual(model.경고, []);
  assert.equal(model.절사, -438);
  assert.equal(model.소계, 3733637); // 견적서·세금계산서와 동일 (사용자 결정)
  assert.equal(model.부가세, 373363);
  assert.equal(model.총계, 4107000);

  const out = await fillEstimateTemplate(TEMPLATE, model);
  fs.writeFileSync(`${OUT}estimate-from-samples.xlsx`, out);
  const { ws } = sheetOf(out);
  const ex = XLSX.readFile(S + '1.산출기초조사서.xlsx').Sheets['가격산출조사서'];

  // 품목 16줄: 예시와 칸마다 같아야 함 (A~H)
  for (let r = 10; r <= 25; r++) {
    for (const c of 'ABCDEFGH') {
      const want = v(ex, `${c}${r}`);
      const got = v(ws, `${c}${r}`);
      if (typeof want === 'number') assert.ok(Math.abs(got - want) < 1e-6, `${c}${r}: ${got} ≠ ${want}`);
      else assert.equal(String(got ?? '').replace(/\s/g, ''), String(want ?? '').replace(/\s/g, ''), `${c}${r}`);
    }
  }
  for (const ref of ['A4', 'E9', 'F9', 'A1', 'A8', 'G8', 'H6']) assert.equal(v(ws, ref), v(ex, ref), ref);
  // 품목 16개 → 양식 17줄 중 26행은 빈 줄로 유지 → 아래쪽 위치가 원래 양식과 같음
  for (const c of 'ABCDEFGH') assert.equal(v(ws, `${c}26`), undefined, `${c}26 빈 줄`);
  assert.equal(f(ws, 'H28'), 'ROUND(SUM(H10:H27)-438,0)');
  assert.equal(v(ws, 'H28'), 3733637);
  assert.equal(f(ws, 'H29'), 'ROUNDDOWN(H28*0.1,0)');
  assert.equal(v(ws, 'H29'), 373363);
  assert.equal(f(ws, 'G30'), 'SUM(H28:H29)');
  assert.equal(v(ws, 'G30'), 4107000);
  assert.equal(v(ws, 'A5'), '금사백일십만칠천원(금4,107,000원)');
  assert.equal(v(ws, 'A5'), v(ex, 'A5'));
  // 아래쪽은 예시와 같은 칸
  for (const ref of ['A28', 'A29', 'A30', 'E30', 'A32', 'A33', 'A35', 'A37', 'A38', 'A39', 'A41']) assert.equal(v(ws, ref), v(ex, ref), ref);
});

function fakeQuote(name, n, unit) {
  const 항목 = Array.from({ length: n }, (_, i) => ({ 품명: `품목${i + 1}`, 규격: `${i}T`, 단위: 'EA', 수량: i + 1, 단가: unit + i * 1000, 금액: (unit + i * 1000) * (i + 1), 경비: false }));
  const sum = 항목.reduce((s, x) => s + x.금액, 0);
  // 실제 견적서처럼: 총계를 1,000원 미만 절사 → 그에 맞는 공급가액
  const 공급가액 = supplyForTotal(Math.floor((sum + Math.floor(sum / 10)) / 1000) * 1000);
  return { 업체명: name, 항목, 공급가액, 부가세: Math.floor(공급가액 / 10), 총계: 공급가액 + Math.floor(공급가액 / 10), 견적일자: '2026-11-05' };
}

for (const n of [3, 17, 25]) {
  test(`품목 ${n}개: ${n > 17 ? '줄 추가' : '빈 줄 유지(양식 그대로)'} 후 위치·수식`, async () => {
    const model = buildEstimate(fakeQuote('가업체', n, 10000), fakeQuote('나업체', n, 12000), { ...INFO, 날짜: '2026-11-05' });
    const out = await fillEstimateTemplate(TEMPLATE, model);
    fs.writeFileSync(`${OUT}estimate-${n}items.xlsx`, out);
    const { ws, wb } = sheetOf(out);
    const d = Math.max(0, n - 17);
    const last = 9 + n;
    assert.equal(v(ws, `A${last}`), `품목${n}`);
    assert.equal(v(ws, `A${last + 1}`), undefined, '품목 다음 줄은 빈 줄(또는 간격 줄)');
    assert.equal(f(ws, `H${28 + d}`), `ROUND(SUM(H10:H${27 + d})${model.절사 ? (model.절사 > 0 ? '+' : '') + model.절사 : ''},0)`);
    assert.equal(v(ws, `H${28 + d}`), model.소계);
    assert.equal(v(ws, `G${30 + d}`), model.총계);
    assert.match(v(ws, `A${28 + d}`), /소\s*계/);
    assert.match(v(ws, `A${41 + d}`), /재무관/);
    assert.equal(v(ws, `A${33 + d}`), '- 가업체');
    // 병합·인쇄영역도 같이 이동
    assert.ok((ws['!merges'] || []).some((m) => m.s.r === 29 + d && m.s.c === 6 && m.e.c === 7), 'G:H 총계 병합');
    const pa = wb.Workbook.Names.find((x) => x.Name === '_xlnm.Print_Area');
    assert.match(pa.Ref, new RegExp(`\\$H\\$${41 + d}$`));
    assert.equal(model.총계 % 1000, 0);
  });
}
