// 로그인 연동(Firebase) — 별도 공용 파일 assets/cloud.js 로 빌드되어 globalThis.__SOGAEK_CLOUD 를 만든다
// 저장 위치: Firestore  users/{uid}            { json: 연동 설정(JSON 문자열) }
//                       users/{uid}/files/{키}  { name, savedAt, size, parts, data? }  (+ parts/{i} { data })
// 보안 규칙(firestore.rules): 로그인한 본인 uid 아래만 읽고 쓰기.
// 인증키·계좌가 들어가므로 console 에 내용을 출력하지 않는다.
import { initializeApp } from 'firebase/app';
import { initializeAuth, indexedDBLocalPersistence, browserLocalPersistence, signInWithEmailAndPassword, signOut, onAuthStateChanged, connectAuthEmulator } from 'firebase/auth';
import { initializeFirestore, connectFirestoreEmulator, doc, getDoc, setDoc, deleteDoc, Bytes } from 'firebase/firestore';
import { FIREBASE_CONFIG } from './firebase-config.js';

const PART = 700_000; // 문서 하나 최대 1MiB → 넉넉히 나눠 저장
const TIMEOUT = 25_000;

function withTimeout(p, ms = TIMEOUT) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'timeout' })), ms))]);
}

function create() {
  const emu = globalThis.__SOGAEK_EMULATOR; // 자동 시험(로컬 에뮬레이터)에서만 설정
  const app = initializeApp(emu ? { ...FIREBASE_CONFIG, projectId: emu.projectId } : FIREBASE_CONFIG);
  const auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });
  const db = initializeFirestore(app, { experimentalAutoDetectLongPolling: true });
  if (emu) {
    connectAuthEmulator(auth, emu.auth, { disableWarnings: true });
    connectFirestoreEmulator(db, emu.host, emu.port);
  }
  let resolveReady;
  const ready = new Promise((r) => (resolveReady = r));
  const listeners = new Set();
  const info = (u) => (u ? { uid: u.uid, email: u.email } : null);
  let cur; // 처음 확인 전 undefined
  onAuthStateChanged(auth, (u) => {
    const i = info(u);
    const changed = cur !== undefined && cur?.uid !== i?.uid;
    cur = i;
    resolveReady(i);
    if (changed) for (const f of listeners) f(i); // 로그인·로그아웃 때만 알림
  });
  const userDoc = (uid) => doc(db, 'users', uid);
  const fileDoc = (uid, key) => doc(db, 'users', uid, 'files', key);
  const partDoc = (uid, key, i) => doc(db, 'users', uid, 'files', key, 'parts', String(i));

  return {
    ready,
    user: () => info(auth.currentUser),
    onUser(f) {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    signIn: (email, password) => withTimeout(signInWithEmailAndPassword(auth, email, password)).then((c) => info(c.user)),
    signOut: () => signOut(auth),
    async readDoc(uid) {
      const s = await withTimeout(getDoc(userDoc(uid)));
      if (!s.exists()) return null;
      try {
        return JSON.parse(s.data().json);
      } catch {
        throw new Error('클라우드의 연동 설정을 읽을 수 없습니다(손상됨).');
      }
    },
    writeDoc: (uid, data) => withTimeout(setDoc(userDoc(uid), { json: JSON.stringify(data), 수정: new Date().toISOString() })),
    async getFile(uid, key) {
      const s = await withTimeout(getDoc(fileDoc(uid, key)));
      if (!s.exists()) return null;
      const d = s.data();
      let bytes;
      if (d.parts > 1) {
        const chunks = [];
        for (let i = 0; i < d.parts; i++) {
          const p = await withTimeout(getDoc(partDoc(uid, key, i)));
          if (!p.exists()) return null; // 올리는 중이었던 파일
          chunks.push(p.data().data.toUint8Array());
        }
        bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
      } else bytes = d.data ? d.data.toUint8Array() : new Uint8Array();
      return { name: d.name, savedAt: d.savedAt, bytes };
    },
    async putFile(uid, key, { name, savedAt, bytes }) {
      const old = await withTimeout(getDoc(fileDoc(uid, key)));
      const oldParts = old.exists() ? old.data().parts || 1 : 0;
      const n = Math.max(1, Math.ceil(bytes.length / PART));
      if (n > 1) for (let i = 0; i < n; i++) await withTimeout(setDoc(partDoc(uid, key, i), { data: Bytes.fromUint8Array(bytes.subarray(i * PART, (i + 1) * PART)) }));
      await withTimeout(setDoc(fileDoc(uid, key), { name, savedAt, size: bytes.length, parts: n, ...(n === 1 ? { data: Bytes.fromUint8Array(bytes) } : {}) }));
      for (let i = n > 1 ? n : 0; i < oldParts; i++) if (oldParts > 1) await withTimeout(deleteDoc(partDoc(uid, key, i)));
    },
    async deleteFile(uid, key) {
      const old = await withTimeout(getDoc(fileDoc(uid, key)));
      if (!old.exists()) return;
      const parts = old.data().parts || 1;
      await withTimeout(deleteDoc(fileDoc(uid, key)));
      if (parts > 1) for (let i = 0; i < parts; i++) await withTimeout(deleteDoc(partDoc(uid, key, i)));
    },
  };
}

try {
  globalThis.__SOGAEK_CLOUD = create();
} catch {
  globalThis.__SOGAEK_CLOUD = null; // 이 환경에서 Firebase 를 못 씀 → 로그인 연동만 꺼짐
}
