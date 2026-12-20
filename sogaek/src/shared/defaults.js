// 자주 쓰는 값 기본 목록 (설정 화면에서 바꾸기 전까지 사용)
// 관련근거·예산과목은 부서마다 달라 기본값 없음(한 번 입력하면 설정에 저장·로그인 연동)
export const DEFAULT_REFS = [];
export const DEFAULT_BUDGETS = [];
// 부서명 기본값: 업무 도구함 '내 정보'(localStorage work_profile, 같은 주소일 때)의 부서
export function defaultDept() {
  try {
    return JSON.parse(localStorage.getItem('work_profile') || '{}').dept || '';
  } catch {
    return '';
  }
}
export const RANKS = ['1급', '2급', '3급', '4급', '5급', '6급', '7급', '8급', '9급'];
