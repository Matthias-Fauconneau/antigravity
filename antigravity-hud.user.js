// ==UserScript==
// @name         Antigravity Web Telemetry HUD
// @match        https://antigravity.google.com/*
// @grant        GM_xmlhttpRequest
// @connect      localhost
// ==/UserScript==

(function () {
  'use strict';

  const ENDPOINT = 'http://localhost:8787/stats';

  const badge = document.createElement('div');
  Object.assign(badge.style, {
    position: 'fixed',
    top: '0',
    left: '50%',
    transform: 'translateX(-50%)',
    zIndex: '99999',
    padding: '3px 14px 4px',
    borderRadius: '0 0 12px 12px',
    fontFamily: 'ui-monospace, SFMono-Regular, monospace',
    fontSize: '11px',
    fontWeight: '600',
    background: 'rgba(18, 20, 24, 0.92)',
    color: '#a7f3d0',
    border: '1px solid rgba(255,255,255,0.14)',
    borderTop: 'none',
    backdropFilter: 'blur(6px)',
    pointerEvents: 'none',
    transition: 'color 0.2s, border-color 0.2s',
  });
  badge.textContent = 'agy: connecting...';
  document.body.appendChild(badge);

  function fmtTokens(n) {
    if (n >= 1_000_000) return (n / 1_000_000).toFixed(2) + 'M';
    if (n >= 1_000) return Math.round(n / 1_000) + 'k';
    return String(n);
  }

  function poll() {
    GM_xmlhttpRequest({
      method: 'GET',
      url: ENDPOINT,
      onload(res) {
        if (res.status !== 200) return;
        const { tokens, maxTokens, weeklyPct, weekRemPct } = JSON.parse(res.responseText);
        const fillPct = Math.min(100, Math.round((tokens / maxTokens) * 100));

        // Expected weekly usage based on elapsed time in the 7-day window
        const elapsedWeekPct = 100 - weekRemPct;
        const burnDelta = weeklyPct - elapsedWeekPct; // > 0 means burning faster than time passes

        badge.textContent = `${fmtTokens(tokens)} (${fillPct}%) · ${weeklyPct}%/${weekRemPct}%`;

        // Color driven by whichever pressure is higher: context fill or weekly burn pace
        if (fillPct >= 75 || weeklyPct >= 90 || burnDelta >= 15) {
          badge.style.color = '#fca5a5';
          badge.style.borderColor = 'rgba(248, 113, 113, 0.5)';
        } else if (fillPct >= 50 || weeklyPct >= 75 || burnDelta >= 5) {
          badge.style.color = '#fde047';
          badge.style.borderColor = 'rgba(250, 204, 21, 0.4)';
        } else {
          badge.style.color = '#a7f3d0';
          badge.style.borderColor = 'rgba(255, 255, 255, 0.14)';
        }
      },
      onerror() {
        badge.textContent = 'agy: offline';
      },
    });
  }

  setInterval(poll, 3000);
  poll();
})();