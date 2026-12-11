/* Вход через Telegram-бота.

   Как это работает:
   1. Сайт просит /api/auth/telegram/start и получает одноразовый ticket.
   2. Открывается бот с командой /start <ticket>.
   3. Бот просит нажать «Отправить мой номер» (request_contact).
   4. Телефон приходит от Telegram вместе с id пользователя — подделать нельзя.
   5. Сайт опрашивает /api/auth/telegram/status и получает сессию.

   Токен бота и секрет вебхука хранятся только в Cloudflare. */

import {
  HttpError, json, readJson, cleanText, nowIso, rateLimit, audit,
  randomToken, sha256Hex
} from "../util.js";
import { tokenPair, publicUser } from "../auth.js";

const TICKET_TTL_MS = 10 * 60 * 1000;

function botToken(env) {
  const token = String(env.TELEGRAM_BOT_TOKEN || "").trim();
  if (!token) throw new HttpError(503, "Вход через Telegram ещё не настроен.", "telegram_not_configured");
  return token;
}

function siteUrl(env) {
  return String(env.SITE_URL || "https://young-pridnestrovian.duckdns.org").replace(/\/+$/, "");
}

async function tgApi(env, method, payload) {
  const res = await fetch(`https://api.telegram.org/bot${botToken(env)}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) {
    console.error("telegram api error:", method, res.status, data?.description || "");
    throw new HttpError(502, "Telegram временно недоступен. Попробуйте ещё раз.", "telegram_unavailable");
  }
  return data.result;
}

function displayName(from) {
  const name = cleanText([from.first_name, from.last_name].filter(Boolean).join(" "));
  return (name || cleanText(from.username) || "Участник").slice(0, 80);
}

function normalizePhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 15) return "";
  return "+" + digits;
}

async function sendMessage(env, chatId, text, extra = {}) {
  return tgApi(env, "sendMessage", { chat_id: chatId, text, parse_mode: "HTML", ...extra });
}

/* Имя бота можно не задавать вручную: спросим у Telegram и запомним на час. */
let botCache = { token: "", username: "", expires: 0 };
async function botUsername(env) {
  const configured = String(env.TELEGRAM_BOT_USERNAME || "").replace(/^@/, "").trim();
  if (configured) return configured;

  const token = botToken(env);
  if (botCache.token === token && botCache.expires > Date.now()) return botCache.username;

  const me = await tgApi(env, "getMe", {});
  const username = String(me?.username || "").trim();
  if (!username) throw new HttpError(503, "У Telegram-бота нет имени пользователя.", "telegram_not_configured");
  botCache = { token, username, expires: Date.now() + 60 * 60 * 1000 };
  return username;
}

/* ---------- вебхук ---------- */

async function replyNeedStart(env, chatId) {
  await sendMessage(env, chatId,
    "Привет! Чтобы войти на сайт «Юный Приднестровец», нажмите кнопку <b>«Продолжить в Telegram»</b> на сайте.",
    { reply_markup: { inline_keyboard: [[{ text: "Открыть сайт", url: siteUrl(env) }]] } }
  );
}

async function handleStart(env, chatId, from, ticketRaw) {
  if (!ticketRaw) {
    await replyNeedStart(env, chatId);
    return;
  }

  const hash = await sha256Hex(ticketRaw);
  const row = await env.DB.prepare("SELECT * FROM login_tickets WHERE ticket_hash = ?").bind(hash).first();
  if (!row || Date.parse(row.expires_at) <= Date.now() || row.status !== "pending") {
    await sendMessage(env, chatId,
      "Ссылка устарела. Вернитесь на сайт и нажмите <b>«Продолжить в Telegram»</b> ещё раз.",
      { reply_markup: { inline_keyboard: [[{ text: "Открыть сайт", url: siteUrl(env) }]] } }
    );
    return;
  }

  await env.DB.prepare("UPDATE login_tickets SET chat_id = ? WHERE ticket_hash = ?")
    .bind(String(chatId), hash).run();

  const name = cleanText(from.first_name) || "друг";
  await sendMessage(env, chatId,
    `Здравствуйте, ${name}! Нажмите кнопку ниже, чтобы подтвердить номер телефона и войти на сайт.`,
    {
      reply_markup: {
        keyboard: [[{ text: "📱 Отправить мой номер", request_contact: true }]],
        resize_keyboard: true,
        one_time_keyboard: true
      }
    }
  );
}

async function findTicketForChat(env, chatId) {
  return env.DB.prepare(
    "SELECT * FROM login_tickets WHERE chat_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1"
  ).bind(String(chatId)).first();
}

async function upsertTelegramUser(env, from, phone) {
  const telegramId = String(from.id);
  const username = cleanText(from.username).slice(0, 100) || null;
  const name = displayName(from);
  const now = nowIso();

  const existing = await env.DB.prepare("SELECT * FROM users WHERE telegram_id = ?").bind(telegramId).first();
  if (existing) {
    if (existing.status !== "active") throw new HttpError(403, "Аккаунт заблокирован.", "blocked");
    await env.DB.prepare(
      "UPDATE users SET phone = ?, telegram_username = ?, updated_at = ? WHERE id = ?"
    ).bind(phone, username, now, existing.id).run();
    return { ...existing, phone, telegram_username: username };
  }

  const created = {
    id: crypto.randomUUID(),
    role: "youth",
    name,
    email: `tg${telegramId}@telegram.local`,
    login: null,
    password_hash: "oauth$telegram",
    city: null,
    status: "active",
    email_verified: 1,
    token_version: 0,
    telegram_id: telegramId,
    telegram_username: username,
    phone,
    created_at: now,
    updated_at: now
  };

  await env.DB.prepare(`
    INSERT INTO users (id, role, name, email, login, password_hash, city, status,
      email_verified, token_version, telegram_id, telegram_username, phone, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    created.id, created.role, created.name, created.email, created.login, created.password_hash,
    created.city, created.status, created.email_verified, created.token_version,
    created.telegram_id, created.telegram_username, created.phone, created.created_at, created.updated_at
  ).run();

  return created;
}

async function handleContact(env, chatId, from, contact) {
  /* Telegram присылает contact.user_id только для собственного номера.
     Чужую визитку так отправить нельзя — сверяем на всякий случай. */
  if (String(contact?.user_id || "") !== String(from.id)) {
    await sendMessage(env, chatId, "Нужен именно ваш номер. Нажмите кнопку «Отправить мой номер».");
    return;
  }

  const phone = normalizePhone(contact.phone_number);
  if (!phone) {
    await sendMessage(env, chatId, "Не удалось прочитать номер. Попробуйте ещё раз.");
    return;
  }

  const ticket = await findTicketForChat(env, chatId);
  if (!ticket || Date.parse(ticket.expires_at) <= Date.now()) {
    await sendMessage(env, chatId,
      "Сессия входа истекла. Вернитесь на сайт и нажмите <b>«Продолжить в Telegram»</b> ещё раз.",
      { reply_markup: { inline_keyboard: [[{ text: "Открыть сайт", url: siteUrl(env) }]] } }
    );
    return;
  }

  let user;
  try {
    user = await upsertTelegramUser(env, from, phone);
  } catch (e) {
    if (e instanceof HttpError && e.code === "blocked") {
      await sendMessage(env, chatId, "Ваш аккаунт заблокирован администратором сайта.");
      return;
    }
    throw e;
  }

  await env.DB.prepare("UPDATE login_tickets SET status = 'approved', user_id = ? WHERE ticket_hash = ?")
    .bind(user.id, ticket.ticket_hash).run();
  await audit({ env }, user.id, "telegram_login", user.id);

  await sendMessage(env, chatId,
    "Готово! Номер подтверждён. Возвращайтесь на сайт — вход выполнится автоматически.",
    {
      reply_markup: {
        remove_keyboard: true,
        inline_keyboard: [[{ text: "Открыть сайт", url: siteUrl(env) }]]
      }
    }
  );
}

/* POST /api/auth/telegram/webhook — сюда пишет Telegram. */
export async function telegramWebhook(ctx) {
  const secret = String(ctx.env.TELEGRAM_WEBHOOK_SECRET || "");
  const got = ctx.request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
  if (!secret || got !== secret) {
    throw new HttpError(403, "Неверный секрет вебхука.", "forbidden");
  }

  const update = await readJson(ctx.request, 65536).catch(() => null);
  const msg = update?.message;
  if (!msg || msg.chat?.type !== "private") return json(ctx, { ok: true });

  const chatId = msg.chat.id;
  const from = msg.from || {};

  if (msg.contact) {
    await handleContact(ctx.env, chatId, from, msg.contact);
    return json(ctx, { ok: true });
  }

  const text = String(msg.text || "").trim();
  const start = text.match(/^\/start(?:\s+(\S+))?/);
  if (start) {
    await handleStart(ctx.env, chatId, from, start[1] || "");
    return json(ctx, { ok: true });
  }

  await replyNeedStart(ctx.env, chatId);
  return json(ctx, { ok: true });
}

/* POST /api/auth/telegram/start — сайт просит ссылку на бота. */
export async function telegramStart(ctx) {
  await rateLimit(ctx, "telegram_start", 30, 900);
  botToken(ctx.env);
  const username = await botUsername(ctx.env);

  const ticket = randomToken(18);
  const hash = await sha256Hex(ticket);
  const now = nowIso();
  const expiresAt = new Date(Date.now() + TICKET_TTL_MS).toISOString();

  await ctx.env.DB.prepare(
    "INSERT INTO login_tickets (ticket_hash, status, created_at, expires_at) VALUES (?, 'pending', ?, ?)"
  ).bind(hash, now, expiresAt).run();

  return json(ctx, {
    ticket,
    url: `https://t.me/${username}?start=${encodeURIComponent(ticket)}`,
    expiresIn: Math.floor(TICKET_TTL_MS / 1000)
  });
}

/* GET /api/auth/telegram/status?ticket=... — сайт проверяет, подтвердил ли человек номер. */
export async function telegramStatus(ctx) {
  await rateLimit(ctx, "telegram_status", 500, 900);
  const ticket = cleanText(ctx.url.searchParams.get("ticket"));
  if (!ticket) throw new HttpError(400, "Не передан код входа.", "validation");

  const hash = await sha256Hex(ticket);
  const row = await ctx.env.DB.prepare("SELECT * FROM login_tickets WHERE ticket_hash = ?").bind(hash).first();
  if (!row) return json(ctx, { status: "expired" });
  if (Date.parse(row.expires_at) <= Date.now()) {
    await ctx.env.DB.prepare("DELETE FROM login_tickets WHERE ticket_hash = ?").bind(hash).run();
    return json(ctx, { status: "expired" });
  }
  if (row.status !== "approved" || !row.user_id) return json(ctx, { status: "pending" });

  const user = await ctx.env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(row.user_id).first();
  if (!user || user.status !== "active") {
    await ctx.env.DB.prepare("DELETE FROM login_tickets WHERE ticket_hash = ?").bind(hash).run();
    throw new HttpError(403, "Аккаунт заблокирован.", "blocked");
  }

  await ctx.env.DB.prepare("DELETE FROM login_tickets WHERE ticket_hash = ?").bind(hash).run();
  const pair = await tokenPair(ctx, user);
  return json(ctx, { status: "ok", ...pair, provider: "telegram", user: publicUser(user) });
}
