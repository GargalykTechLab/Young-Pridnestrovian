/* Юный Приднестровец — клиентская логика.
   Разметка и стили остаются в index.html без изменений. */
(() => {
"use strict";

const API_URL = (
  window.YP_API_URL ||
  document.querySelector('meta[name="yp-api"]')?.content ||
  "https://youngpmr.vasyagarga12.workers.dev"
).replace(/\/+$/, "");

const DIRS = ["Учёба", "Творчество", "Спорт", "Волонтёрство", "События"];
const DIR_META = {
  "Учёба":       { sub: "олимпиады, курсы",      ic: "book",  bg: "#e0e4ff", fg: "#3a40c4", t: "" },
  "Творчество":  { sub: "музыка, танцы, театр",  ic: "spark", bg: "#f8e3f0", fg: "#9a2a66", t: "t-creative" },
  "Спорт":       { sub: "секции, соревнования",  ic: "ball",  bg: "#dbe8ff", fg: "#1f4e9c", t: "t-sport" },
  "Волонтёрство":{ sub: "добрые дела",           ic: "heart", bg: "#e6f3e9", fg: "#1B8A3C", t: "t-vol" },
  "События":     { sub: "фестивали, форумы",     ic: "cal",   bg: "#fff3d4", fg: "#8a6500", t: "t-event" }
};
const ALIAS = {
  study: "Учёба", education: "Учёба", creative: "Творчество", creativity: "Творчество",
  sport: "Спорт", sports: "Спорт", volunteering: "Волонтёрство", volunteer: "Волонтёрство",
  events: "События", event: "События"
};
const BASE_CITIES = ["Тирасполь", "Бендеры", "Рыбница", "Дубоссары", "Слободзея", "Григориополь", "Каменка", "Днестровск"];
const AGES = [8, 10, 12, 14, 16];
const MS = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const MONTHS = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
const APP_STATUS = {
  new: ["Новая", "t-event"], viewed: ["Просмотрена", "t-sport"],
  done: ["Выполнена", "t-free"], rejected: ["Отклонена", "t-paid"]
};
const ORG_STATUS = {
  pending: ["На проверке", "t-warn"], approved: ["Подтверждена", "t-free"],
  rejected: ["Отклонена", "t-paid"], blocked: ["Заблокирована", "t-paid"]
};
const EVENT_STATUS = { published: "Опубликовано", draft: "Черновик", archived: "В архиве" };
function eventStatusTag(status) {
  const cls = { published: "t-free", draft: "t-warn", archived: "t-muted" }[status] || "t-muted";
  return `<span class="tag ${cls}">${esc(EVENT_STATUS[status] || status || "Без статуса")}</span>`;
}

const ACCESS_KEY = "yp_token";
const REFRESH_KEY = "yp_refresh";
const ROLE_KEY = "yp_role";
const NAME_KEY = "yp_name";
const PUBLIC_CACHE_KEY = "yp_public_cache";
const PUBLIC_CACHE_VERSION = 3;

const state = {
  q: "", dir: "", city: "", age: "", cost: "", orgCity: "", orgQ: "",
  ym: startOfMonth(new Date()), day: "",
  events: [], orgs: [], loadState: "idle", loadError: "", loadedAt: 0,
  currentEventId: "",
  me: null, meError: "", favs: new Set(), myApps: [], myOrg: null,
  orgEvents: [], orgApps: [], cabTab: "apps", cabEditId: null,
  admin: null, adminState: "idle", adminError: "", adminTab: "events",
  adminEditId: null, newCodes: [],
  pendingFocus: null,
  ready: false
};

/* ---------- basic helpers ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[c]));
const ic = n => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const asId = v => v === null || v === undefined ? "" : String(v);
const isTrue = v => v === true || v === 1 || /^(true|1|да|yes|free|бесплатно)$/i.test(String(v ?? "").trim());
const pad = n => String(n).padStart(2, "0");
const isEmail = v => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(v || ""));
const isCode = v => /^[A-HJ-NP-Z2-9]{8}$/.test(String(v || ""));
const normText = v => String(v ?? "").toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ").trim();

function startOfMonth(d) { return new Date(d.getFullYear(), d.getMonth(), 1); }
function todayUtc() { const n = new Date(); return Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()); }
function fmtIsoDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return isNaN(d) ? String(iso).slice(0, 10) : d.toLocaleDateString("ru-RU");
}
function dirName(d) {
  const k = String(d ?? "").trim().toLowerCase();
  return DIRS.find(x => x.toLowerCase() === k) || ALIAS[k] || String(d ?? "").trim() || "События";
}
function parseDate(s) {
  const v = String(s ?? "").trim();
  let m;
  if ((m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) {
    const y = +m[1], mo = +m[2], d = +m[3];
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d) return { y, m: mo, d };
    return null;
  }
  if ((m = v.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})/))) {
    const y = +m[3], mo = +m[2], d = +m[1];
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d) return { y, m: mo, d };
  }
  return null;
}
function timeOf(s) {
  const m = String(s ?? "").match(/(\d{1,2}):(\d{2})/);
  return m && +m[1] < 24 && +m[2] < 60 ? `${pad(+m[1])}:${m[2]}` : "";
}
function dateLine(e) {
  return (e._p ? `${e._p.d} ${MS[e._p.m - 1]} ${e._p.y}` : "Дата уточняется") + (e._t ? `, ${e._t}` : "");
}
function ageText(e) {
  const a = +e.age_min || 0, b = +e.age_max || 0;
  return a && b ? `${a}–${b} лет` : a ? `от ${a} лет` : b ? `до ${b} лет` : "";
}
function safeHref(url) {
  const u = String(url || "").trim();
  if (/^https?:\/\/[^\s]+$/i.test(u)) return u;
  if (/^[a-z0-9.-]+\.[a-z]{2,}(?:[/?#][^\s]*)?$/i.test(u)) return "https://" + u;
  return "";
}
function tgHref(v) {
  const s = String(v || "").trim();
  if (!s) return "";
  if (/^https:\/\/t\.me\/[A-Za-z0-9_]{3,}$/i.test(s)) return s;
  const clean = s.replace(/^@/, "").replace(/^t\.me\//i, "").replace(/^https?:\/\/t\.me\//i, "");
  return /^[A-Za-z0-9_]{3,}$/.test(clean) ? "https://t.me/" + clean : "";
}

function normEvent(e) {
  const id = asId(e.id ?? e._id);
  const p = parseDate(e.date);
  return {
    ...e,
    id,
    _id: id,
    title: String(e.title ?? "").trim() || "Без названия",
    _dir: dirName(e.dir),
    _free: isTrue(e.free),
    _verified: isTrue(e.verified),
    _status: String(e.status || "published").toLowerCase(),
    _p: p,
    _iso: p ? `${p.y}-${pad(p.m)}-${pad(p.d)}` : "",
    _ts: p ? Date.UTC(p.y, p.m - 1, p.d) : Number.POSITIVE_INFINITY,
    _t: timeOf(e.time)
  };
}
function normOrg(o) {
  return { ...o, id: asId(o.id), _verified: isTrue(o.verified) };
}
function sortEvents(arr) {
  return arr.slice().sort((a, b) => a._ts - b._ts || a._t.localeCompare(b._t) || a.title.localeCompare(b.title));
}
function cityList() {
  const set = new Set(BASE_CITIES);
  state.events.forEach(e => e.city && set.add(String(e.city)));
  state.orgs.forEach(o => o.city && set.add(String(o.city)));
  return [...set];
}
function cityOptions(current) {
  const cur = String(current || "").trim();
  const list = BASE_CITIES.slice();
  if (cur && !list.includes(cur)) list.unshift(cur);
  return `<option value="">Выберите город</option>` +
    list.map(c => `<option value="${esc(c)}"${c === cur ? " selected" : ""}>${esc(c)}</option>`).join("");
}
function setCitySelect(el, value) {
  if (!el) return;
  el.innerHTML = cityOptions(value);
  el.value = String(value || "");
}

/* Телефон всегда начинается с +373. */
const PHONE_PREFIX = "+373 ";
function phoneDigits(v) { return String(v || "").replace(/\D/g, ""); }
function isPhone(v) { return phoneDigits(v).length >= 8; }
function phoneTail(v) {
  let d = phoneDigits(v);
  if (d.startsWith("373")) d = d.slice(3);
  if (d.startsWith("0") && d.length > 8) d = d.slice(1);
  return d;
}
function normalizePhone(v) {
  const d = phoneTail(v);
  return d ? PHONE_PREFIX + d : "";
}
function bindPhone(input) {
  if (!input || input.dataset.phoneBound) return;
  input.dataset.phoneBound = "1";
  if (input.value && !input.value.startsWith("@")) input.value = normalizePhone(input.value);
  input.addEventListener("focus", () => {
    if (!input.value) input.value = PHONE_PREFIX;
    const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : fn => setTimeout(fn, 0);
    raf(() => {
      try { input.setSelectionRange(input.value.length, input.value.length); } catch { /* не критично */ }
    });
  });
  input.addEventListener("input", () => {
    if (input.value.startsWith("@")) return;
    if (!input.value.startsWith(PHONE_PREFIX)) {
      input.value = PHONE_PREFIX + phoneTail(input.value);
    }
  });
  input.addEventListener("blur", () => {
    if (input.value.trim() === PHONE_PREFIX.trim()) { input.value = ""; return; }
    if (input.value.startsWith(PHONE_PREFIX)) {
      const tail = input.value.slice(PHONE_PREFIX.length).replace(/[^\d\s()-]/g, "").replace(/\s{2,}/g, " ").trim();
      input.value = tail ? PHONE_PREFIX + tail : "";
    }
  });
}
function bindPhones(root = document) {
  root.querySelectorAll('input[type="tel"]').forEach(bindPhone);
}
function fillCitySelects() {
  ["#aCity", "#uCity", "#oCity"].forEach(sel => {
    const el = $(sel);
    if (el && el.tagName === "SELECT" && !el.options.length) setCitySelect(el, "");
  });
}

/* ---------- controls ---------- */
let toastTimer = 0;
function announce(message) {
  let live = $("#yp-live");
  if (!live) {
    live = document.createElement("div");
    live.id = "yp-live";
    live.setAttribute("aria-live", "polite");
    live.setAttribute("aria-atomic", "true");
    live.style.cssText = "position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap";
    document.body.appendChild(live);
  }
  live.textContent = "";
  setTimeout(() => { live.textContent = message; }, 30);
  const toast = $("#yp-toast");
  if (toast) {
    toast.textContent = message;
    toast.classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("on"), 3200);
  }
}
function showMsg(sel, message, ok = false) {
  const el = typeof sel === "string" ? $(sel) : sel;
  if (!el) { announce(message); return; }
  el.className = ok ? "msg ok" : "msg";
  el.textContent = message;
}
async function withBusy(btn, fn) {
  if (!btn) return fn();
  const was = btn.disabled;
  btn.disabled = true;
  btn.setAttribute("aria-busy", "true");
  try { return await fn(); }
  finally {
    btn.disabled = was;
    btn.removeAttribute("aria-busy");
  }
}

/* ---------- session ---------- */
function getAccessToken() { try { return sessionStorage.getItem(ACCESS_KEY) || ""; } catch { return ""; } }
function getRefreshToken() { try { return localStorage.getItem(REFRESH_KEY) || ""; } catch { return ""; } }
function getRole() {
  try { return localStorage.getItem(ROLE_KEY) || sessionStorage.getItem(ROLE_KEY) || ""; } catch { return ""; }
}
function getName() {
  try { return localStorage.getItem(NAME_KEY) || sessionStorage.getItem(NAME_KEY) || ""; } catch { return ""; }
}
function hasSession() { return !!(getAccessToken() || getRefreshToken()); }
function storeSession(data) {
  try {
    if (data.token) sessionStorage.setItem(ACCESS_KEY, data.token);
    if (data.refreshToken) localStorage.setItem(REFRESH_KEY, data.refreshToken);
    const role = data.role || data.user?.role;
    const name = data.name || data.user?.name;
    if (role) { localStorage.setItem(ROLE_KEY, role); sessionStorage.setItem(ROLE_KEY, role); }
    if (name) { localStorage.setItem(NAME_KEY, name); sessionStorage.setItem(NAME_KEY, name); }
  } catch { /* storage may be disabled */ }
}
function clearSession() {
  try {
    [ACCESS_KEY, ROLE_KEY, NAME_KEY].forEach(k => sessionStorage.removeItem(k));
    [REFRESH_KEY, ROLE_KEY, NAME_KEY, "yp_token", "yp_isAdmin"].forEach(k => localStorage.removeItem(k));
  } catch { /* ignore */ }
}
function migrateLegacySession() {
  try {
    const legacy = localStorage.getItem("yp_token");
    if (legacy && !getAccessToken()) sessionStorage.setItem(ACCESS_KEY, legacy);
    localStorage.removeItem("yp_token");
    localStorage.removeItem("yp_isAdmin");
  } catch { /* ignore */ }
}
function resetUserState() {
  state.me = null;
  state.meError = "";
  state.favs = new Set();
  state.myApps = [];
  state.myOrg = null;
  state.orgEvents = [];
  state.orgApps = [];
  state.admin = null;
  state.adminState = "idle";
  state.adminError = "";
  state.newCodes = [];
  state.cabEditId = null;
  state.adminEditId = null;
}
function authUI() {
  const logged = hasSession();
  const role = getRole();
  const login = $("#loginBtn"), reg = $("#registerBtn"), cab = $("#cabBtn");
  if (!login || !reg || !cab) return;
  login.textContent = logged ? "Выйти" : "Войти";
  reg.hidden = logged;
  cab.hidden = !logged;
  cab.textContent = role === "admin" ? "Админка" : "Кабинет";
}

/* ---------- API ---------- */
function parseJsonSafe(text) {
  if (!text) return {};
  try { return JSON.parse(text); } catch { return {}; }
}
function statusMessage(status) {
  return ({
    400: "Проверьте заполненные поля.",
    401: "Нужно войти в аккаунт.",
    403: "Недостаточно прав.",
    404: "Не найдено.",
    409: "Такая запись уже существует.",
    413: "Слишком большой запрос.",
    429: "Слишком много попыток. Попробуйте позже.",
    500: "Ошибка сервера. Попробуйте позже."
  })[status] || `Ошибка ${status}`;
}

let refreshPromise = null;
async function requestRefresh(rt) {
  const res = await fetch(API_URL + "/api/auth/refresh", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept": "application/json" },
    body: JSON.stringify({ refreshToken: rt }),
    cache: "no-store",
    credentials: "omit"
  });
  return { res, data: parseJsonSafe(await res.text()) };
}

/* Возвращает "ok" — токен обновлён, "invalid" — сессия правда закончилась,
   "error" — сеть/сервер, сессию трогать нельзя. */
async function refreshSession() {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    const rt = getRefreshToken();
    if (!rt) return "invalid";
    try {
      let { res, data } = await requestRefresh(rt);
      if (res.ok && data.token) { storeSession(data); return "ok"; }

      if (res.status === 401 || res.status === 403) {
        /* Другая вкладка могла успеть обновить токен, пока шёл запрос. */
        const latest = getRefreshToken();
        if (latest && latest !== rt) {
          ({ res, data } = await requestRefresh(latest));
          if (res.ok && data.token) { storeSession(data); return "ok"; }
        }
        clearSession();
        authUI();
        return "invalid";
      }
      return "error";
    } catch {
      return "error";
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

async function api(path, opts = {}) {
  const { method = "GET", body, auth = false, retry = true, timeout = 15000 } = opts;
  const headers = { "Accept": "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const token = auth ? getAccessToken() : "";
  if (token) headers.Authorization = "Bearer " + token;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  let res;
  try {
    res = await fetch(API_URL + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
      cache: "no-store",
      credentials: "omit"
    });
  } catch (e) {
    if (e?.name === "AbortError") throw new Error("Сервер не ответил. Проверьте интернет и попробуйте ещё раз.");
    throw new Error("Не удалось связаться с сервером. Проверьте интернет.");
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 401 && auth && retry && getRefreshToken()) {
    const result = await refreshSession();
    if (result === "ok") return api(path, { ...opts, retry: false });
    if (result === "error") {
      throw new Error("Не удалось обновить сессию. Проверьте интернет — вход сохранён.");
    }
  }

  const data = parseJsonSafe(await res.text());
  if (!res.ok) {
    if (res.status === 401 && auth) { clearSession(); authUI(); }
    const err = new Error(data.error || statusMessage(res.status));
    err.status = res.status;
    err.code = data.code;
    /* Для 429 сервер присылает Retry-After — клиент ждёт столько секунд,
       чтобы не долбить Worker и D1 повторными запросами. */
    const retryAfter = Number(res.headers.get("Retry-After"));
    if (Number.isFinite(retryAfter) && retryAfter > 0) err.retryAfter = retryAfter;
    throw err;
  }
  return data;
}

/* ---------- data loading ---------- */
let publicPromise = null;
function restorePublicCache() {
  try {
    const raw = sessionStorage.getItem(PUBLIC_CACHE_KEY);
    if (!raw) return false;
    const cache = JSON.parse(raw);
    if (!cache || cache.v !== PUBLIC_CACHE_VERSION || !Array.isArray(cache.events) || Date.now() - cache.at > 10 * 60 * 1000) return false;
    state.events = cache.events.map(normEvent).filter(e => e.id);
    state.orgs = Array.isArray(cache.orgs) ? cache.orgs.map(normOrg).filter(o => o.id) : [];
    state.loadState = "ok";
    state.loadError = "";
    return true;
  } catch { return false; }
}
async function loadPublic(opts = {}) {
  const { showLoading = true } = opts;
  if (publicPromise) return publicPromise;
  if (showLoading) { state.loadState = "loading"; render(); }
  publicPromise = (async () => {
    const [ev, org] = await Promise.allSettled([
      api("/api/events"),
      api("/api/orgs")
    ]);
    if (ev.status === "fulfilled") {
      const list = Array.isArray(ev.value.events) ? ev.value.events : [];
      state.events = sortEvents(list.map(normEvent).filter(e => e._status === "published" && e.id));
      state.loadState = "ok";
      state.loadError = "";
    } else {
      state.loadState = "error";
      state.loadError = ev.reason?.message || "Не удалось загрузить события.";
    }
    state.orgs = org.status === "fulfilled"
      ? (Array.isArray(org.value.orgs) ? org.value.orgs.map(normOrg).filter(o => o.id) : [])
      : [];
    state.loadedAt = Date.now();
    try {
      sessionStorage.setItem(PUBLIC_CACHE_KEY, JSON.stringify({
        v: PUBLIC_CACHE_VERSION, at: Date.now(), events: state.events, orgs: state.orgs
      }));
    } catch { /* кэш не критичен */ }
  })();
  try { await publicPromise; }
  finally { publicPromise = null; }
  render();
}

let mePromise = null;
async function loadMe(rerender = true) {
  if (!hasSession()) {
    state.me = null;
    if (rerender) render();
    return;
  }
  if (mePromise) return mePromise;
  state.meError = "";
  mePromise = (async () => {
    try {
      const j = await api("/api/me", { auth: true });
      state.me = j.user || null;
      state.favs = new Set((Array.isArray(j.favorites) ? j.favorites : []).map(asId));
      state.myApps = Array.isArray(j.applications) ? j.applications : [];
      state.myOrg = j.org || null;
      state.orgEvents = (Array.isArray(j.orgEvents) ? j.orgEvents : []).map(normEvent);
      state.orgApps = Array.isArray(j.orgApplications) ? j.orgApplications : [];
      if (state.me?.role === "org" && !["orgEvents", "orgApps", "profile"].includes(state.cabTab)) state.cabTab = "orgEvents";
      if (state.me?.role === "youth" && !["apps", "favs", "profile"].includes(state.cabTab)) state.cabTab = "apps";
    } catch (e) {
      if (e.status === 401 || e.status === 403) {
        clearSession();
        resetUserState();
        state.me = null;
      } else {
        state.meError = e.message || "Не удалось загрузить профиль.";
      }
    } finally {
      authUI();
    }
  })();
  try { await mePromise; }
  finally { mePromise = null; }
  if (rerender) render();
}

let adminPromise = null;
async function loadAdmin() {
  if (getRole() !== "admin" || !hasSession()) return;
  if (adminPromise) return adminPromise;
  state.adminState = "loading";
  state.adminError = "";
  render();
  adminPromise = (async () => {
    try {
      state.admin = await api("/api/admin", { auth: true });
      state.adminState = "ok";
    } catch (e) {
      state.adminState = "error";
      state.adminError = e.message || "Не удалось загрузить панель.";
      if (e.status === 401 || e.status === 403) { clearSession(); resetUserState(); }
    } finally {
      authUI();
    }
  })();
  try { await adminPromise; }
  finally { adminPromise = null; }
  render();
}

/* ---------- reusable markup ---------- */
function stateNote(empty) {
  if (state.loadState === "loading" || state.loadState === "idle") return `<div class="note">Загружаем…</div>`;
  if (state.loadState === "error") {
    return `<div class="note">Не удалось загрузить данные${state.loadError ? `: ${esc(state.loadError)}` : ""}.<br><button class="btn" data-retry type="button">Обновить</button></div>`;
  }
  return `<div class="note">${empty}</div>`;
}
function tagsOf(e) {
  return `<div class="tags"><span class="tag ${(DIR_META[e._dir] || {}).t || ""}">${esc(e._dir)}</span><span class="tag ${e._free ? "t-free" : "t-paid"}">${e._free ? "Бесплатно" : "Платно"}</span></div>`;
}
function dateBadge(e) {
  const p = e._p;
  if (!p) return "";
  return `<span class="ev-date"><b>${p.d}</b><span>${MS[p.m - 1]}</span></span>`;
}
function card(e) {
  const m = DIR_META[e._dir] || {};
  const isFav = state.favs.has(e.id);
  const href = `#/event/${encodeURIComponent(e.id)}`;
  const where = [e.city, e._t].filter(Boolean).map(esc).join(" · ");
  return `<article class="ev" data-href="${href}">
    <div class="ev-media" style="background:linear-gradient(155deg,${m.bg || "#efe9df"},#fffdfa 135%)">
      ${dateBadge(e)}
      <button type="button" class="fav-ic${isFav ? " on" : ""}" data-fav="${esc(e.id)}" aria-label="${isFav ? "Убрать из избранного" : "В избранное"}" aria-pressed="${isFav ? "true" : "false"}">${ic("heart")}</button>
      <span class="ic-big" style="color:${m.fg || "var(--accent)"}">${ic(m.ic || "cal")}</span>
    </div>
    <div class="ev-body">
      <a class="ev-title" href="${href}"><h3>${esc(e.title)}</h3></a>
      <div class="meta">${ic("pin")}${where || esc(e.org || "Приднестровье")}</div>
      <div class="tags"><span class="tag ${m.t || ""}">${esc(e._dir)}</span><span class="tag ${e._free ? "t-free" : "t-paid"}">${e._free ? "Бесплатно" : "Платно"}</span></div>
      <div class="ev-foot"><span>${ageText(e) ? esc(ageText(e)) : "Возраст уточняется"}</span><span class="go">Подробнее ${ic("r")}</span></div>
    </div>
  </article>`;
}
function grid(arr, empty) {
  return arr.length ? `<div class="grid">${arr.map(card).join("")}</div>` : stateNote(empty);
}
function chips(key, items, allLabel) {
  const all = [["", allLabel], ...items];
  return `<div class="chips">${all.map(([v, l]) => `<button class="chip${String(state[key]) === String(v) ? " on" : ""}" data-f="${key}" data-v="${esc(v)}" type="button" aria-pressed="${String(state[key]) === String(v) ? "true" : "false"}">${esc(l)}</button>`).join("")}</div>`;
}
function syncFilterChips() {
  $$("[data-f]").forEach(b => {
    const on = String(state[b.dataset.f]) === String(b.dataset.v);
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", on ? "true" : "false");
  });
}
function filtered() {
  const q = normText(state.q);
  return state.events.filter(e => {
    if (state.dir && e._dir !== state.dir) return false;
    if (state.city && e.city !== state.city) return false;
    if (state.cost === "free" && !e._free) return false;
    if (state.cost === "paid" && e._free) return false;
    if (state.age) {
      const n = +state.age, a = +e.age_min || 0, b = +e.age_max || 99;
      if (n < a || n > b) return false;
    }
    if (!q) return true;
    const hay = normText([e.title, e.description, e.org, e.place, e.city, e._dir].join(" "));
    return q.split(" ").every(word => hay.includes(word));
  });
}

/* ---------- search URL ---------- */
function searchQueryString() {
  const p = new URLSearchParams();
  if (state.q) p.set("q", state.q);
  if (state.dir) p.set("dir", state.dir);
  if (state.city) p.set("city", state.city);
  if (state.age) p.set("age", state.age);
  if (state.cost) p.set("cost", state.cost);
  return p.toString();
}
function applySearchParams(params, hasQuery) {
  if (!hasQuery) {
    state.q = state.dir = state.city = state.age = state.cost = "";
    return;
  }
  state.q = params.get("q") || "";
  state.dir = params.get("dir") || "";
  state.city = params.get("city") || "";
  state.age = params.get("age") || "";
  state.cost = params.get("cost") || "";
}
function syncSearchUrl() {
  if (!location.hash.startsWith("#/search")) return;
  const qs = searchQueryString();
  const next = "#/search" + (qs ? "?" + qs : "");
  if (location.hash !== next) history.replaceState(null, "", next);
}
function goSearch({ q, reset = false } = {}) {
  if (q !== undefined) state.q = q;
  if (reset) state.dir = state.city = state.age = state.cost = "";
  const qs = searchQueryString();
  const next = "#/search" + (qs ? "?" + qs : "");
  if (location.hash === next) route();
  else location.hash = next;
}
function fillRes() {
  const res = $("#res");
  if (!res) return;
  const list = filtered();
  const hasFilter = !!(state.q || state.dir || state.city || state.age || state.cost);
  res.setAttribute("aria-live", "polite");
  res.setAttribute("aria-busy", state.loadState === "loading" ? "true" : "false");
  res.innerHTML = `<div class="res-hd"><h2>${state.loadState === "ok" ? "Найдено: " + list.length : "События"}</h2>${hasFilter ? `<button class="btn sm ghost" id="resetFilters" type="button">Сбросить фильтры</button>` : ""}</div>
    ${grid(list, "Ничего не найдено. Попробуйте изменить фильтры.")}`;
}

/* ---------- org filters ---------- */
function orgQueryString() {
  const p = new URLSearchParams();
  if (state.orgQ) p.set("q", state.orgQ);
  if (state.orgCity) p.set("city", state.orgCity);
  return p.toString();
}
function applyOrgParams(params, hasQuery) {
  if (!hasQuery) { state.orgQ = ""; state.orgCity = ""; return; }
  state.orgQ = params.get("q") || "";
  state.orgCity = params.get("city") || "";
}
function syncOrgUrl() {
  if (!location.hash.startsWith("#/orgs")) return;
  const qs = orgQueryString();
  const next = "#/orgs" + (qs ? "?" + qs : "");
  if (location.hash !== next) history.replaceState(null, "", next);
}
function filteredOrgs() {
  const q = normText(state.orgQ);
  return state.orgs.filter(o => {
    if (state.orgCity && o.city !== state.orgCity) return false;
    if (!q) return true;
    const hay = normText([o.name, o.type, o.city, o.description].join(" "));
    return q.split(" ").every(word => hay.includes(word));
  });
}
function orgCard(o) {
  const tg = tgHref(o.telegram), site = safeHref(o.site);
  const links = [
    o.phone ? `<a href="tel:${esc(String(o.phone).replace(/[^\d+]/g, ""))}">${esc(o.phone)}</a>` : "",
    tg ? `<a href="${esc(tg)}" target="_blank" rel="noopener">Telegram</a>` : "",
    site ? `<a href="${esc(site)}" target="_blank" rel="noopener">Сайт</a>` : ""
  ].filter(Boolean).join("");
  const initials = String(o.name || "").trim().split(/\s+/).slice(0, 2)
    .map(w => w.replace(/[«»"'()]/g, "").charAt(0)).filter(Boolean).join("").toUpperCase();
  return `<div class="ev org">
    <div class="org-top">
      <span class="org-ava" aria-hidden="true">${esc(initials || "О")}</span>
      <div>
        <h2>${esc(o.name)}${o._verified ? ic("check") : ""}</h2>
        <div class="meta">${esc([o.type || "Организация", o.city].filter(Boolean).join(" · "))}</div>
      </div>
    </div>
    ${o.description ? `<p>${esc(o.description)}</p>` : ""}
    ${links ? `<div class="org-links">${links}</div>` : ""}
  </div>`;
}
function fillOrgsList() {
  const box = $("#orgResults");
  if (!box) return;
  const list = filteredOrgs();
  box.innerHTML = list.length
    ? `<div class="grid">${list.map(orgCard).join("")}</div>`
    : (state.orgs.length ? `<div class="note">По вашему запросу организации не найдены.</div>` : stateNote("Организации пока не добавлены."));
}
function syncOrgChips() {
  $$("[data-org-city]").forEach(b => {
    const on = String(b.dataset.orgCity || "") === String(state.orgCity || "");
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", on ? "true" : "false");
  });
}

/* ---------- views ---------- */
function vHome() {
  const t0 = todayUtc();
  const near = state.events.filter(e => e._ts >= t0).slice(0, 6);
  const eventsCount = state.loadState === "ok" ? state.events.length : null;
  const orgsCount = state.loadState === "ok" ? state.orgs.length : null;
  const featured = near[0];
  const fm = featured ? (DIR_META[featured._dir] || {}) : {};
  return `<section class="hero" aria-labelledby="heroTitle">
    <div class="hero-grid">
      <div class="hero-copy">
        <span class="kicker"><i></i>Кружки, секции и события ПМР</span>
        <h1 id="heroTitle">Найди своё занятие рядом с домом</h1>
        <p>Бесплатные и недорогие кружки, секции, олимпиады и волонтёрские проекты в Тирасполе, Бендерах и по всей республике.</p>
        <div class="sb">${ic("search")}<input id="hq" placeholder="Робототехника, футбол, рисование…" value="${esc(state.q)}" aria-label="Найти занятие"><button class="btn" id="hgo" type="button">Найти</button></div>
        <div class="hero-chips">${DIRS.map(d => `<a href="#/search?dir=${encodeURIComponent(d)}">${d}</a>`).join("")}</div>
        ${eventsCount !== null ? `<div class="hero-meta"><span>${ic("cal")}${eventsCount} событий</span><span>${ic("org")}${orgsCount} организаций</span><span>${ic("pin")}Вся Приднестровская Молдавская Республика</span></div>` : ""}
      </div>
      ${featured ? `<a class="feature" href="#/event/${encodeURIComponent(featured.id)}">
        <div class="feature-media" style="background:linear-gradient(155deg,${fm.bg || "#efe9df"},#fffdfa 140%)">
          ${dateBadge(featured)}
          <span class="ic-big" style="color:${fm.fg || "var(--accent)"}">${ic(fm.ic || "cal")}</span>
        </div>
        <div class="feature-body">
          <h2 class="feature-title">${esc(featured.title)}</h2>
          <div class="meta">${ic("clock")}${esc(dateLine(featured))}</div>
          ${tagsOf(featured)}
        </div>
      </a>` : ""}
    </div>
  </section>

  <div class="sec-hd"><div><h2>Направления</h2><p>Выберите, что интересно — остальное сделает поиск.</p></div>
    <a class="btn sm ghost" href="#/search">Все события ${ic("r")}</a></div>
  <div class="dirs">${DIRS.map(d => {
    const m = DIR_META[d];
    return `<button class="dir" data-dir="${d}" type="button"><span class="ic" style="background:${m.bg};color:${m.fg}">${ic(m.ic)}</span><span><b>${d}</b><span>${m.sub}</span></span></button>`;
  }).join("")}</div>

  <div class="sec-hd"><div><h2>Ближайшие события</h2><p>Свободные места и открытая запись.</p></div>
    <a class="btn sm ghost" href="#/search">Смотреть все ${ic("r")}</a></div>
  ${grid(near, "Скоро здесь появятся события.")}

  <div class="sec-hd"><div><h2>Как это работает</h2><p>Три шага — и ребёнок уже записан.</p></div></div>
  <div class="steps">
    <div class="step"><div class="n">1</div><b>Найдите занятие</b><p>Выберите направление, город и возраст ребёнка или введите запрос в поиск.</p></div>
    <div class="step"><div class="n">2</div><b>Отправьте заявку</b><p>Нажмите «Записаться» на странице события и оставьте контакты для связи.</p></div>
    <div class="step"><div class="n">3</div><b>Ждите ответа</b><p>Организатор свяжется с вами, а статус заявки будет виден в личном кабинете.</p></div>
  </div>

  <section class="org-cta">
    <div><h3>Проводите занятия для детей?</h3><p>Зарегистрируйте организацию по коду от администратора, публикуйте кружки и события, получайте заявки от школьников — всё в одном кабинете.</p></div>
    <button class="btn" id="ctaOrgBtn" type="button">Стать организацией</button>
  </section>`;
}

function vSearch() {
  const activeCount = ["dir", "city", "age", "cost"].filter(k => state[k]).length;
  return `<h1>Поиск занятий и событий</h1>
    <p class="meta" style="margin:-6px 0 18px">Найдите кружок по названию, направлению, городу и возрасту ребёнка.</p>
    <div class="sl">
      <aside>
        <div class="sq">${ic("search")}<input id="sq" placeholder="Название, кружок, место" value="${esc(state.q)}" aria-label="Название занятия"></div>
        <details class="panel filter-panel" id="filterPanel"${activeCount ? " open" : ""}>
          <summary class="filter-summary"><span>Фильтры${activeCount ? ` · ${activeCount}` : ""}</span><span class="filter-chev" aria-hidden="true">⌄</span></summary>
          <div class="filter-body">
            <h2 class="filter-title">Фильтры</h2>
            <h3 class="sub">Направление</h3>${chips("dir", DIRS.map(d => [d, d]), "Все")}
            <h3 class="sub">Город</h3>${chips("city", cityList().map(c => [c, c]), "Все города")}
            <h3 class="sub">Возраст</h3>${chips("age", AGES.map(a => [a, a + " лет"]), "Любой возраст")}
            <h3 class="sub">Стоимость</h3>${chips("cost", [["free", "Бесплатные"], ["paid", "Платные"]], "Все")}
          </div>
        </details>
      </aside>
      <section id="res"></section>
    </div>`;
}

function vCal() {
  const y = state.ym.getFullYear(), m = state.ym.getMonth();
  const lead = (new Date(y, m, 1).getDay() + 6) % 7;
  const days = new Date(y, m + 1, 0).getDate();
  const has = new Set(state.events.map(e => e._iso).filter(Boolean));
  let c = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map(d => `<div class="w">${d}</div>`).join("");
  const prevDays = new Date(y, m, 0).getDate();
  for (let i = lead; i > 0; i--) c += `<div class="d o">${prevDays - i + 1}</div>`;
  for (let d = 1; d <= days; d++) {
    const iso = `${y}-${pad(m + 1)}-${pad(d)}`, h = has.has(iso);
    c += h
      ? `<button type="button" class="d h${state.day === iso ? " s" : ""}" data-day="${iso}" aria-label="${d} ${MONTHS[m]}: есть событие">${d}</button>`
      : `<div class="d">${d}</div>`;
  }
  const tail = (7 - (lead + days) % 7) % 7;
  for (let i = 1; i <= tail; i++) c += `<div class="d o">${i}</div>`;
  const list = state.events.filter(e => state.day ? e._iso === state.day : e._p && e._p.y === y && e._p.m === m + 1);
  const title = state.day ? `События ${+state.day.slice(8)} ${MS[+state.day.slice(5, 7) - 1]}` : "События месяца";
  return `<h1>Календарь</h1><div class="cl"><div class="cal"><div class="ch"><button type="button" class="sq2" data-m="-1" aria-label="Предыдущий месяц">${ic("cl")}</button><b>${MONTHS[m]} ${y}</b><button type="button" class="sq2" data-m="1" aria-label="Следующий месяц">${ic("cr")}</button></div>
    <div class="cg">${c}</div><div class="lgd">В этот день есть событие</div></div>
    <section><div class="res-hd"><h2>${title}</h2>${state.day ? `<button type="button" class="btn sm ghost" id="clearDay">Весь месяц</button>` : ""}</div>
    ${grid(list, "В этом месяце событий пока нет.")}</section></div>`;
}

function vOrgs() {
  const cities = [...new Set(state.orgs.map(o => o.city).filter(Boolean))];
  const filters = state.orgs.length ? `<div class="panel" style="margin-top:0">
    <div class="sq" style="margin-bottom:12px">${ic("search")}<input id="orgSearch" placeholder="Поиск организации по названию или направлению" value="${esc(state.orgQ)}" aria-label="Поиск организации"></div>
    ${cities.length > 1 ? `<div class="chips"><button type="button" class="chip${!state.orgCity ? " on" : ""}" data-org-city="" aria-pressed="${!state.orgCity ? "true" : "false"}">Все города</button>${cities.map(c => `<button type="button" class="chip${state.orgCity === c ? " on" : ""}" data-org-city="${esc(c)}" aria-pressed="${state.orgCity === c ? "true" : "false"}">${esc(c)}</button>`).join("")}</div>` : ""}
  </div>` : "";
  const list = filteredOrgs();
  const body = list.length
    ? `<div class="grid">${list.map(orgCard).join("")}</div>`
    : (state.orgs.length ? `<div class="note">По вашему запросу организации не найдены.</div>` : stateNote("Организации пока не добавлены."));
  return `<h1>Организации</h1>
    <p class="meta" style="margin:-6px 0 18px">Школы, клубы и отряды, которые проводят занятия для школьников.</p>
    ${filters}<div id="orgResults">${body}</div>`;
}

function vEvent(e) {
  const where = [e.city, e.place].filter(Boolean).map(esc).join(", ") || "Уточняется";
  const isFav = state.favs.has(e.id);
  const row = (i, t, v) => `<div class="row">${ic(i)}<div><b>${t}</b><span>${v}</span></div></div>`;
  return `<button class="back" data-back type="button">${ic("l")}Назад</button>
    <section class="dh">
      <div class="dh-top">${dateBadge(e)}${tagsOf(e)}</div>
      <h1>${esc(e.title)}</h1>
      ${e.org ? `<p>${esc(e.org)}</p>` : ""}
      <div class="dh-acts">
        <button class="btn ghost sm" data-fav="${esc(e.id)}" type="button" aria-pressed="${isFav ? "true" : "false"}">${ic("heart")} ${isFav ? "В избранном" : "Сохранить"}</button>
        <button class="btn ghost sm" id="shareEvent" type="button">${ic("share")} Поделиться</button>
      </div>
    </section>
    <div class="dc">
      <div class="box"><h2>О занятии</h2>${row("cal", "Когда", esc(dateLine(e)))}${row("pin", "Где", where)}
        ${ageText(e) ? row("user", "Возраст", esc(ageText(e))) : ""}${row("info", "Условия", e.description ? esc(e.description) : "Подробности уточняйте через платформу.")}</div>
      <div class="safe"><h3>${ic("lock")}Безопасная запись</h3><p>Личные данные видны только организатору. ${e._verified ? "Информация проверена модератором." : "Перед записью уточните детали у организатора."}</p>
        <button class="btn" data-apply type="button">Записаться на событие</button>
        <p class="field-help">Это заявка, а не оплата. Организатор свяжется с вами.</p></div>
    </div>`;
}

function vEventMissing() {
  if (state.loadState === "loading" || state.loadState === "idle") return stateNote("");
  return `<button class="back" data-back type="button">${ic("l")}Назад</button><div class="note">Такого события нет. Возможно, оно уже закрыто.<br><a class="btn" href="#/search">Все события</a></div>`;
}

function eventForm(prefix, ev = {}) {
  const isFree = ev.free === undefined ? true : isTrue(ev.free);
  const st = ev.status || "published";
  return `<div class="fgrid">
    <div class="field full"><label for="${prefix}Title">Название события или кружка *</label><input id="${prefix}Title" value="${esc(ev.title || "")}" placeholder="Например: Робототехника для начинающих" maxlength="160"></div>
    <div class="field"><label for="${prefix}Dir">Направление</label><select id="${prefix}Dir">${DIRS.map(d => `<option${dirName(ev.dir) === d ? " selected" : ""}>${d}</option>`).join("")}</select></div>
    <div class="field"><label for="${prefix}City">Город</label><select id="${prefix}City">${cityOptions(ev.city || (state.myOrg?.city || ""))}</select></div>
    <div class="field"><label for="${prefix}Date">Дата (ГГГГ-ММ-ДД)</label><input id="${prefix}Date" type="date" value="${esc(ev.date || "")}"></div>
    <div class="field"><label for="${prefix}Time">Время</label><input id="${prefix}Time" type="time" value="${esc(ev.time || "")}"></div>
    <div class="field"><label for="${prefix}AgeMin">Возраст от</label><input id="${prefix}AgeMin" type="number" min="4" max="25" value="${esc(ev.age_min || "")}"></div>
    <div class="field"><label for="${prefix}AgeMax">Возраст до</label><input id="${prefix}AgeMax" type="number" min="4" max="25" value="${esc(ev.age_max || "")}"></div>
    <div class="field"><label for="${prefix}Place">Адрес / место проведения</label><input id="${prefix}Place" value="${esc(ev.place || "")}" placeholder="Улица, кабинет, ДК" maxlength="200"></div>
    <div class="field"><label for="${prefix}Status">Статус</label><select id="${prefix}Status">
      <option value="published"${st === "published" ? " selected" : ""}>Опубликовано</option>
      <option value="draft"${st === "draft" ? " selected" : ""}>Черновик</option>
      <option value="archived"${st === "archived" ? " selected" : ""}>В архиве</option>
    </select></div>
    ${prefix === "admEv" ? `<div class="field full"><label for="${prefix}Org">Организатор</label><input id="${prefix}Org" value="${esc(ev.org || "")}" placeholder="Название организации" maxlength="120"></div>` : ""}
    <div class="field full"><label for="${prefix}Desc">Описание и условия</label><textarea id="${prefix}Desc" rows="3" placeholder="Расскажите о программе, расписании и требованиях" maxlength="4000">${esc(ev.description || "")}</textarea></div>
    <label class="chk full"><input id="${prefix}Free" type="checkbox"${isFree ? " checked" : ""}> Бесплатное участие</label>
  </div>`;
}

/* ---------- cabinet ---------- */
function vCabinet() {
  if (!hasSession()) {
    return `<section class="panel"><h1>Личный кабинет</h1><p>Войдите или зарегистрируйтесь, чтобы управлять заявками и избранным.</p><div class="acts" style="max-width:340px"><button class="btn" id="cabLogin" type="button">Войти</button><button class="btn ghost" id="cabReg" type="button">Регистрация</button></div></section>`;
  }
  if (getRole() === "admin") return "";
  if (!state.me) {
    return state.meError
      ? `<div class="note">${esc(state.meError)}<br><button class="btn" id="cabRetry" type="button">Повторить</button></div>`
      : `<div class="note">Загружаем профиль…</div>`;
  }

  const isOrg = state.me.role === "org";
  const tabs = isOrg
    ? [["orgEvents", `Мои события (${state.orgEvents.length})`], ["orgApps", `Заявки (${state.orgApps.length})`], ["profile", "Профиль и пароль"]]
    : [["apps", `Мои заявки (${state.myApps.length})`], ["favs", `Избранное (${state.favs.size})`], ["profile", "Профиль и пароль"]];

  let body = "";
  if (isOrg && state.myOrg) {
    const [stLbl] = ORG_STATUS[state.myOrg.status] || ORG_STATUS.pending;
    const bannerClass = state.myOrg.status === "approved" ? "ok" : state.myOrg.status === "pending" ? "warn" : "err";
    const bannerText = state.myOrg.status === "approved"
      ? "Организация подтверждена. Вы можете публиковать кружки и события на сайте."
      : state.myOrg.status === "pending"
        ? "Организация ожидает подтверждения администратором. После проверки откроется публикация событий."
        : `Статус организации: ${stLbl}. Обратитесь к администратору.`;
    body += `<div class="banner ${bannerClass}">${esc(bannerText)}</div>`;
  }

  if (state.cabTab === "apps") {
    body += state.myApps.length ? `<div class="item-list">${state.myApps.map(a => {
      const [lbl, cls] = APP_STATUS[a.status] || APP_STATUS.new;
      return `<div class="item"><div class="item-main"><b>${esc(a.eventTitle || "Заявка")}</b>
        <div class="meta">${esc(fmtIsoDate(a.createdAt))}${a.message ? " · " + esc(a.message) : ""}</div></div>
        <div class="tags"><span class="tag ${cls}">${lbl}</span></div></div>`;
    }).join("")}</div>` : `<div class="note">Вы ещё не отправляли заявок. Выберите интересное событие в разделе «Поиск»!</div>`;
  } else if (state.cabTab === "favs") {
    const favEvents = state.events.filter(e => state.favs.has(e.id));
    body += grid(favEvents, "В избранном пока пусто. Нажимайте на сердечко на карточках событий.");
  } else if (state.cabTab === "orgEvents") {
    const approved = state.myOrg && state.myOrg.status === "approved";
    const editing = state.orgEvents.find(e => e.id === state.cabEditId) || {};
    body += state.orgEvents.length ? `<div class="item-list">${state.orgEvents.map(e => `<div class="item">
      <div class="item-main">
        <div class="tags" style="margin-bottom:6px">${eventStatusTag(e._status)}</div>
        <b>${esc(e.title)}</b>
        <div class="meta">${esc(e._dir)} · ${esc(e.city)} · ${esc(e.date || "без даты")}</div></div>
      <div class="item-acts">
        <button class="btn sm ghost" data-org-edit="${esc(e.id)}" type="button">Изменить</button>
        <button class="btn sm danger" data-org-del="${esc(e.id)}" type="button">Удалить</button>
      </div></div>`).join("")}</div>` : `<div class="note">У вашей организации пока нет событий.${approved ? " Добавьте первое — форма ниже." : ""}</div>`;
    if (approved) {
      body += `<details class="acc" id="orgEvForm"${state.cabEditId ? " open" : ""}>
        <summary>${state.cabEditId ? "Редактировать событие" : "Добавить новое событие"}</summary>
        <div class="acc-body">
          ${eventForm("orgEv", editing)}
          <div class="msg" id="orgEvMsg" role="status"></div>
          <div class="acts" style="max-width:440px"><button class="btn" id="orgEvSave" type="button">${state.cabEditId ? "Сохранить изменения" : "Опубликовать событие"}</button>
          ${state.cabEditId ? `<button class="btn ghost" id="orgEvCancel" type="button">Отмена</button>` : ""}</div>
        </div>
      </details>`;
    }
  } else if (state.cabTab === "orgApps") {
    body += state.orgApps.length ? `<div class="item-list">${state.orgApps.map(a => {
      const [lbl, cls] = APP_STATUS[a.status] || APP_STATUS.new;
      return `<div class="item"><div class="item-main"><b>${esc(a.name)} — ${esc(a.eventTitle || "Событие")}</b>
        <div class="meta">Тел: ${esc(a.phone)}${a.age ? " · Возраст: " + esc(a.age) : ""}${a.city ? " · " + esc(a.city) : ""}</div>
        ${a.message ? `<p style="font-size:.9rem;margin-top:4px">${esc(a.message)}</p>` : ""}</div>
        <div class="item-acts"><span class="tag ${cls}">${lbl}</span>
          <select data-org-app-st="${esc(a.id)}" aria-label="Статус заявки" style="padding:7px 10px;border-radius:10px;border:1px solid var(--line)">
            <option value="new"${a.status === "new" ? " selected" : ""}>Новая</option>
            <option value="viewed"${a.status === "viewed" ? " selected" : ""}>Просмотрена</option>
            <option value="done"${a.status === "done" ? " selected" : ""}>Выполнена</option>
            <option value="rejected"${a.status === "rejected" ? " selected" : ""}>Отклонена</option>
          </select>
        </div></div>`;
    }).join("")}</div>` : `<div class="note">Заявок от участников пока нет.</div>`;
  } else if (state.cabTab === "profile") {
    const o = state.myOrg || {};
    body += `<div class="panel"><h2>Данные профиля</h2><div class="fgrid">
      <div class="field"><label for="profName">${isOrg ? "Название организации" : "Имя"}</label><input id="profName" value="${esc(state.me.name || "")}" maxlength="120"></div>
      <div class="field"><label for="profCity">Город</label><select id="profCity">${cityOptions(state.me.city)}</select></div>
      ${isOrg ? `
        <div class="field"><label for="profPhone">Телефон</label><input id="profPhone" type="tel" inputmode="tel" value="${esc(o.phone || "")}" maxlength="20" placeholder="+373 60 000 000"></div>
        <div class="field"><label for="profTg">Telegram</label><input id="profTg" value="${esc(o.telegram || "")}" maxlength="100"></div>
        <div class="field full"><label for="profSite">Сайт</label><input id="profSite" value="${esc(o.site || "")}" placeholder="https://..." maxlength="300"></div>
        <div class="field full"><label for="profDesc">Описание</label><textarea id="profDesc" rows="3" maxlength="2000">${esc(o.description || "")}</textarea></div>
      ` : ""}
    </div><div class="msg" id="profMsg" role="status"></div>
    <div class="acts" style="max-width:260px"><button class="btn" id="profSave" type="button">Сохранить профиль</button></div></div>
    <div class="panel"><h2>Безопасность</h2>
      ${state.me.provider === "telegram" ? `
      <p class="field-help" style="margin:0 0 4px">Вы входите через Telegram. Номер телефона подтверждён самим Telegram, пароль не нужен.</p>
      <p class="field-help" style="margin:0">${esc(state.me.phone || "")}${state.me.telegram ? " · @" + esc(state.me.telegram) : ""}</p>` : `
      <p class="field-help" style="margin:0 0 12px">${state.me.provider === "google"
        ? "Вы входите через Google. Пароль не обязателен, но можно задать его как запасной способ входа."
        : "Смените пароль, если он мог стать известен другим. После смены вход на других устройствах завершится, а на этом — сохранится."}</p>
      <div class="fgrid">
        ${state.me.provider === "google" ? "" : `<div class="field full"><label for="curPass">Текущий пароль</label><input id="curPass" type="password" autocomplete="current-password"></div>`}
        <div class="field"><label for="newPass">Новый пароль</label><input id="newPass" type="password" autocomplete="new-password" minlength="8" placeholder="Минимум 8 символов"></div>
        <div class="field"><label for="newPass2">Повторите новый пароль</label><input id="newPass2" type="password" autocomplete="new-password" minlength="8"></div>
      </div>
      <div class="msg" id="passMsg" role="status"></div>
      <div class="acts" style="max-width:260px"><button class="btn" id="passSave" type="button">Сменить пароль</button></div>`}
    </div>`;
  }

  const initials = String(state.me.name || "Личный кабинет").trim().split(/\s+/).slice(0, 2)
    .map(w => w.replace(/[«»"'()]/g, "").charAt(0)).filter(Boolean).join("").toUpperCase() || "Я";
  return `<div class="cab-head">
      <span class="cab-ava" aria-hidden="true">${esc(initials)}</span>
      <div>
        <h1>${esc(state.me.name || "Личный кабинет")}</h1>
        <div class="cab-sub">${esc(state.me.provider === "telegram"
          ? [state.me.phone, state.me.telegram ? "@" + state.me.telegram : ""].filter(Boolean).join(" · ") || "Telegram"
          : state.me.email || "")} · ${isOrg ? "Аккаунт организации" : "Аккаунт участника"}</div>
      </div>
    </div>
    <div class="subtabs">${tabs.map(([k, l]) => `<button type="button" class="${state.cabTab === k ? "on" : ""}" data-cab-tab="${k}">${l}</button>`).join("")}</div>
    ${body}`;
}

/* ---------- admin ---------- */
function vAdmin() {
  if (getRole() !== "admin" || !hasSession()) {
    return `<section class="panel"><h1>Доступ закрыт</h1><p>Войдите под учётной записью администратора.</p>
      <div class="acts" style="max-width:320px"><button class="btn" id="adminLogin" type="button">Войти</button><a class="btn ghost" href="./Admin.html">Отдельная страница входа</a></div></section>`;
  }
  if ((state.adminState === "idle" || state.adminState === "loading") && !state.admin) {
    return `<div class="note">Загружаем панель администратора…</div>`;
  }
  if (state.adminState === "error") {
    return `<div class="note">Ошибка: ${esc(state.adminError || "не удалось загрузить данные")}<br><button class="btn" id="adminRefresh" type="button">Повторить</button></div>`;
  }

  const d = state.admin || { stats: {}, events: [], orgs: [], codes: [], applications: [], users: [] };
  const st = d.stats || {};
  const tabs = [
    ["events", `События (${(d.events || []).length})`],
    ["orgs", `Организации (${(d.orgs || []).length})`],
    ["codes", `Коды (${(d.codes || []).length})`],
    ["apps", `Заявки (${(d.applications || []).length})`],
    ["users", `Пользователи (${(d.users || []).length})`],
    ["security", "Безопасность"]
  ];

  let body = "";
  if (state.adminTab === "events") {
    const editing = (d.events || []).find(e => e.id === state.adminEditId) || {};
    body = `<details class="acc" id="admEvForm"${state.adminEditId ? " open" : ""}>
        <summary>${state.adminEditId ? "Редактировать событие" : "Добавить событие"}</summary>
        <div class="acc-body">
          ${eventForm("admEv", editing)}
          <div class="msg" id="admEvMsg" role="status"></div>
          <div class="acts" style="max-width:440px"><button class="btn" id="admEvSave" type="button">${state.adminEditId ? "Сохранить изменения" : "Создать событие"}</button>
          ${state.adminEditId ? `<button class="btn ghost" id="admEvCancel" type="button">Отмена</button>` : ""}</div>
        </div>
      </details>
      <div class="item-list">${(d.events || []).map(e => `<div class="item">
        <div class="item-main">
          <div class="tags" style="margin-bottom:6px">${eventStatusTag(e.status)}<span class="tag t-muted">${esc(e.dir)}</span></div>
          <b>${esc(e.title)}</b>
          <div class="meta">${esc(e.city)} · ${esc(e.date || "без даты")} · ${esc(e.org || "Без организатора")}</div></div>
        <div class="item-acts">
          <button class="btn sm ghost" data-adm-ev-edit="${esc(e.id)}" type="button">Изменить</button>
          <button class="btn sm danger" data-adm-ev-del="${esc(e.id)}" type="button">Удалить</button>
        </div></div>`).join("") || `<div class="note">Событий пока нет.</div>`}</div>`;
  } else if (state.adminTab === "orgs") {
    body = `<div class="item-list">${(d.orgs || []).map(o => {
      const [lbl, cls] = ORG_STATUS[o.status] || ORG_STATUS.pending;
      return `<div class="item"><div class="item-main">
        <div class="tags" style="margin-bottom:6px"><span class="tag ${cls}">${lbl}</span><span class="tag t-muted">${esc(o.type || "Организация")}</span></div>
        <b>${esc(o.name)}</b>
        <div class="meta">${esc(o.city)} · ${esc(o.email)} ${o.phone ? " · " + esc(o.phone) : ""} ${o.codeUsed ? " · Код: " + esc(o.codeUsed) : ""}</div>
        ${o.description ? `<p style="font-size:.88rem;margin-top:4px">${esc(o.description)}</p>` : ""}
      </div><div class="item-acts">
        ${o.status !== "approved" ? `<button class="btn sm ok" data-adm-org="${esc(o.id)}" data-st="approved" type="button">Одобрить</button>` : ""}
        ${o.status !== "rejected" ? `<button class="btn sm ghost" data-adm-org="${esc(o.id)}" data-st="rejected" type="button">Отклонить</button>` : ""}
        ${o.status !== "blocked" ? `<button class="btn sm danger" data-adm-org="${esc(o.id)}" data-st="blocked" type="button">Блок</button>` : ""}
      </div></div>`;
    }).join("") || `<div class="note">Организаций пока нет.</div>`}</div>`;
  } else if (state.adminTab === "codes") {
    body = `<div class="panel"><h2>Выпустить коды для организаций</h2>
      <div class="fgrid">
        <div class="field"><label for="codeCount">Количество кодов (1–50)</label><input id="codeCount" type="number" min="1" max="50" value="1"></div>
        <div class="field"><label for="codeDays">Срок действия (дней, 0 = бессрочно)</label><input id="codeDays" type="number" min="0" max="3650" value="30"></div>
        <div class="field full"><label for="codeNote">Кому выдан (заметка, необязательно)</label><input id="codeNote" placeholder="Например: ДДЮТ Тирасполь" maxlength="120"></div>
      </div>
      <div class="msg" id="codeMsg" role="status"></div>
      <div class="acts" style="max-width:260px"><button class="btn" id="genCodes" type="button">Сгенерировать</button></div>
      ${state.newCodes.length ? `<div class="banner ok" style="margin-top:14px"><b>Новые коды:</b> ${state.newCodes.map(c => `<span class="code-pill" style="margin:4px">${esc(c.code)}</span> <button class="btn sm ghost" data-copy="${esc(c.code)}" type="button">Копировать</button>`).join(" ")}</div>` : ""}
    </div>
    <div class="item-list">${(d.codes || []).map(c => `<div class="item">
      <div class="item-main"><span class="code-pill">${esc(c.code || c.id)}</span>
        <span class="tag ${c.status === "active" ? "t-free" : c.status === "used" ? "t-sport" : "t-muted"}" style="margin-left:8px">${esc(c.status)}</span>
        <div class="meta" style="margin-top:4px">${c.issued_to ? "Выдан: " + esc(c.issued_to) + " · " : ""}Создан: ${esc(fmtIsoDate(c.created_at))}${c.expires_at ? " · До: " + esc(fmtIsoDate(c.expires_at)) : ""}${c.used_by ? " · Использован" : ""}</div></div>
      <div class="item-acts">
        <button class="btn sm ghost" data-copy="${esc(c.code || c.id)}" type="button">Копировать</button>
        ${c.status === "active" ? `<button class="btn sm danger" data-adm-code-off="${esc(c.code || c.id)}" type="button">Отключить</button>` : ""}
      </div></div>`).join("") || `<div class="note">Кодов пока нет.</div>`}</div>`;
  } else if (state.adminTab === "apps") {
    body = `<div class="item-list">${(d.applications || []).map(a => {
      const [lbl, cls] = APP_STATUS[a.status] || APP_STATUS.new;
      return `<div class="item"><div class="item-main"><b>${esc(a.name)} → ${esc(a.eventTitle || "Событие")}</b>
        <div class="meta">Тел: ${esc(a.phone)}${a.age ? " · Возраст: " + esc(a.age) : ""}${a.city ? " · " + esc(a.city) : ""} · ${esc(fmtIsoDate(a.createdAt))}</div>
        ${a.message ? `<p style="font-size:.88rem;margin-top:4px">${esc(a.message)}</p>` : ""}</div>
        <div class="item-acts"><span class="tag ${cls}">${lbl}</span>
          <select data-adm-app-st="${esc(a.id)}" aria-label="Статус заявки" style="padding:7px 10px;border-radius:10px;border:1px solid var(--line)">
            <option value="new"${a.status === "new" ? " selected" : ""}>Новая</option>
            <option value="viewed"${a.status === "viewed" ? " selected" : ""}>Просмотрена</option>
            <option value="done"${a.status === "done" ? " selected" : ""}>Выполнена</option>
            <option value="rejected"${a.status === "rejected" ? " selected" : ""}>Отклонена</option>
          </select>
          <button class="btn sm danger" data-adm-app-del="${esc(a.id)}" type="button">Удалить</button>
        </div></div>`;
    }).join("") || `<div class="note">Заявок пока нет.</div>`}</div>`;
  } else if (state.adminTab === "users") {
    body = `<div class="item-list">${(d.users || []).map(u => `<div class="item">
      <div class="item-main"><b>${esc(u.name)} <span class="tag ${u.status === "active" ? "t-free" : "t-paid"}">${u.status === "active" ? "Активен" : "Заблокирован"}</span></b>
        <div class="meta">${esc(u.email)} · ${esc(u.role === "org" ? "Организация" : u.role === "admin" ? "Администратор" : "Участник")}${u.city ? " · " + esc(u.city) : ""}</div></div>
      <div class="item-acts">${u.role === "admin" ? "" : `<button class="btn sm ${u.status === "active" ? "danger" : "ok"}" data-adm-user="${esc(u.id)}" data-st="${u.status === "active" ? "blocked" : "active"}" type="button">${u.status === "active" ? "Заблокировать" : "Разблокировать"}</button><button class="btn sm danger" data-adm-user-del="${esc(u.id)}" type="button">Удалить</button>`}</div>
    </div>`).join("") || `<div class="note">Пользователей пока нет.</div>`}</div>`;
  } else if (state.adminTab === "security") {
    body = `<div class="panel"><h2>Пароль администратора</h2>
      <p class="field-help" style="margin:0 0 12px">Смените пароль, выданный при первом запуске. После смены вход на других устройствах завершится, этот браузер останется в системе.</p>
      <div class="fgrid">
        <div class="field full"><label for="admPassCur">Текущий пароль</label><input id="admPassCur" type="password" autocomplete="current-password"></div>
        <div class="field"><label for="admPassNew">Новый пароль</label><input id="admPassNew" type="password" autocomplete="new-password" minlength="8" placeholder="Минимум 8 символов"></div>
        <div class="field"><label for="admPassNew2">Повторите новый пароль</label><input id="admPassNew2" type="password" autocomplete="new-password" minlength="8"></div>
      </div>
      <div class="msg" id="admPassMsg" role="status"></div>
      <div class="acts" style="max-width:280px"><button class="btn" id="admPassSave" type="button">Сменить пароль</button></div>
    </div>`;
  }

  return `<div class="res-hd">
      <div><div class="tags" style="margin-bottom:6px"><span class="tag t-free">Администратор</span></div>
        <h1 style="margin:0">Панель управления</h1>
        <div class="meta" style="margin-top:4px">Модерация организаций, событий и заявок.</div></div>
      <div class="item-acts"><button class="btn sm ghost" id="adminRefresh" type="button">Обновить</button><button class="btn sm danger" id="adminExit" type="button">Выйти</button></div>
    </div>
    <div class="stats">
      <div class="stat"><b>${st.events ?? 0}</b><span>Событий</span></div>
      <div class="stat"><b>${st.pending_orgs ?? 0}</b><span>Организаций на проверке</span></div>
      <div class="stat"><b>${st.applications ?? 0}</b><span>Заявок</span></div>
      <div class="stat"><b>${st.active_codes ?? 0}</b><span>Активных кодов</span></div>
      <div class="stat"><b>${st.users ?? 0}</b><span>Пользователей</span></div>
    </div>
    <div class="subtabs">${tabs.map(([k, l]) => `<button type="button" class="${state.adminTab === k ? "on" : ""}" data-adm-tab="${k}">${l}</button>`).join("")}</div>
    ${body}`;
}

/* ---------- router ---------- */
function safeDecode(v) {
  try { return decodeURIComponent(v || ""); } catch { return String(v || ""); }
}
function setActiveTab(key) {
  $$("#tabs a").forEach(a => {
    const on = a.dataset.r === key || (key === "admin" && a.dataset.r === "cabinet");
    a.classList.toggle("on", on);
    if (on) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
}
function route() {
  const raw = location.hash.replace(/^#\/?/, "");
  const qIndex = raw.indexOf("?");
  const pathPart = qIndex >= 0 ? raw.slice(0, qIndex) : raw;
  const queryPart = qIndex >= 0 ? raw.slice(qIndex + 1) : "";
  const params = new URLSearchParams(queryPart);
  const hasQuery = qIndex >= 0;
  const parts = pathPart.split("/").filter(Boolean);
  const r = parts[0] || "home";
  const id = safeDecode(parts[1] || "");
  const key = ["home", "search", "cal", "orgs"].includes(r) ? r
    : r === "event" ? "search"
      : ["admin", "cabinet"].includes(r) ? r : "home";
  setActiveTab(key);

  let html = "";
  if (r === "search") {
    applySearchParams(params, hasQuery);
    html = vSearch();
  } else if (r === "cal") {
    html = vCal();
  } else if (r === "orgs") {
    applyOrgParams(params, hasQuery);
    html = vOrgs();
  } else if (r === "event") {
    const event = state.events.find(e => e.id === id);
    state.currentEventId = event ? event.id : "";
    html = event ? vEvent(event) : vEventMissing();
  } else if (r === "cabinet") {
    if (getRole() === "admin" && hasSession()) {
      location.hash = "#/admin";
      return;
    }
    html = vCabinet();
  } else if (r === "admin") {
    html = vAdmin();
  } else {
    html = vHome();
  }

  const app = $("#app");
  if (app) app.innerHTML = html;

  if (r === "search") fillRes();
  if (r === "orgs") fillOrgsList();
  bindPhones(app);

  if (r === "admin" && getRole() === "admin" && hasSession() && state.adminState === "idle") {
    loadAdmin();
  }
  if (r === "cabinet" && hasSession() && !state.me && getRole() !== "admin" && !mePromise) {
    loadMe(true);
  }

  document.title = r === "event" && state.currentEventId
    ? `${state.events.find(e => e.id === state.currentEventId)?.title || "Событие"} — Юный Приднестровец`
    : ({
        home: "Юный Приднестровец — кружки, секции и события Приднестровья",
        search: "Поиск — Юный Приднестровец",
        cal: "Календарь — Юный Приднестровец",
        orgs: "Организации — Юный Приднестровец",
        cabinet: "Личный кабинет — Юный Приднестровец",
        admin: "Админ-панель — Юный Приднестровец"
      })[key] || "Юный Приднестровец";
}
function render() { route(); }

/* ---------- modals ---------- */
let lastFocused = null;
function anyModalOpen() { return !!$(".mb.on"); }
function openModal(el) {
  if (!el) return;
  lastFocused = document.activeElement;
  $$(".mb").forEach(b => {
    b.classList.remove("on");
    b.setAttribute("aria-hidden", "true");
  });
  el.classList.add("on");
  el.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
  const box = el.querySelector(".md");
  if (box) box.scrollTop = 0;
}
function closeModals() {
  const had = anyModalOpen();
  stopTgPolling();
  $$(".mb").forEach(b => {
    b.classList.remove("on");
    b.setAttribute("aria-hidden", "true");
  });
  document.body.style.overflow = "";
  if (had && lastFocused && typeof lastFocused.focus === "function") {
    try { lastFocused.focus({ preventScroll: true }); } catch { /* ignore */ }
  }
}
function trapFocus(e) {
  if (e.key !== "Tab") return;
  const modal = $(".mb.on");
  if (!modal) return;
  const focusables = $$('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])', modal)
    .filter(el => el.offsetParent !== null);
  if (!focusables.length) return;
  const first = focusables[0], last = focusables[focusables.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

/* ---------- auth modal ---------- */
function authTab(which) {
  const panes = { login: "#loginPane", user: "#userRegPane", org: "#orgRegPane" };
  Object.entries(panes).forEach(([k, sel]) => { const el = $(sel); if (el) el.hidden = k !== which; });
  $$("[data-auth-tab]").forEach(b => {
    const on = b.dataset.authTab === which;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
  });
  const title = $("#loginT");
  if (title) title.textContent = which === "login" ? "Вход по паролю" : which === "user" ? "Вход и регистрация" : "Регистрация организации";
}
function openAuth(which = "login") {
  stopTgPolling();
  ["#lInfo", "#uInfo", "#oInfo"].forEach(sel => { const el = $(sel); if (el) { el.className = "msg"; el.textContent = ""; } });
  authTab(which);
  openModal($("#loginM"));
  if (which === "user") initGoogle();
  const focusMap = { login: "#lLogin", user: "#gBtn", org: "#oName" };
  setTimeout(() => { const el = $(focusMap[which]); if (el) el.focus({ preventScroll: true }); }, 40);
}
function openApply() {
  const event = state.events.find(e => e.id === state.currentEventId);
  if (!event) { announce("Событие не найдено."); return; }
  $("#applyE").textContent = event.title;
  const info = $("#aInfo");
  info.className = "msg";
  info.textContent = "";
  const send = $("#aSend");
  if (send) send.disabled = false;
  if (state.me && !$("#aName").value) $("#aName").value = state.me.name || "";
  setCitySelect($("#aCity"), state.me?.city || "");
  if (state.myApps.some(a => asId(a.eventId) === event.id)) {
    info.textContent = "Вы уже отправляли заявку на это событие. Организатор увидит её в кабинете.";
    info.className = "msg ok";
    if (send) send.disabled = true;
  }
  openModal($("#applyM"));
  setTimeout(() => $("#aName")?.focus({ preventScroll: true }), 40);
}

async function doLogin() {
  const login = $("#lLogin").value.trim();
  const password = $("#lPass").value;
  if (!login || !password) { showMsg("#lInfo", "Укажите логин и пароль."); return; }
  await withBusy($("#lSend"), async () => {
    try {
      const j = await api("/api/login", { method: "POST", body: { login, password } });
      if (!j.token) throw new Error("Сервер не выдал токен входа.");
      storeSession(j);
      $("#lPass").value = "";
      closeModals();
      authUI();
      await loadMe(false);
      if (j.role === "admin") { location.hash = "#/admin"; route(); loadAdmin(); }
      else { location.hash = "#/cabinet"; route(); }
      announce("Вы вошли в аккаунт.");
    } catch (e) {
      showMsg("#lInfo", e.message || "Неверный логин или пароль.");
    }
  });
}

﻿const GOOGLE_CLIENT_ID = (document.querySelector('meta[name="google-client-id"]')?.content || "").trim();
const GOOGLE_PLACEHOLDER = "PASTE_GOOGLE_CLIENT_ID";
let googleReady = false;
let googleBusy = false;

function googleConfigured() {
  return !!GOOGLE_CLIENT_ID && GOOGLE_CLIENT_ID !== GOOGLE_PLACEHOLDER;
}

function initGoogle() {
  const box = $("#gBtn");
  if (!box) return;
  if (!googleConfigured()) {
    box.textContent = "";
    showMsg("#uInfo", "Вход через Google ещё настраивается. Загляните чуть позже.");
    return;
  }
  const render = () => {
    if (!window.google?.accounts?.id) return false;
    if (box.dataset.gready === "1") return true;
    if (!googleReady) {
      window.google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: onGoogleCredential,
        auto_select: false,
        cancel_on_tap_outside: true,
        ux_mode: "popup",
        locale: "ru"
      });
      googleReady = true;
    }
    box.innerHTML = "";
    window.google.accounts.id.renderButton(box, {
      type: "standard",
      theme: "outline",
      size: "large",
      text: "signin_with",
      shape: "pill",
      logo_alignment: "left",
      width: 300,
      locale: "ru"
    });
    box.dataset.gready = "1";
    return true;
  };
  if (render()) return;

  if (!box.dataset.gwait) {
    box.dataset.gwait = "1";
    box.textContent = "Загружаем Google…";
  }
  let tries = 0;
  const timer = setInterval(() => {
    tries += 1;
    if (render() || tries > 40) {
      clearInterval(timer);
      delete box.dataset.gwait;
      if (tries > 40) showMsg("#uInfo", "Не удалось загрузить Google. Проверьте интернет и обновите страницу.");
    }
  }, 250);
}

function finishAuth(j, label) {
  storeSession(j);
  closeModals();
  authUI();
  location.hash = j.role === "admin" ? "#/admin" : "#/cabinet";
  route();
  const done = loadMe(false).then(() => render());
  if (j.role === "admin") loadAdmin();
  announce(label);
  return done;
}

async function onGoogleCredential(response) {
  if (googleBusy) return;
  if (!response?.credential) {
    showMsg("#uInfo", "Google не передал данные входа. Попробуйте ещё раз.");
    return;
  }
  googleBusy = true;
  showMsg("#uInfo", "Проверяем аккаунт Google…", true);
  try {
    const j = await api("/api/auth/google", { method: "POST", body: { credential: response.credential } });
    if (!j.token) throw new Error("Сервер не выдал токен входа.");
    await finishAuth(j, "Вы вошли через Google.");
  } catch (e) {
    showMsg("#uInfo", e.message || "Не удалось войти через Google. Попробуйте ещё раз.");
  } finally {
    googleBusy = false;
  }
}

/* ---------- вход через Telegram ---------- */
let tgPoll = null;
let tgBusy = false;
let tgAttempt = 0;

function stopTgPolling() {
  tgAttempt += 1;
  if (tgPoll?.timer) clearTimeout(tgPoll.timer);
  tgPoll = null;
  tgBusy = false;
  const wait = $("#tgWait");
  if (wait) wait.hidden = true;
}

/* Чем дольше человек не подтверждает номер, тем реже спрашиваем сервер. */
function tgPollDelay(p) {
  if (p.failures) return Math.min(15000, 2000 * 2 ** Math.min(p.failures, 3));
  const elapsed = Date.now() - p.startedAt;
  if (elapsed < 30000) return 2000;
  if (elapsed < 120000) return 4000;
  return 8000;
}

function scheduleTgPoll(p, delay) {
  if (tgPoll !== p) return;
  p.timer = setTimeout(() => {
    p.timer = null;
    tgPollTick(p);
  }, delay);
}

async function tgPollTick(p) {
  if (tgPoll !== p) return;
  if (Date.now() > p.deadline) {
    stopTgPolling();
    showMsg("#uInfo", "Время ожидания истекло. Нажмите «Продолжить в Telegram» ещё раз.");
    return;
  }

  let next = 2000;
  try {
    const s = await api("/api/auth/telegram/status?ticket=" + encodeURIComponent(p.ticket));
    if (tgPoll !== p) return;
    p.failures = 0;
    if (s.status === "ok" && s.token) {
      stopTgPolling();
      await finishAuth(s, "Вы вошли через Telegram.");
      return;
    }
    if (s.status === "expired") {
      stopTgPolling();
      showMsg("#uInfo", "Ссылка устарела. Нажмите «Продолжить в Telegram» ещё раз.");
      return;
    }
    next = tgPollDelay(p);
  } catch (e) {
    if (tgPoll !== p) return;
    if (e.status === 403 || e.code === "blocked") {
      stopTgPolling();
      showMsg("#uInfo", e.message || "Аккаунт заблокирован.");
      return;
    }
    if (e.status === 429) {
      /* Уважаем Retry-After, но не ждём дольше двух минут. */
      const wait = Number(e.retryAfter) > 0 ? Number(e.retryAfter) : 15;
      next = Math.min(120, Math.max(5, wait)) * 1000;
    } else {
      p.failures += 1;
      if (p.failures >= 6) {
        stopTgPolling();
        showMsg("#uInfo", "Не удалось проверить вход. Проверьте интернет и попробуйте ещё раз.");
        return;
      }
      next = tgPollDelay(p);
    }
  }
  scheduleTgPoll(p, next);
}

async function startTelegram() {
  if (tgBusy) { stopTgPolling(); return; }
  stopTgPolling();
  const attempt = tgAttempt;
  tgBusy = true;
  showMsg("#uInfo", "Открываем Telegram…", true);
  try {
    const j = await api("/api/auth/telegram/start", { method: "POST", body: {} });
    if (attempt !== tgAttempt) return; // окно закрыли, пока ждали ответ
    if (!j.url || !j.ticket) throw new Error("Сервер не выдал ссылку на бота.");

    const link = $("#tgLink");
    if (link) link.href = j.url;
    const wait = $("#tgWait");
    if (wait) wait.hidden = false;
    try { window.open(j.url, "_blank", "noopener"); } catch { /* окно могло быть заблокировано */ }
    showMsg("#uInfo", "Ждём подтверждения в Telegram…", true);

    const poll = {
      ticket: j.ticket,
      startedAt: Date.now(),
      deadline: Date.now() + (Number(j.expiresIn) || 600) * 1000,
      timer: null,
      failures: 0
    };
    tgPoll = poll;
    scheduleTgPoll(poll, 2000);
  } catch (e) {
    if (attempt !== tgAttempt) return;
    stopTgPolling();
    showMsg("#uInfo", e.message || "Не удалось начать вход через Telegram.");
  }
}

async function doOrgRegister() {
  const code = $("#oCode").value.trim().toUpperCase();
  const description = $("#oDesc").value.trim();
  const services = $("#oServices").value.trim();
  const representative = $("#oRep").value.trim();
  const address = $("#oAddress").value.trim();
  const details = [description];
  if (representative) details.push(`Законный представитель: ${representative}`);
  if (address) details.push(`Адрес: ${address}`);
  const payload = {
    name: $("#oName").value.trim(),
    type: services.slice(0, 60),
    city: $("#oCity").value.trim(),
    description: details.filter(Boolean).join("\n"),
    phone: normalizePhone($("#oContact").value.trim()),
    email: $("#oEmail").value.trim().toLowerCase(),
    password: $("#oPass").value,
    code
  };
  if (!payload.name || !services || !payload.city || !description || !address || !payload.phone || !payload.email || !payload.password || !isCode(code)) {
    showMsg("#oInfo", "Заполните обязательные поля: название, описание, услуги, телефон, адрес, город, почту, пароль и код.");
    return;
  }
  if (payload.name.length < 2) { showMsg("#oInfo", "Название организации слишком короткое."); return; }
  if (payload.phone && !isPhone(payload.phone)) { showMsg("#oInfo", "Телефон должен начинаться с +373 и содержать не менее 8 цифр."); return; }
  if (!isEmail(payload.email)) { showMsg("#oInfo", "Укажите корректную электронную почту."); return; }
  if (payload.password.length < 8) { showMsg("#oInfo", "Пароль должен содержать не менее 8 символов."); return; }
  await withBusy($("#oRegister"), async () => {
    try {
      const j = await api("/api/orgs/register", { method: "POST", body: payload });
      if (!j.token) throw new Error("Сервер не выдал токен входа.");
      storeSession(j);
      showMsg("#oInfo", j.message || "Заявка организации отправлена.", true);
      authUI();
      await loadMe(false);
      setTimeout(() => { closeModals(); location.hash = "#/cabinet"; route(); announce("Организация зарегистрирована."); }, 600);
    } catch (e) {
      showMsg("#oInfo", e.message || "Не удалось зарегистрировать организацию. Проверьте код.");
    }
  });
}

async function doLogout() {
  const rt = getRefreshToken();
  clearSession();
  resetUserState();
  state.q = ""; state.dir = ""; state.city = ""; state.age = ""; state.cost = "";
  authUI();
  if (["#/admin", "#/cabinet"].includes(location.hash.split("?")[0])) location.hash = "#/home";
  else render();
  if (rt) {
    fetch(API_URL + "/api/logout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: rt }),
      cache: "no-store",
      credentials: "omit"
    }).catch(() => {});
  }
  announce("Вы вышли из аккаунта.");
}

/* ---------- forms ---------- */
function readEventForm(prefix) {
  return {
    title: ($(`#${prefix}Title`)?.value || "").trim(),
    dir: $(`#${prefix}Dir`)?.value || "События",
    city: ($(`#${prefix}City`)?.value || "").trim(),
    date: $(`#${prefix}Date`)?.value || "",
    time: $(`#${prefix}Time`)?.value || "",
    age_min: $(`#${prefix}AgeMin`)?.value || 0,
    age_max: $(`#${prefix}AgeMax`)?.value || 0,
    place: ($(`#${prefix}Place`)?.value || "").trim(),
    status: $(`#${prefix}Status`)?.value || "published",
    org: $(`#${prefix}Org`) ? $(`#${prefix}Org`).value.trim() : undefined,
    description: ($(`#${prefix}Desc`)?.value || "").trim(),
    free: !!$(`#${prefix}Free`)?.checked
  };
}
function validateEventPayload(payload) {
  if (payload.title.length < 3) return "Введите название события (не менее 3 символов).";
  if (payload.title.length > 160) return "Название слишком длинное.";
  if (!payload.city) return "Укажите город.";
  if (payload.city.length > 80) return "Название города слишком длинное.";
  if (payload.date && !parseDate(payload.date)) return "Укажите корректную дату.";
  if (payload.time && !timeOf(payload.time)) return "Укажите корректное время.";
  const a = +payload.age_min || 0, b = +payload.age_max || 0;
  if ((a && (a < 4 || a > 25)) || (b && (b < 4 || b > 25))) return "Возраст должен быть от 4 до 25 лет.";
  if (a && b && a > b) return "Возраст «от» не может быть больше возраста «до».";
  if (payload.description.length > 4000) return "Описание слишком длинное.";
  return "";
}

/* ---------- global click ---------- */
document.addEventListener("click", async ev => {
  const target = ev.target instanceof Element ? ev.target : null;
  if (!target) return;
  if (target.classList.contains("mb")) { closeModals(); return; }

  const t = target.closest("button");
  if (!t) {
    const cardEl = !target.closest("a") && target.closest(".ev[data-href]");
    if (cardEl) location.hash = cardEl.dataset.href;
    return;
  }

  if (t.hasAttribute("data-x")) { closeModals(); return; }
  if (t.dataset.authTab) {
    authTab(t.dataset.authTab);
    if (t.dataset.authTab === "user") initGoogle();
    return;
  }
  if (t.hasAttribute("data-retry")) { loadPublic(); return; }
  if (t.hasAttribute("data-back")) {
    const ref = document.referrer;
    const sameOrigin = ref && (() => { try { return new URL(ref).origin === location.origin; } catch { return false; } })();
    if (sameOrigin && history.length > 1) history.back();
    else location.hash = "#/search";
    return;
  }

  if (t.id === "hgo") {
    state.q = ($("#hq")?.value || "").trim();
    goSearch({ reset: true });
    return;
  }
  if (t.id === "ctaOrgBtn" || t.id === "ftOrgBtn") { openAuth("org"); return; }
  if (t.id === "ftInstallBtn") { openModal($("#installM")); return; }
  if (t.id === "cabLogin" || t.id === "adminLogin") { openAuth("login"); return; }
  if (t.id === "cabReg") { openAuth("user"); return; }
  if (t.id === "cabRetry") { loadMe(); return; }

  if (t.id === "resetFilters") {
    state.q = state.dir = state.city = state.age = state.cost = "";
    const next = "#/search";
    if (location.hash === next) route(); else location.hash = next;
    return;
  }
  if (t.id === "clearDay") { state.day = ""; route(); return; }
  if (t.dataset.dir) {
    state.dir = t.dataset.dir;
    state.q = state.city = state.age = state.cost = "";
    goSearch();
    return;
  }
  if (t.dataset.f) {
    const key = t.dataset.f;
    if (["q", "dir", "city", "age", "cost"].includes(key)) {
      state[key] = t.dataset.v;
      syncFilterChips();
      fillRes();
      syncSearchUrl();
    }
    return;
  }
  if (t.dataset.orgCity !== undefined) {
    state.orgCity = t.dataset.orgCity;
    fillOrgsList();
    syncOrgChips();
    syncOrgUrl();
    return;
  }
  if (t.dataset.m) {
    state.ym = new Date(state.ym.getFullYear(), state.ym.getMonth() + Number(t.dataset.m), 1);
    state.day = "";
    route();
    return;
  }
  if (t.dataset.day) {
    state.day = state.day === t.dataset.day ? "" : t.dataset.day;
    route();
    return;
  }

  if (t.dataset.fav) {
    if (!hasSession()) { openAuth("login"); return; }
    const id = t.dataset.fav;
    const was = state.favs.has(id);
    if (was) state.favs.delete(id); else state.favs.add(id);
    render();
    try {
      const j = await api("/api/favorites/toggle", { method: "POST", body: { eventId: id }, auth: true });
      state.favs = new Set((Array.isArray(j.favorites) ? j.favorites : []).map(asId));
    } catch (e) {
      if (was) state.favs.add(id); else state.favs.delete(id);
      announce(e.message || "Не удалось изменить избранное.");
    }
    render();
    return;
  }

  if (t.id === "shareEvent") {
    const event = state.events.find(e => e.id === state.currentEventId);
    const url = location.href;
    if (navigator.share) {
      navigator.share({ title: event?.title || "Юный Приднестровец", url }).catch(() => {});
    } else if (navigator.clipboard) {
      navigator.clipboard.writeText(url).then(() => announce("Ссылка скопирована.")).catch(() => announce(url));
    } else {
      announce(url);
    }
    return;
  }

  if (t.hasAttribute("data-apply")) { openApply(); return; }
  if (t.id === "adminExit") { doLogout(); return; }
  if (t.id === "adminRefresh") { loadAdmin(); return; }

  if (t.dataset.cabTab) {
    state.cabTab = t.dataset.cabTab;
    state.cabEditId = null;
    route();
    return;
  }
  if (t.dataset.orgEdit) {
    state.cabEditId = t.dataset.orgEdit;
    route();
    const box = $("#orgEvForm");
    if (box) {
      box.setAttribute("open", "");
      if (typeof box.scrollIntoView === "function") box.scrollIntoView({ block: "start", behavior: "smooth" });
    }
    $("#orgEvTitle")?.focus({ preventScroll: true });
    return;
  }
  if (t.id === "orgEvCancel") { state.cabEditId = null; route(); return; }

  if (t.id === "orgEvSave") {
    const payload = readEventForm("orgEv");
    const problem = validateEventPayload(payload);
    if (problem) { showMsg("#orgEvMsg", problem); return; }
    await withBusy(t, async () => {
      try {
        if (state.cabEditId) {
          await api("/api/org/events/" + encodeURIComponent(state.cabEditId), { method: "PUT", body: payload, auth: true });
        } else {
          await api("/api/org/events", { method: "POST", body: payload, auth: true });
        }
        state.cabEditId = null;
        await Promise.all([loadMe(false), loadPublic({ showLoading: false })]);
        render();
        announce("Событие сохранено.");
      } catch (e) {
        showMsg("#orgEvMsg", e.message || "Не удалось сохранить событие.");
      }
    });
    return;
  }

  if (t.dataset.orgDel) {
    if (!confirm("Удалить это событие?")) return;
    await withBusy(t, async () => {
      try {
        await api("/api/org/events/" + encodeURIComponent(t.dataset.orgDel), { method: "DELETE", auth: true });
        await Promise.all([loadMe(false), loadPublic({ showLoading: false })]);
        render();
        announce("Событие удалено.");
      } catch (e) { announce(e.message || "Не удалось удалить событие."); }
    });
    return;
  }

  if (t.id === "profSave") {
    const payload = {
      name: ($("#profName")?.value || "").trim(),
      city: ($("#profCity")?.value || "").trim()
    };
    if (payload.name.length < 2) { showMsg("#profMsg", "Имя должно содержать не менее 2 символов."); return; }
    if ($("#profPhone")) {
      Object.assign(payload, {
        phone: normalizePhone($("#profPhone")?.value || ""),
        telegram: ($("#profTg")?.value || "").trim(),
        site: ($("#profSite")?.value || "").trim(),
        description: ($("#profDesc")?.value || "").trim()
      });
      if (payload.phone && !isPhone(payload.phone)) { showMsg("#profMsg", "Телефон должен начинаться с +373 и содержать не менее 8 цифр."); return; }
      if (payload.site && !safeHref(payload.site)) { showMsg("#profMsg", "Укажите корректный адрес сайта."); return; }
      if (payload.description.length > 2000) { showMsg("#profMsg", "Описание слишком длинное."); return; }
    }
    await withBusy(t, async () => {
      try {
        await api("/api/me", { method: "PUT", body: payload, auth: true });
        await loadMe(false);
        render();
        showMsg("#profMsg", "Профиль сохранён.", true);
        announce("Профиль сохранён.");
      } catch (e) { showMsg("#profMsg", e.message || "Не удалось сохранить профиль."); }
    });
    return;
  }

  if (t.dataset.admTab) {
    state.adminTab = t.dataset.admTab;
    state.adminEditId = null;
    route();
    return;
  }
  if (t.dataset.admEvEdit) {
    state.adminEditId = t.dataset.admEvEdit;
    route();
    const box = $("#admEvForm");
    if (box) {
      box.setAttribute("open", "");
      if (typeof box.scrollIntoView === "function") box.scrollIntoView({ block: "start", behavior: "smooth" });
    }
    $("#admEvTitle")?.focus({ preventScroll: true });
    return;
  }
  if (t.id === "admEvCancel") { state.adminEditId = null; route(); return; }
  if (t.id === "admEvSave") {
    const payload = readEventForm("admEv");
    const problem = validateEventPayload(payload);
    if (problem) { showMsg("#admEvMsg", problem); return; }
    await withBusy(t, async () => {
      try {
        if (state.adminEditId) {
          await api("/api/admin/events/" + encodeURIComponent(state.adminEditId), { method: "PUT", body: payload, auth: true });
        } else {
          await api("/api/admin/events", { method: "POST", body: payload, auth: true });
        }
        state.adminEditId = null;
        await Promise.all([loadAdmin(), loadPublic({ showLoading: false })]);
        render();
        announce("Событие сохранено.");
      } catch (e) { showMsg("#admEvMsg", e.message || "Не удалось сохранить событие."); }
    });
    return;
  }
  if (t.dataset.admEvDel) {
    if (!confirm("Удалить событие безвозвратно?")) return;
    await withBusy(t, async () => {
      try {
        await api("/api/admin/events/" + encodeURIComponent(t.dataset.admEvDel), { method: "DELETE", auth: true });
        await Promise.all([loadAdmin(), loadPublic({ showLoading: false })]);
        render();
        announce("Событие удалено.");
      } catch (e) { announce(e.message || "Не удалось удалить событие."); }
    });
    return;
  }
  if (t.dataset.admOrg) {
    await withBusy(t, async () => {
      try {
        await api(`/api/admin/orgs/${encodeURIComponent(t.dataset.admOrg)}/status`, {
          method: "PATCH", body: { status: t.dataset.st }, auth: true
        });
        await Promise.all([loadAdmin(), loadPublic({ showLoading: false })]);
        render();
        announce("Статус организации обновлён.");
      } catch (e) { announce(e.message || "Не удалось изменить организацию."); }
    });
    return;
  }
  if (t.id === "genCodes") {
    await withBusy(t, async () => {
      try {
        const j = await api("/api/admin/codes", {
          method: "POST",
          body: {
            count: Math.max(1, Math.min(50, +$("#codeCount")?.value || 1)),
            expiresInDays: Math.max(0, Math.min(3650, +$("#codeDays")?.value || 0)),
            issuedTo: ($("#codeNote")?.value || "").trim()
          },
          auth: true
        });
        state.newCodes = Array.isArray(j.codes) ? j.codes : [];
        await loadAdmin();
        showMsg("#codeMsg", "Коды созданы.", true);
      } catch (e) { showMsg("#codeMsg", e.message || "Не удалось создать коды."); }
    });
    return;
  }
  if (t.dataset.admCodeOff) {
    await withBusy(t, async () => {
      try {
        await api("/api/admin/codes/" + encodeURIComponent(t.dataset.admCodeOff), { method: "PATCH", auth: true });
        await loadAdmin();
        announce("Код отключён.");
      } catch (e) { announce(e.message || "Не удалось отключить код."); }
    });
    return;
  }
  if (t.dataset.admUser) {
    await withBusy(t, async () => {
      try {
        await api(`/api/admin/users/${encodeURIComponent(t.dataset.admUser)}/status`, {
          method: "PATCH", body: { status: t.dataset.st }, auth: true
        });
        await loadAdmin();
        announce("Статус пользователя обновлён.");
      } catch (e) { announce(e.message || "Не удалось изменить пользователя."); }
    });
    return;
  }
  if (t.dataset.admUserDel) {
    if (!confirm("Удалить пользователя и все его данные? Действие необратимо.")) return;
    await withBusy(t, async () => {
      try {
        await api("/api/admin/users/" + encodeURIComponent(t.dataset.admUserDel), { method: "DELETE", auth: true });
        await loadAdmin();
        announce("Пользователь удалён.");
      } catch (e) { announce(e.message || "Не удалось удалить пользователя."); }
    });
    return;
  }
  if (t.dataset.admAppDel) {
    if (!confirm("Удалить эту заявку? Действие необратимо.")) return;
    await withBusy(t, async () => {
      try {
        await api("/api/admin/applications/" + encodeURIComponent(t.dataset.admAppDel), { method: "DELETE", auth: true });
        await loadAdmin();
        announce("Заявка удалена.");
      } catch (e) { announce(e.message || "Не удалось удалить заявку."); }
    });
    return;
  }
  if (t.id === "passSave" || t.id === "admPassSave") {
    const admin = t.id === "admPassSave";
    const cur = ($(admin ? "#admPassCur" : "#curPass")?.value || "");
    const n1 = ($(admin ? "#admPassNew" : "#newPass")?.value || "");
    const n2 = ($(admin ? "#admPassNew2" : "#newPass2")?.value || "");
    const msgSel = admin ? "#admPassMsg" : "#passMsg";
    const needsCurrent = admin || (state.me?.provider !== "google" && state.me?.provider !== "telegram");
    if (needsCurrent && !cur) { showMsg(msgSel, "Введите текущий пароль."); return; }
    if (n1.length < 8) { showMsg(msgSel, "Новый пароль — не менее 8 символов."); return; }
    if (n1 !== n2) { showMsg(msgSel, "Пароли не совпадают."); return; }
    await withBusy(t, async () => {
      try {
        const j = await api("/api/me/password", {
          method: "POST", body: { currentPassword: cur, newPassword: n1 }, auth: true
        });
        if (j.token) storeSession(j);
        if (j.user) state.me = j.user;
        showMsg(msgSel, "Пароль изменён.", true);
        announce("Пароль изменён.");
      } catch (e) { showMsg(msgSel, e.message || "Не удалось изменить пароль."); }
    });
    return;
  }
  if (t.dataset.copy) {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(t.dataset.copy)
        .then(() => announce("Скопировано: " + t.dataset.copy))
        .catch(() => announce(t.dataset.copy));
    } else {
      announce(t.dataset.copy);
    }
  }
});

/* ---------- change / input / keys ---------- */
document.addEventListener("change", async e => {
  const el = e.target;
  if (el.dataset.admAppSt) {
    const id = el.dataset.admAppSt;
    const prev = (state.admin?.applications || []).find(a => asId(a.id) === id)?.status || "new";
    el.disabled = true;
    try {
      await api(`/api/admin/applications/${encodeURIComponent(id)}/status`, {
        method: "PATCH", body: { status: el.value }, auth: true
      });
      await loadAdmin();
      announce("Статус заявки обновлён.");
    } catch (err) {
      el.value = prev;
      announce(err.message || "Не удалось изменить заявку.");
    } finally {
      if (el.isConnected) el.disabled = false;
    }
  }
  if (el.dataset.orgAppSt) {
    const id = el.dataset.orgAppSt;
    const prev = (state.orgApps || []).find(a => asId(a.id) === id)?.status || "new";
    el.disabled = true;
    try {
      await api(`/api/org/applications/${encodeURIComponent(id)}/status`, {
        method: "PATCH", body: { status: el.value }, auth: true
      });
      await loadMe();
      announce("Статус заявки обновлён.");
    } catch (err) {
      el.value = prev;
      announce(err.message || "Не удалось изменить заявку.");
    } finally {
      if (el.isConnected) el.disabled = false;
    }
  }
});

let searchTimer = 0, orgTimer = 0;
document.addEventListener("input", e => {
  if (e.target.id === "sq") {
    state.q = e.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { fillRes(); syncSearchUrl(); }, 120);
  }
  if (e.target.id === "orgSearch") {
    state.orgQ = e.target.value;
    clearTimeout(orgTimer);
    orgTimer = setTimeout(() => { fillOrgsList(); syncOrgUrl(); }, 150);
  }
});

document.addEventListener("keydown", e => {
  trapFocus(e);
  if (e.key === "Escape") { closeModals(); return; }
  if (e.key === "Enter" && e.target.id === "hq") {
    e.preventDefault();
    state.q = e.target.value.trim();
    goSearch({ reset: true });
    return;
  }
  if (e.key === "Enter" && e.target.closest?.("#loginM") && !e.target.matches("textarea,button")) {
    e.preventDefault();
    const tab = $("[data-auth-tab].active")?.dataset.authTab || "login";
    const btn = { login: "#lSend", org: "#oRegister" }[tab];
    const el = btn ? $(btn) : null;
    if (el && !el.disabled) el.click();
    return;
  }
  if (e.key === "Enter" && e.target.closest?.("#applyM") && !e.target.matches("textarea,button")) {
    e.preventDefault();
    const el = $("#aSend");
    if (el && !el.disabled) el.click();
  }
});

/* ---------- application ---------- */
async function sendApplication() {
  const event = state.events.find(e => e.id === state.currentEventId);
  if (!event) { showMsg("#aInfo", "Событие не найдено. Обновите страницу."); return; }
  const payload = {
    eventId: event.id,
    name: ($("#aName")?.value || "").trim(),
    phone: normalizePhone($("#aPhone")?.value || ""),
    age: ($("#aAge")?.value || "").trim(),
    city: ($("#aCity")?.value || "").trim(),
    message: ($("#aMsg")?.value || "").trim()
  };
  if (payload.name.length < 2) { showMsg("#aInfo", "Укажите имя."); return; }
  if (!isPhone(payload.phone)) { showMsg("#aInfo", "Укажите телефон в формате +373 XX XXX XXX."); return; }
  if (payload.age && (+payload.age < 4 || +payload.age > 100)) { showMsg("#aInfo", "Проверьте возраст ребёнка."); return; }
  if (payload.message.length > 1000) { showMsg("#aInfo", "Сообщение слишком длинное."); return; }
  await withBusy($("#aSend"), async () => {
    try {
      await api("/api/applications", { method: "POST", body: payload, auth: hasSession() });
      showMsg("#aInfo", "Заявка отправлена! Организатор свяжется с вами.", true);
      if (hasSession()) await loadMe(false);
      announce("Заявка отправлена.");
    } catch (e) {
      showMsg("#aInfo", e.message || "Не удалось отправить заявку. Попробуйте позже.");
    }
  });
}

/* ---------- static bindings ---------- */
$("#cabBtn")?.addEventListener("click", () => {
  location.hash = getRole() === "admin" ? "#/admin" : "#/cabinet";
});
$("#registerBtn")?.addEventListener("click", () => openAuth("user"));
$("#loginBtn")?.addEventListener("click", () => {
  if (hasSession()) {
    if (!confirm("Выйти из аккаунта? Вход можно будет выполнить снова.")) return;
    doLogout();
  } else openAuth("login");
});
$("#aSend")?.addEventListener("click", sendApplication);
$("#lSend")?.addEventListener("click", doLogin);
$("#tgBtn")?.addEventListener("click", startTelegram);
$("#oRegister")?.addEventListener("click", doOrgRegister);

/* ---------- PWA: установка на устройство и офлайн-режим ---------- */
let installEvent = null;
const installBtn = $("#installBtn");
const isIosDevice = /iphone|ipad|ipod/i.test(navigator.userAgent);
function isStandalone() {
  try { return window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true; }
  catch { return false; }
}
function refreshInstallBtn() {
  if (!installBtn) return;
  installBtn.hidden = isStandalone() || !(installEvent || (isIosDevice && /safari/i.test(navigator.userAgent)));
}
window.addEventListener("beforeinstallprompt", e => {
  e.preventDefault();
  installEvent = e;
  refreshInstallBtn();
});
window.addEventListener("appinstalled", () => {
  installEvent = null;
  refreshInstallBtn();
  announce("Приложение установлено на устройство.");
});
installBtn?.addEventListener("click", async () => {
  if (installEvent) {
    try {
      installEvent.prompt();
      await installEvent.userChoice;
    } catch { /* пользователь закрыл системное окно */ }
    installEvent = null;
    refreshInstallBtn();
    return;
  }
  openModal($("#installM"));
});
refreshInstallBtn();

if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

$$(".mb").forEach(m => m.setAttribute("aria-hidden", "true"));
window.addEventListener("hashchange", () => { closeModals(); route(); window.scrollTo(0, 0); });
window.addEventListener("online", () => { if (state.loadState === "error") loadPublic(); });

/* Синхронизация входа между вкладками. */
window.addEventListener("storage", e => {
  try {
    if (e.key === REFRESH_KEY) {
      if (!e.newValue) {
        clearSession();
        resetUserState();
        authUI();
        if (["#/admin", "#/cabinet"].includes(location.hash.split("?")[0])) location.hash = "#/home";
        else render();
      } else if (!getAccessToken()) {
        refreshSession().then(r => {
          if (r === "ok") { authUI(); loadMe(false).then(() => render()).catch(() => {}); }
        });
      }
    }
    if (e.key === ROLE_KEY && e.newValue && !getAccessToken()) authUI();
  } catch { /* storage может быть недоступен */ }
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  if (hasSession() && !getAccessToken()) {
    refreshSession().then(r => {
      if (r === "ok") { authUI(); loadMe(false).then(() => render()).catch(() => {}); }
    });
  }
});

/* ---------- boot ---------- */
async function boot() {
  if (state.ready) return;
  state.ready = true;
  migrateLegacySession();
  authUI();
  fillCitySelects();
  bindPhones(document);
  const cached = restorePublicCache();
  route();
  /* Публичные данные грузим сразу, не дожидаясь проверки входа:
     так страница не «висит» на холодном старте сервера. */
  const publicLoad = loadPublic({ showLoading: !cached });
  if (hasSession()) {
    (async () => {
      if (!getAccessToken() && getRefreshToken()) await refreshSession();
      if (getAccessToken()) await loadMe(false);
      authUI();
      render();
    })().catch(() => {});
  }
  await publicLoad;
  if (getRole() === "admin" && location.hash.startsWith("#/admin") && state.adminState === "idle") loadAdmin();
  route();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}
})();
