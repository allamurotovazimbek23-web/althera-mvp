'use strict';

const express = require('express');
const { db } = require('../db');
const { requireAuth } = require('../auth');
const mentor = require('../mentor');
const { parseBody, schemas } = require('../validate');
const { ApiError } = require('../errors');

const router = express.Router();
router.use(requireAuth);

router.post('/chat', async (req, res, next) => {
  const { message } = parseBody(schemas.mentorChat, req);
  if (!mentor.isConfigured()) {
    const cfg = mentor.notConfiguredError();
    return res.status(cfg.status).json({ error: { code: cfg.code, message: cfg.message, details: cfg.details } });
  }
  try {
    const history = mentor.loadHistory(req.user.id, 10);
    const messages = [...history, { role: 'user', content: message }];
    const reply = await mentor.callMentor(messages);
    mentor.saveMessage(req.user.id, 'user', message);
    mentor.saveMessage(req.user.id, 'assistant', reply);
    res.json({ reply });
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new ApiError(504, 'mentor_timeout', 'The AI Mentor took too long to answer. Please try again.');
    }
    next(err);
  }
});

router.get('/history', (req, res) => {
  const rows = db.prepare(
    'SELECT role, content, created_at FROM mentor_messages WHERE user_id = ? ORDER BY id DESC LIMIT 50'
  ).all(req.user.id).reverse();
  res.json({ messages: rows });
});

module.exports = router;
