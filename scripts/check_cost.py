"""원가 기준자료(표준품셈·제비율 등) 최신 게시글 확인.

GitHub Actions에서 주 1회 실행해 tools/cost/data.json 을 갱신한다.
각 기관 게시판에서 최신 공고의 제목·게시일·주소만 모으고, 파일은 내려받지 않는다.
확인에 실패한 곳은 이전 값을 그대로 두고 status 를 "fail" 로 남긴다.
"""
import html
import json
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import requests

KST = timezone(timedelta(hours=9))
DATA = Path(__file__).resolve().parent.parent / "tools" / "cost" / "data.json"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/124.0 Safari/537.36")
S = requests.Session()
S.headers.update({"User-Agent": UA, "Accept-Language": "ko-KR,ko;q=0.9"})
TIMEOUT = 30
DATE = re.compile(r"(20\d{2})[.\-/](\d{1,2})[.\-/](\d{1,2})")


def clean(s):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s or ""))).strip()


def norm_date(s):
    m = DATE.search(s or "")
    return f"{m.group(1)}-{int(m.group(2)):02d}-{int(m.group(3)):02d}" if m else ""


def get(url, **kw):
    r = S.get(url, timeout=TIMEOUT, **kw)
    r.raise_for_status()
    if r.encoding in (None, "ISO-8859-1"):
        r.encoding = r.apparent_encoding
    return r.text


def rows(page):
    return re.split(r"<tr[\s>]", page)[1:]


# ---------- 기관별 ----------

def kict(category, must):
    """한국건설기술연구원 공사비원가관리센터 자료실 (JSON)."""
    base = "https://cost.kict.re.kr"
    S.get(base + "/getCsrfToken", timeout=TIMEOUT)
    token = S.cookies.get("XSRF-TOKEN", "")
    r = S.post(base + "/archive/list", json={"sortData": category}, timeout=TIMEOUT,
               headers={"X-XSRF-TOKEN": requests.utils.unquote(token)})
    r.raise_for_status()
    out = []
    for x in r.json():
        t = x.get("board_title") or ""
        if not re.search(must, t) or re.search(r"의견수렴|개정희망|개정\(안\)|조사", t):
            continue
        out.append({
            "title": t, "date": (x.get("reg_dt") or "")[:10],
            "url": f"{base}/#/notice/file/detail/{x['board_id']};page=0;category={category}",
            "files": [f for f in (x.get("fileName") or "").split(",") if f],
        })
    return out


def kea():
    """대한전기산업연합회 표준품셈 관리시스템 공지사항."""
    base = "https://sec.kea.kr"
    page = get(base + "/sub_news/notice.php")
    out = []
    for tr in rows(page):
        m = re.search(r'href="(/sub_news/notice\.php\?mode=view[^"]+)"[^>]*>(.*?)</a>', tr, re.S)
        if not m:
            continue
        t = clean(m.group(2))
        if "표준품셈" in t and "공표" in t:
            url = base + html.unescape(m.group(1)).replace("&page=1", "")
            out.append({"title": t, "date": norm_date(tr[m.end():]), "url": url})
    return out


def kici():
    """한국정보통신산업연구원 표준품셈 자료실."""
    base = "https://www.kici.re.kr"
    page = get(base + "/page/support/cost/norm.html")
    out = []
    for tr in rows(page):
        m = re.search(r'href="\.\./view\.html\?board_id=norm_library&(?:amp;)?post_id=(\d+)"[^>]*>(.*?)</a>', tr, re.S)
        if not m:
            continue
        t = clean(m.group(2))
        if "표준품셈" in t:
            pid = m.group(1)
            out.append({"title": t, "date": norm_date(tr[m.end():]),
                        "url": f"{base}/page/support/view.html?board_id=norm_library&post_id={pid}",
                        "download": f"{base}/page/support/download_zip.html?post_id={pid}"})
    return out


def ekffa():
    """한국소방시설협회 소방공사 표준품셈."""
    base = "https://www.ekffa.or.kr/fe/bbs/37"
    page = get(base + "/NR_list.do")
    out = []
    for tr in rows(page):
        m = re.search(r"BBS\.view\('(\d+)'\).*?>(.*?)</a>", tr, re.S)
        if not m:
            continue
        t = clean(m.group(2))
        if "소방공사 표준품셈" in t and "적용" in t and "요청" not in t:
            out.append({"title": t, "date": norm_date(tr[m.end():]), "url": f"{base}/NR_view.do?bbsSeq={m.group(1)}"})
    return out


def pps():
    """조달청 업무별자료 > 시설공사 : 원가계산 간접공사비(제비율) 적용기준."""
    base = "https://www.pps.go.kr/kor/bbs"
    out = []
    for p in range(1, 9):
        page = get(f"{base}/list.do?key=00038&pageIndex={p}")
        for tr in rows(page):
            m = re.search(r"goView\('(\d+)'.*?>(.*?)</a>", tr, re.S)
            if not m:
                continue
            t = clean(m.group(2))
            if re.search(r"제비율|간접공사비|일반관리비율", t) and "적용기준" in t:
                out.append({"title": t, "date": norm_date(tr[m.end():]),
                            "url": f"{base}/view.do?bbsSn={m.group(1)}&key=00038"})
        if out:
            break
    return out


def seoul():
    """서울시 재무국 계약심사과 서울형 품셈."""
    out = []
    page = get("https://news.seoul.go.kr/gov/", params={"s": "서울형 품셈"})
    seen = set()
    for m in re.finditer(r'href="(https://news\.seoul\.go\.kr/gov/archives/\d+)[^"]*"[^>]*>(.*?)</a>', page, re.S):
        url, t = m.group(1), clean(m.group(2))
        if url in seen or not re.search(r"서울형\s*품셈", t) or "해설" in t:
            continue
        seen.add(url)
        out.append({"title": t, "date": "", "url": url})
    for it in out[:3]:
        try:
            it["date"] = norm_date(re.search(r"수정일[\s\S]{0,200}", get(it["url"])).group(0))
        except Exception:  # noqa: BLE001
            pass
    return [o for o in out if o["date"]] or out


SOURCES = {
    "kict_pumsem": {"name": "건설공사 표준품셈", "org": "국토교통부 · 한국건설기술연구원",
                    "board": "https://cost.kict.re.kr/#/notice/file/calculation",
                    "fn": lambda: kict("calculation", r"표준품셈")},
    "kict_price": {"name": "건설공사 표준시장단가", "org": "국토교통부 · 한국건설기술연구원",
                   "board": "https://cost.kict.re.kr/#/notice/file/price",
                   "fn": lambda: kict("price", r"표준시장단가")},
    "kea": {"name": "전기공사 표준품셈", "org": "대한전기산업연합회",
            "board": "https://sec.kea.kr/sub_news/notice.php", "fn": kea},
    "kici": {"name": "정보통신공사 표준품셈", "org": "한국정보통신산업연구원",
             "board": "https://www.kici.re.kr/page/support/cost/norm.html", "fn": kici},
    "ekffa": {"name": "소방공사 표준품셈", "org": "한국소방시설협회",
              "board": "https://www.ekffa.or.kr/fe/bbs/37/NR_list.do", "fn": ekffa},
    "pps": {"name": "원가계산 제비율(간접공사비)", "org": "조달청",
            "board": "https://www.pps.go.kr/kor/bbs/list.do?key=00038", "fn": pps},
    "seoul": {"name": "서울형 품셈", "org": "서울시 재무국 계약심사과",
              "board": "https://news.seoul.go.kr/gov/?s=%EC%84%9C%EC%9A%B8%ED%98%95+%ED%92%88%EC%85%88",
              "fn": seoul},
}


def main():
    old = {}
    if DATA.exists():
        try:
            old = json.loads(DATA.read_text(encoding="utf-8")).get("sources", {})
        except Exception:  # noqa: BLE001
            old = {}
    now = datetime.now(KST).strftime("%Y-%m-%d %H:%M")
    out = {}
    for key, src in SOURCES.items():
        prev = old.get(key, {})
        rec = {k: v for k, v in src.items() if k != "fn"}
        try:
            items = sorted(src["fn"](), key=lambda x: x.get("date", ""), reverse=True)
            if not items:
                raise RuntimeError("게시글을 찾지 못함")
            latest = items[0]
            prev_url = (prev.get("latest") or {}).get("url")
            rec.update(status="ok", error="", checked_at=now, last_ok=now, latest=latest, items=items[:5],
                       changed_at=prev.get("changed_at", "") if prev_url == latest["url"] else now)
        except Exception as e:  # noqa: BLE001
            rec.update(status="fail", error=f"{type(e).__name__}: {str(e)[:160]}", checked_at=now,
                       latest=prev.get("latest"), items=prev.get("items", []),
                       changed_at=prev.get("changed_at", ""), last_ok=prev.get("last_ok", ""))
        out[key] = rec
        print(f"[{rec['status']}] {key}: {(rec.get('latest') or {}).get('title', '-')} {rec.get('error', '')}")
    DATA.parent.mkdir(parents=True, exist_ok=True)
    DATA.write_text(json.dumps({"checked_at": now, "sources": out}, ensure_ascii=False, indent=1) + "\n",
                    encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
