# Antigravity Web — Collapsible Project Tree

A lightweight userscript for [Google Antigravity Web](https://antigravity.google.com) that groups flat CLI daemon conversations into a searchable, collapsible project tree in the sidebar.

## Features
- **Collapsible Project Folders:** Groups conversations automatically by workspace folder (collapsed by default, with folder states persisted in `localStorage`).
- **Instant Title Filter:** Live search input (`Filter chats...`) at the top of the sidebar.
- **Per-Project New Chat (`+`):** Opens a new conversation, selects that project's workspace in the composer, and focuses the prompt input automatically.
- **Zero Polling / Zero Disk Overhead:** Subscribes directly to the web client's Redux store (`trajectorySummaries`).

## Installation
1. Install [Violentmonkey](https://violentmonkey.github.io) or [Tampermonkey](https://www.tampermonkey.net).
2. Install [`antigravity-project-tree.user.js`](https://raw.githubusercontent.com/Matthias-Fauconneau/antigravity-project-tree/master/antigravity-project-tree.user.js) (or via Greasy Fork).
