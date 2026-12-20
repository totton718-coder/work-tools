// 설정 저장소 (브라우저 localStorage) + 항목별 수정 시각(_ts) 기록
// _ts: { 항목이름: ISO시각, 'people.홍길동': …, 'vendors.1234567890': … } — 다른 PC와 연동할 때 최신 값을 고르는 데 씀
// 주의: 설정에는 API 키가 들어있으므로 console.log 하지 말 것.
const KEY = 'sogaek:settings:v1';
/** 안의 항목(사람·업체·업체서류)마다 따로 최신을 고르는 설정 */
export const MAP_FIELDS = ['people', 'vendors', 'vendorFileMeta', 'recentCases'];
export const SETTINGS_EVENT = 'sogaek:settings-changed';

export function loadSettings() {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** 바뀐 항목의 수정 시각을 기록해서 저장 */
export function saveSettings(patch) {
  const prev = loadSettings();
  const next = { ...prev, ...patch };
  const ts = { ...(prev._ts || {}) };
  const now = new Date().toISOString();
  let changed = false;
  for (const k of Object.keys(patch)) {
    if (k === '_ts') continue;
    if (MAP_FIELDS.includes(k)) {
      const a = prev[k] || {};
      const b = next[k] || {};
      for (const sub of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (!same(a[sub], b[sub])) {
          ts[`${k}.${sub}`] = now;
          changed = true;
        }
      }
    } else if (!same(prev[k], next[k])) {
      ts[k] = now;
      changed = true;
    }
  }
  next._ts = ts;
  writeRaw(next);
  if (changed) notify();
  return next;
}

/** 연동·가져오기용: 시각을 새로 찍지 않고 그대로 저장 */
export function writeRaw(obj) {
  try {
    localStorage.setItem(KEY, JSON.stringify(obj));
  } catch {
    /* 저장 실패(사생활 보호 모드 등) — 화면에서만 유지 */
  }
}

function notify() {
  try {
    window.dispatchEvent(new CustomEvent(SETTINGS_EVENT));
  } catch {
    /* 화면 밖(시험) */
  }
}

/** 키를 화면/보고서에 보여줄 때: 앞 4자리 + **** */
export function maskKey(k) {
  if (!k) return '(없음)';
  return k.length <= 6 ? '****' : `${k.slice(0, 4)}…(${k.length}자)`;
}
