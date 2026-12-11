/* Проверка ID-токенов Google и вход по ним. */

import {
  HttpError, json, readJson, cleanText, nowIso, rateLimit, audit, b64urlDecode
} from "./util.js";
import { tokenPair } from "./auth.js";

const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
const GOOGLE_JWKS = "https://www.googleapis.com/oauth2/v3/certs";
const JWKS_TTL_MS = 60 * 60 * 1000;
const jwksCache = new Map();

async function loadJwks(url) {
  const cached = jwksCache.get(url);
  if (cached && cached.expires > Date.now()) return cached.keys;

  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) {
    throw new HttpError(502, "Не удалось проверить вход через Google. Попробуйте позже.", "google_unavailable");
  }
  const data = await res.json().catch(() => null);
  const keys = Array.isArray(data?.keys) ? data.keys : [];
  if (!keys.length) {
    throw new HttpError(502, "Google вернул пустой набор ключей.", "google_unavailable");
  }
  jwksCache.set(url, { keys, expires: Date.now() + JWKS_TTL_MS });
  return keys;
}

async function importJwk(jwk) {
  const alg = String(jwk.alg || "RS256");
  if (alg === "ES256") {
    return crypto.subtle.importKey(
      "jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]
    );
  }
  if (alg !== "RS256") throw new HttpError(401, "Неподдерживаемый алгоритм токена.", "invalid_token");
  return crypto.subtle.importKey(
    "jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]
  );
}

/* Проверяет подпись и стандартные поля ID-токена (JWT от Google). */
export async function verifyGoogleIdToken(env, rawToken) {
  const token = cleanText(rawToken);
  const parts = token.split(".");
  if (parts.length !== 3) throw new HttpError(400, "Некорректный токен Google.", "invalid_token");

  let header, payload;
  try {
    header = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[0])));
    payload = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1])));
  } catch {
    throw new HttpError(400, "Некорректный токен Google.", "invalid_token");
  }
  if (!header || !payload) throw new HttpError(400, "Некорректный токен Google.", "invalid_token");

  const jwksUrl = String(env.GOOGLE_JWKS_URL || GOOGLE_JWKS);
  const keys = await loadJwks(jwksUrl);
  const jwk = keys.find(k => k.kid && k.kid === header.kid)
    || (!header.kid && keys.length === 1 ? keys[0] : null);
  if (!jwk) throw new HttpError(401, "Google не подтвердил подпись токена.", "invalid_token");

  let ok = false;
  try {
    const key = await importJwk(jwk);
    const params = String(jwk.alg || "RS256") === "ES256"
      ? { name: "ECDSA", hash: "SHA-256" }
      : { name: "RSASSA-PKCS1-v1_5" };
    ok = await crypto.subtle.verify(
      params, key, b64urlDecode(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
  } catch {
    ok = false;
  }
  if (!ok) throw new HttpError(401, "Подпись токена Google неверна.", "invalid_token");

  const now = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(payload.exp) || payload.exp <= now) {
    throw new HttpError(401, "Срок действия входа через Google истёк. Попробуйте снова.", "token_expired");
  }
  if (Number.isFinite(payload.iat) && payload.iat > now + 120) {
    throw new HttpError(401, "Некорректное время токена Google.", "invalid_token");
  }

  const issuers = Array.isArray(payload.iss) ? payload.iss : [payload.iss];
  if (!issuers.some(iss => GOOGLE_ISSUERS.includes(iss))) {
    throw new HttpError(401, "Токен выдан не Google.", "invalid_token");
  }

  const clientId = String(env.GOOGLE_CLIENT_ID || "");
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!clientId || !audiences.includes(clientId)) {
    throw new HttpError(401, "Токен выдан для другого приложения.", "invalid_token");
  }

  return payload;
}

function isVerified(value) {
  return value === true || value === "true" || value === 1;
}

/* Ищем аккаунт по Google ID, затем по почте. Новый — создаём. */
async function upsertGoogleUser(env, claims) {
  const sub = String(claims.sub || "");
  const email = String(claims.email || "").trim().toLowerCase();
  const name = cleanText(claims.name || claims.given_name || email.split("@")[0] || "Участник").slice(0, 80);
  const avatar = String(claims.picture || "").slice(0, 500);
  const now = nowIso();

  let user = await env.DB.prepare("SELECT * FROM users WHERE google_id = ?").bind(sub).first();
  if (user) {
    if (user.status !== "active") {
      throw new HttpError(403, "Аккаунт заблокирован.", "blocked");
    }
    if (avatar && avatar !== user.avatar) {
      await env.DB.prepare("UPDATE users SET avatar = ?, updated_at = ? WHERE id = ?")
        .bind(avatar, now, user.id).run();
      user.avatar = avatar;
    }
    return user;
  }

  const byEmail = await env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
  if (byEmail) {
    if (byEmail.status !== "active") {
      throw new HttpError(403, "Аккаунт заблокирован.", "blocked");
    }
    if (byEmail.google_id && byEmail.google_id !== sub) {
      throw new HttpError(409, "К этой почте уже привязан другой аккаунт Google.", "conflict");
    }
    await env.DB.prepare("UPDATE users SET google_id = ?, avatar = ?, updated_at = ? WHERE id = ?")
      .bind(sub, avatar || byEmail.avatar || null, now, byEmail.id).run();
    return { ...byEmail, google_id: sub, avatar: avatar || byEmail.avatar || null };
  }

  const created = {
    id: crypto.randomUUID(),
    role: "youth",
    name,
    email,
    login: null,
    password_hash: "oauth$google",
    city: null,
    status: "active",
    email_verified: 1,
    token_version: 0,
    google_id: sub,
    avatar: avatar || null,
    created_at: now,
    updated_at: now
  };

  await env.DB.prepare(`
    INSERT INTO users (id, role, name, email, login, password_hash, city, status,
      email_verified, token_version, google_id, avatar, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    created.id, created.role, created.name, created.email, created.login, created.password_hash,
    created.city, created.status, created.email_verified, created.token_version,
    created.google_id, created.avatar, created.created_at, created.updated_at
  ).run();

  return created;
}

/* POST /api/auth/google { credential } — credential это ID-токен от Google. */
export async function googleAuth(ctx) {
  await rateLimit(ctx, "google_auth", 60, 900);
  const body = await readJson(ctx.request);
  const credential = String(body.credential || "");
  if (!credential) throw new HttpError(400, "Google не передал токен входа.", "validation");

  if (!String(ctx.env.GOOGLE_CLIENT_ID || "")) {
    throw new HttpError(503, "Вход через Google ещё не настроен.", "google_not_configured");
  }

  const claims = await verifyGoogleIdToken(ctx.env, credential);
  if (!claims.email || !isVerified(claims.email_verified)) {
    throw new HttpError(403, "Google не подтвердил адрес электронной почты.", "email_unverified");
  }

  const user = await upsertGoogleUser(ctx.env, claims);
  const pair = await tokenPair(ctx, { ...user, avatar: user.avatar || "" });
  await audit(ctx, user.id, "google_login", user.id);
  return json(ctx, { ...pair, provider: "google" });
}
