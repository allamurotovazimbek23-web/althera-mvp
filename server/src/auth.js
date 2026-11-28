'use strict';

const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { db } = require('./db');
const { ApiError } = require('./errors');

const JWT_SECRET = process.env.JWT_SECRET || 'dev-insecure-change-me';
const TOKEN_TTL = '30d';

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  try {
    const [scheme, salt, hash] = String(stored).split(':');
    if (scheme !== 'scrypt') return false;
    const calc = crypto.scryptSync(password, salt, 64);
    return crypto.timingSafeEqual(calc, Buffer.from(hash, 'hex'));
  } catch {
    return false;
  }
}

function signToken(user) {
  return jwt.sign({ sub: user.id, role: user.role, provider: user.auth_provider }, JWT_SECRET, { expiresIn: TOKEN_TTL });
}

function verifyToken(token) {
  return jwt.verify(token, JWT_SECRET);
}

// Validates Telegram Mini App initData per the documented algorithm:
// secret = HMAC_SHA256(bot_token, 'WebAppData'); hash = HMAC_SHA256(secret, data_check_string)
function validateTelegramInitData(initData, botToken) {
  try {
    const params = new URLSearchParams(String(initData || ''));
    const givenHash = params.get('hash');
    if (!givenHash) return null;
    params.delete('hash');
    const entries = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const dataCheckString = entries.map(([k, v]) => `${k}=${v}`).join('\n');
    const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
    const calcHash = crypto.createHmac('sha256', secret).update(dataCheckString).digest('hex');
    const a = Buffer.from(calcHash, 'hex');
    const b = Buffer.from(givenHash, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const authDate = Number(params.get('auth_date') || 0) * 1000;
    if (!authDate || Date.now() - authDate > 24 * 3600 * 1000) return null; // reject stale initData
    const user = JSON.parse(params.get('user') || '{}');
    if (!user || !user.id) return null;
    return { user, startParam: params.get('start_param') || null };
  } catch {
    return null;
  }
}

function extractToken(req) {
  const header = req.headers.authorization || '';
  const m = header.match(/^Bearer\s+(.+)$/i);
  return m ? m[1] : null;
}

function requireAuth(req, res, next) {
  const token = extractToken(req);
  if (!token) {
    return res.status(401).json({ error: { code: 'unauthorized', message: 'Missing bearer token' } });
  }
  let payload;
  try {
    payload = verifyToken(token);
  } catch {
    return res.status(401).json({ error: { code: 'unauthorized', message: 'Invalid or expired token' } });
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ? AND is_active = 1').get(payload.sub);
  if (!user) {
    return res.status(401).json({ error: { code: 'unauthorized', message: 'Account no longer active' } });
  }
  req.user = user;
  next();
}

function requireAdmin(req, res, next) {
  if (req.user && req.user.role === 'admin') return next();
  return res.status(403).json({ error: { code: 'forbidden', message: 'Admin access required' } });
}

module.exports = {
  hashPassword, verifyPassword, signToken, verifyToken,
  validateTelegramInitData, requireAuth, requireAdmin, JWT_SECRET,
};
