'use strict';

const express = require('express');
const { db, audit } = require('../db');
const { requireAuth } = require('../auth');
const { parseBody, schemas } = require('../validate');
const { xpForLevel } = require('../gamification');

const router = express.Router();
router.use(requireAuth);

function publicUser(user) {
  return {
    id: user.id,
    display_name: user.display_name,
    username: user.username,
    email: user.email,
    auth_provider: user.auth_provider,
    locale: user.locale,
    tz_offset_min: user.tz_offset_min,
    role: user.role,
    created_at: user.created_at,
  };
}

function profilePayload(userId) {
  const profile = db.prepare('SELECT * FROM profiles WHERE user_id = ?').get(userId);
  const badges = db.prepare(
    'SELECT b.code, b.title_json, b.description_json, ub.awarded_at FROM user_badges ub JOIN badges b ON b.id = ub.badge_id WHERE ub.user_id = ? ORDER BY b.sort'
  ).all(userId).map((r) => ({
    code: r.code,
    title: JSON.parse(r.title_json),
    description: JSON.parse(r.description_json),
    awarded_at: r.awarded_at,
  }));
  const level = profile.level;
  return {
    xp: profile.xp,
    level,
    next_level_xp: xpForLevel(level + 1),
    current_level_xp: xpForLevel(level),
    streak_current: profile.streak_current,
    streak_best: profile.streak_best,
    badges,
  };
}

router.get('/me', (req, res) => {
  res.json({ user: publicUser(req.user), profile: profilePayload(req.user.id) });
});

router.patch('/me', (req, res) => {
  const body = parseBody(schemas.updateProfile, req);
  if (body.display_name !== undefined) {
    db.prepare("UPDATE users SET display_name = ?, updated_at = datetime('now') WHERE id = ?")
      .run(body.display_name, req.user.id);
  }
  if (body.locale !== undefined) {
    db.prepare("UPDATE users SET locale = ?, updated_at = datetime('now') WHERE id = ?")
      .run(body.locale, req.user.id);
  }
  if (body.tz_offset_min !== undefined) {
    db.prepare("UPDATE users SET tz_offset_min = ?, updated_at = datetime('now') WHERE id = ?")
      .run(body.tz_offset_min, req.user.id);
  }
  audit(req.user.id, 'user.update', 'user', req.user.id, req.ip, body);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  res.json({ user: publicUser(user), profile: profilePayload(user.id) });
});

module.exports = router;
