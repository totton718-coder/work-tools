// 숫자 → 한글 금액 (엑셀 NUMBERSTRING(값, 1) 과 같은 규칙)
// 예: 4107000 → "사백일십만칠천", 10000 → "일만", 0 → "영"
const DIGITS = ['', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'];
const SMALL = ['', '십', '백', '천'];
const BIG = ['', '만', '억', '조', '경'];

export function hangulAmount(value) {
  let n = Math.trunc(Math.abs(Number(value) || 0));
  if (n === 0) return '영';
  let out = '';
  for (let g = 0; n > 0; g++) {
    const group = n % 10000;
    n = Math.floor(n / 10000);
    if (!group) continue;
    let s = '';
    let rest = group;
    for (let i = 0; rest > 0; i++) {
      const d = rest % 10;
      rest = Math.floor(rest / 10);
      if (d) s = DIGITS[d] + SMALL[i] + s;
    }
    out = s + BIG[g] + out;
  }
  return (Number(value) < 0 ? '마이너스' : '') + out;
}

/** "금사백일십만칠천원(금4,107,000원)" — 산출기초조사서 A5 / 공문 소요예산 표기 */
export function amountPhrase(value) {
  const n = Math.trunc(Number(value) || 0);
  return `금${hangulAmount(n)}원(금${n.toLocaleString('ko-KR')}원)`;
}
