// Going out: bars, clubs, malls and culture venues from OpenStreetMap (data/going_out.json),
// shown as a map layer + a filterable list. Group outings to these places live in the Campus tab.
export const OUT_KINDS = ["bar", "club", "mall", "culture"];
export const OUT_ICON = { bar: "glass", club: "music", mall: "bag", culture: "ticket" };
export const OUT_COLOR = { bar: "#F59E0B", club: "#EC4899", mall: "#06B6D4", culture: "#A78BFA" };

export function createGoingOut(ui) {
  let venues = [];
  let filter = "all";

  async function load() {
    if (!venues.length) venues = (await fetch("data/going_out.json").then((r) => r.json()).catch(() => ({ venues: [] }))).venues || [];
    return venues;
  }
  const placeId = (v) => v.place || v.id;
  const shown = () => venues.filter((v) => filter === "all" || v.kind === filter);

  function addLayers() {
    const map = ui.map;
    if (!map || map.getSource("um-out")) return;
    const dark = ui.state.theme === "dark";
    map.addSource("um-out", { type: "geojson", data: ui.fc([]) });
    map.addLayer({ id: "um-out", type: "circle", source: "um-out", minzoom: 11.5, paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 12, 4.5, 16, 9],
      "circle-color": ["get", "color"], "circle-stroke-color": dark ? "#0B1120" : "#FFFFFF", "circle-stroke-width": 2,
    } });
    map.addLayer({ id: "um-out-lbl", type: "symbol", source: "um-out", minzoom: 15, layout: {
      "text-field": ["get", "name"], "text-font": ["Noto Sans Bold"], "text-size": 11.5, "text-offset": [0, 1.15], "text-anchor": "top", "text-optional": true,
    }, paint: { "text-color": ["get", "color"], "text-halo-color": dark ? "#0B1120" : "#FFFFFF", "text-halo-width": 1.6 } });
    if (!map._umOutBound) {
      map._umOutBound = true;
      map.on("click", "um-out", (e) => { const v = venues.find((x) => x.id === e.features[0].properties.id); if (v) popup(v); });
      map.on("mouseenter", "um-out", () => (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", "um-out", () => (map.getCanvas().style.cursor = ""));
    }
    sync();
  }

  function sync() {
    const map = ui.map;
    if (!map || !map.getSource("um-out")) return;
    const on = ui.state.layers.out;
    map.getSource("um-out").setData(ui.fc(on ? shown().map((v) => ({ type: "Feature", properties: { id: v.id, name: v.name, color: OUT_COLOR[v.kind] }, geometry: { type: "Point", coordinates: v.pos } })) : []));
  }

  function popup(v) {
    const L = ui.t(), esc = ui.esc, icon = ui.icon;
    ui.openPopup(v.pos, `<div class="pop-title">${icon(OUT_ICON[v.kind], 16)} ${esc(v.name)}</div>
      <div class="pop-sub">${esc([L.outKind[v.kind], v.hours ? L.outHours(v.hours) : "", v.addr || ""].filter(Boolean).join(" • "))}</div>
      <div class="pop-actions"><button type="button" class="btn btn-soft" data-out-act="group">${icon("users", 15)}${esc(L.ogCreateShort)}</button><button type="button" class="btn btn-primary" data-out-act="route">${icon("nav", 15)}${esc(L.go)}</button></div>`);
    const node = document.querySelector(".maplibregl-popup");
    node?.querySelector('[data-out-act="route"]')?.addEventListener("click", () => { ui.closePopup(); ui.goPlace(placeId(v), "to"); });
    node?.querySelector('[data-out-act="group"]')?.addEventListener("click", () => { ui.closePopup(); ui.openOutingForm(placeId(v)); });
  }

  function fly(v) {
    const map = ui.map; if (!map) return;
    if (!ui.state.layers.out) { ui.state.layers.out = true; ui.applyLayers(); }
    ui.moveMap(() => map.flyTo({ center: v.pos, zoom: 16.4, pitch: ui.state.is3d ? 50 : 0, duration: ui.reducedMotion() ? 0 : 900, padding: ui.mapPadding() }));
    popup(v);
  }

  async function render(el) {
    if (!el) return;
    await load();
    const L = ui.t(), esc = ui.esc, icon = ui.icon;
    const list = shown();
    const count = (k) => venues.filter((v) => k === "all" || v.kind === k).length;
    el.innerHTML = `
      <div class="guide out-card">
        <div class="guide-head">${icon("party", 18)}<div><div class="ch-title">${esc(L.outTitle)}</div><div class="ch-sub">${esc(L.outSub)}</div></div></div>
        <div class="guide-campuses" role="group" aria-label="${esc(L.outTitle)}">
          ${["all", ...OUT_KINDS].map((k) => `<button type="button" class="chip-sm out-f" data-out-f="${k}" aria-pressed="${filter === k}">${k === "all" ? "" : `<span class="out-dot" style="background:${OUT_COLOR[k]}"></span>`}${esc(k === "all" ? L.outAll : L.outKinds[k])} <span class="out-n">${count(k)}</span></button>`).join("")}
        </div>
        <div class="g-list out-list">${list.map((v) => `
          <button type="button" class="g-item" data-out="${esc(v.id)}">
            <span class="g-sw" style="background:${OUT_COLOR[v.kind]}">${icon(OUT_ICON[v.kind], 15)}</span>
            <span class="g-main"><span class="g-name">${esc(v.name)}</span><span class="g-sub">${esc([L.outKind[v.kind], v.hours ? L.outHours(v.hours) : v.addr || ""].filter(Boolean).join(" • "))}</span></span>
          </button>`).join("")}</div>
        <p class="note">${icon("moonStar", 14)}<span>${esc(L.outNight)}</span></p>
        <div class="guide-actions"><button type="button" class="btn btn-primary" data-out-act="group-new">${icon("users", 16)}${esc(L.ogCreate)}</button></div>
        <p class="ch-note">${esc(L.outSource)}</p>
      </div>`;
    el.querySelectorAll("[data-out-f]").forEach((b) => b.addEventListener("click", () => {
      filter = b.dataset.outF;
      if (!ui.state.layers.out) { ui.state.layers.out = true; ui.applyLayers(); }
      sync(); render(el);
    }));
    el.querySelectorAll("[data-out]").forEach((b) => b.addEventListener("click", () => fly(venues.find((v) => v.id === b.dataset.out))));
    el.querySelector('[data-out-act="group-new"]')?.addEventListener("click", () => ui.openOutingForm(null));
  }

  return { load, render, addLayers, sync, venues: () => venues, placeId };
}
