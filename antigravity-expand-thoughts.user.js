// ==UserScript==
// @name         Antigravity Web — Keep Thoughts & Images Expanded (Safe)
// @namespace    https://github.com
// @version      4.9
// @description  Safely expands thought/work/tool/sub-agent blocks, displays images inline, hides fade masks, and autoscrolls [data-testid="autoscroll-viewport"] plus active turn sub-containers without snapping back while reading.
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
  let programmaticScrollUntil = 0;
  let userScrollLockUntil = 0;
  let lastOuterScrollTop = 0;
  let burstTimers = [];

  const subScrollState = new WeakMap(); // Element -> { pinned, lockUntil, progUntil, lastTop, bound }

  const SCROLL_THRESHOLD = 64;
  const SUB_SCROLL_THRESHOLD = 16;
  const USER_SCROLL_COOLDOWN_MS = 2500;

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
      st = { pinned: true, lockUntil: 0, progUntil: 0, lastTop: el.scrollTop || 0, bound: false };
      subScrollState.set(el, st);
    }
    return st;
  }

  function clearBursts() {
    burstTimers.forEach((id) => clearTimeout(id));
    burstTimers = [];
  }

  function disarmSubContainer(el, lockMs = USER_SCROLL_COOLDOWN_MS) {
    if (!el) return;
    const st = getSubState(el);
    st.pinned = false;
    st.progUntil = 0;
    st.lockUntil = Math.max(st.lockUntil, performance.now() + lockMs);
  }

  function disarmAutoscroll(lockMs = USER_SCROLL_COOLDOWN_MS) {
    isPinnedToBottom = false;
    programmaticScrollUntil = 0;
    userScrollLockUntil = Math.max(userScrollLockUntil, performance.now() + lockMs);
    clearBursts();
  }

  function rearmAutoscroll(delays = [0, 120, 350, 800]) {
    isPinnedToBottom = true;
    userScrollLockUntil = 0;
    updateScrollTracking();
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
        if (now < st.progUntil) {
          st.lastTop = el.scrollTop;
          return;
        }
        const cur = el.scrollTop;
        const movedUp = cur < st.lastTop - 2;
        st.lastTop = cur;

        if (movedUp) {
          disarmSubContainer(el, USER_SCROLL_COOLDOWN_MS);
          return;
        }

        const dist = el.scrollHeight - cur - el.clientHeight;
        if (dist <= SUB_SCROLL_THRESHOLD && now >= st.lockUntil) {
          st.pinned = true;
        }
      },
      { passive: true }
    );
  }

  function onUserScroll() {
    const now = performance.now();
    if (now < programmaticScrollUntil) {
      if (scrollContainer) lastOuterScrollTop = scrollContainer.scrollTop;
      return;
    }
    if (!scrollContainer) return;

    const cur = scrollContainer.scrollTop;
    const movedUp = cur < lastOuterScrollTop - 2;
    lastOuterScrollTop = cur;

    if (movedUp) {
      disarmAutoscroll(USER_SCROLL_COOLDOWN_MS);
      return;
    }

    const distanceFromBottom =
      scrollContainer.scrollHeight - cur - scrollContainer.clientHeight;
    if (distanceFromBottom <= SCROLL_THRESHOLD && now >= userScrollLockUntil) {
      isPinnedToBottom = true;
    }
  }

  function scrollContainerToBottom(el, isOuter) {
    if (!el || !el.isConnected) return;
    const now = performance.now();
    const target = Math.max(0, el.scrollHeight - el.clientHeight);
    if (target <= 0) return;

    if (isOuter) {
      if (!isPinnedToBottom || now < userScrollLockUntil) return;
      programmaticScrollUntil = now + 250;
      lastOuterScrollTop = target;
      el.scrollTop = target;
      if (typeof el.scrollTo === "function") {
        el.scrollTo({ top: target, behavior: "instant" });
      }
      return;
    }

    const st = getSubState(el);
    if (!st.pinned || now < st.lockUntil) return;
    st.progUntil = now + 250;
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
    if (performance.now() < userScrollLockUntil) return;
    clearBursts();
    burstTimers = delays.map((ms) =>
      setTimeout(() => {
        if (performance.now() < userScrollLockUntil) return;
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
      isPinnedToBottom = true;
      userScrollLockUntil = 0;
    }

    if (!resizeObserver) {
      resizeObserver = new ResizeObserver(() => {
        if (performance.now() < userScrollLockUntil) return;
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
            if (isPinnedToBottom && performance.now() >= userScrollLockUntil) {
              pinBurst([0, 120]);
            }
          },
          { once: true }
        );
      }
    });

    if (isPinnedToBottom && performance.now() >= userScrollLockUntil) {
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
          disarmSubContainer(sub, USER_SCROLL_COOLDOWN_MS);
        }
      }

      if (scrollContainer && scrollContainer.contains(e.target)) {
        const rect = scrollContainer.getBoundingClientRect();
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

  // Stop pinning immediately on manual scroll gestures (scoped to sub-container if wheeling inside one)
  window.addEventListener(
    "wheel",
    (e) => {
      const sub = e.target instanceof Element
        ? e.target.closest(".overflow-y-auto, pre.overflow-auto")
        : null;
      if (sub && scrollContainer && scrollContainer.contains(sub) && sub.scrollHeight > sub.clientHeight + 4) {
        disarmSubContainer(sub, USER_SCROLL_COOLDOWN_MS);
        return;
      }
      disarmAutoscroll(USER_SCROLL_COOLDOWN_MS);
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
        disarmSubContainer(sub, USER_SCROLL_COOLDOWN_MS);
        return;
      }
      disarmAutoscroll(USER_SCROLL_COOLDOWN_MS);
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
          disarmSubContainer(sub, USER_SCROLL_COOLDOWN_MS);
          return;
        }
        disarmAutoscroll(USER_SCROLL_COOLDOWN_MS);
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
