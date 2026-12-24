// 로그인 관문: 로그인하지 않으면 화면도 파일도 주지 않음(서버에서 확인).
//  - 열려 있는 것은 PUBLIC(로그인 스크립트·사이트 아이콘)뿐. 나머지는 전부 세션 쿠키가 있어야 나감
//  - 로그인은 지금 쓰는 Firebase 계정 그대로: common/auth.js가 Firebase ID 토큰을 /__gate/session 에 보내면
//    구글 공개키로 서명을 확인하고 이 사이트 전용 세션 쿠키(HttpOnly, 12시간)를 만들어 줌
//  - 설정값: SESSION_SECRET(필수, 32자 이상 임의 문자열), ALLOWED_EMAILS(선택, 쉼표로 구분 — 넣으면 그 계정만)
const PROJECT = 'sogaek-app';
const JWKS = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const COOKIE = '__Host-wt';
const HOURS = 12;
const PUBLIC = new Set(['/common/auth.js',
  ...['tab-32.png', 'tab.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'manifest.json'].map((f) => '/common/icon/' + f)]);

const enc = new TextEncoder();
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const json = (bytes) => JSON.parse(new TextDecoder().decode(bytes));
const now = () => Math.floor(Date.now() / 1000);

let keys = { until: 0, list: [] };
async function publicKey(kid) {
  if (keys.until < now() || !keys.list.some((k) => k.kid === kid)) {
    const r = await fetch(JWKS);
    if (!r.ok) throw new Error('jwks ' + r.status);
    const age = Number((/max-age=(\d+)/.exec(r.headers.get('cache-control') || '') || [])[1] || 300);
    keys = { until: now() + age, list: (await r.json()).keys };
  }
  const k = keys.list.find((x) => x.kid === kid);
  if (!k) return null;
  return crypto.subtle.importKey('jwk', { kty: k.kty, n: k.n, e: k.e }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
}

/** Firebase ID 토큰 확인. 틀리면 null */
async function verifyIdToken(token) {
  const p = String(token).split('.');
  if (p.length !== 3) return null;
  let head, body, sig;
  try { head = json(unb64u(p[0])); body = json(unb64u(p[1])); sig = unb64u(p[2]); } catch { return null; }
  if (head.alg !== 'RS256' || !head.kid) return null;
  const key = await publicKey(head.kid);
  if (!key || !(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, sig, enc.encode(p[0] + '.' + p[1])))) return null;
  const t = now(), skew = 60;
  if (body.aud !== PROJECT || body.iss !== 'https://securetoken.google.com/' + PROJECT) return null;
  if (!(body.exp > t) || !(body.iat <= t + skew) || !(body.auth_time <= t + skew)) return null;
  if (!body.sub || typeof body.sub !== 'string') return null;
  if (!body.email || body.firebase?.sign_in_provider !== 'password') return null; // 이메일·비밀번호 계정만
  return body;
}

const hmac = (secret) => crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
function allowed(email, env) {
  const list = String(env.ALLOWED_EMAILS || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
  return !list.length || list.includes(String(email).toLowerCase());
}
async function makeSession(user, env) {
  const p = b64u(enc.encode(JSON.stringify({ u: user.sub, m: user.email, x: now() + HOURS * 3600 })));
  return p + '.' + b64u(await crypto.subtle.sign('HMAC', await hmac(env.SESSION_SECRET), enc.encode(p)));
}
async function readSession(req, env) {
  const m = new RegExp('(?:^|;\\s*)' + COOKIE + '=([^;]+)').exec(req.headers.get('cookie') || '');
  if (!m) return null;
  try {
    const [p, s] = m[1].split('.');
    if (!(await crypto.subtle.verify('HMAC', await hmac(env.SESSION_SECRET), unb64u(s), enc.encode(p)))) return null;
    const v = json(unb64u(p));
    return v.x > now() && allowed(v.m, env) ? v : null;
  } catch { return null; }
}

const NOSTORE = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' };
const text = (s, status, h) => new Response(s, { status, headers: { 'content-type': 'text/plain; charset=utf-8', ...NOSTORE, ...h } });
const cookie = (v, age) => ({ 'set-cookie': `${COOKIE}=${v}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Lax` });
const LOGIN = `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>업무 도구함</title><script>window.WA_GATE=true</script><script src="/common/auth.js"></script></head>
<body style="margin:0;min-height:100vh;background:#0057b8;color:#fff;font:16px 'Malgun Gothic',sans-serif"><p style="padding:24px">로그인 확인 중…</p></body></html>`;

async function session(req, env, url) {
  if (req.headers.get('origin') !== url.origin) return text('거절', 403);
  if (req.method === 'DELETE') return text('', 200, cookie('', 0));
  if (req.method !== 'POST') return text('', 405);
  const raw = await req.text();
  if (raw.length > 8192) return text('거절', 413);
  let user;
  try { user = await verifyIdToken(raw); } catch (e) { console.error(e); return text('확인 서버 연결 실패', 503); }
  if (!user) return text('로그인 확인 실패', 401);
  if (!allowed(user.email, env)) return text('허용되지 않은 계정', 403);
  return text('ok', 200, cookie(await makeSession(user, env), HOURS * 3600));
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) return text('SESSION_SECRET 설정 필요', 503); // 설정이 빠지면 열지 않고 닫음
    if (url.pathname === '/__gate/session') return session(req, env, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return text('', 405);
    if (!PUBLIC.has(url.pathname) && !(await readSession(req, env))) {
      if ((req.headers.get('accept') || '').includes('text/html'))
        return new Response(LOGIN, { status: 401, headers: { 'content-type': 'text/html; charset=utf-8', ...NOSTORE } });
      return text('로그인 필요', 401);
    }
    const r = await env.ASSETS.fetch(req);
    const h = new Headers(r.headers);
    h.set('cache-control', 'private, no-cache'); // 공용 캐시에 남지 않게, 열 때마다 확인
    h.set('x-robots-tag', 'noindex');
    h.set('x-content-type-options', 'nosniff');
    return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
  },
};
