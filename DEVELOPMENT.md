# 개발 안내

플레이 방법은 [README.md](README.md). Vite + TypeScript + Canvas + WebAudio로 만들고, 온라인 기능(계정, 주간 순위, 맵 공유)은 Convex를 씁니다. 온라인 주소 없이 빌드해도 나머지는 모두 동작합니다.

배포: 프런트엔드는 Vercel(<https://apt-jump-wine.vercel.app>), 백엔드는 Convex production. Patch 공개는 이전 계획이며 지금은 진행하지 않습니다.

## 실행

```sh
npm install
npm run dev -- --host 127.0.0.1 --port 7622 --strictPort
npm test
npm run build      # 타입체크 + dist/
pch check dist     # Patch 헤드리스 검사 (로그인 불필요)
```

`/?patch-test=1`은 게임을 실제로 자동 플레이하며 콘솔에 `pass <check>`를 출력합니다. 이 모드는 사람 입력을 무시하고 기록을 저장하지 않습니다. 검사 목록은 `patch-recipe.draft.json`(초안)에 있습니다.

## 유저 맵

타이틀 → 유저 맵에서 만들고, 저장하고, 테스트하고, JSON 파일로 주고받습니다. 단위는 8px이며 스키마와 제한은 `src/maps.ts`의 `LIMITS`에 있습니다. 맵 점수는 무한 모드 기록·주간 순위와 섞이지 않습니다.

## 구역 (무한 모드)

- 계약: `src/progression.ts`의 `districtAt(distance)`가 400m마다 구역(주택가·공사장·네온 상가·강변·초고층)과 목표·팔레트(`#rrggbb`)를 정합니다.
- `Game.district` / `Game.districtGoal`: 구역에 들어설 때의 집계를 기준으로 목표를 세고, 달성하면 보상을 한 번만 더합니다. 기존 미션·아이템은 그대로이며 편집 맵에는 구역이 없습니다.
- `Renderer`: 구역별 하늘·실루엣·건물 외벽·옥상 장식. 배경은 현재 구역과 사라지는 구역 2개만, 건물 그림은 80개까지만 보관합니다. `low` 품질은 배경 층과 장식을 줄이고 전환 페이드를 생략합니다.
- 구역 안내(`#district`)는 DOM HUD의 점수 아래에 system sans-serif 13~14px 세 줄(구역·다음 거리·목표)로 표시합니다. 편집 맵, 일시정지·결과·메뉴에서는 숨깁니다.
- `world.ts`의 `PROFILES`: 주택가 넓은 옥상, 공사장 도로·비계 비중, 네온 방해꾼, 강변 먼 틈·낮은 고저차·빨랫줄, 초고층 고저차·물탱크. 구역 후반(50~85%)은 압박, 마지막 15%는 회복(새 도로 없음), 2회차부터 소폭 상승(상한). 틈은 점프 도달거리의 0.88 이하(최소 틈 26px·도로 위 70px은 유지), 착지·도움닫기 구간과 아이템 희귀도는 그대로.
- 구역 보너스와 생성 변화 때문에 `SIM_VERSION` 4, 착지 직전 입력 처리 변경으로 5.
- 점프 입력: 공중점프가 가능하면 바로 뜁니다. 착지가 `LAND_WAIT`(2스텝, 약 17ms) 안일 때만 착지 점프로 미룹니다. 공중점프가 없을 때의 입력 버퍼(`BUFFER` 110ms)는 그대로입니다.

## 공개 맵 시간 순위 (`convex/maptimes.ts`, `src/mapreplay.ts`)

- 로그인 뒤 `온라인 게시`한 맵만 공개됩니다(자동 공개 없음). 게스트도 플레이할 수 있고, 기록 등록은 로그인 회원만(정지 계정 거부)입니다. 내 맵 보관함·편집기 테스트는 서버 순위와 무관합니다.
- 서버가 실행을 발급할 때 맵 내용(`bodyId`)을 고정해 그 JSON을 돌려주고, 제출된 입력을 다시 실행해 **골에 도착한 것만** 인정합니다. 시간은 `steps × STEP`(일시정지 제외)이며 클라이언트 시간은 받지 않습니다. 발급 뒤 실제 경과보다 긴 기록, 2시간 지난 실행, 재제출은 거부합니다.
- 맵별 전체 기간, 회원별 최단 하나. 맵 내용이 바뀌면 새 `bodyId`로 순위가 분리되고 이전 본문·기록 행은 남습니다(본문이 계속 쌓임).

- 공유 절차(3.4.0~, `convex/maps.ts`): `shareStart`가 내용을 `mapShares`에만 보관하고, `shareFinish`는 재생해 골에 도착했는지 검증하고 `maps`/`mapBodies`에 한 트랜잭션으로 게시만 합니다(갱신은 그때까지 이전 내용 유지). 이 확인용 판은 `mapTimes`와 `maps.plays`를 바꾸지 않으며(3.6.0~), 둘은 공개 맵을 완주한 판(`maptimes.finish`)에서만 바뀝니다. 내용이 바뀐 갱신은 새 `bodyId`를 만들고, 이전 내용의 기록은 남아 「이전 버전」 기록(`maptimes.versions`)에서 볼 수 있습니다. 예전 방식으로 저장된 제작자의 확인용 행(내용 생성 1초 이내)은 지우지 않고 순위에서만 숨깁니다. 예전 `publish`/`update`는 새로고침 안내로 거부합니다. `rename`은 제목만 바꾸며 내용(`bodyId`)과 기록은 그대로입니다. Convex를 웹보다 먼저(또는 함께) 배포하세요.

### 유저 맵 목록 (3.9.0~)

- 주간 집계: `mapWeeks`(주·맵·시작 수)에 `maptimes.start`/`countStart`가 더합니다. 3.12.0부터 제작자 본인의 시작은 세지 않습니다. BEST!/HOT과 「주간 인기순」은 이번 주 행 기준이며, 이번 주에 아직 시작이 하나도 없으면(월요일 새벽) 지난주 것을 보여 줍니다(`popularWeek`).
- 하루 공유 한도: 새 맵은 하루(KST) 3개까지(`users.mapDay`/`mapsToday`, `shareStart`·`shareSettle`에서 확인). 이미 공유한 맵의 갱신은 세지 않습니다. 남은 수는 `maps.shareQuota`.
- 유저맵 순위(`maps.leaders`): 맵마다 1등(가장 빠른 기록을 먼저 낸 사람)을 세어 많은 순. 1등은 `maps.holderId`에 저장해 두고 기록 확정(`maptimes.settle`)과 내용 갱신 때 다시 계산합니다. 값이 없는 예전 맵은 그 자리에서 계산하며, `maps.backfillHolders`(내부 함수)로 한 번 채웁니다.
- 찾기(`maps.find`): 최근 갱신 순으로 1,000개 안에서 이름·제작자 닉네임 부분 일치와 난이도(`src/maptier.ts`, 카드와 같은 기준)로 걸러 40개씩(`limit`, 최대 200). 결과의 `more`가 참이면 화면의 「다음」이 40개를 더 불러옵니다.
- 좋아요·신고(`maps.like`/`report`/`social`, `mapLikes`/`mapReports`): 로그인한 다른 회원만, 한 사람당 하나. 좋아요는 카드의 ♥, 맵 기록 화면, 공유 맵 완주 직후 결과 화면에서 누릅니다(카드의 `liked`). 신고는 이유(`name` 이름 / `impossible` 깰 수 없음 / `other` 기타)를 고르며 관리자 화면에 이유별 수가 나옵니다. 좋아요 수는 `maps.likes`(「좋아요순」은 `by_likes`). 신고된 맵은 관리자 화면 「신고된 맵」에서 보고 `admin.removeMap`으로 내립니다(관리 기록에 제작자와 맵 이름). 맵을 내리면(`takeDown`) 내용·이번 주 집계·좋아요·신고가 함께 지워지고 시간 기록은 남습니다.
- 하트(3.14.0~): 하트는 그 맵을 한 번이라도 시작한 회원만 누릅니다(`mapPlays`, `maptimes.start`가 기록하며 지우지 않음. 취소는 언제나 가능). 하트가 눌리면 `achievements.awardHearts`가 제작자의 받은 하트(`hearts`: 공유한 맵들의 `likes` 합)와 누른 사람의 보낸 하트(`given`: 지금 하트가 있는 맵 수) 업적을 바로 줍니다. 하트를 취소해도 받은 업적은 그대로입니다. 「하트 순위」는 `maps.leaders({ by: 'hearts' })`(제작자별 하트 합, 누적). 배포 직후 `maps:backfillPlays`(내부 함수)를 한 번 실행해 지난 플레이 기록(`mapTimes`, 하루 안의 `mapRuns`)과 이미 받은 하트의 업적을 채웠습니다.
- 알림(3.15.0~): `notifications` 표, `convex/notifications.ts`의 `notify()`. 하트(맵마다 안 읽은 한 줄로 모음, 자기 맵 하트는 제외), 하트·명예 도전과제와 칭호(`achievements.give`), 주간 보상(`rewards.payWeek`), 관리자 맵 삭제(`admin.removeMap`)가 남깁니다. 사람마다 최근 50개만 두고, 알림 화면을 열면 모두 읽음 처리합니다.
- 주간 하트(3.15.0~): `maps.weekHearts`가 이번 주(`weekStart`)에 생긴 `mapLikes`를 맵 주인별로 셉니다(`leaders({by:'heartsWeek'})`). 월요일 정산 때 1~3위가 `HEART_COINS`를 받고, 1위는 `honor-hearts`를 받습니다. 주간 1~3위는 `honor-podium`, 유저맵 1등 수 1~3위는 `honor-hunter`를 받습니다. `achievements.standings`는 아직 못 받은 명예마다 이번 주 현재 순위를 보여 줍니다.
- 제작자 집계(3.16.0~): `makerStats`(유저맵 1등 수·받은 하트)와 `heartWeeks`(주간 하트)를 `convex/stats.ts`가 그때그때 고칩니다. `maps.refreshHolder`, `like`, 내용 갱신, `takeDown`, 새 공유가 고치는 곳입니다. 순위·명예 진행도는 이 표만 읽습니다. 공유 맵 수는 `achievementCounts`의 `shared-maps` 키에 둡니다. 어긋나면 `maps:rebuildStats`(운영자, 여러 번 돌려도 안전)로 다시 셉니다.
- 알림 추가(3.16.0~): 유저맵 1등을 뺏기면 이전 1등에게(`first`), 관리자가 신고된 맵을 내리면 신고자들에게(`report`) 알림이 갑니다. 매일 04:30(KST) `notifications.prune`이 읽은 지 30일 지난 알림을 지웁니다.
- 상점 확장(3.16.0~): `EFFECTS`(달리기 효과)와 `DECOS`(이름 꾸미기)는 `src/shop.ts`에 있고, 산 것은 코스튬과 같은 `owned`에, 착용은 `users.effect`/`users.deco`에 둡니다. `shopItem(id)`가 셋을 한데 찾습니다. 효과·꾸미기는 각각 20개(4의 배수, 첫 칸은 무료 기본)이고 가격은 한 줄(4개)마다 오르며, `tests/achievements.test.ts`의 상점 검사가 이를 지킵니다. 효과 종류는 steps·dust·ghost·lines·confetti·float이고 꾸미기는 색·빛·그라데이션·두 색 테를 카탈로그 값으로 그립니다(`applyDeco`, CSS 변수). 효과는 `Renderer.drawEffect`가 고정 크기 풀(조각 48개, 잔상 4개)로 그리며 매 프레임 새로 만드는 것이 없고, 낮은 품질에서는 그리지 않습니다.
- 프로필(3.16.0~): 숫자는 3×3(3.17.2~)이고, 역대 최고 점수는 `scores.by_user`, 역대 최고 순위는 끝난 주의 `weeklyRewards.rank`와 이번 주 순위 중 가장 높은 것입니다. 공유한 맵은 4개씩 넘겨 보며 목록 높이는 늘 한 페이지만큼입니다. `profiles.of({nickname})`는 누구나 볼 수 있고, 정지된 계정과 없는 이름은 null입니다. 화면은 `src/online/profileview.ts`이고, 순위표·맵 기록의 이름과 맵 카드의 제작자 칩(`data-nick`)을 누르면 열립니다.
- 내 맵 통계(`maps.mine`): 내 맵 탭의 공유한 맵 카드에 이번 주 플레이 수·좋아요·1등을 한 줄로 보여 줍니다.
- 정리(3.13.0): 완주 없이 공개하던 옛 `maps.publish`/`update`를 지웠습니다. 쓰이지 않던 `maps.attempts`는 운영 DB에 값이 없음을 확인하고 스키마에서 뺐습니다. 공유 카드 CSS는 `src/style.css`의 「Shared map cards, in one place」 블록 하나에 모았습니다.

### 진행률 · 연습 · 숨은 코인 · 별 (3.18.0~)

- `mapPlays` 한 줄이 플레이어별 맵 기록이다: `attempts`(공개 런 시작 수), `best`(최고 진행률 %, 100은 검증된 완주), `coins`(숨은 코인 비트), `stars`(첫 완주로 받은 별), `vote`(1~10 별점).
- 진행률은 죽은 런의 `maptimes.progress`로 올린다. 런 하나당 한 번만 받고 그 자리에서 런을 닫는다. 99%까지만 받고, 100%는 검증된 완주만 쓴다(화면 표시용 값이다).
- 숨은 코인: 아이템 `secret`, 맵당 최대 3개(`MAX_SECRETS`), 맵 순서대로 0~2번 칸. 완주 리플레이를 서버가 재생해 먹은 칸만 인정하고, 처음 찾은 코인마다 `SECRET_COINS`(100) 상점 코인을 준다. 자기 맵은 보상이 없다.
- 별: 첫 완주 때 `mapStars(map)`를 준다. 별점 투표가 `STAR_VOTES`(3)명 이상이면 평균, 그 전에는 완주율 난이도(측정 중 1 · 쉬움 2 · 보통 4 · 어려움 6 · 극악 8)를 쓴다. 투표는 완주한 다른 사람만 할 수 있다(`maps.rate`).
- 연습 모드(클라이언트 전용): 결과 화면과 일시정지 메뉴에서 켠다. 지붕이나 발판에 착지할 때마다 체크포인트를 잡고, 넘어지면 `testCourse(map, cp, true)`로 그 자리에서 다시 시작한다. `Pace.from`이 그 지점의 원래 속도를 지켜 주고, 기록은 남기지 않는다.

### 오늘의 맵 · 주간 도전 · 추천/명예 (3.19.0~)

- `convex/picks.ts`: 크론이 매일 00:00 KST에 `pickNow`를 돌린다(배포 직후 한 번 수동 실행). 오늘의 맵은 완주 기록이 있는 쉬움·보통·추천 맵에서, 주간 도전은 어려움·극악 맵에서 키(`day:날짜`, `week:주`) 해시로 고르고 `mapPicks`에 저장한다. 고른 맵이 내려가면 다음 실행 때 새로 고른다.
- 보상: 그날·그 주의 픽을 검증된 완주로 처음 깨면 `PICK_COINS`(오늘 300, 주간 1500)를 준다(`pickClears`). 자기 맵은 보상이 없다.
- 관리자 페이지 「맵 추천 · 오늘의 도전」: 추천(1)·명예(2)·해제, 오늘의 맵·주간 도전 직접 지정. 처음 오른 단계마다 제작자에게 `FEATURE_COINS`(추천 2000 / 명예 5000, 차액)를 주고 알림을 보낸다.
- 목록: 최신 보기 맨 위에 「오늘의 도전」(픽 2개), 「추천 맵」(최근 4개), 「인기 맵」, 「최신 맵」 순으로 보이고, 위에 나온 맵은 아래 목록에서 빠진다.

### 제작자 점수 · 등급 (3.20.0~)

- 점수와 등급표는 `src/maker.ts`에 있다. 점수는 다른 사람의 완주 +2, 하트 +10(하트 취소 시 차감), 오늘의 도전 픽 +100, 추천 +200·명예 +500(차이만 반영)으로 쌓이고, `makerStats.points`에 저장된다(`addMaker`).
- 등급은 처음 도달할 때 한 번만 코인을 준다(`makerStats.grade`가 지금까지 오른 최고 등급). 점수가 떨어졌다 다시 올라도 또 주지 않는다.
- 순위 화면 「제작자」 탭은 `maps.leaders({by:'points'})`를 쓰고, 프로필 칸 아래에 등급과 다음 등급까지 남은 점수를 보여 준다.
- `maps:backfillPoints`는 3.20.0 배포 때 한 번 돌렸다(점수 없는 행에만 더하므로 다시 돌려도 바뀌지 않는다). `rebuildStats`는 등급 코인을 주지 않고 점수를 다시 계산한다.

### 점프 링 · 점프대 · 속도 포털 (3.21.0~, SIM_VERSION 17)

- 링(`Roof.orbs`): 공중에서 몸이 링 중심 9px 안에 닿은 채 누르면(누름 버퍼 포함) 2단 점프보다 먼저 링이 받는다. 노랑 vy −330, 분홍 −220, 파랑은 MAX_FALL로 내리꽂기. 링마다 한 번(`p.gone`), 콤보 +1, `ORB_POINTS` 30점.
- 점프대(`Roof.pads`): 땅에서 밟으면 저절로 노랑 −400 / 분홍 −270. 홀드 없음.
- 속도 포털(`Roof.gates`): 몸 중심이 x를 지나면 `p.speedMul`이 0.8 / 1 / 1.3이 되고 속도도 즉시 그 비율로 바뀐다. 연습 모드 재시작은 시작점 뒤의 마지막 포털 속도를 이어받는다(`Game` 생성자).
- 맵 아이템: `ring`, `pinkring`, `bluering`, `pad`, `pinkpad`, `slowgate`, `normalgate`, `fastgate`. 점프대와 포털은 바닥 물체(y 0)다.
- 무한 맵: 간격의 12%에 노랑/분홍 링과 링 궤적의 금화·다이아(`ringGap`), 빈 넓은 옥상의 30%에 점프대와 다이아 아치(`padRoof`)를 놓는다. 골든 러시가 시작되면 가속 포털, 끝나면 보통 포털을 놓는다(`markGates`). 모두 안 써도 지나갈 수 있는 보너스 길이다. 중력 반전은 물리 변경이 커서 14번(중력 포털)으로 미뤘다.

### 맵 편집기 2.0 · 첫 화면 (3.22.0~)

- 도구는 `GROUPS`(편집 · 보상 · 장애물 · 방해꾼 · 점프·가속 · 속도 포털 · 아이템) 묶음 상자로 나열한다. 새 물체를 추가하면 `GROUPS`와 `ABOUT`(툴팁 설명)에도 넣는다.
- 툴팁 `#ed-tip`: 마우스를 올리거나 키보드로 포커스하면 그림, 이름, 단축키와 설명이 뜬다. 터치는 띄우지 않는다.
- 선택 도구로 물체를 누르면 끌어서 옮기고(같은 구간 안), 놓으면 되돌리기 한 번이 된다. 빈 곳을 끌면 예전처럼 화면이 이동한다.
- 임시 저장: `dirty` 동안 `localStorage['apt-jump-editor-draft']`에 `{id, map, at}`를 저장한다. 같은 id의 맵을 열면 14일 안의 초안을 불러오고 저장본은 되돌리기 스택에 남긴다. 저장(`dirty=false`)하면 지운다.
- 첫 화면은 `.title-hero`(유저 맵 · 맵 만들기 · 달리기)와 아래 작은 버튼 7개로 나뉜다.

## 온라인 (Convex)

- 계정: Convex Auth v2(2.1.0)의 아이디+비밀번호 방식. 세션과 아이디 저장은 Convex Auth 그대로이고, 비밀번호 해시(argon2id)·로그인 시도 제한(아이디당 분당 1회, 최대 5회 누적)은 `convex/components/authPassword`가 처리합니다. 이 컴포넌트는 Convex Auth의 password 컴포넌트를 복사해(Apache-2.0, 출처·라이선스 표기 유지) **흔한 비밀번호 목록 검사만 뺀 것**이며, 같은 이름(`authPassword`)·테이블(`passwords`)·인덱스·함수로 마운트되므로 기존 비밀번호 행을 그대로 읽습니다. 이메일·Google을 쓰지 않으므로 **비밀번호를 잊으면 되찾을 방법이 없습니다**.
- 가입 `users.signUp` → `auth.signUpWithUsernamePassword`: 아이디(영문으로 시작 4~20자, 대소문자 구분 없음) + 비밀번호(**8~100자, 앞뒤 공백만 불가, 그 밖의 조건 없음**) + 닉네임을 한 트랜잭션으로 만듭니다. Convex Auth의 가입은 최소 10자로 고정되어 있어, 같은 단계를 최소 8자로 다시 쓴 것입니다(`bindMethod`, Convex Auth 타입에서 internal로 표시된 API). Convex Auth를 올릴 때는 `bindMethod`와 password 컴포넌트 변경을 확인하세요.
- `auth.signUpWithUsernamePassword`를 직접 호출해 만든 계정은 닉네임이 없어 순위·맵 게시가 막히고, 규칙에 맞지 않는 아이디는 닉네임도 정할 수 없습니다. 계정 생성 전체에 속도 제한이 있습니다.
- 주간 순위: 무한 모드만, 닉네임으로 표시. **서버 시각 기준 KST 월요일 00:00에만 새로 시작합니다**(사용자 요구). 패치·배포·난이도 변경에도 주간 기록은 유지됩니다. 순위판과 개인 최고점은 `week`(+`userId`)만으로 모든 `version`/`release`의 행을 합쳐, 회원별 최고점 하나를 보여 줍니다(동점은 같은 순위). 기존 행은 삭제하지 않습니다. `SIM_VERSION`은 재실행 일치용으로 새 판 발급·제출에만 쓰고 순위 필터가 아닙니다. `release`와 `ranking.syncRelease`는 업데이트 안내·구버전 페이지 호환용이며 순위와 무관합니다.
- 이번 주 새 출발(운영자 전용, 사용자 요청 때만): `npx convex run ranking:resetCurrentWeek '{"week":"<이번 주 월요일 KST, YYYY-MM-DD>"}' --prod`. internal mutation이라 화면에서 호출할 수 없고 배포는 실행하지 않습니다. 그 주의 `resetAt` 이전 기록은 순위판·내 최고·순위 계산·관리자 집계에서 빠지지만 행은 남습니다. 그 전에 시작한 실행은 제출이 거부됩니다. 같은 주에 다시 실행해도 변화가 없습니다.
- 화면: `주간 순위`(`#ranking`)는 순위 목록·내 기록·초기화 시각만, 계정(`#account`)은 가입·로그인·닉네임·로그아웃·관리자 버튼만 담는 서로 다른 화면입니다. 타이틀은 로그인 전후 같은 8칸이며 `회원가입`/`로그인`이 `내 계정`/`로그아웃`으로 바뀝니다. 순위에 오르지 않는 판은 시작할 때 이유를 보여 줍니다.
- 줄바꿈: 안내문은 짧은 블록과 필드별 도움말로 나누고, `.screen`은 `word-break: keep-all` + `text-wrap: balance`를 씁니다.

### 관리자 (`convex/admin.ts`, `src/online/admin.ts`)

- 관리자는 Convex Auth username 컴포넌트에서 아이디 `kvkvkv`를 가진 계정 하나입니다. 모든 admin 호출이 서버 세션의 userId와 그 소유 userId를 비교하며, 화면이 보내는 값(닉네임·플래그·id)은 믿지 않습니다. `amI`는 버튼 표시용일 뿐입니다.
- 화면(3.2.1~): 가로 한 화면 대시보드(일반 글꼴). 핵심 숫자 13개, `admin.trends`의 최근 14일(하루 플레이·플레이어·가입) 차트, 회원 표(최근 접속=세션 갱신·활동 중 늦은 쪽, 최근 로그인=최신 세션 생성, 최근 플레이=최신 순위 판 시작, 7일 판=`dailyProgress` 합, 주간 최고, 코인), 열 제목 정렬과 화면에 맞춘 페이지, 최근 순위 판 30개와 관리 기록, 오른쪽에서 열리는 회원 상세. 폭 1000px·높이 560px 미만에서는 세로로 쌓여 스크롤됩니다.
- 기능: 통계, 회원 검색(아이디 정확히 또는 닉네임 앞부분)·페이지 목록·상세, 코인 조정(±1,000,000, 0 아래로 안 내려감)·코스튬 회수(환불 선택), 비밀번호 재설정(8~100자, 대상 세션 회수, 관리자 본인은 현재 세션 유지), 정지/해제(정지 시 세션 회수, 로그인과 온라인 쓰기 거부, 본인 정지 불가), 전 기기 로그아웃, 작업 기록(`adminLog`). 삭제 기능은 없습니다.
- `users.lastActiveAt`/`plays`, `dailyStats`는 이 기능 배포 뒤부터 쌓입니다. 회원 수는 전체입니다.
- 정지 계정이 이미 게시한 맵·순위 기록은 그대로 보입니다(삭제 기능 없음).
- 비밀번호 재설정·정지·로그아웃은 대상과 작업을 보여 주는 확인 칸의 `실행`으로만 수행합니다. 회원을 바꾸면 대기 중인 확인과 입력은 지워집니다.
- 로그아웃·세션 회수·계정 변경이 감지되면 관리자 화면의 내용과 대기 중 응답을 모두 버리고 계정 화면으로 옮깁니다.
- 비밀번호·해시·토큰·세션 id는 응답과 로그에 넣지 않습니다.
- 점수 검증: 서버가 시드와 1회용 실행을 발급하고, 제출된 입력을 다시 실행해 아이템·미션까지 포함한 점수를 계산합니다. 사람이 낼 수 없는 입력 빈도, 실제보다 빠른 완료, 2시간 지난 실행은 거부합니다. 사람처럼 입력하는 자동 플레이까지 막지는 못합니다.
- 시뮬레이션 결과가 바뀌는 수정에는 `src/replay.ts`의 `SIM_VERSION`(현재 13)을 올리고 Convex와 웹을 함께 배포하세요.

```sh
# 로컬 (계정·환경 변수 불필요). .env.local의 VITE_CONVEX_URL=http://127.0.0.1:3210
CONVEX_AGENT_MODE=anonymous npx convex dev
```

### 운영

| 항목 | 값 | 상태 |
| --- | --- | --- |
| Convex 팀 / 프로젝트 | `kevin-park-e828f` / `apt-jump` | 완료 |
| Convex production | `honorable-guanaco-452` | 함수 배포 완료, 게스트 조회와 게스트 쓰기 거부 확인(t1n 보고) |
| Vercel 환경 변수 `VITE_CONVEX_URL` (Production·Preview) | `https://honorable-guanaco-452.convex.cloud` | 설정됨(t1n 보고) |
| Vercel 배포 | <https://apt-jump-wine.vercel.app> | 공개 완료: `4c61113`, 2026-11-25 (t1n 확인) |
| production 가입·로그인 | | 사용자 확인 대기 |
| `SITE_ORIGINS` (Convex) | Google 로그인 때의 값 | 이제 쓰지 않음(지워도 됨) |

```sh
# Convex 함수 (.env.convex-prod.local 내용: CONVEX_DEPLOYMENT=prod:honorable-guanaco-452)
npx convex deploy --env-file .env.convex-prod.local --codegen disable
```

`VITE_CONVEX_URL`은 빌드할 때 들어갑니다. 값을 넣거나 바꾼 뒤에는 다시 배포해야 하고, 없으면 온라인 기능 없이 동작합니다. `SIM_VERSION`이 바뀌면 Convex와 웹을 함께 배포합니다. **배포 순서: Convex 함수를 먼저(또는 함께) 배포한 뒤 Vercel을 배포합니다.** 웹만 배포되면 새 페이지가 서버에 없는 함수를 불러 기록이 저장되지 않습니다(2026-11-26 실제 원인).

## 구조

`physics` 물리, `world` 도시 생성, `game` 점수, `items` 아이템, `missions` 미션·메달, `bot` 자동 플레이, `maps` 맵 스키마, `replay` 기록 재실행, `week`·`nickname`·`username` 공용 규칙(이상 DOM 없음, 일부는 서버와 공유) · `render`/`art`/`sprites` 그림 · `audio` · `input` · `ui` · `storage`/`mapstore` 저장 · `editor`/`mapscreen` 맵 화면 · `online/` 온라인 화면과 React 연결부 · `patchtest` · `main` · `convex/` 서버.

출처와 라이선스: [CREDITS.md](CREDITS.md)

## 첫 방문과 배포 갱신

- 첫 방문 계정 안내는 로컬 플래그로 재표시를 막고, 로그인 세션이 있으면 생략합니다. 저장 거부 시 메모리에서 동작합니다.
- 빌드별 ID를 JS와 `version.json`에 함께 넣습니다. 화면이 보일 때 30초 간격과 focus/visibilitychange에서 검사하고, 새 ID면 5초 안내 후 새로고침합니다. 네트워크 실패·잘못된 응답은 무시하고, 세션/URL 가드로 반복 새로고침을 막습니다.
- `/`, `/index.html`, `/version.json`은 Vercel `Cache-Control: no-store`로 배포합니다. 해시 자산은 별도 캐시를 유지합니다.
- 이 감지 코드가 없던 구버전 탭은 원격으로 최초 새로고침할 수 없습니다. 해당 사용자에게 최초 1회 새로고침이 필요하며, 이후 배포부터 자동 적용됩니다.
- 자동차 위치는 주자의 시뮬레이션 시간과 도로 ID에서 계산합니다. Bot·브라우저·서버 재실행이 같은 경로를 사용하며 자동차 충돌은 안전모와 무관하게 즉시 종료합니다.
- 구맵의 `slow` 물체는 로드할 때 제거합니다. 아이템 풀·편집기·물리에는 감속 기능이 없습니다.

## 슬라이드·지름길·도로 (SIM_VERSION 6)

- 입력: PC는 `ArrowDown`만, 터치는 `↓` 버튼, 패드는 십자 아래·왼쪽 버튼·스틱 아래. 새로 누른 한 번만 전달합니다. 같은 스텝의 점프가 우선합니다. 0.65초, 쉬는 시간 0.35초, 낮은 몸 7px.
- 리플레이: A~H(점프 누름 1 · 누르고 있음 2 · 슬라이드 4). 서버와 화면이 같은 해석(`inputOf`)을 씁니다.
- 장애물: `bar`(위에서 내려온 틀, 슬라이드로만 통과), `box`(슬라이드나 밟기로 파괴). `Game.slides`는 성공한 회피·파괴를 id당 한 번 셉니다.
- 틈새 드론(`Enemy.over`): 도로·빨랫줄이 없는 짧은 간격에만. 공중에서 옆으로 부딪히면 콤보만 끊기고 속도는 유지합니다.
- 밟기: 이전/현재 발 위치로 판정하고 윗면을 좌우 4px 넓게 봅니다.
- 도로: 도착 후 0.9초(`ROAD_GRACE`) 동안 닿은 차는 떨어질 때까지 통과합니다. 그 뒤에는 헬멧이 있어도 치명적입니다. 도로 위 공중에서 `↓`는 급강하입니다.
- 실내 보너스 건물(`Roof.route`): 지붕은 안전한 길(거리 단축은 없음). 약 2.5초 전 화면 위 안내와 표지가 나오고, 유리 위에서 슬라이드해야만 실내로 들어가고, 상자·덕트를 지나 경사로로 같은 지붕에 돌아옵니다. 통로 안은 무한 모드와 맵이 같은 `world.passage()`로 만듭니다(맵의 구간 설정 `route`).
- 도전과제 통계는 `ranking.finish`가 서버에서 재생해 구하고, `settle`이 실행당 한 번만 반영합니다. 맵 기록은 세지 않습니다.

## 3.x 게임 흐름과 운영 (SIM_VERSION 13)

- 공유 맵 횟수(`maps`): `plays`는 전체 기간의 확인된 완주(`maptimes.settle`)로 인기순 기준이며 지우거나 초기화하지 않습니다. 배지(3.7.2, `maps.mostStarted`)는 `rateAttempts` 기준입니다: 최댓값의 모든 맵 `bestIds`(BEST!), 그다음 낮은 양수 값의 모든 맵 `hotIds`(HOT), 인덱스 `by_rateAttempts`, 값마다 1,000개까지. 최신순 화면(`screens.ts` `fill`/`showLatest`)은 배지 맵의 카드를 `maps.cards`로 20개씩 받아 위에 놓고, 읽은 목록에서 그 id를 뺀 최신 맵을 3개 + 5개씩 보여 주며 모자라면 `maps.list`의 다음 페이지를 읽습니다. 다른 정렬처럼 화면에 맞춘 쪽(`Pager`)으로 넘겨 보며 스크롤하지 않습니다. 카드의 누적 플레이·누적 완주·완주율은 3.7.1부터의 `rateAttempts`/`rateCompletions`(없으면 0)입니다. `rateAttempts`는 회원은 `maptimes.start`가 발급할 때, 게스트·닉네임 없는 계정은 `maptimes.countStart`(로그인 없음, 맵당 분당 30회·최대 60회 누적 제한)가 더합니다. `rateCompletions`는 `rated` 표시가 있는 `mapRuns`가 완주 확인될 때만 더하므로, 배포 전에 시작해 뒤에 끝난 판은 `plays`에만 들어갑니다. 게스트 완주는 확인하지 않아 어느 완주에도 없습니다. `shareStart`/`shareFinish`는 이 값들을 바꾸지 않습니다. 3.7.0의 `attempts`는 쓰지 않지만 저장된 값 때문에 스키마에 남깁니다.

- 무한 모드 가시(3.7.0, SIM_VERSION 13, `world.ts` `maybeSpikes`): `SPIKE_START`(약 200m)부터 일반 옥상에 확률적으로 한 곳. 옥상 시작 뒤 `SPIKE_CLEAR`(0.9초) 이후, 다음 점프 도움닫기 전, 장애물·방해꾼·물웅덩이와 0.9초 이상 떨어진 곳에만 놓습니다. 구역 후반 휴식·정전 랩·균열 옥상 제외. 시드에서 결정되므로 서버 재생과 같습니다.
- 편집기 테스트 시작 위치(`maps.ts` `testCourse`): 만든 코스를 통째로 평행 이동해 고른 지점이 출발선이 되게 합니다(속도는 맵의 시작 속도부터). 맵 형식·공유·순위에는 영향이 없습니다.

- 기어(`src/progression.ts`): 2km 랩과 별개로 거리 `GEAR_AT` [0, 300, 700, 1.2k, 1.8k, 2.5k, 3.3k, 4.2k, 5.2k, 6.3k]m마다 올라갑니다. 기어마다 속도 +4%(최대 +36%, `DEFAULT_PACE.lapGear`), 모든 점수와 거리 점수에 `gearMultiplier` ×1 → ×5(9기어). 만든 맵에는 기어가 없습니다(`Pace.lapGear` 없음).
- 시작 속도: `DEFAULT_PACE` base 200 · gain 120(최고 속도는 이전과 같은 320+단계). 자동차 간격은 기어만큼 넓어지고(`Road.spacing`), 도로마다 속도·출발·간격이 다릅니다(최소 간격 0.82, `traffic.ts`).
- 골든 러시: 3기어부터 각 기어 직전 150m, 마지막 기어 뒤로는 1.2km마다. 점수 ×3, 피버 게이지는 차지 않음, 기어 경계에서 끝나고 `goldenEnd`로 정산합니다. 맵은 구간 설정 `golden`.
- 피버: 10콤보부터 게이지가 찹니다. 첫 기어(300m)에 피버 확정. 피버 중 다시 채우면 ×2 → ×3 → ×4(`FEVER_MULTS`), 콤보가 끊기면 ×2로.
- 연속 밟기: 착지 없이 연달아 밟으면 ×2 … ×5(`MAX_STOMP_CHAIN`).
- 추격 깃발: 로컬 `bestDistance`와 이번 주 1위 거리에 깃발(`Renderer.marks`), HUD에 남은 거리, 지나가면 안내. 결과 줄에 다음 순위·1위까지 점수 차.
- 일시정지: 직접 하는 일시정지는 한 판에 1번. 창을 벗어나거나 업데이트로 멈추는 것은 세지 않습니다(서버의 일시정지 한도는 그대로).
- 업데이트: 판 도중 새 버전을 찾으면 HUD에만 표시하고, 판이 끝난 뒤 7초 있다가 안내합니다. `SIM_VERSION`이 바뀐 배포라면 이전 규칙으로 시작한 판은 "게임 규칙이 업데이트되어…"로 순위에서 빠집니다. 규칙이 바뀌는 배포는 모아서, 사람이 적은 시간에 하세요.

### 코인 · 출석 · 미션 · 주간 보상

- 코인은 서버만 지급합니다: 판의 동전(`ranking.settle`), 도전과제 해금(등급별), 출석(`daily.checkIn`, 1~7일 100~700), 오늘의 미션(`dailyMissions`, 하루 3개 · 200/350/600), 주간 보상. 가입 시 300.
- 주간 보상(`convex/rewards.ts`, `convex/crons.ts`, 금액은 `src/rewards.ts`): 매주 월요일 00:05 KST에 끝난 주를 정산합니다. 1~3위 5,000/3,000/2,000(동점은 같은 순위·같은 보상), 그 주 검증된 판 10판 이상이면 300, 그 주 시작 수(`mapWeeks`) 1~3위 맵의 제작자 3,000/2,000/1,000(3.12.0~, 제작자 한 명당 가장 높은 맵 하나). 주당 한 번만 지급되고(`weeklyRewards.by_week`), 회원은 다음 타이틀 화면에서 한 번 안내를 봅니다.
- 명예 도전과제(3.12.0~, 분류 `honor`, `HONORS`): 주간 1위 → `honor-champion`, 주간 인기 맵 1위 제작자 → `honor-maker`, 정산 시점 유저맵 순위 1위 → `honor-conqueror`. 판의 숫자로는 오르지 않고 정산(`achievements.grant`)에서만 한 번 지급되며, 각각 전설 칭호(`title-honor-*`)를 줍니다. `crown`(아파트의 왕)의 조건에서는 빠집니다.
- 소급 해금(`achievements.regrant`, 내부 함수): 저장된 누적 기록이 이미 넘은 도전과제를 모두 지급합니다. 도전과제를 더한 배포 뒤 운영자가 한 번 실행하며, 다시 실행해도 더 주지 않습니다.
- 정산이 빠졌다면(크론 실패 등) 끝난 주를 지정해 수동 지급합니다. 진행 중인 주는 거부됩니다.

```sh
npx convex run rewards:payLastWeek '{"week":"2026-11-23"}' --env-file .env.convex-prod.local
```

- 점수 도전과제: 100만·200만·300만·500만은 나중에 더한 단계라 등급을 고정했습니다(`EXTRA`). 기존 사다리의 등급과 이미 지급한 보상은 바뀌지 않습니다.

### 방문 통계

- Vercel Web Analytics(`@vercel/analytics`의 `inject()`, `src/main.ts`). 쿠키 없음, 테스트 실행 제외. 사용자 지정 이벤트 `run_start`(map/ranked/guest), `costume_buy`, `check_in`은 요금제에 따라 대시보드에 보이지 않을 수 있습니다.

### 배포 순서 (요약)

1. `npm test`, `npx tsc --noEmit -p .`, `npx tsc --noEmit -p convex`, `npm run build`
2. `src/version.ts`에 버전·패치노트, `package.json` 버전
3. Convex: `npx convex deploy --env-file .env.convex-prod.local --codegen disable -y`
4. `apt-jump/*` 브랜치에 커밋 → main에 fast-forward → push (Vercel 자동 배포)
