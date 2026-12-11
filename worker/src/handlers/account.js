/* Аккаунты, профиль, избранное, заявки. */

import {
  HttpError, json, readJson, str, isEmail, cleanText,
  nowIso, hashIp, rateLimit, audit
} from "../util.js";
import {
  hashPassword, verifyPassword, dummyPasswordCheck, getUserByLogin, getUserById,
  tokenPair, rotateRefresh, revokeRefresh, revokeAllSessions, authenticate, requireUser, publicUser
} from "../auth.js";
import { EVENT_COLUMNS, eventOut } from "../events.js";

function orgOut(org) {
  if (!org) return null;
  return {
    id: org.id,
    name: org.name,
    type: org.type,
    city: org.city,
    description: org.description || "",
    phone: org.phone || "",
    telegram: org.telegram || "",
    site: org.site || "",
    status: org.status,
    verified: Number(org.verified) ? 1 : 0,
    code_used: org.code_used || "",
    created_at: org.created_at
  };
}

function appOut(row) {
  return {
    id: row.id,
    eventId: row.event_id,
    eventTitle: row.event_title,
    name: row.name,
    phone: row.phone,
    age: row.age,
    city: row.city || "",
    message: row.message || "",
    status: row.status,
    createdAt: row.created_at
  };
}

export async function register(ctx) {
  await rateLimit(ctx, "register", 5, 3600);
  const body = await readJson(ctx.request);
  const name = str(body.name, "имя", { min: 2, max: 80, required: true });
  const email = str(body.email, "электронную почту", { max: 190, required: true }).toLowerCase();
  const password = String(body.password || "");
  const city = str(body.city, "город", { max: 80 });

  if (!isEmail(email)) throw new HttpError(400, "Укажите корректную электронную почту.", "validation");
  if (password.length < 8) throw new HttpError(400, "Пароль должен содержать не менее 8 символов.", "validation");
  if (password.length > 200) throw new HttpError(400, "Пароль слишком длинный.", "validation");

  const exists = await ctx.env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first();
  if (exists) throw new HttpError(409, "Аккаунт с такой почтой уже существует.", "conflict");

  const now = nowIso();
  const user = {
    id: crypto.randomUUID(),
    role: "youth",
    name,
    email,
    login: null,
    password_hash: await hashPassword(password),
    city,
    status: "active",
    token_version: 0,
    created_at: now,
    updated_at: now
  };

  try {
    await ctx.env.DB.prepare(`
      INSERT INTO users (id, role, name, email, login, password_hash, city, status, token_version, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      user.id, user.role, user.name, user.email, user.login, user.password_hash,
      user.city, user.status, user.token_version, user.created_at, user.updated_at
    ).run();
  } catch {
    throw new HttpError(409, "Аккаунт с такой почтой уже существует.", "conflict");
  }

  const pair = await tokenPair(ctx, user);
  await audit(ctx, user.id, "register", user.id);
  return json(ctx, { ...pair, message: "Аккаунт создан." }, 201);
}

export async function login(ctx) {
  const body = await readJson(ctx.request);
  const loginValue = str(body.login, "логин", { max: 190, required: true });
  const password = String(body.password || "");
  await rateLimit(ctx, "login", 10, 900, loginValue);

  const user = await getUserByLogin(ctx.env, loginValue);
  if (!user) {
    await dummyPasswordCheck(password);
    throw new HttpError(401, "Неверный логин или пароль.", "invalid_credentials");
  }
  const ok = await verifyPassword(password, user.password_hash);
  if (!ok) throw new HttpError(401, "Неверный логин или пароль.", "invalid_credentials");
  if (user.status !== "active") throw new HttpError(403, "Аккаунт заблокирован.", "blocked");

  const pair = await tokenPair(ctx, user);
  return json(ctx, pair);
}

export async function adminLogin(ctx) {
  await rateLimit(ctx, "admin_login", 5, 900);
  const body = await readJson(ctx.request);
  const loginValue = str(body.login, "логин", { max: 190, required: true });
  const password = String(body.password || "");

  const user = await getUserByLogin(ctx.env, loginValue);
  if (!user) {
    await dummyPasswordCheck(password);
    throw new HttpError(401, "Неверный логин или пароль.", "invalid_credentials");
  }
  if (user.role !== "admin" || user.status !== "active") {
    await dummyPasswordCheck(password);
    throw new HttpError(401, "Неверный логин или пароль.", "invalid_credentials");
  }
  const ok = await verifyPassword(password, user.password_hash);
  if (!ok) throw new HttpError(401, "Неверный логин или пароль.", "invalid_credentials");

  const pair = await tokenPair(ctx, user);
  await audit(ctx, user.id, "admin_login", user.id);
  return json(ctx, pair);
}

export async function refresh(ctx) {
  await rateLimit(ctx, "refresh", 60, 3600);
  const body = await readJson(ctx.request);
  const pair = await rotateRefresh(ctx, body.refreshToken);
  return json(ctx, pair);
}

export async function logout(ctx) {
  const body = await readJson(ctx.request).catch(() => ({}));
  await revokeRefresh(ctx, body.refreshToken);
  return json(ctx, { ok: true });
}

export async function me(ctx) {
  const user = await requireUser(ctx);
  const [favRows, appRows] = await Promise.all([
    ctx.env.DB.prepare("SELECT event_id FROM favorites WHERE user_id = ? ORDER BY created_at DESC")
      .bind(user.id).all(),
    ctx.env.DB.prepare(`
      SELECT id, event_id, event_title, message, status, created_at
      FROM applications WHERE user_id = ? ORDER BY created_at DESC LIMIT 200
    `).bind(user.id).all()
  ]);

  let org = null, orgEvents = [], orgApps = [];
  if (user.role === "org") {
    org = await ctx.env.DB.prepare("SELECT * FROM organizations WHERE user_id = ?").bind(user.id).first();
    if (org) {
      const [evRows, appRows2] = await Promise.all([
        ctx.env.DB.prepare(`
          SELECT ${EVENT_COLUMNS} FROM events WHERE org_id = ? ORDER BY COALESCE(date, '') DESC, created_at DESC
        `).bind(org.id).all(),
        ctx.env.DB.prepare(`
          SELECT id, event_id, event_title, name, phone, age, city, message, status, created_at
          FROM applications WHERE org_id = ? ORDER BY created_at DESC LIMIT 300
        `).bind(org.id).all()
      ]);
      orgEvents = (evRows.results || []).map(eventOut);
      orgApps = (appRows2.results || []).map(appOut);
    }
  }

  return json(ctx, {
    user: publicUser(user),
    favorites: (favRows.results || []).map(r => r.event_id),
    applications: (appRows.results || []).map(r => ({
      id: r.id,
      eventId: r.event_id,
      eventTitle: r.event_title,
      message: r.message || "",
      status: r.status,
      createdAt: r.created_at
    })),
    org: orgOut(org),
    orgEvents,
    orgApplications: orgApps
  });
}

export async function updateMe(ctx) {
  const user = await requireUser(ctx);
  const body = await readJson(ctx.request);
  const name = str(body.name, "имя", { min: 2, max: 120, required: true });
  const city = str(body.city, "город", { max: 80 });
  const now = nowIso();

  if (user.role === "org") {
    const org = await ctx.env.DB.prepare("SELECT * FROM organizations WHERE user_id = ?").bind(user.id).first();
    if (!org) throw new HttpError(404, "Организация не найдена.", "not_found");
    const phone = str(body.phone, "телефон", { max: 30 });
    const telegram = str(body.telegram, "Telegram", { max: 100 });
    const site = str(body.site, "сайт", { max: 300 });
    const description = str(body.description, "описание", { max: 2000 });
    if (site && !/^https?:\/\/[^\s]+$/i.test(site) && !/^[a-z0-9.-]+\.[a-z]{2,}(?:[/?#][^\s]*)?$/i.test(site)) {
      throw new HttpError(400, "Укажите корректный адрес сайта.", "validation");
    }
    await ctx.env.DB.batch([
      ctx.env.DB.prepare("UPDATE users SET name = ?, city = ?, updated_at = ? WHERE id = ?")
        .bind(name, city, now, user.id),
      ctx.env.DB.prepare(`
        UPDATE organizations SET name = ?, city = ?, phone = ?, telegram = ?, site = ?, description = ?, updated_at = ?
        WHERE id = ?
      `).bind(name, city, phone, telegram, site, description, now, org.id),
      ctx.env.DB.prepare("UPDATE events SET org = ?, updated_at = ? WHERE org_id = ?")
        .bind(name, now, org.id)
    ]);
    await audit(ctx, user.id, "profile_update", org.id);
  } else {
    await ctx.env.DB.prepare("UPDATE users SET name = ?, city = ?, updated_at = ? WHERE id = ?")
      .bind(name, city, now, user.id).run();
    await audit(ctx, user.id, "profile_update", user.id);
  }
  return json(ctx, { ok: true });
}

export async function changePassword(ctx) {
  const user = await requireUser(ctx);
  await rateLimit(ctx, "password_change", 10, 3600, user.id);
  const body = await readJson(ctx.request);
  const current = String(body.currentPassword || "");
  const next = String(body.newPassword || "");
  if (!current) throw new HttpError(400, "Укажите текущий пароль.", "validation");
  if (next.length < 8) throw new HttpError(400, "Новый пароль — не менее 8 символов.", "validation");
  if (next.length > 200) throw new HttpError(400, "Новый пароль слишком длинный.", "validation");
  if (next === current) throw new HttpError(400, "Новый пароль должен отличаться от текущего.", "validation");

  const fresh = await getUserById(ctx.env, user.id);
  if (!fresh || !(await verifyPassword(current, fresh.password_hash))) {
    throw new HttpError(400, "Текущий пароль указан неверно.", "invalid_password");
  }

  await ctx.env.DB.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?")
    .bind(await hashPassword(next), nowIso(), user.id).run();
  /* Отзываем все сессии, включая текущую, и сразу выдаём новую пару —
     остальные устройства выйдут, это устройство останется в аккаунте. */
  await revokeAllSessions(ctx, user.id);
  const updated = await getUserById(ctx.env, user.id);
  const pair = await tokenPair(ctx, updated);
  await audit(ctx, user.id, "password_change", user.id);
  return json(ctx, pair);
}

export async function toggleFavorite(ctx) {
  const user = await requireUser(ctx);
  await rateLimit(ctx, "favorite", 60, 3600);
  const body = await readJson(ctx.request);
  const eventId = str(body.eventId, "событие", { max: 80, required: true });

  const event = await ctx.env.DB.prepare("SELECT id FROM events WHERE id = ? AND status = 'published'")
    .bind(eventId).first();
  if (!event) throw new HttpError(404, "Событие не найдено.", "not_found");

  const fav = await ctx.env.DB.prepare("SELECT event_id FROM favorites WHERE user_id = ? AND event_id = ?")
    .bind(user.id, eventId).first();
  if (fav) {
    await ctx.env.DB.prepare("DELETE FROM favorites WHERE user_id = ? AND event_id = ?")
      .bind(user.id, eventId).run();
  } else {
    try {
      await ctx.env.DB.prepare("INSERT INTO favorites (user_id, event_id, created_at) VALUES (?, ?, ?)")
        .bind(user.id, eventId, nowIso()).run();
    } catch { /* уже добавлено */ }
  }

  const rows = await ctx.env.DB.prepare("SELECT event_id FROM favorites WHERE user_id = ? ORDER BY created_at DESC")
    .bind(user.id).all();
  return json(ctx, { favorites: (rows.results || []).map(r => r.event_id) });
}

export async function registerOrg(ctx) {
  await rateLimit(ctx, "org_register", 5, 3600);
  const body = await readJson(ctx.request);
  const code = str(body.code, "код организации", { min: 8, max: 8, required: true }).toUpperCase();
  if (!/^[A-HJ-NP-Z2-9]{8}$/.test(code)) {
    throw new HttpError(400, "Код организации должен состоять из 8 латинских букв и цифр.", "validation");
  }
  const name = str(body.name, "название организации", { min: 2, max: 120, required: true });
  const type = str(body.type, "тип организации", { min: 2, max: 60, required: true });
  const city = str(body.city, "город", { min: 2, max: 80, required: true });
  const description = str(body.description, "описание", { max: 1500 });
  const phone = str(body.phone, "телефон", { max: 30 });
  const telegram = str(body.telegram, "Telegram", { max: 100 });
  const email = str(body.email, "электронную почту", { max: 190, required: true }).toLowerCase();
  const password = String(body.password || "");

  if (!isEmail(email)) throw new HttpError(400, "Укажите корректную электронную почту.", "validation");
  if (password.length < 8) throw new HttpError(400, "Пароль должен содержать не менее 8 символов.", "validation");
  if (password.length > 200) throw new HttpError(400, "Пароль слишком длинный.", "validation");

  const exists = await ctx.env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first();
  if (exists) throw new HttpError(409, "Аккаунт с такой почтой уже существует.", "conflict");

  const now = nowIso();
  const codeRow = await ctx.env.DB.prepare(`
    SELECT code FROM org_codes
    WHERE code = ? AND status = 'active' AND (expires_at IS NULL OR expires_at > ?)
  `).bind(code, now).first();
  if (!codeRow) throw new HttpError(400, "Код недействителен, уже использован или истёк.", "invalid_code");

  const userId = crypto.randomUUID();
  const orgId = crypto.randomUUID();
  const hash = await hashPassword(password);

  // Сначала создаём аккаунт и организацию, затем атомарно забираем код.
  // Такой порядок важен: org_codes.used_by ссылается на users(id), поэтому
  // пользователь должен существовать до записи used_by (D1 включает FK).
  // Если код перехватили параллельно — удаляем только что созданный аккаунт.
  try {
    await ctx.env.DB.batch([
      ctx.env.DB.prepare(`
        INSERT INTO users (id, role, name, email, login, password_hash, city, status, token_version, created_at, updated_at)
        VALUES (?, 'org', ?, ?, NULL, ?, ?, 'active', 0, ?, ?)
      `).bind(userId, name, email, hash, city, now, now),
      ctx.env.DB.prepare(`
        INSERT INTO organizations
          (id, user_id, name, type, city, description, phone, telegram, site, status, verified, code_used, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 'pending', 0, ?, ?, ?)
      `).bind(orgId, userId, name, type, city, description, phone, telegram, code, now, now)
    ]);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(409, "Не удалось создать организацию. Проверьте данные.", "conflict");
  }

  const claimed = await ctx.env.DB.prepare(`
    UPDATE org_codes SET status = 'used', used_by = ?, used_at = ?
    WHERE code = ? AND status = 'active' AND (expires_at IS NULL OR expires_at > ?)
  `).bind(userId, now, code, now).run().catch(() => null);
  if (!claimed || !claimed.meta?.changes) {
    await ctx.env.DB.prepare("DELETE FROM users WHERE id = ?").bind(userId).run().catch(() => {});
    throw new HttpError(400, "Код уже использован. Запросите новый у администратора.", "invalid_code");
  }

  const user = {
    id: userId, role: "org", name, email, city, status: "active",
    token_version: 0, created_at: now, updated_at: now
  };
  const pair = await tokenPair(ctx, user);
  await audit(ctx, userId, "org_register", orgId, { code });
  return json(ctx, {
    ...pair,
    message: "Заявка организации отправлена. Администратор проверит её и откроет публикацию событий."
  }, 201);
}

export async function createApplication(ctx) {
  const user = await authenticate(ctx, { optional: true });
  await rateLimit(ctx, "application", 8, 3600);
  const body = await readJson(ctx.request);

  const eventId = str(body.eventId, "событие", { max: 80, required: true });
  const name = str(body.name, "имя", { min: 2, max: 80, required: true });
  const phone = str(body.phone, "телефон", { min: 5, max: 30, required: true });
  if (!/^\+373/.test(phone) || phone.replace(/\D/g, "").length < 8) {
    throw new HttpError(400, "Телефон должен начинаться с +373 и содержать не менее 8 цифр.", "validation");
  }
  const city = str(body.city, "город", { max: 80 });
  const message = str(body.message, "сообщение", { max: 1000 });
  let age = null;
  if (body.age !== "" && body.age !== null && body.age !== undefined) {
    age = Number(body.age);
    if (!Number.isInteger(age) || age < 4 || age > 100) {
      throw new HttpError(400, "Проверьте возраст ребёнка.", "validation");
    }
  }

  const event = await ctx.env.DB.prepare("SELECT id, title, org_id, status FROM events WHERE id = ?")
    .bind(eventId).first();
  if (!event || event.status !== "published") {
    throw new HttpError(404, "Событие не найдено или уже закрыто.", "not_found");
  }

  if (user) {
    const dup = await ctx.env.DB.prepare("SELECT id FROM applications WHERE event_id = ? AND user_id = ?")
      .bind(eventId, user.id).first();
    if (dup) throw new HttpError(409, "Вы уже отправляли заявку на это событие.", "conflict");
  }

  const id = crypto.randomUUID();
  try {
    await ctx.env.DB.prepare(`
      INSERT INTO applications
        (id, event_id, org_id, user_id, event_title, name, phone, age, city, message, status, ip_hash, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?)
    `).bind(
      id, eventId, event.org_id || null, user?.id || null, event.title,
      name, phone, age, city, message, await hashIp(ctx), nowIso(), nowIso()
    ).run();
  } catch {
    throw new HttpError(409, "Вы уже отправляли заявку на это событие.", "conflict");
  }

  await audit(ctx, user?.id || null, "application_create", id, { eventId });
  return json(ctx, { ok: true, application: { id, status: "new" } }, 201);
}
