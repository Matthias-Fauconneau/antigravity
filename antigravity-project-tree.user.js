// ==UserScript==
// @name         Antigravity Web — Collapsible Project Tree
// @namespace    https://github.com/Matthias-Fauconneau/antigravity-project-tree
// @version      7.9
// @description  Groups Antigravity Web CLI conversations into a searchable, collapsible project tree with per-project new-chat shortcuts.
// @author       Matthias Fauconneau
// @license      MIT
// @homepageURL  https://github.com/Matthias-Fauconneau/antigravity-project-tree
// @supportURL   https://github.com/Matthias-Fauconneau/antigravity-project-tree/issues
// @updateURL    https://raw.githubusercontent.com/Matthias-Fauconneau/antigravity-project-tree/master/antigravity-project-tree.user.js
// @downloadURL  https://raw.githubusercontent.com/Matthias-Fauconneau/antigravity-project-tree/master/antigravity-project-tree.user.js
// @match        https://antigravity.google.com/*
// @match        *://*.usercontent.goog/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==
(function () {
  "use strict";
  if (!location.hostname.endsWith("usercontent.goog")) return;
  let store = null, raf = null, query = "";
  const openState = JSON.parse(localStorage.getItem("agy_tree_open_v2") || "{}");


  function getStore() {
    if (store) return store;
    const el = document.querySelector("[data-testid=conversation-list-sidebar]") || document.querySelector("[data-testid=conversation-row-sidebar]");
    if (!el) return null;
    const k = Object.keys(el).find(x => x.startsWith("__reactFiber"));
    let cur = k ? el[k] : null;
    while (cur) {
      const s = cur.memoizedProps?.value?.store;
      if (s && typeof s.getState === "function") {
        store = s;
        store.subscribe(schedule);
        return store;
      }
      cur = cur.return;
    }
    return null;
  }

  function projName(uri) {
    if (!uri) return "CLI";
    const parts = uri.replace(/^file:\/\//, "").split("/").filter(Boolean);
    const roots = ["code", "repos", "projects", "workspace", "src", "dev"];
    for (const r of roots) {
      const i = parts.lastIndexOf(r);
      if (i !== -1 && parts.length > i + 1) return parts.slice(i + 1).join("/");
    }
    if ((parts[0] === "home" || parts[0] === "Users") && parts.length > 2) {
      return parts.slice(2).join("/");
    }
    return parts.at(-1) || "CLI";
  }

  function getSec(s) {
    const t = s?.lastModifiedTime?.seconds ?? s?.createdTime?.seconds ?? 0;
    return typeof t === "bigint" ? Number(t) : Number(t) || 0;
  }

  function navTo(pathSuffix) {
    const base = location.pathname.replace(/\/c\/[^/]+$/, "").replace(/\/new$/, "").replace(/\/$/, "");
    history.pushState({}, "", base + pathSuffix);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }

  function fireClick(el) {
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }));
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
    el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, button: 0 }));
    el.click();
  }

  function getActiveCid(st) {
    const raw = st?.multiConvoLayout?.rootNode?.cascadeId || "";
    if (raw.startsWith("_view:")) {
      try {
        const b64 = raw.slice(6).replace(/-/g, "+").replace(/_/g, "/");
        return JSON.parse(atob(b64)).v || "";
      } catch (_) {}
    }
    return raw || location.pathname.split("/c/")[1] || "";
  }

  function openChat(cid) {
    const root = document.querySelector("[data-testid=conversation-list-sidebar]") || document.body;
    const k = Object.keys(root).find(x => x.startsWith("__reactFiber"));
    const start = k ? root[k] : null;
    // Search both ancestors and descendants for any onOpen*/onSelect* handler
    const seen = new Set();
    const stack = start ? [start] : [];
    for (let up = start?.return; up; up = up.return) stack.push(up);
    let fn = null;
    while (stack.length) {
      const cur = stack.pop();
      if (!cur || seen.has(cur)) continue;
      seen.add(cur);
      const mp = cur.memoizedProps;
      if (mp && typeof mp === "object") {
        for (const [key, val] of Object.entries(mp)) {
          if (typeof val === "function" && /^on(Open|Select)(Sidebar)?(Agent|Convo|Conversation|Chat|View)/i.test(key)) {
            console.warn("[AGY-7.9] matched prop:", key);
            fn = val;
          }
        }
      }
      if (cur.child) stack.push(cur.child);
      if (cur.sibling) stack.push(cur.sibling);
    }
    if (fn) {
      fn(cid);
      return;
    }
    // Fallback: navigate iframe router to /view/<cid>
    const base = location.pathname.replace(/\/(view|c)\/[^/]+$/, "").replace(/\/new$/, "").replace(/\/$/, "");
    history.pushState({}, "", base + "/view/" + cid);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }

  function focusPrompt(tries = 0) {
    const tree = document.getElementById("agy-proj-tree");
    const box = Array.from(document.querySelectorAll("[contenteditable=true], textarea")).find(el => !(tree && tree.contains(el)) && el.offsetParent !== null);
    if (box) {
      box.focus();
      return;
    }
    if (tries < 15) setTimeout(() => focusPrompt(tries + 1), 60);
  }

  function pickOption(proj, trig, tries = 0) {
    const tree = document.getElementById("agy-proj-tree");
    const shortName = proj.split("/").at(-1);
    const candidates = Array.from(document.querySelectorAll("[role=menuitem], [role=option], [data-radix-collection-item], button, li, div, span")).filter(el => {
      if (el === trig || trig.contains(el) || (tree && tree.contains(el))) return false;
      if (el.children.length > 0) return false;
      const t = (el.textContent || "").trim();
      return t === proj || t === shortName || t.endsWith("/" + proj);
    });
    const leaf = candidates.at(-1);
    if (leaf) {
      fireClick(leaf.closest("[role=menuitem], [role=option], [data-radix-collection-item], button, li") || leaf);
      setTimeout(() => focusPrompt(0), 80);
      return;
    }
    if (tries < 20) setTimeout(() => pickOption(proj, trig, tries + 1), 60);
  }

  function selectProjectInComposer(proj, tries = 0) {
    const trig = document.querySelector("[data-testid=project-selector-trigger]");
    if (!trig) {
      if (tries < 25) setTimeout(() => selectProjectInComposer(proj, tries + 1), 80);
      return;
    }
    const cur = (trig.textContent || "").trim();
    const shortName = proj.split("/").at(-1);
    if (cur === proj || cur === shortName || cur.endsWith("/" + proj)) {
      focusPrompt(0);
      return;
    }
    fireClick(trig);
    setTimeout(() => pickOption(proj, trig, 0), 80);
  }

  function newChatInProject(proj) {
    const tree = document.getElementById("agy-proj-tree");
    const newBtn = Array.from(document.querySelectorAll("a, button")).find(el => {
      if (tree && tree.contains(el)) return false;
      const href = el.getAttribute("href") || "";
      const label = (el.getAttribute("aria-label") || el.textContent || "").trim();
      return href.endsWith("/new") || /^new (conversation|chat|session)$/i.test(label);
    });
    if (newBtn) fireClick(newBtn);
    else navTo("/new");
    setTimeout(() => selectProjectInComposer(proj, 0), 100);
  }

  function schedule() {
    if (!raf) raf = requestAnimationFrame(() => { raf = null; render(); });
  }

  function render() {
    const st = getStore()?.getState();
    const summaries = st?.trajectorySummaries?.summaries;
    const listBox = document.querySelector("[data-testid=conversation-list-sidebar]");
    if (!summaries || !listBox) return;

    if (listBox.firstElementChild) listBox.firstElementChild.style.cssText = "height:0;overflow:hidden;opacity:0;pointer-events:none;";

    let tree = document.getElementById("agy-proj-tree");
    if (!tree) {
      tree = document.createElement("div");
      tree.id = "agy-proj-tree";
      tree.style.cssText = "padding:4px 4px 24px 4px;user-select:none;position:relative;z-index:20;";
      const inp = document.createElement("input");
      inp.id = "agy-tree-search";
      inp.placeholder = "Filter chats...";
      inp.style.cssText = "width:100%;box-sizing:border-box;padding:5px 8px;margin-bottom:6px;border-radius:7px;border:1px solid rgba(128,128,128,.3);background:transparent;color:inherit;font-size:12px;outline:none;";
      inp.onpointerdown = e => e.stopPropagation();
      inp.oninput = e => { query = e.target.value.toLowerCase(); schedule(); };
      const body = document.createElement("div");
      body.id = "agy-tree-body";
      tree.append(inp, body);
      listBox.appendChild(tree);
    }

    const body = document.getElementById("agy-tree-body");
    const activeCid = getActiveCid(st);
    const groups = new Map();
    for (const [cid, s] of Object.entries(summaries)) {
      const title = s?.summary || cid;
      if (query && !title.toLowerCase().includes(query)) continue;
      const p = projName(s?.workspaces?.at(0)?.workspaceFolderAbsoluteUri);
      if (!groups.has(p)) groups.set(p, new Array());
      groups.get(p).push({ cid, title, sec: getSec(s) });
    }

    body.replaceChildren();
    for (const p of Array.from(groups.keys()).sort()) {
      const items = groups.get(p).sort((a, b) => b.sec - a.sec);
      const isOpen = query ? true : openState[p] === true;

      const hdr = document.createElement("div");
      hdr.style.cssText = "display:flex;align-items:center;justify-content:space-between;padding:5px 6px 5px 8px;margin-top:4px;border-radius:8px;cursor:pointer;font-size:12px;font-weight:600;opacity:.85;";
      hdr.onmouseenter = () => { hdr.style.background = "rgba(128,128,128,.12)"; addBtn.style.opacity = "1"; };
      hdr.onmouseleave = () => { hdr.style.background = ""; addBtn.style.opacity = ".45"; };

      const left = document.createElement("span");
      left.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
      left.textContent = (isOpen ? "\u25be " : "\u25b8 ") + p;

      const right = document.createElement("span");
      right.style.cssText = "display:flex;align-items:center;gap:6px;flex-shrink:0;";

      const cnt = document.createElement("span");
      cnt.textContent = String(items.length);
      cnt.style.cssText = "font-size:11px;opacity:.6;";

      const addBtn = document.createElement("span");
      addBtn.textContent = "+";
      addBtn.title = "New chat in " + p;
      addBtn.style.cssText = "font-size:14px;line-height:1;padding:1px 5px;border-radius:5px;opacity:.45;";
      addBtn.onmouseenter = () => { addBtn.style.background = "rgba(128,128,128,.25)"; };
      addBtn.onmouseleave = () => { addBtn.style.background = ""; };
      addBtn.onpointerdown = e => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        newChatInProject(p);
      };

      right.append(cnt, addBtn);
      hdr.append(left, right);

      hdr.onpointerdown = e => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        openState[p] = !isOpen;
        localStorage.setItem("agy_tree_open_v2", JSON.stringify(openState));
        schedule();
      };
      body.appendChild(hdr);

      if (isOpen) {
        for (const it of items) {
          const row = document.createElement("div");
          const sel = it.cid === activeCid;
          row.textContent = it.title;
          row.title = it.title;
          row.style.cssText = "padding:5px 8px 5px 22px;margin:1px 0;border-radius:8px;cursor:pointer;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;background:" + (sel ? "rgba(138,180,248,.18)" : "transparent") + ";opacity:" + (sel ? "1" : ".82") + ";";
          row.onmouseenter = () => { if (!sel) row.style.background = "rgba(128,128,128,.1)"; };
          row.onmouseleave = () => { if (!sel) row.style.background = "transparent"; };
          row.onpointerdown = e => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            openChat(it.cid);
            schedule();
          };
          body.appendChild(row);
        }
      }
    }
  }

  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  schedule();
})();
