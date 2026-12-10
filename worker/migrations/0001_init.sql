-- Юный Приднестровец — схема D1 (SQLite).
-- Применяется один раз: wrangler d1 migrations apply youngpmr --remote

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL DEFAULT 'youth' CHECK (role IN ('youth', 'org', 'admin')),
  name TEXT NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE,
  login TEXT COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  city TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'blocked')),
  token_version INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_uq ON users(email);
CREATE UNIQUE INDEX IF NOT EXISTS users_login_uq ON users(login) WHERE login IS NOT NULL;

CREATE TABLE IF NOT EXISTS organizations (
  id TEXT PRIMARY KEY,
  user_id TEXT UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  city TEXT NOT NULL,
  description TEXT,
  phone TEXT,
  telegram TEXT,
  site TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'blocked')),
  verified INTEGER NOT NULL DEFAULT 0,
  code_used TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS organizations_status_idx ON organizations(status);
CREATE INDEX IF NOT EXISTS organizations_city_idx ON organizations(city);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  org_id TEXT REFERENCES organizations(id) ON DELETE SET NULL,
  org TEXT,
  title TEXT NOT NULL,
  dir TEXT NOT NULL,
  city TEXT NOT NULL,
  date TEXT,
  time TEXT,
  age_min INTEGER,
  age_max INTEGER,
  place TEXT,
  description TEXT,
  free INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'draft', 'archived')),
  verified INTEGER NOT NULL DEFAULT 0,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_public_idx ON events(status, date);
CREATE INDEX IF NOT EXISTS events_org_idx ON events(org_id);
CREATE INDEX IF NOT EXISTS events_city_idx ON events(city);

CREATE TABLE IF NOT EXISTS applications (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  org_id TEXT REFERENCES organizations(id) ON DELETE SET NULL,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  event_title TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  age INTEGER,
  city TEXT,
  message TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'viewed', 'done', 'rejected')),
  ip_hash TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS applications_user_idx ON applications(user_id, created_at);
CREATE INDEX IF NOT EXISTS applications_org_idx ON applications(org_id, created_at);
CREATE INDEX IF NOT EXISTS applications_event_idx ON applications(event_id);
CREATE UNIQUE INDEX IF NOT EXISTS applications_user_event_uq ON applications(event_id, user_id) WHERE user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS favorites (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, event_id)
);
CREATE INDEX IF NOT EXISTS favorites_user_idx ON favorites(user_id);

CREATE TABLE IF NOT EXISTS org_codes (
  code TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'used', 'disabled')),
  issued_to TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT,
  used_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  used_at TEXT
);
CREATE INDEX IF NOT EXISTS org_codes_status_idx ON org_codes(status, expires_at);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  user_agent TEXT,
  ip_hash TEXT
);
CREATE INDEX IF NOT EXISTS refresh_tokens_user_idx ON refresh_tokens(user_id, expires_at);
CREATE INDEX IF NOT EXISTS refresh_tokens_expiry_idx ON refresh_tokens(expires_at);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_limits_reset_idx ON rate_limits(reset_at);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  actor_id TEXT,
  action TEXT NOT NULL,
  target TEXT,
  meta TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_log_created_idx ON audit_log(created_at);
