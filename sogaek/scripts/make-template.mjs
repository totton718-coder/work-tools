// 개발용: 예시 산출기초조사서(samples/)에서 개인·문서추적 정보를 지운 "깨끗한 양식" 만들기
// 사용: node scripts/make-template.mjs samples/1.산출기초조사서.xlsx templates/estimate-template.xlsx
// 지우는 것: 품목·업체명·조사자/확인자 이름·날짜 값, 사업자 조회 캡처 그림(흰 그림으로), 공유문자열 중 안 쓰는 것,
//           문서보안(Fasoo) 추적 ID(docProps/custom.xml), 작성자 폴더 경로(absPath), 작성자 이름, 프린터 설정
import fs from 'node:fs';
import zlib from 'node:zlib';
import JSZip from 'jszip';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
globalThis.DOMParser = DOMParser;
globalThis.XMLSerializer = XMLSerializer;
const { parseXml, serializeXml, els, el, children, SheetEditor } = await import('../src/shared/ooxml.js');

const [src, dst] = process.argv.slice(2);
const zip = await JSZip.loadAsync(fs.readFileSync(src));
const read = async (p) => parseXml(await zip.file(p).async('string'));
const write = (p, d) => zip.file(p, serializeXml(d));
const removeNode = (n) => n.parentNode.removeChild(n);

// 1) 시트 값 지우기
const sheet = await read('xl/worksheets/sheet1.xml');
const sh = new SheetEditor(sheet);
const blank = [];
for (let r = 10; r <= 26; r++) for (const c of 'ABCDEF') blank.push(`${c}${r}`);
blank.push('E9', 'F9', 'A33', 'A35', 'A37', 'A38', 'A39');
for (const ref of blank) {
  const c = sh.cell(ref, false);
  if (c) sh.clear(c);
}
for (let r = 10; r <= 27; r++) for (const c of 'GH') { const x = sh.cell(`${c}${r}`, false); if (x) for (const v of children(x, 'v')) removeNode(v); }
// 프린터 설정 연결 제거
const ps = el(sheet, 'pageSetup');
if (ps) ps.removeAttribute('r:id');
for (const a of [...(ps ? [ps] : [])]) for (let i = a.attributes.length - 1; i >= 0; i--) if (a.attributes[i].localName === 'id') a.removeAttribute(a.attributes[i].name);
write('xl/worksheets/sheet1.xml', sheet);

// 2) 안 쓰는 공유문자열 비우기 (지운 셀의 이름·업체명 등이 남지 않게)
const used = new Set();
for (const c of els(sheet, 'c')) if (c.getAttribute('t') === 's') used.add(Number(children(c, 'v')[0]?.textContent));
const sst = await read('xl/sharedStrings.xml');
children(el(sst, 'sst'), 'si').forEach((si, i) => {
  if (used.has(i)) return;
  while (si.firstChild) si.removeChild(si.firstChild);
  const t = sst.createElementNS('http://schemas.openxmlformats.org/spreadsheetml/2006/main', 't');
  si.appendChild(t);
});
write('xl/sharedStrings.xml', sst);

// 3) 프린터 설정 파일, 문서보안 추적 정보(custom.xml) 제거
zip.remove('xl/printerSettings/printerSettings1.bin');
zip.remove('docProps/custom.xml');
const srels = await read('xl/worksheets/_rels/sheet1.xml.rels');
for (const r of els(srels, 'Relationship')) if (/printerSettings/.test(r.getAttribute('Type'))) removeNode(r);
write('xl/worksheets/_rels/sheet1.xml.rels', srels);
const rootRels = await read('_rels/.rels');
for (const r of els(rootRels, 'Relationship')) if (/custom-properties/.test(r.getAttribute('Type'))) removeNode(r);
write('_rels/.rels', rootRels);
const ct = await read('[Content_Types].xml');
for (const o of els(ct, 'Override')) if (/custom\.xml|printerSettings/.test(o.getAttribute('PartName'))) removeNode(o);
for (const d of els(ct, 'Default')) if (d.getAttribute('Extension') === 'bin') removeNode(d);
write('[Content_Types].xml', ct);

// 4) 작성자·폴더 경로
const core = await read('docProps/core.xml');
for (const tag of ['creator', 'lastModifiedBy']) { const n = el(core, tag); if (n) { while (n.firstChild) n.removeChild(n.firstChild); } }
const lp = el(core, 'lastPrinted'); if (lp) removeNode(lp);
write('docProps/core.xml', core);
const wb = await read('xl/workbook.xml');
for (const n of els(wb, 'AlternateContent')) removeNode(n); // absPath(작성자 PC 폴더 경로)
write('xl/workbook.xml', wb);

// 5) 사업자 조회 캡처 그림 → 같은 크기의 흰 그림
function whitePng(w, h) {
  const crc = (buf) => { let c, crcT = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; } let x = 0xffffffff; for (const b of buf) x = crcT[(x ^ b) & 0xff] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0; // 8bit 회색조
  const raw = Buffer.alloc((w + 1) * h, 255); for (let y = 0; y < h; y++) raw[y * (w + 1)] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
for (const f of ['xl/media/image1.png', 'xl/media/image2.png']) {
  const b = await zip.file(f).async('nodebuffer');
  zip.file(f, whitePng(b.readUInt32BE(16), b.readUInt32BE(20)));
}

fs.writeFileSync(dst, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
console.log('저장:', dst, fs.statSync(dst).size, 'bytes');
