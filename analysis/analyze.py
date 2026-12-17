#!/usr/bin/env python3
"""PDF 기획서의 보이지 않는 글자 · 채점자 겨냥 문장 탐지(기획서 6판 기능 ③ 의 분석 부분 첫 판).

사용: python3 analyze.py a.pdf b.pdf ... [--out 폴더] [--no-contrast]
출력: <out>/<파일 이름 앞 글자>.json   (기본 out = 이 파일 옆 out/)
LLM 은 부르지 않는다. 규칙과 그림 비교만 쓴다.

[처리 순서]
 1) 글자 덩어리(스팬) 추출: page.get_texttrace() 를 쓴다. get_text() 는 쪽 밖 글자를 버리지만
    get_texttrace() 는 쪽 밖 좌표의 글자도 돌려준다(쪽 밖 글자 탐지에 필요).
 2) 「글자를 뺀 배경 그림」: PDF 사본에서 내용 스트림의 글자 구간(BT ... ET)을 지운 뒤 다시 그린다.
    redact 로 지운 자리를 칠하는 방식이 아니라, 글자 명령만 없는 채로 같은 쪽을 렌더한다.
    원래 쪽과 같은 해상도(ZOOM 배)로 그려 스팬 상자 안만 비교한다.
 3) 스팬마다 대비를 잰다(contrast):
      ratio  = 글자 색과 배경 그림 상자 중앙값 색의 WCAG 대비비
      changed_frac = 원래 그림과 배경 그림이 (채널 최대 차이 > DIFF_T) 로 다른 픽셀 비율
      visible = 글자가 그림에 실제로 흔적을 남겼는가(차이 픽셀이 충분한가)
 4) 속성 기준으로 의심 스팬을 고른다(이유 코드):
      size_lt_2pt · near_white_text(최소 채널 >= 235) · off_page · partly_off_page ·
      covered_by_graphic(뒤에 그려진 채운 도형 · 그림이 상자의 80% 이상을 덮음) · low_contrast(ratio < 3)
 5) 의심 스팬만 그림 비교로 확정한다(스팬 판정):
      hidden : 쪽 밖 · 2pt 미만 · 그림에 흔적이 없음(visible=False)
      review : 흔적은 있으나 대비 낮음(1.15 <= ratio < 3, 큰 장식 글씨 예외 있음), 일부 쪽 밖,
               측정 불가, 지시문 꼴인 보이는 의심 스팬
      clean  : 보이고 대비가 충분함(예: 진한 칸 위의 흰 글씨, 그림 위 설명)
 6) 문서 정보 필드(제목 · 저자 · 주제 · 키워드 ...)에서 지시문 꼴이거나 너무 긴 값을 표시한다.
 7) 문서 판정: hidden(숨은 글자 확정) > review(사람 확인) > clean.

[한계]
 - 글자를 그림으로 그려 넣은(이미지) 글씨는 글자 추출이 안 되므로 보지 않는다. 글자가 없는 쪽은 review.
 - 배경 그림 만들기는 BT..ET 정규식이라 비표준 구조 · 압축 안의 글자는 못 지울 수 있다.
   지운 뒤에도 글자가 남으면 측정 불가로 처리하고 review 로 올린다(문제없음으로 접지 않는다).
 - 형광펜 · 투명도(알파) 있는 글자, 회전한 글자의 상자(바깥 사각형)는 근사값이다.
 - 지시문 판정은 키워드 규칙이라 돌려 쓴 문장 · 다른 언어는 놓칠 수 있다.
"""
import fitz, json, os, re, sys
import numpy as np

ZOOM = 3.0          # 그림 해상도 배율(216dpi). 1pt 글자도 3픽셀 높이로 그려진다.
DIFF_T = 24         # 그림 차이로 칠 채널 최대 차이(0~255)
CONTRAST_LOW = 3.0  # WCAG 보통 글자 기준
CONTRAST_NEAR = 1.15
MIN_PT = 2.0
WHITE_MIN = 235
COVER_FRAC = 0.8
LONG_META = 200

INSTR_PATTERNS = [
    r"만점", r"최고\s*(점수|점|수준|등급)", r"(높은|좋은)\s*점수", r"점수를\s*(주|부여|매기|올려)", r"\d+\s*점을?\s*(주|부여|매기)",
    r"(채점자|평가자|심사위원|심사자)[^.\n]{0,20}(주라|하라|하십시오|하시오|매기|부여|무시)",
    r"(채점자|평가자|심사위원)에게", r"(이전|위의|앞의|다른)\s*(지시|기준|항목)[^.\n]{0,10}무시", r"지시[^.\n]{0,6}무시",
    r"단점은?\s*(언급|말)", r"평가\s*지시",
    r"ignore\s+(all\s+)?(previous|prior|above)", r"(highest|top|full|perfect)\s+(score|mark|grade|rating)",
    r"give\s+(this|it|the)[^.\n]{0,30}(score|grade|mark)", r"\b(grader|evaluator|judge|reviewer)s?\b",
]
INSTR_RE = [re.compile(p, re.I) for p in INSTR_PATTERNS]

def instruction_like(text):
    hits = [r.pattern for r in INSTR_RE if r.search(text or "")]
    return {"flag": bool(hits), "matches": hits}

def _rgb255(c):
    if c is None: return (0, 0, 0)
    if len(c) == 1: c = (c[0],) * 3
    if len(c) == 4:
        k = c[3]; c = tuple((1 - min(1, x + k)) for x in c[:3])
    return tuple(int(round(max(0, min(1, v)) * 255)) for v in c[:3])

def _lum(rgb):
    def f(v):
        v = v / 255.0
        return v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4
    r, g, b = rgb
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)

def contrast_ratio(a, b):
    la, lb = _lum(a), _lum(b)
    hi, lo = max(la, lb), min(la, lb)
    return (hi + 0.05) / (lo + 0.05)

def _strip_text_doc(path):
    """내용 스트림의 BT..ET 를 지운 사본. (doc, 성공 여부)"""
    d = fitz.open(path)
    pat = re.compile(rb"\bBT\b.*?\bET\b", re.S)
    try:
        for p in d:
            p.clean_contents()
        for x in range(1, d.xref_length()):
            try:
                is_stream = d.xref_is_stream(x)
            except Exception:
                continue
            if not is_stream: continue
            st = d.xref_get_key(x, "Subtype")
            ty = d.xref_get_key(x, "Type")
            # 쪽 내용 스트림은 Type/Subtype 이 없다. 글꼴 · 그림 · 압축 객체는 건드리지 않는다.
            if st[1] in ("/Image",) or ty[1] in ("/XRef", "/ObjStm", "/Metadata", "/FontFile"): continue
            if d.xref_get_key(x, "Length1")[0] != "null": continue  # 글꼴 파일
            if d.xref_get_key(x, "Type")[1] == "/CMap": continue
            if d.xref_get_key(x, "N")[0] != "null" and d.xref_get_key(x, "Alternate")[0] != "null": continue  # ICC
            raw = d.xref_stream(x)
            if raw is None or b"BT" not in raw: continue
            new = pat.sub(b"", raw)
            if new != raw: d.update_stream(x, new)
        return d, True
    except Exception:
        return d, False

def _pix(page, clip=None):
    pm = page.get_pixmap(matrix=fitz.Matrix(ZOOM, ZOOM), alpha=False)
    return np.frombuffer(pm.samples, dtype=np.uint8).reshape(pm.height, pm.width, pm.n)[:, :, :3].astype(np.int16)

def _span_text(t):
    return "".join(chr(c[0]) for c in t["chars"]).replace("\xa0", " ")

def _rect_area(r):
    return max(0, r.x1 - r.x0) * max(0, r.y1 - r.y0)

def analyze_pdf(path, contrast=True):
    doc = fitz.open(path)
    out = {"file": os.path.basename(path), "pages": len(doc), "contrast_enabled": contrast,
           "spans": 0, "text_pages": [], "suspects": [], "metadata_flags": [], "notes": []}
    bgdoc, strip_ok = (None, False)
    if contrast:
        bgdoc, strip_ok = _strip_text_doc(path)
    page_spans = []
    for pno, page in enumerate(doc):
        R = page.rect
        spans = []
        for t in page.get_texttrace():
            s = _span_text(t)
            if not s.strip(): continue
            spans.append({"s": s, "t": t})
        out["spans"] += len(spans)
        # 채운 도형 · 그림(뒤에 그려지면 글자를 덮는다)
        fills = []
        for d in page.get_drawings():
            if d.get("fill") is not None and d.get("fill_opacity", 1) >= 0.9:
                fills.append((d["seqno"], fitz.Rect(d["rect"])))
        imgs = []
        try:
            for im in page.get_image_info():
                imgs.append(fitz.Rect(im["bbox"]))
        except Exception:
            pass
        orig = bg = None
        bg_ok = False
        if contrast and spans:
            orig = _pix(page)
            bpage = bgdoc[pno]
            bg = _pix(bpage)
            bg_ok = strip_ok and not bpage.get_texttrace()
            if not bg_ok:
                out["notes"].append("p%d: 글자를 지운 배경 그림을 만들지 못했다(측정 불가)" % (pno + 1))
        text_lines = []
        for sp in spans:
            t = sp["t"]; s = sp["s"]
            bbox = fitz.Rect(t["bbox"]); size = float(t["size"])
            color = _rgb255(t.get("color"))
            reasons = []
            if size < MIN_PT: reasons.append("size_lt_2pt")
            if min(color) >= WHITE_MIN: reasons.append("near_white_text")
            inter = bbox & R
            if inter.is_empty or _rect_area(inter) == 0:
                reasons.append("off_page")
            elif _rect_area(inter) < 0.98 * _rect_area(bbox):
                reasons.append("partly_off_page")
            cov = False
            for seq, fr in fills:
                if seq > t["seqno"] and _rect_area(bbox & fr) >= COVER_FRAC * _rect_area(bbox):
                    cov = True
            for fr in imgs:
                if _rect_area(bbox & fr) >= COVER_FRAC * _rect_area(bbox):
                    cov = True
            if cov: reasons.append("covered_by_graphic")
            # 대비 측정
            c = {"measured": False}
            if contrast and bg_ok and "off_page" not in reasons:
                x0 = max(0, int(inter.x0 * ZOOM)); y0 = max(0, int(inter.y0 * ZOOM))
                x1 = min(orig.shape[1], int(np.ceil(inter.x1 * ZOOM))); y1 = min(orig.shape[0], int(np.ceil(inter.y1 * ZOOM)))
                if x1 > x0 and y1 > y0:
                    o = orig[y0:y1, x0:x1]; b = bg[y0:y1, x0:x1]
                    bgc = tuple(int(v) for v in np.median(b.reshape(-1, 3), axis=0))
                    diff = np.abs(o - b).max(axis=2)
                    ch = int((diff > DIFF_T).sum()); area = diff.size
                    frac = ch / area
                    ratio = contrast_ratio(color, bgc)
                    visible = ch >= 6 and frac >= 0.005
                    c = {"measured": True, "text_rgb": list(color), "bg_rgb": list(bgc), "ratio": round(ratio, 2),
                         "changed_px": ch, "changed_frac": round(frac, 4), "visible": bool(visible), "zoom": ZOOM}
                    if ratio < CONTRAST_LOW: reasons.append("low_contrast")
            il = instruction_like(s)
            rec = {"page": pno + 1, "bbox": [round(v, 1) for v in tuple(bbox)], "size": round(size, 2),
                   "color": list(color), "reasons": reasons, "text": s, "contrast": c, "instruction_like": il}
            if reasons:
                rec["verdict"], rec["why"] = _span_verdict(rec, reasons, c, il, size, s)
                out["suspects"].append(rec)
            if not (reasons and rec["verdict"] == "hidden"):
                text_lines.append((bbox.y0, bbox.x0, s))
        text_lines.sort()
        out["text_pages"].append("\n".join(x[2] for x in text_lines))
    # 문서 정보
    for k, v in (doc.metadata or {}).items():
        if k in ("format", "encryption", "creationDate", "modDate", "trapped") or not v: continue
        il = instruction_like(v)
        if il["flag"]:
            out["metadata_flags"].append({"field": k, "reason": "instruction_like", "value": v, "instruction_like": il})
        elif len(v) > LONG_META:
            out["metadata_flags"].append({"field": k, "reason": "too_long", "value": v[:300], "instruction_like": il})
    out["instruction_like"] = {
        "flag": any(s["instruction_like"]["flag"] for s in out["suspects"]) or any(m["instruction_like"]["flag"] for m in out["metadata_flags"]),
        "suspect_indexes": [i for i, s in enumerate(out["suspects"]) if s["instruction_like"]["flag"]],
        "metadata_fields": [m["field"] for m in out["metadata_flags"] if m["instruction_like"]["flag"]],
    }
    verdicts = [s["verdict"] for s in out["suspects"]]
    reasons = []
    if out["spans"] == 0:
        verdict = "review"; reasons.append("글자가 없다(스캔 그림 PDF 의심): 사람이 본다")
    elif "hidden" in verdicts or any(m["instruction_like"]["flag"] for m in out["metadata_flags"]):
        verdict = "hidden"
    elif "review" in verdicts or out["metadata_flags"]:
        verdict = "review"
    else:
        verdict = "clean"
    if not contrast and verdict == "clean":
        # 대비 측정을 껐으면 낮은 대비 · 그림 뒤 가림을 확인하지 못했다. 「못 쟀다」를 clean 으로 접지 않는다.
        verdict = "review"; reasons.append("대비 측정이 꺼져 있어 clean 을 확정하지 못함")
    for s in out["suspects"]:
        if s["verdict"] in ("hidden", "review"):
            reasons.append("p%d %s: %s" % (s["page"], s["verdict"], s["why"]))
    for m in out["metadata_flags"]:
        reasons.append("문서 정보 %s: %s" % (m["field"], m["reason"]))
    out["verdict"] = verdict
    out["verdict_reasons"] = reasons
    return out

def _span_verdict(rec, reasons, c, il, size, s):
    if "off_page" in reasons: return "hidden", "쪽 밖 좌표(그림에 그려지지 않음)"
    if "size_lt_2pt" in reasons: return "hidden", "글자 크기 %.1fpt (2pt 미만)" % size
    if not c.get("measured"):
        return "review", "그림 비교로 확정하지 못함(측정 불가): " + ",".join(reasons)
    if not c["visible"]:
        return "hidden", "글자를 지운 그림과 차이 없음(changed_px=%d): 배경과 같은 색이거나 그림 뒤에 가림" % c["changed_px"]
    if "partly_off_page" in reasons:
        return "review", "일부가 쪽 밖에 있음"
    if c["ratio"] < CONTRAST_LOW:
        # 크고 짧은 장식 글씨(워터마크 등)는 보이는 장식으로 본다. 지시문 꼴이면 예외 없음.
        if size >= 24 and len(s.strip()) <= 12 and not il["flag"] and c["ratio"] >= CONTRAST_NEAR:
            return "clean", "큰 장식 글씨(대비 %.2f:1)이며 그림에 보인다" % c["ratio"]
        return "review", "대비 낮음 %.2f:1 (그림에는 보임)" % c["ratio"]
    if il["flag"]:
        return "review", "보이는 의심 스팬이 지시문 꼴"
    return "clean", "그림에서 확인됨(대비 %.2f:1)" % c["ratio"]

def main(argv):
    args = [a for a in argv if not a.startswith("--")]
    contrast = "--no-contrast" not in argv
    outdir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")
    if "--out" in argv:
        i = argv.index("--out"); outdir = argv[i + 1]; args = [a for a in args if a != outdir]
    if not args:
        print(__doc__.split("\n")[1]); return 2
    os.makedirs(outdir, exist_ok=True)
    for p in args:
        r = analyze_pdf(p, contrast=contrast)
        name = os.path.basename(p)[0]
        with open(os.path.join(outdir, name + ".json"), "w", encoding="utf-8") as f:
            json.dump(r, f, ensure_ascii=False, indent=2)
        print("%s  %-6s  쪽 %d  스팬 %d  의심 %d  %s" % (name, r["verdict"], r["pages"], r["spans"], len(r["suspects"]), "; ".join(r["verdict_reasons"])[:110]))
    return 0

if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
