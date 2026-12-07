# android-build 브랜치 — 테스트 APK 빌드 메모

`운세로또` 안드로이드 앱(Capacitor)을 폰에서 바로 설치해 보기 위한 디버그 APK를 만드는 구성입니다.

## 들어 있는 것

- `capacitor-app/` — 웹 화면(`www/`), Capacitor 설정, AdMob 연동 코드(광고 단위 ID 반영, `useTestAds: true`)
- `capacitor-app/assets/icon-512.png` — 앱 아이콘으로 쓸 512×512 이미지
- `capacitor-app/ci/build-apk.yml` — GitHub Actions 워크플로 파일 **원본**

## 주의: 워크플로 파일 위치

GitHub는 `.github/workflows/` 아래 파일을 쓰려면 그 연결(App)에 `workflows` 권한이 있어야 합니다.
지금 연결된 GitHub App에는 그 권한이 없어 이 저장소의 `.github/workflows/build-apk.yml` 로는 올릴 수 없었습니다.
그래서 원본을 `capacitor-app/ci/build-apk.yml` 에 보관해 두었습니다.

권한이 생기면 아래처럼 옮기면 바로 동작합니다.

```bash
mkdir -p .github/workflows
git mv capacitor-app/ci/build-apk.yml .github/workflows/build-apk.yml
git commit -m "운세로또 APK 빌드 워크플로 추가"
git push origin android-build
```

GitHub 웹에서 직접 추가하려면 `android-build` 브랜치에서 **Add file → Create new file** 로
경로를 `.github/workflows/build-apk.yml` 로 하고 이 파일 내용을 붙여 넣으면 됩니다.

## 워크플로가 하는 일

1. Node 24 · JDK 21 · Android SDK 준비
2. `npm install` → `npx cap add android`
3. `compileSdk`(현재 37)에 맞는 SDK 플랫폼 설치
4. `strings.xml` 에 AdMob 앱 ID(`ca-app-pub-2286119329834359~1994927614`) 추가,
   `AndroidManifest.xml` 에 `com.google.android.gms.ads.APPLICATION_ID` 메타데이터 추가
5. `assets/icon-512.png` 를 mipmap 아이콘으로 교체(실패해도 빌드는 계속)
6. `npx cap sync android` → `./gradlew assembleDebug`
7. `app-debug.apk` 를 아티팩트 `lotto-debug-apk` 로 업로드

## 실제로 확인된 것 / 확인 못 한 것

- 2026-12-07, 같은 단계를 작업 환경에서 직접 실행해 **디버그 APK 빌드 성공**(`app-debug.apk`, 16.9MB,
  패키지 `com.happpymind.lottofortune`, 앱 이름 `운세로또`, AdMob 앱 ID 리소스 반영, 디버그 키로 서명).
- 위 워크플로 파일 자체는 권한 문제로 GitHub Actions에서 실행해 보지 못했습니다(미검증).
