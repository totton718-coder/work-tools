// 최근 건 기록 — 처음 화면 "진행 중인 건" 목록용. 최대 5건만 남겨 로그인 연동 용량을 작게 유지
// settings.recentCases = { [폴더 이름]: { 건명, 업체, 총계, 추산일, 지급일, 상태, 수정 } }
// 상태: '추산 완료' | '계좌 미입력' | '지급결의 완료'
import { loadSettings, saveSettings, writeRaw } from './settings.js';

export const MAX_RECENT = 5;
const TOMB_DAYS = 60; // 지운 기록의 흔적(_ts)은 60일 뒤 정리

const byNewest = (a, b) => String(b[1].수정 || '').localeCompare(String(a[1].수정 || ''));

export function listRecent() {
  return Object.entries(loadSettings().recentCases || {})
    .sort(byNewest)
    .slice(0, MAX_RECENT)
    .map(([폴더, v]) => ({ 폴더, ...v }));
}

/** 저장할 때 호출: 같은 폴더면 합치고, 최근 5건만 남김 */
export function recordCase(folder, patch) {
  if (!folder) return;
  const m = { ...(loadSettings().recentCases || {}) };
  m[folder] = { ...(m[folder] || {}), ...patch, 수정: new Date().toISOString() };
  saveSettings({ recentCases: Object.fromEntries(Object.entries(m).sort(byNewest).slice(0, MAX_RECENT)) });
  // 오래된 삭제 흔적 정리(연동 데이터가 계속 늘지 않게)
  const s = loadSettings();
  const ts = { ...(s._ts || {}) };
  const cut = new Date(Date.now() - TOMB_DAYS * 864e5).toISOString();
  let changed = false;
  for (const k of Object.keys(ts)) {
    if (k.startsWith('recentCases.') && !(s.recentCases || {})[k.slice(12)] && ts[k] < cut) {
      delete ts[k];
      changed = true;
    }
  }
  if (changed) writeRaw({ ...s, _ts: ts });
}
