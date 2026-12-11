/* Отправка писем с кодом подтверждения почты.
   Поддерживаются Brevo и Resend. В тестах письмо перехватывается через env.onEmail. */

import { HttpError } from "./util.js";

const CODE_TTL_MINUTES = 15;

export function emailCodeTtlMs() {
  return CODE_TTL_MINUTES * 60 * 1000;
}

export function generateEmailCode() {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(buf[0] % 100000000).padStart(8, "0");
}

export async function hashEmailCode(code, userId, env) {
  const data = new TextEncoder().encode(`${userId}:${code}:${String(env.JWT_SECRET || "")}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
}

function parseFrom(value) {
  const raw = String(value || "").trim();
  const m = /^(.*?)\s*<([^>]+)>$/.exec(raw);
  if (m) return { name: m[1].trim() || "Юный Приднестровец", email: m[2].trim() };
  return { name: "Юный Приднестровец", email: raw };
}

function letter(code, name) {
  const hello = name ? `Здравствуйте, ${name}!` : "Здравствуйте!";
  const subject = "Код подтверждения — Юный Приднестровец";
  const text = `${hello}\n\nКод подтверждения почты: ${code}\n\nОн действует ${CODE_TTL_MINUTES} минут. Если вы не регистрировались на платформе, просто проигнорируйте это письмо.`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;color:#20243a;max-width:480px">
  <p>${hello}</p>
  <p>Код подтверждения почты:</p>
  <p style="font-size:30px;font-weight:700;letter-spacing:6px;margin:14px 0;color:#C62828">${code}</p>
  <p>Код действует ${CODE_TTL_MINUTES} минут. Если вы не регистрировались на платформе, просто проигнорируйте это письмо.</p>
  <p style="color:#5f6676;font-size:13px">Юный Приднестровец — возможности рядом</p>
</div>`;
  return { subject, text, html };
}

export async function sendEmailCode(env, { to, code, name }) {
  const { subject, text, html } = letter(code, name);
  const replyTo = String(env.MAIL_REPLY_TO || "").trim();

  /* Тестовый перехватчик: письма никуда не уходят. */
  if (typeof env.onEmail === "function") {
    await env.onEmail({ to, subject, text, code });
    return;
  }

  /* Бесплатный мост через Gmail: Google Apps Script Web App.
     Письма уходят с аккаунта Gmail, поэтому не нужен свой домен. */
  if (env.APPS_SCRIPT_URL) {
    const res = await fetch(String(env.APPS_SCRIPT_URL), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        secret: String(env.APPS_SCRIPT_SECRET || ""),
        to,
        subject,
        text,
        html,
        replyTo,
        fromName: "Юный Приднестровец"
      })
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      console.error("apps script mail failed:", res.status, data?.error || "");
      throw new HttpError(502, "Не удалось отправить письмо с кодом. Попробуйте ещё раз.", "mail_failed");
    }
    return;
  }

  const from = parseFrom(env.MAIL_FROM);
  if (!from.email) {
    throw new HttpError(503, "Отправка писем не настроена. Сообщите администратору платформы.", "mail_not_configured");
  }

  if (env.BREVO_API_KEY) {
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": String(env.BREVO_API_KEY), "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        sender: { name: from.name, email: from.email },
        to: [{ email: to }],
        subject,
        htmlContent: html,
        textContent: text,
        ...(replyTo ? { replyTo: { email: replyTo } } : {})
      })
    });
    if (!res.ok) {
      throw new HttpError(502, "Не удалось отправить письмо с кодом. Попробуйте ещё раз.", "mail_failed");
    }
    return;
  }

  if (env.RESEND_API_KEY) {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer " + String(env.RESEND_API_KEY), "Content-Type": "application/json" },
      body: JSON.stringify({
        from: `${from.name} <${from.email}>`,
        to: [to],
        subject,
        html,
        text,
        ...(replyTo ? { reply_to: replyTo } : {})
      })
    });
    if (!res.ok) {
      throw new HttpError(502, "Не удалось отправить письмо с кодом. Попробуйте ещё раз.", "mail_failed");
    }
    return;
  }

  throw new HttpError(503, "Отправка писем не настроена. Сообщите администратору платформы.", "mail_not_configured");
}
