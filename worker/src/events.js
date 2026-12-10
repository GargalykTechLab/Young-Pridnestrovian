/* Единая валидация и представление событий. */

import { HttpError, str, oneOf, intOrNull, validDate, validTime, cleanText } from "./util.js";

export const DIRS = ["Учёба", "Творчество", "Спорт", "Волонтёрство", "События"];
export const EVENT_STATUSES = ["published", "draft", "archived"];

export const EVENT_COLUMNS = `
  id, org_id, org, title, dir, city, date, time, age_min, age_max,
  place, description, free, status, verified, created_by, created_at, updated_at
`;

export function eventOut(row) {
  return {
    id: row.id,
    org_id: row.org_id || null,
    org: row.org || "",
    title: row.title,
    dir: row.dir,
    city: row.city,
    date: row.date || "",
    time: row.time || "",
    age_min: row.age_min === null || row.age_min === undefined ? null : Number(row.age_min),
    age_max: row.age_max === null || row.age_max === undefined ? null : Number(row.age_max),
    place: row.place || "",
    description: row.description || "",
    free: Number(row.free) ? 1 : 0,
    status: row.status,
    verified: Number(row.verified) ? 1 : 0,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

function asBool(value) {
  return value === true || value === 1 || value === "1" || value === "true" || value === "on";
}

export function parseEventBody(body, { admin = false } = {}) {
  const title = str(body.title, "название события", { min: 3, max: 160, required: true });
  const dir = oneOf(body.dir, DIRS, "направление", "События");
  const city = str(body.city, "город", { min: 2, max: 80, required: true });
  const date = validDate(body.date);
  const time = validTime(body.time);
  const ageMin = intOrNull(body.age_min, "возраст от", 4, 25);
  const ageMax = intOrNull(body.age_max, "возраст до", 4, 25);
  if (ageMin !== null && ageMax !== null && ageMin > ageMax) {
    throw new HttpError(400, "Возраст «от» не может быть больше возраста «до».", "validation");
  }
  const place = str(body.place, "место", { max: 200 });
  const description = str(body.description, "описание", { max: 4000 });
  const status = oneOf(body.status, EVENT_STATUSES, "статус", "published");
  const org = admin ? str(body.org, "организатор", { max: 120 }) : "";
  if (admin && !org && body.org_id) {
    // если организатор не введён строкой, подставим позже из org_id
  }
  return {
    title,
    dir,
    city,
    date,
    time,
    age_min: ageMin,
    age_max: ageMax,
    place,
    description,
    free: asBool(body.free) ? 1 : 0,
    status,
    org: org ? cleanText(org) : ""
  };
}

export function parseApplicationStatus(value) {
  return oneOf(value, ["new", "viewed", "done", "rejected"], "статус заявки");
}

export function parseOrgStatus(value) {
  return oneOf(value, ["pending", "approved", "rejected", "blocked"], "статус организации");
}
