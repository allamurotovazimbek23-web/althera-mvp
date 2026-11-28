'use strict';

const { db } = require('./db');

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const OPENAI_BASE_URL = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
const OPENAI_MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini';

const SYSTEM_PROMPT = [
  'You are the ALTHERA AI Mentor — an adaptive, encouraging learning coach inside a multilingual super-app (Uzbek, English, Russian) serving first-time earners, freelancers and students in Central Asia.',
  'Your job: give the user CONCRETE next steps. Every reply must end with a short numbered list (2-4 items) of specific actions the user can take today, each starting with a verb.',
  'Structure your answers as: (1) a one-paragraph direct answer, (2) the trade-offs or alternatives in 2-4 bullet points with when each is better, (3) the concrete next-step list, (4) one line starting with RISK: naming the biggest risk in what you propose and how to check it.',
  'Adapt difficulty to the user: ask at most ONE clarifying question, and only when truly blocking; otherwise assume a beginner level and explain terms in plain language on first use.',
  'HARD GUARDRAILS: You are NOT a licensed professional. You must never give definitive legal, tax, or financial-transaction certainty. Never say a plan is legally safe, tax-optimal or guaranteed. For anything touching law, taxes, contracts, large money transfers or investment decisions, include this exact sentence: "This is general educational information, not professional advice — verify with a licensed professional before acting."',
  'Never recommend specific securities, guarantee returns, or estimate exact tax amounts. If asked for those, explain the general framework and redirect to verification. Never help with anything illegal (evading sanctions, laundering money, hiding income).',
  'Prefer the language the user writes in: reply in Uzbek, English or Russian to match, keeping financial terms with common local usage.',
  'Keep total replies under 350 words. No markdown headers; bullets and the numbered list are fine.',
].join('\n');

function notConfiguredError() {
  return {
    status: 503,
    code: 'mentor_not_configured',
    message: 'AI Mentor is not configured on this server.',
    details: {
      setup: [
        'Get an OpenAI-compatible API key (e.g. from https://platform.openai.com).',
        'Add OPENAI_API_KEY to your .env file (see .env.example).',
        'Optional: set OPENAI_MODEL (default gpt-4o-mini) and OPENAI_BASE_URL for a compatible provider.',
        'Restart the server: pm2 restart althera (or docker compose restart server).',
      ],
    },
  };
}

async function callMentor(messages) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60000);
  try {
    const res = await fetch(`${OPENAI_BASE_URL}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: OPENAI_MODEL,
        temperature: 0.4,
        max_tokens: 700,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          ...messages.map((m) => ({ role: m.role, content: m.content })),
        ],
      }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const err = new Error(`Mentor upstream error ${res.status}: ${text.slice(0, 200)}`);
      err.status = 502;
      err.code = 'mentor_upstream_error';
      throw err;
    }
    const data = await res.json();
    const content = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    if (!content) {
      const err = new Error('Mentor returned an empty response');
      err.status = 502;
      err.code = 'mentor_upstream_error';
      throw err;
    }
    return content.trim();
  } finally {
    clearTimeout(timer);
  }
}

function loadHistory(userId, limit = 10) {
  return db.prepare(
    'SELECT role, content FROM mentor_messages WHERE user_id = ? ORDER BY id DESC LIMIT ?'
  ).all(userId, limit).reverse();
}

function saveMessage(userId, role, content) {
  db.prepare('INSERT INTO mentor_messages (user_id, role, content) VALUES (?, ?, ?)').run(userId, role, content);
}

module.exports = { callMentor, loadHistory, saveMessage, notConfiguredError, SYSTEM_PROMPT, isConfigured: () => Boolean(OPENAI_API_KEY) };
