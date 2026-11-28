'use strict';

const express = require('express');
const { db } = require('../db');
const { requireAuth } = require('../auth');
const { ApiError } = require('../errors');

const router = express.Router();
router.use(requireAuth);

router.get('/', (req, res) => {
  const rows = db.prepare(
    'SELECT id, kind, direction, amount, currency, description, ref_type, ref_id, created_at FROM transactions WHERE user_id = ? ORDER BY id DESC LIMIT 100'
  ).all(req.user.id);
  res.json({ transactions: rows });
});

router.get('/:id', (req, res) => {
  const row = db.prepare(
    'SELECT id, kind, direction, amount, currency, description, ref_type, ref_id, created_at FROM transactions WHERE id = ? AND user_id = ?'
  ).get(Number(req.params.id), req.user.id);
  if (!row) throw new ApiError(404, 'transaction_not_found', 'Transaction not found');
  res.json({ transaction: row });
});

module.exports = router;
