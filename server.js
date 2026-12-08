// UniMove local server: serves /public, manages student ridesharing & shuttles, and runs the AI assistant.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createEngine, localAgent, venuePlaces } from "./public/js/engine.js";

const here = path.dirname(fileURLToPath(import.meta.url));
// API keys live in .env (git-ignored), never in the browser code
try { process.loadEnvFile(path.join(here, ".env")); } catch { /* no .env: use the real environment */ }
const PUBLIC = path.join(here, "public");
// campus_rides.json is the demo seed (read-only); live changes go to campus_state.json (git-ignored)
const RIDES_SEED = path.join(PUBLIC, "data", "campus_rides.json");
const RIDES_STATE = path.join(here, "campus_state.json");
const PORT = Number(process.env.ALWAYSDATA_HTTPD_PORT || process.env.PORT) || 5173;
const HOST = process.env.ALWAYSDATA_HTTPD_IP || process.env.IP || undefined;
const ON_HOSTING = Boolean(process.env.ALWAYSDATA_HTTPD_PORT || process.env.IP);
const MODEL = process.env.UNIMOVE_MODEL || "claude-opus-5-5";
const BASE_PATH = (process.env.BASE_PATH ?? "/Unimove").replace(/\/$/, "");
const GEMINI_KEY = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "";
let GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash";
// tried in order when a model is overloaded (503/429) or too slow; only those available to the key are kept
let GEMINI_CHAIN = [GEMINI_MODEL, "gemini-3.6-flash", "gemini-flash-latest", "gemini-3.5-flash-lite", "gemini-flash-lite-latest"];
const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";

const readJSON = (f) => JSON.parse(fs.readFileSync(path.join(PUBLIC, "data", f), "utf8"));
// bars, clubs, malls and culture venues (data/going_out.json) become routable places of type "out"
const placesData = readJSON("places.json");
try {
  const known = new Set(placesData.places.map((p) => p.id));
  placesData.places.push(...venuePlaces(readJSON("going_out.json").venues, known));
} catch { /* no venues file */ }
const engine = createEngine({
  places: placesData,
  transit: readJSON("transit.json"),
  poi: readJSON("poi.json"),
});

// seed outings say "in N days"; turn that into a real date
const isoDay = (offset = 0) => { const d = new Date(Date.now() + offset * 864e5); return d.toLocaleDateString("sv-SE", { timeZone: "Europe/Bucharest" }); };
const datedOutings = (list) => (Array.isArray(list) ? list : []).map(({ inDays, ...o }) => ({ ...o, date: o.date || isoDay(inDays || 0) }));

function readSeed() {
  try {
    const d = JSON.parse(fs.readFileSync(RIDES_SEED, "utf8"));
    return { rides: Array.isArray(d.rides) ? d.rides : [], shuttles: Array.isArray(d.shuttles) ? d.shuttles : [], outings: datedOutings(d.outings) };
  } catch {
    return { rides: [], shuttles: [], outings: [] };
  }
}
let campusData = null;
function readCampusData() {
  if (!campusData) {
    try {
      const d = JSON.parse(fs.readFileSync(RIDES_STATE, "utf8"));
      campusData = { rides: Array.isArray(d.rides) ? d.rides : [], shuttles: Array.isArray(d.shuttles) ? d.shuttles : [], outings: Array.isArray(d.outings) ? d.outings : readSeed().outings };
    } catch {
      campusData = readSeed();
    }
  }
  return campusData;
}

function writeCampusData(data) {
  campusData = data;
  try { fs.writeFileSync(RIDES_STATE, JSON.stringify(data, null, 2), "utf8"); } catch { /* read-only disk: keep in memory */ }
}

// ---------- AI provider (optional): Gemini if GEMINI_API_KEY is set, else Claude, else local engine ----------
let client = null;
let aiStatus = "local";
if (GEMINI_KEY) {
  aiStatus = "gemini";
  // make sure the configured model exists for this key; otherwise pick an available Flash model
  try {
    const r = await fetch(`${GEMINI_BASE}/models?pageSize=200`, { headers: { "x-goog-api-key": GEMINI_KEY } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const names = ((await r.json()).models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
      .map((m) => m.name.replace(/^models\//, ""));
    if (!names.includes(GEMINI_MODEL)) {
      const flash = names.filter((n) => /flash/.test(n) && !/(image|tts|audio|live|lite|exp|embedding)/.test(n));
      GEMINI_MODEL = flash.find((n) => !/preview/.test(n)) || flash[0] || names[0] || GEMINI_MODEL;
    }
    GEMINI_CHAIN = [...new Set([GEMINI_MODEL, ...GEMINI_CHAIN])].filter((n) => names.includes(n));
  } catch (err) {
    console.warn("[gemini] could not list models:", err.message);
  }
} else try {
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const hasCreds =
    process.env.ANTHROPIC_API_KEY ||
    process.env.ANTHROPIC_AUTH_TOKEN ||
    fs.existsSync(path.join(process.env.HOME || "", ".config", "anthropic"));
  if (hasCreds) {
    client = new Anthropic();
    aiStatus = "claude";
  }
} catch {
  // SDK not installed -> local engine only
}

const TOOLS = [
  {
    name: "search_places",
    description: "Find student-relevant places in Târgu Mureș (UMFST dorms, faculties, hospitals, city landmarks, bus stops).",
    input_schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"], additionalProperties: false },
  },
  {
    name: "plan_trip",
    description: "Plan a trip between two places and compare student rideshare, bus, bike/scooter, walking and car+parking.",
    input_schema: {
      type: "object",
      properties: {
        from: { type: "string" },
        to: { type: "string" },
        arrive_by: { type: "string" },
        rain: { type: "boolean" },
        bus_delay: { type: "boolean" },
      },
      required: ["from", "to"],
      additionalProperties: false,
    },
  },
  {
    name: "find_nearby",
    description: "Find parking, bike lanes, or bus stops near a place.",
    input_schema: {
      type: "object",
      properties: {
        type: { type: "string", enum: ["parking", "bike_lane", "bus_stop"] },
        near: { type: "string" },
        radius_m: { type: "integer" },
      },
      required: ["type", "near"],
      additionalProperties: false,
    },
  },
  {
    name: "get_weather",
    description: "Current live weather in Târgu Mureș.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
];

function systemPrompt() {
  const places = engine.placeList.map((p) => `${p.id}: ${p.name.ro} (${p.addr})`).join("\n");
  return `You are UniMove, a smart campus mobility assistant for students in Târgu Mureș, Romania (UMFST).
Answer in the user's language (Romanian, Hungarian or English).
Use the tools for any question about routes, times, parking, bike lanes, stops or weather; never invent bus lines, stops, times or rideshare drivers.
Highlight student carpooling/ridesharing only when plan_trip returns a verified peer ride (seats are booked in the app's "Campus" tab), alongside bus, bike and walking.
Bus timetables are estimated (Transport Local does not publish GTFS) — mention it briefly when you give bus times.
The place id "gps" is the user's current GPS position (available when the context says gps=yes). If the user gives no starting point, or says "from here"/"de aici"/"innen", start from the selected "from" place.
Places of type "out" are bars, clubs, malls, cinemas and theatres; for a night out suggest going as a group (the app's "Campus" tab has group outings) and note that buses stop around 22:30, so plan the way back (walk together, a shared taxi or a student ride).
Keep answers short (2-5 sentences), with the recommended option first and its exact departure time. Use **bold** for key times, lines and places.
Known places:
${places}`;
}

async function runTool(name, input, ctx, state) {
  switch (name) {
    case "search_places":
      return engine.searchPlaces(input.query, 5).map((p) => ({ id: p.id, type: p.type, name: p.name?.[ctx.lang] || p.name?.ro, addr: p.addr }));
    case "plan_trip": {
      const campus = readCampusData();
      const plan = await engine.planTrip({
        from: input.from,
        to: input.to,
        arriveBy: input.arrive_by,
        conditions: { rain: input.rain ?? ctx.conditions?.rain, busDelay: input.bus_delay ?? ctx.conditions?.busDelay },
        lang: ctx.lang,
        rides: campus.rides,
      });
      if (!plan.error) state.plan = plan;
      return engine.summarizePlan(plan, ctx.lang);
    }
    case "find_nearby": {
      const res = engine.findNearby(input.type, input.near, input.radius_m || 800);
      if (!res.error) {
        state.nearby = res;
        state.focus = engine.resolvePlace(input.near)?.id;
        state.layer = input.type;
      }
      return { ...res, items: (res.items || []).slice(0, 8) };
    }
    case "get_weather":
      return await engine.getWeather();
    default:
      return { error: `unknown tool ${name}` };
  }
}

function uiContext(ctx) {
  const now = new Date();
  return `[UI context] language=${ctx.lang}; selected from=${ctx.from}; selected to=${ctx.to}; arrive_by=${ctx.arriveBy || "-"}; rain=${Boolean(ctx.conditions?.rain)}; bus_delay=${Boolean(ctx.conditions?.busDelay)}; gps=${ctx.gps ? "yes" : "no"}; local time=${now.toLocaleTimeString("ro-RO", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Bucharest" })}`;
}

async function claudeAgent(messages, ctx) {
  const state = {};
  const context = uiContext(ctx);
  const convo = messages.slice(-10).map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: String(m.content || "").slice(0, 2000) }));
  while (convo.length && convo[0].role !== "user") convo.shift();
  if (!convo.length) throw new Error("empty conversation");
  convo[convo.length - 1] = { role: "user", content: `${context}\n\n${convo[convo.length - 1].content}` };

  for (let turn = 0; turn < 8; turn++) {
    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 4096,
      system: systemPrompt(),
      tools: TOOLS,
      messages: convo,
    });
    if (response.stop_reason === "refusal") return { reply: null, refused: true, ...state };
    if (response.stop_reason !== "tool_use") {
      const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
      return { reply: text, ...state };
    }
    convo.push({ role: "assistant", content: response.content });
    const toolUses = response.content.filter((b) => b.type === "tool_use");
    const results = await Promise.all(
      toolUses.map(async (tu) => {
        try {
          const out = await runTool(tu.name, tu.input || {}, ctx, state);
          return { type: "tool_result", tool_use_id: tu.id, content: JSON.stringify(out) };
        } catch (err) {
          return { type: "tool_result", tool_use_id: tu.id, content: `Error: ${err.message}`, is_error: true };
        }
      })
    );
    convo.push({ role: "user", content: results });
  }
  return { reply: null, ...state };
}

// Gemini REST (generateContent) with function calling; same tools and system prompt as Claude
const GEMINI_TOOLS = [{
  functionDeclarations: TOOLS.map((t) => {
    const props = t.input_schema.properties || {};
    if (!Object.keys(props).length) return { name: t.name, description: t.description };
    const { additionalProperties, ...schema } = t.input_schema;
    return { name: t.name, description: t.description, parameters: schema };
  }),
}];

async function geminiCall(body, prefer) {
  const chain = prefer ? [prefer, ...GEMINI_CHAIN.filter((m) => m !== prefer)] : GEMINI_CHAIN;
  let lastErr;
  for (const model of chain) {
    try {
      const r = await fetch(`${GEMINI_BASE}/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_KEY },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20000),
      });
      const data = await r.json().catch(() => ({}));
      if (r.ok) return { ...data, _model: model };
      lastErr = Object.assign(new Error(data.error?.message || `HTTP ${r.status}`), { status: r.status });
      if (![404, 429, 500, 503, 504].includes(r.status)) throw lastErr; // bad key / bad request: no point retrying
    } catch (err) {
      if (err.status && ![404, 429, 500, 503, 504].includes(err.status)) throw err;
      lastErr = err;
    }
    console.warn(`[gemini] ${model} unavailable (${lastErr.status || lastErr.name}), trying next model`);
  }
  throw lastErr || new Error("no Gemini model available");
}

async function geminiAgent(messages, ctx) {
  const state = {};
  const contents = messages.slice(-10).map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: String(m.content || "").slice(0, 2000) }] }));
  while (contents.length && contents[0].role !== "user") contents.shift();
  if (!contents.length) throw new Error("empty conversation");
  const lastMsg = contents[contents.length - 1];
  lastMsg.parts = [{ text: `${uiContext(ctx)}\n\n${lastMsg.parts[0].text}` }];

  let picked = null;
  for (let turn = 0; turn < 8; turn++) {
    const data = await geminiCall({
      systemInstruction: { parts: [{ text: systemPrompt() }] },
      contents,
      tools: GEMINI_TOOLS,
      generationConfig: { maxOutputTokens: 2048 },
    }, picked);
    picked = data._model; // stay on the model that answered for the rest of this conversation turn
    const cand = data.candidates?.[0];
    if (!cand?.content?.parts) return { reply: null, refused: cand?.finishReason === "SAFETY" || Boolean(data.promptFeedback?.blockReason), ...state };
    const parts = cand.content.parts;
    const calls = parts.filter((p) => p.functionCall);
    if (!calls.length) {
      const text = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join("").trim();
      return { reply: text || null, ...state };
    }
    contents.push(cand.content); // keep the model turn as returned (incl. thought signatures)
    const responses = await Promise.all(calls.map(async ({ functionCall: fc }) => {
      let response;
      try { response = { result: await runTool(fc.name, fc.args || {}, ctx, state) }; }
      catch (err) { response = { error: err.message }; }
      return { functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response } };
    }));
    contents.push({ role: "user", parts: responses });
  }
  return { reply: null, ...state };
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
};

function send(res, status, body, type = "application/json; charset=utf-8") {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

async function readBody(req) {
  let data = "";
  for await (const chunk of req) {
    data += chunk;
    if (data.length > 200_000) throw new Error("body too large");
  }
  return JSON.parse(data || "{}");
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  // on alwaysdata the app is mounted at /Unimove (the path is passed through): serve it from there too
  if (BASE_PATH && url.pathname === BASE_PATH) { res.writeHead(301, { Location: `${BASE_PATH}/${url.search}` }); return res.end(); }
  if (BASE_PATH && url.pathname.startsWith(`${BASE_PATH}/`)) url.pathname = url.pathname.slice(BASE_PATH.length);
  try {
    if (url.pathname === "/api/health") {
      return send(res, 200, { ok: true, ai: aiStatus, model: aiStatus === "gemini" ? GEMINI_MODEL : aiStatus === "claude" ? MODEL : null });
    }

    // API nou: listare, adăugare și rezervare Rideshare + Shuttle Bus
    if (url.pathname === "/api/campus" && req.method === "GET") {
      return send(res, 200, readCampusData());
    }

    if (url.pathname === "/api/campus/rides" && req.method === "POST") {
      const body = await readBody(req);
      const campus = readCampusData();
      const fromPlace = engine.resolvePlace(body.fromId) || engine.placeList[0];
      const toPlace = engine.resolvePlace(body.toId) || engine.placeById["umfst-main"];
      const hhmm = (v, d) => (/^\d{2}:\d{2}$/.test(String(v)) ? String(v) : d);
      const newRide = {
        id: `ride-${Date.now()}`,
        driver: String(body.driver || "Student UMFST").slice(0, 40),
        badge: "@stud.umfst.ro",
        fromId: fromPlace.id,
        fromLabel: fromPlace.name.ro,
        lat: fromPlace.lat,
        lon: fromPlace.lon,
        toId: toPlace.id,
        arriveBy: hhmm(body.arriveBy, "08:00"),
        departAt: hhmm(body.departAt, "07:40"),
        seats: Math.max(1, Math.min(4, Number(body.seats) || 3)),
        car: String(body.car || "Auto Student • MS").slice(0, 35),
      };
      campus.rides.unshift(newRide);
      campus.rides = campus.rides.slice(0, 50);
      writeCampusData(campus);
      return send(res, 200, { ok: true, ride: newRide, campus });
    }

    if (url.pathname === "/api/campus/book" && req.method === "POST") {
      const body = await readBody(req);
      const campus = readCampusData();
      const ride = campus.rides.find((r) => r.id === body.rideId);
      if (!ride || ride.seats <= 0) return send(res, 400, { error: "Nu mai sunt locuri disponibile." });
      ride.seats -= 1;
      writeCampusData(campus);
      return send(res, 200, { ok: true, ride, campus });
    }

    if (url.pathname === "/api/campus/shuttle-vote" && req.method === "POST") {
      const body = await readBody(req);
      const campus = readCampusData();
      const sh = campus.shuttles.find((s) => s.id === body.shuttleId);
      if (!sh || sh.studentsCount >= sh.capacity) return send(res, 400, { error: "Autobuzul este plin.", campus });
      sh.studentsCount += 1;
      if (sh.studentsCount >= 10) sh.active = true;
      writeCampusData(campus);
      return send(res, 200, { ok: true, campus });
    }

    // group outings: students organise a night out / mall / cinema trip and go (and come back) together
    if (url.pathname === "/api/campus/outings" && req.method === "POST") {
      const body = await readBody(req);
      const campus = readCampusData();
      const venue = engine.placeById[body.venueId];
      const meet = engine.placeById[body.meetId];
      if (!venue || venue.type !== "out" && body.venueId !== "promenada" || !meet) return send(res, 400, { error: "Loc necunoscut.", campus });
      const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body.date)) ? String(body.date) : isoDay(0);
      const outing = {
        id: `out-${Date.now()}`,
        title: String(body.title || "Ieșire în oraș").trim().slice(0, 60) || "Ieșire în oraș",
        venueId: venue.id,
        date,
        time: /^\d{2}:\d{2}$/.test(String(body.time)) ? String(body.time) : "20:00",
        meetId: meet.id,
        organizer: String(body.organizer || "Student UMFST").trim().slice(0, 40) || "Student UMFST",
        going: 1,
        max: Math.max(2, Math.min(30, Number(body.max) || 8)),
      };
      campus.outings = [outing, ...(campus.outings || [])].slice(0, 40);
      writeCampusData(campus);
      return send(res, 200, { ok: true, outing, campus });
    }

    if (url.pathname === "/api/campus/outing-join" && req.method === "POST") {
      const body = await readBody(req);
      const campus = readCampusData();
      const o = (campus.outings || []).find((x) => x.id === body.outingId);
      if (!o || o.going >= o.max) return send(res, 400, { error: "Grupul este complet.", campus });
      o.going += 1;
      writeCampusData(campus);
      return send(res, 200, { ok: true, campus });
    }

    if (url.pathname === "/api/campus/reset" && req.method === "POST") {
      const campus = readSeed();
      writeCampusData(campus);
      return send(res, 200, { ok: true, campus });
    }

    if (url.pathname === "/api/chat" && req.method === "POST") {
      const body = await readBody(req);
      const ctx = {
        lang: ["ro", "hu", "en"].includes(body.lang) ? body.lang : "ro",
        from: body.from,
        to: body.to,
        arriveBy: body.arriveBy,
        conditions: body.conditions || {},
        rides: readCampusData().rides,
      };
      if (body.gps && Number.isFinite(body.gps.lat) && Number.isFinite(body.gps.lon)) {
        engine.setUserLocation(body.gps.lat, body.gps.lon, body.gps.accuracy);
        ctx.gps = true;
      }
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const last = messages[messages.length - 1]?.content || "";
      if (aiStatus === "gemini") {
        try {
          const out = await geminiAgent(messages, ctx);
          if (out.reply) return send(res, 200, { ...out, source: "gemini" });
        } catch (err) {
          console.warn("[gemini] falling back to local engine:", err.status || "", err.message);
        }
      } else if (client) {
        try {
          const out = await claudeAgent(messages, ctx);
          if (out.reply) return send(res, 200, { ...out, source: "claude" });
        } catch (err) {
          console.warn("[claude] falling back to local engine:", err.status || "", err.message);
        }
      }
      const out = await localAgent(engine, last, ctx);
      return send(res, 200, { ...out, source: "local" });
    }

    // static files
    let file = decodeURIComponent(url.pathname);
    if (file === "/") file = "/index.html";
    const full = path.normalize(path.join(PUBLIC, file));
    if (!full.startsWith(PUBLIC)) return send(res, 403, "forbidden", "text/plain");
    fs.readFile(full, (err, buf) => {
      if (err) return send(res, 404, "not found", "text/plain");
      send(res, 200, buf, MIME[path.extname(full)] || "application/octet-stream");
    });
  } catch (err) {
    console.error(err);
    send(res, 500, { error: err.message });
  }
});

let port = PORT;
server.on("error", (err) => {
  if (err.code === "EADDRINUSE" && !ON_HOSTING && port < PORT + 10) {
    port += 1;
    setTimeout(() => server.listen(port, HOST), 100);
  } else {
    throw err;
  }
});
server.on("listening", () => {
  console.log(`\n  UniMove Smart Campus rulează pe  http://${HOST || "localhost"}:${port}`);
  console.log(`  Asistent AI: ${aiStatus === "gemini" ? `Gemini (${GEMINI_MODEL})` : aiStatus === "claude" ? `Claude (${MODEL})` : "motor local (fără cheie API)"}\n`);
});
server.listen(port, HOST);