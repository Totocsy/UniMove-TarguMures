// City Hall view: where students want to go and where the bus network does not serve them.
// Demand = trips searched in the app (stored locally) + optional clearly-labelled demo sample.
// Service quality = direct line / one transfer / no link, computed from the OSM stops & lines.
const DEMO_KEY = "um-demo";
const LEVEL_COLOR = { direct: "#16A34A", transfer: "#F59E0B", none: "#EF4444" };

// small deterministic RNG so the demo sample is the same on every device
function rng(seed) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296); }
function pick(r, weights) {
  const total = Object.values(weights).reduce((a, b) => a + b, 0);
  let x = r() * total;
  for (const [k, w] of Object.entries(weights)) { x -= w; if (x <= 0) return k; }
  return Object.keys(weights)[0];
}

export function createCityHall(ui) {
  const on = { demand: false, gaps: false, coverage: false };
  const { engine } = ui;

  const getDemo = () => { try { return JSON.parse(localStorage.getItem(DEMO_KEY) || "[]"); } catch { return []; } };
  function makeDemo() {
    const r = rng(20261208);
    const origins = { camin1: 6, camin2: 6, camin3: 6, camin4: 6, camin5: 5, "camin-caprioarei": 4, "camin-sapientia": 4, gara: 3, trandafirilor: 3, promenada: 1, bernady: 1, teatrului: 1 };
    const dests = { "umfst-main": 12, "umfst-iorga": 6, "umfst-livezeni": 5, scju: 4, scjm: 4, sapientia: 4, arte: 1 };
    const out = [];
    for (let i = 0; i < 400; i++) {
      const from = pick(r, origins); let to = pick(r, dests);
      if (from === to) continue;
      out.push(r() < 0.25 ? { from: to, to: from, demo: true } : { from, to, demo: true }); // some return trips
    }
    localStorage.setItem(DEMO_KEY, JSON.stringify(out));
  }

  function trips() {
    const real = ui.getLog().filter((e) => e.from !== "gps" && e.to !== "gps");
    return [...real, ...getDemo()];
  }

  // bus service between two points, from the mapped network
  function service(A, B) {
    const so = engine.nearestStops(A, 500, 30), sd = engine.nearestStops(B, 500, 30);
    if (!so.length) return { level: "none", reason: "noStop", at: A };
    if (!sd.length) return { level: "none", reason: "noStop", at: B };
    const lo = new Set(so.flatMap((x) => x.s.lines)), ld = new Set(sd.flatMap((x) => x.s.lines));
    const direct = [...lo].filter((l) => ld.has(l));
    if (direct.length) return { level: "direct", lines: direct };
    for (const a of lo) for (const b of ld) {
      const sa = new Set(engine.routes.filter((r) => r.ref === a).flatMap((r) => r.stops));
      const shared = engine.routes.filter((r) => r.ref === b).flatMap((r) => r.stops).find((s) => sa.has(s));
      if (shared) return { level: "transfer", lines: [a, b], via: shared };
    }
    return { level: "none", reason: "noLink" };
  }

  function analyse() {
    const pairs = {};
    for (const e of trips()) {
      const A = engine.resolvePlace(e.from), B = engine.resolvePlace(e.to);
      if (!A || !B || A.id === B.id) continue;
      const k = `${A.id}|${B.id}`;
      (pairs[k] ||= { A, B, n: 0, demo: 0 }).n++;
      if (e.demo) pairs[k].demo++;
    }
    const list = Object.values(pairs).map((p) => {
      const s = service(p.A, p.B);
      return { ...p, s, score: p.n * (s.level === "none" ? 3 : s.level === "transfer" ? 1.4 : 0.15) };
    });
    list.sort((a, b) => b.score - a.score);
    return list;
  }

  let coverageCache = null;
  function coverage() {
    if (coverageCache) return coverageCache;
    const pts = engine.placeList.filter((p) => p.type !== "stop");
    const lats = pts.map((p) => p.lat), lons = pts.map((p) => p.lon);
    const [la0, la1, lo0, lo1] = [Math.min(...lats) - 0.012, Math.max(...lats) + 0.012, Math.min(...lons) - 0.016, Math.max(...lons) + 0.016];
    const feats = [];
    for (let lat = la0; lat <= la1; lat += 0.0022) for (let lon = lo0; lon <= lo1; lon += 0.0032) {
      const near = engine.nearestStops({ lat, lon }, 3000, 1)[0];
      const d = near ? near.d : 3000;
      const w = Math.min(1, Math.max(0, (d - 350) / 900));
      if (w > 0.05) feats.push({ type: "Feature", properties: { w }, geometry: { type: "Point", coordinates: [lon, lat] } });
    }
    return (coverageCache = ui.fc(feats));
  }

  function sourcesData(list) {
    const demand = [], gaps = [];
    for (const p of list) {
      demand.push({ type: "Feature", properties: { w: p.n }, geometry: { type: "Point", coordinates: [p.A.lon, p.A.lat] } });
      demand.push({ type: "Feature", properties: { w: p.n }, geometry: { type: "Point", coordinates: [p.B.lon, p.B.lat] } });
      // gently curved line so overlapping pairs stay readable
      const mx = (p.A.lon + p.B.lon) / 2 - (p.B.lat - p.A.lat) * 0.18, my = (p.A.lat + p.B.lat) / 2 + (p.B.lon - p.A.lon) * 0.18;
      const coords = [];
      for (let i = 0; i <= 16; i++) { const t = i / 16; coords.push([(1 - t) ** 2 * p.A.lon + 2 * (1 - t) * t * mx + t * t * p.B.lon, (1 - t) ** 2 * p.A.lat + 2 * (1 - t) * t * my + t * t * p.B.lat]); }
      gaps.push({ type: "Feature", properties: { n: p.n, level: p.s.level, color: LEVEL_COLOR[p.s.level] }, geometry: { type: "LineString", coordinates: coords } });
    }
    const rank = { direct: 0, transfer: 1, none: 2 };
    gaps.sort((a, b) => rank[a.properties.level] - rank[b.properties.level]);
    return { demand: ui.fc(demand), gaps: ui.fc(gaps) };
  }

  function addLayers() {
    const map = ui.map;
    if (!map || map.getSource("um-ch-demand")) return;
    const max = Math.max(1, ...analyse().map((p) => p.n));
    map.addSource("um-ch-demand", { type: "geojson", data: ui.fc([]) });
    map.addSource("um-ch-gaps", { type: "geojson", data: ui.fc([]) });
    map.addSource("um-ch-cov", { type: "geojson", data: ui.fc([]) });
    const before = ui.firstSymbolLayer();
    map.addLayer({ id: "um-ch-cov", type: "heatmap", source: "um-ch-cov", layout: { visibility: "none" }, paint: {
      "heatmap-weight": ["get", "w"], "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 11, 18, 15, 60], "heatmap-intensity": 0.9, "heatmap-opacity": 0.6,
      "heatmap-color": ["interpolate", ["linear"], ["heatmap-density"], 0, "rgba(0,0,0,0)", 0.3, "rgba(253,186,116,.5)", 0.7, "rgba(234,88,12,.75)", 1, "rgba(153,27,27,.85)"],
    } }, before);
    map.addLayer({ id: "um-ch-demand", type: "heatmap", source: "um-ch-demand", layout: { visibility: "none" }, paint: {
      "heatmap-weight": ["interpolate", ["linear"], ["get", "w"], 0, 0, max, 1], "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 11, 22, 15, 70], "heatmap-intensity": 1.1, "heatmap-opacity": 0.75,
      "heatmap-color": ["interpolate", ["linear"], ["heatmap-density"], 0, "rgba(0,0,0,0)", 0.2, "rgba(56,189,248,.45)", 0.5, "rgba(99,102,241,.7)", 0.8, "rgba(217,70,239,.85)", 1, "rgba(250,204,21,.95)"],
    } }, before);
    map.addLayer({ id: "um-ch-gaps", type: "line", source: "um-ch-gaps", layout: { visibility: "none", "line-cap": "round" }, paint: {
      "line-color": ["get", "color"],
      // served pairs stay in the background; the gaps are what City Hall needs to see
      "line-opacity": ["case", ["==", ["get", "level"], "direct"], 0.22, 0.9],
      "line-width": ["*", ["case", ["==", ["get", "level"], "direct"], 0.5, 1], ["interpolate", ["linear"], ["get", "n"], 1, 2, max, 10]],
    } }, before);
    sync();
  }

  let visible = true; // the overlays belong to the "Data" tab only
  function setVisible(v) { visible = v; sync(); }
  function sync() {
    const map = ui.map;
    if (!map || !map.getSource("um-ch-demand")) return;
    const d = sourcesData(analyse());
    map.getSource("um-ch-demand").setData(d.demand);
    map.getSource("um-ch-gaps").setData(d.gaps);
    if (on.coverage) map.getSource("um-ch-cov").setData(coverage());
    for (const [k, id] of [["demand", "um-ch-demand"], ["gaps", "um-ch-gaps"], ["coverage", "um-ch-cov"]]) map.setLayoutProperty(id, "visibility", visible && on[k] ? "visible" : "none");
  }

  function fitCity() {
    const map = ui.map; if (!map) return;
    const b = new maplibregl.LngLatBounds();
    engine.placeList.forEach((p) => b.extend([p.lon, p.lat]));
    ui.moveMap(() => map.fitBounds(b, { padding: ui.mapPadding(), maxZoom: 13.6, pitch: 0, bearing: 0, duration: ui.reducedMotion() ? 0 : 800 }));
  }

  function exportCsv(list) {
    const L = ui.t(), nm = (p) => p.name.ro;
    const rows = [["from", "to", "searches", "of_which_demo", "service", "lines", "suggestion"]];
    for (const p of list) rows.push([nm(p.A), nm(p.B), p.n, p.demo, p.s.level, (p.s.lines || []).join("+"), suggestion(p, "ro")]);
    const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
    a.download = `unimove-cerere-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    ui.toast(L.chExported);
  }

  function suggestion(p, lang) {
    const L = ui.I18N[lang] || ui.t();
    const short = (x) => engine.placeShort(x, lang);
    if (p.s.level === "direct") return L.chSugOk(p.s.lines);
    if (p.s.level === "transfer") return L.chSugTransfer(p.s.lines, p.s.via, short(p.A), short(p.B));
    if (p.s.reason === "noStop") return L.chSugStop(short(p.s.at === p.A ? p.A : p.B));
    return L.chSugLine(short(p.A), short(p.B));
  }

  function render(el) {
    const L = ui.t(), esc = ui.esc, icon = ui.icon;
    const list = analyse();
    const demoN = getDemo().length, realN = trips().length - demoN;
    const unserved = list.filter((p) => p.s.level !== "direct");
    const share = list.length ? Math.round((list.filter((p) => p.s.level === "direct").reduce((a, p) => a + p.n, 0) / list.reduce((a, p) => a + p.n, 0)) * 100) : null;
    el.innerHTML = `
      <div class="ch-card">
        <div class="ch-head">${icon("chart", 18)}<div><div class="ch-title">${esc(L.chTitle)}</div><div class="ch-sub">${esc(L.chSub)}</div></div></div>
        <div class="ch-toggles" role="group" aria-label="${esc(L.chTitle)}">
          ${[["demand", "users", L.chDemand], ["gaps", "route", L.chGaps], ["coverage", "stop", L.chCoverage]].map(([k, ic, lbl]) => `<button type="button" class="ch-tg" data-ch="${k}" aria-pressed="${on[k]}">${icon(ic, 16)}<span>${esc(lbl)}</span></button>`).join("")}
        </div>
        ${on.gaps ? `<div class="legend"><span><i style="background:${LEVEL_COLOR.direct}"></i>${esc(L.chDirect)}</span><span><i style="background:${LEVEL_COLOR.transfer}"></i>${esc(L.chTransfer)}</span><span><i style="background:${LEVEL_COLOR.none}"></i>${esc(L.chNone)}</span></div>` : ""}
        ${on.coverage ? `<p class="ch-note">${esc(L.chCoverageNote)}</p>` : ""}
        <div class="kpis kpis-3">
          <div class="kpi"><div class="v">${realN + demoN}</div><div class="l">${esc(L.chSearches)}</div></div>
          <div class="kpi"><div class="v">${share == null ? "–" : share + "%"}</div><div class="l">${esc(L.chServed)}</div></div>
          <div class="kpi"><div class="v">${unserved.length}</div><div class="l">${esc(L.chGapPairs)}</div></div>
        </div>
        ${demoN ? `<p class="ch-note">${icon("info", 14)} ${esc(L.chDemoNote(demoN, realN))}</p>` : ""}
        <div class="ins-h">${esc(L.chTop)}</div>
        ${unserved.length ? `<div class="cov">${unserved.slice(0, 5).map((p, i) => `
          <button type="button" class="cov-item ch-pair" data-pair="${i}">
            <span class="ch-dot" style="background:${LEVEL_COLOR[p.s.level]}"></span>
            <span class="ch-pair-main"><span class="cov-name">${esc(engine.placeShort(p.A, ui.state.lang))} → ${esc(engine.placeShort(p.B, ui.state.lang))}</span>
            <span class="cov-sub">${esc(L.chSearchCount(p.n))} • ${esc(suggestion(p, ui.state.lang))}</span></span>
          </button>`).join("")}</div>` : `<div class="empty">${esc(list.length ? L.chAllServed : L.chEmpty)}</div>`}
        <div class="ch-actions">
          ${demoN ? `<button type="button" class="btn btn-ghost" data-ch-act="clear-demo">${icon("trash", 16)}${esc(L.chClearDemo)}</button>` : `<button type="button" class="btn btn-soft" data-ch-act="demo">${icon("sparkles", 16)}${esc(L.chLoadDemo)}</button>`}
          <button type="button" class="btn btn-soft" data-ch-act="csv" ${list.length ? "" : "disabled"}>${icon("download", 16)}${esc(L.chExport)}</button>
        </div>
      </div>`;
    el.querySelectorAll("[data-ch]").forEach((b) => b.addEventListener("click", () => {
      const k = b.dataset.ch; on[k] = !on[k];
      if (on[k] && !list.length && k !== "coverage") { makeDemo(); ui.toast(L.chDemoLoaded); }
      addLayers(); sync(); render(el);
      if (on[k]) fitCity();
    }));
    el.querySelectorAll("[data-pair]").forEach((b) => b.addEventListener("click", () => {
      const p = unserved[Number(b.dataset.pair)];
      on.gaps = true; addLayers(); sync(); render(el);
      const bb = new maplibregl.LngLatBounds([p.A.lon, p.A.lat], [p.A.lon, p.A.lat]).extend([p.B.lon, p.B.lat]);
      ui.moveMap(() => ui.map.fitBounds(bb, { padding: ui.mapPadding(), maxZoom: 14.5, duration: ui.reducedMotion() ? 0 : 800 }));
    }));
    el.querySelector('[data-ch-act="demo"]')?.addEventListener("click", () => { makeDemo(); on.demand = on.gaps = true; addLayers(); sync(); render(el); fitCity(); ui.toast(L.chDemoLoaded); });
    el.querySelector('[data-ch-act="clear-demo"]')?.addEventListener("click", () => { localStorage.removeItem(DEMO_KEY); sync(); render(el); });
    el.querySelector('[data-ch-act="csv"]')?.addEventListener("click", () => exportCsv(list));
  }

  const anyOn = () => on.demand || on.gaps || on.coverage;
  return { render, addLayers, sync, anyOn, setVisible };
}
