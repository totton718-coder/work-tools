// API 호출 공용: 오류 종류 + 연결 실패 원인(네트워크 차단/CORS) 구분

export class ApiError extends Error {
  /** kind: network | cors | invalid-key | quota | permission | bad-request | server | unknown */
  constructor(kind, message, extra = {}) {
    super(message);
    this.kind = kind;
    Object.assign(this, extra);
  }
}

/** fetch 가 TypeError 로 실패했을 때: 네트워크 차단인지 CORS 차단인지 구분 */
export async function diagnoseUnreachable(url) {
  try {
    await fetch(url, { mode: 'no-cors', cache: 'no-store' });
    return 'cors'; // 서버까지는 도달함 → 브라우저 보안정책(CORS)에서 막힘
  } catch {
    return 'network'; // 서버까지 못 감 → 사내 방화벽/인터넷 차단 등
  }
}
