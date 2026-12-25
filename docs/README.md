# NOËL — Christmas Rush

> A retro Christmas-themed arcade runner by **Team SYNARCHY**.

NOËL — Christmas Rush is a browser-based arcade game built with **HTML, CSS and vanilla JavaScript**. Choose a winter world and a festive ride, dodge obstacles, collect peppermint, build combos and try to beat your personal best.

The project is designed to run directly in a modern browser. It does not require a package manager, build step, backend, account, external game framework or runtime network service.

**Play:** https://absolutekarthik.github.io/noel-christmas-rush/  
**Repository:** https://github.com/AbsoluteKarthik/noel-christmas-rush  
**Project presentation:** https://docs.google.com/presentation/d/1MryzS2q0BAXFhkD5OLBjko_I8YlPrEyX/edit?usp=sharing

---

## Contents

- [Features](#features)
- [Game modes](#game-modes)
- [Worlds and vehicles](#worlds-and-vehicles)
- [Controls](#controls)
- [Getting started](#getting-started)
- [Project structure](#project-structure)
- [How the game works](#how-the-game-works)
- [Challenge Duel](#challenge-duel)
- [Saving and privacy](#saving-and-privacy)
- [Technology](#technology)
- [Known limitations](#known-limitations)
- [Contributing](#contributing)
- [Team](#team)

## Features

- Three-lane arcade runner with keyboard, touch-button and swipe controls.
- Procedurally rendered Christmas scenery and game objects.
- Three selectable winter worlds and three cosmetic vehicles.
- Classic Rush and 60-second Time Attack modes.
- Three-life run system, obstacle collisions, peppermint collection and combo scoring.
- Local Hall of Fame with separate records for each arcade mode.
- Eight unlockable Christmas achievements.
- Local Duel for two players sharing one device.
- Offline Challenge Duel: share a course code and compare independently played attempts.
- Shareable result codes for Challenge Duel.
- Pause/resume, sound controls and a responsive mobile layout.
- Offline-friendly gameplay after the project files have loaded.

## Game modes

### Classic Rush

The standard endless arcade mode. Avoid obstacles, collect peppermint and survive for as long as possible. The run ends when all three lives are lost.

### Time Attack

A timed arcade mode with a **60-second** limit. Score as much as possible before the timer expires. It uses the same core movement, obstacle, collision and scoring systems as Classic Rush, with a separate leaderboard category and personal-best record.

### Local Duel

A pass-and-play mode for two players on **one device**.

1. Player 1 completes a run.
2. Pass the device to Player 2.
3. Player 2 completes a separate run using the same selected setup and rules.
4. The game compares the two results.

The courses are generated independently, so the two players are **not guaranteed to face the same obstacle sequence**.

### Challenge Duel

An offline, asynchronous challenge for players on separate devices.

1. One player generates a challenge code and shares it.
2. The other player enters that code.
3. Both players play the same seeded course independently.
4. Each player may make unlimited attempts using that code.
5. Players exchange result codes and compare their best attempts.

The ranking is based on **survival time first**, then distance, then score as tie-breakers. Challenge Duel uses Classic Rush rules and the world encoded in the challenge code.

Challenge codes identify the course; result codes carry a result and a typo-check checksum. Since there is no server or trusted online service, result codes are **not authenticated proof of a score**. Players share and compare them manually.

## Worlds and vehicles

### Worlds

- **Silent Village** — snowy rooftops and warm village scenery.
- **Midnight Sky** — a darker, star-lit winter route.
- **Aurora Peaks** — an alpine route beneath the aurora.

World selection changes the game's scenery. Challenge Duel codes also specify the world.

### Vehicles

- Santa's Sleigh
- Reindeer
- NOËL Express

Vehicles are cosmetic. They share the same gameplay handling and collision rules; choosing a different vehicle does not provide a gameplay advantage.

## Controls

| Action | Controls |
| --- | --- |
| Move left | `←`, `A`, on-screen left button, or swipe left |
| Move right | `→`, `D`, on-screen right button, or swipe right |
| Pause / resume | `Space` or the pause/resume button |
| Start | `Enter` from the home screen |

On touch devices, use the large on-screen left and right controls or swipe horizontally across the game area. The pause screen also provides a route back to the main menu.

## Getting started

### Run locally

No installation or build process is needed.

1. Clone the repository:

   ```bash
   git clone https://github.com/AbsoluteKarthik/noel-christmas-rush.git
   ```

2. Open the project folder:

   ```bash
   cd noel-christmas-rush
   ```

3. Open `index.html` in a modern web browser.

You can also download the repository and open `index.html` directly. The page loads `style.css` and `script.js` from the same folder.

### Play online

The game is published with GitHub Pages:

https://absolutekarthik.github.io/noel-christmas-rush/

## Project structure

The application is intentionally kept small and has three runtime source files:

```text
noel-christmas-rush/
├── index.html   # Page structure, menus, screens, controls and game canvases
├── style.css    # Visual design, layout, animation and responsive styling
├── script.js    # Game engine, rendering, input, modes and local game systems
└── docs/
    └── README.md  # Project documentation
```

### File responsibilities

| File | Responsibility |
| --- | --- |
| `index.html` | Defines the home screen, game screen, instructions, local duel, challenge lobby, result views, leaderboard, achievements and postcard interface. |
| `style.css` | Defines the Christmas arcade cabinet appearance, screen layouts, menus, HUD, controls, responsive behavior and visual effects. |
| `script.js` | Contains the game simulation, procedural drawing, input handling, state transitions, scoring, audio feedback, storage and supporting game systems. |
| `docs/README.md` | Explains the project, setup, gameplay and implementation at a high level. |

There is no separate assets directory in the current project. The main game artwork is drawn procedurally using Canvas and CSS; interface icons and decorative elements are implemented in the page markup and styles.

## How the game works

### Game loop

The core game is driven by a single animation loop. It uses a **fixed simulation step of 1/60 second** so gameplay updates are not directly tied to the display's refresh rate.

At a high level, a run follows this flow:

```text
Start run
   ↓
Reset run state
   ↓
Start animation loop
   ↓
Accumulate frame time
   ↓
Run fixed simulation updates
   ├── Read player movement
   ├── Update obstacles and collectibles
   ├── Check collisions
   ├── Update distance, score and combo
   └── Update timers and visual effects
   ↓
Render the current frame
   ↓
Continue until paused or the run ends
```

The frame-time accumulator is bounded to avoid large simulation jumps after a delayed frame or tab switch. Pause and resume are handled through the game-state system.

### Main engine areas

The main JavaScript file includes these important systems:

- **Configuration:** central gameplay constants such as canvas dimensions, lane count, lives, movement timing, obstacle cadence and scoring parameters.
- **Game state:** explicit states and allowed transitions for the home, playing, paused and game-over flow.
- **World and vehicle registries:** the selectable scenery themes and cosmetic player vehicles.
- **Fair obstacle generation:** obstacle waves are generated with safe-lane rules intended to preserve reachable routes.
- **Simulation and rendering:** fixed-step updates are kept separate from drawing the current scene.
- **Input:** keyboard, on-screen buttons and pointer/swipe handling.
- **Game systems:** leaderboard, achievements, local duel, challenge results and postcard sharing are connected through game events rather than expanding the public engine API.

The frozen `window.NOEL_ENGINE` interface exposes eight approved methods for starting, pausing, resuming, restarting, moving and ending a run, and changing screens.

## Challenge Duel

Challenge Duel uses a versioned course code. The current challenge code format is:

```text
NL-01-{SV|MS|AP}-{SEED}
```

- `NL` identifies a NOËL challenge.
- `01` is the challenge ruleset version.
- `SV`, `MS` and `AP` identify Silent Village, Midnight Sky and Aurora Peaks.
- `SEED` is an eight-character seed.

The seed drives the challenge's gameplay course generation. Each attempt resets the seeded simulation so players using the same supported code receive the same course sequence. Decorative effects use separate randomness and do not determine the challenge course.

A result code uses this format:

```text
NR-01-{SV|MS|AP}-{SEED}-{TICKS}-{DISTANCE}-{SCORE}-{CHECKSUM}
```

The result code stores the challenge identity and run metrics. Its checksum can help detect typing errors, but it is not a digital signature and cannot establish that a result was earned legitimately.

## Saving and privacy

NOËL does not use a game server or send gameplay records to a remote leaderboard. Supported progress is stored locally in the browser using `localStorage`.

Current storage keys:

| Key | Purpose |
| --- | --- |
| `noel.leaderboard.v1` | Local arcade leaderboard and mode-specific personal-best data |
| `noel.achievements.v1` | Achievement and ornament progress |
| `noel.challenge-results.v1` | Local Challenge Duel attempts and best results |
| `noel.sound.enabled.v1` | Sound preference |

This means saved records and achievements belong to the browser profile and device where they were created. They do not automatically sync between devices or browsers. Clearing site data may remove locally saved progress.

Challenge codes and result codes are copied or shared by the players themselves. The game does not provide automatic matchmaking, online accounts, a global leaderboard or server-side score verification.

## Technology

- HTML5
- CSS3
- Vanilla JavaScript (no framework)
- HTML Canvas 2D for game and procedural artwork
- Browser `requestAnimationFrame` for animation
- Browser `localStorage` for local persistence
- Browser Clipboard API when available, with manual-copy fallbacks in supported sharing flows

There is no package manager, compilation step, external game library, backend or runtime dependency on a CDN.

## Known limitations

- Leaderboard, achievements and saved challenge attempts are local to each browser profile.
- Local Duel requires players to share one device and uses independently generated courses.
- Challenge Duel requires players to exchange codes manually.
- Challenge result codes are not authenticated and cannot prevent fabricated results.
- Clipboard access depends on browser support and permissions; manual-copy fallbacks are provided where applicable.
- The repository currently has no separate automated test suite or build pipeline. Test the game in the target browsers and devices when making changes.

## Contributing

Keep changes focused and test the affected gameplay before proposing a pull request.

1. Create a branch from the latest `main`.
2. Make a focused change.
3. Open `index.html` locally and test the relevant flow.
4. Check the browser console for errors.
5. Test keyboard and touch behavior when controls or layout are affected.
6. Open a pull request describing the change and the checks performed.

Avoid introducing frameworks, external runtime dependencies or services without first discussing the impact on the project's lightweight, offline-friendly design.

## Team

**Team SYNARCHY**  

| Team member | Student ID |
| --- | --- |
| KARTHIK SWAMY | `2392608036` |
| Arnav Patel | `2392608166` |
| Sulaksh Parode | `2392608177` |
| Kalpit Kshirsagar | `2392608120` |

Project: **NOËL — Christmas Rush**  
Event: **B/STACK GAME-I-THON · Christmas Edition**

---

*Built with festive spirit, HTML, CSS and JavaScript. Have fun, and good luck beating your best run!*
