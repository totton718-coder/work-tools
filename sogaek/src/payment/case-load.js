// 추산 때 저장한 건(폴더) 불러오기
// 폴더 구조: 상위폴더\{날짜_건명}\추산\{1.산출기초조사서.xlsx, 2.1 견적서.pdf, …, 공문.txt, 건정보.json}
import { baseName } from '../shared/naming.js';
import { parseFolderName, classify } from './guess-case.js';

const INFO = '건정보.json';

async function tryDir(d, name) {
  try {
    return await d.getDirectoryHandle(name);
  } catch {
    return null;
  }
}
async function tryFile(d, name) {
  try {
    return await (await d.getFileHandle(name)).getFile();
  } catch {
    return null;
  }
}

/** 상위 폴더 안의 건 목록 (추산\건정보.json 이 있는 폴더 + 이름이 "날짜_건명"인 예전 건 폴더), 최근(이름 역순) 먼저 */
export async function listCases(root) {
  const out = [];
  for await (const [name, h] of root.entries()) {
    if (h.kind !== 'directory') continue;
    const est = await tryDir(h, '추산');
    const f = est ? await tryFile(est, INFO) : null;
    if (!f) {
      if (parseFolderName(name)) out.push({ name, dir: h, info: null, manual: true, done: !!(await tryDir(h, '지급결의')) });
      continue;
    }
    let info = null;
    try {
      info = JSON.parse(await f.text());
    } catch {
      /* 손상 */
    }
    const pay = await tryDir(h, '지급결의');
    out.push({ name, dir: h, info, done: !!pay });
  }
  return out.sort((a, b) => b.name.localeCompare(a.name, 'ko'));
}

async function filesIn(d) {
  const files = [];
  for await (const [, h] of d.entries()) if (h.kind === 'file') files.push(await h.getFile());
  return files;
}

/**
 * 건 폴더(날짜_건명) → { info, copy, missing, dir }
 * 건정보.json 이 없으면(예전에 손으로 처리한 건) → { manual:true, files, dir, dirName } — 화면에서 서류로 채움
 */
export async function loadCaseDir(dir) {
  const est = await tryDir(dir, '추산');
  if (dir.name === '추산' || (!est && (await tryFile(dir, INFO)))) throw new Error('"추산" 폴더 자체를 고르셨습니다. 한 단계 위 폴더(날짜_건명)를 골라 주세요.');
  if (est && (await tryFile(est, INFO))) return fromFiles(await filesIn(est), dir);
  // 건정보.json 없음: 추산 폴더가 있으면 그 안, 없으면 고른 폴더 바로 안의 서류
  const files = await filesIn(est || dir);
  if (!files.length) throw new Error('이 폴더에 서류 파일이 없습니다. 견적서·산출기초조사서 등이 들어 있는 건 폴더를 골라 주세요.');
  return { manual: true, files, dir, dirName: dir.name };
}

/** 파일 목록(폴더에서 읽었거나 끌어다 놓은 것) → { info, copy:[File], others, missing } */
export async function fromFiles(files, dir = null) {
  const infoFile = files.find((f) => f.name === INFO);
  if (!infoFile) return { manual: true, files, dir, dirName: dir?.name || '' }; // 서류로 채움
  let info;
  try {
    info = JSON.parse(await infoFile.text());
  } catch {
    throw new Error('건정보.json 을 읽을 수 없습니다(파일이 손상됨).');
  }
  if (info.종류 !== '소액경비 건정보') throw new Error('소액경비 건정보 파일이 아닙니다.');
  // 지급결의로 복사할 추산 서류: 1~4번 (공문.txt·건정보.json 제외)
  const kinds = ['estimateSheet', 'quote', 'compareQuote', 'bizReg', 'bankbook'];
  const prefixes = kinds.map((k) => baseName(k));
  const copy = files.filter((f) => prefixes.some((p) => f.name.startsWith(p))).sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));
  const missing = [];
  const has = (k, ext) => copy.some((f) => f.name.startsWith(baseName(k)) && (!ext || f.name.toLowerCase().endsWith(ext)));
  if (!has('estimateSheet')) missing.push(`${baseName('estimateSheet')} 파일이 없습니다.`);
  for (const k of ['quote', 'compareQuote', 'bizReg', 'bankbook']) if (!has(k)) missing.push(`${baseName(k)} 파일이 없습니다.`);
  for (const k of ['quote', 'compareQuote']) if (has(k) && !has(k, '.pdf')) missing.push(`${baseName(k)}가 PDF가 아닙니다. 엑셀에서 PDF로 저장해 주세요.`);
  // 추산 폴더에 넣어 둔 결재 공문(한글·PDF 등, 공문.txt 제외)도 함께
  const gongmun = files.filter((f) => classify(f.name) === 'gongmun' && !prefixes.some((p) => f.name.startsWith(p)));
  return { info, copy, missing, dir, gongmun };
}
