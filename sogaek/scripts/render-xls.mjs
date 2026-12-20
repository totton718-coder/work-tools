// 개발용: xls → PDF (브라우저와 같은 모듈을 Node 에서 실행)
// 사용: node scripts/render-xls.mjs 입력.xls 출력.pdf
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
globalThis.DOMParser = DOMParser;
globalThis.XMLSerializer = XMLSerializer;
const require = createRequire(import.meta.url);
const XLSX = require('xlsx');
const { modelFromXls } = await import('../src/shared/xls-model.js');
const { renderModelToPdf } = await import('../src/shared/sheet-pdf.js');
const F = new URL('../build-cache/', import.meta.url).pathname;
const [src, dst] = process.argv.slice(2);
const model = await modelFromXls(XLSX, new Uint8Array(fs.readFileSync(src)));
console.log('area', JSON.stringify(model.area), 'images', model.images.map((i) => `${i.ext}:${i.bytes.length}@${i.tl.col},${i.tl.row}`).join(' '), 'lines', model.lines.length, 'setup', JSON.stringify(model.pageSetup));
const out = await renderModelToPdf(model, {
  fonts: { regular: fs.readFileSync(`${F}Pretendard-Regular.subset.ttf`), bold: fs.readFileSync(`${F}Pretendard-Bold.subset.ttf`), fallback: fs.readFileSync(`${F}NotoSansKR-Hanja.subset.ttf`) },
  title: '견적서',
});
fs.writeFileSync(dst, out);
console.log(dst, out.length, 'bytes');
