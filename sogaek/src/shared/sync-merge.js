// 두 PC의 설정 합치기 (순수 함수 — 시험 가능)
// 항목마다 수정 시각(_ts)이 더 늦은 쪽 값을 고른다. 사람·업체·업체서류는 안의 항목마다 따로 고른다.
// 시각이 없거나 같으면: 연동 폴더 쪽에 값이 있으면 그 값, 없으면 이 PC 값.
import { MAP_FIELDS } from './settings.js';

/** 다른 PC와 맞추는 설정 (Gemini 등 PC마다 다른 것은 제외) */
export const SYNC_FIELDS = ['dept', 'surveyorName', 'surveyorRank', 'checkerName', 'checkerRank', 'people', 'vendors', 'vendorFileMeta', 'refBases', 'budgetItems', 'fileNames', 'ntsServiceKey', 'recentCases'];

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fieldOf = (tsKey) => tsKey.split('.')[0];

/**
 * @returns {{ local: object, remote: object }} 합친 결과(이 PC에 저장할 전체 설정 / 연동 폴더에 쓸 설정)
 */
export function mergeSettings(local = {}, remote = {}, fields = SYNC_FIELDS) {
  const lts = local._ts || {};
  const rts = remote._ts || {};
  const out = { ...local };
  const ts = { ...lts };
  const pick = (key, lv, rv) => {
    const a = lts[key] || '';
    const b = rts[key] || '';
    const useRemote = b > a || (b === a && rv !== undefined);
    if (useRemote && b) ts[key] = b;
    return useRemote ? rv : lv;
  };
  for (const f of fields) {
    if (MAP_FIELDS.includes(f)) {
      const lm = local[f] || {};
      const rm = remote[f] || {};
      const subs = new Set([...Object.keys(lm), ...Object.keys(rm)]);
      for (const k of [...Object.keys(lts), ...Object.keys(rts)]) if (k.startsWith(`${f}.`)) subs.add(k.slice(f.length + 1));
      const m = {};
      for (const sub of subs) {
        const v = pick(`${f}.${sub}`, lm[sub], rm[sub]);
        if (v !== undefined) m[sub] = v;
      }
      if (Object.keys(m).length || local[f] || remote[f]) out[f] = m;
    } else {
      const v = pick(f, local[f], remote[f]);
      if (v === undefined) delete out[f];
      else out[f] = v;
    }
  }
  out._ts = ts;
  const rOut = {};
  for (const f of fields) if (out[f] !== undefined) rOut[f] = out[f];
  rOut._ts = Object.fromEntries(Object.entries(ts).filter(([k]) => fields.includes(fieldOf(k))));
  return { local: out, remote: rOut };
}

export const settingsEqual = same;
