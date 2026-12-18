// ==UserScript==
// @name         Antigravity Web Telemetry HUD
// @match        https://antigravity.google.com/*
// @grant        GM_xmlhttpRequest
// @connect      localhost
// ==/UserScript==

(function () {
  'use strict';

  const ENDPOINT = 'http://localhost:8787/stats';
  const lightSchemeQuery = window.matchMedia('(prefers-color-scheme: light)');

  function isLightTheme() {
    return lightSchemeQuery.matches;
  }

  function makeCornerTab(side) {
    const el = document.createElement('div');
    const light = isLightTheme();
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
      background: light ? 'rgba(255, 255, 255, 0.92)' : 'rgba(18, 20, 24, 0.92)',
      color: light ? 'hsl(145, 75%, 30%)' : 'hsl(145, 78%, 74%)',
      border: light
        ? '1px solid hsla(145, 75%, 35%, 0.25)'
        : '1px solid hsla(145, 78%, 65%, 0.22)',
      borderTop: 'none',
      [side === 'left' ? 'borderLeft' : 'borderRight']: 'none',
      backdropFilter: 'blur(6px)',
      boxShadow: light ? '0 1px 4px rgba(0, 0, 0, 0.06)' : 'none',
      pointerEvents: 'none',
      transition: 'color 0.4s ease, border-color 0.4s ease, background 0.3s ease',
    });
    document.body.appendChild(el);
    return el;
  }

  const leftTab = makeCornerTab('left');
  const rightTab = makeCornerTab('right');
  leftTab.textContent = 'agy...';
  rightTab.textContent = '--/--';

  // Store last stress values so theme changes update colors immediately
  let leftStress = 0;
  let rightStress = 0;

  // Smoothly maps stress ratio t in [0, 1] -> Hue 145 (green) -> 45 (yellow) -> 0 (red)
  function applyContinuousColor(el, t) {
    const clamped = Math.max(0, Math.min(1, t));
    const hue = Math.round(145 * Math.pow(1 - clamped, 1.15));
    const light = isLightTheme();

    if (light) {
      // Darker lightness (28%–36%) for crisp legibility on light backgrounds
      el.style.color = `hsl(${hue}, 82%, 32%)`;
      el.style.borderColor = `hsla(${hue}, 78%, 38%, ${0.22 + clamped * 0.35})`;
    } else {
      el.style.color = `hsl(${hue}, 85%, 74%)`;
      el.style.borderColor = `hsla(${hue}, 85%, 62%, ${0.18 + clamped * 0.35})`;
    }
  }

  function applyTheme() {
    const light = isLightTheme();
    const bg = light ? 'rgba(255, 255, 255, 0.92)' : 'rgba(18, 20, 24, 0.92)';
    const shadow = light ? '0 1px 4px rgba(0, 0, 0, 0.06)' : 'none';

    [leftTab, rightTab].forEach((tab) => {
      tab.style.background = bg;
      tab.style.boxShadow = shadow;
    });

    applyContinuousColor(leftTab, leftStress);
    applyContinuousColor(rightTab, rightStress);
  }

  // React immediately when the OS switches between light and dark mode
  lightSchemeQuery.addEventListener('change', applyTheme);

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
        leftStress = (fillPct - 20) / 65;
        applyContinuousColor(leftTab, leftStress);

        // Top-right: smooth gradient driven by max of burn pace (-5%..+18%) or total weekly usage (50%..95%)
        rightTab.textContent = `${weeklyPct}%/${elapsedWeekPct}%`;
        const paceStress = (burnDelta + 5) / 23;
        const capStress = (weeklyPct - 50) / 45;
        rightStress = Math.max(paceStress, capStress);
        applyContinuousColor(rightTab, rightStress);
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

