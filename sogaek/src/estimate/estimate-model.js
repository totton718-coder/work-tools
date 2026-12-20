// 두 견적 → 산출기초조사서 내용(모델)
// 규칙(지시서 + 2026-11-05 사용자 결정):
//  - 총계가 낮은 업체를 선정, 그 업체 단가를 산출근거 단가(G열)로 사용
//  - 소계 = 선정업체 공급가액 (= 항목합계 + 절사액), 부가세 = 소계×10% 원 미만 버림, 총계 = 소계 + 부가세
//    (견적서·세금계산서와 정확히 일치). 공급가액을 못 읽었으면 "총계 1,000원 미만 절사" 규칙으로 계산
import { hangulAmount } from '../shared/hangul-amount.js';

const key = (s) => String(s ?? '').replace(/[\s.·,\-_()]/g, '').toLowerCase();
const trunc = (n) => (Number.isFinite(n) ? Math.trunc(n) : 0);

/**
 * 두 견적의 항목 짝짓기 (LCS: 순서는 지키면서 품명+규격 → 품명 순으로 맞춤)
 * @returns rows [{ a: 항목|null, b: 항목|null, 일치: 'ok'|'name'|'only-a'|'only-b' }]
 */
export function matchItems(itemsA, itemsB) {
  const n = itemsA.length;
  const m = itemsB.length;
  const score = (x, y) => {
    if (key(x.품명) === key(y.품명) && key(x.규격) === key(y.규격)) return 3;
    if (key(x.품명) === key(y.품명)) return 2;
    return 0;
  };
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const s = score(itemsA[i], itemsB[j]);
      dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1], s ? dp[i + 1][j + 1] + s : 0);
    }
  }
  const rows = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m) {
      const s = score(itemsA[i], itemsB[j]);
      if (s && dp[i][j] === dp[i + 1][j + 1] + s) {
        rows.push({ a: itemsA[i], b: itemsB[j], 일치: s === 3 ? 'ok' : 'name' });
        i++;
        j++;
        continue;
      }
    }
    if (i < n && (j >= m || dp[i + 1][j] >= dp[i][j + 1])) rows.push({ a: itemsA[i++], b: null, 일치: 'only-a' });
    else rows.push({ a: null, b: itemsB[j++], 일치: 'only-b' });
  }
  return rows;
}

/** 견적 총계 (못 읽었으면 항목 합계로 추정) */
export function quoteTotal(q) {
  if (Number.isFinite(q.총계)) return q.총계;
  const sum = q.항목.reduce((s, it) => s + (it.금액 || 0), 0) + (q.절사 || 0);
  return sum + trunc(sum / 10);
}

/** x + floor(x/10) = target 을 만족하는 공급가액 x (없으면 가장 가까운 아래 값) */
export function supplyForTotal(target) {
  let x = Math.ceil(target / 1.1);
  while (x > 0 && x + Math.floor(x / 10) > target) x--;
  while (x + 1 + Math.floor((x + 1) / 10) <= target) x++;
  return x;
}

/**
 * 산출기초조사서 모델 만들기
 * @param {object} qA, qB 정규화된 견적 (quote-parse 결과, 사용자가 수정했을 수 있음)
 * @param {object} info { 부서명, 날짜(YYYY-MM-DD), 조사자:{직급,성명}, 확인자:{직급,성명}, 수신 }
 * @param {{선정?: 'A'|'B'}} opt 선정업체를 직접 지정할 때
 */
export function buildEstimate(qA, qB, info = {}, opt = {}) {
  const tA = quoteTotal(qA);
  const tB = quoteTotal(qB);
  const pickA = opt.선정 ? opt.선정 === 'A' : tA <= tB;
  const sel = pickA ? qA : qB;
  const cmp = pickA ? qB : qA;
  const pairs = matchItems(sel.항목, cmp.항목);

  const rows = pairs.map((p) => {
    const base = p.a || p.b; // 선정업체 줄이 없으면 비교업체 줄 내용으로
    const 수량 = p.a ? p.a.수량 : p.b.수량;
    const 선정단가 = p.a ? (p.a.경비 ? trunc(p.a.금액) : p.a.단가) : 0;
    const 비교단가 = p.b ? (p.b.경비 ? trunc(p.b.금액) : p.b.단가) : null;
    return {
      품명: base.품명,
      규격: base.규격 || '',
      단위: base.경비 ? '' : base.단위 || '',
      수량,
      선정단가,
      비교단가,
      금액: 선정단가 * 수량,
      경비: !!base.경비,
      일치: p.일치,
    };
  });

  return finalizeEstimate(rows, { sel, cmp, pickA }, info);
}

/**
 * 줄(rows) → 합계·절사·경고까지 계산 (화면에서 표를 고친 뒤에도 이것만 다시 부르면 됨)
 * @param rows [{품명,규격,단위,수량,선정단가,비교단가,경비,일치}]
 * @param ctx { sel, cmp, pickA } 선정/비교 견적
 */
export function finalizeEstimate(rowsIn, { sel, cmp, pickA = true }, info = {}) {
  const rows = rowsIn.map((r) => ({ ...r, 금액: (Number(r.선정단가) || 0) * (Number(r.수량) || 0) }));
  const 항목합계 = rows.reduce((s, r) => s + r.금액, 0);
  const warn = [];
  let 소계;
  let 절사;
  if (Number.isFinite(sel.공급가액) && Math.abs(sel.공급가액 - 항목합계) < 1000) {
    소계 = Math.round(sel.공급가액);
    절사 = Math.round(소계 - 항목합계);
  } else {
    if (Number.isFinite(sel.공급가액)) warn.push('선정업체 공급가액이 항목 합계와 1,000원 넘게 차이 나서 절사 규칙으로 다시 계산했습니다.');
    const raw = Math.round(항목합계);
    const target = Math.floor((raw + Math.floor(raw / 10)) / 1000) * 1000;
    소계 = supplyForTotal(target);
    절사 = 소계 - raw;
  }
  const 부가세 = Math.floor(소계 / 10);
  const 총계 = 소계 + 부가세;
  if (Number.isFinite(sel.부가세) && Math.round(sel.부가세) !== 부가세) warn.push(`부가세가 견적서(${Math.round(sel.부가세).toLocaleString()})와 다릅니다(계산 ${부가세.toLocaleString()}).`);
  if (Number.isFinite(sel.총계) && Math.round(sel.총계) !== 총계) warn.push(`총계가 견적서(${Math.round(sel.총계).toLocaleString()})와 다릅니다(계산 ${총계.toLocaleString()}).`);
  if (총계 % 1000 !== 0) warn.push(`총계 ${총계.toLocaleString()}원이 1,000원 단위가 아닙니다(선정업체 견적서 금액을 따름). 견적서를 확인해 주세요.`);
  if (rows.some((r) => r.일치 === 'only-a' || r.일치 === 'only-b')) warn.push('두 견적서에서 짝이 맞지 않는 줄이 있습니다. 표에서 노란 줄을 확인해 주세요.');

  return {
    선정: { 업체명: sel.업체명 || '선정업체', 견적: sel, 총계: quoteTotal(sel), 원래: pickA ? 'A' : 'B' },
    비교: { 업체명: cmp.업체명 || '비교업체', 견적: cmp, 총계: quoteTotal(cmp) },
    rows,
    항목합계,
    절사,
    소계,
    부가세,
    총계,
    금액문구: `금${hangulAmount(총계)}원(금${총계.toLocaleString('ko-KR')}원)`,
    부서명: info.부서명 ?? '',
    날짜: info.날짜 || sel.견적일자 || '',
    조사자: info.조사자 || { 직급: '', 성명: '' },
    확인자: info.확인자 || { 직급: '', 성명: '' },
    수신: info.수신 ?? '서울시설공단 재무관 귀하',
    경고: warn,
  };
}

/** "2026-07-27" → "2026. 7. 27." */
export function dotDate(iso) {
  const m = String(iso || '').match(/(\d{4})\D(\d{1,2})\D(\d{1,2})/);
  return m ? `${m[1]}. ${Number(m[2])}. ${Number(m[3])}.` : String(iso || '');
}

/** 양식 38·39행 문구: "조  사  자  :  5급 ,    성 명 :   권 민 주" */
export function personLine(role, p) {
  const label = role === '조사자' ? '조  사  자' : '확  인  자';
  const name = [...String(p?.성명 || '').replace(/\s+/g, '')].join(' ');
  return `${label}  :  ${p?.직급 || ''} ,    성 명 :   ${name}`;
}
