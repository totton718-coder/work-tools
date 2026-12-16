"""원가 기준자료(표준품셈·제비율 등) 최신 게시글 확인.

GitHub Actions에서 주 1회 실행해 tools/cost/data.json 을 갱신한다.
각 기관 게시판에서 최신 공고의 제목·게시일·주소만 모으고, 파일은 내려받지 않는다.
확인에 실패한 곳은 이전 값을 그대로 두고 status 를 "fail" 로 남긴다.
"""
import html
import json
import re
import signal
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


def hwp_preview(src):
    """HWP(5.x)를 미리보기 PDF로: pyhwp로 HTML 변환 → 크롬(Playwright)으로 인쇄. 실패하면 None."""
    out = src.with_suffix(".preview.pdf")
    tmp = src.parent / "_hwp"
    try:
        from playwright.sync_api import sync_playwright
        cp = subprocess.run(["hwp5html", "--output", str(tmp), str(src)], timeout=300, capture_output=True, text=True)
        if cp.returncode != 0:
            raise RuntimeError("hwp5html: " + (cp.stderr or cp.stdout)[-400:])
        with sync_playwright() as pw:
            b = pw.chromium.launch()
            pg = b.new_page()
            pg.goto((tmp / "index.xhtml").resolve().as_uri())
            pg.add_style_tag(content="*{text-decoration:none!important}")  # 변환기가 취소선을 잘못 넣는 문제
            pg.wait_for_timeout(300)
            pg.pdf(path=str(out), format="A4", print_background=True)
            b.close()
        if out.exists() and out.stat().st_size > 1024:
            return out
    except Exception as e:  # noqa: BLE001
        print("  HWP 변환 실패", src.name, e)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return None


# 원문에서 바로 볼 쪽: (이름, 정규식). 첫 번째가 원문보기 시작 쪽. 목차 쪽(점선)은 건너뜀.
BYL = r"\[\s*별\s*표\s*{}\s*\]"
MARKS = {
    "eng_fee": "byl", "power_fee": "byl", "survey_fee": "byl",
    "local_rule": [("별표2 학술연구용역 인건비", BYL.format(2) + r"\s*학술"), ("별표1 일반관리비율", BYL.format(1) + r"\s*일\s*반")],
    "safety_fee": [("대가 산정", r'비용\(이하\s*"대가"'), ("별표22 기준인원수", BYL.format(22)), ("별표23 조정비", BYL.format(23)),
                   ("별표25 직접경비", BYL.format(25)), ("별표26 선택과업", BYL.format(26))],
    "sw_fee": [("개발비·FP 단가", r"기능점수당\s*단가는\s*가장\s*최근"), ("ISP/BPR 단가", r"ISP/BPR\s*단가\s*="),
               ("학술연구용역 인건비", r"인건비\s*적용\s*기준\s*\n?\s*구분\s*등급")],
    "ict_sup": [("제2장 정보통신공사 감리", r"^\W*제\s*2\s*장\s*정보통신공사\s*감리"), ("제1장 총칙(산정 방법)", r"^\W*제\s*1\s*장\s*총\s*칙\s*\r?\n\s*1-1"),
                ("제3장 공동주택", r"^\W*제\s*3\s*장\s*공동주택")],
    "cak": [("개별직종 노임단가", r"^\s*(?:-\s*\d+\s*-)?\s*Ⅲ\.\s*개\s*별\s*직\s*종\s*노\s*임\s*단\s*가")],
    "kbiz": [("직종별 조사노임", r"\(단위\s*:\s*원\)\s*업\s*종\s*직종코드")],
    "kict_price": [("토목", r"^\s*(?:<[^>]*>\s*)?제\s*2\s*장\s+토목공사\s*표준시장단가"), ("건축", r"^\s*(?:<[^>]*>\s*)?제\s*3\s*장\s+건축공사\s*표준시장단가"),
                   ("기계설비", r"^\s*(?:<[^>]*>\s*)?제\s*4\s*장\s+기계설비공사"), ("BIM 구조물", r"^\s*(?:<[^>]*>\s*)?제\s*5\s*장\s+BIM"),
                   ("간접공사비 참고", r"^\s*(?:<[^>]*>\s*)?제\s*6\s*장\s+표준시장단가\s*적용시")],
}
NO_START = {"kict_price", "survey_fee"}  # 쪽 표시만 하고 원문보기는 첫 쪽부터


def find_marks(key, path):
    rule = MARKS.get(key)
    if not rule:
        return None
    try:
        import pypdfium2 as pdfium
        doc = pdfium.PdfDocument(str(path))
        texts = [doc[i].get_textpage().get_text_range() for i in range(len(doc))]
        doc.close()
    except Exception as e:  # noqa: BLE001
        print("  쪽 찾기 실패", path, e)
        return None
    toc = lambda t, m: re.search(r"[·.…]{6,}", t[m.end():m.end() + 120])  # noqa: E731
    out = []
    if rule == "byl":  # 별표 제목마다
        seen = set()
        for i, t in enumerate(texts):
            for m in re.finditer(r"\[\s*별\s*표\s*(\d+(?:의\d+)?)\s*\]\s*([^\r\n<]{2,40})", t):
                lab = "별표" + m.group(1)
                if lab in seen or toc(t, m):
                    continue
                seen.add(lab)
                out.append([f"{lab} {re.sub(r'[(（].*$', '', m.group(2)).strip()}"[:24], i + 1])
    else:
        for lab, pat in rule:
            for i, t in enumerate(texts):
                m = re.search(pat, t)
                if m and not toc(t, m):
                    out.append([lab, i + 1])
                    break
    return out or None


def fetch_files(key, files, referer=""):
    """files: [{name?, src}] → 저장소에 받아 두고 [{name, src, path, size, ext}] 반환."""
    folder = FILES / key
    folder.mkdir(parents=True, exist_ok=True)
    out, keep = [], set()
    for i, f in enumerate(files, 1):
        try:
            hd = {"Referer": referer} if referer else None
            if f.get("post"):  # 폼 전송으로 받는 곳(엔지니어링협회)
                base = re.match(r"https?://[^/]+", f["src"]).group(0)
                r = S.post(f["src"].split("?")[0], data=f["post"], timeout=120, stream=True,  # 주소 쿼리와 폼 값이 겹치면 서버가 값을 합쳐 버림
                           headers={**(hd or {}), "Origin": base, "Content-Type": "application/x-www-form-urlencoded"})
            else:
                r = S.get(f["src"], timeout=120, stream=True, headers=hd)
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
                raise RuntimeError(f"정상 파일이 아님({size}B, {r.status_code}, {r.headers.get('Content-Type', '')}, "
                                   f"{r.headers.get('Content-Length', '-')}, {bytes(data[:40])!r})")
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


# ---------- 노임단가 ----------
YMD2 = re.compile(r"(\d{2})\.(\d{2})\.(\d{2})")


def ymd2(s):
    m = YMD2.search(s or "")
    return f"20{m.group(1)}-{m.group(2)}-{m.group(3)}" if m else norm_date(s)


def half_apply(title, survey=False):
    """제목의 연도·반기로 적용 시작일. survey=True면 '조사' 기준(상반기 조사→7.1, 하반기 조사→다음 해 1.1)."""
    y = re.search(r"(20\d{2})", title or "")
    if not y:
        return ""
    y = int(y.group(1))
    if survey:
        return f"{y}.07.01" if "상반기" in title else f"{y + 1}.01.01"
    return f"{y}.09.01" if "하반기" in title else f"{y}.01.01"


def cak():
    """대한건설협회 건설임금(건설업 임금실태조사 = 시중노임단가)."""
    base = "https://www.cak.or.kr/lay1/bbs/S1T41C42/A/14/"
    page = get(base + "list.do")
    out = []
    for tr in rows(page):
        m = re.search(r'href="view\.do\?article_seq=(\d+)[^"]*"[^>]*>(.*?)</a>', tr, re.S)
        if not m:
            continue
        t = clean(m.group(2))
        if "임금실태조사" in t and "보고서" in t and "적용" in t:
            out.append({"title": t, "date": ymd2(tr[m.end():]), "url": f"{base}view.do?article_seq={m.group(1)}",
                        "apply": half_apply(t)})
    return out


def cak_detail(item):
    seq = re.search(r"article_seq=(\d+)", item["url"]).group(1)
    page = get("https://www.cak.or.kr/lay1/bbs/S1T41C42/A/14/list.do")
    tr = next((x for x in rows(page) if f"article_seq={seq}" in x), "")
    files = [{"name": clean(m.group(2)), "src": "https://www.cak.or.kr/download.do?uuid=" + m.group(1)}
             for m in re.finditer(r"fnFileView\('attach',\s*'([^']+)'\)[^>]*>(.*?)</a>", tr, re.S)]
    names = {f["name"].rsplit(".", 1)[0] for f in files if f["name"].lower().endswith(".hwp")}
    files = [f for f in files if not (f["name"].lower().endswith(".hwpx") and f["name"][:-5] in names)]  # hwp와 겹치는 hwpx는 생략
    return "", files


MACHINE = "https://info.cak.or.kr/lay1/bbs/S1T43C47/A/15/"


def machine():
    """대한건설협회 건설기계의 기계경비 산출표(매년 1월, 그해 1.1 적용)."""
    page = get(MACHINE + "list.do")
    out = []
    for tr in rows(page):
        m = re.search(r'href="view\.do\?article_seq=(\d+)[^"]*"[^>]*>(.*?)</a>', tr, re.S)
        if not m:
            continue
        t = clean(m.group(2))
        if re.search(r"기계경비\s*산출표", t):
            y = re.search(r"(20\d{2})", t)
            out.append({"title": t, "date": ymd2(tr[m.end():]), "url": f"{MACHINE}view.do?article_seq={m.group(1)}",
                        "apply": f"{y.group(1)}.01.01" if y else ""})
    return out


def machine_detail(item):
    seq = re.search(r"article_seq=(\d+)", item["url"]).group(1)
    tr = next((x for x in rows(get(MACHINE + "list.do")) if f"article_seq={seq}" in x), "")
    seen, files = set(), []
    for m in re.finditer(r"fnFileView\('attach',\s*'([^']+)'\)[^>]*>(.*?)</a>", tr, re.S):
        if m.group(1) and m.group(1) not in seen:
            seen.add(m.group(1))
            files.append({"name": clean(m.group(2)), "src": "https://info.cak.or.kr/download.do?uuid=" + m.group(1)})
    return "", files


WASTE = "https://data.cmpi.or.kr/program/board/"


def waste_url(y):
    from urllib.parse import quote
    return WASTE + quote(f"[{y}년] 건설폐기물 성상별 중간처리단가.pdf")


def waste():
    """건설폐기물 성상별 중간처리단가(한국건설자원협회 산출, 매년 1.1 적용). 협회 자료실은 로그인 필요 →
    대한건설협회 거래가격 자료 서버의 연도별 고정 파일 이름을 다음 해부터 거꾸로 확인."""
    from email.utils import parsedate_to_datetime
    y0 = datetime.now(KST).year + 1
    for y in range(y0, y0 - 4, -1):
        url = waste_url(y)
        try:
            r = S.get(url, timeout=TIMEOUT, stream=True)
        except (requests.ConnectionError, requests.Timeout):
            raise
        ok = r.status_code == 200 and "pdf" in r.headers.get("Content-Type", "").lower()
        lm = r.headers.get("Last-Modified")
        r.close()
        if ok:
            date = parsedate_to_datetime(lm).astimezone(KST).strftime("%Y-%m-%d") if lm else ""
            return [{"title": f"{y}년 건설폐기물 성상별 중간처리단가", "date": date, "url": url, "apply": f"{y}.01.01"}]
    return []


def waste_detail(item):
    y = re.search(r"(20\d{2})", item["title"]).group(1)
    return "", [{"name": f"{y}년 건설폐기물 성상별 중간처리단가.pdf", "src": item["url"]}]


def kenca():
    """한국엔지니어링협회 ETIS 임금실태(엔지니어링 노임단가)."""
    base = "https://www.etis.or.kr"
    page = get(base + "/bbsList.do?leftParam=1&topParam=3&boardId=TOTALBBS&categorygroup2=TB050")
    out = []
    for tr in rows(page):
        m = re.search(r"goDetail\('(\d+)'\)[^>]*>(.*?)</a>", tr, re.S)
        if not m:
            continue
        t = clean(m.group(2))
        if "임금실태조사" in t:
            out.append({"title": t, "date": norm_date(tr[m.end():]),
                        "url": f"{base}/bbsView.do?boardNo={m.group(1)}&boardId=TOTALBBS&leftParam=1&topParam=3&categorygroup2=TB050",
                        "apply": half_apply(t, survey=True)})  # 'N년도 조사' → 다음 해 1.1 적용
    return out


def kenca_detail(item):
    base = "https://www.etis.or.kr"
    no = re.search(r"boardNo=(\d+)", item["url"]).group(1)
    r = S.post(base + "/bbsFileDownList.do", data={"boardNo": no}, timeout=TIMEOUT)
    r.raise_for_status()
    files = [{"name": f["filename"].replace("+", " "), "src": f"{base}/bbsFileDownload.do?boardNo={no}&fileSeq={f['fileseq']}",
              "post": {"boardNo": no, "fileSeq": f["fileseq"], "downloadFile": f"{f['boardid']},{f['filemask']}"}}
             for f in r.json()]
    return "", files


def kosa():
    """한국인공지능·소프트웨어산업협회 SW기술자 평균임금."""
    base = "https://www.sw.or.kr/site/sw/ex/board/"
    page = get(base + "List.do?cbIdx=304")
    out = []
    for tr in rows(page):
        m = re.search(r'href="[^"]*View\.do\?cbIdx=304&(?:amp;)?bcIdx=(\d+)[^"]*"[^>]*>(.*?)</a>', tr, re.S)
        if not m:
            continue
        t = clean(m.group(2))
        if "평균임금" in t and "공표" in t:
            t = re.sub(r"\s*20\d{2}-\d{2}-\d{2}.*$", "", t)
            y = re.search(r"(20\d{2})년\s*적용", t)
            out.append({"title": t, "date": norm_date(tr[m.start():]), "url": f"{base}View.do?cbIdx=304&bcIdx={m.group(1)}",
                        "apply": f"{y.group(1)}.01.01" if y else ""})
    return out


def kosa_detail(item):
    page = get(item["url"])
    files, seen = [], set()
    for m in re.finditer(r'href="(/common/board/Download\.do\?[^"]+)"[^>]*>(.*?)</a>', page, re.S):
        src = "https://www.sw.or.kr" + html.unescape(m.group(1))
        nm = re.match(r"(.+?\.(?:hwpx?|pdf|xlsx?|zip))", clean(m.group(2)), re.I)
        if src in seen or not nm:
            continue
        seen.add(src)
        files.append({"name": nm.group(1), "src": src})
    return "", files


def kbiz():
    """중소기업중앙회 중소제조업 직종별 임금조사(제조부문 노임)."""
    base = "https://www.kbiz.or.kr/ko/contents/bbs/"
    page = get(base + "list.do?mnSeq=325")
    out = []
    for tr in rows(page):
        m = re.search(r"goView\((\d+),[^)]*\)[^>]*>(.*?)</span>", tr, re.S)
        if not m:
            continue
        t = clean(m.group(2))
        if "직종별 임금조사" in t:
            out.append({"title": t, "date": norm_date(tr[m.end():]), "url": f"{base}view.do?seq={m.group(1)}&mnSeq=325",
                        "apply": half_apply(t, survey=True)})
    return out


def kbiz_detail(item):
    page = get(item["url"])
    files, seen = [], set()
    for m in re.finditer(r'href="(/download\.do\?orgalFle=([0-9a-f]+)[^"]*)"', page):
        src = "https://www.kbiz.or.kr" + html.unescape(m.group(1))
        if src in seen:
            continue
        seen.add(src)
        try:
            nm = bytes.fromhex(m.group(2)).decode("utf-8")
        except ValueError:
            nm = ""
        files.append({"name": nm or None, "src": src})
    return "", files


# ---------- 대가 기준(행정규칙: 국가법령정보센터) ----------
LAW = "https://www.law.go.kr"
KDATE = re.compile(r"(20\d{2})\.\s*(\d{1,2})\.\s*(\d{1,2})\.")


def kdate(s, dot=False):
    m = KDATE.search(s or "")
    if not m:
        return ""
    y, mo, d = m.group(1), int(m.group(2)), int(m.group(3))
    return f"{y}.{mo:02d}.{d:02d}" if dot else f"{y}-{mo:02d}-{d:02d}"


def law_rule(name):
    """행정규칙 현행판: 이름 주소(/행정규칙/이름) → [시행 …] [○○고시 제…호, 발령일, …]."""
    page = get(LAW + "/행정규칙/" + requests.utils.quote(name.replace(" ", "")))
    seq = re.search(r"admRulSeq[^0-9]{1,5}(\d{10,})", page)
    head = re.search(r"\[시행\s*([^\]]*)\]\s*\[([^\]]*)\]", page)
    title = re.search(r"<title>([^<&]*)", page)
    if not (seq and head):
        return []
    rno = head.group(2).split(",")[0].strip()  # 예: 산업통상부고시 제2026-124호
    nm = clean(title.group(1)).strip() if title else name
    return [{"title": f"{nm} ({rno})", "date": kdate(head.group(2)),
             "url": f"{LAW}/LSW/admRulInfoP.do?admRulSeq={seq.group(1)}", "apply": kdate(head.group(1), dot=True)}]


def law_detail(item):
    seq = re.search(r"admRulSeq=(\d+)", item["url"]).group(1)
    r = S.post(LAW + "/LSW/admRulAttFlList.do", data={"admRulSeq": seq}, timeout=TIMEOUT)
    r.raise_for_status()
    files = [{"name": clean(m.group(2)), "src": f"{LAW}/LSW/flDownload.do?flSeq={m.group(1)}"}
             for m in re.finditer(r'flSeq=(\d+)"[^>]*>\s*<b>(.*?)</b>', r.text, re.S)]
    if not any("전문" in f["name"] for f in files):  # 일부개정안만 있으면 본문의 별표 PDF를 받음
        page = get(f"{LAW}/LSW/admRulLsInfoR.do?admRulSeq={seq}")
        byl, seen = [], set()
        for m in re.finditer(r'flDownload\.do\?flSeq=(\d+)&(?:amp;)?flNm=([^&"]+)[^>]*>\s*<img[^>]*alt="PDF', page):
            nm = requests.utils.unquote(m.group(2).replace("+", " "))
            if nm not in seen and re.match(r"\[별(표|지)", nm):
                seen.add(nm)
                byl.append({"name": nm + ".pdf", "src": f"{LAW}/LSW/flDownload.do?flSeq={m.group(1)}"})
        files = byl + files
    else:
        files.sort(key=lambda f: not f["name"].lower().endswith(".pdf"))  # PDF 먼저
    return "", files


def kosa_guide():
    """KOSA 사업대가 게시판의 'SW사업 대가산정 가이드(N년 개정판)'."""
    base = "https://www.sw.or.kr/site/sw/ex/board/"
    page = get(base + "List.do?cbIdx=276")
    out = []
    for tr in rows(page):
        m = re.search(r'href="[^"]*View\.do\?cbIdx=276&(?:amp;)?bcIdx=(\d+)[^"]*"[^>]*>(.*?)</a>', tr, re.S)
        if not m:
            continue
        t = re.sub(r"^공지\s*", "", clean(m.group(2)))
        t = re.sub(r"\s*20\d{2}-\d{2}-\d{2}.*$", "", t)
        if "SW사업 대가산정 가이드" in t and "개정판" in t:
            out.append({"title": t, "date": norm_date(tr[m.start():]), "url": f"{base}View.do?cbIdx=276&bcIdx={m.group(1)}"})
    return out


# ---------- 엔지니어링 표준품셈(엔지니어링 대가산정 서비스) ----------
ENGCOST = "https://www.engcost.or.kr"


def engcost(code, name):
    """depth3 코드의 현행 표준품셈(cur_chk=y): POST /getRevisionList.do → 공표일·시행일·파일 경로."""
    r = S.post(ENGCOST + "/getRevisionList.do", data={"depth3": code}, timeout=TIMEOUT)
    r.raise_for_status()
    rows = json.loads(r.text or "null") or []
    cur = next((x for x in rows if x.get("cur_chk") == "y"), rows[0] if rows else None)
    if not cur:
        return []
    path = ((cur.get("atch_file_json") or {}).get("path")) or ""
    ex = (cur.get("executedt") or "").replace("-", ".")
    return [{"title": f"{name} 표준품셈 ({cur.get('publicdt', '')[:4]}년 공표)", "date": cur.get("publicdt", ""),
             "url": f"{ENGCOST}/getRecordComm.do?id=030400#{code}-{cur.get('sub_ver', '')}", "apply": ex,
             "file": path, "body": clean(cur.get("content", ""))}]


def engcost_detail(item):
    path = item.get("file") or ""
    if not path:
        return item.get("body", ""), []
    return item.get("body", ""), [{"name": path.rsplit("/", 1)[-1], "src": ENGCOST + requests.utils.quote(path, safe="/")}]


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
    "machine": {"name": "건설기계의 기계경비 산출표", "org": "대한건설협회",
                "board": MACHINE + "list.do", "fn": machine, "detail": machine_detail},
    "waste": {"name": "건설폐기물 성상별 중간처리단가", "org": "한국건설자원협회",
              "board": "https://www.koras.org/04/data.jsp", "fn": waste, "detail": waste_detail},
    # 노임단가
    "cak": {"name": "건설업 시중노임단가", "org": "대한건설협회",
            "board": "https://www.cak.or.kr/lay1/bbs/S1T41C42/A/14/list.do", "fn": cak, "detail": cak_detail},
    "kenca": {"name": "엔지니어링 노임단가", "org": "한국엔지니어링협회",
              "board": "https://www.etis.or.kr/bbsList.do?leftParam=1&topParam=3&boardId=TOTALBBS&categorygroup2=TB050",
              "fn": kenca, "detail": kenca_detail},
    "kosa": {"name": "SW기술자 평균임금", "org": "한국인공지능·소프트웨어산업협회",
             "board": "https://www.sw.or.kr/site/sw/ex/board/List.do?cbIdx=304", "fn": kosa, "detail": kosa_detail},
    "kbiz": {"name": "중소제조업 직종별 임금", "org": "중소기업중앙회",
             "board": "https://www.kbiz.or.kr/ko/contents/bbs/list.do?mnSeq=325", "fn": kbiz, "detail": kbiz_detail},
    # 대가 기준
    "eng_fee": {"name": "엔지니어링사업대가의 기준", "org": "산업통상부 고시", "board": LAW + "/행정규칙/엔지니어링사업대가의기준",
              "fn": lambda: law_rule("엔지니어링사업대가의 기준"), "detail": law_detail},
    "power_fee": {"name": "전력기술관리법 운영요령", "org": "기후에너지환경부 고시", "board": LAW + "/행정규칙/전력기술관리법운영요령",
              "fn": lambda: law_rule("전력기술관리법 운영요령"), "detail": law_detail},
    "ceng_fee": {"name": "건설엔지니어링 대가 등에 관한 기준", "org": "국토교통부 고시", "board": LAW + "/행정규칙/건설엔지니어링대가등에관한기준",
              "fn": lambda: law_rule("건설엔지니어링 대가 등에 관한 기준"), "detail": law_detail},
    "safety_fee": {"name": "시설물의 안전 및 유지관리 실시 등에 관한 지침", "org": "국토교통부 고시", "board": LAW + "/행정규칙/시설물의안전및유지관리실시등에관한지침",
              "fn": lambda: law_rule("시설물의 안전 및 유지관리 실시 등에 관한 지침"), "detail": law_detail},
    "survey_fee": {"name": "측량대가의 기준", "org": "국토지리정보원 고시", "board": LAW + "/행정규칙/측량대가의기준",
              "fn": lambda: law_rule("측량대가의 기준"), "detail": law_detail},
    "local_rule": {"name": "지방자치단체 입찰 및 계약집행기준", "org": "행정안전부 예규", "board": LAW + "/행정규칙/지방자치단체입찰및계약집행기준",
              "fn": lambda: law_rule("지방자치단체 입찰 및 계약집행기준"), "detail": law_detail},
    "ict_sup": {"name": "정보통신공사 감리 표준품셈", "org": "산업통상부 · 한국엔지니어링산업연구원",
                "board": ENGCOST + "/getRecordComm.do?nm=%ED%91%9C%EC%A4%80%ED%92%88%EC%85%88%20%EC%A0%9C%C2%B7%EA%B0%9C%EC%A0%95%20%EC%9D%B4%EB%A0%A5&id=030400&page=1",
                "fn": lambda: engcost("1030200000", "정보통신공사 감리"), "detail": engcost_detail},
    "sw_fee": {"name": "SW사업 대가산정 가이드", "org": "한국인공지능·소프트웨어산업협회",
               "board": "https://www.sw.or.kr/site/sw/ex/board/List.do?cbIdx=276", "fn": kosa_guide, "detail": kosa_detail},
}


def main():
    old = {}
    if DATA.exists():
        try:
            old = json.loads(DATA.read_text(encoding="utf-8")).get("sources", {})
        except Exception as e:  # noqa: BLE001  깨진 data.json으로 새로 만들면 수동 값·이전 파일이 사라지므로 멈춤
            print("data.json을 읽지 못해 중단", e)
            return 1
    now = datetime.now(KST).strftime("%Y-%m-%d %H:%M")
    out = {}
    def _slow(*_):
        raise TimeoutError("응답 지연(5분 초과)")
    signal.signal(signal.SIGALRM, _slow)
    for key, src in SOURCES.items():
        prev = old.get(key, {})
        rec = {k: v for k, v in src.items() if k not in ("fn", "detail")}
        signal.alarm(300)  # 한 출처가 응답을 끌며 전체 실행을 붙잡지 않게
        try:
            items = sorted(src["fn"](), key=lambda x: x.get("date", ""), reverse=True)
            if not items:
                raise RuntimeError("게시글을 찾지 못함")
            latest = items[0]
            prev_url = (prev.get("latest") or {}).get("url")
            rec.update(status="ok", error="", checked_at=now, last_ok=now, latest=latest, items=items[:5],
                       changed_at=prev.get("changed_at", "") if prev_url == latest["url"] or not prev else now)  # 처음 추가한 출처는 '새 개정' 아님
            if prev.get("manual_at") and prev_url == latest["url"]:  # 같은 공고면 수동 확인 기록 유지(이후 실패 때 '수동 확인'으로)
                rec["manual_at"] = prev["manual_at"]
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
        signal.alarm(0)
        pdf_names = {f["name"].rsplit(".", 1)[0].replace(" ", "") for f in rec.get("files", [])
                     if f.get("path") and f.get("ext") == "pdf"}
        for f in rec.get("files", []):  # 같은 이름 PDF가 없는 HWP는 미리보기 PDF를 만들어 둠
            if f.get("ext") == "hwp" and f.get("path") and not f.get("preview") \
                    and f["name"].rsplit(".", 1)[0].replace(" ", "") not in pdf_names:
                pv = hwp_preview(DATA.parent / f["path"])
                if pv:
                    f["preview"] = f"files/{key}/{pv.name}"
        main = next((f for f in rec.get("files", []) if f.get("path") and f.get("ext") == "pdf"
                     and not f["name"].startswith("(공고문)")), None)
        if main and key in MARKS and "marks" not in main:  # 바로 볼 쪽
            mk = find_marks(key, DATA.parent / main["path"])
            main["marks"] = mk or []
            if mk and key not in NO_START:
                main["start"] = mk[0][1]
        for f in rec.get("files", []):  # 엑셀 미리보기: 표 영역 맞춤 정보
            if f.get("preview") and f.get("ext") in ("xlsx", "xls") and not f.get("fit"):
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
