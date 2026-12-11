-- Вход через Telegram-бота.
-- Телефон приходит из кнопки «Отправить мой номер» и подтверждён Telegram.
-- Для аккаунтов из Telegram почта служебная: tg<id>@telegram.local,
-- пароля нет — вместо него служебная строка oauth$telegram.

ALTER TABLE users ADD COLUMN telegram_id TEXT;
ALTER TABLE users ADD COLUMN phone TEXT;
ALTER TABLE users ADD COLUMN telegram_username TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS users_telegram_uq ON users(telegram_id) WHERE telegram_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS login_tickets (
  ticket_hash TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved')),
  chat_id TEXT,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS login_tickets_chat_idx ON login_tickets(chat_id, created_at);
CREATE INDEX IF NOT EXISTS login_tickets_expiry_idx ON login_tickets(expires_at);
