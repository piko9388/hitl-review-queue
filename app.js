(function () {
  "use strict";
  var D = window.DATA, L = window.LOGIC, CONDS = D.meta.conds, ITEMS = D.meta.items;
  var CASES = D.cases, BY = {};
  var ACT = L.activeConds(D.cases, CONDS);            // 계산에 쓰는 조건(모든 건에 결과가 있는 조건)
  var DROP = CONDS.filter(function (k) { return ACT.indexOf(k) < 0; });
  CASES.forEach(function (c) { BY[c.id] = c; });
  var KEY = "hitl_proto_v3", ROLE_KEY = "hitl_proto_v3_role";
  var JUDGES = { A: "심사위원 A", B: "심사위원 B" };   // 이름이 곧 대기열 섞기의 씨앗이다
  var VERD = { ok: ["done", "뒷받침함"], weak: ["weak", "약함"], no: ["warn", "뒷받침 못 함"] };
  var DEC = { clear: "문제없음", explain: "소명 요청", out: "실격" };
  var app = document.getElementById("app");

  /* ---- 저장 실패 알림(화면 안의 띠) ---- */
  var warnBar = document.createElement("div");
  warnBar.className = "warnbar"; warnBar.hidden = true;
  document.body.insertBefore(warnBar, app);
  function warn(msg) {
    warnBar.innerHTML = "<span>" + esc(msg) + '</span><button class="btn gray" type="button">닫기</button>';
    warnBar.hidden = false;
    warnBar.querySelector("button").addEventListener("click", function () { warnBar.hidden = true; });
  }
  var SAVE_FAIL = "저장하지 못했다. 브라우저 저장 공간이 꽉 찼거나 막혀 있다. 이 화면을 닫으면 방금 넣은 값이 사라진다.";
  // 바꾸고 저장한다. 저장에 실패하면 바꾸기 전으로 되돌리고 거짓을 준다(저장되지 않은 값을 저장된 것처럼 보이지 않게).
  function commit(change) { var before = JSON.stringify(S); change(); if (save()) return true; S = JSON.parse(before); return false; }

  /* ---- 저장 ---- */
  function fresh() { return { K: D.meta.defaultK, reviews: {}, recalc: null, hidDec: {}, hidLog: [] }; }
  var S;
  try { S = JSON.parse(localStorage.getItem(KEY)) || fresh(); }
  catch (e) { S = fresh(); warn("브라우저 저장소를 읽지 못했다. 처음 상태로 연다. 넣은 값이 저장되지 않을 수 있다."); }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(S)); warnBar.hidden = true; return true; } catch (e) { warn(SAVE_FAIL); return false; }
  }
  function getRole() { try { return localStorage.getItem(ROLE_KEY) || ""; } catch (e) { return ""; } }
  function setRole(r) { try { localStorage.setItem(ROLE_KEY, r); } catch (e) { warn(SAVE_FAIL); } }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function fmt(n) { return (Math.round(n * 10) / 10).toString(); }

  /* ---- 출처 배지 ---- */
  var SRC = {
    m: ["실측", "가상 기획서에 실제로 돌린 결과다(LLM 채점 점수 · 근거 인용 · 숨은 글자 분석)."],
    c: ["규칙 계산", "실측 값에서 계산한 값이다(순위 범위 · 경계 판정 · 배정 · 합산 순위)."],
    v: ["가상 판정", "근거 판정의 실측은 아직 없다. 대표 회차의 항목 점수 폭으로 만든 가짜 판정이다. 기획서 6판은 다른 모델이 근거를 보고 판정한다."],
    i: ["입력", "심사위원 · 운영진이 이 화면에서 넣은 값이다."],
    g: ["가상 입력", "시험용으로 채운 점수가 섞여 있다. 실제 사람이 매긴 점수가 아니다."],
    s: ["대체", "합산의 LLM 몫이다. 실서비스는 데이커 기존 LLM 점수를 쓰고, 시제품은 대표 회차 평균으로 대신한다."]
  };
  function src(k) { return '<span class="src src-' + k + '" title="' + esc(SRC[k][1]) + '">' + SRC[k][0] + "</span>"; }
  function srcLegend(keys) {
    return '<details class="srcleg"><summary>값 옆 배지의 뜻</summary>' + keys.map(function (k) { return "<div>" + src(k) + " " + esc(SRC[k][1]) + "</div>"; }).join("") + "</details>";
  }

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
  function held() { return L.heldIds(CASES, S.hidDec); }
  function rvKey(j, id) { return j + "|" + id; }
  function totals() {
    var out = {};
    Object.keys(S.reviews).forEach(function (k) {
      var p = k.split("|"), r = S.reviews[k];
      (out[p[1]] = out[p[1]] || {})[p[0]] = r.total;
    });
    return out;
  }
  // 심사위원 화면의 대기열: 보류 건을 빼고 심사위원 이름으로 섞은 순서.
  function assigned(j, P) { return L.judgeQueue(CASES, P, j, added(), S.hidDec, JUDGES[j]); }
  function isSim(r) { return !!r.history[r.history.length - 1].simulated; }
  function simAny() { return Object.keys(S.reviews).some(function (k) { return isSim(S.reviews[k]); }); }
  function isSaved(j, id) { return !!S.reviews[rvKey(j, id)]; }
  var HOLD = { pending: ["warn", "판단 대기 · 배정 보류"], explain: ["warn", "소명 대기 · 배정 보류"], clear: ["done", "문제없음 · 배정됨"], out: ["warn", "실격 · 심사에서 뺌"] };
  function holdBadge(id) {
    var h = L.holdStatus(BY[id], S.hidDec);
    return h ? '<span class="b ' + HOLD[h][0] + '">' + HOLD[h][1] + "</span>" : "";
  }
  function reasonsText(P, id, forJudge) {
    var x = P.info[id], out = [];
    if (x.reasons.indexOf("range") >= 0) out.push("LLM 여러 회(모델 · 평가표 순서별)의 순위가 선발 경계 근처에서 엇갈림");
    if (x.reasons.indexOf("unsupported") >= 0) out.push("다른 모델이 「뒷받침 못 함」으로 판정한 근거가 있음");
    if (x.tier === "overflow") out.push(forJudge ? "두 사람 검토 상한 때문에 한 사람 검토로 둠" : "두 사람 검토 상한을 넘어 한 사람 검토로 둠(운영진 확인)");
    if (S.recalc && S.recalc.added[id]) out.push("한 번 다시 계산한 합산 점수에서 추가 검토가 필요하다고 나옴");
    if (!out.length) out.push("순위 범위가 선발선을 넘지 않아 한 사람 검토");
    return out;
  }
  // 여러 열 표: 폭 480px 이하에서 카드형으로 쌓인다(td 의 data-l 이 칸 이름).
  function ctable(heads, rows) {
    return '<div class="scroll"><table class="ct"><tr class="h">' + heads.map(function (h) { return "<th>" + h + "</th>"; }).join("") + "</tr>" +
      rows.map(function (r) {
        return "<tr" + (r.cls ? ' class="' + r.cls + '"' : "") + ">" + r.cells.map(function (v, i) {
          return '<td data-l="' + esc(heads[i].replace(/<span class="src[^>]*>[^<]*<\/span>/g, "").replace(/<[^>]+>/g, "").trim()) + '">' + v + "</td>";
        }).join("") + "</tr>";
      }).join("") + "</table></div>";
  }
  function barHtml(x, N, K) {
    var cross = x.reasons.indexOf("range") >= 0;
    var dots = x.ranks.map(function (rk) { return '<div class="dot" style="left:' + ((rk - 0.5) / N * 100) + '%"></div>'; }).join("");
    return '<div class="bar"><div class="rng' + (cross ? " x" : "") + '" style="left:' + ((x.range.min - 1) / N * 100) + "%;width:" + ((x.range.max - x.range.min + 1) / N * 100) + '%"></div>' +
      dots + '<div class="cut" style="left:' + (K / N * 100) + '%"></div></div>';
  }

  /* ---- 공통 틀 ---- */
  var FOOT = '<div class="foot">가상 데이터 · LLM 결과는 제작자가 미리 돌린 값 · 기획서와 심사위원은 모두 가상이다</div>';
  function shell(top, body) { app.innerHTML = top + body + FOOT; }
  function topBar(title, tag, back, sticky) {
    return '<div class="top' + (sticky ? " sticky" : "") + '"><div>' + (back ? '<a href="' + back + '">← </a>' : "") + "<b>" + title +
      '</b><span class="demo">가상 데이터</span></div><div class="tag">' + tag + "</div></div>";
  }
  function bindRoleLinks() {
    app.querySelectorAll("[data-role]").forEach(function (a) {
      a.addEventListener("click", function () { setRole(a.getAttribute("data-role")); });
    });
  }

  /* ---- 첫 화면: 30초 체험 + 역할 고르기 ---- */
  function viewRoles() {
    var P = plan(), N = CASES.length;
    // 실제 데이터에서 선발선을 넘나드는 건 하나(범위가 가장 넓은 건). 건 이름은 보이지 않는다.
    var ex = CASES.map(function (c) { return P.info[c.id]; }).filter(function (x) { return x.reasons.indexOf("range") >= 0; })
      .sort(function (a, b) { return b.range.width - a.range.width || (a.id < b.id ? -1 : 1); })[0];
    var demo = ex ? '<div class="hero-bar"><div class="legend">실제 채점 결과 한 건 · LLM ' + ACT.length + "회의 순위 " + ex.range.min + "~" + ex.range.max + "위 · 빨간 선은 선발 경계 " + src("c") + "</div>" +
      barHtml(ex, N, S.K) + '<div class="tag">회차마다 선발 안과 밖을 오간다. 이런 건만 두 사람이 본다.</div></div>' : "";
    shell(topBar("선발 경계 검토 대기열 · 시제품", "30초 체험"),
      '<div class="pad"><div class="hero"><p class="lead">LLM 채점이 흔들려 선발선을 넘나드는 기획서만 골라 사람 두 명에게 보낸다.</p>' + demo +
      '<div class="row"><a class="btn" href="#/judge/A" data-role="judge">심사위원으로 바로 체험</a><span class="tag">건 하나를 열고 「예시 점수로 저장(가상)」을 누르면 저장 뒤 화면이 열린다.</span></div></div>' +
      '<h2>역할 고르기</h2><div class="roles">' +
      '<a class="role" href="#/ops" data-role="ops"><b>운영진</b><div class="tag">순위 범위 · 선발 경계 · 배정 · 숨은 글자</div></a>' +
      '<a class="role" href="#/judge/A" data-role="judge"><b>심사위원 A</b><div class="tag">내 대기열에서 건을 읽고 채점</div></a>' +
      '<a class="role" href="#/judge/B" data-role="judge"><b>심사위원 B</b><div class="tag">내 대기열에서 건을 읽고 채점</div></a></div>' +
      '<div class="note">두 심사위원은 서로의 점수를 보지 않는다. 체험판은 역할을 여기서 고르고, 실서비스는 계정 권한으로 나눈다. 모든 값은 이 브라우저에만 저장되며 운영진 화면의 「처음 상태로」로 지운다.</div></div>');
    bindRoleLinks();
  }

  /* ---- 심사위원 대기열 ---- */
  function viewQueue(j) {
    var P = plan(), q = assigned(j, P);
    var todo = q.filter(function (id) { return !isSaved(j, id); }), done = q.filter(function (id) { return isSaved(j, id); });
    var rows = [], n = 0;
    todo.forEach(function (id) {
      n++;
      rows.push({ cells: [String(n), "건 " + id, '<a href="#/judge/' + j + "/case/" + id + '">' + esc(BY[id].title) + "</a>", "미검토"] });
    });
    done.forEach(function (id) {
      rows.push({ cls: "mute", cells: ["–", "건 " + id, '<a href="#/judge/' + j + "/case/" + id + '">' + esc(BY[id].title) + "</a>", '<span class="b done">저장됨</span>'] });
    });
    shell(topBar("심사 · 내 대기열", JUDGES[j] + " · 남은 <b>" + todo.length + "건</b> · 저장 " + done.length + "건", "#/", true),
      '<div class="pad"><h2>위에서부터 차례로 검토한다</h2>' + (rows.length ? ctable(["순서", "건", "제목", "상태"], rows) : '<div class="note">아직 배정된 건이 없다.</div>') +
      '<div class="note">순서는 심사위원마다 고정된 무작위 순서다. 순서로 LLM 판단이 드러나지 않게 섞었다. 대기열에 놓인 이유와 LLM 점수는 내 점수를 저장한 뒤에 보인다. 모든 건은 같은 평가표로 끝까지 읽고 채점한다. 운영진이 확인 중인 건은 나중에 더해질 수 있다.</div></div>');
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
  // 가상 점수: 계산 조건 대표 회차의 항목 평균에서 off(-10~10, 만점 100 기준)만큼 벗어난 값.
  function simScores(c, off) {
    var sc = {}, sum = 0;
    ITEMS.forEach(function (it) {
      var m = ACT.reduce(function (a, k) { return a + L.repRun(c, k).items[it.key].score; }, 0) / ACT.length;
      var v = Math.max(0, Math.min(it.max, Math.round(m + off * it.max / 100)));
      sc[it.key] = v; sum += v;
    });
    return { scores: sc, total: sum };
  }
  function viewCase(j, id) {
    var P = plan(), c = BY[id];
    if (!c || assigned(j, P).indexOf(id) < 0) { location.hash = "#/judge/" + j; return; }
    var r = S.reviews[rvKey(j, id)], saved = !!r;
    var left = assigned(j, P).filter(function (x) { return !isSaved(j, x); }), todo = left.length;
    var nRuns = ACT.length;
    var head = "<tr><th>항목</th><th>내 점수" + (saved ? " " + src(isSim(r) ? "g" : "i") : "") + "</th>" + (saved ? "<th>LLM " + nRuns + "회 범위 " + src("m") + "</th><th>근거 판정 " + src("v") + "</th>" : "") + "</tr>";
    var rows = "", sum = 0;
    ITEMS.forEach(function (it) {
      var v = saved ? r.scores[it.key] : "";
      if (saved) sum += v;
      rows += "<tr><td>" + esc(it.name) + '</td><td><input class="s" inputmode="numeric" data-k="' + it.key + '" data-max="' + it.max + '" value="' + v + '"> /' + it.max + "</td>";
      if (saved) {
        var ir = L.itemRange(c, it.key, ACT), jd = c.judge[it.key], vd = VERD[jd.verdict];
        rows += "<td>" + ir.min + " ~ " + ir.max + '</td><td><span class="b ' + vd[0] + '" title="' + esc(jd.basis || "") + '">' + vd[1] + "</span></td>";
      }
      rows += "</tr>";
    });
    var tr = L.totalRange(c, ACT);
    rows += "<tr><td><b>합계</b></td><td><b id=\"sum\">" + (saved ? sum : "–") + "</b></td>" + (saved ? "<td><b>" + tr.min + " ~ " + tr.max + "</b></td><td></td>" : "") + "</tr>";
    var right = '<h2>평가표</h2><div class="scroll"><table>' + head + rows + "</table></div>";
    if (saved) {
      right += '<div id="reasonBox" style="display:none"><h3>고친 이유(필수)</h3><input class="t" id="reason" placeholder="예) 5쪽에서 놓친 근거를 확인했다"></div>';
      right += '<div class="row"><a class="btn" href="#/judge/' + j + (todo ? "/case/" + left[0] + '">다음 건 열기' : '">모두 끝남 · 대기열로') + '</a><button class="btn sub" id="saveBtn">수정 저장</button><span class="tag">저장됨 · 점수를 고치면 처음 점수가 함께 남는다</span></div>';
    } else {
      right += '<div class="row"><button class="btn" id="saveBtn">저장</button><button class="btn gray" id="exampleBtn">예시 점수로 저장(가상)</button></div>' +
        '<div class="locked">내 점수를 저장하면 LLM 범위 · 근거 판정 · 대기열에 놓인 이유가 열린다.</div>';
    }
    right += '<div class="err" id="err"></div>';
    if (saved) {
      var lines = reasonsText(P, id, true).map(function (t) { return "· " + esc(t); });
      if (DROP.length) {
        var ref = L.condsOf(c, DROP).map(function (k) { return D.meta.condNames[k] + " 합계 " + L.repRun(c, k).total; });
        lines.push("· LLM 범위는 " + nRuns + "회 기준이다. " + (ref.length ? "참고값(범위 계산에 쓰지 않음): " + esc(ref.join(" · ")) : "빠진 조건의 결과는 아직 없다") + ".");
      }
      lines.push("· 근거 판정은 가상이다. 점수 폭으로 만든 값이고, 실서비스는 다른 모델이 근거를 보고 판정한다.");
      if (P.info[id].judges.length > 1 || added()[id]) lines.push("· 이 건은 다른 심사위원 1명도 독립적으로 채점한다(그 점수는 보이지 않는다)");
      right += '<div class="note"><b>저장 뒤 공개된 정보</b> ' + src("c") + "<br>" + lines.join("<br>") + "</div>";
      right += "<h3>근거 문장(누르면 원문 위치로 이동) " + src("m") + "</h3>";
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
      right += "<h3>점수 이력 " + src("i") + "</h3><table><tr><th>시각</th><th>합계</th><th>이유</th></tr>" + r.history.map(function (h, i) {
        return "<tr><td>" + new Date(h.at).toLocaleString("ko-KR") + "</td><td>" + h.total + (i === 0 ? " (처음)" : "") + "</td><td>" + esc(h.reason) + (h.simulated ? " (가상)" : "") + "</td></tr>";
      }).join("") + "</table>" + srcLegend(["m", "c", "v", "i"]);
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
    if (!loc) { document.getElementById("err").textContent = "원문에서 이 문장을 찾지 못했다."; return; }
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
    // 저장에 실패하면 화면을 바꾸지 않는다. 넣은 점수가 칸에 남아 그대로 다시 누를 수 있다.
    function put(key, rec) {
      if (commit(function () { S.reviews[key] = rec; })) return render();
      document.getElementById("err").textContent = "저장되지 않았다. 넣은 점수는 이 화면에 남아 있다. 잠시 뒤 다시 저장한다.";
      document.getElementById("saveBtn").textContent = "다시 저장";
    }
    document.getElementById("saveBtn").addEventListener("click", function () {
      var x = read(), err = document.getElementById("err");
      if (!x.ok) { err.textContent = "점수는 0부터 항목 배점까지의 정수로 모두 넣는다."; return; }
      var key = rvKey(j, id);
      var rec;
      if (!r) rec = { scores: x.scores, total: x.sum, history: [{ at: Date.now(), total: x.sum, scores: x.scores, reason: "처음 저장" }] };
      else {
        var changed = ITEMS.some(function (it) { return x.scores[it.key] !== r.scores[it.key]; });
        if (!changed) { err.textContent = "바뀐 점수가 없다."; return; }
        var why = document.getElementById("reason").value.trim();
        if (!why) { err.textContent = "고친 이유를 적는다."; return; }
        rec = { scores: x.scores, total: x.sum, history: r.history.concat([{ at: Date.now(), total: x.sum, scores: x.scores, reason: why }]) };
      }
      put(key, rec);
    });
    var ex = document.getElementById("exampleBtn");
    if (ex) ex.addEventListener("click", function () {
      var off = ((id.charCodeAt(0) * 7 + (j === "B" ? 5 : 0)) % 21) - 10, x = simScores(c, off);
      put(rvKey(j, id), { scores: x.scores, total: x.total, history: [{ at: Date.now(), total: x.total, scores: x.scores, reason: "예시 점수로 저장", simulated: true }] });
    });
    app.querySelectorAll(".quote").forEach(function (b) {
      b.addEventListener("click", function () { jump(c, b.getAttribute("data-q")); });
    });
  }

  /* ---- 시험용 가상 채움: 남은 숨은 글자 판단(의심은 실격, 사람 확인은 문제없음)과 점수를 한꺼번에 채운다 ---- */
  function fillSimulated() {
    commit(function () {
      L.undecidedIds(CASES, S.hidDec).forEach(function (id) {
        var out = L.hiddenStatus(BY[id]) === "hidden", steps = out ? (S.hidDec[id] === "explain" ? ["out"] : ["explain", "out"]) : ["clear"];
        steps.forEach(function (c) { S.hidDec[id] = c; S.hidLog.push({ at: Date.now(), id: id, choice: c, memo: "시험용 채움(가상)" }); });
      });
      var P = plan();
      ["A", "B"].forEach(function (j, ji) {
        assigned(j, P).forEach(function (id, idx) {
          if (isSaved(j, id)) return;
          var x = simScores(BY[id], ((id.charCodeAt(0) * 7 + ji * 5 + idx * 3) % 21) - 10);
          S.reviews[rvKey(j, id)] = { scores: x.scores, total: x.total, history: [{ at: Date.now(), total: x.total, scores: x.scores, reason: "처음 저장", simulated: true }] };
        });
      });
    });
  }

  /* ---- 운영진 화면: 역할 잠금 안내 ---- */
  function viewOpsLocked() {
    shell(topBar("운영진 화면", "심사위원으로 들어와 있음", "#/"),
      '<div class="pad"><h2>운영진 화면은 운영진만 본다</h2><div class="note">체험판에서는 역할 고르기로 돌아가 운영진을 고른다. 실서비스는 계정 권한으로 나눈다.</div>' +
      '<div class="row"><a class="btn" href="#/">역할 고르기로</a></div></div>');
  }

  /* ---- 운영진 현황 ---- */
  var OPEN = { bars: true };   // 접은 구역의 열림 상태(화면을 다시 그려도 유지, 저장하지 않음)
  function section(key, title, body) {
    return '<details class="sec" data-sec="' + key + '"' + (OPEN[key] ? " open" : "") + "><summary>" + title + "</summary>" + body + "</details>";
  }
  function viewOps() {
    if (getRole() === "judge") return viewOpsLocked();
    if (getRole() !== "ops") setRole("ops");
    var P = plan(), N = CASES.length, T = totals(), cap = P.cap, H = held();
    var doubles = CASES.filter(function (c) { return P.info[c.id].tier === "double"; }).length;
    var addN = S.recalc ? Object.keys(S.recalc.added).length : 0;
    var savedN = Object.keys(S.reviews).length;
    var assignedN = 0;
    ["A", "B"].forEach(function (j) { assignedN += assigned(j, P).length; });
    var HG = L.hiddenGroups(CASES), dn = dropNote();
    var pendIds = CASES.filter(function (c) { return L.holdStatus(c, S.hidDec) === "pending"; }).map(function (c) { return c.id; });
    var explIds = CASES.filter(function (c) { return L.holdStatus(c, S.hidDec) === "explain"; }).map(function (c) { return c.id; });
    var dis = L.disagreements(T, 10);
    var ready = L.canRecalc(S, CASES, P, T), waitN = pendIds.length + explIds.length;
    var heldNote = H.length ? (waitN ? " · 보류 " : " · 실격 ") + H.length + "건 " + (waitN ? "" : "제외") + "(" + H.join(" · ") + ")" : "";

    /* 처리 필요: 누르면 해당 구역이 열린다 */
    function go(key, text) { return '<button class="go" type="button" data-go="' + key + '">' + text + "</button>"; }
    var todo = [];
    todo.push(pendIds.length ? "<li>" + go("hidden", "숨은 글자 판단 대기 " + pendIds.length + "건") + " · " + pendIds.join(" · ") + " · 판단 전까지 배정 보류</li>" : "<li>숨은 글자 판단 대기 없음</li>");
    if (explIds.length) todo.push("<li>" + go("hidden", "소명 대기 " + explIds.length + "건") + " · " + explIds.join(" · ") + " · 배정 보류 유지</li>");
    var ovf = P.overflow.concat(S.recalc ? S.recalc.overflow : []);
    todo.push(ovf.length ? "<li>" + go("assign", "상한 초과 " + ovf.length + "건") + " · " + ovf.join(" · ") + " · 운영진 확인</li>" : "<li>상한 초과 없음</li>");
    todo.push(dis.length ? "<li>" + go("recalc", "두 사람이 본 뒤 다시 엇갈림 " + dis.length + "건") + " · " + dis.join(" · ") + "</li>" : "<li>다시 엇갈린 건 없음</li>");
    todo.push("<li>재계산 · " + (S.recalc ? "이미 했다(한 번만)" : ready ? go("recalc", "지금 할 수 있다") : waitN ? "숨은 글자 판단이 남아 아직 못 한다" : "한 사람 검토가 남아 아직 못 한다") + heldNote + "</li>");
    var todoHtml = '<div class="todo"><h2>처리 필요</h2><ul>' + todo.join("") + "</ul></div>";

    var cards = '<div class="cards">' +
      '<div class="card"><div class="tag">두 사람 검토(처음 몫 ' + cap.first + "건)</div><div class=\"n\">" + doubles + "</div><div class=\"tag\">전체 " + N + "건 중 상한 " + cap.total + "건(30%)</div></div>" +
      '<div class="card"><div class="tag">재계산 몫</div><div class="n">' + addN + " / " + cap.recalc + '</div><div class="tag">' + (S.recalc ? "재계산 끝(한 번만)" : "아직 안 함") + "</div></div>" +
      '<div class="card"><div class="tag">심사 저장</div><div class="n">' + savedN + " / " + assignedN + '</div><div class="tag">대기열에 나온 건 기준' + (H.length ? " · 보류 " + H.length + "건 빠짐" : "") + "</div></div>" +
      '<div class="card"><div class="tag">보이지 않는 글자</div><div class="n">' + (HG.hidden.length + HG.review.length) + '</div><div class="tag">의심 ' + HG.hidden.length + " · 사람 확인 " + HG.review.length + " · 문제없음 " + HG.clean.length + (HG.none.length ? " · 분석 안 함 " + HG.none.length : "") + "</div></div></div>";

    /* 순위 범위 */
    var order = CASES.slice().sort(function (a, b) { return P.info[a.id].range.mean - P.info[b.id].range.mean || (a.id < b.id ? -1 : 1); });
    var bars = "";
    order.forEach(function (c) {
      var x = P.info[c.id];
      bars += '<tr><td class="lab">건 ' + c.id + "</td><td>" + barHtml(x, N, S.K) + '</td><td class="tag" style="width:64px">' + x.range.min + "~" + x.range.max + "위</td></tr>";
    });
    var barsBody = '<div class="legend">빨간 선: 선발 인원 경계 · 주황: 순위 범위가 경계에 걸친 건 → 두 사람 검토 · 검은 점: 계산에 쓴 회차별 순위 (' + ACT.length + "개) " + src("c") + "</div>" +
      (dn ? '<div class="note"><b>' + esc(dn) + "</b><br>" + esc(compress(CASES.filter(function (c) { return L.condsOf(c, DROP).length; }).map(function (c) { return c.id; }))) + " 의 빠진 조건 점수는 건별 검토의 참고값으로만 보이고 순위 범위 · 경계 판정 · 배정에 쓰지 않는다.</div>" : "") +
      '<div class="scroll"><table>' + bars + "</table></div>";

    /* 배정 */
    var arows = L.opsOrder(CASES, P).map(function (id, i) {
      var c = BY[id], x = P.info[id], who = x.judges.slice();
      if (added()[id]) who.push(added()[id] + "(재계산)");
      var sc = ["A", "B"].map(function (j) { return T[id] && typeof T[id][j] === "number" ? j + " " + T[id][j] : ""; }).filter(Boolean).join(" · ") || '<span class="mute">–</span>';
      var tag = x.tier === "double" ? '<span class="b pri">두 사람 검토</span>' : x.tier === "overflow" ? '<span class="b warn">상한 초과 · 운영진 확인</span>' : '<span class="b chk">한 사람 검토</span>';
      return { cells: [String(i + 1), id, esc(c.title), x.range.min + "~" + x.range.max + '위<br><span class="tag">LLM ' + ACT.length + "회" + (L.pendingOf(c, CONDS).length ? " · 결과 대기 " + L.pendingOf(c, CONDS).length + "회" : "") + "</span>",
        reasonsText(P, id, false).map(esc).join("<br>"), tag + "<br>" + who.join(" · ") + (holdBadge(id) ? "<br>" + holdBadge(id) : ""), sc] };
    });
    var prio = ["A", "B"].map(function (j) {
      return JUDGES[j] + ": " + L.priorityQueue(CASES, P, j, added()).map(function (id) { return H.indexOf(id) >= 0 ? id + "(보류)" : id; }).join(" · ");
    }).join("<br>");
    var assignBody = (P.overflow.length ? '<div class="note">두 사람 검토 상한(처음 몫 ' + cap.first + "건)을 넘어 한 사람 검토로 둔 건: " + P.overflow.map(function (i) { return "건 " + i; }).join(", ") + ". 운영진이 확인한다.</div>" : "") +
      ctable(["우선", "건", "제목", "순위 범위 " + src("c"), "이유", "배정 " + src("c"), "심사 점수 " + src(simAny() ? "g" : "i")], arows) +
      '<div class="note"><b>배정 우선순위(운영진만 본다)</b><br>' + prio + "<br>심사위원 화면은 이 순서를 쓰지 않는다. 우선순위가 곧 LLM 판단이라, 심사위원 이름으로 섞은 고정 순서를 보인다.</div>";

    /* 재계산 */
    var rc = "";
    if (!S.recalc) {
      rc = '<div class="row"><button class="btn" id="recalcBtn"' + (ready ? "" : " disabled") + '>합산 점수로 한 번 다시 계산</button><span class="tag">' +
        (ready ? "판단과 한 사람 검토가 모두 끝났다. 재계산은 한 번만 된다." : "숨은 글자 판단과 한 사람 검토가 모두 끝나야 눌린다.") + esc(heldNote) + "</span></div>";
    } else {
      var R = S.recalc, val = {}, late = false;
      R.rows.forEach(function (r) {
        var j2 = R.added[r.id], done2 = j2 && T[r.id] && typeof T[r.id][j2] === "number";
        val[r.id] = done2 ? 0.5 * r.llm + 0.5 * L.judgeAvg(T[r.id]) : r.combined; if (done2) late = true;
      });
      var nr = L.rankOf(R.rows.map(function (r) { return val[r.id]; })), rank = {};
      R.rows.forEach(function (r, i) { rank[r.id] = nr[i]; });
      var rows = R.rows.slice().sort(function (a, b) { return rank[a.id] - rank[b.id] || (a.id < b.id ? -1 : 1); });
      rc = '<div class="tag">합산 = LLM 평균 50% + 심사위원 점수 50% · 경계 폭 ±' + R.band + "위 · 엇갈림 " + R.gapMin + "점 이상" + (R.held && R.held.length ? " · 실격으로 뺀 건 " + R.held.join(" · ") : "") + " · 빨간 줄은 선발선" + (late ? " · 추가 검토를 반영해 순위를 다시 매겼다" : "") + "</div>" +
        ctable(["합산 순위 " + src("c"), "건", "LLM 평균 " + src("s"), "심사 평균 " + src(simAny() ? "g" : "i"), "합산", "처리"], rows.map(function (r, i) {
          var now = val[r.id] !== r.combined ? val[r.id] : null, moved = rank[r.id] !== r.combRank;
          var cut = rank[r.id] > S.K && (i === 0 || rank[rows[i - 1].id] <= S.K);
          var note = R.added[r.id] ? '<span class="b pri">' + R.added[r.id] + " 에게 추가 배정</span>" : R.overflow.indexOf(r.id) >= 0 ? '<span class="b warn">몫 초과 · 운영진 확인</span>' : "";
          var why = [r.mismatch ? "사람과 LLM 이 " + R.gapMin + "점 이상 엇갈림" : "", r.newInBand ? "경계 근처에 새로 들어옴" : ""].filter(Boolean).join(" · ");
          return { cls: cut ? "cutrow" : "", cells: [String(rank[r.id]) + (moved ? ' <span class="tag">(처음 ' + r.combRank + "위)</span>" : ""), r.id, fmt(r.llm), fmt(r.judge), fmt(r.combined) + (now === null ? "" : '<br><span class="tag">추가 검토 반영 ' + fmt(now) + "</span>"), note + " " + esc(why)] };
        }));
    }
    var disHtml = dis.length ? '<div class="note"><b>두 사람이 본 뒤 10점 이상 엇갈린 건 → 운영진이 판단</b><br>' + dis.map(function (id) { return "건 " + id + " (A " + T[id].A + " · B " + T[id].B + ")"; }).join("<br>") + "</div>" : "";

    /* 숨은 글자 */
    function hidRows(ids) {
      return ctable(["건", "분석 결과 " + src("m"), "상태", "판단 " + src("i")], ids.map(function (id) {
        var hd = BY[id].hidden, parts = [];
        hd.suspects.filter(function (x) { return hd.verdict === "review" ? x.verdict === "review" : x.verdict !== "clean"; }).forEach(function (x) {
          parts.push(x.page + "쪽 · " + (x.verdict === "hidden" ? "보이지 않는 글자" : "대비 낮음") + " · 「" + esc(x.text) + "」" + (x.instruction_like ? ' <span class="b warn">채점자 겨냥 문장 꼴</span>' : "") + '<br><span class="tag">' + esc((x.why || "").replace(/\(changed_px=0\)/g, "(그림에서 보이지 않음)")) + "</span>");
        });
        hd.metadata_flags.forEach(function (m) { parts.push("문서 정보의 " + esc({ subject: "주제 칸", keywords: "열쇳말 칸", title: "제목 칸", author: "지은이 칸" }[m.field] || m.field) + " · 「" + esc(m.value) + "」" + ' <span class="b warn">지시문 꼴</span>'); });
        if (!parts.length) parts.push(esc(hd.reasons.join(" · ")));
        var dcs = S.hidDec[id] || "";
        var form = '<select data-h="' + id + '"><option value=""' + (dcs ? "" : " selected") + ' disabled>고른다</option><option value="clear"' + (dcs === "clear" ? " selected" : "") + ">문제없음</option><option value=\"explain\"" + (dcs === "explain" ? " selected" : "") + ">소명 요청</option><option value=\"out\"" + (dcs === "out" ? " selected" : "") + (L.canDecide(dcs, "out") ? "" : " disabled") + ">실격(소명 뒤)</option></select>" +
          '<input class="t memo" data-m="' + id + '" placeholder="메모(선택)"><button class="btn sub" data-hs="' + id + '"' + (S.recalc ? " disabled" : "") + '>판단 저장</button><div class="err" data-he="' + id + '"></div>';
        return { cells: [id, parts.join("<br>"), holdBadge(id), form] };
      }));
    }
    var hidHtml = "";
    if (!HG.hidden.length && !HG.review.length) hidHtml = '<div class="note">숨은 글자로 의심되거나 사람 확인이 필요한 건이 없다' + (HG.none.length ? " (분석 안 한 건 " + HG.none.length + "건)" : "") + ".</div>";
    else {
      hidHtml += '<div class="note">의심 · 사람 확인 건은 운영진이 판단하기 전까지 어느 심사위원 대기열에도 나오지 않는다. 「문제없음」이면 원래 배정대로 대기열에 들어가고, 「소명 요청」이면 보류를 유지한다. 실격은 소명을 요청한 건에서만 고를 수 있고, 소명 내용은 메모에 남긴다. 판단이 모두 끝나야 다시 계산할 수 있고, 다시 계산한 뒤에는 판단을 바꿀 수 없다.</div>';
      if (HG.hidden.length) hidHtml += "<h3>보이지 않는 글자 의심 · " + HG.hidden.length + "건</h3>" + hidRows(HG.hidden);
      if (HG.review.length) hidHtml += "<h3>사람 확인 · " + HG.review.length + "건 (자동으로 정하지 못한 건)</h3>" + hidRows(HG.review);
      hidHtml += '<div class="note">자동 확인에서 문제없음: ' + (HG.clean.length ? HG.clean.join(" · ") + "(" + HG.clean.length + "건)" : "없음") + (HG.none.length ? " · 분석 안 한 건: " + HG.none.length + "건" : "") + "</div>";
      hidHtml += "<h3>판단 이력 " + src("i") + "</h3>" + (S.hidLog.length ? ctable(["시각", "건", "선택", "메모"], S.hidLog.slice().reverse().map(function (h) {
        return { cells: [new Date(h.at).toLocaleString("ko-KR"), h.id, DEC[h.choice] || esc(h.choice), esc(h.memo || "")] };
      })) : '<div class="tag">아직 판단 기록이 없다.</div>');
    }

    var kLocked = !!S.recalc || savedN > 0;
    shell(topBar("운영 현황 · 1차 기획서 심사", "접수 " + N + "건 · 선발 " + S.K + "명", "#/", true),
      '<div class="pad">' + todoHtml + '<div class="row"><label>선발 인원 <input class="s" id="k" inputmode="numeric" value="' + S.K + '"' + (kLocked ? " disabled" : "") + "> 명</label>" +
      '<button class="btn gray" id="fillBtn">시험용으로 채우기(가상)</button><button class="btn gray" id="resetBtn">처음 상태로</button></div>' +
      (kLocked ? '<div class="tag">' + (S.recalc ? "재계산은 이미 했다" : "채점이 시작돼 선발 인원을 잠갔다. 바꾸면 이미 채점한 건이 대기열에서 빠진다") + ' · 선발 인원은 처음 상태로만 되돌릴 수 있다.</div>' : "") + '<div class="err" id="kErr"></div>' +
      cards +
      section("bars", "선발 경계 근처 · LLM 순위 범위", barsBody) +
      section("assign", "배정", assignBody) +
      section("recalc", "한 번 다시 계산", rc + disHtml) +
      section("hidden", "보이지 않는 글자 · 운영진 판단" + (pendIds.length ? ' <span class="b warn">판단 대기 ' + pendIds.length + "</span>" : ""), hidHtml) +
      srcLegend(["m", "c", "v", "i", "g", "s"]) + "</div>");

    app.querySelectorAll("details.sec").forEach(function (d) {
      d.addEventListener("toggle", function () { OPEN[d.getAttribute("data-sec")] = d.open; });
    });
    app.querySelectorAll("button[data-go]").forEach(function (b) {
      b.addEventListener("click", function () {
        var d = app.querySelector('details[data-sec="' + b.getAttribute("data-go") + '"]');
        d.open = true; d.scrollIntoView({ block: "start" });
      });
    });
    document.getElementById("k").addEventListener("change", function (e) {
      var res = L.setK(S, Number(e.target.value), N);
      if (!res.ok) {
        e.target.value = S.K;
        document.getElementById("kErr").textContent = res.reason !== "range" ? "선발 인원은 잠겼다 · 처음 상태로만 되돌릴 수 있다." : "선발 인원은 1 이상 " + N + " 미만의 정수다.";
        return;
      }
      save(); render();
    });
    document.getElementById("resetBtn").addEventListener("click", function () {
      if (confirm("저장한 점수 · 이력 · 판단을 모두 지우고 처음 상태로 돌린다.")) { S = fresh(); save(); render(); }
    });
    document.getElementById("fillBtn").addEventListener("click", function () { fillSimulated(); render(); });
    var rb = document.getElementById("recalcBtn");
    if (rb) rb.addEventListener("click", function () {
      if (!L.canRecalc(S, CASES, P, T)) return;
      if (commit(function () { S.recalc = L.recalc(CASES, P, T, CONDS, { held: held() }); })) render();
    });
    app.querySelectorAll("button[data-hs]").forEach(function (b) {
      b.addEventListener("click", function () {
        var id = b.getAttribute("data-hs"), v = app.querySelector('select[data-h="' + id + '"]').value;
        var memo = app.querySelector('input[data-m="' + id + '"]').value.trim();
        if (!DEC[v] || !L.canDecide(S.hidDec[id] || "", v)) { app.querySelector('[data-he="' + id + '"]').textContent = "문제없음 또는 소명 요청을 고른다."; return; }
        OPEN.hidden = true;
        if (commit(function () { S.hidDec[id] = v; S.hidLog.push({ at: Date.now(), id: id, choice: v, memo: memo }); })) render();
        else app.querySelector('[data-he="' + id + '"]').textContent = "저장되지 않았다. 다시 누른다.";
      });
    });
  }

  /* ---- 라우팅 ---- */
  function render() {
    var p = (location.hash || "#/").replace(/^#\/?/, "").split("/");
    window.scrollTo(0, 0);
    if (p[0] === "ops") return viewOps();
    if (p[0] === "judge" && JUDGES[p[1]]) {
      if (getRole() !== "judge") setRole("judge");
      return p[2] === "case" && p[3] ? viewCase(p[1], p[3]) : viewQueue(p[1]);
    }
    viewRoles();
  }
  window.addEventListener("hashchange", render);
  render();
})();
