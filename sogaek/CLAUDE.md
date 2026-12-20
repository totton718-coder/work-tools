# 소액경비 서류 (sogaek/)

업무 도구함의 하위 도구. 소액경비 집행서류(산출기초조사서·추산 공문·지급결의·사진대지)를 브라우저 안에서 만든다.
2026-12-20 별도 저장소(sogaek-app-source, 비공개, Firebase Hosting sogaek-app.web.app)에서 옮겨 옴.

> 자세한 개발 기록(단계별 결정·양식 분석·시험 내역)은 비공개 저장소 **work-notes**의 `sogaek.md`. 이 저장소는 Public이라
> 실제 업무 자료(업체명·사업자번호·계좌·직원 이름·공문 번호)는 소스·시험 파일에 넣지 않는다 — 시험 값은 가짜(가나건설, 홍길순, 123-45-67890 등)로.
> 국세청 연결 시험용 104-83-00469는 공개 번호라 그대로 둠. 실제 예시 파일은 samples/에 두되 커밋 금지(.gitignore).

## 구조·빌드
- 도구함의 다른 도구와 달리 빌드가 있다: `src/` → esbuild(IIFE 묶음, 글꼴·pdf.js 워커 내장) → `tools/sogaek/`.
- `npm ci` → `npm test`(단위 시험) → `npm run build:hub`(OUT=../tools/sogaek). `npm run build`만 하면 sogaek/dist(시험용, 커밋 안 함).
- main에 sogaek/가 바뀌어 올라가면 `.github/workflows/sogaek-build.yml`이 시험·빌드 후 tools/sogaek/를 봇이 커밋 → GitHub Pages 반영. tools/sogaek/는 손으로 고치지 말 것(다음 빌드 때 덮어씀).
- 빌드 결과 모든 화면: head에 `../../common/auth.js`(도구함 필수 로그인), 상단바 맨 앞 '← 업무 도구함'.
- 브라우저 E2E 시험: `scripts/verify-*.mjs`(Playwright). 로그인 연동 시험 `verify-cloud.mjs`는 Firebase 에뮬레이터(firebase-tools + Java) 필요.

## 로그인·데이터
- Firebase 프로젝트 sogaek-app (도구함 로그인과 같은 계정). 소액경비 자체는 modular SDK(cloud.js), 도구함 auth.js는 compat SDK — 같은 주소라 로그인 상태(IndexedDB firebaseLocalStorageDb)를 같이 씀(시험 확인 2026-12-20).
- Firestore `users/{uid}` 에 설정(인증키·업체·계좌·최근 건 5개), `users/{uid}/files/` 에 사업자등록증·통장사본. 규칙은 `firestore.rules`(본인 uid만) — 배포 계정 권한이 없어 Firebase 콘솔 규칙 탭에 직접 붙여 넣음.
- 견적서·세금계산서·사진은 브라우저 안에서만 처리. 설정 localStorage `sogaek:settings:v1`, 서류·폴더 핸들·사진대지는 IndexedDB `sogaek`.
- 부서명 기본값은 도구함 내 정보(work_profile.dept). 관련근거·예산과목은 기본값 없음(사용자가 입력하면 설정에 저장·연동).

## 원칙
- 화면 문구는 짧은 명사구·라벨(설명 문장 넣지 않기). 외부 CDN 안 씀(라이브러리·글꼴은 빌드에 묶음).
- 사업자 상태 조회는 국세청(data.go.kr) API, 인증키는 설정에만 저장하고 화면·콘솔에 출력 금지.
