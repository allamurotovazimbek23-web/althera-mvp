'use strict';

/* ALTHERA app: hash router + screens (onboarding, modules, lesson, quiz,
   money/first-decision, mentor chat, profile). Every data view renders
   loading / empty / error / success states. */
(function () {
  const { t, setLocale, applyStaticTranslations, getLocale } = window.I18N_UTILS;
  const API = window.API;
  const UI = window.UI;
  const TG = window.TG;

  const screen = () => document.getElementById('screen');
  const nav = () => document.getElementById('bottom-nav');
  const headerMeta = () => document.getElementById('header-meta');

  const state = {
    user: JSON.parse(localStorage.getItem('althera.user') || 'null'),
    profile: JSON.parse(localStorage.getItem('althera.profile') || 'null'),
  };

  function persistSession(data) {
    API.setToken(data.token);
    state.user = data.user;
    state.profile = data.profile;
    localStorage.setItem('althera.user', JSON.stringify(data.user));
    localStorage.setItem('althera.profile', JSON.stringify(data.profile));
    setLocale(data.user.locale || 'uz');
  }

  function clearSession() {
    API.setToken(null);
    state.user = null;
    state.profile = null;
    localStorage.removeItem('althera.user');
    localStorage.removeItem('althera.profile');
  }

  function refreshProfile() {
    if (!API.token()) return Promise.resolve();
    return API.get('/users/me').then((d) => {
      state.user = d.user;
      state.profile = d.profile;
      localStorage.setItem('althera.user', JSON.stringify(d.user));
      localStorage.setItem('althera.profile', JSON.stringify(d.profile));
    }).catch(() => {});
  }

  function fmt(n) { return Number(n || 0).toLocaleString('ru-RU'); }

  function setHeader() {
    if (state.profile) {
      const p = state.profile;
      headerMeta().innerHTML = `${t('profile.level', { n: p.level })} · ${p.xp} XP · 🔥${p.streak_current}`;
    } else {
      headerMeta().textContent = '';
    }
  }

  function showNav(show) { nav().classList.toggle('hidden', !show); }
  function activeNav(name) {
    nav().querySelectorAll('a').forEach((a) => a.classList.toggle('active', a.getAttribute('data-nav') === name));
  }

  function tzOffset() {
    try { return -new Date().getTimezoneOffset(); } catch { return 300; }
  }

  /* ---------------------------- auth / onboarding ---------------------------- */

  async function tryTelegramLogin() {
    const initData = TG.getInitData();
    if (!initData || !API.isOnline()) return false;
    try {
      const d = await API.post('/auth/telegram', { initData });
      persistSession(d);
      return true;
    } catch (e) {
      return false; // fall back to guest / manual flow
    }
  }

  function renderOnboarding() {
    showNav(false);
    activeNav('');
    screen().innerHTML = `
      <div class="card">
        <h2>${UI.esc(t('onboarding.welcome'))}</h2>
        <p class="muted">${UI.esc(t('onboarding.subtitle'))}</p>
        <label class="field"><span class="lbl">${UI.esc(t('onboarding.lang'))}</span>
          <div class="lang-chips" id="lang-chips">
            <button data-lang="uz">O‘zbekcha</button>
            <button data-lang="en">English</button>
            <button data-lang="ru">Русский</button>
          </div>
        </label>
        <label class="field"><span class="lbl">${UI.esc(t('onboarding.name'))}</span>
          <input type="text" id="ob-name" maxlength="64" autocomplete="nickname">
        </label>
        <button class="btn" id="ob-telegram">${UI.esc(t('onboarding.telegram'))}</button>
        <button class="btn secondary" id="ob-guest">${UI.esc(t('onboarding.guest'))}</button>
        <p class="muted">${UI.esc(t('onboarding.guestHint'))}</p>
      </div>`;
    const chips = screen().querySelector('#lang-chips');
    const paint = () => chips.querySelectorAll('button').forEach((b) =>
      b.classList.toggle('selected', b.getAttribute('data-lang') === getLocale()));
    paint();
    chips.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      setLocale(b.getAttribute('data-lang'));
      applyStaticTranslations();
      paint();
      TG.haptic('light');
      renderOnboarding();
    });
    screen().querySelector('#ob-guest').onclick = async () => {
      const btn = screen().querySelector('#ob-guest');
      btn.disabled = true;
      try {
        const d = await API.post('/auth/guest', { locale: getLocale() });
        persistSession(d);
        const name = document.getElementById('ob-name').value.trim();
        if (name) {
          const upd = await API.patch('/users/me', { display_name: name, tz_offset_min: tzOffset() });
          state.user = upd.user;
        } else {
          await API.patch('/users/me', { tz_offset_min: tzOffset() });
        }
        TG.haptic('success');
        location.hash = '#/modules';
        route();
      } catch (err) {
        btn.disabled = false;
        UI.toast(UI.friendlyError(err), 'error');
        TG.haptic('error');
      }
    };
    screen().querySelector('#ob-telegram').onclick = async () => {
      const btn = screen().querySelector('#ob-telegram');
      if (!TG.isTelegram) { UI.toast(t('error.network'), 'error'); return; }
      btn.disabled = true;
      const ok = await tryTelegramLogin();
      if (ok) {
        await API.patch('/users/me', { tz_offset_min: tzOffset(), locale: getLocale() }).catch(() => {});
        TG.haptic('success');
        location.hash = '#/modules';
        route();
      } else {
        btn.disabled = false;
        UI.toast(UI.friendlyError(null), 'error');
      }
    };
  }

  /* --------------------------------- modules --------------------------------- */

  async function renderModules() {
    activeNav('modules');
    UI.renderState(screen(), 'loading');
    try {
      const d = await API.get(`/modules?locale=${getLocale()}`);
      if (!d.modules.length) { UI.renderState(screen(), 'empty', t('modules.empty')); return; }
      screen().innerHTML = `<h2>${UI.esc(t('modules.title'))}</h2>` + d.modules.map((m) => `
        <div class="card" data-module="${m.id}" style="cursor:pointer">
          <h2>${UI.esc(m.title)}</h2>
          <p class="muted">${UI.esc(m.description)}</p>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px">
            <span class="muted">${UI.esc(t('modules.progress', { done: m.lessons_completed, total: m.lesson_count }))}</span>
            <span class="xp-chip">${UI.esc(t('modules.xpTotal', { xp: m.total_xp }))}</span>
          </div>
          <div class="progress-track" style="margin-top:10px">
            <div class="progress-fill" style="width:${m.lesson_count ? Math.round(100 * m.lessons_completed / m.lesson_count) : 0}%"></div>
          </div>
        </div>`).join('');
      screen().querySelectorAll('[data-module]').forEach((el) => {
        el.onclick = () => { TG.haptic('light'); location.hash = `#/module/${el.getAttribute('data-module')}`; };
      });
    } catch (err) {
      UI.renderState(screen(), 'error', UI.friendlyError(err), () => renderModules());
    }
  }

  async function renderModuleList(id) {
    activeNav('modules');
    UI.renderState(screen(), 'loading');
    try {
      const d = await API.get(`/modules/${encodeURIComponent(id)}/lessons?locale=${getLocale()}`);
      screen().innerHTML = `
        <button class="btn secondary" onclick="location.hash='#/modules'">← ${UI.esc(t('common.back'))}</button>
        <h2>${UI.esc(d.module.title)}</h2>
        <p class="muted">${UI.esc(d.module.description)}</p>` +
        d.lessons.map((l) => `
        <div class="card" data-lesson="${l.id}" style="cursor:pointer">
          <h3>${l.sort}. ${UI.esc(l.title)}</h3>
          <div style="display:flex;justify-content:space-between;align-items:center">
            <span class="status-chip ${l.status === 'completed' ? 'done' : 'new'}">${l.status === 'completed' ? UI.esc(t('lesson.completed')) : '—'}</span>
            <span class="xp-chip">+${l.xp} XP</span>
          </div>
        </div>`).join('');
      screen().querySelectorAll('[data-lesson]').forEach((el) => {
        el.onclick = () => { TG.haptic('light'); location.hash = `#/lesson/${el.getAttribute('data-lesson')}`; };
      });
    } catch (err) {
      UI.renderState(screen(), 'error', UI.friendlyError(err), () => renderModuleList(id));
    }
  }

  /* ---------------------------------- lesson --------------------------------- */

  async function renderLesson(id) {
    activeNav('modules');
    UI.renderState(screen(), 'loading');
    try {
      const d = await API.get(`/lessons/${encodeURIComponent(id)}?locale=${getLocale()}`);
      const l = d.lesson;
      screen().innerHTML = `
        <button class="btn secondary" onclick="location.hash='#/module/${l.module_id}'">← ${UI.esc(t('common.back'))}</button>
        <div class="card">
          <h2>${UI.esc(l.title)}</h2>
          ${l.sections.map((s) => `<h3>${UI.esc(s.heading)}</h3><p>${UI.esc(s.body)}</p>`).join('')}
          <span class="xp-chip">+${l.xp} XP</span>
          ${l.status === 'completed' ? `<div class="muted" style="margin-top:8px">✅ ${UI.esc(t('lesson.completed'))}</div>` : ''}
          <button class="btn" id="start-quiz">${UI.esc(t('lesson.takeQuiz'))}</button>
        </div>`;
      screen().querySelector('#start-quiz').onclick = () => {
        TG.haptic('light');
        location.hash = `#/lesson/${id}/quiz`;
      };
    } catch (err) {
      UI.renderState(screen(), 'error', UI.friendlyError(err), () => renderLesson(id));
    }
  }

  async function renderQuiz(id) {
    activeNav('modules');
    UI.renderState(screen(), 'loading');
    try {
      const d = await API.get(`/lessons/${encodeURIComponent(id)}?locale=${getLocale()}`);
      const l = d.lesson;
      const answers = new Array(l.quiz.length).fill(null);
      screen().innerHTML = `
        <button class="btn secondary" onclick="location.hash='#/lesson/${id}'">← ${UI.esc(t('common.back'))}</button>
        <div class="card">
          <h2>${UI.esc(l.title)} — ${UI.esc(t('lesson.takeQuiz'))}</h2>
          ${l.quiz.map((q, qi) => `
            <h3>${UI.esc(t('quiz.question', { n: qi + 1, total: l.quiz.length }))}</h3>
            <p>${UI.esc(q.question)}</p>
            ${q.options.map((o, oi) => `
              <label class="quiz-option" data-q="${qi}" data-o="${oi}">${UI.esc(o)}</label>`).join('')}
          `).join('')}
          <button class="btn" id="submit-quiz">${UI.esc(t('quiz.submit'))}</button>
        </div>`;
      screen().querySelectorAll('.quiz-option').forEach((el) => {
        el.onclick = () => {
          const qi = Number(el.getAttribute('data-q'));
          const oi = Number(el.getAttribute('data-o'));
          answers[qi] = oi;
          screen().querySelectorAll(`.quiz-option[data-q="${qi}"]`).forEach((o) => o.classList.remove('selected'));
          el.classList.add('selected');
          TG.haptic('light');
        };
      });
      screen().querySelector('#submit-quiz').onclick = async () => {
        if (answers.some((a) => a === null)) { UI.toast(t('quiz.needAnswers'), 'error'); return; }
        const btn = screen().querySelector('#submit-quiz');
        btn.disabled = true;
        btn.textContent = t('common.loading');
        try {
          const r = await API.post(`/lessons/${id}/complete`, { answers });
          renderQuizResult(l, r);
          await refreshProfile(); setHeader();
          TG.haptic(r.passed ? 'success' : 'error');
        } catch (err) {
          btn.disabled = false;
          btn.textContent = t('quiz.submit');
          UI.toast(UI.friendlyError(err), 'error');
        }
      };
    } catch (err) {
      UI.renderState(screen(), 'error', UI.friendlyError(err), () => renderQuiz(id));
    }
  }

  function renderQuizResult(lesson, r) {
    const lines = [
      `<div class="state ${r.passed ? 'success' : 'error'}"><div class="big">${r.passed ? '🏆' : '🔁'}</div>
        <div>${UI.esc(t(r.passed ? 'quiz.passed' : 'quiz.failed'))}</div>
        <div><strong>${UI.esc(t('quiz.score', { correct: r.correct, total: r.total }))}</strong></div></div>`,
    ];
    if (r.passed) {
      lines.push(`<div class="card">
        <h3>${UI.esc(t('quiz.xpEarned', { xp: r.xp_awarded }))}</h3>
        ${r.streak ? `<p>🔥 ${UI.esc(t('quiz.streak', { n: r.streak }))}</p>` : ''}
        ${r.leveled_up ? `<p>⭐ ${UI.esc(t('quiz.levelUp', { n: r.level }))}</p>` : ''}
        ${(r.new_badges || []).map((b) => `<p>🏅 ${UI.esc(t('quiz.badgeEarned', { name: b.title[getLocale()] || b.title.en }))}</p>`).join('')}
        <button class="btn" onclick="location.hash='#/modules'">${UI.esc(t('common.continue'))}</button>
        <button class="btn secondary" onclick="location.hash='#/lesson/${lesson.id}/quiz'">${UI.esc(t('quiz.retry'))}</button>
      </div>`);
    } else {
      lines.push(`<div class="card">
        <button class="btn" onclick="location.hash='#/lesson/${lesson.id}/quiz'">${UI.esc(t('quiz.retry'))}</button>
        <button class="btn secondary" onclick="location.hash='#/lesson/${lesson.id}'">← ${UI.esc(t('common.back'))}</button>
      </div>`);
    }
    screen().innerHTML = lines.join('');
  }

  /* --------------------------- money / first decision ------------------------- */

  function renderMoney() {
    activeNav('money');
    screen().innerHTML = `
      <div class="card">
        <h2>${UI.esc(t('money.title'))}</h2>
        <p class="muted">${UI.esc(t('money.subtitle'))}</p>
        <label class="field"><span class="lbl">${UI.esc(t('money.income'))}</span>
          <input type="number" id="m-income" min="0" placeholder="5000000"></label>
        <label class="field"><span class="lbl">${UI.esc(t('money.expense'))}</span>
          <input type="number" id="m-expense" min="0" placeholder="4000000"></label>
        <label class="field"><span class="lbl">${UI.esc(t('money.percent'))}</span>
          <input type="number" id="m-percent" min="1" max="90" value="20"></label>
        <button class="btn" id="m-calc">${UI.esc(t('money.calculate'))}</button>
        <div id="m-result"></div>
      </div>
      <div class="card">
        <h3>${UI.esc(t('money.depositTitle'))}</h3>
        <p class="muted">${UI.esc(t('money.depositHint'))}</p>
        <label class="field"><span class="lbl">${UI.esc(t('money.amount'))}</span>
          <input type="number" id="m-deposit" min="1000" value="10000"></label>
        <button class="btn" id="m-pay">${UI.esc(t('money.pay'))}</button>
        <div id="m-pay-result"></div>
      </div>`;

    screen().querySelector('#m-calc').onclick = () => {
      const income = Number(document.getElementById('m-income').value) || 0;
      const expense = Number(document.getElementById('m-expense').value) || 0;
      const percent = Math.min(90, Math.max(1, Number(document.getElementById('m-percent').value) || 20));
      const save = Math.floor((income * percent) / 100);
      const spend = Math.max(0, income - expense - save);
      document.getElementById('m-result').innerHTML = `
        <div class="card" style="margin-top:12px">
          <h3>${UI.esc(t('money.resultTitle'))}</h3>
          <p>💚 ${UI.esc(t('money.save', { amount: fmt(save) }))}</p>
          <p>💳 ${UI.esc(t('money.spend', { amount: fmt(spend) }))}</p>
          <p class="mentor-note">${UI.esc(t('money.advice'))}</p>
          <button class="btn secondary" id="m-ask-mentor">${UI.esc(t('money.askMentor'))}</button>
        </div>`;
      document.getElementById('m-ask-mentor').onclick = () => {
        localStorage.setItem('althera.mentorDraft',
          `Daromadim ${fmt(income)} so‘m, xarajotim ${fmt(expense)} so‘m. Tejamkorka uchun birinchi qadamni taklif qiling. / My income is ${fmt(income)} UZS, spending ${fmt(expense)} UZS. Suggest my first step.`);
        location.hash = '#/mentor';
        route();
      };
      TG.haptic('success');
    };

    screen().querySelector('#m-pay').onclick = async () => {
      const btn = screen().querySelector('#m-pay');
      const amount = Number(document.getElementById('m-deposit').value) || 0;
      const out = document.getElementById('m-pay-result');
      if (!API.token()) { UI.toast(t('error.unauthorized'), 'error'); return; }
      btn.disabled = true; btn.textContent = t('common.loading');
      try {
        const d = await API.post('/payments/click/initiate', { amount });
        out.innerHTML = `<div class="muted" style="margin-top:10px">✅ ${UI.esc(t('money.paymentCreated'))}</div>`;
        TG.openLink(d.pay_url);
        TG.haptic('success');
      } catch (err) {
        out.innerHTML = `<div class="state error"><div class="big">⚠️</div><div>${UI.esc((err && err.message) || UI.friendlyError(err))}</div></div>`;
        if (err && err.details && err.details.setup) {
          out.innerHTML += `<div class="muted" style="margin-top:8px">${UI.esc(err.details.setup.join(' '))}</div>`;
        }
        TG.haptic('error');
      } finally {
        btn.disabled = false; btn.textContent = t('money.pay');
      }
    };
  }

  /* --------------------------------- mentor ---------------------------------- */

  async function renderMentor() {
    activeNav('mentor');
    UI.renderState(screen(), 'loading');
    let history = [];
    try {
      const d = await API.get('/mentor/history');
      history = d.messages || [];
    } catch (err) {
      if (err && err.status !== 401) {
        UI.renderState(screen(), 'error', UI.friendlyError(err), () => renderMentor());
        return;
      }
    }
    const draft = localStorage.getItem('althera.mentorDraft') || '';
    localStorage.removeItem('althera.mentorDraft');
    screen().innerHTML = `
      <div class="card">
        <h2>🤖 ${UI.esc(t('mentor.title'))}</h2>
        <div class="chat" id="chat">
          ${history.length ? history.map((m) => `
            <div class="msg ${m.role}">${UI.esc(m.content)}<span class="msg-time">${UI.esc(m.created_at)}</span></div>`).join('')
            : `<div class="state empty"><div class="big">💬</div><div>${UI.esc(t('mentor.historyEmpty'))}</div></div>`}
        </div>
        <div class="chat-input">
          <textarea id="mentor-input" rows="2" placeholder="${UI.esc(t('mentor.placeholder'))}">${UI.esc(draft)}</textarea>
          <button class="btn" id="mentor-send" style="width:auto;margin:0">${UI.esc(t('mentor.send'))}</button>
        </div>
        <p class="mentor-note">${UI.esc(t('mentor.disclaimer'))}</p>
      </div>`;
    const chat = () => document.getElementById('chat');
    const append = (role, content) => {
      const el = document.createElement('div');
      el.className = `msg ${role}`;
      el.textContent = content;
      chat().appendChild(el);
      chat().scrollIntoView({ block: 'end' });
    };
    document.getElementById('mentor-send').onclick = async () => {
      const input = document.getElementById('mentor-input');
      const message = input.value.trim();
      if (!message) return;
      const btn = document.getElementById('mentor-send');
      btn.disabled = true;
      append('user', message);
      input.value = '';
      const thinking = document.createElement('div');
      thinking.className = 'msg assistant muted';
      thinking.textContent = t('mentor.thinking');
      chat().appendChild(thinking);
      try {
        const d = await API.post('/mentor/chat', { message }, { timeout: 90000 });
        thinking.remove();
        append('assistant', d.reply);
        TG.haptic('light');
      } catch (err) {
        thinking.remove();
        if (err && err.code === 'mentor_not_configured') {
          append('assistant', `${t('mentor.notConfigured')} ${t('mentor.setupHint')}`);
        } else {
          append('assistant', UI.friendlyError(err));
          UI.toast(UI.friendlyError(err), 'error');
        }
      } finally {
        btn.disabled = false;
      }
    };
  }

  /* --------------------------------- profile --------------------------------- */

  async function renderProfile() {
    activeNav('profile');
    UI.renderState(screen(), 'loading');
    let progress, payments, transactions;
    try {
      [progress, payments, transactions] = await Promise.all([
        API.get('/progress'), API.get('/payments'), API.get('/transactions'),
      ]);
    } catch (err) {
      UI.renderState(screen(), 'error', UI.friendlyError(err), () => renderProfile());
      return;
    }
    const p = state.profile || {};
    const levelPct = progress.xp_total
      ? Math.min(100, Math.round(100 * (progress.xp - progress.current_level_xp) / Math.max(1, progress.next_level_xp - progress.current_level_xp)))
      : 0;
    screen().innerHTML = `
      <div class="card">
        <h2>${UI.esc(state.user ? state.user.display_name : t('profile.title'))}</h2>
        <p><strong>${UI.esc(t('profile.level', { n: progress.level }))}</strong> · ${UI.esc(t('profile.xp', { xp: progress.xp }))}</p>
        <div class="progress-track"><div class="progress-fill" style="width:${levelPct}%"></div></div>
        <p class="muted">${UI.esc(t('profile.xpToNext', { xp: Math.max(0, progress.next_level_xp - progress.xp) }))}</p>
        <p>🔥 ${UI.esc(t('profile.streak', { n: progress.streak_current }))} · ${UI.esc(t('profile.bestStreak', { n: progress.streak_best }))}</p>
        <p>📚 ${UI.esc(t('profile.lessons', { done: progress.lessons_completed, total: progress.lessons_total }))}</p>
        ${state.user && state.user.auth_provider === 'guest' ? `<p class="muted">${UI.esc(t('profile.guestNotice'))}</p>` : ''}
      </div>
      <div class="card">
        <h3>🏅 ${UI.esc(t('profile.badges'))}</h3>
        ${p.badges && p.badges.length ? `<div class="badge-grid">${p.badges.map((b) => `
          <div class="badge-item"><div style="font-size:1.6rem">🏅</div>
            <strong>${UI.esc(b.title[getLocale()] || b.title.en)}</strong>
            <div class="muted" style="font-size:0.75rem">${UI.esc(b.description[getLocale()] || b.description.en)}</div>
          </div>`).join('')}</div>`
          : `<div class="state empty"><div class="big">🏅</div><div>${UI.esc(t('profile.badgesEmpty'))}</div></div>`}
      </div>
      <div class="card">
        <h3>💳 ${UI.esc(t('profile.payments'))}</h3>
        ${payments.payments.length ? payments.payments.map((pm) => `
          <div class="tx-row"><span>${fmt(pm.amount)} so‘m</span>
            <span class="status-chip ${pm.status === 'confirmed' ? 'done' : 'new'}">${UI.esc(t(`payment.status.${pm.status}`))}</span></div>`).join('')
          : `<p class="muted">${UI.esc(t('profile.paymentsEmpty'))}</p>`}
      </div>
      <div class="card">
        <h3>🧾 ${UI.esc(t('profile.transactions'))}</h3>
        ${transactions.transactions.length ? transactions.transactions.map((tx) => `
          <div class="tx-row"><span>${UI.esc(tx.description)}</span>
            <span class="muted">${tx.direction === 'credit' ? '+' : ''}${tx.amount} ${tx.currency}</span></div>`).join('')
          : `<p class="muted">${UI.esc(t('profile.transactionsEmpty'))}</p>`}
      </div>
      <div class="card">
        <h3>⚙️ ${UI.esc(t('profile.language'))}</h3>
        <div class="lang-chips" id="p-lang">
          <button data-lang="uz">O‘zbekcha</button><button data-lang="en">English</button><button data-lang="ru">Русский</button>
        </div>
        <button class="btn danger" id="p-logout">${UI.esc(t('profile.logout'))}</button>
      </div>`;
    const paint = () => screen().querySelectorAll('#p-lang button').forEach((b) =>
      b.classList.toggle('selected', b.getAttribute('data-lang') === getLocale()));
    paint();
    screen().querySelector('#p-lang').addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      setLocale(b.getAttribute('data-lang'));
      paint();
      try { await API.patch('/users/me', { locale: getLocale() }); UI.toast(t('toast.saved'), 'success'); } catch { /* offline: locale still applied locally */ }
      renderProfile();
    });
    screen().querySelector('#p-logout').onclick = () => {
      clearSession();
      location.hash = '#/onboarding';
      route();
    };
  }

  /* ---------------------------------- router --------------------------------- */

  function route() {
    applyStaticTranslations();
    setHeader();
    const hash = location.hash || '#/modules';
    const parts = hash.replace(/^#\//, '').split('/').filter(Boolean);
    if (!API.token()) { renderOnboarding(); return; }
    showNav(true);
    if (parts[0] === 'module' && parts[1]) return renderModuleList(decodeURIComponent(parts[1]));
    if (parts[0] === 'lesson' && parts[1] && parts[2] === 'quiz') return renderQuiz(parts[1]);
    if (parts[0] === 'lesson' && parts[1]) return renderLesson(parts[1]);
    if (parts[0] === 'money') return renderMoney();
    if (parts[0] === 'mentor') return renderMentor();
    if (parts[0] === 'profile') return renderProfile();
    return renderModules();
  }

  window.addEventListener('hashchange', route);

  /* ------------------------------ offline banner ------------------------------ */

  function bindOffline() {
    const banner = document.getElementById('offline-banner');
    const paint = () => banner.classList.toggle('hidden', navigator.onLine);
    window.addEventListener('althera:offline', () => { paint(); UI.toast(t('toast.offlineNow'), 'error'); });
    window.addEventListener('althera:online', () => { paint(); UI.toast(t('toast.onlineNow'), 'success'); route(); });
    paint();
  }

  /* ---------------------------------- boot ----------------------------------- */

  async function boot() {
    TG.init();
    TG.bindViewport();
    applyStaticTranslations();
    bindOffline();
    if ('serviceWorker' in navigator && !TG.isTelegram) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
    if (!API.token() && TG.isTelegram) {
      const ok = await tryTelegramLogin();
      if (ok) await API.patch('/users/me', { tz_offset_min: tzOffset() }).catch(() => {});
    }
    if (API.token()) await refreshProfile();
    setHeader();
    route();
  }

  boot();
})();
