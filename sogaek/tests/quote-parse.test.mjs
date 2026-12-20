// 견적서 인식 시험 — samples/ 의 실제 예시 파일이 있을 때만 실행 (깃에는 예시 파일 없음)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { parseQuoteFile } from '../src/estimate/quote-load.js';

const require = createRequire(import.meta.url);
const XLSX = require('xlsx');
const S = new URL('../samples/', import.meta.url).pathname;
const has = (f) => fs.existsSync(S + f);
const load = async (f) => {
  const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  return parseQuoteFile(f, new Uint8Array(fs.readFileSync(S + f)), { XLSX, pdfjsLib });
};

// 기준값: 예시 산출기초조사서(사람이 작성)의 E열(선정업체 단가)·F열(비교업체 단가), 10~25행
function expected() {
  const ws = XLSX.readFile(S + '1.산출기초조사서.xlsx').Sheets['가격산출조사서'];
  const rows = [];
  for (let r = 10; r <= 25; r++) {
    const v = (c) => ws[`${c}${r}`]?.v;
    rows.push({ 품명: v('A'), 규격: v('B') ?? '', 단위: v('C') ?? '', 수량: v('D'), E: v('E'), F: v('F') });
  }
  return rows;
}
const norm = (s) => String(s ?? '').replace(/[\s.]/g, '').toLowerCase();

const FILES = [
  ['2.1 견적서(가나건설).xls', 'E', { 업체명: '가나건설', 사업자등록번호: '123-45-67890', 대표자: '박을동', 공급가액: 3733637, 부가세: 373363, 총계: 4107000, 절사: -438 }],
  ['2.1 견적서.pdf', 'E', { 업체명: '가나건설', 사업자등록번호: '123-45-67890', 대표자: '박을동', 공급가액: 3733637, 부가세: 373363, 총계: 4107000, 절사: -438 }],
  ['2.2 비교견적서(다나전기).xlsx', 'F', { 업체명: '다나전기', 사업자등록번호: '234-56-78901', 대표자: '최병동', 절사: -201 }],
  ['2.2 비교견적서.pdf', 'F', { 업체명: '다나전기', 사업자등록번호: '234-56-78901', 대표자: '최병동', 공급가액: 4080000, 부가세: 408000, 총계: 4488000, 절사: -201 }],
];

for (const [file, col, meta] of FILES) {
  test(`견적서 인식: ${file}`, { skip: !has(file) || !has('1.산출기초조사서.xlsx') }, async () => {
    const q = await load(file);
    assert.deepEqual(q.경고, []);
    for (const [k, v] of Object.entries(meta)) assert.equal(q[k], v, k);
    assert.equal(q.건명, 'STS 누수유도');
    assert.equal(q.견적일자, '2026-07-27');
    const exp = expected();
    assert.equal(q.항목.length, exp.length, '항목 수');
    exp.forEach((e, i) => {
      const it = q.항목[i];
      // 산출기초조사서의 품명·규격·단위·수량은 선정업체(E열) 것 → 비교업체는 품명·단가만 대조
      assert.equal(norm(it.품명), norm(e.품명), `${i + 10}행 품명`);
      if (col === 'E') {
        assert.equal(norm(it.규격), norm(e.규격), `${i + 10}행 규격`);
        assert.equal(norm(it.단위), norm(e.단위), `${i + 10}행 단위`);
        assert.equal(it.수량, e.수량, `${i + 10}행 수량`);
      }
      assert.equal(Math.trunc(it.단가), e[col], `${i + 10}행 단가(${col}열)`);
    });
  });
}
