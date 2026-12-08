// UniMove local server: serves /public, manages student ridesharing & shuttles, and runs the AI assistant.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createEngine, localAgent } from "./public/js/engine.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(here, "public");
// campus_rides.json is the demo seed (read-only); live changes go to campus_state.json (git-ignored)
const RIDES_SEED = path.join(PUBLIC, "data", "campus_rides.json");
const RIDES_STATE = path.join(here, "campus_state.json");
const PORT = Number(process.env.ALWAYSDATA_HTTPD_PORT || process.env.PORT) || 5173;
const HOST = process.env.ALWAYSDATA_HTTPD_IP || process.env.IP || undefined;
const ON_HOSTING = Boolean(process.env.ALWAYSDATA_HTTPD_PORT || process.env.IP);
const MODEL = process.env.UNIMOVE_MODEL || "claude-opus-5-5";

const readJSON = (f) => JSON.parse(fs.readFileSync(path.join(PUBLIC, "data", f), "utf8"));
const engine = createEngine({
  places: readJSON("places.json"),
  transit: readJSON("transit.json"),
  poi: readJSON("poi.json"),
});

function readSeed() {
  try {
    const d = JSON.parse(fs.readFileSync(RIDES_SEED, "utf8"));
    return { rides: Array.isArray(d.rides) ? d.rides : [], shuttles: Array.isArray(d.shuttles) ? d.shuttles : [] };
  } catch {
    return { rides: [], shuttles: [] };
  }
}
let campusData = null;
function readCampusData() {
  if (!campusData) {
    try {
      const d = JSON.parse(fs.readFileSync(RIDES_STATE, "utf8"));
      campusData = { rides: Array.isArray(d.rides) ? d.rides : [], shuttles: Array.isArray(d.shuttles) ? d.shuttles : [] };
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

// ---------- Claude (optional) ----------
let client = null;
let aiStatus = "local";
try {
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

async function claudeAgent(messages, ctx) {
  const state = {};
  const now = new Date();
  const context = `[UI context] language=${ctx.lang}; selected from=${ctx.from}; selected to=${ctx.to}; arrive_by=${ctx.arriveBy || "-"}; rain=${Boolean(ctx.conditions?.rain)}; bus_delay=${Boolean(ctx.conditions?.busDelay)}; gps=${ctx.gps ? "yes" : "no"}; local time=${now.toLocaleTimeString("ro-RO", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Bucharest" })}`;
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
  try {
    if (url.pathname === "/api/health") {
      return send(res, 200, { ok: true, ai: aiStatus, model: aiStatus === "claude" ? MODEL : null });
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
      if (client) {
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
  console.log(`  Asistent AI: ${aiStatus === "claude" ? `Claude (${MODEL})` : "motor local (fără cheie API)"}\n`);
});
server.listen(port, HOST);