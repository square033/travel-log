# 트립로그 (travel-log)

친구들과 함께 쓰는 여행 플래너 웹앱이에요. 일정·맛집·쇼핑·예산(더치페이 정산)·여행 정보를 한곳에 모아요.

페이지 링크: https://square033.github.io/travel-log/

## 구조

```
index.html                 화면 마크업
css/app.css                스타일
js/app.js                  앱 로직 (빌드 없이 바로 실행)
supabase/schema.sql        새 Supabase 프로젝트용 스키마 + RLS 정책
supabase/migrations/       운영 중인 DB에 적용할 변경분
maptest.html               구글맵 API 키 진단 페이지
```

빌드 단계는 없어요. GitHub Pages에 그대로 올리면 동작해요.

## 설정

1. **Supabase**
   - 새 프로젝트: SQL Editor에서 `supabase/schema.sql` 실행
   - 기존 프로젝트: `supabase/migrations/001_security.sql` 실행
   - Authentication → Providers → Email 에서 **Confirm email 끄기**
   - `js/app.js` 상단의 `SUPABASE_URL`, `SUPABASE_KEY`(anon 키)에 값 입력
2. **Google Maps**
   - Maps JavaScript API, Places API (New) 활성화
   - API 키에 **HTTP 리퍼러 제한**(예: `square033.github.io/*`)과 **API 제한** 설정 (필수)
   - `js/app.js`의 `GMAPS_KEY_FILE`에 키, `MAP_ID`에 실제 Map ID 입력 (`DEMO_MAP_ID`는 테스트용)

## 동기화 방식

- 여행 하나는 `trips.data`(jsonb) 문서 하나로 저장돼요.
- 저장할 때 `data._rev` 버전을 조건으로 걸어서(낙관적 잠금), 다른 사람이 먼저 저장했으면 덮어쓰지 않아요. 대신 최상위 항목(일정·맛집·예산 등) 단위로 합친 뒤 다시 저장해요.
- 20초마다, 그리고 탭으로 돌아올 때 버전을 확인해서 바뀌었을 때만 새로 받아요.
- 불러오기에 실패한 상태에서는 저장하지 않아요. 빈 데이터로 서버를 덮어쓰지 않게 하려는 거예요.

## 알려진 한계

- 사진·PDF가 base64로 문서 안에 들어가서, 첨부가 많아지면 저장과 동기화가 느려져요. Supabase Storage로 옮기는 게 다음 과제예요.
- 같은 항목(예: 둘 다 맛집 목록)을 동시에 고치면 나중에 저장한 쪽이 이겨요.
