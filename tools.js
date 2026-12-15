// 업무 도구함에 보이는 도구 목록
// 새 도구를 만들면 여기에 한 줄 추가하세요. (CLAUDE.md 참고)
//  id       : 영문 소문자 (도구 폴더 이름과 같게)
//  name     : 아이콘 아래 이름 (짧게, 6자 안팎)
//  desc     : 한 줄 설명
//  url      : 이 저장소 안 도구는 "tools/폴더명/", 바깥 사이트는 전체 주소, 아직 없으면 ""
//  icon     : pen, calendar, book, bolt, bell, receipt, map, link, wrench, file, camera, chart 중 하나
//  color    : 아이콘 배경색
//  category : 문서·결재 / 일정·소통 / 시설 / 공부 / 기타
//  added    : 추가한 날짜 (YYYY-MM-DD, 2주 동안 '새로' 표시)
window.TOOLS = [
  { id: "sign",    name: "서류 서명",   desc: "PDF 서명란·소속·직급·성명 칸을 찾아 한 번에 채우고 서명본 저장", url: "tools/sign/", icon: "pen",     color: "#2563eb", category: "문서·결재", added: "2026-12-15" },
  { id: "sogaek",  name: "소액경비",   desc: "소액경비 집행서류(추산·지급결의) 자동 작성",                    url: "https://sogaek-app.web.app", icon: "receipt", color: "#0f8a5f", category: "문서·결재", added: "2026-11-18" },
  { id: "promise", name: "약속 잡기",   desc: "근무표를 보며 부서·친구 약속 날짜 잡기",                        url: "https://totton718-coder.github.io/promise/", icon: "calendar", color: "#e0662c", category: "일정·소통", added: "2026-11-29" },
  { id: "notice",  name: "작업 알림판", desc: "서울상상나라 작업 알림판 (주소를 넣어 주세요)",                  url: "", icon: "bell", color: "#c2410c", category: "일정·소통", added: "2026-10-01" },
  { id: "powermap",name: "PowerMap",   desc: "건물 설비 계통 뷰어 (주소를 넣어 주세요)",                       url: "", icon: "bolt", color: "#ca8a04", category: "시설", added: "2026-11-26" },
  { id: "penote",  name: "PENote",     desc: "건축전기설비기술사 서브노트",                                    url: "https://pe-note.vercel.app", icon: "book", color: "#7c3aed", category: "공부", added: "2026-11-28" }
];
