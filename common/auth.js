/* 도구함 공용 로그인 (필수). 모든 페이지 <head>에서 불러옴: <script src="(경로)common/auth.js"></script>
 * - Firebase 프로젝트는 소액경비와 같은 sogaek-app (같은 계정, 같은 주소면 로그인 한 번으로 소액경비까지)
 * - 로그인 전에는 화면을 가리고 로그인 창만 보여 줌. 지난번에 로그인했던 PC면 먼저 화면을 보여 주고 뒤에서 확인
 * - 같은 주소의 iframe(원가 기준 보기 창 등)은 바깥 페이지가 확인하므로 건너뜀
 * - 로그인 관문(gate/worker.js)이 있는 주소에서는 로그인하면 서버 세션도 만들고, 로그아웃하면 지움. GitHub Pages에서는 건너뜀
 * - 쓰는 법: WorkAuth.user (로그인한 사용자, 없으면 null), WorkAuth.onChange(fn), WorkAuth.signOut()
 */
(function () {
  'use strict';
  var FB = 'https://cdn.jsdelivr.net/npm/firebase@13.1.0/';
  var CONFIG = {
    apiKey: 'AIzaSyBdRY9Pp6jqjUzJReFkfa-s_2_z9_eIEc8',
    authDomain: 'sogaek-app.firebaseapp.com',
    projectId: 'sogaek-app',
    storageBucket: 'sogaek-app.firebasestorage.app',
    messagingSenderId: '647232721565',
    appId: '1:647232721565:web:ed98f9644ae4c27fc43a74'
  };
  var HINT = 'work_auth'; // 지난번 로그인 이메일(화면 먼저 보여 주기용)

  var GATE = !/\.github\.io$/.test(location.hostname); // 서버에서 로그인을 확인하는 주소인지

  var subs = [];
  var WA = window.WorkAuth = {
    user: null,
    ready: false,
    onChange: function (fn) { subs.push(fn); if (WA.ready) fn(WA.user); },
    signOut: function () { endSession(); try { localStorage.removeItem(HINT); } catch (e) {} if (auth) return auth.signOut(); show(); return Promise.resolve(); }
  };

  // 같은 주소의 iframe이면 바깥 페이지가 확인함
  try { if (window.top !== window && window.top.WorkAuth) { WA.ready = true; WA.user = window.top.WorkAuth.user; return; } } catch (e) {}

  // 사이트 아이콘(탭·휴대폰 홈 화면). 모든 화면이 이 파일을 불러오므로 여기서 한 번만 넣음
  var ICON = new URL('icon/', document.currentScript.src).href;
  function link(rel, file, attrs) {
    var l = document.createElement('link'); l.rel = rel; l.href = ICON + file + '?v=2'; // 그림을 바꾸면 숫자를 올림(manifest.json도)
    for (var k in attrs) l.setAttribute(k, attrs[k]);
    document.head.appendChild(l);
  }
  link('icon', 'tab-32.png', { type: 'image/png', sizes: '32x32' });
  link('icon', 'tab.svg', { type: 'image/svg+xml', sizes: 'any' });
  link('apple-touch-icon', 'icon-180.png', { sizes: '180x180' });
  // 홈 화면 바로가기는 첫 화면으로 열리므로 첫 화면에서만
  if (location.pathname.replace(/index\.html$/, '') === new URL('../../', ICON).pathname) link('manifest', 'manifest.json');

  var root = document.documentElement, hint = null;
  try { hint = localStorage.getItem(HINT); } catch (e) {}
  if (!hint) root.classList.add('wa-lock');

  var css = document.createElement('style');
  css.textContent =
    'html.wa-lock body>*:not(#wa-gate){display:none!important}' +
    'html.wa-lock body{overflow:hidden}' +
    '#wa-gate{position:fixed;inset:0;z-index:2147483000;display:none;align-items:center;justify-content:center;padding:20px;' +
    'background:linear-gradient(135deg,#003a80 0%,#0057b8 60%,#1a7fd6 100%);font:16px/1.5 "Pretendard","Malgun Gothic","Apple SD Gothic Neo",-apple-system,sans-serif;color:#152033}' +
    'html.wa-lock #wa-gate{display:flex}' +
    '#wa-gate form{width:100%;max-width:360px;background:#fff;border-radius:16px;padding:26px 24px 22px;box-shadow:0 14px 40px rgba(0,20,60,.35);border-top:4px solid #f15a22}' +
    '#wa-gate .wa-org{font-size:13px;color:#5a6a80;display:flex;align-items:center;gap:7px}' +
    '#wa-gate .wa-org i{width:8px;height:8px;border-radius:50%;background:#f15a22;display:inline-block}' +
    '#wa-gate h1{margin:4px 0 18px;font-size:24px;color:#003a80;font-weight:800}' +
    '#wa-gate label{display:block;font-size:14px;color:#5a6a80;margin:10px 0 4px}' +
    '#wa-gate input{width:100%;box-sizing:border-box;font:inherit;padding:11px 12px;border:1px solid #d9e2ee;border-radius:10px}' +
    '#wa-gate input:focus{outline:3px solid #9cc3ee;border-color:#0057b8}' +
    '#wa-gate button{width:100%;margin-top:18px;font:inherit;font-weight:700;padding:12px;border:0;border-radius:10px;background:#0057b8;color:#fff;cursor:pointer}' +
    '#wa-gate button:hover{background:#003a80}#wa-gate button:disabled{background:#8aa6c8;cursor:default}' +
    '#wa-gate .wa-err{min-height:22px;margin-top:10px;font-size:14px;color:#c62828}';
  document.head.appendChild(css);

  var gate = null, auth = null;
  function build() {
    if (gate || !document.body) return;
    gate = document.createElement('div');
    gate.id = 'wa-gate';
    gate.innerHTML =
      '<form novalidate><div class="wa-org"><i></i>서울시설공단</div><h1>업무 도구함</h1>' +
      '<label for="wa-email">이메일</label><input id="wa-email" type="email" autocomplete="username" required>' +
      '<label for="wa-pw">비밀번호</label><input id="wa-pw" type="password" autocomplete="current-password" required>' +
      '<button id="wa-go">로그인</button><div class="wa-err" id="wa-err" role="alert"></div></form>';
    document.body.appendChild(gate);
    var f = gate.querySelector('form');
    if (hint) gate.querySelector('#wa-email').value = hint;
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var em = gate.querySelector('#wa-email').value.trim(), pw = gate.querySelector('#wa-pw').value;
      if (!em || !pw) { msg('이메일·비밀번호 입력'); return; }
      if (!auth) { msg('연결 중…'); load(); return; }
      var b = gate.querySelector('#wa-go'); b.disabled = true; msg('');
      auth.signInWithEmailAndPassword(em, pw).catch(function (err) {
        var c = err && err.code || '';
        msg(/invalid-credential|wrong-password|user-not-found|invalid-email/.test(c) ? '이메일 또는 비밀번호가 맞지 않음'
          : /too-many-requests/.test(c) ? '시도가 많음. 잠시 후 다시'
          : /user-disabled/.test(c) ? '사용 중지된 계정'
          : /network/.test(c) ? '연결 실패. 인터넷 확인' : '로그인 실패 (' + c + ')');
      }).then(function () { b.disabled = false; });
    });
  }
  function msg(t) { var el = gate && gate.querySelector('#wa-err'); if (el) el.textContent = t; }
  function show() {
    root.classList.add('wa-lock');
    if (!document.body) { document.addEventListener('DOMContentLoaded', show, { once: true }); return; }
    build();
    var pw = gate && gate.querySelector('#wa-pw'); if (pw) pw.value = '';
    setTimeout(function () { var i = gate && gate.querySelector(hint ? '#wa-pw' : '#wa-email'); if (i) i.focus(); }, 0);
  }
  // 서버 세션: 페이지를 열 때마다 새로 받아 12시간씩 늘어남
  function startSession(u) {
    if (!GATE) return Promise.resolve();
    return u.getIdToken().then(function (t) { return fetch('/__gate/session', { method: 'POST', body: t }); }).then(function (r) {
      if (!window.WA_GATE && /^(404|405|501)$/.test(r.status)) return; // 관문 없는 곳(로컬 시험)
      if (!r.ok) return r.text().then(function (t) { throw new Error(t || '로그인 확인 실패'); });
    });
  }
  function endSession() { if (GATE) return fetch('/__gate/session', { method: 'DELETE', keepalive: true }).catch(function () {}); }
  // 관문·잠금 화면에서 로그인: 세션을 받은 뒤 원래 열려던 주소를 다시 엶
  function enter(u) {
    startSession(u).then(function () {
      var last = 0; try { last = +sessionStorage.getItem('wa_enter') || 0; sessionStorage.setItem('wa_enter', Date.now()); } catch (e) {}
      if (window.WA_GATE && Date.now() - last < 5000) { show(); msg('쿠키가 막혀 있음. 브라우저 설정 확인'); return; }
      location.reload();
    }).catch(function (e) { auth.signOut().then(function () { msg(e.message); }); });
  }
  function unlock() { root.classList.remove('wa-lock'); }
  if (!hint) document.addEventListener('DOMContentLoaded', show);

  function script(src) {
    return new Promise(function (ok, no) {
      var s = document.createElement('script'); s.src = src; s.onload = ok;
      s.onerror = function () { no(new Error('load ' + src)); };
      document.head.appendChild(s);
    });
  }
  var loading = null;
  function load() {
    if (loading) return loading;
    loading = script(FB + 'firebase-app-compat.js').then(function () { return script(FB + 'firebase-auth-compat.js'); }).then(function () {
      var fb = window.firebase;
      var app = fb.apps.length ? fb.app() : fb.initializeApp(CONFIG);
      auth = app.auth();
      auth.onAuthStateChanged(function (u) {
        WA.user = u || null; WA.ready = true;
        if (u) { try { localStorage.setItem(HINT, u.email || '1'); } catch (e) {} hint = u.email;
          if (window.WA_GATE || (GATE && root.classList.contains('wa-lock'))) { enter(u); return; }
          try { sessionStorage.removeItem('wa_enter'); } catch (e) {}
          unlock(); startSession(u).catch(function (e) { console.error(e); }); }
        else { endSession(); try { localStorage.removeItem(HINT); } catch (e) {} show(); }
        subs.forEach(function (fn) { try { fn(WA.user); } catch (e) { console.error(e); } });
      });
    }).catch(function (e) {
      loading = null; console.error(e);
      // 라이브러리를 못 받으면 확인할 수 없으므로 잠금 유지(지난번 로그인한 PC는 그대로 사용)
      if (root.classList.contains('wa-lock') || !hint) { show(); msg('로그인 서버 연결 실패. 새로 고침'); }
    });
    return loading;
  }
  load();
})();
