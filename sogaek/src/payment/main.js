// 지급결의 화면: 추산 건 불러오기 → 세금계산서 대조 → 사진대지 → 지급결의 폴더에 1~6번 정리
// 주의: 문서 내용을 console 에 출력하지 않는다.
import { initPdfjs, pdfjsLib } from '../shared/pdfjs.js';
import { ensureCanvasFont } from '../shared/fonts.js';
import { toast } from '../shared/toast.js';
import { downloadBlob } from '../shared/util.js';
import { baseName, fileName } from '../shared/naming.js';
import { initSync } from '../shared/sync.js';
import { recordCase } from '../shared/recent-cases.js';
import { todayStr } from '../shared/util.js';
import { canPickFolder, safeName, savedRoot, pickRoot, ensureWritable, existingFiles, writeFiles, zipFiles } from '../shared/save-folder.js';
import { imageToPdf, isImageName } from '../shared/image-pdf.js';
import { mountPhotoSheet } from '../photo-sheet/editor.js';
import { listCases, loadCaseDir, fromFiles } from './case-load.js';
import { classify, guessInfo, COPY_KINDS, NEEDED_KINDS, KIND_LABEL } from './guess-case.js';
import { parseTaxInvoicePdf, compareTaxInvoice } from './tax-invoice.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const won = (n) => (Number.isFinite(Number(n)) && n !== null && n !== '' ? Math.round(Number(n)).toLocaleString('ko-KR') : '-');
const numIn = (s) => {
  const v = Number(String(s).replace(/[,\s원]/g, ''));
  return Number.isFinite(v) ? v : null;
};

const st = {
  caseData: null, // { info, copy:[File], missing, dir }
  folderName: '',
  tax: null, // { file:{name,bytes}, data:{...} }
  photo: null, // 사진대지 편집기 API
};
window.__payment = st; // 자동 시험용

// ───────────────────────── 1) 추산 건 불러오기 ─────────────────────────
async function showCaseList() {
  let root = await savedRoot();
  try {
    if (!root) {
      if (!canPickFolder()) return toast('이 브라우저는 폴더 열기를 지원하지 않습니다. 추산 파일을 끌어다 놓아 주세요.', 'warn');
      root = await pickRoot();
    }
    if (!(await ensureWritable(root))) return toast('폴더 사용을 허용하지 않았습니다.', 'warn');
  } catch (e) {
    if (e.name !== 'AbortError') toast(`폴더를 열 수 없습니다: ${e.message}`, 'error');
    return;
  }
  $('#root-note').textContent = `상위 폴더: ${root.name}`;
  const cases = await listCases(root);
  st.cases = cases;
  if (!cases.length) {
    $('#case-list').innerHTML = '<div class="warn">이 폴더에는 추산 화면에서 저장한 건이 없습니다. [건 폴더 직접 고르기]를 눌러 보세요.</div>';
    return;
  }
  $('#case-list').innerHTML = cases
    .map((c, i) => {
      const s = c.info || {};
      const sub = c.manual ? '건정보 없음 — 폴더 안 서류로 읽음' : `${esc(s.선정업체?.업체명 || '')} · 총계 ${won(s.산출기초조사서?.총계)}원 · 저장 ${esc((s.저장일시 || '').slice(0, 10))}`;
      return `<div class="case-item"><div><span class="t">${esc(c.name)}</span>${c.done ? '<span class="done">지급결의 폴더 있음</span>' : ''}
        <div class="s">${sub}</div></div>
        <button type="button" data-case="${i}">불러오기</button></div>`;
    })
    .join('');
}

/** 건정보.json 없는 건: 파일 종류 추정 + 서류에서 건 정보 읽기 */
async function prepareManual(data) {
  busy('서류에서 건 정보를 읽는 중…');
  try {
    const entries = data.files.map((file) => ({ file, kind: classify(file.name) })).sort((a, b) => a.file.name.localeCompare(b.file.name, 'ko', { numeric: true }));
    const info = await guessInfo(entries, data.dirName);
    return { manual: true, info, entries, dir: data.dir, missing: [] };
  } finally {
    busy('');
  }
}

async function useCase(data, folderName) {
  if (data.manual) {
    data = await prepareManual(data);
    folderName = data.info.폴더;
  }
  st.caseData = data;
  st.tax = null;
  $('#tax-result').innerHTML = '';
  st.folderName = folderName || data.info.폴더 || '';
  renderCase();
  $('#tax-card').hidden = $('#photo-card').hidden = $('#save-card').hidden = false;
  if (!st.photo) {
    await ensureCanvasFont().catch(() => {});
    st.photo = await mountPhotoSheet($('#photo-sheet'), { toast });
  }
  const g = data.info.공문 || {};
  const caseName = g.건명 || data.info.선정업체?.건명 || '';
  // 사진대지는 브라우저에 자동 저장됨 → 다른 건의 사진이 남아 있으면 새로 시작할지 묻기
  const ps = st.photo.state;
  if (ps.order.length && ps.caseName && ps.caseName !== caseName && confirm(`사진대지에 다른 건("${ps.caseName}")의 사진 ${ps.order.length}장이 남아 있습니다.\n지우고 이 건으로 새로 시작할까요?`)) await st.photo.reset();
  st.photo.setCaseInfo({ caseName });
  // 폴더에 세금계산서가 이미 있으면 바로 넣음
  const taxEntry = data.manual && data.entries.find((e) => e.kind === 'taxInvoice');
  if (taxEntry) await setTax(taxEntry.file);
  renderPlan();
  $('#case-info').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderManualCase() {
  const { info, entries } = st.caseData;
  const s = info.산출기초조사서;
  const opts = (k) => Object.entries(KIND_LABEL).map(([v, l]) => `<option value="${v}"${v === k ? ' selected' : ''}>${l}</option>`).join('');
  $('#case-info').innerHTML = `<div class="case-sum"><h3>${esc(st.folderName)}</h3>
    <div class="kv manual-kv">
      <span>건명</span><input type="text" data-mf="건명" value="${esc(info.공문.건명)}">
      <span>선정업체</span><input type="text" data-mf="업체명" value="${esc(info.선정업체.업체명)}">
      <span>사업자등록번호</span><input type="text" data-mf="사업자등록번호" value="${esc(info.선정업체.사업자등록번호)}" placeholder="000-00-00000">
      <span>공급가액</span><input type="text" data-mf="소계" class="num" value="${s.소계 === null ? '' : won(s.소계)}">
      <span>부가세</span><input type="text" data-mf="부가세" class="num" value="${s.부가세 === null ? '' : won(s.부가세)}">
      <span>합계</span><input type="text" data-mf="총계" class="num" value="${s.총계 === null ? '' : won(s.총계)}">
    </div>
    <table class="cmp files-map"><thead><tr><th>폴더 안 파일</th><th style="width:170px">종류</th></tr></thead><tbody>
    ${entries.map((e, i) => `<tr><td>${esc(e.file.name)}</td><td><select data-entry="${i}">${opts(e.kind)}</select></td></tr>`).join('')}
    </tbody></table></div>${missingKinds().map((m) => `<div class="warn">${esc(m)}</div>`).join('')}`;
  $('#case-list').innerHTML = '';
}

function missingKinds() {
  const have = new Set(st.caseData.entries.map((e) => e.kind));
  return NEEDED_KINDS.filter((k) => !have.has(k)).map((k) => `${KIND_LABEL[k]} 파일이 없습니다(있다면 위 표에서 종류를 골라 주세요).`);
}

function renderCase() {
  if (st.caseData.manual) return renderManualCase();
  const { info, copy, missing } = st.caseData;
  const s = info.산출기초조사서 || {};
  $('#case-info').innerHTML = `<div class="case-sum"><h3>${esc(st.folderName || info.공문?.건명 || '')}</h3>
    <div class="kv">
      <span>건명</span><span>${esc(info.공문?.건명 || '')}</span>
      <span>선정업체</span><span>${esc(info.선정업체?.업체명 || '')} (${esc(info.선정업체?.사업자등록번호 || '')})</span>
      <span>추산 금액</span><span>소계 ${won(s.소계)} · 부가세 ${won(s.부가세)} · <b>총계 ${won(s.총계)}원</b></span>
      <span>추산 서류</span><span>${copy.map((f) => esc(f.name)).join(', ') || '없음'}</span>
    </div></div>${missing.map((m) => `<div class="warn">${esc(m)}</div>`).join('')}`;
  $('#case-list').innerHTML = '';
}

async function loadFromDropped(fileList) {
  try {
    const data = await fromFiles([...fileList]);
    await useCase(data, data.info?.폴더);
  } catch (e) {
    toast(e.message, 'error');
  }
}

// ───────────────────────── 2) 세금계산서 ─────────────────────────
async function setTax(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let data = {};
  if (/\.pdf$/i.test(file.name)) {
    try {
      await initPdfjs();
      data = await parseTaxInvoicePdf(pdfjsLib, bytes);
    } catch (e) {
      data = { 경고: [`세금계산서를 읽지 못했습니다: ${e.message}`] };
    }
  } else if (isImageName(file.name)) {
    data = { 경고: ['그림 파일이라 금액을 자동으로 읽지 못했습니다. 아래 칸에 직접 입력해 주세요.'] };
  } else return toast('세금계산서는 PDF 또는 그림 파일이어야 합니다.', 'warn');
  st.tax = { file: { name: file.name, bytes }, data };
  renderTax();
  renderPlan();
}

function renderTax() {
  const t = st.tax.data;
  const rows = compareTaxInvoice(t, st.caseData.info);
  const field = { '공급자 등록번호': '공급자등록번호', 공급가액: '공급가액', 세액: '세액', 합계금액: '합계금액' };
  const allOk = rows.every((r) => r.일치);
  $('#tax-result').innerHTML = `
    <p class="small muted" style="margin:10px 0 0">파일: ${esc(st.tax.file.name)}${t.작성일자 ? ` · 작성일자 ${esc(t.작성일자)}` : ''}${t.공급자상호 ? ` · 공급자 ${esc(t.공급자상호)}` : ''}${t.승인번호 ? ` · 승인번호 ${esc(t.승인번호)}` : ''}</p>
    <table class="cmp"><thead><tr><th>항목</th><th>세금계산서</th><th>추산(산출기초조사서)</th><th>확인</th></tr></thead><tbody>
    ${rows
      .map(
        (r) => `<tr><td>${r.항목}</td><td class="num"><input type="text" data-tf="${field[r.항목]}" value="${esc(r.항목.includes('등록번호') ? r.세금계산서 || '' : r.세금계산서 === undefined ? '' : won(r.세금계산서))}"></td>
        <td class="num">${esc(r.항목.includes('등록번호') ? r.추산 || '' : won(r.추산))}</td><td class="${r.일치 ? 'ok' : 'bad'}">${r.일치 ? '✔ 일치' : '✘ 다름'}</td></tr>`,
      )
      .join('')}
    </tbody></table>
    ${(t.경고 || []).map((w) => `<div class="warn">${esc(w)}</div>`).join('')}
    ${allOk ? '<div class="sv-ok" style="margin-top:8px">세금계산서가 추산 금액·업체와 모두 일치합니다.</div>' : '<div class="warn">추산과 다른 값이 있습니다. 확인 후 그대로 진행할 수도 있습니다.</div>'}`;
}

// ───────────────────────── 4) 저장 ─────────────────────────
function copyPlan() {
  if (!st.caseData.manual) {
    const gm = (st.caseData.gongmun || []).map((f, i) => {
      const ext = (/\.([A-Za-z0-9]+)$/.exec(f.name)?.[1] || 'hwp').toLowerCase();
      return { name: i ? fileName('gongmun', ext).replace(/(\.[^.]+)$/, `(${i + 1})$1`) : fileName('gongmun', ext), src: f.name, file: f };
    });
    return [...gm, ...st.caseData.copy.map((f) => ({ name: f.name, src: '추산 폴더에서 복사', file: f }))];
  }
  // 예전 건: 종류별 표준 이름으로 (그림 사업자등록증·통장사본은 PDF 로)
  const used = new Set();
  const out = [];
  for (const k of COPY_KINDS) {
    for (const e of st.caseData.entries.filter((x) => x.kind === k)) {
      const img = isImageName(e.file.name) && (k === 'bizReg' || k === 'bankbook');
      const ext = img ? 'pdf' : (/\.([A-Za-z0-9]+)$/.exec(e.file.name)?.[1] || 'pdf').toLowerCase();
      let name = fileName(k, ext);
      for (let n = 2; used.has(name); n++) name = fileName(k, ext).replace(/(\.[^.]+)$/, `(${n})$1`);
      used.add(name);
      out.push({ name, src: img ? `${e.file.name} → PDF로 변환` : e.file.name, file: e.file, make: img ? 'imgpdf' : null, kind: k });
    }
  }
  return out;
}

function plan() {
  const p = copyPlan();
  if (st.tax) {
    const pdf = /\.pdf$/i.test(st.tax.file.name);
    p.push({ name: fileName('taxInvoice', 'pdf'), src: pdf ? st.tax.file.name : `${st.tax.file.name} → PDF로 변환`, make: pdf ? 'raw' : 'image' });
  } else p.push({ name: fileName('taxInvoice', 'pdf'), missing: true, warn: '세금계산서를 2번 칸에 넣어 주세요.' });
  const placed = st.photo ? st.photo.state.slots.filter((s) => s.photoId).length : 0;
  if (placed) p.push({ name: fileName('photoSheet', 'pdf'), src: `사진 ${placed}장`, make: 'photo' });
  else p.push({ name: fileName('photoSheet', 'pdf'), missing: true, warn: '사진대지에 사진을 넣어 주세요.' });
  return p;
}

/** 처음 화면 "진행 중인 건" 목록에 지급결의 완료로 남김 */
function recordThisCase() {
  const i = st.caseData.info;
  recordCase(st.folderName || i.폴더, { 건명: i.공문?.건명 || i.선정업체?.건명 || '', 업체: i.선정업체?.업체명 || '', 총계: i.산출기초조사서?.총계 ?? null, 지급일: todayStr('-'), 상태: '지급결의 완료' });
}

function targetParts() {
  return [safeName(st.folderName || st.caseData.info.폴더 || '소액경비'), '지급결의'];
}

async function renderPlan() {
  if (!st.caseData) return;
  const root = st.caseData.dir ? null : await savedRoot();
  $('#pv-target').textContent = st.caseData.dir ? `${st.caseData.dir.name} › 지급결의` : root ? `${root.name} › ${targetParts().join(' › ')}` : '저장할 때 상위 폴더를 고릅니다';
  $('#btn-pay-save').disabled = !canPickFolder();
  $('#pv-list').innerHTML = plan()
    .map((x) => `<li class="${x.missing ? 'miss' : ''}"><span class="n">${x.missing ? '✘' : '✔'} ${esc(x.name)}</span><span class="s">${esc(x.src || '')}</span></li>${x.warn ? `<li class="warn-line">　⚠ ${esc(x.warn)}</li>` : ''}`)
    .join('');
}

async function buildFiles() {
  const files = [];
  for (const x of plan()) {
    if (x.missing) continue;
    if (x.make === 'imgpdf') files.push({ name: x.name, bytes: await imageToPdf(new Uint8Array(await x.file.arrayBuffer()), baseName(x.kind)) });
    else if (x.file) files.push({ name: x.name, bytes: x.file });
    else if (x.make === 'raw') files.push({ name: x.name, bytes: st.tax.file.bytes });
    else if (x.make === 'image') files.push({ name: x.name, bytes: await imageToPdf(st.tax.file.bytes, baseName('taxInvoice')) });
    else if (x.make === 'photo') {
      const blob = await st.photo.makePdf();
      if (!blob) throw new Error('사진대지 PDF를 만들지 못했습니다.');
      files.push({ name: x.name, bytes: blob });
    }
  }
  return files;
}

let busyEl = null;
function busy(msg) {
  if (!busyEl) {
    busyEl = document.createElement('div');
    busyEl.className = 'busy';
    document.body.append(busyEl);
  }
  busyEl.textContent = msg;
  busyEl.hidden = !msg;
}

async function saveToFolder() {
  let base;
  let parts;
  try {
    if (st.caseData.dir) {
      base = st.caseData.dir;
      parts = ['지급결의'];
    } else {
      base = (await savedRoot()) || (await pickRoot());
      parts = targetParts();
    }
    if (!(await ensureWritable(base))) return toast('폴더에 쓸 권한을 허용하지 않았습니다.', 'warn');
  } catch (e) {
    if (e.name !== 'AbortError') toast(`폴더를 열 수 없습니다: ${e.message}`, 'error');
    return;
  }
  const names = plan().filter((x) => !x.missing).map((x) => x.name);
  if (plan().some((x) => x.missing) && !confirm('빠진 서류가 있습니다(목록의 ✘). 그래도 저장할까요?')) return;
  const already = await existingFiles(base, parts, names);
  if (already.length && !confirm(`지급결의 폴더에 이미 같은 이름의 파일이 ${already.length}개 있습니다.\n${already.join(', ')}\n\n덮어쓸까요?`)) return;
  busy('저장하는 중…');
  try {
    const files = await buildFiles();
    await writeFiles(base, parts, files);
    window.__lastPaySaved = files.map((f) => f.name);
    recordThisCase();
    $('#pv-result').innerHTML = `<div class="sv-ok">저장했습니다: ${esc(base.name)} › ${esc(parts.join(' › '))}\n${files.map((f) => `  · ${esc(f.name)}`).join('\n')}\n\n이 폴더의 파일을 회사 프로그램에 올리면 됩니다.</div>`;
    toast('지급결의 서류를 저장했습니다.', 'ok');
  } catch (e) {
    toast(`저장하지 못했습니다: ${e.message}`, 'error');
  } finally {
    busy('');
  }
}

async function saveZip() {
  busy('ZIP 만드는 중…');
  try {
    const parts = targetParts();
    const blob = await zipFiles(parts, await buildFiles());
    window.__lastPayZip = blob;
    recordThisCase();
    downloadBlob(blob, `${parts[0]}_지급결의.zip`);
  } catch (e) {
    toast(`만들지 못했습니다: ${e.message}`, 'error');
  } finally {
    busy('');
  }
}

// ───────────────────────── 처음 화면 "이어하기" ─────────────────────────
/** payment.html?case=폴더이름 → 그 건을 불러오는 버튼(폴더 허용은 버튼을 눌러야 함) */
function resumeFromHome() {
  const folder = new URLSearchParams(location.search).get('case');
  if (!folder) return;
  const box = document.createElement('div');
  box.className = 'resume';
  box.innerHTML = '<span></span><button type="button">이 건 불러오기</button>';
  box.querySelector('span').textContent = `처음 화면에서 고른 건: ${folder}`;
  $('#case-list').before(box);
  box.querySelector('button').addEventListener('click', async () => {
    try {
      const root = (await savedRoot()) || (await pickRoot());
      if (!(await ensureWritable(root))) return toast('폴더 사용을 허용하지 않았습니다.', 'warn');
      let dir;
      try {
        dir = await root.getDirectoryHandle(folder);
      } catch {
        return toast(`저장 폴더(${root.name})에서 "${folder}" 건을 찾지 못했습니다. [건 폴더 직접 고르기]로 골라 주세요.`, 'warn');
      }
      await useCase(await loadCaseDir(dir), dir.name);
      box.remove();
    } catch (e) {
      if (e.name !== 'AbortError') toast(e.message, 'error');
    }
  });
}

// ───────────────────────── 이벤트 ─────────────────────────
function dropZone(el, onFiles) {
  el.addEventListener('dragover', (e) => {
    e.preventDefault();
    el.classList.add('over');
  });
  el.addEventListener('dragleave', () => el.classList.remove('over'));
  el.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    el.classList.remove('over');
    onFiles([...e.dataTransfer.files]);
  });
}

function bind() {
  $('#btn-list').addEventListener('click', showCaseList);
  $('#case-list').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-case]');
    if (!b) return;
    const c = st.cases[Number(b.dataset.case)];
    try {
      await useCase(await loadCaseDir(c.dir), c.name);
    } catch (err) {
      toast(err.message, 'error');
    }
  });
  $('#btn-pick-case').addEventListener('click', async () => {
    if (!canPickFolder()) return toast('이 브라우저는 폴더 열기를 지원하지 않습니다. 파일을 끌어다 놓아 주세요.', 'warn');
    try {
      const dir = await window.showDirectoryPicker({ id: 'sogaek-case', mode: 'readwrite' });
      await useCase(await loadCaseDir(dir), dir.name);
    } catch (err) {
      if (err.name !== 'AbortError') toast(err.message, 'error');
    }
  });
  dropZone($('#drop-case'), loadFromDropped);
  // 예전 건: 건 정보 고치기 / 파일 종류 바꾸기
  $('#case-info').addEventListener('change', async (e) => {
    if (!st.caseData?.manual) return;
    const info = st.caseData.info;
    const mf = e.target.closest('[data-mf]');
    if (mf) {
      const k = mf.dataset.mf;
      if (k === '건명') {
        info.공문.건명 = mf.value.trim();
        st.photo?.setCaseInfo({ caseName: info.공문.건명 });
      } else if (k === '업체명' || k === '사업자등록번호') info.선정업체[k] = mf.value.trim();
      else {
        info.산출기초조사서[k] = numIn(mf.value);
        mf.value = info.산출기초조사서[k] === null ? '' : won(info.산출기초조사서[k]);
      }
      if (st.tax) renderTax();
      return;
    }
    const sel = e.target.closest('[data-entry]');
    if (sel) {
      const entry = st.caseData.entries[Number(sel.dataset.entry)];
      entry.kind = sel.value;
      if (entry.kind === 'taxInvoice') await setTax(entry.file);
      renderManualCase();
      renderPlan();
    }
  });
  dropZone($('#drop-tax'), (fs) => fs[0] && setTax(fs[0]));
  $('#btn-pick-tax').addEventListener('click', () => $('#tax-input').click());
  $('#tax-input').addEventListener('change', (e) => {
    if (e.target.files[0]) setTax(e.target.files[0]);
    e.target.value = '';
  });
  $('#tax-result').addEventListener('change', (e) => {
    const input = e.target.closest('[data-tf]');
    if (!input) return;
    const k = input.dataset.tf;
    st.tax.data[k] = k === '공급자등록번호' ? input.value.trim() : numIn(input.value);
    renderTax();
  });
  // 사진대지에서 사진을 넣거나 빼면 저장 목록 갱신
  $('#photo-sheet').addEventListener('drop', () => setTimeout(renderPlan, 300));
  $('#photo-sheet').addEventListener('click', () => setTimeout(renderPlan, 300));
  $('#save-card').addEventListener('mouseenter', renderPlan);
  $('#btn-pay-save').addEventListener('click', saveToFolder);
  $('#btn-pay-zip').addEventListener('click', saveZip);
}

bind();
initSync();
resumeFromHome();
savedRoot().then((r) => r && ($('#root-note').textContent = `기억한 상위 폴더: ${r.name}`));
window.__paymentReady = true;
