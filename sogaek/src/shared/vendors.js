// 업체 관리 — 한 번 등록하면 다음 건부터 업체 정보·계좌·서류 파일이 자동으로 나온다
// 업체 정보: 설정(localStorage) settings.vendors[등록번호 숫자 10자리]
//   { 상호, 사업자등록번호, 대표자, 주소, 업태, 종목, 은행, 계좌번호, 예금주, 메모, 등록일, 수정일 }
// 서류 파일: IndexedDB 'vendorFiles' 스토어, 키 "{등록번호}:bizreg" / "{등록번호}:bank" → { name, bytes(Uint8Array), savedAt }
import { loadSettings, saveSettings } from './settings.js';
import { idbGet, idbSet, idbDel, todayStr } from './util.js';

export const FIELDS = ['상호', '사업자등록번호', '대표자', '주소', '업태', '종목', '은행', '계좌번호', '예금주', '메모'];
export const FILE_KINDS = { bizreg: '사업자등록증', bank: '통장사본' };

export const vendorKey = (bno) => String(bno || '').replace(/\D/g, '');
export const fmtBno = (k) => (/^\d{10}$/.test(k) ? `${k.slice(0, 3)}-${k.slice(3, 5)}-${k.slice(5)}` : k);

export function listVendors() {
  const v = loadSettings().vendors || {};
  return Object.entries(v)
    .map(([k, x]) => ({ key: k, ...x, 사업자등록번호: x.사업자등록번호 || fmtBno(k) }))
    .sort((a, b) => String(a.상호 || '').localeCompare(String(b.상호 || ''), 'ko'));
}

export function getVendor(bno) {
  const k = vendorKey(bno);
  const v = (loadSettings().vendors || {})[k];
  return v ? { key: k, ...v, 사업자등록번호: v.사업자등록번호 || fmtBno(k) } : null;
}

/** 합쳐서 저장 (빈 값은 기존 값을 지우지 않음, 단 clear 에 적은 항목은 지움) */
export function saveVendor(bno, patch, { clear = [] } = {}) {
  const k = vendorKey(bno);
  if (k.length !== 10) throw new Error('사업자등록번호(10자리)가 있어야 업체를 저장할 수 있습니다.');
  const vendors = { ...(loadSettings().vendors || {}) };
  const cur = vendors[k] || { 등록일: todayStr('-') };
  const next = { ...cur };
  for (const [f, val] of Object.entries(patch)) {
    if (!FIELDS.includes(f)) continue;
    const t = String(val ?? '').trim();
    if (t || clear.includes(f)) next[f] = t;
  }
  next.사업자등록번호 = fmtBno(k);
  next.수정일 = todayStr('-');
  vendors[k] = next;
  saveSettings({ vendors });
  return { key: k, ...next };
}

export async function deleteVendor(bno) {
  const k = vendorKey(bno);
  const s = loadSettings();
  const vendors = { ...(s.vendors || {}) };
  const vendorFileMeta = { ...(s.vendorFileMeta || {}) };
  delete vendors[k];
  for (const kind of Object.keys(FILE_KINDS)) delete vendorFileMeta[`${k}:${kind}`];
  saveSettings({ vendors, vendorFileMeta });
  for (const kind of Object.keys(FILE_KINDS)) await idbDel(`${k}:${kind}`, 'vendorFiles').catch(() => {});
}

export async function getVendorFile(bno, kind) {
  try {
    return (await idbGet(`${vendorKey(bno)}:${kind}`, 'vendorFiles')) || null;
  } catch {
    return null;
  }
}

// 서류 파일 목록(이름·저장 시각)은 설정 vendorFileMeta 에도 적어 둠 → 다른 PC와 연동할 때 어느 쪽이 최신인지 판단
function setFileMeta(key, meta) {
  const vendorFileMeta = { ...(loadSettings().vendorFileMeta || {}) };
  if (meta) vendorFileMeta[key] = meta;
  else delete vendorFileMeta[key];
  saveSettings({ vendorFileMeta });
}

export async function saveVendorFile(bno, kind, { name, bytes }) {
  const key = `${vendorKey(bno)}:${kind}`;
  const savedAt = new Date().toISOString();
  await idbSet(key, { name, bytes: bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), savedAt }, 'vendorFiles');
  setFileMeta(key, { name, savedAt });
}

export async function deleteVendorFile(bno, kind) {
  const key = `${vendorKey(bno)}:${kind}`;
  await idbDel(key, 'vendorFiles');
  setFileMeta(key, null);
}

/** 업체별 서류 유무 { bizreg: {name,…}|null, bank: … } */
export async function vendorFiles(bno) {
  const out = {};
  for (const kind of Object.keys(FILE_KINDS)) out[kind] = await getVendorFile(bno, kind);
  return out;
}
