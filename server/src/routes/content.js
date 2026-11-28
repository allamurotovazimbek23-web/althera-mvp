'use strict';

const express = require('express');
const { db, audit } = require('../db');
const { requireAuth } = require('../auth');
const { parseBody, schemas } = require('../validate');
const { recordActivity, awardXp, checkBadges, xpForLevel } = require('../gamification');
const { ApiError } = require('../errors');

const router = express.Router();

function pickLocale(req, fallback) {
  const q = (req.query.locale || req.headers['accept-language'] || '').toLowerCase();
  if (q.startsWith('ru')) return 'ru';
  if (q.startsWith('en')) return 'en';
  if (q.startsWith('uz') || q.startsWith('o\u2018z')) return 'uz';
  return fallback || 'uz';
}

function localized(json, locale) {
  const obj = typeof json === 'string' ? JSON.parse(json) : json;
  return obj[locale] || obj.en || obj.uz || null;
}

function serializeLesson(row, locale, withContent) {
  const c = JSON.parse(row.content_json);
  const out = {
    id: row.id,
    module_id: row.module_id,
    sort: row.sort,
    xp: row.xp,
    title: c.title[locale] || c.title.en,
  };
  if (withContent) {
    out.sections = (c.sections || []).map((s) => ({
      heading: s.h[locale] || s.h.en,
      body: s.body[locale] || s.body.en,
    }));
    out.quiz = (c.quiz || []).map((q) => ({
      question: q.q[locale] || q.q.en,
      options: q.options[locale] || q.options.en,
      answer: undefined, // never send the answer key to the client
    }));
  }
  return out;
}

// Public: module catalogue with the signed-in user's progress overlaid.
router.get('/modules', (req, res) => {
  const locale = pickLocale(req, (req.user && req.user.locale) || 'uz');
  const modules = db.prepare('SELECT * FROM modules ORDER BY sort').all();
  const lessonsStmt = db.prepare('SELECT * FROM lessons WHERE module_id = ? ORDER BY sort');
  let completedByModule = new Map();
  if (req.user) {
    for (const r of db.prepare(
      "SELECT l.module_id AS mid, COUNT(*) AS n FROM user_progress up JOIN lessons l ON l.id = up.lesson_id WHERE up.user_id = ? AND up.status = 'completed' GROUP BY l.module_id"
    ).all(req.user.id)) completedByModule.set(r.mid, r.n);
  }
  res.json({
    modules: modules.map((m) => {
      const lessons = lessonsStmt.all(m.id);
      const done = completedByModule.get(m.id) || 0;
      return {
        id: m.id,
        code: m.code,
        title: localized(m.title_json, locale),
        description: localized(m.description_json, locale),
        lesson_count: lessons.length,
        lessons_completed: done,
        total_xp: lessons.reduce((s, l) => s + l.xp, 0),
      };
    }),
  });
});

// Optional auth: works logged-out too (read-only catalogue).
router.get('/modules/:id/lessons', (req, res) => {
  const mod = db.prepare('SELECT * FROM modules WHERE id = ? OR code = ?').get(req.params.id, req.params.id);
  if (!mod) throw new ApiError(404, 'module_not_found', 'Module not found');
  const locale = pickLocale(req, (req.user && req.user.locale) || 'uz');
  const lessons = db.prepare('SELECT * FROM lessons WHERE module_id = ? ORDER BY sort').all(mod.id);
  let progress = new Map();
  if (req.user) {
    for (const r of db.prepare('SELECT lesson_id, status, quiz_score FROM user_progress WHERE user_id = ?').all(req.user.id)) {
      progress.set(r.lesson_id, r);
    }
  }
  res.json({
    module: { id: mod.id, code: mod.code, title: localized(mod.title_json, locale), description: localized(mod.description_json, locale) },
    lessons: lessons.map((l) => {
      const s = serializeLesson(l, locale, false);
      s.status = progress.has(l.id) ? progress.get(l.id).status : 'new';
      return s;
    }),
  });
});

router.get('/lessons/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM lessons WHERE id = ?').get(Number(req.params.id));
  if (!row) throw new ApiError(404, 'lesson_not_found', 'Lesson not found');
  const locale = pickLocale(req, (req.user && req.user.locale) || 'uz');
  const lesson = serializeLesson(row, locale, true);
  if (req.user) {
    const p = db.prepare('SELECT status, quiz_score FROM user_progress WHERE user_id = ? AND lesson_id = ?').get(req.user.id, row.id);
    lesson.status = p ? p.status : 'new';
  } else {
    lesson.status = 'new';
  }
  res.json({ lesson });
});

// Complete a lesson + grade quiz. XP awarded once (idempotent on repeat completion).
router.post('/lessons/:id/complete', requireAuth, (req, res) => {
  const row = db.prepare('SELECT * FROM lessons WHERE id = ?').get(Number(req.params.id));
  if (!row) throw new ApiError(404, 'lesson_not_found', 'Lesson not found');
  const { answers } = parseBody(schemas.completeLesson, req);
  const locale = pickLocale(req, req.user.locale || 'uz');
  const content = JSON.parse(row.content_json);
  const quiz = content.quiz || [];

  let correct = 0;
  quiz.forEach((q, i) => {
    if (answers[i] === q.answer) correct += 1;
  });
  const score = quiz.length ? correct / quiz.length : 1;
  const passed = score >= 0.5;

  const existing = db.prepare('SELECT * FROM user_progress WHERE user_id = ? AND lesson_id = ?').get(req.user.id, row.id);
  const alreadyCompleted = existing && existing.status === 'completed';

  let xpResult = null;
  let streak = null;
  let newBadges = [];

  const apply = db.transaction(() => {
    if (existing) {
      db.prepare(
        'UPDATE user_progress SET status = ?, quiz_score = MAX(quiz_score, ?), attempts = attempts + 1, completed_at = COALESCE(completed_at, datetime("now")) WHERE id = ?'
      ).run(passed ? 'completed' : existing.status, passed ? score : existing.quiz_score, existing.id);
    } else {
      db.prepare(
        'INSERT INTO user_progress (user_id, lesson_id, status, quiz_score, attempts, completed_at) VALUES (?, ?, ?, ?, 1, CASE WHEN ? = 1 THEN datetime("now") ELSE NULL END)'
      ).run(req.user.id, row.id, passed ? 'completed' : 'in_progress', passed ? score : 0, passed ? 1 : 0);
    }
    if (passed && !alreadyCompleted) {
      xpResult = awardXp(req.user.id, row.xp, `Lesson #${row.id} completed`, 'lesson', row.id);
    }
    if (passed) {
      streak = recordActivity(req.user.id, req.user.tz_offset_min);
      newBadges = checkBadges(req.user.id);
    }
  });
  apply();

  audit(req.user.id, 'lesson.complete', 'lesson', row.id, req.ip, { passed, score });

  const profile = db.prepare('SELECT * FROM profiles WHERE user_id = ?').get(req.user.id);
  res.json({
    passed,
    score,
    correct,
    total: quiz.length,
    xp_awarded: xpResult ? row.xp : 0,
    xp_total: profile.xp,
    level: profile.level,
    leveled_up: xpResult ? xpResult.leveledUp : false,
    streak: streak ? streak.streak : null,
    streak_best: profile.streak_best,
    next_level_xp: xpForLevel(profile.level + 1),
    new_badges: newBadges,
    correct_answers: quiz.map((q, i) => q.answer), // revealed only after submission
  });
});

// Overall progress summary for the profile screen.
router.get('/progress', requireAuth, (req, res) => {
  const profile = db.prepare('SELECT * FROM profiles WHERE user_id = ?').get(req.user.id);
  const totals = db.prepare(
    "SELECT COUNT(*) AS total, COALESCE(SUM(l.xp), 0) AS xp FROM lessons l"
  ).get();
  const done = db.prepare(
    "SELECT COUNT(*) AS n, COALESCE(SUM(l.xp), 0) AS xp FROM user_progress up JOIN lessons l ON l.id = up.lesson_id WHERE up.user_id = ? AND up.status = 'completed'"
  ).get(req.user.id);
  const recent = db.prepare(
    "SELECT up.lesson_id, up.status, up.quiz_score, up.completed_at, l.content_json FROM user_progress up JOIN lessons l ON l.id = up.lesson_id WHERE up.user_id = ? AND up.completed_at IS NOT NULL ORDER BY up.completed_at DESC LIMIT 5"
  ).all(req.user.id).map((r) => ({
    lesson_id: r.lesson_id,
    status: r.status,
    quiz_score: r.quiz_score,
    completed_at: r.completed_at,
    title: JSON.parse(r.content_json).title,
  }));
  res.json({
    xp: profile.xp,
    level: profile.level,
    next_level_xp: xpForLevel(profile.level + 1),
    current_level_xp: xpForLevel(profile.level),
    streak_current: profile.streak_current,
    streak_best: profile.streak_best,
    lessons_completed: done.n,
    lessons_total: totals.total,
    xp_completed: done.xp,
    xp_total: totals.xp,
    recent,
  });
});

module.exports = router;
