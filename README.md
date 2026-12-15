# SatisRetro

A simple, zero-login, zero-database team retrospective board synced peer-to-peer via WebRTC.

**Live app:** https://alecaputo13.github.io/satisretro/

## Features

- **Instant boards:** Open the site to get a fresh board with a shareable `#room-id` URL.
- **Three columns:** *Went Well*, *To Improve*, and *Action Items*.
- **Real-time P2P sync:** Powered by WebRTC (`trystero`) — no backend server or database required.
- **Ephemeral by design:** Nothing is stored on a server; local browser cache automatically expires after 6 hours.
- **Retro essentials:** Inline editing, drag-and-drop between columns, upvoting, sort by votes, *Hide others* blur mode for private brainstorming, dark mode, and one-click Markdown export.

## Local Development

```bash
npm install
npm run dev
```

## Build

```bash
npm run build
```
