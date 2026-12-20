// 견적서 인식 (AI 없이)
// PDF(글자 위치)와 엑셀(셀 위치)을 같은 모양의 "줄 → 글자 조각(x, w, text, num)" 으로 바꾼 뒤,
// 머리글(품명·규격·단위·수량·합계[단가/금액]) 글자 위치를 기준으로 칸을 찾는다.
// → 업체마다 열 배치가 달라도 동작 (예시: 가나건설 .xls / 다나전기 .xlsx / 각 PDF)
//
// 결과 형식(정규화):
// { 업체명, 업체명전체, 사업자등록번호, 대표자, 견적일자, 건명,
//   항목: [{ 품명, 규격, 단위, 수량, 단가, 금액, 경비 }], 공급가액, 부가세, 총계, 절사, 경고: [] }

const compact = (s) => String(s ?? '').replace(/\s+/g, '');

/** "1,234" "-" "(1,234)" "₩4,107,000" → 숫자 / 숫자가 아니면 null. "-" 단독은 0 (회계 서식의 0) */
export function parseNum(s) {
  if (typeof s === 'number') return Number.isFinite(s) ? s : null;
  const t = compact(s).replace(/[₩￦원]/g, '');
  if (t === '-' || t === '–') return 0;
  const m = t.match(/^(-|\()?(-)?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\)?$/);
  if (!m) return null;
  const v = Number(m[3].replace(/,/g, '') + (m[4] || ''));
  return m[1] || m[2] ? -v : v;
}

// ───────────────────────── 입력 → 줄(lines) ─────────────────────────

/**
 * pdf.js getTextContent() 결과 → 줄 목록 (위에서 아래로)
 * @param items textContent.items
 */
export function linesFromPdfItems(items, { yTol = 3.5 } = {}) {
  const toks = items
    .filter((i) => i.str && i.str.trim())
    .map((i) => ({ x: i.transform[4], y: i.transform[5], w: i.width, text: i.str.trim() }))
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const t of toks) {
    const line = lines.find((l) => Math.abs(l.y - t.y) <= yTol);
    if (line) line.tokens.push(t);
    else lines.push({ y: t.y, tokens: [t] });
  }
  lines.sort((a, b) => b.y - a.y);
  for (const l of lines) l.tokens.sort((a, b) => a.x - b.x);
  return lines;
}

/**
 * 시트 2차원 배열(SheetJS sheet_to_json header:1) + 병합 정보 → 줄 목록
 * 셀 열 번호를 x 로 쓰고, 병합된 셀은 병합 폭을 w 로 준다.
 */
export function linesFromGrid(grid, merges = []) {
  const span = new Map();
  for (const m of merges) span.set(`${m.s.r},${m.s.c}`, m.e.c - m.s.c + 1);
  const lines = [];
  grid.forEach((row, r) => {
    const tokens = [];
    (row || []).forEach((v, c) => {
      if (v === null || v === undefined || (typeof v === 'string' && !v.trim())) return;
      const text = typeof v === 'number' ? String(v) : String(v).trim();
      tokens.push({ x: c, w: span.get(`${r},${c}`) || 1, text, num: typeof v === 'number' ? v : undefined });
    });
    if (tokens.length) lines.push({ y: r, row: r, tokens });
  });
  return lines;
}

// ───────────────────────── 머리글 찾기 ─────────────────────────

const H_NAME = /^(품명|품목|공사내역|내역|공종|공사명칭|명칭)$/;
const H_SPEC = /^(규격|사양)$/;
const H_UNIT = /^단위$/;
const H_QTY = /^수량$/;
const H_TOTAL = /^(합계|계|합)$/;
const H_NOTE = /^(비고)$/;

/** 같은 줄에서 한 글자씩 떨어진 조각("단","가" / "규","격")을 합쳐서 단어로 */
function words(tokens) {
  const out = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const c = compact(t.text);
    const next = tokens[i + 1];
    const pair = next && c.length === 1 && compact(next.text).length === 1 ? c + compact(next.text) : null;
    if (pair && /^(단가|금액|규격|품명|수량|단위|비고|합계)$/.test(pair)) {
      out.push({ x: t.x, w: next.x + next.w - t.x, text: pair });
      i++;
    } else {
      out.push({ ...t, text: c });
    }
  }
  return out;
}
const center = (t) => t.x + t.w / 2;

function findHeader(lines) {
  for (let i = 0; i < lines.length; i++) {
    // 머리글은 2~3줄에 걸칠 수 있음(재료비/노무비… 줄, 품명/규격… 줄, 단가/금액 줄)
    const block = lines.slice(Math.max(0, i - 1), i + 3);
    const ws = block.flatMap((l) => words(l.tokens).map((w) => ({ ...w, line: l })));
    const find = (re) => ws.find((w) => re.test(w.text));
    const name = find(H_NAME);
    const spec = find(H_SPEC);
    const qty = find(H_QTY);
    if (!name || !qty || !spec) continue;
    if (!words(lines[i].tokens).some((w) => H_NAME.test(w.text) || H_QTY.test(w.text))) continue;
    const unit = find(H_UNIT);
    const note = find(H_NOTE);
    // 단가/금액 쌍 (재료비·노무비·경비·합계 순서로 여러 쌍)
    const subLine = block.find((l) => words(l.tokens).filter((w) => w.text === '단가').length >= 1 && words(l.tokens).some((w) => w.text === '금액'));
    if (!subLine) continue;
    const sub = words(subLine.tokens);
    const pairs = [];
    sub.forEach((w, k) => {
      if (w.text === '단가' && sub[k + 1]?.text === '금액') pairs.push({ price: w, amount: sub[k + 1] });
    });
    if (!pairs.length) continue;
    // "합계" 그룹 머리글 아래 쌍 — 없으면 맨 오른쪽 쌍
    const totalHead = ws.filter((w) => H_TOTAL.test(w.text) && w.line !== subLine).sort((a, b) => center(b) - center(a))[0];
    let total = pairs[pairs.length - 1];
    if (totalHead) {
      const c = center(totalHead);
      total = pairs.reduce((best, p) => {
        const pc = (center(p.price) + center(p.amount)) / 2;
        const bc = (center(best.price) + center(best.amount)) / 2;
        return Math.abs(pc - c) < Math.abs(bc - c) ? p : best;
      }, total);
    }
    const lastLineIdx = lines.indexOf(subLine) > i ? lines.indexOf(subLine) : i;
    return { name, spec, unit, qty, note, pairs, total, endLine: lastLineIdx };
  }
  return null;
}

// ───────────────────────── 본문 ─────────────────────────

const ROW_SUBTOTAL = /^(소계|소 계)$/;
const ROW_SUPPLY = /(공급가액|공가가액|공급가|합계|^계$)/;
const ROW_VAT = /(부가가치세|부가세|부\s*가\s*세)/;
const ROW_TOTAL = /(총계|총 계|총액|합계금액)/;
const ROW_ROUND = /(절사|단수정리|끝전|원미만|천원이하)/;
const EXPENSE = /(보험료|일반관리비|이윤|안전관리비|퇴직공제|국민연금|건강보험|노인장기|기타경비|공과잡비|환경보전비|부가가치세)/;

/** 칸 경계(가운데 점 사이)를 만들어 x 좌표로 칸 이름을 찾는다 */
function columnLocator(h) {
  const cols = [
    { key: 'name', c: center(h.name) },
    { key: 'spec', c: center(h.spec) },
    h.unit && { key: 'unit', c: center(h.unit) },
    { key: 'qty', c: center(h.qty) },
    ...h.pairs.flatMap((p, k) => [
      { key: p === h.total ? 'price' : `p${k}`, c: center(p.price) },
      { key: p === h.total ? 'amount' : `a${k}`, c: center(p.amount) },
    ]),
    h.note && { key: 'note', c: center(h.note) },
  ]
    .filter(Boolean)
    .sort((a, b) => a.c - b.c);
  return (t) => {
    const x = center(t);
    let best = cols[0];
    for (const col of cols) if (Math.abs(col.c - x) < Math.abs(best.c - x)) best = col;
    // 품명 칸은 왼쪽 정렬이라 머리글보다 왼쪽에서 시작 → 첫 칸보다 왼쪽은 품명
    if (x < cols[0].c) return cols[0].key === 'name' ? 'name' : 'left';
    return best.key;
  };
}

/** 조각 잇기: 붙어 있는 조각("19"+"Ø")은 그대로, 떨어진 조각은 띄어쓰기 */
function joinTokens(tokens) {
  let s = '';
  tokens.forEach((t, i) => {
    const prev = tokens[i - 1];
    if (prev) s += t.x - (prev.x + prev.w) > 1 ? ' ' : '';
    s += t.text;
  });
  return s.trim();
}

function cellValue(tokens) {
  if (!tokens?.length) return { text: '', num: null };
  const text = joinTokens(tokens);
  if (tokens.length === 1 && tokens[0].num !== undefined) return { text, num: tokens[0].num };
  // 회계 서식 음수: "-" 와 "438" 이 따로 나옴
  const nums = tokens.map((t) => (t.num !== undefined ? t.num : parseNum(t.text)));
  if (tokens.length === 2 && compact(tokens[0].text) === '-' && nums[1] !== null) return { text, num: -Math.abs(nums[1]) };
  const n = parseNum(text);
  return { text, num: n !== null ? n : nums.length === 1 ? nums[0] : null };
}

/**
 * 같은 줄에서 "라벨 :" 바로 뒤의 값만 (멀리 떨어진 오른쪽 내용 — 주소 등 — 은 제외)
 * 엑셀 줄은 x 가 열 번호(간격 2칸 이상이면 끊음), PDF 는 pt(간격 40pt 이상이면 끊음)
 */
function labelValue(line, labelRe) {
  const toks = line.tokens;
  const gapMax = line.row !== undefined ? 1.5 : 40;
  for (let i = 0; i < toks.length; i++) {
    // 라벨이 여러 조각에 걸칠 수 있어("건" + "명 : STS…") 앞 조각과 합쳐서 검사
    for (let j = Math.max(0, i - 6); j <= i; j++) {
      const joined = toks.slice(j, i + 1).map((x) => x.text).join(' ');
      const m = joined.match(labelRe);
      if (!m) continue;
      let val = joined.slice(m.index + m[0].length).trim();
      let prev = toks[i];
      for (let k = i + 1; k < toks.length; k++) {
        if (toks[k].x - (prev.x + prev.w) > gapMax) break;
        val += (val ? ' ' : '') + toks[k].text;
        prev = toks[k];
      }
      if (val) return val.trim();
    }
  }
  return undefined;
}

function metaFromText(allText, lines) {
  const meta = {};
  const bno = allText.match(/(\d{3})\s*-\s*(\d{2})\s*-\s*(\d{5})/);
  if (bno) meta.사업자등록번호 = `${bno[1]}-${bno[2]}-${bno[3]}`;
  const d = allText.match(/(20\d{2})\s*[년.\-/]\s*(\d{1,2})\s*[월.\-/]\s*(\d{1,2})\s*일?/);
  if (d) meta.견적일자 = `${d[1]}-${d[2].padStart(2, '0')}-${d[3].padStart(2, '0')}`;
  for (const l of lines) {
    const t = l.tokens.map((x) => x.text).join(' ');
    if (!meta.건명) meta.건명 = labelValue(l, /(?:건\s*명|공\s*사\s*명|용\s*역\s*명|품\s*목\s*명)\s*[:：]/);
    const firm = t.match(/상\s*호\s*(?:\(법인명\))?\s*[:：]\s*(.+?)(?:\s+(?:성\s*명|대\s*표)|$)/);
    if (firm && !meta.업체명전체) meta.업체명전체 = firm[1].trim();
    const ceo = t.match(/(?:성\s*명|대\s*표\s*자|대\s*표\s*이\s*사|대\s*표)\s*[:：]?\s*((?:[가-힣]\s*){2,5})(?:\(인\)|\s*$|\s{2,})/);
    if (ceo && !meta.대표자) meta.대표자 = compact(ceo[1]);
  }
  if (!meta.업체명전체) {
    const corp = allText.match(/((?:주식회사|\(주\)|㈜)\s*[가-힣A-Za-z0-9]+|[가-힣A-Za-z0-9]+\s*(?:주식회사|\(주\)|㈜))/);
    if (corp) meta.업체명전체 = corp[1].trim();
  }
  if (meta.업체명전체) meta.업체명 = meta.업체명전체.replace(/주식회사|\(주\)|㈜/g, '').trim();
  return meta;
}

/** 줄 목록 → 정규화된 견적 */
export function parseQuoteLines(lines) {
  const warn = [];
  const allText = lines.map((l) => l.tokens.map((t) => t.text).join(' ')).join('\n');
  const meta = metaFromText(allText, lines);
  const h = findHeader(lines);
  if (!h) {
    return { ...meta, 항목: [], 경고: ['견적서에서 품명·규격·수량·단가/금액 머리글을 찾지 못했습니다. 표를 직접 입력해 주세요.'] };
  }
  const locate = columnLocator(h);
  const items = [];
  const totals = {};
  let afterSubtotal = false;
  for (const line of lines.slice(h.endLine + 1)) {
    const cells = {};
    for (const t of line.tokens) (cells[locate(t)] ||= []).push(t);
    const lineText = compact(line.tokens.map((t) => t.text).join(''));
    const name = cellValue([...(cells.left || []), ...(cells.name || [])]).text;
    const nameC = compact(name);
    const amount = cellValue(cells.amount).num;
    const price = cellValue(cells.price).num;
    const qty = cellValue(cells.qty).num;
    const anyAmount = amount ?? [...line.tokens].reverse().map((t) => (t.num !== undefined ? t.num : parseNum(t.text))).find((n) => n !== null && n !== 0);

    if (ROW_TOTAL.test(lineText) && !ROW_VAT.test(lineText)) {
      totals.총계 = anyAmount;
      break; // 총계 아래는 표 끝
    }
    if (ROW_VAT.test(lineText)) {
      totals.부가세 = anyAmount;
      continue;
    }
    if (ROW_SUBTOTAL.test(nameC)) {
      totals.소계 = amount;
      afterSubtotal = true;
      continue;
    }
    if (ROW_ROUND.test(lineText) || (!nameC && afterSubtotal && amount && amount < 0)) {
      totals.절사 = (totals.절사 || 0) + (amount ?? anyAmount ?? 0);
      continue;
    }
    if (afterSubtotal && ROW_SUPPLY.test(lineText) && !EXPENSE.test(nameC)) {
      totals.공급가액 = anyAmount;
      continue;
    }
    if (!nameC) continue; // 빈 줄
    if (!amount && !price) continue; // 금액 없는 줄(설명 등)
    const expense = EXPENSE.test(nameC) || ((!price || price === 0) && !!amount && (qty === null || qty === undefined));
    items.push({
      품명: name,
      규격: cellValue(cells.spec).text,
      단위: cellValue(cells.unit).text,
      수량: expense ? 1 : qty ?? 1,
      단가: expense ? amount : price ?? (amount && qty ? amount / qty : 0),
      금액: amount ?? (price || 0) * (qty ?? 1),
      경비: expense,
    });
  }
  // 검산
  const sum = items.reduce((s, it) => s + (it.금액 || 0), 0);
  if (totals.공급가액 === undefined && totals.총계 !== undefined && totals.부가세 !== undefined) totals.공급가액 = totals.총계 - totals.부가세;
  if (totals.공급가액 !== undefined && totals.절사 === undefined) {
    const diff = Math.round((totals.공급가액 - sum) * 100) / 100;
    if (Math.abs(diff) < 1000 && diff !== 0) totals.절사 = diff;
  }
  if (totals.공급가액 !== undefined && Math.abs(sum + (totals.절사 || 0) - totals.공급가액) >= 1) {
    warn.push(`항목 금액 합계(${Math.round(sum).toLocaleString()})와 공급가액(${Math.round(totals.공급가액).toLocaleString()})이 맞지 않습니다. 빠진 줄이 있는지 확인해 주세요.`);
  }
  if (totals.공급가액 !== undefined && totals.부가세 !== undefined && totals.총계 !== undefined && Math.abs(totals.공급가액 + totals.부가세 - totals.총계) >= 1) {
    warn.push('공급가액 + 부가세가 총계와 맞지 않습니다.');
  }
  for (const it of items) {
    if (!it.경비 && it.단가 && it.수량 && Math.abs(it.단가 * it.수량 - it.금액) >= 1) warn.push(`"${it.품명}" 단가×수량이 금액과 다릅니다.`);
  }
  return { ...meta, 항목: items, ...totals, 경고: warn };
}
