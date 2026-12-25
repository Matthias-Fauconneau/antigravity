// ==UserScript==
// @name         Antigravity Web — Keep Thoughts & Images Expanded (Safe)
// @namespace    https://github.com
// @version      4.20
// @description  Safely expands thought/work/tool/sub-agent blocks, displays images inline, hides fade masks, and autoscrolls outer + inner turn containers until latched off for read-back.
// @match        https://antigravity.google.com/*
// @match        *://*.usercontent.goog/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  "use strict";

  const instanceId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  if (window.__agyScrollCleanup) {
    try {
      window.__agyScrollCleanup();
    } catch (_) {}
  }
  window.__agyScrollInstanceId = instanceId;
  window.__agyScrollScriptLoaded = true;

  let timer = null;
  let scrollContainer = null;
  let resizeObserver = null;
  let mutationObserver = null;
  let bootTimer = null;
  let disposed = false;
  let observedNodes = new WeakSet();
  let isPinnedToBottom = true;
  let outerUserPaused = false;
  let programmaticScrollUntil = 0;
  let lastProgrammaticOuterTop = 0;
  let lastOuterScrollTop = 0;
  let burstTimers = [];

  const subScrollState = new WeakMap();
  const PROG_WINDOW_MS = 160;

  const COLLAPSIBLE_SELECTORS = [
    '[data-testid="worked-for-collapsible"][aria-expanded="false"]',
    '[data-testid="tool-group-collapsible"][aria-expanded="false"]',
    '[data-testid*="thought"][aria-expanded="false"]',
    '[data-testid="system-message-row"] button[aria-expanded="false"]'
  ].join(", ");

  const style = document.createElement("style");
  style.id = "agy-userscript-style";
  document.querySelectorAll("#agy-userscript-style").forEach((n) => n.remove());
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
    st.pinned = false;
    st.userPaused = true;
    st.progUntil = 0;
    st.lastTop = el.scrollTop;
  }

  function disarmAutoscroll() {
    isPinnedToBottom = false;
    outerUserPaused = true;
    programmaticScrollUntil = 0;
    if (scrollContainer) lastOuterScrollTop = scrollContainer.scrollTop;
    clearBursts();
  }

  function rearmAutoscroll(delays = [0, 120, 350, 800]) {
    isPinnedToBottom = true;
    outerUserPaused = false;
    programmaticScrollUntil = 0;
    updateScrollTracking();
    if (scrollContainer) {
      for (const sub of findSubScrollContainers(scrollContainer)) {
        const st = getSubState(sub);
        st.pinned = true;
        st.userPaused = false;
      }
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

  function installHostScrollGuard(el, isOuter) {
    if (!el || el.dataset.agyGuardInstalled === "true") return;
    el.dataset.agyGuardInstalled = "true";

    if (typeof el.scrollTo === "function") {
      const origScrollTo = el.scrollTo.bind(el);
      el.scrollTo = function (...args) {
        const now = performance.now();
        const paused = isOuter ? outerUserPaused : getSubState(el).userPaused;
        const progUntil = isOuter ? programmaticScrollUntil : getSubState(el).progUntil;
        if (paused && now >= progUntil) {
          const arg0 = args[0];
          const targetTop =
            typeof arg0 === "object" && arg0 !== null ? arg0.top : args[1];
          if (typeof targetTop !== "number" || targetTop > el.scrollTop + 1) {
            return;
          }
        }
        return origScrollTo(...args);
      };
    }
  }

  function bindSubContainer(el) {
    installHostScrollGuard(el, false);
    const st = getSubState(el);
    if (st.bound) return;
    st.bound = true;
    st.lastTop = el.scrollTop;

    el.addEventListener(
      "scroll",
      () => {
        if (disposed) return;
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
          st.progUntil = 0;
          st.lastTop = cur;
          return;
        }

        st.lastTop = cur;
      },
      { passive: true }
    );
  }

  function onUserScroll() {
    if (disposed) return;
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
      programmaticScrollUntil = 0;
      clearBursts();
      lastOuterScrollTop = cur;
      return;
    }

    lastOuterScrollTop = cur;
  }

  function forceScrollBottom(el) {
    const target = Math.max(0, el.scrollHeight - el.clientHeight);
    if (target <= 0) return;

    const prevBehavior = el.style.scrollBehavior;
    el.style.scrollBehavior = "auto";

    const desc = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");
    if (desc && typeof desc.set === "function") {
      desc.set.call(el, target);
    } else {
      el.scrollTop = target;
    }

    if (typeof el.scrollTo === "function") {
      try {
        el.scrollTo({ top: target, behavior: "instant" });
      } catch (_) {
        el.scrollTo(0, target);
      }
    }

    el.style.scrollBehavior = prevBehavior;
  }

  function scrollContainerToBottom(el, isOuter) {
    if (!el || !el.isConnected || disposed) return;
    const now = performance.now();
    const target = Math.max(0, el.scrollHeight - el.clientHeight);
    if (target <= 0) return;

    if (isOuter) {
      if (outerUserPaused || !isPinnedToBottom) return;
      if (el.scrollHeight - el.scrollTop - el.clientHeight <= 2) return;
      programmaticScrollUntil = now + PROG_WINDOW_MS;
      lastProgrammaticOuterTop = target;
      lastOuterScrollTop = target;
      forceScrollBottom(el);
      return;
    }

    const st = getSubState(el);
    if (st.userPaused || !st.pinned) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight <= 2) return;
    st.progUntil = now + PROG_WINDOW_MS;
    st.lastProgTop = target;
    st.lastTop = target;
    forceScrollBottom(el);
  }

  function scrollAllPinnedToBottom() {
    if (disposed || !scrollContainer || !scrollContainer.isConnected) return;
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
    if (disposed || outerUserPaused || !isPinnedToBottom) return;
    clearBursts();
    burstTimers = delays.map((ms) =>
      setTimeout(() => {
        if (disposed || outerUserPaused || !isPinnedToBottom) return;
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
      installHostScrollGuard(scrollContainer, true);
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
        if (disposed || outerUserPaused || !isPinnedToBottom) return;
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
    if (disposed) return;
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
      pinBurst(expandedSomething ? [0, 160, 400] : [0, 120, 350]);
    }
  }

  function onPointerDown(e) {
    if (disposed || !e.isTrusted) return;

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

    const btn = e.target instanceof Element
      ? e.target.closest(
          '[data-testid="worked-for-collapsible"], [data-testid="tool-group-collapsible"], [data-testid*="thought"], [data-testid="system-message-row"] button'
        )
      : null;
    if (!btn) return;

    if (btn.getAttribute("aria-expanded") === "true") {
      btn.dataset.agyManualClose = "true";
    } else {
      delete btn.dataset.agyManualClose;
    }
  }

  function onClick(e) {
    if (disposed || !e.isTrusted) return;
    const btn = e.target instanceof Element
      ? e.target.closest('button[type="submit"], [data-testid*="send"], [aria-label*="Send" i]')
      : null;
    if (!btn) return;
    rearmAutoscroll([0, 120, 350, 800]);
  }

  function onWheel(e) {
    if (disposed || e.deltaY >= 0) return;
    const sub = e.target instanceof Element
      ? e.target.closest(".overflow-y-auto, pre.overflow-auto")
      : null;
    if (sub && scrollContainer && scrollContainer.contains(sub) && sub.scrollHeight > sub.clientHeight + 4) {
      disarmSubContainer(sub);
      if (sub.scrollTop <= 1) disarmAutoscroll();
      return;
    }
    disarmAutoscroll();
  }

  function onTouchMove(e) {
    if (disposed) return;
    const sub = e.target instanceof Element
      ? e.target.closest(".overflow-y-auto, pre.overflow-auto")
      : null;
    if (sub && scrollContainer && scrollContainer.contains(sub) && sub.scrollHeight > sub.clientHeight + 4) {
      disarmSubContainer(sub);
      return;
    }
    disarmAutoscroll();
  }

  function onKeyDown(e) {
    if (disposed) return;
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
  }

  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("click", onClick, true);
  window.addEventListener("wheel", onWheel, { passive: true });
  window.addEventListener("touchmove", onTouchMove, { passive: true });
  window.addEventListener("keydown", onKeyDown, { passive: true });

  function schedule() {
    if (disposed || timer) return;
    timer = setTimeout(() => {
      timer = null;
      expandThoughtsAndMedia();
    }, 150);
  }

  mutationObserver = new MutationObserver(schedule);
  mutationObserver.observe(document.documentElement, {
    childList: true,
    subtree: true
  });

  schedule();
  bootTimer = setTimeout(schedule, 1000);

  window.__agyScrollCleanup = function () {
    disposed = true;
    clearBursts();
    if (timer) clearTimeout(timer);
    if (bootTimer) clearTimeout(bootTimer);
    if (resizeObserver) resizeObserver.disconnect();
    if (mutationObserver) mutationObserver.disconnect();
    if (scrollContainer) scrollContainer.removeEventListener("scroll", onUserScroll);
    document.removeEventListener("pointerdown", onPointerDown, true);
    document.removeEventListener("click", onClick, true);
    window.removeEventListener("wheel", onWheel);
    window.removeEventListener("touchmove", onTouchMove);
    window.removeEventListener("keydown", onKeyDown);
  };
})();
