// 엑셀 숫자 서식 → 표시 글자 (자주 쓰는 것만: General, #,##0, 0.00, 회계 서식, %, 따옴표 글자)
// 반환: { text, fillAlign } — fillAlign: 서식에 "* "(채움)가 있어 엑셀이 숫자를 오른쪽에 붙이는 경우

function splitSections(fmt) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < fmt.length; i++) {
    const ch = fmt[i];
    if (ch === '"') q = !q;
    if (ch === '\\' && !q) {
      cur += ch + (fmt[++i] ?? '');
      continue;
    }
    if (ch === ';' && !q) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

function general(v) {
  if (!Number.isFinite(v)) return String(v);
  const r = Number.parseFloat(v.toPrecision(11));
  return Math.abs(r) >= 1e11 ? r.toExponential(5) : String(r);
}

function formatNumberPart(v, pattern) {
  const percent = pattern.includes('%');
  if (percent) v *= 100;
  const m = /([#0?,]*)(?:\.([#0?]+))?/.exec(pattern.replace(/[^#0?,.]/g, (c) => (c === '%' ? '' : ' ')).trim());
  const intPat = m?.[1] || '0';
  const decPat = m?.[2] || '';
  const maxDec = decPat.length;
  const minDec = (decPat.match(/0/g) || []).length;
  const comma = intPat.includes(',');
  let s = Math.abs(v).toFixed(maxDec);
  let [ip, dp = ''] = s.split('.');
  while (dp.length > minDec && dp.endsWith('0')) dp = dp.slice(0, -1);
  const minInt = (intPat.match(/0/g) || []).length;
  if (ip === '0' && minInt === 0) ip = '';
  if (comma) ip = ip.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return ip + (dp ? `.${dp}` : maxDec && minDec ? '.' : '') + (percent ? '%' : '');
}

/** 한 구역(section)을 값에 적용 */
function applySection(sec, v, isText) {
  let out = '';
  let fillAlign = false;
  let numDone = false;
  for (let i = 0; i < sec.length; i++) {
    const ch = sec[i];
    if (ch === '"') {
      const j = sec.indexOf('"', i + 1);
      out += sec.slice(i + 1, j < 0 ? undefined : j);
      i = j < 0 ? sec.length : j;
    } else if (ch === '\\') out += sec[++i] ?? '';
    else if (ch === '_') {
      out += ' ';
      i++;
    } else if (ch === '*') {
      fillAlign = true;
      i++;
    } else if (ch === '@') out += isText ? v : '';
    else if (ch === '[') i = sec.indexOf(']', i); // [Red] 같은 색 지정 무시
    else if (/[#0?,.%]/.test(ch)) {
      let j = i;
      while (j < sec.length && /[#0?,.%]/.test(sec[j])) j++;
      if (!numDone && !isText) out += formatNumberPart(v, sec.slice(i, j));
      numDone = true;
      i = j - 1;
    } else out += ch;
  }
  return { text: out.trim(), fillAlign };
}

export function formatCellValue(v, fmt) {
  if (v instanceof Date) return { text: `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`, fillAlign: false };
  if (typeof v !== 'number') {
    const secs = fmt && fmt !== 'General' ? splitSections(fmt) : [];
    if (secs.length >= 4) return applySection(secs[3], String(v), true);
    return { text: String(v), fillAlign: false };
  }
  if (!fmt || fmt === 'General' || fmt === '@') return { text: general(v), fillAlign: false };
  const secs = splitSections(fmt);
  if (v > 0 || secs.length === 1) {
    const r = applySection(secs[0], v, false);
    if (v < 0 && secs.length === 1) r.text = `-${r.text}`;
    return r;
  }
  if (v < 0) return applySection(secs[1] ?? secs[0], v, false);
  return applySection(secs[2] ?? secs[0], v, false);
}
