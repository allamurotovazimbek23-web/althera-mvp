'use strict';

const crypto = require('crypto');

class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message || code);
    this.status = status;
    this.code = code;
    this.details = details;
    this.expose = true;
  }
}

const envelope = (code, message, details) => ({ error: { code, message, ...(details ? { details } : {}) } });

function notFoundHandler(req, res) {
  res.status(404).json(envelope('not_found', 'Resource not found', { path: req.path }));
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err && err.name === 'ZodError') {
    return res.status(400).json(envelope('validation_error', 'Invalid request',
      (err.issues || []).map((i) => ({ path: i.path.join('.'), message: i.message }))));
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json(envelope('invalid_json', 'Request body is not valid JSON'));
  }
  if (err instanceof ApiError) {
    return res.status(err.status).json(envelope(err.code, err.message, err.details));
  }
  console.error('[althera] unhandled error:', err);
  return res.status(500).json(envelope('internal_error', 'Internal server error', { request_id: req.requestId }));
}

module.exports = { ApiError, envelope, notFoundHandler, errorHandler };
