// Live bus positions, SIMULATED from the same estimated timetable the planner uses
// (Transport Local publishes no GTFS/GPS feed). A real AVL/GPS feed would plug in at `positions()`.
import { headwayAt, lineOffset, SPEED } from "./engine.js";

const DELAY_MIN = 8;

function hav(a, b) { // [lon, lat] metres
  const R = 6371000, toR = Math.PI / 180;
  const dLat = (b[1] - a[1]) * toR, dLon = (b[0] - a[0]) * toR;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * toR) * Math.cos(b[1] * toR) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

// The OSM route geometries are unordered way fragments (multi-km jumps), so the bus path is built
// from the ordered stop list; between two stops we follow the mapped road geometry when that piece
// is clean, otherwise a straight hop.
function buildPath(route, stopList) {
  const L = route.line;
  const nearestIdx = (pt) => { let best = 0, bd = Infinity; for (let i = 0; i < L.length; i++) { const d = hav(L[i], pt); if (d < bd) { bd = d; best = i; } } return [best, bd]; };
  const path = [];
  for (let k = 0; k < stopList.length; k++) {
    const a = [stopList[k].lon, stopList[k].lat];
    if (k === 0) { path.push(a); continue; }
    const prev = [stopList[k - 1].lon, stopList[k - 1].lat];
    const [i, di] = nearestIdx(prev), [j, dj] = nearestIdx(a);
    const straight = hav(prev, a);
    let piece = null;
    if (di < 120 && dj < 120 && i !== j) {
      const seq = i < j ? L.slice(i, j + 1) : L.slice(j, i + 1).reverse();
      let len = 0, clean = true;
      for (let q = 1; q < seq.length; q++) { const d = hav(seq[q - 1], seq[q]); len += d; if (d > 450) { clean = false; break; } }
      if (clean && len < straight * 2.2 + 200) piece = seq;
    }
    if (piece) path.push(...piece.slice(1, -1));
    path.push(a);
  }
  return path;
}

function pattern(route, stopById, reverse) {
  let stopList = route.stops.map((id) => stopById[id]).filter(Boolean);
  if (reverse) stopList = [...stopList].reverse();
  const line = buildPath(route, stopList);
  const cum = [0];
  for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + hav(line[i - 1], line[i]));
  const length = cum[cum.length - 1];
  // stop positions along the path (each stop is a path vertex, in order)
  const stops = [];
  let from = 0;
  for (const s of stopList) {
    for (let i = from; i < line.length; i++) if (line[i][0] === s.lon && line[i][1] === s.lat) { stops.push({ name: s.name, at: cum[i] }); from = i + 1; break; }
  }
  // same run-time model as the planner: cruise speed + ~20 s per stop
  const minutes = length / ((SPEED.busKmh * 1000) / 60) + 0.35 * stops.length;
  return { ref: route.ref, color: route.color, to: stopList[stopList.length - 1]?.name || route.to, line, cum, length, minutes, stops, shift: reverse ? 0.5 : 0 };
}

function pointAt(p, dist) {
  const { cum, line } = p;
  let lo = 0, hi = cum.length - 1;
  while (lo < hi - 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= dist) lo = mid; else hi = mid; }
  const seg = cum[hi] - cum[lo] || 1, f = (dist - cum[lo]) / seg;
  const a = line[lo], b = line[hi];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}

export function createLiveBuses(engine) {
  const stopById = Object.fromEntries(engine.stops.map((s) => [s.id, s]));
  const refCount = {};
  engine.routes.forEach((r) => (refCount[r.ref] = (refCount[r.ref] || 0) + 1));
  const patterns = [];
  for (const r of engine.routes) {
    const st = r.stops.map((id) => stopById[id]).filter(Boolean);
    if (!r.line || st.length < 2) continue;
    patterns.push(pattern(r, stopById, false));
    const loop = hav([st[0].lon, st[0].lat], [st[st.length - 1].lon, st[st.length - 1].lat]) < 1500;
    // mapped one way only (and not a loop): buses also run back
    if (refCount[r.ref] === 1 && !loop) patterns.push(pattern(r, stopById, true));
  }

  // buses on the road at `nowMin` (minutes since midnight, fractional)
  function positions(nowMin, { delayed = false } = {}) {
    const now = nowMin - (delayed ? DELAY_MIN : 0);
    const out = [];
    for (const p of patterns) {
      const v = p.length / p.minutes; // m/min
      for (let dep = Math.floor(now); dep >= now - p.minutes; dep--) {
        const day = ((dep % 1440) + 1440) % 1440;
        const h = headwayAt(day);
        if (!h) continue;
        if (((dep - lineOffset(p.ref) - Math.round(p.shift * h)) % h + h) % h !== 0) continue;
        const dist = (now - dep) * v;
        if (dist < 0 || dist > p.length) continue;
        const next = p.stops.find((s) => s.at > dist + 15);
        out.push({
          ref: p.ref, color: p.color, to: p.to, pos: pointAt(p, dist),
          next: next ? next.name : p.to, nextMin: next ? Math.max(0, Math.round((next.at - dist) / v)) : 0,
          progress: dist / p.length,
        });
      }
    }
    return out;
  }
  return { positions, patternCount: patterns.length };
}

export const nowMinutes = (d = new Date()) => d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
