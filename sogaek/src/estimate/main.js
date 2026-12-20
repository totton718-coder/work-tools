// 추산 화면: 견적서 2개 → 확인·수정 → 사업자 상태조회 → 산출기초조사서(xlsx, pdf)
// 주의: 문서 내용·API 키를 console 에 출력하지 않는다.
import * as XLSX from 'xlsx';
import ExcelJS from 'exceljs/dist/exceljs.min.js';
import templateBytes from '../../templates/estimate-template.xlsx';
import { initPdfjs, pdfjsLib } from '../shared/pdfjs.js';
import { fontRegular, fontBold, fontHanja } from '../shared/fonts.js';
import { renderModelToPdf } from '../shared/sheet-pdf.js';
import { modelFromXls } from '../shared/xls-model.js';
import { renderStatusTable, canvasToPngBytes } from '../shared/status-image.js';
import { renderSheetToPdf } from '../shared/sheet-pdf.js';
import { ntsStatus, statusSentence, normalizeBno } from '../shared/nts.js';
import { loadSettings, saveSettings } from '../shared/settings.js';
import { downloadBlob, todayStr, uid } from '../shared/util.js';
import { fileName, baseName } from '../shared/naming.js';
import { canPickFolder, safeName, savedRoot, pickRoot, ensureWritable, existingFiles, writeFiles, zipFiles } from '../shared/save-folder.js';
import { imageToPdf, isImageName } from '../shared/image-pdf.js';
import { toast } from '../shared/toast.js';
import { parseQuoteFile, isPdf, isSheet } from './quote-load.js';
import { buildEstimate, finalizeEstimate } from './estimate-model.js';
import { fillEstimateTemplate, templateImageSizes } from './estimate-xlsx.js';
import { buildGongmun, defaultPurpose, defaultWorkItems, formatAccount, missingBankFields } from './gongmun.js';
import { DEFAULT_REFS, DEFAULT_BUDGETS, defaultDept } from '../shared/defaults.js';
import { getVendor, saveVendor, vendorFiles, saveVendorFile, vendorKey, FILE_KINDS } from '../shared/vendors.js';
import { initSync } from '../shared/sync.js';
import { recordCase } from '../shared/recent-cases.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const won = (n) => (Number.isFinite(n) ? Math.round(n).toLocaleString('ko-KR') : '-');
const numIn = (s) => {
  const v = Number(String(s).replace(/[,\s원]/g, ''));
  return Number.isFinite(v) ? v : 0;
};

const KINDS = [
  ['quote', '견적서'],
  ['bizreg', '사업자등록증'],
  ['bank', '통장사본'],
  ['tax', '세금계산서'],
  ['other', '기타(사용 안 함)'],
];

const st = {
  files: [], // { id, name, bytes, kind, quote, error, busy }
  quotes: null, // [qA, qB] (화면에서 고칠 수 있는 사본)
  pickA: true,
  rows: null,
  model: null,
  nts: {}, // 등록번호 → { ok, d, sentence, at, err, canvas }
};
window.__estimate = st; // 자동 시험용

// ───────────────────────── 작성자 정보 ─────────────────────────
// 저장: dept, surveyorName/Rank(지난번 조사자), checkerName/Rank(확인자 — 고칠 때까지 고정), people{이름: 직급}
const INFO_FIELDS = { 'i-dept': 'dept', 'i-s-rank': 'surveyorRank', 'i-s-name': 'surveyorName', 'i-c-rank': 'checkerRank', 'i-c-name': 'checkerName' };
const RECIPIENT = '서울시설공단 재무관 귀하'; // 수신 고정
const PAIRS = [
  ['i-s-name', 'i-s-rank'],
  ['i-c-name', 'i-c-rank'],
];
function setRank(sel, rank) {
  if (rank && ![...sel.options].some((o) => o.value === rank)) sel.add(new Option(rank, rank)); // 목록에 없는 직급(예: 5급(갑))도 표시
  sel.value = rank || '';
}
function fillPeopleList() {
  const people = loadSettings().people || {};
  $('#people-list').innerHTML = Object.entries(people)
    .map(([n, r]) => `<option value="${esc(n)}">${esc(r)}</option>`)
    .join('');
}
function loadInfo() {
  const s = loadSettings();
  $('#i-dept').value = s.dept || defaultDept();
  $('#i-s-name').value = s.surveyorName || '';
  $('#i-c-name').value = s.checkerName || '';
  setRank($('#i-s-rank'), s.surveyorRank);
  setRank($('#i-c-rank'), s.checkerRank);
  // 예전 저장값(이름·직급 따로)도 기억 목록에 옮김
  const people = { ...(s.people || {}) };
  if (s.surveyorName && s.surveyorRank && !people[s.surveyorName]) people[s.surveyorName] = s.surveyorRank;
  if (s.checkerName && s.checkerRank && !people[s.checkerName]) people[s.checkerName] = s.checkerRank;
  saveSettings({ people });
  fillPeopleList();
  summarizeInfo();
  if (!s.surveyorName || !s.checkerName) $('#info-card').open = true;
}
/** 이름을 쓰면 기억한 직급 자동 입력 / 직급을 고르면 그 이름의 직급으로 기억 */
function onPersonInput(nameId, rankId, changed) {
  const name = $(`#${nameId}`).value.trim();
  const rankSel = $(`#${rankId}`);
  const people = { ...(loadSettings().people || {}) };
  if (changed === 'name' && people[name]) setRank(rankSel, people[name]);
  if (name && rankSel.value) {
    people[name] = rankSel.value;
    saveSettings({ people });
    fillPeopleList();
  }
  saveSettings({ [INFO_FIELDS[nameId]]: name, [INFO_FIELDS[rankId]]: rankSel.value });
  summarizeInfo();
}
function info() {
  const v = (id) => $(`#${id}`).value.trim();
  return {
    부서명: v('i-dept'),
    수신: RECIPIENT,
    조사자: { 직급: v('i-s-rank'), 성명: v('i-s-name') },
    확인자: { 직급: v('i-c-rank'), 성명: v('i-c-name') },
    날짜: v('i-date') || undefined,
  };
}
function summarizeInfo() {
  const i = info();
  $('#info-summary').textContent = `— ${i.부서명 || '부서 미입력'} · 조사자 ${i.조사자.직급} ${i.조사자.성명 || '(미입력)'} · 확인자 ${i.확인자.직급} ${i.확인자.성명 || '(미입력)'}`;
}

// ───────────────────────── 파일 ─────────────────────────
function guessKind(name) {
  if (/견적|quote|비교/i.test(name)) return 'quote';
  if (/사업자|등록증/.test(name)) return 'bizreg';
  if (/통장|계좌|bank/i.test(name)) return 'bank';
  if (/세금|계산서|tax/i.test(name)) return 'tax';
  if (isSheet(name)) return 'quote';
  return null; // 내용 보고 결정
}

async function addFiles(list) {
  for (const f of list) {
    const item = { id: uid(), name: f.name, bytes: new Uint8Array(await f.arrayBuffer()), kind: guessKind(f.name), quote: null, error: null, busy: true };
    st.files.push(item);
    renderFiles();
    await analyze(item);
  }
  rebuild();
  // 인식이 끝나면 ② 확인·수정으로
  if (!$('#review').hidden) $('#review').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function analyze(item) {
  item.busy = true;
  item.error = null;
  item.quote = null;
  try {
    if ((item.kind === 'quote' || item.kind === null) && (isPdf(item.name) || isSheet(item.name))) {
      if (isPdf(item.name)) await initPdfjs();
      const q = await parseQuoteFile(item.name, item.bytes, { XLSX, pdfjsLib });
      if (q.항목.length) {
        item.kind = 'quote';
        item.quote = q;
      } else if (item.kind === 'quote') {
        item.error = q.경고?.[0] || '견적 표를 찾지 못했습니다.';
      } else {
        item.kind = 'other';
      }
    }
    if (item.kind === null) item.kind = /\.(jpe?g|png|gif|bmp|webp)$/i.test(item.name) ? 'bizreg' : 'other';
  } catch (e) {
    item.error = `읽지 못했습니다: ${e.message}`;
  }
  item.busy = false;
  renderFiles();
}

/** 견적서 파일이 선정·비교 중 어느 쪽인지 (견적서 2개 업체가 갖춰졌을 때만) */
function quoteRole(f) {
  if (!st.quotes || !st.groups) return '';
  const idxSel = st.pickA ? 0 : 1;
  if (st.groups[idxSel]?.files.includes(f)) return 'sel';
  if (st.groups[1 - idxSel]?.files.includes(f)) return 'cmp';
  return '';
}
/** 파일 상태 칩: 읽음 / 확인 필요 / 못 읽음 */
function fileChip(f) {
  if (f.busy) return ['run', '읽는 중'];
  if (f.error) return ['fail', '못 읽음'];
  if (f.kind === 'other') return ['warn', '확인 필요'];
  if (f.kind === 'quote') {
    const q = f.quote;
    if (!q) return ['warn', '확인 필요'];
    if (q.경고?.length || !q.업체명 || !q.사업자등록번호 || !Number.isFinite(q.총계)) return ['warn', '확인 필요'];
  }
  return ['ok', '읽음'];
}
function renderChecklist() {
  const quoteGroups = vendorGroups().length;
  const has = (k) => st.files.some((f) => f.kind === k && !f.error);
  const items = [
    ['견적서', quoteGroups >= 1],
    ['비교견적서', quoteGroups >= 2],
    ['사업자등록증', has('bizreg')],
    ['통장사본', has('bank')],
  ];
  const missing = items.filter(([, ok]) => !ok).map(([l]) => l);
  $('#checklist').innerHTML = items.map(([l, ok]) => `<li class="${ok ? 'ok' : ''}">${ok ? '✔' : '○'} ${l}</li>`).join('');
  // 다 들어오면 체크리스트 대신 제목 옆에 "4종 모두 들어옴"
  $('#checklist').hidden = !missing.length;
  const chip = $('#files-chip');
  chip.textContent = !st.files.length ? '' : missing.length ? `${missing.join('·')} 없음` : '4종 모두 들어옴';
  chip.className = `hchip ${missing.length ? 'warn' : 'ok'}`;
  st.filesStatus = !st.files.length ? '서류를 넣어 주세요' : missing.length ? `${missing.join('·')} 없음` : '4종 모두 들어옴';
}

function renderFiles() {
  renderChecklist();
  // 서류가 들어오면 큰 끌어다 놓기 칸은 "파일 더 넣기" 버튼으로 작게
  $('#drop').classList.toggle('compact', st.files.length > 0);
  $('#btn-pick').textContent = st.files.length ? '파일 더 넣기' : '파일 고르기';
  $('#files').innerHTML = st.files
    .map((f) => {
      const [chipKind, chipText] = fileChip(f);
      const role = f.kind === 'quote' ? quoteRole(f) : '';
      const badge = role ? `<span class="role ${role}">${role === 'sel' ? '선정' : '비교'}</span>` : '';
      let tip = '';
      if (f.busy) tip = '읽는 중…';
      else if (f.error) tip = f.error;
      else if (f.registryBno) tip = `업체 관리에 저장된 ${FILE_KINDS[f.kind] || ''} (자동으로 붙임)`;
      else if (f.quote) {
        const q = f.quote;
        tip = `${q.업체명 || '업체명 ?'} · ${q.사업자등록번호 || '등록번호 ?'} · 항목 ${q.항목.length}개 · 총계 ${won(q.총계)}원 (${q.원본.형식 === 'excel' ? '엑셀' : 'PDF'})`;
      }
      const attn = chipKind === 'warn' || chipKind === 'fail' ? ' attn' : '';
      return `<div class="file${attn}${f.registryBno ? ' reg' : ''}" data-id="${f.id}" title="${esc(tip)}">
        ${badge}<span class="name">${esc(f.name)}</span><span class="chip ${chipKind}">${chipText}</span>
        <select data-kind class="kind" aria-label="서류 종류">${KINDS.map(([k, l]) => `<option value="${k}"${f.kind === k ? ' selected' : ''}>${l}</option>`).join('')}</select>
        <button type="button" class="x" data-del title="이 파일 빼기" aria-label="이 파일 빼기">×</button>${f.error ? `<span class="sub err">${esc(f.error)}</span>` : ''}</div>`;
    })
    .join('');
  updateSteps();
}

/** 견적서들을 업체별로 묶기 — 같은 업체의 엑셀과 PDF 가 함께 있으면 숫자는 엑셀에서 */
function vendorGroups() {
  const groups = new Map();
  for (const f of st.files.filter((x) => x.kind === 'quote' && x.quote)) {
    const k = normalizeBno(f.quote.사업자등록번호) || f.quote.업체명 || f.id;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(f);
  }
  return [...groups.values()].map((fs) => {
    const primary = fs.find((f) => f.quote.원본.형식 === 'excel') || fs[0];
    return { files: fs, primary, pdf: fs.find((f) => isPdf(f.name)) || null };
  });
}

function rebuild() {
  const groups = vendorGroups();
  st.groups = groups;
  if (groups.length !== 2) {
    st.quotes = null;
    st.rows = null;
    $('#review').hidden = $('#nts-card').hidden = $('#out-card').hidden = $('#gm-card').hidden = $('#save-card').hidden = true;
    if (groups.length > 2) toast(`견적서가 ${groups.length}개 업체 것입니다. 선정·비교 2개 업체만 남겨 주세요.`, 'warn');
    return;
  }
  st.quotes = groups.map((g) => structuredClone(g.primary.quote));
  const tA = st.quotes[0].총계 ?? Infinity;
  const tB = st.quotes[1].총계 ?? Infinity;
  st.pickA = tA <= tB;
  rebuildRows();
}

function rebuildRows() {
  const [qA, qB] = st.quotes;
  const m = buildEstimate(qA, qB, info(), { 선정: st.pickA ? 'A' : 'B' });
  st.rows = m.rows;
  // 산출기초조사서 작성 날짜는 오늘(사용자 요청) — 견적일자 아님. 직접 고칠 수 있음
  if (!$('#i-date').value) $('#i-date').value = todayStr('-');
  recompute();
  renderReview();
  $('#review').hidden = $('#nts-card').hidden = $('#out-card').hidden = $('#gm-card').hidden = $('#save-card').hidden = false;
  fillGongmunDefaults();
  renderSavePlan();
  applyRegistry();
  renderFiles(); // 선정/비교 배지
  autoNts();
}

/** 인증키가 저장돼 있으면 견적서 인식 직후 상태조회 자동 실행(이미 조회한 번호면 건너뜀) */
function autoNts() {
  if (!(loadSettings().ntsServiceKey || '').trim() || !st.quotes) return;
  const { sel, cmp } = ctx();
  const list = [sel, cmp].map((q) => normalizeBno(q.사업자등록번호));
  if (list.some((b) => b.length !== 10) || list.every((b) => st.nts[b])) return;
  runNts({ auto: true });
}

function ctx() {
  const [qA, qB] = st.quotes;
  return st.pickA ? { sel: qA, cmp: qB, pickA: true } : { sel: qB, cmp: qA, pickA: false };
}

function recompute() {
  st.model = finalizeEstimate(st.rows, ctx(), info());
  if (!$('#gm-card').hidden) updateGongmun();
  updateSteps();
}

// ───────────────────────── 진행 표시줄 ─────────────────────────
function stepDone() {
  const m = st.model;
  const sel = st.quotes ? ctx().sel : null;
  const same = (a, b) => Number.isFinite(b) && Math.round(a) === Math.round(b);
  const ntsOk = st.quotes && [ctx().sel, ctx().cmp].every((q) => st.nts[normalizeBno(q.사업자등록번호)]?.ok);
  return {
    1: !!st.quotes && st.files.some((f) => f.kind === 'bizreg') && st.files.some((f) => f.kind === 'bank'),
    2: !!(m && sel && same(m.소계, sel.공급가액) && same(m.부가세, sel.부가세) && same(m.총계, sel.총계)),
    3: !!ntsOk,
    4: !!(st.quotes && $('#i-date').value.trim()),
    5: !!(st.quotes && !missingBankFields(bankValues()).length),
    6: !!st.saved,
  };
}
function stepNotes(done) {
  const m = st.model;
  const sel = st.quotes ? ctx().sel : null;
  const n = {};
  n[1] = st.filesStatus || '서류를 넣어 주세요';
  if (st.quotes && m && sel) n[2] = done[2] ? '견적서와 금액 일치' : '견적서와 금액이 다름';
  if (st.quotes) {
    const rs = [ctx().sel, ctx().cmp].map((q) => st.nts[normalizeBno(q.사업자등록번호)]);
    if (rs.every((r) => r?.ok)) {
      const kinds = rs.map((r) => (r.d?.tax_type || '').replace(/^부가가치세\s*/, ''));
      n[3] = kinds[0] && kinds[0] === kinds[1] ? `두 업체 ${kinds[0]}` : '조회 완료';
    } else n[3] = rs.some((r) => r && !r.ok) ? '찾지 못한 업체 있음' : '조회 전';
    n[4] = $('#i-date').value.trim();
    const miss = missingBankFields(bankValues()).length;
    n[5] = miss ? `계좌 ${miss}칸 비어 있음` : '준비됨';
    n[6] = st.saved ? '저장함' : '';
  }
  return n;
}
function updateSteps() {
  const done = stepDone();
  const notes = stepNotes(done);
  let cur = null;
  for (const a of document.querySelectorAll('#steps [data-step]')) {
    const k = a.dataset.step;
    const target = document.querySelector(a.getAttribute('href'));
    const off = !target || target.hidden;
    a.classList.toggle('done', done[k]);
    a.classList.toggle('off', off);
    if (!cur && !done[k] && !off) cur = k;
    const small = $(`#ss-${k}`);
    small.textContent = notes[k] || '';
    small.classList.toggle('bad', (k === '5' && /비어/.test(notes[k] || '')) || (k === '2' && /다름/.test(notes[k] || '')));
  }
  for (const a of document.querySelectorAll('#steps [data-step]')) a.classList.toggle('cur', a.dataset.step === cur);
  $('#side-case').textContent = $('#gm-title').value.trim() || (st.quotes ? ctx().sel.건명 : '') || '새 건';
  const i = info();
  $('#side-info').innerHTML = `<div>${esc(i.부서명 || '부서 미입력')}</div><div>조사자 <b>${esc(`${i.조사자.직급} ${i.조사자.성명}`.trim() || '미입력')}</b></div><div>확인자 <b>${esc(`${i.확인자.직급} ${i.확인자.성명}`.trim() || '미입력')}</b></div>`;
}

// ───────────────────────── 공문 텍스트 ─────────────────────────
const listOf = (key, defaults) => {
  const l = loadSettings()[key];
  return Array.isArray(l) && l.length ? l : defaults;
};
function fillDatalists() {
  $('#gm-ref-list').innerHTML = listOf('refBases', DEFAULT_REFS).map((v) => `<option value="${esc(v)}">`).join('');
  $('#gm-budget-list').innerHTML = listOf('budgetItems', DEFAULT_BUDGETS).map((v) => `<option value="${esc(v)}">`).join('');
}
let gmVendorKey = null;
let purposeEdited = false;
function fillGongmunDefaults() {
  fillDatalists();
  const { sel } = ctx();
  if (!$('#gm-ref').value) $('#gm-ref').value = listOf('refBases', DEFAULT_REFS)[0] || '';
  if (!$('#gm-budget').value) $('#gm-budget').value = listOf('budgetItems', DEFAULT_BUDGETS)[0] || '';
  const key = normalizeBno(sel.사업자등록번호) || sel.업체명;
  if (key !== gmVendorKey) {
    // 선정업체가 바뀌면 건명·보수내용·계좌 초안을 다시 채움
    gmVendorKey = key;
    $('#gm-title').value = sel.건명 || '';
    $('#gm-purpose').value = defaultPurpose(sel.건명 || '');
    purposeEdited = false;
    $('#gm-work').value = defaultWorkItems(st.rows).join('\n');
    const v = getVendor(key) || {};
    $('#gm-bank').value = v.은행 || '';
    $('#gm-account').value = v.계좌번호 || '';
    $('#gm-holder').value = v.예금주 || sel.대표자 || '';
    $('#gm-firm').value = v.상호 || sel.업체명 || '';
    $('#gm-bank-note').textContent = v.계좌번호 ? '저장된 계좌' : '';
  }
  updateGongmun();
  renderBankView();
}

/** 공문 칸 옆에 통장사본 그림 띄우기 (PDF 는 첫 쪽을 그림으로) */
let bankViewId = null;
let bankViewUrl = null;
async function renderBankView() {
  const f = st.files.find((x) => x.kind === 'bank');
  const box = $('#gm-bank-view');
  if (!f) {
    box.hidden = true;
    bankViewId = null;
    return;
  }
  if (bankViewId === f.id) return;
  bankViewId = f.id;
  box.hidden = false;
  $('#gm-bank-name').textContent = `통장사본 (${f.name})`;
  const holder = box.querySelector('.gm-bank-img');
  holder.textContent = '불러오는 중…';
  try {
    if (isPdf(f.name)) {
      await initPdfjs();
      const task = pdfjsLib.getDocument({ data: f.bytes.slice(), verbosity: 0 });
      const page = await (await task.promise).getPage(1);
      const vp0 = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: 1400 / vp0.width });
      const cv = document.createElement('canvas');
      cv.width = vp.width;
      cv.height = vp.height;
      await page.render({ canvas: cv, canvasContext: cv.getContext('2d'), viewport: vp }).promise;
      holder.replaceChildren(cv);
      bankViewUrl = cv.toDataURL('image/png');
      task.destroy();
    } else {
      const img = new Image();
      img.src = bankViewUrl = URL.createObjectURL(new Blob([f.bytes]));
      holder.replaceChildren(img);
    }
  } catch {
    holder.textContent = '통장사본을 미리 볼 수 없습니다. 파일을 직접 열어 확인해 주세요.';
  }
}

const bankValues = () => ({ 은행: $('#gm-bank').value, 계좌번호: $('#gm-account').value, 예금주: $('#gm-holder').value });
/** 비어 있는 은행·계좌번호·예금주 칸 빨간 테두리 */
function markBankFields() {
  const miss = missingBankFields(bankValues());
  for (const [k, id] of [['은행', 'gm-bank'], ['계좌번호', 'gm-account'], ['예금주', 'gm-holder']]) $(`#${id}`).classList.toggle('need', miss.includes(k));
  return miss;
}
/** 복사·저장 전에 빈 계좌 칸 경고 — 그래도 진행할지 묻기 */
function confirmBank(what) {
  const miss = markBankFields();
  if (!miss.length) return true;
  toast(`${miss.join('·')} 칸이 비어 있습니다(빨간 칸).`, 'warn');
  return confirm(`${miss.join('·')} 칸이 비어 있습니다.\n공문의 집행방법에 [${miss[0]}] 같은 자리표시가 들어갑니다.\n\n그래도 ${what}할까요?`);
}

function renderPreview() {
  const html = esc($('#gm-out').value).replace(/\[(은행|계좌번호|예금주)\]/g, '<span class="miss">$1</span>');
  $('#gm-preview').innerHTML = html;
  const miss = missingBankFields(bankValues());
  $('#gm-msg').textContent = miss.length ? `빈 칸: ${miss.join('·')}` : '';
}

function updateGongmun() {
  if (!st.model) return;
  markBankFields();
  updateSteps();
  $('#gm-out').value = buildGongmun({
    관련근거: $('#gm-ref').value.trim(),
    건명: $('#gm-title').value.trim(),
    목적: $('#gm-purpose').value,
    보수내용: $('#gm-work').value.split('\n'),
    총계: st.model.총계,
    예산과목: $('#gm-budget').value.trim(),
    은행: $('#gm-bank').value.trim(),
    계좌번호: $('#gm-account').value.trim(),
    예금주: $('#gm-holder').value.trim(),
    상호: $('#gm-firm').value.trim(),
  });
  renderPreview();
}
/** 통장사본 크게 보기 */
function zoomBank() {
  if (!bankViewUrl) return;
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = '<div class="overlay-box zoom"><div class="overlay-bar"><b>통장사본</b><span class="grow"></span><button type="button" class="secondary" data-close>닫기</button></div><div class="zoom-body"><img alt="통장사본"></div></div>';
  ov.querySelector('img').src = bankViewUrl;
  ov.addEventListener('click', (e) => {
    if (e.target === ov || e.target.closest('[data-close]')) ov.remove();
  });
  document.body.append(ov);
}

function saveVendorBank() {
  if (!gmVendorKey || vendorKey(gmVendorKey).length !== 10) return;
  // 계좌만 고쳐도 업체 관리에 합쳐서 저장(다른 항목은 그대로)
  saveVendor(gmVendorKey, { 은행: $('#gm-bank').value, 계좌번호: $('#gm-account').value, 예금주: $('#gm-holder').value, 상호: $('#gm-firm').value });
}

// ───────────────────────── 업체 관리 연동 ─────────────────────────
/** 선정업체가 등록돼 있으면 저장된 사업자등록증·통장사본을 이번 건에 자동으로 붙임 (직접 넣은 파일이 우선) */
async function applyRegistry() {
  if (!st.quotes) return;
  const { sel } = ctx();
  const k = vendorKey(sel.사업자등록번호);
  const v = k.length === 10 ? getVendor(k) : null;
  const stored = v ? await vendorFiles(k) : {};
  for (const kind of Object.keys(FILE_KINDS)) {
    // 다른 업체(선정업체가 바뀐 경우)의 자동 첨부는 뺌
    st.files = st.files.filter((f) => !(f.registryBno && f.kind === kind && f.registryBno !== k));
    const own = st.files.some((f) => f.kind === kind && !f.registryBno);
    if (own) st.files = st.files.filter((f) => !(f.registryBno && f.kind === kind));
    else if (stored[kind] && !st.noRegistry?.has(`${k}:${kind}`) && !st.files.some((f) => f.registryBno === k && f.kind === kind)) {
      st.files.push({ id: uid(), name: stored[kind].name, bytes: stored[kind].bytes, kind, registryBno: k, quote: null, error: null, busy: false });
    }
  }
  renderFiles();
  if (!$('#gm-card').hidden) renderBankView();
  if (!$('#save-card').hidden) renderSavePlan();
}

/** 추산 서류를 저장할 때 선정업체 정보·계좌·이번에 넣은 서류를 업체 관리에 자동으로 저장 (고칠 때는 설정 화면) */
async function autoRegister() {
  const { sel } = ctx();
  const k = vendorKey(sel.사업자등록번호);
  if (k.length !== 10) return '';
  saveVendor(k, {
    상호: $('#gm-firm').value || sel.업체명,
    대표자: sel.대표자,
    은행: $('#gm-bank').value,
    계좌번호: $('#gm-account').value,
    예금주: $('#gm-holder').value,
  });
  // 이번에 직접 넣은 사업자등록증·통장사본 파일도 함께 저장
  const saved = [];
  for (const [kind, label] of Object.entries(FILE_KINDS)) {
    const f = st.files.find((x) => x.kind === kind && !x.registryBno);
    if (!f) continue;
    await saveVendorFile(k, kind, { name: f.name, bytes: f.bytes });
    saved.push(label);
  }
  return `업체 관리에도 저장했습니다: ${sel.업체명 || ''} (정보·계좌${saved.length ? `·${saved.join('·')}` : ''}) — 다음 건부터 자동으로 채워집니다.`;
}

// ───────────────────────── 확인·수정 화면 ─────────────────────────
const VFIELDS = [
  ['업체명', '업체명'],
  ['사업자등록번호', '등록번호'],
  ['대표자', '대표자'],
  ['견적일자', '견적일자'],
  ['공급가액', '공급가액'],
  ['부가세', '부가세'],
  ['총계', '총계'],
];

function renderReview() {
  const { sel, cmp } = ctx();
  const inp = (q, k, cls = '') => {
    const v = q[k];
    const shown = typeof v === 'number' ? won(v) : v ?? '';
    return `<input type="text" class="${cls}" data-vf="${k}" value="${esc(shown)}" aria-label="${k}">`;
  };
  const card = (q, isSel, idx) => {
    const g = st.groups[idx];
    const src = g.files.map((f) => `${f.quote.원본.형식 === 'excel' ? '엑셀' : 'PDF'}: ${f.name}`).join(', ');
    return `<div class="vendor${isSel ? ' sel' : ''}" data-q="${idx}" title="숫자를 읽은 파일 — ${esc(src)}">
      <div class="vh"><span class="badge">${isSel ? '선정업체' : '비교업체'}</span>${inp(q, '업체명', 'vname')}${getVendor(q.사업자등록번호) ? '<span class="reg">등록된 업체</span>' : ''}
        ${isSel ? '' : '<button type="button" class="secondary swap" data-swap>선정업체로 바꾸기</button>'}</div>
      <div class="kv">
        <span>등록번호</span>${inp(q, '사업자등록번호')}<span>대표자</span>${inp(q, '대표자')}
        <span>견적일자</span>${inp(q, '견적일자')}<span>공급가액</span>${inp(q, '공급가액', 'num')}
      </div>
      <div class="vtot"><span>총계 <small>(부가세 ${inp(q, '부가세', 'num vat')} 포함)</small></span><span class="big">${inp(q, '총계', 'num')}<em>원</em></span></div>
      ${g.files.length > 1 ? '<div class="src">같은 업체의 엑셀과 PDF가 있어 숫자는 엑셀에서 읽었습니다.</div>' : ''}
    </div>`;
  };
  const idxSel = st.pickA ? 0 : 1;
  // 선정업체를 항상 왼쪽에
  $('#vendors').innerHTML = card(st.quotes[idxSel], true, idxSel) + card(st.quotes[1 - idxSel], false, 1 - idxSel);
  renderTable(sel, cmp);
  renderTotals();
}

function renderTable(sel, cmp) {
  const cols = '<colgroup><col class="c-no"><col><col class="c-spec"><col class="c-unit"><col class="c-qty"><col class="c-price"><col class="c-price"><col class="c-amt"><col class="c-act"></colgroup>';
  const head = `<tr><th>#</th><th class="l">품명</th><th class="l">규격</th><th class="l">단위</th><th class="r">수량</th><th class="r selcol">${esc(sel.업체명 || '선정')}<br>단가</th><th class="r">${esc(cmp.업체명 || '비교')}<br>단가</th><th class="r">금액</th><th><span class="sr">삭제</span></th></tr>`;
  const body = st.rows
    .map((r, i) => {
      const mis = r.일치 === 'only-a' || r.일치 === 'only-b' || r.일치 === 'name';
      const state = r.일치 === 'only-a' ? '비교업체에 없음' : r.일치 === 'only-b' ? '선정업체에 없음' : r.일치 === 'name' ? '규격 다름' : '';
      return `<tr data-i="${i}" class="${mis ? 'mis' : ''}${r.경비 ? ' exp' : ''}"${state ? ` title="${state}"` : ''}>
        <td class="no">${r.경비 ? '경' : i + 1}${state ? `<span class="state" title="${state}">⚠ ${state}</span>` : ''}</td>
        <td><input data-f="품명" value="${esc(r.품명)}"></td>
        <td><input data-f="규격" value="${esc(r.규격)}"></td>
        <td><input data-f="단위" value="${esc(r.단위)}"></td>
        <td class="num"><input data-f="수량" inputmode="decimal" value="${esc(r.수량)}"></td>
        <td class="num selcol"><input data-f="선정단가" inputmode="numeric" value="${esc(won(r.선정단가))}"></td>
        <td class="num"><input data-f="비교단가" inputmode="numeric" value="${r.비교단가 === null || r.비교단가 === undefined ? '' : esc(won(r.비교단가))}"></td>
        <td class="amount" data-amount>${won(st.model.rows[i].금액)}</td>
        <td class="act"><button type="button" data-delrow title="이 줄 지우기" aria-label="이 줄 지우기">×</button></td></tr>`;
    })
    .join('');
  $('#items').innerHTML = `${cols}<thead>${head}</thead><tbody>${body}</tbody>`;
}

function renderTotals() {
  const m = st.model;
  const sel = ctx().sel;
  const chk = (calc, quote) => {
    if (!Number.isFinite(quote)) return '<div class="c">견적서 값 없음</div>';
    return Math.round(calc) === Math.round(quote) ? `<div class="c ok">✔ 견적서와 같음</div>` : `<div class="c bad">✘ 견적서 ${won(quote)}원</div>`;
  };
  $('#totals').innerHTML = `
    <div class="tot"><div class="k">항목 합계</div><div class="v">${won(m.항목합계)}</div></div>
    <div class="tot"><div class="k">절사액</div><div class="v">${m.절사 > 0 ? '+' : ''}${won(m.절사)}</div></div>
    <div class="tot"><div class="k">소계 ①</div><div class="v">${won(m.소계)}</div>${chk(m.소계, sel.공급가액)}</div>
    <div class="tot"><div class="k">부가세 ②</div><div class="v">${won(m.부가세)}</div>${chk(m.부가세, sel.부가세)}</div>
    <div class="tot total"><div class="k">총계 ①+②</div><div class="v">${won(m.총계)}</div>${chk(m.총계, sel.총계)}</div>
    <div class="tot big"><span class="k">금액 표기</span><span class="v">${esc(m.금액문구)}</span></div>`;
  const warns = [...(sel.경고 || []).map((w) => `${sel.업체명}: ${w}`), ...(ctx().cmp.경고 || []).map((w) => `${ctx().cmp.업체명}: ${w}`), ...m.경고];
  $('#warns').innerHTML = warns.map((w) => `<div class="warn">${esc(w)}</div>`).join('');
}

function onTableInput(e) {
  const input = e.target.closest('input[data-f]');
  if (!input) return;
  const i = Number(input.closest('tr').dataset.i);
  const f = input.dataset.f;
  const row = st.rows[i];
  if (f === '수량' || f === '선정단가') row[f] = numIn(input.value);
  else if (f === '비교단가') row[f] = input.value.trim() === '' ? null : numIn(input.value);
  else row[f] = input.value;
  recompute();
  input.closest('tr').querySelector('[data-amount]').textContent = won(st.model.rows[i].금액);
  renderTotals();
}

function onVendorInput(e) {
  const input = e.target.closest('input[data-vf]');
  if (!input) return;
  const q = st.quotes[Number(input.closest('[data-q]').dataset.q)];
  const k = input.dataset.vf;
  q[k] = ['공급가액', '부가세', '총계'].includes(k) ? (input.value.trim() === '' ? undefined : numIn(input.value)) : input.value;
  recompute();
  renderTotals();
  if (k === '업체명') renderTable(ctx().sel, ctx().cmp);
}

// ───────────────────────── 사업자 상태조회 ─────────────────────────
const fmtBno = (b) => (b.length === 10 ? `${b.slice(0, 3)}-${b.slice(3, 5)}-${b.slice(5)}` : b);
function nowStr() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

async function runNts({ auto = false } = {}) {
  // 인증키는 처음 한 번만 묻고 이 브라우저에 저장(환경점검에서 넣은 키도 같이 씀)
  const key = (loadSettings().ntsServiceKey || '').trim();
  if (!key) {
    if (auto) return;
    $('#nts-key-box').hidden = false;
    $('#nts-key-once').focus();
    return toast('처음 한 번만 국세청(공공데이터포털) 인증키를 넣어 주세요.', 'info');
  }
  $('#nts-key-box').hidden = true;
  const { sel, cmp } = ctx();
  const list = [sel, cmp].map((q) => normalizeBno(q.사업자등록번호));
  if (list.some((b) => b.length !== 10)) return auto ? undefined : toast('두 업체의 사업자등록번호(10자리)를 먼저 확인해 주세요.', 'warn');
  $('#nts-msg').textContent = '조회 중…';
  $('#btn-nts').textContent = '다시 조회';
  try {
    const data = await ntsStatus(key, list, { simple: loadSettings().ntsRequestMode === 'simple' });
    const at = nowStr();
    for (const b of list) {
      const d = data.find((x) => x.b_no === b);
      st.nts[b] = { ok: !!d, d, sentence: statusSentence(d), at, date: todayStr('-') };
    }
    $('#nts-msg').textContent = `${auto ? '자동 조회' : '조회'} ${at}`;
  } catch (e) {
    $('#nts-msg').textContent = '';
    toast(e.message, 'error');
    return;
  }
  await renderNts();
  updateSteps();
}

async function statusCanvas(q) {
  const b = normalizeBno(q.사업자등록번호);
  const r = st.nts[b];
  if (!r?.ok) return null;
  const [size] = await templateImageSizes(templateBytes);
  return renderStatusTable({ rows: [{ bno: fmtBno(b), status: r.sentence, date: r.date }], queriedAt: r.at, aspect: size ? size.width / size.height : undefined });
}

async function renderNts() {
  const box = $('#nts-result');
  box.innerHTML = '';
  const { sel, cmp } = ctx();
  for (const [q, label, cls] of [
    [sel, '선정', 'sel'],
    [cmp, '비교', 'cmp'],
  ]) {
    const b = normalizeBno(q.사업자등록번호);
    const r = st.nts[b];
    const div = document.createElement('div');
    div.className = `nts-item${r && !r.ok ? ' err' : ''}`;
    const t = document.createElement('div');
    t.className = 't';
    t.innerHTML = `<span class="role ${cls}">${label}</span><b></b><span class="st"></span>`;
    t.querySelector('b').textContent = q.업체명 || '';
    t.querySelector('.st').textContent = !r ? '아직 조회하지 않음' : r.ok ? `${r.sentence} (${r.d.b_stt || '-'})` : '국세청에서 찾지 못했습니다 — 등록번호를 확인해 주세요.';
    div.append(t);
    const cv = r?.ok ? await statusCanvas(q) : null;
    if (cv) {
      // 산출기초조사서에 들어갈 표 그림은 접어 둠
      const d = document.createElement('details');
      d.innerHTML = '<summary>산출기초조사서에 들어갈 표 보기</summary>';
      cv.style.width = '100%';
      d.append(cv);
      div.append(d);
    }
    box.append(div);
  }
}

// ───────────────────────── 산출기초조사서 생성 ─────────────────────────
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

async function buildXlsx() {
  recompute();
  const m = st.model;
  const i = info();
  if (!i.조사자.성명 || !i.확인자.성명) toast('작성자 정보에 조사자·확인자 성명이 비어 있습니다.', 'warn');
  const images = {};
  const { sel, cmp } = ctx();
  const c1 = await statusCanvas(sel);
  const c2 = await statusCanvas(cmp);
  if (c1) images.selPng = await canvasToPngBytes(c1);
  if (c2) images.cmpPng = await canvasToPngBytes(c2);
  if (!c1 || !c2) toast('사업자 상태조회를 하지 않아 조회 결과 칸이 비어 있습니다.', 'warn');
  return fillEstimateTemplate(templateBytes, m, images);
}

const pdfFonts = () => ({ regular: fontRegular(), bold: fontBold(), fallback: fontHanja() });

/** BMP 등 PDF 에 바로 못 넣는 그림 → PNG (xls 안의 직인 그림 등) */
async function toPng(img) {
  try {
    const bmp = await createImageBitmap(new Blob([img.bytes]));
    const cv = document.createElement('canvas');
    cv.width = bmp.width;
    cv.height = bmp.height;
    cv.getContext('2d').drawImage(bmp, 0, 0);
    const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
    return { ext: 'png', bytes: new Uint8Array(await blob.arrayBuffer()) };
  } catch {
    return null;
  }
}

/** 엑셀로만 받은 견적서 → PDF (xlsx: ExcelJS 로 읽기, xls: 직접 해석) */
const quotePdfCache = new Map();
async function excelQuoteToPdf(file) {
  if (quotePdfCache.has(file.id)) return quotePdfCache.get(file.id);
  const title = file.quote?.업체명 ? `견적서(${file.quote.업체명})` : '견적서';
  let pdf;
  if (/\.xls$/i.test(file.name)) pdf = await renderModelToPdf(await modelFromXls(XLSX, file.bytes, { convertImage: toPng }), { fonts: pdfFonts(), title });
  else pdf = await renderSheetToPdf(file.bytes, { ExcelJS, fonts: pdfFonts(), title });
  quotePdfCache.set(file.id, pdf);
  return pdf;
}

async function withBusy(msg, fn) {
  busy(msg);
  try {
    return await fn();
  } catch (e) {
    toast(`만들지 못했습니다: ${e.message}`, 'error');
    return null;
  } finally {
    busy('');
  }
}

function previewOverlay(pdfBytes, title = '산출기초조사서 미리보기', dlName = fileName('estimateSheet', 'pdf')) {
  const url = URL.createObjectURL(new Blob([pdfBytes], { type: 'application/pdf' }));
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `<div class="overlay-box"><div class="overlay-bar"><b>${esc(title)}</b><span class="grow"></span><button type="button" data-dl>PDF 내려받기</button><button type="button" class="secondary" data-close>닫기</button></div><iframe title="PDF 미리보기"></iframe></div>`;
  ov.querySelector('iframe').src = url;
  const close = () => {
    ov.remove();
    URL.revokeObjectURL(url);
  };
  ov.addEventListener('click', (e) => {
    if (e.target === ov || e.target.closest('[data-close]')) close();
    if (e.target.closest('[data-dl]')) downloadBlob(new Blob([pdfBytes], { type: 'application/pdf' }), dlName);
  });
  document.body.append(ov);
}

// ───────────────────────── 폴더 저장 (6단계) ─────────────────────────
let folderEdited = false;
function defaultFolderName() {
  const d = ($('#i-date').value || st.model?.날짜 || todayStr('-')).replace(/\D/g, '.').replace(/^(\d{4})\.(\d{1,2})\.(\d{1,2}).*$/, (_, y, m, dd) => `${y}.${m.padStart(2, '0')}.${dd.padStart(2, '0')}`);
  return safeName(`${d}_${$('#gm-title').value.trim() || ctx().sel.건명 || '소액경비'}`);
}
const groupOf = (which) => st.groups[(which === 'sel') === st.pickA ? 0 : 1];

/** 저장할 파일 계획 (이름·원본·안내) — 바이트는 저장할 때 만든다 */
function savePlan() {
  const plan = [];
  plan.push({ name: fileName('estimateSheet', 'xlsx'), src: '앱에서 만듦(양식 그대로)', make: 'xlsx' });
  for (const [which, kind, label] of [
    ['sel', 'quote', '선정업체'],
    ['cmp', 'compareQuote', '비교업체'],
  ]) {
    const g = groupOf(which);
    if (g.pdf) plan.push({ name: fileName(kind, 'pdf'), src: g.pdf.name, file: g.pdf });
    else {
      // PDF 없이 엑셀만 받음 → 앱이 PDF 로 바꿔서 저장 (실패하면 엑셀 원본 + 안내)
      plan.push({ name: fileName(kind, 'pdf'), src: `${g.primary.name} → PDF로 변환`, file: g.primary, make: 'quote-pdf', label, preview: true });
    }
  }
  for (const [kind, key, label] of [
    ['bizreg', 'bizReg', '사업자등록증'],
    ['bank', 'bankbook', '통장사본'],
  ]) {
    const list = st.files.filter((f) => f.kind === kind);
    if (!list.length) plan.push({ name: `${baseName(key)}.pdf`, missing: true, warn: `${label} 파일이 없습니다. 1번 칸에 넣어 주세요.` });
    list.forEach((f, i) => {
      const suffix = list.length > 1 ? `(${i + 1})` : '';
      const from = f.registryBno ? ' (업체 관리에 저장된 파일)' : '';
      if (isPdf(f.name)) plan.push({ name: `${baseName(key)}${suffix}.pdf`, src: `${f.name}${from}`, file: f });
      else if (isImageName(f.name)) plan.push({ name: `${baseName(key)}${suffix}.pdf`, src: `${f.name} → PDF로 변환${from}`, file: f, make: 'image' });
      else plan.push({ name: `${baseName(key)}${suffix}.${f.name.split('.').pop()}`, src: f.name, file: f });
    });
  }
  plan.push({ name: '공문.txt', src: '5번 공문 텍스트', make: 'txt' });
  plan.push({ name: '건정보.json', src: '지급결의 때 불러올 이번 건 정보', make: 'json' });
  return plan;
}

async function renderSavePlan() {
  if (!folderEdited) $('#sv-folder').value = defaultFolderName();
  const root = await savedRoot();
  $('#sv-root').textContent = root ? root.name : canPickFolder() ? '아직 고르지 않음' : '이 브라우저는 폴더 저장을 지원하지 않음 → ZIP';
  $('#btn-sv-root').textContent = root ? '바꾸기' : '상위 폴더 고르기';
  $('#btn-save').disabled = !canPickFolder();
  $('#sv-list').innerHTML = savePlan()
    .map(
      (p, i) =>
        `<li class="${p.missing ? 'miss' : ''}"><span class="n">${p.missing ? '✘' : '✔'} ${esc(p.name)}</span><span class="s">${esc(p.src || '')}</span>${p.preview ? ` <button type="button" class="secondary sv-pv" data-pv="${i}">미리보기</button>` : ''}</li>${p.warn ? `<li class="warn-line">　⚠ ${esc(p.warn)}</li>` : ''}`,
    )
    .join('');
}

function caseInfoJson(plan) {
  const m = st.model;
  const pick = (q) => ({ 업체명: q.업체명, 업체명전체: q.업체명전체, 사업자등록번호: q.사업자등록번호, 대표자: q.대표자, 견적일자: q.견적일자, 건명: q.건명, 공급가액: q.공급가액, 부가세: q.부가세, 총계: q.총계, 항목: q.항목 });
  const { sel, cmp } = ctx();
  const ntsOf = (q) => st.nts[normalizeBno(q.사업자등록번호)] || null;
  return {
    종류: '소액경비 건정보',
    버전: 1,
    저장일시: new Date().toISOString(),
    폴더: $('#sv-folder').value.trim(),
    날짜: $('#i-date').value || m.날짜,
    작성자: info(),
    선정업체: { ...pick(sel), 상태조회: ntsOf(sel) && { 문구: ntsOf(sel).sentence, 상태: ntsOf(sel).d?.b_stt, 조회일시: ntsOf(sel).at } },
    비교업체: { ...pick(cmp), 상태조회: ntsOf(cmp) && { 문구: ntsOf(cmp).sentence, 상태: ntsOf(cmp).d?.b_stt, 조회일시: ntsOf(cmp).at } },
    산출기초조사서: { 줄: m.rows.map(({ 품명, 규격, 단위, 수량, 선정단가, 비교단가, 금액, 경비 }) => ({ 품명, 규격, 단위, 수량, 선정단가, 비교단가, 금액, 경비 })), 항목합계: m.항목합계, 절사: m.절사, 소계: m.소계, 부가세: m.부가세, 총계: m.총계, 금액문구: m.금액문구 },
    공문: {
      관련근거: $('#gm-ref').value.trim(),
      건명: $('#gm-title').value.trim(),
      목적: $('#gm-purpose').value.trim(),
      보수내용: $('#gm-work').value.split('\n').map((x) => x.trim()).filter(Boolean),
      예산과목: $('#gm-budget').value.trim(),
      계좌: { 은행: $('#gm-bank').value.trim(), 계좌번호: $('#gm-account').value.trim(), 예금주: $('#gm-holder').value.trim(), 상호: $('#gm-firm').value.trim() },
      본문: $('#gm-out').value,
    },
    파일: plan.filter((p) => !p.missing).map((p) => ({ 이름: p.name, 원본: p.file?.name || null })),
  };
}

/** 계획대로 실제 파일 바이트 만들기 */
async function buildBundle() {
  const plan = savePlan();
  const files = [];
  let xlsx = null;
  for (const p of plan) {
    if (p.missing) continue;
    let bytes;
    if (p.make === 'xlsx') bytes = xlsx = await buildXlsx();
    else if (p.make === 'image') bytes = await imageToPdf(p.file.bytes, p.name.replace(/\.pdf$/, ''));
    else if (p.make === 'quote-pdf') {
      try {
        bytes = await excelQuoteToPdf(p.file);
      } catch (e) {
        // 변환 실패 → 엑셀 원본 그대로 저장
        const ext = p.file.name.split('.').pop().toLowerCase();
        files.push({ name: p.name.replace(/\.pdf$/, `.${ext}`), bytes: p.file.bytes });
        toast(`${p.label} 견적서를 PDF로 바꾸지 못해 엑셀 원본으로 저장합니다(${e.message}). 엑셀에서 열어 PDF로 저장해 주세요.`, 'warn');
        continue;
      }
    }
    else if (p.make === 'txt') bytes = new Blob([`\ufeff${$('#gm-out').value.replace(/\n/g, '\r\n')}`], { type: 'text/plain;charset=utf-8' });
    else if (p.make === 'json') continue; // 마지막에
    else bytes = p.file.bytes;
    files.push({ name: p.name, bytes });
  }
  files.push({ name: '건정보.json', bytes: new Blob([JSON.stringify(caseInfoJson(plan), null, 2)], { type: 'application/json' }) });
  return { plan, files };
}

/** 처음 화면 "진행 중인 건" 목록에 남김 */
function recordThisCase() {
  recordCase(safeName($('#sv-folder').value), {
    건명: $('#gm-title').value.trim() || ctx().sel.건명 || '',
    업체: ctx().sel.업체명 || '',
    총계: st.model?.총계 ?? null,
    추산일: todayStr('-'),
    상태: missingBankFields(bankValues()).length ? '계좌 미입력' : '추산 완료',
  });
}

async function saveToFolder() {
  let root = await savedRoot();
  try {
    if (!root) root = await pickRoot();
    if (!(await ensureWritable(root))) return toast('폴더에 쓸 권한을 허용하지 않았습니다.', 'warn');
  } catch (e) {
    if (e.name !== 'AbortError') toast(`폴더를 열 수 없습니다: ${e.message}`, 'error');
    return;
  }
  const parts = [safeName($('#sv-folder').value), '추산'];
  const plan = savePlan();
  const already = await existingFiles(root, parts, plan.map((p) => p.name).concat('건정보.json'));
  if (already.length && !confirm(`"${parts.join(' › ')}" 폴더에 이미 같은 이름의 파일이 ${already.length}개 있습니다.\n${already.join(', ')}\n\n덮어쓸까요?`)) return;
  await withBusy('저장하는 중…', async () => {
    const { files } = await buildBundle();
    await writeFiles(root, parts, files);
    const regMsg = await autoRegister().catch(() => '');
    window.__lastSaved = files.map((f) => f.name);
    st.saved = true;
    recordThisCase();
    updateSteps();
    $('#sv-result').innerHTML = `<div class="sv-ok">저장했습니다: ${esc(root.name)} › ${esc(parts.join(' › '))}\n${files.map((f) => `  · ${esc(f.name)}`).join('\n')}${regMsg ? `\n\n${esc(regMsg)}` : ''}</div>`;
    toast('추산 서류를 폴더에 저장했습니다.', 'ok');
    renderSavePlan();
  });
}

async function saveZip() {
  await withBusy('ZIP 만드는 중…', async () => {
    const parts = [safeName($('#sv-folder').value), '추산'];
    const { files } = await buildBundle();
    const blob = await zipFiles(parts, files);
    window.__lastZip = blob;
    downloadBlob(blob, `${parts[0]}.zip`);
    recordThisCase();
    const regMsg = await autoRegister().catch(() => '');
    if (regMsg) toast(regMsg, 'ok');
  });
}

// ───────────────────────── 이벤트 ─────────────────────────
function bind() {
  $('#i-dept').addEventListener('input', () => {
    saveSettings({ dept: $('#i-dept').value.trim() });
    summarizeInfo();
  });
  for (const [nameId, rankId] of PAIRS) {
    $(`#${nameId}`).addEventListener('input', () => onPersonInput(nameId, rankId, 'name'));
    $(`#${rankId}`).addEventListener('change', () => onPersonInput(nameId, rankId, 'rank'));
  }
  $('#btn-nts-key').addEventListener('click', () => {
    const k = $('#nts-key-once').value.trim();
    if (!k) return;
    saveSettings({ ntsServiceKey: k });
    $('#nts-key-once').value = '';
    runNts();
  });
  const drop = $('#s-files'); // 1번 칸 어디에 끌어다 놓아도 됨
  $('#btn-pick').addEventListener('click', () => $('#file-input').click());
  $('#file-input').addEventListener('change', async (e) => {
    await addFiles([...e.target.files]);
    e.target.value = '';
  });
  drop.addEventListener('dragover', (e) => {
    e.preventDefault();
    drop.classList.add('over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', async (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    await addFiles([...e.dataTransfer.files]);
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());

  $('#files').addEventListener('change', async (e) => {
    const sel = e.target.closest('[data-kind]');
    if (!sel) return;
    const f = st.files.find((x) => x.id === sel.closest('.file').dataset.id);
    f.kind = sel.value;
    if (f.kind === 'quote' && !f.quote) await analyze(f);
    else if (f.kind !== 'quote') f.quote = null;
    renderFiles();
    rebuild();
    applyRegistry();
    if (!$('#save-card').hidden) renderSavePlan();
    if (!$('#gm-card').hidden) renderBankView();
  });
  $('#files').addEventListener('click', (e) => {
    if (!e.target.closest('[data-del]')) return;
    const id = e.target.closest('.file').dataset.id;
    const gone = st.files.find((x) => x.id === id);
    // 자동으로 붙은 업체 서류를 빼면 이번 건에서는 다시 붙이지 않음
    if (gone?.registryBno) (st.noRegistry ||= new Set()).add(`${gone.registryBno}:${gone.kind}`);
    st.files = st.files.filter((x) => x.id !== id);
    renderFiles();
    rebuild();
  });

  $('#items').addEventListener('input', onTableInput);
  $('#items').addEventListener('click', (e) => {
    if (!e.target.closest('[data-delrow]')) return;
    const i = Number(e.target.closest('tr').dataset.i);
    const [gone] = st.rows.splice(i, 1);
    const redraw = () => {
      recompute();
      renderTable(ctx().sel, ctx().cmp);
      renderTotals();
    };
    redraw();
    const rows = st.rows;
    toast(`${i + 1}번 줄(${gone.품명 || '빈 줄'})을 지웠습니다.`, 'info', {
      action: {
        label: '되돌리기',
        onClick: () => {
          if (st.rows !== rows) return; // 표를 새로 만든 뒤면 되돌리지 않음
          st.rows.splice(i, 0, gone);
          redraw();
        },
      },
    });
  });
  $('#btn-add-row').addEventListener('click', () => {
    st.rows.push({ 품명: '', 규격: '', 단위: '', 수량: 1, 선정단가: 0, 비교단가: null, 경비: false, 일치: 'ok' });
    recompute();
    renderTable(ctx().sel, ctx().cmp);
    renderTotals();
  });
  $('#vendors').addEventListener('change', onVendorInput);
  $('#vendors').addEventListener('click', (e) => {
    if (!e.target.closest('[data-swap]')) return;
    if (!confirm('선정업체를 바꾸면 표를 견적서 내용으로 다시 만듭니다(표에서 고친 내용은 사라집니다). 바꿀까요?')) return;
    st.pickA = !st.pickA;
    rebuildRows();
    renderNts();
  });
  $('#btn-nts').addEventListener('click', runNts);
  $('#btn-sv-root').addEventListener('click', async () => {
    try {
      await pickRoot();
    } catch (e) {
      if (e.name !== 'AbortError') toast(`폴더를 고를 수 없습니다: ${e.message}`, 'error');
    }
    renderSavePlan();
  });
  $('#sv-folder').addEventListener('input', () => (folderEdited = true));
  $('#btn-save').addEventListener('click', saveToFolder);
  // 엑셀 견적서 → PDF 변환 결과 미리보기
  $('#sv-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-pv]');
    if (!b) return;
    const p = savePlan()[Number(b.dataset.pv)];
    withBusy('견적서를 PDF로 바꾸는 중…', async () => {
      const pdf = await excelQuoteToPdf(p.file);
      window.__lastQuotePdf = pdf;
      previewOverlay(pdf, `${p.name} 미리보기 (엑셀에서 변환)`, p.name);
    });
  });
  $('#btn-zip').addEventListener('click', saveZip);
  // 건명·날짜를 고치면 폴더 이름도 따라감(직접 고치기 전까지)
  for (const id of ['#gm-title', '#i-date']) $(id).addEventListener('input', () => !folderEdited && ($('#sv-folder').value = defaultFolderName()));
  $('#gm-card').addEventListener('input', (e) => {
    if (e.target.id === 'gm-out') return;
    if (e.target.id === 'gm-purpose') purposeEdited = true;
    if (e.target.id === 'gm-title' && !purposeEdited) $('#gm-purpose').value = defaultPurpose($('#gm-title').value.trim());
    if (['gm-bank', 'gm-account', 'gm-holder', 'gm-firm'].includes(e.target.id)) saveVendorBank();
    updateGongmun();
  });
  // 계좌번호 칸을 벗어나면 은행 형식에 맞게 하이픈 (국민은행 14자리)
  $('#gm-account').addEventListener('change', () => {
    $('#gm-account').value = formatAccount($('#gm-bank').value, $('#gm-account').value);
    saveVendorBank();
    updateGongmun();
  });
  $('#gm-card').addEventListener('click', (e) => {
    const b = e.target.closest('[data-save-list]');
    if (!b) return;
    const key = b.dataset.saveList;
    const val = $(`#${b.dataset.from}`).value.trim();
    if (!val) return;
    const list = listOf(key, key === 'refBases' ? DEFAULT_REFS : DEFAULT_BUDGETS).filter((x) => x !== val);
    saveSettings({ [key]: [val, ...list].slice(0, 20) });
    fillDatalists();
    toast('자주 쓰는 목록에 저장했습니다. 칸을 클릭하면 목록에서 고를 수 있습니다.', 'ok');
  });
  $('.gm-bank-img').addEventListener('click', zoomBank);
  $('#side-info-edit').addEventListener('click', (e) => {
    e.preventDefault();
    $('#info-card').open = true;
    $('#info-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  for (const id of ['#i-dept', '#i-s-name', '#i-c-name', '#gm-title']) $(id).addEventListener('input', () => updateSteps());
  for (const id of ['#i-s-rank', '#i-c-rank']) $(id).addEventListener('change', () => updateSteps());
  // 진행 표시줄: 아직 안 나온 단계는 누르지 않음
  $('#steps').addEventListener('click', (e) => {
    const a = e.target.closest('a[data-step]');
    if (!a) return;
    e.preventDefault();
    const t = document.querySelector(a.getAttribute('href'));
    if (t && !t.hidden) t.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('#btn-gm-copy').addEventListener('click', async () => {
    if (!confirmBank('복사')) return;
    const text = $('#gm-out').value;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      $('#gm-out').select();
      document.execCommand('copy');
    }
    toast('공문을 복사했습니다. 전자결재 본문에 붙여넣으세요.', 'ok');
  });
  $('#btn-gm-txt').addEventListener('click', () => {
    if (!confirmBank('저장')) return;
    // 윈도우 메모장 호환: 줄바꿈 CRLF + UTF-8 BOM
    const text = `\ufeff${$('#gm-out').value.replace(/\n/g, '\r\n')}`;
    downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), '공문.txt');
  });
  $('#i-date').addEventListener('input', () => recompute());
  updateSteps();

  window.__buildXlsx = buildXlsx; // 자동 시험용
}

loadInfo();
bind();
// 다른 PC와 연동: 받아온 내용(작성자·업체·목록)을 화면에 다시 반영
initSync({
  onChange: () => {
    loadInfo();
    fillDatalists();
    applyRegistry();
  },
});
window.__estimateReady = true;
