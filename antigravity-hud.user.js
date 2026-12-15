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
      color: 'hsl(145, 78%, 74%)',
      border: '1px solid hsla(145, 78%, 65%, 0.22)',
      borderTop: 'none',
      [side === 'left' ? 'borderLeft' : 'borderRight']: 'none',
      backdropFilter: 'blur(6px)',
      pointerEvents: 'none',
      transition: 'color 0.4s ease, border-color 0.4s ease',
    });
    document.body.appendChild(el);
    return el;
  }

  const leftTab = makeCornerTab('left');
  const rightTab = makeCornerTab('right');
  leftTab.textContent = 'agy...';
  rightTab.textContent = '--/--';

  // Smoothly maps stress ratio t in [0, 1] -> Hue 145 (green) -> 45 (yellow) -> 0 (red)
  function applyContinuousColor(el, t) {
    const clamped = Math.max(0, Math.min(1, t));
    const hue = Math.round(145 * Math.pow(1 - clamped, 1.15));
    el.style.color = `hsl(${hue}, 85%, 74%)`;
    el.style.borderColor = `hsla(${hue}, 85%, 62%, ${0.18 + clamped * 0.35})`;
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

        // Top-left: smooth gradient from 20% (full green) to 85% (full red)
        leftTab.textContent = `${fmtTokens(tokens)} (${fillPct}%)${compactTag}`;
        applyContinuousColor(leftTab, (fillPct - 20) / 65);

        // Top-right: smooth gradient driven by max of burn pace (-5%..+18%) or total weekly usage (50%..95%)
        rightTab.textContent = `${weeklyPct}%/${elapsedWeekPct}%`;
        const paceStress = (burnDelta + 5) / 23;
        const capStress = (weeklyPct - 50) / 45;
        applyContinuousColor(rightTab, Math.max(paceStress, capStress));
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

