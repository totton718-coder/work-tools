// 로그인 관문 시험: node gate/test.mjs (설치할 것 없음, 가짜 계정·키 사용)
import assert from 'node:assert/strict';
import worker from './worker.js';

const S = crypto.subtle, enc = new TextEncoder(), b = (x) => Buffer.from(x).toString('base64url');
const ALG = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
const pair = await S.generateKey(ALG, true, ['sign', 'verify']);
const other = await S.generateKey(ALG, true, ['sign', 'verify']);
const jwk = { ...(await S.exportKey('jwk', pair.publicKey)), kid: 't1' };
globalThis.fetch = async () => new Response(JSON.stringify({ keys: [jwk] }), { headers: { 'cache-control': 'max-age=60' } });

const O = 'https://site.example', now = Math.floor(Date.now() / 1000);
const env = { SESSION_SECRET: 'x'.repeat(40), ASSETS: { fetch: async () => new Response('파일') } };
const token = async (o = {}, key = pair.privateKey) => {
  const p = b(JSON.stringify({ alg: 'RS256', kid: 't1' })) + '.' + b(JSON.stringify({ iss: 'https://securetoken.google.com/sogaek-app', aud: 'sogaek-app', sub: 'u1', email: 'a@test.kr', iat: now - 5, auth_time: now - 5, exp: now + 3600, firebase: { sign_in_provider: 'password' }, ...o }));
  return p + '.' + b(await S.sign(ALG.name, key, enc.encode(p)));
};
const get = (path, cookie, e = env) => worker.fetch(new Request(O + path, { headers: cookie ? { cookie } : {} }), e);
const login = async (t, e = env, origin = O) => worker.fetch(new Request(O + '/__gate/session', { method: 'POST', body: await t, headers: { origin } }), e);

for (const p of ['/', '/tools.js', '/tools/cost/data.json', '/common/org.js']) assert.equal((await get(p)).status, 401, p);
for (const p of ['/common/auth.js', '/common/icon/tab.svg', '/common/icon/tab-32.png', '/common/icon/icon-180.png', '/common/icon/icon-192.png', '/common/icon/icon-512.png', '/common/icon/manifest.json']) assert.equal((await get(p)).status, 200, p);
for (const p of ['/common/icon/', '/common/icon/icon.svg', '/common/icon/other.png', '/common/icon/../org.js', '/common/icon/%2e%2e/org.js', '/common/icon/..%2forg.js', '/common/icon/tab.svg/']) assert.equal((await get(p)).status, 401, p);
assert.equal((await login(token({}, other.privateKey))).status, 401, '다른 키');
assert.equal((await login(token({ aud: 'x' }))).status, 401, '다른 프로젝트');
assert.equal((await login(token({ exp: now - 1 }))).status, 401, '만료');
assert.equal((await login(token({ firebase: { sign_in_provider: 'anonymous' } }))).status, 401, '익명');
assert.equal((await login(token(), env, 'https://evil.example')).status, 403, '다른 사이트');
const r = await login(token());
assert.equal(r.status, 200);
const ck = r.headers.get('set-cookie').split(';')[0];
assert.equal((await get('/tools/cost/data.json', ck)).status, 200, '로그인 뒤');
assert.equal((await get('/', ck.slice(0, -3) + 'AAA')).status, 401, '고친 쿠키');
assert.equal((await get('/', ck, { ...env, SESSION_SECRET: 'y'.repeat(40) })).status, 401, '비밀값 교체 → 모두 로그아웃');
const only = { ...env, ALLOWED_EMAILS: 'b@test.kr' };
assert.equal((await login(token(), only)).status, 403, '허용 목록 밖');
assert.equal((await get('/', ck, only)).status, 401, '목록에서 빠지면 바로 막힘');
assert.equal((await login(token({ email: 'B@test.kr' }), only)).status, 200, '허용 목록 안');
assert.equal((await get('/', ck, { ASSETS: env.ASSETS })).status, 503, '비밀값 없으면 닫힘');
console.log('통과');
