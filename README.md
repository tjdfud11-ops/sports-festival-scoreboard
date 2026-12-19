# 🏆 체육대회 실시간 점수판

학교 체육대회를 위한 **실시간 점수판 웹 앱**입니다. 학년별 반 대결 순위(총점 합산)와
종목별 **순위 자동배점 + 교사 직접 점수 입력**을 함께 관리할 수 있습니다.

- 📱 모바일 우선 반응형 — 선생님들이 **폰으로 바로 점수 입력**
- 📺 폰·PC·전광판에서 **실시간 점수판** 확인 (SSE 실시간 푸시 + 3초 폴링 보조)
- 🖥️ **전광판 전체화면 모드** (다크 테마, 학년 자동 전환)
- 🧑‍🏫 로그인 없이 누구나 점수판 열람 가능
- ☁️ 로컬 Node 서버 실행 / **Vercel + Supabase 무료 배포** / 정적 체험(데모) 모드 지원

| 로그인 | 교사 점수 입력 | 실시간 점수판 |
| --- | --- | --- |
| ![로그인](screenshots/01-로그인화면.png) | ![교사 입력](screenshots/03-교사-순위및직접점수-입력.png) | ![점수판](screenshots/04-실시간점수판-반영확인.png) |

---

## 1. 폴더 구조

```text
sports-festival-scoreboard/
├── server.js                  # 로컬 실행용 Node.js 서버 (외부 패키지 0개) — 정적 파일 + REST API + SSE + JSON 영속화
├── package.json               # npm start / npm test 스크립트
├── supabase_schema.sql        # Supabase 무료 플랜용 스키마 (테이블·RLS·RPC·Realtime·시드)
├── vercel.json                # Vercel 배포 설정 (config.js 자동 생성 + public 정적 배포)
├── scripts/
│   ├── inject-config.mjs      # Vercel 빌드 시 환경변수 → public/config.js 주입
│   └── smoke-test.mjs         # 로컬 서버 API·SSE·영속화 스모크 테스트 (86개 항목)
├── public/                    # 프론트엔드 (빌드 도구 없이 바로 동작하는 ES 모듈)
│   ├── index.html
│   ├── config.js              # 데이터 모드 설정 (auto / local / supabase / demo)
│   ├── css/styles.css
│   ├── vendor/supabase.js     # supabase-js v2 (supabase 모드에서만 동적 로드)
│   └── js/
│       ├── app.js             # 해시 라우터(#/login, #/scoreboard, #/teacher, #/admin) + 전역 상태
│       ├── api.js             # 데이터 레이어 파사드 (모드 자동 감지)
│       ├── local-api.js       # 로컬 Node 서버 어댑터 (REST + SSE)
│       ├── supabase-api.js    # Supabase 어댑터 (RPC + Realtime + 3초 폴링)
│       ├── demo-api.js        # 체험(미리보기) 어댑터 (localStorage + BroadcastChannel)
│       ├── core.js            # 공용 도메인 로직 (점수 계산·순위·CSV·검증·로그 문구)
│       ├── ui.js              # 토스트·모달·아이콘 등 UI 도우미
│       └── views/             # login / scoreboard / teacher / admin 화면
├── data/                      # 로컬 서버 데이터 (db.json 자동 생성, gitignore)
├── screenshots/               # 브라우저 테스트 스크린샷
└── README.md
```

---

## 2. 빠른 시작 (로컬 실행)

**Node.js 18 이상**만 있으면 됩니다. 별도 패키지 설치가 필요 없습니다.

```bash
cd sports-festival-scoreboard
node server.js          # 또는 npm start
# → http://localhost:3000
```

- 데이터는 `data/db.json` 에 저장됩니다(원자적 쓰기, 서버 재시작 후에도 유지).
- 포트 변경: `PORT=8080 node server.js`
- 데이터 파일 위치 변경: `DATA_FILE=/path/to/db.json node server.js`
- 같은 Wi-Fi(학교 내부망)의 폰으로 접속하려면 PC의 내부 IP로 접속하세요: `http://<PC의 IP>:3000`
  (예: `http://192.168.0.10:3000`)

### 기본 계정

| 구분 | 이름 | 비밀번호 | 비고 |
| --- | --- | --- | --- |
| 총괄 관리자 | `최성령` | `1234` | 관리자 이름·비밀번호는 [설정·초기화·CSV]에서 변경 가능 |
| 교사 | `김민수` · `이지영` · `박서준` · `최유진` | `1234` | 관리자 화면에서 추가/삭제 가능 |
| 새 교사 | 아무 이름 | `1234` | 등록되지 않은 새 이름도 `1234`로 로그인하면 자동 등록 |
| 점수판 열람 | — | 로그인 불필요 | 로그인 화면의 **“로그인 없이 실시간 점수판 보기”** |

### 기본 시드 데이터

- 1~3학년 × 각 6반 (18개 반)
- 종목 5개
  | 종목 | 입력 방식 | 배점 | 대상 |
  | --- | --- | --- | --- |
  | 50m 달리기 | 순위 + 직접 병행 | 1등 10 · 2등 8 · 3등 6 · 4등 4 · 5등 2 · 6등 1 | 1~3학년 |
  | 줄넘기 | 순위형(자동배점) | 동일 | 1~3학년 |
  | 피구 | 순위 + 직접 병행 | 동일 | 1~3학년 |
  | 이어달리기 | 순위형(자동배점) | 동일 | 1~3학년 |
  | 응원·질서 점수 | 직접입력형 | 직접 가점 | 1~3학년 |

---

## 3. 화면 및 기능

### 3.1 로그인 (`#/login`)

- **교사 로그인**: 이름(등록된 교사 또는 새 이름) + 비밀번호. 기존 교사 목록은 이름 입력란에 자동완성으로 표시됩니다.
- **총괄 관리자 로그인**: `최성령` / `1234`
- **로그인 없이 실시간 점수판 보기**: 버튼 한 번으로 `#/scoreboard` 진입

### 3.2 실시간 점수판 (`#/scoreboard`)

- **학년 탭** (1학년 / 2학년 / 3학년 …)
- **1·2·3위 강조 순위 카드** — 금·은·동 테마 카드에 반 이름과 총점
- **실시간 점수 막대 그래프** — 순위순, 1~3위 색상 강조, 값 변경 시 부드럽게 애니메이션
- **종목별 세부 점수표** — 반별 순위·배점·직접 점수·합계 (종목 입력 방식에 맞는 열만 표시)
- **최근 입력 로그** — “방금 전 · 김민수 선생님 입력 / 50m 달리기 · 1학년 1반 · 1등(10점) · 가산점 +2점”
- **실시간 갱신** — 로컬 모드 SSE 즉시 푸시(+3초 폴링 보조), Supabase 모드는 Realtime 구독(+3초 폴링)
- **전광판 전체화면** — 버튼 한 번으로 다크 테마 대형 전광판 모드, 전체화면에서 **학년 자동 전환**(8초 간격) 켜기/끄기

### 3.3 교사 점수 입력 (`#/teacher`)

1. **학년 선택** → 2. **종목 선택**(종목별 입력 방식 배지 표시)
3. 선택한 종목의 입력 화면
   - **순위 입력 모드**: 1등~N등(배점표 개수만큼) 드롭다운으로 반을 고르면 배점표에 따라 점수가 자동 계산됩니다.
     - 한 반이 두 순위에 중복 지정되지 않도록 다른 순위에 있던 반을 고르면 자동으로 이동합니다.
   - **직접 점수 입력 모드**: 반별 `−` / 숫자 입력 / `+` 스테퍼 (정수 −99~99, 음수 가감점 허용)
   - **순위 + 직접 병행형**: 한 화면에서 두 가지를 함께 입력하고 **[저장하기]** 로 한 번에 저장
   - 저장 즉시 점수판·다른 교사 화면에 실시간 반영, 하단 저장 바에 “N개 반 변경 사항” 표시
   - 저장하지 않고 학년·종목을 바꾸려 하면 확인 대화상자가 뜹니다.

### 3.4 총괄 관리자 (`#/admin`)

| 탭 | 기능 |
| --- | --- |
| **학년·반 관리** | 학년 추가/이름 변경/삭제, 반 추가/이름 변경/삭제 (기본 1~3학년 × 6반, 자유롭게 증감) |
| **종목 관리** | 종목 추가/수정/삭제 — 종목명, 대상 학년(복수 선택), 입력 방식(순위+직접 병행 / 순위형 / 직접입력형), **순위별 배점표**(행 추가·삭제), 직접 점수 이름(가산점·참여점수 등) |
| **교사 관리** | 교사 추가(기본 비밀번호 1234), 이름 변경, 비밀번호 1234로 초기화, 삭제 |
| **설정·초기화·CSV** | 대회명·학교 표기·관리자 이름/비밀번호 변경, **전체 점수 초기화**(학년·반·종목·교사 설정 유지), **CSV 내보내기** |

### 3.5 점수 계산 규칙

- 반별 점수 = Σ(종목 점수)
  - 순위 점수 = 종목 배점표의 `[순위-1]` 값 (배점표를 나중에 바꾸면 저장된 순위에도 새 배점이 적용)
  - 직접 점수 = 교사가 입력한 가감점
  - 입력 방식이 `순위형`이면 직접 점수 무시, `직접입력형`이면 순위 무시
- 학년 순위: 총점 내림차순, **동점은 공동 순위**(예: 1, 1, 3). 총점이 같으면 반 이름 순
- 모든 점수·순위는 원시 데이터(순위, 직접 점수)에서 실시간 계산되므로 화면과 CSV가 항상 일치합니다.

### 3.6 CSV 형식

UTF-8 BOM 포함(엑셀에서 한글 깨짐 없음).

- 상단 블록: `학년, 반, [종목1], [종목2], …, 총점, 학년 순위`
- 하단 `[상세]` 블록: `학년, 종목, 반, 순위, 순위점수, 직접점수, 종목합계`

---

## 4. 데이터 모드 3가지

`public/config.js` 의 `dataMode` 로 결정되며, 기본 `auto` 는 아래 순서로 자동 감지합니다.

| 모드 | 언제 | 동작 |
| --- | --- | --- |
| `local` | `node server.js` 로 실행했을 때 (기본) | 같은 서버의 REST API + **SSE 실시간** + `data/db.json` 영속화 |
| `supabase` | `config.js` 에 `supabaseUrl`·`supabaseAnonKey` 가 있을 때 (Vercel 배포) | Supabase REST/RPC + Realtime 구독 + 3초 폴링 |
| `demo` | 위 서버/설정이 없을 때 (정적 호스팅 미리보기 등) | 브라우저 `localStorage` + `BroadcastChannel`(탭 간 실시간 동기화). **체험용** — 브라우저마다 데이터가 따로 저장됩니다 |

```js
// public/config.js
window.APP_CONFIG = {
  dataMode: 'auto',            // 'auto' | 'local' | 'supabase' | 'demo'
  supabaseUrl: '',
  supabaseAnonKey: ''
};
```

---

## 5. Vercel + Supabase 무료 배포 가이드

준비물: GitHub 계정, [vercel.com](https://vercel.com) 계정, [supabase.com](https://supabase.com) 계정 (모두 무료 플랜으로 충분)

### 1단계 — Supabase 프로젝트 만들기

1. supabase.com → **New project** (리전: Northeast Asia (Seoul) 권장, 무료 플랜)
2. 프로젝트가 준비되면 왼쪽 메뉴 **SQL Editor** → **New query**
3. 이 저장소의 `supabase_schema.sql` **전체 내용을 붙여넣고 Run**
   - 테이블(`settings`, `grades`, `classes`, `events`, `teachers`, `scores`, `logs`), RLS 정책, 공개 뷰, RPC 함수(로그인·교사 관리·설정), Realtime 발행 등록, 기본 시드(1~3학년×6반·종목 5개·교사 4명)가 한 번에 만들어집니다.
   - 여러 번 실행해도 안전합니다(idempotent).

### 2단계 — Supabase 연결 정보 복사

- **Project Settings → API**
  - `Project URL` → `SUPABASE_URL`
  - `Project API keys → anon public` → `SUPABASE_ANON_KEY`
  - ⚠️ `service_role` 키는 절대 사용하지 마세요.

### 3단계 — 코드 올리기 (GitHub)

```bash
cd sports-festival-scoreboard
git init
git add .
git commit -m "체육대회 실시간 점수판"
git branch -M main
git remote add origin https://github.com/<본인계정>/sports-festival-scoreboard.git
git push -u origin main
```

(`.gitignore` 에 `data/*.json` 이 포함되어 로컬 점수 데이터는 올라가지 않습니다.)

### 4단계 — Vercel 프로젝트 만들기

1. vercel.com → **Add New… → Project** → 위 GitHub 저장소 **Import**
2. 설정은 `vercel.json` 이 자동 처리합니다 (Framework: Other, Build Command `node scripts/inject-config.mjs`, Output Directory `public`).
3. **Environment Variables** 에 아래 2개 추가:
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
4. **Deploy** → 완료되면 `https://<프로젝트>.vercel.app` 주소가 나옵니다.

> 빌드 단계에서 `scripts/inject-config.mjs` 가 환경변수를 읽어 `public/config.js` 를 자동 생성하므로,
> 프론트엔드가 자동으로 `supabase` 모드로 동작합니다. (환경변수를 바꾸면 Redeploy만 하면 됩니다.)

### 5단계 — 배포 후 확인 체크리스트

- [ ] 로그인 화면 하단에 “Supabase 실시간 연결” 표시
- [ ] `최성령 / 1234` 관리자 로그인 → 학년·반/종목/교사 화면 정상 표시
- [ ] `김민수 / 1234` 교사 로그인 → 점수 입력·저장
- [ ] 다른 기기(폰)에서 `#/scoreboard` 를 열어두고 점수 저장 시 **새로고침 없이** 반영되는지 확인
- [ ] 관리자 → 설정·초기화·CSV 에서 CSV 다운로드 확인
- [ ] 관리자 → 설정·초기화·CSV 에서 **관리자 비밀번호 변경** 권장

### 운영 메모

- **무료 플랜 휴면**: Supabase 무료 프로젝트는 일정 기간 미사용 시 일시정지(paused)될 수 있습니다.
  행사 당일 아침에 사이트를 한 번 열어 깨워 두세요.
- **Realtime**: `supabase_schema.sql` 에서 `scores`·`logs` 등 테이블을 `supabase_realtime` 발행에 추가합니다.
  혹시 구독이 안 되면 3초 폴링이 자동으로 보완하므로 화면은 계속 갱신됩니다.
  (Supabase 대시보드 → Database → Publications 에서도 확인 가능)
- **행사 끝난 뒤**: 관리자 → 점수 초기화, 또는 Supabase 테이블 비우기. 다음 해에 재사용할 수 있습니다.

### 보안 참고 (학교 내부 행사 용도)

- 점수판은 학생·학부모 누구나 볼 수 있어야 하므로 **읽기는 완전 공개**입니다.
- Supabase 모드에서 `grades`·`classes`·`events`·`scores`·`logs` 는 anon 키로 쓰기도 허용됩니다
  (로그인은 클라이언트 측 이름/비밀번호 확인 방식). 링크를 아는 사람이 점수를 수정할 수 있으므로
  **외부에 공개되지 않는 학교 행사용**으로 사용하세요. 엄격한 보안이 필요하면 Supabase Auth + 쓰기 RPC로 확장하세요.
- `settings`(관리자 비밀번호)와 `teachers`(교사 비밀번호) 테이블은 익명 직접 접근이 차단되어 있고,
  뷰(`settings_public`, `teachers_public`)와 `security definer` RPC(`app_login`, `app_teacher_save`, `app_teacher_delete`, `app_admin_update_settings`)로만 다뤄집니다.
- 같은 이유로 공개 상태(`/api/state`)에는 비밀번호가 절대 포함되지 않습니다.
- 로컬 서버는 토큰 기반 세션을 메모리에만 보관합니다(서버 재시작 시 다시 로그인 필요).

---

## 6. API 요약 (로컬 서버)

| 메서드 | 경로 | 권한 | 설명 |
| --- | --- | --- | --- |
| GET | `/api/state` | 공개 | 전체 상태(비밀번호 제외) |
| GET | `/api/events` | 공개 | **SSE 스트림** — 변경 시 `event: state` 푸시, 15초 하트비트 |
| POST | `/api/login` | 공개 | `{name, password, role}` → `{token, user}` (새 교사 이름+1234 자동 등록) |
| POST | `/api/logout` | 토큰 | 세션 종료 |
| PUT | `/api/scores` | 교사/관리자 | `{eventId, gradeId, items:[{classId, rank, direct}]}` — 해당 종목·학년 세트 전체 저장 |
| PUT | `/api/admin/settings` | 관리자 | 대회명·학교명·관리자 이름/비밀번호 |
| POST/PUT/DELETE | `/api/admin/grades[/:id]` | 관리자 | 학년 관리 |
| POST/PUT/DELETE | `/api/admin/classes[/:id]` | 관리자 | 반 관리 |
| POST/PUT/DELETE | `/api/admin/events[/:id]` | 관리자 | 종목 관리 |
| POST/PUT/DELETE | `/api/admin/teachers[/:id]` | 관리자 | 교사 관리 |
| POST | `/api/admin/reset` | 관리자 | 점수·기록 초기화 |
| GET | `/api/export.csv` | 공개 | CSV 다운로드 (UTF-8 BOM) |

SSE 이벤트 예: `event: state` + `data: { ...전체 상태 JSON... }`

---

## 7. 테스트

```bash
npm test        # node scripts/smoke-test.mjs
```

임시 데이터 파일로 서버를 띄워 **86개 항목**을 검증하고 서버를 자동 종료합니다.

- 시드 상태 / 정적 파일
- 로그인·권한(관리자·교사·새 이름 자동등록·토큰 없음/권한 없음 차단)
- SSE 초기 이벤트 + 점수 저장 후 푸시 수신
- 순위+직접 점수 저장, 검증 오류(중복 순위·범위 초과·다른 학년 반), 직접입력형/순위형 저장
- 학년별 합산·공동 순위 계산
- 학년·반·종목·교사 CRUD 및 삭제 연쇄 정리
- CSV 내용·BOM
- JSON 영속화(서버 재시작 후 유지)
- 점수 초기화, SPA 폴백

### 브라우저 실제 테스트 결과 (2026-12-19)

브라우저 자동화 도구로 실제 Chromium 세션에서 아래 흐름을 검증했습니다.
(원격 브라우저는 개발 PC의 `localhost` 에 접근할 수 없어, 동일한 프론트엔드를 정적 체험(데모) 모드로
호스팅한 임시 미리보기 URL에서 UI 흐름을 확인했고, 로컬 Node 서버(API·SSE·영속화)는 위 `npm test` 와
실제 서버 기동으로 검증했습니다.)

| # | 검증 항목 | 결과 | 스크린샷 |
| --- | --- | --- | --- |
| 1 | 로그인 화면 렌더링 | ✅ | `screenshots/01-로그인화면.png` |
| 2 | 관리자(`최성령`/`1234`) 로그인 → 학년·반 / 종목 / 교사 관리 화면 | ✅ | `02-관리자-학년반관리.png`, `02b-관리자-종목관리.png`, `02c-관리자-교사관리.png`, `02d-관리자-종목추가-모달.png` |
| 3 | 교사(`김민수`/`1234`) 로그인 → 1학년 50m 달리기 순위(1등 1반·2등 2반·3등 3반) + 직접 가산점(1반 +2, 2반 +1, 3반 −1) 입력 후 저장 | ✅ | `03-교사-순위및직접점수-입력.png`, `03b-교사-직접점수-입력.png`, `03c-교사-저장완료.png` |
| 4 | 점수판에 즉시 반영: 1반 12점(10+2) 1위, 2반 9점(8+1) 2위, 3반 5점(6−1) 3위, 최근 입력 로그 표시 | ✅ | `04-실시간점수판-반영확인.png` |
| 5 | 다른 탭에서 응원·질서 점수 1반 +3 저장 → 열려 있던 점수판 탭이 **새로고침 없이** 1반 15점·로그 “방금 전”으로 갱신 | ✅ | `05-실시간반영-다른탭에서입력.png` |
| 6 | 전광판 전체화면(다크 테마·학년 자동 전환) 토글 | ✅ | `06-전광판-전체화면.png` |

> 스크린샷 원본은 `browser/` 폴더에도 있으며(48시간 후 자동 정리), 위 표의 파일은 저장소 `screenshots/` 에 보관됩니다.

---

## 8. 문제 해결

| 증상 | 해결 |
| --- | --- |
| “서버에 연결할 수 없습니다” | `node server.js` 가 실행 중인지, 같은 Wi-Fi인지 확인. 폰에서는 `localhost` 대신 PC 내부 IP 사용 |
| 점수판 숫자가 안 바뀜 | 상단 “실시간/체험 모드” 배지 확인. `demo` 모드면 탭/브라우저마다 데이터가 따로 저장됨 |
| Supabase 배포 후 로그인이 안 됨 | `supabase_schema.sql` 을 실제로 실행했는지, Vercel 환경변수 `SUPABASE_URL`·`SUPABASE_ANON_KEY` 와 Redeploy 확인 |
| Supabase에서 새 교사 자동 등록이 안 됨 | `app_login` 함수 실행 권한(`grant execute … to anon`) 확인 — 스키마를 다시 실행하면 복구됨 |
| 잠금/비밀번호 분실 | 관리자 이름·비밀번호 기본값은 `최성령`/`1234`(Supabase SQL로 복구: `update settings set admin_password='1234' where id=1;`). 교사는 관리자 화면에서 “비밀번호 1234로 초기화” |
| 행사 중 실수로 점수 초기화 | 되돌릴 수 없으므로 행사 전후로 CSV 백업 권장 |

---

## 9. 디자인 메모

- 로그인 화면은 참고 사이트(`sports-festival-game-point.vercel.app/login`)처럼 짙은 남색 대각선 패턴 배경 + 흰 카드 구성
- 폰트: Pretendard / Apple SD Gothic Neo / Noto Sans KR / Malgun Gothic (시스템 폰트 스택, 외부 폰트 요청 없음)
- 접근성: 버튼 최소 44px 터치 영역, 대비 4.5:1 이상, `aria-*` 레이블, 키보드 포커스 링
- 전광판 모드: 다크 배경 + 큰 글자, 전체화면(Fullscreen API, 지원하지 않는 환경에서는 화면 모드만 전환)
