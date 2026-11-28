'use strict';

const path = require('path');
const express = require('express');
const { db } = require('./db');
const { notFoundHandler, errorHandler } = require('./errors');
const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/users');
const contentRoutes = require('./routes/content');
const paymentRoutes = require('./routes/payments');
const mentorRoutes = require('./routes/mentor');
const transactionRoutes = require('./routes/transactions');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '256kb' }));
app.use(express.urlencoded({ extended: false }));

app.use((req, res, next) => {
  req.requestId = Math.random().toString(36).slice(2, 10);
  res.setHeader('X-Request-Id', req.requestId);
  next();
});

const allowedOrigin = process.env.CLIENT_ORIGIN;
if (allowedOrigin) {
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') return res.status(204).end();
    next();
  });
}

app.get('/api/health', (req, res) => {
  const row = db.prepare('SELECT COUNT(*) AS n FROM modules').get();
  res.json({ status: 'ok', modules: row.n, time: new Date().toISOString() });
});

app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api', contentRoutes);          // /api/modules, /api/lessons, /api/progress
app.use('/api/payments', paymentRoutes); // + /api/payments/click/prepare|complete
app.use('/api/mentor', mentorRoutes);
app.use('/api/transactions', transactionRoutes);

// Serve the PWA/Mini-App client when the repo is deployed whole.
const clientDir = path.join(__dirname, '..', '..', 'client');
app.use(express.static(clientDir, { index: 'index.html', fallthrough: true }));
app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(path.join(clientDir, 'index.html')));

app.use(notFoundHandler);
app.use(errorHandler);

const PORT = Number(process.env.PORT || 8787);
const server = app.listen(PORT, () => {
  console.log(`[althera] API + web listening on :${PORT} (pid ${process.pid})`);
});

process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('SIGINT', () => server.close(() => process.exit(0)));

module.exports = app;
