/* 모든 화면 공용: 예상하지 못한 오류·환경 문제를 한국어로 안내 (일반 스크립트, 다른 파일보다 먼저 실행) */
(function () {
  'use strict';
  var shown = {};
  function box() {
    var b = document.querySelector('.toasts');
    if (!b) {
      b = document.createElement('div');
      b.className = 'toasts';
      (document.body || document.documentElement).appendChild(b);
    }
    return b;
  }
  function show(msg, kind) {
    if (shown[msg]) return; // 같은 안내 반복 방지
    shown[msg] = true;
    var run = function () {
      var t = document.createElement('div');
      t.className = 'toast ' + (kind || 'error');
      t.textContent = msg;
      var x = document.createElement('button');
      x.type = 'button';
      x.className = 'toast-x';
      x.textContent = '✕';
      x.onclick = function () { t.remove(); };
      t.appendChild(x);
      box().appendChild(t);
    };
    if (document.body) run();
    else document.addEventListener('DOMContentLoaded', run);
  }
  window.__sogaekShowError = show;

  var IGNORE = /ResizeObserver loop|Script error\.?$|AbortError/i;
  // 앱 파일이 빠진 경우(스크립트 못 읽음)
  window.addEventListener(
    'error',
    function (e) {
      var el = e.target;
      if (el && el.tagName === 'SCRIPT') {
        show('앱 파일(' + (el.getAttribute('src') || '') + ')을 불러오지 못했습니다.\n앱 폴더(assets 폴더 포함)를 통째로 복사했는지 확인해 주세요.');
      }
    },
    true,
  );
  window.addEventListener('error', function (e) {
    var m = ((e && e.message) || '').replace(/^Uncaught\s+(?:\w*Error:\s*)?/, '');
    if (!m || IGNORE.test(m)) return;
    show('예상하지 못한 오류가 났습니다: ' + m + '\n화면을 새로고침(F5)한 뒤 다시 해 보세요. 입력한 설정과 사진대지 작업은 브라우저에 저장되어 있습니다.');
  });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e && e.reason;
    var m = (r && (r.message || String(r))) || '';
    if (!m || IGNORE.test(m) || (r && r.name === 'AbortError')) return;
    if (/QuotaExceeded|quota/i.test(m)) return show('브라우저 저장 공간이 부족합니다. 사진대지의 [새로 시작]으로 지난 사진을 지우거나, 필요 없는 브라우저 데이터를 정리해 주세요.');
    show('처리하지 못한 오류가 있습니다: ' + m + '\n같은 문제가 계속되면 화면을 새로고침(F5)해 주세요.');
  });

  // 브라우저 확인
  var ua = navigator.userAgent;
  var v = ua.match(/(?:Edg|Chrome)\/(\d+)/);
  if (!v) show('이 앱은 크롬(Chrome) 또는 엣지(Edge)에서 써야 합니다. 이 파일을 크롬이나 엣지로 열어 주세요.', 'warn');
  else if (Number(v[1]) < 110) show('브라우저가 오래되었습니다(버전 ' + v[1] + '). 일부 기능이 안 될 수 있으니 크롬·엣지를 최신으로 업데이트해 주세요.', 'warn');
  if (window.isSecureContext === false) show('보안 연결이 아니어서 폴더 저장 등이 안 될 수 있습니다. 파일을 더블클릭해서 열거나 https 주소로 열어 주세요.', 'warn');
})();
