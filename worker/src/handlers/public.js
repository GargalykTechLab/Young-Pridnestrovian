/* Публичные данные: события, организации, карточка события. */

import { json, HttpError } from "../util.js";
import { EVENT_COLUMNS, eventOut } from "../events.js";

export async function listEvents(ctx) {
  const rows = await ctx.env.DB.prepare(`
    SELECT ${EVENT_COLUMNS}
    FROM events
    WHERE status = 'published'
    ORDER BY CASE WHEN date IS NULL THEN 1 ELSE 0 END, date, time, title
    LIMIT 500
  `).all();
  return json(ctx, { events: (rows.results || []).map(eventOut) }, 200, {
    "Cache-Control": "public, max-age=30, stale-while-revalidate=60"
  });
}

export async function getEvent(ctx, id) {
  const row = await ctx.env.DB.prepare(`
    SELECT ${EVENT_COLUMNS} FROM events WHERE id = ? AND status = 'published'
  `).bind(id).first();
  if (!row) throw new HttpError(404, "Событие не найдено.", "not_found");
  return json(ctx, { event: eventOut(row) }, 200, {
    "Cache-Control": "public, max-age=30, stale-while-revalidate=60"
  });
}

export async function listOrgs(ctx) {
  const rows = await ctx.env.DB.prepare(`
    SELECT id, name, type, city, description, phone, telegram, site, verified, created_at
    FROM organizations
    WHERE status = 'approved'
    ORDER BY verified DESC, name
    LIMIT 300
  `).all();
  return json(ctx, {
    orgs: (rows.results || []).map(o => ({
      ...o,
      verified: Number(o.verified) ? 1 : 0
    }))
  }, 200, {
    "Cache-Control": "public, max-age=30, stale-while-revalidate=60"
  });
}
