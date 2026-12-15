// ==UserScript==
// @name         Antigravity Web Telemetry HUD
// @match        https://antigravity.google.com/*
// @grant        GM_xmlhttpRequest
// @connect      localhost
// ==/UserScript==

(function () {
  'use strict';

  const ENDPOINT = 'http://localhost:8787/stats';

  function makeCornerTab(side) {
    const el = document.createElement('div');
    Object.assign(el.style, {
      position: 'fixed',
      top: '0',
      [side]: '0',
      zIndex: '99999',
      padding: '3px 12px 4px',
      borderRadius: side === 'left' ? '0 0 10px 0' : '0 0 0 10px',
      fontFamily: 'ui-monospace, SFMono-Regular, monospace',
      fontSize: '11px',
      fontWeight: '600',
      background: 'rgba(18, 20, 24, 0.92)',
      color: '#a7f3d0',
      border: '1px solid rgba(255,255,255,0.14)',
      borderTop: 'none',
      [side === 'left' ? 'borderLeft' : 'borderRight']: 'none',
      backdropFilter: 'blur(6px)',
      pointerEvents: 'none',
      transition: 'color 0.2s, border-color 0.2s',
    });
    document.body.appendChild(el);
    return el;
  }

  const leftTab = makeCornerTab('left');
  const rightTab = makeCornerTab('right');
  leftTab.textContent = 'agy...';
  rightTab.textContent = '--/--';

  function setLevel(el, level) {
    if (level === 'red') {
      el.style.color = '#fca5a5';
      el.style.borderColor = 'rgba(248, 113, 113, 0.5)';
    } else if (level === 'yellow') {
      el.style.color = '#fde047';
      el.style.borderColor = 'rgba(250, 204, 21, 0.4)';
    } else {
      el.style.color = '#a7f3d0';
      el.style.borderColor = 'rgba(255, 255, 255, 0.14)';
    }
  }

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
        const { tokens, maxTokens, compacts = 0, weeklyPct, weekRemPct } = JSON.parse(res.responseText);
        const fillPct = Math.min(100, Math.round((tokens / maxTokens) * 100));
        const elapsedWeekPct = 100 - weekRemPct;
        const burnDelta = weeklyPct - elapsedWeekPct;
        const compactTag = compacts > 0 ? ` · c${compacts}` : '';

        // Top-left: current thread context + compactions
        leftTab.textContent = `${fmtTokens(tokens)} (${fillPct}%)${compactTag}`;
        setLevel(leftTab, fillPct >= 75 ? 'red' : fillPct >= 50 ? 'yellow' : 'green');

        // Top-right: weekly quota used% / week elapsed%
        rightTab.textContent = `${weeklyPct}%/${elapsedWeekPct}%`;
        setLevel(rightTab, (weeklyPct >= 90 || burnDelta >= 15) ? 'red' : (weeklyPct >= 75 || burnDelta >= 5) ? 'yellow' : 'green');
      },
      onerror() {
        leftTab.textContent = 'agy: offline';
        rightTab.textContent = '--/--';
      },
    });
  }

  setInterval(poll, 3000);
  poll();
})();

