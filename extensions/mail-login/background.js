// 비밀번호는 AES-GCM으로 암호화해 chrome.storage.local에 둔다.
// 암호화 키는 확장 프로그램 안 IndexedDB에 '꺼낼 수 없는 키'로 보관 → 저장 파일을 열어 봐도 비밀번호가 그대로 보이지 않음.
const DB = 'mailLogin', STORE = 'k', MAIL = /^https?:\/\/mail\.sisul\.or\.kr\//;

function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function getKey() {
  const db = await idb();
  let key = await new Promise(r => { const q = db.transaction(STORE).objectStore(STORE).get('key'); q.onsuccess = () => r(q.result); q.onerror = () => r(null); });
  if (!key) {
    key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await new Promise((r, j) => { const t = db.transaction(STORE, 'readwrite'); t.objectStore(STORE).put(key, 'key'); t.oncomplete = r; t.onerror = () => j(t.error); });
  }
  return key;
}
async function enc(text) {
  const key = await getKey(), iv = crypto.getRandomValues(new Uint8Array(12));
  const c = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text));
  return { iv: [...iv], c: [...new Uint8Array(c)] };
}
async function dec(o) {
  const key = await getKey();
  const p = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(o.iv) }, key, new Uint8Array(o.c));
  return new TextDecoder().decode(p);
}

chrome.runtime.onMessage.addListener((m, sender, send) => {
  (async () => {
    const fromPopup = sender.id === chrome.runtime.id && (sender.url || '').startsWith(`chrome-extension://${chrome.runtime.id}/`);
    const fromMail = sender.tab && MAIL.test(sender.url || '');
    if (m.t === 'get' && fromMail) {
      const d = await chrome.storage.local.get(['id', 'pw', 'on']);
      if (!d.id || !d.pw || d.on === false) return send(null);
      try { send({ id: d.id, pw: await dec(d.pw) }); } catch { send(null); }
    } else if (m.t === 'status' && fromPopup) {
      const d = await chrome.storage.local.get(['id', 'on']);
      send({ id: d.id || '', on: d.on !== false, has: !!d.id });
    } else if (m.t === 'save' && fromPopup) {
      await chrome.storage.local.set({ id: m.id, pw: await enc(m.pw), on: true });
      send({ ok: true });
    } else if (m.t === 'toggle' && fromPopup) {
      await chrome.storage.local.set({ on: !!m.on });
      send({ ok: true });
    } else if (m.t === 'clear' && fromPopup) {
      await chrome.storage.local.clear();
      send({ ok: true });
    } else send(null);
  })();
  return true;
});
