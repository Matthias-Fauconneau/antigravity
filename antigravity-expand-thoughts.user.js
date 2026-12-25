// ==UserScript==
// @name         Antigravity Web — Keep Thoughts & Images Expanded
// @namespace    https://github.com
// @version      2.7
// @description  Automatically expands thought/work/tool blocks, displays images inline, and autoscrolls cleanly past overlaid prompt boxes.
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
  let programmaticScrollUntil = 0;

  const SCROLL_THRESHOLD = 160; // px from bottom (accounts for overlaid composer)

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

  function isScrollableY(el) {
    if (!el || el === document.documentElement) return false;
    const cs = getComputedStyle(el);
    const overflowY = cs.overflowY;
    const canScroll = overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay";
    return canScroll && el.scrollHeight - el.clientHeight > 40;
  }

  function findScrollContainer() {
    if (scrollContainer && scrollContainer.isConnected && isScrollableY(scrollContainer)) {
      return scrollContainer;
    }

    const candidates = new Set();

    const anchors = [
      ...document.querySelectorAll('[data-step-index]'),
      ...document.querySelectorAll('[data-testid="worked-for-collapsible"]'),
      ...document.querySelectorAll("main, [role='main'], article")
    ];

    for (const anchor of anchors) {
      let el = anchor;
      let depth = 0;
      while (el && el !== document.documentElement && depth < 12) {
        if (isScrollableY(el)) {
          candidates.add(el);
        }
        el = el.parentElement;
        depth++;
      }
    }

    // Also scan top-level containers in case the chat list is a sibling of the composer
    for (const el of document.querySelectorAll("div, section, main")) {
      if (el.clientHeight > window.innerHeight * 0.35 && isScrollableY(el)) {
        candidates.add(el);
      }
    }

    let best = null;
    let bestScore = -1;
    for (const el of candidates) {
      const scrollable = el.scrollHeight - el.clientHeight;
      const rect = el.getBoundingClientRect();
      const widthScore = Math.min(rect.width, window.innerWidth);
      const score = scrollable + widthScore * 0.25;
      if (score > bestScore) {
        bestScore = score;
        best = el;
      }
    }

    return best || document.scrollingElement || document.documentElement;
  }

  function getComposerOverlapPx() {
    const containerRect =
      scrollContainer && scrollContainer !== document.scrollingElement
        ? scrollContainer.getBoundingClientRect()
        : { bottom: window.innerHeight };

    const boxes = document.querySelectorAll(
      'textarea, [contenteditable="true"], form, [data-testid*="composer"], [data-testid*="prompt"]'
    );

    let overlap = 0;
    for (const node of boxes) {
      const box = node.closest("form, [data-testid*='composer'], [data-testid*='prompt']") || node;
      const r = box.getBoundingClientRect();
      if (r.height < 36 || r.width < 200) continue;
      const cs = getComputedStyle(box);
      const isFloating = cs.position === "fixed" || cs.position === "sticky";
      if (isFloating && r.bottom >= window.innerHeight - 24 && r.top < containerRect.bottom) {
        overlap = Math.max(overlap, Math.min(r.height + 16, containerRect.bottom - r.top + 16));
      }
    }
    return overlap;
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
    if (performance.now() < programmaticScrollUntil) return;
    if (!scrollContainer) return;
    const distanceFromBottom =
      scrollContainer.scrollHeight - scrollContainer.scrollTop - scrollContainer.clientHeight;
    isPinnedToBottom = distanceFromBottom <= SCROLL_THRESHOLD + getComposerOverlapPx();
  }

  function scrollToBottom(force = false) {
    if (!force && !isPinnedToBottom) return;
    updateScrollContainerListener();
    if (!scrollContainer) return;

    programmaticScrollUntil = performance.now() + 250;

    requestAnimationFrame(() => {
      if (!scrollContainer) return;
      const pad = getComposerOverlapPx();
      const targetTop = Math.max(0, scrollContainer.scrollHeight - scrollContainer.clientHeight);

      if (scrollContainer === document.scrollingElement || scrollContainer === document.documentElement) {
        window.scrollTo({ top: targetTop, behavior: "auto" });
      } else {
        scrollContainer.scrollTop = targetTop;
      }

      // Fallback if a sticky/fixed prompt box covers the last line
      if (pad > 0) {
        const steps = document.querySelectorAll('[data-step-index]');
        const lastStep = steps[steps.length - 1];
        if (lastStep && typeof lastStep.scrollIntoView === "function") {
          lastStep.scrollIntoView({ block: "nearest", behavior: "auto" });
        }
      }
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

    document.querySelectorAll(COLLAPSIBLE_SELECTORS).forEach((btn) => {
      if (btn.dataset.agyManualClose === "true" || btn.dataset.agyAutoExpanded === "true") return;
      btn.dataset.agyAutoExpanded = "true";
      triggerClick(btn);
      expandedSomething = true;
    });

    document.querySelectorAll("details:not([open])").forEach((details) => {
      if (details.dataset.agyManualClose === "true" || details.dataset.agyAutoExpanded === "true") return;
      details.dataset.agyAutoExpanded = "true";
      const summary = details.querySelector("summary");
      if (summary) triggerClick(summary);
      else details.open = true;
      expandedSomething = true;
    });

    document.querySelectorAll("img").forEach((img) => {
      if (img.dataset.agyStyled === "true") return;

      if (img.complete && img.naturalWidth > 0 && img.naturalWidth < 48 && img.naturalHeight < 48) {
        return;
      }

      img.dataset.agyStyled = "true";
      if (!img.complete) {
        img.addEventListener("load", () => scrollToBottom(false), { once: true });
      }
    });

    scrollToBottom(false);
    if (expandedSomething) {
      setTimeout(() => scrollToBottom(false), 140);
      setTimeout(() => scrollToBottom(false), 400);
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

  // Explicit user scroll gestures (wheel/touch) should unpin if they scroll up
  window.addEventListener("wheel", () => {
    programmaticScrollUntil = 0;
  }, { passive: true });
  window.addEventListener("touchmove", () => {
    programmaticScrollUntil = 0;
  }, { passive: true });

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
