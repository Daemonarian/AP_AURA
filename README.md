# AURA — Archipelago Universal Randomizer for Audio

A music/audio randomizer that works with _most_ Archipelago games that support automatic map tracking in PopTracker.
**AURA** tracks your slot in Archipelago, listens for any map updates, and uses that information to select a random audio track to play.
Simply open the web app, create your playlist, and connect to any Archipelago slot (no gen required)!

**AURA** aims to be a _lightweight_ and _stateless_ tracker.
No changes are made to your slot!
No data is stored on any server, not even Archipelago!
The random selections are not even stored on your computer!
Even so, every time you connect to the same slot with the same playlist, the exact same audio tracks will be chosen for each map.

## Project Status

This project is considered an early beta release.
All basic features are implemented, but a lot more is planned.
Please report any bugs or feature requests!

## Getting Started with Development

### Prerequisites

- Node.js and `npm`

### Setup

```bash
npm install
```

### Development

```bash
npm run dev
```

### Build

Build the static bundle into `dist/`:

```bash
npm run build
```

Preview the production build locally:

```bash
npm run preview
```
