/* Tennessee District History. Plain JS, no dependencies.
   Tabs: Districts, Schools (year-by-year charts), District rankings, School rankings.
   Data (built by build/build_data.py and build/build_schools.py):
     data/meta.json, data/state.json, data/d/<id>.json            districts
     data/schools.json, data/s/<district>-<school>.json            schools
     data/rank/districts.json, data/rank/schools-<metric>.json     rankings */
(function () {
  "use strict";
  var MAX_PEERS = 3, MIN_N = 30;
  var PEER_VARS = ["--s-p1", "--s-p2", "--s-p3"];
  var NS = "http://www.w3.org/2000/svg";
  var VIEWS = ["districts", "schools", "district-rankings", "school-rankings"];
  var MIN_KEYS = { ela_3_8: 1, math_3_8: 1, hs_english: 1, hs_math: 1, biology: 1, us_history: 1, chronic_absent: 1, grad_rate: 1 };
  var HEAD = {
    "districts": ["A district's public numbers, year by year", "Pick any Tennessee district to see how its enrollment, test results, attendance, ACT scores, graduation rate and growth have moved over time. Add up to three other districts to compare. Every number comes from the Tennessee Department of Education's public data downloads."],
    "schools": ["A school's public numbers, year by year", "Pick any Tennessee school to see how its enrollment, test results, attendance, graduation rate and growth have moved over time. Add up to three schools from anywhere in the state to compare. Every number comes from the Tennessee Department of Education's public data downloads."],
    "district-rankings": ["Where every district stands", "Rank every Tennessee district on one measure in one year. Pick a district's name to see its history."],
    "school-rankings": ["Where every school stands", "Rank Tennessee schools on one measure in one year, across the state or within one district. Pick a school's name to see its history."]
  };
  var css = getComputedStyle(document.documentElement);
  function cssv(n) { return css.getPropertyValue(n).trim(); }
  var $ = function (id) { return document.getElementById(id); };
  var tip = $("tip");

  var store = { dmeta: null, smeta: null, state: null, drank: null, srank: {}, cache: {}, sindex: null };
  var view = "districts", builtFor = null, raw = {};
  var sel = { districts: { main: null, peers: [] }, schools: { main: null, peers: [], dist: null } };
  var rk = { m: null, y: null, dist: null, min: true, q: "", sort: "rank", all: false };

  // ---------- formatting ----------
  function isClass(m) { return m.key === "act_composite" || m.key === "grad_rate"; }
  function yearLabel(m, y) { y = +y; return isClass(m) ? "Class of " + y : (y - 1) + "-" + String(y).slice(2); }
  function schoolYear(y) { y = +y; return (y - 1) + "-" + String(y).slice(2); }
  function when(m, y) { return (isClass(m) ? "for the " : "in ") + yearLabel(m, y); }
  function since(m, y) { return "from " + (isClass(m) ? "the " : "") + yearLabel(m, y); }
  function fmt(m, v) {
    if (v == null) return "No data";
    if (m.unit === "pct") return v.toFixed(1) + "%";
    if (m.unit === "count") return Math.round(v).toLocaleString("en-US");
    if (m.unit === "level") return "Level " + Math.round(v);
    return v.toFixed(m.decimals);
  }
  var FLAG = { "<1%": "Under 1%", "<5%": "Under 5%", ">95%": "Over 95%", ">99%": "Over 99%", "hidden": "Hidden by the state" };
  function flagText(t) { return FLAG[t] || "Hidden by the state"; }
  function cellText(m, s, y) { return s.data[y] == null && s.flags && s.flags[y] ? flagText(s.flags[y]) : fmt(m, s.data[y]); }
  function boundKey(t) { var v = parseFloat(t.slice(1)); return t.charAt(0) === "<" ? v - 0.01 : v + 0.01; }
  function tickFmt(m, v) {
    if (m.unit === "pct") return v + "%";
    if (m.unit === "count") return v >= 10000 ? Math.round(v / 1000) + "K" : v.toLocaleString("en-US");
    return String(v);
  }
  function el(tag, attrs, parent, text) {
    var e = tag.indexOf("svg:") === 0 ? document.createElementNS(NS, tag.slice(4)) : document.createElement(tag);
    if (attrs) for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (text != null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  function getJSON(u) { return fetch(u).then(function (r) { if (!r.ok) throw new Error(u + " " + r.status); return r.json(); }); }
  function lineKey(color, dashed) {
    var s = el("svg:svg", { width: 24, height: 10, "aria-hidden": "true" });
    el("svg:line", { x1: 1, y1: 5, x2: 23, y2: 5, stroke: color, "stroke-width": 2, "stroke-linecap": "round", "stroke-dasharray": dashed ? "5 4" : "" }, s);
    return s;
  }
  function status(msg) {
    var box = view.indexOf("rankings") > 0 ? $("rankctl") : $("histctl");
    box.querySelector(".status").textContent = msg;
  }

  // ---------- the two kinds of entity ----------
  var DIS = {
    noun: "district", fileLabel: "District file",
    list: function () { return store.dmeta.districts; },
    metrics: function () { return store.dmeta.metrics; },
    find: function (id) { return store.dmeta.districts.find(function (d) { return d.id === +id; }); },
    path: function (id) { return "data/d/" + id + ".json"; },
    legend: function (e) { return e.name; },
    link: function (e) { return "?v=districts&d=" + e.id; },
    sel: function () { return sel.districts; }
  };
  var SCH = {
    noun: "school", fileLabel: "School file",
    list: function () { return store.smeta.schools; },
    metrics: function () { return store.smeta.metrics; },
    find: function (id) { return store.sindex[id]; },
    path: function (id) { return "data/s/" + id + ".json"; },
    legend: function (e) { return e.name + " (" + e.dn + ")"; },
    link: function (e) { return "?v=schools&sc=" + e.id; },   // not "s": GA4 logs that as a site search
    sel: function () { return sel.schools; }
  };
  function hmode() { return view === "schools" ? SCH : DIS; }
  function rmode() { return view === "school-rankings" ? SCH : DIS; }
  function entity(M, id) {
    var k = M.noun + ":" + id;
    if (store.cache[k]) return Promise.resolve(store.cache[k]);
    return getJSON(M.path(id)).then(function (d) { store.cache[k] = d; return d; });
  }
  function ensure(what) {
    var jobs = [];
    if (what.dmeta && !store.dmeta) jobs.push(getJSON("data/meta.json").then(function (j) { store.dmeta = j; $("built").textContent = j.generated; }));
    if (what.state && !store.state) jobs.push(getJSON("data/state.json").then(function (j) { store.state = j; }));
    if (what.smeta && !store.smeta) jobs.push(getJSON("data/schools.json").then(function (j) {
      store.smeta = j; store.sindex = {};
      j.schools.forEach(function (s) { store.sindex[s.id] = s; });
    }));
    if (what.drank && !store.drank) jobs.push(getJSON("data/rank/districts.json").then(function (j) { store.drank = j; }));
    if (what.srank && !store.srank[what.srank]) jobs.push(getJSON("data/rank/schools-" + what.srank + ".json").then(function (j) { store.srank[what.srank] = j; }));
    return Promise.all(jobs);
  }

  // ---------- URL state ----------
  function readURL() {
    var q = new URLSearchParams(location.search);
    view = VIEWS.indexOf(q.get("v")) >= 0 ? q.get("v") : "districts";
    raw = { d: q.get("d"), p: q.get("p"), s: q.get("sc") || q.get("s"), sp: q.get("sp"), m: q.get("m"), y: q.get("y"), dist: q.get("dist"), all: q.get("all") };
  }
  function applyRaw() {
    // resolve URL values once the lists they refer to are loaded
    if (view === "districts" && raw.d !== undefined) {
      var S = sel.districts, d = raw.d && DIS.find(raw.d) ? +raw.d : null;
      S.main = d;
      S.peers = (raw.p || "").split(",").filter(function (x) { return x && DIS.find(x) && +x !== d; }).map(Number).slice(0, MAX_PEERS);
    }
    if (view === "schools" && raw.s !== undefined) {
      var T = sel.schools, s = raw.s && SCH.find(raw.s) ? raw.s : null;
      T.main = s; T.dist = s ? SCH.find(s).d : T.dist;
      T.peers = (raw.sp || "").split(",").filter(function (x) { return x && SCH.find(x) && x !== s; }).slice(0, MAX_PEERS);
    }
    if (view.indexOf("rankings") > 0) {
      if (raw.m) rk.m = raw.m;
      if (raw.y) rk.y = raw.y;
      if (view === "school-rankings") { rk.dist = raw.dist ? +raw.dist : null; rk.min = raw.all !== "1"; }
    }
    raw = {};
  }
  function writeURL() {
    var q = new URLSearchParams();
    if (view !== "districts") q.set("v", view);
    if (view === "districts") { var S = sel.districts; if (S.main) q.set("d", S.main); if (S.peers.length) q.set("p", S.peers.join(",")); }
    if (view === "schools") { var T = sel.schools; if (T.main) q.set("sc", T.main); if (T.peers.length) q.set("sp", T.peers.join(",")); }
    if (view.indexOf("rankings") > 0) {
      if (rk.m) q.set("m", rk.m); if (rk.y) q.set("y", rk.y);
      if (view === "school-rankings") { if (rk.dist) q.set("dist", rk.dist); if (!rk.min) q.set("all", "1"); }
    }
    var s = q.toString();
    history.replaceState(null, "", location.pathname + (s ? "?" + s : ""));
  }
  function go(href) {
    history.pushState(null, "", href);
    readURL(); render(); window.scrollTo(0, 0);
  }

  // ---------- history view: controls ----------
  function isAgency(id) { return +id >= 960; }
  function groupedDistricts(s, items, exclude) {
    // items: [{id, name}] ; keeps the first (placeholder) option
    var keep = s.options[0]; s.textContent = ""; s.appendChild(keep);
    [["School districts", false], ["State-run schools and agencies", true]].forEach(function (g) {
      var og = el("optgroup", { label: g[0] }, s);
      items.filter(function (d) { return isAgency(d.id) === g[1] && exclude.indexOf(d.id) < 0; })
        .forEach(function (d) { el("option", { value: d.id }, og, d.name); });
    });
  }
  var sdistItems = null;
  function schoolDistricts() {
    if (sdistItems) return sdistItems;
    var seen = {};
    store.smeta.schools.forEach(function (s) { if (!seen[s.d]) seen[s.d] = { id: s.d, name: s.dn }; });
    sdistItems = Object.keys(seen).map(function (k) { return seen[k]; }).sort(function (a, b) { return a.name.localeCompare(b.name); });
    return sdistItems;
  }
  var dlist = null;   // datalist label -> school id
  function fillDatalist() {
    if (dlist) return;
    dlist = {};
    var box = $("schoollist"), count = {};
    store.smeta.schools.forEach(function (s) { var k = s.name + ", " + s.dn; count[k] = (count[k] || 0) + 1; });
    store.smeta.schools.forEach(function (s) {
      var k = s.name + ", " + s.dn; if (count[k] > 1) k += " (" + s.id + ")";
      dlist[k] = s.id; el("option", { value: k }, box);
    });
  }
  function closedNote(s) { return s.last <= 2024 ? " (data through " + schoolYear(s.last) + ")" : ""; }
  function renderControls() {
    var M = hmode(), S = M.sel();
    $("dpick").hidden = M !== DIS; $("spick").hidden = M !== SCH;
    if (M === DIS) {
      groupedDistricts($("district"), store.dmeta.districts, []);
      $("district").value = S.main || "";
      groupedDistricts($("peer"), store.dmeta.districts, [S.main].concat(S.peers));
      $("peer").value = "";
      $("peer").disabled = !S.main || S.peers.length >= MAX_PEERS;
      $("peer").options[0].textContent = !S.main ? "Choose a district first" : S.peers.length >= MAX_PEERS ? "Three is the limit" : "Add a district";
    } else {
      groupedDistricts($("sdist"), schoolDistricts(), []);
      $("sdist").value = S.dist || "";
      var sc = $("school"), keep = sc.options[0]; sc.textContent = ""; sc.appendChild(keep);
      keep.textContent = S.dist ? "Choose a school" : "Choose a district first";
      sc.disabled = !S.dist;
      if (S.dist) store.smeta.schools.filter(function (s) { return s.d === S.dist; })
        .sort(function (a, b) { return a.name.localeCompare(b.name); })
        .forEach(function (s) { el("option", { value: s.id }, sc, s.name + closedNote(s)); });
      sc.value = S.main || "";
      fillDatalist();
      var full = S.peers.length >= MAX_PEERS;
      $("speer").disabled = !S.main || full;
      $("speer").placeholder = !S.main ? "Choose a school first" : full ? "Three is the limit" : "Type a school name";
    }
    var aka = $("aka"), main = S.main && store.cache[M.noun + ":" + S.main];
    aka.hidden = true;
    if (M === SCH && main && main.aka && main.aka.length) {
      aka.textContent = "Other names TDOE has used for this school number: " + main.aka.map(function (a) {
        return a.name + " (" + (a.first === a.last ? schoolYear(a.first) : schoolYear(a.first) + " to " + schoolYear(a.last)) + ")";
      }).join("; ") + ". The charts follow the school number across those years.";
      aka.hidden = false;
    }
    var lg = $("legend"); lg.textContent = "";
    series().forEach(function (s) {
      var li = el("li", { class: "chip" + (s.kind === "peer" ? "" : " fixed") }, lg);
      li.appendChild(lineKey(s.color, s.kind === "state"));
      el("span", null, li, s.legend);
      if (s.kind === "peer") {
        var b = el("button", { type: "button", "aria-label": "Remove " + s.legend }, li, "\u00d7");
        b.addEventListener("click", function () { removePeer(s.id); });
      }
    });
  }
  function series() {
    var M = hmode(), S = M.sel(), out = [];
    if (S.main) { var e = M.find(S.main); out.push({ id: S.main, name: e.name, legend: M.legend(e), color: cssv("--s-main"), kind: "main" }); }
    S.peers.forEach(function (p, i) { var e = M.find(p); out.push({ id: p, name: e.name, legend: M.legend(e), color: cssv(PEER_VARS[i]), kind: "peer" }); });
    out.push({ id: "TN", name: "Tennessee", legend: "Tennessee", color: cssv("--s-state"), kind: "state" });
    return out;
  }
  function removePeer(id) {
    var M = hmode(), S = M.sel(), e = M.find(id);
    S.peers = S.peers.filter(function (p) { return p !== id; });   // colors follow the entity's slot order
    updateHistory(); status("Removed " + M.legend(e) + ".");
  }

  // ---------- history view: charts ----------
  function takeaway(m, s, stateS) {
    var noun = hmode().noun;
    if (!s) return stateS ? "Choose a " + noun + " to see its line. The dashed line is Tennessee." : "Choose a " + noun + " to see its line.";
    var ys = Object.keys(s.data).map(Number).sort();
    if (!ys.length) return s.name + " has no published figure for this measure.";
    var base = 0;
    (m.breaks || []).forEach(function (b) { if (b.rebase && ys.some(function (y) { return y >= b.year; })) base = Math.max(base, b.year); });
    var cmp = ys.filter(function (y) { return y >= base; });
    var last = ys[ys.length - 1], first = cmp[0], v1 = s.data[last], v0 = s.data[first];
    var t = s.name + ": " + fmt(m, v1) + " " + when(m, last) + ".";
    if (m.unit === "level") {
      var hi = ys.filter(function (y) { return s.data[y] >= 4; }).length;
      return t + " Level 4 or 5 in " + hi + " of " + ys.length + " reported years.";
    }
    if (cmp.length > 1) {
      var d = v1 - v0, word = d > 0 ? "up " : d < 0 ? "down " : "";
      var amt = m.unit === "pct" ? Math.abs(d).toFixed(1) + " points" : m.unit === "count" ? Math.round(Math.abs(d)).toLocaleString("en-US") + " (" + Math.abs(d / v0 * 100).toFixed(1) + "%)" : Math.abs(d).toFixed(m.decimals);
      t += d === 0 ? " No change " + since(m, first) + "." : " That is " + word + amt + " " + since(m, first) + ".";
      if (base) t += " Earlier years used different level names.";
    }
    if (stateS && stateS.data[last] != null && m.key !== "enrollment") t += " Tennessee: " + fmt(m, stateS.data[last]) + ".";
    return t;
  }
  function buildPanels(metrics) {
    var wrap = $("charts"); wrap.textContent = "";
    metrics.forEach(function (m, i) {
      var p = el("section", { class: "panel chart reveal", style: "--i:" + (i + 2), "data-key": m.key, "aria-labelledby": "h-" + m.key }, wrap);
      el("h2", { id: "h-" + m.key }, p, m.label);
      el("p", { class: "sub" }, p, m.about);
      el("p", { class: "take" }, p);
      var pw = el("div", { class: "plotwrap" }, p);
      var svg = el("svg:svg", { class: "plot", tabindex: 0, role: "img" }, pw);
      el("p", { class: "note" }, p, m.note);
      var foot = el("div", { class: "foot" }, p);
      var yrs = Object.keys(m.sources);
      el("span", { class: "src" }, foot, "Source: TDOE, " + yearLabel(m, yrs[0]) + " to " + yearLabel(m, yrs[yrs.length - 1]));
      var b = el("button", { class: "btn", type: "button", "aria-expanded": "false" }, foot, "Show table");
      var tw = el("div", { class: "tablewrap", hidden: "" }, p);
      b.addEventListener("click", function () {
        var open = tw.hasAttribute("hidden");
        if (open) tw.removeAttribute("hidden"); else tw.setAttribute("hidden", "");
        b.setAttribute("aria-expanded", String(open)); b.textContent = open ? "Hide table" : "Show table";
      });
      m._el = { panel: p, svg: svg, take: p.querySelector(".take"), table: tw };
    });
  }
  function seriesData(m, list) {
    var M = hmode();
    return list.map(function (s) {
      var src = s.kind === "state" ? store.state : store.cache[M.noun + ":" + s.id];
      var d = (src && src.series[m.key]) || {};
      var f = (src && src.flags && src.flags[m.key]) || {};
      return Object.assign({}, s, { data: d, flags: f });
    }).filter(function (s) { return !(s.kind === "state" && (m.key === "tvaas" || m.key === "enrollment")); });
  }

  // ---------- history view: chart drawing ----------
  function niceTicks(lo, hi, n) {
    var span = hi - lo || Math.abs(hi) || 1, step = Math.pow(10, Math.floor(Math.log10(span / n))), err = span / n / step;
    step *= err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1;
    var a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step, t = [];
    for (var v = a; v <= b + step / 2; v += step) t.push(+v.toFixed(6));
    return t;
  }
  function drawChart(m, list) {
    var svg = m._el.svg, W = svg.clientWidth || 440, H = svg.clientHeight || 240;
    svg.textContent = ""; svg.setAttribute("viewBox", "0 0 " + W + " " + H);
    var yrsAll = Object.keys(m.sources).map(Number);
    var x0 = Math.min.apply(null, yrsAll), x1 = Math.max.apply(null, yrsAll);
    var vals = [];
    list.forEach(function (s) { for (var y in s.data) vals.push(s.data[y]); });
    var lo, hi;
    if (m.unit === "level") { lo = 1; hi = 5; }
    else if (!vals.length) { lo = 0; hi = 100; }
    else { lo = Math.min.apply(null, vals); hi = Math.max.apply(null, vals); var pad = (hi - lo) * 0.15 || Math.abs(hi) * 0.1 || 1; lo -= pad; hi += pad; }
    if (m.unit === "count") lo = 0;
    if (m.unit === "pct") { lo = Math.max(0, lo); hi = Math.min(100, hi); }
    var ticks = m.unit === "level" ? [1, 2, 3, 4, 5] : niceTicks(lo, hi, 4);
    lo = ticks[0]; hi = ticks[ticks.length - 1];
    var probe = el("svg:text", { x: 0, y: -20 }, svg), labelW = 0;
    ticks.forEach(function (t) { probe.textContent = tickFmt(m, t); labelW = Math.max(labelW, probe.getComputedTextLength()); });
    svg.removeChild(probe);
    var nb = (m.breaks || []).length;
    var L = Math.ceil(labelW) + 12, R = 64, T = nb > 1 ? 38 : 22, B = 26, pw = W - L - R, ph = H - T - B;
    var X = function (y) { return x1 === x0 ? L + pw / 2 : L + (y - x0) / (x1 - x0) * pw; };
    var Y = function (v) { return T + (1 - (v - lo) / (hi - lo || 1)) * ph; };
    var g = el("svg:g", null, svg);

    // breaks: a tint band where a year is missing for everyone, a hairline where labels change
    (m.breaks || []).forEach(function (b, bi) {
      var x = X(b.year), missing = !list.some(function (s) { return s.data[b.year] != null; });
      if (b.year < x0 || b.year > x1) return;
      var step = pw / Math.max(1, x1 - x0);
      if (missing) el("svg:rect", { x: x - step / 2, y: T, width: step, height: ph, fill: cssv("--break") }, g);
      else el("svg:line", { x1: x, x2: x, y1: T, y2: T + ph, stroke: cssv("--axis"), "stroke-width": 1 }, g);
      var anchor = x < L + 60 ? "start" : x > L + pw - 60 ? "end" : "middle";
      el("svg:text", { x: anchor === "start" ? Math.max(x - 10, 2) : x, y: T - 8 - (nb > 1 && bi % 2 === 0 ? 16 : 0), "text-anchor": anchor }, g, b.label);
    });
    // grid + y ticks
    ticks.forEach(function (t) {
      el("svg:line", { x1: L, x2: L + pw, y1: Y(t), y2: Y(t), stroke: cssv("--grid"), "stroke-width": 1 }, g);
      el("svg:text", { x: L - 8, y: Y(t) + 4, "text-anchor": "end" }, g, tickFmt(m, t));
    });
    el("svg:line", { x1: L, x2: L + pw, y1: T + ph, y2: T + ph, stroke: cssv("--axis"), "stroke-width": 1 }, g);
    // x ticks: every year if room, else every other
    var every = pw / Math.max(1, x1 - x0) < 46 ? 2 : 1;
    for (var y = x0; y <= x1; y++) {
      if ((x1 - y) % every) continue;
      var lab = m.key === "act_composite" || m.key === "grad_rate" ? String(y) : yearLabel(m, y);
      el("svg:text", { x: X(y), y: H - 6, "text-anchor": "middle" }, g, lab);
    }
    if (m.unit === "level") {
      var r3 = Y(3);
      el("svg:line", { x1: L, x2: L + pw, y1: r3, y2: r3, stroke: cssv("--muted"), "stroke-width": 1.5, "stroke-dasharray": "6 4" }, g);
      el("svg:text", { x: L + pw + 6, y: r3 + 4 }, g, "Expected");
    }

    // lines: state first (under), then peers, then main on top
    var order = list.slice().sort(function (a, b) { var r = { state: 0, peer: 1, main: 2 }; return r[a.kind] - r[b.kind]; });
    var ends = [];
    order.forEach(function (s) {
      var ys = Object.keys(s.data).map(Number).sort(function (a, b) { return a - b; });
      var seg = [];
      function flush() {
        if (seg.length > 1) el("svg:polyline", { points: seg.map(function (p) { return p.join(","); }).join(" "), fill: "none", stroke: s.color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round", "stroke-dasharray": s.kind === "state" ? "5 4" : "" }, g);
        seg = [];
      }
      ys.forEach(function (yy, i) {
        if (i && yy - ys[i - 1] !== 1) flush();
        seg.push([X(yy).toFixed(1), Y(s.data[yy]).toFixed(1)]);
      });
      flush();
      ys.forEach(function (yy, i) {
        var lone = (i === 0 || yy - ys[i - 1] !== 1) && (i === ys.length - 1 || ys[i + 1] - yy !== 1);
        if (s.kind === "main" || lone || i === ys.length - 1)
          el("svg:circle", { cx: X(yy), cy: Y(s.data[yy]), r: 4, fill: s.color, stroke: cssv("--surface"), "stroke-width": 2 }, g);
      });
      if (ys.length && s.kind !== "peer") ends.push({ s: s, y: Y(s.data[ys[ys.length - 1]]), x: X(ys[ys.length - 1]), v: s.data[ys[ys.length - 1]] });
    });
    // end labels: main and Tennessee only; drop Tennessee's if they would collide
    var mainEnd = ends.find(function (e) { return e.s.kind === "main"; });
    ends.forEach(function (e) {
      if (e.s.kind === "state" && mainEnd && Math.abs(e.y - mainEnd.y) < 14) return;
      var txt = e.s.kind === "state" ? "TN " + fmt(m, e.v).replace("Level ", "") : fmt(m, e.v).replace("Level ", "L");
      el("svg:text", { x: e.x + 8, y: e.y + 4, class: e.s.kind === "main" ? "endlabel" : "" }, g, txt);
    });

    // accessible name + hover layer
    var main = list.find(function (s) { return s.kind === "main"; });
    svg.setAttribute("aria-label", m.label + ". " + m._el.take.textContent + " Use left and right arrow keys to read each year.");
    var cross = el("svg:line", { y1: T, y2: T + ph, stroke: cssv("--muted"), "stroke-width": 1, visibility: "hidden" }, svg);
    var hit = el("svg:rect", { x: L, y: 0, width: pw + R / 2, height: H, fill: "transparent" }, svg);
    var cur = null;
    function show(yr, cx, cy) {
      cur = yr;
      cross.setAttribute("x1", X(yr)); cross.setAttribute("x2", X(yr)); cross.setAttribute("visibility", "visible");
      tip.textContent = "";
      el("div", { class: "yr" }, tip, yearLabel(m, yr));
      list.forEach(function (s) {
        var r = el("div", { class: "row" }, tip);
        r.appendChild(lineKey(s.color, s.kind === "state"));
        el("span", { class: "v" }, r, cellText(m, s, yr));
        el("span", { class: "n" }, r, s.name);
      });
      var f = m.sources[yr]; if (f) el("div", { class: "yr", style: "margin:6px 0 0" }, tip, hmode().fileLabel + ": " + f);
      tip.hidden = false;
      var bx = svg.getBoundingClientRect(), tw = tip.offsetWidth, th = tip.offsetHeight;
      var px = cx != null ? cx : bx.left + X(yr) * bx.width / W, py = cy != null ? cy : bx.top + T;
      var left = px + 16 + tw > innerWidth - 8 ? px - tw - 16 : px + 16;
      tip.style.left = Math.max(8, left) + "px";
      tip.style.top = Math.max(8, Math.min(innerHeight - th - 8, py - th / 2)) + "px";
    }
    function hide() { cross.setAttribute("visibility", "hidden"); tip.hidden = true; }
    function yearAt(clientX) {
      var bx = svg.getBoundingClientRect(), px = (clientX - bx.left) * W / bx.width;
      return Math.max(x0, Math.min(x1, Math.round(x0 + (px - L) / pw * (x1 - x0))));
    }
    hit.addEventListener("pointermove", function (e) { show(yearAt(e.clientX), e.clientX, e.clientY); });
    hit.addEventListener("pointerleave", hide);
    svg.onkeydown = function (e) {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        var n = cur == null ? x1 : cur + (e.key === "ArrowRight" ? 1 : -1);
        show(Math.max(x0, Math.min(x1, n)));
      } else if (e.key === "Escape") hide();
    };
    svg.onblur = hide;
    return main;
  }


  function drawTable(m, list) {
    var tw = m._el.table; tw.textContent = "";
    var t = el("table", null, tw), hr = el("tr", null, el("thead", null, t));
    el("th", { scope: "col" }, hr, "Year");
    list.forEach(function (s) { el("th", { scope: "col" }, hr, s.name); });
    el("th", { scope: "col" }, hr, hmode().fileLabel.replace("file", "source file"));
    var tb = el("tbody", null, t);
    Object.keys(m.sources).sort().reverse().forEach(function (y) {
      var tr = el("tr", null, tb);
      el("td", null, tr, yearLabel(m, y));
      list.forEach(function (s) {
        var cell = cellText(m, s, y);
        if (s.kind === "state" && store.state.sources[m.key] && String(store.state.sources[m.key][y] || "").indexOf("computed") === 0) cell += " (computed)";
        el("td", null, tr, cell);
      });
      el("td", null, tr, m.sources[y]);
    });
  }
  function drawAll() {
    if (view !== "districts" && view !== "schools") return;
    var list0 = series();
    hmode().metrics().forEach(function (m) {
      var list = seriesData(m, list0);
      var main = list.find(function (s) { return s.kind === "main"; });
      var st = list.find(function (s) { return s.kind === "state"; });
      // on a school page, skip measures none of the chosen schools has (an elementary school has no EOC results)
      var any = list.some(function (s) { return s.kind !== "state" && (Object.keys(s.data).length || Object.keys(s.flags || {}).length); });
      var hasPick = list.some(function (s) { return s.kind !== "state"; });
      m._el.panel.hidden = view === "schools" && hasPick && !any;
      if (m._el.panel.hidden) return;
      m._el.take.textContent = takeaway(m, main, st);
      drawChart(m, list);
      drawTable(m, list);
    });
  }
  function updateHistory() {
    writeURL(); renderControls();
    var M = hmode(), S = M.sel();
    var ids = [S.main].concat(S.peers).filter(Boolean);
    document.body.style.cursor = "progress";
    return Promise.all(ids.map(function (id) { return entity(M, id); })).then(function () { renderControls(); drawAll(); document.body.style.cursor = ""; })
      .catch(function (e) { status("Could not load data: " + e.message); document.body.style.cursor = ""; });
  }
  function showHistory() {
    var need = { dmeta: true, state: true, smeta: view === "schools" };
    return ensure(need).then(function () {
      applyRaw();
      if (builtFor !== view) { buildPanels(hmode().metrics()); builtFor = view; }
      return updateHistory();
    });
  }

  // ---------- rankings ----------
  function rankMetric() {
    var ms = rmode().metrics();
    var m = ms.find(function (x) { return x.key === rk.m; }) || ms.find(function (x) { return x.key === "ela_3_8"; });
    rk.m = m.key; return m;
  }
  function rankData(m) { return view === "school-rankings" ? store.srank[m.key] : store.drank[m.key]; }
  function showRank() {
    return ensure({ dmeta: true, state: true, drank: view === "district-rankings", smeta: view === "school-rankings" }).then(function () {
      applyRaw();
      var m = rankMetric();
      return ensure({ srank: view === "school-rankings" ? m.key : null });
    }).then(renderRank).catch(function (e) { status("Could not load data: " + e.message); });
  }
  function rankYears(m) { return Object.keys(rankData(m) || {}).sort(); }
  function signed(m, d) {
    if (d == null) return "n/a";
    var s = d > 0 ? "+" : d < 0 ? "-" : "";
    var a = Math.abs(d);
    if (m.unit === "count") return s + Math.round(a).toLocaleString("en-US");
    if (m.unit === "level") return s + Math.round(a);
    return s + a.toFixed(m.decimals);
  }
  function renderRank() {
    var M = rmode(), school = M === SCH, m = rankMetric();
    // controls
    var rm = $("rm"); rm.textContent = "";
    M.metrics().forEach(function (x) { el("option", { value: x.key }, rm, x.label); });
    rm.value = m.key;
    var years = rankYears(m);
    if (years.indexOf(rk.y) < 0) rk.y = years[years.length - 1];
    var ry = $("ry"); ry.textContent = "";
    years.slice().reverse().forEach(function (y) { el("option", { value: y }, ry, yearLabel(m, y)); });
    ry.value = rk.y;
    $("rdistf").hidden = !school; $("rminf").hidden = !(school && MIN_KEYS[m.key]);
    if (school) {
      groupedDistricts($("rdist"), schoolDistricts(), []);
      $("rdist").options[0].textContent = "All of Tennessee";
      $("rdist").value = rk.dist || "";
      $("rmin").checked = rk.min;
    }
    $("rq").value = rk.q;
    writeURL();

    // rows
    var data = rankData(m), y = rk.y, rows = (data[y] || []).map(function (r) {
      var f = r[3] || null, bounded = f && f !== "hidden" && FLAG[f];
      return { id: r[0], v: r[1] != null ? r[1] : bounded ? boundKey(f) : null, n: r[2], f: f, e: M.find(r[0]) };
    }).filter(function (r) { return r.e; });
    if (school && rk.dist) rows = rows.filter(function (r) { return r.e.d === rk.dist; });
    var dropped = 0;
    if (school && rk.min && MIN_KEYS[m.key]) rows = rows.filter(function (r) { var ok = r.n == null || r.n >= MIN_N; if (!ok) dropped++; return ok; });
    var hiddenN = rows.filter(function (r) { return r.v == null; }).length;
    rows = rows.filter(function (r) { return r.v != null; });
    var nBound = rows.filter(function (r) { return r.f; }).length;
    var low = m.better === "down";
    rows.sort(function (a, b) { return (low ? a.v - b.v : b.v - a.v) || a.e.name.localeCompare(b.e.name); });
    rows.forEach(function (r, i) {
      r.rank = i && rows[i - 1].v === r.v ? rows[i - 1].rank : i + 1;
      r.tie = (i && rows[i - 1].v === r.v) || (i < rows.length - 1 && rows[i + 1].v === r.v);
    });
    // change from the previous reported year, unless the measure changed in between
    var yi = years.indexOf(y), py = yi > 0 ? years[yi - 1] : null, blocked = false;
    if (py) (m.breaks || []).forEach(function (b) { if (b.rebase && +py < b.year && b.year <= +y) blocked = true; });
    var prev = {};
    if (py && !blocked) (data[py] || []).forEach(function (r) { if (r[1] != null) prev[r[0]] = r[1]; });
    rows.forEach(function (r) { r.d = py && !blocked && !r.f && prev[r.id] != null ? r.v - prev[r.id] : null; });
    var max = m.unit === "level" ? 5 : Math.max.apply(null, rows.map(function (r) { return r.v; }).concat([1]));

    // summary
    var noun = school ? "schools" : "districts";
    var st = store.state.series[m.key] && m.key !== "enrollment" && m.key !== "tvaas" ? store.state.series[m.key][y] : null;
    var where = school && rk.dist ? " in " + (schoolDistricts().find(function (d) { return d.id === rk.dist; }) || {}).name : "";
    $("rankh").textContent = m.label + ", " + yearLabel(m, y);
    var dir = m.key === "enrollment" ? "Ranked by size, largest first." : low ? "Lower is better, so rank 1 has the lowest figure." : "Higher is better, so rank 1 has the highest figure.";
    if (m.unit === "level") dir += " Many share each level, so ties are common.";
    $("ranksum").textContent = rows.length.toLocaleString("en-US") + " " + noun + where + " ranked. " + dir + (st != null ? " Tennessee: " + fmt(m, st) + "." : "");
    var note = m.about;
    var unit = { chronic_absent: "students", grad_rate: "students in the graduating class" }[m.key] || "tests";
    if (nBound) note += " The state publishes some results only as a range, such as under 5% or over 99%. Those " + noun + " share a rank.";
    if (hiddenN) note += " Not ranked: " + hiddenN + " " + (hiddenN === 1 ? noun.slice(0, -1) : noun) + " whose figure the state hid.";
    if (dropped) note += " Left out: " + dropped + " " + (dropped === 1 ? noun.slice(0, -1) : noun) + " with fewer than " + MIN_N + " " + unit + ".";
    note += py ? (blocked ? " No change column this year: the level labels changed." : " Change is from " + yearLabel(m, py) + ".") : "";
    $("ranknote").textContent = note;

    // table
    var q = rk.q.trim().toLowerCase();
    var shown = rows.filter(function (r) { return !q || r.e.name.toLowerCase().indexOf(q) >= 0 || (school && r.e.dn.toLowerCase().indexOf(q) >= 0); });
    if (rk.sort === "name") shown.sort(function (a, b) { return a.e.name.localeCompare(b.e.name); });
    if (rk.sort === "change") shown.sort(function (a, b) { return (a.d == null) - (b.d == null) || (low ? a.d - b.d : b.d - a.d); });
    var limit = rk.all || q ? shown.length : 100;
    var box = $("rank"); box.textContent = "";
    var t = el("table", { class: "rank" }, box), hr = el("tr", null, el("thead", null, t));
    [["rank", "Rank", ""], ["name", school ? "School" : "District", ""], ["rank", yearLabel(m, y), "num"], ["change", "Change", "num"]].forEach(function (h, i) {
      var th = el("th", { scope: "col", class: h[2] }, hr);
      if (i === 3 && (!py || blocked)) { th.textContent = h[1]; return; }
      var b = el("button", { type: "button", "aria-pressed": String(i !== 2 && rk.sort === h[0]) }, th, h[1]);
      b.addEventListener("click", function () { rk.sort = h[0]; renderRank(); });
    });
    var tb = el("tbody", null, t), stateDone = st == null || rk.sort !== "rank" || q;
    function stateRow() {
      var tr = el("tr", { class: "staterow" }, tb);
      el("td", { class: "rk" }, tr, "");
      el("td", { class: "nm" }, tr, "Tennessee (state figure)");
      var vc = el("div", { class: "valcell" }, el("td", { class: "num" }, tr));
      el("span", null, vc, fmt(m, st));
      el("i", { style: "width:" + (st / max * 100).toFixed(1) + "%" }, el("span", { class: "track", "aria-hidden": "true" }, vc));
      el("td", { class: "num" }, tr, "");
      stateDone = true;
    }
    shown.slice(0, limit).forEach(function (r) {
      if (!stateDone && (low ? st < r.v : st > r.v)) stateRow();
      var tr = el("tr", null, tb);
      el("td", { class: "rk" }, tr, (r.tie ? "T" : "") + r.rank);
      var nm = el("td", { class: "nm" }, tr);
      el("a", { href: M.link(r.e), "data-nav": "" }, nm, r.e.name);
      if (school && !rk.dist) el("span", { class: "dn" }, nm, r.e.dn);
      var vc = el("div", { class: "valcell" }, el("td", { class: "num" }, tr));
      el("span", null, vc, r.f ? flagText(r.f) : m.unit === "level" ? "Level " + r.v : fmt(m, r.v));
      el("i", { style: "width:" + Math.max(0, r.v / max * 100).toFixed(1) + "%" }, el("span", { class: "track", "aria-hidden": "true" }, vc));
      el("td", { class: "num " + (r.d ? "chg" : "flat") }, tr, py && !blocked ? signed(m, r.d) : "");
    });
    if (!stateDone && shown.length <= limit) stateRow();
    if (!shown.length) el("p", { class: "empty" }, box, q ? "No " + noun + " match \u201c" + rk.q + "\u201d." : "No published figures for this year.");
    $("rmore").hidden = shown.length <= limit;
    $("rmore").textContent = "Show all " + shown.length.toLocaleString("en-US");
  }

  // ---------- routing ----------
  function render() {
    document.querySelectorAll(".tabs a").forEach(function (a) {
      if (a.dataset.v === view) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    $("h1").textContent = HEAD[view][0]; $("lede").textContent = HEAD[view][1];
    var hist = view === "districts" || view === "schools";
    $("histctl").hidden = !hist; $("charts").hidden = !hist;
    $("rankctl").hidden = hist; $("rankout").hidden = hist;
    tip.hidden = true;
    return hist ? showHistory() : showRank();
  }

  // ---------- wiring ----------
  document.addEventListener("click", function (e) {
    var a = e.target.closest ? e.target.closest("a[data-v], a[data-nav]") : null;
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    if (a.dataset.v) { view = a.dataset.v; raw = {}; history.pushState(null, "", "?v=" + view); render(); }   // keep each tab's selection in memory
    else go(a.getAttribute("href"));
  });
  window.addEventListener("popstate", function () { readURL(); render(); });
  $("district").addEventListener("change", function () {
    var S = sel.districts, v = +this.value || null;
    S.main = v; S.peers = S.peers.filter(function (p) { return p !== v; });
    updateHistory(); status(v ? "Showing " + DIS.find(v).name + "." : "Showing Tennessee only.");
  });
  $("peer").addEventListener("change", function () {
    var S = sel.districts, v = +this.value; if (!v || S.peers.length >= MAX_PEERS) return;
    S.peers.push(v); updateHistory(); status("Added " + DIS.find(v).name + ".");
  });
  $("sdist").addEventListener("change", function () {
    var S = sel.schools; S.dist = +this.value || null;
    if (S.main && SCH.find(S.main).d !== S.dist) S.main = null;
    updateHistory(); status(S.dist ? "Now choose a school." : "");
  });
  $("school").addEventListener("change", function () {
    var S = sel.schools, v = this.value || null;
    S.main = v; S.peers = S.peers.filter(function (p) { return p !== v; });
    updateHistory(); status(v ? "Showing " + SCH.legend(SCH.find(v)) + "." : "Showing Tennessee only.");
  });
  function addSchoolPeer() {
    var S = sel.schools, id = dlist && dlist[$("speer").value];
    if (!id) return;
    $("speer").value = "";
    if (id === S.main || S.peers.indexOf(id) >= 0 || S.peers.length >= MAX_PEERS) { status("That school is already on the charts."); return; }
    S.peers.push(id); updateHistory(); status("Added " + SCH.legend(SCH.find(id)) + ".");
  }
  $("speer").addEventListener("change", addSchoolPeer);
  $("speer").addEventListener("input", addSchoolPeer);
  $("rm").addEventListener("change", function () { rk.m = this.value; rk.all = false; showRank(); });
  $("ry").addEventListener("change", function () { rk.y = this.value; renderRank(); });
  $("rdist").addEventListener("change", function () { rk.dist = +this.value || null; renderRank(); });
  $("rmin").addEventListener("change", function () { rk.min = this.checked; renderRank(); });
  var qt; $("rq").addEventListener("input", function () { var v = this.value; clearTimeout(qt); qt = setTimeout(function () { rk.q = v; renderRank(); }, 120); });
  $("rmore").addEventListener("click", function () { rk.all = true; renderRank(); });
  document.querySelectorAll(".copy").forEach(function (b) {
    b.addEventListener("click", function () {
      var done = function () { status("Link copied. It opens this same view."); };
      if (navigator.clipboard) navigator.clipboard.writeText(location.href).then(done, function () { status("Copy this link from the address bar: " + location.href); });
      else status("Copy this link from the address bar: " + location.href);
    });
  });
  var rt; window.addEventListener("resize", function () { clearTimeout(rt); rt = setTimeout(drawAll, 120); });

  readURL();
  render().then(function () { if (document.fonts) document.fonts.ready.then(drawAll); })
    .catch(function (e) { status("Could not load data: " + e.message); });
})();
