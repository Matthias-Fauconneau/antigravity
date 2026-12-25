// ==UserScript==
// @name         Antigravity Web — Keep Thoughts & Images Expanded
// @namespace    https://github.com
// @version      2.6
// @description  Automatically expands thought/work/tool blocks, displays images inline, and autoscrolls cleanly when pinned to the bottom.
// @match        https://antigravity.google.com/*
// @match        *://*.usercontent.goog/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  "use strict";

  let timer = null;
  let scrollContainer = null;
  let isPinnedToBottom = true;
  const SCROLL_THRESHOLD = 120; // px from bottom to consider "pinned"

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

  function findScrollContainer() {
    if (scrollContainer && scrollContainer.isConnected && scrollContainer.scrollHeight > scrollContainer.clientHeight) {
      return scrollContainer;
    }

    // Walk up from a known chat element to find the nearest scrollable ancestor
    const anchor =
      document.querySelector('[data-step-index]') ||
      document.querySelector('[data-testid="worked-for-collapsible"]') ||
      document.querySelector("main");

    let el = anchor;
    while (el && el !== document.documentElement) {
      const style = getComputedStyle(el);
      if (
        (style.overflowY === "auto" || style.overflowY === "scroll") &&
        el.scrollHeight > el.clientHeight
      ) {
        return el;
      }
      el = el.parentElement;
    }

    return document.scrollingElement || document.documentElement;
  }

  function updateScrollContainerListener() {
    const candidate = findScrollContainer();
    if (candidate === scrollContainer) return;

    if (scrollContainer) {
      scrollContainer.removeEventListener("scroll", onUserScroll);
    }
    scrollContainer = candidate;
    scrollContainer.addEventListener("scroll", onUserScroll, { passive: true });
    onUserScroll();
  }

  function onUserScroll() {
    if (!scrollContainer) return;
    const distanceFromBottom =
      scrollContainer.scrollHeight - scrollContainer.scrollTop - scrollContainer.clientHeight;
    isPinnedToBottom = distanceFromBottom <= SCROLL_THRESHOLD;
  }

  function scrollToBottom() {
    if (!isPinnedToBottom || !scrollContainer) return;
    requestAnimationFrame(() => {
      if (!scrollContainer) return;
      scrollContainer.scrollTop = scrollContainer.scrollHeight;
    });
  }

  function triggerClick(el) {
    if (el && el.isConnected) {
      el.click();
    }
  }

  function expandThoughtsAndMedia() {
    updateScrollContainerListener();

    let expandedSomething = false;

    // 1. Expand all collapsed work summaries, thoughts, and tool groups
    document.querySelectorAll(COLLAPSIBLE_SELECTORS).forEach((btn) => {
      if (btn.dataset.agyManualClose === "true" || btn.dataset.agyAutoExpanded === "true") return;
      btn.dataset.agyAutoExpanded = "true";
      triggerClick(btn);
      expandedSomething = true;
    });

    // 2. Native <details> blocks fallback
    document.querySelectorAll("details:not([open])").forEach((details) => {
      if (details.dataset.agyManualClose === "true" || details.dataset.agyAutoExpanded === "true") return;
      details.dataset.agyAutoExpanded = "true";
      const summary = details.querySelector("summary");
      if (summary) triggerClick(summary);
      else details.open = true;
      expandedSomething = true;
    });

    // 3. Style chat images without breaking flex/grid scroll container overflow
    document.querySelectorAll("img").forEach((img) => {
      if (img.dataset.agyStyled === "true") return;

      if (img.complete && img.naturalWidth > 0 && img.naturalWidth < 48 && img.naturalHeight < 48) {
        return;
      }

      img.dataset.agyStyled = "true";
      if (!img.complete) {
        img.addEventListener("load", scrollToBottom, { once: true });
      }
    });

    // 4. Keep pinned to bottom as tokens stream or after expanding blocks
    scrollToBottom();
    if (expandedSomething) {
      // Catch delayed height changes from CSS/React transitions after click
      setTimeout(scrollToBottom, 120);
    }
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
