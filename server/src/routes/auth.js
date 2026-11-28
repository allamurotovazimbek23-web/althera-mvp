'use strict';

const express = require('express');
const { db, audit } = require('../db');
const { signToken, verifyPassword, hashPassword, validateTelegramInitData } = require('../auth');
const { parseBody, schemas } = require('../validate');
const { ApiError } = require('../errors');

const router = express.Router();

function ensureProfile(userId) {
  db.prepare('INSERT OR IGNORE INTO profiles (user_id) VALUES (?)').run(userId);
}

function userPayload(user) {
  const profile = db.prepare('SELECT * FROM profiles WHERE user_id = ?').get(user.id);
  return {
    token: signToken(user),
    user: {
      id: user.id,
      display_name: user.display_name,
      username: user.username,
      email: user.email,
      auth_provider: user.auth_provider,
      locale: user.locale,
      tz_offset_min: user.tz_offset_min,
      role: user.role,
    },
    profile: profile || { xp: 0, level: 1, streak_current: 0, streak_best: 0, last_activity_day: null },
  };
}

// Telegram Mini App login: validates initData HMAC-SHA256 with the bot token.
router.post('/telegram', (req, res) => {
  const { initData } = parseBody(schemas.telegram, req);
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!botToken) {
    throw new ApiError(503, 'telegram_not_configured', 'Telegram login is not configured', {
      setup: ['Set TELEGRAM_BOT_TOKEN in .env (the token from @BotFather) and restart the server.'],
    });
  }
  const validated = validateTelegramInitData(initData, botToken);
  if (!validated) {
    throw new ApiError(401, 'invalid_init_data', 'Telegram initData failed verification (bad hash or older than 24h)');
  }
  const tgUser = validated.user;
  let user = db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(tgUser.id);
  if (!user) {
    const name = [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' ') || `tg-${tgUser.id}`;
    const info = db.prepare(
      'INSERT INTO users (telegram_id, username, display_name, auth_provider) VALUES (?, ?, ?, ?)'
    ).run(tgUser.id, tgUser.username || null, name, 'telegram');
    user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
    audit(user.id, 'auth.register', 'user', user.id, req.ip, { provider: 'telegram' });
  } else {
    db.prepare("UPDATE users SET username = ?, updated_at = datetime('now') WHERE id = ?")
      .run(tgUser.username || user.username, user.id);
  }
  ensureProfile(user.id);
  audit(user.id, 'auth.login', 'user', user.id, req.ip, { provider: 'telegram' });
  res.json(userPayload(user));
});

// Web/PWA e-mail + password registration.
router.post('/register', (req, res) => {
  const body = parseBody(schemas.register, req);
  const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(body.email.toLowerCase());
  if (exists) throw new ApiError(409, 'email_taken', 'This email is already registered');
  const info = db.prepare(
    'INSERT INTO users (email, display_name, password_hash, auth_provider, locale) VALUES (?, ?, ?, ?, ?)'
  ).run(body.email.toLowerCase(), body.display_name, hashPassword(body.password), 'password', body.locale || 'uz');
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
  ensureProfile(user.id);
  audit(user.id, 'auth.register', 'user', user.id, req.ip, { provider: 'password' });
  res.status(201).json(userPayload(user));
});

router.post('/login', (req, res) => {
  const body = parseBody(schemas.login, req);
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(body.email.toLowerCase());
  if (!user || !user.password_hash || !verifyPassword(body.password, user.password_hash)) {
    audit(user ? user.id : null, 'auth.login_failed', 'user', user ? user.id : body.email, req.ip, {});
    throw new ApiError(401, 'invalid_credentials', 'Email or password is incorrect');
  }
  ensureProfile(user.id);
  audit(user.id, 'auth.login', 'user', user.id, req.ip, { provider: 'password' });
  res.json(userPayload(user));
});

// Guest login: instant account for trying the app; upgradeable later.
router.post('/guest', (req, res) => {
  const name = `Mehmon-${Math.random().toString(36).slice(2, 7)}`;
  const info = db.prepare(
    "INSERT INTO users (display_name, auth_provider, locale) VALUES (?, 'guest', ?)"
  ).run(name, req.body && ['uz', 'en', 'ru'].includes(req.body.locale) ? req.body.locale : 'uz');
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
  ensureProfile(user.id);
  audit(user.id, 'auth.register', 'user', user.id, req.ip, { provider: 'guest' });
  res.status(201).json(userPayload(user));
});

module.exports = router;
