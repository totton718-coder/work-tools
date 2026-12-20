// 개발용: Node 에서 pdf-lib + fontkit2 어댑터로 한글 PDF 생성 → poppler(pdftoppm)로 렌더링해 글자 깨짐 확인
// 사용: node scripts/make-test-pdf.mjs <폰트.ttf>
import fs from 'node:fs';
import { PDFDocument } from 'pdf-lib';

import { fontkitAdapter } from '../src/shared/fontkit-adapter.js';
const font = fs.readFileSync(process.argv[2]);
const lines = ['사 진 대 지', '한글 PDF 생성 테스트 가나다라마바사', '금사백일십만칠천원(금4,107,000원) ABC 123', '똠방각하 펲쐛 뷁 ①②③ ※ ㈜ · ~ × ÷ m² ㎡'];
for (const [name, fk] of [['fk2', fontkitAdapter]]) {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fk);
  const f = await doc.embedFont(font, { subset: true });
  const p = doc.addPage([595.28, 841.89]);
  lines.forEach((t, i) => p.drawText(t, { x: 50, y: 780 - i * 34, size: i ? 18 : 28, font: f }));
  const out = `test-output/font-${name}.pdf`;
  fs.writeFileSync(out, await doc.save());
  console.log(out, fs.statSync(out).size, 'bytes');
}
