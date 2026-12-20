// 사진대지 배치 기준 (단위: mm, 원점: 종이 왼쪽 위)
// 화면 미리보기와 PDF 가 같은 값을 쓰므로, 모양을 바꿀 때는 여기만 고치면 된다.
export const PAGE = { w: 210, h: 297 }; // A4 세로
export const COLS = 2;
export const ROWS = 3;
export const SLOTS_PER_PAGE = COLS * ROWS;

const M = { top: 14, right: 15, bottom: 12, left: 15 };
const HEADER_H = 24; // 제목 + (건명/날짜) 줄
const FOOTER_H = 7; // 쪽 번호
const GAP_X = 5;
const GAP_Y = 5;
const CAPTION_H = 9;

export const TEXT = {
  titleSize: 20, // pt
  titleSpacing: 0.45, // 글자 사이 간격(글자 크기 대비)
  metaSize: 10.5,
  captionSize: 10,
  captionMinSize: 7.5,
  pageNoSize: 9,
};

export const geometry = (() => {
  const gridTop = M.top + HEADER_H;
  const gridW = PAGE.w - M.left - M.right;
  const gridH = PAGE.h - gridTop - M.bottom - FOOTER_H;
  const cellW = (gridW - GAP_X * (COLS - 1)) / COLS;
  const cellH = (gridH - GAP_Y * (ROWS - 1)) / ROWS;
  const cells = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const x = M.left + c * (cellW + GAP_X);
      const y = gridTop + r * (cellH + GAP_Y);
      cells.push({
        x,
        y,
        w: cellW,
        h: cellH,
        photo: { x, y, w: cellW, h: cellH - CAPTION_H },
        caption: { x, y: y + cellH - CAPTION_H, w: cellW, h: CAPTION_H },
      });
    }
  }
  return {
    cells,
    title: { cx: PAGE.w / 2, y: M.top, h: 13 }, // 제목 영역(가운데 정렬)
    meta: { left: M.left, right: PAGE.w - M.right, y: M.top + 15, h: 7 }, // 건명(왼쪽) · 날짜(오른쪽)
    pageNo: { cx: PAGE.w / 2, y: PAGE.h - M.bottom - FOOTER_H + 2, h: 5 },
  };
})();

export const CAPTION_PAD_MM = 2; // 설명 칸 좌우 여백
export const CAPTION_LINE_H = 1.25; // 줄 간격(글자 크기 대비)
export const CAPTION_MAX_W_PT = ((geometry.cells[0].caption.w - CAPTION_PAD_MM * 2) * 72) / 25.4;

/**
 * 설명 글자 맞추기 — PDF 와 화면 미리보기가 같은 규칙을 쓴다.
 * 1) 10pt 에서 한 줄에 안 들어가면 7.5pt 까지 줄임 → 2) 그래도 넘치면 두 줄 → 3) 두 줄도 넘치면 말줄임(…)
 * @param measure (text, sizePt) => 폭(pt)
 * @returns {{size:number, lines:string[], truncated:boolean}}
 */
export function fitCaption(measure, text, maxW = CAPTION_MAX_W_PT) {
  for (let size = TEXT.captionSize; size >= TEXT.captionMinSize; size -= 0.5) {
    if (measure(text, size) <= maxW) return { size, lines: [text], truncated: false };
  }
  const size = TEXT.captionMinSize;
  const fits = (t) => measure(t, size) <= maxW;
  const cut = (t) => {
    if (fits(t)) return { t, truncated: false };
    const chars = [...t];
    while (chars.length && !fits(`${chars.join('')}…`)) chars.pop();
    return { t: `${chars.join('')}…`, truncated: true };
  };
  // 띄어쓰기 단위로 첫 줄을 채움 (단어 하나가 너무 길면 글자 단위)
  const words = text.split(/(\s+)/);
  let line1 = '';
  let i = 0;
  for (; i < words.length && fits(line1 + words[i]); i++) line1 += words[i];
  let rest;
  if (!line1.trim()) {
    const chars = [...text];
    line1 = '';
    for (i = 0; i < chars.length && fits(line1 + chars[i]); i++) line1 += chars[i];
    rest = chars.slice(i).join('');
  } else {
    rest = words.slice(i).join('');
  }
  const second = cut(rest.trim());
  return { size, lines: [line1.trim(), second.t], truncated: second.truncated };
}

/** 사진 칸의 가로:세로 비율 (미리보기 캔버스 크기 계산용) */
export const PHOTO_ASPECT = geometry.cells[0].photo.w / geometry.cells[0].photo.h;

/** mm → 페이지 대비 % (화면 배치용) */
export const pctX = (mm) => `${(mm / PAGE.w) * 100}%`;
export const pctY = (mm) => `${(mm / PAGE.h) * 100}%`;
