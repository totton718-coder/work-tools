// 빌드 스크립트: node build.mjs  (개발 시에만 사용 — 회사 PC에는 dist/ 폴더만 복사)
//
// file:// 에서 동작하도록 하는 규칙
//  - <script type="module" src> 는 file:// 에서 CORS 로 차단되므로 IIFE(일반 스크립트)로 번들한다.
//  - 워커 파일, 폰트 파일은 fetch 할 수 없으므로 문자열/바이너리로 번들 안에 넣는다.
//  - 외부 CDN 은 쓰지 않는다(사내망 차단 대비).
import * as esbuild from 'esbuild';
import fs from 'node:fs/promises';
import path from 'node:path';

const root = path.dirname(new URL(import.meta.url).pathname);
// OUT 이 있으면 그 폴더로(업무 도구함 배포: OUT=../tools/sogaek). 없으면 sogaek/dist (시험용)
const dist = process.env.OUT ? path.resolve(process.env.OUT) : path.join(root, 'dist');
const watch = process.argv.includes('--watch');

// "파일경로?text" 형태로 import 하면 파일 내용을 문자열로 가져온다 (pdf.js 워커 코드용)
const textPlugin = {
  name: 'text-suffix',
  setup(build) {
    build.onResolve({ filter: /\?text$/ }, async (args) => {
      const bare = args.path.replace(/\?text$/, '');
      const r = await build.resolve(bare, { resolveDir: args.resolveDir, kind: 'import-statement' });
      if (r.errors.length) return { errors: r.errors };
      return { path: r.path, namespace: 'text-file' };
    });
    build.onLoad({ filter: /.*/, namespace: 'text-file' }, async (args) => ({
      contents: await fs.readFile(args.path, 'utf8'),
      loader: 'text',
    }));
  },
};

// "파일경로?classic-worker": ES 모듈 워커 코드를 일반(classic) 워커 코드 문자열로 변환해서 가져온다.
// 이유: file:// 에서는 Blob URL "모듈" 워커가 차단되지만 "일반" 워커는 허용됨 (1단계에서 검증).
const classicWorkerPlugin = {
  name: 'classic-worker',
  setup(build) {
    build.onResolve({ filter: /\?classic-worker$/ }, async (args) => {
      const bare = args.path.replace(/\?classic-worker$/, '');
      const r = await build.resolve(bare, { resolveDir: args.resolveDir, kind: 'import-statement' });
      if (r.errors.length) return { errors: r.errors };
      return { path: r.path, namespace: 'classic-worker' };
    });
    build.onLoad({ filter: /.*/, namespace: 'classic-worker' }, async (args) => {
      let code = await fs.readFile(args.path, 'utf8');
      const before = code.length;
      code = code.replace(/export\s*\{\s*WorkerMessageHandler\s*\}\s*;?\s*(\/\/# sourceMappingURL=.*)?\s*$/, '');
      code = code.replaceAll('import.meta.url', 'self.location.href');
      if (/\bexport\s*\{|import\.meta|^\s*import\s/m.test(code) || code.length === before) {
        return { errors: [{ text: `classic-worker 변환 실패: ${args.path} (pdf.js 버전이 바뀌었으면 변환 규칙 확인)` }] };
      }
      return { contents: code, loader: 'text' };
    });
  },
};

// 진입점(페이지)별 번들
const entries = {
  'env-check': 'src/env-check/main.js',
  'photo-sheet': 'src/photo-sheet/main.js',
  estimate: 'src/estimate/main.js',
  payment: 'src/payment/main.js',
  settings: 'src/settings/main.js',
  home: 'src/home-main.js', // 처음 화면: 상단바 연동 상태·로그인 안내만
  cloud: 'src/shared/cloud-entry.js', // 로그인 연동(Firebase) 공용
};

const buildOptions = {
  entryPoints: Object.fromEntries(Object.entries(entries).map(([k, v]) => [`assets/${k}`, path.join(root, v)])),
  outdir: dist,
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['chrome110', 'edge110'],
  minify: !watch,
  sourcemap: false,
  legalComments: 'linked',
  loader: { '.xlsx': 'binary' },
  plugins: [textPlugin, classicWorkerPlugin],
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'info',
};

// 공용 파일: 글꼴(줄인 Pretendard) + pdf.js 워커 — 화면마다 넣지 않고 한 번만
async function sharedAssets() {
  const cache = path.join(root, 'build-cache');
  const reg = path.join(cache, 'Pretendard-Regular.subset.ttf');
  const bold = path.join(cache, 'Pretendard-Bold.subset.ttf');
  const hanja = path.join(cache, 'NotoSansKR-Hanja.subset.ttf');
  try {
    await fs.access(reg);
    await fs.access(bold);
    await fs.access(hanja);
  } catch {
    const { execFileSync } = await import('node:child_process');
    execFileSync(process.execPath, [path.join(root, 'scripts/subset-fonts.mjs')], { stdio: 'inherit' });
  }
  const b64 = async (f) => (await fs.readFile(f)).toString('base64');
  await fs.writeFile(
    path.join(dist, 'assets/fonts.js'),
    `/* Pretendard (SIL OFL 1.1, licenses/Pretendard-OFL-1.1.txt) — 한글 11,172자 + 문서 기호만 남긴 판 */\nglobalThis.__SOGAEK_FONTS={regular:"${await b64(reg)}",bold:"${await b64(bold)}",hanja:"${await b64(hanja)}"};\n`,
  );
  // pdf.js 워커: classic-worker 플러그인과 같은 변환
  let w = await fs.readFile(path.join(root, 'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs'), 'utf8');
  w = w.replace(/export\s*\{\s*WorkerMessageHandler\s*\}\s*;?\s*(\/\/# sourceMappingURL=.*)?\s*$/, '').replaceAll('import.meta.url', 'self.location.href');
  if (/\bexport\s*\{|import\.meta/.test(w)) throw new Error('pdf.js 워커 변환 실패 (pdf.js 버전 확인)');
  await fs.writeFile(path.join(dist, 'assets/pdf-worker.js'), `/* pdf.js (Apache-2.0) worker, classic 변환판 */\nglobalThis.__SOGAEK_PDF_WORKER=${JSON.stringify(w)};\n`);
}

/** 화면 글꼴: Noto Sans KR(본문)·Noto Serif KR(제목·금액 표기·사진대지) — Fontsource 의 unicode-range 조각(woff2)만 복사.
 *  브라우저는 화면에 쓰인 글자가 든 조각만 내려받는다. 외부 CDN 안 씀(사내망 대비). */
const WEB_FONTS = [
  ['noto-sans-kr', [400, 500, 700]],
  ['noto-serif-kr', [400, 700]],
];
async function webFonts() {
  const out = path.join(dist, 'assets', 'fonts');
  await fs.mkdir(out, { recursive: true });
  let css = '/* Noto Sans KR · Noto Serif KR (SIL OFL 1.1, licenses/) — Fontsource 조각 */\n';
  for (const [pkg, weights] of WEB_FONTS) {
    const dir = path.join(root, 'node_modules/@fontsource', pkg);
    for (const w of weights) {
      const src = await fs.readFile(path.join(dir, `${w}.css`), 'utf8');
      css += src.replace(/,\s*url\(\.\/files\/[^)]+\.woff\) format\('woff'\)/g, '').replace(/url\(\.\/files\//g, 'url(fonts/');
      for (const f of new Set(src.match(/[\w-]+\.woff2/g))) await fs.copyFile(path.join(dir, 'files', f), path.join(out, f));
    }
    await fs.copyFile(path.join(dir, 'LICENSE'), path.join(dist, 'licenses', `${pkg}-OFL.txt`)).catch(() => {});
  }
  await fs.writeFile(path.join(dist, 'assets', 'webfonts.css'), css);
}

/** 페이지 HTML 복사 + 공용 스크립트를 페이지 스크립트 앞에 넣기 */
async function copyPage(src, dst, { pdf = false, cloud = false, fonts = true } = {}) {
  let html = await fs.readFile(path.join(root, src), 'utf8');
  const shared = `<script src="assets/errors.js"></script>\n${fonts ? '<script src="assets/fonts.js"></script>\n' : ''}${pdf ? '<script src="assets/pdf-worker.js"></script>\n' : ''}${cloud ? '<script src="assets/cloud.js"></script>\n' : ''}`;
  html = html.replace(/(<script src="assets\/[a-z-]+\.js"><\/script>\s*<\/body>)/, `${shared}$1`);
  html = html.replace('<link rel="stylesheet" href="assets/base.css">', '<link rel="stylesheet" href="assets/webfonts.css">\n<link rel="stylesheet" href="assets/base.css">');
  await fs.writeFile(path.join(dist, dst), siteHead(appBar(html, dst)));
}

/** 모든 화면 공통 상단바: 앱 이름 | 추산 · 지급결의 · 사진대지 · 설정(현재 화면 강조) | 연동 상태 */
const NAV = [
  ['index.html', '처음'],
  ['estimate.html', '추산'],
  ['payment.html', '지급결의'],
  ['photo-sheet.html', '사진대지'],
  ['settings.html', '설정'],
];
function appBar(html, dst) {
  const links = NAV.map(([href, label]) => `<a href="${href}"${href === dst ? ' class="on" aria-current="page"' : ''}>${label}</a>`).join('');
  const bar = `<header class="appbar"><div class="appbar-in"><a class="hub" href="../../">← 업무 도구함</a><a class="brand" href="index.html"><span class="logo" aria-hidden="true">결</span><span>소액경비 서류</span></a><nav class="appnav">${links}</nav><span class="sync-state" id="sync-state"></span></div></header>\n`;
  return html.replace(/<main\b/, `${bar}<main`);
}

/** 사이트로 올릴 때: 검색엔진에 안 나오게 + 판 번호(만든 날짜) */
const VERSION = (() => {
  const d = new Date(Date.now() + 9 * 3600_000); // 한국 시간
  return d.toISOString().slice(0, 16).replace('T', ' ');
})();
function siteHead(html) {
  // 업무 도구함 공용 로그인(필수): tools/sogaek/ 기준 ../../common/auth.js
  html = html.replace('</head>', '<script src="../../common/auth.js"></script>\n</head>');
  return html.replace('<meta charset="utf-8">', '<meta charset="utf-8">\n<meta name="robots" content="noindex, nofollow">').replaceAll('__SOGAEK_VERSION__', VERSION);
}

async function copyStatic() {
  await fs.mkdir(path.join(dist, 'assets'), { recursive: true });
  // 페이지 HTML/CSS
  await copyPage('src/env-check/index.html', 'env-check.html', { cloud: true, fonts: false });
  await copyPage('src/photo-sheet/index.html', 'photo-sheet.html', { cloud: true });
  await fs.copyFile(path.join(root, 'src/shared/base.css'), path.join(dist, 'assets/base.css'));
  await fs.copyFile(path.join(root, 'src/shared/errors-global.js'), path.join(dist, 'assets/errors.js'));
  await fs.copyFile(path.join(root, 'src/photo-sheet/style.css'), path.join(dist, 'assets/photo-sheet.css'));
  await copyPage('src/index.html', 'index.html', { cloud: true, fonts: false });
  await fs.writeFile(path.join(dist, '.nojekyll'), ''); // GitHub Pages 가 파일을 가공하지 않게
  await fs.writeFile(path.join(dist, 'robots.txt'), 'User-agent: *\nDisallow: /\n');
  await copyPage('src/estimate/index.html', 'estimate.html', { pdf: true, cloud: true });
  await fs.copyFile(path.join(root, 'src/estimate/style.css'), path.join(dist, 'assets/estimate.css'));
  await copyPage('src/payment/index.html', 'payment.html', { pdf: true, cloud: true });
  await fs.copyFile(path.join(root, 'src/payment/style.css'), path.join(dist, 'assets/payment.css'));
  await copyPage('src/settings/index.html', 'settings.html', { cloud: true });
  await fs.copyFile(path.join(root, 'src/settings/style.css'), path.join(dist, 'assets/settings.css'));
  // file:// 에서 모듈 스크립트가 차단되는지 확인하기 위한 탐침 파일
  // 폰트 라이선스(OFL-1.1)는 배포물에 반드시 포함
  await fs.mkdir(path.join(dist, 'licenses'), { recursive: true });
  await fs.copyFile(
    path.join(root, 'node_modules/pretendard/dist/LICENSE.txt'),
    path.join(dist, 'licenses/Pretendard-OFL-1.1.txt'),
  );
  await fs.copyFile(path.join(root, 'node_modules/@expo-google-fonts/noto-sans-kr/LICENSE_FONT'), path.join(dist, 'licenses/NotoSansKR-OFL-1.1.txt'));
}

await fs.rm(dist, { recursive: true, force: true });
await copyStatic();
await webFonts();
await sharedAssets();
if (watch) {
  const ctx = await esbuild.context(buildOptions);
  await ctx.watch();
  console.log('watching...');
} else {
  await esbuild.build(buildOptions);
}
