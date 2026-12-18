// ==UserScript==
// @name         Antigravity Web — Keep Thoughts & Images Expanded
// @namespace    https://github.com
// @version      2.5
// @description  Automatically expands thought/work/tool blocks and displays images inline without triggering quote popups or scrollbar flicker.
// @match        https://antigravity.google.com/*
// @match        *://*.usercontent.goog/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  "use strict";

  let timer = null;

  const COLLAPSIBLE_SELECTORS = [
    '[data-testid="worked-for-collapsible"][aria-expanded="false"]',
    '[data-testid="tool-group-collapsible"][aria-expanded="false"]',
    '[data-testid*="thought"][aria-expanded="false"]',
    '[data-testid*="collapsible"][aria-expanded="false"]',
    '[data-step-index] [role="button"][aria-expanded="false"]'
  ].join(", ");

  const style = document.createElement("style");
  style.textContent = `
    img[data-agy-styled="true"] {
      display: block !important;
      max-width: 100% !important;
      max-height: none !important;
      height: auto !important;
      object-fit: contain !important;
      border-radius: 8px !important;
      margin: 8px 0 !important;
    }
  `;
  document.head.appendChild(style);

  function triggerClick(el) {
    if (el && el.isConnected) {
      el.click();
    }
  }

  function expandThoughtsAndMedia() {
    // 1. Expand all collapsed work summaries, thoughts, and tool groups
    document.querySelectorAll(COLLAPSIBLE_SELECTORS).forEach((btn) => {
      if (btn.dataset.agyManualClose === "true" || btn.dataset.agyAutoExpanded === "true") return;
      btn.dataset.agyAutoExpanded = "true";
      triggerClick(btn);
    });

    // 2. Native <details> blocks fallback
    document.querySelectorAll("details:not([open])").forEach((details) => {
      if (details.dataset.agyManualClose === "true" || details.dataset.agyAutoExpanded === "true") return;
      details.dataset.agyAutoExpanded = "true";
      const summary = details.querySelector("summary");
      if (summary) triggerClick(summary);
      else details.open = true;
    });

    // 3. Style chat images without breaking flex/grid scroll container overflow
    document.querySelectorAll("img").forEach((img) => {
      if (img.dataset.agyStyled === "true") return;

      // Avoid getBoundingClientRect() layout thrashing; use natural dimensions when available
      if (img.complete && img.naturalWidth > 0 && img.naturalWidth < 48 && img.naturalHeight < 48) {
        return;
      }

      img.dataset.agyStyled = "true";
    });
  }

  // Respect manual user clicks so you can still manually collapse any block
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!e.isTrusted) return;
      const btn = e.target.closest(
        '[data-testid="worked-for-collapsible"], [data-testid="tool-group-collapsible"], [data-testid*="collapsible"], [data-step-index] [role="button"], summary'
      );
      if (!btn) return;

      const isExpanded =
        btn.tagName === "SUMMARY"
          ? btn.parentElement?.open
          : btn.getAttribute("aria-expanded") === "true";

      if (isExpanded) {
        btn.dataset.agyManualClose = "true";
      } else {
        delete btn.dataset.agyManualClose;
      }
    },
    true
  );

  // Debounced observer prevents firing on every single streamed token/frame
  function schedule() {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      expandThoughtsAndMedia();
    }, 150);
  }

  new MutationObserver(schedule).observe(document.documentElement, {
    childList: true,
    subtree: true
  });

  schedule();
  setTimeout(schedule, 1000);
})();
