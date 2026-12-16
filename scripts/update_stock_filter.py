#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
솜이쭈니 주식 탭 · 🎯 종목필터 데이터 자동 갱신 (v1.7.49)

무엇을 하나요
  1) 네이버 금융(모바일)에서 코스피·코스닥 지수와 거래대금·거래량·상승·하락·인기 상위 종목을 읽습니다.
  2) 후보 종목마다 시세(현재가·고가·저가·거래량·거래대금·52주 최고)와
     투자자별 매매동향(최근 5거래일 외국인·기관·개인 순매수)과 종목 뉴스를 읽습니다.
     같은 업종 비교 종목(industryCompareInfo)도 후보에 더해 테마 흐름을 놓치지 않습니다.
  3) '그 종목 이름이 들어간 기사'만 재료로 인정합니다. 시황·지수 기사는 재료가 아니에요.
  4) 최근 5거래일 외국인·기관 순매수 합이 플러스이거나 한쪽이 3거래일 이상 연속 순매수이고
     재료가 살아 있는 종목만 통과시킵니다. 개인만 몰린 종목, 관리종목·급락 재료는 뺍니다.
  5) 단타(당일 급등 + 거래대금 + 당일 재료) 2종목 내외, 스윙(연속 수급 + 재료) 3종목 내외를 골라
     시작 기사·5거래일 수급표·상승/무효화 시나리오를 실제 수치로 만들어 stock-filter-data.json 을 덮어씁니다.

원칙
  - 표준 라이브러리(urllib·json)만 씁니다. pip 설치 없이 GitHub Actions 에서 바로 돕니다.
  - 값은 절대 지어내지 않습니다. 못 읽은 종목은 조용히 빼고, 통과 종목이 적으면 적은 대로 적습니다.
  - 실패해도 기존 JSON 을 깨지 않습니다(임시 파일에 쓴 뒤 교체).

사용법
  python3 scripts/update_stock_filter.py            # 저장소 루트에 stock-filter-data.json 덮어쓰기
  python3 scripts/update_stock_filter.py --dry-run  # 쓰지 않고 결과만 요약
"""

import html
import json
import os
import re
import ssl
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone

KST = timezone(timedelta(hours=9))
BASE = "https://m.stock.naver.com"
UA = ("Mozilla/5.0 (Linux; Android 14; SM-S911N) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36")
SSL_CTX = ssl.create_default_context()

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_PATH = os.path.join(ROOT, "stock-filter-data.json")

MAX_CANDIDATES = int(os.environ.get("SF_MAX_CANDIDATES", "40"))   # 랭킹에서 뽑는 후보 수
MAX_PEERS = int(os.environ.get("SF_MAX_PEERS", "14"))             # 같은 업종에서 더하는 후보 수
PICK_TOTAL = 5            # 통과 종목 (최대)
PICK_SCALP = 2            # 그중 단타 (최대)
PICK_FILTERED = 3         # 걸러진 예시

WEEKDAY_KO = ["월", "화", "수", "목", "금", "토", "일"]

RULE_TEXT = ("최근 5거래일 외국인·기관 순매수 합이 플러스이거나 한쪽이 3거래일 이상 연속 순매수, "
             "그리고 그 종목을 다룬 뉴스 재료가 살아 있는 종목")
DISCLAIMER = ("이 리포트는 뉴스와 수급 데이터를 정리한 참고 자료이며 특정 종목의 매수·매도 추천이나 "
              "투자 권유가 아닙니다. 투자 판단과 책임은 투자자 본인에게 있습니다.")

# 통과시키지 않는 '나쁜 재료' — 재료는 있지만 사는 근거가 되지 않아요
# 그 종목의 '재료'로 볼 만한 말 — 제목에 이런 말이 있어야 재료로 인정해요
MATERIAL_KW = re.compile(
    r"(특징주|급등|급락|상한가|하한가|신고가|최고가|수주|계약|공급|실적|영업이익|매출|흑자|적자|"
    r"목표가|목표주가|매수|상향|하향|투자의견|배당|자사주|소각|합병|인수|제휴|협력|출시|개발|"
    r"투자|증설|확대|수혜|기대|전망|돌파|반등|강세|약세|상승|하락|공개매수|유상증자|무상증자|"
    r"선정|수주잔고|판매|호조|부진|타결|승인|허가|임상|특허|MOU|공시)")

BAD_NEWS = re.compile(r"(관리종목|상장폐지|투자경고|투자주의|거래정지|횡령|배임|불성실|유상증자|감자|"
                      r"하한가|급락|폭락|소송|압수수색|리콜|파산|부도|최대주주 변경)")
SKIP_NAME = re.compile(r"(KODEX|TIGER|KBSTAR|ARIRANG|HANARO|ACE|SOL|ETN|레버리지|인버스|선물|합성)", re.I)


# ---------------------------------------------------------------- util
def log(*a):
    print(*a, file=sys.stderr, flush=True)


def http_json(url, referer=None, tries=3, timeout=18):
    last = None
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={
                "User-Agent": UA,
                "Referer": referer or (BASE + "/"),
                "Accept": "application/json, text/plain, */*",
                "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.8",
            })
            with urllib.request.urlopen(req, timeout=timeout, context=SSL_CTX) as r:
                raw = r.read()
            return json.loads(raw.decode("utf-8", "replace"))
        except Exception as e:                                  # noqa: BLE001
            last = e
            if i + 1 < tries:
                time.sleep(0.8 * (i + 1))
    raise last


def num(v, default=0):
    """'1,234' '+1,234' '-4,501,618' 'N/A' → 숫자"""
    if v is None:
        return default
    s = str(v).strip().replace(",", "").replace(" ", "")
    if s in ("", "-", "N/A", "null", "None"):
        return default
    neg = s.startswith("-")
    s = s.lstrip("+-")
    if s.endswith("%"):
        s = s[:-1]
    try:
        x = float(s)
    except ValueError:
        return default
    return -x if neg else x


def parse_korean_number(v, default=0):
    """'3,396억' '1조 696억' '68.1억' '2억 5,006만' → 원 단위 숫자"""
    s = str(v or "").replace(",", "").replace(" ", "").strip()
    if not s or s in ("-", "N/A"):
        return default

    def one(tok, unit):
        try:
            return float(tok) * unit
        except ValueError:
            return 0.0

    total = 0.0
    hit = False
    for tok, unit in re.findall(r"([0-9]+(?:\.[0-9]+)?)(조|억|만|천)?", s):
        mult = {"조": 1e12, "억": 1e8, "만": 1e4, "천": 1e3, "": 1}.get(unit or "", 1)
        total += one(tok, mult)
        hit = True
    return total if hit else default


def won(n):
    return "{:,}".format(int(round(n)))


def eok(n):
    a = abs(n)
    sign = "-" if n < 0 else ""
    if a >= 1e12:
        return "%s%.1f조" % (sign, a / 1e12)
    if a >= 1e8:
        v = a / 1e8
        return "%s%s억" % (sign, ("%.1f" % v).rstrip("0").rstrip("."))
    if a >= 1e4:
        return "%s%d만" % (sign, int(a / 1e4))
    return "%s%d" % (sign, int(a))


def qty(n):
    """주식 수 → '75.4만주' 처럼"""
    a = abs(n)
    sign = "+" if n > 0 else ("-" if n < 0 else "")
    if a >= 1e8:
        return "%s%.1f억주" % (sign, a / 1e8)
    if a >= 1e4:
        v = a / 1e4
        s = ("%.1f" % v).rstrip("0").rstrip(".")
        return "%s%s만주" % (sign, s)
    return "%s%s주" % (sign, won(a))


def clean(s, limit=130):
    s = html.unescape(str(s or ""))
    s = re.sub(r"\s+", " ", s).strip()
    if len(s) > limit:
        s = s[:limit].rstrip() + "…"
    return s


def session_of(dt):
    if dt.weekday() >= 5:
        return "장마감"
    hm = dt.hour * 60 + dt.minute
    if hm < 9 * 60:
        return "장전"
    if hm <= 15 * 60 + 30:
        return "장중"
    return "장마감"


def parse_news_dt(s):
    s = re.sub(r"[^0-9]", "", str(s or ""))
    if len(s) < 12:
        return None
    try:
        return datetime(int(s[0:4]), int(s[4:6]), int(s[6:8]),
                        int(s[8:10]), int(s[10:12]), tzinfo=KST)
    except ValueError:
        return None


def streak_of(series):
    """최신 → 과거 순 리스트에서 '연속 순매수' 일수 (첫 값이 0 이하면 0)"""
    n = 0
    for v in series:
        if v > 0:
            n += 1
        else:
            break
    return n


def name_hit(text, name):
    if not text or not name:
        return False
    t = re.sub(r"\s+", "", text)
    n = re.sub(r"\s+", "", name)
    if n in t:
        return True
    # '깨끗한나라우'처럼 우선주는 본주 이름으로도 잡아요
    if len(n) > 3 and n[:-1] in t:
        return True
    return False


# ---------------------------------------------------------------- fetch
def fetch_indices():
    out = []
    for code, name in (("KOSPI", "코스피"), ("KOSDAQ", "코스닥")):
        try:
            d = http_json("%s/api/index/%s/basic" % (BASE, code))
        except Exception as e:                                   # noqa: BLE001
            log("지수 실패", name, e)
            continue
        out.append({
            "name": name,
            "value": str(d.get("closePrice") or "0"),
            "chg": round(num(d.get("compareToPreviousClosePrice")), 2),
            "pct": round(num(d.get("fluctuationsRatio")), 2),
        })
        time.sleep(0.15)
    return out


def collect_candidates():
    """거래대금·거래량·상승·하락·인기 상위에서 후보를 모읍니다 (ETF·ETN 제외)."""
    pool = {}
    for sort in ("priceTop", "quantTop", "up", "down", "popular"):
        url = ("%s/front-api/market/realTimeTop?nationType=domestic&sortType=%s"
               "&stockExchangeType=KRX" % (BASE, sort))
        try:
            d = http_json(url, referer=BASE + "/domestic")
        except Exception as e:                                   # noqa: BLE001
            log("랭킹 실패", sort, e)
            continue
        for s in (d.get("result") or {}).get("stocks") or []:
            code = str(s.get("itemCode") or "")
            name = str(s.get("name") or "")
            if len(code) != 6 or not code.isdigit() or not name:
                continue
            if s.get("stockEndType") != "stock" or SKIP_NAME.search(name):
                continue
            pool[code] = {
                "code": code,
                "name": name,
                "market": "코스닥" if str(s.get("marketType")) == "KOSDAQ" else "코스피",
                "price": num(s.get("currentPrice")),
                "chg": num(s.get("fluctuations")),
                "pct": round(num(s.get("fluctuationsRatio")), 2),
                "vol": num(s.get("accumulatedTradingVolume")),
                "val_num": num(s.get("accumulatedTradingValue")),
                "market_value": num(s.get("marketValue")),
            }
        time.sleep(0.2)

    # 절반은 거래대금 순(유동성), 절반은 등락률 순(오늘의 재료)으로 뽑아 균형을 맞춰요
    by_val = sorted(pool.values(), key=lambda x: -x["val_num"])
    by_move = sorted(pool.values(), key=lambda x: -abs(x["pct"]))
    picked, seen = [], set()
    for src in (by_val, by_move):
        for c in src:
            if c["code"] in seen:
                continue
            seen.add(c["code"])
            picked.append(c)
            if len(picked) >= MAX_CANDIDATES:
                break
        if len(picked) >= MAX_CANDIDATES:
            break
    return picked


def fetch_detail(c, cutoff):
    """한 종목의 시세·5거래일 수급·뉴스. 실패하면 None."""
    code = c["code"]
    try:
        integ = http_json("%s/api/stock/%s/integration" % (BASE, code),
                          referer="%s/domestic/stock/%s/total" % (BASE, code))
    except Exception as e:                                       # noqa: BLE001
        log("수급 실패", code, c["name"], e)
        return None

    infos = {}
    for it in integ.get("totalInfos") or []:
        infos[str(it.get("code"))] = it.get("value")
    trend = integ.get("dealTrendInfos") or []
    if len(trend) < 3:
        return None

    days = []
    for t in trend[:5]:
        biz = str(t.get("bizdate") or "")
        try:
            dd = datetime(int(biz[0:4]), int(biz[4:6]), int(biz[6:8]), tzinfo=KST)
            label = "%d/%02d" % (dd.month, dd.day)
        except (ValueError, IndexError):
            label = biz
        days.append({
            "d": label,
            "close": won(num(t.get("closePrice"))),
            "chg": int(round(num(t.get("compareToPreviousClosePrice")))),
            "f": int(round(num(t.get("foreignerPureBuyQuant")))),
            "o": int(round(num(t.get("organPureBuyQuant")))),
            "i": int(round(num(t.get("individualPureBuyQuant")))),
        })
    f_series = [d["f"] for d in reversed(days)]      # 5거래일 전 → 직전 거래일
    o_series = [d["o"] for d in reversed(days)]
    sum_f = sum(f_series)
    sum_o = sum(o_series)
    sum_i = sum(d["i"] for d in days)

    try:
        news = http_json("%s/front-api/news/stock/list?itemCode=%s&pageSize=12&page=1" % (BASE, code),
                         referer="%s/domestic/stock/%s/news" % (BASE, code))
        rows = news.get("result") or []
    except Exception as e:                                       # noqa: BLE001
        log("뉴스 실패", code, c["name"], e)
        rows = []

    arts = []
    for r in rows:
        dt = parse_news_dt(r.get("datetime"))
        if not dt:
            continue
        office_id = str(r.get("officeId") or "")
        art_id = str(r.get("articleId") or "")
        title = clean(r.get("titleFull") or r.get("title"), 140)
        body = clean(r.get("body"), 300)
        arts.append({
            "title": title,
            "office": clean(r.get("officeName"), 20),
            "dt": dt,
            "body": body,
            "url": ("https://n.news.naver.com/mnews/article/%s/%s" % (office_id, art_id))
            if office_id and art_id else "",
            "own": name_hit(title, c["name"]) or name_hit(body, c["name"]),
            "title_hit": name_hit(title, c["name"]),
            "bad": bool(BAD_NEWS.search(title)),
        })
    arts.sort(key=lambda a: a["dt"], reverse=True)

    # 종목 이름이 들어간 기사만 '재료'로 인정해요 (시황·지수 기사 제외)
    own = [a for a in arts if a["own"]]
    recent = [a for a in own if a["dt"] >= cutoff]
    if not recent and own:
        recent = [a for a in own if a["dt"] >= cutoff - timedelta(hours=15)]
    # 제목에 종목 이름이 있거나 '특징주' 기사여야 '그 종목의 재료'로 봐요
    strong = [a for a in recent if a["title_hit"] and MATERIAL_KW.search(a["title"])]
    if not strong:
        strong = [a for a in recent if "특징주" in a["title"]]


    peers = []
    for p in integ.get("industryCompareInfo") or []:
        pcode = str(p.get("itemCode") or "")
        if len(pcode) != 6 or not pcode.isdigit() or pcode == code:
            continue
        if p.get("stockEndType") != "stock":
            continue
        pname = clean(p.get("stockName"), 30)
        if not pname or SKIP_NAME.search(pname):
            continue
        peers.append({
            "code": pcode,
            "name": pname,
            "market": "코스피" if str(p.get("sosok")) == "0" else "코스닥",
            "price": 0,
            "chg": num(p.get("compareToPreviousClosePrice")),
            "pct": round(num(p.get("fluctuationsRatio")), 2),
            "vol": 0,
            "val_num": 0,
            "market_value": 0,
        })

    out = dict(c)
    out.update({
        "infos": infos,
        "days": days,
        "f": f_series,
        "o": o_series,
        "sum_f": sum_f,
        "sum_o": sum_o,
        "sum_i": sum_i,
        "streak_f": streak_of([d["f"] for d in days]),
        "streak_o": streak_of([d["o"] for d in days]),
        "news": strong or recent,
        "has_strong": bool(strong),
        "weak_news": recent,
        "peers": peers,
        "industry": str(integ.get("industryCode") or ""),
    })
    out["high"] = num(infos.get("highPrice"), out["price"])
    out["low"] = num(infos.get("lowPrice"), out["price"])
    out["prev"] = num(infos.get("lastClosePrice"), max(out["price"] - out["chg"], 0))
    out["high52"] = num(infos.get("highPriceOf52Weeks"))
    out["low52"] = num(infos.get("lowPriceOf52Weeks"))
    if not out["val_num"]:
        out["val_num"] = parse_korean_number(infos.get("accumulatedTradingValue"))
    if not out["vol"]:
        out["vol"] = num(infos.get("accumulatedTradingVolume"))
    if not out["price"]:
        out["price"] = num(infos.get("lastClosePrice"))
    return out


# ---------------------------------------------------------------- pick
def is_personal_only(c):
    return c["sum_f"] <= 0 and c["sum_o"] <= 0 and c["sum_i"] > 0


def supply_pass(c):
    return (c["sum_f"] + c["sum_o"]) > 0 or c["streak_f"] >= 3 or c["streak_o"] >= 3


def bad_material(c):
    """관리종목·투자경고·횡령 같은 나쁜 재료가 붙은 종목은 통과시키지 않아요."""
    return any(a["bad"] for a in (c["news"] or [])[:3])


def score(c):
    s = 0.0
    s += min(c["streak_o"], 5) * 0.9 + min(c["streak_f"], 5) * 0.9
    s += max(-3.0, min(3.0, (c["sum_f"] + c["sum_o"]) / 120000.0))
    s += min(abs(c["pct"]), 20.0) * 0.16
    s += min(c["val_num"] / 3e9, 6.0) * 0.35
    if c["news"]:
        newest = c["news"][0]["dt"]
        s += 1.6 if (datetime.now(KST) - newest) <= timedelta(hours=4) else 0.8
        s += 0.6 if any("특징주" in a["title"] for a in c["news"]) else 0.0
        s += 0.8 if c.get("has_strong") else 0.0
    return s


def classify(c):
    """단타: 당일 크게 움직이고 + 거래대금이 붙고 + 당일 재료 / 스윙: 수급이 여러 날 이어지고 재료"""
    scalp = (c["pct"] >= 4.0 and c["val_num"] >= 2e9)
    multi = c["streak_f"] >= 3 or c["streak_o"] >= 3
    if multi:
        return "swing"
    if scalp:
        return "scalp"
    return "swing"


def pick_stocks(cands):
    ok = [c for c in cands
          if c.get("has_strong") and c["news"] and supply_pass(c) and not bad_material(c)
          and not (c["pct"] <= -7.0 and c["streak_f"] < 4 and c["streak_o"] < 4)]
    for c in ok:
        c["type"] = classify(c)

    # 단타를 조금 앞세워 점수를 매기고, 같은 이름·같은 업종이 몰리지 않게 골라요.
    ranked = sorted(ok, key=lambda c: -(score(c) + (2.0 if c["type"] == "scalp" else 0.0)))

    def group_of(c):
        nm = re.sub(r"\s+", "", c["name"])
        return nm[:2] if len(nm) >= 2 else nm

    chosen = []

    def room(c):
        if len(chosen) >= PICK_TOTAL or c in chosen:
            return False
        if c["type"] == "scalp" and sum(1 for x in chosen if x["type"] == "scalp") >= PICK_SCALP:
            return False
        return True

    def clash(c):
        g = group_of(c)
        if any(group_of(x) == g for x in chosen):
            return True
        ind = c.get("industry")
        if ind and sum(1 for x in chosen if x.get("industry") == ind) >= 2:
            return True
        return False

    for strict in (True, False):
        for c in ranked:
            if room(c) and not (strict and clash(c)):
                chosen.append(c)
            if len(chosen) >= PICK_TOTAL:
                break
        if len(chosen) >= PICK_TOTAL:
            break
    return chosen[:PICK_TOTAL]


def pick_filtered(cands, chosen):
    used = {c["code"] for c in chosen}
    out = []
    for c in cands:
        if c["code"] in used or not c["news"]:
            continue
        if not (c.get("has_strong") or abs(c["pct"]) >= 7.0):
            continue
        if not is_personal_only(c):
            continue
        if abs(c["sum_f"]) + abs(c["sum_o"]) < 100:
            continue        # 수급 자체가 거의 없는 종목은 '개인만 몰렸다'고 말할 수 없어요
        if abs(c["pct"]) < 3.0:
            continue
        out.append(c)
    out.sort(key=lambda c: (-abs(c["pct"]), -c["val_num"]))
    return out[:PICK_FILTERED]


# ---------------------------------------------------------------- build text
def article_meta(a):
    return "%s · %s %s" % (a["office"], a["dt"].strftime("%Y-%m-%d"), a["dt"].strftime("%H:%M"))


def pick_lead(arts):
    """종목 이름 + 재료 말이 함께 있는 기사 → 특징주 → 제목에 이름이 있는 기사 순"""
    for a in arts:
        if a["title_hit"] and "특징주" in a["title"]:
            return a
    for a in arts:
        if a["title_hit"] and MATERIAL_KW.search(a["title"]):
            return a
    for a in arts:
        if "특징주" in a["title"]:
            return a
    for a in arts:
        if a["title_hit"]:
            return a
    return arts[0]


def build_stock(c):
    arts = c["news"]
    lead = pick_lead(arts)
    extras = [a for a in arts if a["url"] != lead["url"]][:2]

    pts = []
    for a in arts[:3]:
        body = re.sub(r"^\[[^\]]*\]\s*", "", a["body"] or "")
        sent = re.split(r"(?<=[.다])\s", body)[0] if body else ""
        sent = clean(sent, 120)
        if not sent:
            sent = clean(a["title"], 120)
        if sent and sent not in pts:
            pts.append(sent)
    supply_line = ("외국인 5거래일 누적 %s · 기관 %s (연속 %d일·%d일)" %
                   (qty(c["sum_f"]), qty(c["sum_o"]), c["streak_f"], c["streak_o"]))
    if c["high52"] and c["price"] >= c["high52"] * 0.98:
        supply_line += " · 52주 최고가 부근"
    pts.append(supply_line)

    upconds = []
    near_high = bool(c["high52"]) and 0 < c["high52"] - c["high"] <= c["price"] * 0.35
    if near_high:
        upconds.append("당일 고가 %s원을 넘고 52주 최고 %s원에 안착하면 위쪽 저항이 적은 구간" %
                       (won(c["high"]), won(c["high52"])))
    elif c["high"]:
        upconds.append("당일 고가 %s원을 넘어 종가까지 유지하면 오늘 흐름이 이어지는 자리" % won(c["high"]))
    if c["streak_f"] >= 2 and c["streak_o"] >= 2:
        upconds.append("외국인 %d일·기관 %d일 동반 순매수가 이어지고 거래대금이 %s 이상 유지될 때" %
                       (c["streak_f"], c["streak_o"], eok(max(c["val_num"], 2e9))))
    elif c["streak_o"] >= 2:
        upconds.append("기관 순매수 %d일 연속(5일 누적 %s)이 끊기지 않고 개인 매수세가 받쳐 줄 때" %
                       (c["streak_o"], qty(c["sum_o"])))
    elif c["streak_f"] >= 2:
        upconds.append("외국인 순매수 %d일 연속(5일 누적 %s)이 유지되고 환율·지수가 안정될 때" %
                       (c["streak_f"], qty(c["sum_f"])))
    elif abs(c["sum_f"] + c["sum_o"]) >= 1000:
        upconds.append("5거래일 누적 수급(%s)이 플러스로 돌아서고 거래대금이 붙을 때" %
                       qty(c["sum_f"] + c["sum_o"]))
    else:
        upconds.append("수급은 아직 뚜렷하지 않아, 거래대금이 %s 이상으로 커지며 방향이 잡힐 때" %
                       eok(max(c["val_num"], 2e9)))

    risks = []
    if c["low"] and c["prev"]:
        risks.append("당일 저가 %s원·전일 종가 %s원을 내주면 오늘 상승분을 반납하는 자리" %
                     (won(c["low"]), won(c["prev"])))
    if c["sum_f"] < 0:
        risks.append("외국인이 5거래일 %s 순매도로 아직 매도 우위 — 외국인이 돌아서지 않으면 탄력이 약해요" %
                     qty(c["sum_f"]))
    elif c["sum_o"] < 0:
        risks.append("기관은 5거래일 %s 순매도로 반대 방향 — 한쪽 수급만으로는 추세 확인이 어려워요" %
                     qty(c["sum_o"]))
    if c["sum_i"] > 0 and (c["sum_f"] + c["sum_o"]) > 0:
        risks.append("개인도 5거래일 %s 순매수로 함께 들어와 있어, 개인 매수세가 꺾이면 조정이 커질 수 있어요" %
                     qty(c["sum_i"]))
    if not risks:
        risks.append("재료가 사라지거나 거래대금이 급하게 줄면 흐름이 끊길 수 있어요")

    return {
        "code": c["code"],
        "name": c["name"],
        "market": c["market"],
        "type": c["type"],
        "price": int(round(c["price"])),
        "chg": int(round(c["chg"])),
        "pct": round(c["pct"], 2),
        "low": int(round(c["low"])),
        "high": int(round(c["high"])),
        "high52": int(round(c["high52"])) if c["high52"] else 0,
        "vol": int(round(c["vol"])),
        "val": eok(c["val_num"]),
        "sumF": int(c["sum_f"]),
        "sumO": int(c["sum_o"]),
        "streakF": c["streak_f"],
        "streakO": c["streak_o"],
        "f": c["f"],
        "o": c["o"],
        "headline": clean(lead["title"], 90),
        "article": {"title": lead["title"], "meta": article_meta(lead), "url": lead["url"]},
        "extra": [{"title": a["title"], "meta": article_meta(a), "url": a["url"]} for a in extras],
        "pts": pts,
        "days": [{"d": d["d"], "close": d["close"], "chg": d["chg"], "f": d["f"], "o": d["o"]}
                 for d in c["days"]],
        "upconds": upconds,
        "risks": risks,
    }


def build_filtered(c):
    move = "급등" if c["pct"] > 0 else "급락"
    pct_txt = ("%.2f" % abs(c["pct"])).rstrip("0").rstrip(".")
    lead = next((a for a in c["news"] if a.get("title_hit")), None)
    head = (clean(lead["title"], 62) + " — ") if lead else ""
    why = ("%s당일 %s%% %s했지만, 최근 5거래일 외국인 %s·기관 %s 순매도로 개인(%s)만 들어온 수급이에요."
           % (head, pct_txt, move,
              qty(c["sum_f"]), qty(c["sum_o"]), qty(c["sum_i"])))
    return {
        "code": c["code"],
        "name": c["name"],
        "market": c["market"],
        "pct": round(c["pct"], 2),
        "price": int(round(c["price"])),
        "why": why,
        "nums": "외국인 5일 %s · 기관 5일 %s · 개인 5일 %s · 거래대금 %s" %
                (qty(c["sum_f"]), qty(c["sum_o"]), qty(c["sum_i"]), eok(c["val_num"])),
    }


# ---------------------------------------------------------------- main
def main():
    dry = "--dry-run" in sys.argv
    now = datetime.now(KST)
    session = session_of(now)
    if session == "장전":
        cutoff = (now - timedelta(days=1)).replace(hour=15, minute=0, second=0, microsecond=0)
    else:
        cutoff = now.replace(hour=0, minute=0, second=0, microsecond=0)

    log("■ 시작", now.strftime("%Y-%m-%d %H:%M KST"), session)
    indices = fetch_indices()
    cands_meta = collect_candidates()
    log("· 랭킹 후보", len(cands_meta), "종목")

    details = []
    peers_seen = set()
    for i, c in enumerate(cands_meta, 1):
        d = fetch_detail(c, cutoff)
        if d:
            details.append(d)
            for p in d.get("peers") or []:
                peers_seen.add(p["code"])
        if i % 10 == 0:
            log("  ...%d/%d" % (i, len(cands_meta)))
        time.sleep(0.12)

    # 같은 업종 후보 더하기 — 재료가 업종으로 번지는 종목까지 훑어요
    have = {c["code"] for c in details}
    extra = [p for p in
             {p["code"]: p for d in details for p in d.get("peers") or []}.values()
             if p["code"] not in have]
    extra.sort(key=lambda p: -abs(p["pct"]))
    for p in extra[:MAX_PEERS]:
        d = fetch_detail(p, cutoff)
        if d:
            details.append(d)
        time.sleep(0.1)
    log("· 전체 후보", len(details), "종목 (업종 추가 %d)" % min(len(extra), MAX_PEERS))

    news_total = sum(len(c["news"]) for c in details)
    chosen = pick_stocks(details)
    filtered = pick_filtered(details, chosen)
    log("· 통과", len(chosen), [c["name"] for c in chosen], "· 걸러진 예시", len(filtered))

    last_trade_label = details[0]["days"][0]["d"] if details else ""
    label = "%d.%02d.%02d (%s) %s 기준" % (now.year, now.month, now.day,
                                          WEEKDAY_KO[now.weekday()], now.strftime("%H:%M"))
    note = ("뉴스는 최근 네이버 금융 종목 뉴스, 가격은 %s 네이버 금융 시세, 외국인·기관 순매수는 "
            "직전 거래일(%s) 마감 확정치와 최근 5거래일 누적입니다. 장중 수급은 마감 후 확정됩니다."
            % (now.strftime("%m-%d %H:%M"), last_trade_label))

    data = {
        "version": 1,
        "app": "somjjuni stock-filter",
        "updatedAt": now.isoformat(timespec="seconds"),
        "label": label,
        "session": session,
        "indices": indices,
        "funnel": {
            "news": news_total,
            "candidates": len(details),
            "passed": len(chosen),
            "scalp": sum(1 for c in chosen if c["type"] == "scalp"),
            "swing": sum(1 for c in chosen if c["type"] == "swing"),
        },
        "rule": RULE_TEXT,
        "note": note,
        "disclaimer": DISCLAIMER,
        "stocks": [build_stock(c) for c in chosen],
        "filtered": [build_filtered(c) for c in filtered],
    }

    if dry:
        print(json.dumps(data, ensure_ascii=False, indent=1)[:5000])
        log("· --dry-run 이라 파일을 쓰지 않았어요")
        return 0

    tmp = OUT_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
        f.write("\n")
    os.replace(tmp, OUT_PATH)
    log("■ 저장", OUT_PATH, os.path.getsize(OUT_PATH), "bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
