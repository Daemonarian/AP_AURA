# AURA — Archipelago Universal Randomizer for Audio

A music/soundtrack randomizer that works with _any_ Archipelago game.
**AURA** tracks your slot in Archipelago, listens for any important updates, and uses that information to select a random audio track to play.
Simply open the web app, create your playlist, and connect to any Archipelago slot (no gen required)!
Listen to randomly selected tracks based on:

- your check progress,
- items you recieved, and
- your room/area/map (for supported games).

**AURA** aims to be a _stateless_ tracker for any Archipelago game.
No data is stored on any server, not even Archipelago.
Even if you clear your cache, or use a different computer, as long as you connect to the same slot with the same playlist, you will have the same random mapping from rooms to audio tracks.

## Project Status

This project is still in early development!
Features such as Archipelago integration, randomization rules, and audio playback are being actively shaped.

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
