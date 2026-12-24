// 업무 도구함에 보이는 도구 목록
// 새 도구를 만들면 여기에 한 줄 추가하세요. (CLAUDE.md 참고)
//  id       : 영문 소문자 (도구 폴더 이름과 같게)
//  name     : 아이콘 아래 이름 (짧게, 6자 안팎)
//  desc     : 한 줄 설명
//  url      : 이 저장소 안 도구는 "tools/폴더명/", 바깥 사이트는 전체 주소, 아직 없으면 ""
//  icon     : pen, mail, calendar, book, bolt, bell, receipt, map, link, wrench, file, camera, chart, calc 중 하나
//  color    : 아이콘 배경색
//  category : 문서·결재 / 일정·소통 / 시설 / 공부 / 기타
//  added    : 추가한 날짜 (YYYY-MM-DD, 2주 동안 '새로' 표시)
window.TOOLS = [
  { id: "sign",    name: "서류 서명",   desc: "PDF 서명란·소속·직급·성명 칸을 찾아 한 번에 채우고 서명본 저장", url: "tools/sign/", icon: "pen",     color: "#0057b8", category: "문서·결재", added: "2026-12-15" },
  { id: "pdf",     name: "PDF 편집",   desc: "쪽 미리보기·삭제·순서·회전, 사진→PDF, 합치기, PDF→사진",       url: "tools/pdf/", icon: "file", color: "#e0452b", category: "문서·결재", added: "2026-12-20" },
  { id: "cost",    name: "원가 기준",   desc: "직렬별 표준품셈·원가계산 제비율·표준시장단가 최신판 (매주 자동 확인)", url: "tools/cost/", icon: "chart",   color: "#003a80", category: "문서·결재", added: "2026-12-15" },
  { id: "estimate", name: "원가계산",  desc: "도면 PDF에 가로등·관로를 표기해 물량표·계획 도면 만들기",             url: "tools/estimate/", icon: "calc", color: "#5b3fb5", category: "문서·결재", added: "2026-12-25" },
  { id: "sogaek",  name: "소액경비",   desc: "소액경비 집행서류(추산·지급결의) 자동 작성",                    url: "tools/sogaek/", icon: "receipt", color: "#00a3a1", category: "문서·결재", added: "2026-11-18" },
  { id: "mail",    name: "웹메일",     desc: "서울시설공단 웹메일",                                           url: "https://mail.sisul.or.kr/", icon: "mail", color: "#0a6fd6", category: "일정·소통", added: "2026-12-16" },
  { id: "promise", name: "약속 잡기",   desc: "근무표를 보며 부서·친구 약속 날짜 잡기",                        url: "https://totton718-coder.github.io/promise/", icon: "calendar", color: "#f15a22", category: "일정·소통", added: "2026-11-29" },
  { id: "penote",  name: "PENote",     desc: "건축전기설비기술사 서브노트",                                    url: "https://pe-note.vercel.app", icon: "book", color: "#6b4fbb", category: "공부", added: "2026-11-28" }
];
