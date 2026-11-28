'use strict';

const { db } = require('./db');

// Level curve: level n requires 50*(n-1)^2 XP. Level 5 = 800 XP.
function levelForXp(xp) {
  return Math.max(1, Math.floor(Math.sqrt(Math.max(0, xp) / 50)) + 1);
}
function xpForLevel(level) {
  return 50 * (level - 1) * (level - 1);
}

// User-local day key from a UTC timestamp + tz offset (minutes).
// Day boundary is exact local midnight; streaks can only advance by exactly one day.
function localDayKey(tzOffsetMin, ts = Date.now()) {
  const shifted = new Date(ts - tzOffsetMin * 60000);
  return shifted.toISOString().slice(0, 10);
}
function prevDayKey(dayKey) {
  const d = new Date(`${dayKey}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

// Records a day of activity. Anti-exploit: streak extends ONLY when the last
// activity day is exactly the previous local day. Any gap >= 1 day resets to 1.
// Forward-dated (skipped) days cannot be claimed retroactively.
function recordActivity(userId, tzOffsetMin) {
  const p = db.prepare('SELECT * FROM profiles WHERE user_id = ?').get(userId);
  const today = localDayKey(tzOffsetMin);
  if (p && p.last_activity_day === today) {
    return { day: today, streak: p.streak_current, streakBest: p.streak_best, advanced: false, reset: false };
  }
  const advanced = p && p.last_activity_day === prevDayKey(today);
  const streak = advanced ? p.streak_current + 1 : 1; // gap or first activity -> 1
  const streakBest = Math.max(p ? p.streak_best : 0, streak);
  db.prepare(
    'UPDATE profiles SET streak_current = ?, streak_best = ?, last_activity_day = ?, updated_at = datetime("now") WHERE user_id = ?'
  ).run(streak, streakBest, today, userId);
  return { day: today, streak, streakBest, advanced: !!advanced, reset: !advanced && !!p.last_activity_day };
}

function awardXp(userId, amount, description, refType, refId) {
  const apply = db.transaction(() => {
    const p = db.prepare('SELECT xp, level FROM profiles WHERE user_id = ?').get(userId);
    const xp = p.xp + amount;
    const level = levelForXp(xp);
    db.prepare('UPDATE profiles SET xp = ?, level = ?, updated_at = datetime("now") WHERE user_id = ?').run(xp, level, userId);
    db.prepare(
      'INSERT INTO transactions (user_id, kind, direction, amount, currency, description, ref_type, ref_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(userId, 'xp', 'credit', amount, 'XP', description, refType, refId);
    return { xp, level, leveledUp: level > p.level };
  });
  return apply();
}

// Evaluates every badge rule against current stats; awards missing ones idempotently.
function checkBadges(userId) {
  const stats = {
    lessons_completed: db.prepare("SELECT COUNT(*) AS n FROM user_progress WHERE user_id = ? AND status = 'completed'").get(userId).n,
    streak_days: db.prepare('SELECT streak_current AS n FROM profiles WHERE user_id = ?').get(userId).n,
    xp_level: db.prepare('SELECT level AS n FROM profiles WHERE user_id = ?').get(userId).n,
    module_completed: db.prepare(
      `SELECT COUNT(*) AS n FROM (
         SELECT m.id FROM modules m
         JOIN lessons l ON l.module_id = m.id
         LEFT JOIN user_progress up ON up.lesson_id = l.id AND up.user_id = :uid AND up.status = 'completed'
         GROUP BY m.id HAVING COUNT(l.id) = COUNT(up.id)
       )`).get({ uid: userId }).n,
  };
  const badges = db.prepare('SELECT * FROM badges ORDER BY sort').all();
  const owned = new Set(db.prepare('SELECT badge_id FROM user_badges WHERE user_id = ?').all(userId).map((r) => r.badge_id));
  const newlyAwarded = [];
  const run = db.transaction(() => {
    for (const b of badges) {
      if (owned.has(b.id)) continue;
      const rule = JSON.parse(b.rule_json);
      if ((stats[rule.type] || 0) >= rule.value) {
        db.prepare('INSERT INTO user_badges (user_id, badge_id) VALUES (?, ?)').run(userId, b.id);
        newlyAwarded.push({
          code: b.code,
          title: JSON.parse(b.title_json),
          description: JSON.parse(b.description_json),
        });
      }
    }
  });
  run();
  return newlyAwarded;
}

module.exports = { levelForXp, xpForLevel, localDayKey, prevDayKey, recordActivity, awardXp, checkBadges };
