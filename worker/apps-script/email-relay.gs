/**
 * «Юный Приднестровец» — отправка писем через Gmail.
 *
 * Этот код разворачивается как Web App в Google Apps Script.
 * Worker присылает сюда JSON, скрипт отправляет письмо с вашего Gmail.
 *
 * ВАЖНО: замените PASTE_SECRET_HERE на секрет, который выдал администратор
 * платформы. Тот же секрет хранится в Cloudflare как APPS_SCRIPT_SECRET.
 */

const SECRET = 'PASTE_SECRET_HERE';
const FROM_NAME = 'Юный Приднестровец';

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return json({ ok: false, error: 'empty request' });
    }
    const data = JSON.parse(e.postData.contents);

    if (!SECRET || data.secret !== SECRET) {
      return json({ ok: false, error: 'forbidden' });
    }
    if (!data.to || !data.subject) {
      return json({ ok: false, error: 'missing fields' });
    }

    const options = {
      name: data.fromName || FROM_NAME,
      htmlBody: data.html || undefined,
      body: data.text || undefined
    };
    if (data.replyTo) options.replyTo = data.replyTo;

    MailApp.sendEmail(data.to, data.subject, data.text || '', options);
    return json({ ok: true });
  } catch (err) {
    return json({ ok: false, error: String(err) });
  }
}

function json(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
