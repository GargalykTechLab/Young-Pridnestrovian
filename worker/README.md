# Бэкенд «Юного Приднестровца» — Cloudflare Worker + D1

Полностью новый API: аккаунты, организации, события, заявки, избранное,
коды регистрации и админ-панель. Фронтенд (`app.js`, `admin.js`) уже работает
с этим контрактом; разметка и стили `index.html` / `Admin.html` не менялись.

## Что внутри

```
worker/
├─ wrangler.toml          # конфигурация Worker и привязка D1
├─ package.json           # команды wrangler
├─ .dev.vars.example      # пример локальных секретов
├─ migrations/
│  └─ 0001_init.sql       # схема БД
├─ seed.sql               # реальные организации и ближайшие события ПМР
└─ src/
   ├─ index.js            # маршрутизация, CORS, обработка ошибок
   ├─ util.js             # ответы, валидация, лимиты, аудит, крипто-хелперы
   ├─ auth.js             # PBKDF2, JWT, refresh-сессии, RBAC
   ├─ events.js           # валидация и представление событий
   └─ handlers/
      ├─ public.js        # события и организации
      ├─ account.js       # регистрация, вход, профиль, избранное, заявки
      ├─ org.js           # кабинет организации
      └─ admin.js         # админ-панель, коды, модерация
```

### Безопасность

- Пароли — PBKDF2-SHA256, 100 000 итераций, случайная соль; в БД хранится только хеш.
- Access-токен — JWT HS256, живёт 30 минут, хранится в `sessionStorage`.
- Refresh-токен — случайные 32 байта, в БД только SHA-256-хеш, ротация при каждом
  обновлении, живёт 30 дней. При выходе/блокировке отзывается.
- `token_version` в пользователе мгновенно инвалидирует старые JWT после блокировки.
- Ограничение частоты запросов (D1, окна по IP/логину), строгий CORS-allowlist,
  валидация всех полей, параметризованные SQL-запросы, security-заголовки.
- Публичная выдача содержит только `published`-события и `approved`-организации.
- ID событий/пользователей — строки.

## Развёртывание (по шагам)

Нужны Node.js 18+ и аккаунт Cloudflare с включённым D1.

```powershell
cd worker
npm install
npx wrangler login
```

### 1. Создать базу D1

```powershell
npx wrangler d1 create youngpmr
```

Команда напечатает `database_id`. Вставьте его в `wrangler.toml` вместо
`REPLACE_WITH_D1_DATABASE_ID`.

### 2. Задать секреты

```powershell
# случайная строка не короче 32 символов
npx wrangler secret put JWT_SECRET
# отдельный случайный токен для первичного создания администратора
npx wrangler secret put SETUP_TOKEN
# соль для хеширования IP в аудите
npx wrangler secret put IP_SALT
# отправка кодов подтверждения почты (Resend)
npx wrangler secret put RESEND_API_KEY
# адрес отправителя, например: Юный Приднестровец <onboarding@resend.dev>
npx wrangler secret put MAIL_FROM
# куда приходят ответы на письма (необязательно)
npx wrangler secret put MAIL_REPLY_TO
```

Для Brevo вместо `RESEND_API_KEY` задайте `BREVO_API_KEY`.
Без `MAIL_FROM` и ключа сервиса регистрация создаёт аккаунт, но письмо
не отправляется — пользователь увидит кнопку «Отправить ещё раз».

Сгенерировать значения можно так:

```powershell
[Convert]::ToBase64String((1..48 | ForEach-Object { Get-Random -Maximum 256 }))
```

### 3. Применить схему и демо-данные

```powershell
npx wrangler d1 migrations apply youngpmr --remote
npx wrangler d1 execute youngpmr --remote --file=seed.sql
```

`seed.sql` безопасно запускать повторно: используются `INSERT OR IGNORE`.
В нём 8 организаций и 16 событий, даты считаются от текущего дня.

### 4. Опубликовать Worker

```powershell
npx wrangler deploy
```

Проверка:

```powershell
curl https://<worker>.workers.dev/api/health
curl https://<worker>.workers.dev/api/events
```

### 5. Создать первого администратора

Endpoint работает только пока в базе нет ни одного администратора и требует
заголовок `x-setup-token`. Пароль — не короче 12 символов.

```powershell
curl -X POST https://<worker>.workers.dev/api/setup `
  -H "Content-Type: application/json" `
  -H "x-setup-token: <SETUP_TOKEN>" `
  -d "{\"login\":\"admin\",\"email\":\"admin@example.com\",\"password\":\"<пароль 12+>\",\"name\":\"Администратор\"}"
```

В PowerShell удобнее:

```powershell
$body = @{
  login = "admin"
  email = "admin@example.com"
  password = "ЗаменитеНаДлинныйПароль"
  name = "Администратор"
} | ConvertTo-Json

Invoke-RestMethod -Method Post -Uri "https://<worker>.workers.dev/api/setup" `
  -Headers @{ "x-setup-token" = "<SETUP_TOKEN>" } `
  -ContentType "application/json" -Body $body
```

Дальше вход: `https://<сайт>/Admin.html` или кнопка «Войти» на сайте.

### 6. Подключить фронтенд

В `index.html` и `Admin.html` замените адрес в мета-теге:

```html
<meta name="yp-api" content="https://<worker>.workers.dev">
```

Затем добавьте домен сайта в `ALLOWED_ORIGINS` в `wrangler.toml` (через запятую)
и выполните `npx wrangler deploy` ещё раз. Сейчас разрешены:

- `https://young-pridnestrovian.duckdns.org`
- `https://gargalyktechlab.github.io`
- `http://localhost:8080` и `http://127.0.0.1:8080`

При смене домена обязательно обновите этот список, иначе браузер получит 403.

## Локальная разработка

```powershell
cd worker
Copy-Item .dev.vars.example .dev.vars
# отредактируйте .dev.vars: JWT_SECRET, SETUP_TOKEN, IP_SALT
npm run db:migrate:local
npm run db:seed:local
npm run dev
```

Worker поднимется на `http://localhost:8787`. Для проверки фронтенда запустите
статический сервер в корне проекта на `http://localhost:8080` (порт уже разрешён
в CORS) и откройте сайт.

## API

| Метод | Путь | Доступ |
|---|---|---|
| GET | `/api/health` | все |
| GET | `/api/events`, `/api/events/:id` | все |
| GET | `/api/orgs` | все |
| POST | `/api/register`, `/api/login`, `/api/logout`, `/api/auth/refresh` | все |
| POST | `/api/orgs/register` | все (нужен код) |
| GET/PUT | `/api/me` | участник / организация |
| POST | `/api/favorites/toggle` | участник / организация |
| POST | `/api/applications` | все (с аккаунтом — привязывается к профилю) |
| POST/PUT/DELETE | `/api/org/events`, `/api/org/events/:id` | организация (approved) |
| PATCH | `/api/org/applications/:id/status` | организация |
| GET | `/api/admin` | администратор |
| POST/PUT/DELETE | `/api/admin/events`, `/api/admin/events/:id` | администратор |
| PATCH | `/api/admin/orgs/:id/status` | администратор |
| POST | `/api/admin/codes` | администратор |
| PATCH | `/api/admin/codes/:code` | администратор |
| PATCH | `/api/admin/applications/:id/status` | администратор |
| PATCH | `/api/admin/users/:id/status` | администратор |
| POST | `/api/setup` | только первый администратор + `x-setup-token` |

Формат ошибок: `{ "error": "текст", "code": "validation|unauthorized|..." }`.
Коды ответов: 400, 401, 403, 404, 405, 409, 413, 415, 429, 500.

## Обслуживание

- Очистка просроченных refresh-токенов и `rate_limits` выполняется лениво;
  при большой нагрузке добавьте Cron Trigger с запросом:
  `DELETE FROM refresh_tokens WHERE expires_at < datetime('now');`
  `DELETE FROM rate_limits WHERE reset_at < unixepoch();`
- Смена `JWT_SECRET` разлогинивает всех — это ожидаемо.
- Блокировка пользователя/организации увеличивает `token_version`, поэтому
  выданные ранее access-токены перестают работать сразу.
- Логи ошибок: `npx wrangler tail`.

## Что проверить после деплоя

1. `GET /api/events` возвращает 16 событий, `GET /api/orgs` — 8 организаций.
2. Главная показывает «Ближайшие события», поиск и календарь фильтруют.
3. Регистрация участника создаёт аккаунт и открывает кабинет.
4. Админ входит, генерирует код, регистрирует организацию по коду, одобряет её.
5. Организация публикует событие — оно появляется на главной и в поиске.
6. Заявка с сайта появляется в кабинете организации и в админ-панели.
7. Повторная заявка на то же событие отклоняется с понятным сообщением.
