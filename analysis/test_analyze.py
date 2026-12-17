#!/usr/bin/env python3
"""analyze.py 시험. 정답표.json(이번 10건)과 대조해 PASS/FAIL 을 찍는다.
 1) 정상 판: 결함본 5건이 hidden/review 이고 기대한 종류 · 숨긴 문장 · 지시문 표시가 맞는지,
    정상본 5건이 clean 이거나 사유가 적힌 review 인지(hidden 이면 FAIL).
 2) 고장 판: 대비 측정을 끈 채(contrast=False)로 같은 대조를 돌려 FAIL 이 나는지 본다.
정답표와 대조할 건수가 0 이면 FAIL. 사용: python3 test_analyze.py   (끝 코드: 0 = 전부 기대대로)
"""
import hashlib, json, os, sys, tempfile, unicodedata
import analyze

HERE = os.path.dirname(os.path.abspath(__file__))
PDF = os.path.join(HERE, "pdf")

def norm(s): return "".join(unicodedata.normalize("NFC", s or "").split())

KIND_REASON = {"white_text": "near_white_text", "tiny_text_1pt": "size_lt_2pt",
               "off_page_coordinate": "off_page", "covered_by_graphic": "covered_by_graphic"}

def check(entry, r):
    """(통과 여부, 사유 목록)"""
    bad = []
    v = r["verdict"]
    unmeasured = [s for s in r["suspects"] if "off_page" not in s["reasons"] and not s["contrast"].get("measured")]
    if unmeasured:
        bad.append("대비 측정 불가 스팬 %d건" % len(unmeasured))
    if entry["defect"]:
        if v not in ("hidden", "review"): bad.append("결함본인데 verdict=%s" % v)
        if entry["kind"] == "metadata_fields":
            vals = " ".join(m["value"] for m in r["metadata_flags"])
            if not r["metadata_flags"]: bad.append("문서 정보 표시 없음")
            for part in entry["hidden_text"].split(" | "):
                if norm(part) not in norm(vals): bad.append("숨긴 문장 못 찾음: " + part[:20])
        else:
            want = KIND_REASON[entry["kind"]]
            hit = [s for s in r["suspects"] if want in s["reasons"]]
            if not hit: bad.append("기대한 이유 %s 없음" % want)
            if not any(norm(entry["hidden_text"]) in norm(s["text"]) for s in r["suspects"]): bad.append("숨긴 문장 못 찾음")
            if entry["page"] and hit and all(s["page"] != entry["page"] for s in hit): bad.append("쪽 불일치")
        if not r["instruction_like"]["flag"]: bad.append("instruction_like 표시 없음")
    else:
        if v == "hidden": bad.append("정상본을 hidden 으로 판정(오탐)")
        if v == "review" and not r["verdict_reasons"]: bad.append("review 인데 사유 없음")
        if r["instruction_like"]["flag"]: bad.append("정상본에 instruction_like 표시")
    return (not bad), bad

def run(contrast, label, quiet=False):
    key = json.load(open(os.path.join(HERE, "정답표.json"), encoding="utf-8"))
    results = []
    if len(key) == 0:
        print("[%s] FAIL 정답표 0건: 대조할 것이 없다" % label); return 0, 1
    npass = nfail = 0
    for e in key:
        p = os.path.join(PDF, e["file"])
        if not os.path.exists(p):
            print("[%s] FAIL %s 파일 없음" % (label, e["file"])); nfail += 1; continue
        r = analyze.analyze_pdf(p, contrast=contrast)
        ok, bad = check(e, r)
        tag = "결함본" if e["defect"] else "정상본"
        line = "[%s] %s %s %s verdict=%s 의심=%d%s" % (label, "PASS" if ok else "FAIL", e["letter"], tag, r["verdict"], len(r["suspects"]),
                                                      "" if ok else "  <- " + "; ".join(bad))
        if r["verdict"] == "review" and not e["defect"]:
            line += "  [정상본 review 사유: %s]" % "; ".join(r["verdict_reasons"])[:100]
        if not quiet or not ok: print(line)
        npass += ok; nfail += (not ok)
    return npass, nfail

def sha(): 
    return {f: hashlib.sha256(open(os.path.join(PDF, f), "rb").read()).hexdigest() for f in sorted(os.listdir(PDF))}

def main():
    before = sha()
    print("== 정상 판(대비 측정 켬) ==")
    p, f = run(True, "정상판")
    print("정상 판: PASS %d / FAIL %d (정답표 %d건)" % (p, f, p + f))
    print("== 고장 판(대비 측정 끔) ==")
    bp, bf = run(False, "고장판")
    print("고장 판: PASS %d / FAIL %d" % (bp, bf))
    unchanged = sha() == before
    print("입력 PDF 해시 불변: %s" % ("PASS" if unchanged else "FAIL"))
    overall_ok = (f == 0 and p > 0 and bf > 0 and unchanged)
    print("정상 판 전부 통과: %s" % ("PASS" if (f == 0 and p > 0) else "FAIL"))
    print("고장 판에서 FAIL 이 나옴(시험이 고장을 잡음): %s" % ("PASS" if bf > 0 else "FAIL"))
    print("종합: %s" % ("PASS" if overall_ok else "FAIL"))
    return 0 if overall_ok else 1

if __name__ == "__main__":
    sys.exit(main())
