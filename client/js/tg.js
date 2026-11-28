'use strict';

/* Telegram WebApp SDK integration with a graceful browser fallback. */
const TG = (() => {
  const webApp = (window.Telegram && window.Telegram.WebApp) || null;
  const isTelegram = Boolean(webApp && webApp.initData !== undefined && webApp.platform && webApp.platform !== 'unknown');

  function init() {
    if (!webApp) return;
    try {
      webApp.ready();
      webApp.expand();
      if (webApp.setHeaderColor) webApp.setHeaderColor('#0b1220');
      if (webApp.setBackgroundColor) webApp.setBackgroundColor('#0b1220');
      // Map Telegram theme params onto CSS custom properties (high contrast defaults kept).
      const p = webApp.themeParams || {};
      const map = {
        '--bg': p.bg_color, '--bg-elev': p.secondary_bg_color, '--text': p.text_color,
        '--text-dim': p.hint_color, '--accent': p.link_color, '--border': p.secondary_bg_color,
      };
      for (const [k, v] of Object.entries(map)) {
        if (v) document.documentElement.style.setProperty(k, v);
      }
    } catch (e) { /* SDK not ready — ignore, PWA mode continues */ }
  }

  function getInitData() {
    return webApp && typeof webApp.initData === 'string' && webApp.initData.length > 20 ? webApp.initData : null;
  }

  function haptic(type = 'light') {
    try {
      if (!webApp || !webApp.HapticFeedback) return;
      if (type === 'success' || type === 'error' || type === 'warning') {
        webApp.HapticFeedback.notificationOccurred(type);
      } else {
        webApp.HapticFeedback.impactOccurred(type);
      }
    } catch (e) { /* haptics unavailable in browser */ }
  }

  function openLink(url) {
    try {
      if (webApp && webApp.openLink) { webApp.openLink(url); return; }
    } catch (e) { /* fall through */ }
    window.open(url, '_blank', 'noopener');
  }

  // Keep viewport height correct inside Telegram's resizable viewport.
  function bindViewport() {
    try {
      if (webApp && webApp.viewportStableHeight !== undefined) {
        const set = () => document.documentElement.style.setProperty('--tg-viewport-height', `${webApp.viewportStableHeight}px`);
        webApp.onEvent('viewportChanged', set);
        set();
      }
    } catch (e) { /* ignore */ }
  }

  return { init, isTelegram, getInitData, haptic, openLink, bindViewport, webApp };
})();

window.TG = TG;
