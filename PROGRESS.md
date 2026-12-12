# SayAndKeep 진행 기록

Tim은 이 프로젝트를 두 곳에서 Claude와 함께 작업한다.

- **Claude Duet** (클라우드): GitHub에서 이 저장소를 받아 고치고 올린다.
- **Mac Mini의 Claude 앱 (Code)**: Mac의 이 저장소 폴더와 Work 드라이브 파일로 작업한다.

두 곳은 서로의 대화를 보지 못한다. 그래서 이 파일이 둘 사이의 공통 기록이다.

## 이 파일 쓰는 법

1. **시작할 때:** `git pull` 후 이 파일의 "지금 열려 있는 일"과 맨 위 기록 몇 개를 먼저 읽는다.
2. **끝날 때:** "작업 기록" 맨 위에 날짜 항목을 하나 더한다. 형식은 아래와 같다.
   - `### 2026-12-12 · Duet` (또는 `· Mac`) 제목
   - 한 일 (무엇을, 왜), 사이트(main)에 올렸는지, 남은 일
3. "지금 열려 있는 일"을 고친다. 끝난 것은 지우고, 새로 생긴 것은 더한다.
4. 커밋하고 GitHub에 올린다 (`git push`). 이 파일만 바꾼 커밋은 사이트 동작에 영향이 없다.

자세한 설계와 결정(DEC-번호)은 Work 드라이브 `60_Vault/YouTubeStudioBiz`에 있다. 이 파일은 "어디까지 했나"만 짧게 적는다.

## 지금 열려 있는 일

- **Google 포토 가져오기 시험 (Tim):** 아이폰에서 영상 올리기 화면 링크 끝에 `?gphotos=on`을 붙여 열고 시험. 버튼은 그 폰에서만 보인다.
- **안드로이드 사진 선택 창:** 고르기 버튼이 `video/*,image/*`만 받게 바꿨다. 안드로이드에서 Google 포토가 들어 있는 사진 선택 창이 열리는지 실제 기기로 아직 확인 안 함.
- **Google 심사:** 지금은 "테스트" 상태라 테스트 사용자만 로그인된다. 정식 심사에 개인정보처리방침 페이지가 필요한데 사이트에 아직 없다. 심사가 끝나면 Vercel에 `GOOGLE_PHOTOS_OPEN=all`을 넣어 모든 손님에게 버튼을 보인다.
- **Google 포토 영상의 한계:** 장면 고르기([여기부터]/[여기까지])를 거치지 않고 바로 목록에 들어간다. Google이 주는 파일은 원본이 아니라 고화질 변환본(`=dv`). 가져오기가 5분(서버 함수 한도 300초)을 넘는 아주 긴 영상은 실패할 수 있다. Google 영상은 길이 검사도 아직 없다.
- **남아 있는 브랜치:** `claude/clip-upload-fix`, `claude/google-photos`는 main에 모두 들어갔다. 지워도 된다. `seven-steps`, `v4-look-flow`는 예전 작업 브랜치.

## 작업 기록 (최신이 위)

### 2026-12-12 · Duet — 진행 기록 파일 만들기
- 이 파일(`PROGRESS.md`)을 만들고, `CLAUDE.md`가 이 파일을 자동으로 읽게 연결했다. Duet과 Mac 앱이 서로 한 일을 알기 위해서.

### 2026-12-12 · Duet — ③ 영상 편집 업로드 고치기 ("세 서비스 손님처럼 점검하기")
- **아이폰 영상 업로드가 멈추던 문제:** 원인은 R2 조각 업로드 링크에 빈 파일 기준 체크섬(`x-amz-checksum-crc32`)이 들어간 것. 새 AWS SDK가 기본으로 넣는다. `src/lib/r2.ts`에서 `requestChecksumCalculation`/`responseChecksumValidation`을 `WHEN_REQUIRED`로 바꿔 해결 (89b7d98). R2 버킷 CORS는 이미 맞게 들어 있었다 (Tim 확인).
- 업로드가 실패하면 서버 기록에 이유가 남고, 고르기 화면에 "영상 N개가 올라가지 않았어요"와 파일 목록이 나온다 (06f0635).
- **업로드 화면 먼저 (Tim이 1번 선택):** ✓ 뒤에 "영상을 올리고 있어요" 큰 진행 화면, 다 올라가면 장면 고르기가 저절로 열린다. 고르기 버튼 아래 "✓는 한 번만 누르세요" 안내 (e1fc00a).
- **Google 포토에서 가져오기:** 아이폰 Safari 기본 고르기 창에서 Google 포토로 고르면 파일이 사이트에 오지 않는다. Google Photos Picker API로 버튼을 만들었다 (f2c0c85). `src/lib/googlePhotos.ts`, `/api/google-photos/start`·`callback`, `/api/p/[token]/google`, `src/components/v9/GooglePhotos.tsx`, `r2PutStream`. Tim이 Google Cloud 프로젝트·OAuth를 등록했고 Vercel production에 `GOOGLE_PHOTOS_CLIENT_ID`/`GOOGLE_PHOTOS_CLIENT_SECRET`이 있다. 버튼은 `GOOGLE_PHOTOS_OPEN=all`이거나 `?gphotos=on`을 한 번 연 폰에서만 보인다.
- 모두 Tim의 승인으로 main에 올렸고 Vercel 배포 완료.

### 2026-12-12 · 코드 정리 (git 기록)
- 이야기 화면을 단계별 파일로 나눔, 예전(non-v4) 화면 제거, 안 쓰는 CSS 정리, 내 영상 [지우기] (2695151 ~ f38fed1).

### 2026-12-11 · 첫 화면이 세 서비스로
- 첫 화면에 세 카드: 이야기 그림 영상 $15 · 내가 말하는 영상 $35 · 영상·사진 편집 $25 (3분 기준, 그다음 분당 $2/$3/$2). `Project.service` = story | talk | clips, 가격표는 `src/lib/services.ts` (bf6dd1b).
- v4 성우 내레이션을 Typecast API로 자동 첫 녹음 (2dabe73), 내 영상 화면, 한 단계 대본 흐름, 그림 규칙 v1.2 등.

### 2026-12-10 · Mac — ③ 영상·사진 편집 서비스 공개
- Mac Mini Code 세션에서 단계 V0~V7로 진행: V0 준비, V1 고르기·업로드·물음, V2 보기, V3 편집 목록과 초안 렌더, V4 편집 확인 화면, V5 목소리, V6 맞추기·완성, V7 가격·결제. 그날 밤 서비스가 사이트에 열렸다 (Duet 대화에 남은 기록).
- git: R2 업로드(8MB 조각)·장면 고르기·음악만 먼저 (76aab2d, DEC-050/052/053), 완성 분량 가격 최대 20분 (ee603e0, DEC-054), 고르기 요약에서 한 번에 맡기기 (b47a263). 편집 작업은 Mac 워커 `scripts/worker.ts`의 `clipsTick`.

### 2026-12-10 이전
- git 기록(`git log`)과 README의 주차별 기록을 본다.
