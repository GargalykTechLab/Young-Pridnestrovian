/* Точка входа Cloudflare Worker: маршрутизация и обработка ошибок. */

import {
  HttpError, json, corsHeaders, isOriginAllowed, rateLimit, nowIso, SECURITY_HEADERS
} from "./util.js";
import * as pub from "./handlers/public.js";
import * as account from "./handlers/account.js";
import * as org from "./handlers/org.js";
import * as admin from "./handlers/admin.js";
import * as oauth from "./oauth.js";
import * as telegram from "./handlers/telegram.js";

function safeDecode(v) {
  try { return decodeURIComponent(v); } catch { return v; }
}

function only(method, allowed) {
  if (!allowed.includes(method)) {
    throw new HttpError(405, "Метод не поддерживается.", "method_not_allowed", {
      "Allow": allowed.join(", ")
    });
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = (url.pathname.replace(/\/+$/, "") || "/");
    const method = request.method.toUpperCase();
    const origin = request.headers.get("Origin") || "";
    const cors = corsHeaders(request, env);
    const base = { request, env, ctx, url, cors };

    if (method === "OPTIONS") {
      if (origin && !isOriginAllowed(origin, env)) {
        return new Response(null, { status: 403, headers: SECURITY_HEADERS });
      }
      return new Response(null, { status: 204, headers: { ...SECURITY_HEADERS, ...cors } });
    }

    if (origin && !isOriginAllowed(origin, env)) {
      return json(base, { error: "Origin не разрешён.", code: "origin_forbidden" }, 403);
    }

    if (path === "/api/health") {
      only(method, ["GET"]);
      return json(base, { ok: true, service: "youngpmr-api", time: nowIso() });
    }

    if (!env.DB) {
      return json(base, { error: "База данных не подключена.", code: "server_config" }, 500);
    }

    try {
      await rateLimit(base, "all", 300, 60);

      if (path === "/api/events") {
        only(method, ["GET"]);
        return await pub.listEvents(base);
      }
      let m = path.match(/^\/api\/events\/([^/]+)$/);
      if (m) {
        only(method, ["GET"]);
        return await pub.getEvent(base, safeDecode(m[1]));
      }

      if (path === "/api/orgs") {
        only(method, ["GET"]);
        return await pub.listOrgs(base);
      }

      if (path === "/api/auth/google") {
        only(method, ["POST"]);
        return await oauth.googleAuth(base);
      }
      if (path === "/api/auth/telegram/start") {
        only(method, ["POST"]);
        return await telegram.telegramStart(base);
      }
      if (path === "/api/auth/telegram/status") {
        only(method, ["GET"]);
        return await telegram.telegramStatus(base);
      }
      if (path === "/api/auth/telegram/webhook") {
        only(method, ["POST"]);
        return await telegram.telegramWebhook(base);
      }
      if (path === "/api/login") {
        only(method, ["POST"]);
        return await account.login(base);
      }
      if (path === "/api/admin/login") {
        only(method, ["POST"]);
        return await account.adminLogin(base);
      }
      if (path === "/api/auth/refresh") {
        only(method, ["POST"]);
        return await account.refresh(base);
      }
      if (path === "/api/logout") {
        only(method, ["POST"]);
        return await account.logout(base);
      }
      if (path === "/api/setup") {
        only(method, ["POST"]);
        return await admin.setup(base);
      }

      if (path === "/api/me") {
        only(method, ["GET", "PUT"]);
        return method === "GET" ? await account.me(base) : await account.updateMe(base);
      }
      if (path === "/api/me/password") {
        only(method, ["POST"]);
        return await account.changePassword(base);
      }
      if (path === "/api/favorites/toggle") {
        only(method, ["POST"]);
        return await account.toggleFavorite(base);
      }
      if (path === "/api/applications") {
        only(method, ["POST"]);
        return await account.createApplication(base);
      }

      if (path === "/api/orgs/register") {
        only(method, ["POST"]);
        return await account.registerOrg(base);
      }
      if (path === "/api/org/events") {
        only(method, ["POST"]);
        return await org.createOrgEvent(base);
      }
      m = path.match(/^\/api\/org\/events\/([^/]+)$/);
      if (m) {
        only(method, ["PUT", "DELETE"]);
        return method === "PUT"
          ? await org.updateOrgEvent(base, safeDecode(m[1]))
          : await org.deleteOrgEvent(base, safeDecode(m[1]));
      }
      m = path.match(/^\/api\/org\/applications\/([^/]+)\/status$/);
      if (m) {
        only(method, ["PATCH"]);
        return await org.updateOrgApplicationStatus(base, safeDecode(m[1]));
      }

      if (path === "/api/admin") {
        only(method, ["GET"]);
        return await admin.getAdmin(base);
      }
      if (path === "/api/admin/events") {
        only(method, ["POST"]);
        return await admin.createAdminEvent(base);
      }
      m = path.match(/^\/api\/admin\/events\/([^/]+)$/);
      if (m) {
        only(method, ["PUT", "DELETE"]);
        return method === "PUT"
          ? await admin.updateAdminEvent(base, safeDecode(m[1]))
          : await admin.deleteAdminEvent(base, safeDecode(m[1]));
      }
      m = path.match(/^\/api\/admin\/orgs\/([^/]+)\/status$/);
      if (m) {
        only(method, ["PATCH"]);
        return await admin.setOrgStatus(base, safeDecode(m[1]));
      }
      if (path === "/api/admin/codes") {
        only(method, ["POST"]);
        return await admin.createCodes(base);
      }
      m = path.match(/^\/api\/admin\/codes\/([^/]+)$/);
      if (m) {
        only(method, ["PATCH"]);
        return await admin.disableCode(base, safeDecode(m[1]).toUpperCase());
      }
      m = path.match(/^\/api\/admin\/applications\/([^/]+)\/status$/);
      if (m) {
        only(method, ["PATCH"]);
        return await admin.setApplicationStatus(base, safeDecode(m[1]));
      }
      m = path.match(/^\/api\/admin\/applications\/([^/]+)$/);
      if (m) {
        only(method, ["DELETE"]);
        return await admin.deleteApplication(base, safeDecode(m[1]));
      }
      m = path.match(/^\/api\/admin\/users\/([^/]+)\/status$/);
      if (m) {
        only(method, ["PATCH"]);
        return await admin.setUserStatus(base, safeDecode(m[1]));
      }
      m = path.match(/^\/api\/admin\/users\/([^/]+)$/);
      if (m) {
        only(method, ["DELETE"]);
        return await admin.deleteUser(base, safeDecode(m[1]));
      }

      throw new HttpError(404, "Маршрут не найден.", "not_found");
    } catch (e) {
      if (e instanceof HttpError) {
        return json(base, { error: e.message, code: e.code }, e.status, e.headers);
      }
      console.error("API error:", request.method, path, e);
      return json(base, { error: "Внутренняя ошибка сервера.", code: "server_error" }, 500);
    }
  }
};
