// 공용 도우미

/** Blob 을 파일로 내려받기 (모든 브라우저/ file:// 에서 동작) */
export function downloadBlob(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}

// ── IndexedDB (브라우저 안 저장소) ──
// handles: 폴더 핸들, photos: 사진대지 사진 원본(Blob), kv: 작업 중인 내용, vendorFiles: 업체 서류(사업자등록증·통장사본)
const DB_NAME = 'sogaek';
const DB_VERSION = 3;
const STORES = ['handles', 'photos', 'kv', 'vendorFiles'];
let dbPromise = null;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function tx(store, mode, fn) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(store, mode);
        const result = fn(t.objectStore(store));
        t.oncomplete = () => resolve(result?.result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error || new Error('저장소 작업이 취소되었습니다(용량 부족일 수 있음).'));
      }),
  );
}

export const idbGet = (key, store = 'handles') => tx(store, 'readonly', (s) => s.get(key));
export const idbSet = (key, value, store = 'handles') => tx(store, 'readwrite', (s) => s.put(value, key));
export const idbDel = (key, store = 'handles') => tx(store, 'readwrite', (s) => s.delete(key));
export const idbAll = (store) => tx(store, 'readonly', (s) => s.getAll());
export const idbKeys = (store) => tx(store, 'readonly', (s) => s.getAllKeys());
export const idbClear = (store) => tx(store, 'readwrite', (s) => s.clear());

export function todayStr(sep = '.') {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${sep}${p(d.getMonth() + 1)}${sep}${p(d.getDate())}`;
}

export function withTimeout(promise, ms, label = '작업') {
  return Promise.race([
    promise,
    new Promise((_, rej) => setTimeout(() => rej(new Error(`${label} 시간 초과(${ms / 1000}초)`)), ms)),
  ]);
}

export function debounce(fn, ms) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

export function uid() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}
