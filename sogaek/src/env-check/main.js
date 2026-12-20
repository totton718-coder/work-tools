// 환경 점검 페이지 — 실제 업무에 필요한 것만: 브라우저, 저장 공간, 폴더 저장, 로그인 연동 서버, 국세청 조회
// 주의: 문서 내용·API 키를 console 에 출력하지 않는다. 결과 복사 텍스트에도 키를 넣지 않는다.
import { ntsStatus, statusSentence } from '../shared/nts.js';
import { loadSettings, saveSettings } from '../shared/settings.js';
import { idbGet, idbSet, withTimeout } from '../shared/util.js';
import { FIREBASE_CONFIG } from '../shared/firebase-config.js';
import { syncAll } from '../shared/sync.js';

const $ = (s) => document.querySelector(s);
const AUTO = [
  ['browser', '브라우저'],
  ['storage', '설정 저장 공간'],
  ['fs-api', '폴더 저장 기능'],
  ['cloud', '로그인 연동 서버(Firebase)'],
  ['nts', '국세청 사업자 상태조회'],
];
const MANUAL = [['folder', '폴더에 바로 저장']];
const LABEL = { wait: '대기', run: '확인 중', ok: '성공', warn: '주의', fail: '실패', info: '정보' };
const TEST_BNO = '1048300469'; // 조회 시험용 사업자등록번호(설정 화면 연결 테스트와 같음)
const results = {};
window.__envResults = results; // 자동 시험용

const cardOf = (id) => document.querySelector(`[data-id="${id}"]`);
const errText = (e) => `${e?.name && e.name !== 'Error' ? `${e.name}: ` : ''}${e?.message || e}`;

function set(id, status, detail) {
  results[id] = { status, detail };
  const card = cardOf(id);
  if (card) {
    const pill = card.querySelector('.pill');
    pill.className = `pill ${status}`;
    pill.textContent = LABEL[status];
    if (detail !== undefined) card.querySelector('.detail').textContent = detail;
  }
  renderReport();
}

function renderReport() {
  const lines = [`[환경 점검 결과] ${new Date().toLocaleString('ko-KR')}`, `주소: ${location.origin}`, `UA: ${navigator.userAgent}`, ''];
  const counts = { ok: 0, warn: 0, fail: 0 };
  for (const [id, title] of [...AUTO, ...MANUAL]) {
    const r = results[id];
    if (r && counts[r.status] !== undefined) counts[r.status]++;
    const first = (r?.detail || '').split('\n')[0];
    lines.push(`- ${title}: ${r ? LABEL[r.status] : '대기'}${first ? ` — ${first}` : ''}`);
  }
  $('#report').value = lines.join('\n');
  $('#summary').innerHTML = `<span class="pill ok">성공 ${counts.ok}</span><span class="pill warn">주의 ${counts.warn}</span><span class="pill fail">실패 ${counts.fail}</span>`;
}

// ───────────────────────── 자동 점검 ─────────────────────────

function checkBrowser() {
  const ua = navigator.userAgent;
  const edg = ua.match(/Edg\/(\d+)/);
  const chr = ua.match(/Chrome\/(\d+)/);
  if (!chr) return set('browser', 'fail', '크롬(Chrome) 또는 엣지(Edge)가 아닙니다. 크롬이나 엣지로 열어 주세요.');
  const name = edg ? 'Microsoft Edge' : 'Chrome';
  const ver = Number((edg || chr)[1]);
  if (ver < 120) set('browser', 'warn', `${name} ${ver} — 버전이 오래되었습니다. 브라우저를 업데이트해 주세요(120 이상).`);
  else set('browser', 'ok', `${name} ${ver}`);
}

async function checkStorage() {
  try {
    localStorage.setItem('sogaek:probe', '1');
    const ok1 = localStorage.getItem('sogaek:probe') === '1';
    localStorage.removeItem('sogaek:probe');
    const t = Date.now();
    await idbSet('probe', t);
    const ok2 = (await idbGet('probe')) === t;
    if (ok1 && ok2) set('storage', 'ok', '설정·업체 서류를 이 브라우저에 저장할 수 있습니다.');
    else set('storage', 'fail', '설정을 저장할 수 없습니다. 시크릿(InPrivate) 창이면 일반 창으로 열어 주세요.');
  } catch (e) {
    set('storage', 'fail', `설정을 저장할 수 없습니다 — ${errText(e)} (시크릿/InPrivate 창이면 일반 창으로 열어 주세요)`);
  }
}

function checkFsApi() {
  if (typeof window.showDirectoryPicker !== 'function') {
    set('fs-api', 'warn', '이 브라우저는 폴더에 바로 저장할 수 없습니다 → 저장할 때 ZIP 으로 내려받습니다.');
    $('#btn-folder').disabled = true;
  } else set('fs-api', 'ok', '지원함 — 아래 [폴더 골라서 저장 시험]으로 실제 저장을 확인할 수 있습니다.');
}

/** 구글 서버가 JSON 으로 답하면 열림, 구글 차단 화면(HTML)·연결 실패면 막힘 */
async function reach(url, init) {
  try {
    const r = await withTimeout(fetch(url, { cache: 'no-store', ...init }), 15000, '연결');
    return (r.headers.get('content-type') || '').includes('json') ? 'ok' : `차단 화면(HTTP ${r.status})`;
  } catch (e) {
    return /시간 초과/.test(e.message) ? '응답 없음' : '연결 실패';
  }
}

async function checkCloud() {
  set('cloud', 'run', '확인 중…');
  const [auth, db] = await Promise.all([
    reach(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${FIREBASE_CONFIG.apiKey}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'check@example.invalid', password: 'x' }) }),
    reach(`https://firestore.googleapis.com/v1/projects/${FIREBASE_CONFIG.projectId}/databases/(default)/documents/users/_check`),
  ]);
  if (auth !== 'ok' || db !== 'ok') return set('cloud', 'fail', `회사망에서 막혔을 수 있습니다 — 로그인 서버: ${auth === 'ok' ? '열림' : auth}, 데이터 서버: ${db === 'ok' ? '열림' : db}.`);
  const C = globalThis.__SOGAEK_CLOUD;
  const u = C ? (await C.ready, C.user()) : null;
  if (!u) return set('cloud', 'ok', '연결됨 · 아직 로그인 안 함(설정 → 계정)');
  // 로그인돼 있으면 먼저 클라우드와 맞춘 뒤 국세청 점검(새 PC에서 인증키를 받아오도록)
  const [r] = await syncAll();
  if (r?.status === 'error') return set('cloud', 'fail', `로그인: ${u.email} · 맞추기 실패 — ${r.error}`);
  set('cloud', 'ok', `연결됨 · 로그인: ${u.email} · 맞춤 완료`);
  return u;
}

async function checkNts(loggedIn) {
  const s = loadSettings();
  const key = (s.ntsServiceKey || '').trim();
  if (!key)
    return set(
      'nts',
      'warn',
      loggedIn
        ? '로그인했지만 클라우드에도 인증키가 없습니다(아직 어느 PC에서도 올리지 않음) → 설정 화면에서 인증키를 한 번 저장하면 다른 PC로도 퍼집니다.'
        : '저장된 인증키가 없습니다 → 설정 화면에서 로그인(연동)하거나 인증키를 저장해 주세요.',
    );
  set('nts', 'run', '조회 중…');
  const simple = s.ntsRequestMode === 'simple';
  try {
    const data = await withTimeout(ntsStatus(key, [TEST_BNO], { simple }), 20000, '국세청 API');
    set('nts', 'ok', `조회 성공 — 저장된 인증키로 시험 조회: ${statusSentence(data[0]) || data[0]?.b_stt || '(상태 문구 없음)'}`);
  } catch (e) {
    if (e.kind === 'cors' && !simple) {
      try {
        await withTimeout(ntsStatus(key, [TEST_BNO], { simple: true }), 20000, '국세청 API');
        saveSettings({ ntsRequestMode: 'simple' });
        return set('nts', 'ok', '조회 성공(대체 요청 방식으로 바꿔 저장함)');
      } catch {
        /* 아래에서 처음 오류로 안내 */
      }
    }
    set('nts', 'fail', `${e.message}${e.kind ? ` [${e.kind}]` : ''}`);
  }
}

// ───────────────────────── 폴더 저장 시험 ─────────────────────────

async function writeFile(dir, name, blob) {
  const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
  await w.write(blob);
  await w.close();
}

async function folderTest() {
  set('folder', 'run', '폴더 선택/허용 창을 기다리는 중…');
  try {
    const root = await window.showDirectoryPicker({ id: 'sogaek-root', mode: 'readwrite' });
    const sub = await (await root.getDirectoryHandle('_환경점검_테스트', { create: true })).getDirectoryHandle('추산', { create: true });
    const name = '1.테스트 문서.txt';
    await writeFile(sub, name, new Blob([`한글 저장 테스트\r\n${new Date().toLocaleString('ko-KR')}\r\n`], { type: 'text/plain' }));
    const back = await (await sub.getFileHandle(name)).getFile();
    if (!(await back.text()).startsWith('한글 저장 테스트')) throw new Error('저장 후 다시 읽은 내용이 다릅니다.');
    set('folder', 'ok', `저장 성공 — “${root.name}\\_환경점검_테스트\\추산” 에 테스트 파일을 만들었습니다(지워도 됨).`);
  } catch (e) {
    if (e.name === 'AbortError') set('folder', 'warn', '폴더 선택을 취소했습니다. 다시 눌러 주세요.');
    else if (e.name === 'SecurityError' || e.name === 'NotAllowedError') set('folder', 'fail', `브라우저가 폴더 접근을 막았습니다 (${errText(e)}). 바탕화면 대신 그 안에 새 폴더를 만들어 골라 보세요. 계속 막히면 ZIP 으로 저장됩니다.`);
    else set('folder', 'fail', errText(e));
  }
}

async function copyReport() {
  try {
    await navigator.clipboard.writeText($('#report').value);
  } catch {
    $('#report').select();
    document.execCommand('copy');
  }
  $('#copy-msg').textContent = '복사했습니다. 개발 채팅에 붙여넣어 주세요.';
}

async function main() {
  $('#auto').innerHTML = AUTO.map(([id, title]) => `<div class="card row" data-id="${id}"><h3>${title}</h3><span class="pill wait">대기</span><div class="detail"></div></div>`).join('');
  $('#btn-folder').addEventListener('click', folderTest);
  $('#btn-copy').addEventListener('click', copyReport);
  renderReport();
  checkBrowser();
  checkFsApi();
  await checkStorage();
  const user = await checkCloud();
  await checkNts(!!user);
  window.__envAutoDone = true;
}

main();
