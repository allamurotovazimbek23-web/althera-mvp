'use strict';

/* Fetch wrapper: timeout, retry with backoff, auth header, offline detection. */
const API = (() => {
  const BASE = (window.ALTERA_API_BASE || '') + '/api';
  const DEFAULT_TIMEOUT = 12000;
  const RETRIES = 2;

  let online = navigator.onLine !== false;
  window.addEventListener('offline', () => { online = false; window.dispatchEvent(new CustomEvent('althera:offline')); });
  window.addEventListener('online', () => { online = true; window.dispatchEvent(new CustomEvent('althera:online')); });

  class ApiError extends Error {
    constructor(code, message, details, status) {
      super(message || code);
      this.code = code;
      this.details = details;
      this.status = status;
    }
  }

  function token() { return localStorage.getItem('althera.token'); }
  function setToken(t) { t ? localStorage.setItem('althera.token', t) : localStorage.removeItem('althera.token'); }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function once(path, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeout || DEFAULT_TIMEOUT);
    try {
      const headers = { ...(options.headers || {}) };
      if (options.body !== undefined) headers['Content-Type'] = 'application/json';
      const tok = token();
      if (tok) headers.Authorization = `Bearer ${tok}`;
      const res = await fetch(BASE + path, {
        method: options.method || 'GET',
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: controller.signal,
      });
      let data = null;
      const text = await res.text();
      try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
      if (!res.ok) {
        const err = (data && data.error) || {};
        throw new ApiError(err.code || `http_${res.status}`, err.message || res.statusText, err.details, res.status);
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  async function request(path, options = {}) {
    let lastError = null;
    for (let attempt = 0; attempt <= RETRIES; attempt++) {
      try {
        return await once(path, options);
      } catch (err) {
        lastError = err;
        const retriable = err.name === 'AbortError' || err.status === undefined || err.status >= 500;
        if (!retriable || attempt === RETRIES || !online) throw err;
        await sleep(400 * (attempt + 1));
      }
    }
    throw lastError;
  }

  return {
    request,
    ApiError,
    setToken,
    token,
    isOnline: () => online,
    get: (p, o) => request(p, o),
    post: (p, body, o) => request(p, { ...o, method: 'POST', body }),
    patch: (p, body, o) => request(p, { ...o, method: 'PATCH', body }),
  };
})();

window.API = API;
