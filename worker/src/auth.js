/* Пароли, JWT, refresh-сессии, проверка прав. */

import {
  HttpError, b64urlEncode, b64urlDecode, timingSafeEqual,
  nowIso, addDaysIso, randomToken, sha256Hex, cleanText
} from "./util.js";

const PBKDF2_ITERATIONS = 100000;
const ACCESS_TTL_SECONDS = 30 * 60;
const REFRESH_TTL_DAYS = 30;
/* Сколько секунд старый refresh-токен ещё принимается после ротации.
   Гасит гонку между вкладками и повтор запроса после обрыва связи. */
const REFRESH_GRACE_SECONDS = 180;

async function deriveBits(password, salt, iterations) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(String(password)),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    key,
    256
  );
  return new Uint8Array(bits);
}

function toHex(bytes) {
  return [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
}

export async function hashPassword(password) {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const hash = await deriveBits(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${b64urlEncode(salt)}$${toHex(hash)}`;
}

export async function verifyPassword(password, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 10000 || iterations > 600000) return false;
  try {
    const salt = b64urlDecode(parts[2]);
    const expected = parts[3].toLowerCase();
    const actual = toHex(await deriveBits(password, salt, iterations));
    return timingSafeEqual(actual, expected);
  } catch { return false; }
}

export async function dummyPasswordCheck(password) {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  await deriveBits(password, salt, PBKDF2_ITERATIONS);
  return false;
}

function jwtSecret(env) {
  const secret = String(env.JWT_SECRET || "");
  if (secret.length < 32) {
    throw new HttpError(500, "Сервер не настроен: JWT_SECRET отсутствует или короче 32 символов.", "server_config");
  }
  return secret;
}

const keyCache = new Map();
async function hmacKey(secret) {
  if (keyCache.has(secret)) return keyCache.get(secret);
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
  keyCache.set(secret, key);
  return key;
}

export async function signJwt(payload, env) {
  const header = b64urlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64urlEncode(JSON.stringify(payload));
  const data = `${header}.${body}`;
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(jwtSecret(env)), new TextEncoder().encode(data));
  return `${data}.${b64urlEncode(new Uint8Array(sig))}`;
}

export async function verifyJwt(token, env) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) throw new HttpError(401, "Некорректный токен.", "unauthorized");
  let header, payload;
  try {
    header = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[0])));
    payload = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1])));
  } catch {
    throw new HttpError(401, "Некорректный токен.", "unauthorized");
  }
  if (header?.alg !== "HS256") throw new HttpError(401, "Некорректный токен.", "unauthorized");
  const data = `${parts[0]}.${parts[1]}`;
  const sig = b64urlDecode(parts[2]);
  const ok = await crypto.subtle.verify("HMAC", await hmacKey(jwtSecret(env)), sig, new TextEncoder().encode(data));
  if (!ok) throw new HttpError(401, "Подпись токена неверна.", "unauthorized");
  if (!payload || typeof payload !== "object") throw new HttpError(401, "Некорректный токен.", "unauthorized");
  if (payload.iss !== "youngpmr") throw new HttpError(401, "Некорректный токен.", "unauthorized");
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(payload.exp) || payload.exp <= now) {
    throw new HttpError(401, "Сессия истекла. Войдите снова.", "token_expired");
  }
  return payload;
}

export function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    role: user.role,
    name: user.name,
    email: user.email,
    city: user.city || "",
    status: user.status,
    email_verified: Number(user.email_verified) ? 1 : 0,
    avatar: user.avatar || "",
    phone: user.phone || "",
    telegram: user.telegram_username || "",
    provider: user.google_id ? "google" : user.telegram_id ? "telegram" : "password",
    created_at: user.created_at
  };
}

export async function getUserById(env, id) {
  return env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
}

export async function getUserByLogin(env, login) {
  const value = cleanText(login).toLowerCase();
  return env.DB.prepare("SELECT * FROM users WHERE email = ?1 OR login = ?1").bind(value).first();
}

export async function getOrgForUser(env, userId) {
  return env.DB.prepare("SELECT * FROM organizations WHERE user_id = ?").bind(userId).first();
}

export async function issueAccessToken(user, env) {
  const now = Math.floor(Date.now() / 1000);
  return signJwt({
    sub: user.id,
    role: user.role,
    name: user.name,
    ver: Number(user.token_version || 0),
    iat: now,
    exp: now + ACCESS_TTL_SECONDS,
    iss: "youngpmr"
  }, env);
}

export async function issueRefreshToken(ctx, user) {
  const raw = randomToken(32);
  const hash = await sha256Hex(raw);
  const now = nowIso();
  await ctx.env.DB.prepare(`
    INSERT INTO refresh_tokens (id, user_id, token_hash, created_at, expires_at, user_agent, ip_hash)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).bind(
    crypto.randomUUID(),
    user.id,
    hash,
    now,
    addDaysIso(REFRESH_TTL_DAYS),
    String(ctx.request.headers.get("User-Agent") || "").slice(0, 300),
    await sha256Hex((ctx.request.headers.get("CF-Connecting-IP") || "") + "|" + (ctx.env.IP_SALT || "youngpmr"))
  ).run();
  return raw;
}

export async function tokenPair(ctx, user) {
  const [token, refreshToken] = await Promise.all([
    issueAccessToken(user, ctx.env),
    issueRefreshToken(ctx, user)
  ]);
  return {
    token,
    refreshToken,
    role: user.role,
    name: user.name,
    user: publicUser(user)
  };
}

export async function rotateRefresh(ctx, rawToken) {
  const raw = cleanText(rawToken);
  if (!raw) throw new HttpError(400, "Не передан refresh-токен.", "validation");
  const hash = await sha256Hex(raw);
  const row = await ctx.env.DB.prepare(`
    SELECT rt.id AS rt_id, rt.expires_at, rt.revoked_at, u.*
    FROM refresh_tokens rt
    JOIN users u ON u.id = rt.user_id
    WHERE rt.token_hash = ?
  `).bind(hash).first();

  if (!row || Date.parse(row.expires_at) <= Date.now()) {
    throw new HttpError(401, "Сессия истекла. Войдите снова.", "token_expired");
  }
  if (row.status !== "active") {
    throw new HttpError(403, "Аккаунт заблокирован.", "blocked");
  }

  const now = Date.now();
  if (row.revoked_at) {
    /* Токен уже был обменян (вторая вкладка или повтор после сбоя сети).
       Принимаем его короткое время после ротации, иначе не выходим из аккаунта. */
    const rotatedAt = Date.parse(row.revoked_at);
    if (!(now - rotatedAt <= REFRESH_GRACE_SECONDS * 1000)) {
      throw new HttpError(401, "Сессия истекла. Войдите снова.", "token_expired");
    }
  } else {
    await ctx.env.DB.prepare("UPDATE refresh_tokens SET revoked_at = ? WHERE id = ?")
      .bind(nowIso(), row.rt_id).run();
  }
  return tokenPair(ctx, row);
}

export async function revokeRefresh(ctx, rawToken) {
  const raw = cleanText(rawToken);
  if (!raw) return;
  const hash = await sha256Hex(raw);
  await ctx.env.DB.prepare("UPDATE refresh_tokens SET revoked_at = ?, expires_at = ? WHERE token_hash = ? AND revoked_at IS NULL")
    .bind(nowIso(), nowIso(), hash).run();
}

export async function revokeAllSessions(ctx, userId) {
  await ctx.env.DB.batch([
    ctx.env.DB.prepare("UPDATE refresh_tokens SET revoked_at = ?, expires_at = ? WHERE user_id = ? AND revoked_at IS NULL")
      .bind(nowIso(), nowIso(), userId),
    ctx.env.DB.prepare("UPDATE users SET token_version = token_version + 1, updated_at = ? WHERE id = ?")
      .bind(nowIso(), userId)
  ]);
}

export async function authenticate(ctx, { optional = false } = {}) {
  const header = ctx.request.headers.get("Authorization") || "";
  if (!header) {
    if (optional) return null;
    throw new HttpError(401, "Нужно войти в аккаунт.", "unauthorized");
  }
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) throw new HttpError(401, "Некорректный заголовок авторизации.", "unauthorized");
  let payload;
  try { payload = await verifyJwt(match[1], ctx.env); }
  catch (e) {
    if (optional) throw e;
    throw e;
  }
  const user = await getUserById(ctx.env, payload.sub);
  if (!user) throw new HttpError(401, "Аккаунт не найден.", "unauthorized");
  if (user.status !== "active") throw new HttpError(403, "Аккаунт заблокирован.", "blocked");
  if (Number(user.token_version || 0) !== Number(payload.ver || 0)) {
    throw new HttpError(401, "Сессия устарела. Войдите снова.", "token_expired");
  }
  return user;
}

export async function requireUser(ctx) {
  return authenticate(ctx);
}

export async function requireAdmin(ctx) {
  const user = await authenticate(ctx);
  if (user.role !== "admin") throw new HttpError(403, "Недостаточно прав.", "forbidden");
  return user;
}

export async function requireOrg(ctx) {
  const user = await authenticate(ctx);
  if (user.role !== "org") throw new HttpError(403, "Это действие доступно только организации.", "forbidden");
  const org = await getOrgForUser(ctx.env, user.id);
  if (!org) throw new HttpError(403, "Организация не найдена.", "forbidden");
  return { user, org };
}
