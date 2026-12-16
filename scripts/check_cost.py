"""원가 기준자료(표준품셈·제비율 등) 최신 게시글 확인.

GitHub Actions에서 주 1회 실행해 tools/cost/data.json 을 갱신한다.
각 기관 게시판에서 최신 공고의 제목·게시일·주소만 모으고, 파일은 내려받지 않는다.
확인에 실패한 곳은 이전 값을 그대로 두고 status 를 "fail" 로 남긴다.
"""
import html
import json
import re
import shutil
import subprocess
import sys
import time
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


def get(url, tries=3, timeout=TIMEOUT, **kw):
    for n in range(tries):
        try:
            r = S.get(url, timeout=timeout, **kw)
            r.raise_for_status()
            break
        except (requests.ConnectionError, requests.Timeout):
            if n == tries - 1:
                raise
            time.sleep(10 * (n + 1))
    if r.encoding in (None, "ISO-8859-1"):
        r.encoding = r.apparent_encoding
    return r.text


def rows(page):
    return re.split(r"<tr[\s>]", page)[1:]


FILES = DATA.parent / "files"
KEEP_EXT = {"pdf", "hwp", "hwpx", "xlsx", "xls", "zip"}
MAX_BYTES = 60 * 1024 * 1024


def disp_name(r, fallback):
    cd = r.headers.get("Content-Disposition", "")
    m = re.search(r"filename\*=UTF-8''([^;]+)", cd, re.I) or re.search(r'filename="?([^";]+)"?', cd, re.I)
    if not m:
        return fallback
    raw = requests.utils.unquote(m.group(1))
    try:
        raw = raw.encode("latin-1").decode("utf-8")
    except (UnicodeEncodeError, UnicodeDecodeError):
        try:
            raw = raw.encode("latin-1").decode("cp949")
        except (UnicodeEncodeError, UnicodeDecodeError):
            pass
    return raw.replace("+", " ").strip()


def content_box(path):
    """첫 쪽에서 내용(표)이 있는 영역을 쪽 크기 대비 비율 [왼, 위, 오른, 아래]로. 보기 창이 그 영역을 화면에 꽉 차게 맞춘다."""
    try:
        import pypdfium2 as pdfium
        doc = pdfium.PdfDocument(str(path))
        img = doc[0].render(scale=1).to_pil().convert("L")
        doc.close()
        bb = img.point(lambda v: 255 if v < 240 else 0).getbbox()
        if not bb:
            return None
        w, h = img.size
        return [round(bb[0] / w, 4), round(bb[1] / h, 4), round(bb[2] / w, 4), round(bb[3] / h, 4)]
    except Exception as ex:  # noqa: BLE001
        print("  내용 영역 찾기 실패", path, ex)
        return None


def to_pdf(src):
    """엑셀을 원본 인쇄 모양 그대로 PDF로 (LibreOffice). 실패하면 None."""
    exe = shutil.which("soffice") or shutil.which("libreoffice")
    if not exe:
        return None
    out = src.with_suffix(".preview.pdf")
    tmp = src.parent / "_conv"
    tmp.mkdir(exist_ok=True)
    try:
        subprocess.run([exe, "--headless", "--convert-to", "pdf", "--outdir", str(tmp), str(src)],
                       check=True, timeout=180, capture_output=True)
        made = tmp / (src.stem + ".pdf")
        if made.exists() and made.stat().st_size > 1024:
            made.replace(out)
            return out
    except Exception as e:  # noqa: BLE001
        print("  변환 실패", src.name, e)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return None


def fetch_files(key, files, referer=""):
    """files: [{name?, src}] → 저장소에 받아 두고 [{name, src, path, size, ext}] 반환."""
    folder = FILES / key
    folder.mkdir(parents=True, exist_ok=True)
    out, keep = [], set()
    for i, f in enumerate(files, 1):
        try:
            r = S.get(f["src"], timeout=120, stream=True, headers={"Referer": referer} if referer else None)
            r.raise_for_status()
            name = f.get("name") or disp_name(r, f"첨부{i}")
            ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
            if ext not in KEEP_EXT:
                r.close()
                continue
            data, size = bytearray(), 0
            for chunk in r.iter_content(1 << 16):
                data += chunk
                size += len(chunk)
                if size > MAX_BYTES:
                    raise RuntimeError("파일이 너무 큼")
            if data[:5] == b"<!DOC" or data[:5].lower() == b"<html" or size < 1024:
                raise RuntimeError(f"정상 파일이 아님({size}B)")
            fn = f"{len(out) + 1}.{ext}"
            (folder / fn).write_bytes(bytes(data))
            keep.add(fn)
            rec = {"name": name, "src": f["src"], "path": f"files/{key}/{fn}", "size": size, "ext": ext}
            if ext in ("xlsx", "xls"):
                pv = to_pdf(folder / fn)
                if pv:
                    keep.add(pv.name)
                    rec["preview"] = f"files/{key}/{pv.name}"
            out.append(rec)
        except Exception as e:  # noqa: BLE001
            out.append({"name": f.get("name") or f"첨부{i}", "src": f["src"], "error": str(e)[:80]})
    for old in folder.iterdir():
        if old.name not in keep:
            old.unlink()
    return out


def pdf_sections(path):
    """건설공사 표준품셈 원문에서 부문 첫 쪽(간지)과 조경공사 장 첫 쪽을 찾는다."""
    out = {}
    try:
        from pypdf import PdfReader
        r = PdfReader(str(path))
    except Exception:
        return out
    for i, pg in enumerate(r.pages):
        try:
            s = " ".join((pg.extract_text() or "").split())
        except Exception:
            continue
        for k, w in (("토목", "토목부문"), ("건축", "건축부문"), ("기계", "기계설비부문"), ("유지관리", "유지관리부문")):
            if k not in out and s.startswith(w) and "제1장" in s[:60]:
                out[k] = i + 1
        if "조경" not in out and re.match(r"(\d+\s+)?제\s*\d+\s*장\s*조\s*경\s*공\s*사", s):
            out["조경"] = i + 1
    return out


HEAD_RX = re.compile(r"^(제\s*\d+\s*[장절편]\s*.{1,30}|\d{1,2}(?:-\d{1,3}){1,4}\.?\s+[^\d\s·.…].{0,60})$")


def page_heads(raw):
    """쪽 글자(줄 단위)에서 장 제목·항목 제목과 그 위치(공백을 하나로 줄인 글자 기준)를 뽑는다."""
    text, heads, off = [], [], 0
    for line in raw.replace("\r", "").split("\n"):
        ln = re.sub(r"\s+", " ", line).strip()
        if not ln:
            continue
        if HEAD_RX.match(ln) and not re.search(r"[·.…]{4,}|-{5,}", ln):
            lvl = 0 if ln.startswith("제") else 1
            title = re.sub(r"\s*(\|\s*)?\d{1,4}$", "", ln) if lvl == 0 else ln  # 머리글 쪽번호 떼기
            title = re.sub(r"\s*\((?:'\d\d[^)]*|[^)]*신설[^)]*|[^)]*보완[^)]*)\)", "", title)  # ('20년 보완) 같은 연혁
            title = re.sub(r"\s+", " ", title).strip()[:48]
            if len(title) >= 3:
                heads.append([off, lvl, title])
        text.append(ln)
        off += len(ln) + 1
    return " ".join(text), heads


# 통합 검색에서 뺄 파일(이름 기준) — 표준시장단가 BIM단가 상세설명서 부록(1,457쪽, 결과만 많고 거의 안 씀)
NO_SEARCH = re.compile(r"BIM단가_?상세설명서")


def build_search(sources):
    """통합 검색용: 각 PDF(엑셀은 미리보기 PDF)의 쪽별 글자와 항목 제목을 search.json으로 저장."""
    try:
        import pypdfium2 as pdfium
    except Exception as e:  # noqa: BLE001
        print("  검색 목록 생략(pypdfium2 없음)", e)
        return
    files = []
    for key, s in sources.items():
        for i, f in enumerate(s.get("files", [])):
            if NO_SEARCH.search(f.get("name", "")):
                continue
            path = f.get("path") if f.get("ext") == "pdf" else f.get("preview")
            if not path or not (DATA.parent / path).exists():
                continue
            try:
                doc = pdfium.PdfDocument(str(DATA.parent / path))
                pages, heads = [], []
                for n in range(len(doc)):
                    tx, hd = page_heads(doc[n].get_textpage().get_text_range())
                    pages.append(tx)
                    heads.append(hd)
                doc.close()
            except Exception as e:  # noqa: BLE001
                print("  검색 목록 실패", path, e)
                continue
            files.append({"k": key, "f": i, "p": pages, "h": heads})
    (DATA.parent / "search.json").write_text(json.dumps({"files": files}, ensure_ascii=False, separators=(",", ":")),
                                             encoding="utf-8")
    print(f"  검색 목록: 파일 {len(files)}개, {sum(len(x['p']) for x in files)}쪽")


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


def kict_detail(item):
    base = "https://cost.kict.re.kr"
    bid = re.search(r"detail/(\d+)", item["url"]).group(1)
    token = S.cookies.get("XSRF-TOKEN", "")
    r = S.post(base + "/archive/get", json={"board_id": bid}, timeout=TIMEOUT,
               headers={"X-XSRF-TOKEN": requests.utils.unquote(token)})
    r.raise_for_status()
    j = r.json()
    files = [{"name": f["file_nm"], "src": f"{base}/file/download?fileId={j['file_id']}&fileSeq={f['file_seq']}"}
             for f in (j.get("fileList") or [])]
    return clean(j.get("board_cont")), files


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


def kea_detail(item):
    base = "https://sec.kea.kr"
    page = get(item["url"])
    files = []
    full = get(base + "/sub_data/all.php?pcode=A")
    m = re.search(r"viewer\.html\?file=([^\"'&]+\.pdf)", full)
    t = re.search(r"pcode=A[^>]*>(.*?)</a>", full, re.S)
    if m:
        files.append({"name": (clean(t.group(1)) if t else "전기공사 표준품셈 전문") + ".pdf", "src": base + m.group(1)})
    for a in re.finditer(r'href="([^"]*download\.v2\.php[^"]+)"[^>]*>(.*?)</a>', page, re.S):
        nm = re.sub(r"\s*\[[\d.,]+\s*[kKmM][bB].*$", "", clean(a.group(2)))
        files.append({"name": nm, "src": requests.compat.urljoin(item["url"], html.unescape(a.group(1)))})
    body = re.search(r"(\d\.\s*표준품셈[\s\S]*?)첨부파일", clean(page))
    return (body.group(1).strip() if body else ""), files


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


def kici_detail(item):
    page = get(item["url"])
    files = [{"src": requests.compat.urljoin(item["url"], html.unescape(m.group(1)))}
             for m in re.finditer(r'href="(download\.html\?file_id=\d+)"', page)]
    seen, uniq = set(), []
    for f in files:
        if f["src"] not in seen:
            seen.add(f["src"])
            uniq.append(f)
    return "", uniq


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
        page = get(f"{base}/list.do?key=00038&pageIndex={p}", tries=5, timeout=45)  # 해외에서 가끔 느림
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


def pps_detail(item):
    page = get(item["url"], tries=5, timeout=45)
    files, seen = [], set()
    for m in re.finditer(r'href="(/common/fileDown\.do\?[^"]+)"', page):
        src = "https://www.pps.go.kr" + html.unescape(m.group(1))
        if src not in seen:
            seen.add(src)
            files.append({"src": src})
    return "", files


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


def seoul_detail(item):
    page = get(item["url"])
    files = []
    for m in re.finditer(r'href="([^"]+\.pdf)"[^>]*>(.*?)</a>', page, re.S):
        files.append({"name": (clean(m.group(2)) or item["title"]).removesuffix(".pdf") + ".pdf",
                      "src": requests.compat.urljoin(item["url"], html.unescape(m.group(1)))})
    return "", files[:3]


SOURCES = {
    "kict_pumsem": {"name": "건설공사 표준품셈", "org": "국토교통부 · 한국건설기술연구원",
                    "board": "https://cost.kict.re.kr/#/notice/file/calculation",
                    "fn": lambda: kict("calculation", r"표준품셈"), "detail": kict_detail},
    "kict_price": {"name": "건설공사 표준시장단가", "org": "국토교통부 · 한국건설기술연구원",
                   "board": "https://cost.kict.re.kr/#/notice/file/price",
                   "fn": lambda: kict("price", r"표준시장단가"), "detail": kict_detail},
    "kea": {"name": "전기공사 표준품셈", "org": "대한전기산업연합회",
            "board": "https://sec.kea.kr/sub_news/notice.php", "fn": kea, "detail": kea_detail},
    "kici": {"name": "정보통신공사 표준품셈", "org": "한국정보통신산업연구원",
             "board": "https://www.kici.re.kr/page/support/cost/norm.html", "fn": kici, "detail": kici_detail},
    "ekffa": {"name": "소방공사 표준품셈", "org": "한국소방시설협회",
              "board": "https://www.ekffa.or.kr/fe/bbs/37/NR_list.do", "fn": ekffa},
    "pps": {"name": "원가계산 제비율(간접공사비)", "org": "조달청",
            "board": "https://www.pps.go.kr/kor/bbs/list.do?key=00038", "fn": pps, "detail": pps_detail},
    "seoul": {"name": "서울형 품셈", "org": "서울시 재무국 계약심사과",
              "board": "https://news.seoul.go.kr/gov/?s=%EC%84%9C%EC%9A%B8%ED%98%95+%ED%92%88%EC%85%88",
              "fn": seoul, "detail": seoul_detail},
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
        rec = {k: v for k, v in src.items() if k not in ("fn", "detail")}
        try:
            items = sorted(src["fn"](), key=lambda x: x.get("date", ""), reverse=True)
            if not items:
                raise RuntimeError("게시글을 찾지 못함")
            latest = items[0]
            prev_url = (prev.get("latest") or {}).get("url")
            rec.update(status="ok", error="", checked_at=now, last_ok=now, latest=latest, items=items[:5],
                       changed_at=prev.get("changed_at", "") if prev_url == latest["url"] else now)
            pf = prev.get("files") or []
            same = prev_url == latest["url"] and pf and all(
                f.get("path") and (DATA.parent / f["path"]).exists() and f.get("size", 0) >= 1024
                and (f.get("ext") not in ("xlsx", "xls") or f.get("preview")) for f in pf)
            if same:
                rec["files"], rec["body"] = prev["files"], prev.get("body", "")
            elif src.get("detail"):
                try:
                    body, files = src["detail"](latest)
                    rec["body"] = body[:1200]
                    rec["files"] = fetch_files(key, files, latest["url"])
                except Exception as e:  # noqa: BLE001
                    rec["files"], rec["body"] = prev.get("files", []), prev.get("body", "")
                    rec["file_error"] = f"{type(e).__name__}: {str(e)[:120]}"
        except Exception as e:  # noqa: BLE001
            rec.update(status="fail", error=f"{type(e).__name__}: {str(e)[:160]}", checked_at=now,
                       latest=prev.get("latest"), items=prev.get("items", []), files=prev.get("files", []),
                       body=prev.get("body", ""), changed_at=prev.get("changed_at", ""), last_ok=prev.get("last_ok", ""))
            if prev.get("manual_at"):  # 사람이 넣은 값은 자동 확인이 실패해도 '수동 확인'으로 유지
                rec.update(status="manual", manual_at=prev["manual_at"])
        for f in rec.get("files", []):  # 엑셀 미리보기: 표 영역 맞춤 정보
            if f.get("preview") and not f.get("fit"):
                fit = content_box(DATA.parent / f["preview"])
                if fit:
                    f["fit"] = fit
        if key == "kict_pumsem":  # 직렬 카드가 해당 부문 첫 쪽에서 열리도록
            for f in rec.get("files", []):
                if f.get("ext") == "pdf" and f.get("path") and not f.get("sections"):
                    sec = pdf_sections(DATA.parent / f["path"])
                    if sec:
                        f["sections"] = sec
        out[key] = rec
        nf = len([f for f in rec.get("files", []) if f.get("path")])
        print(f"[{rec['status']}] {key}: {(rec.get('latest') or {}).get('title', '-')} 파일 {nf}개 {rec.get('error', '')} {rec.get('file_error', '')}")
    DATA.parent.mkdir(parents=True, exist_ok=True)
    DATA.write_text(json.dumps({"checked_at": now, "sources": out}, ensure_ascii=False, indent=1) + "\n",
                    encoding="utf-8")
    build_search(out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
