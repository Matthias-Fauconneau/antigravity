// ==UserScript==
// @name         Antigravity Web — Keep Thoughts & Images Expanded (Safe)
// @namespace    https://github.com
// @version      4.4
// @description  Safely expands thought/work/tool/sub-agent blocks, displays images inline, hides the bottom gradient fade, and autoscrolls [data-testid="autoscroll-viewport"] without snapping back while reading.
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
  let userScrollLockUntil = 0;
  let lastScrollTop = 0;
  let burstTimers = [];

  const SCROLL_THRESHOLD = 28;
  const USER_SCROLL_COOLDOWN_MS = 1500;

  // Strictly limited to thought/work/tool/sub-agent summaries so interactive cards (e.g. grill-me) are never clicked
  const COLLAPSIBLE_SELECTORS = [
    '[data-testid="worked-for-collapsible"][aria-expanded="false"]',
    '[data-testid="tool-group-collapsible"][aria-expanded="false"]',
    '[data-testid*="thought"][aria-expanded="false"]',
    '[data-testid="system-message-row"] button[aria-expanded="false"]'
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

    /* Hide the bottom gradient fade overlay without touching layout/padding */
    div.pointer-events-none.bottom-0[class*="gradient"],
    div.pointer-events-none.bottom-0[class*="from-"],
    [data-testid="autoscroll-viewport"] {
      mask-image: none !important;
      -webkit-mask-image: none !important;
    }

    div.pointer-events-none.bottom-0[class*="gradient"],
    div.pointer-events-none.bottom-0[class*="from-"] {
      display: none !important;
      opacity: 0 !important;
      background-image: none !important;
    }
  `;
  (document.head || document.documentElement).appendChild(style);

  function clearBursts() {
    burstTimers.forEach((id) => clearTimeout(id));
    burstTimers = [];
  }

  function disarmAutoscroll(lockMs = USER_SCROLL_COOLDOWN_MS) {
    isPinnedToBottom = false;
    programmaticScrollUntil = 0;
    userScrollLockUntil = Math.max(userScrollLockUntil, performance.now() + lockMs);
    clearBursts();
  }

  function findScrollContainer() {
    if (scrollContainer && scrollContainer.isConnected) {
      return scrollContainer;
    }
    return document.querySelector('[data-testid="autoscroll-viewport"]');
  }

  function onUserScroll() {
    if (performance.now() < programmaticScrollUntil) return;
    if (!scrollContainer) return;

    const currentTop = scrollContainer.scrollTop;
    const scrolledUp = currentTop < lastScrollTop - 2;
    lastScrollTop = currentTop;

    const distanceFromBottom =
      scrollContainer.scrollHeight - currentTop - scrollContainer.clientHeight;
    const nearBottom = distanceFromBottom <= SCROLL_THRESHOLD;

    if (scrolledUp || !nearBottom) {
      disarmAutoscroll(USER_SCROLL_COOLDOWN_MS);
      return;
    }

    // Only re-arm once the user explicitly returns to the bottom outside the read-back cooldown
    if (performance.now() >= userScrollLockUntil) {
      isPinnedToBottom = true;
    }
  }

  function scrollToBottomNow() {
    if (!isPinnedToBottom || performance.now() < userScrollLockUntil) return;
    if (!scrollContainer || !scrollContainer.isConnected) return;
    const target = Math.max(0, scrollContainer.scrollHeight - scrollContainer.clientHeight);
    if (Math.abs(scrollContainer.scrollTop - target) <= 2) return;
    lastScrollTop = target;
    programmaticScrollUntil = performance.now() + 250;
    scrollContainer.scrollTop = target;
  }

  function pinBurst(delays = [0, 120]) {
    if (!isPinnedToBottom || performance.now() < userScrollLockUntil) return;
    clearBursts();
    burstTimers = delays.map((ms) =>
      setTimeout(() => {
        if (isPinnedToBottom && performance.now() >= userScrollLockUntil) {
          requestAnimationFrame(scrollToBottomNow);
        }
      }, ms)
    );
  }

  function updateScrollTracking() {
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
      lastScrollTop = candidate.scrollTop;
      isPinnedToBottom = true;
      userScrollLockUntil = 0;
    }

    if (!resizeObserver) {
      resizeObserver = new ResizeObserver(() => {
        if (isPinnedToBottom && performance.now() >= userScrollLockUntil) {
          requestAnimationFrame(scrollToBottomNow);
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

  function isInsideInteractiveWidget(el) {
    return !!el.closest(
      'form, [role="dialog"], [role="radiogroup"], [role="tablist"], [aria-multiselectable="true"]'
    );
  }

  function expandThoughtsAndMedia() {
    updateScrollTracking();

    let expandedSomething = false;

    document.querySelectorAll(COLLAPSIBLE_SELECTORS).forEach((btn) => {
      if (
        !btn.isConnected ||
        btn.dataset.agyManualClose === "true" ||
        btn.dataset.agyAutoExpanded === "true" ||
        isInsideInteractiveWidget(btn)
      ) {
        return;
      }
      btn.dataset.agyAutoExpanded = "true";
      btn.click();
      expandedSomething = true;
    });

    document.querySelectorAll("img").forEach((img) => {
      if (img.dataset.agyStyled === "true") return;
      if (img.complete && img.naturalWidth > 0 && img.naturalWidth < 48 && img.naturalHeight < 48) {
        return;
      }
      img.dataset.agyStyled = "true";
      if (!img.complete) {
        img.addEventListener(
          "load",
          () => {
            if (isPinnedToBottom && performance.now() >= userScrollLockUntil) {
              pinBurst([0, 120]);
            }
          },
          { once: true }
        );
      }
    });

    if (isPinnedToBottom && performance.now() >= userScrollLockUntil) {
      pinBurst(expandedSomething ? [0, 160] : [0]);
    }
  }

  // Respect manual collapses + detect scrollbar drags on the viewport
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!e.isTrusted) return;

      if (scrollContainer && scrollContainer.contains(e.target)) {
        const rect = scrollContainer.getBoundingClientRect();
        // Clicks near the right edge / scrollbar track indicate manual scrubbing
        if (e.clientX >= rect.right - 20) {
          disarmAutoscroll(USER_SCROLL_COOLDOWN_MS);
        }
      }

      const btn = e.target.closest(
        '[data-testid="worked-for-collapsible"], [data-testid="tool-group-collapsible"], [data-testid*="thought"], [data-testid="system-message-row"] button'
      );
      if (!btn) return;

      if (btn.getAttribute("aria-expanded") === "true") {
        btn.dataset.agyManualClose = "true";
      } else {
        delete btn.dataset.agyManualClose;
      }
    },
    true
  );

  // Stop pinning immediately on manual scroll gestures
  window.addEventListener("wheel", () => disarmAutoscroll(USER_SCROLL_COOLDOWN_MS), { passive: true });
  window.addEventListener("touchmove", () => disarmAutoscroll(USER_SCROLL_COOLDOWN_MS), { passive: true });
  window.addEventListener(
    "keydown",
    (e) => {
      if (["ArrowUp", "PageUp", "Home"].includes(e.key)) {
        disarmAutoscroll(USER_SCROLL_COOLDOWN_MS);
      }
    },
    { passive: true }
  );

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
