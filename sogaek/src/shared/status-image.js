// 사업자 상태조회 결과 → 단순한 표 이미지(PNG)
// 홈택스/국세청 화면·로고를 흉내내지 않는 중립적인 표 + 출처 문구.
// 산출기초조사서 그림 칸 비율(원래 캡처 1117×144, 약 7.8:1)에 맞춰 그린다.
import { ensureCanvasFont } from './fonts.js';

/**
 * @param {{rows:Array<{bno:string, status:string, date:string}>, queriedAt:string, source?:string, aspect?:number}} p
 * @returns {Promise<HTMLCanvasElement>}
 */
export async function renderStatusTable({ rows, queriedAt, source = '국세청 사업자등록 상태조회 API', aspect = 1117 / 144 }) {
  const family = await ensureCanvasFont();
  const scale = 2; // 인쇄해도 선명하게
  const W = 900;
  const H = Math.round(W / aspect);
  const footH = 24;
  const rowH = Math.floor((H - footH - 4) / (rows.length + 1));
  const cols = [
    { label: '사업자등록번호', w: 0.24 },
    { label: '사업자 과세유형 및 상태', w: 0.54 },
    { label: '조회기준일자', w: 0.22 },
  ];
  const tableW = W - 2;
  const xs = [1];
  for (const c of cols) xs.push(xs[xs.length - 1] + c.w * tableW);

  const cv = document.createElement('canvas');
  cv.width = W * scale;
  cv.height = H * scale;
  const g = cv.getContext('2d');
  g.scale(scale, scale);
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, W, H);

  const top = 1;
  const tableH = rowH * (rows.length + 1);
  g.fillStyle = '#eef0f3';
  g.fillRect(1, top, tableW, rowH);
  g.strokeStyle = '#555';
  g.lineWidth = 1;
  g.strokeRect(1.5, top + 0.5, tableW - 1, tableH);
  for (let r = 1; r <= rows.length; r++) {
    g.beginPath();
    g.moveTo(1, top + r * rowH + 0.5);
    g.lineTo(W - 1, top + r * rowH + 0.5);
    g.stroke();
  }
  for (const x of xs.slice(1, -1)) {
    g.beginPath();
    g.moveTo(Math.round(x) + 0.5, top);
    g.lineTo(Math.round(x) + 0.5, top + tableH);
    g.stroke();
  }
  const fontPx = Math.max(12, Math.min(17, Math.floor(rowH * 0.5)));
  const cell = (text, ci, ri, bold = false) => {
    g.font = `${bold ? 600 : 400} ${fontPx}px ${family}`;
    g.fillStyle = '#111';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, (xs[ci] + xs[ci + 1]) / 2, top + ri * rowH + rowH / 2 + 1, xs[ci + 1] - xs[ci] - 12);
  };
  cols.forEach((c, i) => cell(c.label, i, 0, true));
  rows.forEach((row, r) => {
    cell(row.bno, 0, r + 1);
    cell(row.status, 1, r + 1);
    cell(row.date, 2, r + 1);
  });
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.font = `400 ${Math.max(11, fontPx - 3)}px ${family}`;
  g.fillStyle = '#444';
  g.fillText(`출처: ${source}, 조회일시 ${queriedAt}`, 3, top + tableH + footH / 2 + 2);
  return cv;
}

export function canvasToPngBytes(cv) {
  return new Promise((resolve, reject) =>
    cv.toBlob(async (b) => (b ? resolve(new Uint8Array(await b.arrayBuffer())) : reject(new Error('PNG 변환 실패'))), 'image/png'),
  );
}
