// ==UserScript==
// @name         Antigravity Web \u2014 Keep Thoughts Expanded
// @namespace    https://github.com
// @version      1.0
// @description  Automatically expands thought/reasoning blocks in Antigravity Web without locking them open if manually closed.
// @match        https://antigravity.google.com/*
// @match        *://*.usercontent.goog/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  "use strict";
  // Antigravity Web renders the chat UI inside a usercontent.goog sandbox iframe
  if (!location.hostname.endsWith("usercontent.goog")) return;

  let raf = null;

  // Use the same full pointer/mouse sequence required by Antigravity's React listeners
  function fireClick(el) {
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }));
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
    el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, button: 0 }));
    el.click();
  }

  function expandThoughts() {
    // 1. Standard HTML <details> elements
    document.querySelectorAll("details:not([open])").forEach(details => {
      if (details.dataset.agyManualClose) return;
      const summary = details.querySelector("summary");
      const text = (summary?.textContent || "").toLowerCase();
      if (text.includes("thought") || text.includes("thinking") || text.includes("reasoning")) {
        details.dataset.agyAutoOpened = "true";
        if (summary) fireClick(summary);
        else details.open = true;
      }
    });

    // 2. React / Radix / Headless UI accordion buttons
    document.querySelectorAll('button[aria-expanded="false"], [role="button"][aria-expanded="false"]').forEach(btn => {
      if (btn.dataset.agyManualClose) return;
      const text = (btn.textContent || btn.getAttribute("aria-label") || "").toLowerCase();
      const testId = (btn.getAttribute("data-testid") || "").toLowerCase();

      if (
        text.includes("thought") ||
        text.includes("thinking") ||
        text.includes("reasoning") ||
        testId.includes("thought") ||
        testId.includes("reasoning")
      ) {
        btn.dataset.agyAutoOpened = "true";
        fireClick(btn);
      }
    });
  }

  // Respect manual user clicks so you can still collapse a thought block if you want to
  document.addEventListener("pointerdown", (e) => {
    if (!e.isTrusted) return; // Ignore our own synthetic clicks
    const toggle = e.target.closest('button[aria-expanded], [role="button"][aria-expanded], summary');
    if (toggle) {
      const parent = toggle.closest("details") || toggle;
      const isCurrentlyOpen = parent.tagName === "DETAILS"
        ? parent.open
        : toggle.getAttribute("aria-expanded") === "true";

      // If it was open and the user clicked it, mark it so the script doesn't force it back open
      if (isCurrentlyOpen) {
        parent.dataset.agyManualClose = "true";
      } else {
        delete parent.dataset.agyManualClose;
      }
    }
  }, true);

  function schedule() {
    if (!raf) {
      raf = requestAnimationFrame(() => {
        raf = null;
        expandThoughts();
      });
    }
  }

  new MutationObserver(schedule).observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["aria-expanded", "open", "data-state"]
  });

  schedule();
})();
