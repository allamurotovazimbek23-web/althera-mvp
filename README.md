# ALTHERA — MVP

**ALTHERA** is a multi-module global digital super-app (EdTech · FinTech · GovTech · Global Services) with an **adaptive AI Mentor** and **behavioral gamification** (XP, levels, day-streaks, badges), targeting multilingual markets — **Uzbek, English, Russian**, Central Asia first. Users enter via a **Telegram Mini App** or the **web PWA**.

This repository is a complete, runnable MVP — no stubs, no placeholders.

## Stack

- **Backend:** Node.js 18+, Express, better-sqlite3 (SQLite, migrations on boot, seeded content), zod validation, JWT auth (Telegram initData HMAC-SHA256 + e-mail/password + guest).
- **Frontend:** vanilla JS (no build step, no framework), dark high-contrast mobile-first UI, i18n (uz/en/ru), PWA (manifest + service worker with offline lesson caching), Telegram WebApp SDK with graceful browser fallback.
- **Payments:** Click (Uzbekistan) Merchant API — prepare/complete callbacks, MD5 signature verification, idempotent.
- **AI Mentor:** OpenAI-compatible chat API with a guardrailed system prompt.

## Repository layout

```
server/            Node.js + Express + better-sqlite3 REST API
  src/db.js        SQLite schema, migrations, seed (3 modules × 3 lessons, 5 badges)
  src/auth.js      JWT, scrypt passwords, Telegram initData HMAC validation
  src/gamification.js  XP, levels, timezone-aware streaks, badge engine
  src/click.js     Click Merchant API (initiate/prepare/complete, MD5, idempotency)
  src/mentor.js    OpenAI-compatible AI Mentor client + system prompt
  src/routes/      auth, users, content, payments, mentor, transactions
client/            Telegram Mini App + PWA (vanilla JS)
  index.html, css/, js/ (i18n, tg, api, ui, app), sw.js, manifest.webmanifest
Dockerfile, docker-compose.yml, .env.example
```

## Quick start (local)

```bash
git clone https://github.com/allamurotovazimbek23-web/althera-mvp.git
cd althera-mvp
cp .env.example .env          # fill in secrets you have; all are optional for local dev
cd server && npm install && npm start   # API + client on http://localhost:8787
```

The server seeds SQLite on first boot (3 modules, 9 lessons in Uzbek and English,
5 badges) and serves `/client` at the root, so opening http://localhost:8787 gives
you the full app. To run only the client with hot reload:

```bash
cd client && npm start        # serves on :3000; set CLIENT_ORIGIN below for CORS
```

### Environment variables (server/.env or root .env)

| Variable | Required | Purpose |
|---|---|---|
| `PORT` | no | API+web port (default 8787) |
| `JWT_SECRET` | **in production** | Secret for signing JWTs |
| `TELEGRAM_BOT_TOKEN` | for Telegram login | Bot token from @BotFather; used to validate initData |
| `OPENAI_API_KEY` | for AI Mentor | OpenAI-compatible key. Without it `/api/mentor/chat` returns a structured `mentor_not_configured` error with setup instructions |
| `OPENAI_MODEL` | no | Default `gpt-4o-mini` |
| `OPENAI_BASE_URL` | no | Default `https://api.openai.com/v1`; any compatible provider works |
| `CLICK_SERVICE_ID`, `CLICK_MERCHANT_ID`, `CLICK_SECRET_KEY` | for Click payments | From Click merchant cabinet |
| `APP_URL` | for Click return URL | e.g. `https://althera.example.com` |
| `CLIENT_ORIGIN` | no | CORS origin when client runs on another port/domain |
| `SQLITE_DIR` | no | Directory for the SQLite file (default `server/data`) |

## API overview

All errors use one envelope: `{ "error": { "code", "message", "details?" } }`.

- `POST /api/auth/telegram` — Mini App login (validates initData HMAC-SHA256, rejects stale >24h)
- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/guest`
- `GET/PATCH /api/users/me`, `GET /api/progress`
- `GET /api/modules`, `GET /api/modules/:id/lessons`, `GET /api/lessons/:id` (locale via `?locale=uz|en|ru`)
- `POST /api/lessons/:id/complete` — grades quiz, awards XP once (idempotent), updates streak, checks badges
- `POST /api/payments/click/initiate`, `GET /api/payments`, `GET /api/payments/:id`
- `POST /api/payments/click/prepare`, `POST /api/payments/click/complete` — Click callbacks (MD5-signed, form-encoded)
- `GET /api/transactions`
- `POST /api/mentor/chat`, `GET /api/mentor/history`

### Gamification rules

- XP → level: `level = floor(sqrt(xp/50)) + 1` (level 5 = 800 XP). Lesson XP is awarded **once** per lesson.
- Streaks: the day boundary is the user's **local midnight** (`tz_offset_min` per user). A streak extends only when the previous activity day is exactly yesterday; any gap resets to 1 — skipped days cannot be claimed retroactively.
- Badges: first lesson, 3-day streak, 7-day streak, module finisher, level 5. Evaluation is idempotent.

## Deploy on a VPS (pm2 + Caddy)

Tested path for Ubuntu 22.04/24.04 as root (or a user with sudo).

```bash
# 1. Node + pm2
sudo apt update && sudo apt install -y curl git
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
sudo npm i -g pm2

# 2. App
git clone https://github.com/allamurotovazimbek23-web/althera-mvp.git /opt/althera
cd /opt/althera/server
cp ../.env.example .env && nano .env        # set JWT_SECRET + keys you have
npm install --omit=dev
pm2 start src/index.js --name althera
pm2 save && pm2 startup                    # follow the printed command

# 3. Caddy reverse proxy (auto-HTTPS)
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt update && sudo apt install -y caddy
sudo tee /etc/caddy/Caddyfile >/dev/null <<'EOF'
althera.example.com {
  reverse_proxy 127.0.0.1:8787
}
EOF
sudo systemctl reload caddy
```

Point DNS `A` record of `althera.example.com` at the VPS IP, set `APP_URL=https://althera.example.com`
in `.env`, then `pm2 restart althera`. HTTPS certificates are issued automatically.

Backups: SQLite lives in `server/data/` — cron a nightly copy (e.g.
`0 3 * * * cp /opt/althera/server/data/althera.sqlite /backup/`).

### Docker alternative

```bash
cp .env.example .env
docker compose up -d --build     # app on http://localhost:8787 (map 443/80 with your own proxy)
```

## Telegram Mini App setup (BotFather steps)

1. Open **@BotFather** in Telegram → `/newbot` → choose a name and username.
2. Copy the token → `TELEGRAM_BOT_TOKEN` in `.env`.
3. In BotFather: `/newapp` (or Bot Settings → Menu Button) → select your bot →
   set the **Web App URL** to `https://althera.example.com` (must be HTTPS).
4. `/setmenubutton` → enable the Mini App button, or send users the link
   `https://t.me/YourBot/app` / `t.me/YourBot?startapp`.
5. Optional: `/setappicon`, `/setappname`, `/setappdescription`.
6. The server validates `initData` (HMAC-SHA256 with the bot token, 24h freshness),
   so nothing else is needed server-side. For local testing use the Telegram
   Desktop/Android client with a tunnel (e.g. `npx localtunnel --port 8787`) —
   set the tunnel HTTPS URL as the Web App URL in BotFather.

## Click merchant setup (Uzbekistan)

1. Register a merchant account at **https://merchant.click.uz** (or via your Click
   manager). Get a signed merchant contract.
2. In the merchant cabinet note **service_id**, **merchant_id** and the **secret key**.
3. Set `CLICK_SERVICE_ID`, `CLICK_MERCHANT_ID`, `CLICK_SECRET_KEY`, `APP_URL` in `.env`.
4. Set the merchant **callback URLs** to:
   - Prepare: `https://althera.example.com/api/payments/click/prepare`
   - Complete: `https://althera.example.com/api/payments/click/complete`
5. Click calls Prepare when the user confirms payment and Complete on settlement.
   Both are MD5-signed per the Click Merchant API; the server verifies the
   signature, matches the amount, and is fully idempotent (repeated callbacks
   return the same prepare/confirm ids; a confirmed payment answers `-4 already paid`
   on re-prepare and `0` on re-complete).
6. Users create payments from the Money screen (`POST /api/payments/click/initiate`),
   which returns the Click pay URL with `transaction_param = payment_id`.
7. **Sandbox:** Click provides a test service; use small real amounts on the live
   service for final verification and confirm the signature variant with your Click
   integration manager if your cabinet documents differ.

## Security notes

- Passwords: scrypt with per-user salt, timing-safe comparison.
- JWT bearer tokens (30 days). Change `JWT_SECRET` in production.
- All inputs validated with zod; consistent error envelope; audit log for auth,
  lessons, payments and profile changes.
- Quiz answer keys are never sent to the client before submission.
- Click callbacks are signature-verified and idempotent; payment records keep
  click transaction ids and error codes.

## License

MIT — see [LICENSE](LICENSE).
