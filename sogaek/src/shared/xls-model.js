// 구형 엑셀(.xls, BIFF8) → 시트 모델 (sheet-pdf.js 의 renderModelToPdf 로 PDF)
// SheetJS(무료판)는 xls 의 테두리·글꼴·정렬을 주지 않으므로, 통합문서 스트림의 레코드를 직접 읽는다.
//  - 전역: FONT(0x31), XF(0xE0), PALETTE(0x92), BOUNDSHEET(0x85), MSODRAWINGGROUP(0xEB, 그림 저장소)
//  - 시트: 셀 레코드의 XF 번호, COLINFO(0x7D), ROW(0x208), 기본 너비·높이, SETUP(0xA1), WSBOOL(0x81), HCENTER/VCENTER, MSODRAWING(0xEC, 그림 위치)
// 값·병합·여백·인쇄영역은 SheetJS 결과를 쓴다.
import { colWidthPt } from './sheet-pdf.js';

const DEFAULT_PALETTE = [
  '000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF', // 0-7
  '000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF', // 8-15
  '800000', '008000', '000080', '808000', '800080', '008080', 'C0C0C0', '808080',
  '9999FF', '993366', 'FFFFCC', 'CCFFFF', '660066', 'FF8080', '0066CC', 'CCCCFF',
  '000080', 'FF00FF', 'FFFF00', '00FFFF', '800080', '800000', '008080', '0000FF',
  '00CCFF', 'CCFFFF', 'CCFFCC', 'FFFF99', '99CCFF', 'FF99CC', 'CC99FF', 'FFCC99',
  '3366FF', '33CCCC', '99CC00', 'FFCC00', 'FF9900', 'FF6600', '666699', '969696',
  '003366', '339966', '003300', '333300', '993300', '993366', '333399', '333333', // 56-63
];
// 엑셀 기본(Office 2007) 테마 색 — xls 의 THEME 레코드가 기본 테마를 가리킬 때. 순서는 엑셀 테마 번호(0=lt1, 1=dk1 …)
const THEME = ['FFFFFF', '000000', 'EEECE1', '1F497D', '4F81BD', 'C0504D', '9BBB59', '8064A2', '4BACC6', 'F79646', '0000FF', '800080'];
function tintHex(hex, tint) {
  if (!tint) return hex;
  return [0, 2, 4]
    .map((i) => parseInt(hex.slice(i, i + 2), 16))
    .map((v) => Math.round(tint < 0 ? v * (1 + tint) : v + (255 - v) * tint))
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}
const BORDER = ['', 'thin', 'medium', 'dashed', 'dotted', 'thick', 'double', 'hair', 'mediumDashed', 'dashDot', 'mediumDashDot', 'dashDotDot', 'mediumDashDotDot', 'slantDashDot'];
const HALIGN = [undefined, 'left', 'center', 'right', 'fill', 'justify', 'centerContinuous', 'distributed'];
const VALIGN = ['top', 'middle', 'bottom', 'justify', 'distributed'];

function readUnicode(dv, u8, pos, cch) {
  const flags = u8[pos];
  pos += 1;
  if (flags & 0x01) {
    let s = '';
    for (let i = 0; i < cch; i++) s += String.fromCharCode(dv.getUint16(pos + i * 2, true));
    return s;
  }
  let s = '';
  for (let i = 0; i < cch; i++) s += String.fromCharCode(u8[pos + i]);
  return s;
}

/** BIFF 레코드 나열 */
function* records(u8, start = 0) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let pos = start;
  while (pos + 4 <= u8.length) {
    const type = dv.getUint16(pos, true);
    const size = dv.getUint16(pos + 2, true);
    yield { type, pos: pos + 4, size, dv };
    pos += 4 + size;
  }
}

/** 오피스 그림(Escher) 레코드 나열: 컨테이너는 안으로 들어감 */
function* escher(u8, start, end, depth = 0) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let p = start;
  while (p + 8 <= end) {
    const verInst = dv.getUint16(p, true);
    const type = dv.getUint16(p + 2, true);
    const len = dv.getUint32(p + 4, true);
    const body = p + 8;
    const rec = { ver: verInst & 0xf, inst: verInst >> 4, type, body, len, depth };
    yield rec;
    if (rec.ver === 0xf && depth < 10) yield* escher(u8, body, Math.min(body + len, end), depth + 1);
    p = body + len;
  }
}

const concat = (parts) => {
  const n = parts.reduce((s, x) => s + x.length, 0);
  const out = new Uint8Array(n);
  let o = 0;
  for (const x of parts) {
    out.set(x, o);
    o += x.length;
  }
  return out;
};

/** BSE 그림 저장소 → [{ext, bytes}] (1번부터) */
function blipStore(dgg) {
  const blips = [];
  if (!dgg) return blips;
  const dv = new DataView(dgg.buffer, dgg.byteOffset, dgg.byteLength);
  for (const r of escher(dgg, 0, dgg.length)) {
    if (r.type !== 0xf007) continue; // BSE
    const cbName = dgg[r.body + 33];
    const bp = r.body + 36 + cbName;
    if (bp + 8 > r.body + r.len) {
      blips.push(null);
      continue;
    }
    const inst = dv.getUint16(bp, true) >> 4;
    const btype = dv.getUint16(bp + 2, true);
    const blen = dv.getUint32(bp + 4, true);
    const data = bp + 8;
    const two = inst & 1 ? 32 : 16; // 홀수 instance 는 UID 두 개
    let ext = null;
    if (btype === 0xf01d || btype === 0xf02a) ext = 'jpg';
    else if (btype === 0xf01e) ext = 'png';
    else if (btype === 0xf01f) ext = 'dib';
    if (!ext) {
      blips.push(null); // EMF/WMF/PICT 등 — 그리지 않음
      continue;
    }
    const off = data + two + 1; // UID + tag(1)
    blips.push({ ext, bytes: dgg.slice(off, data + blen) });
  }
  return blips;
}

/** DIB(헤더 없는 BMP) → BMP 파일 바이트 */
export function dibToBmp(dib) {
  const dv = new DataView(dib.buffer, dib.byteOffset, dib.byteLength);
  const hdr = dv.getUint32(0, true);
  const bitCount = dv.getUint16(14, true);
  const clrUsed = hdr >= 40 ? dv.getUint32(32, true) : 0;
  const pal = bitCount <= 8 ? (clrUsed || 1 << bitCount) * 4 : 0;
  const out = new Uint8Array(14 + dib.length);
  const o = new DataView(out.buffer);
  out[0] = 0x42;
  out[1] = 0x4d;
  o.setUint32(2, out.length, true);
  o.setUint32(10, 14 + hdr + pal, true);
  out.set(dib, 14);
  return out;
}

/**
 * @param XLSX SheetJS
 * @param {Uint8Array} bytes .xls 파일
 * @param {{sheet?:number, convertImage?:(img)=>Promise<{ext,bytes}|null>}} opt  convertImage: DIB 등 PDF 에 못 넣는 그림을 PNG 로(브라우저)
 */
export async function modelFromXls(XLSX, bytes, { sheet = 0, convertImage } = {}) {
  const wb = XLSX.read(bytes, { type: 'array', cellNF: true, cellStyles: true });
  const name = wb.SheetNames[sheet];
  const ws = wb.Sheets[name];
  const cfb = XLSX.CFB.read(bytes, { type: 'array' });
  const entry = XLSX.CFB.find(cfb, 'Workbook') || XLSX.CFB.find(cfb, 'Book');
  if (!entry) throw new Error('xls 파일 구조를 읽을 수 없습니다.');
  const u8 = entry.content instanceof Uint8Array ? entry.content : Uint8Array.from(entry.content);

  // ── 전역 ──
  const fonts = [];
  const xfs = [];
  const palette = DEFAULT_PALETTE.slice();
  const sheets = [];
  const dggParts = [];
  const xfExt = new Map(); // XF 번호 → { fg, text, top, bottom, left, right } (argb)
  let last = 0;
  for (const r of records(u8)) {
    const { type, pos, size, dv } = r;
    if (type === 0x0a) break; // EOF (전역 끝)
    if (type === 0x31) {
      const cch = u8[pos + 14];
      fonts.push({
        size: dv.getUint16(pos, true) / 20,
        italic: !!(dv.getUint16(pos + 2, true) & 0x02),
        color: dv.getUint16(pos + 4, true),
        bold: dv.getUint16(pos + 6, true) >= 700,
        underline: u8[pos + 10] > 0,
        name: readUnicode(dv, u8, pos + 15, cch),
      });
    } else if (type === 0xe0) {
      const ifnt = dv.getUint16(pos, true);
      const al = u8[pos + 6];
      const b1 = dv.getUint32(pos + 10, true);
      const b2 = dv.getUint32(pos + 14, true);
      const b3 = dv.getUint16(pos + 18, true);
      xfs.push({
        font: ifnt >= 4 ? ifnt - 1 : ifnt, // BIFF 는 4번 글꼴을 건너뜀
        h: al & 0x07,
        wrap: !!(al & 0x08),
        v: (al >> 4) & 0x07,
        bL: b1 & 0xf, bR: (b1 >> 4) & 0xf, bT: (b1 >> 8) & 0xf, bB: (b1 >> 12) & 0xf,
        cL: (b1 >> 16) & 0x7f, cR: (b1 >> 23) & 0x7f, cT: b2 & 0x7f, cB: (b2 >> 7) & 0x7f,
        fill: (b2 >>> 26) & 0x3f,
        fg: b3 & 0x7f,
      });
    } else if (type === 0x92) {
      const n = dv.getUint16(pos, true);
      for (let i = 0; i < n && i < 56; i++) {
        const p = pos + 2 + i * 4;
        palette[8 + i] = [u8[p], u8[p + 1], u8[p + 2]].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
      }
    } else if (type === 0x87d) {
      // XFEXT: 최신 엑셀이 xls 에 따로 적는 정확한 색 (색표에 없는 색·테마 색)
      const ixfe = dv.getUint16(pos + 14, true);
      const cexts = dv.getUint16(pos + 18, true);
      let q = pos + 20;
      const ext = {};
      const KEY = { 4: 'fg', 7: 'top', 8: 'bottom', 9: 'left', 10: 'right', 13: 'text' };
      for (let i = 0; i < cexts && q + 4 <= pos + size; i++) {
        const et = dv.getUint16(q, true);
        const cb = dv.getUint16(q + 2, true);
        if (KEY[et] && cb >= 12) {
          const xt = dv.getUint16(q + 4, true);
          const tint = dv.getInt16(q + 6, true) / 32767;
          const v = dv.getUint32(q + 8, true);
          let hex = null;
          if (xt === 2) hex = [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
          else if (xt === 3 && THEME[v]) hex = THEME[v];
          else if (xt === 1) hex = palette[v] || null;
          if (hex) ext[KEY[et]] = `FF${tintHex(hex, tint)}`;
        }
        if (!cb) break;
        q += cb;
      }
      xfExt.set(ixfe, ext);
    } else if (type === 0x85) {
      sheets.push({ pos: dv.getUint32(pos, true), kind: u8[pos + 5] });
    } else if (type === 0xeb || (type === 0x3c && last === 0xeb)) {
      dggParts.push(u8.subarray(pos, pos + size));
      if (type === 0xeb) last = 0xeb;
      continue;
    }
    last = type;
  }
  const dgg = dggParts.length ? concat(dggParts) : null;
  const blips = blipStore(dgg);

  // ── 시트 ──
  const wsInfo = sheets.filter((s) => s.kind === 0)[sheet] || sheets[sheet];
  const cellXf = new Map();
  const colInfo = [];
  const rowInfo = new Map();
  let defColW = 8.43;
  let stdWidth = null;
  let defRowH = 15;
  const setup = {};
  const dgParts = [];
  last = 0;
  for (const r of records(u8, wsInfo ? wsInfo.pos : 0)) {
    const { type, pos, size, dv } = r;
    if (type === 0x0a) break;
    const rc = () => [dv.getUint16(pos, true), dv.getUint16(pos + 2, true)];
    switch (type) {
      case 0x201: // BLANK
      case 0x203: // NUMBER
      case 0x27e: // RK
      case 0x204: // LABEL
      case 0xfd: // LABELSST
      case 0x205: // BOOLERR
      case 0x06: {
        // FORMULA
        const [row, col] = rc();
        cellXf.set(`${row},${col}`, dv.getUint16(pos + 4, true));
        break;
      }
      case 0xbd: {
        // MULRK
        const [row, c0] = rc();
        const n = (size - 6) / 6;
        for (let i = 0; i < n; i++) cellXf.set(`${row},${c0 + i}`, dv.getUint16(pos + 4 + i * 6, true));
        break;
      }
      case 0xbe: {
        // MULBLANK
        const [row, c0] = rc();
        const n = (size - 6) / 2;
        for (let i = 0; i < n; i++) cellXf.set(`${row},${c0 + i}`, dv.getUint16(pos + 4 + i * 2, true));
        break;
      }
      case 0x7d: // COLINFO
        colInfo.push({ c1: dv.getUint16(pos, true), c2: dv.getUint16(pos + 2, true), w: dv.getUint16(pos + 4, true) / 256, xf: dv.getUint16(pos + 6, true), hidden: !!(dv.getUint16(pos + 8, true) & 1) });
        break;
      case 0x55: // DEFCOLWIDTH
        defColW = dv.getUint16(pos, true) + 0.71;
        break;
      case 0x99: // STANDARDWIDTH
        stdWidth = dv.getUint16(pos, true) / 256;
        break;
      case 0x225: // DEFAULTROWHEIGHT
        defRowH = dv.getUint16(pos + 2, true) / 20 || defRowH;
        break;
      case 0x208: {
        // ROW
        const g = dv.getUint32(pos + 12, true);
        rowInfo.set(dv.getUint16(pos, true), { h: (dv.getUint16(pos + 6, true) & 0x7fff) / 20, hidden: !!(g & 0x20), xf: g & 0x80 ? (g >> 16) & 0xfff : null });
        break;
      }
      case 0xa1: {
        // SETUP
        const g = dv.getUint16(pos + 10, true);
        setup.paperSize = dv.getUint16(pos, true);
        setup.scale = dv.getUint16(pos + 2, true);
        setup.fitWidth = dv.getUint16(pos + 6, true);
        setup.fitHeight = dv.getUint16(pos + 8, true);
        setup.noPls = !!(g & 0x04);
        setup.portrait = !!(g & 0x02);
        break;
      }
      case 0x81:
        setup.fitToPage = !!(dv.getUint16(pos, true) & 0x100);
        break;
      case 0x83:
        setup.hCenter = !!dv.getUint16(pos, true);
        break;
      case 0x84:
        setup.vCenter = !!dv.getUint16(pos, true);
        break;
      case 0xec:
        dgParts.push(u8.subarray(pos, pos + size));
        break;
      case 0x3c:
        if (last === 0xec) dgParts.push(u8.subarray(pos, pos + size));
        break;
      default:
    }
    if (type !== 0x3c) last = type;
  }
  if (stdWidth) defColW = stdWidth;

  // ── 색·서식 변환 ──
  const color = (icv, auto = '000000') => {
    if (icv === 64 || icv === 0x7fff || icv === undefined) return { argb: `FF${auto}` };
    if (icv === 65) return { argb: 'FFFFFFFF' };
    const hex = palette[icv];
    return hex ? { argb: `FF${hex}` } : { argb: `FF${auto}` };
  };
  const styleCache = new Map();
  const styleOf = (xfi) => {
    if (xfi === undefined || xfi === null || !xfs[xfi]) return {};
    if (styleCache.has(xfi)) return styleCache.get(xfi);
    const x = xfs[xfi];
    const f = fonts[x.font] || fonts[0] || {};
    const ex = xfExt.get(xfi) || {};
    const pick = (k, base) => (ex[k] ? { argb: ex[k] } : base);
    const side = (st, c, k) => (st ? { style: BORDER[st] || 'thin', color: pick(k, color(c)) } : undefined);
    const st = {
      font: { name: f.name, size: f.size, bold: f.bold, italic: f.italic, underline: f.underline, color: pick('text', color(f.color === 0x7fff ? 64 : f.color)) },
      alignment: { horizontal: HALIGN[x.h], vertical: VALIGN[x.v] || 'bottom', wrapText: x.wrap },
      border: { left: side(x.bL, x.cL, 'left'), right: side(x.bR, x.cR, 'right'), top: side(x.bT, x.cT, 'top'), bottom: side(x.bB, x.cB, 'bottom') },
      fill: x.fill === 1 ? { type: 'pattern', pattern: 'solid', fgColor: pick('fg', color(x.fg, 'FFFFFF')) } : undefined,
    };
    styleCache.set(xfi, st);
    return st;
  };
  const colOf = (c0) => colInfo.find((ci) => c0 >= ci.c1 && c0 <= ci.c2);
  const colPt = (c) => {
    const ci = colOf(c - 1);
    if (ci?.hidden) return 0;
    return colWidthPt(ci ? ci.w : defColW);
  };
  const rowPt = (r) => {
    const ri = rowInfo.get(r - 1);
    if (ri?.hidden) return 0;
    return ri ? ri.h : defRowH;
  };

  // ── 영역 ──
  const names = wb.Workbook?.Names || [];
  const pa = names.find((n) => n.Name === '_xlnm.Print_Area' && (n.Sheet === sheet || String(n.Ref).startsWith(`${name}!`) || String(n.Ref).startsWith(`'${name}'!`)));
  const ref = pa ? String(pa.Ref).split(',')[0].replace(/^.*!/, '') : ws['!ref'];
  const rng = XLSX.utils.decode_range(ref.replace(/\$/g, ''));
  const area = { r1: rng.s.r + 1, c1: rng.s.c + 1, r2: rng.e.r + 1, c2: rng.e.c + 1 };

  // ── 그림·선 (Escher) ──
  const images = [];
  const lines = [];
  if (dgParts.length) {
    const dg = concat(dgParts);
    const dv = new DataView(dg.buffer, dg.byteOffset, dg.byteLength);
    let cur = null;
    const flush = () => {
      if (!cur?.anchor) return;
      const a = cur.anchor;
      const pos = (col, dx, row, dy) => ({ col: col + 1, dxPt: (dx / 1024) * colPt(col + 1), row: row + 1, dyPt: (dy / 256) * rowPt(row + 1) });
      const tl = pos(a.colL, a.dxL, a.rwT, a.dyT);
      const br = pos(a.colR, a.dxR, a.rwB, a.dyB);
      if (cur.pib && blips[cur.pib - 1]) images.push({ ...blips[cur.pib - 1], tl, br });
      else if (cur.spt === 20 || cur.spt === 32) lines.push({ tl, br, widthPt: cur.lineW ?? 0.75, color: cur.lineColor || '000000' });
    };
    for (const r of escher(dg, 0, dg.length)) {
      if (r.type === 0xf004) {
        flush();
        cur = {};
      } else if (!cur) continue;
      else if (r.type === 0xf00a) cur.spt = r.inst;
      else if (r.type === 0xf00b) {
        for (let i = 0; i < r.inst; i++) {
          const p = r.body + i * 6;
          if (p + 6 > r.body + r.len) break;
          const pid = dv.getUint16(p, true) & 0x3fff;
          const val = dv.getUint32(p + 2, true);
          if (pid === 0x104) cur.pib = val;
          else if (pid === 0x1c0) cur.lineColor = [val & 0xff, (val >> 8) & 0xff, (val >> 16) & 0xff].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
          else if (pid === 0x1cb) cur.lineW = val / 12700;
        }
      } else if (r.type === 0xf010 && r.len >= 18) {
        const g = (o) => dv.getUint16(r.body + o, true);
        cur.anchor = { colL: g(2), dxL: g(4), rwT: g(6), dyT: g(8), colR: g(10), dxR: g(12), rwB: g(14), dyB: g(16) };
      }
    }
    flush();
  }
  // PDF 에 바로 못 넣는 그림(DIB 등) 변환
  for (let i = images.length - 1; i >= 0; i--) {
    const img = images[i];
    if (img.ext === 'png' || img.ext === 'jpg') continue;
    const conv = convertImage ? await convertImage({ ...img, bytes: img.ext === 'dib' ? dibToBmp(img.bytes) : img.bytes, ext: img.ext === 'dib' ? 'bmp' : img.ext }) : null;
    if (conv) images[i] = { ...img, ...conv };
    else images.splice(i, 1);
  }

  const m = ws['!margins'] || {};
  return {
    area,
    colPt,
    rowPt,
    cell: (r, c) => {
      const addr = XLSX.utils.encode_cell({ r: r - 1, c: c - 1 });
      const x = ws[addr];
      let xfi = cellXf.get(`${r - 1},${c - 1}`);
      if (xfi === undefined) xfi = rowInfo.get(r - 1)?.xf ?? colOf(c - 1)?.xf;
      const st = styleOf(xfi);
      let value = x ? x.v : null;
      // 날짜 서식은 SheetJS 가 만든 글자 그대로
      if (x && x.t === 'n' && x.z && /[ymd]/i.test(String(x.z).replace(/"[^"]*"/g, '')) && x.w) value = x.w;
      if (x && x.t === 'e') value = x.w || '';
      return { value, numFmt: x?.z === 'General' ? undefined : x?.z, ...st };
    },
    merges: (ws['!merges'] || []).map((g) => ({ r1: g.s.r + 1, c1: g.s.c + 1, r2: g.e.r + 1, c2: g.e.c + 1 })),
    images,
    lines,
    pageSetup: {
      paperSize: setup.noPls ? 9 : setup.paperSize || 9,
      orientation: setup.noPls ? 'portrait' : setup.portrait === false ? 'landscape' : 'portrait',
      scale: setup.scale || 100,
      fitToPage: !!setup.fitToPage,
      horizontalCentered: !!setup.hCenter,
      verticalCentered: !!setup.vCenter,
      margins: { left: m.left ?? 0.7, right: m.right ?? 0.7, top: m.top ?? 0.75, bottom: m.bottom ?? 0.75 },
    },
    theme: {},
  };
}
