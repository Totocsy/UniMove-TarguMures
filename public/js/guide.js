// Campus guide: buildings, entrances and student-useful places on each UMFST campus,
// from OpenStreetMap (data/campus_guide.json, built by tools/build_campus.py).
const KIND_COLOR = { university: "#2563EB", dormitory: "#7C3AED", hospital: "#DC2626", landmark: "#0F766E", yes: "#64748B" };
const AM_ICON = { food: "coffee", pharmacy: "pill", library: "book", atm: "parking", bike: "bike" };
const AM_COLOR = { food: "#EA580C", pharmacy: "#16A34A", library: "#2563EB", atm: "#0F766E", bike: "#16A34A" };
const OFFICIAL_MAP = "https://www.umfst.ro/fileadmin/materiale/prezentare_umf/Harta_UMF.jpg";
// Official UMFST 360° tour (3DVista). Embedded as-is, not copied: the university hosts and owns it.
const TOUR_URL = "https://virtual-tour.umfst.ro/";
const TOUR_CAMPUSES = ["main", "iorga"];

export function createGuide(ui) {
  let data = null, current = null;

  async function load() {
    if (!data) data = await fetch("data/campus_guide.json").then((r) => r.json()).catch(() => ({ campuses: [] }));
    return data;
  }

  const label = (b, L) => b.name || `${L.gBuilding}${b.levels ? ` · ${L.gLevels(b.levels)}` : ""}`;
  const gmapsWalk = (pos) => `https://www.google.com/maps/dir/?api=1&destination=${pos[1]},${pos[0]}&travelmode=walking`;
  const streetView = (pos) => `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${pos[1]},${pos[0]}`;

  function features(c) {
    const L = ui.t();
    return {
      bld: ui.fc(c.buildings.map((b, i) => ({ type: "Feature", id: i, properties: { i, name: label(b, L), color: KIND_COLOR[b.kind] || KIND_COLOR.yes }, geometry: { type: "Polygon", coordinates: [[...b.ring, b.ring[0]]] } }))),
      lbl: ui.fc(c.buildings.map((b, i) => ({ type: "Feature", properties: { i, name: label(b, L) }, geometry: { type: "Point", coordinates: b.center } }))),
      ent: ui.fc(c.entrances.map((e) => ({ type: "Feature", properties: { main: e.main }, geometry: { type: "Point", coordinates: e.pos } }))),
      am: ui.fc(c.amenities.map((a, i) => ({ type: "Feature", properties: { i, name: a.name || L.gAm[a.kind], color: AM_COLOR[a.kind] || "#64748B" }, geometry: { type: "Point", coordinates: a.pos } }))),
    };
  }

  function addLayers() {
    const map = ui.map;
    if (!map || map.getSource("um-g-bld")) return;
    const dark = ui.state.theme === "dark";
    for (const s of ["um-g-bld", "um-g-lbl", "um-g-ent", "um-g-am"]) map.addSource(s, { type: "geojson", data: ui.fc([]) });
    map.addLayer({ id: "um-g-bld", type: "fill", source: "um-g-bld", paint: { "fill-color": ["get", "color"], "fill-opacity": 0.28 } });
    map.addLayer({ id: "um-g-bld-line", type: "line", source: "um-g-bld", paint: { "line-color": ["get", "color"], "line-width": 2 } });
    map.addLayer({ id: "um-g-ent", type: "circle", source: "um-g-ent", minzoom: 15.5, paint: { "circle-radius": ["case", ["get", "main"], 6, 4], "circle-color": "#22C55E", "circle-stroke-color": "#FFFFFF", "circle-stroke-width": 1.5 } });
    map.addLayer({ id: "um-g-am", type: "circle", source: "um-g-am", minzoom: 14.5, paint: { "circle-radius": 7, "circle-color": ["get", "color"], "circle-stroke-color": "#FFFFFF", "circle-stroke-width": 2 } });
    const halo = { "text-color": dark ? "#E8EEF9" : "#0F172A", "text-halo-color": dark ? "#0B1120" : "#FFFFFF", "text-halo-width": 1.6 };
    map.addLayer({ id: "um-g-lbl", type: "symbol", source: "um-g-lbl", minzoom: 15.4, layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Bold"], "text-size": 12, "text-max-width": 9, "text-optional": true }, paint: halo });
    map.addLayer({ id: "um-g-am-lbl", type: "symbol", source: "um-g-am", minzoom: 16.2, layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Regular"], "text-size": 11, "text-offset": [0, 1.2], "text-anchor": "top", "text-optional": true }, paint: halo });
    if (!map._umGuideBound) {
      map._umGuideBound = true;
      map.on("click", "um-g-bld", (e) => { if (current) buildingPopup(current.buildings[e.features[0].properties.i]); });
      map.on("click", "um-g-am", (e) => { if (current) amenityPopup(current.amenities[e.features[0].properties.i]); });
      for (const id of ["um-g-bld", "um-g-am"]) {
        map.on("mouseenter", id, () => (map.getCanvas().style.cursor = "pointer"));
        map.on("mouseleave", id, () => (map.getCanvas().style.cursor = ""));
      }
    }
    sync();
  }

  function sync() {
    const map = ui.map;
    if (!map || !map.getSource("um-g-bld")) return;
    const f = current ? features(current) : { bld: ui.fc([]), lbl: ui.fc([]), ent: ui.fc([]), am: ui.fc([]) };
    map.getSource("um-g-bld").setData(f.bld);
    map.getSource("um-g-lbl").setData(f.lbl);
    map.getSource("um-g-ent").setData(f.ent);
    map.getSource("um-g-am").setData(f.am);
  }

  function buildingPopup(b) {
    const L = ui.t(), esc = ui.esc, icon = ui.icon;
    const target = b.entrances[0] || b.center;
    ui.openPopup(b.center, `<div class="pop-title">${icon("building", 16)} ${esc(label(b, L))}</div>
      <div class="pop-sub">${[b.levels ? L.gLevels(b.levels) : "", b.entrances.length ? L.gEntrances(b.entrances.length) : "", b.addr || ""].filter(Boolean).map(esc).join(" • ") || "&nbsp;"}</div>
      <div class="pop-actions"><a class="btn btn-soft" href="${streetView(target)}" target="_blank" rel="noopener">${icon("eye", 15)}${esc(L.gStreetView)}</a><a class="btn btn-primary" href="${gmapsWalk(target)}" target="_blank" rel="noopener">${icon("walk", 15)}${esc(L.gWalkHere)}</a></div>`);
  }
  function amenityPopup(a) {
    const L = ui.t(), esc = ui.esc;
    ui.openPopup(a.pos, `<div class="pop-title">${ui.icon(AM_ICON[a.kind] || "pin", 16)} ${esc(a.name || L.gAm[a.kind])}</div><div class="pop-sub">${esc(L.gAm[a.kind])}${a.hours ? ` • ${esc(a.hours)}` : ""}</div>
      <div class="pop-actions"><a class="btn btn-primary" href="${gmapsWalk(a.pos)}" target="_blank" rel="noopener">${ui.icon("walk", 15)}${esc(L.gWalkHere)}</a></div>`);
  }

  function fly(pos, zoom = 17.2) {
    const map = ui.map; if (!map) return;
    ui.moveMap(() => map.flyTo({ center: pos, zoom, pitch: ui.state.is3d ? 50 : 0, duration: ui.reducedMotion() ? 0 : 900, padding: ui.mapPadding() }));
  }

  async function select(id) {
    await load();
    current = data.campuses.find((c) => c.id === id) || null;
    addLayers(); sync();
    if (current) fly(current.center, 16.6);
  }

  // 360° tour in a dialog; the iframe loads only when opened (heavy WebGL player)
  function openTour(campusId, opener) {
    const L = ui.t(), esc = ui.esc, icon = ui.icon;
    let dlg = document.getElementById("tourDlg");
    if (!dlg) {
      dlg = document.createElement("dialog");
      dlg.id = "tourDlg"; dlg.className = "tour-dlg";
      document.body.appendChild(dlg);
      dlg.addEventListener("close", () => { dlg.innerHTML = ""; dlg._opener?.focus(); });
      dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
    }
    dlg._opener = opener;
    dlg.setAttribute("aria-label", L.gTourTitle);
    dlg.innerHTML = `
      <div class="tour-head">
        ${icon("pano", 18)}<div class="tour-tt"><div class="ch-title">${esc(L.gTourTitle)}</div><div class="ch-sub">${esc(L.gTourHint[campusId] || "")}</div></div>
        <a class="btn btn-soft btn-xs" href="${TOUR_URL}" target="_blank" rel="noopener">${icon("external", 14)}<span class="tour-nt">${esc(L.gTourNewTab)}</span></a>
        <button type="button" class="btn btn-ghost icon-only" data-tour-close aria-label="${esc(L.close)}">${icon("x", 18)}</button>
      </div>
      <div class="tour-frame"><div class="tour-loading">${esc(L.gTourTitle)}…</div><iframe src="${TOUR_URL}" title="${esc(L.gTourTitle)}" allow="fullscreen; gyroscope; accelerometer; xr-spatial-tracking" allowfullscreen referrerpolicy="no-referrer"></iframe></div>
      <p class="tour-src">${icon("info", 13)}<span>${esc(L.gTourSrc)}</span></p>`;
    dlg.querySelector("[data-tour-close]").addEventListener("click", () => dlg.close());
    const fr = dlg.querySelector("iframe");
    fr.addEventListener("load", () => dlg.querySelector(".tour-loading")?.remove());
    dlg.showModal();
  }

  async function render(el) {
    await load();
    const L = ui.t(), esc = ui.esc, icon = ui.icon, lang = ui.state.lang;
    const c = current;
    el.innerHTML = `
      <div class="guide">
        <div class="guide-head">${icon("cap", 18)}<div><div class="ch-title">${esc(L.gTitle)}</div><div class="ch-sub">${esc(L.gSub)}</div></div></div>
        <div class="guide-campuses" role="group" aria-label="${esc(L.gTitle)}">
          ${data.campuses.map((x) => `<button type="button" class="chip-sm guide-c" data-campus="${x.id}" aria-pressed="${c?.id === x.id}">${esc(x.name[lang])}</button>`).join("")}
        </div>
        ${c ? `
          <div class="guide-actions">
            <button type="button" class="btn btn-primary" data-g-act="route">${icon("nav", 16)}${esc(L.gRouteHere)}</button>
            ${TOUR_CAMPUSES.includes(c.id) ? `<button type="button" class="btn btn-soft" data-g-act="tour">${icon("pano", 16)}${esc(L.gTour)}</button>` : ""}
            ${c.id === "main" ? `<a class="btn btn-soft" href="${OFFICIAL_MAP}" target="_blank" rel="noopener">${icon("external", 16)}${esc(L.gOfficialMap)}</a>` : ""}
            <button type="button" class="btn btn-ghost icon-only" data-g-act="close" aria-label="${esc(L.close)}">${icon("x", 16)}</button>
          </div>
          <div class="pl-group">${esc(L.gBuildings)} (${c.buildings.length})</div>
          <div class="g-list">${c.buildings.map((b, i) => `
            <button type="button" class="g-item" data-bld="${i}">
              <span class="g-sw" style="background:${KIND_COLOR[b.kind] || KIND_COLOR.yes}">${icon(b.kind === "dormitory" ? "home" : b.kind === "hospital" ? "hospital" : b.kind === "landmark" ? "landmark" : "building", 15)}</span>
              <span class="g-main"><span class="g-name">${esc(label(b, L))}</span><span class="g-sub">${esc([L.gKind[b.kind] || L.gKind.yes, b.levels ? L.gLevels(b.levels) : "", b.entrances.length ? L.gEntrances(b.entrances.length) : ""].filter(Boolean).join(" • "))}</span></span>
            </button>`).join("")}</div>
          ${c.amenities.length ? `<div class="pl-group">${esc(L.gNearby)} (${c.amenities.length})</div>
          <div class="g-list">${c.amenities.map((a, i) => `
            <button type="button" class="g-item" data-am="${i}">
              <span class="g-sw" style="background:${AM_COLOR[a.kind]}">${icon(AM_ICON[a.kind] || "pin", 15)}</span>
              <span class="g-main"><span class="g-name">${esc(a.name || L.gAm[a.kind])}</span><span class="g-sub">${esc(L.gAm[a.kind])}${a.hours ? ` • ${esc(a.hours)}` : ""}</span></span>
            </button>`).join("")}</div>` : ""}
          <p class="note">${icon("info", 14)}<span>${esc(L.gSource)}</span></p>` : `<p class="ch-note">${esc(L.gPick)}</p>`}
      </div>`;
    el.querySelectorAll("[data-campus]").forEach((b) => b.addEventListener("click", async () => {
      await select(current?.id === b.dataset.campus ? null : b.dataset.campus);
      render(el);
    }));
    el.querySelectorAll("[data-bld]").forEach((b) => b.addEventListener("click", () => { const x = c.buildings[Number(b.dataset.bld)]; fly(x.center); buildingPopup(x); }));
    el.querySelectorAll("[data-am]").forEach((b) => b.addEventListener("click", () => { const x = c.amenities[Number(b.dataset.am)]; fly(x.pos); amenityPopup(x); }));
    el.querySelector('[data-g-act="route"]')?.addEventListener("click", () => ui.goPlace(c.place, "to"));
    el.querySelector('[data-g-act="tour"]')?.addEventListener("click", (ev) => openTour(c.id, ev.currentTarget));
    el.querySelector('[data-g-act="close"]')?.addEventListener("click", async () => { await select(null); render(el); });
  }

  return { render, addLayers, sync, select };
}
