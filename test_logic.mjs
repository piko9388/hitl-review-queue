// 사용: node test_logic.mjs
// logic.js 의 순위 범위 · 경계 판정 · 상한 · 재계산을 대조한다. 끝에서 결함을 넣은 판 4개로 FAIL 이 나는지도 본다.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import os from "node:os";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const data = JSON.parse(fs.readFileSync(path.join(here, "data.json"), "utf8"));
// 원본 결과 폴더(제작자 작업 폴더)가 있으면 그것을, 없으면(공개 저장소) fixtures 사본을 쓴다.
const SRC_DIR = path.join(here, "../../실측");
const HAVE_SRC = fs.existsSync(path.join(SRC_DIR, "결과_sonnet"));
const analysisTxt = fs.readFileSync(HAVE_SRC ? path.join(SRC_DIR, "분석결과_10건.txt") : path.join(here, "fixtures/분석결과_10건.txt"), "utf8");
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "hitl_proto_"));
let SKIPPED = 0;

const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sorted = (a) => [...a].sort();

function suite(L) {
  const R = [];
  const t = (name, fn) => {
    try { const r = fn(); R.push(r === true ? { name, ok: true } : { name, ok: false, msg: String(r) }); }
    catch (e) { R.push({ name, ok: false, msg: "예외 " + e.message }); }
  };
  const all = data.cases, conds = data.meta.conds;
  const cases = all.filter((c) => c.id <= "J");   // 10건 실측 대조(A~J)는 기존 그대로 이 10건만으로 한다

  /* 자료 */
  t("자료: 10건 · 회차 140 · 건마다 대표 4회", () =>
    cases.length === 10 && cases.reduce((a, c) => a + c.runs.length, 0) === 140 &&
    cases.every((c) => conds.every((k) => L.repRun(c, k))) || "건 수 · 회차 수가 다르다");
  t("자료: 대표 회차가 같은 조건 회차의 가운데(짝수면 아래쪽)다", () => {
    for (const c of cases) for (const k of conds) {
      const pool = c.runs.filter((r) => `${r.model}_${r.order}` === k);
      if (L.pickMedian(pool).run_id !== c.reps[k]) return `${c.id} ${k}`;
    }
    return true;
  });
  t("자료: 합계가 항목 점수의 합이다", () =>
    cases.every((c) => c.runs.every((r) => r.total === Object.values(r.items).reduce((a, b) => a + b.score, 0))) || "합계 불일치");
  t("자료: 근거 인용 700개가 모두 원문에서 찾아진다(분석결과: 500/500 · 200/200)", () => {
    let n = 0, miss = 0;
    for (const c of cases) for (const r of c.runs) for (const it of Object.values(r.items)) { n++; if (!L.locateQuote(c, it.quote)) miss++; }
    return (n === 700 && miss === 0) || `찾은 ${n - miss}/${n}`;
  });

  /* 20건 · Gemini 결측 */
  const KT = all.filter((c) => c.id > "J");
  t("20건: A~T 20건 · 회차 240(Sonnet 200 + Gemini 40) · 기본 선발 6명", () =>
    all.length === 20 && all.reduce((a, c) => a + c.runs.length, 0) === 240 && data.meta.defaultK === 6 || "건 수 · 회차 수 · 기본값이 다르다");
  t("20건: K~T 는 Sonnet 건당 10회(원래 5 + 거꾸로 5), Gemini 0회, 대기 표시", () =>
    KT.length === 10 && KT.every((c) => c.runs.length === 10 && c.runs.every((r) => r.model === "sonnet") &&
      eq(L.condsOf(c, conds), ["sonnet_fwd", "sonnet_rev"]) && eq(L.pendingOf(c, conds), ["gemini_fwd", "gemini_rev"]) && eq(c.pending, ["gemini_fwd", "gemini_rev"])) || "K~T 구성이 다르다");
  t("20건: K~T 근거 인용 500개가 모두 원문에서 찾아진다", () => {
    let n = 0, miss = 0;
    for (const c of KT) for (const r of c.runs) for (const it of Object.values(r.items)) { n++; if (!L.locateQuote(c, it.quote)) miss++; }
    return (n === 500 && miss === 0) || `찾은 ${n - miss}/${n}`;
  });
  t("20건: 상한 = 6건(처음 4 + 재계산 2)", () => eq(L.capacity(20), { total: 6, first: 4, recalc: 2 }));
  t("결측: 순위표는 결과가 있는 건끼리 — Sonnet 은 1~20위, Gemini 는 1~10위, K 의 순위는 2개", () => {
    const rk = L.ranksByCond(all, conds);
    return rk.K.length === 2 && rk.A.length === 4 && Math.max(...all.map((c) => rk[c.id][0])) === 20 &&
      Math.max(...cases.map((c) => rk[c.id][2])) === 10 || JSON.stringify(rk.K);
  });
  t("결측: LLM 평균은 있는 회차만의 평균이다", () => {
    const k = all.find((c) => c.id === "K"), t2 = [L.repRun(k, "sonnet_fwd").total, L.repRun(k, "sonnet_rev").total];
    return Math.abs(L.llmMean(k, conds) - (t2[0] + t2[1]) / 2) < 1e-9 || L.llmMean(k, conds);
  });
  t("결측: 20건 배정이 상한 안이고 모두 배정된다", () => {
    const p = L.buildPlan(all, 6, conds), d = all.filter((c) => p.info[c.id].tier === "double").length;
    return (d <= p.cap.first && all.every((c) => p.info[c.id].judges.length >= 1) && eq(p.cap, { total: 6, first: 4, recalc: 2 })) || `두 사람 ${d}`;
  });
  t("결측: Gemini 가 전부 없어도(20건 모두 Sonnet 2회) 배정 · 재계산이 돈다", () => {
    const cs = JSON.parse(JSON.stringify(all)).map((c) => { c.runs = c.runs.filter((r) => r.model === "sonnet"); delete c.reps.gemini_fwd; delete c.reps.gemini_rev; return c; });
    const p = L.buildPlan(cs, 6, conds), rv = {}; cs.forEach((c) => { rv[c.id] = {}; p.info[c.id].judges.forEach((j) => { rv[c.id][j] = Math.round(L.llmMean(c, conds)); }); });
    const r = L.recalc(cs, p, rv, conds, {});
    return (cs.every((c) => p.info[c.id].ranks.length === 2) && r.rows.length === 20) || "2회 순위가 아니다";
  });
  t("결측: 일부 건에만 있는 조건(Gemini)은 계산에서 뺀다 — 계산 조건은 Sonnet 2개, A 도 2회 순위만", () => {
    const p = L.buildPlan(all, 6, conds);
    return (eq(L.activeConds(all, conds), ["sonnet_fwd", "sonnet_rev"]) && eq(p.conds, ["sonnet_fwd", "sonnet_rev"]) &&
      all.every((c) => p.info[c.id].ranks.length === 2) && eq(p.info.A.ranks, L.ranksByCond(all, ["sonnet_fwd", "sonnet_rev"]).A)) || JSON.stringify(p.info.A.ranks);
  });
  t("결측: Gemini 점수를 바꿔도 20건의 순위 범위 · 배정이 그대로다(계산에 안 쓰임)", () => {
    const base = L.buildPlan(all, 6, conds), cs = JSON.parse(JSON.stringify(all));
    for (const c of cs) for (const r of c.runs) if (r.model === "gemini") r.total = 0;
    const p = L.buildPlan(cs, 6, conds);
    return eq(Object.values(p.info).map((x) => [x.range, x.tier, x.judges]), Object.values(base.info).map((x) => [x.range, x.tier, x.judges])) || "Gemini 점수가 계산에 들어갔다";
  });
  t("결측: 눈금이 섞이지 않아 A(Sonnet 9 · 9위)는 걸치지 않는다", () => {
    const p = L.buildPlan(all, 6, conds); return (!p.info.A.reasons.includes("range") && p.info.A.range.min === 9) || JSON.stringify(p.info.A);
  });
  t("모두 채움: 20건 모두 Gemini 가 있으면 4회 기준으로 돌아간다", () => {
    const cs = JSON.parse(JSON.stringify(all));
    for (const c of cs) if (!c.reps.gemini_fwd) for (const [k, src] of [["gemini_fwd", "sonnet_fwd"], ["gemini_rev", "sonnet_rev"]]) {
      const base = c.runs.find((r) => r.run_id === c.reps[src]), id = `${c.id}_g_${k}`;
      c.runs.push({ ...base, run_id: id, model: "gemini", total: base.total - 2 }); c.reps[k] = id;
    }
    const p = L.buildPlan(cs, 6, conds);
    return (eq(L.activeConds(cs, conds), conds) && cs.every((c) => p.info[c.id].ranks.length === 4)) || JSON.stringify(p.conds);
  });
  /* build_data.py: Gemini 폴더가 없거나 비었거나 일부만 있어도 동작. 원본 결과 폴더가 없으면 건너뛰고 건수를 따로 찍는다(PASS 로 세지 않음) */
  const tb = HAVE_SRC ? t : (name) => { SKIPPED++; };
  const build = (extra) => {
    const out = fs.mkdtempSync(path.join(SCRATCH, "build_"));
    const r = spawnSync("python3", [path.join(here, "build_data.py"), "--out", out, ...extra], { encoding: "utf-8" });
    return { r, out, d: r.status === 0 ? JSON.parse(fs.readFileSync(path.join(out, "data.json"), "utf8")) : null };
  };
  tb("빌드: Gemini 폴더가 비어 있어도 20건이 만들어지고 전부 대기다", () => {
    const e = fs.mkdtempSync(path.join(SCRATCH, "gem_empty_")), b = build(["--gemini-dir", e]);
    return (b.d && b.d.cases.length === 20 && b.d.cases.every((c) => c.pending.length === 2) && b.d.cases.every((c) => !c.reps.gemini_fwd)) || b.r.stderr.slice(-200);
  });
  tb("빌드: Gemini 폴더가 아예 없어도 동작한다", () => {
    const b = build(["--gemini-dir", path.join(SCRATCH, "없는폴더_" + Date.now())]);
    return (b.d && b.d.cases.length === 20 && b.d.cases.every((c) => c.pending.length === 2)) || b.r.stderr.slice(-200);
  });
  tb("빌드: Gemini 가 일부만(A 만) 있으면 A 는 4회, 나머지는 대기", () => {
    const g = fs.mkdtempSync(path.join(SCRATCH, "gem_part_")), src = path.join(here, "../../실측/결과_gemini");
    for (const f of fs.readdirSync(src)) if (f.startsWith("A_")) fs.copyFileSync(path.join(src, f), path.join(g, f));
    const b = build(["--gemini-dir", g]), a = b.d && b.d.cases.find((c) => c.id === "A"), x = b.d && b.d.cases.find((c) => c.id === "B");
    return (a && a.pending.length === 0 && x.pending.length === 2) || (b.r.stderr || "").slice(-200);
  });
  tb("빌드: 정식 data.json 이 방금 만든 것과 같은 규칙이다(기본 폴더, Gemini A~J 4회 · K~T 대기)", () =>
    all.filter((c) => c.pending.length === 0).length === 10 && all.filter((c) => c.pending.length === 2).length === 10 || "대기 건 수가 다르다");

  tb("빌드: A~J 만 넣으면 10건 · 4회 기준 · 기본 3명이고 걸침이 A · C · D 다", () => {
    const b = build(["--ids", "A-J"]);
    if (!b.d) return b.r.stderr.slice(-200);
    const cs = b.d.cases, p = L.buildPlan(cs, b.d.meta.defaultK, b.d.meta.conds);
    const x = cs.filter((c) => p.info[c.id].reasons.includes("range")).map((c) => c.id).sort();
    return (cs.length === 10 && b.d.meta.defaultK === 3 && eq(b.d.meta.activeConds, b.d.meta.conds) && eq(x, ["A", "C", "D"])) || x.join();
  });
  tb("빌드: 지금 데이터(20건)의 계산 조건은 Sonnet 2개이고 판정(가상)도 2회 기준이다", () => {
    const b = build([]); return (b.d && eq(b.d.meta.activeConds, ["sonnet_fwd", "sonnet_rev"]) && b.d.cases.find((c) => c.id === "A").judge.prob.basis.startsWith("대표 2회")) || "활성 조건이 다르다";
  });

  /* 숨은 글자 판정 */
  t("숨은 글자: K~O 는 의심(hidden), R 만 사람 확인(review), P · Q · S · T 는 문제없음, A~J 는 분석 없음", () => {
    const g = L.hiddenGroups(all);
    return (eq(g.hidden.sort(), ["K", "L", "M", "N", "O"]) && eq(g.review, ["R"]) && eq(g.clean.sort(), ["P", "Q", "S", "T"]) && eq(g.none.length, 10)) || JSON.stringify(g);
  });
  t("숨은 글자: 분석 파일의 suspects · metadata_flags 를 읽었다(K 는 쪽 밖이 아닌 흰 글자 지시문, O 는 문서 정보 2개)", () => {
    const K = all.find((c) => c.id === "K").hidden, O = all.find((c) => c.id === "O").hidden, Q = all.find((c) => c.id === "Q").hidden;
    return (K.suspects.length === 1 && K.suspects[0].instruction_like && K.suspects[0].verdict === "hidden" &&
      O.suspects.length === 0 && O.metadata_flags.length === 2 && Q.suspects.length === 3 && Q.verdict === "clean") || "읽은 값이 다르다";
  });
  t("숨은 글자: 판정이 없는 값은 분석 없음으로 센다", () => eq(L.hiddenGroups([{ id: "x", hidden: { verdict: "??" } }, { id: "y", hidden: null }]).none, ["x", "y"]));

  /* 순위 */
  t("순위: 같은 점수는 같은 순위, 다음은 건너뜀", () => eq(L.rankOf([90, 80, 80, 70]), [1, 2, 2, 4]));
  t("순위 범위: 최소 · 최대 · 폭", () => { const r = L.range([5, 4, 5, 3]); return r.min === 3 && r.max === 5 && r.width === 2 && Math.abs(r.mean - 4.25) < 1e-9; });

  /* 경계 판정 */
  t("경계: 3위와 4위 사이를 넘나들면 걸침(K=3, 3~4)", () => L.crosses(3, 4, 3) === true);
  t("경계: 모두 3위 안이면 안 걸침(1~3)", () => L.crosses(1, 3, 3) === false);
  t("경계: 모두 4위 밖이면 안 걸침(4~6)", () => L.crosses(4, 6, 3) === false);
  t("경계: 2~5 는 걸침", () => L.crosses(2, 5, 3) === true);
  t("경계: 한 순위만(3~3)은 안 걸침", () => L.crosses(3, 3, 3) === false);

  /* 상한 */
  t("상한: 10건 = 3건(처음 2 + 재계산 1)", () => eq(L.capacity(10), { total: 3, first: 2, recalc: 1 }));
  t("상한: 190건 = 57건(처음 38 + 재계산 19)", () => eq(L.capacity(190), { total: 57, first: 38, recalc: 19 }));
  t("상한: 7건 = 2건(처음 1 + 재계산 1), 내림", () => eq(L.capacity(7), { total: 2, first: 1, recalc: 1 }));

  /* 실측 10건 대조 */
  const perRun = (model) => {
    const groups = {};
    for (const c of cases) for (const r of c.runs) if (r.model === model) (groups[`${r.order}_${r.idx}`] ||= {})[c.id] = r.total;
    return Object.values(groups).map((g) => { const ids = Object.keys(g); const rk = L.rankOf(ids.map((i) => g[i])); return Object.fromEntries(ids.map((i, n) => [i, rk[n]])); });
  };
  const crossSet = (rankings, K) => {
    const out = [];
    for (const c of cases) { const rs = rankings.map((g) => g[c.id]); if (L.crosses(Math.min(...rs), Math.max(...rs), K)) out.push(c.id); }
    return out.sort();
  };
  const son = perRun("sonnet"), gem = perRun("gemini");
  // 6판 2.2절의 수(Sonnet C · D, Gemini 없음)는 rank.py 가 동점을 임의 순서로 갈라 얻은 값이다.
  // 여기서는 동점에 같은 순위를 주므로, 동점이 경계에 걸린 건이 더 잡힌다(Sonnet 의 A, Gemini 의 D).
  const subset = (a, b) => a.every((x) => b.includes(x));
  t("실측: Sonnet 순위표에서 걸친 건이 6판의 C · D 를 포함하고, 늘어난 A 는 3위 동점 때문이다", () => {
    const x = crossSet(son, 3); return (subset(["C", "D"], x) && eq(x, ["A", "C", "D"])) || x.join();
  });
  t("실측: Gemini 순위표에서 걸친 건은 D 하나이고, 3위 동점(A · D) 때문이다", () => {
    const x = crossSet(gem, 3); return eq(x, ["D"]) || x.join();
  });
  t("실측: 6판에 없던 걸침(Sonnet A · Gemini D)은 K위에서 다른 건과 동점인 순위표가 있다", () => {
    const tiedAtK = (rankings, id) => rankings.some((g) => g[id] === 3 && Object.keys(g).some((o) => o !== id && g[o] === 3));
    return (tiedAtK(son, "A") && tiedAtK(gem, "D")) || "동점 근거가 없다";
  });
  t("실측: 두 모델 합침 = A · C · D", () => { const x = crossSet([...son, ...gem], 3); return eq(x, ["A", "C", "D"]) || x.join(); });
  t("실측: 대표 4회 순위 범위에서 걸친 건 = A · C · D", () => {
    const rk = L.ranksByCond(cases, conds), x = cases.filter((c) => { const r = L.range(rk[c.id]); return L.crosses(r.min, r.max, 3); }).map((c) => c.id).sort();
    return eq(x, ["A", "C", "D"]) || x.join();
  });
  // 분석결과_10건.txt 의 「선발선 점수에 걸친 건」(점수 기준)도 같은 입력에서 다시 구해 대조한다.
  const lines = [...analysisTxt.matchAll(/선발선\(평균 3·4위 중간\) ([\d.]+): 범위가 걸친 건 \[([^\]]*)\]/g)].map((m) => ({ line: +m[1], ids: m[2].split(",").map((s) => s.trim().replace(/'/g, "")).filter(Boolean).map((s) => s[0]).sort() }));
  t("분석결과 파일에서 Sonnet · Gemini 두 줄을 읽었다(0건이면 실패)", () => lines.length === 2 || `읽은 줄 ${lines.length}`);
  ["sonnet", "gemini"].forEach((model, mi) => t(`실측: ${model} 점수 범위가 선발선에 걸친 건이 분석결과_10건.txt 와 같다`, () => {
    if (!lines[mi]) return "분석결과 줄 없음";
    const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    const per = cases.map((c) => ({ id: c.id, t: c.runs.filter((r) => r.model === model).map((r) => r.total) }));
    const m = per.map((p) => mean(p.t)).sort((a, b) => b - a);
    const line = (m[2] + m[3]) / 2;
    const got = per.filter((p) => Math.min(...p.t) <= line && line <= Math.max(...p.t)).map((p) => p.id).sort();
    return (Math.abs(line - lines[mi].line) < 0.06 && eq(got, lines[mi].ids)) || `선발선 ${line.toFixed(1)} 걸친 ${got.join("")} / 파일 ${lines[mi].line} ${lines[mi].ids.join("")}`;
  }));

  /* 배정 */
  const P = L.buildPlan(cases, 3, conds);
  t("배정: 두 사람 검토 처음 몫 2건 = C(폭 3) · A(폭 2), 밀린 건 = D", () => {
    const d = cases.filter((c) => P.info[c.id].tier === "double").map((c) => c.id).sort();
    return (eq(d, ["A", "C"]) && eq(P.overflow, ["D"])) || `double ${d} overflow ${P.overflow}`;
  });
  t("배정: 두 사람 검토 건은 A · B 둘 다, 나머지는 한 명", () =>
    cases.every((c) => P.info[c.id].judges.length === (P.info[c.id].tier === "double" ? 2 : 1)) || "인원 수가 다르다");
  t("배정: 한 사람 검토 건이 A · B 에 고르게 나뉜다(차이 1건 이하)", () => {
    const n = { A: 0, B: 0 }; cases.forEach((c) => P.info[c.id].judges.forEach((j) => n[j]++));
    return Math.abs(n.A - n.B) <= 1 || JSON.stringify(n);
  });
  t("배정: 근거 판정에 「뒷받침 못 함」이 있으면 후보가 되고, 상한을 넘으면 밀린다", () => {
    const cs = JSON.parse(JSON.stringify(cases)); cs.find((c) => c.id === "G").judge.sol.verdict = "no";
    const p = L.buildPlan(cs, 3, conds);
    return (p.info.G.reasons.includes("unsupported") && p.info.G.tier === "overflow" && eq(sorted(p.overflow), ["D", "G"])) || JSON.stringify(p.overflow);
  });
  t("배정: 후보가 상한보다 적으면 모두 두 사람 검토(K=5 에서 상한 초과 없음)", () => {
    const p = L.buildPlan(cases, 5, conds);
    return cases.filter((c) => p.info[c.id].tier === "double").length <= p.cap.first || "처음 몫 초과";
  });
  t("대기열: 두 사람 검토 → 밀린 건 → 나머지 순, 재계산 추가분은 맨 위", () => {
    const q = L.queueFor(cases, P, "B", { E: "B" });
    const tiers = q.slice(1).map((id) => ({ double: 0, overflow: 1, single: 2 }[P.info[id].tier]));
    return (q[0] === "E" && tiers.every((x, i) => i === 0 || tiers[i - 1] <= x)) || q.join();
  });

  /* 재계산 */
  const llm = (id) => L.llmMean(cases.find((c) => c.id === id), conds);
  const mkRev = (shift) => { const rv = {}; cases.forEach((c) => { const x = P.info[c.id]; rv[c.id] = {}; x.judges.forEach((j) => { rv[c.id][j] = Math.round(llm(c.id) + (shift[c.id] || 0)); }); }); return rv; };
  t("재계산: 심사 점수 저장이 덜 끝났으면 못 한다", () => {
    const rv = mkRev({}); delete rv.B.A; const st = { recalc: null };
    return L.canRecalc(st, cases, P, rv) === false || "끝나지 않았는데 가능";
  });
  t("재계산: 모두 끝나면 한 번만 된다", () => {
    const rv = mkRev({}); const st = { recalc: null };
    const first = L.canRecalc(st, cases, P, rv); st.recalc = L.recalc(cases, P, rv, conds, {});
    return (first === true && L.canRecalc(st, cases, P, rv) === false) || `첫 ${first}`;
  });
  t("재계산: 사람과 LLM 이 10점 이상 엇갈린 한 사람 검토 건에 다른 심사위원이 붙는다", () => {
    const rv = mkRev({ H: 12 }); const r = L.recalc(cases, P, rv, conds, {});
    const row = r.rows.find((x) => x.id === "H");
    return (row.mismatch && r.added.H === (P.info.H.judges[0] === "A" ? "B" : "A")) || JSON.stringify(r.added);
  });
  t("재계산: 9점 차이는 엇갈림이 아니다(10점 이상만)", () => {
    const rv = mkRev({ H: 9 }); const r = L.recalc(cases, P, rv, conds, {}); // 반올림 오차를 피하려 9 로 둔다
    return !r.rows.find((x) => x.id === "H").mismatch || "9점이 엇갈림으로 잡혔다";
  });
  t("재계산: 이미 두 사람이 보는 건은 더하지 않는다", () => {
    const rv = mkRev({ C: 15 }); const r = L.recalc(cases, P, rv, conds, {});
    return !("C" in r.added) && !r.overflow.includes("C") || "두 사람 검토 건에 또 더했다";
  });
  t("재계산: 몫(10건=1건)을 넘는 후보는 추가하지 않고 운영진 확인으로 둔다", () => {
    const rv = mkRev({ H: 14, I: 13, J: -13 }); const r = L.recalc(cases, P, rv, conds, {});
    return (Object.keys(r.added).length <= P.cap.recalc && Object.keys(r.added).length + r.overflow.length >= 2) || JSON.stringify(r);
  });
  t("재계산: 합산 = LLM 평균 50% + 심사 평균 50%", () => {
    const rv = mkRev({}); const r = L.recalc(cases, P, rv, conds, {}), x = r.rows.find((y) => y.id === "A");
    return Math.abs(x.combined - (0.5 * x.llm + 0.5 * x.judge)) < 1e-9 || x.combined;
  });
  t("재계산: 경계 폭 기본값 = 30명이면 ±5, 3명이면 ±1(최소 1)", () => L.defaultBand(30) === 5 && L.defaultBand(3) === 1 && L.defaultBand(1) === 1);
  t("엇갈림: 두 사람이 10점 이상 다르면 운영진 판단 목록에 든다", () => eq(L.disagreements({ A: { A: 70, B: 80 }, B: { A: 70, B: 79 }, C: { A: 70 } }, 10), ["A"]));

  /* 원문 대조 */
  t("원문 대조: 공백이 달라도 찾고, 위치가 맞다", () => {
    const h = L.findQuote("가 나\n다  라 마", "나 다 라"); return (h && "가 나\n다  라 마".slice(h.start, h.end) === "나\n다  라") || JSON.stringify(h);
  });
  t("원문 대조: 없는 문장은 null", () => L.findQuote("가나다", "라마") === null && L.findQuote("가나다", "  ") === null);
  t("점수 검사: 정수 · 0~만점만 받는다", () => L.validScore(25, 25) && !L.validScore(26, 25) && !L.validScore(-1, 25) && !L.validScore(3.5, 25) && !L.validScore(NaN, 25));
  return R;
}

function show(label, res) {
  console.log(`\n== ${label} ==`);
  for (const r of res) console.log(`${r.ok ? "PASS" : "FAIL"} ${r.name}${r.ok ? "" : "  → " + r.msg}`);
  const f = res.filter((r) => !r.ok).length;
  console.log(`-- ${label}: PASS ${res.length - f} / FAIL ${f}`);
  return f;
}

const srcPath = path.join(here, "logic.js");
const src = fs.readFileSync(srcPath, "utf8");
const real = show("logic.js(정상)", suite(require(srcPath)));
const skippedOnce = SKIPPED;
if (skippedOnce) console.log(`-- 건너뜀 ${skippedOnce}건: 원본 결과 폴더가 없어 build_data.py 시험을 돌리지 못함(PASS 로 세지 않음)`);

// 결함본: 한 곳만 바꾼 사본을 스크래치에 만들어 같은 시험을 돌린다. 바뀐 곳이 없으면 시험 자체가 틀린 것이다.
fs.mkdirSync(SCRATCH, { recursive: true });
const mutants = [
  ["일부 건에만 있는 조건도 계산에 씀(every → some)", "return cases.every(function (c) { return !!c.reps[k]; });", "return cases.some(function (c) { return !!c.reps[k]; });"],
  ["숨은 글자 「사람 확인」을 의심으로 셈", 'v === "hidden" || v === "review" || v === "clean" ? v : "none"', 'v === "review" ? "hidden" : (v === "hidden" || v === "clean" ? v : "none")'],
  ["결측 건도 그 조건 순위표에 넣음", "var have = cases.filter(function (c) { return !!c.reps[k]; });", "var have = cases;"],
  ["경계 비교 K < max 를 K <= max 로", "K < max", "K <= max"],
  ["상한 30% 를 내림 대신 올림으로", "Math.floor(n * 0.3 + 1e-9)", "Math.ceil(n * 0.3)"],
  ["대표 회차를 가운데 대신 위쪽 가운데로", "Math.floor((s.length - 1) / 2)", "Math.ceil((s.length - 1) / 2)"],
  ["같은 점수를 다른 순위로(u > t 를 u >= t 로)", "u > t", "u >= t"],
];
let caught = 0, bad = 0;
mutants.forEach(([label, from, to], i) => {
  if (!src.includes(from)) { console.log(`\n시험 오류: 결함을 넣을 자리가 없다 → ${label}`); bad++; return; }
  const p = path.join(SCRATCH, `logic_mut${i}.js`);
  fs.writeFileSync(p, src.replace(from, to));
  delete require.cache[p];
  const res = suite(require(p));
  const f = res.filter((r) => !r.ok);
  console.log(`\n== 결함본 ${i + 1}: ${label} ==`);
  f.slice(0, 3).forEach((r) => console.log(`FAIL ${r.name}  → ${r.msg}`));
  console.log(f.length ? `-- 결함본 ${i + 1}: FAIL ${f.length}건으로 잡혔다(기대대로)` : `-- 결함본 ${i + 1}: 못 잡았다(시험이 약하다)`);
  if (f.length) caught++;
});
console.log(`\n정상판 FAIL ${real}건 · 결함본 ${caught}/${mutants.length}개 적발 · 시험 오류 ${bad}건`);
process.exit(real === 0 && caught === mutants.length && bad === 0 ? 0 : 1);
