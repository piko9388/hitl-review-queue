/* 계산 함수 모음. 화면(app.js)과 시험(test_logic.mjs)이 함께 쓴다. DOM 을 건드리지 않는다. */
(function (root) {
  "use strict";
  var L = {};

  /* ---- 대표 회차 ---- */
  // 같은 조건(모델 · 순서) 회차를 (총점, 번호)로 줄 세워 가운데를 고른다. 짝수면 아래쪽 가운데.
  L.pickMedian = function (runs) {
    var s = runs.slice().sort(function (a, b) { return a.total - b.total || a.idx - b.idx; });
    return s[Math.floor((s.length - 1) / 2)];
  };
  L.repRun = function (c, cond) {
    // 회차 번호만 보지 않고 모델 · 순서까지 맞는지 본다(두 모델의 결과 파일 이름이 같아 다른 모델의 점수가 들어간 적이 있다).
    return c.runs.filter(function (r) { return r.run_id === c.reps[cond] && r.model + "_" + r.order === cond; })[0];
  };
  // 이 건에 결과가 있는 조건만 남긴다(Gemini 결과 대기 건은 2개).
  L.condsOf = function (c, conds) {
    return conds.filter(function (k) { return !!c.reps[k]; });
  };
  // 순위 범위 · 경계 판정 · 배정에 쓰는 조건: 모든 건에 결과가 있는 조건만. 일부 건에만 있는 조건(Gemini 일부)은 뺀다.
  // 모든 건이 채워지면 자동으로 4회 기준이 된다.
  L.activeConds = function (cases, conds) {
    return conds.filter(function (k) { return cases.every(function (c) { return !!c.reps[k]; }); });
  };
  L.pendingOf = function (c, conds) {
    return conds.filter(function (k) { return !c.reps[k]; });
  };
  L.repTotals = function (c, conds) {
    return L.condsOf(c, conds).map(function (k) { return L.repRun(c, k).total; });
  };
  L.llmMean = function (c, conds) {
    var t = L.repTotals(c, conds);
    return t.reduce(function (a, b) { return a + b; }, 0) / t.length;
  };

  /* ---- 순위 ---- */
  // 점수가 같으면 같은 순위(앞 순위)를 준다: 순위 = 1 + 나보다 점수가 높은 건 수.
  L.rankOf = function (totals) {
    return totals.map(function (t) {
      return 1 + totals.filter(function (u) { return u > t; }).length;
    });
  };
  // cases 의 조건마다 순위를 매겨 {id: [순위...]} 를 낸다.
  // 그 조건의 결과가 없는 건은 그 조건의 순위표에서 빠진다(순위표는 결과가 있는 건끼리 줄 세운다).
  L.ranksByCond = function (cases, conds) {
    var out = {};
    cases.forEach(function (c) { out[c.id] = []; });
    conds.forEach(function (k) {
      var have = cases.filter(function (c) { return !!c.reps[k]; });
      var rk = L.rankOf(have.map(function (c) { return L.repRun(c, k).total; }));
      have.forEach(function (c, i) { out[c.id].push(rk[i]); });
    });
    return out;
  };
  L.range = function (ranks) {
    var mn = Math.min.apply(null, ranks), mx = Math.max.apply(null, ranks);
    var mean = ranks.reduce(function (a, b) { return a + b; }, 0) / ranks.length;
    return { min: mn, max: mx, mean: mean, width: mx - mn };
  };
  // 선발 인원 K 의 경계(K위와 K+1위 사이)를 넘나드는가: 어떤 회차에서는 K위 안, 어떤 회차에서는 K위 밖.
  L.crosses = function (min, max, K) { return min <= K && K < max; };

  /* ---- 상한 ---- */
  // 두 사람 검토 상한 30% = 처음 20% + 재계산 몫 10%. 건수는 내림.
  L.capacity = function (n) {
    var total = Math.floor(n * 0.3 + 1e-9), first = Math.floor(n * 0.2 + 1e-9);
    return { total: total, first: first, recalc: total - first };
  };
  // 경계 폭(±위): 6판의 ±5위는 30명 선발 기준이므로 선발 인원에 비례해 줄이고 최소 1.
  L.defaultBand = function (K) { return Math.max(1, Math.round(5 * K / 30)); };

  /* ---- 대기열 배정(처음) ---- */
  L.hasUnsupported = function (c) {
    return Object.keys(c.judge).some(function (k) { return c.judge[k].verdict === "no"; });
  };
  // out: 실격으로 심사에서 뺀 건. 두 사람 검토 자리가 비면 상한에서 밀린 건을 순서대로 올린다.
  // 이미 나눈 배정은 옮기지 않고 심사위원만 한 명 더한다.
  L.buildPlan = function (cases, K, conds, out) {
    out = out || [];
    var cap = L.capacity(cases.length);
    conds = L.activeConds(cases, conds);
    var ranks = L.ranksByCond(cases, conds);
    var info = {};
    cases.forEach(function (c) {
      var r = L.range(ranks[c.id]);
      var reasons = [];
      if (L.crosses(r.min, r.max, K)) reasons.push("range");
      if (L.hasUnsupported(c)) reasons.push("unsupported");
      info[c.id] = { id: c.id, ranks: ranks[c.id], range: r, reasons: reasons, tier: "single", judges: [], llmMean: L.llmMean(c, conds) };
    });
    var cand = cases.filter(function (c) { return info[c.id].reasons.length; }).sort(function (a, b) {
      var x = info[a.id], y = info[b.id];
      return y.range.width - x.range.width ||
        Math.abs(x.range.mean - (K + 0.5)) - Math.abs(y.range.mean - (K + 0.5)) ||
        (a.id < b.id ? -1 : 1);
    });
    cand.forEach(function (c, i) { info[c.id].tier = i < cap.first ? "double" : "overflow"; });
    // 한 사람 검토 건은 A · B 에 번갈아, 두 사람 검토 건은 둘 모두에.
    var alt = 0;
    cases.forEach(function (c) {
      var x = info[c.id];
      if (x.tier === "double") x.judges = ["A", "B"];
      else { x.judges = [alt % 2 === 0 ? "A" : "B"]; alt++; }
    });
    var over = cand.slice(cap.first).map(function (c) { return c.id; });
    var free = cand.slice(0, cap.first).filter(function (c) { return out.indexOf(c.id) >= 0; }).length;
    over = over.filter(function (id) { return out.indexOf(id) < 0; });
    var promoted = over.slice(0, free);
    promoted.forEach(function (id) { info[id].tier = "double"; info[id].judges = ["A", "B"]; });
    return { K: K, cap: cap, conds: conds, info: info, promoted: promoted, overflow: over.slice(free) };
  };
  // 심사위원 한 명에게 배정된 건(처음 배정 + 재계산으로 더한 건). 순서 없음(건 글자순).
  L.assignedIds = function (cases, plan, judge, added) {
    return cases.filter(function (c) {
      return plan.info[c.id].judges.indexOf(judge) >= 0 || (added && added[c.id] === judge);
    }).map(function (c) { return c.id; });
  };
  var TIER_N = { double: 0, overflow: 1, single: 2 };
  function byPriority(plan) {
    return function (a, b) {
      var x = plan.info[a], y = plan.info[b];
      return TIER_N[x.tier] - TIER_N[y.tier] || y.range.width - x.range.width || (a < b ? -1 : 1);
    };
  }
  // 배정 우선순위(운영진 화면 전용): 재계산 추가분 → 두 사람 검토 → 상한에서 밀린 건 → 나머지. 같은 층에서는 범위가 넓은 건 먼저.
  // 이 순서는 LLM 정보를 담고 있어 심사위원 화면에 쓰지 않는다.
  L.priorityQueue = function (cases, plan, judge, added) {
    var ids = L.assignedIds(cases, plan, judge, added), pr = byPriority(plan);
    return ids.sort(function (a, b) {
      var na = added && added[a] === judge ? 0 : 1, nb = added && added[b] === judge ? 0 : 1;
      return na - nb || pr(a, b);
    });
  };
  // 운영진 배정표의 줄 순서(전체 건).
  L.opsOrder = function (cases, plan) {
    return cases.map(function (c) { return c.id; }).sort(byPriority(plan));
  };

  /* ---- 심사위원 화면의 순서: 씨앗(심사위원 이름)으로 정한 결정적 섞기 ---- */
  // 32비트 해시(FNV-1a 뒤 murmur3 마무리 섞기). 같은 글자열이면 늘 같은 값.
  L.hash32 = function (s) {
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
    return h >>> 0;
  };
  // 건마다 (씨앗|건) 해시로 줄 세운다. 건이 더해지거나 빠져도 나머지 건의 앞뒤는 그대로다.
  L.shuffleBySeed = function (ids, seed) {
    var key = {};
    ids.forEach(function (id) { key[id] = L.hash32(String(seed) + "|" + id); });
    return ids.slice().sort(function (a, b) { return key[a] - key[b] || (a < b ? -1 : 1); });
  };

  /* ---- 숨은 글자 의심 건의 배정 보류 ---- */
  // decisions: {caseId: "clear"(문제없음) | "explain"(소명 요청)}. 판단 전에는 값이 없다.
  // 반환: null(보류 대상 아님) · "pending"(판단 대기 · 배정 보류) · "explain"(소명 대기 · 보류 유지) · "clear"(문제없음 · 배정됨) · "out"(실격 · 심사에서 뺌)
  L.holdStatus = function (c, decisions) {
    var v = L.hiddenStatus(c);
    if (v !== "hidden" && v !== "review") return null;
    var d = decisions && decisions[c.id];
    if (d === "clear") return "clear";
    return d === "explain" || d === "out" ? d : "pending";
  };
  L.heldIds = function (cases, decisions) {
    return cases.filter(function (c) {
      var h = L.holdStatus(c, decisions);
      return h === "pending" || h === "explain" || h === "out";
    }).map(function (c) { return c.id; });
  };
  // 아직 결론이 나지 않은 건(판단 대기 · 소명 대기). 하나라도 있으면 재계산하지 않는다: 나중에 풀려도 합산 순위에 들어올 길이 없기 때문이다.
  L.undecidedIds = function (cases, decisions) {
    return cases.filter(function (c) {
      var h = L.holdStatus(c, decisions);
      return h === "pending" || h === "explain";
    }).map(function (c) { return c.id; });
  };
  // 판단 순서: 실격은 소명을 요청한 뒤에만 고를 수 있다.
  L.canDecide = function (prev, next) {
    if (next === "out") return prev === "explain" || prev === "out";
    return next === "clear" || next === "explain";
  };
  // 심사위원 화면의 대기열: 보류 건을 빼고, 심사위원 이름(seed)으로 섞는다. 새로 배정된 건도 섞인 자리에 들어간다.
  L.judgeQueue = function (cases, plan, judge, added, decisions, seed) {
    var held = L.heldIds(cases, decisions);
    var ids = L.assignedIds(cases, plan, judge, added).filter(function (id) { return held.indexOf(id) < 0; });
    return L.shuffleBySeed(ids, seed);
  };

  /* ---- 재계산(한 번) ---- */
  // reviews: {caseId: {A: 합계, B: 합계}} (저장된 현재 점수).
  // 배정된 사람이 모두 저장해야 합산한다(두 사람 검토 건은 두 사람 모두).
  // 숨은 글자 판단으로 배정이 보류된 건(held)은 심사위원이 볼 수 없으므로 이 조건에서 뺀다.
  L.singleDone = function (cases, plan, reviews, held) {
    held = held || [];
    return cases.every(function (c) {
      if (held.indexOf(c.id) >= 0) return true;
      var js = plan.info[c.id].judges, rv = reviews[c.id] || {};
      var saved = js.filter(function (j) { return typeof rv[j] === "number"; }).length;
      return saved === js.length;
    });
  };
  // 재계산은 한 번만: 이미 했으면 거짓. 숨은 글자 판단이 모두 끝나야 하고, 실격 건만 빼고 본다.
  L.canRecalc = function (state, cases, plan, reviews) {
    return !state.recalc && !L.undecidedIds(cases, state.hidDec).length && L.singleDone(cases, plan, reviews, L.heldIds(cases, state.hidDec));
  };
  // 선발 인원 바꾸기. 재계산을 한 뒤에는 잠근다(처음 상태로만 되돌릴 수 있다).
  // 점수가 하나라도 저장된 뒤에도 잠근다: 바꾸면 배정이 다시 섞여 이미 채점한 건이 대기열에서 빠진다.
  // 반환: {ok:true} · {ok:false, reason:"range"(1 이상 건 수 미만의 정수가 아님) | "locked"(재계산 뒤) | "saved"(점수 저장 뒤)}
  L.setK = function (state, K, n) {
    if (!(typeof K === "number" && Math.floor(K) === K && K >= 1 && K < n)) return { ok: false, reason: "range" };
    if (state.recalc) return { ok: false, reason: "locked" };
    if (state.reviews && Object.keys(state.reviews).length) return { ok: false, reason: "saved" };
    state.K = K;
    return { ok: true };
  };
  L.judgeAvg = function (rv) {
    var v = Object.keys(rv || {}).map(function (j) { return rv[j]; }).filter(function (n) { return typeof n === "number"; });
    return v.length ? v.reduce(function (a, b) { return a + b; }, 0) / v.length : null;
  };
  L.recalc = function (cases, plan, reviews, conds, opts) {
    opts = opts || {};
    var K = plan.K, band = opts.band || L.defaultBand(K), gapMin = opts.gap || 10;
    conds = plan.conds;
    // 보류 건(심사 점수가 없을 수 있음)은 합산 순위에서 뺀다.
    var held = opts.held || [];
    cases = cases.filter(function (c) { return held.indexOf(c.id) < 0; });
    var rows = cases.map(function (c) {
      var llm = L.llmMean(c, conds), jv = L.judgeAvg(reviews[c.id]);
      return { id: c.id, llm: llm, judge: jv, combined: 0.5 * llm + 0.5 * jv };
    });
    var cr = L.rankOf(rows.map(function (r) { return r.combined; }));
    var lr = L.rankOf(rows.map(function (r) { return r.llm; }));
    var cand = [];
    rows.forEach(function (r, i) {
      r.combRank = cr[i]; r.llmRank = lr[i];
      var inBand = function (rk) { return Math.abs(rk - (K + 0.5)) <= band; };
      r.gap = Math.abs(r.judge - r.llm);
      r.mismatch = r.gap >= gapMin;
      r.newInBand = inBand(r.combRank) && !inBand(r.llmRank);
      r.reasons = [];
      if (r.mismatch) r.reasons.push("mismatch");
      if (r.newInBand) r.reasons.push("band");
      // 이미 두 사람이 보는 건은 더할 사람이 없다.
      if (r.reasons.length && plan.info[r.id].judges.length < 2) cand.push(r);
    });
    cand.sort(function (a, b) {
      return Math.abs(a.combRank - (K + 0.5)) - Math.abs(b.combRank - (K + 0.5)) || b.gap - a.gap || (a.id < b.id ? -1 : 1);
    });
    var room = plan.cap.recalc, added = {}, overflow = [];
    cand.forEach(function (r, i) {
      if (i < room) added[r.id] = plan.info[r.id].judges[0] === "A" ? "B" : "A";
      else overflow.push(r.id);
    });
    return { band: band, gapMin: gapMin, rows: rows, added: added, overflow: overflow, held: held.slice() };
  };
  // 두 사람이 본 건이 다시 엇갈리면 세 번째 배정 대신 운영진이 판단한다.
  L.disagreements = function (reviews, gapMin) {
    gapMin = gapMin || 10;
    return Object.keys(reviews).filter(function (id) {
      var a = reviews[id].A, b = reviews[id].B;
      return typeof a === "number" && typeof b === "number" && Math.abs(a - b) >= gapMin;
    });
  };

  /* ---- 근거 문장 → 원문 위치 ---- */
  function norm(s) { return s.replace(/\s+/g, " ").trim(); }
  // 단락 글자열 안에서 인용 위치(start,end)를 찾는다. 공백 차이는 무시. 못 찾으면 null.
  L.findQuote = function (text, quote) {
    var q = norm(quote);
    if (!q) return null;
    var i = text.indexOf(quote);
    if (i >= 0) return { start: i, end: i + quote.length };
    // 공백을 뭉갠 글자열에서 찾고 원래 위치로 되돌린다.
    var map = [], flat = "", prevSpace = true;
    for (var p = 0; p < text.length; p++) {
      var sp = /\s/.test(text[p]);
      if (sp) { if (prevSpace) continue; flat += " "; map.push(p); prevSpace = true; }
      else { flat += text[p]; map.push(p); prevSpace = false; }
    }
    var j = flat.indexOf(q);
    if (j < 0) return null;
    return { start: map[j], end: map[j + q.length - 1] + 1 };
  };
  // 문서 전체에서 인용을 찾는다. {page, para, start, end} 또는 null.
  L.locateQuote = function (c, quote) {
    var pages = c.doc.pages;
    for (var p = 0; p < pages.length; p++)
      for (var q = 0; q < pages[p].length; q++) {
        var h = L.findQuote(pages[p][q].text, quote);
        if (h) return { page: p, para: q, start: h.start, end: h.end };
      }
    return null;
  };

  /* ---- 항목 범위 · 합계 ---- */
  L.itemRange = function (c, key, conds) {
    var v = L.condsOf(c, conds).map(function (k) { return L.repRun(c, k).items[key].score; });
    return { min: Math.min.apply(null, v), max: Math.max.apply(null, v) };
  };
  L.totalRange = function (c, conds) {
    var t = L.repTotals(c, conds);
    return { min: Math.min.apply(null, t), max: Math.max.apply(null, t) };
  };
  // 숨은 글자 분석 판정: "hidden"(의심) · "review"(사람 확인) · "clean" · null(분석 결과 없음)
  L.hiddenStatus = function (c) { return c.hidden ? c.hidden.verdict : null; };
  L.hiddenGroups = function (cases) {
    var g = { hidden: [], review: [], clean: [], none: [] };
    cases.forEach(function (c) {
      var v = L.hiddenStatus(c);
      (g[v === "hidden" || v === "review" || v === "clean" ? v : "none"]).push(c.id);
    });
    return g;
  };
  L.validScore = function (v, max) { return typeof v === "number" && isFinite(v) && Math.floor(v) === v && v >= 0 && v <= max; };

  if (typeof module !== "undefined" && module.exports) module.exports = L;
  else root.LOGIC = L;
})(typeof window !== "undefined" ? window : this);
