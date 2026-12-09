# 오늘의 재고표 → 모바일 명함

1. 재고표 엑셀(.xls)을 받아 아래를 실행합니다. `--date`는 재고 기준일입니다.
   `python3 bmw-homepage-web/stock/build_stock.py <재고표.xls> --date 2026-12-10`
2. 스크립트가 `bmw-homepage-web/index.html`(웹)과 `bmw-homepage/index.html`(미니앱)의 `<!-- STOCK-DATA:START -->` ~ `<!-- STOCK-DATA:END -->` 사이 JSON을 새로 채웁니다.
3. 웹은 `bmw-homepage-web`에서 `git commit`·`push` 후 GitHub Pages에 반영되고, 미니앱은 `bmw-homepage/index.html`을 `mini-app update`로 올립니다.
