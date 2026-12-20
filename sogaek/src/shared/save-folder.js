// 내 PC 폴더에 저장 (File System Access API) / 안 되면 ZIP
// 상위 폴더 핸들은 IndexedDB('handles' 스토어, 키 'rootDir')에 기억 — 환경점검 페이지와 같은 키
import JSZip from 'jszip';
import { idbGet, idbSet } from './util.js';

export const canPickFolder = () => typeof window.showDirectoryPicker === 'function';

/** 윈도우 파일·폴더 이름에 쓸 수 없는 글자 정리 */
export function safeName(s, max = 80) {
  return String(s || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, max) || '이름없음';
}

export async function savedRoot() {
  try {
    return (await idbGet('rootDir')) || null;
  } catch {
    return null;
  }
}

export async function pickRoot() {
  const h = await window.showDirectoryPicker({ id: 'sogaek-root', mode: 'readwrite' });
  try {
    await idbSet('rootDir', h);
  } catch {
    /* 기억 못 해도 이번 저장은 진행 (다음에 다시 고르면 됨) */
  }
  return h;
}

/** 저장 직전 권한 확인 (버튼 클릭 안에서 불러야 함) */
export async function ensureWritable(handle) {
  const opt = { mode: 'readwrite' };
  if (handle.queryPermission && (await handle.queryPermission(opt)) === 'granted') return true;
  if (handle.requestPermission && (await handle.requestPermission(opt)) === 'granted') return true;
  return !handle.queryPermission; // 권한 API 가 없는 핸들(예: 시험용)은 그대로 진행
}

async function dirPath(root, parts, create) {
  let d = root;
  for (const p of parts) d = await d.getDirectoryHandle(p, { create });
  return d;
}

/** 이미 있는 파일 이름 목록 */
export async function existingFiles(root, parts, names) {
  try {
    const d = await dirPath(root, parts, false);
    const out = [];
    for (const n of names) {
      try {
        await d.getFileHandle(n);
        out.push(n);
      } catch {
        /* 없음 */
      }
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * @param root 상위 폴더 핸들
 * @param parts 하위 폴더 경로 ['2026.07.27_건명', '추산']
 * @param files [{ name, bytes: Uint8Array|Blob|string }]
 */
export async function writeFiles(root, parts, files) {
  const d = await dirPath(root, parts, true);
  for (const f of files) {
    const fh = await d.getFileHandle(f.name, { create: true });
    const w = await fh.createWritable();
    await w.write(f.bytes instanceof Blob ? f.bytes : new Blob([f.bytes]));
    await w.close();
  }
  return d;
}

export async function zipFiles(parts, files) {
  const zip = new JSZip();
  let dir = zip;
  for (const p of parts) dir = dir.folder(p);
  for (const f of files) dir.file(f.name, f.bytes instanceof Blob ? await f.bytes.arrayBuffer() : f.bytes);
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}
