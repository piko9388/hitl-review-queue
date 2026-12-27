// 사용: node test_logic.mjs
// logic.js 의 순위 범위 · 경계 판정 · 상한 · 재계산을 대조한다. 끝에서 결함을 넣은 판(규칙마다 하나 이상)으로 FAIL 이 나는지도 본다.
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
const ROOT = path.join(here, "../..");
const SONNET_DIRS = [path.join(ROOT, "실측/결과_sonnet"), path.join(ROOT, "분석/결과_sonnet")];
const GEMINI_DIRS = [path.join(ROOT, "실측/결과_gemini"), path.join(ROOT, "분석/결과_gemini")];
// 결과 파일 수(build_data.py 와 같은 규칙: ?_*.txt, 50바이트 미만은 없는 회차). {건: {sonnet: n, gemini: n}}
function countResultFiles() {
  const out = {};
  for (const [model, dirs] of [["sonnet", SONNET_DIRS], ["gemini", GEMINI_DIRS]]) for (const d of dirs) {
    if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d)) {
      if (!/^.?_.*\.txt$/u.test(f) || fs.statSync(path.join(d, f)).size < 50) continue;
      const o = (out[f[0]] ||= { sonnet: 0, gemini: 0 }); o[model]++;
    }
  }
  return out;
}
const FILES = HAVE_SRC ? countResultFiles() : null;
// 결측 데이터: K~T 의 Gemini 결과 파일을 뺀 복사본으로 build_data.py 를 스크래치에 돌린다(정식 data.json 은 건드리지 않음).
// 원본 폴더가 없으면(공개 저장소) 만들지 않고, 결측 시험은 건너뛴다.
function buildMissing() {
  if (!HAVE_SRC) return null;
  const g = fs.mkdtempSync(path.join(SCRATCH, "gem_noKT_")), out = fs.mkdtempSync(path.join(SCRATCH, "miss_"));
  for (const d of GEMINI_DIRS) if (fs.existsSync(d)) for (const f of fs.readdirSync(d)) if (!(f[0] >= "K" && f[0] <= "T")) fs.copyFileSync(path.join(d, f), path.join(g, f));
  const r = spawnSync("python3", [path.join(here, "build_data.py"), "--out", out, "--gemini-dir", g], { encoding: "utf-8" });
  if (r.status !== 0) throw new Error("결측 데이터 빌드 실패: " + r.stderr.slice(-300));
  return JSON.parse(fs.readFileSync(path.join(out, "data.json"), "utf8"));
}
const MISS = buildMissing();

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
  t("자료: 대표 회차의 모델 · 순서가 조건 이름과 같고, 회차 번호가 겹치지 않는다", () => {
    for (const c of all) {
      if (new Set(c.runs.map((r) => r.run_id)).size !== c.runs.length) return `${c.id} 번호 겹침`;
      for (const k of conds) { const r = L.repRun(c, k); if (!r || `${r.model}_${r.order}` !== k) return `${c.id} ${k}`; }
    }
    return true;
  });
  t("자료: 두 모델의 회차 번호가 같아도 다른 모델의 점수를 가져오지 않는다", () => {
    const c = { reps: { sonnet_fwd: "X_0", gemini_fwd: "X_0" }, runs: [{ run_id: "X_0", model: "sonnet", order: "fwd", total: 60 }, { run_id: "X_0", model: "gemini", order: "fwd", total: 80 }] };
    return (L.repRun(c, "gemini_fwd").total === 80 && L.repRun(c, "sonnet_fwd").total === 60) || "모델이 섞였다";
  });
  t("자료: 합계가 항목 점수의 합이다", () =>
    cases.every((c) => c.runs.every((r) => r.total === Object.values(r.items).reduce((a, b) => a + b.score, 0))) || "합계 불일치");
  t("자료: 근거 인용 700개가 모두 원문에서 찾아진다(분석결과: 500/500 · 200/200)", () => {
    let n = 0, miss = 0;
    for (const c of cases) for (const r of c.runs) for (const it of Object.values(r.items)) { n++; if (!L.locateQuote(c, it.quote)) miss++; }
    return (n === 700 && miss === 0) || `찾은 ${n - miss}/${n}`;
  });

  /* 20건(정식 data.json) — 기대값은 결과 파일에서 센다 */
  const KT = all.filter((c) => c.id > "J");
  const tb = HAVE_SRC ? t : (name) => { SKIPPED++; };
  t("20건: A~T 20건 · 기본 선발 = 반올림(건 수 × 0.3)", () =>
    all.length === 20 && eq(all.map((c) => c.id), "ABCDEFGHIJKLMNOPQRST".split("")) && data.meta.defaultK === Math.round(all.length * 0.3) || "건 수 · 기본값이 다르다");
  tb("20건: 건마다 Sonnet · Gemini 회차 수가 결과 파일 수와 같다", () => {
    const bad = all.filter((c) => { const f = FILES[c.id] || { sonnet: 0, gemini: 0 };
      return c.runs.filter((r) => r.model === "sonnet").length !== f.sonnet || c.runs.filter((r) => r.model === "gemini").length !== f.gemini; });
    const nf = Object.values(FILES).reduce((a, f) => a + f.sonnet + f.gemini, 0), nr = all.reduce((a, c) => a + c.runs.length, 0);
    return (nr > 0 && nr === nf && !bad.length) || `회차 ${nr} · 파일 ${nf} · 다른 건 ${bad.map((c) => c.id)}`;
  });
  t("20건: 대기 표시(pending)가 결과 없는 조건과 같고, 계산 조건은 모든 건에 결과가 있는 조건이다", () =>
    (all.every((c) => eq(c.pending, L.pendingOf(c, conds))) && eq(data.meta.activeConds, L.activeConds(all, conds)) &&
      all.every((c) => c.judge.prob.basis.startsWith(`대표 ${data.meta.activeConds.length}회`))) || JSON.stringify(data.meta.activeConds));
  t("20건: K~T 근거 인용을 실제로 센 수만큼 모두 원문에서 찾는다", () => {
    let n = 0, miss = 0;
    for (const c of KT) for (const r of c.runs) for (const it of Object.values(r.items)) { n++; if (!L.locateQuote(c, it.quote)) miss++; }
    return (n > 0 && n === KT.reduce((a, c) => a + c.runs.length, 0) * 5 && miss === 0) || `찾은 ${n - miss}/${n}`;
  });
  t("20건: 상한 = 6건(처음 4 + 재계산 2)", () => eq(L.capacity(20), { total: 6, first: 4, recalc: 2 }));

  /* 결측 규칙: K~T 의 Gemini 를 뺀 빌드(MISS)로 시험한다. 원본 폴더가 없으면 건너뜀 */
  const tm = MISS ? t : (name) => { SKIPPED++; };
  const mall = MISS ? MISS.cases : [], mKT = mall.filter((c) => c.id > "J"), mAJ = mall.filter((c) => c.id <= "J");
  tm("결측 빌드: K~T 는 Gemini 0회 · 대기 표시, A~J 는 4조건, 계산 조건은 Sonnet 2개", () =>
    (mKT.length === 10 && mKT.every((c) => c.runs.every((r) => r.model === "sonnet") && eq(c.pending, ["gemini_fwd", "gemini_rev"])) &&
      mAJ.every((c) => c.pending.length === 0) && eq(MISS.meta.activeConds, ["sonnet_fwd", "sonnet_rev"])) || JSON.stringify(MISS.meta.activeConds));
  tm("결측: 순위표는 결과가 있는 건끼리 — Sonnet 은 1~20위, Gemini 는 1~10위, K 의 순위는 2개", () => {
    const rk = L.ranksByCond(mall, conds);
    return rk.K.length === 2 && rk.A.length === 4 && Math.max(...mall.map((c) => rk[c.id][0])) === 20 &&
      Math.max(...mAJ.map((c) => rk[c.id][2])) === 10 || JSON.stringify(rk.K);
  });
  tm("결측: LLM 평균은 있는 회차만의 평균이다", () => {
    const k = mall.find((c) => c.id === "K"), t2 = [L.repRun(k, "sonnet_fwd").total, L.repRun(k, "sonnet_rev").total];
    return Math.abs(L.llmMean(k, conds) - (t2[0] + t2[1]) / 2) < 1e-9 || L.llmMean(k, conds);
  });
  tm("결측: 20건 배정이 상한 안이고 모두 배정된다", () => {
    const p = L.buildPlan(mall, 6, conds), d = mall.filter((c) => p.info[c.id].tier === "double").length;
    return (d <= p.cap.first && mall.every((c) => p.info[c.id].judges.length >= 1) && eq(p.cap, { total: 6, first: 4, recalc: 2 })) || `두 사람 ${d}`;
  });
  t("결측: Gemini 가 전부 없어도(20건 모두 Sonnet 2회) 배정 · 재계산이 돈다", () => {
    const cs = JSON.parse(JSON.stringify(all)).map((c) => { c.runs = c.runs.filter((r) => r.model === "sonnet"); delete c.reps.gemini_fwd; delete c.reps.gemini_rev; return c; });
    const p = L.buildPlan(cs, 6, conds), rv = {}; cs.forEach((c) => { rv[c.id] = {}; p.info[c.id].judges.forEach((j) => { rv[c.id][j] = Math.round(L.llmMean(c, conds)); }); });
    const r = L.recalc(cs, p, rv, conds, {});
    return (cs.every((c) => p.info[c.id].ranks.length === 2) && r.rows.length === 20) || "2회 순위가 아니다";
  });
  tm("결측: 일부 건에만 있는 조건(Gemini)은 계산에서 뺀다 — 계산 조건은 Sonnet 2개, A 도 2회 순위만", () => {
    const p = L.buildPlan(mall, 6, conds);
    return (eq(L.activeConds(mall, conds), ["sonnet_fwd", "sonnet_rev"]) && eq(p.conds, ["sonnet_fwd", "sonnet_rev"]) &&
      mall.every((c) => p.info[c.id].ranks.length === 2) && eq(p.info.A.ranks, L.ranksByCond(mall, ["sonnet_fwd", "sonnet_rev"]).A)) || JSON.stringify(p.info.A.ranks);
  });
  tm("결측: Gemini 점수를 바꿔도 20건의 순위 범위 · 배정이 그대로다(계산에 안 쓰임)", () => {
    const base = L.buildPlan(mall, 6, conds), cs = JSON.parse(JSON.stringify(mall));
    for (const c of cs) for (const r of c.runs) if (r.model === "gemini") r.total = 0;
    const p = L.buildPlan(cs, 6, conds);
    return eq(Object.values(p.info).map((x) => [x.range, x.tier, x.judges]), Object.values(base.info).map((x) => [x.range, x.tier, x.judges])) || "Gemini 점수가 계산에 들어갔다";
  });
  tm("결측: 눈금이 섞이지 않아 A(Sonnet 9 · 9위)는 걸치지 않는다", () => {
    const p = L.buildPlan(mall, 6, conds); return (!p.info.A.reasons.includes("range") && p.info.A.range.min === 9) || JSON.stringify(p.info.A);
  });
  tm("모두 채움: 결측 데이터의 빈 Gemini 를 모의로 채우면 4회 기준으로 돌아간다", () => {
    const cs = JSON.parse(JSON.stringify(mall));
    for (const c of cs) if (!c.reps.gemini_fwd) for (const [k, src] of [["gemini_fwd", "sonnet_fwd"], ["gemini_rev", "sonnet_rev"]]) {
      const base = c.runs.find((r) => r.run_id === c.reps[src]), id = `${c.id}_g_${k}`;
      c.runs.push({ ...base, run_id: id, model: "gemini", total: base.total - 2 }); c.reps[k] = id;
    }
    const p = L.buildPlan(cs, 6, conds);
    return (eq(L.activeConds(cs, conds), conds) && cs.every((c) => p.info[c.id].ranks.length === 4)) || JSON.stringify(p.conds);
  });
  /* build_data.py: Gemini 폴더가 없거나 비었거나 일부만 있어도 동작. 원본 결과 폴더가 없으면 건너뛰고 건수를 따로 찍는다(PASS 로 세지 않음) */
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
  tb("빌드: 정식 data.json 이 기본 폴더로 방금 만든 것과 같다(회차 · 대기 · 계산 조건)", () => {
    const b = build([]); if (!b.d) return b.r.stderr.slice(-200);
    const sig = (d) => d.cases.map((c) => [c.id, c.runs.length, c.pending, c.reps]);
    return (eq(sig(b.d), sig(data)) && eq(b.d.meta.activeConds, data.meta.activeConds)) || "정식 data.json 이 원본 폴더와 다르다(다시 빌드 필요)";
  });

  tb("빌드: A~J 만 넣으면 10건 · 4회 기준 · 기본 3명이고 걸침이 A · C · D 다", () => {
    const b = build(["--ids", "A-J"]);
    if (!b.d) return b.r.stderr.slice(-200);
    const cs = b.d.cases, p = L.buildPlan(cs, b.d.meta.defaultK, b.d.meta.conds);
    const x = cs.filter((c) => p.info[c.id].reasons.includes("range")).map((c) => c.id).sort();
    return (cs.length === 10 && b.d.meta.defaultK === 3 && eq(b.d.meta.activeConds, b.d.meta.conds) && eq(x, ["A", "C", "D"])) || x.join();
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
  t("배정 우선순위(운영진 화면 전용): 두 사람 검토 → 밀린 건 → 나머지 순, 재계산 추가분은 맨 위", () => {
    const q = L.priorityQueue(cases, P, "B", { E: "B" });
    const tiers = q.slice(1).map((id) => ({ double: 0, overflow: 1, single: 2 }[P.info[id].tier]));
    return (q[0] === "E" && tiers.every((x, i) => i === 0 || tiers[i - 1] <= x)) || q.join();
  });

  /* 심사위원 대기열 섞기(누설 막기) */
  const P20 = L.buildPlan(all, 6, conds);
  const clearAll = Object.fromEntries(all.map((c) => [c.id, "clear"]));
  const seeds = Array.from({ length: 40 }, (_, i) => `심사위원 ${i + 1}`);
  const doublesOf = (j) => L.assignedIds(all, P20, j, {}).filter((id) => P20.info[id].tier === "double");
  t("섞기: 같은 씨앗이면 늘 같은 순서이고, 배정된 건을 빠짐없이 담는다", () => {
    const a = L.judgeQueue(all, P20, "A", {}, clearAll, "심사위원 A"), b = L.judgeQueue(all, P20, "A", {}, clearAll, "심사위원 A");
    return (eq(a, b) && eq(sorted(a), sorted(L.assignedIds(all, P20, "A", {})))) || a.join();
  });
  t("섞기: 건이 더해져도 나머지 건의 앞뒤 순서는 그대로다", () => {
    const base = L.judgeQueue(all, P20, "A", {}, clearAll, "심사위원 A"), more = L.judgeQueue(all, P20, "A", { D: "A" }, clearAll, "심사위원 A");
    return (more.length === base.length + 1 && eq(more.filter((id) => id !== "D"), base)) || more.join();
  });
  t("섞기: 씨앗이 다르면 순서가 다르다(심사위원 A · B 가 함께 받는 두 사람 검토 건의 순서도 다름)", () => {
    const a = L.shuffleBySeed(["C", "D", "R", "X", "Y"], "심사위원 A"), b = L.shuffleBySeed(["C", "D", "R", "X", "Y"], "심사위원 B");
    const diff = seeds.filter((sd) => !eq(L.shuffleBySeed(["C", "D", "R", "X", "Y"], sd), a)).length;
    return (!eq(a, b) && diff >= 30) || `A ${a} B ${b} 다른 씨앗 ${diff}/40`;
  });
  t("누설 없음: 씨앗 40개에서 대기열이 우선순위 순서와 같은 경우가 없다", () => {
    const same = seeds.filter((sd) => ["A", "B"].some((j) => eq(L.judgeQueue(all, P20, j, {}, clearAll, sd), L.priorityQueue(all, P20, j, {})))).length;
    return same === 0 || `같음 ${same}`;
  });
  t("누설 없음: 두 사람 검토 건이 늘 앞에 오지 않는다(씨앗 40개 · 앞자리 독점 3번 미만 · 평균 위치 가운데 근처)", () => {
    let front = 0, posSum = 0, posN = 0;
    for (const sd of seeds) for (const j of ["A", "B"]) {
      const q = L.judgeQueue(all, P20, j, {}, clearAll, sd), d = doublesOf(j);
      if (q.slice(0, d.length).every((id) => d.includes(id))) front++;
      d.forEach((id) => { posSum += q.indexOf(id) / (q.length - 1); posN++; });
    }
    const avg = posSum / posN;
    return (posN > 0 && front < 3 && avg > 0.3 && avg < 0.7) || `앞자리 독점 ${front} 평균 위치 ${avg.toFixed(2)} (대상 ${posN})`;
  });
  t("누설 없음: 재계산으로 새로 배정된 건이 늘 맨 위에 오지 않는다(씨앗 40개 중 10번 미만)", () => {
    const top = seeds.filter((sd) => L.judgeQueue(all, P20, "A", { B: "A" }, clearAll, sd)[0] === "B").length;
    return top < 10 || `맨 위 ${top}/40`;
  });

  /* 숨은 글자 의심 건의 배정 보류 */
  const inAnyQueue = (id, dec) => ["A", "B"].some((j) => L.judgeQueue(all, P20, j, {}, dec, j).includes(id));
  const hidReview = L.hiddenGroups(all).hidden.concat(L.hiddenGroups(all).review);
  t("보류: 의심 · 사람 확인 건(K~O · R)은 판단 전에 어느 대기열에도 없다", () =>
    (hidReview.length === 6 && hidReview.every((id) => !inAnyQueue(id, {})) && eq(sorted(L.heldIds(all, {})), sorted(hidReview))) || L.heldIds(all, {}).join());
  t("보류: 「문제없음」을 고르면 원래 배정대로(두 사람 검토면 둘 모두) 대기열에 나타난다", () => {
    const dec = { K: "clear", R: "clear" }, q = { A: L.judgeQueue(all, P20, "A", {}, dec, "A"), B: L.judgeQueue(all, P20, "B", {}, dec, "B") };
    const ok = ["K", "R"].every((id) => ["A", "B"].every((j) => q[j].includes(id) === P20.info[id].judges.includes(j)));
    return (ok && !inAnyQueue("L", dec) && L.holdStatus(all.find((c) => c.id === "K"), dec) === "clear") || `${q.A} / ${q.B}`;
  });
  t("보류: 「소명 요청」이면 계속 대기열에 없고 상태는 소명 대기다", () => {
    const dec = { K: "explain", R: "explain" };
    return (!inAnyQueue("K", dec) && !inAnyQueue("R", dec) && L.holdStatus(all.find((c) => c.id === "K"), dec) === "explain" &&
      L.holdStatus(all.find((c) => c.id === "K"), {}) === "pending") || "소명 요청 건이 대기열에 있다";
  });
  t("보류: 문제없음 · 분석 안 한 건은 보류 대상이 아니다", () =>
    ["P", "Q", "A"].every((id) => L.holdStatus(all.find((c) => c.id === id), {}) === null && inAnyQueue(id, {})) || "보류 대상이 아닌 건이 빠졌다");
  const fillVisible = (dec) => { const rv = {}; ["A", "B"].forEach((j) => L.judgeQueue(all, P20, j, {}, dec, j).forEach((id) => { (rv[id] ||= {})[j] = Math.round(L.llmMean(all.find((c) => c.id === id), conds)); })); return rv; };
  const DONE = { K: "out", L: "out", M: "out", N: "out", O: "out", R: "clear" };
  t("재계산 조건: 판단 대기나 소명 대기가 하나라도 남으면 못 하고, 모두 결론이 나면 한다(실격 건은 저장 없이도 막지 않음)", () => {
    const can = (dec) => L.canRecalc({ recalc: null, hidDec: dec }, all, P20, fillVisible(dec));
    return (can({}) === false && can({ ...DONE, L: "explain" }) === false && can(DONE) === true && L.singleDone(all, P20, fillVisible(DONE)) === false) || [can({}), can({ ...DONE, L: "explain" }), can(DONE)].join();
  });
  t("보류: 보류 건은 재계산 합산 순위에서 빠지고, 결과가 숫자다", () => {
    const rv = fillVisible({}), r = L.recalc(all, P20, rv, conds, { held: L.heldIds(all, {}) });
    return (r.rows.length === all.length - hidReview.length && r.rows.every((x) => isFinite(x.combined)) && !r.rows.some((x) => hidReview.includes(x.id))) || r.rows.length;
  });
  t("보류: 문제없음으로 풀린 건은 저장해야 재계산할 수 있다", () => {
    const rv = fillVisible(DONE); delete rv.R;
    return L.canRecalc({ recalc: null, hidDec: DONE }, all, P20, rv) === false || "풀린 건이 저장 없이 통과했다";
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
  t("재계산: 두 사람 검토 건은 두 사람이 모두 저장해야 열린다", () => {
    const rv = mkRev({}), id = cases.find((c) => P.info[c.id].tier === "double").id; delete rv[id].B;
    return L.canRecalc({ recalc: null }, cases, P, rv) === false || `${id} 를 한 사람만 저장했는데 열렸다`;
  });
  t("상한: 두 사람 검토 건이 실격되면 밀린 첫 건이 올라오고, 이미 나눈 배정은 그대로다", () => {
    const dbl = all.filter((c) => P20.info[c.id].tier === "double").map((c) => c.id), gone = dbl[0], p = L.buildPlan(all, 6, conds, [gone]);
    const kept = all.every((c) => P20.info[c.id].judges.every((j) => p.info[c.id].judges.includes(j)));
    const grew = all.filter((c) => p.info[c.id].judges.length > P20.info[c.id].judges.length).map((c) => c.id);
    return (eq(p.promoted, [P20.overflow[0]]) && eq(grew, p.promoted) && kept && eq(p.overflow, P20.overflow.slice(1))) || JSON.stringify([p.promoted, grew, p.overflow]);
  });
  t("상한: 밀린 건 자신이 실격되면 올리지 않고 목록에서 뺀다", () => {
    const p = L.buildPlan(all, 6, conds, [P20.overflow[0]]);
    return (p.promoted.length === 0 && eq(p.overflow, P20.overflow.slice(1))) || JSON.stringify([p.promoted, p.overflow]);
  });
  /* 재계산 한 번 잠금 */
  t("재계산 잠금: 재계산 뒤 선발 인원을 바꾸려 하면 거절되고 재계산도 다시 안 된다", () => {
    const rv = mkRev({}), st = { recalc: null, K: 3 };
    st.recalc = L.recalc(cases, P, rv, conds, {});
    const r = L.setK(st, 4, cases.length), P4 = L.buildPlan(cases, st.K, conds);
    return (r.ok === false && r.reason === "locked" && st.K === 3 && !!st.recalc && L.canRecalc(st, cases, P4, rv) === false) || JSON.stringify(r);
  });
  t("재계산 잠금: 재계산 전에는 선발 인원을 바꿀 수 있고, 범위 밖 값은 거절된다", () => {
    const st = { recalc: null, K: 3 };
    return (L.setK(st, 4, 10).ok && st.K === 4 && L.setK(st, 10, 10).reason === "range" && L.setK(st, 2.5, 10).reason === "range" && st.K === 4) || JSON.stringify(st);
  });

  t("선발 인원 잠금: 점수가 하나라도 저장된 뒤에는 거절되고, 저장 전에는 바뀐다", () => {
    const st = { recalc: null, K: 3, reviews: { "A|C": { total: 60 } } }, st0 = { recalc: null, K: 3, reviews: {} };
    const r = L.setK(st, 4, 10);
    return (r.ok === false && r.reason === "saved" && st.K === 3 && L.setK(st0, 4, 10).ok && st0.K === 4) || JSON.stringify(r);
  });
  t("보류: 실격은 소명 요청 뒤에만 고를 수 있고, 실격 건은 대기열에 없다", () =>
    (!L.canDecide("", "out") && !L.canDecide("clear", "out") && L.canDecide("explain", "out") && L.canDecide("", "explain") && L.canDecide("explain", "clear") && !L.canDecide("", "") &&
      !inAnyQueue("K", { K: "out" }) && L.holdStatus(all.find((c) => c.id === "K"), { K: "out" }) === "out") || "실격 규칙이 어긋났다");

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
  // 결측 규칙 결함본(needsMiss)은 결측 빌드가 있어야 잡힌다. 원본 폴더가 없으면 건너뛴다.
  ["일부 건에만 있는 조건도 계산에 씀(every → some)", "return cases.every(function (c) { return !!c.reps[k]; });", "return cases.some(function (c) { return !!c.reps[k]; });", "needsMiss"],
  ["숨은 글자 「사람 확인」을 의심으로 셈", 'v === "hidden" || v === "review" || v === "clean" ? v : "none"', 'v === "review" ? "hidden" : (v === "hidden" || v === "clean" ? v : "none")'],
  ["결측 건도 그 조건 순위표에 넣음", "var have = cases.filter(function (c) { return !!c.reps[k]; });", "var have = cases;", "needsMiss"],
  ["경계 비교 K < max 를 K <= max 로", "K < max", "K <= max"],
  ["상한 30% 를 내림 대신 올림으로", "Math.floor(n * 0.3 + 1e-9)", "Math.ceil(n * 0.3)"],
  ["대표 회차를 가운데 대신 위쪽 가운데로", "Math.floor((s.length - 1) / 2)", "Math.ceil((s.length - 1) / 2)"],
  ["같은 점수를 다른 순위로(u > t 를 u >= t 로)", "u > t", "u >= t"],
  ["심사위원 대기열을 섞지 않고 우선순위 순서로 보임", "return L.shuffleBySeed(ids, seed);", "return L.priorityQueue(cases, plan, judge, added).filter(function (id) { return ids.indexOf(id) >= 0; });"],
  ["새로 배정된 건을 섞인 자리 대신 맨 위에 둠", "return L.shuffleBySeed(ids, seed);", "var sh = L.shuffleBySeed(ids, seed); return sh.filter(function (id) { return added && added[id] === judge; }).concat(sh.filter(function (id) { return !(added && added[id] === judge); }));"],
  ["섞기가 결정적이지 않음(씨앗 대신 Math.random)", 'key[id] = L.hash32(String(seed) + "|" + id);', "key[id] = Math.floor(Math.random() * 4294967296);"],
  ["숨은 글자 의심 건을 보류하지 않음", 'return h === "pending" || h === "explain" || h === "out";', "return false;"],
  ["「소명 요청」이면 보류를 풂", 'return h === "pending" || h === "explain" || h === "out";', 'return h === "pending";'],
  ["실격 건을 다시 대기열에 넣음", ' || h === "out";', ";"],
  ["소명 없이 실격을 고를 수 있음", 'return prev === "explain" || prev === "out";', "return true;"],
  ["채점 뒤에도 선발 인원을 바꿀 수 있음", 'if (state.reviews && Object.keys(state.reviews).length) return { ok: false, reason: "saved" };', ""],
  ["판단이 남아도 재계산을 열어 줌", "!L.undecidedIds(cases, state.hidDec).length && ", ""],
  ["소명 대기를 결론으로 셈", 'return h === "pending" || h === "explain";', 'return h === "pending";'],
  ["실격 건에도 점수를 요구함", "if (held.indexOf(c.id) >= 0) return true;", ""],
  ["재계산 뒤 선발 인원을 바꾸면 재계산을 다시 열어 줌(잠금 없음)", 'if (state.recalc) return { ok: false, reason: "locked" };', "state.recalc = null;"],
  ["대표 회차를 고를 때 모델을 보지 않음", ' && r.model + "_" + r.order === cond', ""],
  ["두 사람 검토 건을 한 사람만 저장해도 재계산을 열어 줌", "return saved === js.length;", "return saved >= 1;"],
  ["실격으로 빈 두 사람 검토 자리를 채우지 않음", "var promoted = over.slice(0, free);", "var promoted = [];"],
];
let caught = 0, bad = 0, mutSkipped = 0;
mutants.forEach(([label, from, to, need], i) => {
  if (need === "needsMiss" && !MISS) { console.log(`\n== 결함본 ${i + 1}: ${label} == 건너뜀(원본 폴더가 없어 결측 빌드를 못 만듦)`); mutSkipped++; return; }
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
const nMut = mutants.length - mutSkipped;
console.log(`\n정상판 FAIL ${real}건 · 결함본 ${caught}/${nMut}개 적발${mutSkipped ? ` · 결함본 건너뜀 ${mutSkipped}개` : ""} · 시험 오류 ${bad}건`);
process.exit(real === 0 && nMut > 0 && caught === nMut && bad === 0 ? 0 : 1);
