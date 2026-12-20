// 엑셀(xlsx) 내부 XML 을 직접 고치기 위한 도우미
// ExcelJS 로 읽고 다시 저장하면 양식의 도형(제목 밑줄)·열너비가 깨져서(1단계 검증) 이 방식을 쓴다.
// 브라우저는 기본 DOMParser, Node 시험에서는 @xmldom/xmldom 을 globalThis 에 넣어서 사용.
export const NS = {
  main: 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
  rel: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  pkgRel: 'http://schemas.openxmlformats.org/package/2006/relationships',
  xdr: 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing',
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  ct: 'http://schemas.openxmlformats.org/package/2006/content-types',
};

export const parseXml = (s) => new globalThis.DOMParser().parseFromString(s, 'application/xml');
export const serializeXml = (d) => new globalThis.XMLSerializer().serializeToString(d);

/** 이름(접두사 무시)으로 하위 요소 찾기 */
export function els(node, localName) {
  const out = [];
  const all = node.getElementsByTagName('*');
  for (let i = 0; i < all.length; i++) if (all[i].localName === localName) out.push(all[i]);
  return out;
}
export const el = (node, localName) => els(node, localName)[0] || null;
export function children(node, localName) {
  const out = [];
  for (let c = node.firstChild; c; c = c.nextSibling) if (c.nodeType === 1 && (!localName || c.localName === localName)) out.push(c);
  return out;
}

export function colToNum(col) {
  let n = 0;
  for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}
export function numToCol(n) {
  let s = '';
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}
export function splitRef(ref) {
  const m = /^\$?([A-Z]+)\$?(\d+)$/.exec(ref);
  return { col: m[1], row: Number(m[2]) };
}

/** 시트 편집기 */
export class SheetEditor {
  constructor(doc) {
    this.doc = doc;
    this.sheetData = el(doc, 'sheetData');
  }
  rows() {
    return children(this.sheetData, 'row');
  }
  row(r, create = false) {
    const rows = this.rows();
    const found = rows.find((x) => Number(x.getAttribute('r')) === r);
    if (found || !create) return found || null;
    const row = this.doc.createElementNS(NS.main, 'row');
    row.setAttribute('r', String(r));
    const after = rows.find((x) => Number(x.getAttribute('r')) > r);
    this.sheetData.insertBefore(row, after || null);
    return row;
  }
  cell(ref, create = true) {
    const { col, row } = splitRef(ref);
    const rowEl = this.row(row, create);
    if (!rowEl) return null;
    const cells = children(rowEl, 'c');
    const found = cells.find((c) => c.getAttribute('r') === ref);
    if (found || !create) return found || null;
    const c = this.doc.createElementNS(NS.main, 'c');
    c.setAttribute('r', ref);
    const after = cells.find((x) => colToNum(splitRef(x.getAttribute('r')).col) > colToNum(col));
    rowEl.insertBefore(c, after || null);
    return c;
  }
  clear(c) {
    while (c.firstChild) c.removeChild(c.firstChild);
    c.removeAttribute('t');
  }
  /** value: string | number | null, opts.formula: 수식(앞의 = 없이), opts.style: 스타일 번호 */
  set(ref, value, { formula, style } = {}) {
    const c = this.cell(ref);
    this.clear(c);
    if (style !== undefined) c.setAttribute('s', String(style));
    if (formula) {
      const f = this.doc.createElementNS(NS.main, 'f');
      f.appendChild(this.doc.createTextNode(formula));
      c.appendChild(f);
      if (value !== null && value !== undefined) {
        if (typeof value === 'string') c.setAttribute('t', 'str');
        const v = this.doc.createElementNS(NS.main, 'v');
        v.appendChild(this.doc.createTextNode(String(value)));
        c.appendChild(v);
      }
      return c;
    }
    if (value === null || value === undefined || value === '') return c;
    if (typeof value === 'number') {
      const v = this.doc.createElementNS(NS.main, 'v');
      v.appendChild(this.doc.createTextNode(String(value)));
      c.appendChild(v);
    } else {
      c.setAttribute('t', 'inlineStr');
      const is = this.doc.createElementNS(NS.main, 'is');
      const t = this.doc.createElementNS(NS.main, 't');
      t.setAttribute('xml:space', 'preserve');
      t.appendChild(this.doc.createTextNode(String(value)));
      is.appendChild(t);
      c.appendChild(is);
    }
    return c;
  }
  style(ref) {
    const c = this.cell(ref, false);
    return c ? Number(c.getAttribute('s') || 0) : 0;
  }
  /** pivot 보다 아래 행을 delta 만큼 이동 (행 번호·셀 주소만) */
  shiftRowsBelow(pivot, delta) {
    if (!delta) return;
    for (const row of this.rows()) {
      const r = Number(row.getAttribute('r'));
      if (r <= pivot) continue;
      row.setAttribute('r', String(r + delta));
      for (const c of children(row, 'c')) {
        const { col } = splitRef(c.getAttribute('r'));
        c.setAttribute('r', `${col}${r + delta}`);
      }
    }
  }
  removeRows(from, to) {
    for (const row of this.rows()) {
      const r = Number(row.getAttribute('r'));
      if (r >= from && r <= to) this.sheetData.removeChild(row);
    }
    this.shiftRowsBelow(to, -(to - from + 1));
  }
  /** after 행 아래에 template 행을 복제해서 count 줄 넣기 (값은 비움, 서식 유지) */
  insertRowsAfter(after, count, templateRow) {
    if (!count) return;
    this.shiftRowsBelow(after, count);
    const tpl = this.row(templateRow);
    const ref = this.row(after);
    let anchor = ref.nextSibling;
    for (let k = 1; k <= count; k++) {
      const clone = tpl.cloneNode(true);
      const r = after + k;
      clone.setAttribute('r', String(r));
      for (const c of children(clone, 'c')) {
        const { col } = splitRef(c.getAttribute('r'));
        c.setAttribute('r', `${col}${r}`);
        this.clear(c);
      }
      this.sheetData.insertBefore(clone, anchor);
    }
  }
  /** 병합 범위 이동 */
  shiftMerges(pivot, delta) {
    for (const m of els(this.doc, 'mergeCell')) {
      m.setAttribute('ref', shiftRange(m.getAttribute('ref'), pivot, delta));
    }
  }
  setDimension(ref) {
    const d = el(this.doc, 'dimension');
    if (d) d.setAttribute('ref', ref);
  }
}

export function shiftRange(range, pivot, delta) {
  return range
    .split(':')
    .map((p) => {
      const m = /^(\$?)([A-Z]+)(\$?)(\d+)$/.exec(p);
      if (!m) return p;
      const r = Number(m[4]);
      return `${m[1]}${m[2]}${m[3]}${r > pivot ? r + delta : r}`;
    })
    .join(':');
}

/** styles.xml 의 셀 서식(xf) 하나를 복제해서 숫자서식·정렬 바꾸기 → 새 번호 */
export function cloneXf(stylesDoc, xfIndex, { numFmtId, horizontal } = {}) {
  const cellXfs = el(stylesDoc, 'cellXfs');
  const xfs = children(cellXfs, 'xf');
  const clone = xfs[xfIndex].cloneNode(true);
  if (numFmtId !== undefined) {
    clone.setAttribute('numFmtId', String(numFmtId));
    clone.setAttribute('applyNumberFormat', '1');
  }
  if (horizontal) {
    let al = children(clone, 'alignment')[0];
    if (!al) {
      al = stylesDoc.createElementNS(NS.main, 'alignment');
      clone.appendChild(al);
    }
    al.setAttribute('horizontal', horizontal);
    clone.setAttribute('applyAlignment', '1');
  }
  cellXfs.appendChild(clone);
  cellXfs.setAttribute('count', String(xfs.length + 1));
  return xfs.length;
}

/** PNG 바이트에서 가로·세로 크기 */
export function pngSize(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: dv.getUint32(16), height: dv.getUint32(20) };
}
