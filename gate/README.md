# 로그인 관문 (Cloudflare Workers)

로그인하지 않으면 화면도 파일도 열리지 않게 서버에서 확인하는 배포. 계정은 지금 쓰는 Firebase(sogaek-app) 이메일·비밀번호 그대로.

- `worker.js` 모든 요청을 먼저 받음. 세션 쿠키가 없으면 401(로그인 화면). 열려 있는 파일은 `common/auth.js`와 사이트 아이콘(`common/icon/`의 정해진 6개)뿐
- `build.sh` 배포할 것(index.html·tools.js·common·tools)만 `_site/`로 복사. 원본·메모는 올라가지 않음
- `../wrangler.jsonc` 배포 설정. `run_worker_first`를 끄면 파일이 그대로 열리므로 바꾸지 말 것
- 시험: `node gate/test.mjs`

## 처음 연결
1. Cloudflare 가입 → Workers & Pages → 만들기 → GitHub 저장소 work-tools 연결, 이름 `work-tools`, 배포 명령 `npx wrangler deploy`
2. 설정 → 변수 및 비밀 → **비밀(Secret)** `SESSION_SECRET` = 임의 문자 40자 이상. 넣기 전에는 503으로 닫혀 있음
3. (선택) 비밀 `ALLOWED_EMAILS` = 허용할 이메일을 쉼표로. 비우면 Firebase에 만든 계정 모두
4. 회사 PC에서 새 주소가 열리는지, 로그인 전 `/tools/cost/data.json`이 막히는지 확인
5. 확인된 뒤에만 GitHub 저장소를 비공개로(이때 예전 github.io 주소는 닫힘)

## 알아 둘 것
- 무료 한도: 하루 요청 10만 건(넘으면 429로 닫힘), 파일 하나 25MiB(넘는 파일은 build.sh가 빼고 알림)
- 계정을 Firebase에서 중지해도 이미 받은 세션은 최대 12시간 남음. 바로 끊으려면 `SESSION_SECRET`을 바꿈(모두 다시 로그인)
- main에 올라오면 Cloudflare가 자동 배포. 원가 기준 자동 수집·소액경비 빌드(GitHub Actions)는 그대로 씀
