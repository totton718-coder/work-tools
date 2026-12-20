// 공공데이터포털 「국세청_사업자등록정보 진위확인 및 상태조회 서비스」 — 상태조회
// POST https://api.odcloud.kr/api/nts-businessman/v1/status?serviceKey=...
// body: {"b_no": ["1234567890", ...]}  (하이픈 없는 10자리, 최대 100개)
import { ApiError, diagnoseUnreachable } from './api-error.js';

const ENDPOINT = 'https://api.odcloud.kr/api/nts-businessman/v1/status';

/** 포털에서 주는 키는 "인코딩"/"디코딩" 두 종류. % 가 있으면 이미 인코딩된 키로 본다. */
function keyParam(serviceKey) {
  const k = serviceKey.trim();
  return /%[0-9A-Fa-f]{2}/.test(k) ? k : encodeURIComponent(k);
}

export function normalizeBno(s) {
  return String(s || '').replace(/\D/g, '');
}

/**
 * @param {string[]} bnos
 * @param {{simple?: boolean}} opt simple=true 이면 Content-Type:text/plain(프리플라이트 없는 단순 요청)으로 보냄
 * @returns {Promise<Array<{b_no,b_stt,b_stt_cd,tax_type,tax_type_cd,end_dt,utcc_yn,tax_type_change_dt,invoice_apply_dt}>>}
 */
export async function ntsStatus(serviceKey, bnos, { simple = false } = {}) {
  const list = bnos.map(normalizeBno);
  if (list.some((b) => b.length !== 10)) throw new ApiError('bad-request', '사업자등록번호는 숫자 10자리여야 합니다.');
  const url = `${ENDPOINT}?serviceKey=${keyParam(serviceKey)}&returnType=JSON`;
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: simple ? { 'Content-Type': 'text/plain' } : { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ b_no: list }),
    });
  } catch {
    const kind = await diagnoseUnreachable(ENDPOINT);
    throw new ApiError(
      kind,
      kind === 'cors'
        ? '국세청 API 서버에는 연결되지만 브라우저 보안정책(CORS)에서 막혔습니다.'
        : '국세청 API 서버(api.odcloud.kr)에 연결할 수 없습니다. 사내망에서 차단되었을 수 있습니다.',
    );
  }
  let body = null;
  const text = await res.text();
  try {
    body = JSON.parse(text);
  } catch {
    /* XML 등 */
  }
  if (!res.ok || (body && body.status_code && body.status_code !== 'OK')) {
    const msg = body?.msg || body?.message || body?.status_code || text.slice(0, 200);
    if (res.status === 401 || /인증키|SERVICE_KEY|key/i.test(msg)) {
      throw new ApiError(
        'invalid-key',
        `공공데이터포털 인증키 오류입니다(${res.status}). 키를 다시 확인해 주세요. 신청 직후에는 활성화까지 1~2시간 걸릴 수 있습니다. 원문: ${msg}`,
      );
    }
    throw new ApiError('unknown', `국세청 API 오류(${res.status}): ${msg}`);
  }
  if (!body || !Array.isArray(body.data)) throw new ApiError('unknown', '국세청 API 응답 형식을 해석하지 못했습니다.');
  return body.data;
}

/** 산출기초조사서에 넣을 상태 문구 (예: "부가가치세 일반과세자 입니다.") */
export function statusSentence(d) {
  if (!d) return '';
  if (d.b_stt_cd === '' || /등록되어 있지 않은/.test(d.tax_type)) return d.tax_type || '국세청에 등록되지 않은 사업자등록번호입니다.';
  let s = d.tax_type ? `${d.tax_type} 입니다.` : '';
  if (d.b_stt_cd === '02') s = `휴업자 (${d.tax_type})`;
  if (d.b_stt_cd === '03') s = `폐업자 (폐업일자: ${d.end_dt}) — ${d.tax_type}`;
  return s;
}
