// pdf.js 를 file:// 에서도 쓰기 위한 초기화 (1단계 검증 결과 반영)
// - file:// 에서는 Blob URL "모듈" 워커는 차단, "일반(classic)" 워커는 허용됨
//   → 빌드 시 워커 코드를 classic 형태로 변환(build.mjs 의 classic-worker 플러그인)해 Blob 워커로 실행
// - 그래도 실패하면 같은 코드를 메인 스레드에 <script> 로 올려 pdf.js 의 대체(fake worker) 방식으로 사용
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
// 워커 코드는 공용 파일 assets/pdf-worker.js 가 globalThis.__SOGAEK_PDF_WORKER 에 넣어 둔다(빌드 시 classic 형태로 변환됨)
const workerCode = () => {
  const c = globalThis.__SOGAEK_PDF_WORKER;
  if (!c) throw new Error('PDF 엔진 파일(assets/pdf-worker.js)을 불러오지 못했습니다. 앱 폴더를 통째로 복사했는지 확인해 주세요.');
  return c;
};

let initPromise = null;

function tryWorker(url, timeoutMs) {
  return new Promise((resolve) => {
    let worker;
    try {
      worker = new Worker(url);
    } catch {
      resolve(null);
      return;
    }
    const done = (w) => {
      clearTimeout(timer);
      worker.removeEventListener('message', onMsg);
      if (!w) worker.terminate();
      resolve(w);
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    // pdf.js 워커는 시작되면 스스로 action:"ready" 메시지를 보낸다
    function onMsg(e) {
      if (e.data && e.data.action === 'ready') done(worker);
    }
    worker.addEventListener('message', onMsg);
    worker.addEventListener('error', () => done(null));
  });
}

function loadScript(url) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = url;
    s.onload = resolve;
    s.onerror = () => reject(new Error('PDF 엔진 스크립트를 불러오지 못했습니다.'));
    document.head.appendChild(s);
  });
}

/** @returns {Promise<{mode:'worker'|'main-thread'}>} */
export function initPdfjs() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const url = URL.createObjectURL(new Blob([workerCode()], { type: 'text/javascript' }));
    pdfjsLib.GlobalWorkerOptions.workerSrc = url;
    const worker = await tryWorker(url, 8000);
    if (worker) {
      pdfjsLib.GlobalWorkerOptions.workerPort = worker;
      return { mode: 'worker' };
    }
    await loadScript(url); // globalThis.pdfjsWorker 가 설정됨
    if (!globalThis.pdfjsWorker?.WorkerMessageHandler) throw new Error('PDF 엔진 초기화 실패');
    return { mode: 'main-thread' };
  })();
  return initPromise;
}

export { pdfjsLib };
