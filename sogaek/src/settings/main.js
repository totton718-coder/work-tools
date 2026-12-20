// 설정 화면 — 모든 값은 localStorage 'sogaek:settings:v1' (settings.js) 에 바로 저장
// 주의: 인증키·계좌를 console 에 출력하지 않는다.
import { loadSettings, saveSettings, maskKey } from '../shared/settings.js';
import { DEFAULT_FILE_NAMES } from '../shared/naming.js';
import { DEFAULT_REFS, DEFAULT_BUDGETS, defaultDept, RANKS } from '../shared/defaults.js';
import { ntsStatus } from '../shared/nts.js';
import { savedRoot, pickRoot, canPickFolder } from '../shared/save-folder.js';
import { idbDel, idbClear } from '../shared/util.js';
import { listVendors, getVendor, saveVendor, deleteVendor, vendorFiles, saveVendorFile, deleteVendorFile, vendorKey, FIELDS, FILE_KINDS } from '../shared/vendors.js';
import { downloadBlob, todayStr } from '../shared/util.js';
import { toast } from '../shared/toast.js';
import { initSync, syncPrefs, describeResult, cloudApi } from '../shared/sync.js';

let syncUi = null; // initSync() 결과 — 맞추기 실행 + 위쪽 상태 표시

const KEY = 'sogaek:settings:v1';
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const rankOptions = (sel) => `<option value="">직급</option>${[...new Set([...RANKS, sel].filter(Boolean))].map((r) => `<option${r === sel ? ' selected' : ''}>${esc(r)}</option>`).join('')}`;
const NAME_LABELS = { gongmun: '추산 공문', estimateSheet: '산출기초조사서', quote: '견적서(선정업체)', compareQuote: '비교견적서', bizReg: '사업자등록증', bankbook: '통장사본', taxInvoice: '세금계산서', photoSheet: '사진대지' };
const BAD_CHARS = /[\\/:*?"<>|]/;

function renderAll() {
  const s = loadSettings();
  $('#s-dept').value = s.dept || defaultDept();
  $('#s-s-name').value = s.surveyorName || '';
  $('#s-c-name').value = s.checkerName || '';
  $('#s-s-rank').innerHTML = rankOptions(s.surveyorRank);
  $('#s-c-rank').innerHTML = rankOptions(s.checkerRank);
  renderPeople();
  renderVendors();
  $('#s-refs').value = (s.refBases?.length ? s.refBases : DEFAULT_REFS).join('\n');
  $('#s-budgets').value = (s.budgetItems?.length ? s.budgetItems : DEFAULT_BUDGETS).join('\n');
  const names = { ...DEFAULT_FILE_NAMES, ...(s.fileNames || {}) };
  $('#names').innerHTML = Object.keys(DEFAULT_FILE_NAMES)
    .map((k) => `<label class="inline"><span>${NAME_LABELS[k]}</span><input type="text" data-name="${k}" value="${esc(names[k])}" placeholder="${esc(DEFAULT_FILE_NAMES[k])}"></label>`)
    .join('');
  renderNts();
  renderCloud();
  savedRoot().then((r) => ($('#root-name').textContent = r ? r.name : canPickFolder() ? '아직 고르지 않음' : '이 브라우저는 폴더 저장 미지원(ZIP 사용)'));
}

/** 로그인 연동 맞추기 → 결과를 계정 칸에 */
async function runSync() {
  const m = $('#cloud-msg');
  m.className = 'small';
  m.textContent = '맞추는 중…';
  const [r] = await syncUi.run();
  m.textContent = r.status === 'ok' ? '' : describeResult(r);
  m.className = `small ${r.status === 'ok' ? '' : 'err-msg'}`;
  if (r.status === 'ok') {
    renderAll();
    if (r.changed || r.files?.in || r.files?.out) toast(describeResult(r), 'ok');
  }
  return r;
}

async function renderCloud() {
  const C = cloudApi();
  if (!C) {
    $('#cloud-out').hidden = true;
    $('#cloud-in').hidden = true;
    $('#cloud-msg').textContent = '이 화면에서는 로그인 연동을 쓸 수 없습니다(인터넷 주소로 열어 주세요).';
    return;
  }
  await C.ready;
  const u = C.user();
  $('#cloud-out').hidden = !!u;
  $('#cloud-in').hidden = !u;
  $('#cloud-user').textContent = u ? u.email : '';
  renderNts();
  const last = syncPrefs().last_cloud;
  $('#cloud-last').textContent = u && last ? `· 마지막 연동 ${new Date(last).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` : '';
}

function authMessage(e) {
  const c = e?.code || '';
  if (/invalid-credential|wrong-password|user-not-found|invalid-login/.test(c)) return '이메일 또는 비밀번호가 맞지 않습니다.';
  if (c === 'auth/invalid-email') return '이메일 형식이 맞지 않습니다.';
  if (c === 'auth/user-disabled') return '사용이 중지된 계정입니다.';
  if (c === 'auth/too-many-requests') return '로그인을 너무 많이 시도했습니다. 잠시 뒤 다시 해 주세요.';
  if (c === 'auth/network-request-failed' || c === 'timeout') return '로그인 서버에 연결할 수 없습니다(인터넷 또는 회사망 차단).';
  return `로그인하지 못했습니다 (${c || e?.message || e}).`;
}

async function cloudLogin() {
  const C = cloudApi();
  const email = $('#cloud-email').value.trim();
  const pw = $('#cloud-pw').value;
  if (!C || !email || !pw) return toast('이메일과 비밀번호를 넣어 주세요.', 'warn');
  const m = $('#cloud-msg');
  m.className = 'small';
  m.textContent = '로그인 중…';
  $('#btn-cloud-login').disabled = true;
  try {
    await C.signIn(email, pw);
  } catch (e) {
    m.textContent = authMessage(e);
    m.className = 'small err-msg';
    return;
  } finally {
    $('#btn-cloud-login').disabled = false;
  }
  $('#cloud-pw').value = '';
  m.textContent = '';
  await renderCloud();
  await runSync();
}

function renderPeople() {
  const people = loadSettings().people || {};
  const rows = Object.entries(people);
  $('#people').innerHTML = `<thead><tr><th>성명</th><th style="width:120px">직급</th><th></th></tr></thead><tbody>${
    rows.length
      ? rows.map(([n, r]) => `<tr data-person="${esc(n)}"><td><input value="${esc(n)}" data-pf="name"></td><td><select data-pf="rank">${rankOptions(r)}</select></td><td class="act"><button type="button" data-del-person>✕</button></td></tr>`).join('')
      : '<tr><td colspan="3" class="empty">아직 없음 — 추산 화면에서 이름과 직급을 쓰면 여기에 기억됩니다.</td></tr>'
  }</tbody>`;
}

async function renderVendors() {
  const list = listVendors();
  const rows = [];
  for (const v of list) {
    const f = await vendorFiles(v.key);
    const docs = Object.entries(FILE_KINDS).map(([k, l]) => `<span class="${f[k] ? '' : 'muted'}">${f[k] ? '✔' : '－'} ${l}</span>`).join(' ');
    rows.push(`<tr data-vendor="${esc(v.key)}"><td class="txt"><b>${esc(v.상호 || '')}</b></td><td class="txt">${esc(v.사업자등록번호)}</td><td class="txt">${esc(v.대표자 || '')}</td>
      <td class="txt">${esc([v.은행, v.계좌번호].filter(Boolean).join(' '))}${v.예금주 ? ` (${esc(v.예금주)})` : ''}</td><td class="txt small">${docs}</td>
      <td class="btns"><button type="button" class="secondary" data-edit-vendor>수정</button></td></tr>`);
  }
  $('#vendors').innerHTML = `<thead><tr><th>상호</th><th style="width:120px">사업자등록번호</th><th style="width:80px">대표자</th><th>계좌</th><th style="width:210px">서류</th><th style="width:60px"></th></tr></thead><tbody>${
    rows.join('') || '<tr><td colspan="6" class="empty">아직 없음 — [새 업체 등록] 또는 추산 화면의 [이 업체 정보 저장]으로 등록하세요.</td></tr>'
  }</tbody>`;
}

// ── 업체 편집 ──
const ed = { key: null, files: {} }; // files: kind → {name, bytes} | null(지움) | undefined(그대로)
async function openEditor(key) {
  ed.key = key;
  ed.files = {};
  const v = key ? getVendor(key) : {};
  $('#v-title').textContent = key ? `업체 수정 — ${v.상호 || ''}` : '새 업체 등록';
  for (const inp of $('#v-editor').querySelectorAll('[data-vf]')) inp.value = v?.[inp.dataset.vf] || '';
  $('#v-editor [data-vf="사업자등록번호"]').readOnly = !!key;
  $('#btn-v-delete').hidden = !key;
  const stored = key ? await vendorFiles(key) : {};
  for (const kind of Object.keys(FILE_KINDS)) {
    ed.stored = stored;
    showFile(kind, stored[kind]);
  }
  $('#v-editor').hidden = false;
  $('#v-editor').scrollIntoView({ behavior: 'smooth', block: 'center' });
}
function showFile(kind, f) {
  const row = $(`#v-editor .v-file[data-kind="${kind}"]`);
  row.querySelector('.v-fname').textContent = f ? `${f.name}${ed.files[kind] ? ' (새로 넣음 — 저장해야 반영)' : ''}` : '없음';
  row.querySelector('[data-vact="view"]').disabled = !f;
  row.querySelector('[data-vact="del"]').disabled = !f;
}
const currentFile = (kind) => (ed.files[kind] === undefined ? ed.stored?.[kind] : ed.files[kind]);
async function setEditorFile(kind, file) {
  ed.files[kind] = { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
  showFile(kind, ed.files[kind]);
}
async function saveEditor() {
  const val = (f) => $(`#v-editor [data-vf="${f}"]`).value.trim();
  const key = ed.key || vendorKey(val('사업자등록번호'));
  if (!val('상호')) return toast('상호를 입력해 주세요.', 'warn');
  if (key.length !== 10) return toast('사업자등록번호 10자리를 입력해 주세요.', 'warn');
  if (!ed.key && getVendor(key) && !confirm('이미 등록된 사업자등록번호입니다. 입력한 내용으로 덮어쓸까요?')) return;
  const patch = Object.fromEntries(FIELDS.map((f) => [f, val(f)]));
  saveVendor(key, patch, { clear: FIELDS }); // 설정 화면에서는 비운 칸도 비운 대로 저장
  for (const [kind, f] of Object.entries(ed.files)) {
    if (f === null) await deleteVendorFile(key, kind).catch(() => {});
    else if (f) await saveVendorFile(key, kind, f);
  }
  toast('업체 정보를 저장했습니다.', 'ok');
  $('#v-editor').hidden = true;
  await renderVendors();
}
function viewFile(f) {
  const type = /\.pdf$/i.test(f.name) ? 'application/pdf' : /\.png$/i.test(f.name) ? 'image/png' : 'image/jpeg';
  const url = URL.createObjectURL(new Blob([f.bytes], { type }));
  window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const lines = (id) => $(`#${id}`).value.split('\n').map((x) => x.trim()).filter(Boolean);

function onPersonPair(nameId, rankId, keyName, keyRank) {
  const name = $(`#${nameId}`).value.trim();
  const rank = $(`#${rankId}`).value;
  const people = { ...(loadSettings().people || {}) };
  if (name && rank) people[name] = rank;
  saveSettings({ [keyName]: name, [keyRank]: rank, people });
  renderPeople();
}

// 인증키 확인 기록(이 PC만): 키가 바뀌면 다시 확인. 키 자체는 남기지 않고 지문(해시)만
const NTS_OK = 'sogaek:nts-ok';
function keySig(k) {
  let h = 2166136261;
  for (let i = 0; i < k.length; i++) h = Math.imul(h ^ k.charCodeAt(i), 16777619) >>> 0;
  return `${k.length}:${h.toString(36)}`;
}
function ntsChecked(key) {
  try {
    const r = JSON.parse(localStorage.getItem(NTS_OK) || 'null');
    return r && r.sig === keySig(key) ? r : null;
  } catch {
    return null;
  }
}
let ntsAutoTried = false;

/** 인증키 칸: 저장돼 있으면 "✔ 인증 완료" + 어디에 적용되는지, 없으면 입력칸 */
function renderNts() {
  const key = loadSettings().ntsServiceKey || '';
  const editing = !$('#btn-nts-cancel').hidden;
  $('#nts-done').hidden = !key || editing;
  $('#nts-edit').hidden = !!key && !editing;
  $('#nts-state').textContent = key ? `저장된 키: ${maskKey(key)}` : '저장된 키 없음';
  const ok = key && ntsChecked(key);
  $('#nts-pill').textContent = ok ? '✔ 인증 완료' : '✔ 등록됨';
  $('#nts-pill').title = ok ? `${new Date(ok.at).toLocaleString('ko-KR')} 국세청 조회로 확인` : '아직 이 PC에서 조회 확인 전';
  // 이 PC에서 아직 확인 안 한 키면 한 번 조용히 확인
  if (key && !ok && !ntsAutoTried) {
    ntsAutoTried = true;
    testNts({ quiet: true });
  }
}

async function testNts({ quiet = false } = {}) {
  const key = loadSettings().ntsServiceKey;
  if (!key) return;
  if (!quiet) $('#nts-msg').textContent = '조회 중…';
  try {
    // 서울시설공단 사업자등록번호로 시험 조회
    const d = await ntsStatus(key, ['1048300469'], { simple: loadSettings().ntsRequestMode === 'simple' });
    try {
      localStorage.setItem(NTS_OK, JSON.stringify({ sig: keySig(key), at: new Date().toISOString() }));
    } catch {
      /* 무시 */
    }
    $('#nts-msg').innerHTML = quiet ? '' : `<span class="ok-msg">✔ 연결 성공 — 시험 조회 결과: ${esc(d[0]?.b_stt || '')} ${esc(d[0]?.tax_type || '')}</span>`;
  } catch (e) {
    $('#nts-msg').innerHTML = `<span class="err-msg">✘ 인증키 확인 실패: ${esc(e.message)}</span>`;
  }
  renderNts();
}
async function saveNts() {
  const k = $('#s-nts').value.trim();
  if (!k) return toast('인증키를 붙여 넣어 주세요.', 'warn');
  saveSettings({ ntsServiceKey: k });
  $('#s-nts').value = '';
  $('#btn-nts-cancel').hidden = true;
  renderAll();
  toast('인증키를 저장했습니다. 국세청 조회로 확인합니다.', 'ok');
  await testNts();
}

async function exportSettings() {
  const s = { ...loadSettings() };
  if (!confirm('설정을 파일로 내보낼까요?\n인증키·업체 계좌·서류가 들어 있으니 외부로 보내지 마세요.')) return;
  delete s.geminiApiKey;
  const data = { 종류: '소액경비 설정', 버전: 1, 내보낸날: todayStr('-'), 설정: s };
  // 업체 서류 파일(사업자등록증·통장사본)을 base64 로 함께
  data.업체서류 = {};
  for (const v of listVendors()) {
    const f = await vendorFiles(v.key);
    for (const [kind, x] of Object.entries(f)) if (x) (data.업체서류[v.key] ||= {})[kind] = { name: x.name, b64: toB64(x.bytes) };
  }
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  downloadBlob(blob, `소액경비_설정_${todayStr('')}.json`);
}
function toB64(u8) {
  let s2 = '';
  for (let i = 0; i < u8.length; i += 0x8000) s2 += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s2);
}
const fromB64 = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));

async function importSettings(file) {
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    return toast('설정 파일을 읽을 수 없습니다.', 'error');
  }
  if (data?.종류 !== '소액경비 설정' || typeof data.설정 !== 'object') return toast('소액경비 설정 파일이 아닙니다.', 'error');
  const cur = loadSettings();
  const inc = data.설정;
  // 합치기: 사람·업체 목록은 합치고, 나머지는 가져온 값으로 (인증키는 가져온 파일에 있을 때만)
  const merged = { ...cur, ...inc, people: { ...(cur.people || {}), ...(inc.people || {}) }, vendors: { ...(cur.vendors || {}), ...(inc.vendors || {}) } };
  if (!confirm(`설정을 가져올까요?\n사람 ${Object.keys(inc.people || {}).length}명, 업체 ${Object.keys(inc.vendors || {}).length}곳${inc.ntsServiceKey ? ', 인증키 포함' : ''}\n(지금 있는 사람·업체 목록은 남기고 합칩니다)`)) return;
  delete merged._ts;
  saveSettings(merged);
  let nFiles = 0;
  for (const [k, kinds] of Object.entries(data.업체서류 || {})) {
    for (const [kind, x] of Object.entries(kinds)) {
      if (!FILE_KINDS[kind] || !x?.b64) continue;
      await saveVendorFile(k, kind, { name: x.name, bytes: fromB64(x.b64) });
      nFiles++;
    }
  }
  renderAll();
  toast(`설정을 가져왔습니다${nFiles ? ` (업체 서류 ${nFiles}개 포함)` : ''}.`, 'ok');
}

function bind() {
  $('#s-dept').addEventListener('input', () => saveSettings({ dept: $('#s-dept').value.trim() }));
  for (const [n, r, kn, kr] of [
    ['s-s-name', 's-s-rank', 'surveyorName', 'surveyorRank'],
    ['s-c-name', 's-c-rank', 'checkerName', 'checkerRank'],
  ]) {
    $(`#${n}`).addEventListener('change', () => onPersonPair(n, r, kn, kr));
    $(`#${r}`).addEventListener('change', () => onPersonPair(n, r, kn, kr));
  }
  $('#people').addEventListener('change', (e) => {
    const tr = e.target.closest('tr[data-person]');
    if (!tr) return;
    const people = { ...(loadSettings().people || {}) };
    delete people[tr.dataset.person];
    const name = tr.querySelector('[data-pf=name]').value.trim();
    if (name) people[name] = tr.querySelector('[data-pf=rank]').value;
    saveSettings({ people });
    renderPeople();
  });
  $('#people').addEventListener('click', (e) => {
    const tr = e.target.closest('[data-del-person]')?.closest('tr');
    if (!tr) return;
    const people = { ...(loadSettings().people || {}) };
    delete people[tr.dataset.person];
    saveSettings({ people });
    renderPeople();
  });
  $('#vendors').addEventListener('click', (e) => {
    const tr = e.target.closest('[data-edit-vendor]')?.closest('tr');
    if (tr) openEditor(tr.dataset.vendor);
  });
  $('#btn-v-new').addEventListener('click', () => openEditor(null));
  $('#btn-v-cancel').addEventListener('click', () => ($('#v-editor').hidden = true));
  $('#btn-v-save').addEventListener('click', saveEditor);
  $('#btn-v-delete').addEventListener('click', async () => {
    if (!ed.key || !confirm('이 업체의 정보와 저장된 서류 파일을 모두 지울까요?')) return;
    await deleteVendor(ed.key);
    $('#v-editor').hidden = true;
    await renderVendors();
    toast('업체를 지웠습니다.', 'ok');
  });
  $('#v-editor').addEventListener('click', (e) => {
    const b = e.target.closest('[data-vact]');
    if (!b) return;
    const row = b.closest('.v-file');
    const kind = row.dataset.kind;
    if (b.dataset.vact === 'pick') row.querySelector('input[type=file]').click();
    else if (b.dataset.vact === 'view' && currentFile(kind)) viewFile(currentFile(kind));
    else if (b.dataset.vact === 'del') {
      ed.files[kind] = null;
      showFile(kind, null);
    }
  });
  $('#v-editor').addEventListener('change', (e) => {
    const inp = e.target.closest('.v-file input[type=file]');
    if (inp?.files[0]) setEditorFile(inp.closest('.v-file').dataset.kind, inp.files[0]);
    if (inp) inp.value = '';
  });
  $('#v-editor').addEventListener('dragover', (e) => {
    e.preventDefault();
    $('#v-editor').classList.add('over');
  });
  $('#v-editor').addEventListener('dragleave', () => $('#v-editor').classList.remove('over'));
  $('#v-editor').addEventListener('drop', async (e) => {
    e.preventDefault();
    $('#v-editor').classList.remove('over');
    for (const f of e.dataTransfer.files) await setEditorFile(/통장|계좌|bank/i.test(f.name) ? 'bank' : 'bizreg', f);
  });
  $('#s-refs').addEventListener('change', () => saveSettings({ refBases: lines('s-refs') }));
  $('#s-budgets').addEventListener('change', () => saveSettings({ budgetItems: lines('s-budgets') }));
  $('#names').addEventListener('change', (e) => {
    const inp = e.target.closest('[data-name]');
    if (!inp) return;
    const v = inp.value.trim();
    if (BAD_CHARS.test(v)) {
      toast('파일 이름에 \\ / : * ? " < > | 는 쓸 수 없습니다.', 'warn');
      inp.value = (loadSettings().fileNames || {})[inp.dataset.name] || DEFAULT_FILE_NAMES[inp.dataset.name];
      return;
    }
    const fileNames = { ...(loadSettings().fileNames || {}) };
    if (!v || v === DEFAULT_FILE_NAMES[inp.dataset.name]) delete fileNames[inp.dataset.name];
    else fileNames[inp.dataset.name] = v;
    saveSettings({ fileNames });
    if (!v) inp.value = DEFAULT_FILE_NAMES[inp.dataset.name];
  });
  $('#btn-names-reset').addEventListener('click', () => {
    saveSettings({ fileNames: {} });
    renderAll();
  });
  $('#btn-nts-save').addEventListener('click', saveNts);
  $('#s-nts').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') saveNts();
  });
  $('#btn-nts-change').addEventListener('click', () => {
    $('#btn-nts-cancel').hidden = false;
    renderNts();
    $('#s-nts').focus();
  });
  $('#btn-nts-cancel').addEventListener('click', () => {
    $('#btn-nts-cancel').hidden = true;
    $('#s-nts').value = '';
    renderNts();
  });
  $('#btn-root').addEventListener('click', async () => {
    if (!canPickFolder()) return toast('이 브라우저는 폴더 저장을 지원하지 않습니다.', 'warn');
    try {
      await pickRoot();
    } catch (e) {
      if (e.name !== 'AbortError') toast(e.message, 'error');
    }
    renderAll();
  });
  $('#btn-cloud-login').addEventListener('click', cloudLogin);
  $('#cloud-pw').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') cloudLogin();
  });
  $('#btn-cloud-now').addEventListener('click', () => runSync());
  $('#btn-cloud-logout').addEventListener('click', async () => {
    if (!confirm('로그아웃할까요?\n이 PC에 이미 받은 설정은 그대로 남습니다.')) return;
    await cloudApi()?.signOut();
    $('#cloud-msg').textContent = '로그아웃했습니다.';
    $('#cloud-msg').className = 'small';
    renderCloud();
  });
  $('#btn-export').addEventListener('click', exportSettings);
  $('#btn-import').addEventListener('click', () => $('#import-file').click());
  $('#import-file').addEventListener('change', (e) => {
    if (e.target.files[0]) importSettings(e.target.files[0]);
    e.target.value = '';
  });
  $('#btn-clear').addEventListener('click', async () => {
    if (!confirm('이 PC의 모든 설정(작성자, 사람·업체 목록과 업체 서류, 자주 쓰는 목록, 파일 이름, 인증키, 저장 폴더, 연동)을 지우고 로그아웃할까요?\n(클라우드·연동 폴더에 있는 내용은 지우지 않습니다)\n먼저 [설정 내보내기]로 백업해 두는 것을 권합니다.')) return;
    localStorage.removeItem(KEY);
    await idbDel('rootDir').catch(() => {});
    await idbDel('syncDir').catch(() => {});
    await cloudApi()?.signOut().catch(() => {});
    await idbClear('vendorFiles').catch(() => {});
    renderAll();
    toast('모든 설정을 지웠습니다.', 'ok');
  });
}

renderAll();
bind();
syncUi = initSync({ onChange: () => renderAll() });
// 섹션 바로가기: 누르면 부드럽게 이동, 보고 있는 섹션 강조
{
  const tabs = [...document.querySelectorAll('#sec-tabs a')];
  const secs = tabs.map((a) => document.querySelector(a.getAttribute('href')));
  const mark = () => {
    let cur = 0;
    secs.forEach((sec, i) => sec && sec.getBoundingClientRect().top < 140 && (cur = i));
    if (window.innerHeight + window.scrollY >= document.body.scrollHeight - 4) cur = secs.length - 1;
    tabs.forEach((a, i) => a.classList.toggle('on', i === cur));
  };
  $('#sec-tabs').addEventListener('click', (e) => {
    const a = e.target.closest('a');
    if (!a) return;
    e.preventDefault();
    document.querySelector(a.getAttribute('href'))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  window.addEventListener('scroll', mark, { passive: true });
  mark();
}
cloudApi()?.onUser(() => {
  $('#cloud-msg').textContent = '';
  renderCloud();
  renderNts();
});
window.__settingsReady = true;
