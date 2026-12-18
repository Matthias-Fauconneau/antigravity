// ==UserScript==
// @name         Antigravity Web — Keep Thoughts & Images Expanded
// @namespace    https://github.com
// @version      2.0
// @description  Automatically expands thought/work/tool blocks and displays images inline on antigravity.google.com.
// @match        *://antigravity.google.com/*
// @match        *://*.usercontent.goog/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  "use strict";

  let raf = null;

  // Exact data-testids for collapsible thoughts, work summaries, and tool groups
  const COLLAPSIBLE_SELECTORS = [
    '[data-testid="worked-for-collapsible"][aria-expanded="false"]',
    '[data-testid="tool-group-collapsible"][aria-expanded="false"]',
    '[data-testid*="thought"][aria-expanded="false"]',
    '[data-testid*="collapsible"][aria-expanded="false"]'
  ].join(", ");

  function triggerClick(el) {
    // Full pointer + mouse + native click sequence for Base UI / React
    const opts = {
      bubbles: true,
      cancelable: true,
      view: window,
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
      button: 0,
      buttons: 1
    };
    el.dispatchEvent(new PointerEvent("pointerdown", opts));
    el.dispatchEvent(new MouseEvent("mousedown", opts));
    el.dispatchEvent(new PointerEvent("pointerup", opts));
    el.dispatchEvent(new MouseEvent("mouseup", opts));
    el.click();
  }

  function expandThoughtsAndMedia() {
    // 1. Expand all collapsed work summaries, thoughts, and tool groups
    document.querySelectorAll(COLLAPSIBLE_SELECTORS).forEach(btn => {
      if (btn.dataset.agyManualClose === "true") return;

      // Throttle clicks per button to avoid rapid re-toggling while React updates
      const now = Date.now();
      const lastClick = Number(btn.dataset.agyLastClick || 0);
      if (now - lastClick < 600) return;

      btn.dataset.agyLastClick = String(now);
      triggerClick(btn);
    });

    // 2. Native <details> blocks fallback
    document.querySelectorAll("details:not([open])").forEach(details => {
      if (details.dataset.agyManualClose === "true") return;
      const summary = details.querySelector("summary");
      if (summary) triggerClick(summary);
      else details.open = true;
    });

    // 3. Force inline full-width styling on chat images and unclip parent wrappers
    document.querySelectorAll("img").forEach(img => {
      if (img.dataset.agyStyled) return;
      const rect = img.getBoundingClientRect();
      if ((rect.width > 0 && rect.width < 48) || (rect.height > 0 && rect.height < 48)) return;

      img.dataset.agyStyled = "true";
      img.style.setProperty("display", "block", "important");
      img.style.setProperty("max-width", "100%", "important");
      img.style.setProperty("max-height", "none", "important");
      img.style.setProperty("height", "auto", "important");
      img.style.setProperty("object-fit", "contain", "important");
      img.style.setProperty("border-radius", "8px", "important");
      img.style.setProperty("margin", "8px 0", "important");

      let parent = img.parentElement;
      for (let i = 0; i < 3 && parent && parent.tagName === "DIV"; i++) {
        parent.style.setProperty("max-height", "none", "important");
        parent.style.setProperty("overflow", "visible", "important");
        parent = parent.parentElement;
      }
    });
  }

  // Respect manual user clicks so you can still manually collapse any block
  document.addEventListener("pointerdown", (e) => {
    if (!e.isTrusted) return;
    const btn = e.target.closest(
      '[data-testid="worked-for-collapsible"], [data-testid="tool-group-collapsible"], [data-testid*="collapsible"], summary'
    );
    if (!btn) return;

    const isExpanded = btn.tagName === "SUMMARY"
      ? btn.parentElement?.open
      : btn.getAttribute("aria-expanded") === "true";

    if (isExpanded) {
      btn.dataset.agyManualClose = "true";
    } else {
      delete btn.dataset.agyManualClose;
    }
  }, true);

  function schedule() {
    if (!raf) {
      raf = requestAnimationFrame(() => {
        raf = null;
        expandThoughtsAndMedia();
      });
    }
  }

  new MutationObserver(schedule).observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["aria-expanded", "open", "src"]
  });

  schedule();
  setTimeout(schedule, 800);
})();

