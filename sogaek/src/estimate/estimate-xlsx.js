// 산출기초조사서 양식(templates/estimate-template.xlsx)에 모델 값을 직접 써 넣기
// 양식 셀 위치는 1단계 분석 결과(CLAUDE.md "1단계 양식 분석 결과") 기준.
import JSZip from 'jszip';
import { NS, parseXml, serializeXml, els, el, children, SheetEditor, shiftRange, cloneXf } from '../shared/ooxml.js';
import { dotDate, personLine } from './estimate-model.js';

/** 양식의 고정 위치 (품목 줄 수에 따라 SPACER 이후는 delta 만큼 밀림) */
export const TPL = {
  sheet: 'xl/worksheets/sheet1.xml',
  firstItem: 10,
  slots: 17, // 10~26행
  spacer: 27,
  subtotal: 28,
  vat: 29,
  total: 30,
  selName: 33,
  cmpName: 35,
  date: 37,
  person1: 38,
  person2: 39,
  recv: 41,
  lastPrintRow: 41,
  maxItems: 60,
};

/**
 * @param {Uint8Array} templateBytes
 * @param {object} model  buildEstimate() 결과
 * @param {{selPng?:Uint8Array, cmpPng?:Uint8Array}} images  사업자 상태조회 표 이미지
 * @returns {Promise<Uint8Array>}
 */
export async function fillEstimateTemplate(templateBytes, model, images = {}) {
  const n = model.rows.length;
  if (!n) throw new Error('품목이 없습니다.');
  if (n > TPL.maxItems) throw new Error(`품목이 너무 많습니다(${n}개, 최대 ${TPL.maxItems}개).`);

  const zip = await JSZip.loadAsync(templateBytes);
  const sheetDoc = parseXml(await zip.file(TPL.sheet).async('string'));
  const stylesDoc = parseXml(await zip.file('xl/styles.xml').async('string'));
  const sh = new SheetEditor(sheetDoc);

  // ── 1) 품목 줄 수 맞추기 ──
  const lastSlot = TPL.firstItem + TPL.slots - 1; // 26
  // 양식과 같은 모양 유지(사용자 요청): 17줄 이하면 남는 줄은 빈 줄로 두고, 넘칠 때만 줄 추가
  const delta = Math.max(0, n - TPL.slots);
  if (delta > 0) sh.insertRowsAfter(lastSlot, delta, lastSlot - 1);
  for (let r = TPL.firstItem + n; r <= lastSlot; r++) {
    for (const c of 'ABCDEFGH') {
      const cell = sh.cell(`${c}${r}`, false);
      if (cell) sh.clear(cell);
    }
  }
  sh.shiftMerges(lastSlot, delta);
  const R = (r) => r + delta; // 양식 27행 이후 위치
  const lastItem = TPL.firstItem + n - 1;
  const spacer = R(TPL.spacer);

  // ── 2) 수량 칸: 소수점 그대로 보이도록 (사용자 결정) — 기존 서식 복제해 일반 서식으로 ──
  const qtyStyle = new Map();
  const qtyXf = (s) => {
    if (!qtyStyle.has(s)) qtyStyle.set(s, cloneXf(stylesDoc, s, { numFmtId: 0, horizontal: 'center' }));
    return qtyStyle.get(s);
  };

  // ── 3) 머리 ──
  sh.set('A4', `【${model.부서명}】`);
  sh.set('A5', model.금액문구, { formula: `"금"&NUMBERSTRING(G${R(TPL.total)},1)&"원(금"&TEXT(G${R(TPL.total)},"###,##0")&"원)"` });
  sh.set('E9', model.선정.업체명);
  sh.set('F9', model.비교.업체명);

  // ── 4) 품목 ──
  model.rows.forEach((row, i) => {
    const r = TPL.firstItem + i;
    sh.set(`A${r}`, row.품명);
    sh.set(`B${r}`, row.규격 || null);
    sh.set(`C${r}`, row.단위 || null);
    sh.set(`D${r}`, row.수량, { style: qtyXf(sh.style(`D${r}`)) });
    sh.set(`E${r}`, row.선정단가);
    sh.set(`F${r}`, row.비교단가 ?? null);
    sh.set(`G${r}`, row.선정단가, { formula: `E${r}` });
    sh.set(`H${r}`, row.금액, { formula: `G${r}*D${r}` });
  });
  sh.set(`G${spacer}`, 0, { formula: `E${spacer}` });
  sh.set(`H${spacer}`, 0, { formula: `G${spacer}*D${spacer}` });

  // ── 5) 합계 ──
  const adj = model.절사 ? `${model.절사 > 0 ? '+' : ''}${model.절사}` : '';
  sh.set(`H${R(TPL.subtotal)}`, model.소계, { formula: `ROUND(SUM(H${TPL.firstItem}:H${spacer})${adj},0)` });
  sh.set(`H${R(TPL.vat)}`, model.부가세, { formula: `ROUNDDOWN(H${R(TPL.subtotal)}*0.1,0)` });
  sh.set(`G${R(TPL.total)}`, model.총계, { formula: `SUM(H${R(TPL.subtotal)}:H${R(TPL.vat)})` });

  // ── 6) 아래쪽 ──
  sh.set(`A${R(TPL.selName)}`, `- ${model.선정.업체명}`);
  sh.set(`A${R(TPL.cmpName)}`, `- ${model.비교.업체명}`);
  sh.set(`A${R(TPL.date)}`, dotDate(model.날짜));
  sh.set(`A${R(TPL.person1)}`, personLine('조사자', model.조사자));
  sh.set(`A${R(TPL.person2)}`, personLine('확인자', model.확인자));
  sh.set(`A${R(TPL.recv)}`, model.수신);

  // 품목이 양식보다 많으면 원래 배율(57%)로는 2쪽으로 넘어감 → "한 쪽에 맞추기"로 인쇄
  if (delta > 0) fitToOnePage(sheetDoc);

  const lastRow = Math.max(...sh.rows().map((x) => Number(x.getAttribute('r'))));
  sh.setDimension(`A1:J${lastRow}`);
  zip.file(TPL.sheet, serializeXml(sheetDoc));
  zip.file('xl/styles.xml', serializeXml(stylesDoc));

  // ── 7) 인쇄 영역 ──
  const wbDoc = parseXml(await zip.file('xl/workbook.xml').async('string'));
  for (const dn of els(wbDoc, 'definedName')) {
    if (dn.getAttribute('name') !== '_xlnm.Print_Area') continue;
    const [sheetPart, range] = dn.textContent.split('!');
    setText(dn, `${sheetPart}!${shiftRange(range, lastSlot, delta)}`);
  }
  // 수식을 바꿨으므로 열 때 다시 계산하게
  const calcPr = el(wbDoc, 'calcPr');
  if (calcPr) calcPr.setAttribute('fullCalcOnLoad', '1');
  zip.file('xl/workbook.xml', serializeXml(wbDoc));
  await dropCalcChain(zip);

  // ── 8) 그림(사업자 상태조회 표) 위치 이동 + 교체 ──
  const drawingPath = 'xl/drawings/drawing1.xml';
  if (zip.file(drawingPath)) {
    const dDoc = parseXml(await zip.file(drawingPath).async('string'));
    const pics = [];
    for (const anchor of [...els(dDoc, 'twoCellAnchor'), ...els(dDoc, 'oneCellAnchor')]) {
      for (const tag of ['from', 'to']) {
        const p = children(anchor, tag)[0];
        const rowEl = p && children(p, 'row')[0];
        if (rowEl) {
          const r0 = Number(rowEl.textContent); // 0부터 시작하는 행 번호
          if (r0 + 1 > lastSlot) setText(rowEl, String(r0 + delta));
        }
      }
      const blip = el(anchor, 'blip');
      if (blip) pics.push({ row: Number(children(children(anchor, 'from')[0], 'row')[0].textContent), rid: blip.getAttributeNS(NS.rel, 'embed') || blip.getAttribute('r:embed') });
    }
    zip.file(drawingPath, serializeXml(dDoc));
    pics.sort((a, b) => a.row - b.row); // 위 = 선정업체, 아래 = 비교업체
    const relsDoc = parseXml(await zip.file('xl/drawings/_rels/drawing1.xml.rels').async('string'));
    const target = (rid) => {
      const rel = els(relsDoc, 'Relationship').find((x) => x.getAttribute('Id') === rid);
      return rel ? `xl/${rel.getAttribute('Target').replace(/^\.\.\//, '')}` : null;
    };
    if (images.selPng && pics[0]) zip.file(target(pics[0].rid), images.selPng);
    if (images.cmpPng && pics[1]) zip.file(target(pics[1].rid), images.cmpPng);
  }

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/** 양식 그림 칸의 원래 그림 크기(가로:세로 비율 맞춰 새 그림을 만들기 위해) */
export async function templateImageSizes(templateBytes) {
  const zip = await JSZip.loadAsync(templateBytes);
  const out = [];
  for (const f of ['xl/media/image1.png', 'xl/media/image2.png']) {
    const b = zip.file(f) && (await zip.file(f).async('uint8array'));
    if (b) {
      const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
      out.push({ width: dv.getUint32(16), height: dv.getUint32(20) });
    }
  }
  return out;
}

function fitToOnePage(doc) {
  const ws = doc.documentElement;
  let sheetPr = children(ws, 'sheetPr')[0];
  if (!sheetPr) {
    sheetPr = doc.createElementNS(NS.main, 'sheetPr');
    ws.insertBefore(sheetPr, ws.firstChild && children(ws)[0]);
  }
  let pr = children(sheetPr, 'pageSetUpPr')[0];
  if (!pr) {
    pr = doc.createElementNS(NS.main, 'pageSetUpPr');
    sheetPr.appendChild(pr);
  }
  pr.setAttribute('fitToPage', '1');
  const ps = el(doc, 'pageSetup');
  if (ps) {
    ps.setAttribute('fitToWidth', '1');
    ps.setAttribute('fitToHeight', '1');
  }
}

function setText(node, text) {
  while (node.firstChild) node.removeChild(node.firstChild);
  node.appendChild(node.ownerDocument.createTextNode(text));
}

async function dropCalcChain(zip) {
  if (!zip.file('xl/calcChain.xml')) return;
  zip.remove('xl/calcChain.xml');
  const ct = parseXml(await zip.file('[Content_Types].xml').async('string'));
  for (const o of els(ct, 'Override')) if (/calcChain/.test(o.getAttribute('PartName'))) o.parentNode.removeChild(o);
  zip.file('[Content_Types].xml', serializeXml(ct));
  const rels = parseXml(await zip.file('xl/_rels/workbook.xml.rels').async('string'));
  for (const r of els(rels, 'Relationship')) if (/calcChain/.test(r.getAttribute('Type'))) r.parentNode.removeChild(r);
  zip.file('xl/_rels/workbook.xml.rels', serializeXml(rels));
}
