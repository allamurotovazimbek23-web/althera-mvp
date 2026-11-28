'use strict';

const express = require('express');
const { db } = require('../db');
const { requireAuth } = require('../auth');
const { parseBody, schemas } = require('../validate');
const { ApiError } = require('../errors');
const click = require('../click');

const router = express.Router();

// Initiate a Click payment. Returns the Click pay URL for the user to open.
router.post('/click/initiate', requireAuth, (req, res) => {
  if (!click.isConfigured()) {
    throw new ApiError(503, 'click_not_configured', 'Click payments are not configured on this server', {
      setup: [
        'Get a merchant account at https://merchant.click.uz.',
        'Set CLICK_SERVICE_ID, CLICK_MERCHANT_ID and CLICK_SECRET_KEY in .env.',
        'Point the Click merchant callback URL to https://YOUR_DOMAIN/api/payments/click/prepare and .../complete.',
        'Restart the server.',
      ],
    });
  }
  const { amount } = parseBody(schemas.clickInitiate, req);
  const result = click.initiatePayment(req.user.id, amount, req.ip);
  res.status(201).json(result);
});

// Click Merchant API callbacks (form-encoded POST, MD5-signed).
router.post('/click/prepare', (req, res) => res.json(click.handlePrepare(req)));
router.post('/click/complete', (req, res) => res.json(click.handleComplete(req)));

router.get('/:id', requireAuth, (req, res) => {
  const p = db.prepare('SELECT * FROM payments WHERE id = ? AND user_id = ?').get(Number(req.params.id), req.user.id);
  if (!p) throw new ApiError(404, 'payment_not_found', 'Payment not found');
  res.json({
    payment: {
      id: p.id, amount: p.amount, currency: p.currency, status: p.status,
      click_trans_id: p.click_trans_id, error_code: p.error_code, note: p.note,
      created_at: p.created_at, updated_at: p.updated_at,
    },
  });
});

router.get('/', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT * FROM payments WHERE user_id = ? ORDER BY id DESC LIMIT 50').all(req.user.id);
  res.json({
    payments: rows.map((p) => ({
      id: p.id, amount: p.amount, currency: p.currency, status: p.status,
      created_at: p.created_at, updated_at: p.updated_at,
    })),
  });
});

module.exports = router;
