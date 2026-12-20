/* Tennessee District History. Plain JS, no dependencies.
   Data: data/meta.json, data/state.json, data/d/<id>.json (built by build/build_data.py). */
(function () {
  "use strict";
  var MAX_PEERS = 3;
  var PEER_VARS = ["--s-p1", "--s-p2", "--s-p3"];
  var NS = "http://www.w3.org/2000/svg";
  var css = getComputedStyle(document.documentElement);
  function cssv(n) { return css.getPropertyValue(n).trim(); }

  var meta, stateData, cache = {};
  var sel = { main: null, peers: [] };
  var $ = function (id) { return document.getElementById(id); };
  var tip = $("tip");

  // ---------- formatting ----------
  function yearLabel(m, y) {
    y = +y;
    if (m.key === "act_composite" || m.key === "grad_rate") return "Class of " + y;
    return (y - 1) + "-" + String(y).slice(2);
  }
  function isClass(m) { return m.key === "act_composite" || m.key === "grad_rate"; }
  function when(m, y) { return (isClass(m) ? "for the " : "in ") + yearLabel(m, y); }
  function since(m, y) { return "from " + (isClass(m) ? "the " : "") + yearLabel(m, y); }
  function fmt(m, v) {
    if (v == null) return "No data";
    if (m.unit === "pct") return v.toFixed(1) + "%";
    if (m.unit === "count") return Math.round(v).toLocaleString("en-US");
    if (m.unit === "level") return "Level " + Math.round(v);
    return v.toFixed(m.decimals);
  }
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
  function district(id) {
    if (cache[id]) return Promise.resolve(cache[id]);
    return getJSON("data/d/" + id + ".json").then(function (d) { cache[id] = d; return d; });
  }
  function info(id) { return meta.districts.find(function (d) { return d.id === +id; }); }

  // ---------- URL state ----------
  function readURL() {
    var q = new URLSearchParams(location.search);
    var d = q.get("d");
    sel.main = d && info(d) ? +d : null;
    sel.peers = (q.get("p") || "").split(",").filter(function (x) { return x && info(x) && +x !== sel.main; }).map(Number).slice(0, MAX_PEERS);
  }
  function writeURL() {
    var q = new URLSearchParams();
    if (sel.main) q.set("d", sel.main);
    if (sel.peers.length) q.set("p", sel.peers.join(","));
    var s = q.toString();
    history.replaceState(null, "", location.pathname + (s ? "?" + s : ""));
  }

  // ---------- controls ----------
  function isAgency(d) { return d.id >= 960; }
  function fillSelect(s, exclude) {
    var keep = s.options[0];
    s.textContent = ""; s.appendChild(keep);
    [["School districts", false], ["State-run schools and agencies", true]].forEach(function (g) {
      var og = el("optgroup", { label: g[0] }, s);
      meta.districts.filter(function (d) { return isAgency(d) === g[1] && exclude.indexOf(d.id) < 0; })
        .forEach(function (d) { el("option", { value: d.id }, og, d.name); });
    });
  }
  function lineKey(color, dashed) {
    var s = el("svg:svg", { width: 24, height: 10, "aria-hidden": "true" });
    el("svg:line", { x1: 1, y1: 5, x2: 23, y2: 5, stroke: color, "stroke-width": 2, "stroke-linecap": "round", "stroke-dasharray": dashed ? "5 4" : "" }, s);
    return s;
  }
  function renderControls() {
    fillSelect($("district"), []);
    $("district").value = sel.main || "";
    fillSelect($("peer"), [sel.main].concat(sel.peers));
    $("peer").value = "";
    $("peer").disabled = !sel.main || sel.peers.length >= MAX_PEERS;
    $("peer").options[0].textContent = !sel.main ? "Choose a district first" : sel.peers.length >= MAX_PEERS ? "Three is the limit" : "Add a district";
    var lg = $("legend"); lg.textContent = "";
    series().forEach(function (s) {
      var li = el("li", { class: "chip" + (s.kind === "peer" ? "" : " fixed") }, lg);
      li.appendChild(lineKey(s.color, s.kind === "state"));
      el("span", null, li, s.name);
      if (s.kind === "peer") {
        var b = el("button", { type: "button", "aria-label": "Remove " + s.name }, li, "\u00d7");
        b.addEventListener("click", function () { removePeer(s.id); });
      }
    });
  }
  function status(msg) { $("status").textContent = msg; }

  function series() {
    var out = [];
    if (sel.main) out.push({ id: sel.main, name: info(sel.main).name, color: cssv("--s-main"), kind: "main" });
    sel.peers.forEach(function (p, i) { out.push({ id: p, name: info(p).name, color: cssv(PEER_VARS[i]), kind: "peer" }); });
    out.push({ id: "TN", name: "Tennessee", color: cssv("--s-state"), kind: "state" });
    return out;
  }
  function removePeer(id) {
    // colors follow the entity: rebuild in the same order, survivors keep their slot order
    sel.peers = sel.peers.filter(function (p) { return p !== id; });
    update(); status("Removed " + info(id).name + ".");
  }

  // ---------- charts ----------
  function niceTicks(lo, hi, n) {
    var span = hi - lo || Math.abs(hi) || 1, step = Math.pow(10, Math.floor(Math.log10(span / n))), err = span / n / step;
    step *= err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1;
    var a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step, t = [];
    for (var v = a; v <= b + step / 2; v += step) t.push(+v.toFixed(6));
    return t;
  }
  function takeaway(m, s, stateS) {
    if (!s) return stateS ? "Choose a district to see its line. The dashed line is Tennessee." : "Choose a district to see its line.";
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

  function buildPanels() {
    var wrap = $("charts"); wrap.textContent = "";
    meta.metrics.forEach(function (m, i) {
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
    return list.map(function (s) {
      var src = s.kind === "state" ? stateData : cache[s.id];
      var d = (src && src.series[m.key]) || {};
      return Object.assign({}, s, { data: d });
    }).filter(function (s) { return !(s.kind === "state" && (m.key === "tvaas" || m.key === "enrollment")); });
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
        el("span", { class: "v" }, r, fmt(m, s.data[yr]));
        el("span", { class: "n" }, r, s.name);
      });
      var f = m.sources[yr]; if (f) el("div", { class: "yr", style: "margin:6px 0 0" }, tip, "District file: " + f);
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
    el("th", { scope: "col" }, hr, "District source file");
    var tb = el("tbody", null, t);
    Object.keys(m.sources).sort().reverse().forEach(function (y) {
      var tr = el("tr", null, tb);
      el("td", null, tr, yearLabel(m, y));
      list.forEach(function (s) {
        var cell = fmt(m, s.data[y]);
        if (s.kind === "state" && stateData.sources[m.key] && String(stateData.sources[m.key][y] || "").indexOf("computed") === 0) cell += " (computed)";
        el("td", null, tr, cell);
      });
      el("td", null, tr, m.sources[y]);
    });
  }

  function drawAll() {
    var list0 = series();
    meta.metrics.forEach(function (m) {
      var list = seriesData(m, list0);
      var main = list.find(function (s) { return s.kind === "main"; });
      var st = list.find(function (s) { return s.kind === "state"; });
      m._el.take.textContent = takeaway(m, main, st);
      drawChart(m, list);
      drawTable(m, list);
    });
  }

  function update() {
    writeURL(); renderControls();
    var ids = [sel.main].concat(sel.peers).filter(Boolean);
    document.body.style.cursor = "progress";
    return Promise.all(ids.map(district)).then(function () { drawAll(); document.body.style.cursor = ""; })
      .catch(function (e) { status("Could not load data: " + e.message); document.body.style.cursor = ""; });
  }

  // ---------- wiring ----------
  $("district").addEventListener("change", function () {
    var v = +this.value || null;
    sel.main = v; sel.peers = sel.peers.filter(function (p) { return p !== v; });
    update(); status(v ? "Showing " + info(v).name + "." : "Showing Tennessee only.");
  });
  $("peer").addEventListener("change", function () {
    var v = +this.value; if (!v || sel.peers.length >= MAX_PEERS) return;
    sel.peers.push(v); update(); status("Added " + info(v).name + ".");
  });
  $("copy").addEventListener("click", function () {
    var done = function () { status("Link copied. It opens this same view."); };
    if (navigator.clipboard) navigator.clipboard.writeText(location.href).then(done, function () { status("Copy this link from the address bar: " + location.href); });
    else status("Copy this link from the address bar: " + location.href);
  });
  var rt; window.addEventListener("resize", function () { clearTimeout(rt); rt = setTimeout(drawAll, 120); });

  Promise.all([getJSON("data/meta.json"), getJSON("data/state.json")]).then(function (r) {
    meta = r[0]; stateData = r[1];
    $("built").textContent = meta.generated;
    readURL(); buildPanels();
    update().then(function () { if (document.fonts) document.fonts.ready.then(drawAll); });
  }).catch(function (e) { status("Could not load data: " + e.message); });
})();
