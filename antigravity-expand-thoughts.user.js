// ==UserScript==
// @name         Antigravity Web — Keep Thoughts & Images Expanded
// @namespace    https://github.com
// @version      1.1
// @description  Automatically expands thought blocks and displays images inline in Antigravity Web.
// @match        *://*.usercontent.goog/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  "use strict";
  if (!location.hostname.endsWith("usercontent.goog")) return;

  let raf = null;

  function fireClick(el) {
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }));
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
    el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, button: 0 }));
    el.click();
  }

  function expandThoughtsAndMedia() {
    // 1. Expand collapsed <details> blocks (thoughts, images, tool outputs)
    document.querySelectorAll("details:not([open])").forEach(details => {
      if (details.dataset.agyManualClose) return;
      const summary = details.querySelector("summary");
      const text = (summary?.textContent || "").toLowerCase();
      if (
        text.includes("thought") ||
        text.includes("thinking") ||
        text.includes("reasoning") ||
        text.includes("image") ||
        text.includes("media") ||
        text.includes("preview")
      ) {
        details.dataset.agyAutoOpened = "true";
        if (summary) fireClick(summary);
        else details.open = true;
      }
    });

    // 2. Expand React / Radix / Headless UI accordion buttons
    document.querySelectorAll('button[aria-expanded="false"], [role="button"][aria-expanded="false"]').forEach(btn => {
      if (btn.dataset.agyManualClose) return;
      const text = (btn.textContent || btn.getAttribute("aria-label") || "").toLowerCase();
      const testId = (btn.getAttribute("data-testid") || "").toLowerCase();

      if (
        text.includes("thought") ||
        text.includes("thinking") ||
        text.includes("reasoning") ||
        text.includes("image") ||
        text.includes("screenshot") ||
        testId.includes("thought") ||
        testId.includes("reasoning") ||
        testId.includes("image")
      ) {
        btn.dataset.agyAutoOpened = "true";
        fireClick(btn);
      }
    });

    // 3. Force inline full-width styling on chat images so they aren't clipped or shrunk
    document.querySelectorAll("img").forEach(img => {
      if (img.dataset.agyStyled) return;
      // Skip tiny UI icons/avatars (under 48px)
      const rect = img.getBoundingClientRect();
      if ((rect.width > 0 && rect.width < 48) || (rect.height > 0 && rect.height < 48)) return;

      img.dataset.agyStyled = "true";
      img.style.display = "block";
      img.style.maxWidth = "100%";
      img.style.maxHeight = "none";
      img.style.height = "auto";
      img.style.objectFit = "contain";
      img.style.borderRadius = "8px";
      img.style.margin = "8px 0";
    });
  }

  // Respect manual user clicks so you can still collapse blocks if desired
  document.addEventListener("pointerdown", (e) => {
    if (!e.isTrusted) return;
    const toggle = e.target.closest('button[aria-expanded], [role="button"][aria-expanded], summary');
    if (toggle) {
      const parent = toggle.closest("details") || toggle;
      const isCurrentlyOpen = parent.tagName === "DETAILS"
        ? parent.open
        : toggle.getAttribute("aria-expanded") === "true";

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
        expandThoughtsAndMedia();
      });
    }
  }

  new MutationObserver(schedule).observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["aria-expanded", "open", "data-state", "src"]
  });

  schedule();
})();
