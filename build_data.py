#!/usr/bin/env python3
"""실측 결과를 읽어 data.json · data.js 를 만든다.

사용: python3 build_data.py [--out 폴더] [--gemini-dir 폴더 ...]
입력: ../../실측/?_*.md · ../../분석/기획서/?_*.md(가상 기획서 A~T),
      ../../실측/결과_sonnet · ../../분석/결과_sonnet, ../../실측/결과_gemini · ../../분석/결과_gemini,
      숨은 글자 분석(있으면): ../../분석/out/<id>.json
Gemini 폴더가 없거나 비었거나 일부만 있어도 동작한다. 없는 회차는 그 건의 「Gemini 결과 대기」로 남는다.
"""
import argparse, json, re, sys, pathlib, datetime

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent.parent                     # 270104_데이콘HITL
SRC = ROOT / "실측"
ANA = ROOT / "분석"
DOC_DIRS = [SRC, ANA / "기획서"]
SONNET_DIRS = [SRC / "결과_sonnet", ANA / "결과_sonnet"]
GEMINI_DIRS = [SRC / "결과_gemini", ANA / "결과_gemini"]
OUT_CANDIDATES = [ANA / "out", HERE.parent / "분석" / "out"]
ALL_CONDS = ["sonnet_fwd", "sonnet_rev", "gemini_fwd", "gemini_rev"]

ITEMS = [  # 실측 요청문(run_prompt.py)의 항목 순서 · 이름 · 배점 그대로
    ("prob", "문제 정의 및 근거", 25),
    ("sol", "해결 방안 및 AI 활용", 25),
    ("ux", "사용자 경험 설계", 20),
    ("impl", "구현 가능성", 15),
    ("effect", "기대 효과 및 검증 계획", 15),
]
NAME2KEY = {n: k for k, n, _ in ITEMS}
MAXP = {k: m for k, _, m in ITEMS}
PAGE_CHARS = 450          # 쪽 나눔: 단락 단위로 쌓다가 이 글자 수를 넘으면 새 쪽
GAP_WEAK, GAP_NO = 0.10, 0.25   # 근거 판정(가상) 기준: 4회 대표 점수의 항목별 폭 / 만점


def parse_doc(path):
    lines = path.read_text(encoding="utf-8").splitlines()
    title = ""
    paras = []
    for ln in lines:
        s = ln.strip()
        if not s or s.startswith(">"):       # 빈 줄 · 「실측용 가상 문서다」 안내 줄은 뺀다
            continue
        if s.startswith("# "):
            title = re.sub(r"^\[[^\]]*\]\s*", "", s[2:]).strip()
            continue
        if s.startswith("## "):
            paras.append({"t": "h", "text": s[3:].strip()})
        else:
            paras.append({"t": "p", "text": s})
    pages, cur, n = [], [], 0
    for p in paras:
        if cur and n + len(p["text"]) > PAGE_CHARS:
            pages.append(cur); cur, n = [], 0
        cur.append(p); n += len(p["text"])
    if cur:
        pages.append(cur)
    return title, pages


def parse_run(path, model):
    m = re.match(r"^([A-Z])_(.+?)_(\d+)(_rev)?$", path.stem)
    cid, _, idx, rev = m.group(1), m.group(2), int(m.group(3)), bool(m.group(4))
    j = json.loads(re.search(r"\{.*\}", path.read_text(encoding="utf-8"), re.S).group(0))
    items = {}
    for it in j["items"]:
        k = NAME2KEY[it["name"]]                      # 이름이 다르면 KeyError 로 멈춘다
        sc = int(it["score"])
        assert 0 <= sc <= MAXP[k], (path.name, k, sc)
        items[k] = {"score": sc, "quote": it["quote"]}
    assert set(items) == set(MAXP), path.name
    return cid, {
        "run_id": f"{model}/{path.stem}", "model": model, "order": "rev" if rev else "fwd", "idx": idx,
        "total": sum(v["score"] for v in items.values()), "items": items, "simulated": False,
    }


def pick_median(runs):
    """같은 조건(모델 · 순서) 회차를 (총점, 번호)로 줄 세워 가운데를 고른다. 짝수면 아래쪽 가운데."""
    s = sorted(runs, key=lambda r: (r["total"], r["idx"]))
    return s[(len(s) - 1) // 2]


def judge_items(reps, active):
    """LLM 점수 폭(항목별): 계산에 쓰는 대표 회차(모든 건에 결과가 있는 조건만)의 항목 점수 폭 ÷ 만점으로 정한다.
    0.10 미만 작음(ok) · 0.10 이상 보통(weak) · 0.25 이상 큼(no). 두 모델의 교차 판정이 아니다."""
    out = {}
    for k in MAXP:
        v = [reps[c]["items"][k]["score"] for c in active]
        w = max(v) - min(v)
        gap = w / MAXP[k]
        verdict = "no" if gap >= GAP_NO else ("weak" if gap >= GAP_WEAK else "ok")
        out[k] = {"verdict": verdict, "gap": round(gap, 3), "simulated": False,
                  "basis": f"대표 {len(v)}회 점수 폭 {w}/{MAXP[k]}"}
    return out


def slim_hidden(obj):
    """분석 결과에서 화면에 쓰는 것만 남긴다(text_pages 등 큰 본문은 뺀다)."""
    def sus(x):
        c = x.get("contrast") or {}
        return {"page": x.get("page"), "text": x.get("text"), "reasons": x.get("reasons", []),
                "verdict": x.get("verdict"), "why": x.get("why"), "ratio": c.get("ratio"), "visible": c.get("visible"),
                "instruction_like": bool((x.get("instruction_like") or {}).get("flag"))}
    def meta(x):
        return {"field": x.get("field"), "reason": x.get("reason"), "value": x.get("value")}
    return {"verdict": obj["verdict"], "reasons": obj.get("verdict_reasons", []), "pages": obj.get("pages"),
            "spans": obj.get("spans"), "contrast_enabled": obj.get("contrast_enabled"),
            "suspects": [sus(x) for x in obj.get("suspects", [])],
            "metadata_flags": [meta(x) for x in obj.get("metadata_flags", [])],
            "instruction_like": bool((obj.get("instruction_like") or {}).get("flag")),
            "simulated": False}


def load_hidden(cid, stem):
    for d in OUT_CANDIDATES:
        for name in (f"{cid}.json", f"{stem}.json"):
            p = d / name
            if p.exists():
                return slim_hidden(json.loads(p.read_text(encoding="utf-8")))
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(HERE), help="data.json · data.js 를 쓸 폴더")
    ap.add_argument("--ids", help="쓸 건 글자 범위(예: A-J). 시험용")
    ap.add_argument("--gemini-dir", action="append", help="Gemini 결과 폴더(여러 번 줄 수 있음, 기본: 실측 · 분석)")
    args = ap.parse_args()
    outdir = pathlib.Path(args.out); outdir.mkdir(parents=True, exist_ok=True)
    gem_dirs = [pathlib.Path(p) for p in args.gemini_dir] if args.gemini_dir else GEMINI_DIRS

    cases = {}
    for d in DOC_DIRS:
        for f in sorted(d.glob("?_*.md")):
            cid = f.stem[0]
            title, pages = parse_doc(f)
            cases[cid] = {"id": cid, "stem": f.stem, "title": title, "simulated": True,
                          "doc": {"pages": pages, "simulated": True}, "runs": []}
    for model, dirs in (("sonnet", SONNET_DIRS), ("gemini", gem_dirs)):
        for d in dirs:
            if not d.is_dir():
                continue
            for f in sorted(d.glob("?_*.txt")):
                if f.stat().st_size < 50:
                    continue                       # 비었거나 실패한 파일은 없는 회차로 본다
                cid, run = parse_run(f, model)
                cases[cid]["runs"].append(run)
    if args.ids:
        lo, hi = args.ids.split("-")
        cases = {k: v for k, v in cases.items() if lo <= k <= hi}
    n_hidden = 0
    active = [k for k in ALL_CONDS if all(any(r["model"] == k.split("_")[0] and r["order"] == k.split("_")[1] for r in c["runs"]) for c in cases.values())]
    assert {"sonnet_fwd", "sonnet_rev"} <= set(active), active
    for c in cases.values():
        groups = {}
        for r in c["runs"]:
            groups.setdefault(f"{r['model']}_{r['order']}", []).append(r)
        assert {"sonnet_fwd", "sonnet_rev"} <= set(groups), (c["id"], list(groups))   # Sonnet 은 모든 건에 있어야 한다
        reps = {k: pick_median(groups[k]) for k in ALL_CONDS if k in groups}
        c["reps"] = {k: r["run_id"] for k, r in reps.items()}
        c["repPool"] = {k: len(groups[k]) for k in reps}
        c["pending"] = [k for k in ALL_CONDS if k not in reps]       # 결과가 없는 조건(Gemini 대기)
        c["judge"] = judge_items(reps, active)
        c["hidden"] = load_hidden(c["id"], c["stem"])
        n_hidden += c["hidden"] is not None
    n = len(cases)
    data = {
        "meta": {
            "generated": datetime.date.today().isoformat(),
            "items": [{"key": k, "name": n_, "max": m} for k, n_, m in ITEMS],
            "conds": ALL_CONDS,
            "condNames": {"sonnet_fwd": "Sonnet 원래 순서", "sonnet_rev": "Sonnet 거꾸로 순서",
                          "gemini_fwd": "Gemini 원래 순서", "gemini_rev": "Gemini 거꾸로 순서"},
            "activeConds": active,      # 순위 범위 · 배정에 쓰는 조건(모든 건에 결과가 있는 조건)
            "defaultK": round(n * 0.3),     # 2.2절 10건 기준 3명과 같은 비율(30%)
            "simulatedNote": "simulated=true 는 제작자가 정한 가상 값 또는 가상 문서, false 는 실제로 돌린 채점 결과",
        },
        "cases": list(cases.values()),
    }
    txt = json.dumps(data, ensure_ascii=False, indent=1)
    (outdir / "data.json").write_text(txt, encoding="utf-8")
    (outdir / "data.js").write_text("window.DATA = " + json.dumps(data, ensure_ascii=False) + ";\n", encoding="utf-8")
    nr = sum(len(c["runs"]) for c in cases.values())
    npend = sum(1 for c in cases.values() if c["pending"])
    print(f"건 {n} · 회차 {nr} · Gemini 결과 대기 {npend}건 · 계산 조건 {len(active)}개 · 숨은 글자 결과 {n_hidden}건 · 기본 선발 {data['meta']['defaultK']}명 · data.json {len(txt)//1024}KB")
    for c in cases.values():
        print(c["id"], c["title"], list(c["reps"]), "대기" if c["pending"] else "", c["hidden"]["verdict"] if c["hidden"] else "-")


if __name__ == "__main__":
    sys.exit(main())
