// 다른 PC와 연동 — 로그인(Firebase)한 계정에 설정과 업체 서류를 두고 맞춘다
// 인증키·계좌가 들어가므로 console 에 내용을 출력하지 않는다.
import { loadSettings, writeRaw, SETTINGS_EVENT } from './settings.js';
import { mergeSettings, SYNC_FIELDS, settingsEqual } from './sync-merge.js';
import { idbGet, idbSet, idbDel, idbKeys, debounce } from './util.js';

const PREFS_KEY = 'sogaek:sync:v1'; // 이 PC만의 연동 상태 { last_cloud }
export const SYNCED_EVENT = 'sogaek:synced';
let running = Promise.resolve();

export function syncPrefs() {
  try {
    return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
  } catch {
    return {};
  }
}
function setSyncPrefs(patch) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ ...syncPrefs(), ...patch }));
  } catch {
    /* 무시 */
  }
}

/** 예전에 저장한 업체 서류(목록 기록이 없는 것)를 목록에 올림 */
async function migrateFileMeta() {
  let keys;
  try {
    keys = await idbKeys('vendorFiles');
  } catch {
    return;
  }
  const s = loadSettings();
  const meta = { ...(s.vendorFileMeta || {}) };
  const ts = { ...(s._ts || {}) };
  let changed = false;
  for (const k of keys) {
    if (meta[k] || ts[`vendorFileMeta.${k}`]) continue;
    const e = await idbGet(k, 'vendorFiles').catch(() => null);
    if (!e) continue;
    meta[k] = { name: e.name, savedAt: e.savedAt || '' };
    if (e.savedAt) ts[`vendorFileMeta.${k}`] = e.savedAt;
    changed = true;
  }
  if (changed) writeRaw({ ...s, vendorFileMeta: meta, _ts: ts });
}

/** 업체 서류 파일 맞추기 (be: 연동 저장소) */
async function syncFiles(be, merged, remoteMeta) {
  const meta = merged.vendorFileMeta || {};
  let localKeys = [];
  try {
    localKeys = await idbKeys('vendorFiles');
  } catch {
    /* 없음 */
  }
  const tomb = Object.keys(merged._ts || {})
    .filter((k) => k.startsWith('vendorFileMeta.'))
    .map((k) => k.slice('vendorFileMeta.'.length))
    .filter((k) => !meta[k]);
  const r = { in: 0, out: 0, missing: 0 };
  for (const key of new Set([...Object.keys(meta), ...localKeys, ...tomb])) {
    const m = meta[key];
    if (!m) {
      if (tomb.includes(key)) {
        if (localKeys.includes(key)) await idbDel(key, 'vendorFiles').catch(() => {});
        if (remoteMeta[key]) await be.removeFile(key);
      }
      continue;
    }
    const loc = await idbGet(key, 'vendorFiles').catch(() => null);
    if (loc && loc.savedAt === m.savedAt) {
      if (!(await be.hasFile(key, m, remoteMeta))) {
        await be.writeFile(key, m, loc.bytes);
        r.out++;
      }
    } else {
      const bytes = await be.readFile(key, m);
      if (bytes) {
        await idbSet(key, { name: m.name, bytes, savedAt: m.savedAt }, 'vendorFiles');
        r.in++;
      } else r.missing++;
    }
  }
  return r;
}

/** 로그인 연동(Firebase) 저장소 */
export const cloudApi = () => globalThis.__SOGAEK_CLOUD || null;
function cloudBackend() {
  const C = cloudApi();
  let uid;
  return {
    kind: 'cloud',
    async open() {
      if (!C) return { status: 'none' };
      await C.ready;
      const u = C.user();
      if (!u) return { status: 'login' };
      uid = u.uid;
      return { status: 'ok', label: u.email };
    },
    readDoc: () => C.readDoc(uid),
    writeDoc: (doc) => C.writeDoc(uid, doc),
    hasFile: async (key, m, rm) => rm[key]?.savedAt === m.savedAt,
    async readFile(key, m) {
      const f = await C.getFile(uid, key);
      return f && f.savedAt === m.savedAt ? f.bytes : null;
    },
    writeFile: (key, m, bytes) => C.putFile(uid, key, { name: m.name, savedAt: m.savedAt, bytes }),
    removeFile: (key) => C.deleteFile(uid, key),
  };
}

async function syncWith(be) {
  const o = await be.open();
  if (o.status !== 'ok') return { ...o, kind: be.kind };
  const remoteDoc = await be.readDoc();
  if (remoteDoc && remoteDoc.종류 !== '소액경비 연동') throw new Error('연동 저장소의 설정이 소액경비 연동 형식이 아닙니다.');
  const remote = remoteDoc?.설정 || {};
  await migrateFileMeta();
  const fields = SYNC_FIELDS;
  const before = loadSettings();
  const merged = mergeSettings(before, remote, fields);
  // 1) 서류 파일 먼저 (다른 PC가 목록을 보고 파일을 찾을 수 있게)
  const files = await syncFiles(be, merged.local, remote.vendorFileMeta || {});
  // 2) 연동 설정
  if (!remoteDoc || !settingsEqual(remote, merged.remote)) {
    await be.writeDoc({ 종류: '소액경비 연동', 버전: 1, 안내: '소액경비 프로그램이 자동으로 고치는 내용입니다. 직접 고치지 마세요.', 수정: new Date().toISOString(), 설정: merged.remote });
  }
  // 3) 이 PC 설정 (맞추는 동안 고친 값이 있으면 더 늦은 쪽 유지)
  const now = loadSettings();
  const finalLocal = mergeSettings(now, merged.remote, fields).local;
  const changed = !settingsEqual(before, finalLocal) || files.in > 0;
  if (!settingsEqual(now, finalLocal)) writeRaw(finalLocal);
  setSyncPrefs({ [`last_${be.kind}`]: new Date().toISOString() });
  return { status: 'ok', kind: be.kind, label: o.label, changed, files };
}

/**
 * 지금 맞추기 (로그인돼 있을 때만)
 * @returns {Promise<Array<{kind, status:'ok'|'none'|'login'|'error', changed?, files?, label?, error?}>>}
 */
export function syncAll() {
  const p = running.then(async () => {
    const be = cloudBackend();
    const r = await syncWith(be).catch((e) => ({ status: 'error', kind: be.kind, error: friendly(e) }));
    if (r.status === 'ok' && r.changed) window.dispatchEvent(new CustomEvent(SYNCED_EVENT));
    return [r];
  });
  running = p.catch(() => {});
  return p;
}

function friendly(e) {
  const code = e?.code || '';
  if (code === 'permission-denied') return '클라우드 보안 규칙이 없거나 맞지 않습니다(Firestore 규칙을 확인해 주세요).';
  if (code === 'timeout' || code === 'unavailable' || code === 'failed-precondition' || /offline/i.test(e?.message || '')) return '클라우드에 연결할 수 없습니다(인터넷 또는 회사망 차단).';
  if (code === 'resource-exhausted') return '클라우드 무료 사용량을 넘었습니다. 내일 다시 됩니다.';
  return e?.message || String(e);
}

export function describeResult(r) {
  if (r.status === 'login') return '로그인하면 연동됩니다.';
  if (r.status === 'ok') {
    const parts = [];
    if (r.files?.in) parts.push(`업체 서류 ${r.files.in}개 받음`);
    if (r.files?.out) parts.push(`업체 서류 ${r.files.out}개 올림`);
    return `연동했습니다${r.changed ? ' — 다른 PC에서 바뀐 내용을 받았습니다' : ''}${parts.length ? ` (${parts.join(', ')})` : ''}.`;
  }
  if (r.status === 'none') return '이 화면에서는 로그인 연동을 쓸 수 없습니다.';
  return `연동이 되지 않았습니다: ${r.error}`;
}

const hhmm = (iso) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/**
 * 화면마다 호출: 열 때·다시 볼 때·설정을 고칠 때·로그인할 때 자동으로 맞춤.
 * 로그인 전이면 화면 위에 로그인 안내 띠(설정 화면 제외).
 * @param onChange 다른 PC에서 바뀐 내용을 받았을 때 화면 다시 그리기
 * @returns {{ run: () => Promise<Array> }}
 */
export function initSync({ onChange } = {}) {
  if (onChange) window.addEventListener(SYNCED_EVENT, () => onChange());
  // 상단바(빌드 때 모든 화면에 넣음)의 연동 상태 자리
  let state = document.getElementById('sync-state');
  if (!state) {
    state = document.createElement('span');
    state.id = 'sync-state';
    (document.querySelector('.appbar-in') || document.body).append(state);
  }
  state.className = 'sync-state';
  const bar = document.createElement('div');
  bar.className = 'sync-bar';
  bar.hidden = true;
  bar.innerHTML = '<span>로그인하면 다른 PC와 설정·업체 정보가 맞춰집니다.</span><a class="btn" href="settings.html#cloud-card">로그인</a><button type="button" class="secondary">나중에</button>';
  (document.querySelector('main') || document.body).prepend(bar);
  const onSettings = /settings\.html$/.test(location.pathname);
  if (onSettings) bar.querySelector('a').addEventListener('click', (e) => {
    e.preventDefault();
    document.getElementById('cloud-card')?.scrollIntoView({ behavior: 'smooth' });
    document.getElementById('cloud-email')?.focus();
  });
  let lastRun = 0;
  const LATER = 'sogaek:sync-later';
  const later = () => {
    try {
      return localStorage.getItem(LATER) === '1';
    } catch {
      return false;
    }
  };

  const show = ([r]) => {
    if (r.status === 'login') {
      state.innerHTML = '<a href="settings.html#cloud-card">로그인 안 됨</a>';
      state.title = '로그인하면 다른 PC와 설정·업체 정보가 맞춰집니다';
      state.className = 'sync-state off';
    } else if (r.status === 'error') {
      state.textContent = '연동 안 됨';
      state.title = describeResult(r);
      state.className = 'sync-state err';
    } else if (r.status === 'ok') {
      state.innerHTML = `<span class="sync-email"></span>연동됨 ${hhmm(new Date().toISOString())}`;
      state.querySelector('.sync-email').textContent = r.label || '';
      state.title = `로그인: ${r.label}`;
      state.className = 'sync-state ok';
    } else state.textContent = '';
    bar.hidden = !(r.status === 'login' && !later());
  };
  const run = async () => {
    lastRun = Date.now();
    const r = await syncAll();
    show(r);
    return r;
  };
  bar.querySelector('button').addEventListener('click', () => {
    try {
      localStorage.setItem(LATER, '1'); // "나중에"는 기억(상단바의 "로그인 안 됨"으로 언제든 로그인)
    } catch {
      /* 무시 */
    }
    bar.hidden = true;
  });
  const auto = debounce(() => run(), 300);
  window.addEventListener(SETTINGS_EVENT, debounce(() => run(), 1500));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastRun > 20_000) auto();
  });
  window.addEventListener('focus', () => {
    if (Date.now() - lastRun > 20_000) auto();
  });
  cloudApi()?.onUser(() => auto()); // 로그인·로그아웃하면 바로 맞춤
  run();
  return { run };
}
