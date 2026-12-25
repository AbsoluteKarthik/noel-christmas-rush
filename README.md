# NOËL — Christmas Rush

**A festive, retro-inspired Christmas arcade game by Team SYNARCHY.**

NOËL — Christmas Rush is a browser-based, lane-switching arcade game. Guide your Christmas ride through winter routes, collect peppermints, avoid hazards, build combos, and chase your personal best. Play solo, compete with a friend on the same device, or share a seeded challenge with someone playing elsewhere.

<p align="center">
  <a href="https://absolutekarthik.github.io/noel-christmas-rush/"><strong>▶ Play NOËL — Christmas Rush</strong></a>
</p>

---

## Table of Contents

- [Project Overview](#project-overview)
- [Problem Statement](#problem-statement)
- [Features and Game Modes](#features-and-game-modes)
- [Controls and How to Play](#controls-and-how-to-play)
- [Challenge Duel](#challenge-duel)
- [Worlds and Vehicles](#worlds-and-vehicles)
- [Achievements and Hall of Fame](#achievements-and-hall-of-fame)
- [Technology Stack](#technology-stack)
- [Project Structure](#project-structure)
- [Run Locally](#run-locally)
- [Live Demo](#live-demo)
- [Game Architecture](#game-architecture)
- [Team and Contributions](#team-and-contributions)
- [Future Scope and Current Limitations](#future-scope-and-current-limitations)
- [Acknowledgements](#acknowledgements)

## Project Overview

NOËL turns the Christmas season into a compact arcade experience with a winter-themed visual style, responsive gameplay, and several ways to compete. The player moves between three lanes, collecting peppermint and avoiding incoming obstacles for as long as possible.

The project is a **static, client-side web game**. It runs in the browser without an account, server, database, or installation.

## Problem Statement

Many casual browser games offer a quick play session but little variety or replay value. A seasonal game can be more engaging when it combines an approachable control scheme with meaningful personal progression and friendly competition.

## Project Objective

Build an accessible Christmas-themed arcade game that:

- Is quick to understand and playable on desktop and touch devices.
- Offers distinct worlds, cosmetic rides, and more than one solo mode.
- Rewards skill through collectible combos, personal records, and achievements.
- Supports friendly, asynchronous competition without requiring a multiplayer server.
- Works as a lightweight static website that can be hosted on GitHub Pages.

## Features and Game Modes

### Core gameplay

- Three-lane movement with smooth visual transitions.
- Collectible peppermints, score tracking, and combo multipliers (up to ×8).
- Obstacles including ice barriers, wooden crates, and gift hazards.
- Lives, pause/resume, a gameplay HUD, and a game-over summary.
- Fair obstacle-wave generation that preserves reachable routes.
- Responsive canvas sizing and touch-friendly directional controls.
- Procedurally drawn game scenery, vehicles, particles, snow, and visual effects.

### Solo modes

| Mode | How it works |
| --- | --- |
| **Classic Rush** | Endless survival run with three lives and the standard scoring system. |
| **Time Attack** | A 60-second run. Score as much as possible before the timer expires. |

### Friendly competition

- **Local Duel:** Two players take turns completing independent runs on one device. The game compares their final scores.
- **Challenge Duel:** Players use a shared challenge code to play the same seeded course separately, then exchange result codes to compare their best runs. This is asynchronous code sharing, not live online multiplayer.

Other screens include an interactive How to Play practice, Hall of Fame, achievement tree, and a shareable Christmas postcard.

## Controls and How to Play

| Action | Keyboard | On-screen / touch |
| --- | --- | --- |
| Move left | `←` or `A` | Left button or swipe left on the game canvas |
| Move right | `→` or `D` | Right button or swipe right on the game canvas |
| Pause / resume | `Space`, `P`, or `Esc` | Pause and Resume buttons |
| Start from the home screen | `Enter` | Start Game button |

### Gameplay tips

1. Choose a game mode, world, and vehicle before starting.
2. Watch the three lanes and move early to avoid hazards.
3. Collect peppermints to increase your score and build a combo.
4. Avoid obstacles; collisions cost a life.
5. In Classic Rush, keep all three lives for as long as possible. In Time Attack, make every second count.
6. Pause whenever you need a break.

The game also includes a short guided practice in **How to Play**. On touch devices, use the left/right buttons or make a deliberate horizontal swipe across the game area.

## Challenge Duel

Challenge Duel is designed for two people who want to compare runs without being online at the same time.

### 1. Generate and share a challenge code

1. Open **Play with a Friend → Challenge Duel · Code**.
2. Choose one of the three supported worlds.
3. Generate a challenge code and share it with the other player.
4. The other player enters that exact code and starts the challenge.

Challenge codes follow this format:

```text
NL-01-SV-7KX92ABC
```

- `NL` identifies a NOËL challenge.
- `01` is the current challenge ruleset version.
- `SV`, `MS`, or `AP` identifies Silent Village, Midnight Sky, or Aurora Peaks.
- The final eight characters are the seed.

The example is illustrative; generate a code in the game to create a real challenge.

### 2. Seeded courses

A challenge code fixes the ruleset, world, and seed. The game converts the seed into a deterministic random-number stream for gameplay generation. With the same code and ruleset, players receive the same gameplay obstacle/collectible sequence. Decorative effects such as snow and particles use separate randomness and do not affect the seeded course.

Challenge Duel uses the canonical Classic Rush rules. The selected vehicle remains cosmetic and does not change handling, hitboxes, lives, scoring, or difficulty.

### 3. Unlimited attempts and saved best

Players can retry the same challenge as many times as they like. Each completed attempt is recorded locally, the best result is retained, and the most recent five attempts are shown in the history. The attempt counter is stored separately from that short history.

Challenge results are saved in the current browser's local storage. They are not uploaded or synchronized between devices.

### 4. Share and compare result codes

After a challenge run, the game creates a result code in this format:

```text
NR-01-SV-7KX92ABC-0000012C-000000C8-000003E8-ABCD
```

A result code contains the ruleset, world, seed, elapsed ticks, distance, score, and a checksum. The values above are an illustrative format only.

Copy your best result code and send it to the other player. Paste their code into the comparison field to compare the two saved results. The game checks the format, supported ruleset, metrics, and checksum before accepting it.

**Important:** Result codes are shareable text, not server-verified proof. The game compares the values encoded in the supplied code; it cannot independently verify that another player completed the run fairly.

## Worlds and Vehicles

### Worlds

Each world changes the scenery and color palette while keeping the gameplay rules consistent.

| World | Code | Description |
| --- | --- | --- |
| **Silent Village** | `SV` | Snowy village rooftops, warm windows, and quiet winter streets. |
| **Midnight Sky** | `MS` | A deep-blue night route above the clouds and beneath the stars. |
| **Aurora Peaks** | `AP` | Icy alpine scenery beneath glowing northern lights. |

### Vehicles

| Vehicle | Description |
| --- | --- |
| **Santa's Sleigh** | The classic Christmas ride and default vehicle. |
| **Reindeer** | A festive reindeer companion. |
| **NOËL Express** | A miniature holiday express train. |

Vehicles are cosmetic choices. All three share the same movement, collision dimensions, speed, lives, scoring, and difficulty so that vehicle selection does not create a gameplay advantage.

## Achievements and Hall of Fame

### Christmas Tree achievements

Progress is earned by completing valid runs. The current achievement set includes:

- **First Christmas** — complete your first valid run.
- **Peppermint Collector** — collect 25 peppermints across completed runs.
- **Christmas Traveller** — travel 1,000 cumulative in-game meters.
- **Combo Master** — reach the maximum ×8 combo.
- **Winter Explorer** — complete runs in all three worlds.
- **Garage Explorer** — complete runs with all three vehicles.
- **Personal Best** — beat an existing personal-best score.
- **Christmas Legend** — unlock every other achievement.

Unlocked achievements light ornaments on the Christmas Tree screen. The tree also includes selectable visual themes.

### Hall of Fame

The Hall of Fame stores player-submitted scores locally in the browser. Players can enter a name and save a completed score; the list can be filtered by game mode. Classic Rush and Time Attack records are handled separately.

This is a **device-local leaderboard**, not a global or shared leaderboard. Clearing browser storage or using another browser/device will not carry these records over.

## Technology Stack

| Technology | Purpose |
| --- | --- |
| **HTML5** | Page structure, menus, forms, and game screens. |
| **CSS3** | Responsive layout, arcade styling, transitions, and visual presentation. |
| **Vanilla JavaScript (ES6+)** | Game logic, input handling, state management, rendering, and progression systems. |
| **HTML Canvas 2D** | Real-time gameplay, procedural scenery, particles, and visual effects. |
| **Web APIs** | `requestAnimationFrame`, keyboard/pointer events, Web Crypto randomness, Clipboard API, and `localStorage`. |
| **GitHub Pages** | Static hosting for the live game. |

There is no framework, package manager, build step, backend service, or database required by the current project.

## Project Structure

The repository currently keeps the application intentionally small:

```text
noel-christmas-rush/
├── index.html   # Screens, menus, game canvas, controls, and UI elements
├── style.css    # Theme, responsive layout, animations, and component styling
├── script.js    # Game engine and supporting gameplay/progression systems
└── README.md    # Project documentation
```

The game artwork is primarily drawn procedurally in canvas and through CSS/inline SVG; the current repository does not include a separate screenshots or asset directory.

## Run Locally

No installation or build command is needed.

### Option 1: Open the HTML file

1. Clone or download the repository.
2. Open the project folder.
3. Open `index.html` in a modern browser.

### Option 2: Use a local HTTP server

Using Python:

```bash
python -m http.server 8000
```

Then visit:

```text
http://localhost:8000
```

You can also use the **Live Server** extension in Visual Studio Code. Keep `index.html`, `style.css`, and `script.js` in the same directory because the page loads the stylesheet and script using relative paths.

A modern browser with JavaScript and Canvas 2D support is recommended. Clipboard actions may require a secure context (HTTPS or localhost); if clipboard access is unavailable, the game displays a status message.

## Live Demo

<https://absolutekarthik.github.io/noel-christmas-rush/>

The demo is hosted using GitHub Pages from the repository.

## Game Architecture

The code is organized as a set of browser-side systems that communicate through a small game-engine interface and custom DOM events.

### 1. Markup and presentation

- `index.html` defines the home, gameplay, instructions, leaderboard, achievement, duel, challenge, and game-over screens.
- `style.css` owns the visual theme, responsive layout, buttons, overlays, and decorative effects.
- The game and home artwork are rendered at runtime; no external asset pipeline is required.

### 2. Core game engine

The core engine in `script.js` owns the authoritative gameplay state: current screen, run status, selected world and vehicle, player lane, entities, timers, and score.

A run follows this general flow:

```text
Start Game
   ↓
Reset run state and select rules
   ↓
Start animation loop
   ↓
Fixed-step simulation
   ├── Update player movement
   ├── Spawn/update obstacles
   ├── Spawn/update collectibles
   ├── Resolve collisions and scoring
   └── Update timers and difficulty
   ↓
Render canvas and HUD
   ↓
Complete run → emit game-over event
```

The simulation uses a fixed-step update driven by `requestAnimationFrame`, with a single-loop guard to prevent duplicate animation loops. A fairness-aware wave builder maintains reachable safe lanes. Rendering is separated from simulation updates.

### 3. Supporting systems

Supporting modules handle separate concerns rather than directly owning the core simulation:

- **Input controller:** keyboard, on-screen buttons, and horizontal canvas swipes.
- **World and vehicle registries:** configuration-driven scenery and cosmetic vehicle rendering.
- **Leaderboard:** listens for completed runs, validates and saves score entries, and renders the local Hall of Fame.
- **Achievement system:** consumes completed-run events and updates persistent achievement progress.
- **Local Duel controller:** manages the two-player turn sequence and compares independent run scores.
- **Challenge controller:** generates/parses challenge codes, configures seeded runs, stores attempts, creates result codes, and compares shared codes.
- **Postcard and presentation systems:** render a shareable postcard and the decorative home/achievement visuals.

The engine exposes a deliberately limited `window.NOEL_ENGINE` interface. Other systems coordinate with it through that interface and immutable custom events such as run-start and game-over events.

### 4. Local persistence

The current game uses versioned `localStorage` entries for local leaderboard records, achievements, challenge results, and sound preference. Data remains in the browser profile where it was created.

No user account, remote database, API server, cloud save, or network-based score validation is implemented.

## Team and Contributions

**Team SYNARCHY** is credited in the game's interface.

The repository history and in-code contribution notes identify the following contributors and areas of work:

| Contributor | Documented contribution |
| --- | --- |
| **Karthik Swamy** — [@AbsoluteKarthik](https://github.com/AbsoluteKarthik) | Repository owner and project integration; gameplay and project updates. |
| **Arnav Patel** | Lead gameplay engineering and procedural vehicle system (credited in the source). |
| **Sulaksh Avinash Parode** | Original vehicle-selection interface, integrated from PR #5 (credited in the source). |
| **XiaoArnav** — [@XiaoArnav](https://github.com/XiaoArnav) | UI and feature contributions including the How to Play experience, achievement presentation, and postcard improvements, as reflected in repository history. |

The table records contributions explicitly credited by the project; it is not intended as an exhaustive list of every pull request or review.

## Future Scope and Current Limitations

### Possible improvements

- Add optional online accounts and cloud-synchronized progression.
- Introduce a backend-backed global leaderboard with server-side score validation.
- Add real-time online multiplayer if a networking service is introduced.
- Expand the number of worlds, obstacles, seasonal events, and unlockable cosmetics.
- Add more accessibility options, language support, and configurable controls.
- Add automated browser tests for gameplay flows, challenge-code validation, and persistence.

### Current limitations

- Challenge Duel is asynchronous and code-based; it does not provide live online matchmaking or real-time multiplayer.
- Challenge result codes are not cryptographically signed or server-verified. The checksum detects accidental edits but does not prove a run's authenticity.
- Leaderboard, achievement, challenge, and sound-preference data are local to the browser/device.
- Local Duel requires two players to share the same device and take turns.
- The game requires a modern browser with JavaScript and Canvas 2D enabled.
- If browser storage is disabled or cleared, locally saved progress may be unavailable.

## Acknowledgements

- Thanks to everyone in **Team SYNARCHY** and the contributors who helped shape NOËL — Christmas Rush.
- Thanks to the open web platform and browser APIs that make a lightweight, install-free arcade game possible.
- Thanks to players who test the game, share challenge codes, and help improve the experience.

---

<p align="center">
  <strong>Collect peppermint. Dodge trouble. Beat your best.</strong><br>
  Made for the Christmas season by Team SYNARCHY.
</p>
