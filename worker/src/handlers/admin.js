/* Админ-панель: статистика, события, организации, коды, заявки, пользователи. */

import {
  HttpError, json, readJson, str, isEmail, rateLimit, audit,
  nowIso, addDaysIso, randomCode, timingSafeEqual, oneOf
} from "../util.js";
import {
  requireAdmin, hashPassword, tokenPair, revokeAllSessions
} from "../auth.js";
import {
  parseEventBody, parseOrgStatus, parseApplicationStatus,
  EVENT_COLUMNS, eventOut
} from "../events.js";

export async function getAdmin(ctx) {
  await requireAdmin(ctx);
  const now = nowIso();

  const [stats, events, orgs, codes, applications, users] = await Promise.all([
    ctx.env.DB.prepare(`
      SELECT
        (SELECT COUNT(*) FROM events) AS events,
        (SELECT COUNT(*) FROM organizations WHERE status = 'pending') AS pending_orgs,
        (SELECT COUNT(*) FROM applications) AS applications,
        (SELECT COUNT(*) FROM org_codes WHERE status = 'active' AND (expires_at IS NULL OR expires_at > ?)) AS active_codes,
        (SELECT COUNT(*) FROM users) AS users
    `).bind(now).first(),
    ctx.env.DB.prepare(`
      SELECT ${EVENT_COLUMNS} FROM events ORDER BY COALESCE(date, '') DESC, created_at DESC LIMIT 500
    `).all(),
    ctx.env.DB.prepare(`
      SELECT o.*, u.email AS user_email
      FROM organizations o LEFT JOIN users u ON u.id = o.user_id
      ORDER BY o.created_at DESC LIMIT 500
    `).all(),
    ctx.env.DB.prepare(`
      SELECT code, status, issued_to, created_at, expires_at, used_by, used_at
      FROM org_codes ORDER BY created_at DESC LIMIT 500
    `).all(),
    ctx.env.DB.prepare(`
      SELECT id, name, phone, age, city, message, status, event_title, created_at
      FROM applications ORDER BY created_at DESC LIMIT 500
    `).all(),
    ctx.env.DB.prepare(`
      SELECT id, name, email, role, city, status, created_at
      FROM users ORDER BY created_at DESC LIMIT 500
    `).all()
  ]);

  return json(ctx, {
    stats: stats || { events: 0, pending_orgs: 0, applications: 0, active_codes: 0, users: 0 },
    events: (events.results || []).map(eventOut),
    orgs: (orgs.results || []).map(o => ({
      id: o.id,
      name: o.name,
      type: o.type,
      city: o.city,
      description: o.description || "",
      phone: o.phone || "",
      telegram: o.telegram || "",
      site: o.site || "",
      status: o.status,
      verified: Number(o.verified) ? 1 : 0,
      codeUsed: o.code_used || "",
      email: o.user_email || "",
      created_at: o.created_at
    })),
    codes: (codes.results || []).map(c => ({
      code: c.code,
      status: c.status,
      issued_to: c.issued_to || "",
      created_at: c.created_at,
      expires_at: c.expires_at || null,
      used_by: c.used_by || null
    })),
    applications: (applications.results || []).map(a => ({
      id: a.id,
      name: a.name,
      phone: a.phone,
      age: a.age,
      city: a.city || "",
      message: a.message || "",
      status: a.status,
      eventTitle: a.event_title,
      createdAt: a.created_at
    })),
    users: (users.results || []).map(u => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      city: u.city || "",
      status: u.status,
      createdAt: u.created_at
    }))
  });
}

export async function createAdminEvent(ctx) {
  const user = await requireAdmin(ctx);
  await rateLimit(ctx, "admin_event", 120, 3600, user.id);
  const body = await readJson(ctx.request);
  const e = parseEventBody(body, { admin: true });

  let orgId = body.org_id ? str(body.org_id, "организация", { max: 80 }) : null;
  let orgName = e.org;
  if (orgId) {
    const org = await ctx.env.DB.prepare("SELECT id, name FROM organizations WHERE id = ?").bind(orgId).first();
    if (!org) throw new HttpError(400, "Организация не найдена.", "validation");
    if (!orgName) orgName = org.name;
  } else {
    orgId = null;
  }

  const id = crypto.randomUUID();
  const now = nowIso();
  await ctx.env.DB.prepare(`
    INSERT INTO events
      (id, org_id, org, title, dir, city, date, time, age_min, age_max, place, description,
       free, status, verified, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    id, orgId, orgName, e.title, e.dir, e.city, e.date, e.time, e.age_min, e.age_max,
    e.place, e.description, e.free, e.status, body.verified ? 1 : 0, user.id, now, now
  ).run();

  const row = await ctx.env.DB.prepare(`SELECT ${EVENT_COLUMNS} FROM events WHERE id = ?`).bind(id).first();
  await audit(ctx, user.id, "admin_event_create", id);
  return json(ctx, { event: eventOut(row) }, 201);
}

export async function updateAdminEvent(ctx, eventId) {
  const user = await requireAdmin(ctx);
  await rateLimit(ctx, "admin_event", 120, 3600, user.id);
  const existing = await ctx.env.DB.prepare("SELECT * FROM events WHERE id = ?").bind(eventId).first();
  if (!existing) throw new HttpError(404, "Событие не найдено.", "not_found");

  const body = await readJson(ctx.request);
  const e = parseEventBody(body, { admin: true });
  const orgId = body.org_id ? str(body.org_id, "организация", { max: 80 }) : existing.org_id;
  let orgName = e.org || existing.org || "";
  if (orgId) {
    const org = await ctx.env.DB.prepare("SELECT id, name FROM organizations WHERE id = ?").bind(orgId).first();
    if (!org) throw new HttpError(400, "Организация не найдена.", "validation");
    if (!e.org) orgName = org.name;
  }

  await ctx.env.DB.prepare(`
    UPDATE events SET
      org_id = ?, org = ?, title = ?, dir = ?, city = ?, date = ?, time = ?, age_min = ?, age_max = ?,
      place = ?, description = ?, free = ?, status = ?, verified = ?, updated_at = ?
    WHERE id = ?
  `).bind(
    orgId || null, orgName, e.title, e.dir, e.city, e.date, e.time, e.age_min, e.age_max,
    e.place, e.description, e.free, e.status,
    body.verified !== undefined ? (body.verified ? 1 : 0) : existing.verified,
    nowIso(), eventId
  ).run();

  await audit(ctx, user.id, "admin_event_update", eventId);
  return json(ctx, { ok: true });
}

export async function deleteAdminEvent(ctx, eventId) {
  const user = await requireAdmin(ctx);
  const existing = await ctx.env.DB.prepare("SELECT id FROM events WHERE id = ?").bind(eventId).first();
  if (!existing) throw new HttpError(404, "Событие не найдено.", "not_found");
  await ctx.env.DB.prepare("DELETE FROM events WHERE id = ?").bind(eventId).run();
  await audit(ctx, user.id, "admin_event_delete", eventId);
  return json(ctx, { ok: true });
}

export async function setOrgStatus(ctx, orgId) {
  const user = await requireAdmin(ctx);
  const body = await readJson(ctx.request);
  const status = parseOrgStatus(body.status);
  const org = await ctx.env.DB.prepare("SELECT id, user_id FROM organizations WHERE id = ?").bind(orgId).first();
  if (!org) throw new HttpError(404, "Организация не найдена.", "not_found");

  await ctx.env.DB.prepare(`
    UPDATE organizations SET status = ?, verified = ?, updated_at = ? WHERE id = ?
  `).bind(status, status === "approved" ? 1 : 0, nowIso(), orgId).run();

  if (status === "blocked" && org.user_id) {
    await revokeAllSessions(ctx, org.user_id);
  }
  await audit(ctx, user.id, "admin_org_status", orgId, { status });
  return json(ctx, { ok: true });
}

export async function createCodes(ctx) {
  const user = await requireAdmin(ctx);
  await rateLimit(ctx, "admin_codes", 30, 3600, user.id);
  const body = await readJson(ctx.request);
  const count = Math.max(1, Math.min(50, Number(body.count) || 1));
  const days = Math.max(0, Math.min(3650, Number(body.expiresInDays) || 0));
  const issuedTo = str(body.issuedTo, "кому выдан", { max: 120 });
  const createdAt = nowIso();
  const expiresAt = days ? addDaysIso(days) : null;

  const created = [];
  for (let i = 0; i < count; i++) {
    let saved = null;
    for (let attempt = 0; attempt < 12 && !saved; attempt++) {
      const code = randomCode(8);
      try {
        await ctx.env.DB.prepare(`
          INSERT INTO org_codes (code, status, issued_to, created_by, created_at, expires_at)
          VALUES (?, 'active', ?, ?, ?, ?)
        `).bind(code, issuedTo || null, user.id, createdAt, expiresAt).run();
        saved = { code, status: "active", issued_to: issuedTo, created_at: createdAt, expires_at: expiresAt };
      } catch { /* коллизия — пробуем ещё */ }
    }
    if (!saved) throw new HttpError(500, "Не удалось сгенерировать код. Попробуйте ещё раз.", "server_error");
    created.push(saved);
  }

  await audit(ctx, user.id, "admin_codes_create", null, { count, days });
  return json(ctx, { codes: created }, 201);
}

export async function disableCode(ctx, code) {
  const user = await requireAdmin(ctx);
  const result = await ctx.env.DB.prepare(`
    UPDATE org_codes SET status = 'disabled' WHERE code = ? AND status = 'active'
  `).bind(code).run();
  if (!result.meta?.changes) throw new HttpError(404, "Активный код не найден.", "not_found");
  await audit(ctx, user.id, "admin_code_disable", code);
  return json(ctx, { ok: true });
}

export async function setApplicationStatus(ctx, applicationId) {
  const user = await requireAdmin(ctx);
  const body = await readJson(ctx.request);
  const status = parseApplicationStatus(body.status);
  const result = await ctx.env.DB.prepare("UPDATE applications SET status = ?, updated_at = ? WHERE id = ?")
    .bind(status, nowIso(), applicationId).run();
  if (!result.meta?.changes) throw new HttpError(404, "Заявка не найдена.", "not_found");
  await audit(ctx, user.id, "admin_application_status", applicationId, { status });
  return json(ctx, { ok: true });
}

export async function setUserStatus(ctx, userId) {
  const actor = await requireAdmin(ctx);
  const body = await readJson(ctx.request);
  const status = oneOf(body.status, ["active", "blocked"], "статус пользователя");
  if (userId === actor.id) throw new HttpError(400, "Нельзя изменить статус собственного аккаунта.", "validation");

  const target = await ctx.env.DB.prepare("SELECT id, role FROM users WHERE id = ?").bind(userId).first();
  if (!target) throw new HttpError(404, "Пользователь не найден.", "not_found");
  if (target.role === "admin") throw new HttpError(403, "Нельзя блокировать администратора.", "forbidden");

  await ctx.env.DB.prepare("UPDATE users SET status = ?, updated_at = ? WHERE id = ?")
    .bind(status, nowIso(), userId).run();
  if (status === "blocked") await revokeAllSessions(ctx, userId);
  await audit(ctx, actor.id, "admin_user_status", userId, { status });
  return json(ctx, { ok: true });
}

export async function deleteApplication(ctx, applicationId) {
  const actor = await requireAdmin(ctx);
  const result = await ctx.env.DB.prepare("DELETE FROM applications WHERE id = ?").bind(applicationId).run();
  if (!result.meta?.changes) throw new HttpError(404, "Заявка не найдена.", "not_found");
  await audit(ctx, actor.id, "admin_application_delete", applicationId);
  return json(ctx, { ok: true });
}

export async function deleteUser(ctx, userId) {
  const actor = await requireAdmin(ctx);
  if (userId === actor.id) throw new HttpError(400, "Нельзя удалить собственный аккаунт.", "validation");

  const target = await ctx.env.DB.prepare("SELECT id, role, email FROM users WHERE id = ?").bind(userId).first();
  if (!target) throw new HttpError(404, "Пользователь не найден.", "not_found");
  if (target.role === "admin") throw new HttpError(403, "Администратора удалить нельзя.", "forbidden");

  const org = await ctx.env.DB.prepare("SELECT id FROM organizations WHERE user_id = ?").bind(userId).first();
  const stmts = [];
  if (org) {
    stmts.push(ctx.env.DB.prepare("DELETE FROM applications WHERE org_id = ?").bind(org.id));
    stmts.push(ctx.env.DB.prepare("DELETE FROM events WHERE org_id = ?").bind(org.id));
  }
  stmts.push(ctx.env.DB.prepare("DELETE FROM applications WHERE user_id = ?").bind(userId));
  stmts.push(ctx.env.DB.prepare("DELETE FROM favorites WHERE user_id = ?").bind(userId));
  stmts.push(ctx.env.DB.prepare("DELETE FROM users WHERE id = ?").bind(userId));
  await ctx.env.DB.batch(stmts);

  await audit(ctx, actor.id, "admin_user_delete", userId, { email: target.email, role: target.role });
  return json(ctx, { ok: true });
}

export async function setup(ctx) {
  await rateLimit(ctx, "setup", 3, 3600);
  const admins = await ctx.env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").first();
  if (Number(admins?.n || 0) > 0) {
    throw new HttpError(403, "Администратор уже создан. Воспользуйтесь входом.", "forbidden");
  }
  const expected = String(ctx.env.SETUP_TOKEN || "");
  if (!expected) throw new HttpError(500, "SETUP_TOKEN не настроен.", "server_config");
  const provided = String(ctx.request.headers.get("x-setup-token") || "");
  if (!timingSafeEqual(provided, expected)) {
    throw new HttpError(403, "Неверный setup-токен.", "forbidden");
  }

  const body = await readJson(ctx.request);
  const login = str(body.login, "логин", { min: 3, max: 32, required: true });
  if (!/^[A-Za-z0-9._-]+$/.test(login)) {
    throw new HttpError(400, "Логин: латинские буквы, цифры, точка, дефис и подчёркивание.", "validation");
  }
  const email = str(body.email, "электронную почту", { max: 190, required: true }).toLowerCase();
  if (!isEmail(email)) throw new HttpError(400, "Укажите корректную электронную почту.", "validation");
  const password = String(body.password || "");
  if (password.length < 12) throw new HttpError(400, "Пароль администратора — не менее 12 символов.", "validation");
  const name = str(body.name, "имя", { max: 80 }) || "Администратор";

  const now = nowIso();
  const user = {
    id: crypto.randomUUID(),
    role: "admin",
    name,
    email,
    login: login.toLowerCase(),
    password_hash: await hashPassword(password),
    city: "",
    status: "active",
    email_verified: 1,
    token_version: 0,
    created_at: now,
    updated_at: now
  };
  await ctx.env.DB.prepare(`
    INSERT INTO users (id, role, name, email, login, password_hash, city, status, email_verified, token_version, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
  `).bind(
    user.id, user.role, user.name, user.email, user.login, user.password_hash,
    user.city, user.status, user.token_version, user.created_at, user.updated_at
  ).run();

  const pair = await tokenPair(ctx, user);
  await audit(ctx, user.id, "admin_setup", user.id);
  return json(ctx, { ...pair, message: "Администратор создан." }, 201);
}
