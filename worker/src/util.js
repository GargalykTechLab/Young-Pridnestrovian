/* Общие утилиты Worker: ответы, CORS, валидация, лимиты, аудит. */

export class HttpError extends Error {
  constructor(status, message, code = "error", headers = {}) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

export const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "geolocation=(), camera=(), microphone=()",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains"
};

export function allowedOrigins(env) {
  return String(env.ALLOWED_ORIGINS || "")
    .split(",")
    .map(s => s.trim())
    .filter(Boolean);
}

export function isOriginAllowed(origin, env) {
  if (!origin) return true;
  const list = allowedOrigins(env);
  if (list.includes(origin)) return true;
  // Удобно для локальной разработки; в production список задаётся явно.
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

export function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const base = {
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Setup-Token",
    "Access-Control-Max-Age": "86400"
  };
  if (!origin) return base;
  if (!isOriginAllowed(origin, env)) return base;
  return { ...base, "Access-Control-Allow-Origin": origin };
}

export function json(ctx, data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...SECURITY_HEADERS,
      ...ctx.cors,
      ...extra
    }
  });
}

export function empty(ctx, status = 204, extra = {}) {
  return new Response(null, {
    status,
    headers: { ...SECURITY_HEADERS, ...ctx.cors, ...extra }
  });
}

export async function readJson(request, maxBytes = 32768) {
  const type = request.headers.get("Content-Type") || "";
  if (!/application\/json/i.test(type)) {
    throw new HttpError(415, "Ожидается JSON.", "unsupported_media_type");
  }
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > maxBytes) throw new HttpError(413, "Слишком большой запрос.", "too_large");
  const text = await request.text();
  if (text.length > maxBytes) throw new HttpError(413, "Слишком большой запрос.", "too_large");
  let value;
  try { value = JSON.parse(text); }
  catch { throw new HttpError(400, "Некорректный JSON.", "bad_json"); }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(400, "Ожидается JSON-объект.", "bad_json");
  }
  return value;
}

export function cleanText(value) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim();
}

export function str(value, field, opts = {}) {
  const { min = 0, max = 500, required = false } = opts;
  const s = cleanText(value);
  if (!s && required) throw new HttpError(400, `Укажите ${field}.`, "validation");
  if (s.length < min) throw new HttpError(400, `${field}: минимум ${min} символов.`, "validation");
  if (s.length > max) throw new HttpError(400, `${field}: максимум ${max} символов.`, "validation");
  return s;
}

export function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value || ""));
}

export function oneOf(value, allowed, field, fallback) {
  const s = cleanText(value).toLowerCase();
  const list = allowed.map(String);
  const found = list.find(x => x.toLowerCase() === s);
  if (found !== undefined) return found;
  if (fallback !== undefined && !s) return fallback;
  throw new HttpError(400, `Недопустимое значение: ${field}.`, "validation");
}

export function intOrNull(value, field, min, max) {
  if (value === "" || value === null || value === undefined) return null;
  const n = Number(value);
  if (n === 0) return null; // пустое поле формы приходит как 0
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new HttpError(400, `${field}: ожидается число от ${min} до ${max}.`, "validation");
  }
  return n;
}

export function validDate(value) {
  const s = cleanText(value);
  if (!s) return null;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) throw new HttpError(400, "Дата должна быть в формате ГГГГ-ММ-ДД.", "validation");
  const y = +m[1], mo = +m[2], d = +m[3];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    throw new HttpError(400, "Такой даты не существует.", "validation");
  }
  return s;
}

export function validTime(value) {
  const s = cleanText(value);
  if (!s) return null;
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) {
    throw new HttpError(400, "Время должно быть в формате ЧЧ:ММ.", "validation");
  }
  return s;
}

export function nowIso() {
  return new Date().toISOString();
}

export function addDaysIso(days) {
  return new Date(Date.now() + days * 86400000).toISOString();
}

export function getIp(request) {
  const h = request.headers;
  return (h.get("CF-Connecting-IP") || h.get("X-Forwarded-For")?.split(",")[0] || "0.0.0.0").trim();
}

export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(text)));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}

export async function hashIp(ctx) {
  return sha256Hex(getIp(ctx.request) + "|" + (ctx.env.IP_SALT || "youngpmr"));
}

function bytesToB64url(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function randomToken(bytes = 32) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return bytesToB64url(buf);
}

export function b64urlEncode(value) {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
  return bytesToB64url(bytes);
}

export function b64urlDecode(value) {
  const pad = "=".repeat((4 - value.length % 4) % 4);
  const bin = atob(String(value).replace(/-/g, "+").replace(/_/g, "/") + pad);
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}

export function timingSafeEqual(a, b) {
  const x = String(a), y = String(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export function randomCode(length = 8) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) out += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return out;
}

export async function rateLimit(ctx, bucket, limit, windowSec, identifier = "") {
  const now = Math.floor(Date.now() / 1000);
  const reset = now + windowSec;
  const who = identifier
    ? await sha256Hex(identifier.toLowerCase())
    : getIp(ctx.request);
  const key = `${bucket}:${who}`;
  await ctx.env.DB.prepare(`
    INSERT INTO rate_limits (key, count, reset_at) VALUES (?1, 1, ?2)
    ON CONFLICT(key) DO UPDATE SET
      count = CASE WHEN reset_at <= ?3 THEN 1 ELSE count + 1 END,
      reset_at = CASE WHEN reset_at <= ?3 THEN ?2 ELSE reset_at END
  `).bind(key, reset, now).run();
  const row = await ctx.env.DB.prepare("SELECT count, reset_at FROM rate_limits WHERE key = ?")
    .bind(key).first();
  if (row && row.count > limit) {
    const retry = Math.max(1, Number(row.reset_at) - now);
    throw new HttpError(429, "Слишком много запросов. Попробуйте позже.", "rate_limited", {
      "Retry-After": String(retry)
    });
  }
  // редкая очистка старых записей
  if (Math.random() < 0.01) {
    ctx.ctx?.waitUntil?.(
      ctx.env.DB.prepare("DELETE FROM rate_limits WHERE reset_at < ?").bind(now - 3600).run().catch(() => {})
    );
  }
}

export async function audit(ctx, actorId, action, target = null, meta = null) {
  try {
    const run = ctx.env.DB.prepare(`
      INSERT INTO audit_log (id, actor_id, action, target, meta, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).bind(
      crypto.randomUUID(),
      actorId,
      action,
      target,
      meta ? JSON.stringify(meta) : null,
      nowIso()
    ).run();
    if (ctx.ctx?.waitUntil) ctx.ctx.waitUntil(run.catch(() => {}));
    else await run.catch(() => {});
  } catch { /* аудит не должен ломать запрос */ }
}
