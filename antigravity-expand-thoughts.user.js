// ==UserScript==
// @name         Antigravity Web — Keep Thoughts & Images Expanded (Safe)
// @namespace    https://github.com
// @version      4.14
// @description  Safely expands thought/work/tool/sub-agent blocks, displays images inline, hides fade masks, and autoscrolls [data-testid="autoscroll-viewport"] plus active turn sub-containers without snapping back on small scroll-ups.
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
  let observedNodes = new WeakSet();
  let isPinnedToBottom = true;
  let outerUserPaused = false;
  let outerPauseTop = 0;
  let outerPauseUntil = 0;
  let programmaticScrollUntil = 0;
  let lastProgrammaticOuterTop = 0;
  let lastOuterScrollTop = 0;
  let burstTimers = [];

  const subScrollState = new WeakMap(); // Element -> { pinned, userPaused, pauseTop, pauseUntil, progUntil, lastProgTop, lastTop, bound }

  const BOTTOM_EPSILON = 2;
  const PROG_WINDOW_MS = 80;
  const PAUSE_HOLD_MS = 2000;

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
    [data-testid="autoscroll-viewport"],
    [data-testid="autoscroll-viewport"] .overflow-y-auto {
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

  function getSubState(el) {
    let st = subScrollState.get(el);
    if (!st) {
      st = {
        pinned: true,
        userPaused: false,
        pauseTop: el.scrollTop || 0,
        pauseUntil: 0,
        progUntil: 0,
        lastProgTop: el.scrollTop || 0,
        lastTop: el.scrollTop || 0,
        bound: false
      };
      subScrollState.set(el, st);
    }
    return st;
  }

  function clearBursts() {
    burstTimers.forEach((id) => clearTimeout(id));
    burstTimers = [];
  }

  function disarmSubContainer(el) {
    if (!el) return;
    const st = getSubState(el);
    const cur = el.scrollTop;
    st.pinned = false;
    st.userPaused = true;
    st.pauseTop = cur;
    st.pauseUntil = performance.now() + PAUSE_HOLD_MS;
    st.progUntil = 0;
    st.lastTop = cur;
  }

  function disarmAutoscroll() {
    isPinnedToBottom = false;
    outerUserPaused = true;
    programmaticScrollUntil = 0;
    if (scrollContainer) {
      const cur = scrollContainer.scrollTop;
      lastOuterScrollTop = cur;
      outerPauseTop = cur;
      outerPauseUntil = performance.now() + PAUSE_HOLD_MS;
    }
    clearBursts();
  }

  function rearmAutoscroll(delays = [0, 120, 350, 800]) {
    isPinnedToBottom = true;
    outerUserPaused = false;
    outerPauseUntil = 0;
    programmaticScrollUntil = 0;
    updateScrollTracking();
    for (const sub of findSubScrollContainers(scrollContainer)) {
      const st = getSubState(sub);
      st.pinned = true;
      st.userPaused = false;
      st.pauseUntil = 0;
    }
    pinBurst(delays);
  }

  function findScrollContainer() {
    if (scrollContainer && scrollContainer.isConnected) {
      return scrollContainer;
    }
    return document.querySelector('[data-testid="autoscroll-viewport"]');
  }

  function findSubScrollContainers(root) {
    if (!root) return [];
    const nodes = root.querySelectorAll(".overflow-y-auto, pre.overflow-auto");
    const out = [];
    for (const el of nodes) {
      if (!el.isConnected || isInsideInteractiveWidget(el)) continue;
      if (el.scrollHeight > el.clientHeight + 4) {
        out.push(el);
      }
    }
    return out;
  }

  function bindSubContainer(el) {
    const st = getSubState(el);
    if (st.bound) return;
    st.bound = true;
    st.lastTop = el.scrollTop;

    el.addEventListener(
      "scroll",
      () => {
        const now = performance.now();
        const cur = el.scrollTop;

        const looksLikeUserUp = cur < st.lastTop - 0.5 || cur < st.lastProgTop - 2;
        if (now < st.progUntil && !looksLikeUserUp) {
          st.lastTop = cur;
          return;
        }

        if (cur < st.lastTop - 0.5) {
          st.pinned = false;
          st.userPaused = true;
          st.pauseTop = cur;
          st.pauseUntil = now + PAUSE_HOLD_MS;
          st.progUntil = 0;
          st.lastTop = cur;
          return;
        }

        if (st.userPaused && now < st.pauseUntil && cur > st.pauseTop + 6) {
          st.progUntil = now + PROG_WINDOW_MS;
          st.lastProgTop = st.pauseTop;
          st.lastTop = st.pauseTop;
          el.scrollTop = st.pauseTop;
          return;
        }

        st.lastTop = cur;
        const dist = el.scrollHeight - cur - el.clientHeight;
        if (dist <= BOTTOM_EPSILON) {
          st.userPaused = false;
          st.pinned = true;
        }
      },
      { passive: true }
    );
  }

  function onUserScroll() {
    const now = performance.now();
    if (!scrollContainer) return;

    const cur = scrollContainer.scrollTop;
    const looksLikeUserUp = cur < lastOuterScrollTop - 0.5 || cur < lastProgrammaticOuterTop - 2;
    if (now < programmaticScrollUntil && !looksLikeUserUp) {
      lastOuterScrollTop = cur;
      return;
    }

    if (cur < lastOuterScrollTop - 0.5) {
      isPinnedToBottom = false;
      outerUserPaused = true;
      outerPauseTop = cur;
      outerPauseUntil = now + PAUSE_HOLD_MS;
      programmaticScrollUntil = 0;
      clearBursts();
      lastOuterScrollTop = cur;
      return;
    }

    if (outerUserPaused && now < outerPauseUntil && cur > outerPauseTop + 6) {
      programmaticScrollUntil = now + PROG_WINDOW_MS;
      lastProgrammaticOuterTop = outerPauseTop;
      lastOuterScrollTop = outerPauseTop;
      scrollContainer.scrollTop = outerPauseTop;
      return;
    }

    lastOuterScrollTop = cur;
    const distanceFromBottom =
      scrollContainer.scrollHeight - cur - scrollContainer.clientHeight;
    if (distanceFromBottom <= BOTTOM_EPSILON) {
      outerUserPaused = false;
      isPinnedToBottom = true;
    }
  }

  function scrollContainerToBottom(el, isOuter) {
    if (!el || !el.isConnected) return;
    const now = performance.now();
    const target = Math.max(0, el.scrollHeight - el.clientHeight);
    if (target <= 0) return;

    if (isOuter) {
      if (outerUserPaused || !isPinnedToBottom) return;
      if (Math.abs(el.scrollTop - target) <= 1) return;
      programmaticScrollUntil = now + PROG_WINDOW_MS;
      lastProgrammaticOuterTop = target;
      lastOuterScrollTop = target;
      el.scrollTop = target;
      if (typeof el.scrollTo === "function") {
        el.scrollTo({ top: target, behavior: "instant" });
      }
      return;
    }

    const st = getSubState(el);
    if (st.userPaused || !st.pinned) return;
    if (Math.abs(el.scrollTop - target) <= 1) return;
    st.progUntil = now + PROG_WINDOW_MS;
    st.lastProgTop = target;
    st.lastTop = target;
    el.scrollTop = target;
    if (typeof el.scrollTo === "function") {
      el.scrollTo({ top: target, behavior: "instant" });
    }
  }

  function scrollAllPinnedToBottom() {
    if (!scrollContainer || !scrollContainer.isConnected) return;
    scrollContainerToBottom(scrollContainer, true);
    for (const sub of findSubScrollContainers(scrollContainer)) {
      bindSubContainer(sub);
      observeIfNeeded(sub);
      if (sub.firstElementChild) observeIfNeeded(sub.firstElementChild);
      if (sub.style.maskImage) sub.style.maskImage = "none";
      scrollContainerToBottom(sub, false);
    }
  }

  function pinBurst(delays = [0, 120]) {
    if (outerUserPaused || !isPinnedToBottom) return;
    clearBursts();
    burstTimers = delays.map((ms) =>
      setTimeout(() => {
        if (outerUserPaused || !isPinnedToBottom) return;
        requestAnimationFrame(scrollAllPinnedToBottom);
      }, ms)
    );
  }

  function observeIfNeeded(node) {
    if (!node || !resizeObserver || observedNodes.has(node)) return;
    observedNodes.add(node);
    resizeObserver.observe(node);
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
        observedNodes = new WeakSet();
      }
      lastOuterScrollTop = candidate.scrollTop;
      lastProgrammaticOuterTop = candidate.scrollTop;
      isPinnedToBottom = true;
      outerUserPaused = false;
    }

    if (!resizeObserver) {
      resizeObserver = new ResizeObserver(() => {
        if (outerUserPaused || !isPinnedToBottom) return;
        requestAnimationFrame(scrollAllPinnedToBottom);
      });
    }

    observeIfNeeded(scrollContainer);
    if (scrollContainer.firstElementChild) {
      observeIfNeeded(scrollContainer.firstElementChild);
    }
    for (const sub of findSubScrollContainers(scrollContainer)) {
      bindSubContainer(sub);
      observeIfNeeded(sub);
      if (sub.firstElementChild) observeIfNeeded(sub.firstElementChild);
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
            if (!outerUserPaused && isPinnedToBottom) pinBurst([0, 120]);
          },
          { once: true }
        );
      }
    });

    if (!outerUserPaused && isPinnedToBottom) {
      pinBurst(expandedSomething ? [0, 160, 400] : [0, 120]);
    }
  }

  // Respect manual collapses + detect scrollbar drags on outer or inner scrollers
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!e.isTrusted) return;

      const sub = e.target instanceof Element
        ? e.target.closest(".overflow-y-auto, pre.overflow-auto")
        : null;
      if (sub && scrollContainer && scrollContainer.contains(sub)) {
        const r = sub.getBoundingClientRect();
        if (e.clientX >= r.right - 20) {
          disarmSubContainer(sub);
        }
      }

      if (scrollContainer && scrollContainer.contains(e.target)) {
        const rect = scrollContainer.getBoundingClientRect();
        if (e.clientX >= rect.right - 20) {
          disarmAutoscroll();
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

  // Re-arm when clicking a send/submit button in the composer area
  document.addEventListener(
    "click",
    (e) => {
      if (!e.isTrusted) return;
      const btn = e.target instanceof Element
        ? e.target.closest('button[type="submit"], [data-testid*="send"], [aria-label*="Send" i]')
        : null;
      if (!btn) return;
      rearmAutoscroll([0, 120, 350, 800]);
    },
    true
  );

  // Latch off immediately on upward wheel/touch/key gestures
  window.addEventListener(
    "wheel",
    (e) => {
      if (e.deltaY >= 0) return;
      const sub = e.target instanceof Element
        ? e.target.closest(".overflow-y-auto, pre.overflow-auto")
        : null;
      if (sub && scrollContainer && scrollContainer.contains(sub) && sub.scrollHeight > sub.clientHeight + 4) {
        disarmSubContainer(sub);
        if (sub.scrollTop <= 1) disarmAutoscroll();
        return;
      }
      disarmAutoscroll();
    },
    { passive: true }
  );

  window.addEventListener(
    "touchmove",
    (e) => {
      const sub = e.target instanceof Element
        ? e.target.closest(".overflow-y-auto, pre.overflow-auto")
        : null;
      if (sub && scrollContainer && scrollContainer.contains(sub) && sub.scrollHeight > sub.clientHeight + 4) {
        disarmSubContainer(sub);
        return;
      }
      disarmAutoscroll();
    },
    { passive: true }
  );

  window.addEventListener(
    "keydown",
    (e) => {
      if (["ArrowUp", "PageUp", "Home"].includes(e.key)) {
        const sub = e.target instanceof Element
          ? e.target.closest(".overflow-y-auto, pre.overflow-auto")
          : null;
        if (sub && scrollContainer && scrollContainer.contains(sub)) {
          disarmSubContainer(sub);
          return;
        }
        disarmAutoscroll();
        return;
      }
      if (e.key === "End" && scrollContainer) {
        rearmAutoscroll([0, 120]);
        return;
      }
      if (
        e.key === "Enter" &&
        !e.shiftKey &&
        !e.isComposing &&
        e.target instanceof Element &&
        e.target.closest('textarea, [contenteditable="true"], [role="textbox"]')
      ) {
        rearmAutoscroll([0, 120, 350, 800]);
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
