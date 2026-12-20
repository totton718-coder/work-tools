import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseTaxInvoicePdf, compareTaxInvoice } from '../src/payment/tax-invoice.js';

const F = `${new URL('../samples/', import.meta.url).pathname}5.세금계산서.pdf`;
test('세금계산서 읽기 (예시)', { skip: !fs.existsSync(F) }, async () => {
  const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const t = await parseTaxInvoicePdf(pdfjsLib, new Uint8Array(fs.readFileSync(F)));
  assert.deepEqual(t.경고, []);
  assert.equal(t.공급자등록번호, '123-45-67890');
  assert.equal(t.공급받는자등록번호, '104-83-00469');
  assert.equal(t.공급자상호, '가나건설');
  assert.equal(t.작성일자, '2026-07-31');
  assert.equal(t.공급가액, 3733637);
  assert.equal(t.세액, 373363);
  assert.equal(t.합계금액, 4107000);
  assert.match(t.승인번호, /^20260731-/);
  const caseInfo = { 선정업체: { 사업자등록번호: '123-45-67890' }, 산출기초조사서: { 소계: 3733637, 부가세: 373363, 총계: 4107000 } };
  assert.ok(compareTaxInvoice(t, caseInfo).every((r) => r.일치));
  const bad = compareTaxInvoice({ ...t, 합계금액: 4107001 }, caseInfo);
  assert.equal(bad.find((r) => r.항목 === '합계금액').일치, false);
});
