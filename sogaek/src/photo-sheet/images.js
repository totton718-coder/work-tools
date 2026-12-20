// 사진 읽기·썸네일·칸에 맞춰 그리기
// EXIF 회전: createImageBitmap(imageOrientation:'from-image') 로 휴대폰 사진의 회전 정보를 반영한다.

export class ImageReadError extends Error {}

/** 원본 크기로 디코딩 (EXIF 회전 반영) */
export async function decodeImage(blob) {
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    // 일부 형식은 createImageBitmap 이 실패 → <img> 로 재시도 (크롬은 <img> 에도 EXIF 회전 적용)
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } catch {
      const heic = /heic|heif/i.test(blob.type) || /\.(heic|heif)$/i.test(blob.name || '');
      throw new ImageReadError(
        heic ? '아이폰 HEIC 형식은 브라우저에서 열 수 없습니다. JPG로 바꿔서 넣어 주세요(카카오톡으로 보내면 JPG로 바뀝니다).' : '이미지를 열 수 없습니다(손상되었거나 지원하지 않는 형식).',
      );
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

const close = (img) => img && typeof img.close === 'function' && img.close();

function canvasToBlob(cv, type, quality) {
  return new Promise((resolve, reject) => cv.toBlob((b) => (b ? resolve(b) : reject(new Error('이미지 변환 실패'))), type, quality));
}

/** 미리보기용 축소본: { bitmap, url, width, height } (width/height 는 원본 크기) */
export async function makeThumb(blob, maxSide = 900) {
  const img = await decodeImage(blob);
  const width = img.width;
  const height = img.height;
  const s = Math.min(1, maxSide / Math.max(width, height));
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(width * s));
  cv.height = Math.max(1, Math.round(height * s));
  const g = cv.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, cv.width, cv.height);
  close(img);
  const bitmap = await createImageBitmap(cv);
  const url = URL.createObjectURL(await canvasToBlob(cv, 'image/jpeg', 0.85));
  return { bitmap, url, width, height };
}

/** 'auto' 판단 기준: 사진과 칸의 비율 차이가 이 배수 이내면 꽉 채우고, 더 크면 전체 보이기 */
export const AUTO_COVER_MAX_RATIO = 1.2;

/**
 * 실제로 쓸 맞춤 방식 결정 (미리보기·PDF 공용)
 * - 4:3·3:2 가로 사진 → 칸 비율과 비슷 → 'cover'(조금만 잘림)
 * - 세로·정사각형·파노라마 → 많이 잘리므로 → 'contain'(전체 보이기)
 */
export function resolveFit(fit, imgW, imgH, rotation, boxW, boxH) {
  if (fit === 'cover' || fit === 'contain') return fit;
  const swap = ((((rotation || 0) % 360) + 360) % 360) % 180 === 90;
  const a = swap ? imgH / imgW : imgW / imgH;
  const b = boxW / boxH;
  return Math.max(a / b, b / a) <= AUTO_COVER_MAX_RATIO ? 'cover' : 'contain';
}

/**
 * src 이미지를 boxW×boxH 캔버스 컨텍스트에 그린다.
 * fit: 'auto'(비율 보고 자동) | 'cover'(칸을 꽉 채우고 넘치는 부분 잘라냄) | 'contain'(사진 전체가 보이게, 남는 곳은 흰색)
 * rotation: 0/90/180/270 (사용자가 추가로 돌린 각도)
 */
export function drawFitted(g, src, boxW, boxH, fitIn, rotation = 0) {
  const fit = resolveFit(fitIn, src.width, src.height, rotation, boxW, boxH);
  g.save();
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, boxW, boxH);
  const rot = (((rotation % 360) + 360) % 360) / 90;
  const swap = rot % 2 === 1;
  const effW = swap ? src.height : src.width;
  const effH = swap ? src.width : src.height;
  const scale = fit === 'contain' ? Math.min(boxW / effW, boxH / effH) : Math.max(boxW / effW, boxH / effH);
  g.beginPath();
  g.rect(0, 0, boxW, boxH);
  g.clip();
  g.translate(boxW / 2, boxH / 2);
  g.rotate(rot * (Math.PI / 2));
  g.imageSmoothingQuality = 'high';
  const dw = src.width * scale;
  const dh = src.height * scale;
  g.drawImage(src, -dw / 2, -dh / 2, dw, dh);
  g.restore();
}

/** PDF 에 넣을 JPEG 생성 (원본에서 바로 그려 화질 유지) */
export async function renderSlotJpeg(blob, boxWmm, boxHmm, fit, rotation, dpi = 220, quality = 0.88) {
  const img = await decodeImage(blob);
  const cv = document.createElement('canvas');
  cv.width = Math.round((boxWmm / 25.4) * dpi);
  cv.height = Math.round((boxHmm / 25.4) * dpi);
  drawFitted(cv.getContext('2d'), img, cv.width, cv.height, fit, rotation);
  close(img);
  const out = await canvasToBlob(cv, 'image/jpeg', quality);
  return new Uint8Array(await out.arrayBuffer());
}
