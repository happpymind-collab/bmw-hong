#!/usr/bin/env python3
"""재고표 엑셀(.xls) -> 모바일 명함의 '오늘의 출고 가능 차량' JSON.

사용:
  python3 bmw-homepage-web/stock/build_stock.py <재고표.xls> --date 2026-12-10

두 HTML(bmw-homepage-web/index.html, bmw-homepage/index.html)의
<!-- STOCK-DATA:START --> ~ <!-- STOCK-DATA:END --> 사이를 새 JSON으로 채웁니다.
묶는 단위는 대표모델이 아니라 원본의 '상세모델(KR)'을 정리한 세부 트림입니다
(예: 520i / 520i M Sport / 520i M Sport Pro Edition).
표시 항목은 트림·연식·외장색·내장색·대수뿐이며, 차대번호·가격·계약 정보는 담지 않습니다.
"""
import argparse
import collections
import json
import os
import re
import sys

import xlrd

# ── 색상 코드 → 한국어 이름 ────────────────────────────────────────────────
EXT_COLORS = {
    "300": "알파인 화이트",
    "416": "카본 블랙",
    "475": "블랙 사파이어",
    "490": "스페셜 페인트",
    "A90": "소피스토 그레이",
    "A96": "미네랄 화이트",
    "C1M": "피토닉 블루",
    "C31": "포르티망 블루",
    "C36": "드라비트 그레이",
    "C3D": "맨해튼",
    "C4A": "옥사이드 그레이 II",
    "C4E": "산레모 그린",
    "C4F": "아틱 레이스 블루",
    "C4G": "아일 오브 맨 그린",
    "C4P": "브루클린 그레이",
    "C4W": "스카이스크래퍼 그레이",
    "C56": "썬더나이트",
    "C5Y": "케이프 요크 그린",
    "C67": "스페이스 실버",
    "C6E": "잔드보르트 블루",
    "C7A": "듄 그레이",
    "C7R": "나이트 더스크 블루",
    "C7W": "프로즌 스페이스 실버",
    "C84": "벤쿠버 그린",
    "C8A": "그레이 파인",
}

INT_COLORS = {
    "KHKC": "코냑",
    "KHSW": "블랙",
    "KSFU": "스모크 화이트",
    "KSJ6": "캄 베이지",
    "KSJX": "에스프레소 브라운",
    "KSSW": "블랙",
    "KUCX": "오이스터",
    "KUFU": "스모크 화이트",
    "KUIC": "카스타니아",
    "KUKF": "아틀라스 그레이/스모크 화이트",
    "KUKP": "코럴 레드/블랙",
    "KUMY": "모카",
    "KUSW": "블랙",
    "LKIA": "실버스톤/블랙",
    "LKKX": "키알라미 오렌지/블랙",
    "LKSW": "블랙",
    "MAH7": "블랙",
    "MAKN": "마그마 레드",
    "MAL3": "블랙/레드 스티치",
    "MAMM": "블랙",
    "MAMU": "모카",
    "MANL": "블랙/블루 스티치",
    "MAOI": "오이스터",
    "MAPQ": "코냑",
    "SDJL": "블랙/아틀라스 그레이",
    "SLJL": "블랙/아틀라스 그레이",
    "SFA9": "실버스톤 II",
    "SFJV": "코퍼 브라운",
    "SFSW": "블랙",
    "VAEW": "아이보리 화이트",
    "VAHF": "커피",
    "VAHY": "타르투포/블랙",
    "VASW": "블랙",
    "VATQ": "타르투포",
    "VCDA": "사키르 오렌지",
    "VCFU": "스모크 화이트",
    "VCJL": "블랙/아틀라스 그레이",
    "VCJM": "코퍼 브라운/아틀라스 그레이",
    "VCJN": "실버스톤 II/아틀라스 그레이",
    "VCKJ": "앰버/아틀라스 그레이",
    "VCMY": "모카",
    "VCSW": "블랙",
    "VCTQ": "타르투포",
    "VDA9": "실버스톤",
    "VDSF": "나이트 블루",
    "VDSW": "블랙",
    "VDTQ": "타르투포",
    "X3DA": "사키르 오렌지",
    "X3HV": "애들레이드 그레이",
    "X3MM": "블랙",
    "Z1XX": "스페셜",
    "ZBEI": "아이보리 화이트/나이트 블루",
    "ZBEJ": "아이보리 화이트/타르투포",
    "ZBJJ": "아이보리 화이트/아틀라스 그레이",
    "ZBSW": "블랙",
}

# 대표모델명 정리 — 이제는 화면에 쓰지 않고 '같은 계열끼리 붙여 두는' 정렬 키로만 씁니다.
MODEL_ALIAS = {
    "320I": "320i",
    "420I": "420i",
    "228 XDRIVE": "228i xDrive",
    "M440I XDRIVE": "M440i xDrive",
    "X2 M35I XDRIVE": "X2 M35i xDrive",
    "BMW i4 eDrive40 Gran Coup?": "i4 eDrive40 Gran Coupé",
    "M2 Coupe MX": "M2 Coupé",
}

# 시리즈 정렬 순서
SERIES_ORDER = ["1", "2", "3", "4", "5", "6", "7", "8",
                "X1", "X2", "X3", "X4", "X5", "X6", "X7", "XM", "Z", "M", "i"]

# 재고구분 → 필터 그룹
GROUP_NEW = {"일반", "OS", "SHOP"}
GROUP_SHOW = {"전시차"}

# 차종 분류 탭 — 명함 라인업 섹션과 같은 기준(BMW 코리아 표기)으로 나눕니다.
#   세단      : 3·5·7시리즈 세단, M3·M5
#   SUV       : X1~X7·XM·iX·iX1~iX3, X6 M 같은 M SUV
#   쿠페·기타 : 쿠페·그란쿠페·컨버터블·투어링(왜건)·해치백·MPV·로드스터
CAT_SEDAN = "세단"
CAT_SUV = "SUV"
CAT_OTHER = "쿠페·기타"
CATS = [CAT_SEDAN, CAT_SUV, CAT_OTHER]

unmapped = []  # 매핑에 없던 코드 기록


def cell(row, idx, name):
    i = idx.get(name)
    return "" if i is None else str(row[i]).strip()


def color_code(value):
    """'475( Black Sapphire metallic )' → '475'"""
    s = str(value).strip()
    m = re.match(r"^([A-Za-z0-9]+)\s*\(", s)
    return m.group(1).upper() if m else s


def color_name(value, table, kind):
    s = str(value).strip()
    code = color_code(s)
    if code in table:
        return table[code]
    # 매핑에 없으면 원문에서 코드·괄호를 떼고 그대로 사용
    name = re.sub(r"^[A-Za-z0-9]+\s*", "", s)
    name = name.strip().strip("()").strip()
    name = re.sub(r"\s{2,}", " ", name).strip()
    unmapped.append((kind, code, s))
    return name or s


def model_name(raw):
    name = MODEL_ALIAS.get(raw, raw)
    if name.startswith("BMW "):
        name = name[4:].strip()
    return name


def trim_name(raw):
    """상세모델(KR) -> 화면에 보일 세부 트림명.

    패키지 코드(_P2·_P0-1·_OS·_Indi)만 떼고, DPE·PE·W·Black Edition·Heritage
    Edition·KITH Edition·Pro·LCI 같은 나머지 사내 표기는 원문 그대로 둡니다.
    """
    name = str(raw).strip()
    name = re.sub(r"_(P0-\d|P\d|OS|Indi)\b", "", name)
    name = name.replace("M Spt", "M Sport")
    name = name.replace("_6 Seater", " · 6인승").replace("_7 Seater", " · 7인승")
    # 원본이 밑줄로 이어 붙인 에디션 표기('M Spt_BV Edition')는 공백으로 (라인업 표기 'M Sport BV Edition'와 동일)
    name = name.replace("_BV Edition", " BV Edition")
    name = name.replace("LCI 2", "LCI")
    name = re.sub(r"\s{2,}", " ", name).strip()
    if name.startswith("BMW "):
        name = name[4:].strip()
    return name


def series_rank(series):
    s = series.strip()
    if s in ("Z",):
        return SERIES_ORDER.index("Z")
    if s in ("iNEXT", "i"):
        return SERIES_ORDER.index("i")
    return SERIES_ORDER.index(s) if s in SERIES_ORDER else len(SERIES_ORDER)


def natkey(text):
    """대소문자 무시 + 숫자 자연 정렬 키"""
    parts = re.split(r"(\d+)", text.casefold())
    return [(0, int(p), "") if p.isdigit() else (1, 0, p) for p in parts]


def body_cat(trim, series):
    """세부 트림명과 시리즈로 세단 / SUV / 쿠페·기타를 가립니다.

    이름에 들어 있는 차체 표기를 먼저 보고(투어링·컨버터블·쿠페 등),
    나머지는 시리즈로 판단합니다. BMW 코리아 라인업 표기와 같은 기준입니다
    (i4=전기 그란쿠페, i5=전기 세단, 8시리즈=쿠페·그란쿠페).
    """
    n = str(trim).casefold()
    s = str(series).strip()
    su = s.upper()

    # 이름에 X가 붙은 SUV (X1·X2·X3·X5·X6·X7·XM, X6 M Competition)
    if n.startswith("x") and len(n) > 1 and (n[1].isdigit() or n[1] == "m"):
        return CAT_SUV
    # 전기 SUV (iX, iX1·iX2·iX3)
    if n.startswith("ix"):
        return CAT_SUV
    if su.startswith("X") or su in ("INEXT", "IX"):
        return CAT_SUV

    # M 쿠페 계열(M2·M4·M8) — 'M4 Competition M xDrive LCI'처럼 이름에 Coupe가 빠진 표기 보정
    if su == "M" and re.match(r"m[248](?:\s|$)", n):
        return CAT_OTHER

    # 쿠페·컨버터블·왜건·해치백·MPV·로드스터
    for kw in ("gran coupe", "coupe", "convertible", "touring",
               "active tourer", "cabrio"):
        if kw in n:
            return CAT_OTHER
    if s in ("1", "Z"):
        return CAT_OTHER

    # 남은 3·5·7시리즈와 M3·M5는 세단
    return CAT_SEDAN


def build(xls_path, date_str):
    wb = xlrd.open_workbook(xls_path)
    sh = wb.sheet_by_index(0)
    header = [str(sh.cell_value(0, c)).strip() for c in range(sh.ncols)]
    idx = {h: i for i, h in enumerate(header)}

    rows = [[sh.cell_value(r, c) for c in range(sh.ncols)] for r in range(1, sh.nrows)]
    avail = [r for r in rows
             if cell(r, idx, "가용여부").upper() == "Y" and cell(r, idx, "재고상태") == "미배정"]

    combo = collections.OrderedDict()
    code_keys = collections.defaultdict(set)   # 표시 조합 -> 원본 색상 코드쌍들
    series_of = {}
    family_of = {}
    cat_of = {}
    for r in avail:
        # 묶는 단위 = 세부 트림(상세모델(KR)), 정렬 계열 = 대표모델
        model = trim_name(cell(r, idx, "상세모델(KR)"))
        family = model_name(cell(r, idx, "대표모델"))
        year = cell(r, idx, "년식")
        ext = color_name(cell(r, idx, "외장색상"), EXT_COLORS, "외장")
        inte = color_name(cell(r, idx, "내장색상"), INT_COLORS, "내장")
        grp = cell(r, idx, "재고구분")
        if grp in GROUP_NEW:
            gkey = "신차"
        elif grp in GROUP_SHOW:
            gkey = "전시차"
        else:
            gkey = None  # 알 수 없는 구분은 전체에만 포함
        series_of.setdefault(model, cell(r, idx, "시리즈"))
        family_of.setdefault(model, family)
        cat_of.setdefault(model, body_cat(model, cell(r, idx, "시리즈")))

        key = (model, year, ext, inte)
        entry = combo.setdefault(key, {"n": 0, "g": collections.Counter()})
        entry["n"] += 1
        if gkey:
            entry["g"][gkey] += 1
        code_keys[key].add((color_code(cell(r, idx, "외장색상")), color_code(cell(r, idx, "내장색상"))))

    # 서로 다른 색상 코드가 같은 한국어 이름으로 합쳐진 경우(같은 색·같은 소재) 기록
    merged = []
    for (model, year, ext, inte), codes in code_keys.items():
        if len(codes) > 1:
            merged.append({"model": model, "year": year, "ext": ext, "int": inte,
                           "codes": sorted("/".join(c) for c in codes)})

    models = {}
    for (model, year, ext, inte), entry in combo.items():
        models.setdefault(model, []).append({
            "y": year, "e": ext, "i": inte, "n": entry["n"],
            "g": {k: v for k, v in entry["g"].items()},
        })

    out_models = []
    for model, combos in models.items():
        combos.sort(key=lambda c: (-c["n"], -int(c["y"] or 0), natkey(c["e"]), natkey(c["i"])))
        out_models.append({
            "name": model,
            "series": series_of.get(model, ""),
            "cat": cat_of.get(model, CAT_SEDAN),
            "total": sum(c["n"] for c in combos),
            "combos": combos,
        })

    # 정렬: ① 시리즈 순서 ② 같은 시리즈 안에서 대표모델 계열 순(자연 정렬)
    #        ③ 트림명 ④ 대수 — 같은 계열 트림이 서로 붙어 있게
    fam_rank = {}
    by_series = collections.defaultdict(set)
    for name, series in series_of.items():
        by_series[series].add(family_of.get(name, ""))
    for series, fams in by_series.items():
        for i, fam in enumerate(sorted(fams, key=natkey)):
            fam_rank[(series, fam)] = i
    out_models.sort(key=lambda m: (series_rank(m["series"]),
                                   fam_rank.get((m["series"], family_of.get(m["name"], "")), 0),
                                   natkey(m["name"]),
                                   -m["total"]))

    yyyy, mm, dd = date_str.split("-")
    payload = {
        "date": f"{yyyy}.{mm}.{dd}",
        "dateISO": date_str,
        "totals": {
            "cars": sum(m["total"] for m in out_models),
            "models": len(out_models),
            "combos": sum(len(m["combos"]) for m in out_models),
            "combosByCode": sum(len(c) for c in code_keys.values()),
            "new": sum(1 for r in avail if cell(r, idx, "재고구분") in GROUP_NEW),
            "show": sum(1 for r in avail if cell(r, idx, "재고구분") in GROUP_SHOW),
            "cats": {c: sum(m["total"] for m in out_models if m["cat"] == c) for c in CATS},
            "merged": merged,
        },
        "models": out_models,
    }
    return payload


BEGIN = "<!-- STOCK-DATA:START -->"
END = "<!-- STOCK-DATA:END -->"


def write_target(html_path, payload):
    with open(html_path, "r", encoding="utf-8") as f:
        html = f.read()
    if BEGIN not in html or END not in html:
        print(f"  ! 마커 없음: {html_path} (건너뜀)")
        return False
    data = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    block = f"{BEGIN}\n<script id=\"stockData\" type=\"application/json\">\n{data}\n</script>\n{END}"
    pre = html[:html.index(BEGIN)]
    post = html[html.index(END) + len(END):]
    with open(html_path, "w", encoding="utf-8") as f:
        f.write(pre + block + post)
    print(f"  · {html_path} ← {len(data):,} bytes")
    return True


def main():
    ap = argparse.ArgumentParser(description="재고표 엑셀 → 명함 HTML 재고 데이터")
    ap.add_argument("xls", help="재고표 .xls 경로")
    ap.add_argument("--date", required=True, help="기준일 YYYY-MM-DD")
    ap.add_argument("--html", nargs="*", default=None,
                    help="대상 HTML 경로들 (기본: bmw-homepage-web/index.html, bmw-homepage/index.html)")
    args = ap.parse_args()

    payload = build(args.xls, args.date)
    t = payload["totals"]
    print(f"{payload['date']} · {t['cars']}대 · {t['models']}트림 · {t['combos']}조합(표시) "
          f"/ {t['combosByCode']}조합(색상코드 기준) · 신차 {t['new']} / 전시차 {t['show']}")
    print("  · 차종: " + " / ".join(f"{c} {n}대" for c, n in t["cats"].items()))
    for m in t["merged"]:
        print(f"  · 병합: {m['model']} {m['year']} {m['ext']} {m['int']} ← {' / '.join(m['codes'])}")

    here = os.path.dirname(os.path.abspath(__file__))
    targets = args.html or [
        os.path.join(here, "..", "index.html"),
        os.path.join(here, "..", "..", "bmw-homepage", "index.html"),
    ]
    for path in targets:
        if not os.path.exists(path):
            print(f"  ! 없음: {path}")
            continue
        write_target(path, payload)

    if unmapped:
        print("매핑에 없던 색상 코드:")
        for kind, code, raw in sorted(set(unmapped)):
            print(f"  - {kind} {code} ({raw})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
