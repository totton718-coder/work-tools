// 전자세금계산서(국세청 홈택스 출력 PDF) 읽기 + 추산 금액과 대조
// 화면 배치: 왼쪽 = 공급자, 오른쪽 = 공급받는자 → 같은 줄의 등록번호를 x 위치로 구분
import { linesFromPdfItems, parseNum } from '../estimate/quote-parse.js';

const BNO = /(\d{3})\s*-\s*(\d{2})\s*-\s*(\d{5})/;
const lineText = (l) => l.tokens.map((t) => t.text).join(' ');
const nums = (l) => l.tokens.map((t) => ({ x: t.x, n: parseNum(t.text) })).filter((v) => v.n !== null && Math.abs(v.n) >= 10);

export function parseTaxInvoiceLines(lines) {
  const r = { 경고: [] };
  const all = lines.map(lineText).join('\n');
  const appr = all.match(/\d{8}-\d{8}-\d{8}/);
  if (appr) r.승인번호 = appr[0];

  // 등록번호: 두 개가 나오는 첫 줄 → 왼쪽 공급자, 오른쪽 공급받는자
  const bLine = lines.find((l) => l.tokens.filter((t) => BNO.test(t.text)).length >= 1);
  let splitX = null;
  if (bLine) {
    const b = bLine.tokens.filter((t) => BNO.test(t.text)).sort((a, c) => a.x - c.x);
    const fmt = (t) => t.text.match(BNO).slice(1).join('-');
    r.공급자등록번호 = fmt(b[0]);
    if (b[1]) {
      r.공급받는자등록번호 = fmt(b[1]);
      splitX = (b[0].x + b[1].x) / 2 + 20;
    }
  }
  // 공급자 상호·성명 (왼쪽 영역)
  const left = (l) => l.tokens.filter((t) => splitX === null || t.x < splitX);
  for (const l of lines) {
    const toks = left(l);
    const t = toks.map((x) => x.text).join(' ');
    if (!r.공급자상호) {
      const k = toks.findIndex((x) => /^상호/.test(x.text));
      if (k >= 0 && toks[k + 1] && !/^(성명|\(?\s*법인명)/.test(toks[k + 1].text)) r.공급자상호 = toks[k + 1].text.trim();
    }
    if (!r.공급자상호 && /\(\s*법인명\)\s*\S/.test(t)) r.공급자상호 = t.replace(/^.*\(\s*법인명\)\s*/, '').trim();
    if (!r.공급자성명) {
      const k = toks.findIndex((x) => x.text === '성명');
      if (k >= 0 && toks[k + 1]) r.공급자성명 = toks[k + 1].text.trim();
    }
  }
  // 상호가 "상호" 줄 다음 줄에 나오는 배치(예시 PDF): 성명 앞의 글자
  if (!r.공급자상호) {
    const l = lines.find((x) => left(x).some((t) => t.text === '성명'));
    const toks = l ? left(l) : [];
    const k = toks.findIndex((t) => t.text === '성명');
    if (k > 0) r.공급자상호 = toks.slice(0, k).map((t) => t.text).join(' ').trim();
  }
  // 작성일자 / 공급가액 / 세액: 머리줄 다음 줄
  const hi = lines.findIndex((l) => /작성일자/.test(lineText(l)) && /공급가액/.test(lineText(l)));
  if (hi >= 0 && lines[hi + 1]) {
    const nx = lines[hi + 1];
    const d = lineText(nx).match(/(20\d{2})\s*[/.\-]\s*(\d{1,2})\s*[/.\-]\s*(\d{1,2})/);
    if (d) r.작성일자 = `${d[1]}-${d[2].padStart(2, '0')}-${d[3].padStart(2, '0')}`;
    const v = nums(nx).sort((a, b) => a.x - b.x);
    if (v[0]) r.공급가액 = v[0].n;
    if (v[1]) r.세액 = v[1].n;
  }
  // 합계금액: "합계금액" 줄 아래 첫 숫자
  const ti = lines.findIndex((l) => /합계\s*금액/.test(lineText(l)));
  if (ti >= 0) {
    for (const l of lines.slice(ti, ti + 4)) {
      const v = nums(l).sort((a, b) => a.x - b.x);
      if (v.length) {
        r.합계금액 = v[0].n;
        break;
      }
    }
  }
  // 품목(첫 줄)
  const pi = lines.findIndex((l) => /품목/.test(lineText(l)) && /공급가액/.test(lineText(l)));
  if (pi >= 0 && lines[pi + 1]) {
    const toks = lines[pi + 1].tokens.filter((t) => parseNum(t.text) === null);
    if (toks.length) r.품목 = toks.sort((a, b) => b.text.length - a.text.length)[0].text;
  }
  if (!r.공급자등록번호) r.경고.push('공급자 등록번호를 찾지 못했습니다.');
  if (r.공급가액 === undefined || r.합계금액 === undefined) r.경고.push('금액을 찾지 못했습니다. 직접 입력해 주세요.');
  if (r.공급가액 !== undefined && r.세액 !== undefined && r.합계금액 !== undefined && r.공급가액 + r.세액 !== r.합계금액) r.경고.push('공급가액 + 세액이 합계금액과 다릅니다.');
  return r;
}

export async function parseTaxInvoicePdf(pdfjsLib, bytes) {
  const task = pdfjsLib.getDocument({ data: bytes.slice(), verbosity: 0 });
  const doc = await task.promise;
  const tc = await (await doc.getPage(1)).getTextContent();
  const lines = linesFromPdfItems(tc.items);
  await task.destroy();
  if (!lines.length) return { 경고: ['글자 정보가 없는 PDF(스캔본)입니다. 금액을 직접 입력해 주세요.'] };
  return parseTaxInvoiceLines(lines);
}

const digits = (s) => String(s || '').replace(/\D/g, '');

/** 세금계산서 ↔ 추산(건정보) 대조 — 불일치는 경고만 */
export function compareTaxInvoice(tax, caseInfo) {
  const s = caseInfo.산출기초조사서 || {};
  const sel = caseInfo.선정업체 || {};
  const row = (항목, 세금계산서, 추산, same) => ({ 항목, 세금계산서, 추산, 일치: same });
  return [
    row('공급자 등록번호', tax.공급자등록번호, sel.사업자등록번호, !!tax.공급자등록번호 && digits(tax.공급자등록번호) === digits(sel.사업자등록번호)),
    row('공급가액', tax.공급가액, s.소계, Number(tax.공급가액) === Number(s.소계)),
    row('세액', tax.세액, s.부가세, Number(tax.세액) === Number(s.부가세)),
    row('합계금액', tax.합계금액, s.총계, Number(tax.합계금액) === Number(s.총계)),
  ];
}
