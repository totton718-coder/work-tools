// 엑셀 시트 → PDF (브라우저 안에서, 설치 프로그램 없이)
// 구조: [읽기] xlsx(ExcelJS 읽기 전용) 또는 xls(xls-model.js) → 공통 "시트 모델" → [그리기] pdf-lib
// 시트 모델:
//   area {r1,c1,r2,c2}, colPt(c), rowPt(r), cell(r,c) → {value, numFmt, font, alignment, border, fill} (ExcelJS 모양),
//   merges ['A1:B2'], images [{bytes, ext, tl:{col,row,dxPt,dyPt}, br:{…}}] (col/row 1부터),
//   lines [{tl, br, widthPt, color}], pageSetup {paperSize, orientation, margins, scale, fitToPage, horizontalCentered, verticalCentered}, theme
// 한글은 Pretendard, Pretendard 에 없는 글자(한자 見積書 등)는 보조 글꼴(fallback)로 그린다.
import { PDFDocument, rgb, LineCapStyle } from 'pdf-lib';
import JSZip from 'jszip';
import { fontkitAdapter } from './fontkit-adapter.js';
import { formatCellValue } from './numfmt.js';
import { parseXml, els, children } from './ooxml.js';

const EMU_PER_PT = 12700;
const PAPER = { 9: [595.28, 841.89], 8: [841.89, 1190.55], 1: [612, 792] }; // A4, A3, Letter
const MDW = 8; // 기본 글꼴(돋움/맑은 고딕 11) 숫자 폭(px) — 열 너비 환산용
export const colWidthPt = (w, mdw = MDW) => (Math.trunc(((256 * w + Math.trunc(128 / mdw)) / 256) * mdw) * 72) / 96;

// 테마 색 번호 → 색 (엑셀은 0,1 / 2,3 순서가 테마 파일과 반대)
const THEME_ORDER = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'];
const INDEXED = { 8: '000000', 9: 'FFFFFF', 10: 'FF0000', 12: '0000FF', 64: '000000', 65: 'FFFFFF' };

function applyTint(hex, tint) {
  if (!tint) return hex;
  const c = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const t = c.map((v) => Math.round(tint < 0 ? v * (1 + tint) : v + (255 - v) * tint));
  return t.map((v) => v.toString(16).padStart(2, '0')).join('');
}
const hexRgb = (hex) => rgb(parseInt(hex.slice(0, 2), 16) / 255, parseInt(hex.slice(2, 4), 16) / 255, parseInt(hex.slice(4, 6), 16) / 255);

function colorOf(c, theme, fallback) {
  if (!c) return fallback;
  let hex = null;
  if (c.argb) hex = c.argb.slice(-6);
  else if (c.theme !== undefined) hex = theme[THEME_ORDER[c.theme]] || null;
  else if (c.indexed !== undefined) hex = INDEXED[c.indexed] || null;
  if (!hex) return fallback;
  return hexRgb(applyTint(hex, c.tint));
}

export function parseRange(ref) {
  const m = /^\$?([A-Z]+)\$?(\d+)(?::\$?([A-Z]+)\$?(\d+))?$/.exec(String(ref).replace(/^.*!/, ''));
  const col = (s) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  return { c1: col(m[1]), r1: Number(m[2]), c2: col(m[3] || m[1]), r2: Number(m[4] || m[2]) };
}

const BORDER_W = { hair: 0.35, thin: 0.6, dotted: 0.6, dashed: 0.6, dashDot: 0.6, dashDotDot: 0.6, medium: 1.2, mediumDashed: 1.2, mediumDashDot: 1.2, mediumDashDotDot: 1.2, thick: 1.8, double: 0.5, slantDashDot: 1.2 };
const BORDER_DASH = { dotted: [0.8, 1.2], dashed: [3, 2], hair: undefined, mediumDashed: [4, 2], dashDot: [3, 1.5, 1, 1.5], dashDotDot: [3, 1.5, 1, 1.5, 1, 1.5] };

function cellText(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map((r) => r.text).join('');
    if ('result' in v) return v.result ?? null;
    // ExcelJS 는 계산 결과가 0 인 수식의 값을 빼고 읽음 → 0 으로 표시(엑셀도 0 → 회계서식 "-")
    if ('formula' in v || 'sharedFormula' in v) return 0;
    if (v.text !== undefined) return v.text;
    if (v.error) return v.error;
    if (v instanceof Date) return v;
  }
  return v;
}

/** 굵은 글꼴로 그릴지 (HY견고딕·헤드라인 등은 원래 굵은 글꼴) */
const isHeavy = (name) => /견고딕|헤드라인|HY.*고딕|Black|ExtraBold/i.test(name || '');

// ───────────────────────── xlsx → 시트 모델 (ExcelJS 읽기 전용) ─────────────────────────

/** 그림 판(drawing)의 선 도형 (ExcelJS 는 읽지 않음) */
async function lineShapes(zip) {
  const out = [];
  for (const name of Object.keys(zip.files).filter((n) => /^xl\/drawings\/drawing\d+\.xml$/.test(n))) {
    const doc = parseXml(await zip.file(name).async('string'));
    for (const anchor of els(doc, 'twoCellAnchor')) {
      const geom = els(anchor, 'prstGeom')[0]?.getAttribute('prst');
      if (geom !== 'line' && geom !== 'straightConnector1') continue;
      const pos = (tag) => {
        const p = children(anchor, tag)[0];
        const g = (n) => Number(children(p, n)[0].textContent);
        return { col: g('col') + 1, dxPt: g('colOff') / EMU_PER_PT, row: g('row') + 1, dyPt: g('rowOff') / EMU_PER_PT };
      };
      const ln = els(anchor, 'ln')[0];
      const w = ln?.getAttribute('w') ? Number(ln.getAttribute('w')) / EMU_PER_PT : 0.75;
      const clr = ln && els(ln, 'srgbClr')[0]?.getAttribute('val');
      out.push({ tl: pos('from'), br: pos('to'), widthPt: w, color: clr || '000000' });
    }
  }
  return out;
}

async function themeColors(zip) {
  const f = Object.keys(zip.files).find((n) => /^xl\/theme\/theme\d+\.xml$/.test(n));
  const theme = {};
  if (!f) return theme;
  const doc = parseXml(await zip.file(f).async('string'));
  const scheme = els(doc, 'clrScheme')[0];
  if (!scheme) return theme;
  for (const k of children(scheme)) {
    const c = children(k)[0];
    if (c) theme[k.localName] = c.getAttribute('lastClr') || c.getAttribute('val');
  }
  return theme;
}

export async function modelFromXlsx(xlsxBytes, ExcelJS, sheet = 0) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(xlsxBytes);
  const ws = wb.worksheets[sheet];
  const zip = await JSZip.loadAsync(xlsxBytes);
  const images = [];
  for (const img of ws.getImages()) {
    const media = wb.getImage(Number(img.imageId));
    if (!media?.buffer) continue;
    const tl = img.range.tl;
    const br = img.range.br;
    const anchor = (a) => ({ col: a.nativeCol + 1, dxPt: a.nativeColOff / EMU_PER_PT, row: a.nativeRow + 1, dyPt: a.nativeRowOff / EMU_PER_PT });
    const ext = img.range.ext ? { wPt: (img.range.ext.width * 72) / 96, hPt: (img.range.ext.height * 72) / 96 } : null;
    images.push({ bytes: media.buffer instanceof Uint8Array ? media.buffer : new Uint8Array(media.buffer), ext: media.extension, tl: anchor(tl), br: br ? anchor(br) : null, size: ext });
  }
  return {
    area: parseRange(ws.pageSetup?.printArea?.split('&&')[0] || ws.dimensions?.range || 'A1:A1'),
    colPt: (c) => {
      const col = ws.getColumn(c);
      return col.hidden ? 0 : colWidthPt(col.width ?? ws.properties.defaultColWidth ?? 8.43);
    },
    rowPt: (r) => {
      const row = ws.getRow(r);
      return row.hidden ? 0 : row.height ?? ws.properties.defaultRowHeight ?? 15;
    },
    cell: (r, c) => {
      const x = ws.getCell(r, c);
      return { value: cellText(x.value), numFmt: x.numFmt, font: x.font, alignment: x.alignment, border: x.border, fill: x.fill };
    },
    merges: ws.model.merges || [],
    images,
    lines: await lineShapes(zip),
    pageSetup: ws.pageSetup || {},
    theme: await themeColors(zip),
  };
}

// ───────────────────────── 시트 모델 → PDF ─────────────────────────

/** 글자를 "주 글꼴로 되는 부분 / 보조 글꼴(한자 등)이 필요한 부분"으로 나눔 */
function makeTextKit(primary, fallback) {
  const has = new Set(primary.getCharacterSet());
  const hasFb = fallback ? new Set(fallback.getCharacterSet()) : null;
  const runs = (text) => {
    const out = [];
    for (let ch of text) {
      let cp = ch.codePointAt(0);
      // 한글 입력기로 바꾼 한자는 "호환용 한자"(U+F900~)인 경우가 많음 → 표준 한자로
      if (!has.has(cp) && !(hasFb && hasFb.has(cp))) {
        const n = ch.normalize('NFC');
        if (n !== ch && [...n].length === 1) {
          ch = n;
          cp = n.codePointAt(0);
        }
      }
      const f = has.has(cp) || !hasFb || !hasFb.has(cp) ? primary : fallback;
      const last = out[out.length - 1];
      if (last && last.font === f) last.text += ch;
      else out.push({ font: f, text: ch });
    }
    return out;
  };
  return {
    width: (text, size) => runs(text).reduce((w, r) => w + r.font.widthOfTextAtSize(r.text, size), 0),
    draw: (page, text, opt) => {
      let x = opt.x;
      for (const r of runs(text)) {
        page.drawText(r.text, { ...opt, x, font: r.font });
        x += r.font.widthOfTextAtSize(r.text, opt.size);
      }
    },
  };
}

/**
 * @param model 시트 모델
 * @param {{fonts:{regular:Uint8Array, bold?:Uint8Array, fallback?:Uint8Array}, title?:string}} opt
 */
export async function renderModelToPdf(model, { fonts, title } = {}) {
  const { area, theme = {} } = model;
  const colW = [];
  for (let c = 1; c <= area.c2 + 1; c++) colW[c] = model.colPt(c);
  const rowH = [];
  for (let r = 1; r <= area.r2 + 1; r++) rowH[r] = model.rowPt(r);
  // 좌표: 인쇄 영역 왼쪽 위 = 0. 영역 밖(왼쪽·위)의 그림도 계산되게 음수 좌표 허용
  const colX = [];
  colX[area.c1] = 0;
  for (let c = area.c1 + 1; c <= area.c2 + 1; c++) colX[c] = colX[c - 1] + colW[c - 1];
  for (let c = area.c1 - 1; c >= 1; c--) colX[c] = colX[c + 1] - (colW[c] ?? model.colPt(c));
  const rowY = [];
  rowY[area.r1] = 0;
  for (let r = area.r1 + 1; r <= area.r2 + 1; r++) rowY[r] = rowY[r - 1] + rowH[r - 1];
  for (let r = area.r1 - 1; r >= 1; r--) rowY[r] = rowY[r + 1] - (rowH[r] ?? model.rowPt(r));
  const xAt = (col, dx = 0) => (colX[col] ?? colX[area.c2 + 1] + (col - area.c2 - 1) * 48) + dx;
  const yAt = (row, dy = 0) => (rowY[row] ?? rowY[area.r2 + 1] + (row - area.r2 - 1) * 15) + dy;
  const contentW = colX[area.c2 + 1];
  const contentH = rowY[area.r2 + 1];

  // ── 종이·배율 ──
  const ps = model.pageSetup || {};
  let [pw, ph] = PAPER[ps.paperSize] || PAPER[9];
  if (ps.orientation === 'landscape') [pw, ph] = [ph, pw];
  const m = ps.margins || { left: 0.7, right: 0.7, top: 0.75, bottom: 0.75 };
  const availW = pw - (m.left + m.right) * 72;
  const availH = ph - (m.top + m.bottom) * 72;
  const fit = Math.min(availW / contentW, availH / contentH);
  let s = ps.fitToPage ? Math.min(1, fit) : (ps.scale || 100) / 100;
  if (s > fit) s = fit; // 한 쪽을 넘으면 맞춰 줄임
  const ox = m.left * 72 + (ps.horizontalCentered ? (availW - contentW * s) / 2 : 0);
  const oy = m.top * 72 + (ps.verticalCentered ? (availH - contentH * s) / 2 : 0);
  const X = (x) => ox + x * s;
  const Y = (y) => ph - (oy + y * s);

  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkitAdapter);
  const fReg = await pdf.embedFont(fonts.regular, { subset: true });
  const fBold = fonts.bold ? await pdf.embedFont(fonts.bold, { subset: true }) : fReg;
  const fFb = fonts.fallback ? await pdf.embedFont(fonts.fallback, { subset: true }) : null;
  const kitReg = makeTextKit(fReg, fFb);
  const kitBold = makeTextKit(fBold, fFb);
  if (title) pdf.setTitle(title);
  pdf.setCreator('소액경비 집행서류 자동화');
  const page = pdf.addPage([pw, ph]);

  // ── 병합 ──
  const mergeAt = new Map();
  for (const ref of model.merges) {
    const g = typeof ref === 'string' ? parseRange(ref) : ref;
    for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) mergeAt.set(`${r},${c}`, { ...g, master: r === g.r1 && c === g.c1 });
  }
  const rectOf = (g) => ({ x: colX[g.c1], y: rowY[g.r1], w: xAt(g.c2 + 1) - colX[g.c1], h: yAt(g.r2 + 1) - rowY[g.r1] });
  const cellRect = (r, c, mg) => (mg ? rectOf(mg) : { x: colX[c], y: rowY[r], w: colW[c], h: rowH[r] });

  // ── 1) 채우기 ──
  for (let r = area.r1; r <= area.r2; r++) {
    for (let c = area.c1; c <= area.c2; c++) {
      const mg = mergeAt.get(`${r},${c}`);
      if (mg && !mg.master) continue;
      const fill = model.cell(r, c).fill;
      if (!fill || fill.type !== 'pattern' || fill.pattern !== 'solid') continue;
      const col = colorOf(fill.fgColor, theme, null);
      if (!col) continue;
      const rc = cellRect(r, c, mg);
      page.drawRectangle({ x: X(rc.x), y: Y(rc.y + rc.h), width: rc.w * s, height: rc.h * s, color: col });
    }
  }

  // ── 2) 그림 (직인·로고 등) ──
  for (const img of model.images) {
    if (img.tl.row > area.r2 || img.tl.col > area.c2) continue;
    const x1 = xAt(img.tl.col, img.tl.dxPt);
    const y1 = yAt(img.tl.row, img.tl.dyPt);
    let x2;
    let y2;
    if (img.br) {
      x2 = xAt(img.br.col, img.br.dxPt);
      y2 = yAt(img.br.row, img.br.dyPt);
    } else if (img.size) {
      x2 = x1 + img.size.wPt;
      y2 = y1 + img.size.hPt;
    } else continue;
    if (!(x2 > x1 && y2 > y1)) continue;
    try {
      const embedded = img.ext === 'png' ? await pdf.embedPng(img.bytes) : await pdf.embedJpg(img.bytes);
      page.drawImage(embedded, { x: X(x1), y: Y(y2), width: (x2 - x1) * s, height: (y2 - y1) * s });
    } catch {
      /* 그릴 수 없는 그림 형식은 건너뜀 */
    }
  }

  // ── 3) 글자 ──
  for (let r = area.r1; r <= area.r2; r++) {
    for (let c = area.c1; c <= area.c2; c++) {
      const mg = mergeAt.get(`${r},${c}`);
      if (mg && !mg.master) continue;
      const cell = model.cell(r, c);
      const raw = cell.value;
      if (raw === null || raw === undefined || raw === '') continue;
      const fmt = formatCellValue(raw, cell.numFmt);
      if (!fmt.text) continue;
      const fnt = cell.font || {};
      const kit = fnt.bold || isHeavy(fnt.name) ? kitBold : kitReg;
      let size = (fnt.size || 11) * s;
      const color = colorOf(fnt.color, theme, rgb(0, 0, 0));
      const al = cell.alignment || {};
      const rc = cellRect(r, c, mg);
      const pad = 2.5;
      let hz = al.horizontal || (typeof raw === 'number' ? 'right' : 'left');
      if (fmt.fillAlign) hz = 'right'; // 회계 서식(* 채움) → 오른쪽 붙임
      if (hz === 'centerContinuous' || hz === 'distributed' || hz === 'fill') hz = 'center';
      if (hz === 'justify') hz = 'left';
      // 대신 쓰는 글꼴(Pretendard)이 맑은 고딕보다 조금 넓음 → 칸을 넘으면 줄 바꿈 대신 글자를 줄임
      const room = rc.w * s - pad * 2;
      const oneLine = kit.width(fmt.text, size);
      // 왼쪽 정렬·줄바꿈 없는 글자는 엑셀처럼 옆 칸으로 넘치게 두고, 나머지(가운데·오른쪽·병합·줄바꿈)는 칸에 맞춰 줄임
      if (oneLine > room && !fmt.text.includes('\n') && (al.wrapText || mg || hz !== 'left')) {
        const need = (room / oneLine) * 0.98; // 딱 맞추면 소수점 오차로 줄 바뀜 → 2% 여유
        if (need >= 0.8) size *= need; // 20% 이내면 줄여서 한 줄
        else if (!/\s/.test(fmt.text.trim())) size *= Math.max(0.75, need); // 띄어쓰기 없는 글자는 25%까지 줄이고 나머지는 줄 바꿈
      }
      const lines = al.wrapText ? wrapLines(fmt.text, kit, size, room) : String(fmt.text).split(/\r?\n/);
      const lineH = size * 1.2;
      const blockH = lineH * lines.length;
      const top = Y(rc.y);
      const boxH = rc.h * s;
      let firstBase;
      const vt = al.vertical || 'bottom';
      if (vt === 'top') firstBase = top - size * 0.95;
      else if (vt === 'middle' || vt === 'center' || vt === 'distributed' || vt === 'justify') firstBase = top - (boxH - blockH) / 2 - lineH + size * 0.32;
      else firstBase = top - boxH + (blockH - lineH) + size * 0.28;
      lines.forEach((ln, i) => {
        const w = kit.width(ln, size);
        const rightPad = fmt.fillAlign ? pad + size * 0.35 : pad;
        let x = X(rc.x) + pad;
        if (hz === 'center') x = X(rc.x) + (rc.w * s - w) / 2;
        else if (hz === 'right') x = X(rc.x) + rc.w * s - rightPad - w;
        const y = firstBase - i * lineH;
        kit.draw(page, ln, { x, y, size, color });
        if (fnt.underline) page.drawLine({ start: { x, y: y - size * 0.12 }, end: { x: x + w, y: y - size * 0.12 }, thickness: Math.max(0.5, size * 0.06), color });
      });
    }
  }

  // ── 4) 테두리 ──
  const drawEdge = (b, x1, y1, x2, y2) => {
    if (!b || !b.style) return;
    const thickness = (BORDER_W[b.style] ?? 0.6) * Math.max(0.6, s);
    const color = colorOf(b.color, theme, rgb(0, 0, 0));
    const opt = { thickness, color, dashArray: BORDER_DASH[b.style], lineCap: LineCapStyle.Butt };
    if (b.style === 'double') {
      const d = 0.9 * Math.max(0.6, s);
      const vertical = x1 === x2;
      page.drawLine({ start: { x: X(x1) - (vertical ? d : 0), y: Y(y1) + (vertical ? 0 : d) }, end: { x: X(x2) - (vertical ? d : 0), y: Y(y2) + (vertical ? 0 : d) }, ...opt });
      page.drawLine({ start: { x: X(x1) + (vertical ? d : 0), y: Y(y1) - (vertical ? 0 : d) }, end: { x: X(x2) + (vertical ? d : 0), y: Y(y2) - (vertical ? 0 : d) }, ...opt });
      return;
    }
    page.drawLine({ start: { x: X(x1), y: Y(y1) }, end: { x: X(x2), y: Y(y2) }, ...opt });
  };
  for (let r = area.r1; r <= area.r2; r++) {
    for (let c = area.c1; c <= area.c2; c++) {
      const b = model.cell(r, c).border;
      if (!b) continue;
      const mg = mergeAt.get(`${r},${c}`);
      const x1 = colX[c];
      const x2 = colX[c + 1];
      const y1 = rowY[r];
      const y2 = rowY[r + 1];
      // 병합 칸 안쪽 선은 그리지 않음
      if (!mg || r === mg.r1) drawEdge(b.top, x1, y1, x2, y1);
      if (!mg || r === mg.r2) drawEdge(b.bottom, x1, y2, x2, y2);
      if (!mg || c === mg.c1) drawEdge(b.left, x1, y1, x1, y2);
      if (!mg || c === mg.c2) drawEdge(b.right, x2, y1, x2, y2);
    }
  }

  // ── 5) 선 도형 (제목 밑줄 등) ──
  for (const ln of model.lines || []) {
    if (ln.tl.row > area.r2) continue;
    page.drawLine({
      start: { x: X(xAt(ln.tl.col, ln.tl.dxPt)), y: Y(yAt(ln.tl.row, ln.tl.dyPt)) },
      end: { x: X(xAt(ln.br.col, ln.br.dxPt)), y: Y(yAt(ln.br.row, ln.br.dyPt)) },
      thickness: Math.max(0.5, ln.widthPt * s),
      color: hexRgb(ln.color),
    });
  }

  return pdf.save();
}

/** xlsx 바이트 → PDF (기존 호출 방식 유지) */
export async function renderSheetToPdf(xlsxBytes, { ExcelJS, fonts, sheet = 0, title } = {}) {
  return renderModelToPdf(await modelFromXlsx(xlsxBytes, ExcelJS, sheet), { fonts, title });
}

/** 칸 너비에 맞게 줄 나누기 (띄어쓰기 우선, 안 되면 글자 단위) */
function wrapLines(text, kit, size, maxW) {
  const out = [];
  for (const para of String(text).split(/\r?\n/)) {
    let line = '';
    for (const word of para.split(/(\s+)/)) {
      if (kit.width(line + word, size) <= maxW) {
        line += word;
        continue;
      }
      if (!line) {
        // 단어 하나가 칸보다 김 → 글자 단위
        for (const ch of word) {
          if (kit.width(line + ch, size) > maxW && line) {
            out.push(line);
            line = '';
          }
          line += ch;
        }
        continue;
      }
      out.push(line.trimEnd());
      line = word.trimStart();
      if (kit.width(line, size) > maxW) {
        let cut = '';
        for (const ch of line) {
          if (kit.width(cut + ch, size) > maxW && cut) {
            out.push(cut);
            cut = '';
          }
          cut += ch;
        }
        line = cut;
      }
    }
    out.push(line);
  }
  return out.filter((l, i, a) => l !== '' || a.length === 1);
}
