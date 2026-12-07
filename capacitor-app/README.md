# 운세로또 — Capacitor 안드로이드 프로젝트

웹앱(`lotto-fortune-web/`)을 안드로이드 앱 껍데기로 감싸 플레이 스토어에 올릴 수 있게 준비한 폴더입니다.
빌드 방법은 상위 폴더의 **[`../README-BUILD.md`](../README-BUILD.md)** 에 단계별로 정리되어 있습니다.

## 들어 있는 것

| 경로 | 설명 |
|---|---|
| `package.json` | Capacitor 9.1 + AdMob 9.0 의존성, 빌드 스크립트 |
| `capacitor.config.json` | 앱 ID `com.happpymind.lottofortune`, 앱 이름 `운세로또`, 웹 자산 폴더 `www` |
| `www/` | 앱에 들어가는 웹 화면 (웹앱 복사본) |
| `www/index.html` | 웹앱 + 네이티브용 수정(서비스워커 제거, 배너 여백, 광고 스크립트) |
| `www/admob-helper.js` | AdMob 초기화·동의·배너·전면 광고 연동 코드 |
| `www/privacy.html` | 앱 안에서도 열리는 개인정보처리방침 |

## 빠른 시작

```bash
cd lotto-store/capacitor-app
npm install                 # Node 24 이상
npx cap add android         # android/ 폴더 생성
npx cap sync android
npx cap open android        # Android Studio에서 실행
```

## 웹 화면을 고칠 때

`../lotto-fortune-web/` 의 `index.html` 을 고친 뒤 아래처럼 다시 복사하고 네이티브 수정 3가지를 다시 적용합니다.

1. 서비스워커 등록 블록 제거
2. `</style>` 앞에 배너 여백 CSS 추가 (`body.ad-banner{...}`)
3. `</body>` 앞에 `<script src="admob-helper.js" defer></script>` 추가

`../assets/make_screenshots.py` 와 `../assets/make_feature_graphic.py` 로 스토어 이미지를 다시 만들 수 있습니다(이 폴더와 무관).
