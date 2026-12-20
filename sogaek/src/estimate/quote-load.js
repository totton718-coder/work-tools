// 견적서 파일(PDF / xls / xlsx) → 줄 목록 → 정규화된 견적
// 라이브러리는 바깥에서 넣어 준다(브라우저 번들과 Node 시험 공용).
import { linesFromPdfItems, linesFromGrid, parseQuoteLines } from './quote-parse.js';

export const isPdf = (name) => /\.pdf$/i.test(name);
export const isSheet = (name) => /\.(xlsx|xlsm|xls)$/i.test(name);

/** 엑셀: 머리글이 있는 첫 시트 사용 */
export function parseQuoteWorkbook(XLSX, bytes) {
  const wb = XLSX.read(bytes, { type: 'array', cellDates: false });
  let first = null;
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    const grid = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: true });
    const q = parseQuoteLines(linesFromGrid(grid, ws['!merges'] || []));
    q.원본 = { 형식: 'excel', 시트: name };
    if (q.항목.length) return q;
    first ||= q;
  }
  return first;
}

/** PDF: 모든 쪽의 글자를 위→아래 순서로 이어서 해석 */
export async function parseQuotePdf(pdfjsLib, bytes) {
  const task = pdfjsLib.getDocument({ data: bytes.slice(), verbosity: 0 });
  const doc = await task.promise;
  const lines = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const pageLines = linesFromPdfItems(tc.items);
    for (const l of pageLines) lines.push({ ...l, y: l.y - p * 100000 });
  }
  const q = parseQuoteLines(lines);
  q.원본 = { 형식: 'pdf', 쪽수: doc.numPages, 글자수: lines.reduce((s, l) => s + l.tokens.length, 0) };
  if (!lines.length) q.경고 = ['이 PDF에는 글자 정보가 없습니다(스캔본). 내용을 직접 입력해 주세요.'];
  await task.destroy();
  return q;
}

export async function parseQuoteFile(name, bytes, { XLSX, pdfjsLib }) {
  if (isPdf(name)) return parseQuotePdf(pdfjsLib, bytes);
  if (isSheet(name)) return parseQuoteWorkbook(XLSX, bytes);
  throw new Error('견적서는 PDF 또는 엑셀(xls, xlsx) 파일이어야 합니다.');
}
