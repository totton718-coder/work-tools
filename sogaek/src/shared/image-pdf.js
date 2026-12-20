// 그림 파일(사업자등록증·통장사본 스캔 등) → A4 PDF 한 장
// 휴대폰 사진의 EXIF 회전을 반영하고, 가로로 긴 그림은 가로 A4 로.
import { PDFDocument } from 'pdf-lib';

const A4 = [595.28, 841.89];
const MARGIN = 18;

async function decode(blob) {
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('그림 파일을 열 수 없습니다(아이폰 HEIC 등은 JPG로 바꿔 주세요).');
  }
}

/** @returns {Promise<Uint8Array>} */
export async function imageToPdf(bytes, title = '') {
  const img = await decode(new Blob([bytes]));
  // 너무 큰 스캔은 300dpi(A4 기준 약 3500px) 이내로 줄여 용량 관리
  const maxSide = 3500;
  const s = Math.min(1, maxSide / Math.max(img.width, img.height));
  const cv = document.createElement('canvas');
  cv.width = Math.round(img.width * s);
  cv.height = Math.round(img.height * s);
  const g = cv.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, cv.width, cv.height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, cv.width, cv.height);
  img.close?.();
  const jpg = await new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('그림 변환 실패'))), 'image/jpeg', 0.9));

  const doc = await PDFDocument.create();
  if (title) doc.setTitle(title);
  doc.setCreator('소액경비 집행서류 자동화');
  const landscape = cv.width > cv.height;
  const [pw, ph] = landscape ? [A4[1], A4[0]] : A4;
  const page = doc.addPage([pw, ph]);
  const emb = await doc.embedJpg(new Uint8Array(await jpg.arrayBuffer()));
  const k = Math.min((pw - MARGIN * 2) / cv.width, (ph - MARGIN * 2) / cv.height);
  const w = cv.width * k;
  const h = cv.height * k;
  page.drawImage(emb, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
  return doc.save();
}

export const isImageName = (name) => /\.(jpe?g|png|gif|bmp|webp)$/i.test(name);
