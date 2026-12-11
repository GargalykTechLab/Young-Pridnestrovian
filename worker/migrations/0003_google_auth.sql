-- Вход через Google.
-- email и password_hash остаются NOT NULL, чтобы не перестраивать таблицу:
-- для Google-аккаунтов почта берётся из Google, а вместо пароля хранится
-- служебная строка oauth$google, которая никогда не совпадёт с паролем.

ALTER TABLE users ADD COLUMN google_id TEXT;
ALTER TABLE users ADD COLUMN avatar TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS users_google_uq ON users(google_id) WHERE google_id IS NOT NULL;
