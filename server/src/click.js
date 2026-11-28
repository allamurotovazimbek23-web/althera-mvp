'use strict';

const crypto = require('crypto');
const { db, audit } = require('./db');
const { recordActivity, awardXp, checkBadges } = require('./gamification');

const SERVICE_ID = process.env.CLICK_SERVICE_ID;
const MERCHANT_ID = process.env.CLICK_MERCHANT_ID;
const SECRET_KEY = process.env.CLICK_SECRET_KEY;

const isConfigured = () => Boolean(SERVICE_ID && MERCHANT_ID && SECRET_KEY);

const md5 = (s) => crypto.createHash('md5').update(s, 'utf8').digest('hex');

/*
 * Click Merchant API signature (Prepare & Complete):
 * md5(click_trans_id + service_id + SECRET_KEY + merchant_trans_id + amount + action + sign_time)
 * action: 0 = PREPARE, 1 = COMPLETE.
 * Docs: https://docs.click.uz (Merchant API).
 */
function expectedSignature(p) {
  return md5([String(p.click_trans_id), String(SERVICE_ID), String(SECRET_KEY),
    String(p.merchant_trans_id), String(p.amount), String(p.action), String(p.sign_time)].join('+'));
}

function clickParams(req) {
  // Click posts form-encoded data; also accept JSON and query params for testing.
  const raw = { ...req.query, ...req.body };
  const out = {};
  for (const k of ['click_trans_id', 'service_id', 'click_paydoc_id', 'merchant_id',
    'merchant_trans_id', 'amount', 'action', 'sign_time', 'sign_string', 'error', 'error_note']) {
    if (raw[k] !== undefined) out[k] = String(raw[k]);
  }
  return out;
}

function verifySignature(p) {
  if (!p.sign_string || !p.click_trans_id || !p.sign_time) return false;
  const expect = expectedSignature(p);
  const a = Buffer.from(expect, 'hex');
  const b = Buffer.from(p.sign_string, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function payUrlFor(paymentId, amount, returnUrl) {
  return `https://my.click.uz/services/pay?service_id=${encodeURIComponent(SERVICE_ID)}`
    + `&merchant_id=${encodeURIComponent(MERCHANT_ID)}&amount=${amount}`
    + `&transaction_param=${encodeURIComponent(paymentId)}`
    + `&return_url=${encodeURIComponent(returnUrl)}`;
}

function initiatePayment(userId, amount, ip) {
  const info = db.prepare(
    'INSERT INTO payments (user_id, amount, currency, status) VALUES (?, ?, ?, ?)'
  ).run(userId, amount, 'UZS', 'created');
  const paymentId = Number(info.lastInsertRowid);
  audit(userId, 'payment.initiate', 'payment', paymentId, ip, { amount });
  const returnUrl = process.env.APP_URL
    ? `${process.env.APP_URL.replace(/\/$/, '')}/#/profile`
    : `https://example.com/#/profile`;
  return { payment_id: paymentId, amount, currency: 'UZS', pay_url: payUrlFor(paymentId, amount, returnUrl) };
}

/*
 * PREPARE callback. Idempotent: repeated prepares for the same payment return
 * the same merchant_prepare_id. Confirmed payments answer with error -4
 * (already paid) per the Click contract.
 */
function handlePrepare(req) {
  const p = clickParams(req);
  if (!isConfigured()) return { click_trans_id: p.click_trans_id, merchant_trans_id: p.merchant_trans_id,
    merchant_prepare_id: 0, error: -9, error_note: 'merchant not configured' };
  if (!verifySignature(p)) return { click_trans_id: p.click_trans_id, merchant_trans_id: p.merchant_trans_id,
    merchant_prepare_id: 0, error: -1, error_note: 'SIGN CHECK FAILED!' };

  const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(Number(p.merchant_trans_id));
  if (!payment) {
    return { click_trans_id: p.click_trans_id, merchant_trans_id: p.merchant_trans_id,
      merchant_prepare_id: 0, error: -5, error_note: 'transaction not found' };
  }
  if (payment.user_id !== Number(p.merchant_trans_id) && false) { /* owner is implicit */ }
  if (Math.abs(Number(p.amount) - payment.amount) > 0.01) {
    return { click_trans_id: p.click_trans_id, merchant_trans_id: p.merchant_trans_id,
      merchant_prepare_id: payment.id, error: -2, error_note: 'incorrect parameter amount' };
  }

  if (payment.status === 'confirmed') {
    return { click_trans_id: p.click_trans_id, merchant_trans_id: p.merchant_trans_id,
      merchant_prepare_id: payment.id, error: -4, error_note: 'already paid' };
  }
  if (payment.status === 'cancelled' || payment.status === 'failed') {
    return { click_trans_id: p.click_trans_id, merchant_trans_id: p.merchant_trans_id,
      merchant_prepare_id: payment.id, error: -9, error_note: 'transaction cancelled' };
  }

  db.prepare(`UPDATE payments SET status = 'prepared', click_trans_id = ?, click_paydoc_id = ?,
    merchant_prepare_id = ?, updated_at = datetime('now') WHERE id = ?`)
    .run(p.click_trans_id, p.click_paydoc_id || null, payment.id, payment.id);
  audit(payment.user_id, 'payment.prepare', 'payment', payment.id, req.ip, { amount: payment.amount });

  return { click_trans_id: p.click_trans_id, merchant_trans_id: p.merchant_trans_id,
    merchant_prepare_id: payment.id, error: 0, error_note: 'Success' };
}

/*
 * COMPLETE callback. Idempotent: a second Complete for an already confirmed
 * payment returns error 0 with the same merchant_confirm_id so Click stops
 * retrying. Payment-side failure (error < 0) marks the record cancelled.
 */
function handleComplete(req) {
  const p = clickParams(req);
  if (!isConfigured()) return { click_trans_id: p.click_trans_id, merchant_trans_id: p.merchant_trans_id,
    merchant_prepare_id: 0, merchant_confirm_id: 0, error: -9, error_note: 'merchant not configured' };
  if (!verifySignature(p)) return { click_trans_id: p.click_trans_id, merchant_trans_id: p.merchant_trans_id,
    merchant_prepare_id: 0, merchant_confirm_id: 0, error: -1, error_note: 'SIGN CHECK FAILED!' };

  const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(Number(p.merchant_trans_id));
  if (!payment) {
    return { click_trans_id: p.click_trans_id, merchant_trans_id: p.merchant_trans_id,
      merchant_prepare_id: 0, merchant_confirm_id: 0, error: -9, error_note: 'transaction not found' };
  }

  // Idempotent success for repeated Complete callbacks.
  if (payment.status === 'confirmed' && payment.click_trans_id === p.click_trans_id) {
    return { click_trans_id: p.click_trans_id, merchant_trans_id: p.merchant_trans_id,
      merchant_prepare_id: payment.merchant_prepare_id, merchant_confirm_id: payment.id, error: 0, error_note: 'already confirmed' };
  }

  if (payment.status === 'prepared' && Math.abs(Number(p.amount) - payment.amount) > 0.01) {
    return { click_trans_id: p.click_trans_id, merchant_trans_id: p.merchant_trans_id,
      merchant_prepare_id: payment.merchant_prepare_id, merchant_confirm_id: 0, error: -2, error_note: 'incorrect parameter amount' };
  }

  const clickError = Number(p.error || 0);
  if (clickError < 0) {
    db.prepare(`UPDATE payments SET status = 'cancelled', error_code = ?, note = ?, click_trans_id = ?,
      merchant_confirm_id = ?, updated_at = datetime('now') WHERE id = ?`)
      .run(clickError, p.error_note || 'cancelled by Click', p.click_trans_id, payment.id, payment.id);
    audit(payment.user_id, 'payment.cancel', 'payment', payment.id, req.ip, { click_error: clickError });
    return { click_trans_id: p.click_trans_id, merchant_trans_id: p.merchant_trans_id,
      merchant_prepare_id: payment.merchant_prepare_id, merchant_confirm_id: payment.id, error: 0, error_note: 'cancelled' };
  }

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(payment.user_id);
  const apply = db.transaction(() => {
    db.prepare(`UPDATE payments SET status = 'confirmed', click_trans_id = ?, click_paydoc_id = ?,
      merchant_confirm_id = ?, error_code = 0, note = 'paid', updated_at = datetime('now') WHERE id = ?`)
      .run(p.click_trans_id, p.click_paydoc_id || null, payment.id, payment.id);
    db.prepare(`INSERT INTO transactions (user_id, kind, direction, amount, currency, description, ref_type, ref_id)
      VALUES (?, 'payment', 'credit', ?, 'UZS', 'Click to\u2018lov', 'payment', ?)`)
      .run(payment.user_id, payment.amount, payment.id);
  });
  apply();
  recordActivity(payment.user_id, user ? user.tz_offset_min : 300);
  awardXp(payment.user_id, 20, 'To\u2018lov uchun bonus XP', 'payment', payment.id);
  checkBadges(payment.user_id);
  audit(payment.user_id, 'payment.confirm', 'payment', payment.id, req.ip, { amount: payment.amount });

  return { click_trans_id: p.click_trans_id, merchant_trans_id: p.merchant_trans_id,
    merchant_prepare_id: payment.merchant_prepare_id, merchant_confirm_id: payment.id, error: 0, error_note: 'Success' };
}

module.exports = { isConfigured, initiatePayment, handlePrepare, handleComplete, payUrlFor };
