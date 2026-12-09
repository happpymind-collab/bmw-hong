# 오늘의 재고표 → 모바일 명함

1. 재고표 엑셀(.xls)을 받아 아래를 실행합니다. `--date`는 재고 기준일입니다.
   `python3 bmw-homepage-web/stock/build_stock.py <재고표.xls> --date 2026-12-10`
2. 스크립트가 `bmw-homepage-web/index.html`(웹)과 `bmw-homepage/index.html`(미니앱)의 `<!-- STOCK-DATA:START -->` ~ `<!-- STOCK-DATA:END -->` 사이 JSON을 새로 채웁니다.
3. 웹은 `bmw-homepage-web`에서 `git commit`·`push` 후 GitHub Pages에 반영되고, 미니앱은 `bmw-homepage/index.html`을 `mini-app update`로 올립니다.

## 묶는 단위 = 세부 트림

- 목록은 `대표모델`(예: 520i Sedan)이 아니라 원본의 `상세모델(KR)`을 정리한 **세부 트림** 단위입니다(예: `520i` / `520i M Sport` / `520i M Sport Pro Edition`).
- 정리 규칙(`trim_name()`): 패키지 코드 `_P2`·`_P0-1`·`_OS`·`_Indi`만 떼고, `M Spt`→`M Sport`, `_6 Seater`/`_7 Seater`→`· 6인승`/`· 7인승`, `LCI 2`→`LCI`, `BMW ` 접두어 제거. `DPE`·`PE`·`W`·`First/Black/Heritage/KITH Edition`·`Pro`·`Design`·`xLine` 같은 사내 표기는 의미를 모르므로 원문 그대로 둡니다.
- 검산 기준(2026-12-10): 원본 `상세모델(KR)` 137종 → **91트림**, 대수 합계 **880대** 유지.
- 정렬은 ① 시리즈 ② 같은 시리즈 안의 대표모델 계열 ③ 트림명 ④ 대수 순이라 같은 계열 트림이 서로 붙어 나옵니다.
