/* Вход администратора. Разметка и стили — в Admin.html. */
(() => {
"use strict";

const API_URL = (
  window.YP_API_URL ||
  document.querySelector('meta[name="yp-api"]')?.content ||
  "https://youngpmr.vasyagarga12.workers.dev"
).replace(/\/+$/, "");

const form = document.getElementById("adminForm");
const loginInput = document.getElementById("login");
const passInput = document.getElementById("pass");
const err = document.getElementById("err");
const btn = document.getElementById("submitBtn");

function message(text, ok = false) {
  if (!err) return;
  err.className = ok ? "msg ok" : "msg";
  err.textContent = text;
}

// Если сессия администратора уже есть — сразу в панель.
// Просроченный access-токен обновит уже само приложение.
try {
  const role = localStorage.getItem("yp_role") || sessionStorage.getItem("yp_role");
  const hasSession = sessionStorage.getItem("yp_token") || localStorage.getItem("yp_refresh");
  if (role === "admin" && hasSession) location.replace("./#/admin");
} catch { /* storage disabled */ }

form?.addEventListener("submit", async e => {
  e.preventDefault();
  const login = loginInput?.value.trim() || "";
  const password = passInput?.value || "";
  if (!login || !password) {
    message("Укажите логин и пароль.");
    return;
  }

  btn.disabled = true;
  btn.setAttribute("aria-busy", "true");
  message("Проверяю доступ…");

  try {
    const res = await fetch(API_URL + "/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({ login, password }),
      cache: "no-store",
      credentials: "omit"
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.token) {
      const fallback = res.status === 429
        ? "Слишком много попыток. Попробуйте позже."
        : res.status === 403
          ? "У этого аккаунта нет прав администратора."
          : "Неверный логин или пароль.";
      throw new Error(data.error || fallback);
    }

    sessionStorage.setItem("yp_token", data.token);
    if (data.refreshToken) localStorage.setItem("yp_refresh", data.refreshToken);
    const role = data.role || "admin";
    localStorage.setItem("yp_role", role);
    sessionStorage.setItem("yp_role", role);
    if (data.name) {
      localStorage.setItem("yp_name", data.name);
      sessionStorage.setItem("yp_name", data.name);
    }
    // старые ключи больше не используются
    localStorage.removeItem("yp_token");
    localStorage.removeItem("yp_isAdmin");

    message("Вход выполнен. Переход в панель…", true);
    setTimeout(() => location.replace("./#/admin"), 350);
  } catch (ex) {
    message(ex.message || "Не удалось войти. Попробуйте ещё раз.");
    btn.disabled = false;
    btn.removeAttribute("aria-busy");
    passInput?.focus();
  }
});
})();
