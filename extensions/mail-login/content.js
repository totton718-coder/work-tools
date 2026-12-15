// 웹메일 로그인 화면이면 저장된 아이디·비밀번호를 넣고 로그인 버튼을 누른다.
(async () => {
  const f = document.getElementById('loginForm');
  if (!f || !f.member_id || !f.password) return;

  // 로그인 실패·로그아웃 직후 같은 탭에서 계속 반복하지 않도록 1분에 한 번만
  const last = +sessionStorage.getItem('wt_mail_auto') || 0;
  if (Date.now() - last < 60000) return;

  let c = null;
  try { c = await chrome.runtime.sendMessage({ t: 'get' }); } catch { return; }
  if (!c) return;

  const bar = document.createElement('div');
  bar.style.cssText = 'position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#0057b8;color:#fff;padding:10px 14px 10px 18px;border-radius:10px;font:14px "Malgun Gothic",sans-serif;box-shadow:0 6px 18px rgba(0,0,0,.22);display:flex;align-items:center;gap:12px';
  bar.innerHTML = '<span>자동 로그인</span><button type="button" style="border:0;border-radius:6px;padding:4px 10px;background:#fff;color:#003a80;font:inherit;cursor:pointer">취소</button>';
  document.body.appendChild(bar);
  let stop = false;
  bar.querySelector('button').onclick = () => { stop = true; f.password.value = ''; bar.remove(); };

  f.member_id.value = c.id;
  f.password.value = c.pw;
  if (f.domain && f.domain.options && f.domain.options.length) f.domain.selectedIndex = 0;

  await new Promise(r => setTimeout(r, 1000));
  if (stop) return;
  sessionStorage.setItem('wt_mail_auto', String(Date.now()));
  const btn = document.getElementById('image_btn');
  if (btn) btn.click(); else f.submit();
})();
