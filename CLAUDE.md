# CLAUDE.md — TiL (lessonlog) 인수인계

이 파일은 Claude Code가 세션 시작 때 자동으로 읽는다. 이 프로젝트를 이어서 유지보수·개선할 때 먼저 이 문서를 기준으로 삼는다.
사용자 소개·기능 설명은 `README.md`, 이 문서는 작업 규칙과 현재 상태 중심이다.

## 한 줄 요약

TiL(Today I Learned)은 일과 중 배운 것을 한 줄씩 적고 주 1회 노트를 통째로 복사해 AI와 회고하는 **개인용 PWA 메모앱**.
빌드 도구 없는 순수 HTML/CSS/ES 모듈. 프론트는 GitHub Pages, 동기화는 Supabase RPC.

- 서비스: https://dudals52011.github.io/lessonlog/
- 저장소: `dudals52011/lessonlog` (기본 브랜치 `main`)
- 사용자와는 **한국어**로 대화한다. 커밋 메시지도 한국어.

## 작업 흐름 (지금까지의 관례)

1. 작업 브랜치에서 수정 → `npm test` 통과 확인 → 브라우저로 직접 띄워 스크린샷 확인.
2. 커밋 후 작업 브랜치 push, 그리고 사용자가 원하면 `main`으로 fast-forward 머지해 push (`git merge --ff-only`). main에 push = 즉시 배포.
3. **앱 셸 파일(index.html, styles.css, src/**, manifest, icons)을 바꾸면 `sw.js`의 `CACHE` 버전을 반드시 올린다.** 안 올리면 설치된 앱이 갱신되지 않는다. 새 JS 파일을 추가하면 `sw.js`의 `SHELL` 목록에도 넣는다.
4. PR은 사용자가 요청할 때만 만든다. 지금까지는 PR 없이 main으로 직접 머지해 왔다.

## 명령

```bash
npm test                                          # node:test 단위 테스트 (현재 56개, 전부 통과)
python3 -m http.server 4173 --bind 127.0.0.1      # 로컬 실행 (npm run serve와 동일)
```

- 브라우저 확인은 Playwright + Chromium으로 했다 (원격 환경: `/opt/node22/lib/node_modules/playwright`, 브라우저는 `/opt/pw-browsers`).
- 테스트용 데이터는 `localStorage`의 `lessonlog:v1` 키에 상태 JSON을 `addInitScript`로 심고, Supabase 요청(`*.supabase.co`)은 `route`로 abort 하면 오프라인 상태로 화면을 확인할 수 있다.
- 로컬 http.server는 세션 중에 종종 죽는다. 스크린샷이 빈 화면이거나 `localStorage` 접근 오류가 나면 서버부터 다시 띄운다.

## 구조

```
index.html             화면 마크업 (화면별 <section class="screen">, 앱 본체 #screen-app)
styles.css             전체 스타일. :root 토큰 → 모바일 기본 → @media (min-width: 768px) 데스크톱
src/app.js             화면 컨트롤러: 렌더링·이벤트·팝오버/다이얼로그/토스트·활동 대시보드·설정
src/editor.js          라이브 마크다운 입력창 (contenteditable)
src/store.js           localStorage 저장 (키 lessonlog:v1 — 바꾸면 기존 사용자 데이터 유실)
src/sync.js            Supabase RPC + 동기화 루프
src/config.js          Supabase URL/anon 키, APP_VERSION, WIDE_BREAKPOINT(768), TOAST_MS
src/core/              순수 로직 (DOM 없음, 전부 테스트 대상)
  model.js             상태 연산: 노트/메모 추가·수정·삭제·복원, 정렬, 병합(LWW), pending
  dates.js             날짜 키·표기 (로컬 시간 기준)
  copy.js              노트 → 복사용 마크다운
  code.js              동기화 코드 생성·정규화 (24자, 혼동 문자 제외)
  markdown.js          메모 렌더링용 파서 + 입력창용 토큰화(원문 보존)
  stats.js             활동 대시보드 통계 (일별 개수, 4단계 레벨, 히트맵 격자, 연속 기록)
sw.js                  서비스워커: 앱 셸 캐시 우선 + 백그라운드 갱신
supabase/migrations/   DB 스키마 (RLS 잠금 + SECURITY DEFINER 함수)
test/                  node:test 단위 테스트
icons/                 TiL 아이콘 3종 (Playwright로 HTML을 렌더해 생성)
```

규칙: **상태는 `core/model.js` 연산으로만 바꾸고**, 바꾼 뒤 `commit()`(save → renderAll → sync.schedule) 순서를 지킨다. 새 순수 로직은 `src/core/`에 두고 테스트를 붙인다.

## 데이터와 동기화

- 계정·비밀번호 없음. **24자 동기화 코드 하나가 워크스페이스**. 서버엔 코드의 SHA-256 해시만 저장되므로 코드를 잃으면 복구 불가 (설계상 의도). 사용자는 기기의 설정 → "내 동기화 코드"에서 확인.
- 테이블은 RLS로 잠겨 있고 `ws_create / ws_exists / sync_push / sync_pull` 함수로만 접근.
- 병합은 항목 단위 LWW(`updated_at`이 늦은 쪽 승), 삭제는 소프트 삭제(`deleted_at`).
- Supabase 프로젝트 `lessonlog` (ref `aaqzmcybzlxjbogxaxxa`, 서울). anon 키는 공개용이라 `config.js`에 있어도 된다. 스키마 변경은 마이그레이션 추가 후 `supabase db push` (사용자 계정 필요).

## 현재 기능 상태

- **디자인**: Claude Design 핸드오프의 컨셉 1c "터미널/로그". 다크 전용. 색은 토큰만 사용 (배경 `#14161A`, 본문 `#DDE3EA`, 강조 `#7FD1A4`, 위험 `#F08A8A`). 폰트 JetBrains Mono(시각·날짜·바 제목) + Noto Sans KR(본문). 라이트 모드 없음.
- **노트 화면**: `── 09-11 THU` 로그 구분선, 모노폭 시각. 최근 메모가 입력창 바로 위에 붙도록 아래 기준 정렬, 키보드가 올라와도 맨 아래 유지.
- **입력창** (`src/editor.js`): 타이핑하는 대로 마크다운 서식이 입혀지는 라이브 에디터. 기호는 흐리게 남김(원문 보존). 데스크톱 Enter=전송/Shift+Enter=줄바꿈, 모바일 Enter=줄바꿈. 목록 마커 이어쓰기, Cmd/Ctrl+B·I·E, Undo/Redo, 붙여넣기는 평문. 입력 글자 16px(iOS 자동 확대 방지, 뷰포트에도 `maximum-scale=1`).
- **메모 표시**: 마크다운 렌더링(굵게·기울임·취소·코드·링크·URL·목록·체크박스·제목·인용·코드 블록). 텍스트는 전부 textContent — innerHTML에 사용자 텍스트를 넣지 않는다.
- **노트 목록**: 마지막으로 메모를 적은 시각 내림차순(메모 없으면 만든 시각). 열기만 해선 순서 안 바뀜. 앱 재실행 시엔 마지막으로 연 노트(`homeNoteId`)를 연다.
- **활동 대시보드**: 노트 목록 ▦(모바일) / 사이드바 하단 "활동"(데스크톱). 요약 타일 4개 + 최근 5주 달력형 잔디(열=요일, 행=주, 칸에 날짜). 칸 색은 최대치 기준 4단계.
- **아이콘 버튼**: 터치 영역 44px, 글리프 22px.
- **이름/로고**: "TiL". 저장소명·localStorage 키·캐시 접두사는 기존 데이터 보존을 위해 `lessonlog` 유지.

## 알려진 함정 (이미 한 번씩 밟은 것들)

- **한글 IME**: 에디터는 조합 중(`compositionstart`~`compositionend`)에 다시 그리지 않는다. 조합 중 DOM을 건드리면 글자가 깨진다. 플레이스홀더(`is-empty`)만 조합 중에도 따로 갱신한다. 에디터를 고치면 반드시 IME 시나리오(조합 시작·조합 중 삭제·조합 끝)를 확인할 것. 실기기(아이폰 한글 키보드) 확인이 가장 확실하다.
- **에디터 DOM 구조**: 줄마다 `<div class="ln">`, 빈 줄은 `<br>`만. `serialize()`와 `setSelection()`이 이 구조를 전제로 한다.
- **CSS 클래스 충돌**: 전역 `.done`(제목 "완료" 버튼)과 겹쳐 사고가 났었다. 에디터/마크다운 쪽 클래스는 `task-done`, `md-done`처럼 접두사를 붙인다.
- **숨겨진 요소 측정**: 화면이 hidden일 때 `scrollHeight`가 0이라 높이 계산이 깨진다. 표시 후에 계산할 것.
- **정렬 규칙**: `liveNotes()`(목록 순서)와 `homeNoteId()`(재실행 시 열 노트)는 기준이 다르다. 합치지 말 것.
- **SW 캐시**: 버전 안 올리면 "고쳤는데 안 바뀌었다"는 제보가 온다.

## 버전 현황 (이 문서 작성 시점)

| 항목 | 값 |
|---|---|
| `sw.js` CACHE | `lessonlog-v15` — 다음 배포 시 v16 |
| `APP_VERSION` | `0.1.0` (아직 올린 적 없음) |
| 테스트 | 56개 통과 |
| 최신 커밋 | `b542541` 잔디를 최근 5주 달력 배치로 |

## 다음에 할 만한 것 (사용자가 언급했거나 열어 둔 것)

- 잔디 기간: 지금은 최근 5주. 늘리려면 `renderStats()`의 `weeks: 5`만 바꾸면 되지만, 한 달 이상이면 예전처럼 가로 스크롤형(열=주)이 더 자연스럽다.
- 라이트 모드: 토큰 구조라 `prefers-color-scheme` 대응을 짧게 추가할 수 있음 (요청 전엔 하지 않음).
- `APP_VERSION` 올리기, 설정 화면에 변경 이력 표시 등은 미정.
