// 내부결재 공문 텍스트 (전자결재에 붙여넣기용) — 예시 공문(samples/공문(예시).hwp) 형식 그대로
import { hangulAmount } from '../shared/hangul-amount.js';

const CIRCLED = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳';

/** 받침 있으면 "을", 없으면 "를" */
export function josaEulReul(word) {
  const ch = [...String(word || '').trim()].pop();
  if (!ch) return '을';
  const code = ch.charCodeAt(0) - 0xac00;
  if (code < 0 || code > 11171) return /[0-9LMNRlmnr]$/.test(ch) ? '을' : '를';
  return code % 28 ? '을' : '를';
}

/** 목적 문장 기본값 (사용자가 고쳐 씀) */
export function defaultPurpose(caseName) {
  return `${caseName}${josaEulReul(caseName)} 진행하고, 시설물 보수를 통해 시민 안전사고를 예방하고자`;
}

/** 보수내용 기본값: 견적 항목 품명(경비 제외, 중복 제거) */
export function defaultWorkItems(rows) {
  const seen = new Set();
  const out = [];
  for (const r of rows || []) {
    if (r.경비) continue;
    const name = String(r.품명 || '').trim();
    if (!name || seen.has(name.replace(/\s/g, ''))) continue;
    seen.add(name.replace(/\s/g, ''));
    out.push(name);
  }
  return out;
}

/**
 * @param {{관련근거:string, 건명:string, 목적:string, 보수내용:string[], 총계:number, 예산과목:string,
 *          은행:string, 계좌번호:string, 예금주:string, 상호:string}} f
 */
/** 목적 문장 끝의 "합니다." 등을 떼어 "…하고자" 로 (뒤에 "아래와 같이 … 하고자 합니다." 가 붙으므로) */
export function normalizePurpose(s) {
  return String(s || '')
    .trim()
    .replace(/\s*(?:합니다|하겠습니다|함|임)?\s*[.。]?\s*$/, '')
    .trim();
}

/** 계좌번호: 숫자만 입력했고 은행 형식을 아는 경우 하이픈 넣기 (예시 서류로 확인된 국민은행 14자리 6-2-6만) */
export function formatAccount(bank, account) {
  const a = String(account || '').trim();
  const d = a.replace(/\D/g, '');
  if (d !== a.replace(/\s/g, '')) return a; // 이미 하이픈 등이 있으면 그대로
  if (/국민|KB/i.test(bank || '') && d.length === 14) return `${d.slice(0, 6)}-${d.slice(6, 8)}-${d.slice(8)}`;
  return a;
}

/** 예금주(상호) — 예금주 칸에 이미 "(상호)"를 썼으면 다시 붙이지 않음 */
/** 빈 계좌 정보는 [은행] 처럼 눈에 띄는 자리표시로 — "계좌이체(, …)" 같은 깨진 문장 방지 */
export const BANK_FIELDS = ['은행', '계좌번호', '예금주'];
export function missingBankFields(f) {
  return BANK_FIELDS.filter((k) => !String(f[k] || '').trim());
}
function paymentMethod(f) {
  const v = (k) => String(f[k] || '').trim();
  const bank = v('은행') || '[은행]';
  const acct = v('계좌번호') ? formatAccount(v('은행'), v('계좌번호')) : '[계좌번호]';
  const holder = v('예금주') ? holderText(v('예금주'), f.상호) : `[예금주]${v('상호') ? `(${v('상호')})` : ''}`;
  return `계좌이체(${bank} ${acct}, ${holder})`;
}

export function holderText(holder, firm) {
  const h = String(holder || '').trim();
  const f = String(firm || '').trim();
  if (!f || h.includes(`(${f})`) || h === f) return h || f;
  if (/\)\s*$/.test(h)) return h; // 이미 괄호로 끝나면(다른 표기) 그대로
  return `${h}(${f})`;
}

export function buildGongmun(f) {
  const total = Math.trunc(Number(f.총계) || 0);
  const work = (f.보수내용 || []).map((s) => String(s).trim()).filter(Boolean);
  const ref = String(f.관련근거 || '').trim();
  const purpose = normalizePurpose(f.목적);
  // 관련근거가 없으면 "1. …관련입니다." 줄을 빼고, 본문 한 문단(번호 없음)으로
  const body = ref
    ? [`1. ${ref}관련입니다.`, `2. 위 호와 관련하여 ${purpose} 아래와 같이 소액경비 집행하고자 합니다.`]
    : [`${purpose} 아래와 같이 소액경비 집행하고자 합니다.`];
  // 보수내용이 하나면 "나. 보수내용 : …" 한 줄로
  const workLines = work.length === 1 ? [`  나. 보수내용 : ${work[0]}`] : ['  나. 보수내용', ...work.map((w, i) => `     ${CIRCLED[i] || `${i + 1}.`} ${w}`)];
  const lines = [
    `제목: 소액경비집행(${f.건명})`,
    ...body,
    `  가. 건    명 : ${f.건명}`,
    ...workLines,
    `  다. 소요예산 : 금${total.toLocaleString('ko-KR')}원(금${hangulAmount(total)}원)`,
    `  라. 예산과목 : ${f.예산과목}`,
    `  마. 집행방법 : ${paymentMethod(f)}`,
    '',
    '붙임  1. 산출기초조사서 및 견적서 각 1부',
    '      2. 사업자 등록증, 통장사본 각 1부.  끝.',
  ];
  return lines.join('\n');
}
