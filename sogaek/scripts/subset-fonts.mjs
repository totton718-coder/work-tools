// 빌드용: Pretendard 에서 쓰는 글자만 남긴 글꼴 만들기 (한글 11,172자 전부 + 영문·숫자·문서 기호)
// 결과는 build-cache/ 에 저장(깃 제외), build.mjs 가 이것을 공용 assets/fonts.js 로 넣는다.
import fs from 'node:fs/promises';
import path from 'node:path';
import subsetFont from 'subset-font';
import { HANJA_COMMON } from './hanja-list.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SRC = path.join(root, 'node_modules/pretendard/dist/public/static/alternative');
const OUT = path.join(root, 'build-cache');

const RANGES = [
  [0x0020, 0x007e], // 영문·숫자·기본 기호
  [0x00a0, 0x00ff], // Latin-1 (×, ÷, ·, Ø 등)
  [0x0100, 0x017f], // Latin Extended-A
  [0x02c6, 0x02dc],
  [0x0391, 0x03c9], // 그리스 문자(Ω, μ 등)
  [0x2010, 0x206f], // 문장 부호(— … ‘ ’ “ ” ※ ‰)
  [0x20a9, 0x20a9], // ₩
  [0x2100, 0x218f], // 문자형 기호(℃ № ™ Ⅰ Ⅱ)
  [0x2190, 0x21ff], // 화살표
  [0x2200, 0x22ff], // 수학 기호
  [0x2460, 0x24ff], // 동그라미 숫자 ①②
  [0x2500, 0x257f], // 선
  [0x25a0, 0x25ff], // 도형(■□▲△○●◎)
  [0x2600, 0x26ff], // 기타 기호(★☆☎)
  [0x3000, 0x303f], // 「」『』〈〉 등
  [0x3131, 0x318e], // 한글 자모
  [0x3200, 0x32ff], // ㈜ ㉠
  [0x3300, 0x33ff], // ㎡ ㎏ ㎜
  [0xac00, 0xd7a3], // 한글 음절 11,172자
  [0xff01, 0xffef], // 전각 문자(￦ 등)
];
const text = RANGES.map(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => String.fromCodePoint(a + i)).join('')).join('');

await fs.mkdir(OUT, { recursive: true });
for (const w of ['Regular', 'Bold']) {
  const src = await fs.readFile(path.join(SRC, `Pretendard-${w}.ttf`));
  const out = await subsetFont(src, text, { targetFormat: 'truetype' });
  await fs.writeFile(path.join(OUT, `Pretendard-${w}.subset.ttf`), out);
  console.log(`Pretendard-${w}: ${(src.length / 1024).toFixed(0)}KB → ${(out.length / 1024).toFixed(0)}KB`);
}
// 한자 보조 글꼴: Pretendard 에는 한자가 없음 → 견적서에 자주 나오는 한자(見積書·一金·整 등)만 Noto Sans KR(OFL)에서
{
  const src = await fs.readFile(path.join(root, 'node_modules/@expo-google-fonts/noto-sans-kr/400Regular/NotoSansKR_400Regular.ttf'));
  const han = [...new Set([...HANJA_COMMON].filter((c) => /\p{Script=Han}/u.test(c)))].join('');
  const out = await subsetFont(src, han, { targetFormat: 'truetype' });
  await fs.writeFile(path.join(OUT, 'NotoSansKR-Hanja.subset.ttf'), out);
  console.log(`NotoSansKR 한자 ${[...han].length}자: ${(out.length / 1024).toFixed(0)}KB`);
}
