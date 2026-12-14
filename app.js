(() => {
"use strict";
const C = window.CONFIG || {};
const MIN = C.MIN_REPORTES || 3;
const OPS = C.OPERADORAS || ["Tigo", "Personal", "Claro"];
const OPC = C.OPERADORA_COLOR || {};
const ARBOL_ON = C.PREGUNTA_ARBOL !== false;
const FOTO_ON = ARBOL_ON && C.FOTOS_ARBOL === true;
const UBIC_ON = ARBOL_ON && C.UBICACION_ARBOL === true;
const RCOLS = "device_id,lat,lng,barrio_id,luz,agua,senal,senal_nivel,operadora,sin_luz_desde,recorte," + (ARBOL_ON ? "arbol," : "") + (FOTO_ON ? "foto," : "") + (UBIC_ON ? "arbol_lat,arbol_lng," : "") + "created_at";
// árbol caído: 0 no hay · 1 en la vereda · 2 ocupa un carril · 3 corta todo el paso · 4 sobre cables
const ARB = ["No hay", "En la vereda", "Ocupa un carril", "Corta todo el paso", "Sobre cables"];
const ARB_COL = ["#9aa3ad", "#1f9d55", "#f0b400", "#d7263d", "#d7263d"];
const opDot = (o) => `<i class="od" style="background:${OPC[o] || "#888"}"></i>`;
const DEMO = !(C.SUPABASE_URL && C.SUPABASE_ANON_KEY);
const BBOX = { s: -25.60, n: -25.05, w: -57.85, e: -57.35 }; // Gran Asunción
const COL = { ok: "#1f9d55", mid: "#f0b400", bad: "#d7263d", nd: "#9aa3ad" };
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pct = (x) => Math.round(x * 100) + "%";
const lvl = (r) => (r.senal_nivel != null ? r.senal_nivel : r.senal ? 2 : 0); // 0 sin · 1 va y viene · 2 buena
const LVL = ["sin señal", "va y viene", "buena"];
const CORTE = C.CORTE_INICIO ? new Date(C.CORTE_INICIO) : null;
const DESDE = [
  { k: "corte", t: "Desde el corte general" + (C.CORTE_ETIQUETA ? " (" + C.CORTE_ETIQUETA + ")" : ""), h: () => (CORTE ? (Date.now() - CORTE) / 3.6e6 : null) },
  { k: "recorte", t: "Volvió y se cortó otra vez" }
];
const hoursSince = (iso) => (Date.now() - new Date(iso).getTime()) / 3.6e6;
const median = (a) => { if (!a.length) return null; const b = [...a].sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
const ls = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
};
function ago(iso) {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (m < 1) return "recién";
  if (m < 60) return "hace " + m + " min";
  const h = Math.floor(m / 60);
  return "hace " + h + " h" + (m % 60 && h < 6 ? " " + (m % 60) + " min" : "");
}

/* ---------- identidad del dispositivo (anónima) ---------- */
let deviceId = ls.get("sb_device", null);
const PRIMERA_VISITA = !deviceId;
if (!deviceId) {
  deviceId = (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
  ls.set("sb_device", deviceId);
}

/* ---------- barrios + punto en polígono ---------- */
const FEATS = (window.BARRIOS && window.BARRIOS.features) || [];
const BY_ID = {};
for (const f of FEATS) {
  const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
  let w = 180, e = -180, s = 90, n = -90;
  for (const p of polys) for (const ring of p) for (const [x, y] of ring) { if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y; }
  f._polys = polys; f._bb = [w, s, e, n];
  BY_ID[f.properties.id] = f;
}
// "San Vicente · Lambaré" (Asunción sin sufijo)
const nomB = (f) => f ? f.properties.nombre + (f.properties.ciudad && f.properties.ciudad !== "Asunción" ? " · " + f.properties.ciudad : "") : "";
function inRing(x, y, r) {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
// índice por zonas de ~1 km: cada punto solo se prueba contra los barrios cercanos
const GRID = {}, GK = (x, y) => Math.floor(x * 100) + "," + Math.floor(y * 100);
for (const f of FEATS) {
  const [w, s, e, n] = f._bb;
  for (let x = Math.floor(w * 100); x <= Math.floor(e * 100); x++)
    for (let y = Math.floor(s * 100); y <= Math.floor(n * 100); y++) (GRID[x + "," + y] || (GRID[x + "," + y] = [])).push(f);
}
function barrioAt(lat, lng) {
  for (const f of GRID[GK(lng, lat)] || []) {
    const [w, s, e, n] = f._bb;
    if (lng < w || lng > e || lat < s || lat > n) continue;
    for (const p of f._polys) {
      if (inRing(lng, lat, p[0]) && !p.slice(1).some((h) => inRing(lng, lat, h))) return f;
    }
  }
  return null;
}

/* ---------- almacenamiento: Supabase o modo prueba ---------- */
const reports = new Map(); // device_id -> último reporte
function upsert(r) {
  // reportes guardados sin barrio (de fuera de Asunción, antes de sumar el Gran Asunción): se ubican acá
  if (!r.barrio_id && r.lat != null) { const f = barrioAt(r.lat, r.lng); if (f) r.barrio_id = f.properties.id; }
  const cur = reports.get(r.device_id);
  if (!cur || new Date(r.created_at) >= new Date(cur.created_at)) reports.set(r.device_id, r);
}

/* ---------- cambios de estado (progreso) ---------- */
let CAMBIOS = []; // {created_at, barrio_id, servicio, cambio}
function diffCambios(a, b) {
  if (!a || !b || new Date(b.created_at) <= new Date(a.created_at)) return [];
  const out = [], base = { created_at: b.created_at, barrio_id: b.barrio_id };
  if (a.luz !== b.luz) out.push({ ...base, servicio: "luz", cambio: b.luz ? "volvio" : "se_corto" });
  if (a.agua !== b.agua) out.push({ ...base, servicio: "agua", cambio: b.agua ? "volvio" : "se_corto" });
  const la = lvl(a), lb = lvl(b);
  if (la !== lb) out.push({ ...base, servicio: "senal", cambio: lb > la ? "mejoro" : "empeoro" });
  if (a.arbol > 0 && b.arbol === 0) out.push({ ...base, servicio: "arbol", cambio: "levantado" });
  return out;
}
function computeCambios(rows) {
  const by = {};
  for (const r of rows) (by[r.device_id] = by[r.device_id] || []).push(r);
  const out = [];
  for (const k in by) { const l = by[k].sort((x, y) => (x.created_at < y.created_at ? -1 : 1)); for (let i = 1; i < l.length; i++) out.push(...diffCambios(l[i - 1], l[i])); }
  return out;
}
function trackChange(prev, next) { const d = diffCambios(prev, next); if (d.length) CAMBIOS.push(...d); }
let cambiosAt = 0, cambiosBusy = false;
async function loadCambios(force) {
  if (cambiosBusy || (!force && Date.now() - cambiosAt < 5 * 60000)) return;
  cambiosBusy = true;
  try { CAMBIOS = (await store.loadCambios()) || []; cambiosAt = Date.now(); renderList(); } catch (e) { console.error(e); }
  finally { cambiosBusy = false; }
}

const Demo = {
  key: "sb_demo_reports",
  all() { return ls.get(this.key, []); },
  async load() { return this.all(); },
  async insert(r) {
    const list = this.all();
    const last = list.filter((x) => x.device_id === r.device_id).pop();
    if (last && Date.now() - new Date(last.created_at) < 60000) throw new Error("Esperá un minuto antes de volver a reportar.");
    const row = { ...r, created_at: new Date().toISOString() };
    list.push(row); ls.set(this.key, list); return row;
  },
  subscribe() { setStatus(true); },
  pk: "sb_demo_puntos", vk: "sb_demo_votos",
  async loadPuntos() { return { puntos: ls.get(this.pk, []), votos: ls.get(this.vk, []) }; },
  async insertPunto(p) { const row = { ...p, id: Date.now(), created_at: new Date().toISOString() }; ls.set(this.pk, [...ls.get(this.pk, []), row]); return row; },
  async insertVoto(v) { const row = { ...v, id: Date.now(), created_at: new Date().toISOString() }; ls.set(this.vk, [...ls.get(this.vk, []), row]); return row; },
  async loadCambios() { return computeCambios(this.all()); },
  async stats() {
    const all = this.all(), h = Date.now() - 3600e3;
    return { reportes: all.length, vecinos: new Set(all.map((r) => r.device_id)).size, ultima_hora: all.filter((r) => new Date(r.created_at) > h).length, puntos: ls.get(this.pk, []).length };
  }
};

let sb = null, statsRapidas = true, cambiosRapidos = true;
const Supa = {
  async load() {
    const h = Math.max(3, view.hours); loadedH = h;
    const since = new Date(Date.now() - h * 3600e3).toISOString();
    // directo a la tabla (índice por fecha): mucho más liviano para la base que la vista "ultimos",
    // que se recalculaba entera en cada tanda. Acá se queda el último reporte de cada vecino.
    const out = [], visto = new Set();
    for (let from = 0; from < 80000; from += 1000) {
      const { data, error } = await sb.from("reportes").select(RCOLS)
        .gte("created_at", since).order("created_at", { ascending: false }).range(from, from + 999);
      if (error) throw error;
      for (const r of data) if (!visto.has(r.device_id)) { visto.add(r.device_id); out.push(r); }
      if (data.length < 1000) break;
    }
    return out;
  },
  async insert(r) {
    let error, status;
    try { ({ error, status } = await sb.from("reportes").insert(r)); }
    catch (x) { throw Object.assign(new Error("Sin conexión"), { offline: true }); }
    if (error && error.code === "23514" && r.barrio_id && !/^00/.test(r.barrio_id)) {   // base sin el parche 11: se guarda sin barrio
      try { ({ error, status } = await sb.from("reportes").insert({ ...r, barrio_id: null })); } catch (x) { throw Object.assign(new Error("Sin conexión"), { offline: true }); }
    }
    if (!error) return { ...r, created_at: new Date().toISOString() };
    const msg = error.message || "";
    if (/minut/i.test(msg)) throw Object.assign(new Error("Ya reportaste hace poco."), { cooldown: true });
    // sin conexión, base caída o saturada (5xx, timeout): se guarda y se reintenta solo
    if (!navigator.onLine || !status || status >= 500 || status === 408 || status === 429 || /fetch|network|Failed|timeout|upstream/i.test(msg))
      throw Object.assign(new Error("Sin conexión"), { offline: true });
    console.error("insert", status, error);
    throw new Error("No se pudo enviar (código " + (error.code || status) + "). Probá de nuevo en un rato.");
  },
  subscribe() {
    sb.channel("reportes-live")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "reportes" }, (p) => {
        if (STATS) { STATS.reportes++; STATS.ultima_hora++; }
        trackChange(reports.get(p.new.device_id), p.new);
        upsert(p.new); scheduleRender();
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "puntos" }, (p) => { if (!AYUDA_ON) return; addPunto(p.new); if (STATS) STATS.puntos++; renderAyuda(); })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "puntos_votos" }, (p) => { if (!AYUDA_ON) return; addVoto(p.new); renderAyuda(); })
      .subscribe((st) => setStatus(st === "SUBSCRIBED"));
  },
  async loadPuntos() {
    const since = new Date(Date.now() - 30 * 86400e3).toISOString(), vs = new Date(Date.now() - 72 * 3600e3).toISOString();
    const [a, b] = await Promise.all([
      sb.from("puntos").select("*").gte("created_at", since).order("created_at", { ascending: false }).limit(3000),
      sb.from("puntos_votos").select("punto_id,device_id,activo,created_at").gte("created_at", vs).order("created_at", { ascending: false }).limit(10000)
    ]);
    if (a.error) throw a.error; if (b.error) throw b.error;
    return { puntos: a.data, votos: b.data };
  },
  async insertPunto(p) {
    let { data, error } = await sb.from("puntos").insert(p).select().single();
    if (error && error.code === "23514" && p.barrio_id && !/^00/.test(p.barrio_id)) ({ data, error } = await sb.from("puntos").insert({ ...p, barrio_id: null }).select().single());
    if (error) throw new Error(/minut/i.test(error.message) ? "Ya cargaste un punto hace poco. Esperá unos minutos." : "No se pudo publicar. Revisá tu conexión e intentá de nuevo.");
    return data;
  },
  async insertVoto(v) {
    const { error } = await sb.from("puntos_votos").insert(v);
    if (error) throw new Error(/poco/i.test(error.message) ? "Ya confirmaste este punto hace poco." : "No se pudo enviar. Revisá tu conexión.");
    return { ...v, created_at: new Date().toISOString() };
  },
  // contadores: primero la copia guardada (parche 8, liviana); si no existe, la vista completa
  async stats() {
    if (statsRapidas) {
      const { data, error } = await sb.rpc("estadisticas_rapidas");
      if (!error && data && data.vecinos != null) return data;
      statsRapidas = false;
    }
    const { data, error } = await sb.from("estadisticas").select("*").single(); if (error) throw error; return data;
  },
  async loadNuevos(sinceIso) {
    const { data, error } = await sb.from("reportes").select(RCOLS)
      .gt("created_at", sinceIso).order("created_at", { ascending: true }).limit(1000);
    if (error) throw error; return data;
  },
  async loadCambios() {
    // primero la copia guardada (parche 9); si no existe, la vista
    if (cambiosRapidos) {
      const { data, error } = await sb.rpc("cambios_rapidos");
      if (!error && Array.isArray(data)) return data;
      cambiosRapidos = false;
    }
    const since = new Date(Date.now() - 24 * 3600e3).toISOString();
    const { data, error } = await sb.from("cambios").select("created_at,barrio_id,servicio,cambio").gte("created_at", since).order("created_at", { ascending: false }).limit(20000);
    if (error) throw error; return data;
  }
};
const store = DEMO ? Demo : Supa;
if (!DEMO) sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY);

/* ---------- estado de la vista ---------- */
const view = { mode: "general", op: "", hours: 2, pts: false, bar: true, ay: true, sort: "crit", col: "" };
// capas que el vecino prendió o apagó (se recuerdan en este equipo)
var CAPAS = (() => { try { return JSON.parse(localStorage.getItem("sb_capas")) || {}; } catch (e) { return {}; } })();
if (typeof CAPAS.bar === "boolean") view.bar = CAPAS.bar;
if (typeof CAPAS.pts === "boolean") view.pts = CAPAS.pts;
if (typeof CAPAS.ay === "boolean") view.ay = CAPAS.ay;
function saveCapas() { try { localStorage.setItem("sb_capas", JSON.stringify({ bar: view.bar, pts: view.pts, ay: view.ay, arb: typeof arbOn !== "undefined" ? arbOn : false })); } catch (e) {} }
let live = false, lastLoad = null, loadedH = 0;
function setStatus(on) { live = on; renderLive(); }
// aviso automático: aparece si la base no responde y se va solo cuando vuelve
function renderAvisos() {
  const down = !DEMO && loadErr;
  if ($("#avisoDb").hidden === !down) return;
  $("#avisoDb").hidden = !down;
}
if (C.AVISO) { $("#avisoMan").textContent = C.AVISO; $("#avisoMan").hidden = false; }
const POLL = !DEMO && C.TIEMPO_REAL === false;
let lastPoll = 0, loadErr = false, pollFails = 0, slowLoad = false;
const agoShort = (t) => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? "recién" : "hace " + Math.round(s / 60) + " min"; };
// modo liviano: trae solo lo nuevo desde el último reporte visto
let polling = false;
async function pollNuevos() {
  if (!POLL || polling || document.visibilityState !== "visible" || !lastLoad) return;
  polling = true;
  try {
    let max = 0; for (const r of reports.values()) { const t = new Date(r.created_at).getTime(); if (t > max) max = t; }
    const since = new Date((max || Date.now() - 3600e3) - 1000).toISOString();
    const rows = await store.loadNuevos(since);
    for (const r of rows) {
      const prev = reports.get(r.device_id);
      if (prev && prev.created_at >= r.created_at) continue;
      if (STATS) { STATS.reportes++; STATS.ultima_hora++; }
      trackChange(prev, r); upsert(r);
    }
    lastPoll = Date.now(); loadErr = false; pollFails = 0;
    if (rows.length) scheduleRender(); else renderLive();
  } catch (e) { console.error(e); pollFails++; if (pollFails >= 2) loadErr = true; renderLive(); }
  finally { polling = false; }
}
let STATS = null;
const perTxt = () => (view.hours < 1 ? "los últimos " + Math.round(view.hours * 60) + " min" : view.hours === 1 ? "la última hora" : "las últimas " + view.hours + " h");
const perShort = () => (view.hours < 1 ? Math.round(view.hours * 60) + " min" : view.hours + " h");
const fmt = (n) => Number(n || 0).toLocaleString("es-PY");
function renderLive() {
  try { renderAvisos(); } catch (e) {}
  $("#liveDot").classList.toggle("on", live);
  // si el canal en vivo está lleno o caído pero los datos cargan, se actualiza cada pocos minutos
  const pre = live ? (DEMO ? "Prueba" : "En vivo") : lastLoad ? (POLL ? "Actualizado " + agoShort(lastPoll || lastLoad) : "Se actualiza cada 3 min") : loadErr ? "Reconectando…" : slowLoad ? "Cargando, hay mucha gente conectada…" : "Conectando…";
  if (!STATS) { $("#liveTxt").textContent = pre; return; }
  $("#liveTxt").textContent = STATS.vecinos < 25
    ? pre + " · " + fmt(STATS.vecinos) + " vecinos reportaron. ¡Sumate!"
    : pre + " · " + fmt(STATS.vecinos) + " vecinos · " + fmt(STATS.ultima_hora) + " en la última hora";
}
async function loadStats() { try { STATS = await store.stats(); renderLive(); renderStatsBox(); if (typeof renderArbRes === "function") renderArbRes(); } catch (e) { console.error(e); } }
function current() {
  const cut = Date.now() - view.hours * 3600e3;
  return [...reports.values()].filter((r) => new Date(r.created_at).getTime() >= cut);
}

/* ---------- agregación por barrio ---------- */
function aggregate() {
  const A = {};
  for (const f of FEATS) A[f.properties.id] = { n: 0, luz0: 0, agua0: 0, sen0: 0, sen1: 0, rec: 0, ops: {}, last: null, notes: [], hrs: [] };
  for (const r of current()) {
    const a = A[r.barrio_id]; if (!a) continue;
    a.n++;
    if (!r.luz) { a.luz0++; if (r.recorte) a.rec++; else if (r.sin_luz_desde) a.hrs.push(Math.max(0, hoursSince(r.sin_luz_desde))); }
    if (!r.agua) a.agua0++;
    const L = lvl(r);
    if (L === 0) a.sen0++; else if (L === 1) a.sen1++;
    if (r.operadora) { const o = a.ops[r.operadora] || (a.ops[r.operadora] = { n: 0, l: [0, 0, 0] }); o.n++; o.l[L]++; }
    if (!a.last || r.created_at > a.last) a.last = r.created_at;
    if (r.nota) a.notes.push(r);
  }
  for (const id in A) {
    const a = A[id];
    a.hmed = median(a.hrs);
    a.notes.sort((x, y) => (x.created_at < y.created_at ? 1 : -1));
    a.sen = a.n ? (a.sen0 + 0.5 * a.sen1) / a.n : 0; // problemas de señal: sin señal cuenta 1, intermitente 0,5
    a.crit = a.n ? (0.5 * a.luz0 + 0.35 * a.agua0) / a.n + 0.15 * a.sen : 0;
  }
  return A;
}
function value(a) {
  if (view.mode === "luz") return a.n >= MIN ? a.luz0 / a.n : null;
  if (view.mode === "agua") return a.n >= MIN ? a.agua0 / a.n : null;
  if (view.mode === "senal") {
    if (view.op) { const o = a.ops[view.op]; return o && o.n >= MIN ? (o.l[0] + 0.5 * o.l[1]) / o.n : null; }
    return a.n >= MIN ? a.sen : null;
  }
  return a.n >= MIN ? a.crit : null;
}
const colorFor = (v) => (v == null ? COL.nd : v >= 0.6 ? COL.bad : v >= 0.3 ? COL.mid : COL.ok);

/* ---------- mapa ---------- */
const map = L.map("map", { zoomControl: false, preferCanvas: true, attributionControl: true }).setView([-25.31, -57.56], 12);
const dark = matchMedia("(prefers-color-scheme: dark)").matches;
// Fondo de calles: OpenStreetMap (libre, sin clave). Si falla, pasa solo a OSM Humanitario.
const ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · Barrios: INE 2022';
const TILES = [
  { url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png", o: { maxZoom: 19, attribution: ATTR } },
  { url: "https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png", o: { maxZoom: 19, subdomains: "abc", attribution: ATTR + ' · <a href="https://www.hotosm.org/">HOT</a>' } }
];
let tileIdx = 0, tileErr = 0, tileOk = 0;
let base = L.tileLayer(TILES[0].url, TILES[0].o);
function wireTiles(l) {
  l.on("tileload", () => tileOk++);
  l.on("tileerror", () => {
    if (++tileErr >= 4 && tileOk < 2 && tileIdx < TILES.length - 1) {
      map.removeLayer(l); tileIdx++; tileErr = tileOk = 0;
      base = L.tileLayer(TILES[tileIdx].url, TILES[tileIdx].o); wireTiles(base); base.addTo(map).bringToBack();
    }
  });
}
wireTiles(base); base.addTo(map);
const REPO = /^https:\/\//.test(C.REPO_URL || "") ? C.REPO_URL : "";
map.attributionControl.setPrefix("Iniciativa ciudadana · <a href=\"terminos.html\" target=\"_blank\" rel=\"noopener\">Términos</a>" + (REPO ? ` · <a href="${esc(REPO)}" target="_blank" rel="noopener">Código abierto</a>` : ""));
L.control.zoom({ position: "topright" }).addTo(map);
let AGG = aggregate();
const layer = L.geoJSON(window.BARRIOS, {
  style: () => ({ color: dark ? "#0d1014" : "#ffffff", weight: 1.2, fillColor: COL.nd, fillOpacity: 0.55 }),
  onEachFeature: (f, l) => l.on("click", (e) => openPopup(f, e.latlng))
}).addTo(map);

const ptsLayer = L.layerGroup();
if (view.pts) ptsLayer.addTo(map);

function popupHtml(f) {
  const a = AGG[f.properties.id];
  const rows = [];
  if (a.n) {
    rows.push(["Sin luz", a.luz0, a.n], ["Sin agua", a.agua0, a.n], ["Sin señal", a.sen0, a.n], ["Señal va y viene", a.sen1, a.n]);
  }
  const opRows = OPS.filter((o) => a.ops[o]).map((o) => { const l = a.ops[o].l; return `<tr><td>${opDot(o)}${esc(o)}</td><td>${l[2]} buena · ${l[1]} va y viene · ${l[0]} sin</td></tr>`; }).join("");
  const cut = Date.now() - view.hours * 3600e3;
  const cb = CAMBIOS.filter((c) => c.barrio_id === f.properties.id && c.servicio === "luz" && new Date(c.created_at).getTime() >= cut);
  const v1 = cb.filter((c) => c.cambio === "volvio").length, v0 = cb.length - v1;
  const ab = ARBOL_ON ? arbolPorBarrio()[f.properties.id] : null;
  const arow = ab ? `<tr><td>Árboles confirmados</td><td>${ab.cuadras} punto${ab.cuadras > 1 ? "s" : ""}${ab.graves ? ` · <span style="color:#d7263d">${ab.graves} urgente${ab.graves > 1 ? "s" : ""}</span>` : ""}</td></tr>` : "";
  const crow = arow + (v1 || v0 ? `<tr><td>Cambios de luz (${perShort()})</td><td><span style="color:#1f9d55">▲ ${v1} volvió</span> · <span style="color:#d7263d">▼ ${v0} se cortó</span></td></tr>` : "");
  const hrow = crow + (a.hmed != null ? `<tr><td>Sin luz desde el corte</td><td>${a.hrs.length} vecinos</td></tr>` : "") +
    (a.rec ? `<tr><td>Volvió y se cortó otra vez</td><td>${a.rec} vecino${a.rec > 1 ? "s" : ""}</td></tr>` : "");
  return `<div class="pp"><h3>${esc(nomB(f))}</h3>
    <div class="m">${a.n ? a.n + " reporte" + (a.n > 1 ? "s" : "") + " · último " + ago(a.last) : "Sin reportes en " + perTxt()}${a.n && a.n < MIN ? " · pocos datos todavía" : ""}</div>
    ${a.n ? `<table>${rows.map(([t, x, n]) => `<tr><td>${t}</td><td>${pct(x / n)} (${x}/${n})</td></tr>`).join("")}${hrow}${opRows}</table>` : ""}
  </div>`;
}
let popupFeat = null;
function openPopup(f, latlng) {
  loadCambios();
  popupFeat = f;
  L.popup({ maxWidth: 280, maxHeight: Math.max(220, Math.round(innerHeight * 0.55)), autoPanPaddingTopLeft: [10, TOPPAD], autoPanPaddingBottomRight: [10, 90] })
    .setLatLng(latlng || layer.getLayers().find((l) => l.feature === f).getBounds().getCenter())
    .setContent(popupHtml(f)).openOn(map);
}
map.on("popupopen", () => $("#legend").classList.add("hide"));
map.on("popupclose", () => { popupFeat = null; $("#legend").classList.remove("hide"); });

function renderMap() {
  const fade = typeof arbOn !== "undefined" && arbOn ? 0.35 : 1;
  layer.setStyle((f) => view.bar
    ? { fillColor: colorFor(value(AGG[f.properties.id])), fillOpacity: (value(AGG[f.properties.id]) == null ? 0.25 : 0.62) * fade, opacity: 1 }
    : { fillOpacity: 0, opacity: 0.35 });
  renderLegend();
  ptsLayer.clearLayers();
  if (view.pts) {
    for (const r of current()) {
      const bad = view.mode === "luz" ? !r.luz : view.mode === "agua" ? !r.agua : view.mode === "senal" ? lvl(r) === 0 : !r.luz;
      const mid = view.mode === "senal" && lvl(r) === 1;
      if (view.mode === "senal" && view.op && r.operadora !== view.op) continue;
      // pequeño desplazamiento para que no se tapen los puntos redondeados
      const j = (parseInt(String(r.device_id).slice(-4), 36) || 0) % 97 / 97 - 0.5;
      L.circleMarker([r.lat + j * 0.0008, r.lng - j * 0.0008], { radius: 4, weight: 1, color: "#fff", fillColor: bad ? COL.bad : mid ? COL.mid : COL.ok, fillOpacity: 0.95, interactive: false }).addTo(ptsLayer);
    }
  }
  if (popupFeat) map.closePopup();
}
function renderLegend() {
  const t = { general: "Estado general", luz: "Sin luz", agua: "Sin agua", senal: view.op ? "Problemas de señal " + view.op : "Problemas de señal" }[view.mode];
  const r = view.mode === "general"
    ? [["bad", "Crítico"], ["mid", "Complicado"], ["ok", "Mayormente bien"]]
    : [["bad", "60% o más"], ["mid", "30 a 59%"], ["ok", "Menos de 30%"]];
  const est = view.bar || view.pts ? `<b>${esc(t)}</b>${r.map(([c, l]) => `<div><i style="background:${COL[c]}"></i>${l}</div>`).join("")}<div><i style="background:${COL.nd}"></i>Menos de ${MIN} reportes</div>` : "";
  const arb = typeof arbOn !== "undefined" && arbOn
    ? `<b${est ? ' style="margin-top:6px"' : ""}>Árboles caídos</b>${[[1, "En la vereda"], [2, "Ocupa un carril"], [3, "Corta el paso"], [4, "Sobre cables ⚡"]].map(([v, l]) => `<div><i class="ar" style="border-color:${ARB_COL[v]}"></i>${l}</div>`).join("")}` : "";
  $("#legend").innerHTML = est + arb;
  $("#legend").style.display = est || arb ? "" : "none";
}

/* ---------- lista de barrios ---------- */
function renderList(forzar) {
  if (!forzar && !$("#sheetList").classList.contains("show")) return;   // cerrada: se arma al abrirla
  const all = current();
  const ids = FEATS.map((f) => f.properties.id);
  const nm = (id) => nomB(BY_ID[id]);
  const ABB = ARBOL_ON ? arbolPorBarrio() : {};
  const cmp = {
    crit: (x, y) => value(AGG[y]) - value(AGG[x]) || AGG[y].n - AGG[x].n,
    arb: (x, y) => ((ABB[y] || {}).graves || 0) - ((ABB[x] || {}).graves || 0) || ((ABB[y] || {}).cuadras || 0) - ((ABB[x] || {}).cuadras || 0),
    ok: (x, y) => value(AGG[x]) - value(AGG[y]) || AGG[y].n - AGG[x].n,
    n: (x, y) => AGG[y].n - AGG[x].n || value(AGG[y]) - value(AGG[x]),
    az: (x, y) => nm(x).localeCompare(nm(y), "es")
  }[view.sort];
  const band = (v) => (v >= 0.6 ? "bad" : v >= 0.3 ? "mid" : "ok");
  const withData = ids.filter((id) => value(AGG[id]) != null && (!view.col || band(value(AGG[id])) === view.col)).sort(cmp);
  const red = ids.filter((id) => value(AGG[id]) != null && value(AGG[id]) >= 0.6).length;
  renderCharts(all); renderProgreso(); renderEvo(); renderArbRes(); renderArboles();
  const inAsu = all.filter((r) => BY_ID[r.barrio_id]);
  const sinLuz = inAsu.length ? inAsu.filter((r) => !r.luz).length / inAsu.length : null;
  $("#stats").innerHTML = `
    <div class="stat"><b>${fmt(all.length)}</b><span>vecinos con reporte (${perShort()})</span></div>
    <div class="stat"><b style="color:${COL.bad}">${red}</b><span>barrios en rojo</span></div>
    <div class="stat"><b>${sinLuz == null ? "–" : pct(sinLuz)}</b><span>vecinos sin luz</span></div>`;
  const q = $("#q").value.trim().toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "");
  const match = (id) => !q || nomB(BY_ID[id]).toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "").includes(q);
  const item = (id) => {
    const a = AGG[id], v = value(a), f = BY_ID[id];
    const b = (lbl, x) => `<div style="white-space:nowrap">${lbl} ${a.n ? pct(x / a.n) : "–"}<div class="bar"><i style="width:${a.n ? (x / a.n) * 100 : 0}%"></i></div></div>`;
    return `<li><button data-id="${esc(id)}"><span class="sw" style="background:${colorFor(v)}"></span><span class="nm">${esc(nomB(f))}</span><span class="n">${a.n} rep.${ABB[id] ? ` · <span class="na" style="color:${ABB[id].graves ? COL.bad : "inherit"}">${ABB[id].cuadras} árbol${ABB[id].cuadras > 1 ? "es" : ""} conf.</span>` : ""}</span>
      ${a.n ? `<span class="bars">${b("Sin luz", a.luz0)}${b("Sin agua", a.agua0)}${b("Mala señal", a.sen0 + 0.5 * a.sen1)}</span>` : ""}</button></li>`;
  };
  $("#rk").innerHTML = withData.filter(match).map(item).join("") || `<li style="padding:14px 2px;color:var(--mut)">${q ? "Ningún barrio con datos coincide." : "Todavía no hay barrios con " + MIN + " o más reportes. ¡Reportá y compartí el link!"}</li>`;
  const nd = view.col ? [] : ids.filter((id) => value(AGG[id]) == null && match(id)).sort((x, y) => (view.sort === "n" ? AGG[y].n - AGG[x].n : 0) || nm(x).localeCompare(nm(y), "es"));
  $("#ndH").textContent = nd.length ? "Con pocos o ningún reporte (" + nd.length + ")" : "";
  $("#rkNd").innerHTML = nd.map(item).join("");
}
// gráficos de torta: estado de toda la ciudad en el período elegido
function donut(segs) {
  const tot = segs.reduce((s, x) => s + x.v, 0);
  let off = 25, out = "";
  for (const x of segs) {
    if (!x.v) continue;
    const len = (x.v / tot) * 100;
    out += `<circle cx="21" cy="21" r="15.915" fill="none" stroke="${x.c}" stroke-width="6" stroke-dasharray="${len} ${100 - len}" stroke-dashoffset="${off}"/>`;
    off -= len;
  }
  return `<svg viewBox="0 0 42 42" aria-hidden="true"><circle cx="21" cy="21" r="15.915" fill="none" stroke="var(--line)" stroke-width="6"/>${out}</svg>`;
}
function renderCharts(all) {
  const n = all.length;
  if (!n) { $("#charts").innerHTML = `<p style="grid-column:1/-1;margin:0;color:var(--mut);font-size:14px">Los gráficos aparecen con los primeros reportes.</p>`; return; }
  const c = (f) => all.filter(f).length;
  const luz0 = c((r) => !r.luz), agua0 = c((r) => !r.agua), s = [0, 1, 2].map((L) => c((r) => lvl(r) === L));
  const leg = (items) => items.map(([col, t, v]) => `<small><i style="background:${col}"></i>${t} ${pct(v / n)}</small>`).join("");
  const box = (title, segs, items) => `<div class="dn">${donut(segs)}<b>${title}</b>${leg(items)}</div>`;
  const ops = OPS.map((o) => { const rs = all.filter((r) => r.operadora === o); return { o, n: rs.length, l: [0, 1, 2].map((L) => rs.filter((r) => lvl(r) === L).length) }; }).filter((x) => x.n);
  $("#charts").innerHTML =
    box("Luz", [{ v: luz0, c: COL.bad }, { v: n - luz0, c: COL.ok }], [[COL.bad, "Sin", luz0], [COL.ok, "Con", n - luz0]]) +
    box("Agua", [{ v: agua0, c: COL.bad }, { v: n - agua0, c: COL.ok }], [[COL.bad, "Sin", agua0], [COL.ok, "Con", n - agua0]]) +
    box("Señal", [{ v: s[0], c: COL.bad }, { v: s[1], c: COL.mid }, { v: s[2], c: COL.ok }], [[COL.bad, "Sin", s[0]], [COL.mid, "Va y viene", s[1]], [COL.ok, "Buena", s[2]]]) +
    (ops.length ? `<div class="opc"><b>Señal por operadora</b>${ops.map((x) => `<div class="opr"><span>${opDot(x.o)}${esc(x.o)}</span><span class="sb">${[[2, COL.ok], [1, COL.mid], [0, COL.bad]].map(([L, col]) => `<i style="width:${(x.l[L] / x.n) * 100}%;background:${col}"></i>`).join("")}</span><span>${x.n}</span></div>`).join("")}
      <small style="display:block;margin-top:6px;font-size:11.5px;color:var(--mut)"><i class="cd" style="background:${COL.ok}"></i>Buena <i class="cd" style="background:${COL.mid};margin-left:6px"></i>Va y viene <i class="cd" style="background:${COL.bad};margin-left:6px"></i>Sin señal · número = reportes</small></div>` : "");
}
/* ---------- evolución por hora (ciudad) ---------- */
let EVO = [], evoAt = 0;
async function loadEvo(force) {
  if (!force && Date.now() - evoAt < 10 * 60000) return renderEvo();
  try {
    if (DEMO) {
      const by = {};
      for (const r of Demo.all()) { const h = new Date(r.created_at); h.setMinutes(0, 0, 0); const k = h.toISOString(); const o = by[k] || (by[k] = { hora: k, reportes: 0, sin_luz: 0, sin_agua: 0 }); o.reportes++; if (!r.luz) o.sin_luz++; if (!r.agua) o.sin_agua++; }
      EVO = Object.values(by);
    } else {
      const { data, error } = await sb.from("evolucion").select("*").order("hora", { ascending: true });
      if (error) throw error; EVO = data || [];
    }
    evoAt = Date.now();
  } catch (e) { console.error(e); }
  renderEvo();
}
function evoSeries() {
  const H = 24, h0 = new Date(); h0.setMinutes(0, 0, 0);
  const by = {}; for (const e of EVO) by[new Date(e.hora).getTime()] = e;
  const out = [];
  for (let i = H - 1; i >= 0; i--) { const t = h0.getTime() - i * 3600e3, e = by[t]; out.push({ t, n: e ? e.reportes : 0, luz: e && e.reportes >= 5 ? e.sin_luz / e.reportes : null, agua: e && e.reportes >= 5 ? e.sin_agua / e.reportes : null }); }
  return out;
}
function renderEvo() {
  const el = $("#evo"); if (!el) return;
  const S = evoSeries(), have = S.filter((x) => x.luz != null);
  if (have.length < 2) { el.innerHTML = `<b>Evolución · últimas 24 h</b><p class="pe">El gráfico aparece cuando haya reportes en al menos 2 horas distintas.</p>`; return; }
  const W = 320, Hh = 120, px = (i) => 36 + (i / (S.length - 1)) * (W - 44), py = (v) => 8 + (1 - v) * (Hh - 26);
  const line = (k, col) => { let d = "", pen = false; S.forEach((x, i) => { if (x[k] == null) { pen = false; return; } d += (pen ? "L" : "M") + px(i).toFixed(1) + " " + py(x[k]).toFixed(1); pen = true; }); return `<path d="${d}" fill="none" stroke="${col}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>`; };
  const grid = [0, 0.5, 1].map((v) => `<line x1="36" x2="${W - 8}" y1="${py(v)}" y2="${py(v)}" stroke="var(--line)"/><text x="31" y="${py(v) + 4}" text-anchor="end" font-size="10" fill="var(--mut)">${v * 100}%</text>`).join("");
  const xl = S.map((x, i) => (i % 6 === 5 ? `<text x="${px(i)}" y="${Hh - 4}" text-anchor="middle" font-size="10" fill="var(--mut)">${new Date(x.t).getHours()}h</text>` : "")).join("");
  const last = have[have.length - 1], prev = have.length > 3 ? have[have.length - 4] : have[0];
  const dl = Math.round((last.luz - prev.luz) * 100);
  el.innerHTML = `<b>Evolución · últimas 24 h</b>
    <p class="pe" style="margin-top:2px">Reportes de la última hora sin luz: <b style="color:${COL.bad}">${pct(last.luz)}</b>${dl ? ` · <span style="color:${dl < 0 ? COL.ok : COL.bad}">${dl < 0 ? "▼" : "▲"} ${Math.abs(dl)} puntos en 3 h</span>` : ""}</p>
    <svg viewBox="0 0 ${W} ${Hh}" class="evos" role="img" aria-label="Porcentaje de reportes sin luz y sin agua por hora">${grid}${xl}${line("agua", "#2563eb")}${line("luz", COL.bad)}</svg>
    <small class="pcl"><i class="cd" style="background:${COL.bad}"></i>sin luz <i class="cd" style="background:#2563eb;margin-left:6px"></i>sin agua · % de los reportes de cada hora</small>`;
}

/* ---------- compartir resumen (texto para WhatsApp) ---------- */
function resumenTexto() {
  const all = current(), n = all.length;
  const now = new Date(), hh = String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
  const sinLuz = n ? all.filter((r) => !r.luz).length / n : 0, sinAgua = n ? all.filter((r) => !r.agua).length / n : 0;
  const crit = FEATS.map((f) => f.properties.id).filter((id) => AGG[id] && AGG[id].n >= MIN).sort((a, b) => AGG[b].crit - AGG[a].crit).slice(0, 3).map((id) => nomB(BY_ID[id]));
  const S = evoSeries().filter((x) => x.luz != null);
  let tend = "";
  if (S.length >= 4) { const d = Math.round((S[S.length - 1].luz - S[S.length - 4].luz) * 100); if (d) tend = ` · tendencia 3 h: ${d < 0 ? "▼" : "▲"} ${Math.abs(d)} puntos`; }
  const vol = CAMBIOS.filter((c) => c.servicio === "luz" && c.cambio === "volvio" && Date.now() - new Date(c.created_at) < 3 * 3600e3).length;
  const arbC = arbolCells(), arb = arbC.length, arbG = arbC.filter((c) => c.max >= 3).length;
  return [`🚦 Asunción · ${hh} h · ${fmt(n)} vecinos reportaron (${perShort()})`,
    `💡 Sin luz: ${pct(sinLuz)} de los vecinos${tend}`,
    `🚰 Sin agua: ${pct(sinAgua)}`,
    vol ? `✅ A ${fmt(vol)} vecinos les volvió la luz en las últimas 3 h` : "",
    crit.length ? `🔴 Más críticos: ${crit.join(", ")}` : "",
    arb ? `🌳 Árboles caídos en ${fmt(arb)} cuadras${arbG ? ` (${fmt(arbG)} cortan el paso o están sobre cables)` : ""}` : "",
    `Mirá y reportá: ${(C.SITIO_URL || location.origin).replace(/^https?:\/\//, "")}`].filter(Boolean).join("\n");
}
async function compartirResumen() {
  const t = resumenTexto();
  if (navigator.share) { try { await navigator.share({ text: t }); return; } catch (e) { if (e && e.name === "AbortError") return; } }
  window.open("https://wa.me/?text=" + encodeURIComponent(t), "_blank", "noopener");
}

/* ---------- árboles caídos (pregunta del reporte, agrupados por cuadra) ---------- */
function arbolPorBarrio() {
  const by = {};
  // solo puntos confirmados: 2 o más vecinos reportaron un árbol en la misma zona de ~100 m
  for (const c of arbolCells()) { if (c.n < 2 || !BY_ID[c.barrio_id]) continue; const o = by[c.barrio_id] || (by[c.barrio_id] = { id: c.barrio_id, cuadras: 0, graves: 0, cables: 0 }); o.cuadras++; if (c.max >= 3) o.graves++; if (c.max === 4) o.cables++; }
  return by;
}
function arbolCells() {
  const cells = {};
  for (const r of current()) {
    if (!(r.arbol > 0)) continue;
    const exacto = r.arbol_lat != null && r.arbol_lng != null;
    const la = exacto ? r.arbol_lat : r.lat, ln = exacto ? r.arbol_lng : r.lng;
    const k = la.toFixed(3) + "," + ln.toFixed(3);
    const bf = exacto ? barrioAt(la, ln) : null;
    const c = cells[k] || (cells[k] = { k, exacto: false, lat: exacto ? la : +la.toFixed(3), lng: exacto ? ln : +ln.toFixed(3), n: 0, lv: [0, 0, 0, 0, 0], max: 0, grave: 0, fotos: [], fotoT: {}, last: r.created_at, barrio_id: exacto ? (bf ? bf.properties.id : null) : r.barrio_id });
    if (exacto && !c.exacto) { c.exacto = true; c.lat = la; c.lng = ln; if (bf) c.barrio_id = bf.properties.id; }
    c.n++; c.lv[r.arbol]++; if (r.arbol > c.max) c.max = r.arbol; if (r.arbol >= 3) c.grave++;
    if (r.foto && !c.fotos.includes(r.foto)) { c.fotos.push(r.foto); c.fotoT[r.foto] = r.created_at; }
    if (r.created_at > c.last) c.last = r.created_at;
  }
  return Object.values(cells);
}
const arbLayer = L.layerGroup();
let arbOn = false;
const TREE_SVG = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="6" r="5" fill="#2f7d32"/><rect x="7" y="9" width="2" height="6" rx="1" fill="#6d4c2f"/></svg>';
const BOLT_SVG = '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M5.8 0 1.5 5.6h2.6L3.6 10 8.5 4.2H5.8z" fill="#fff"/></svg>';
const DEMO_FOTOS = {};
const fotoUrl = (p) => (DEMO ? DEMO_FOTOS[p] || "" : /^[0-9a-z/_.-]+$/.test(p || "") ? C.SUPABASE_URL + "/storage/v1/object/public/arboles/" + p : "");
const ARB_MK = {};
function renderArboles() {
  arbLayer.clearLayers(); for (const k in ARB_MK) delete ARB_MK[k];
  if (!arbOn) return;
  for (const c of arbolCells().sort((a, b) => a.max - b.max)) {
    const f = BY_ID[c.barrio_id];
    const det = [4, 3, 2, 1].filter((v) => c.lv[v]).map((v) => `${c.lv[v]} ${ARB[v].toLowerCase()}`).join(" · ");
    const fotos = c.fotos.slice(-3).map(fotoUrl).filter(Boolean).map((u) => `<a href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" alt="Foto del árbol caído" loading="lazy"></a>`).join("");
    ARB_MK[c.k] = L.marker([c.lat, c.lng], { zIndexOffset: c.max * 100, icon: L.divIcon({ className: "", html: `<div class="arb-m" style="border-color:${ARB_COL[c.max]}">${TREE_SVG}${c.max === 4 ? `<i class="bolt">${BOLT_SVG}</i>` : ""}${c.n > 1 ? `<b>${c.n}</b>` : ""}</div>`, iconSize: [30, 30], iconAnchor: [15, 15] }) })
      .bindPopup(`<div class="pp"><h3>Árbol caído · <span style="color:${ARB_COL[c.max]}">${esc(ARB[c.max].toLowerCase())}</span></h3><div class="m">${f ? esc(nomB(f)) : "Gran Asunción"} · último reporte ${ago(c.last)}</div>
        <div>Reportado por ${c.n} vecino${c.n > 1 ? "s" : ""}: ${esc(det)}.</div>
        ${fotos ? `<div class="pfotos">${fotos}</div>` : ""}
        <div class="m" style="margin-top:6px">${c.exacto ? "Ubicación marcada por un vecino." : "Ubicación aproximada (cuadra)."}</div></div>`, { maxWidth: 280, autoPanPaddingTopLeft: [10, TOPPAD] }).addTo(arbLayer);
  }
}
function setArb(on) {
  arbOn = on; arbOn ? arbLayer.addTo(map) : arbLayer.remove();
  const ch = $("#arbChip"); if (ch) ch.setAttribute("aria-pressed", arbOn);
  renderArboles(); renderArbRes(); renderMap(); saveCapas();
}
function renderArbRes() {
  const el = $("#arbRes"); if (!el || !ARBOL_ON) { if (el) el.hidden = true; return; }
  const todas = arbolCells(), cs = todas.filter((c) => c.n >= 2), cnt = (v) => cs.filter((c) => c.max === v).length;
  const lev = CAMBIOS.filter((c) => c.servicio === "arbol" && Date.now() - new Date(c.created_at) < view.hours * 3600e3).length;
  el.hidden = false;
  const top = Object.values(arbolPorBarrio()).sort((a, b) => b.graves - a.graves || b.cuadras - a.cuadras).slice(0, 8);
  const rank = top.length ? `<table class="arbt"><thead><tr><th>Barrio</th><th>Confirmados</th><th>Urgentes*</th></tr></thead><tbody>${top.map((o) => `<tr data-id="${esc(o.id)}"><td>${esc(nomB(BY_ID[o.id]))}</td><td>${o.cuadras}</td><td style="color:${o.graves ? COL.bad : "inherit"}">${o.graves}</td></tr>`).join("")}</tbody></table><small class="pcl">Confirmados: puntos de ~100 m donde 2 o más vecinos reportaron un árbol. *Cortan todo el paso o están sobre cables. Tocá un barrio para verlo en el mapa.</small>` : "";
  const fotos = todas.flatMap((c) => c.fotos.map((f) => ({ f, t: c.fotoT[f] || c.last, c }))).sort((a, b) => (a.t < b.t ? 1 : -1)).slice(0, 8)
    .map((x) => ({ ...x, u: fotoUrl(x.f) })).filter((x) => x.u);
  const gal = fotos.length ? `<div class="gal-h">Fotos recientes</div><div class="gal">${fotos.map((x) => `<button data-k="${esc(x.c.k)}" style="border-color:${ARB_COL[x.c.max]}" aria-label="Ver árbol en el mapa"><img src="${esc(x.u)}" alt="Árbol caído" loading="lazy"></button>`).join("")}</div>` : "";
  el.innerHTML = `<b>Árboles caídos · ${perTxt()}</b><p class="pe">${STATS && STATS.arb_conf != null ? `En toda la ciudad hay <b>${fmt(STATS.arb_conf)}</b> puntos con árboles caídos confirmados por 2 o más vecinos (<a href="informe.html" target="_blank" rel="noopener">informe en vivo</a>). ` : ""}${cs.length ? `En ${perTxt()}: <b>${fmt(cs.length)}</b> puntos confirmados, <b style="color:${COL.bad}">${fmt(cnt(4))}</b> sobre cables, <b style="color:${COL.bad}">${fmt(cnt(3))}</b> cortan el paso, <b>${fmt(cnt(2))}</b> ocupan un carril y <b>${fmt(cnt(1))}</b> en la vereda.` : `En ${perTxt()} todavía no hay puntos confirmados por 2 o más vecinos.`}${todas.length > cs.length ? ` En el mapa se ven también ${fmt(todas.length - cs.length)} puntos con un solo reporte.` : ""}${lev ? ` <span style="color:${COL.ok}">▲ ${fmt(lev)} levantados</span>.` : ""} <button class="lk" id="arbVer">${arbOn ? "Ocultar del mapa" : "Ver en el mapa"}</button></p>${rank}${gal}`;
}
document.addEventListener("click", (e) => {
  if (e.target.closest("#arbVer")) { setArb(!arbOn); if (arbOn) closeSheets(); }
  if (e.target.closest("#arbChip")) setArb(!arbOn);
  const tr = e.target.closest(".arbt tr[data-id]");
  if (tr) { closeSheets(); setArb(true); const l = layer.getLayers().find((x) => x.feature.properties.id === tr.dataset.id); if (l) map.fitBounds(l.getBounds(), { paddingTopLeft: [20, TOPPAD], paddingBottomRight: [20, 100], maxZoom: 16 }); }
  const g = e.target.closest(".gal button[data-k]");
  if (g) { closeSheets(); setArb(true); const m = ARB_MK[g.dataset.k]; if (m) { map.setView(m.getLatLng(), 17); setTimeout(() => m.openPopup(), 350); } }
  if (e.target.closest("#shareRes")) compartirResumen();
});

function renderProgreso() {
  const el = $("#prog"); if (!el) return;
  const cut = Date.now() - view.hours * 3600e3;
  const rec = CAMBIOS.filter((c) => new Date(c.created_at).getTime() >= cut);
  const n = (sv, cb) => rec.filter((c) => c.servicio === sv && c.cambio === cb).length;
  if (!rec.length) { el.innerHTML = `<b>Progreso · ${perTxt()}</b><p class="pe">Todavía no hay cambios de estado. Aparecen cuando un vecino actualiza su reporte (por ejemplo, «volvió la luz»).</p>`; return; }
  const H = 12, h0 = new Date(); h0.setMinutes(0, 0, 0);
  const cols = [];
  for (let i = H - 1; i >= 0; i--) {
    const a = h0.getTime() - i * 3600e3, b = a + 3600e3;
    const inH = CAMBIOS.filter((c) => { const t = new Date(c.created_at).getTime(); return c.servicio === "luz" && t >= a && t < b; });
    cols.push({ h: new Date(a).getHours(), up: inH.filter((c) => c.cambio === "volvio").length, dn: inH.filter((c) => c.cambio === "se_corto").length });
  }
  const mx = Math.max(1, ...cols.map((c) => Math.max(c.up, c.dn)));
  const bars = cols.map((c, i) => `<div class="pc" title="${c.h} h: ${c.up} volvió · ${c.dn} se cortó"><div class="pu"><i style="height:${(c.up / mx) * 100}%"></i></div><div class="pd"><i style="height:${(c.dn / mx) * 100}%"></i></div><span>${i % 3 === 2 || i === H - 1 ? c.h + "h" : ""}</span></div>`).join("");
  const net = {};
  for (const c of rec) if (c.servicio === "luz" && BY_ID[c.barrio_id]) net[c.barrio_id] = (net[c.barrio_id] || 0) + (c.cambio === "volvio" ? 1 : -1);
  const top = Object.entries(net).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 5);
  el.innerHTML = `<b>Progreso · ${perTxt()}</b>
    <div class="pg"><div><span class="pl">Luz</span><span class="up">▲ ${fmt(n("luz", "volvio"))} volvió</span><span class="dn">▼ ${fmt(n("luz", "se_corto"))} se cortó</span></div>
    <div><span class="pl">Agua</span><span class="up">▲ ${fmt(n("agua", "volvio"))} volvió</span><span class="dn">▼ ${fmt(n("agua", "se_corto"))} se cortó</span></div>
    <div><span class="pl">Señal</span><span class="up">▲ ${fmt(n("senal", "mejoro"))} mejoró</span><span class="dn">▼ ${fmt(n("senal", "empeoro"))} empeoró</span></div></div>
    <div class="pch" aria-label="Cambios de luz por hora, últimas 12 horas">${bars}</div>
    <small class="pcl">Luz por hora (12 h): <i class="cd" style="background:#1f9d55"></i>volvió <i class="cd" style="background:#d7263d;margin-left:6px"></i>se cortó</small>
    ${top.length ? `<div class="ptop">Barrios que más mejoran: ${top.map(([id, v]) => `<button data-id="${esc(id)}">${esc(nomB(BY_ID[id]))} <b>+${v}</b></button>`).join("")}</div>` : ""}`;
}
$("#prog").addEventListener("click", onPickBarrio);
$("#sort").addEventListener("change", (e) => { view.sort = e.target.value; renderList(); });
$("#colF").addEventListener("click", (e) => {
  const b = e.target.closest("[data-c]"); if (!b) return;
  view.col = b.dataset.c; $$("#colF [data-c]").forEach((x) => x.setAttribute("aria-pressed", x === b)); renderList();
});
// compartir: menú nativo del celular; si no hay, WhatsApp
$("#shareTop").addEventListener("click", async () => {
  const url = shareUrl || location.href, text = C.TEXTO_COMPARTIR || "";
  if (navigator.share) { try { await navigator.share({ title: document.title, text, url }); return; } catch (e) { if (e && e.name === "AbortError") return; } }
  window.open("https://wa.me/?text=" + encodeURIComponent(text + " " + url), "_blank", "noopener");
});
function renderStatsBox() {
  if (!STATS) return;
  $("#statsAll").textContent = `En total: ${fmt(STATS.vecinos)} vecinos reportaron y actualizaron ${fmt(Math.max(0, STATS.reportes - STATS.vecinos))} veces.` ;
}
function onPickBarrio(e) {
  const b = e.target.closest("button[data-id]"); if (!b) return;
  const f = BY_ID[b.dataset.id];
  closeSheets();
  const l = layer.getLayers().find((x) => x.feature === f);
  map.fitBounds(l.getBounds(), { paddingTopLeft: [20, 140], paddingBottomRight: [20, 100], maxZoom: 15 });
  setTimeout(() => openPopup(f), 350);
}
$("#rk").addEventListener("click", onPickBarrio);
$("#rkNd").addEventListener("click", onPickBarrio);
$("#q").addEventListener("input", renderList);

let rt = null;
function scheduleRender() { clearTimeout(rt); rt = setTimeout(render, 250); }
function render() { AGG = aggregate(); renderMap(); renderLegend(); renderList(); renderLive(); clearTimeout(nudgeT); nudgeT = setTimeout(() => { try { nudgeCheck(); } catch (e) {} }, 4000); }
let nudgeT = null;

/* ---------- filtros ---------- */
$("#ops").innerHTML = ['<button class="chip sm" data-op="" aria-pressed="true">Todas</button>', ...OPS.map((o) => `<button class="chip sm" data-op="${esc(o)}" aria-pressed="false">${opDot(o)}${esc(o)}</button>`)].join("");
$$("[data-mode]").forEach((b) => b.addEventListener("click", () => {
  view.mode = b.dataset.mode;
  $$("[data-mode]").forEach((x) => x.setAttribute("aria-pressed", x === b));
  $("#ops").classList.toggle("show", view.mode === "senal");
  if (view.mode !== "senal") view.op = "";
  $$("[data-op]").forEach((x) => x.setAttribute("aria-pressed", x.dataset.op === view.op));
  render();
}));
$("#ops").addEventListener("click", (e) => {
  const b = e.target.closest("[data-op]"); if (!b) return;
  view.op = b.dataset.op;
  $$("[data-op]").forEach((x) => x.setAttribute("aria-pressed", x === b));
  render();
});
$("#win").addEventListener("change", (e) => {
  view.hours = parseFloat(e.target.value) || 2;
  // si se pide un período más largo que lo descargado, se trae lo que falta
  if (!DEMO && view.hours > loadedH) load();
  render();
});
$("#ptsBtn").setAttribute("aria-pressed", view.pts);
$("#barBtn").setAttribute("aria-pressed", view.bar);
$("#ptsBtn").addEventListener("click", (e) => {
  view.pts = !view.pts; e.currentTarget.setAttribute("aria-pressed", view.pts);
  view.pts ? ptsLayer.addTo(map) : ptsLayer.remove(); renderMap(); saveCapas();
});
$("#barBtn").addEventListener("click", (e) => {
  view.bar = !view.bar; e.currentTarget.setAttribute("aria-pressed", view.bar); renderMap(); saveCapas();
});

/* ---------- layout: separar el mapa de la barra superior ---------- */
var TOPPAD = 180;
function layout() {
  const h = $("#top").offsetHeight;
  $("#chrome").style.top = h + "px";
  const top = h + $("#chrome").offsetHeight;
  $("#legend").style.top = top + 10 + "px";
  TOPPAD = top + 12;
  const zc = document.querySelector(".leaflet-top.leaflet-right"); if (zc) zc.style.top = top + "px";
  return top;
}
addEventListener("resize", layout);
const layoutObs = new ResizeObserver(() => layout());
layoutObs.observe($("#top")); layoutObs.observe($("#chrome"));

/* ---------- hojas (sheets) ---------- */
function openSheet(id) {
  closeSheets(true);
  $(id).classList.add("show"); $("#scrim").classList.add("show");
  setTimeout(() => $(id).querySelector(".x").focus({ preventScroll: true }), 260);
}
function closeSheets(keepScrim) {
  $$(".sheet").forEach((s) => s.classList.remove("show"));
  if (!keepScrim) $("#scrim").classList.remove("show");
}
$("#scrim").addEventListener("click", () => closeSheets());
$$("[data-close]").forEach((b) => b.addEventListener("click", () => closeSheets()));
addEventListener("keydown", (e) => { if (e.key === "Escape") closeSheets(); });
$("#openList").addEventListener("click", () => { renderList(true); openSheet("#sheetList"); loadEvo(); loadCambios(); });
$("#openReport").addEventListener("click", () => { resetForm(); openSheet("#sheetReport"); });

/* ---------- formulario de reporte ---------- */
if (UBIC_ON) { const sp = document.querySelector("#qArbol > span"); if (sp) sp.textContent = "¿Hay un árbol caído en tu cuadra o viste uno cerca?"; }
if (ARBOL_ON) { document.getElementById("ptsBtn").insertAdjacentHTML("afterend", '<button class="capa" id="arbChip" aria-pressed="false">Árboles</button>'); }
if (ARBOL_ON && CAPAS.arb === true) setTimeout(() => setArb(true), 0);
if (!ARBOL_ON) { const q = document.getElementById("qArbol"); if (q) q.remove(); const d = document.querySelector('[data-dl="arboles-csv"]'); if (d) d.remove(); }
const form = { lat: null, lng: null, barrio: null, luz: null, agua: null, nivel: null, operadora: null, desde: null, arbol: null, aLat: null, aLng: null };
$("#desdeSel").innerHTML = DESDE.map((d) => `<button data-d="${d.k}" aria-pressed="false">${esc(d.t)}</button>`).join("");
$("#desdeSel").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; form.desde = form.desde === b.dataset.d ? null : b.dataset.d; paintForm(); });
$("#opsel").innerHTML = OPS.map((o) => `<button data-o="${esc(o)}" aria-pressed="false" style="--opc:${OPC[o] || "var(--acc)"}">${opDot(o)}${esc(o)}</button>`).join("");
function resetForm() {
  $("#formWrap").hidden = false; $("#doneWrap").hidden = true; $("#err").textContent = ""; $("#qmsg").textContent = "";
  const mine = ls.get("sb_mine", null);
  renderQuick(mine);
  form.desde = !mine || mine.luz ? null : mine.recorte ? "recorte" : mine.sin_luz_desde && CORTE && Math.abs(new Date(mine.sin_luz_desde) - CORTE) < 60000 ? "corte" : null;
  if (mine) {
    $("#prev").textContent = "Tu último reporte fue " + ago(mine.created_at) + ". Cargamos tus respuestas; cambiá lo que sea distinto.";
    Object.assign(form, { lat: mine.lat, lng: mine.lng, luz: mine.luz, agua: mine.agua, nivel: lvl(mine), operadora: OPS.includes(mine.operadora) ? mine.operadora : null, arbol: mine.arbol == null ? null : mine.arbol, aLat: mine.arbol_lat || null, aLng: mine.arbol_lng || null });
    form.barrio = barrioAt(mine.lat, mine.lng);
  } else $("#prev").textContent = "";
  paintForm();
}
function paintForm() {
  $$(".yn").forEach((g) => g.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", form[g.dataset.q] != null && +b.dataset.v === +form[g.dataset.q])));
  $$("#opsel button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.o === form.operadora));
  $("#desde").hidden = form.luz !== false;
  const fb = $("#fotoBox"); if (fb) fb.hidden = !(form.arbol > 0);
  const ub = $("#arbUbic");
  if (ub) {
    ub.hidden = !(form.arbol > 0);
    const otro = form.aLat != null;
    $$("#arbUbic [data-u]").forEach((b) => b.setAttribute("aria-pressed", (b.dataset.u === "otro") === otro));
    const f = otro ? barrioAt(form.aLat, form.aLng) : null;
    $("#arbUbicTxt").textContent = otro ? "Árbol marcado" + (f ? " en " + nomB(f) : "") + ". Tocá «En otro lugar» para moverlo." : "Se ubica en tu cuadra.";
  }
  $$("#desdeSel button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.d === form.desde));
  if (form.lat != null) {
    $("#locTxt").innerHTML = form.barrio
      ? `Barrio <b>${esc(nomB(form.barrio))}</b><small>Ubicación marcada. Podés cambiarla.</small>`
      : `Fuera de las ciudades del mapa<small>Se muestra como punto, no suma a un barrio.</small>`;
    $("#locBox").style.outline = "2px solid " + COL.ok;
  } else {
    $("#locTxt").innerHTML = "¿Dónde estás?<small>Necesitamos tu ubicación aproximada (se redondea a ~100 m)</small>";
    $("#locBox").style.outline = "none";
  }
  $("#cnt").textContent = $("#nota").value.length;
}
$$(".yn").forEach((g) => g.addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  const q = g.dataset.q;
  if (q === "arbol") form.arbol = form.arbol === +b.dataset.v ? null : +b.dataset.v; // opcional: tocar de nuevo lo desmarca
  else form[q] = q === "nivel" ? +b.dataset.v : b.dataset.v === "1";
  paintForm();
}));
$("#opsel").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  form.operadora = b.dataset.o; paintForm();
});
$("#nota").addEventListener("input", paintForm);

// selección de ubicación con pin al centro del mapa
let picking = false;
const PICK_ARBOL_LOC = { sheet: "#sheetReport", done: (c) => { form.aLat = c.lat; form.aLng = c.lng; paintForm(); } };
const PICK_REPORT = { sheet: "#sheetReport", done: (c) => { form.lat = c.lat; form.lng = c.lng; form.barrio = barrioAt(c.lat, c.lng); paintForm(); } };
let pickTarget = PICK_REPORT;
function startPick(lat, lng, msg, target) {
  picking = true; pickTarget = target || PICK_REPORT;
  closeSheets();
  if (lat != null) map.setView([lat, lng], 16); else if (map.getZoom() < 14) map.setZoom(14);
  $("#pin").classList.add("show"); $("#pinbar").classList.add("show");
  $(".dock").style.display = "none";
  $("#pinTxt").textContent = msg || "Mové el mapa hasta que el pin quede sobre tu casa.";
  updatePinTxt();
}
function updatePinTxt() {
  if (!picking) return;
  const c = pinLatLng(), f = barrioAt(c.lat, c.lng);
  $("#pinOk").textContent = f ? "Confirmar: " + nomB(f) : "Confirmar ubicación";
}
function pinLatLng() {
  const r = $("#map").getBoundingClientRect();
  return map.containerPointToLatLng([innerWidth / 2 - r.left, innerHeight / 2 - r.top]);
}
function endPick() {
  picking = false;
  $("#pin").classList.remove("show"); $("#pinbar").classList.remove("show");
  $(".dock").style.display = "";
  openSheet(pickTarget.sheet);
}
map.on("move", updatePinTxt);
$("#pinOk").addEventListener("click", () => {
  const c = pinLatLng();
  if (c.lat < BBOX.s || c.lat > BBOX.n || c.lng < BBOX.w || c.lng > BBOX.e) { $("#pinTxt").textContent = "Ese punto está fuera de Gran Asunción. Mové el mapa."; return; }
  const t = pickTarget; endPick(); t.done(c);
});
$("#pinCancel").addEventListener("click", endPick);
if (UBIC_ON) {
  $("#arbUbic").addEventListener("click", (e) => {
    const b = e.target.closest("[data-u]"); if (!b) return;
    if (b.dataset.u === "mia") { form.aLat = form.aLng = null; paintForm(); return; }
    startPick(form.aLat != null ? form.aLat : form.lat, form.aLat != null ? form.aLng : form.lng, "Mové el mapa hasta que el pin quede sobre el árbol caído y confirmá.", PICK_ARBOL_LOC);
  });
} else { const u = document.getElementById("arbUbic"); if (u) u.remove(); }
$("#pickBtn").addEventListener("click", () => startPick(form.lat, form.lng, null, PICK_REPORT));
// GPS con plan B: si falla, no da permiso o tarda, abre «marcar en el mapa» con un aviso visible
function gpsPick(btn, target, okMsg) {
  const label = btn.textContent;
  let done = false;
  const fail = (why) => {
    if (done) return; done = true;
    btn.disabled = false; btn.textContent = label;
    startPick(null, null, why + " Mové el mapa hasta que el pin quede en el lugar y confirmá.", target);
  };
  if (!navigator.geolocation) return fail("Tu teléfono no permite usar el GPS acá.");
  btn.disabled = true; btn.textContent = "Buscando…";
  const watchdog = setTimeout(() => fail("El GPS está tardando."), 12000);
  try {
    navigator.geolocation.getCurrentPosition((p) => {
      if (done) return; done = true; clearTimeout(watchdog);
      btn.disabled = false; btn.textContent = label;
      startPick(p.coords.latitude, p.coords.longitude, okMsg + " (±" + Math.round(p.coords.accuracy) + " m). Ajustá el pin si hace falta.", target);
    }, (er) => { clearTimeout(watchdog); fail(er.code === 1 ? "No se pudo usar el GPS (permiso de ubicación desactivado)." : "No pudimos obtener tu ubicación."); },
    { enableHighAccuracy: true, timeout: 11000, maximumAge: 120000 });
  } catch (e) { clearTimeout(watchdog); fail("No se pudo usar el GPS."); }
}
$("#gpsBtn").addEventListener("click", () => gpsPick($("#gpsBtn"), PICK_REPORT, "Te encontramos"));

$("#sendBtn").addEventListener("click", async () => {
  const err = $("#err");
  if (form.lat == null) return (err.textContent = "Falta tu ubicación: usá el GPS o marcala en el mapa.");
  if (form.luz == null || form.agua == null || form.nivel == null) return (err.textContent = "Respondé las tres preguntas: luz, agua y señal.");
  if (!form.operadora) return (err.textContent = "Elegí tu operadora de celular.");
  if (ARBOL_ON && form.arbol == null) return (err.textContent = "Contanos si hay un árbol caído en tu cuadra.");
  err.textContent = "";
  const b = $("#sendBtn"); b.disabled = true; b.textContent = "Enviando…";
  let fotoPath = null, fotoFail = false;
  if (FOTO_ON && form.foto && form.arbol > 0) { b.textContent = "Subiendo foto…"; try { fotoPath = await subirFoto(form.foto); } catch (e) { console.error(e); fotoFail = true; } }
  const row = {
    device_id: deviceId,
    lat: Math.round(form.lat * 1000) / 1000, lng: Math.round(form.lng * 1000) / 1000,
    barrio_id: form.barrio ? form.barrio.properties.id : null,
    luz: form.luz, agua: form.agua, senal: form.nivel > 0, senal_nivel: form.nivel, operadora: form.operadora,
    sin_luz_desde: !form.luz && form.desde === "corte" && CORTE ? CORTE.toISOString() : null,
    ...(ARBOL_ON ? { arbol: form.arbol } : {}),
    ...(UBIC_ON ? (form.arbol > 0 && form.aLat != null ? { arbol_lat: Math.round(form.aLat * 1e4) / 1e4, arbol_lng: Math.round(form.aLng * 1e4) / 1e4 } : { arbol_lat: null, arbol_lng: null }) : {}),
    ...(FOTO_ON && form.arbol > 0 ? { foto: fotoPath || (ls.get("sb_mine", null) || {}).foto || null } : {}),
    recorte: !form.luz && form.desde === "recorte",
    nota: $("#nota").value.trim().slice(0, 140) || null
  };
  try {
    const st = await submit(row);
    $("#nota").value = ""; clearFoto(); showDone(st);
    if (fotoFail) $("#doneWrap p").textContent += " (La foto no se pudo subir, pero el reporte sí.)";
  } catch (e) {
    err.textContent = e.message || "No se pudo enviar.";
  } finally { b.disabled = false; b.textContent = "Enviar reporte"; }
});
// Envío con cola: respeta 1 reporte por minuto y guarda si no hay señal. Devuelve "sent" | "wait" | "offline".
const GAP = 62000;
function applyLocal(row) {
  const local = { ...row, created_at: new Date().toISOString() };
  trackChange(reports.get(deviceId), local);
  ls.set("sb_mine", local); upsert(local); render();
}
async function submit(row) {
  const since = Date.now() - ls.get("sb_last", 0);
  if (since < GAP) { ls.set("sb_pending", row); applyLocal(row); schedule(GAP - since); return "wait"; }
  try {
    const saved = await store.insert(row);
    ls.set("sb_last", Date.now()); ls.set("sb_pending", null);
    trackChange(reports.get(deviceId), saved);
    ls.set("sb_mine", saved); upsert(saved); render(); loadStats();
    return "sent";
  } catch (e) {
    if (e.offline) { ls.set("sb_pending", row); applyLocal(row); schedule(30000); return "offline"; }
    if (e.cooldown) { ls.set("sb_last", Date.now()); ls.set("sb_pending", row); applyLocal(row); schedule(GAP); return "wait"; }
    throw e;
  }
}
let tmr = null;
function schedule(ms) { clearTimeout(tmr); tmr = setTimeout(retryPending, ms + 500); }
let retrying = false;
async function retryPending() {
  const p = ls.get("sb_pending", null);
  if (!p || retrying) return;
  retrying = true;
  try {
    const st = await submit(p);
    if (st === "sent") { $("#liveTxt").textContent = "Tu actualización ya se envió."; $("#qmsg").textContent = "Enviado."; setTimeout(renderLive, 4000); }
  } catch (e) { ls.set("sb_pending", null); } // rechazado por el servidor: no insistir
  finally { retrying = false; }
}
addEventListener("online", retryPending);
setInterval(retryPending, 30000);
function showDone(st) {
  $("#formWrap").hidden = true; $("#quick").hidden = true; $("#doneWrap").hidden = false;
  $("#doneWrap h3").textContent = st === "offline" ? "Guardado en tu teléfono" : "¡Gracias! Reporte " + (st === "wait" ? "recibido" : "enviado");
  $("#doneWrap p").textContent = st === "offline"
    ? "No hay conexión ahora. Lo enviamos solo apenas vuelva la señal; dejá esta página abierta si podés."
    : st === "wait" ? "Se envía en menos de un minuto (hay un límite de 1 reporte por minuto)."
    : "Cuando cambie algo, tocá «Actualizar mi estado» y avisá con un toque que volvió la luz, el agua o la señal.";
  updateDock();
}

/* ---------- foto del árbol (opcional) ---------- */
async function comprimirFoto(file) {
  let src;
  try { src = await createImageBitmap(file, { imageOrientation: "from-image" }); }
  catch (e) { src = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = URL.createObjectURL(file); }); }
  const w0 = src.width, h0 = src.height, k = Math.min(1, 1280 / Math.max(w0, h0));
  const cv = document.createElement("canvas"); cv.width = Math.round(w0 * k); cv.height = Math.round(h0 * k);
  cv.getContext("2d").drawImage(src, 0, 0, cv.width, cv.height);
  // volver a dibujar en un canvas borra los datos ocultos de la cámara (GPS, modelo)
  return await new Promise((ok) => cv.toBlob(ok, "image/jpeg", 0.72));
}
async function subirFoto(blob) {
  const d = new Date(), p = (n) => String(n).padStart(2, "0");
  const id = (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)).toLowerCase();
  const path = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}/${id}.jpg`;
  if (DEMO) { DEMO_FOTOS[path] = URL.createObjectURL(blob); return path; }
  const { error } = await sb.storage.from("arboles").upload(path, blob, { contentType: "image/jpeg", upsert: false, cacheControl: "31536000" });
  if (error) throw error;
  return path;
}
function clearFoto() {
  form.foto = null; const i = $("#fotoIn"); if (i) i.value = "";
  const pv = $("#fotoPrev"); if (pv) pv.hidden = true; const lb = $("#fotoLbl"); if (lb) lb.textContent = "Agregar foto del árbol (opcional)";
}
if (FOTO_ON) {
  $("#fotoIn").addEventListener("change", async (e) => {
    const f = e.target.files && e.target.files[0]; if (!f) return;
    $("#fotoLbl").textContent = "Preparando foto…";
    try {
      form.foto = await comprimirFoto(f);
      $("#fotoImg").src = URL.createObjectURL(form.foto); $("#fotoPrev").hidden = false;
      $("#fotoLbl").textContent = "Cambiar foto";
    } catch (er) { console.error(er); clearFoto(); $("#err").textContent = "No se pudo leer esa foto. Probá con otra."; }
  });
  $("#fotoDel").addEventListener("click", clearFoto);
} else { const fb = document.getElementById("fotoBox"); if (fb) fb.remove(); }

/* ---------- actualización rápida: «ya volvió» ---------- */
function renderQuick(mine) {
  const q = $("#quick");
  q.hidden = !mine; $("#orTxt").hidden = !mine;
  if (!mine) return;
  const f = mine.barrio_id && BY_ID[mine.barrio_id];
  $("#quickTxt").textContent = "Último reporte " + ago(mine.created_at) + (f ? " · " + nomB(f) : "") + ". ¿Qué cambió?";
  const L = lvl(mine);
  const btns = [
    mine.luz ? ["luz0", "Se cortó la luz", "badb"] : ["luz1", "Volvió la luz", "good"],
    mine.agua ? ["agua0", "Se cortó el agua", "badb"] : ["agua1", "Volvió el agua", "good"],
    L === 2 ? ["sen0", "Se cayó la señal", "badb"] : ["sen2", "Volvió la señal", "good"],
    L === 0 ? ["sen1", "La señal va y viene", "badb"] : L === 1 ? ["sen0", "Ahora sin señal", "badb"] : ["sen1", "La señal va y viene", "badb"],
    ...(!ARBOL_ON ? [] : mine.arbol > 0 ? [["arbol0", "Ya levantaron el árbol", "good"]] : [["arbolForm", "Hay un árbol caído en mi cuadra", "badb"]]),
    ["same", "Sigo igual (confirmar)", "same"]
  ];
  $("#qg").innerHTML = btns.map(([k, t, c]) => `<button class="${c}" data-k="${k}">${t}</button>`).join("");
}
function quickRow(k) {
  const mine = ls.get("sb_mine", null); if (!mine) return null;
  const row = { device_id: deviceId, lat: mine.lat, lng: mine.lng, barrio_id: mine.barrio_id, luz: mine.luz, agua: mine.agua,
    senal_nivel: lvl(mine), operadora: mine.operadora, nota: null, sin_luz_desde: mine.luz ? null : mine.sin_luz_desde || null, recorte: !mine.luz && !!mine.recorte, ...(ARBOL_ON ? { arbol: mine.arbol == null ? null : mine.arbol } : {}), ...(FOTO_ON && mine.arbol > 0 && mine.foto ? { foto: mine.foto } : {}), ...(UBIC_ON && mine.arbol > 0 && mine.arbol_lat ? { arbol_lat: mine.arbol_lat, arbol_lng: mine.arbol_lng } : {}) };
  if (k === "luz1") { row.luz = true; row.sin_luz_desde = null; row.recorte = false; }
  if (k === "luz0") { row.luz = false; row.sin_luz_desde = new Date().toISOString(); row.recorte = true; }
  if (k === "arbol0" || k === "arbolNo") { row.arbol = 0; if (FOTO_ON) row.foto = null; if (UBIC_ON) { row.arbol_lat = null; row.arbol_lng = null; } }
  if (k === "agua1") row.agua = true;
  if (k === "agua0") row.agua = false;
  if (k.startsWith("sen")) row.senal_nivel = +k.slice(3);
  row.senal = row.senal_nivel > 0;
  return row;
}
const QLABEL = { arbolNo: "Anotado: no hay árbol caído", arbol0: "Ya levantaron el árbol", luz1: "Volvió la luz", luz0: "Se cortó la luz", agua1: "Volvió el agua", agua0: "Se cortó el agua", sen2: "Volvió la señal", sen1: "La señal va y viene", sen0: "Sin señal", same: "Sigo igual" };
async function quickSend(k) {
  const row = quickRow(k); if (!row) return "no";
  const st = await submit(row);
  renderQuick(ls.get("sb_mine", null)); updateDock();
  const m = ls.get("sb_mine", null); if (m) { form.luz = m.luz; form.agua = m.agua; form.nivel = lvl(m); paintForm(); }
  return st;
}
const stMsg = (st, k) => (st === "sent" ? "¡Listo! " + QLABEL[k] + "." : st === "wait" ? "Anotado. Se envía en menos de un minuto." : "Sin conexión: guardado, se envía cuando vuelva la señal.");
function irAPreguntaArbol() {
  form.arbol = null; paintForm();
  setTimeout(() => { const q = $("#qArbol"); if (q) { q.scrollIntoView({ block: "center", behavior: "smooth" }); q.classList.add("hl"); setTimeout(() => q.classList.remove("hl"), 1600); } }, 320);
}
$("#qg").addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-k]"); if (!b) return;
  const k = b.dataset.k;
  if (k === "arbolForm") return irAPreguntaArbol();
  $$("#qg button").forEach((x) => (x.disabled = true));
  $("#qmsg").textContent = "Enviando…";
  try { const st = await quickSend(k); $("#qmsg").textContent = stMsg(st, k); }
  catch (er) { $("#qmsg").textContent = er.message || "No se pudo enviar."; renderQuick(ls.get("sb_mine", null)); }
});

/* ---------- aviso: «¿cambió algo en tu zona?» ---------- */
// Se muestra cada vez que volvés a entrar, si vecinos de tu barrio reportan algo distinto a tu último estado,
// o si tu reporte tiene más de 1 h.
let nudgeShownFor = "", reingresoPendiente = true;
function nudgeCheck() {
  const mine = ls.get("sb_mine", null);
  if (!mine || picking || $(".sheet.show")) return;
  // cada vez que alguien que ya reportó vuelve a entrar, se le pregunta (salvo que haya reportado hace menos de 10 min)
  const reingreso = reingresoPendiente; reingresoPendiente = false;
  const minDesde = (Date.now() - new Date(mine.created_at).getTime()) / 60000;
  if (!reingreso && Date.now() - ls.get("sb_nudge_off", 0) < 55 * 60000) return; // descartado hace menos de una hora
  const f = mine.barrio_id && BY_ID[mine.barrio_id];
  const since = Math.max(new Date(mine.created_at).getTime(), Date.now() - 2 * 3600e3);
  const nb = f ? [...reports.values()].filter((r) => r.barrio_id === mine.barrio_id && r.device_id !== deviceId && new Date(r.created_at).getTime() > since) : [];
  const share = (fn) => (nb.length ? nb.filter(fn).length / nb.length : 0), cnt = (fn) => nb.filter(fn).length;
  const zona = f ? "en " + nomB(f) : "cerca tuyo";
  let n = null;
  if (!mine.luz && cnt((r) => r.luz) >= 2 && share((r) => r.luz) >= 0.4)
    n = { id: "luz1", t: `Vecinos ${zona} avisan que volvió la luz. ¿A vos también?`, yes: ["luz1", "Sí, volvió"], no: ["same", "No, sigo igual"] };
  else if (mine.luz && cnt((r) => !r.luz) >= 2 && share((r) => !r.luz) >= 0.5)
    n = { id: "luz0", t: `Vecinos ${zona} reportan cortes de luz. ¿Vos seguís con luz?`, yes: ["same", "Sí, tengo luz"], no: ["luz0", "Se me cortó"] };
  else if (!mine.agua && cnt((r) => r.agua) >= 2 && share((r) => r.agua) >= 0.4)
    n = { id: "agua1", t: `Vecinos ${zona} avisan que volvió el agua. ¿A vos también?`, yes: ["agua1", "Sí, volvió"], no: ["same", "No, sigo igual"] };
  else if (ARBOL_ON && mine.arbol == null)
    n = { id: "arbolq", t: UBIC_ON ? "¿Hay un árbol caído en tu cuadra o viste uno cerca?" : "¿Hay un árbol caído en tu cuadra?", yes: ["arbolNo", "No hay"], no: ["arbolForm", "Sí, hay uno"] };
  else if (hoursSince(mine.created_at) >= 1 || (reingreso && minDesde >= 10))
    n = { id: "old", t: `¿Cambió algo en tu barrio? Es importante que tu reporte esté actualizado. Tu último reporte fue ${ago(mine.created_at)}.`, yes: ["same", "Sigo igual"], no: ["open", "Sí, actualizar"] };
  if (!n || nudgeShownFor === n.id + mine.created_at) return;
  nudgeShownFor = n.id + mine.created_at;
  $("#nudgeTxt").textContent = n.t;
  $("#nudgeYes").textContent = n.yes[1]; $("#nudgeYes").dataset.k = n.yes[0];
  $("#nudgeNo").textContent = n.no[1]; $("#nudgeNo").dataset.k = n.no[0];
  $("#nudgeMsg").textContent = "";
  $("#nudge").classList.add("show");
}
function nudgeClose(off) { $("#nudge").classList.remove("show"); if (off) ls.set("sb_nudge_off", Date.now()); }
$("#nudgeX").addEventListener("click", () => nudgeClose(true));
$("#nudge").addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-k]"); if (!b) return;
  const k = b.dataset.k;
  if (k === "open") { nudgeClose(false); resetForm(); openSheet("#sheetReport"); return; }
  if (k === "arbolForm") { nudgeClose(false); resetForm(); openSheet("#sheetReport"); irAPreguntaArbol(); return; }
  $$("#nudge button[data-k]").forEach((x) => (x.disabled = true));
  try { const st = await quickSend(k); $("#nudgeMsg").textContent = stMsg(st, k); setTimeout(() => nudgeClose(false), 2200); }
  catch (er) { $("#nudgeMsg").textContent = er.message || "No se pudo enviar."; }
  finally { $$("#nudge button[data-k]").forEach((x) => (x.disabled = false)); }
});
function updateDock() {
  const mine = ls.get("sb_mine", null);
  $("#openReport").lastChild.textContent = mine ? "Actualizar" : "Reportar";
}

/* ---------- puntos de ayuda ---------- */
const TIPOS = [
  { k: "internet", t: "Internet / WiFi", i: '<path d="M2 7a10 10 0 0 1 14 0M4.5 9.5a6.5 6.5 0 0 1 9 0M7 12a3 3 0 0 1 4 0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="9" cy="14.5" r="1.3" fill="currentColor"/>' },
  { k: "carga", t: "Carga de celulares", i: '<path d="M10 1.5 4 10h4.5L7.5 16.5 14 8H9.5z" fill="currentColor"/>' },
  { k: "agua", t: "Agua potable", i: '<path d="M9 2s-5 5.6-5 9a5 5 0 0 0 10 0c0-3.4-5-9-5-9z" fill="currentColor"/>' },
  { k: "comida", t: "Comida", i: '<path d="M2.5 9h13a6.5 6.5 0 0 1-13 0zM6 3v3M9 2v4M12 3v3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>' },
  { k: "bano", t: "Baño", i: '<text x="9" y="13" text-anchor="middle" font-size="8.5" font-weight="700" fill="currentColor" font-family="system-ui">WC</text>' },
  { k: "refugio", t: "Refugio", i: '<path d="M2.5 9 9 3l6.5 6M4.5 8v7h9V8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>' },
  { k: "otro", t: "Otra ayuda", i: '<path d="M9 4v10M4 9h10" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>' }
];
const TK = Object.fromEntries(TIPOS.map((x) => [x.k, x]));
const ico = (k, sz = 18, col = "#fff") => `<svg width="${sz}" height="${sz}" viewBox="0 0 18 18" style="color:${col}" aria-hidden="true">${(TK[k] || TK.otro).i}</svg>`;
const PUNTOS = new Map(), VOTOS = new Map(); // id -> punto ; id -> Map(device -> voto)
function addPunto(p) { PUNTOS.set(String(p.id), p); }
function addVoto(v) {
  const id = String(v.punto_id); const m = VOTOS.get(id) || new Map(); const cur = m.get(v.device_id);
  if (!cur || v.created_at >= cur.created_at) m.set(v.device_id, v); VOTOS.set(id, m);
}
function pState(p) {
  const vs = [...(VOTOS.get(String(p.id)) || new Map()).values()];
  const ev = [{ a: true, t: p.created_at }, ...vs.map((v) => ({ a: v.activo, t: v.created_at }))].sort((x, y) => (x.t < y.t ? 1 : -1));
  const last = ev[0], yes = ev.find((e) => e.a);
  const si = vs.filter((v) => v.activo).length, no = vs.filter((v) => !v.activo).length;
  if (!last.a) return { k: "off", txt: "Avisaron que ya no está · " + ago(last.t), si, no, lastYes: yes && yes.t };
  const h = hoursSince(last.t);
  if (h > 48) return { k: "off", txt: "Sin confirmar hace más de 2 días", si, no, lastYes: last.t };
  if (h > 6) return { k: "old", txt: "Sin confirmar " + ago(last.t), si, no, lastYes: last.t };
  return { k: "ok", txt: (si ? "Confirmado " : "Publicado ") + ago(last.t), si, no, lastYes: last.t };
}
const ayLayer = L.layerGroup(); if (view.ay) ayLayer.addTo(map);
let ayFilter = "";
function contactLink(c) {
  const d = String(c || "").replace(/\D/g, "");
  if (d.length < 6) return "";
  if (/^09\d{8}$/.test(d)) return `<a class="c" href="https://wa.me/595${d.slice(1)}" target="_blank" rel="noopener">WhatsApp ${esc(c)}</a>`;
  return `<a class="c" href="tel:${esc(d)}">Llamar ${esc(c)}</a>`;
}
function puntoPopup(p) {
  const st = pState(p), f = BY_ID[p.barrio_id];
  return `<div class="pp"><h3>${esc(p.nombre)}</h3>
    ${p.es_responsable ? '<div class="by">Publicado por el propio lugar</div>' : ""}
    <div class="m">${f ? esc(nomB(f)) : "Gran Asunción"} · <span class="st ${st.k}">${esc(st.txt)}</span></div>
    <div class="tchips">${(p.tipos || []).map((k) => `<span class="tchip">${ico(k, 13, "#1e3a8a")}${esc((TK[k] || TK.otro).t)}</span>`).join("")}</div>
    ${p.detalle ? `<div style="margin-top:4px">${esc(p.detalle)}</div>` : ""}
    <div class="acts">${contactLink(p.contacto)}
      <button class="y" data-vote="1" data-id="${esc(p.id)}">Sigue activo</button><button class="n" data-vote="0" data-id="${esc(p.id)}">Ya no está</button></div>
    <div class="vmsg" id="vmsg"></div>
    ${st.si || st.no ? `<div class="m" style="margin:4px 0 0">${st.si} confirmaron · ${st.no} dijeron que no está (72 h)</div>` : ""}
  </div>`;
}
let openPuntoId = null;
function openPunto(id) {
  const p = PUNTOS.get(String(id)); if (!p) return;
  openPuntoId = String(id);
  L.popup({ maxWidth: 290, offset: [0, -30], autoPanPaddingTopLeft: [10, TOPPAD], autoPanPaddingBottomRight: [10, 90] })
    .setLatLng([p.lat, p.lng]).setContent(puntoPopup(p)).openOn(map);
}
map.on("popupclose", () => (openPuntoId = null));
$("#map").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-vote]"); if (!b) return;
  const id = b.dataset.id, activo = b.dataset.vote === "1", msg = $("#vmsg");
  const voted = ls.get("sb_votes", {});
  if (voted[id] && Date.now() - voted[id] < 600000) { msg.textContent = "Ya confirmaste este punto hace poco. ¡Gracias!"; return; }
  b.disabled = true; msg.textContent = "Enviando…";
  try {
    const v = await store.insertVoto({ punto_id: isNaN(+id) ? id : +id, device_id: deviceId, activo });
    voted[id] = Date.now(); ls.set("sb_votes", voted);
    addVoto({ ...v, device_id: deviceId }); renderAyuda();
    openPunto(id); setTimeout(() => { const m = $("#vmsg"); if (m) m.textContent = activo ? "¡Gracias por confirmar!" : "Gracias, lo marcamos como no disponible."; }, 30);
  } catch (er) { msg.textContent = er.message || "No se pudo enviar."; b.disabled = false; }
});
function refPoint() {
  const m = ls.get("sb_mine", null);
  if (m) return [m.lat, m.lng];
  const c = map.getCenter(); return [c.lat, c.lng];
}
function distM(a, b) {
  const R = 6371000, t = Math.PI / 180, dLa = (b[0] - a[0]) * t, dLo = (b[1] - a[1]) * t;
  const x = Math.sin(dLa / 2) ** 2 + Math.cos(a[0] * t) * Math.cos(b[0] * t) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
const fmtD = (m) => (m < 1000 ? "a " + Math.round(m / 50) * 50 + " m" : "a " + (m / 1000).toFixed(m < 10000 ? 1 : 0).replace(".", ",") + " km");
function renderAyuda() {
  ayLayer.clearLayers();
  const ps = [...PUNTOS.values()].map((p) => ({ p, st: pState(p) }));
  for (const { p, st } of ps) {
    if (st.k === "off") continue;
    const k = (p.tipos || [])[0] || "otro";
    L.marker([p.lat, p.lng], { icon: L.divIcon({ className: "", html: `<div class="ay-m ${st.k}">${ico(k)}</div>`, iconSize: [34, 34], iconAnchor: [17, 40] }), keyboard: true, title: p.nombre })
      .on("click", () => openPunto(p.id)).addTo(ayLayer);
  }
  // lista
  const present = TIPOS.filter((t) => ps.some(({ p, st }) => st.k !== "off" && (p.tipos || []).includes(t.k)));
  $("#ayFilter").innerHTML = present.length ? [`<button class="chip sm" data-f="" aria-pressed="${!ayFilter}">Todos</button>`,
    ...present.map((t) => `<button class="chip sm" data-f="${t.k}" aria-pressed="${ayFilter === t.k}">${esc(t.t)}</button>`)].join("") : "";
  const ref = refPoint(), rank = { ok: 0, old: 1, off: 2 };
  const list = ps.filter(({ p }) => !ayFilter || (p.tipos || []).includes(ayFilter))
    .map((x) => ({ ...x, d: distM(ref, [x.p.lat, x.p.lng]) }))
    .sort((a, b) => rank[a.st.k] - rank[b.st.k] || a.d - b.d);
  $("#ayList").innerHTML = list.map(({ p, st, d }) => `<li><button data-pid="${esc(p.id)}" style="${st.k === "off" ? "opacity:.55" : ""}">
      <span class="nm">${esc(p.nombre)}</span><span class="d">${fmtD(d)}</span>
      <span class="tchips">${(p.tipos || []).map((k) => `<span class="tchip">${ico(k, 13, "#1e3a8a")}${esc((TK[k] || TK.otro).t)}</span>`).join("")}</span>
      <span class="sub"><span class="st ${st.k}">${esc(st.txt)}</span>${p.detalle ? " · " + esc(p.detalle.slice(0, 80)) + (p.detalle.length > 80 ? "…" : "") : ""}</span></button></li>`).join("")
    || `<li style="padding:16px 2px;color:var(--mut)">Todavía no hay puntos cargados${ayFilter ? " de este tipo" : ""}. Si tu local o un vecino ofrece internet, carga o agua, ¡cargalo!</li>`;
}
$("#ayFilter").addEventListener("click", (e) => { const b = e.target.closest("[data-f]"); if (!b) return; ayFilter = b.dataset.f; renderAyuda(); });
$("#ayList").addEventListener("click", (e) => {
  const b = e.target.closest("[data-pid]"); if (!b) return;
  const p = PUNTOS.get(b.dataset.pid); closeSheets();
  map.setView([p.lat, p.lng], Math.max(map.getZoom(), 16)); setTimeout(() => openPunto(p.id), 300);
});
$("#openAyuda").addEventListener("click", () => { renderAyuda(); openSheet("#sheetAyuda"); });
const AYUDA_ON = C.PUNTOS_AYUDA !== false;
if (AYUDA_ON) {
  (document.getElementById("arbChip") || document.getElementById("ptsBtn")).insertAdjacentHTML("afterend", `<button class="capa" id="ayChip" aria-pressed="${view.ay}">Ayuda</button>`);
  $("#ayChip").addEventListener("click", (e) => {
    view.ay = !view.ay; e.currentTarget.setAttribute("aria-pressed", view.ay);
    view.ay ? ayLayer.addTo(map) : ayLayer.remove(); saveCapas();
  });
}
// íconos de las capas
{ const sv = (d) => `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const IC = { barBtn: sv('<path d="M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3z"/><path d="M9 3v15M15 6v15"/>'),
    ptsBtn: sv('<circle cx="6" cy="8" r="2.2" fill="currentColor"/><circle cx="16" cy="6" r="2.2" fill="currentColor"/><circle cx="11" cy="15" r="2.2" fill="currentColor"/><circle cx="18" cy="17" r="2.2" fill="currentColor"/>'),
    arbChip: sv('<path d="M12 22v-7"/><path d="M12 15c-4 0-7-2.5-7-6a7 7 0 0 1 14 0c0 3.5-3 6-7 6z"/>'),
    ayChip: sv('<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>') };
  for (const id in IC) { const b = document.getElementById(id); if (b) b.insertAdjacentHTML("afterbegin", IC[id]); } }
if (!AYUDA_ON) {
  $("#openAyuda").remove();
  $$('[data-dl^="puntos"]').forEach((b) => b.remove());
  // los realtime de puntos se ignoran sin dibujar nada
}
async function loadPuntos() {
  if (!AYUDA_ON) return;
  try { const { puntos, votos } = await store.loadPuntos(); PUNTOS.clear(); VOTOS.clear(); puntos.forEach(addPunto); votos.forEach(addVoto); renderAyuda(); }
  catch (e) { console.error(e); }
}
// formulario de punto
const pt = { tipos: new Set(), lat: null, lng: null };
$("#ptTipos").innerHTML = TIPOS.map((t) => `<button data-t="${t.k}" aria-pressed="false">${ico(t.k, 18, "currentColor")}${esc(t.t)}</button>`).join("");
$("#ptTipos").addEventListener("click", (e) => {
  const b = e.target.closest("[data-t]"); if (!b) return;
  pt.tipos.has(b.dataset.t) ? pt.tipos.delete(b.dataset.t) : pt.tipos.add(b.dataset.t);
  b.setAttribute("aria-pressed", pt.tipos.has(b.dataset.t));
});
const PICK_PUNTO = { sheet: "#sheetPunto", done: (c) => { pt.lat = c.lat; pt.lng = c.lng; paintPtLoc(); } };
function paintPtLoc() {
  if (pt.lat == null) { $("#ptLocTxt").textContent = "Marcá dónde está el lugar"; $("#ptLoc").style.outline = "none"; return; }
  const f = barrioAt(pt.lat, pt.lng);
  $("#ptLocTxt").innerHTML = (f ? "Barrio <b>" + esc(nomB(f)) + "</b>" : "Gran Asunción") + "<small>Ubicación marcada. Podés cambiarla.</small>";
  $("#ptLoc").style.outline = "2px solid " + COL.ok;
}
$("#openAddPunto").addEventListener("click", () => {
  $("#ptForm").hidden = false; $("#ptDone").hidden = true; $("#ptErr").textContent = "";
  openSheet("#sheetPunto");
});
$("#ptPick").addEventListener("click", () => startPick(pt.lat, pt.lng, "Mové el mapa hasta que el pin quede sobre el lugar.", PICK_PUNTO));
$("#ptGps").addEventListener("click", () => gpsPick($("#ptGps"), PICK_PUNTO, "Ubicación encontrada"));
$("#ptSend").addEventListener("click", async () => {
  const err = $("#ptErr"), nombre = $("#ptNombre").value.trim();
  if (!pt.tipos.size) return (err.textContent = "Elegí al menos una cosa que ofrecen.");
  if (nombre.length < 2) return (err.textContent = "Escribí el nombre del lugar.");
  if (pt.lat == null) return (err.textContent = "Marcá la ubicación del lugar.");
  err.textContent = ""; const b = $("#ptSend"); b.disabled = true; b.textContent = "Publicando…";
  const f = barrioAt(pt.lat, pt.lng);
  try {
    const saved = await store.insertPunto({ device_id: deviceId, nombre, tipos: [...pt.tipos], detalle: $("#ptDetalle").value.trim() || null,
      contacto: $("#ptContacto").value.trim() || null, es_responsable: $("#ptResp").checked,
      lat: Math.round(pt.lat * 1e5) / 1e5, lng: Math.round(pt.lng * 1e5) / 1e5, barrio_id: f ? f.properties.id : null });
    addPunto(saved); if (STATS && DEMO) STATS.puntos++; renderAyuda();
    $("#ptWa").href = "https://wa.me/?text=" + encodeURIComponent(nombre + " ofrece " + [...pt.tipos].map((k) => TK[k].t.toLowerCase()).join(", ") + ". Mirá el mapa: " + shareUrl);
    pt.tipos.clear(); pt.lat = pt.lng = null; $$("#ptTipos button").forEach((x) => x.setAttribute("aria-pressed", "false"));
    ["#ptNombre", "#ptDetalle", "#ptContacto"].forEach((s) => ($(s).value = "")); $("#ptResp").checked = false; paintPtLoc();
    $("#ptForm").hidden = true; $("#ptDone").hidden = false;
  } catch (e) { err.textContent = e.message || "No se pudo publicar."; }
  finally { b.disabled = false; b.textContent = "Publicar punto"; }
});

/* ---------- info útil ---------- */
function renderInfo() {
  const tel = (n) => String(n).replace(/[^0-9+]/g, "");
  const groups = (C.INFO || []).map((g) => `<h3>${esc(g.titulo)}</h3><ul>${g.items.map((it) => {
    const act = it.tel ? `<a href="tel:${esc(tel(it.tel))}">${esc(it.tel.length <= 4 ? it.tel : "Llamar")}</a>`
      : it.wa ? `<a class="wa2" href="https://wa.me/${esc(tel(it.wa))}" target="_blank" rel="noopener">WhatsApp</a>`
      : it.url && /^https:\/\//.test(it.url) ? `<a href="${esc(it.url)}" target="_blank" rel="noopener">Abrir</a>` : "";
    return `<li><span class="t">${esc(it.nombre)}${it.detalle ? `<small>${esc(it.detalle)}</small>` : ""}</span>${act}</li>`;
  }).join("")}</ul>`).join("");
  const tips = (C.CONSEJOS || []).length ? `<h3>Consejos durante el corte</h3><ul class="tips">${C.CONSEJOS.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : "";
  const about = `<div class="about"><b>Iniciativa ciudadana independiente</b>, no oficial. Reportes anónimos de vecinos, sin verificar. Código y datos abiertos. <b>Emergencias: 911.</b> <a href="terminos.html" target="_blank" rel="noopener">Términos y privacidad</a>${REPO ? ` · <a href="${esc(REPO)}" target="_blank" rel="noopener">Código abierto</a>` : ""}.</div>`;
  const arbol = C.ARBOLES_WA ? `<button class="btn arbol" id="arbolBtn"><svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true"><path d="M11 20v-6M11 14c-4 0-6-2.5-6-5.2C5 6 7.6 3 11 3s6 3 6 5.8C17 11.5 15 14 11 14z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg><span>¿Árbol caído? Avisá a la Municipalidad<small>Marcás el lugar y se abre WhatsApp con la ubicación</small></span></button>` : "";
  const nov = (C.NOVEDADES || []).slice(0, 2);
  const novs = nov.length ? `<div class="nov"><b>Novedades</b><ul>${nov.map((n) => `<li><span>${esc(n.fecha)}</span>${esc(n.texto)}</li>`).join("")}</ul>${REPO ? `<a href="${esc(REPO.replace(/\/$/, ""))}/blob/main/CHANGELOG.md" target="_blank" rel="noopener">Ver todas las actualizaciones</a>` : ""}</div>` : "";
  $("#infoBody").innerHTML = about + novs + arbol + groups + tips + (C.INFO_VERIFICADO ? `<p class="upd">Números verificados el ${esc(C.INFO_VERIFICADO)}. Si algo cambió, avisá a quien administra este mapa.</p>` : "");
}
renderInfo();
const PICK_ARBOL = { sheet: "#sheetInfo", done: (c) => {
  const f = barrioAt(c.lat, c.lng);
  const txt = `Hola, quiero reportar un árbol caído${f ? " en el barrio " + nomB(f) : ""}. Ubicación: https://maps.google.com/?q=${c.lat.toFixed(5)},${c.lng.toFixed(5)} (enviado desde ${C.SITIO_URL})`;
  const url = "https://wa.me/" + String(C.ARBOLES_WA).replace(/\D/g, "") + "?text=" + encodeURIComponent(txt);
  const w = window.open(url, "_blank", "noopener"); if (!w) location.href = url;
} };
$("#infoBody").addEventListener("click", (e) => {
  if (!e.target.closest("#arbolBtn")) return;
  const m = ls.get("sb_mine", null);
  startPick(m ? m.lat : null, m ? m.lng : null, "Mové el mapa hasta que el pin quede sobre el árbol caído y confirmá.", PICK_ARBOL);
});
$("#openInfo").addEventListener("click", () => openSheet("#sheetInfo"));

/* ---------- contador del corte ---------- */
function renderClock() {
  if (!CORTE || Date.now() < CORTE) return;
  $("#clock").hidden = false;
  $("#clockH").textContent = Math.floor((Date.now() - CORTE) / 3.6e6) + " h";
}
const shareUrl = C.SITIO_URL || (location.protocol.startsWith("http") ? location.href.split("#")[0] : "");
$("#waBtn").href = "https://wa.me/?text=" + encodeURIComponent((C.TEXTO_COMPARTIR || "") + " " + shareUrl);

/* ---------- datos abiertos: descargas ---------- */
const COLS = "id," + RCOLS;
async function fetchAll() {
  if (DEMO) return Demo.all();
  const out = [];
  for (let from = 0; from < 500000; from += 1000) {
    const { data, error } = await sb.from("reportes").select(COLS).order("created_at", { ascending: true }).range(from, from + 999);
    if (error) throw error;
    out.push(...data);
    $("#dlMsg").textContent = "Descargando… " + out.length.toLocaleString("es-PY") + " reportes";
    if (data.length < 1000) break;
  }
  return out;
}
const yn = (b) => (b == null ? "" : b ? "si" : "no");
const localIso = (iso) => { const d = new Date(iso), p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
// pseudónimo estable por dispositivo: permite contar reportes únicos sin exponer el id original
const pseudo = (id) => { let h = 2166136261; for (const c of String(id)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return "r" + (h >>> 0).toString(36); };
function csv(rows) {
  const cell = (v) => { let s = v == null ? "" : String(v);
    // texto que empieza con = + - @ (o tab/CR) Excel lo ejecuta como fórmula: se antepone una comilla. Los números negativos (lat/lng) quedan igual.
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
    return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  // punto y coma + BOM: Excel en español lo abre directo con acentos correctos
  return "﻿" + rows.map((r) => r.map(cell).join(";")).join("\r\n");
}
function save(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
const stamp = () => localIso(new Date().toISOString()).replace(/[: ]/g, "-").slice(0, 16);
function reportRow(r) {
  const f = BY_ID[r.barrio_id];
  return { fecha_hora: localIso(r.created_at), barrio_codigo: r.barrio_id || "", ciudad: f ? f.properties.ciudad || "Asunción" : "", barrio: f ? f.properties.nombre : "Fuera de las ciudades del mapa",
    lat: r.lat, lng: r.lng, luz: yn(r.luz), arbol_caido: r.arbol == null ? "" : (ARB[r.arbol] || "").toLowerCase(), foto_arbol: r.foto ? fotoUrl(r.foto) : "", situacion_luz: r.luz ? "con luz" : r.recorte ? "volvió y se cortó otra vez" : r.sin_luz_desde ? "sin luz desde el corte general" : "sin luz",
    horas_sin_luz: r.sin_luz_desde && !r.luz ? Math.max(0, Math.round((new Date(r.created_at) - new Date(r.sin_luz_desde)) / 3.6e6)) : "", agua: yn(r.agua), senal: LVL[lvl(r)], operadora: r.operadora || "", reportante: pseudo(r.device_id) };
}
function barrioRow(f) {
  const a = AGG[f.properties.id], v = value(a), p = f.properties;
  const o = {};
  for (const op of OPS) { const x = a.ops[op], k = op.toLowerCase(); o[k + "_buena"] = x ? x.l[2] : 0; o[k + "_va_y_viene"] = x ? x.l[1] : 0; o[k + "_sin_senal"] = x ? x.l[0] : 0; }
  return { barrio_codigo: p.id, ciudad: p.ciudad || "Asunción", barrio: p.nombre, poblacion_2022: p.pob ?? "", viviendas_2022: p.viv ?? "", reportes: a.n,
    pct_sin_luz: a.n ? Math.round((a.luz0 / a.n) * 100) : "", sin_luz_desde_el_corte: a.hrs.length, volvio_y_se_corto: a.rec, pct_sin_agua: a.n ? Math.round((a.agua0 / a.n) * 100) : "",
    pct_sin_senal: a.n ? Math.round((a.sen0 / a.n) * 100) : "", pct_senal_va_y_viene: a.n ? Math.round((a.sen1 / a.n) * 100) : "", indice_critico: a.n ? Math.round(a.crit * 100) : "",
    estado: a.n < MIN ? "sin datos suficientes" : a.crit >= 0.6 ? "rojo" : a.crit >= 0.3 ? "amarillo" : "verde",
    ultimo_reporte: a.last ? localIso(a.last) : "", ventana_horas: view.hours, ...o };
}
const toTable = (objs) => (objs.length ? [Object.keys(objs[0]), ...objs.map((o) => Object.values(o))] : [["sin datos"]]);
$("#open").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-dl]"); if (!b) return;
  const msg = $("#dlMsg"); msg.textContent = "Preparando…";
  try {
    const k = b.dataset.dl;
    if (k === "barrios-csv") {
      AGG = aggregate();
      save(`semaforo-barrios-${perShort().replace(" ", "")}-${stamp()}.csv`, csv(toTable(FEATS.map(barrioRow))), "text/csv;charset=utf-8");
    } else if (k === "barrios-geojson") {
      AGG = aggregate();
      const fc = { type: "FeatureCollection", features: FEATS.map((f) => ({ type: "Feature", properties: barrioRow(f), geometry: f.geometry })) };
      save(`semaforo-barrios-${perShort().replace(" ", "")}-${stamp()}.geojson`, JSON.stringify(fc), "application/geo+json");
    } else if (k === "arboles-csv") {
      const rows = arbolCells().sort((a, b) => b.max - a.max || b.n - a.n).map((c) => ({ urgencia: ARB[c.max].toLowerCase(), lat: c.lat, lng: c.lng,
        barrio: BY_ID[c.barrio_id] ? nomB(BY_ID[c.barrio_id]) : "", vecinos_que_reportan: c.n,
        sobre_cables: c.lv[4], corta_el_paso: c.lv[3], ocupa_un_carril: c.lv[2], en_la_vereda: c.lv[1],
        ultimo_reporte: localIso(c.last), google_maps: `https://maps.google.com/?q=${c.lat},${c.lng}`, fotos: c.fotos.map(fotoUrl).filter(Boolean).join(" ") }));
      save(`arboles-caidos-${perShort().replace(" ", "")}-${stamp()}.csv`, csv(toTable(rows)), "text/csv;charset=utf-8");
    } else if (k === "cambios-csv") {
      const lbl = { volvio: "volvió", se_corto: "se cortó", mejoro: "mejoró", empeoro: "empeoró" };
      const rows = [...CAMBIOS].sort((a, b) => (a.created_at < b.created_at ? -1 : 1)).map((c) => ({ fecha_hora: localIso(c.created_at), barrio_codigo: c.barrio_id || "",
        barrio: BY_ID[c.barrio_id] ? nomB(BY_ID[c.barrio_id]) : "Fuera de las ciudades del mapa", servicio: c.servicio === "senal" ? "señal" : c.servicio, cambio: lbl[c.cambio] || c.cambio }));
      save(`semaforo-cambios-24h-${stamp()}.csv`, csv(toTable(rows)), "text/csv;charset=utf-8");
    } else if (k.startsWith("puntos")) {
      const rows = [...PUNTOS.values()].map((p) => { const st = pState(p), f = BY_ID[p.barrio_id];
        return { id: p.id, nombre: p.nombre, ofrece: (p.tipos || []).map((x) => (TK[x] || TK.otro).t).join(", "), detalle: p.detalle || "", contacto: p.contacto || "",
          publicado_por_el_lugar: yn(p.es_responsable), barrio_codigo: p.barrio_id || "", barrio: f ? f.properties.nombre : "", lat: p.lat, lng: p.lng,
          creado: localIso(p.created_at), estado: { ok: "activo", old: "sin confirmar reciente", off: "no disponible" }[st.k],
          ultima_confirmacion: st.lastYes ? localIso(st.lastYes) : "", confirmaciones_72h: st.si, reportes_no_esta_72h: st.no }; });
      if (k === "puntos-csv") save(`semaforo-puntos-ayuda-${stamp()}.csv`, csv(toTable(rows)), "text/csv;charset=utf-8");
      else save(`semaforo-puntos-ayuda-${stamp()}.geojson`, JSON.stringify({ type: "FeatureCollection",
        features: rows.map((r) => ({ type: "Feature", properties: r, geometry: { type: "Point", coordinates: [r.lng, r.lat] } })) }), "application/geo+json");
    } else {
      const rows = (await fetchAll()).map(reportRow);
      if (k === "reportes-csv") save(`semaforo-reportes-${stamp()}.csv`, csv(toTable(rows)), "text/csv;charset=utf-8");
      else save(`semaforo-reportes-${stamp()}.geojson`, JSON.stringify({ type: "FeatureCollection",
        features: rows.map((r) => ({ type: "Feature", properties: r, geometry: { type: "Point", coordinates: [r.lng, r.lat] } })) }), "application/geo+json");
      msg.textContent = rows.length.toLocaleString("es-PY") + " reportes descargados.";
      return;
    }
    msg.textContent = "Descargado.";
  } catch (er) { console.error(er); msg.textContent = "No se pudo descargar. Revisá tu conexión."; }
});
if (REPO) $("#open").insertAdjacentHTML("beforeend", `<p class="api">Código abierto (MIT): <a href="${esc(REPO)}" target="_blank" rel="noopener">${esc(REPO.replace("https://", ""))}</a>. Cualquiera puede proponer mejoras.</p>`);
if (!DEMO) {
  $("#api").innerHTML = `API pública (JSON, sin registro): <code>${esc(C.SUPABASE_URL)}/rest/v1/ultimos?select=*</code> con el encabezado <code>apikey</code> = la clave pública del proyecto. Más detalles en TECNICO.md del repositorio.`;
}

/* ---------- modo prueba ---------- */
if (DEMO) {
  $("#demo").classList.add("show");
  $("#demoSeed").addEventListener("click", () => {
    const list = Demo.all().filter((r) => !String(r.device_id).startsWith("ejemplo-"));
    let k = 0;
    for (const f of FEATS) {
      const sev = Math.random(); // cada barrio con su propia gravedad
      const n = Math.floor(Math.random() * 9);
      const [w, s, e, nn] = f._bb;
      for (let i = 0; i < n; i++) {
        let lat, lng, tries = 0;
        do { lat = s + Math.random() * (nn - s); lng = w + Math.random() * (e - w); } while (barrioAt(lat, lng) !== f && ++tries < 40);
        if (tries >= 40) continue;
        const luz = Math.random() > sev, op = OPS[Math.floor(Math.random() * OPS.length)];
        list.push({ device_id: "ejemplo-" + k++, lat: +lat.toFixed(3), lng: +lng.toFixed(3), barrio_id: f.properties.id,
          luz, ...(() => { const rc = !luz && Math.random() < 0.25; return { recorte: rc, sin_luz_desde: !luz && !rc && CORTE ? CORTE.toISOString() : null }; })(), agua: Math.random() > sev * 0.8, ...(() => { const q = Math.random(), L = q < sev * 0.5 ? 0 : q < sev ? 1 : 2; return { senal: L > 0, senal_nivel: L }; })(), operadora: op, nota: null,
          created_at: new Date(Date.now() - Math.random() * 5 * 3600e3).toISOString() });
      }
    }
    const hist = [];
    for (const r of list.filter((x) => String(x.device_id).startsWith("ejemplo-")).slice(0, 220)) {
      if (ARBOL_ON) r.arbol = Math.random() < 0.82 ? 0 : 1 + Math.floor(Math.random() * 4);
      if (Math.random() < 0.55) {
        const t0 = new Date(r.created_at).getTime(), back = (1 + Math.random() * 10) * 3600e3;
        hist.push({ ...r, luz: !r.luz, created_at: new Date(t0 - back).toISOString() });
      }
    }
    list.push(...hist);
    ls.set(Demo.key, list); reports.clear(); list.forEach(upsert); render(); loadCambios(true);
    const now = Date.now(), iso = (h) => new Date(now - h * 3.6e6).toISOString();
    const ej = [
      ["Ejemplo · Bar de la esquina", ["internet", "carga"], "Starlink gratis, pedí la clave en caja.", -25.2865, -57.6105, 1, true],
      ["Ejemplo · Parroquia del barrio", ["agua", "carga", "bano"], "Agua potable para llevar, traé tu bidón.", -25.3005, -57.5920, 3, false],
      ["Ejemplo · Club vecinal", ["comida", "refugio"], "Olla popular al mediodía.", -25.3150, -57.6230, 8, false],
      ["Ejemplo · Farmacia de turno", ["carga"], "Enchufes en la vereda hasta las 20 h.", -25.2780, -57.5800, 30, true]
    ].map(([nombre, tipos, detalle, lat, lng, h, r], i) => ({ id: "ej" + i, device_id: "ejemplo-p" + i, nombre, tipos, detalle, contacto: null, es_responsable: r, lat, lng,
      barrio_id: (barrioAt(lat, lng) || { properties: {} }).properties.id || null, created_at: iso(h) }));
    ls.set(Demo.pk, [...ls.get(Demo.pk, []).filter((p) => !String(p.id).startsWith("ej")), ...ej]);
    ls.set(Demo.vk, [...ls.get(Demo.vk, []), { punto_id: "ej0", device_id: "ejemplo-v1", activo: true, created_at: iso(0.3) }]);
    loadPuntos(); loadStats();
  });
  // solo en modo prueba: muestra el aviso de «cambios en tu zona» para verlo
  $("#demo").insertAdjacentHTML("beforeend", '<button id="demoNudge">Ver aviso</button>');
  $("#demoNudge").addEventListener("click", () => {
    let mine = ls.get("sb_mine", null);
    if (!mine) {
      const f = FEATS.find((x) => x.properties.nombre === "Sajonia") || FEATS[0];
      const c = map.getCenter(), ring = (f.geometry.type === "Polygon" ? f.geometry.coordinates : f.geometry.coordinates[0])[0];
      mine = { device_id: deviceId, lat: ring[0][1], lng: ring[0][0], barrio_id: f.properties.id, luz: false, agua: true, senal: true, senal_nivel: 2,
        operadora: OPS[0], nota: null, sin_luz_desde: CORTE ? CORTE.toISOString() : null, recorte: false, created_at: new Date(Date.now() - 3600e3).toISOString() };
      ls.set("sb_mine", mine); upsert(mine); render(); updateDock();
    }
    const f = BY_ID[mine.barrio_id], zona = f ? "en " + nomB(f) : "cerca tuyo";
    closeSheets();
    $("#nudgeTxt").textContent = mine.luz ? `Vecinos ${zona} reportan cortes de luz. ¿Vos seguís con luz?` : `Vecinos ${zona} avisan que volvió la luz. ¿A vos también?`;
    $("#nudgeYes").textContent = mine.luz ? "Sí, tengo luz" : "Sí, volvió"; $("#nudgeYes").dataset.k = mine.luz ? "same" : "luz1";
    $("#nudgeNo").textContent = mine.luz ? "Se me cortó" : "No, sigo igual"; $("#nudgeNo").dataset.k = mine.luz ? "luz0" : "same";
    $("#nudgeMsg").textContent = ""; $("#nudge").classList.add("show");
  });
  $("#demoClear").addEventListener("click", () => { CAMBIOS = []; ls.set(Demo.key, []); ls.set(Demo.pk, []); ls.set(Demo.vk, []); ls.set("sb_mine", null); reports.clear(); PUNTOS.clear(); VOTOS.clear(); render(); renderAyuda(); loadStats(); updateDock(); });
}

/* ---------- arranque ---------- */
async function load() {
  try {
    const rows = await store.load();
    if (!DEMO) reports.clear();
    rows.forEach(upsert);
    lastLoad = Date.now(); loadErr = false;
    render();
  } catch (e) {
    console.error(e); loadErr = true; renderLive();
    // si la base no responde, reintenta con espera al azar (20–60 s) para no golpearla todos a la vez
    if (!lastLoad) setTimeout(load, 20000 + Math.random() * 40000);
  }
}
// límites de las ciudades (línea marcada) y su nombre con el mapa alejado
const ciudLayer = L.geoJSON(window.CIUDADES || { type: "FeatureCollection", features: [] }, {
  style: { color: "#1b1f24", weight: 2.2, opacity: 0.55, fill: false }, interactive: false,
}).addTo(map);
const ciudLabels = L.layerGroup((window.CIUDADES ? window.CIUDADES.features : []).map((f) =>
  L.tooltip({ permanent: true, direction: "center", className: "clabel", interactive: false }).setLatLng([f.properties.lat, f.properties.lng]).setContent(f.properties.nombre)));
// nombres de barrios: se crean solo con zoom ≥ 14 y solo los que están en pantalla (más liviano en celulares)
const conNombre = new Set();
function etiquetas() {
  const z = map.getZoom();
  if (z < 14) { if (!map.hasLayer(ciudLabels)) ciudLabels.addTo(map); }
  else if (map.hasLayer(ciudLabels)) ciudLabels.remove();
  if (z < 14) { conNombre.forEach((l) => l.unbindTooltip()); conNombre.clear(); return; }
  const vb = map.getBounds().pad(0.2);
  layer.eachLayer((l) => {
    const ver = vb.intersects(l.getBounds());
    if (ver && !conNombre.has(l)) { l.bindTooltip(l.feature.properties.nombre, { permanent: true, direction: "center", className: "blabel", interactive: false }); conNombre.add(l); }
    else if (!ver && conNombre.has(l)) { l.unbindTooltip(); conNombre.delete(l); }
  });
}
const zoomCls = () => { $("#map").classList.toggle("showlabels", map.getZoom() >= 14); etiquetas(); };
map.on("zoomend", zoomCls);
map.on("moveend", () => { if (map.getZoom() >= 14) etiquetas(); });
map.fitBounds(layer.getBounds(), { paddingTopLeft: [8, layout() + 8], paddingBottomRight: [8, 80] });
zoomCls();
render();
load().then(() => { if (!POLL) store.subscribe(); retryPending(); });
setTimeout(() => { if (!DEMO && !lastLoad) { slowLoad = true; renderLive(); } }, 12000);
// consulta de reportes nuevos: intervalo con variación al azar (para no pegarle todos juntos a la base)
// y que se espacia solo, hasta 5 min, si la base responde lento o con error
if (POLL) {
  const base = Math.max(30, C.POLL_SEGUNDOS || 60) * 1000;
  let espera = base;
  const ciclo = () => setTimeout(async () => {
    const t0 = Date.now(), fallos = pollFails;
    try { await pollNuevos(); } catch (e) {}
    const lento = Date.now() - t0 > 6000 || pollFails > fallos;
    espera = lento ? Math.min(espera * 2, 300000) : base;
    ciclo();
  }, espera * (0.85 + Math.random() * 0.3));
  ciclo();
}
loadPuntos(); loadStats();
// Ahorro de tráfico: con el canal en vivo funcionando, los datos llegan solos.
// Solo se recarga todo si el canal se cortó (cada 3 min) o como control cada 20 min.
let lastFull = Date.now();
setInterval(() => {
  if (DEMO || document.visibilityState !== "visible") return;
  const age = Date.now() - lastFull;
  if ((!live && !POLL && age > 3 * 60000) || age > 20 * 60000) { lastFull = Date.now(); load(); loadPuntos(); }
}, 60000);
setInterval(() => { if (document.visibilityState === "visible") loadStats(); }, 5 * 60000);
setInterval(() => { if (!DEMO && POLL && document.visibilityState === "visible") loadPuntos(); }, 5 * 60000);
renderClock(); setInterval(renderClock, 60000); updateDock();
// respaldo por si el canal en vivo se corta: recarga cada 2 minutos
setInterval(renderLive, 60000);
setInterval(() => { try { nudgeCheck(); } catch (e) {} }, 5 * 60000);
document.addEventListener("visibilitychange", () => {
  if (!DEMO && document.visibilityState === "visible" && Date.now() - lastFull > 10 * 60000) { lastFull = Date.now(); load(); loadPuntos(); loadStats(); }
});
/* ---------- contador anónimo de visitas (requiere supabase-parche-7.sql) ----------
   Al abrir: 1 registro. Mientras el mapa está en pantalla: 1 "ping" cada 5 min,
   para saber cuánta gente hay en simultáneo. Si falla, no pasa nada. */
(function () {
  if (DEMO || C.CONTAR_VISITAS === false || !sb) return;
  const sesion = (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
  let off = false;
  const enviar = (tipo) => {
    if (off) return;
    sb.from("visitas").insert({ device_id: deviceId, sesion, tipo, nuevo: tipo === "inicio" && PRIMERA_VISITA })
      .then(({ error, status }) => { if (error && (status === 404 || status === 401 || status === 403 || /visitas/.test(error.message || ""))) off = true; })
      .catch(() => {});
  };
  setTimeout(() => enviar("inicio"), 3000 + Math.random() * 4000);
  setInterval(() => { if (document.visibilityState === "visible") enviar("ping"); }, 5 * 60000);
})();
})();
