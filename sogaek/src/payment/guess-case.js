// 건정보.json 이 없는 건(예전에 손으로 처리한 추산)을 폴더 안 서류로 채우기
// - 파일 이름으로 종류 추정(산출기초조사서·견적서·비교견적서·사업자등록증·통장사본·세금계산서)
// - 견적서(PDF/엑셀)에서 업체명·사업자등록번호·금액, 산출기초조사서(엑셀)에서 금액·업체명을 읽음
// - 폴더 이름이 "YYYY.MM.DD_건명" 이면 건명으로 씀
// 주의: 문서 내용을 console 에 출력하지 않는다.
import * as XLSX from 'xlsx';
import { parseQuoteFile } from '../estimate/quote-load.js';
import { initPdfjs, pdfjsLib } from '../shared/pdfjs.js';
import { todayStr } from '../shared/util.js';

/** 추산 서류로 복사할 종류(지급결의 0~4번) */
export const COPY_KINDS = ['gongmun', 'estimateSheet', 'quote', 'compareQuote', 'bizReg', 'bankbook'];
/** 없으면 안내할 종류(공문은 없어도 됨) */
export const NEEDED_KINDS = ['estimateSheet', 'quote', 'compareQuote', 'bizReg', 'bankbook'];
export const KIND_LABEL = {
  gongmun: '추산 공문',
  estimateSheet: '산출기초조사서',
  quote: '견적서(선정업체)',
  compareQuote: '비교견적서',
  bizReg: '사업자등록증',
  bankbook: '통장사본',
  taxInvoice: '세금계산서',
  '': '빼기',
};

/** 파일 이름 → 종류('' = 넣지 않음) */
export function classify(name) {
  const n = String(name).normalize('NFC');
  if (/^~\$|^\.|^Thumbs\.db$/i.test(n) || /\.(json|txt|zip|lnk|ini|db|tmp)$/i.test(n)) return '';
  if (/세금\s*계산서/.test(n)) return 'taxInvoice';
  if (/공문|소액\s*경비\s*집행|결재/.test(n) || /\.hwpx?$/i.test(n)) return 'gongmun';
  if (/산출|조사서/.test(n)) return 'estimateSheet';
  if (/비교/.test(n)) return 'compareQuote';
  if (/견적/.test(n)) return 'quote';
  if (/사업자/.test(n)) return 'bizReg';
  if (/통장|계좌/.test(n)) return 'bankbook';
  return '';
}

/** 폴더 이름 "2026.07.27_건명" → { 날짜, 건명 } */
export function parseFolderName(name) {
  const m = /^(\d{4})[.\-](\d{1,2})[.\-](\d{1,2})\.?[_\s]+(.+)$/.exec(String(name || '').trim());
  return m ? { 날짜: `${m[1]}.${m[2].padStart(2, '0')}.${m[3].padStart(2, '0')}`, 건명: m[4].trim() } : null;
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** 산출기초조사서 엑셀에서 소계·부가세·총계·선정업체명 (양식 위치 → 없으면 글자로 찾기) */
export function readEstimateSheet(bytes) {
  const wb = XLSX.read(bytes, { type: 'array' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const grid = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: true });
  const out = {};
  const rowValue = (re) => {
    for (const row of grid) {
      const label = row.slice(0, 3).map((c) => String(c ?? '')).join('');
      if (!re.test(label.replace(/\s/g, ''))) continue;
      const nums = row.slice(2).map(num).filter((v) => v !== null);
      if (nums.length) return nums[nums.length - 1];
    }
    return null;
  };
  out.소계 = rowValue(/^소계/);
  out.부가세 = rowValue(/^부가세/);
  out.총계 = rowValue(/^총계/);
  const e9 = ws.E9?.v;
  if (typeof e9 === 'string' && e9.trim()) out.업체명 = e9.trim();
  return out;
}

/**
 * @param entries [{ file: File, kind }]
 * @param dirName 고른 폴더 이름(없으면 '')
 * @returns 건정보 형태 { 종류, 수동:true, 폴더, 공문:{건명}, 선정업체:{업체명,사업자등록번호,건명}, 산출기초조사서:{소계,부가세,총계}, 읽은것:[...] }
 */
export async function guessInfo(entries, dirName = '') {
  const read = [];
  let q = null;
  const quotes = entries.filter((e) => e.kind === 'quote').sort((a, b) => Number(/\.pdf$/i.test(b.file.name)) - Number(/\.pdf$/i.test(a.file.name)));
  for (const e of quotes) {
    try {
      if (/\.pdf$/i.test(e.file.name)) await initPdfjs();
      q = await parseQuoteFile(e.file.name, new Uint8Array(await e.file.arrayBuffer()), { XLSX, pdfjsLib });
      if (q && (q.업체명 || q.총계 || q.공급가액)) {
        read.push(e.file.name);
        break;
      }
    } catch {
      /* 다음 파일 */
    }
  }
  let s = {};
  const sheet = entries.find((e) => e.kind === 'estimateSheet' && /\.xls[xm]?$/i.test(e.file.name));
  if (sheet) {
    try {
      s = readEstimateSheet(new Uint8Array(await sheet.file.arrayBuffer()));
      read.push(sheet.file.name);
    } catch {
      /* 못 읽음 */
    }
  }
  const fn = parseFolderName(dirName);
  const 건명 = fn?.건명 || q?.건명 || '';
  const pick = (...v) => v.find((x) => x !== null && x !== undefined && x !== '') ?? null;
  const round = (v) => (v === null ? null : Math.round(v));
  return {
    종류: '소액경비 건정보',
    수동: true,
    폴더: fn ? dirName : `${todayStr('.')}_${건명 || '소액경비'}`,
    공문: { 건명 },
    선정업체: { 업체명: pick(q?.업체명, s.업체명) || '', 사업자등록번호: q?.사업자등록번호 || '', 건명: q?.건명 || '' },
    // 세금계산서와 맞춰 볼 금액: 선정업체 견적서 값을 먼저, 없으면 산출기초조사서
    산출기초조사서: { 소계: round(pick(q?.공급가액, s.소계)), 부가세: round(pick(q?.부가세, s.부가세)), 총계: round(pick(q?.총계, s.총계)) },
    읽은것: read,
  };
}
