(function () {
  "use strict";
  var D = window.DATA, L = window.LOGIC, CONDS = D.meta.conds, ITEMS = D.meta.items;
  var CASES = D.cases, BY = {};
  var ACT = L.activeConds(D.cases, CONDS);            // 계산에 쓰는 조건(모든 건에 결과가 있는 조건)
  var DROP = CONDS.filter(function (k) { return ACT.indexOf(k) < 0; });
  CASES.forEach(function (c) { BY[c.id] = c; });
  var KEY = "hitl_proto_v2";
  var JUDGES = { A: "심사위원 A", B: "심사위원 B" };
  var VERD = { ok: ["done", "뒷받침함"], weak: ["pri", "약함"], no: ["warn", "뒷받침 못 함"] };
  var app = document.getElementById("app");

  /* ---- 저장 ---- */
  function fresh() { return { K: D.meta.defaultK, reviews: {}, recalc: null, hidden: {} }; }
  var S;
  try { S = JSON.parse(localStorage.getItem(KEY)) || fresh(); } catch (e) { S = fresh(); }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* 저장 못 해도 화면은 동작 */ } }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function fmt(n) { return (Math.round(n * 10) / 10).toString(); }

  /* ---- 계산 ---- */
  function plan() { return L.buildPlan(CASES, S.K, CONDS); }
  function compress(ids) {   // ["K","L","M","O"] → "K~M · O"
    var out = [], i = 0;
    while (i < ids.length) {
      var j = i;
      while (j + 1 < ids.length && ids[j + 1].charCodeAt(0) === ids[j].charCodeAt(0) + 1) j++;
      out.push(j > i + 1 ? ids[i] + "~" + ids[j] : ids.slice(i, j + 1).join(" · "));
      i = j + 1;
    }
    return out.join(" · ");
  }
  function dropNote() {
    if (!DROP.length) return "";
    var missing = CASES.filter(function (c) { return DROP.some(function (k) { return !c.reps[k]; }); }).map(function (c) { return c.id; });
    var model = DROP[0].split("_")[0] === "gemini" ? "Gemini" : "Sonnet";
    return model + " " + DROP.length + "회는 " + compress(missing) + " 결과 대기로 계산에서 뺌 · 지금은 " + ACT.length + "회 기준";
  }
  function added() { return S.recalc ? S.recalc.added : {}; }
  function rvKey(j, id) { return j + "|" + id; }
  function totals() {
    var out = {};
    Object.keys(S.reviews).forEach(function (k) {
      var p = k.split("|"), r = S.reviews[k];
      (out[p[1]] = out[p[1]] || {})[p[0]] = r.total;
    });
    return out;
  }
  function assigned(j, P) { return L.queueFor(CASES, P, j, added()); }
  function isSaved(j, id) { return !!S.reviews[rvKey(j, id)]; }
  function reasonsText(P, id, forJudge) {
    var x = P.info[id], out = [];
    if (x.reasons.indexOf("range") >= 0) out.push("LLM 여러 회(모델 · 평가표 순서별)의 순위가 선발 경계 근처에서 엇갈림");
    if (x.reasons.indexOf("unsupported") >= 0) out.push("다른 모델이 「뒷받침 못 함」으로 판정한 근거가 있음");
    if (x.tier === "overflow") out.push(forJudge ? "두 사람 검토 상한 때문에 한 사람 검토로 둠" : "두 사람 검토 상한을 넘어 한 사람 검토로 둠(운영진 확인)");
    if (S.recalc && S.recalc.added[id]) out.push("한 번 다시 계산한 합산 점수에서 추가 검토가 필요하다고 나옴");
    if (!out.length) out.push("경계와 먼 건이라 한 사람 검토");
    return out;
  }

  /* ---- 공통 틀 ---- */
  var FOOT = '<div class="foot">가상 데이터 · LLM 결과는 제작자가 미리 돌린 값 · 기획서와 심사위원은 모두 가상이다</div>';
  function shell(top, body) { app.innerHTML = top + body + FOOT; }
  function topBar(title, tag, back, sticky) {
    return '<div class="top' + (sticky ? " sticky" : "") + '"><div>' + (back ? '<a href="' + back + '">← </a>' : "") + "<b>" + title +
      '</b><span class="demo">가상 데이터</span></div><div class="tag">' + tag + "</div></div>";
  }

  /* ---- 역할 고르기 ---- */
  function viewRoles() {
    shell(topBar("선발 경계 검토 대기열 · 시제품", "역할을 고르세요"),
      '<div class="pad"><h2>누구로 들어가시겠습니까</h2><div class="roles">' +
      '<a class="role" href="#/ops"><b>운영진</b><div class="tag">순위 범위 · 선발 경계 · 배정 · 숨은 글자</div></a>' +
      '<a class="role" href="#/judge/A"><b>심사위원 A</b><div class="tag">내 대기열에서 건을 읽고 채점</div></a>' +
      '<a class="role" href="#/judge/B"><b>심사위원 B</b><div class="tag">내 대기열에서 건을 읽고 채점</div></a></div>' +
      '<div class="note">두 심사위원은 서로의 점수를 보지 않습니다. 모든 데이터는 이 브라우저에만 저장되며 「처음 상태로」 단추로 지울 수 있습니다.</div></div>');
  }

  /* ---- 심사위원 대기열 ---- */
  function viewQueue(j) {
    var P = plan(), q = assigned(j, P);
    var todo = q.filter(function (id) { return !isSaved(j, id); }), done = q.filter(function (id) { return isSaved(j, id); });
    var rows = "", n = 0;
    todo.forEach(function (id) {
      n++;
      var fresh2 = added()[id] === j;
      rows += "<tr><td>" + n + "</td><td>건 " + id + '</td><td><a href="#/judge/' + j + "/case/" + id + '">' + esc(BY[id].title) + "</a></td><td>" +
        (fresh2 ? '<span class="b new">새로 배정</span>' : "미검토") + "</td></tr>";
    });
    done.forEach(function (id) {
      rows += '<tr class="mute"><td>–</td><td>건 ' + id + '</td><td><a href="#/judge/' + j + "/case/" + id + '">' + esc(BY[id].title) + '</a></td><td><span class="b done">저장됨</span></td></tr>';
    });
    shell(topBar("심사 · 내 대기열", JUDGES[j] + " · 남은 <b>" + todo.length + "건</b> · 저장 " + done.length + "건", "#/", true),
      '<div class="pad"><h2>위에서부터 차례로 검토해 주세요</h2><div class="scroll"><table><tr><th>순서</th><th>건</th><th>제목</th><th>상태</th></tr>' + rows + "</table></div>" +
      '<div class="note">대기열은 사람의 판단이 더 필요한 건부터 놓여 있습니다. 판단이 미리 기울지 않도록 순서를 정한 이유와 LLM 점수는 내 점수를 저장한 뒤에 보입니다. 모든 건은 같은 평가표로 끝까지 읽고 채점합니다.</div></div>');
  }

  /* ---- 건별 검토 ---- */
  function docHtml(c) {
    var h = "";
    c.doc.pages.forEach(function (pg, pi) {
      h += '<div class="pg">' + (pi + 1) + "쪽</div>";
      pg.forEach(function (p, qi) { h += '<p class="' + p.t + '" data-k="' + pi + "-" + qi + '">' + esc(p.text) + "</p>"; });
    });
    return h;
  }
  function viewCase(j, id) {
    var P = plan(), c = BY[id];
    if (!c || assigned(j, P).indexOf(id) < 0) { location.hash = "#/judge/" + j; return; }
    var r = S.reviews[rvKey(j, id)], saved = !!r;
    var todo = assigned(j, P).filter(function (x) { return !isSaved(j, x); }).length;
    var nRuns = ACT.length;
    var head = "<tr><th>항목</th><th>내 점수</th>" + (saved ? "<th>LLM " + nRuns + "회 범위</th><th>근거 판정</th>" : "") + "</tr>";
    var rows = "", sum = 0;
    ITEMS.forEach(function (it) {
      var v = saved ? r.scores[it.key] : "";
      if (saved) sum += v;
      rows += "<tr><td>" + esc(it.name) + '</td><td><input class="s" inputmode="numeric" data-k="' + it.key + '" data-max="' + it.max + '" value="' + v + '"> /' + it.max + "</td>";
      if (saved) {
        var ir = L.itemRange(c, it.key, ACT), jd = c.judge[it.key], vd = VERD[jd.verdict];
        rows += "<td>" + ir.min + " ~ " + ir.max + '</td><td><span class="b ' + vd[0] + '">' + vd[1] + "</span></td>";
      }
      rows += "</tr>";
    });
    var tr = L.totalRange(c, ACT);
    rows += "<tr><td><b>합계</b></td><td><b id=\"sum\">" + (saved ? sum : "–") + "</b></td>" + (saved ? "<td><b>" + tr.min + " ~ " + tr.max + "</b></td><td></td>" : "") + "</tr>";
    var right = '<h2>평가표</h2><div class="scroll"><table>' + head + rows + "</table></div>";
    if (saved) {
      right += '<div id="reasonBox" style="display:none"><h3>고친 이유(필수)</h3><input class="t" id="reason" placeholder="예) 5쪽에서 놓친 근거를 확인했다"></div>';
      right += '<div class="row"><button class="btn" id="saveBtn">수정 저장</button><span class="tag">저장됨 · 점수를 고치면 처음 점수가 함께 남습니다</span></div>';
    } else {
      right += '<div class="row"><button class="btn" id="saveBtn">저장</button></div><div class="locked">내 점수를 저장하면 LLM 범위 · 근거 판정 · 대기열에 놓인 이유가 열립니다.</div>';
    }
    right += '<div class="err" id="err"></div>';
    if (saved) {
      var lines = reasonsText(P, id, true).map(function (t) { return "· " + esc(t); });
      if (DROP.length) {
        var ref = L.condsOf(c, DROP).map(function (k) { return D.meta.condNames[k] + " 합계 " + L.repRun(c, k).total; });
        lines.push("· LLM 범위는 " + nRuns + "회 기준입니다. " + (ref.length ? "참고값(범위 계산에 쓰지 않음): " + esc(ref.join(" · ")) : "Gemini 결과는 아직 없습니다") + ".");
      }
      if (P.info[id].judges.length > 1 || added()[id]) lines.push("· 이 건은 다른 심사위원 1명도 독립적으로 채점합니다(그 점수는 보이지 않습니다)");
      right += '<div class="note"><b>저장 뒤 공개된 정보</b><br>' + lines.join("<br>") + "</div>";
      right += "<h3>근거 문장(누르면 원문 위치로 이동)</h3>";
      ITEMS.forEach(function (it) {
        var seen = {}, list = [];
        L.condsOf(c, CONDS).forEach(function (k) {
          var qt = L.repRun(c, k).items[it.key].quote;
          if (!seen[qt]) { seen[qt] = { q: qt, who: [] }; list.push(seen[qt]); }
          seen[qt].who.push(D.meta.condNames[k]);
        });
        right += '<div class="tag"><b>' + esc(it.name) + "</b></div>";
        list.forEach(function (o) {
          var found = L.locateQuote(c, o.q);
          right += '<button class="quote" data-q="' + esc(o.q) + '">' + esc(o.q) + '<br><span class="mute">' + esc(o.who.join(" · ")) + (found ? "" : " · 원문에서 찾지 못함(약함으로 본다)") + "</span></button>";
        });
      });
      right += "<h3>점수 이력</h3><table><tr><th>시각</th><th>합계</th><th>이유</th></tr>" + r.history.map(function (h, i) {
        return "<tr><td>" + new Date(h.at).toLocaleString("ko-KR") + "</td><td>" + h.total + (i === 0 ? " (처음)" : "") + "</td><td>" + esc(h.reason) + (h.simulated ? " (가상 채움)" : "") + "</td></tr>";
      }).join("") + "</table>";
    }
    shell(topBar("건 " + id + " · " + esc(c.title), JUDGES[j] + " · 남은 " + todo + "건", "#/judge/" + j, true),
      '<div class="cols"><div class="col"><h2>기획서 원문</h2><div class="pdf" id="doc">' + docHtml(c) + '</div></div><div class="col">' + right + "</div></div>");
    bindCase(j, id, c, r);
  }
  function clearMarks(c) {
    document.querySelectorAll("#doc p").forEach(function (p) {
      var k = p.getAttribute("data-k").split("-");
      p.textContent = c.doc.pages[+k[0]][+k[1]].text;
    });
  }
  function jump(c, quote) {
    clearMarks(c);
    var loc = L.locateQuote(c, quote);
    if (!loc) { document.getElementById("err").textContent = "원문에서 이 문장을 찾지 못했습니다."; return; }
    document.getElementById("err").textContent = "";
    var p = document.querySelector('#doc p[data-k="' + loc.page + "-" + loc.para + '"]'), t = c.doc.pages[loc.page][loc.para].text;
    p.innerHTML = esc(t.slice(0, loc.start)) + "<mark>" + esc(t.slice(loc.start, loc.end)) + "</mark>" + esc(t.slice(loc.end));
    p.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  function bindCase(j, id, c, r) {
    var inputs = Array.prototype.slice.call(app.querySelectorAll("input.s"));
    function read() {
      var sc = {}, ok = true, sum = 0;
      inputs.forEach(function (i) {
        var raw = i.value.trim(), v = raw === "" ? NaN : Number(raw), mx = +i.getAttribute("data-max");
        var good = L.validScore(v, mx);
        i.classList.toggle("bad", !good && raw !== "");
        if (!good) ok = false; else { sc[i.getAttribute("data-k")] = v; sum += v; }
      });
      return { ok: ok, scores: sc, sum: sum };
    }
    function upd() {
      var x = read(); document.getElementById("sum").textContent = x.ok ? x.sum : "–";
      if (r) {
        var changed = x.ok && ITEMS.some(function (it) { return x.scores[it.key] !== r.scores[it.key]; });
        document.getElementById("reasonBox").style.display = changed ? "block" : "none";
      }
    }
    inputs.forEach(function (i) { i.addEventListener("input", upd); });
    document.getElementById("saveBtn").addEventListener("click", function () {
      var x = read(), err = document.getElementById("err");
      if (!x.ok) { err.textContent = "점수는 0부터 항목 배점까지의 정수로 모두 넣어 주세요."; return; }
      var key = rvKey(j, id);
      if (!r) {
        S.reviews[key] = { scores: x.scores, total: x.sum, history: [{ at: Date.now(), total: x.sum, scores: x.scores, reason: "처음 저장" }] };
      } else {
        var changed = ITEMS.some(function (it) { return x.scores[it.key] !== r.scores[it.key]; });
        if (!changed) { err.textContent = "바뀐 점수가 없습니다."; return; }
        var why = document.getElementById("reason").value.trim();
        if (!why) { err.textContent = "고친 이유를 적어 주세요."; return; }
        r.scores = x.scores; r.total = x.sum; r.history.push({ at: Date.now(), total: x.sum, scores: x.scores, reason: why });
      }
      save(); render();
    });
    app.querySelectorAll(".quote").forEach(function (b) {
      b.addEventListener("click", function () { jump(c, b.getAttribute("data-q")); });
    });
  }

  /* ---- 시험용 가상 채움 ---- */
  function fillSimulated() {
    var P = plan();
    ["A", "B"].forEach(function (j, ji) {
      assigned(j, P).forEach(function (id, idx) {
        if (isSaved(j, id)) return;
        var c = BY[id], off = (((id.charCodeAt(0) * 7 + ji * 5 + idx * 3) % 21) - 10), sc = {}, sum = 0;
        ITEMS.forEach(function (it) {
          var cs = ACT;
          var m = cs.reduce(function (a, k) { return a + L.repRun(c, k).items[it.key].score; }, 0) / cs.length;
          var v = Math.max(0, Math.min(it.max, Math.round(m + off * it.max / 100)));
          sc[it.key] = v; sum += v;
        });
        S.reviews[rvKey(j, id)] = { scores: sc, total: sum, history: [{ at: Date.now(), total: sum, scores: sc, reason: "처음 저장", simulated: true }] };
      });
    });
    save();
  }

  /* ---- 운영진 현황 ---- */
  function viewOps() {
    var P = plan(), N = CASES.length, T = totals(), cap = P.cap;
    var doubles = CASES.filter(function (c) { return P.info[c.id].tier === "double"; }).length;
    var addN = S.recalc ? Object.keys(S.recalc.added).length : 0;
    var savedN = Object.keys(S.reviews).length;
    var assignedN = 0;
    ["A", "B"].forEach(function (j) { assignedN += assigned(j, P).length; });
    var HG = L.hiddenGroups(CASES), pendN = CASES.filter(function (c) { return L.pendingOf(c, CONDS).length; }).length, dn = dropNote();
    var order = CASES.slice().sort(function (a, b) { return P.info[a.id].range.mean - P.info[b.id].range.mean || (a.id < b.id ? -1 : 1); });

    var cards = '<div class="cards">' +
      '<div class="card"><div class="tag">두 사람 검토(처음 몫 ' + cap.first + "건)</div><div class=\"n\">" + doubles + "</div><div class=\"tag\">전체 " + N + "건 중 상한 " + cap.total + "건(30%)</div></div>" +
      '<div class="card"><div class="tag">재계산 몫</div><div class="n">' + addN + " / " + cap.recalc + '</div><div class="tag">' + (S.recalc ? "재계산 끝(한 번만)" : "아직 안 함") + "</div></div>" +
      '<div class="card"><div class="tag">심사 저장</div><div class="n">' + savedN + " / " + assignedN + '</div><div class="tag">배정 건수 기준</div></div>' +
      '<div class="card"><div class="tag">보이지 않는 글자</div><div class="n">' + (HG.hidden.length + HG.review.length) + '</div><div class="tag">의심 ' + HG.hidden.length + " · 사람 확인 " + HG.review.length + " · 문제없음 " + HG.clean.length + (HG.none.length ? " · 분석 안 함 " + HG.none.length : "") + "</div></div></div>";

    var bars = "";
    order.forEach(function (c) {
      var x = P.info[c.id], cross = x.reasons.indexOf("range") >= 0;
      var dots = x.ranks.map(function (rk) { return '<div class="dot" style="left:' + ((rk - 0.5) / N * 100) + '%"></div>'; }).join("");
      bars += '<tr><td class="lab">건 ' + c.id + '</td><td><div class="bar"><div class="rng' + (cross ? " x" : "") + '" style="left:' + ((x.range.min - 1) / N * 100) + "%;width:" + ((x.range.max - x.range.min + 1) / N * 100) + '%"></div>' +
        dots + '<div class="cut" style="left:' + (S.K / N * 100) + '%"></div></div></td><td class="tag" style="width:64px">' + x.range.min + "~" + x.range.max + "위</td></tr>";
    });

    var tbl = "<tr><th>건</th><th>제목</th><th>순위 범위</th><th>이유</th><th>배정</th><th>심사 점수</th></tr>";
    CASES.forEach(function (c) {
      var x = P.info[c.id], who = x.judges.slice();
      if (added()[c.id]) who.push(added()[c.id] + "(재계산)");
      var sc = ["A", "B"].map(function (j) { return T[c.id] && typeof T[c.id][j] === "number" ? j + " " + T[c.id][j] : ""; }).filter(Boolean).join(" · ") || '<span class="mute">–</span>';
      var tag = x.tier === "double" ? '<span class="b pri">두 사람 검토</span>' : x.tier === "overflow" ? '<span class="b warn">상한 초과 · 운영진 확인</span>' : '<span class="b chk">한 사람 검토</span>';
      var nr = ACT.length;
      tbl += "<tr><td>" + c.id + "</td><td>" + esc(c.title) + "</td><td>" + x.range.min + "~" + x.range.max + "위<br><span class=\"tag\">LLM " + nr + "회" + (L.pendingOf(c, CONDS).length ? " · Gemini 결과 대기" : "") + "</span></td><td>" + reasonsText(P, c.id, false).map(esc).join("<br>") + "</td><td>" + tag + "<br>" + who.join(" · ") + "</td><td>" + sc + "</td></tr>";
    });

    var rc = "";
    var ready = L.canRecalc(S, CASES, P, T);
    if (!S.recalc) {
      rc = '<div class="row"><button class="btn" id="recalcBtn"' + (ready ? "" : " disabled") + '>합산 점수로 한 번 다시 계산</button><span class="tag">' + (ready ? "한 사람 검토가 모두 끝났습니다. 재계산은 한 번만 됩니다." : "한 사람 검토가 모두 끝나야 눌립니다.") + "</span></div>";
    } else {
      var R = S.recalc, rows = R.rows.slice().sort(function (a, b) { return a.combRank - b.combRank; });
      rc = '<div class="tag">합산 = LLM 평균 50% + 심사위원 점수 50% · 경계 폭 ±' + R.band + "위 · 엇갈림 " + R.gapMin + "점 이상</div>" +
        '<div class="scroll"><table><tr><th>합산 순위</th><th>건</th><th>LLM 평균</th><th>심사 평균</th><th>합산</th><th>처리</th></tr>' +
        rows.map(function (r) {
          var note = R.added[r.id] ? '<span class="b pri">' + R.added[r.id] + " 에게 추가 배정</span>" : R.overflow.indexOf(r.id) >= 0 ? '<span class="b warn">몫 초과 · 운영진 확인</span>' : "";
          var why = [r.mismatch ? "사람과 LLM 이 " + fmt(r.gap) + "점 엇갈림" : "", r.newInBand ? "경계 근처에 새로 들어옴" : ""].filter(Boolean).join(" · ");
          return "<tr><td>" + r.combRank + "</td><td>" + r.id + "</td><td>" + fmt(r.llm) + "</td><td>" + fmt(r.judge) + "</td><td>" + fmt(r.combined) + "</td><td>" + note + " " + esc(why) + "</td></tr>";
        }).join("") + "</table></div>";
    }
    var dis = L.disagreements(T, 10);
    var disHtml = dis.length ? '<div class="note"><b>두 사람이 본 뒤 10점 이상 엇갈린 건 → 운영진이 판단</b><br>' + dis.map(function (id) { return "건 " + id + " (A " + T[id].A + " · B " + T[id].B + ")"; }).join("<br>") + "</div>" : "";

    function hidRows(ids) {
      var h = '<div class="scroll"><table><tr><th>건</th><th>분석 결과</th><th>판단</th></tr>';
      ids.forEach(function (id) {
        var c = BY[id], hd = c.hidden, parts = [];
        hd.suspects.filter(function (x) { return hd.verdict === "review" ? x.verdict === "review" : x.verdict !== "clean"; }).forEach(function (x) {
          parts.push(x.page + "쪽 · " + (x.verdict === "hidden" ? "보이지 않는 글자" : "대비 낮음") + " · 「" + esc(x.text) + "」" + (x.instruction_like ? ' <span class="b warn">채점자 겨냥 문장 꼴</span>' : "") + '<br><span class="tag">' + esc(x.why || "") + "</span>");
        });
        hd.metadata_flags.forEach(function (m) { parts.push("문서 정보 " + esc(m.field) + " · 「" + esc(m.value) + "」" + ' <span class="b warn">지시문 꼴</span>'); });
        if (!parts.length) parts.push(esc(hd.reasons.join(" · ")));
        var dcs = S.hidden[id] || "";
        h += "<tr><td>" + id + "</td><td>" + parts.join("<br>") + '</td><td><select data-h="' + id + '"><option value="">미판단</option><option' + (dcs === "소명 요청" ? " selected" : "") + '>소명 요청</option><option' + (dcs === "문제없음" ? " selected" : "") + ">문제없음</option></select></td></tr>";
      });
      return h + "</table></div>";
    }
    var hidHtml = "";
    if (!HG.hidden.length && !HG.review.length) hidHtml = '<div class="note">숨은 글자로 의심되거나 사람 확인이 필요한 건이 없습니다' + (HG.none.length ? " (분석 안 한 건 " + HG.none.length + "건)" : "") + ".</div>";
    else {
      if (HG.hidden.length) hidHtml += '<h3>보이지 않는 글자 의심 · ' + HG.hidden.length + '건 (소명 요청 여부를 정합니다)</h3>' + hidRows(HG.hidden);
      if (HG.review.length) hidHtml += '<h3>사람 확인 · ' + HG.review.length + '건 (자동으로 정하지 못한 건)</h3>' + hidRows(HG.review);
      hidHtml += '<div class="note">자동 확인에서 문제없음: ' + (HG.clean.length ? HG.clean.join(" · ") + "(" + HG.clean.length + "건)" : "없음") + (HG.none.length ? " · 분석 안 한 건: " + HG.none.length + "건" : "") + "</div>";
    }

    shell(topBar("운영 현황 · 1차 기획서 심사", "접수 " + N + "건 · 선발 " + S.K + "명", "#/", true),
      '<div class="pad"><div class="row"><label>선발 인원 <input class="s" id="k" inputmode="numeric" value="' + S.K + '"> 명</label>' +
      '<button class="btn gray" id="fillBtn">시험용 점수 채우기(가상)</button><button class="btn gray" id="resetBtn">처음 상태로</button></div>' + cards +
      '<h2>선발 경계 근처 · LLM 순위 범위</h2><div class="legend">빨간 선: 선발 인원 경계 · 주황: 순위 범위가 경계에 걸친 건 → 두 사람 검토 · 검은 점: 계산에 쓴 회차별 순위'+" (" + ACT.length + "개)"+'</div>' +
      (dn ? '<div class="note"><b>' + esc(dn) + '</b><br>A~J 의 Gemini 점수는 건별 검토의 참고값으로만 보이고 순위 범위 · 경계 판정 · 배정에 쓰지 않습니다.</div>' : "") +
      '<div class="scroll"><table>' + bars + "</table></div>" +
      "<h2 style=\"margin-top:16px\">배정</h2>" + (P.overflow.length ? '<div class="note">두 사람 검토 상한(처음 몫 ' + cap.first + "건)을 넘어 한 사람 검토로 둔 건: " + P.overflow.map(function (i) { return "건 " + i; }).join(", ") + ". 운영진이 확인합니다.</div>" : "") +
      '<div class="scroll"><table>' + tbl + "</table></div>" +
      '<h2 style="margin-top:16px">한 번 다시 계산</h2>' + rc + disHtml +
      '<h2 style="margin-top:16px">보이지 않는 글자 · 운영진 판단</h2>' + hidHtml + "</div>");
    document.getElementById("k").addEventListener("change", function (e) {
      var v = Number(e.target.value);
      if (!(Math.floor(v) === v && v >= 1 && v < N)) { e.target.value = S.K; return; }
      S.K = v; S.recalc = null; save(); render();
    });
    document.getElementById("resetBtn").addEventListener("click", function () {
      if (confirm("저장한 점수 · 이력 · 판단을 모두 지우고 처음 상태로 돌립니다.")) { S = fresh(); save(); render(); }
    });
    document.getElementById("fillBtn").addEventListener("click", function () { fillSimulated(); render(); });
    var rb = document.getElementById("recalcBtn");
    if (rb) rb.addEventListener("click", function () {
      if (!L.canRecalc(S, CASES, P, T)) return;
      S.recalc = L.recalc(CASES, P, T, CONDS, {});
      save(); render();
    });
    app.querySelectorAll("select[data-h]").forEach(function (s) {
      s.addEventListener("change", function () { S.hidden[s.getAttribute("data-h")] = s.value; save(); });
    });
  }

  /* ---- 라우팅 ---- */
  function render() {
    var p = (location.hash || "#/").replace(/^#\/?/, "").split("/");
    window.scrollTo(0, 0);
    if (p[0] === "ops") return viewOps();
    if (p[0] === "judge" && JUDGES[p[1]]) return p[2] === "case" && p[3] ? viewCase(p[1], p[3]) : viewQueue(p[1]);
    viewRoles();
  }
  window.addEventListener("hashchange", render);
  render();
})();
