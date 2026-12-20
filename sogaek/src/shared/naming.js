// 저장 파일 순번·이름 규칙 (기본값 — 8단계 설정 화면에서 바꿀 수 있게 할 예정)
import { loadSettings } from './settings.js';

export const DEFAULT_FILE_NAMES = {
  gongmun: '0.추산공문',
  estimateSheet: '1.산출기초조사서',
  quote: '2.1 견적서',
  compareQuote: '2.2 비교견적서',
  bizReg: '3.사업자등록증',
  bankbook: '4.통장사본',
  taxInvoice: '5.세금계산서',
  photoSheet: '6.사진대지',
};

export function baseName(kind) {
  return { ...DEFAULT_FILE_NAMES, ...(loadSettings().fileNames || {}) }[kind] || kind;
}

export function fileName(kind, ext) {
  const names = { ...DEFAULT_FILE_NAMES, ...(loadSettings().fileNames || {}) };
  return `${names[kind] || kind}.${ext}`;
}
