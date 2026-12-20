// 개발용: xlsx → PDF (브라우저와 같은 모듈을 Node 에서 실행)
// 사용: node scripts/render-sheet.mjs 입력.xlsx 출력.pdf
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
globalThis.DOMParser = DOMParser;
globalThis.XMLSerializer = XMLSerializer;
const require = createRequire(import.meta.url);
const ExcelJS = require('exceljs');
const { renderSheetToPdf } = await import('../src/shared/sheet-pdf.js');
const F = new URL('../node_modules/pretendard/dist/public/static/alternative/', import.meta.url).pathname;
const [src, dst] = process.argv.slice(2);
const out = await renderSheetToPdf(new Uint8Array(fs.readFileSync(src)), {
  ExcelJS,
  fonts: {
    regular: new Uint8Array(fs.readFileSync(`${F}Pretendard-Regular.ttf`)),
    bold: new Uint8Array(fs.readFileSync(`${F}Pretendard-Bold.ttf`)),
    fallback: new Uint8Array(fs.readFileSync(new URL('../build-cache/NotoSansKR-Hanja.subset.ttf', import.meta.url))),
  },
  title: '산출기초조사서',
});
fs.writeFileSync(dst, out);
console.log(dst, out.length, 'bytes');
