# 업무 도구함 (work-tools)

권민주(서울시설공단 서울상상나라관리소, 전기직)의 업무용 도구를 앱처럼 모아 두는 개인 사이트.
GitHub Pages로 배포하고, 첫 화면(index.html)에서 아이콘을 눌러 각 도구를 연다.

## 원칙
- 서버·DB 없이 정적 파일만 쓴다. GitHub Pages에 그대로 올라간다.
- 서류·서명·개인정보는 서버로 보내지 않는다. 처리는 브라우저 안에서, 저장은 각 PC의 localStorage에.
- 여러 사람이 함께 쓰거나 기기 간 동기화가 꼭 필요한 도구만 Firebase를 붙인다(약속 잡기에서 쓰는 dept-promise처럼).
- 회사 PC는 Windows, 프로그램 설치 불가. 크롬·웨일에서 바로 돌아가야 한다.
- 화면 글은 한국어. 설명 문구는 최소로, 짧은 라벨 위주로 쓴다("~해요" 식 안내문·저장 위치 설명 같은 문장 넣지 말 것).
- 사용자는 각자 자기 PC에서 쓴다. 부서·직급·이름은 `common/profile.js`의 WorkProfile 하나로 모든 도구가 함께 쓴다(도구마다 따로 입력받지 말 것).
- 화면 글은 한국어. 각 도구는 되도록 HTML 파일 하나로 만든다. 외부 라이브러리는 cdnjs / jsdelivr에서 버전을 고정해 불러온다.

## 디자인
- 서울시설공단 상징색 블루(#0057b8, 진한 #003a80) + 포인트 Sisul Orange(#f15a22). 머리 띠는 블루 그라데이션과 물결, 캐치프레이즈 '안전을 누리고 서울을 즐기다'.
- 공단 로고·캐릭터(누비) 이미지는 쓰지 않음. 새 도구도 같은 머리 띠(블루 그라데이션 + 아래 오렌지 선)를 쓴다.

## 구조
```
index.html             첫 화면(런처). tools.js를 읽어 아이콘 격자를 그림
tools.js               도구 목록 (window.TOOLS). index.html이 ?v=시각을 붙여 매번 새로 받음(브라우저 캐시로 새 도구가 안 보이던 문제)
common/profile.js      내 정보(부서·직급·이름) 공용 모듈 WorkProfile.get()/set()/isSet()
common/org.js          서울시설공단 조직 목록 window.SISUL_ORG ("본부>처·실>팀>관리소" 문자열 배열)
tools/<id>/index.html  저장소 안에 있는 도구 하나
.nojekyll              GitHub Pages가 파일을 그대로 쓰게 함
scripts/check_cost.py  원가 기준자료 게시판 확인 → tools/cost/data.json 갱신
.github/workflows/cost-check.yml  위 스크립트를 매주 월 09:00(KST)·스크립트 수정 시 실행, data.json 바뀌면 커밋
```

## 새 도구 추가하는 법
1. `tools/<id>/index.html` 만들기 (id는 영문 소문자). 상단에 `<a href="../../">← 업무 도구함</a>` 링크 넣기. 내 정보가 필요하면 `<script src="../../common/profile.js"></script>`로 WorkProfile을 쓴다.
2. `tools.js`에 한 줄 추가: id, name(6자 안팎), desc, url(`tools/<id>/`), icon, color, category, added(오늘 날짜).
   - icon: pen, mail, calendar, book, bolt, bell, receipt, map, link, wrench, file, camera, chart
   - category: 문서·결재 / 일정·소통 / 시설 / 공부 / 기타
3. 바깥에 이미 있는 사이트는 url에 전체 주소만 넣으면 된다.
4. 이 파일 아래 작업 기록에 한 줄 남기기.

## localStorage 키
- 공용: `work_profile`({dept, deptPath, rank, name}) — dept는 부서 이름(예: 상상나라관리소), deptPath는 전체 경로 — 처음 접속 때 첫 화면에서 입력받고, 머리 띠에 표시. 서류 서명의 부서·직급·성명 칸과 연동
- 런처: `hub_custom`(내가 추가한 바로가기 배열), `hub_hidden`(숨긴 도구 id), `hub_uses`(도구별 누른 횟수)
- 서류 서명: `sigtool_sig`({url: PNG dataURL, ar: 가로/세로 비}). 예전 `sigtool_org/rank/name`은 work_profile이 없을 때만 읽어 옴

## 조직 목록(common/org.js) 갱신
- 출처: 공단 홈페이지 전화번호 안내 https://www.sisul.or.kr/open_content/main/organization/organizationPhoneList.do
- 선택 목록(본부·처·팀)은 페이지의 자바스크립트 배열 `cdorgno`(id, 이름, 상위 id)에 들어 있음.
- 팀 아래 관리소·센터는 선택 목록에 없고, 팀별 직원 목록 표의 '부서' 칸(예: …>시설팀>상상나라관리소)에만 나옴 → 팀마다 orgno0~3으로 목록을 불러와 부서 칸을 모아야 함.
- 조직 개편 때 다시 수집해서 org.js를 바꾼다. 마지막 수집: 2026-12-15 (172개, 그중 관리소·센터 30개)

## 원가 기준자료 출처 (scripts/check_cost.py)
| id | 자료 | 확인 주소 | 방식 |
|---|---|---|---|
| kict_pumsem / kict_price | 건설공사 표준품셈·표준시장단가(토목·건축·기계설비·조경) | cost.kict.re.kr | /getCsrfToken → XSRF-TOKEN 쿠키 → POST /archive/list {sortData:"calculation"/"price"} (JSON) |
| kea | 전기 표준품셈(반기) | sec.kea.kr/sub_news/notice.php | 공지 목록 HTML, 제목에 '표준품셈'+'공표' |
| kici | 정보통신 표준품셈 | www.kici.re.kr/page/support/cost/norm.html | 자료실 표(norm_library) |
| ekffa | 소방 표준품셈 | www.ekffa.or.kr/fe/bbs/37/NR_list.do | BBS.view('번호') → NR_view.do?bbsSeq= |
| pps | 조달청 원가계산 간접공사비(제비율) | www.pps.go.kr/kor/bbs/list.do?key=00038 | goView('bbsSn') → view.do?bbsSn=&key=00038, 1~8쪽 탐색 |
| seoul | 서울형 품셈 | news.seoul.go.kr/gov/?s=서울형 품셈 | 검색 결과 → 글의 '수정일' |
| cak | 건설업 시중노임단가(건설·전기·통신 직종, 1.1·9.1 적용) | www.cak.or.kr/lay1/bbs/S1T41C42/A/14/list.do | 목록 행에 첨부(fnFileView 'attach' uuid → /download.do?uuid=), 날짜 yy.mm.dd, 제목에 '적용'·'임금실태조사'·'보고서'. hwp와 겹치는 hwpx는 안 받음 |
| kenca | 엔지니어링 노임단가(설계·감리 기술자, 'N년도 조사' → 다음 해 1.1 적용) | www.etis.or.kr/bbsList.do?…categorygroup2=TB050 | goDetail('번호') → 첨부 목록 POST /bbsFileDownList.do(JSON) → 받기 POST /bbsFileDownload.do(boardNo, fileSeq, downloadFile='boardid,filemask'). fetch_files의 post 인자 사용. kenca.or.kr은 인증서 오류라 ETIS 사용 |
| kosa | SW기술자 평균임금(매년 12월 공표, 다음 해 1.1 적용) | www.sw.or.kr/site/sw/ex/board/List.do?cbIdx=304 | View.do?bcIdx= → /common/board/Download.do. PDF 없음(hwp·xlsx, xlsx는 미리보기 PDF) |
| kbiz | 중소제조업 직종별 임금(상반기 조사 → 7.1, 하반기 조사 → 다음 해 1.1 적용) | www.kbiz.or.kr/ko/contents/bbs/list.do?mnSeq=325 | goView(번호) → view.do?seq= → /download.do?orgalFle=(파일명 UTF-8 16진수) |
- 노임 출처는 latest에 apply(적용 시작일)를 넣어 카드·보기 창에 '적용 …부터'로 표시.
| eng_fee·power_fee·ceng_fee·safety_fee·survey_fee·local_rule | 대가 기준 고시·예규(엔지니어링사업대가, 전력기술관리법 운영요령=전기 설계·감리 대가, 건설엔지니어링 대가, 시설물 안전 지침=안전점검 대가, 측량대가, 지방계약 집행기준=학술연구용역 인건비 기준단가) | www.law.go.kr/행정규칙/<이름 붙여쓰기> | law_rule: 페이지의 admRulSeq와 '[시행 …] [○○고시 제…호, 발령일, …]' → 시행일=apply. law_detail: POST /LSW/admRulAttFlList.do(admRulSeq) 첨부(개정 전문 PDF·HWP) → /LSW/flDownload.do?flSeq= |
| ict_sup | 정보통신공사 감리 표준품셈(엔지니어링 표준품셈, 산업통상부 인가) | www.engcost.or.kr (엔지니어링 대가산정 서비스) | engcost(depth3 코드): POST /getRevisionList.do {depth3} → JSON 중 cur_chk=y의 publicdt·executedt·atch_file_json.path → ENGCOST+경로 받기. 코드: 정보통신공사 감리 1030200000, 정보통신공사 설계 1030100000, 전기설비 엔지니어링 1030300000, 기계설비 엔지니어링 1040100000 등(카테고리 화면의 depth3 속성) |
- 소방 설계·감리: 별도 기준 없음 — 소방시설공사업법 시행규칙 제21조가 엔지니어링사업대가의 기준을 준용(설계=통신부문 공사비 요율, 감리=실비정액가산). 화면 카드는 따로 두지 않음(엔지니어링 카드 사용).
- 정보통신 감리업무 수행기준(과기정통부 2020.1.2 공표)은 한국정보통신감리협회 gamli.or.kr 게시판에만 있음(행정규칙 아님, 2020년 이후 개정 없음) → 넣지 않음.
| machine | 건설기계의 기계경비 산출표(대한건설협회, 매년 1월 게시·그해 1.1 적용) | info.cak.or.kr/lay1/bbs/S1T43C47/A/15/list.do(표준품셈 게시판) | 제목에 '기계경비 산출표', 목록 행 fnFileView 'attach' uuid → info.cak.or.kr/download.do?uuid=. 거래가격 cmpi.or.kr 쪽은 회원 전용이라 안 씀 |
| waste | 건설폐기물 성상별 중간처리단가(한국건설자원협회 산출, 매년 1.1 적용) | data.cmpi.or.kr/program/board/[YYYY년] 건설폐기물 성상별 중간처리단가.pdf | 협회(koras.org) 자료실은 로그인 필요 → 대한건설협회 거래가격 자료 서버의 연도별 고정 파일 이름을 다음 해부터 거꾸로 4년 확인(Content-Type pdf), 게시일=Last-Modified. 서울시 계약심사과 '폐기물 처리비'(일반관리비·이윤 포함, 내부 공문)와는 다른 자료 |
| sw_fee | SW사업 대가산정 가이드(N년 개정판) | www.sw.or.kr/site/sw/ex/board/List.do?cbIdx=276 | 제목에 'SW사업 대가산정 가이드'+'개정판', 첨부는 kosa_detail |
- 인쇄 단가는 정기 공표처가 없어 넣지 않음(조달청 인쇄기준요금 폐지, 인쇄조합연합회 요금표 비정기).
- HWP 미리보기: 같은 이름 PDF가 없는 HWP는 Actions에서 hwp_preview(pyhwp hwp5html → Playwright 크롬 A4 인쇄, 취소선 끔: 변환기가 취소선을 잘못 넣음)로 <번호>.preview.pdf를 만들고 files[].preview로 보기·검색. pyhwp는 six가 필요한데 의존성에 없어 워크플로에서 따로 설치. LibreOffice는 HWP 5를 못 읽고 hwp5odt는 검증 오류로 실패해서 이 방식 사용. hwpx는 미지원(짝 PDF 있으면 그걸로).
- 2026-12-15 GitHub Actions 첫 실행: kict·kea·kici·pps·seoul 성공. ekffa(소방)는 해외 접속 차단(연결 끊김)으로 실패 → 카드에 '확인 실패'와 이전 값 표시. pps는 첫 회 시간 초과, 두 번째 성공(가끔 느림).
- 첨부파일: 각 출처의 *_detail()이 본문·첨부 주소를 모으고 fetch_files()가 받아 저장(60MB 넘거나 1KB 미만·HTML이면 실패 처리, Referer로 원문 페이지 전달). 같은 공고면 다시 받지 않음. 전기는 공지 첨부 + '표준품셈 전문'(sub_data/all.php?pcode=A의 pdf.js viewer 파일)
- 상태: ok(자동 확인 성공) / fail(실패, 이전 값 유지 — 7일 안에 성공 기록 있으면 화면엔 회색 '마지막 확인') / manual(사람이 확인해 넣은 값). data.json에 manual_at이 있으면 자동 확인이 실패해도 manual로 유지
- 소방(ekffa) 수동 갱신법: Claude 내장 브라우저(사용자 PC)로 NR_view.do 첨부 내려받기 → 다운로드 폴더 읽기 권한 → tools/cost/files/ekffa/<번호>.pdf 복사 → data.json ekffa의 latest·files·body·status=manual·manual_at 수정

## 도구 목록
| id | 이름 | 위치 | 비고 |
|---|---|---|---|
| sign | 서류 서명 | tools/sign | PDF 서명란(인)·㊞·(서명 또는 인)과 소속·직급·성명 빈칸을 찾아 채움. 스캔본은 표 선·빨간 도장을 지운 뒤 Tesseract로 세 번 판독해 합침: ①표 칸 판독(가로·세로선으로 칸을 찾아 칸마다 3배 확대, PSM 7 — 작은 표 글자에 가장 확실, 브라우저마다 결과가 달라지는 문제 대응) ②페이지 2배 ③원래 크기(PSM 6), 칸 위치는 세로선(행 높이가 낮아도 잡도록 최소 28px, 글자 획은 길이로 걸러냄)으로 잡음. 자주 틀리는 라벨(속촉·청명·적책 등)도 인식. 이미 내 이름이 적힌 칸은 글자 안 넣음. 넣는 글자 크기는 표 칸 높이의 50%(14~36px)로 맞추고 칸 너비를 넘으면 줄임(cellRows). 다른 사람 이름이 있는 줄·이미 도장 찍힌 칸은 건너뜀. pdf.js 3.11.174, pdf-lib 1.17.1, tesseract.js 5.1.1 |
| cost | 원가 기준 | tools/cost | 맨 위 '품셈 통합 검색': Actions가 매주 모든 PDF(엑셀은 미리보기 PDF)의 쪽별 글자를 tools/cost/search.json(약 5.3MB, BIM단가 상세설명서 부록은 NO_SEARCH로 제외)으로 만들고(check_cost.py build_search, pypdfium2), search.json에 쪽별 항목 제목(h: [위치, 0=장/1=항목, 제목], page_heads가 '1-38 …'·'제N장 …' 줄을 뽑음)도 넣어 결과마다 장 › 항목 제목을 보여 줌. 페이지는 처음 검색창을 누를 때 불러와 브라우저에서 검색(대소문자·띄어쓰기 무시, 여러 단어는 모두 포함). 결과는 자료별로 묶고 검색어가 항목 제목에 든 쪽 위·목차 아래로 정렬, 건설공사는 부문 표시. 누르면 보기 창이 그 쪽(?page=)에서 열리고 검색어 강조(?q=). 위 줄 전기·소방·통신 카드, 아래 '건설공사' 넓은 카드 안에 기계·건축·토목·조경(같은 건설공사 표준품셈, 누르면 해당 부문 첫 쪽: data.json files[].sections, check_cost.py의 pdf_sections가 pypdf로 찾음, viewer.html ?page=) 표준품셈, 조달청 제비율, 표준시장단가, 서울형 품셈의 최신 공고. 카드·원문보기 → 보기 창(PDF는 tools/cost/viewer.html = pdf.js 3.11.174 PDFViewer, 기본 100%·검색·쪽 이동. 크롬 내장 뷰어는 #zoom 무시해서 교체, xlsx는 Actions에서 LibreOffice로 원본 인쇄 모양 PDF(<번호>.preview.pdf)로 변환해 viewer로 보여 주고 열면 표 영역이 화면에 꽉 차게 맞춤(content_box가 찾은 files[].fit → viewer.html ?fit=), hwp는 이름이 같은 PDF가 있으면 목록에서 그 PDF와 한 줄로 합쳐 PDF로 보여 주고 둘 다 받기 가능(twinPdf·fileRows), 없으면 다운로드만, zip은 다운로드만), 파일 다운받기. 최신 첨부파일은 Actions가 tools/cost/files/<id>/<번호>.<확장자>로 저장(사용자 선택: 공개 저장소에 복사해 사이트 안에서 바로 보기) |
| pdf | PDF 편집 | tools/pdf | PDF·사진을 끌어다 놓으면 쪽 미리보기 격자(쪽 많아도 보이는 것만 그림). 클릭·Shift 선택, 빈 곳에서 끌면 사각형 범위 선택(Ctrl·Shift면 더하기, 화면 끝에서 자동 스크롤, 빈 곳 클릭은 선택 해제), Delete 삭제, R/Shift+R 회전, 끌어서 순서 이동(선택한 쪽 묶음 이동), 두 번 클릭 크게 보기, Ctrl+Z 되돌리기(60단계), 빈 쪽 추가, 쪽 위에 파일 놓으면 그 자리에 끼움. 저장: 전체 PDF·선택한 쪽 PDF(pdf-lib copyPages, 회전 반영)·사진으로(150dpi JPG, 여러 쪽이면 zip). 사진은 EXIF 회전 반영해 JPG로 다시 만들어(긴 변 3000px) A4 맞춤(여백 20pt, 가로 사진은 가로 A4) 또는 원래 크기. pdf.js 3.11.174, pdf-lib 1.17.1, JSZip 3.10.1. 서버 전송 없음 |
| mail | 웹메일 | https://mail.sisul.or.kr/ | 바로가기만. 자동 로그인은 브라우저 비밀번호 저장 기능 사용. 확장 프로그램 방식은 만들었다가 여러 직원이 쓰기엔 설치가 번거로워 보류·삭제(필요하면 커밋 51c5fae에서 extensions/mail-login 복원, 크롬 웹 스토어 비공개 등록 검토) |
| sogaek | 소액경비 | https://sogaek-app.web.app | 별도 저장소 sogaek-app-source |
| promise | 약속 잡기 | https://totton718-coder.github.io/promise/ | 별도 저장소 promise, Firebase dept-promise |
| penote | PENote | https://pe-note.vercel.app | 별도 저장소 PENote |

## 지금 상태
- GitHub 저장소 totton718-coder/work-tools(Public)에 올림. 배포 주소: https://totton718-coder.github.io/work-tools/ (Settings → Pages에서 main / root로 켜야 함)
- 런처(검색, 분류별 격자, 자주 쓰는 도구, 편집 모드에서 숨기기·바로가기 추가)와 서류 서명 도구가 들어가 있음.
- 작업 알림판·PowerMap은 별도 사이트로 운영하기로 해서 도구함에 넣지 않음.

## 다음 할 일
- 원가 기준 '희한한 단가'(2026-12-16~17): 건설폐기물 중간처리단가(waste)·기계경비 산출표(machine) 추가 완료. 서울시 외국어 번역 단가·공원녹지 품셈 적용지침은 공개 원출처가 없어(도움방 msg 97·96, 서울시 내부 공문) 사용자 판단으로 보류. 계약서류 준비용 별도 페이지는 이후 기획 예정.
- 회사 기술정보 도움방(tech.sisul.or.kr/open_content/tech/, 게시판 bcd=tech_quant 표준품셈/단가·tech_stand 설계기준·tech_inter 유권해석·tech_etc 기타, 목록 bbsMsgList.do?bcd=…&listsz=200, 첨부 bbsMsgFileDown.do?bcd=&msg_seq=&fileno=) 검토함(2026-12-16). 후보: 매월 '가격 조사 봇 물가연동형 일위대가·표준내역서'(한국물가정보 등 조사, xlsx), 법정대가용역 표준내역서(소방시설점검·기계설비 성능점검·승강기 유지보수, msg 136), 건설폐기물 처리비 단가, 건설기계 기계경비 산출표, 소규모 공사 원가계산 가이드라인, 계약심사 매뉴얼, 유권해석 101건. 외부 접속 가능 여부·공개 저장소 복사 가능 여부(물가정보는 유료 조사자료) 미정 → 사용자 결정 대기. 표준품셈·노임·제비율 글은 원가 기준 자동 수집과 중복.
- 소방(ekffa): 2027년 품셈 공고(보통 1월 초) 나오면 같은 방법으로 수동 갱신
- 12월 말 2027년 적용 품셈(건설·통신·소방)·전기 상반기분 공표 시 자동 확인이 '새 개정'으로 잡는지 확인
- GitHub Pages 켜졌는지 확인하고, 배포된 서류 서명 도구로 실제 서명 넣기 한 번 시험
- 서류 서명: 날짜 칸([2026년 월 일]) 자동 채우기 검토, 실제 서류 몇 건 더 넣어 인식률 확인
- 새로 필요한 업무 도구를 찾아 tools/ 아래에 추가

## 작업 기록
- 2026-12-20: PDF 편집 — 라이브러리 받기 전(페이지 연 직후)에 PDF를 놓으면 크롬이 파일을 직접 열어 버리던 문제. <head>에서 바로 dragover·drop 기본 동작을 막고, 준비 전 놓은 파일은 window.__early에 모았다가 준비되면 넣음.
- 2026-12-20: PDF 편집 — 빈 곳에서 마우스로 끌어 여러 쪽 선택(사각형 범위 선택) 추가. 쪽 위에서 끌기는 순서 이동 그대로.
- 2026-12-20: PDF 편집 — 파일 끌어올 때 상자가 2개 보이던 문제(.grid의 display:grid가 hidden 속성을 덮어씀, 놓는 칸에 테두리+윤곽선 이중) 수정.
- 2026-12-20: 새 도구(PDF 편집)가 첫 화면에 안 보임 — GitHub Pages 캐시(10분)로 예전 tools.js를 씀. index.html이 tools.js?v=시각으로 매번 새로 받게 함.
- 2026-12-20: PDF 편집 도구 추가(tools/pdf). smallpdf 기능 중 브라우저만으로 되는 것 골라 사용자가 기본(미리보기 편집·사진→PDF·합치기)+PDF→사진 선택. 압축·쪽 번호·나누기는 보류. 시험: 4쪽 PDF+EXIF 회전 사진으로 삭제·되돌리기·끌어 옮기기·회전·선택 저장·전체 저장·zip 확인.
- 2026-12-17: Actions가 20분 넘게 멈춘 일(waste 추가 직후, 원인 위치는 출력 버퍼링으로 로그에 안 남음) → 출처마다 5분 제한(signal.alarm, 넘으면 fail·이전 값 유지)과 python -u(로그 즉시 출력) 추가.
- 2026-12-16: 건설폐기물 중간처리단가 추가(waste, 한국건설자원협회 산출 2026년판, data.cmpi.or.kr 공개 PDF — 사용자가 구글 검색으로 공개 자료 있음 알려 줌). 화면 공통 칸 5번째.
- 2026-12-16: 기계경비 산출표 추가(machine, 대한건설협회 info.cak.or.kr 표준품셈 게시판, 2026년판 2026.01.08 게시). 화면 공통 칸(제비율·표준시장단가·서울형 품셈 옆) 4칸으로. 처음엔 cmpi(회원 전용)만 보고 불가로 판단했다가 사용자 지적으로 공개 게시판 찾음.
- 2026-12-16: '소방 설계·감리' 카드 삭제(사용자: 소방은 엔지니어링 카드로 처리). 카드의 mark 인자(data-mark·open의 o.mark)는 남겨 둠.
- 2026-12-16: 통합 검색 결과에 정보통신 감리(ict_sup) 이름표·순서 누락 → SRC·ORDER에 추가(영문 키로 맨 위에 뜨던 문제).
- 2026-12-16: 정보통신 감리 대가 추가(ict_sup, engcost.or.kr 정보통신공사 감리 표준품셈 2025.1.1 시행, 2장 7쪽부터 열림)와 '소방 설계·감리' 카드(엔지니어링사업대가 별표2 통신부문 요율 16쪽부터). 행정규칙 중 정보통신·소방 감리 대가 고시는 없음(확인).
- 2026-12-16: 원문 바로 볼 쪽 — check_cost.py MARKS(출처별 (이름, 정규식) 또는 'byl'=별표 제목 자동)로 주 PDF의 files[].marks=[[이름, 쪽]]·start(첫 표시 쪽, NO_START 제외)를 찾아 둠(목차 점선 쪽 제외, 쪽 번호 고정 아님 → 개정판에도 다시 찾음). 화면: 원문보기가 start 쪽에서 열리고 파일 아래 바로가기 버튼. 예: 엔지니어링 별표1 14쪽, 전기 설계·감리 별표1 33쪽·별표2 34쪽, 지방계약 별표2 학술연구용역 인건비 114쪽, 안전점검 대가 32쪽·별표22 100쪽, SW 개발비·FP 단가 166쪽, 건설 노임 개별직종 10쪽, 제조 노임 19쪽, 표준시장단가 장별(토목5·건축101·기계설비171·BIM192·간접공사비256). 건설엔지니어링 대가는 첨부가 '일부개정안'뿐이라 '전문' 첨부가 없으면 admRulLsInfoR.do의 별표 PDF를 받게 함.
- 2026-12-16: 고시·예규(law.go.kr) 카드의 보기 창 링크를 '국가법령정보센터에서 보기 ↗' 하나로(원래 '공고 원문'·'○○ 고시 게시판' 둘 다 법령정보센터로 가서 헷갈림, 사용자 지적).
- 2026-12-16: 대가 기준 7개 추가(화면 '대가 기준' 칸): 엔지니어링사업대가·전력기술관리법 운영요령(전기 설계·감리)·건설엔지니어링 대가·시설물 안전 지침(안전점검)·측량대가·지방계약 집행기준(학술연구용역 인건비)은 국가법령정보센터 행정규칙에서 현행판·개정 전문 PDF/HWP, SW사업 대가산정 가이드는 KOSA. Actions 7개 모두 성공, 검색 목록 30개 파일 4,450쪽.
- 2026-12-16: HWP 미리보기 — 같은 이름 PDF 없는 HWP(엔지니어링 임금 보고서, SW 평균임금 공표·유의사항)를 hwp_preview로 PDF 변환해 원문보기·검색 가능. pyhwp용 six를 워크플로에 추가(빠지면 import 실패).
- 2026-12-16: data.json 병합 충돌 표시가 한 번 올라간 일 있음(바로 정리, 그 사이 Actions 결과는 push 거절돼 영향 없음) → check_cost.py가 data.json을 못 읽으면 새로 만들지 않고 중단하게 함. data.json을 손으로 고칠 땐 Actions 실행이 끝난 뒤 pull 하고 고칠 것.
- 2026-12-16: 노임단가 4곳 추가(cak 건설업 시중노임·kenca 엔지니어링·kosa SW기술자·kbiz 중소제조업) — 화면 '노임단가' 4칸 카드, 카드·보기 창에 '적용 …부터', 통합 검색에도 포함(검색창 '품셈·노임 통합 검색'). Actions 첫 실행 4곳 모두 성공(파일 2·3·3·1개). 엔지니어링협회 받기는 POST 폼만 보내야 함(주소 쿼리와 겹치면 0바이트). 인쇄 단가는 정기 공표 게시판이 없어(조달청 인쇄기준요금 폐지, 인쇄조합연합회 요금표 비정기) 제외.
- 2026-12-16: 소방(ekffa) 수동 확인 표시가 자동 확인 1회 성공 때 사라지던 문제 — 같은 공고면 manual_at 유지하게 수정, data.json 값 복구.
- 2026-12-16: 조달청(pps) 일시적 접속 실패 대응 — 01:02 회차 ConnectTimeout으로 '확인 실패' 표시(00:52·02:55 회차는 성공). pps 요청은 5회 재시도·45초 대기(get tries/timeout 인자). 화면은 실패해도 7일 안에 성공 기록(last_ok)이 있으면 회색 '마지막 확인 …'으로, 7일 넘게 실패하면 빨간 '확인 실패'.
- 2026-12-16: 표준시장단가 BIM단가 상세설명서 부록을 통합 검색에서 제외(check_cost.py NO_SEARCH, 사용자 요청). search.json 7.2MB → 5.3MB, '터파기' 259건 → 149건. 표준시장단가 원문보기는 공고자료(본 단가집)가 목록 첫 줄·기본으로 열림.
- 2026-12-16: 파일 목록에서 '(공고문)…' 파일은 맨 아래로(사용자: 공고문은 중요하지 않음). 표준시장단가 공고자료 = 본 단가집(258쪽, 제1~6장), 부록 = BIM단가 상세설명서(1,457쪽, 제5장 BIM 구조물 단가의 공종별 상세 산출 근거).
- 2026-12-16: 파일 목록에서 HWP와 같은 이름의 PDF를 한 줄로 합침(fileRows) — 이름은 확장자 없이, 'PDF 2.2MB · HWP 803KB', 버튼 원문보기(PDF)·PDF 받기·HWP 받기. 사용자 요청(같은 내용이라 하나만).
- 2026-12-16: HWP 원문보기 — 같은 이름의 PDF가 함께 올라온 HWP는 원문보기를 누르면 그 PDF를 보여 줌(twinPdf, 다운로드는 HWP 원본). 표준시장단가 공고자료 HWP(258쪽)와 PDF 내용이 같은 것 확인. 짝 PDF 없는 HWP·ZIP은 기존대로 다운로드만.
- 2026-12-16: 통합 검색 — 같은 항목이 바로 다음 쪽으로 이어지면 한 건으로 합쳐 '125~126쪽'처럼 표시(다음 쪽이 새 항목으로 시작하면 따로). 개수 표시를 '쪽'→'건'으로. '터파기' 292쪽 → 259건. 표준시장단가 PDF는 항목 제목 인식이 약해(대부분 '1-3 적용방법') 단가표 몇 쪽이 한 건으로 묶일 수 있음.
- 2026-12-16: 통합 검색 개선 — 대소문자 구분 없이, 결과에 장·항목 제목 표시(예: 제4장 배전설비공사 › 4-1 콘크리트전주 인력 세움), 수식 깨진 글자(□) 제거.
- 2026-12-16: 원가 기준에 품셈 통합 검색 추가. 17개 파일 모두 글자 있는 PDF 확인(그림·간지 일부 쪽만 글자 없음). '터파기' 9개 자료 292쪽, 검색 0.2초. 건설공사 부문에 유지관리부문(911쪽) 추가.
- 2026-12-16: 웹메일 자동 로그인 확장 프로그램 보류 — 사용자 판단(여러 직원이 쓰기엔 설치가 번거로움). 저장소에서 삭제, 커밋 51c5fae에 남아 있음.
- 2026-12-16: 웹메일 자동 로그인 확장 프로그램(extensions/mail-login, MV3) 추가. 회사 PC에 확장 설치 가능 확인(사용자). 가짜 로그인 페이지로 저장·암호화·자동 로그인·반복 방지·끄기 시험 통과. 웹메일 로그인은 암호화 없는 단순 POST(https://mail.sisul.or.kr/cocomail/login_f.nvd).
- 2026-12-16: 웹메일 바로가기 추가(일정·소통, mail 아이콘 새로 추가).
- 2026-12-16: 서류 서명 — 소속·직급·성명 글자 크기를 표 칸 크기에 맞춰 자동 조절(칸 세로 가운데 정렬, 너비 넘치면 축소).
- 2026-12-16: 서류 서명 — 사용자 PC에선 여전히 기성서류 1쪽 직책·성명을 못 잡음(브라우저마다 확대 결과가 달라 판독이 흔들림). 표 칸 단위 판독(charsFromCells)을 첫 단계로 추가해 칸 안 글자를 따로 크게 읽게 함.
- 2026-12-16: 서류 서명 인식률 개선. 기성서류(12월) 1쪽 검사자 확인란(소속·직책·성명(인))을 못 잡던 문제 — 작은 글자 오판독(학인·청명·속촉), 낮은 행의 짧은 세로선 미검출이 원인. 2배 확대 판독 병행, 라벨 오인식 허용, 세로선 기준 완화, 중복 서명·이미 적힌 이름 방지. 기성서류 4쪽·준공서류 9쪽 둘 다 확인.
- 2026-12-15: 제비율 보기 수정 — 여백 자르기 취소(원본 쪽 그대로), 대신 표 영역(fit)을 찾아 원문보기 때 그 영역이 화면에 꽉 차게 배율·위치를 잡음.
- 2026-12-15: 원가 기준 카드에 게시일 강조(오른쪽 위 파란 날짜), 제목 끝 괄호는 아랫줄로. 제비율 미리보기 PDF는 여백을 잘라(crop_pdf, CropBox) '쪽 맞춤'으로 표 전체가 한 화면에 보이게 시작, 표로 보기 버튼 삭제.
- 2026-12-15: 원가 기준 직렬 배치 변경(전기·소방·통신 3칸 + 건설공사 묶음 카드에 기계·건축·토목·조경). 각 부문 첫 쪽(조경 147·토목 361·건축 623·기계 699쪽)에서 열림, 개정 시 Actions가 쪽수 다시 찾음.
- 2026-12-15: 소방 품셈 수동 갱신(2026년 적용, 본문 PDF+대비표 2개, 부록 점검표는 내려받기 실패로 제외). 수동 값은 자동 확인 실패에도 유지되게 함. 제비율 보기 기본 배율 130%(viewer.html ?zoom).
- 2026-12-15: 저장소 첫 구성. 런처(index.html, tools.js)와 서류 서명 도구(tools/sign) 추가. 2026 승강기 유지보수 용역 준공서류(스캔 9쪽)로 시험해서 2·3·5쪽 서명란과 소속·직급·성명 칸이 제자리에 들어가는 것을 확인함.
- 2026-12-15: 서울시설공단 느낌으로 디자인 변경(공단 블루·오렌지, 물결 머리 띠, 분류 제목 스타일). 서류 서명 도구 머리 띠도 맞춤.
- 2026-12-15: 첫 접속 때 내 정보(부서·직급·이름) 입력 창, 첫 화면 머리 띠에 표시·수정. common/profile.js로 서류 서명과 공유. 설명투 문구 정리.
- 2026-12-15: 부서 입력을 공단 조직 목록에서 검색·단계별 선택으로 고르게 바꿈(common/org.js, 홈페이지에서 숨은 관리소까지 수집). 직접 입력도 가능.
- 2026-12-15: 제비율 엑셀을 LibreOffice(+fonts-nanum)로 PDF 변환해 원본 표 모양 그대로 보이게 함. 워크플로에 libreoffice-calc 설치 단계 추가.
- 2026-12-15: 원가 기준자료 보기 창을 화면 가득 키우고, PDF 뷰어를 pdf.js 자체 뷰어(viewer.html, 기본 100%)로 바꿈.
- 2026-12-15: 원가 기준자료에 첨부파일 저장과 보기 창 추가(원문보기/파일 다운받기). 소방 외 6곳 파일 저장 확인(약 57MB). 접속 재시도 추가.
- 2026-12-15: 원가 기준자료 자동 확인 수정(게시일을 제목이 아닌 작성일 칸에서 읽기, 서울형 품셈 검색 링크 처리). 7곳 중 6곳 자동 확인 성공.
- 2026-12-15: 원가 기준자료 도구(tools/cost) 추가. 6개 기관 게시판 주 1회 자동 확인(GitHub Actions). 초기값은 회사 PC 브라우저로 확인한 2026-12-15 기준.
- 2026-12-15: 작업 알림판·PowerMap은 별도 사이트로 운영하기로 해서 도구 목록에서 뺌.
