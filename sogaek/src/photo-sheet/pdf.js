// 사진대지 → PDF (A4 세로, 한글 폰트 임베드)
import { PDFDocument, rgb } from 'pdf-lib';
import { fontkitAdapter } from '../shared/fontkit-adapter.js';
import { fontRegular } from '../shared/fonts.js';
import { PAGE, SLOTS_PER_PAGE, TEXT, geometry, fitCaption, CAPTION_LINE_H } from './layout.js';
import { renderSlotJpeg } from './images.js';

const PT_PER_MM = 72 / 25.4;
const pt = (mm) => mm * PT_PER_MM;
const MM_PER_PT = 25.4 / 72;
const INK = rgb(0.1, 0.1, 0.1);
const LINE = rgb(0.2, 0.2, 0.2);

/** 내용(사진 또는 설명)이 있는 마지막 쪽까지의 쪽 수 */
export function contentPageCount(slots) {
  let last = -1;
  slots.forEach((s, i) => {
    if (s.photoId || (s.caption && s.caption.trim())) last = i;
  });
  return last < 0 ? 0 : Math.floor(last / SLOTS_PER_PAGE) + 1;
}

/** 기준선 y(mm, 위에서부터) — 박스 세로 가운데에 글자가 오도록 */
const baselineIn = (boxY, boxH, sizePt) => boxY + boxH / 2 + sizePt * MM_PER_PT * 0.36;

/**
 * @param {{title:string, caseName:string, date:string, fit:'auto'|'cover'|'contain', slots:Array<{photoId,caption,rotation,fit}>}} sheet  (slot.fit 이 있으면 그 칸만 우선)
 * @param {(id:string)=>Blob} getBlob
 * @param {(done:number,total:number)=>void} [onProgress]
 */
export async function buildPhotoSheetPdf(sheet, getBlob, onProgress = () => {}) {
  const pages = contentPageCount(sheet.slots);
  if (!pages) throw new Error('배치한 사진이 없습니다. 사진을 칸에 넣은 뒤 다시 눌러 주세요.');

  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkitAdapter);
  const font = await doc.embedFont(fontRegular(), { subset: true });
  doc.setTitle(sheet.title || '사진 대지');
  doc.setCreator('소액경비 집행서류 자동화');
  doc.setProducer('pdf-lib');

  const H = PAGE.h;
  const text = (page, str, xMm, baselineMm, size) => page.drawText(str, { x: pt(xMm), y: pt(H - baselineMm), size, font, color: INK });
  const widthMm = (str, size) => font.widthOfTextAtSize(str, size) * MM_PER_PT;

  const total = sheet.slots.slice(0, pages * SLOTS_PER_PAGE).filter((s) => s.photoId).length;
  let done = 0;
  const jpgCache = new Map(); // 같은 사진·같은 설정이면 한 번만 변환

  for (let p = 0; p < pages; p++) {
    const page = doc.addPage([pt(PAGE.w), pt(PAGE.h)]);

    // 제목 (글자 사이를 띄워 가운데 정렬)
    const title = (sheet.title || '').trim();
    if (title) {
      const chars = [...title.replace(/\s+/g, '')];
      const gap = TEXT.titleSize * TEXT.titleSpacing * MM_PER_PT;
      const widths = chars.map((c) => widthMm(c, TEXT.titleSize));
      const totalW = widths.reduce((a, b) => a + b, 0) + gap * (chars.length - 1);
      let x = geometry.title.cx - totalW / 2;
      const by = baselineIn(geometry.title.y, geometry.title.h, TEXT.titleSize);
      chars.forEach((c, i) => {
        text(page, c, x, by, TEXT.titleSize);
        x += widths[i] + gap;
      });
    }
    // 건명(왼쪽) · 날짜(오른쪽)
    const my = baselineIn(geometry.meta.y, geometry.meta.h, TEXT.metaSize);
    if (sheet.caseName && sheet.caseName.trim()) text(page, `건명 : ${sheet.caseName.trim()}`, geometry.meta.left, my, TEXT.metaSize);
    if (sheet.date && sheet.date.trim()) {
      const d = sheet.date.trim();
      text(page, d, geometry.meta.right - widthMm(d, TEXT.metaSize), my, TEXT.metaSize);
    }

    // 칸
    for (let c = 0; c < SLOTS_PER_PAGE; c++) {
      const slot = sheet.slots[p * SLOTS_PER_PAGE + c] || {};
      const cell = geometry.cells[c];
      if (slot.photoId) {
        const blob = getBlob(slot.photoId);
        const fit = slot.fit || sheet.fit;
        const key = `${slot.photoId}|${fit}|${slot.rotation || 0}`;
        let jpg = jpgCache.get(key);
        if (!jpg) {
          const bytes = await renderSlotJpeg(blob, cell.photo.w, cell.photo.h, fit, slot.rotation || 0);
          jpg = await doc.embedJpg(bytes);
          jpgCache.set(key, jpg);
        }
        page.drawImage(jpg, { x: pt(cell.photo.x), y: pt(H - cell.photo.y - cell.photo.h), width: pt(cell.photo.w), height: pt(cell.photo.h) });
        onProgress(++done, total);
      }
      // 테두리 + 설명 칸 구분선
      page.drawRectangle({ x: pt(cell.x), y: pt(H - cell.y - cell.h), width: pt(cell.w), height: pt(cell.h), borderColor: LINE, borderWidth: 0.7 });
      page.drawLine({
        start: { x: pt(cell.caption.x), y: pt(H - cell.caption.y) },
        end: { x: pt(cell.caption.x + cell.caption.w), y: pt(H - cell.caption.y) },
        thickness: 0.7,
        color: LINE,
      });
      const cap = (slot.caption || '').trim();
      if (cap) {
        const { size, lines } = fitCaption((t, sz) => font.widthOfTextAtSize(t, sz), cap);
        const lineH = size * MM_PER_PT * CAPTION_LINE_H;
        const first = baselineIn(cell.caption.y, cell.caption.h, size) - ((lines.length - 1) * lineH) / 2;
        lines.forEach((ln, i) => {
          text(page, ln, cell.caption.x + cell.caption.w / 2 - widthMm(ln, size) / 2, first + i * lineH, size);
        });
      }
    }

    if (pages > 1) {
      const no = `- ${p + 1} -`;
      text(page, no, geometry.pageNo.cx - widthMm(no, TEXT.pageNoSize) / 2, baselineIn(geometry.pageNo.y, geometry.pageNo.h, TEXT.pageNoSize), TEXT.pageNoSize);
    }
  }
  return doc.save();
}
