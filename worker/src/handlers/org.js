/* Кабинет организации: свои события и заявки. */

import { HttpError, json, readJson, rateLimit, audit, nowIso } from "../util.js";
import { requireOrg } from "../auth.js";
import { parseEventBody, parseApplicationStatus, EVENT_COLUMNS, eventOut } from "../events.js";

async function ownEvent(ctx, orgId, eventId) {
  return ctx.env.DB.prepare("SELECT id FROM events WHERE id = ? AND org_id = ?")
    .bind(eventId, orgId).first();
}

export async function createOrgEvent(ctx) {
  const { user, org } = await requireOrg(ctx);
  if (org.status !== "approved") {
    throw new HttpError(403, "Организация ещё не подтверждена администратором.", "org_pending");
  }
  await rateLimit(ctx, "org_event_create", 30, 3600, user.id);
  const body = await readJson(ctx.request);
  const e = parseEventBody(body);

  const id = crypto.randomUUID();
  const now = nowIso();
  await ctx.env.DB.prepare(`
    INSERT INTO events
      (id, org_id, org, title, dir, city, date, time, age_min, age_max, place, description,
       free, status, verified, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    id, org.id, org.name, e.title, e.dir, e.city, e.date, e.time, e.age_min, e.age_max,
    e.place, e.description, e.free, e.status, Number(org.verified) ? 1 : 0, user.id, now, now
  ).run();

  const row = await ctx.env.DB.prepare(`SELECT ${EVENT_COLUMNS} FROM events WHERE id = ?`).bind(id).first();
  await audit(ctx, user.id, "org_event_create", id, { orgId: org.id });
  return json(ctx, { event: eventOut(row) }, 201);
}

export async function updateOrgEvent(ctx, eventId) {
  const { user, org } = await requireOrg(ctx);
  if (!(await ownEvent(ctx, org.id, eventId))) {
    throw new HttpError(404, "Событие не найдено.", "not_found");
  }
  const body = await readJson(ctx.request);
  const e = parseEventBody(body);
  await ctx.env.DB.prepare(`
    UPDATE events SET
      title = ?, dir = ?, city = ?, date = ?, time = ?, age_min = ?, age_max = ?,
      place = ?, description = ?, free = ?, status = ?, org = ?, verified = ?, updated_at = ?
    WHERE id = ? AND org_id = ?
  `).bind(
    e.title, e.dir, e.city, e.date, e.time, e.age_min, e.age_max, e.place, e.description,
    e.free, e.status, org.name, Number(org.verified) ? 1 : 0, nowIso(), eventId, org.id
  ).run();
  await audit(ctx, user.id, "org_event_update", eventId, { orgId: org.id });
  return json(ctx, { ok: true });
}

export async function deleteOrgEvent(ctx, eventId) {
  const { user, org } = await requireOrg(ctx);
  if (!(await ownEvent(ctx, org.id, eventId))) {
    throw new HttpError(404, "Событие не найдено.", "not_found");
  }
  await ctx.env.DB.prepare("DELETE FROM events WHERE id = ? AND org_id = ?").bind(eventId, org.id).run();
  await audit(ctx, user.id, "org_event_delete", eventId, { orgId: org.id });
  return json(ctx, { ok: true });
}

export async function updateOrgApplicationStatus(ctx, applicationId) {
  const { user, org } = await requireOrg(ctx);
  const body = await readJson(ctx.request);
  const status = parseApplicationStatus(body.status);

  const app = await ctx.env.DB.prepare("SELECT id FROM applications WHERE id = ? AND org_id = ?")
    .bind(applicationId, org.id).first();
  if (!app) throw new HttpError(404, "Заявка не найдена.", "not_found");

  await ctx.env.DB.prepare("UPDATE applications SET status = ?, updated_at = ? WHERE id = ?")
    .bind(status, nowIso(), applicationId).run();
  await audit(ctx, user.id, "org_application_status", applicationId, { status, orgId: org.id });
  return json(ctx, { ok: true });
}
