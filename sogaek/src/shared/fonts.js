// 한글 글꼴 (Pretendard, SIL OFL 1.1 — dist/licenses/ 참고)
// 모든 화면이 공용 파일 assets/fonts.js 하나를 같이 쓴다(화면마다 넣으면 앱 크기가 4배).
// assets/fonts.js 가 globalThis.__SOGAEK_FONTS = { regular: base64, bold: base64 } 를 넣어 둔다.
// (file:// 에서는 글꼴 파일을 fetch 할 수 없어 스크립트 안에 넣는 방식)
export const CANVAS_FONT = 'SogaekPretendard';

const cache = {};
function load(kind) {
  if (!cache[kind]) {
    const b64 = globalThis.__SOGAEK_FONTS?.[kind];
    if (!b64) throw new Error('글꼴 파일(assets/fonts.js)을 불러오지 못했습니다. 앱 폴더를 통째로 복사했는지 확인해 주세요.');
    const bin = atob(b64);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    cache[kind] = u8;
  }
  return cache[kind];
}
export const fontRegular = () => load('regular');
export const fontBold = () => load('bold');
/** 한자 보조 글꼴(Noto Sans KR 일부, OFL) — 견적서의 見積書·一金·整 등 */
export const fontHanja = () => load('hanja');

let canvasFontReady = null;
/** 캔버스(표 이미지)·화면 미리보기에서 쓸 수 있게 FontFace 등록 */
export function ensureCanvasFont() {
  if (!canvasFontReady) {
    canvasFontReady = (async () => {
      const ff = new FontFace(CANVAS_FONT, fontRegular().slice().buffer);
      await ff.load();
      document.fonts.add(ff);
      return CANVAS_FONT;
    })();
  }
  return canvasFontReady;
}
