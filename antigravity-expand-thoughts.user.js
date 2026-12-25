// ==UserScript==
// @name         Antigravity Web — Keep Thoughts & Images Expanded
// @namespace    https://github.com
// @version      3.3
// @description  Automatically expands thought/work/tool blocks, displays images inline, removes bottom fade-out masks/overlays, adds composer clearance, and autoscrolls [data-testid="autoscroll-viewport"].
// @match        https://antigravity.google.com/*
// @match        *://*.usercontent.goog/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  "use strict";

  let timer = null;
  let scrollContainer = null;
  let resizeObserver = null;
  let observedContent = null;
  let isPinnedToBottom = true;
  let programmaticScrollUntil = 0;
  let pinFramesRemaining = 0;
  let pinRafId = null;
  let lastClearance = 0;

  const SCROLL_THRESHOLD = 220;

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

    [data-testid="autoscroll-viewport"],
    [data-testid="autoscroll-viewport"]::before,
    [data-testid="autoscroll-viewport"]::after,
    [data-testid="autoscroll-viewport"] > *,
    [data-testid="autoscroll-viewport"] *::before,
    [data-testid="autoscroll-viewport"] *::after,
    [data-agy-fade-cleared="true"] {
      mask-image: none !important;
      -webkit-mask-image: none !important;
    }

    /* Direct hit for Tailwind bottom gradient fades */
    div.pointer-events-none.bottom-0[class*="gradient"],
    div.pointer-events-none.bottom-0[class*="from-"],
    [data-agy-fade-overlay="true"] {
      display: none !important;
      opacity: 0 !important;
      background: none !important;
      background-image: none !important;
    }
  `;
  (document.head || document.documentElement).appendChild(style);

  function hideOverlayEl(el) {
    el.dataset.agyFadeOverlay = "true";
    el.style.setProperty("display", "none", "important");
    el.style.setProperty("opacity", "0", "important");
    el.style.setProperty("background-image", "none", "important");
  }

  function getComposerOverlayHeight(viewport) {
    const vpRect = viewport.getBoundingClientRect();
    const candidates = document.querySelectorAll(
      'textarea, [contenteditable="true"], form, [data-testid*="composer"], [data-testid*="prompt"]'
    );

    let overlap = 0;
    for (const node of candidates) {
      const box =
        node.closest("form, [data-testid*='composer'], [data-testid*='prompt']") || node;
      const r = box.getBoundingClientRect();
      if (r.height < 32 || r.width < 180) continue;

      const overlapsBottom =
        r.bottom >= vpRect.bottom - 32 &&
        r.top < vpRect.bottom &&
        r.left < vpRect.right &&
        r.right > vpRect.left;

      if (overlapsBottom) {
        overlap = Math.max(overlap, Math.min(360, vpRect.bottom - r.top + 24));
      }
    }
    return Math.round(overlap);
  }

  function applyComposerClearance() {
    const vp = document.querySelector('[data-testid="autoscroll-viewport"]');
    if (!vp) return false;
    const inner = vp.firstElementChild;
    if (!inner) return false;

    const clearance = getComposerOverlayHeight(vp);
    if (Math.abs(clearance - lastClearance) <= 4) return false;
    lastClearance = clearance;
    inner.style.paddingBottom = clearance > 0 ? `${clearance}px` : "";
    return true;
  }

  function clearBottomFadeOverlays() {
    const viewport = document.querySelector('[data-testid="autoscroll-viewport"]');
    if (!viewport) return;

    let root = viewport;
    for (let i = 0; i < 6 && root.parentElement && root.parentElement !== document.body; i++) {
      root = root.parentElement;
    }

    const vRect = viewport.getBoundingClientRect();

    let ancestor = viewport;
    for (let i = 0; i < 7 && ancestor && ancestor !== document.body; i++) {
      const cs = getComputedStyle(ancestor);
      const mask = cs.maskImage || cs.webkitMaskImage;
      if (mask && mask !== "none") {
        ancestor.dataset.agyFadeCleared = "true";
      }
      ancestor = ancestor.parentElement;
    }

    root.querySelectorAll("div, span").forEach((el) => {
      if (el === viewport || el.contains(viewport)) return;

      const cls = String(el.className || "");
      const looksLikeBottomFade =
        cls.includes("pointer-events-none") &&
        (cls.includes("bottom-0") || cls.includes("inset-x-0"));

      const cs = getComputedStyle(el);
      const bg = cs.backgroundImage || "";
      const hasGradient = bg.includes("gradient");

      if (looksLikeBottomFade && hasGradient) {
        hideOverlayEl(el);
        return;
      }

      if (!hasGradient) return;

      const r = el.getBoundingClientRect();
      const overlapsBottom =
        r.width >= vRect.width * 0.35 &&
        r.height > 8 &&
        r.height <= 360 &&
        Math.abs(r.bottom - vRect.bottom) <= 96 &&
        r.left < vRect.right &&
        r.right > vRect.left;

      if (
        overlapsBottom &&
        (cs.pointerEvents === "none" || cs.position === "absolute" || cs.position === "fixed")
      ) {
        hideOverlayEl(el);
      }
    });
  }

  function findScrollContainer() {
    if (scrollContainer && scrollContainer.isConnected) {
      return scrollContainer;
    }
    return document.querySelector('[data-testid="autoscroll-viewport"]');
  }

  function attachResizeTracking() {
    if (!scrollContainer) return;
    if (!resizeObserver) {
      resizeObserver = new ResizeObserver(() => {
        const changed = applyComposerClearance();
        if (isPinnedToBottom && !changed) {
          requestPinBurst(6);
        } else if (isPinnedToBottom && changed) {
          requestPinBurst(10);
        }
      });
      resizeObserver.observe(scrollContainer);
    }

    const inner = scrollContainer.firstElementChild;
    if (inner && inner !== observedContent) {
      if (observedContent) resizeObserver.unobserve(observedContent);
      observedContent = inner;
      resizeObserver.observe(observedContent);
    }
  }

  function updateScrollContainerListener() {
    const candidate = findScrollContainer();
    if (!candidate) return;

    if (candidate !== scrollContainer) {
      if (scrollContainer) {
        scrollContainer.removeEventListener("scroll", onUserScroll);
      }
      scrollContainer = candidate;
      scrollContainer.addEventListener("scroll", onUserScroll, { passive: true });
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
        observedContent = null;
      }
      isPinnedToBottom = true;
    }

    attachResizeTracking();
  }

  function onUserScroll() {
    if (performance.now() < programmaticScrollUntil) return;
    if (!scrollContainer) return;
    const distanceFromBottom =
      scrollContainer.scrollHeight - scrollContainer.scrollTop - scrollContainer.clientHeight;
    isPinnedToBottom = distanceFromBottom <= SCROLL_THRESHOLD;
  }

  function writeScrollBottom() {
    if (!scrollContainer || !scrollContainer.isConnected) return;
    const target = Math.max(0, scrollContainer.scrollHeight - scrollContainer.clientHeight);
    programmaticScrollUntil = performance.now() + 220;
    scrollContainer.scrollTop = target;
    if (typeof scrollContainer.scrollTo === "function") {
      scrollContainer.scrollTo({ top: target, behavior: "instant" });
    }
  }

  function requestPinBurst(frames = 8) {
    if (!isPinnedToBottom) return;
    updateScrollContainerListener();
    pinFramesRemaining = Math.max(pinFramesRemaining, frames);

    if (pinRafId !== null) return;
    const step = () => {
      pinRafId = null;
      if (!isPinnedToBottom || pinFramesRemaining <= 0) {
        pinFramesRemaining = 0;
        return;
      }
      pinFramesRemaining--;
      writeScrollBottom();
      if (pinFramesRemaining > 0) {
        pinRafId = requestAnimationFrame(step);
      }
    };
    pinRafId = requestAnimationFrame(step);
  }

  function triggerClick(el) {
    if (el && el.isConnected) {
      el.click();
    }
  }

  function expandThoughtsAndMedia() {
    updateScrollContainerListener();
    clearBottomFadeOverlays();
    applyComposerClearance();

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
        img.addEventListener("load", () => requestPinBurst(6), { once: true });
      }
    });

    if (isPinnedToBottom) {
      requestPinBurst(expandedSomething ? 18 : 8);
    }
  }

  function unpinOnUserGesture() {
    programmaticScrollUntil = 0;
    pinFramesRemaining = 0;
    if (pinRafId !== null) {
      cancelAnimationFrame(pinRafId);
      pinRafId = null;
    }
  }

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

  window.addEventListener("wheel", unpinOnUserGesture, { passive: true });
  window.addEventListener("touchmove", unpinOnUserGesture, { passive: true });
  window.addEventListener(
    "keydown",
    (e) => {
      if (["ArrowUp", "PageUp", "Home"].includes(e.key)) {
        unpinOnUserGesture();
        isPinnedToBottom = false;
      }
    },
    { passive: true }
  );

  window.__agyDebug = {
    pin: () => {
      isPinnedToBottom = true;
      requestPinBurst(20);
    },
    clearFade: clearBottomFadeOverlays,
    state: () => ({
      isPinnedToBottom,
      lastClearance,
      scrollTop: scrollContainer?.scrollTop,
      scrollHeight: scrollContainer?.scrollHeight,
      clientHeight: scrollContainer?.clientHeight,
      overlays: document.querySelectorAll('[data-agy-fade-overlay="true"]').length,
    }),
  };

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
