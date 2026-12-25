/*
 * NOËL — Judge / contributor quick map
 * -----------------------------------
 * Core tuning: CONFIG (canvas, fixed-step timing, lanes, lives, spawn cadence,
 * collision windows, scoring, combo limits, and bounded visual effects).
 * Content registries: WORLDS (scenery), VEHICLES (cosmetic rides), GAME_MODES
 * (Classic Rush / Time Attack), and CHALLENGE_RULESET_VERSION.
 * Simulation flow: startGame -> resetRunState -> startLoop/tick ->
 * updateFixed -> updatePlayer/updateObstacles/updateCollectibles -> endGame.
 * Fairness: buildFairWave + spawnObstacleWave; seeded challenge runs use the
 * challenge PRNG while decorative snow and particles retain separate randomness.
 * Controls: bindEvents, handleKeyDown/Up, moveLeft/moveRight,
 * bindDirectionalButton, and canvas swipe handlers.
 * Feedback: applyCandyPickup, applyObstacleHit, spawnBurst, render, updateHud.
 * Screens: showScreen and the explicit GAME_STATES / ALLOWED_TRANSITIONS map.
 * Public engine contract: frozen window.NOEL_ENGINE exposes exactly eight
 * approved methods; leaderboard, achievements, postcard, duel, and challenge
 * result systems consume immutable custom events outside that contract.
 * Persistence is local-only: leaderboard, achievements, challenge results,
 * and sound preference each use their own versioned localStorage key.
 */
(() => {
  "use strict";

  /* ==========================================================================
     NOËL — Christmas Rush | Phase A09: Original Procedural Vehicle System
     Author: Arnav Patel (Lead Gameplay Engineer)
     Scope:  Frozen VEHICLES registry matching PR #5 radio identifiers:
             santas-sleigh (default), reindeer, and noel-express.
             Purely cosmetic procedural pixel-art sprites & trails;
             100% shared lane speed, collision hitbox, lives, scoring,
             and difficulty curve for fair leaderboards.
     ========================================================================== */

  // --------------------------------------------------------------------------
  // 1. CENTRAL CONFIGURATION (Tunable constants for judges & teammates)
  // --------------------------------------------------------------------------
  const SOUND_STORAGE_KEY = "noel.sound.enabled.v1";
  let audioContext = null;
  let soundOn = true;
  try {
    const storedSound = window.localStorage.getItem(SOUND_STORAGE_KEY);
    if (storedSound === "false") soundOn = false;
  } catch (_) {
    // Sound remains enabled by default when browser storage is unavailable.
  }

  const GAME_STATES = Object.freeze({
    HOME: "HOME",
    PLAYING: "PLAYING",
    PAUSED: "PAUSED",
    GAME_OVER: "GAME_OVER",
  });

  // Documented transition table: current state -> allowed next states
  const ALLOWED_TRANSITIONS = Object.freeze({
    [GAME_STATES.HOME]: [GAME_STATES.PLAYING],
    [GAME_STATES.PLAYING]: [GAME_STATES.PAUSED, GAME_STATES.GAME_OVER, GAME_STATES.HOME, GAME_STATES.PLAYING],
    [GAME_STATES.PAUSED]: [GAME_STATES.PLAYING, GAME_STATES.HOME, GAME_STATES.GAME_OVER],
    [GAME_STATES.GAME_OVER]: [GAME_STATES.PLAYING, GAME_STATES.HOME],
  });

  const CONFIG = Object.freeze({
    // Logical 4:3 coordinate system (matches index.html <canvas width="800" height="600">)
    CANVAS_WIDTH: 800,
    CANVAS_HEIGHT: 600,
    MAX_DPR: 2, // Bound high-DPI backing store for mobile GPU safety
    HORIZON_Y: 252, // 0.42 * 600
    TRACK_TOP_HALF_W: 100,
    TRACK_BOTTOM_HALF_W: 310,
    TRACK_BOTTOM_Y: 600,
    PLAYER_Z: 0.9,

    // Bounded fixed-step timing (prevents refresh-rate drift & tab-switch jumps)
    FIXED_STEP_SECONDS: 1 / 60,
    MAX_DELTA_SECONDS: 0.05,
    MAX_STEPS_PER_FRAME: 5,

    // Player & lane defaults
    LANE_COUNT: 3,
    DEFAULT_LANE: 1, // 0 = left, 1 = center, 2 = right
    LANE_SWITCH_SECONDS: 0.11, // Smooth visual slide duration
    TILT_MAX_RADIANS: 0.18, // Subtle lean during lane switch
    SWIPE_THRESHOLD_PX: 28, // Minimum horizontal drag for swipe
    MAX_LIVES: 3,
    INVULN_SECONDS: 1.2, // Damage immunity after losing a life
    HIT_FLASH_SECONDS: 0.25,
    SCORE_DIGITS: 6,

    // Obstacles, fairness & swept logical collision (A03–A04)
    BASE_SPEED: 0.48, // z-units/sec (~2.08s horizon -> sleigh)
    MAX_SPEED: 1.15, // z-units/sec (strictly capped peak difficulty)
    RAMP_SECONDS: 90, // Smooth ramp duration to MAX_SPEED
    GRACE_SECONDS: 1.8, // Obstacle-free welcome window at start of run
    SPAWN_INTERVAL_SECONDS: 1.35, // Opening wave cadence
    SPAWN_INTERVAL_MIN: 0.62, // Minimum late-game wave cadence (bounded by reaction floor)
    MIN_REACTION_SECONDS: 0.55, // Minimum reaction margin before a wave arrives
    DOUBLE_BLOCK_START_SEC: 15, // Allow 2-lane gates only after warm-up
    DESPAWN_Z: 1.18,
    MAX_OBSTACLES: 16,
    OBSTACLE_HIT_Z: 0.065, // Forgiving depth collision half-window
    OBSTACLE_HIT_LANE: 0.36, // Forgiving lane collision half-width

    // Collectibles, scoring & combo model (A04)
    METERS_PER_Z_UNIT: 28, // Logical distance conversion (~13.4 m/s -> 32.2 m/s)
    SCORE_PER_METER: 1, // Passive survival points per meter
    CANDY_POINTS: 100, // Base points per peppermint (multiplied by combo)
    COMBO_MAX: 8, // Strict multiplier ceiling
    COMBO_WINDOW_SEC: 4.5, // Seconds before combo resets without pickup
    CANDY_HIT_Z: 0.095, // Generous depth pickup half-window
    CANDY_HIT_LANE: 0.48, // Generous lane pickup half-width
    MAX_COLLECTIBLES: 24,
    MAX_POPUPS: 12,
    POPUP_SECONDS: 0.85,

    // Bounded snow, burst particles & camera feedback (A05)
    SNOW_COUNT: 42,
    MAX_BURSTS: 40,
    SHAKE_SECONDS: 0.22,
    SHAKE_MAX_PX: 6,
    SIDE_PROP_PAIRS: 6,

    // Approved NOËL 1990s retro Christmas palette
    COLORS: Object.freeze({
      midnight: "#0D1C2B",
      evergreen: "#102B25",
      cranberry: "#A52235",
      ivory: "#F5EDD9",
      gold: "#D9B675",
      skyTop: "#061420",
      skyMid: "#0D1C2B",
      skyBottom: "#17423B",
      snowGround: "#DCE8DC",
      snowShade: "#C1D3C7",
      snowTrack: "#F2F4EC",
      trackCenter: "#F9FAF4",
      trackEdge: "#8E754B",
      laneDash: "#AFC2B4",
      mountainBack: "#1F4350",
      mountainFront: "#1A443C",
      pineDark: "#0E2D24",
      pineMid: "#1B4A3A",
      pineSnow: "#EEF4EC",
      cottageWall: "#5A3A2E",
      cottageRoof: "#3B241E",
      windowGlow: "#F8D57E",
      moon: "#F5E8B9",
      moonHalo: "rgba(245, 232, 185, 0.14)",
      iceMain: "#8BD3E6",
      iceHighlight: "#DFF6FC",
      iceEdge: "#3C7D96",
      woodMain: "#8B5A2B",
      woodDark: "#5A3718",
      woodSnow: "#F5EDD9",
      giftMain: "#A52235",
      giftRibbon: "#D9B675",
      giftShadow: "#5E121D",
    }),
  });

  // Shared arcade mode registry. Time Attack changes only the run duration;
  // movement, collision, scoring, lives and difficulty remain the canonical rules.
  const GAME_MODES = Object.freeze({
    "classic-rush": Object.freeze({
      id: "classic-rush",
      label: "CLASSIC RUSH",
      durationSeconds: null,
    }),
    "time-attack": Object.freeze({
      id: "time-attack",
      label: "TIME ATTACK",
      durationSeconds: 60,
    }),
  });
  const DEFAULT_GAME_MODE_ID = "classic-rush";

  // Challenge ruleset 01 is intentionally versioned. Changes to seeded course
  // generation or survival rules must use a new challenge ruleset version.
  const CHALLENGE_RULESET_VERSION = 1;
  const CHALLENGE_SEED_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

  function hashChallengeSeed(seedCode) {
    if (typeof seedCode !== "string" || seedCode.length !== 8) return null;
    for (let i = 0; i < seedCode.length; i += 1) {
      if (!CHALLENGE_SEED_ALPHABET.includes(seedCode[i])) return null;
    }
    let hash = 0x811c9dc5;
    for (let i = 0; i < seedCode.length; i += 1) {
      hash ^= seedCode.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return hash >>> 0;
  }

  // Mulberry32: small, deterministic and identical across supported browsers.
  // This stream is reserved for gameplay generation; cosmetic randomness never
  // reads from it, so snow/particles cannot shift the challenge obstacle course.
  function createSeededRandom(seed) {
    let value = seed >>> 0;
    return function seededRandom() {
      value = (value + 0x6D2B79F5) >>> 0;
      let mixed = value;
      mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
      mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
  }

  function normalizeChallengeConfig(detail) {
    if (!detail || detail.rulesetVersion !== CHALLENGE_RULESET_VERSION) return null;
    const worldId = resolveWorldId(detail.worldId);
    if (worldId !== detail.worldId) return null;
    const seedCode = typeof detail.seedCode === "string" ? detail.seedCode.toUpperCase() : "";
    const seed = hashChallengeSeed(seedCode);
    if (seed === null) return null;
    return Object.freeze({
      rulesetVersion: CHALLENGE_RULESET_VERSION,
      worldId,
      seedCode,
      seed,
    });
  }

  // Configuration-driven worlds (shared render pipeline, identical physics & scoring)
  const DEFAULT_WORLD_ID = "silent-village";
  const WORLDS = Object.freeze({
    "silent-village": Object.freeze({
      id: "silent-village",
      eyebrow: "WORLD 01",
      name: "SILENT VILLAGE",
      skyTop: "#061420",
      skyMid: "#0D1C2B",
      skyBottom: "#17423B",
      mountainBack: "#1F4350",
      mountainFront: "#1A443C",
      ground: "#DCE8DC",
      groundShade: "#C1D3C7",
      track: "#F2F4EC",
      trackCenter: "#F9FAF4",
      trackEdge: "#8E754B",
      laneDash: "#AFC2B4",
      moon: "#F5E8B9",
      moonHalo: "rgba(245, 232, 185, 0.14)",
      snowColor: "#F5EDD9",
      markerPrimary: "#A52235",
      markerSecondary: "#F5EDD9",
      theme: "village",
    }),
    "midnight-sky": Object.freeze({
      id: "midnight-sky",
      eyebrow: "WORLD 02",
      name: "MIDNIGHT SKY",
      skyTop: "#040A1E",
      skyMid: "#0D1B44",
      skyBottom: "#1E3A6E",
      mountainBack: "#182D57",
      mountainFront: "#263F6E",
      ground: "#B7C9E6",
      groundShade: "#94ADD6",
      track: "#DCE6F5",
      trackCenter: "#EEF3FC",
      trackEdge: "#D9B675",
      laneDash: "#8BA3CC",
      moon: "#FFF3CE",
      moonHalo: "rgba(217, 232, 255, 0.22)",
      snowColor: "#EBF2FF",
      markerPrimary: "#D9B675",
      markerSecondary: "#EEF3FC",
      theme: "sky",
    }),
    "aurora-peaks": Object.freeze({
      id: "aurora-peaks",
      eyebrow: "WORLD 03",
      name: "AURORA PEAKS",
      skyTop: "#04161D",
      skyMid: "#0A2B36",
      skyBottom: "#164A4B",
      mountainBack: "#1A4B5C",
      mountainFront: "#1F5753",
      ground: "#CFE6EA",
      groundShade: "#A9CFD6",
      track: "#EAF6F7",
      trackCenter: "#F6FCFC",
      trackEdge: "#499BA0",
      laneDash: "#85BFC2",
      moon: "#E6FAEF",
      moonHalo: "rgba(96, 224, 184, 0.20)",
      snowColor: "#E3FAFC",
      markerPrimary: "#2FA89B",
      markerSecondary: "#E3FAFC",
      theme: "aurora",
    }),
  });

  // Cosmetic vehicle registry (identical hitbox, handling, scoring & difficulty)
  const DEFAULT_VEHICLE_ID = "santas-sleigh";
  const VEHICLES = Object.freeze({
    "santas-sleigh": Object.freeze({
      id: "santas-sleigh",
      name: "SANTA'S SLEIGH",
      primaryColor: "#A52235",
      accentColor: "#D9B675",
      trailColor: "#D9B675",
    }),
    "reindeer": Object.freeze({
      id: "reindeer",
      name: "REINDEER",
      primaryColor: "#7C4B2A",
      accentColor: "#A52235",
      trailColor: "#F5EDD9",
    }),
    "noel-express": Object.freeze({
      id: "noel-express",
      name: "NOËL EXPRESS",
      primaryColor: "#102B25",
      accentColor: "#D9B675",
      trailColor: "#EBF2F0",
    }),
  });

  // Shared logical obstacle entity definitions
  const OBSTACLE_TYPES = Object.freeze([
    "ice-barrier",
    "wooden-crate",
    "gift-hazard",
  ]);

  const SCREEN_IDS = Object.freeze([
    "home-screen",
    "challenge-lobby-screen",
    "local-duel-lobby",
    "duel-results-screen",
    "game-screen",
    "instructions-screen",
    "leaderboard-screen",
    "game-over-screen",
    "achievement-screen",
  ]);

  // Required contract element IDs (verified against origin/main index.html)
  const REQUIRED_DOM_IDS = Object.freeze([
    ...SCREEN_IDS,
    "game-canvas",
    "pause-overlay",
    "play-button",
    "local-duel-button",
    "challenge-duel-button",
    "challenge-world-select",
    "challenge-generated-code",
    "challenge-generate-button",
    "challenge-copy-button",
    "challenge-entry-code",
    "challenge-start-button",
    "challenge-lobby-back-button",
    "challenge-status",
    "duel-start-button",
    "duel-lobby-back-button",
    "duel-next-button",
    "duel-rematch-button",
    "duel-home-button",
    "duel-run-result",
    "arcade-score-entry",
    "pause-button",
    "resume-button",
    "pause-home-button",
    "pause-sound-button",
    "restart-button",
    "home-button",
    "leaderboard-button",
    "leaderboard-back-button",
    "instructions-button",
    "instructions-back-button",
    "left-button",
    "right-button",
    "score-value",
    "combo-value",
    "best-score-value",
    "final-score-value",
  ]);

  // Optional HUD IDs introduced by merged PR #1 (supported gracefully if present)
  const OPTIONAL_DOM_IDS = Object.freeze([
    "lives-value",
    "time-value",
    "mode-label",
    "time-label",
    "record-chase",
    "record-target",
    "record-progress",
    "run-summary",
    "run-candies",
    "run-combo",
  ]);

  // --------------------------------------------------------------------------
  // 2. EXPLICIT CENTRAL GAME STATE (Single source of truth)
  // --------------------------------------------------------------------------
  const state = {
    initialized: false,
    status: GAME_STATES.HOME,
    challenge: {
      config: null,
      random: null,
    },
    screen: "home-screen",
    worldId: DEFAULT_WORLD_ID, // Locked for the duration of an active run
    vehicleId: DEFAULT_VEHICLE_ID, // Cosmetic ride locked for the active run

    // Player state
    player: {
      laneIndex: CONFIG.DEFAULT_LANE,
      visualLane: CONFIG.DEFAULT_LANE,
      tilt: 0,
      invulnTimer: 0,
      hitFlashTimer: 0,
      shakeTimer: 0,
    },

    // Active entity collections (bounded & cleaned each step)
    entities: {
      nextObstacleId: 1,
      nextCollectibleId: 1,
      obstacles: [],
      collectibles: [],
      particles: [],
      bursts: [],
      snowflakes: [],
    },

    // Accessibility & responsive display state (updated only on change)
    reducedMotion: false,
    display: {
      dpr: 1,
      backingWidth: CONFIG.CANVAS_WIDTH,
      backingHeight: CONFIG.CANVAS_HEIGHT,
      resizeCount: 0,
    },

    // Spawner fairness state (ensures reachable safe path across waves)
    spawner: {
      timer: CONFIG.GRACE_SECONDS,
      graceCandyTimer: 0.45,
      speed: CONFIG.BASE_SPEED,
      lastSafeLanes: [0, 1, 2],
      waveCount: 0,
    },

    // Timing & single-loop guard
    timing: {
      rafId: null,
      lastTimestamp: 0,
      accumulator: 0,
      elapsedSeconds: 0,
      stepCount: 0,
    },

    // Input-state foundation (active pointer guards prevent multi-touch doubles)
    input: {
      leftHeld: false,
      rightHeld: false,
      activePointerId: null,
      swipeStartX: 0,
      swipeStartY: 0,
      swipeTriggered: false,
    },

    // Run metadata (runtime only; persistence owned by Karthik)
    run: {
      counter: 0,
      mode: "arcade",
      gameMode: DEFAULT_GAME_MODE_ID,
      activeRunId: null,
      gameOverDispatched: false,
      score: 0,
      bestScore: 0,
      timeAttackBest: 0,
      combo: 1,
      bestCombo: 1,
      comboTimer: 0,
      comboResetCount: 0,
      lives: CONFIG.MAX_LIVES,
      distance: 0,
      candies: 0,
      challenge: null,
    },
  };

  // Cached DOM references, Canvas 2D context & in-memory static backdrop surface
  const dom = Object.create(null);
  let ctx = null;
  let backdropCache = null;
  let cachedWorldId = null;
  const TREE_TIERS = Object.freeze([
    Object.freeze({ w: 54, h: 24, y: 12 }),
    Object.freeze({ w: 42, h: 22, y: 30 }),
    Object.freeze({ w: 28, h: 20, y: 46 }),
  ]);
  const renderSortItems = [];

  function resolveWorldId(candidate) {
    if (typeof candidate === "string" && Object.prototype.hasOwnProperty.call(WORLDS, candidate)) {
      return candidate;
    }
    return DEFAULT_WORLD_ID;
  }

  function getActiveWorld() {
    return WORLDS[resolveWorldId(state.worldId)];
  }

  function readSelectedWorldId() {
    if (typeof document.querySelector !== "function") {
      return DEFAULT_WORLD_ID;
    }
    const checked = document.querySelector('input[name="selected-world"]:checked');
    return resolveWorldId(checked && checked.value);
  }

  function resolveGameModeId(candidate) {
    return typeof candidate === "string" && Object.prototype.hasOwnProperty.call(GAME_MODES, candidate)
      ? candidate
      : DEFAULT_GAME_MODE_ID;
  }

  function readSelectedGameModeId() {
    if (typeof document.querySelector !== "function") return DEFAULT_GAME_MODE_ID;
    const checked = document.querySelector('input[name="selected-mode"]:checked');
    return resolveGameModeId(checked && checked.value);
  }

  function getActiveGameMode() {
    return GAME_MODES[resolveGameModeId(state.run.gameMode)];
  }

  function resolveVehicleId(candidate) {
    if (typeof candidate === "string" && Object.prototype.hasOwnProperty.call(VEHICLES, candidate)) {
      return candidate;
    }
    return DEFAULT_VEHICLE_ID;
  }

  function getActiveVehicle() {
    return VEHICLES[resolveVehicleId(state.vehicleId)];
  }

  function readSelectedVehicleId() {
    if (typeof document.querySelector !== "function") {
      return DEFAULT_VEHICLE_ID;
    }
    const checked = document.querySelector('input[name="selected-vehicle"]:checked');
    return resolveVehicleId(checked && checked.value);
  }

  function updateWorldHeading() {
    if (typeof document.querySelector !== "function") return;
    const world = getActiveWorld();
    const eyebrow = document.querySelector(".game-heading .eyebrow");
    const title = document.querySelector(".game-heading h2");
    if (eyebrow) eyebrow.textContent = world.eyebrow;
    if (title) title.textContent = world.name;
  }

  function detectReducedMotion() {
    if (typeof window.matchMedia !== "function") return false;
    try {
      return Boolean(window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    } catch (_) {
      return false;
    }
  }

  // --------------------------------------------------------------------------
  // 3. LOGICAL COORDINATE SYSTEM (Pseudo-3D Track Projection)
  // --------------------------------------------------------------------------
  function project(laneFloat, z) {
    const safeZ = Math.max(0, z);
    const perspective = Math.pow(safeZ, 1.65);
    const centerX = CONFIG.CANVAS_WIDTH / 2;
    const halfW =
      CONFIG.TRACK_TOP_HALF_W +
      perspective * (CONFIG.TRACK_BOTTOM_HALF_W - CONFIG.TRACK_TOP_HALF_W);
    const y =
      CONFIG.HORIZON_Y +
      perspective * (CONFIG.TRACK_BOTTOM_Y - CONFIG.HORIZON_Y);
    const laneOffset = (laneFloat - 1) * ((halfW * 2) / CONFIG.LANE_COUNT);
    const x = centerX + laneOffset;
    const scale = 0.24 + perspective * 0.76;
    return { x, y, scale, halfW };
  }

  // --------------------------------------------------------------------------
  // 4. DOM VALIDATION & CACHING (No silent invented IDs)
  // --------------------------------------------------------------------------
  function cacheAndValidateDom() {
    const missing = [];
    const allIds = [...REQUIRED_DOM_IDS, ...OPTIONAL_DOM_IDS];

    for (let i = 0; i < allIds.length; i += 1) {
      const id = allIds[i];
      const element = document.getElementById(id);
      dom[id] = element;
      if (!element && REQUIRED_DOM_IDS.includes(id)) {
        missing.push(id);
      }
    }

    if (missing.length > 0 && typeof console !== "undefined" && typeof console.warn === "function") {
      console.warn(
        "[NOËL Engine] Missing required DOM element IDs:",
        missing.join(", ")
      );
    }

    return missing;
  }

  function getEffectiveDpr() {
    const raw = Number(window.devicePixelRatio);
    if (!Number.isFinite(raw) || raw <= 0) return 1;
    return Math.min(Math.max(raw, 1), CONFIG.MAX_DPR);
  }

  function syncCanvasResolution() {
    const canvas = dom["game-canvas"];
    if (!canvas || typeof canvas.getContext !== "function") {
      ctx = null;
      return false;
    }

    const dpr = getEffectiveDpr();
    const targetW = Math.round(CONFIG.CANVAS_WIDTH * dpr);
    const targetH = Math.round(CONFIG.CANVAS_HEIGHT * dpr);

    // Never reallocate canvas backing store unless DPR or logical size changed
    const needsResize =
      !ctx ||
      canvas.width !== targetW ||
      canvas.height !== targetH ||
      state.display.dpr !== dpr;

    if (needsResize) {
      canvas.width = targetW;
      canvas.height = targetH;
      state.display.dpr = dpr;
      state.display.backingWidth = targetW;
      state.display.backingHeight = targetH;
      state.display.resizeCount += 1;

      ctx = canvas.getContext("2d");
      if (ctx) {
        if (typeof ctx.setTransform === "function") {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        }
        ctx.imageSmoothingEnabled = false;
      }
    }

    return Boolean(ctx);
  }

  function initCanvas() {
    return syncCanvasResolution();
  }

  function clientToLogicalPoint(clientX, clientY) {
    const canvas = dom["game-canvas"];
    if (!canvas || typeof canvas.getBoundingClientRect !== "function") {
      return { x: clientX, y: clientY, rectWidth: CONFIG.CANVAS_WIDTH, rectHeight: CONFIG.CANVAS_HEIGHT };
    }
    const rect = canvas.getBoundingClientRect();
    const rectW = rect && rect.width > 0 ? rect.width : CONFIG.CANVAS_WIDTH;
    const rectH = rect && rect.height > 0 ? rect.height : CONFIG.CANVAS_HEIGHT;
    const rectL = rect && Number.isFinite(rect.left) ? rect.left : 0;
    const rectT = rect && Number.isFinite(rect.top) ? rect.top : 0;
    return {
      x: ((clientX - rectL) / rectW) * CONFIG.CANVAS_WIDTH,
      y: ((clientY - rectT) / rectH) * CONFIG.CANVAS_HEIGHT,
      rectWidth: rectW,
      rectHeight: rectH,
    };
  }

  function computeEffectiveSwipeThreshold(rectWidth) {
    if (!Number.isFinite(rectWidth) || rectWidth <= 0) {
      return CONFIG.SWIPE_THRESHOLD_PX;
    }
    // Scale gracefully on narrow 320px phones (never below 18px, never above 28px)
    return Math.max(18, Math.min(CONFIG.SWIPE_THRESHOLD_PX, rectWidth * 0.08));
  }

  function formatScore(value) {
    const safeValue = Math.max(0, Math.floor(Number(value) || 0));
    return String(safeValue).padStart(CONFIG.SCORE_DIGITS, "0");
  }

  function formatLives(lives) {
    const clamped = Math.max(0, Math.min(CONFIG.MAX_LIVES, Math.floor(lives)));
    if (clamped === 0) return "—";
    return Array(clamped).fill("♥").join(" ");
  }

  function generateRunId() {
    state.run.counter += 1;
    const rand = Math.floor(Math.random() * 0xffff)
      .toString(16)
      .padStart(4, "0");
    return "run-" + Date.now() + "-" + state.run.counter + "-" + rand;
  }

  function handleBestScoreSync(event) {
    const incoming = Number(event && event.detail && event.detail.bestScore);
    if (Number.isFinite(incoming) && incoming > state.run.bestScore) {
      state.run.bestScore = Math.floor(incoming);
      updateHud();
    }
  }

  function handleTimeAttackBestSync(event) {
    const incoming = Number(event && event.detail && event.detail.bestScore);
    if (Number.isFinite(incoming) && incoming > state.run.timeAttackBest) {
      state.run.timeAttackBest = Math.floor(incoming);
      updateHud();
    }
  }

  // Avoid redundant text writes on every animation frame.
  function setHudText(id, value) {
    const element = dom[id];
    const text = String(value);
    if (element && element.textContent !== text) element.textContent = text;
  }

  function updateHud() {
    setHudText("score-value", formatScore(state.run.score));
    const displayedBest = state.run.gameMode === "time-attack"
      ? state.run.timeAttackBest
      : state.run.bestScore;
    setHudText("best-score-value", formatScore(displayedBest));
    setHudText("combo-value", "×" + state.run.combo);
    setHudText("lives-value", formatLives(state.run.lives));
    const mode = getActiveGameMode();
    const timeValue = mode.durationSeconds === null
      ? Math.floor(state.timing.elapsedSeconds)
      : Math.max(0, Math.ceil(mode.durationSeconds - state.timing.elapsedSeconds));
    setHudText("time-value", String(timeValue).padStart(2, "0"));
    setHudText("time-label", mode.durationSeconds === null ? "TIME" : "TIME LEFT");
    setHudText("mode-label", state.run.mode === "challenge-duel"
      ? "CHALLENGE DUEL · CLASSIC RUSH"
      : mode.durationSeconds === null
        ? "CLASSIC RUSH · ENDLESS"
        : "TIME ATTACK · 60 SECONDS");
    setHudText("final-score-value", formatScore(state.run.score));
    const chase = dom["record-chase"];
    const progress = dom["record-progress"];
    const isArcade = state.run.mode === "arcade";
    if (chase) chase.hidden = !isArcade;
    if (isArcade && progress) {
      const target = displayedBest > 0 ? displayedBest + 1 : 100;
      const value = Math.min(target, Math.floor(state.run.score));
      if (progress.max !== target) progress.max = target;
      if (progress.value !== value) progress.value = value;
      setHudText("record-target", state.run.score >= target
        ? (displayedBest > 0 ? "RECORD BEATEN!" : "FIRST TARGET REACHED!")
        : (displayedBest > 0 ? "NEXT BEST: " : "FIRST TARGET: ") + formatScore(target));
    }
  }

  // --------------------------------------------------------------------------
  // 5. STATE TRANSITION GUARD & SCREEN NAVIGATION
  // --------------------------------------------------------------------------
  function transitionTo(nextStatus) {
    const allowed = ALLOWED_TRANSITIONS[state.status] || [];
    if (!allowed.includes(nextStatus)) {
      return false;
    }
    state.status = nextStatus;
    return true;
  }

  function showScreen(screenId) {
    if (!SCREEN_IDS.includes(screenId)) {
      return false;
    }

    for (let i = 0; i < SCREEN_IDS.length; i += 1) {
      const id = SCREEN_IDS[i];
      if (dom[id]) {
        dom[id].hidden = id !== screenId;
      }
    }

    if (screenId !== "game-screen" && dom["pause-overlay"]) {
      dom["pause-overlay"].hidden = true;
    }

    state.screen = screenId;
    document.body.classList.toggle("is-arcade", screenId === "game-screen");
    return true;
  }

  // --------------------------------------------------------------------------
  // 6. MINIMAL SNOW BACKDROP & RENDERING FOUNDATION (Full art in A05)
  // --------------------------------------------------------------------------
  function initSnowflakes() {
    state.entities.snowflakes = [];
    for (let i = 0; i < CONFIG.SNOW_COUNT; i += 1) {
      state.entities.snowflakes.push({
        x: (i * 73) % CONFIG.CANVAS_WIDTH,
        y: (i * 97) % CONFIG.CANVAS_HEIGHT,
        size: i % 3 === 0 ? 4 : 2,
        speed: 32 + (i % 5) * 14,
        drift: (i % 2 === 0 ? 1 : -1) * (6 + (i % 4) * 3),
      });
    }
  }

  function updateSnow(dt) {
    const flakes = state.entities.snowflakes;
    for (let i = 0; i < flakes.length; i += 1) {
      const flake = flakes[i];
      flake.y += flake.speed * dt;
      flake.x += flake.drift * dt;

      if (flake.y > CONFIG.CANVAS_HEIGHT) {
        flake.y = -flake.size;
        flake.x = (flake.x + 137) % CONFIG.CANVAS_WIDTH;
      }
      if (flake.x < 0) flake.x += CONFIG.CANVAS_WIDTH;
      if (flake.x >= CONFIG.CANVAS_WIDTH) flake.x -= CONFIG.CANVAS_WIDTH;
    }
  }

  function createObstacle(lane, type) {
    const id = state.entities.nextObstacleId;
    state.entities.nextObstacleId += 1;
    return {
      id,
      type,
      lane,
      z: 0,
      prevZ: 0,
      collided: false,
      status: "active", // "active" | "hit" | "passed"
    };
  }

  function pickObstacleType(waveSeed) {
    const index = Math.abs(Math.floor(waveSeed)) % OBSTACLE_TYPES.length;
    return OBSTACLE_TYPES[index];
  }

  function computeSpeedForElapsed(elapsedSeconds) {
    const safeElapsed = Math.max(0, Number(elapsedSeconds) || 0);
    const progress = Math.min(1, safeElapsed / CONFIG.RAMP_SECONDS);
    return CONFIG.BASE_SPEED + (CONFIG.MAX_SPEED - CONFIG.BASE_SPEED) * progress;
  }

  function computeMinWaveInterval(speed) {
    const safeSpeed = Math.max(speed, CONFIG.BASE_SPEED);
    const progress = Math.min(
      1,
      (safeSpeed - CONFIG.BASE_SPEED) / Math.max(CONFIG.MAX_SPEED - CONFIG.BASE_SPEED, 0.01)
    );
    const targetInterval =
      CONFIG.SPAWN_INTERVAL_SECONDS -
      (CONFIG.SPAWN_INTERVAL_SECONDS - CONFIG.SPAWN_INTERVAL_MIN) * progress;
    // Always preserve reaction floor (single lane switch + human reaction margin)
    const safeReaction = CONFIG.MIN_REACTION_SECONDS + CONFIG.LANE_SWITCH_SECONDS;
    return Math.max(CONFIG.SPAWN_INTERVAL_MIN, safeReaction, targetInterval);
  }

  function buildFairWave(elapsedSeconds, speed, lastSafeLanes, randomFn) {
    const rng = typeof randomFn === "function" ? randomFn : Math.random;
    const allLanes = [0, 1, 2];

    // Pick a guaranteed safe lane reachable from the previous wave's safe lanes
    const prevSafePool =
      Array.isArray(lastSafeLanes) && lastSafeLanes.length > 0
        ? lastSafeLanes
        : allLanes;
    const minInterval = computeMinWaveInterval(speed);
    const maxShiftSteps = minInterval >= CONFIG.MIN_REACTION_SECONDS + CONFIG.LANE_SWITCH_SECONDS * 2.2 ? 2 : 1;

    // A player may finish in any lane that was safe in the previous wave.
    // Choose the guaranteed lane from the intersection reachable from every
    // previous safe lane, not merely from one of them.
    const reachableCandidates = allLanes.filter((lane) =>
      prevSafePool.every((prev) => Math.abs(lane - prev) <= maxShiftSteps)
    );
    const safePool = reachableCandidates.length > 0 ? reachableCandidates : allLanes;
    const guaranteedSafeLane = safePool[Math.floor(rng() * safePool.length) % safePool.length];

    // Unlock double-lane gates only after warm-up; always keep >= 1 safe lane
    const allowDoubleBlock = elapsedSeconds >= CONFIG.DOUBLE_BLOCK_START_SEC;
    const blockCount = allowDoubleBlock && rng() < 0.45 ? 2 : 1;

    const candidateBlocked = allLanes.filter((lane) => lane !== guaranteedSafeLane);
    const blockedLanes = [];
    while (blockedLanes.length < blockCount && candidateBlocked.length > 0) {
      const pickIdx = Math.floor(rng() * candidateBlocked.length) % candidateBlocked.length;
      blockedLanes.push(candidateBlocked.splice(pickIdx, 1)[0]);
    }

    const safeLanes = allLanes.filter((lane) => !blockedLanes.includes(lane));
    return { blockedLanes, safeLanes };
  }

  function createCollectible(lane, zOffset) {
    const id = state.entities.nextCollectibleId;
    state.entities.nextCollectibleId += 1;
    const startZ = Math.max(0, zOffset || 0);
    return {
      id,
      type: "peppermint",
      lane,
      z: startZ,
      prevZ: startZ,
      collected: false,
      status: "active", // "active" | "collected" | "missed"
    };
  }

  function spawnCollectible(lane, zOffset) {
    if (state.entities.collectibles.length >= CONFIG.MAX_COLLECTIBLES) {
      return false;
    }
    state.entities.collectibles.push(createCollectible(lane, zOffset));
    return true;
  }

  function spawnScorePopup(lane, z, text) {
    if (state.entities.particles.length >= CONFIG.MAX_POPUPS) {
      state.entities.particles.shift();
    }
    state.entities.particles.push({
      lane,
      z,
      text,
      age: 0,
      maxAge: CONFIG.POPUP_SECONDS,
    });
  }

  function resetCombo() {
    // Single-reset guard: prevents missed pickups or duplicate events resetting repeatedly
    if (state.run.combo === 1 && state.run.comboTimer === 0) {
      return false;
    }
    state.run.combo = 1;
    state.run.comboTimer = 0;
    state.run.comboResetCount += 1;
    return true;
  }

  function isCollectiblePicked(item, playerLane) {
    const minZ = Math.min(item.prevZ, item.z);
    const maxZ = Math.max(item.prevZ, item.z);
    const zOverlap =
      maxZ >= CONFIG.PLAYER_Z - CONFIG.CANDY_HIT_Z &&
      minZ <= CONFIG.PLAYER_Z + CONFIG.CANDY_HIT_Z;
    if (!zOverlap) return false;
    return Math.abs(item.lane - playerLane) <= CONFIG.CANDY_HIT_LANE;
  }

  function prepareAudio() {
    if (!soundOn) return null;
    const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextConstructor) return null;
    try {
      audioContext = audioContext || new AudioContextConstructor();
      if (audioContext.state === "suspended" && typeof audioContext.resume === "function") {
        const resumeResult = audioContext.resume();
        if (resumeResult && typeof resumeResult.catch === "function") {
          resumeResult.catch(() => {});
        }
      }
      return audioContext;
    } catch (_) {
      return null;
    }
  }

  function playTone(frequency, seconds, type = "square") {
    if (!soundOn) return;
    const context = prepareAudio();
    if (!context) return;
    try {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const now = context.currentTime;
      const duration = Math.max(0.025, Math.min(0.5, Number(seconds) || 0.08));
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(Math.max(60, Math.min(1800, frequency)), now);
      gain.gain.setValueAtTime(0.045, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(now);
      oscillator.stop(now + duration);
    } catch (_) {
      // Audio is an optional enhancement; gameplay never depends on it.
    }
  }

  function updateSoundButton() {
    const button = dom["pause-sound-button"];
    if (!button) return;
    button.textContent = soundOn ? "SOUND: ON" : "SOUND: OFF";
    button.setAttribute("aria-pressed", soundOn ? "true" : "false");
  }

  function toggleSound() {
    soundOn = !soundOn;
    try {
      window.localStorage.setItem(SOUND_STORAGE_KEY, String(soundOn));
    } catch (_) {
      // The toggle still works for this page session.
    }
    if (soundOn) prepareAudio();
    updateSoundButton();
  }

  function applyCandyPickup(item) {
    if (item.collected || item.status !== "active") {
      return 0; // Duplicate pickup guard
    }
    item.collected = true;
    item.status = "collected";

    // Award points using earned multiplier (1st=100x1, 5th=100x5, 8th+=100x8)
    const earnedCombo = state.run.combo;
    const points = CONFIG.CANDY_POINTS * earnedCombo;
    state.run.score += points;
    state.run.candies += 1;
    state.run.bestCombo = Math.max(state.run.bestCombo, earnedCombo);

    // Step multiplier up for the next consecutive candy (strictly capped)
    state.run.combo = Math.min(CONFIG.COMBO_MAX, state.run.combo + 1);
    state.run.comboTimer = CONFIG.COMBO_WINDOW_SEC;

    spawnScorePopup(
      item.lane,
      CONFIG.PLAYER_Z - 0.04,
      earnedCombo >= 4 ? "+" + points + " ×" + earnedCombo + "!" : "+" + points
    );
    spawnBurst(item.lane, CONFIG.PLAYER_Z - 0.02, CONFIG.COLORS.gold, 8);
    playTone(500 + earnedCombo * 80, 0.09);
    return points;
  }

  function spawnBurst(lane, z, color, count) {
    if (state.reducedMotion) return;
    const bursts = state.entities.bursts;
    const total = Math.max(1, Math.min(count || 6, 12));
    for (let i = 0; i < total; i += 1) {
      if (bursts.length >= CONFIG.MAX_BURSTS) bursts.shift();
      const angle = (Math.PI * 2 * i) / total + (i % 2) * 0.25;
      const speed = 55 + (i % 3) * 38;
      bursts.push({
        lane,
        z,
        dx: Math.cos(angle) * speed,
        dy: Math.sin(angle) * speed - 35,
        size: i % 2 === 0 ? 5 : 3,
        color,
        age: 0,
        maxAge: 0.42 + (i % 3) * 0.08,
      });
    }
  }

  function updateBursts(stepDt) {
    const list = state.entities.bursts;
    const survivors = [];
    for (let i = 0; i < list.length; i += 1) {
      const b = list[i];
      b.age += stepDt;
      if (b.age < b.maxAge) {
        survivors.push(b);
      }
    }
    state.entities.bursts = survivors;
  }

  function updateCollectibles(stepDt) {
    // During opening grace window, send welcoming center candies
    if (state.timing.elapsedSeconds < CONFIG.GRACE_SECONDS && state.spawner.waveCount === 0) {
      state.spawner.graceCandyTimer -= stepDt;
      if (state.spawner.graceCandyTimer <= 0) {
        spawnCollectible(CONFIG.DEFAULT_LANE, 0);
        state.spawner.graceCandyTimer = 0.65;
      }
    }

    const items = state.entities.collectibles;
    const playerLane = state.player.visualLane;
    let writeIndex = 0;

    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      item.prevZ = item.z;
      item.z += state.spawner.speed * stepDt;

      if (!item.collected && item.status === "active" && isCollectiblePicked(item, playerLane)) {
        applyCandyPickup(item);
        continue; // Remove collected candy immediately
      }

      if (item.status === "active" && item.z > CONFIG.PLAYER_Z + CONFIG.CANDY_HIT_Z) {
        item.status = "missed"; // Marked once; does not double-reset combo
      }

      if (item.z <= CONFIG.DESPAWN_Z) {
        items[writeIndex] = item;
        writeIndex += 1;
      }
    }

    items.length = writeIndex;
  }

  function updatePopups(stepDt) {
    const list = state.entities.particles;
    let writeIndex = 0;
    for (let i = 0; i < list.length; i += 1) {
      const popup = list[i];
      popup.age += stepDt;
      if (popup.age < popup.maxAge) {
        list[writeIndex] = popup;
        writeIndex += 1;
      }
    }
    list.length = writeIndex;
  }

  function spawnObstacleWave() {
    if (state.entities.obstacles.length >= CONFIG.MAX_OBSTACLES) {
      return false;
    }

    const gameplayRandom = state.run.mode === "challenge-duel" && state.challenge.random
      ? state.challenge.random
      : Math.random;
    const wave = buildFairWave(
      state.timing.elapsedSeconds,
      state.spawner.speed,
      state.spawner.lastSafeLanes,
      gameplayRandom
    );

    const availableSlots = CONFIG.MAX_OBSTACLES - state.entities.obstacles.length;
    const toSpawn = wave.blockedLanes.slice(0, availableSlots);

    for (let i = 0; i < toSpawn.length; i += 1) {
      const lane = toSpawn[i];
      const type = state.run.mode === "challenge-duel" && state.challenge.random
        ? OBSTACLE_TYPES[Math.floor(state.challenge.random() * OBSTACLE_TYPES.length)]
        : pickObstacleType(state.spawner.waveCount + i);
      state.entities.obstacles.push(createObstacle(lane, type));
    }

    // Place a peppermint collectible along the guaranteed safe lane to guide the player
    if (wave.safeLanes.length > 0) {
      const candyLane = wave.safeLanes[state.spawner.waveCount % wave.safeLanes.length];
      spawnCollectible(candyLane, 0);
    }

    state.spawner.lastSafeLanes = wave.safeLanes;
    state.spawner.waveCount += 1;
    return toSpawn.length > 0;
  }

  function isObstacleColliding(obs, playerLane) {
    // Swept Z-interval catches high-speed crossing within a single fixed step
    const minZ = Math.min(obs.prevZ, obs.z);
    const maxZ = Math.max(obs.prevZ, obs.z);
    const zOverlap =
      maxZ >= CONFIG.PLAYER_Z - CONFIG.OBSTACLE_HIT_Z &&
      minZ <= CONFIG.PLAYER_Z + CONFIG.OBSTACLE_HIT_Z;
    if (!zOverlap) return false;

    const laneDelta = Math.abs(obs.lane - playerLane);
    return laneDelta <= CONFIG.OBSTACLE_HIT_LANE;
  }

  function applyObstacleHit(obs) {
    obs.collided = true;
    obs.status = "hit";

    if (state.player.invulnTimer > 0) {
      return false;
    }

    state.run.lives = Math.max(0, state.run.lives - 1);
    resetCombo();
    state.player.invulnTimer = CONFIG.INVULN_SECONDS;
    state.player.hitFlashTimer = CONFIG.HIT_FLASH_SECONDS;
    state.player.shakeTimer = state.reducedMotion ? 0 : CONFIG.SHAKE_SECONDS;
    spawnBurst(obs.lane, CONFIG.PLAYER_Z - 0.02, CONFIG.COLORS.ivory, 10);
    playTone(110, 0.3, "sawtooth");

    if (state.run.lives <= 0) {
      endGame();
      return true; // Signals immediate halt of remaining step updates
    }
    return false;
  }

  function updateObstacles(stepDt) {
    // Advance spawner countdown
    state.spawner.timer -= stepDt;
    if (state.spawner.timer <= 0) {
      spawnObstacleWave();
      state.spawner.timer = computeMinWaveInterval(state.spawner.speed);
    }

    const obstacles = state.entities.obstacles;
    const playerLane = state.player.visualLane;
    let writeIndex = 0;

    for (let i = 0; i < obstacles.length; i += 1) {
      const obs = obstacles[i];
      obs.prevZ = obs.z;
      obs.z += state.spawner.speed * stepDt;

      // Mark passed once clearly behind player
      if (obs.status === "active" && obs.z > CONFIG.PLAYER_Z + CONFIG.OBSTACLE_HIT_Z) {
        obs.status = "passed";
      }

      // Swept logical collision check (single hit per obstacle)
      if (!obs.collided && obs.status === "active" && isObstacleColliding(obs, playerLane)) {
        const gameEnded = applyObstacleHit(obs);
        if (gameEnded) {
          // Stop processing further collisions or updates once game over triggers
          return true;
        }
      }

      if (obs.z <= CONFIG.DESPAWN_Z) {
        obstacles[writeIndex] = obs;
        writeIndex += 1;
      }
    }

    obstacles.length = writeIndex;
    return false;
  }

  function drawPixelPine(targetCtx, cx, baseY, scale, decorated) {
    const { COLORS } = CONFIG;
    const trunkW = Math.max(3, Math.round(10 * scale));
    const trunkH = Math.max(4, Math.round(16 * scale));
    targetCtx.fillStyle = COLORS.woodDark;
    targetCtx.fillRect(Math.round(cx - trunkW / 2), Math.round(baseY - trunkH), trunkW, trunkH);

    // Three stepped pixel foliage tiers
    for (let t = 0; t < TREE_TIERS.length; t += 1) {
      const tier = TREE_TIERS[t];
      const tw = Math.max(6, Math.round(tier.w * scale));
      const th = Math.max(6, Math.round(tier.h * scale));
      const ty = Math.round(baseY - (tier.y + tier.h) * scale);
      targetCtx.fillStyle = t % 2 === 0 ? COLORS.pineDark : COLORS.pineMid;
      targetCtx.fillRect(Math.round(cx - tw / 2), ty, tw, th);
      // Snow cap on upper edge of each tier
      targetCtx.fillStyle = COLORS.pineSnow;
      targetCtx.fillRect(Math.round(cx - tw * 0.44), ty, Math.max(4, Math.round(tw * 0.88)), Math.max(2, Math.round(4 * scale)));
    }

    if (decorated && scale >= 0.35) {
      const orb = Math.max(2, Math.round(4 * scale));
      targetCtx.fillStyle = COLORS.cranberry;
      targetCtx.fillRect(Math.round(cx - 10 * scale), Math.round(baseY - 26 * scale), orb, orb);
      targetCtx.fillRect(Math.round(cx + 8 * scale), Math.round(baseY - 40 * scale), orb, orb);
      targetCtx.fillStyle = COLORS.gold;
      targetCtx.fillRect(Math.round(cx + 6 * scale), Math.round(baseY - 24 * scale), orb, orb);
      targetCtx.fillRect(Math.round(cx - 2 * scale), Math.round(baseY - 70 * scale), orb + 1, orb + 1);
    }
  }

  function drawVillageCottage(targetCtx, cx, baseY, w, h, hasChimney) {
    const { COLORS } = CONFIG;
    const x = Math.round(cx - w / 2);
    const y = Math.round(baseY - h);

    // Walls
    targetCtx.fillStyle = COLORS.cottageWall;
    targetCtx.fillRect(x, y, w, h);

    // Chimney
    if (hasChimney) {
      targetCtx.fillStyle = COLORS.woodDark;
      targetCtx.fillRect(x + Math.round(w * 0.72), y - Math.round(h * 0.7), Math.max(4, Math.round(w * 0.14)), Math.round(h * 0.45));
      targetCtx.fillStyle = COLORS.ivory;
      targetCtx.fillRect(x + Math.round(w * 0.70), y - Math.round(h * 0.75), Math.max(6, Math.round(w * 0.18)), 3);
    }

    // Stepped gable roof with snow layer
    targetCtx.fillStyle = COLORS.cottageRoof;
    targetCtx.fillRect(x - 4, y - 6, w + 8, 8);
    targetCtx.fillRect(x + 2, y - 13, w - 4, 8);
    targetCtx.fillRect(x + 8, y - 19, Math.max(6, w - 16), 7);
    targetCtx.fillStyle = COLORS.ivory;
    targetCtx.fillRect(x - 4, y - 7, w + 8, 3);
    targetCtx.fillRect(x + 6, y - 19, Math.max(6, w - 12), 3);

    // Warm glowing windows
    const winS = Math.max(4, Math.round(w * 0.18));
    targetCtx.fillStyle = COLORS.windowGlow;
    targetCtx.fillRect(x + Math.round(w * 0.18), y + Math.round(h * 0.28), winS, winS);
    targetCtx.fillRect(x + Math.round(w * 0.64), y + Math.round(h * 0.28), winS, winS);
    // Tiny door
    targetCtx.fillStyle = COLORS.cranberry;
    targetCtx.fillRect(x + Math.round(w * 0.44), y + Math.round(h * 0.54), Math.max(4, Math.round(w * 0.14)), Math.round(h * 0.46));
  }

  function drawStringLights(targetCtx, x1, y1, x2, y2, bulbCount) {
    const colors = [
      CONFIG.COLORS.windowGlow,
      CONFIG.COLORS.cranberry,
      CONFIG.COLORS.ivory,
      CONFIG.COLORS.gold,
    ];
    // Subtle dark garland wire with gentle parabolic sag
    targetCtx.strokeStyle = CONFIG.COLORS.midnight;
    targetCtx.lineWidth = 2;
    targetCtx.beginPath();
    targetCtx.moveTo(x1, y1);
    for (let s = 1; s <= bulbCount; s += 1) {
      const t = s / bulbCount;
      const sx = x1 + (x2 - x1) * t;
      const sag = Math.sin(Math.PI * t) * 10;
      targetCtx.lineTo(Math.round(sx), Math.round(y1 + (y2 - y1) * t + sag));
    }
    targetCtx.stroke();

    // Alternating festive pixel bulbs
    for (let i = 1; i < bulbCount; i += 1) {
      const t = i / bulbCount;
      const bx = Math.round(x1 + (x2 - x1) * t);
      const sag = Math.sin(Math.PI * t) * 10;
      const by = Math.round(y1 + (y2 - y1) * t + sag);
      targetCtx.fillStyle = colors[i % colors.length];
      targetCtx.fillRect(bx - 2, by, 4, 4);
    }
  }

  function drawCloudBank(targetCtx, y, color, offsetX) {
    const blocks = [
      [24, 108, 22], [176, 134, 24], [344, 118, 20], [520, 148, 24], [692, 112, 22],
    ];
    targetCtx.fillStyle = color;
    for (let i = 0; i < blocks.length; i += 1) {
      const [bx, bw, bh] = blocks[i];
      const cx = bx + offsetX;
      targetCtx.fillRect(cx, y, bw, bh);
      targetCtx.fillRect(cx + 16, y - 12, Math.max(24, bw - 32), 14);
    }
  }

  function drawAuroraRibbon(targetCtx, W, horizonY) {
    const bands = [
      { y: 58, amp: 14, color: "rgba(67, 214, 174, 0.28)", h: 28 },
      { y: 84, amp: 18, color: "rgba(104, 226, 240, 0.22)", h: 22 },
      { y: 112, amp: 10, color: "rgba(176, 128, 255, 0.14)", h: 16 },
    ];
    for (let b = 0; b < bands.length; b += 1) {
      const band = bands[b];
      targetCtx.fillStyle = band.color;
      for (let x = -24; x < W + 48; x += 24) {
        const wave = Math.round(Math.sin((x + b * 120) / 110) * band.amp);
        const by = Math.min(horizonY - 40, band.y + wave);
        targetCtx.fillRect(x, by, 24, band.h);
      }
    }
  }

  function paintStaticBackdrop(targetCtx, padX, worldConfig) {
    const world = worldConfig || getActiveWorld();
    const offset = Math.max(0, padX || 0);
    const W = CONFIG.CANVAS_WIDTH;
    const totalW = W + offset * 2;
    const H = CONFIG.CANVAS_HEIGHT;
    const horizonY = CONFIG.HORIZON_Y;
    const { COLORS } = CONFIG;

    // 1. Stepped night sky gradient (world palette)
    const skyGrad = targetCtx.createLinearGradient(0, 0, 0, horizonY);
    skyGrad.addColorStop(0, world.skyTop);
    skyGrad.addColorStop(0.55, world.skyMid);
    skyGrad.addColorStop(1, world.skyBottom);
    targetCtx.fillStyle = skyGrad;
    targetCtx.fillRect(0, 0, totalW, horizonY);

    targetCtx.save();
    if (offset > 0) targetCtx.translate(offset, 0);

    // 1b. Aurora ribbon layer for Aurora Peaks
    if (world.theme === "aurora") {
      drawAuroraRibbon(targetCtx, W, horizonY);
    }

    // 2. Deterministic crisp pixel stars
    const stars = [
      [48, 32, 2], [96, 74, 3], [148, 22, 2], [192, 92, 2], [244, 44, 3],
      [304, 18, 2], [358, 66, 2], [412, 34, 3], [468, 78, 2], [520, 26, 2],
      [564, 58, 3], [612, 24, 2], [748, 38, 2], [772, 96, 2], [74, 128, 2],
      [278, 108, 2], [492, 114, 2], [596, 120, 2],
    ];
    for (let i = 0; i < stars.length; i += 1) {
      const [sx, sy, ss] = stars[i];
      targetCtx.fillStyle = i % 3 === 0 ? COLORS.gold : world.snowColor;
      targetCtx.fillRect(sx, sy, ss, ss);
    }

    // 3. Smooth luminous moon with soft radial glow halo & subtle craters
    const mx = world.theme === "sky" ? Math.round(W * 0.5) : W - 126;
    const my = world.theme === "sky" ? 86 : 76;
    const lunarGrad = targetCtx.createRadialGradient(mx, my, 18, mx, my, 132);
    lunarGrad.addColorStop(0, "rgba(255, 240, 198, 0.52)");
    lunarGrad.addColorStop(0.32, "rgba(217, 182, 117, 0.2)");
    lunarGrad.addColorStop(0.68, "rgba(185, 220, 225, 0.08)");
    lunarGrad.addColorStop(1, "rgba(13, 28, 43, 0)");
    targetCtx.fillStyle = lunarGrad;
    targetCtx.beginPath();
    targetCtx.arc(mx, my, 132, 0, Math.PI * 2);
    targetCtx.fill();

    const moonDiskGrad = targetCtx.createRadialGradient(mx - 10, my - 10, 4, mx, my, 38);
    moonDiskGrad.addColorStop(0, "#FFF9E6");
    moonDiskGrad.addColorStop(0.75, world.moon);
    moonDiskGrad.addColorStop(1, "rgba(217, 200, 160, 0.92)");
    targetCtx.fillStyle = moonDiskGrad;
    targetCtx.beginPath();
    targetCtx.arc(mx, my, 36, 0, Math.PI * 2);
    targetCtx.fill();

    targetCtx.fillStyle = "rgba(170, 158, 120, 0.22)";
    targetCtx.beginPath();
    targetCtx.arc(mx - 12, my - 6, 7, 0, Math.PI * 2);
    targetCtx.arc(mx + 12, my + 10, 9, 0, Math.PI * 2);
    targetCtx.arc(mx + 8, my - 16, 4.5, 0, Math.PI * 2);
    targetCtx.fill();

    // 4. World-specific horizon layer (shared geometry pipeline)
    if (world.theme === "sky") {
      // Layered drifting pixel clouds instead of village hills
      drawCloudBank(targetCtx, horizonY - 46, "rgba(180, 206, 245, 0.36)", -16);
      drawCloudBank(targetCtx, horizonY - 22, "rgba(220, 234, 255, 0.62)", 10);
    } else {
      // Layered distant mountains with crisp snow caps
      targetCtx.fillStyle = world.mountainBack;
      targetCtx.beginPath();
      targetCtx.moveTo(0, horizonY);
      targetCtx.lineTo(118, horizonY - (world.theme === "aurora" ? 132 : 104));
      targetCtx.lineTo(256, horizonY - 30);
      targetCtx.lineTo(400, horizonY - (world.theme === "aurora" ? 152 : 128));
      targetCtx.lineTo(548, horizonY - 40);
      targetCtx.lineTo(688, horizonY - (world.theme === "aurora" ? 128 : 102));
      targetCtx.lineTo(W, horizonY - 22);
      targetCtx.lineTo(W, horizonY);
      targetCtx.closePath();
      targetCtx.fill();

      targetCtx.fillStyle = world.mountainFront;
      targetCtx.beginPath();
      targetCtx.moveTo(0, horizonY);
      targetCtx.lineTo(78, horizonY - 62);
      targetCtx.lineTo(188, horizonY - 22);
      targetCtx.lineTo(316, horizonY - 68);
      targetCtx.lineTo(484, horizonY - 56);
      targetCtx.lineTo(618, horizonY - 78);
      targetCtx.lineTo(754, horizonY - 28);
      targetCtx.lineTo(W, horizonY - 48);
      targetCtx.lineTo(W, horizonY);
      targetCtx.closePath();
      targetCtx.fill();

      const peakL = world.theme === "aurora" ? 132 : 104;
      const peakM = world.theme === "aurora" ? 152 : 128;
      const peakR = world.theme === "aurora" ? 128 : 102;
      targetCtx.fillStyle = world.snowColor;
      targetCtx.beginPath();
      targetCtx.moveTo(118, horizonY - peakL);
      targetCtx.lineTo(138, horizonY - peakL + 20);
      targetCtx.lineTo(98, horizonY - peakL + 20);
      targetCtx.closePath();
      targetCtx.fill();
      targetCtx.beginPath();
      targetCtx.moveTo(400, horizonY - peakM);
      targetCtx.lineTo(426, horizonY - peakM + 24);
      targetCtx.lineTo(374, horizonY - peakM + 24);
      targetCtx.closePath();
      targetCtx.fill();
      targetCtx.beginPath();
      targetCtx.moveTo(688, horizonY - peakR);
      targetCtx.lineTo(710, horizonY - peakR + 20);
      targetCtx.lineTo(666, horizonY - peakR + 20);
      targetCtx.closePath();
      targetCtx.fill();

      if (world.theme === "village") {
        drawVillageCottage(targetCtx, 92, horizonY + 2, 52, 26, true);
        drawVillageCottage(targetCtx, 170, horizonY + 2, 42, 22, false);
        drawVillageCottage(targetCtx, 636, horizonY + 2, 54, 28, true);
        drawVillageCottage(targetCtx, 718, horizonY + 2, 44, 22, false);
        drawStringLights(targetCtx, 92, horizonY - 22, 170, horizonY - 18, 6);
        drawStringLights(targetCtx, 636, horizonY - 24, 718, horizonY - 18, 6);
      }

      const horizonTrees = [24, 52, 134, 220, 262, 538, 578, 676, 764];
      for (let i = 0; i < horizonTrees.length; i += 1) {
        drawPixelPine(targetCtx, horizonTrees[i], horizonY + 2, 0.36 + (i % 3) * 0.08, world.theme === "village" && i % 2 === 0);
      }
    }

    // 6. Ground plain / cloud deck with contour bands (extended for parallax)
    targetCtx.fillStyle = world.ground;
    targetCtx.fillRect(-offset, horizonY, totalW, H - horizonY);
    targetCtx.fillStyle = world.groundShade;
    targetCtx.fillRect(-offset, horizonY + 46, totalW, 16);
    targetCtx.fillRect(-offset, horizonY + 138, totalW, 22);
    targetCtx.fillRect(-offset, horizonY + 250, totalW, 30);

    targetCtx.restore();
  }

  const PARALLAX_PAD_PX = 24;

  function buildStaticBackdropCache(forceRebuild) {
    const world = getActiveWorld();
    if (!forceRebuild && backdropCache && cachedWorldId === world.id) {
      return true; // Already cached for this world
    }
    backdropCache = null;
    cachedWorldId = null;
    if (typeof document.createElement !== "function") return false;
    const offscreen = document.createElement("canvas");
    if (!offscreen || typeof offscreen.getContext !== "function") return false;
    offscreen.width = CONFIG.CANVAS_WIDTH + PARALLAX_PAD_PX * 2;
    offscreen.height = CONFIG.CANVAS_HEIGHT;
    const offCtx = offscreen.getContext("2d");
    if (!offCtx) return false;
    offCtx.imageSmoothingEnabled = false;
    paintStaticBackdrop(offCtx, PARALLAX_PAD_PX, world);
    backdropCache = offscreen;
    cachedWorldId = world.id;
    return true;
  }

  function drawRoadsideProps() {
    const world = getActiveWorld();
    const count = CONFIG.SIDE_PROP_PAIRS;
    const scrollPhase = (state.run.distance / CONFIG.METERS_PER_Z_UNIT) * 0.42;
    const props = [];

    for (let i = 0; i < count; i += 1) {
      const z = ((i / count) + scrollPhase) % 1;
      if (z < 0.06 || z > 1.06) continue;
      props.push({ z, side: -1, index: i });
      props.push({ z, side: 1, index: i });
    }
    props.sort((a, b) => a.z - b.z);

    for (let i = 0; i < props.length; i += 1) {
      const p = props[i];
      const lanePos = p.side < 0 ? -0.78 : 2.78;
      const proj = project(lanePos, p.z);
      if (world.theme === "sky") {
        // Floating starlight lanterns & pixel cloud puffs for Midnight Sky
        const s = Math.max(4, Math.round(18 * proj.scale));
        const bx = Math.round(proj.x);
        const by = Math.round(proj.y - 24 * proj.scale);
        ctx.fillStyle = "rgba(220, 234, 255, 0.55)";
        ctx.fillRect(bx - s, by + 6, s * 2, Math.max(4, Math.round(s * 0.7)));
        ctx.fillStyle = CONFIG.COLORS.gold;
        ctx.fillRect(bx - Math.round(s * 0.25), by - Math.round(s * 0.65), Math.max(3, Math.round(s * 0.5)), Math.max(3, Math.round(s * 0.5)));
      } else if (p.index % 3 === 0) {
        // Festive bollard with warm lantern glow (candy-striped in village, glacial in aurora)
        const h = Math.max(8, Math.round(48 * proj.scale));
        const w = Math.max(4, Math.round(10 * proj.scale));
        const bx = Math.round(proj.x);
        const by = Math.round(proj.y);
        ctx.fillStyle = world.markerSecondary;
        ctx.fillRect(bx - Math.round(w / 2), by - h, w, h);
        ctx.fillStyle = world.markerPrimary;
        ctx.fillRect(bx - Math.round(w / 2), by - Math.round(h * 0.72), w, Math.max(2, Math.round(h * 0.18)));
        ctx.fillRect(bx - Math.round(w / 2), by - Math.round(h * 0.34), w, Math.max(2, Math.round(h * 0.18)));
        ctx.fillStyle = world.theme === "aurora" ? "#7CF0D6" : CONFIG.COLORS.windowGlow;
        const bulb = Math.max(4, Math.round(12 * proj.scale));
        ctx.fillRect(bx - Math.round(bulb / 2), by - h - bulb + 2, bulb, bulb);
      } else {
        drawPixelPine(ctx, proj.x, proj.y, Math.max(0.28, proj.scale * 1.15), world.theme === "village" && p.index % 2 === 1);
      }
    }
  }

  function drawObstacle(obs) {
    const pos = project(obs.lane, obs.z);
    const x = Math.round(pos.x);
    const y = Math.round(pos.y);
    const w = Math.max(12, Math.round(88 * pos.scale));
    const h = Math.max(10, Math.round(64 * pos.scale));
    const { COLORS } = CONFIG;

    // Grounded hazard shadow (heavier contrast than floating peppermint)
    ctx.fillStyle = "rgba(13, 28, 43, 0.36)";
    ctx.fillRect(x - Math.round(w * 0.56), y - 2, Math.round(w * 1.12), Math.max(4, Math.round(h * 0.22)));

    if (obs.type === "ice-barrier") {
      // Faceted crystalline barrier with dark outline & bright edge glints
      ctx.fillStyle = COLORS.midnight;
      ctx.fillRect(x - Math.round(w / 2) - 2, y - h - 2, w + 4, h + 4);
      ctx.fillStyle = COLORS.iceEdge;
      ctx.fillRect(x - Math.round(w / 2), y - h, w, h);
      ctx.fillStyle = COLORS.iceMain;
      ctx.fillRect(x - Math.round(w / 2) + 3, y - h + 3, Math.max(4, w - 6), Math.max(4, h - 6));
      ctx.fillStyle = COLORS.iceHighlight;
      ctx.fillRect(x - Math.round(w / 2) + 5, y - h + 5, Math.max(3, Math.round(w * 0.26)), Math.max(3, Math.round(h * 0.6)));
      ctx.fillRect(x + Math.round(w * 0.14), y - h + 7, Math.max(2, Math.round(w * 0.12)), Math.max(3, Math.round(h * 0.35)));
    } else if (obs.type === "wooden-crate") {
      // Heavy timber crate with outline, cross-brace, brass nails & snow cap
      ctx.fillStyle = COLORS.midnight;
      ctx.fillRect(x - Math.round(w / 2) - 2, y - h - 2, w + 4, h + 4);
      ctx.fillStyle = COLORS.woodDark;
      ctx.fillRect(x - Math.round(w / 2), y - h, w, h);
      ctx.fillStyle = COLORS.woodMain;
      ctx.fillRect(x - Math.round(w / 2) + 4, y - h + 4, Math.max(4, w - 8), Math.max(4, h - 8));
      ctx.strokeStyle = COLORS.woodDark;
      ctx.lineWidth = Math.max(2, Math.round(4 * pos.scale));
      ctx.beginPath();
      ctx.moveTo(x - Math.round(w / 2) + 4, y - h + 4);
      ctx.lineTo(x + Math.round(w / 2) - 4, y - 4);
      ctx.moveTo(x + Math.round(w / 2) - 4, y - h + 4);
      ctx.lineTo(x - Math.round(w / 2) + 4, y - 4);
      ctx.stroke();
      ctx.fillStyle = COLORS.woodSnow;
      ctx.fillRect(x - Math.round(w / 2), y - h, w, Math.max(3, Math.round(h * 0.16)));
    } else {
      // Bold wrapped gift hazard (dark outline + cranberry wrap + gold bow)
      ctx.fillStyle = COLORS.midnight;
      ctx.fillRect(x - Math.round(w / 2) - 2, y - h - 2, w + 4, h + 4);
      ctx.fillStyle = COLORS.giftShadow;
      ctx.fillRect(x - Math.round(w / 2), y - h, w, h);
      ctx.fillStyle = COLORS.giftMain;
      ctx.fillRect(x - Math.round(w / 2) + 3, y - h + 3, Math.max(4, w - 6), Math.max(4, h - 6));
      ctx.fillStyle = COLORS.giftRibbon;
      const rw = Math.max(4, Math.round(w * 0.2));
      const rh = Math.max(4, Math.round(h * 0.2));
      ctx.fillRect(x - Math.round(rw / 2), y - h, rw, h);
      ctx.fillRect(x - Math.round(w / 2), y - Math.round(h * 0.56), w, rh);
      ctx.fillRect(x - rw, y - h - Math.max(3, Math.round(h * 0.18)), rw * 2, Math.max(3, Math.round(h * 0.18)));
    }
  }

  function drawCollectible(item) {
    const pos = project(item.lane, item.z);
    const x = Math.round(pos.x);
    const bob = state.reducedMotion ? 0 : Math.sin(state.timing.elapsedSeconds * 7 + item.id) * 5 * pos.scale;
    const y = Math.round(pos.y - 30 * pos.scale + bob);
    const r = Math.max(5, Math.round(21 * pos.scale));
    const { COLORS } = CONFIG;

    // Small soft shadow underneath hovering candy
    ctx.fillStyle = "rgba(13, 28, 43, 0.18)";
    ctx.fillRect(x - Math.round(r * 0.65), Math.round(pos.y) - 2, Math.round(r * 1.3), Math.max(3, Math.round(5 * pos.scale)));

    // Pulsing golden halo — makes collectible unmistakably distinct from hazards
    const halo = Math.round(r * (state.reducedMotion ? 1.25 : 1.22 + Math.sin(state.timing.elapsedSeconds * 8 + item.id) * 0.1));
    ctx.fillStyle = "rgba(217, 182, 117, 0.34)";
    ctx.fillRect(x - halo, y - Math.round(halo * 0.8), halo * 2, Math.round(halo * 1.6));

    // Wrapper ends stay inside the existing visual footprint.
    ctx.fillStyle = COLORS.cranberry;
    const wrap = Math.max(2, Math.round(r * 0.32));
    ctx.fillRect(x - r - wrap, y - wrap, wrap, wrap * 2);
    ctx.fillRect(x + r, y - wrap, wrap, wrap * 2);
    // Crisp ivory peppermint disc with cranberry swirl cross
    ctx.fillStyle = COLORS.ivory;
    ctx.fillRect(x - r, y - Math.round(r * 0.7), r * 2, Math.round(r * 1.4));
    ctx.fillRect(x - Math.round(r * 0.7), y - r, Math.round(r * 1.4), r * 2);

    ctx.fillStyle = COLORS.cranberry;
    const bar = Math.max(2, Math.round(r * 0.42));
    ctx.fillRect(x - bar, y - Math.round(r * 0.88), bar * 2, Math.round(r * 1.76));
    ctx.fillRect(x - Math.round(r * 0.88), y - bar, Math.round(r * 1.76), bar * 2);

    ctx.fillStyle = COLORS.gold;
    ctx.fillRect(x - Math.round(r * 0.3), y - Math.round(r * 0.3), Math.max(2, Math.round(r * 0.6)), Math.max(2, Math.round(r * 0.6)));
  }

  function drawSantasSleigh(sleighX, sleighY) {
    const { COLORS } = CONFIG;
    const bob = state.reducedMotion ? 0 : Math.sin(state.timing.elapsedSeconds * 9) * 2;
    const hitFlash = state.player.hitFlashTimer > 0;

    // Ground shadow stays anchored on the snow
    ctx.fillStyle = "rgba(13, 28, 43, 0.34)";
    ctx.fillRect(sleighX - 48, sleighY + 26, 96, 12);

    ctx.save();
    ctx.translate(sleighX, Math.round(sleighY + 4 + bob));
    ctx.rotate(state.player.tilt);

    // Curved golden sleigh runners
    ctx.fillStyle = COLORS.gold;
    ctx.fillRect(-46, 16, 92, 6);
    ctx.fillRect(-46, 10, 6, 8);
    ctx.fillRect(40, 10, 6, 8);
    ctx.fillRect(-30, 10, 6, 8);
    ctx.fillRect(24, 10, 6, 8);

    // Main cranberry sleigh hull with gold trim
    ctx.fillStyle = COLORS.midnight;
    ctx.fillRect(-42, -16, 84, 30);
    ctx.fillStyle = hitFlash ? COLORS.ivory : COLORS.cranberry;
    ctx.fillRect(-39, -13, 78, 24);
    ctx.fillStyle = COLORS.gold;
    ctx.fillRect(-39, -13, 78, 5);
    ctx.fillRect(-39, 7, 78, 4);

    // Wrapped gifts stacked in the back of the sleigh
    ctx.fillStyle = COLORS.evergreen;
    ctx.fillRect(-34, -29, 20, 16);
    ctx.fillStyle = COLORS.gold;
    ctx.fillRect(-26, -29, 4, 16);
    ctx.fillStyle = COLORS.ivory;
    ctx.fillRect(-14, -25, 16, 12);
    ctx.fillStyle = COLORS.cranberry;
    ctx.fillRect(-8, -25, 4, 12);

    // Santa silhouette (red coat, white trim, beard, hat & fluttering scarf)
    ctx.fillStyle = hitFlash ? COLORS.ivory : COLORS.cranberry;
    ctx.fillRect(4, -33, 24, 20);
    ctx.fillStyle = COLORS.ivory;
    ctx.fillRect(4, -33, 24, 4);
    ctx.fillStyle = "#F5CFA8";
    ctx.fillRect(8, -45, 16, 12);
    ctx.fillStyle = COLORS.ivory;
    ctx.fillRect(6, -37, 20, 6);
    ctx.fillStyle = COLORS.cranberry;
    ctx.fillRect(8, -53, 16, 8);
    ctx.fillRect(4, -55, 8, 5);
    ctx.fillStyle = COLORS.ivory;
    ctx.fillRect(0, -56, 6, 6); // Hat pom-pom
    // Scarf fluttering subtly left/right opposite tilt
    const scarfShift = state.reducedMotion ? 0 : Math.round(Math.sin(state.timing.elapsedSeconds * 14) * 3);
    ctx.fillStyle = COLORS.gold;
    ctx.fillRect(24, -28 + scarfShift, 12, 5);

    ctx.restore();
  }

  function drawReindeer(px, py) {
    const { COLORS } = CONFIG;
    const stride = state.reducedMotion ? 0 : Math.round(Math.sin(state.timing.elapsedSeconds * 16) * 5);
    const bob = state.reducedMotion ? 0 : Math.abs(Math.sin(state.timing.elapsedSeconds * 16)) * -4;
    const hitFlash = state.player.hitFlashTimer > 0;
    const coat = hitFlash ? COLORS.ivory : "#85522F";
    const coatDark = hitFlash ? COLORS.gold : "#5E371D";

    // Ground shadow
    ctx.fillStyle = "rgba(13, 28, 43, 0.30)";
    ctx.fillRect(px - 36, py + 24, 72, 10);

    // Snow hoof trail puffs
    if (!state.reducedMotion) {
      ctx.fillStyle = "rgba(245, 237, 217, 0.55)";
      ctx.fillRect(px - 18, py + 22 + stride, 8, 5);
      ctx.fillRect(px + 10, py + 22 - stride, 8, 5);
    }

    ctx.save();
    ctx.translate(px, Math.round(py + 2 + bob));
    ctx.rotate(state.player.tilt);

    // Animated galloping hooves
    ctx.fillStyle = coatDark;
    ctx.fillRect(-20, 4 + stride, 8, 16);
    ctx.fillRect(-8, 6 - stride, 8, 16);
    ctx.fillRect(8, 6 + stride, 8, 16);
    ctx.fillRect(18, 4 - stride, 8, 16);
    ctx.fillStyle = COLORS.midnight;
    ctx.fillRect(-20, 18 + stride, 8, 4);
    ctx.fillRect(-8, 20 - stride, 8, 4);
    ctx.fillRect(8, 20 + stride, 8, 4);
    ctx.fillRect(18, 18 - stride, 8, 4);

    // Rounded torso & ivory tail
    ctx.fillStyle = COLORS.midnight;
    ctx.fillRect(-26, -18, 52, 26);
    ctx.fillStyle = coat;
    ctx.fillRect(-23, -15, 46, 20);
    ctx.fillStyle = COLORS.ivory;
    ctx.fillRect(-26, -14, 7, 10); // Fluffy tail

    // Festive cranberry saddle blanket & gold brass bell
    ctx.fillStyle = COLORS.cranberry;
    ctx.fillRect(-10, -16, 22, 14);
    ctx.fillStyle = COLORS.gold;
    ctx.fillRect(-10, -4, 22, 3);
    ctx.fillRect(8, -6, 6, 6);

    // Neck, head, branching antlers & bright cranberry nose
    ctx.fillStyle = coat;
    ctx.fillRect(12, -32, 14, 22);
    ctx.fillRect(8, -42, 24, 16);
    ctx.fillStyle = COLORS.ivory;
    ctx.fillRect(14, -36, 4, 4); // Eye highlight
    ctx.fillStyle = COLORS.midnight;
    ctx.fillRect(16, -35, 3, 3); // Eye
    ctx.fillStyle = COLORS.cranberry;
    ctx.fillRect(28, -36, 8, 7); // Glowing holiday nose

    // Branching pixel antlers
    ctx.fillStyle = "#C7A67B";
    ctx.fillRect(6, -54, 4, 14);
    ctx.fillRect(2, -56, 8, 4);
    ctx.fillRect(2, -48, 6, 3);
    ctx.fillRect(18, -54, 4, 14);
    ctx.fillRect(18, -56, 8, 4);
    ctx.fillRect(20, -48, 6, 3);

    ctx.restore();
  }

  function drawNoelExpress(px, py) {
    const { COLORS } = CONFIG;
    const chug = state.reducedMotion ? 0 : Math.round(Math.sin(state.timing.elapsedSeconds * 18) * 1.5);
    const hitFlash = state.player.hitFlashTimer > 0;

    // Ground shadow
    ctx.fillStyle = "rgba(13, 28, 43, 0.36)";
    ctx.fillRect(px - 44, py + 24, 88, 12);

    ctx.save();
    ctx.translate(px, Math.round(py + 2 + chug));
    ctx.rotate(state.player.tilt);

    // Animated steam puffs rising from smokestack
    if (!state.reducedMotion) {
      const puffPhase = (state.timing.elapsedSeconds * 3) % 1;
      ctx.fillStyle = "rgba(245, 237, 217, 0.72)";
      ctx.fillRect(-10 - Math.round(puffPhase * 12), -56 - Math.round(puffPhase * 14), 14, 10);
      ctx.fillRect(4 - Math.round(puffPhase * 8), -66 - Math.round(puffPhase * 18), 18, 12);
    }

    // Iron wheels & golden connecting rod
    ctx.fillStyle = COLORS.midnight;
    ctx.fillRect(-38, 10, 18, 14);
    ctx.fillRect(-10, 10, 18, 14);
    ctx.fillRect(18, 10, 18, 14);
    ctx.fillStyle = COLORS.gold;
    ctx.fillRect(-34, 14, 10, 6);
    ctx.fillRect(-6, 14, 10, 6);
    ctx.fillRect(22, 14, 10, 6);
    ctx.fillRect(-34, 16, 62, 3);

    // Cranberry cowcatcher
    ctx.fillStyle = hitFlash ? COLORS.ivory : COLORS.cranberry;
    ctx.fillRect(28, 2, 16, 16);
    ctx.fillStyle = COLORS.gold;
    ctx.fillRect(32, 6, 10, 3);
    ctx.fillRect(34, 12, 10, 3);

    // Main locomotive evergreen boiler & cranberry cab
    ctx.fillStyle = COLORS.midnight;
    ctx.fillRect(-40, -26, 74, 38);
    ctx.fillStyle = hitFlash ? COLORS.ivory : COLORS.evergreen;
    ctx.fillRect(-10, -22, 42, 32);
    ctx.fillStyle = hitFlash ? COLORS.ivory : COLORS.cranberry;
    ctx.fillRect(-38, -36, 30, 46);
    ctx.fillStyle = COLORS.gold;
    ctx.fillRect(-42, -39, 38, 5); // Cab roof trim
    ctx.fillRect(4, -22, 4, 32); // Gold boiler band
    ctx.fillRect(18, -22, 4, 32); // Gold boiler band

    // Warm glowing cab window & golden front headlight
    ctx.fillStyle = COLORS.windowGlow;
    ctx.fillRect(-32, -28, 18, 14);
    ctx.fillRect(30, -14, 8, 10);

    // Smokestack with snow/gold rim
    ctx.fillStyle = COLORS.midnight;
    ctx.fillRect(14, -44, 12, 22);
    ctx.fillStyle = COLORS.gold;
    ctx.fillRect(11, -46, 18, 5);

    // Tiny wrapped gift perched on coal roof
    ctx.fillStyle = COLORS.ivory;
    ctx.fillRect(-32, -46, 12, 8);
    ctx.fillStyle = COLORS.cranberry;
    ctx.fillRect(-27, -46, 2, 8);

    ctx.restore();
  }

  function drawActiveVehicle(x, y) {
    const vehicle = getActiveVehicle();
    if (vehicle.id === "reindeer") {
      drawReindeer(x, y);
    } else if (vehicle.id === "noel-express") {
      drawNoelExpress(x, y);
    } else {
      drawSantasSleigh(x, y);
    }
  }

  function drawBursts() {
    const list = state.entities.bursts;
    for (let i = 0; i < list.length; i += 1) {
      const b = list[i];
      const pos = project(b.lane, b.z);
      const t = b.age / b.maxAge;
      const x = Math.round(pos.x + b.dx * b.age);
      const y = Math.round(pos.y - 24 + b.dy * b.age + 95 * b.age * b.age);
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t);
      ctx.fillStyle = b.color;
      ctx.fillRect(x, y, b.size, b.size);
      ctx.restore();
    }
  }

  function drawPopups() {
    const list = state.entities.particles;
    if (list.length === 0 || typeof ctx.fillText !== "function") return;

    ctx.save();
    ctx.font = 'bold 20px ui-monospace, Menlo, monospace';
    ctx.textAlign = "center";
    for (let i = 0; i < list.length; i += 1) {
      const p = list[i];
      const pos = project(p.lane, p.z);
      const lift = (p.age / p.maxAge) * 44;
      ctx.globalAlpha = Math.max(0, 1 - p.age / p.maxAge);
      ctx.fillStyle = CONFIG.COLORS.midnight;
      ctx.fillText(p.text, Math.round(pos.x) + 2, Math.round(pos.y - 54 - lift) + 2);
      ctx.fillStyle = CONFIG.COLORS.gold;
      ctx.fillText(p.text, Math.round(pos.x), Math.round(pos.y - 54 - lift));
    }
    ctx.restore();
  }

  function render() {
    if (!ctx) return;

    const W = CONFIG.CANVAS_WIDTH;
    const H = CONFIG.CANVAS_HEIGHT;
    const horizonY = CONFIG.HORIZON_Y;
    const { COLORS } = CONFIG;

    // Optional subtle camera shake on collision (disabled for reduced motion)
    let shakeX = 0;
    let shakeY = 0;
    if (!state.reducedMotion && state.player.shakeTimer > 0) {
      const mag = (state.player.shakeTimer / CONFIG.SHAKE_SECONDS) * CONFIG.SHAKE_MAX_PX;
      shakeX = Math.round(Math.sin(state.timing.elapsedSeconds * 95) * mag);
      shakeY = Math.round(Math.cos(state.timing.elapsedSeconds * 73) * mag * 0.6);
    }

    ctx.save();
    const world = getActiveWorld();
    // Defensively lock DPR transform each frame so browser resize/sleep never shrinks canvas
    if (typeof ctx.setTransform === "function") {
      ctx.setTransform(state.display.dpr, 0, 0, state.display.dpr, 0, 0);
    }
    ctx.imageSmoothingEnabled = false;
    // Clear backing frame unconditionally before painting layers
    ctx.fillStyle = world.skyTop;
    ctx.fillRect(0, 0, W, H);
    if (shakeX !== 0 || shakeY !== 0) ctx.translate(shakeX, shakeY);

    // 1. Cached static world backdrop with controlled lane parallax
    const parallaxX = state.reducedMotion
      ? 0
      : Math.max(
          -PARALLAX_PAD_PX + 2,
          Math.min(PARALLAX_PAD_PX - 2, Math.round(-(state.player.visualLane - 1) * 14))
        );
    if (backdropCache && cachedWorldId === world.id && typeof ctx.drawImage === "function") {
      ctx.drawImage(backdropCache, -PARALLAX_PAD_PX + parallaxX, 0);
    } else {
      paintStaticBackdrop(ctx, 0, world);
    }

    // 2. Subtle twinkle sparkles & pulsing lights (respects reduced motion)
    if (!state.reducedMotion && Math.floor(state.timing.elapsedSeconds * 3) % 2 === 0) {
      ctx.fillStyle = COLORS.gold;
      ctx.fillRect(190 + parallaxX, 90, 4, 4);
      ctx.fillRect(562 + parallaxX, 56, 4, 4);
      if (world.theme === "village") {
        ctx.fillStyle = COLORS.windowGlow;
        ctx.fillRect(131 + parallaxX, horizonY - 11, 4, 4);
        ctx.fillRect(677 + parallaxX, horizonY - 12, 4, 4);
      }
    }

    // 3. Three-lane snowy/sky/glacial trail with depth shading
    const topLeftX = W / 2 - CONFIG.TRACK_TOP_HALF_W;
    const topRightX = W / 2 + CONFIG.TRACK_TOP_HALF_W;
    const botLeftX = W / 2 - CONFIG.TRACK_BOTTOM_HALF_W;
    const botRightX = W / 2 + CONFIG.TRACK_BOTTOM_HALF_W;

    const trackGrad = ctx.createLinearGradient(0, horizonY, 0, H);
    trackGrad.addColorStop(0, "rgba(13, 32, 46, 0.28)");
    trackGrad.addColorStop(0.28, "rgba(255, 255, 255, 0)");
    trackGrad.addColorStop(1, "rgba(255, 248, 232, 0.14)");

    ctx.fillStyle = world.track;
    ctx.beginPath();
    ctx.moveTo(topLeftX, horizonY);
    ctx.lineTo(topRightX, horizonY);
    ctx.lineTo(botRightX, H);
    ctx.lineTo(botLeftX, H);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = trackGrad;
    ctx.fill();

    // Soft atmospheric horizon mist blending the mountains into the snowy track
    const mistGrad = ctx.createLinearGradient(0, horizonY - 34, 0, horizonY + 56);
    mistGrad.addColorStop(0, "rgba(185, 220, 225, 0)");
    mistGrad.addColorStop(0.42, "rgba(185, 220, 225, 0.24)");
    mistGrad.addColorStop(1, "rgba(185, 220, 225, 0)");
    ctx.fillStyle = mistGrad;
    ctx.fillRect(0, horizonY - 34, W, 90);

    // Subtle brighter center lane strip for immediate lane readability
    ctx.fillStyle = world.trackCenter;
    ctx.beginPath();
    ctx.moveTo(topLeftX + (topRightX - topLeftX) / 3, horizonY);
    ctx.lineTo(topLeftX + ((topRightX - topLeftX) * 2) / 3, horizonY);
    ctx.lineTo(botLeftX + ((botRightX - botLeftX) * 2) / 3, H);
    ctx.lineTo(botLeftX + (botRightX - botLeftX) / 3, H);
    ctx.closePath();
    ctx.fill();

    // World-themed track rails + scrolling lane markers
    ctx.strokeStyle = world.trackEdge;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(topLeftX, horizonY);
    ctx.lineTo(botLeftX, H);
    ctx.moveTo(topRightX, horizonY);
    ctx.lineTo(botRightX, H);
    ctx.stroke();

    // Alternating themed markers along outer track borders
    const stripeCount = 10;
    const stripeScroll = (state.run.distance / CONFIG.METERS_PER_Z_UNIT) * 0.65;
    for (let i = 0; i < stripeCount; i += 1) {
      const z = ((i / stripeCount) + stripeScroll) % 1;
      if (z < 0.05 || z > 1.02) continue;
      const pL = project(-0.56, z);
      const pR = project(2.56, z);
      const mw = Math.max(4, Math.round(12 * pL.scale));
      const mh = Math.max(4, Math.round(16 * pL.scale));
      ctx.fillStyle = i % 2 === 0 ? world.markerPrimary : world.markerSecondary;
      ctx.fillRect(Math.round(pL.x - mw / 2), Math.round(pL.y - mh), mw, mh);
      ctx.fillRect(Math.round(pR.x - mw / 2), Math.round(pR.y - mh), mw, mh);
    }

    // Animated lane dividers matching distance scroll
    ctx.strokeStyle = world.laneDash;
    ctx.lineWidth = 3;
    ctx.setLineDash([16, 14]);
    ctx.lineDashOffset = -(state.run.distance * 10) % 30;
    for (let edge = 1; edge < CONFIG.LANE_COUNT; edge += 1) {
      const ratio = edge / CONFIG.LANE_COUNT;
      ctx.beginPath();
      ctx.moveTo(topLeftX + (topRightX - topLeftX) * ratio, horizonY);
      ctx.lineTo(botLeftX + (botRightX - botLeftX) * ratio, H);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // 4. Scrolling roadside decorated pines & festive bollards
    drawRoadsideProps();

    // 5. Depth-sorted obstacles & peppermint collectibles (back -> front)
    let drawItemCount = 0;
    for (let i = 0; i < state.entities.obstacles.length; i += 1) {
      const obstacle = state.entities.obstacles[i];
      if (obstacle.status !== "hit") {
        const item = renderSortItems[drawItemCount] || (renderSortItems[drawItemCount] = {});
        item.kind = "obs";
        item.z = obstacle.z;
        item.ref = obstacle;
        drawItemCount += 1;
      }
    }
    for (let i = 0; i < state.entities.collectibles.length; i += 1) {
      const candy = state.entities.collectibles[i];
      if (!candy.collected) {
        const item = renderSortItems[drawItemCount] || (renderSortItems[drawItemCount] = {});
        item.kind = "candy";
        item.z = candy.z;
        item.ref = candy;
        drawItemCount += 1;
      }
    }
    renderSortItems.length = drawItemCount;
    renderSortItems.sort((a, b) => a.z - b.z);
    for (let i = 0; i < renderSortItems.length; i += 1) {
      const item = renderSortItems[i];
      if (item.kind === "obs") drawObstacle(item.ref);
      else drawCollectible(item.ref);
    }

    // 6. Active cosmetic vehicle sprite + warm lantern cone & grounded shadow
    const playerPos = project(state.player.visualLane, CONFIG.PLAYER_Z);
    const sleighX = Math.round(playerPos.x);
    const sleighY = Math.round(playerPos.y);

    // Soft forward golden lantern cone illuminating the snowy lane ahead
    const beamGrad = ctx.createRadialGradient(sleighX, sleighY - 38, 12, sleighX, sleighY - 96, 175);
    beamGrad.addColorStop(0, "rgba(255, 228, 162, 0.28)");
    beamGrad.addColorStop(0.55, "rgba(255, 228, 162, 0.08)");
    beamGrad.addColorStop(1, "rgba(255, 228, 162, 0)");
    ctx.fillStyle = beamGrad;
    ctx.beginPath();
    ctx.moveTo(sleighX - 24, sleighY - 24);
    ctx.lineTo(sleighX - 96, sleighY - 196);
    ctx.lineTo(sleighX + 96, sleighY - 196);
    ctx.lineTo(sleighX + 24, sleighY - 24);
    ctx.closePath();
    ctx.fill();

    // Soft contact shadow directly under the vehicle
    ctx.fillStyle = "rgba(8, 22, 24, 0.34)";
    ctx.beginPath();
    ctx.ellipse(sleighX, sleighY + 8, 46, 10, 0, 0, Math.PI * 2);
    ctx.fill();

    const isBlinkHidden =
      !state.reducedMotion &&
      state.player.invulnTimer > 0 &&
      Math.floor(state.player.invulnTimer * 16) % 2 === 0;
    if (!isBlinkHidden) {
      drawActiveVehicle(sleighX, sleighY);
    }

    // Subtle cinematic winter edge vignette keeping focus on the lanes
    const vig = ctx.createRadialGradient(W * 0.5, H * 0.52, H * 0.36, W * 0.5, H * 0.52, W * 0.66);
    vig.addColorStop(0, "rgba(0, 0, 0, 0)");
    vig.addColorStop(1, "rgba(4, 14, 18, 0.34)");
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, W, H);

    // 7. Burst sparks, world-tinted snowfall & floating combo popups
    drawBursts();
    ctx.fillStyle = world.snowColor;
    const flakes = state.entities.snowflakes;
    for (let i = 0; i < flakes.length; i += 1) {
      const flake = flakes[i];
      ctx.fillRect(Math.round(flake.x), Math.round(flake.y), flake.size, flake.size);
    }
    drawPopups();

    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // 7. BOUNDED FIXED-STEP ANIMATION LOOP (Single RAF Guarantee)
  // --------------------------------------------------------------------------
  function updatePlayerMotion(stepDt) {
    // Exponential smoothing inside fixed step = identical feel across refresh rates
    const timeConstant = CONFIG.LANE_SWITCH_SECONDS * 0.35;
    const alpha = 1 - Math.exp(-stepDt / Math.max(timeConstant, 0.01));
    const diff = state.player.laneIndex - state.player.visualLane;

    if (Math.abs(diff) < 0.002) {
      state.player.visualLane = state.player.laneIndex;
      state.player.tilt = 0;
    } else {
      state.player.visualLane += diff * alpha;
      const clampedDiff = Math.max(-1, Math.min(1, diff));
      state.player.tilt = clampedDiff * CONFIG.TILT_MAX_RADIANS;
    }
  }

  function updateFixed(stepDt) {
    if (state.status !== GAME_STATES.PLAYING) {
      return;
    }

    state.timing.elapsedSeconds += stepDt;
    state.timing.stepCount += 1;

    // Time Attack counts only fixed simulation steps; pause stops this function.
    const modeDuration = getActiveGameMode().durationSeconds;
    if (modeDuration !== null && state.timing.elapsedSeconds >= modeDuration) {
      state.timing.elapsedSeconds = modeDuration;
      endGame();
      return;
    }

    // Gradual, capped difficulty progression
    state.spawner.speed = computeSpeedForElapsed(state.timing.elapsedSeconds);

    // Distance & survival score (active PLAYING state only)
    const distDelta = state.spawner.speed * stepDt * CONFIG.METERS_PER_Z_UNIT;
    state.run.distance += distDelta;
    state.run.score += distDelta * CONFIG.SCORE_PER_METER;

    // Combo decay timer (resets once on expiry)
    if (state.run.comboTimer > 0) {
      state.run.comboTimer = Math.max(0, state.run.comboTimer - stepDt);
      if (state.run.comboTimer === 0) {
        resetCombo();
      }
    }

    if (state.player.invulnTimer > 0) {
      state.player.invulnTimer = Math.max(0, state.player.invulnTimer - stepDt);
    }
    if (state.player.hitFlashTimer > 0) {
      state.player.hitFlashTimer = Math.max(0, state.player.hitFlashTimer - stepDt);
    }
    if (state.player.shakeTimer > 0) {
      state.player.shakeTimer = Math.max(0, state.player.shakeTimer - stepDt);
    }

    updatePlayerMotion(stepDt);
    updateCollectibles(stepDt);
    const gameEnded = updateObstacles(stepDt);
    if (gameEnded) {
      return; // Stop all remaining simulation work after final-life game over
    }

    updateBursts(stepDt);
    updatePopups(stepDt);
    updateSnow(state.reducedMotion ? stepDt * 0.45 : stepDt);
  }

  function tick(timestamp) {
    if (state.status !== GAME_STATES.PLAYING) {
      state.timing.rafId = null;
      return;
    }

    if (state.timing.lastTimestamp === 0) {
      state.timing.lastTimestamp = timestamp;
    }

    const rawDelta = (timestamp - state.timing.lastTimestamp) / 1000;
    state.timing.lastTimestamp = timestamp;

    // Clamp excessive delta (tab switch, sleep, debugger pause)
    const clampedDelta = Math.min(Math.max(rawDelta, 0), CONFIG.MAX_DELTA_SECONDS);
    state.timing.accumulator += clampedDelta;

    let steps = 0;
    while (
      state.status === GAME_STATES.PLAYING &&
      state.timing.accumulator >= CONFIG.FIXED_STEP_SECONDS &&
      steps < CONFIG.MAX_STEPS_PER_FRAME
    ) {
      updateFixed(CONFIG.FIXED_STEP_SECONDS);
      state.timing.accumulator -= CONFIG.FIXED_STEP_SECONDS;
      steps += 1;
    }

    // Drop leftover backlog if capped to prevent spiral of death
    if (steps === CONFIG.MAX_STEPS_PER_FRAME) {
      state.timing.accumulator = 0;
    }

    // Stop immediately if a fixed-step update ended or paused the game
    if (state.status !== GAME_STATES.PLAYING) {
      state.timing.rafId = null;
      return;
    }

    updateHud();
    render();

    state.timing.rafId = window.requestAnimationFrame(tick);
  }

  function startLoop() {
    if (state.timing.rafId !== null) {
      return; // Guard: never stack duplicate animation callbacks
    }
    state.timing.lastTimestamp = 0;
    state.timing.rafId = window.requestAnimationFrame(tick);
  }

  function stopLoop() {
    if (state.timing.rafId !== null) {
      window.cancelAnimationFrame(state.timing.rafId);
      state.timing.rafId = null;
    }
    state.timing.lastTimestamp = 0;
    state.timing.accumulator = 0;
  }

  // --------------------------------------------------------------------------
  // 8. PUBLIC LIFECYCLE CONTRACT
  // --------------------------------------------------------------------------
  function clearActiveSwipe() {
    state.input.activePointerId = null;
    state.input.swipeStartX = 0;
    state.input.swipeStartY = 0;
    state.input.swipeTriggered = false;
  }

  function resetRunState() {
    state.run.activeRunId = generateRunId();
    state.run.gameOverDispatched = false;
    state.run.score = 0;
    state.run.combo = 1;
    state.run.bestCombo = 1;
    state.run.comboTimer = 0;
    state.run.comboResetCount = 0;
    state.run.lives = CONFIG.MAX_LIVES;
    state.run.distance = 0;
    state.run.candies = 0;

    state.player.laneIndex = CONFIG.DEFAULT_LANE;
    state.player.visualLane = CONFIG.DEFAULT_LANE;
    state.player.tilt = 0;
    state.player.invulnTimer = 0;
    state.player.hitFlashTimer = 0;
    state.player.shakeTimer = 0;

    state.entities.nextObstacleId = 1;
    state.entities.nextCollectibleId = 1;
    state.entities.obstacles = [];
    state.entities.collectibles = [];
    state.entities.particles = [];
    state.entities.bursts = [];

    state.spawner.timer = CONFIG.GRACE_SECONDS;
    state.spawner.graceCandyTimer = 0.45;
    state.spawner.speed = CONFIG.BASE_SPEED;
    state.spawner.lastSafeLanes = [0, 1, 2];
    state.spawner.waveCount = 0;

    state.timing.elapsedSeconds = 0;
    state.timing.stepCount = 0;
    state.timing.accumulator = 0;
    // Every attempt begins at the exact same challenge RNG state.
    state.challenge.random = state.run.challenge
      ? createSeededRandom(state.run.challenge.seed)
      : null;

    state.input.leftHeld = false;
    state.input.rightHeld = false;
    clearActiveSwipe();
  }

  function startGame() {
    prepareAudio();
    stopLoop();
    const isLocalDuel = Boolean(document.documentElement &&
      document.documentElement.dataset &&
      document.documentElement.dataset.noelRunMode === "local-duel");
    const challengeConfig = !isLocalDuel ? state.challenge.config : null;
    if (isLocalDuel) state.challenge.config = null;
    // A challenge code locks the world; vehicle selection remains cosmetic.
    state.worldId = challengeConfig ? challengeConfig.worldId : readSelectedWorldId();
    state.vehicleId = readSelectedVehicleId();
    updateWorldHeading();
    buildStaticBackdropCache(false);
    state.run.mode = isLocalDuel
      ? "local-duel"
      : challengeConfig
        ? "challenge-duel"
        : "arcade";
    state.run.challenge = challengeConfig;
    // Local Duel and Challenge Duel both use the canonical Classic Rush rules.
    state.run.gameMode = state.run.mode === "arcade"
      ? readSelectedGameModeId()
      : DEFAULT_GAME_MODE_ID;
    resetRunState();
    transitionTo(GAME_STATES.PLAYING);

    // A run-start token lets the duel controller bind a result to the exact run it launched.
    document.dispatchEvent(new CustomEvent("noel:runstart", {
      detail: Object.freeze({
        runId: state.run.activeRunId,
        mode: state.run.mode,
        gameMode: state.run.gameMode,
        worldId: state.worldId,
        vehicleId: state.vehicleId,
        challenge: state.run.challenge,
      }),
    }));

    if (dom["pause-overlay"]) {
      dom["pause-overlay"].hidden = true;
    }

    showScreen("game-screen");
    updateHud();
    render();
    startLoop();
  }

  function pauseGame() {
    if (state.status !== GAME_STATES.PLAYING) {
      return;
    }

    stopLoop();
    clearActiveSwipe();
    transitionTo(GAME_STATES.PAUSED);

    if (dom["pause-overlay"]) {
      dom["pause-overlay"].hidden = false;
    }
  }

  function resumeGame() {
    if (state.status !== GAME_STATES.PAUSED) {
      return;
    }

    if (dom["pause-overlay"]) {
      dom["pause-overlay"].hidden = true;
    }

    transitionTo(GAME_STATES.PLAYING);
    startLoop();
  }

  function restartGame() {
    startGame();
  }

  function moveLeft() {
    if (state.status !== GAME_STATES.PLAYING) {
      return;
    }
    const previousLane = state.player.laneIndex;
    state.player.laneIndex = Math.max(0, previousLane - 1);
    if (state.player.laneIndex !== previousLane) playTone(300, 0.04, "triangle");
  }

  function moveRight() {
    if (state.status !== GAME_STATES.PLAYING) {
      return;
    }
    const previousLane = state.player.laneIndex;
    state.player.laneIndex = Math.min(CONFIG.LANE_COUNT - 1, previousLane + 1);
    if (state.player.laneIndex !== previousLane) playTone(300, 0.04, "triangle");
  }

  function abandonActiveRun() {
    if (state.run.activeRunId && !state.run.gameOverDispatched) {
      document.dispatchEvent(new CustomEvent("noel:runabandon", {
        detail: Object.freeze({
          runId: state.run.activeRunId,
          mode: state.run.mode,
          gameMode: state.run.gameMode,
          challenge: state.run.challenge,
        }),
      }));
    }
    stopLoop();
    clearActiveSwipe();
    state.input.leftHeld = false;
    state.input.rightHeld = false;
    state.run.activeRunId = null;
    state.run.gameOverDispatched = false;
    transitionTo(GAME_STATES.HOME);
  }

  function endGame() {
    // Only complete an active (PLAYING or PAUSED) run with a valid runId
    const canComplete =
      (state.status === GAME_STATES.PLAYING || state.status === GAME_STATES.PAUSED) &&
      Boolean(state.run.activeRunId) &&
      !state.run.gameOverDispatched;

    if (!canComplete) {
      return;
    }

    stopLoop();
    clearActiveSwipe();
    state.input.leftHeld = false;
    state.input.rightHeld = false;
    transitionTo(GAME_STATES.GAME_OVER);

    // Only Classic Rush updates the legacy arcade personal-best display.
    if (
      state.run.mode === "arcade" &&
      state.run.gameMode === "classic-rush" &&
      state.run.score > state.run.bestScore
    ) {
      state.run.bestScore = state.run.score;
    }

    updateHud();

    // Emit exactly one immutable result snapshot on document with bubbles: true
    // so both document and window listeners receive it.
    state.run.gameOverDispatched = true;
    const detail = Object.freeze({
      runId: state.run.activeRunId,
      score: Math.max(0, Math.floor(state.run.score)),
      distance: Math.max(0, Math.floor(state.run.distance)),
      candies: Math.max(0, Math.floor(state.run.candies)),
      bestCombo: Math.max(1, Math.floor(state.run.bestCombo)),
      // Additive metadata for achievements; existing five event fields remain unchanged.
      worldId: state.worldId,
      vehicleId: state.vehicleId,
      mode: state.run.mode,
      gameMode: state.run.gameMode,
      survivalTicks: state.timing.stepCount,
      challenge: state.run.challenge,
    });
    document.dispatchEvent(new CustomEvent("noel:gameover", { bubbles: true, detail }));
    if (dom["run-summary"]) dom["run-summary"].hidden = detail.mode !== "arcade";
    setHudText("run-candies", detail.candies);
    setHudText("run-combo", "×" + detail.bestCombo);
    setHudText("restart-button", detail.mode === "arcade" ? "PLAY AGAIN · BEAT YOUR BEST" : "PLAY AGAIN");

    showScreen("game-over-screen");
  }

  function returnToHome() {
    abandonActiveRun();
    showScreen("home-screen");
  }

  // --------------------------------------------------------------------------
  // 9. INPUT & EVENT INITIALIZATION (Bound once, deduplicated)
  // --------------------------------------------------------------------------
  function isTypingTarget(target) {
    if (!target || !target.tagName) return false;
    const tag = String(target.tagName).toUpperCase();
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(target.isContentEditable);
  }

  function handleKeyDown(event) {
    // Never hijack typing inside #player-name or other form controls
    if (isTypingTarget(event.target)) {
      return;
    }

    // One key press = one lane switch or toggle (ignore OS auto-repeat)
    if (event.repeat) {
      return;
    }

    const key = event.key;

    if (state.screen === "home-screen" && key === "Enter") {
      // Let focused menu buttons receive their native keyboard activation.
      if (event.target && ["BUTTON", "SUMMARY", "A"].includes(String(event.target.tagName).toUpperCase())) return;
      event.preventDefault();
      startGame();
      return;
    }

    if (state.screen === "game-over-screen" && key === "Enter") {
      // Let duel handoff / menu buttons activate normally; a duel must not auto-restart.
      if (state.run.mode === "local-duel" ||
        (event.target && String(event.target.tagName).toUpperCase() === "BUTTON")) return;
      event.preventDefault();
      if (dom["restart-button"] && !dom["restart-button"].hidden) {
        dom["restart-button"].click();
      } else {
        restartGame();
      }
      return;
    }

    if (state.screen !== "game-screen") {
      return;
    }

    if (key === "ArrowLeft" || key === "a" || key === "A") {
      event.preventDefault();
      state.input.leftHeld = true;
      moveLeft();
    } else if (key === "ArrowRight" || key === "d" || key === "D") {
      event.preventDefault();
      state.input.rightHeld = true;
      moveRight();
    } else if (key === " " || key === "p" || key === "P" || key === "Escape") {
      event.preventDefault();
      if (state.status === GAME_STATES.PLAYING) {
        pauseGame();
      } else if (state.status === GAME_STATES.PAUSED) {
        resumeGame();
      }
    }
  }

  function handleKeyUp(event) {
    const key = event.key;
    if (key === "ArrowLeft" || key === "a" || key === "A") {
      state.input.leftHeld = false;
    } else if (key === "ArrowRight" || key === "d" || key === "D") {
      state.input.rightHeld = false;
    }
  }

  function handleCanvasPointerDown(event) {
    if (state.status !== GAME_STATES.PLAYING) return;
    if (state.input.activePointerId !== null) return; // Ignore secondary touches

    state.input.activePointerId = event.pointerId;
    state.input.swipeStartX = event.clientX;
    state.input.swipeStartY = event.clientY;
    state.input.swipeTriggered = false;
  }

  function handleCanvasPointerMove(event) {
    if (state.status !== GAME_STATES.PLAYING) return;
    if (event.pointerId !== state.input.activePointerId || state.input.swipeTriggered) return;

    const startPt = clientToLogicalPoint(state.input.swipeStartX, state.input.swipeStartY);
    const dx = event.clientX - state.input.swipeStartX;
    const dy = event.clientY - state.input.swipeStartY;
    const threshold = computeEffectiveSwipeThreshold(startPt.rectWidth);

    // Require deliberate horizontal swipe (ignore mostly vertical gestures)
    if (Math.abs(dx) >= threshold && Math.abs(dx) > Math.abs(dy) * 1.2) {
      state.input.swipeTriggered = true;
      if (dx < 0) {
        moveLeft();
      } else {
        moveRight();
      }
    }
  }

  function handleCanvasPointerEnd(event) {
    if (event.pointerId === state.input.activePointerId) {
      clearActiveSwipe();
    }
  }

  function bindDirectionalButton(element, action) {
    if (!element) return;
    // Use pointerdown for mouse/touch (zero 300ms delay) and click only for keyboard activation (detail === 0)
    if (typeof window.PointerEvent === "function") {
      element.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        action();
      });
      element.addEventListener("click", (event) => {
        if (event.detail === 0) {
          action();
        }
      });
    } else {
      element.addEventListener("click", action);
    }
  }

  function handleVisibilityChange() {
    if (document.hidden) {
      if (state.status === GAME_STATES.PLAYING) {
        pauseGame();
      }
    } else {
      // Tab-suspension recovery: clear stale timestamps so resume never spikes dt
      state.timing.lastTimestamp = 0;
      state.timing.accumulator = 0;
    }
  }

  function handleViewportChange() {
    // Safe resize / orientation change: never restart gameplay or duplicate RAF loop
    const changed = syncCanvasResolution();
    clearActiveSwipe();
    if (changed || state.status !== GAME_STATES.PLAYING) {
      render();
    }
  }

  function bindReducedMotionListener() {
    if (typeof window.matchMedia !== "function") return;
    try {
      const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
      const onChange = (event) => {
        state.reducedMotion = Boolean(event && event.matches);
        if (state.reducedMotion) {
          state.entities.bursts = [];
          state.player.shakeTimer = 0;
        }
        render();
      };
      if (typeof mq.addEventListener === "function") {
        mq.addEventListener("change", onChange);
      } else if (typeof mq.addListener === "function") {
        mq.addListener(onChange);
      }
    } catch (_) {
      // Gracefully ignore restricted media-query environments
    }
  }

  function handleWindowBlur() {
    if (state.status === GAME_STATES.PLAYING) {
      pauseGame();
    }
  }

  function bindEvents() {
    if (dom["play-button"]) dom["play-button"].addEventListener("click", startGame);
    if (dom["pause-button"]) dom["pause-button"].addEventListener("click", pauseGame);
    if (dom["resume-button"]) dom["resume-button"].addEventListener("click", resumeGame);
    if (dom["pause-sound-button"]) dom["pause-sound-button"].addEventListener("click", toggleSound);
    if (dom["pause-home-button"]) dom["pause-home-button"].addEventListener("click", returnToHome);
    if (dom["restart-button"]) dom["restart-button"].addEventListener("click", restartGame);
    if (dom["home-button"]) dom["home-button"].addEventListener("click", returnToHome);
    bindDirectionalButton(dom["left-button"], moveLeft);
    bindDirectionalButton(dom["right-button"], moveRight);

    if (dom["game-canvas"]) {
      dom["game-canvas"].addEventListener("pointerdown", handleCanvasPointerDown);
      dom["game-canvas"].addEventListener("pointermove", handleCanvasPointerMove);
    }
    // A swipe may finish outside the canvas. Listen at window level so the
    // active pointer is always cleared when the browser receives its release.
    window.addEventListener("pointerup", handleCanvasPointerEnd);
    window.addEventListener("pointercancel", handleCanvasPointerEnd);

    if (dom["instructions-button"]) {
      dom["instructions-button"].addEventListener("click", () => {
        abandonActiveRun();
        showScreen("instructions-screen");
      });
    }
    if (dom["instructions-back-button"]) {
      dom["instructions-back-button"].addEventListener("click", returnToHome);
    }
    if (dom["leaderboard-button"]) {
      dom["leaderboard-button"].addEventListener("click", () => {
        abandonActiveRun();
        showScreen("leaderboard-screen");
      });
    }
    if (dom["leaderboard-back-button"]) {
      dom["leaderboard-back-button"].addEventListener("click", returnToHome);
    }
    if (typeof document.querySelector === "function") {
      const brandLink = document.querySelector(".brand-mark");
      if (brandLink) {
        brandLink.addEventListener("click", (event) => {
          event.preventDefault();
          returnToHome();
        });
      }
    }

    // Internal offline bridge used by the later Challenge Duel lobby. Configure
    // only between runs; malformed or unsupported rulesets are rejected.
    document.addEventListener("noel:challengeconfigure", (event) => {
      if (state.status === GAME_STATES.PLAYING || state.status === GAME_STATES.PAUSED) return;
      state.challenge.config = normalizeChallengeConfig(event && event.detail);
    });
    document.addEventListener("noel:challengeclear", () => {
      if (state.status === GAME_STATES.PLAYING || state.status === GAME_STATES.PAUSED) return;
      state.challenge.config = null;
      state.challenge.random = null;
    });

    document.addEventListener("noel:bestscore", handleBestScoreSync);
    document.addEventListener("noel:timeattackbest", handleTimeAttackBestSync);
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("keyup", handleKeyUp);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("blur", handleWindowBlur);
    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("orientationchange", handleViewportChange);
    if (window.visualViewport && typeof window.visualViewport.addEventListener === "function") {
      window.visualViewport.addEventListener("resize", handleViewportChange);
    }
    bindReducedMotionListener();
  }

  // --------------------------------------------------------------------------
  // 10. SAFE ONE-TIME INITIALIZATION
  // --------------------------------------------------------------------------
  function init() {
    if (state.initialized) {
      return false; // Repeated init is safely ignored (no duplicate listeners)
    }
    state.initialized = true;

    cacheAndValidateDom();
    updateSoundButton();
    state.reducedMotion = detectReducedMotion();
    initCanvas();
    buildStaticBackdropCache();
    initSnowflakes();
    bindEvents();
    updateHud();
    render();
    showScreen("home-screen");
    return true;
  }

  // Expose STRICTLY the 8 approved contract functions on window.NOEL_ENGINE
  // (zero internal helpers or mutable state leaked).
  window.NOEL_ENGINE = Object.freeze({
    startGame,
    pauseGame,
    resumeGame,
    restartGame,
    moveLeft,
    moveRight,
    endGame,
    showScreen,
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();




/*
 * K-00 recovered leaderboard integration.
 * Persistence remains outside NOEL_ENGINE and consumes only its immutable
 * noel:gameover snapshot. Original leaderboard requirements were recovered
 * independently from Sulaksh's PR #17; no alternative engine code is included.
 */
(() => {
  "use strict";

  const STORAGE_KEY = "noel.leaderboard.v1";
  const MAX_ENTRIES = 10;
  const MAX_SAVED_RUN_IDS = 1000;
  const INITIALS_PATTERN = /^[A-Za-z0-9 ._-]{1,24}$/;

  let entries = [];
  let savedRunIds = [];
  let personalBest = 0; // Legacy "best" remains the Classic Rush personal best.
  let timeAttackBest = 0;
  let pendingRun = null;
  let storageAvailable = true;

  const byId = (id) => document.getElementById(id);

  function safeScore(value) {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }

  function validRunPayload(value) {
    return Boolean(
      value &&
      typeof value.runId === "string" &&
      value.runId.length > 0 &&
      value.runId.length <= 128 &&
      safeScore(value.score) !== null &&
      safeScore(value.distance) !== null &&
      safeScore(value.candies) !== null &&
      Number.isSafeInteger(value.bestCombo) &&
      value.bestCombo >= 1
    );
  }

  function normalizeEntry(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const score = safeScore(value.score);
    const name = typeof value.name === "string" ? value.name.trim().toUpperCase() : "";
    if (
      typeof value.runId !== "string" ||
      value.runId.length === 0 ||
      value.runId.length > 128 ||
      score === null ||
      !INITIALS_PATTERN.test(name)
    ) return null;

    return {
      runId: value.runId,
      name,
      score,
      savedAt: Number.isSafeInteger(value.savedAt) && value.savedAt >= 0 ? value.savedAt : 0,
      // Migrate both current names and the earlier PR #15 / #17 mode identifiers.
      gameMode: value.gameMode === "time-attack" || value.mode === "time_attack"
        ? "time-attack"
        : "classic-rush",
    };
  }

  function rankEntries(rows) {
    const seen = new Set();
    const normalized = rows
      .map(normalizeEntry)
      .filter((entry) => {
        if (!entry || seen.has(entry.runId)) return false;
        seen.add(entry.runId);
        return true;
      })
      .sort((a, b) => b.score - a.score || a.savedAt - b.savedAt);
    // Keep up to ten records per incompatible scoring category.
    return [
      ...normalized.filter((entry) => entry.gameMode === "classic-rush").slice(0, MAX_ENTRIES),
      ...normalized.filter((entry) => entry.gameMode === "time-attack").slice(0, MAX_ENTRIES),
    ];
  }

  function load() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;

      const data = JSON.parse(raw);
      if (!data || typeof data !== "object" || Array.isArray(data)) return;

      entries = rankEntries(Array.isArray(data.entries) ? data.entries : []);
      const storedIds = Array.isArray(data.savedRunIds) ? data.savedRunIds : [];
      savedRunIds = storedIds
        .filter((id) => typeof id === "string" && id.length > 0 && id.length <= 128)
        .slice(-MAX_SAVED_RUN_IDS);

      entries.forEach((entry) => {
        if (!savedRunIds.includes(entry.runId)) savedRunIds.push(entry.runId);
      });
      savedRunIds = savedRunIds.slice(-MAX_SAVED_RUN_IDS);

      const storedBest = safeScore(data.best);
      const storedTimeAttackBest = safeScore(data.timeAttackBest);
      personalBest = Math.max(
        storedBest === null ? 0 : storedBest,
        ...entries.filter((entry) => entry.gameMode === "classic-rush").map((entry) => entry.score)
      );
      timeAttackBest = Math.max(
        storedTimeAttackBest === null ? 0 : storedTimeAttackBest,
        ...entries.filter((entry) => entry.gameMode === "time-attack").map((entry) => entry.score)
      );
    } catch (_) {
      storageAvailable = false;
      entries = [];
      savedRunIds = [];
      personalBest = 0;
      timeAttackBest = 0;
    }
  }

  function persist() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
        version: 1,
        entries,
        savedRunIds: savedRunIds.slice(-MAX_SAVED_RUN_IDS),
        best: personalBest,
        timeAttackBest,
      }));
      storageAvailable = true;
      return true;
    } catch (_) {
      storageAvailable = false;
      return false;
    }
  }

  function syncPersonalBest() {
    document.dispatchEvent(new CustomEvent("noel:bestscore", {
      detail: { bestScore: personalBest },
    }));

    const bestElement = byId("best-score-value");
    if (bestElement && !window.NOEL_ENGINE) {
      bestElement.textContent = String(personalBest).padStart(6, "0");
    }
  }

  function syncTimeAttackBest() {
    document.dispatchEvent(new CustomEvent("noel:timeattackbest", {
      detail: { bestScore: timeAttackBest },
    }));
  }

  function setStatus(message) {
    const status = byId("save-score-status");
    if (status) status.textContent = message;
  }

  function renderLeaderboard() {
    const list = byId("leaderboard-list");
    const empty = byId("leaderboard-empty");
    if (!list) return;

    list.textContent = "";
    const filter = byId("leaderboard-mode-filter");
    const selectedMode = filter && filter.value === "time-attack" ? "time-attack" : "classic-rush";
    const visibleEntries = entries.filter((entry) => entry.gameMode === selectedMode);
    visibleEntries.forEach((entry, index) => {
      const item = document.createElement("li");
      const rank = document.createElement("span");
      const initials = document.createElement("span");
      const mode = document.createElement("span");
      const score = document.createElement("strong");

      rank.textContent = String(index + 1).padStart(2, "0");
      initials.textContent = entry.name;
      mode.className = "leaderboard-mode";
      mode.textContent = entry.gameMode === "time-attack" ? "TIME ATTACK" : "CLASSIC RUSH";
      score.textContent = String(entry.score).padStart(6, "0");
      item.appendChild(rank);
      item.appendChild(initials);
      item.appendChild(mode);
      item.appendChild(score);
      list.appendChild(item);
    });

    if (empty) {
      empty.hidden = visibleEntries.length > 0;
      empty.textContent = selectedMode === "time-attack"
        ? "NO TIME ATTACK RECORDS YET. START A 60-SECOND RUN!"
        : "NO CLASSIC RUSH RECORDS YET. MAKE THE FIRST ONE!";
    }
  }

  function handleInitialsInput() {
    const input = byId("player-name");
    if (!input) return;
    input.value = input.value.replace(/[^a-z0-9 ._-]/gi, "").slice(0, 24);
  }

  function handleGameOver(event) {
    const payload = event && event.detail;
    if (!validRunPayload(payload)) return;
    // Clear stale arcade save state when the shared result screen shows a duel.
    if (payload.mode !== "arcade") {
      pendingRun = null;
      return;
    }

    // Copy only the frozen engine payload fields; never alter event.detail.
    pendingRun = Object.freeze({
      runId: payload.runId,
      score: payload.score,
      distance: payload.distance,
      candies: payload.candies,
      bestCombo: payload.bestCombo,
      gameMode: payload.gameMode === "time-attack" ? "time-attack" : "classic-rush",
    });

    const input = byId("player-name");
    const button = byId("save-score-button");
    if (input) input.value = "YOU";

    const alreadySaved = savedRunIds.includes(pendingRun.runId);
    if (button) {
      button.disabled = alreadySaved;
      button.textContent = alreadySaved ? "ALREADY SAVED" : "SAVE SCORE";
    }

    if (pendingRun.gameMode === "time-attack") {
      timeAttackBest = Math.max(timeAttackBest, pendingRun.score);
    } else {
      personalBest = Math.max(personalBest, pendingRun.score);
    }
    persist();
    syncPersonalBest();
    syncTimeAttackBest();
    renderLeaderboard();

    setStatus(alreadySaved
      ? "THIS RUN HAS ALREADY BEEN SAVED."
      : "EDIT YOUR NAME, OR RESTART / RETURN HOME TO SAVE.");
  }

  function saveScore() {
    const button = byId("save-score-button");
    const input = byId("player-name");

    if (!pendingRun || savedRunIds.includes(pendingRun.runId)) {
      if (button) button.disabled = true;
      setStatus("THIS RUN HAS ALREADY BEEN SAVED.");
      return;
    }

    const initials = input ? input.value.trim().replace(/\s+/g, " ") : "";
    if (!INITIALS_PATTERN.test(initials)) {
      setStatus("ENTER A VALID NAME (1–24 CHARACTERS).");
      if (input) {
        input.setCustomValidity("Enter 1 to 24 characters using letters, numbers, spaces, dots, dashes, or underscores.");
        input.reportValidity();
        input.focus();
      }
      return;
    }
    if (input) input.setCustomValidity("");

    const next = {
      runId: pendingRun.runId,
      name: initials,
      score: pendingRun.score,
      gameMode: pendingRun.gameMode,
      savedAt: Date.now(),
    };

    entries = rankEntries([...entries, next]);
    savedRunIds.push(pendingRun.runId);
    savedRunIds = [...new Set(savedRunIds)].slice(-MAX_SAVED_RUN_IDS);
    const persisted = persist();

    renderLeaderboard();
    if (button) {
      button.disabled = true;
      button.textContent = persisted ? "SCORE SAVED" : "SAVED THIS SESSION";
    }

    const madeTopTen = entries.some((entry) =>
      entry.runId === pendingRun.runId && entry.gameMode === pendingRun.gameMode
    );
    if (!persisted) {
      setStatus("SAVED FOR THIS SESSION. BROWSER STORAGE IS UNAVAILABLE.");
    } else if (madeTopTen) {
      setStatus("SCORE SAVED TO THE HALL OF FAME!");
    } else {
      setStatus("SCORE SAVED — KEEP CHASING THE TOP 10!");
    }
  }

  function initLeaderboard() {
    load();
    syncPersonalBest();
    syncTimeAttackBest();
    renderLeaderboard();

    const input = byId("player-name");
    const button = byId("save-score-button");
    const hallOfFame = byId("leaderboard-button");
    const modeFilter = byId("leaderboard-mode-filter");
    const saveBeforeLeaving = () => {
      if (pendingRun && !savedRunIds.includes(pendingRun.runId)) saveScore();
    };
    ["restart-button", "home-button"].forEach((id) => {
      const control = byId(id);
      if (control) control.addEventListener("click", saveBeforeLeaving, true);
    });

    if (modeFilter) modeFilter.addEventListener("change", renderLeaderboard);
    if (button) {
      button.disabled = true;
      button.addEventListener("click", saveScore);
    }
    if (input) {
      input.addEventListener("input", () => {
        handleInitialsInput();
        input.setCustomValidity("");
      });
    }
    if (hallOfFame) hallOfFame.addEventListener("click", renderLeaderboard);

    document.addEventListener("noel:gameover", handleGameOver);
    window.addEventListener("storage", (event) => {
      if (event.key !== STORAGE_KEY) return;
      entries = [];
      savedRunIds = [];
      personalBest = 0;
      timeAttackBest = 0;
      load();
      syncPersonalBest();
      syncTimeAttackBest();
      renderLeaderboard();
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initLeaderboard, { once: true });
  } else {
    initLeaderboard();
  }
})();




/*
 * A11 — NOËL Christmas Achievement System.
 * Independent progression module; consumes the immutable noel:gameover payload.
 * It never changes gameplay state, collision rules, score formulas or NOEL_ENGINE.
 */
(() => {
  "use strict";

  const STORAGE_KEY = "noel.achievements.v1";
  const MAX_RUN_IDS = 4096;
  const MAX_COUNTER = 1000000000;
  const MAX_COMBO = 8;

  const WORLD_IDS = Object.freeze(["silent-village", "midnight-sky", "aurora-peaks"]);
  const VEHICLE_IDS = Object.freeze(["santas-sleigh", "reindeer", "noel-express"]);

  const DEFINITIONS = Object.freeze([
    { id: "first-christmas", title: "First Christmas", description: "Complete your first valid run.", ornament: "★" },
    { id: "peppermint-collector", title: "Peppermint Collector", description: "Collect 25 peppermints across all completed runs.", ornament: "🍬" },
    { id: "christmas-traveller", title: "Christmas Traveller", description: "Travel 1,000 cumulative logical meters.", ornament: "❄" },
    { id: "combo-master", title: "Combo Master", description: "Reach the maximum ×8 combo multiplier.", ornament: "✦" },
    { id: "winter-explorer", title: "Winter Explorer", description: "Complete runs in all three Christmas worlds.", ornament: "🌟" },
    { id: "garage-explorer", title: "Garage Explorer", description: "Complete runs with all three Christmas vehicles.", ornament: "🔔" },
    { id: "personal-best", title: "Personal Best", description: "Beat an existing personal-best score.", ornament: "🏆" },
    { id: "christmas-legend", title: "Christmas Legend", description: "Unlock every other Christmas achievement.", ornament: "🎄" },
  ]);

  const DEFAULT_PROGRESS = () => ({
    runCount: 0,
    totalCandies: 0,
    totalMeters: 0,
    maxCombo: 1,
    worlds: [],
    vehicles: [],
    personalBestSeen: 0,
    personalBestEarned: false,
    processedRunIds: [],
    recentUnlocks: [],
  });

  let progress = DEFAULT_PROGRESS();
  let storageAvailable = true;
  let storageMessage = "Progress is saved on this device.";

  const byId = (id) => document.getElementById(id);
  const isSafeCount = (value) =>
    Number.isSafeInteger(value) && value >= 0 && value <= MAX_COUNTER;

  function uniqueAllowed(values, allowed) {
    if (!Array.isArray(values)) return [];
    return [...new Set(values.filter((value) => typeof value === "string" && allowed.includes(value)))];
  }

  function normalizeRunIds(values) {
    if (!Array.isArray(values)) return [];
    return [...new Set(values.filter((value) =>
      typeof value === "string" && value.length > 0 && value.length <= 128
    ))].slice(-MAX_RUN_IDS);
  }

  function readHudBest() {
    const element = byId("best-score-value");
    if (!element) return 0;
    const value = String(element.textContent || "").trim();
    if (!/^\d{1,16}$/.test(value)) return 0;
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
  }

  function loadProgress() {
    progress = DEFAULT_PROGRESS();
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const data = JSON.parse(raw);
        if (!data || typeof data !== "object" || Array.isArray(data) || data.version !== 1) {
          storageMessage = "Saved tree data was invalid. A fresh tree has started.";
        } else {
          progress.runCount = isSafeCount(data.runCount) ? data.runCount : 0;
          progress.totalCandies = isSafeCount(data.totalCandies) ? data.totalCandies : 0;
          progress.totalMeters = isSafeCount(data.totalMeters) ? data.totalMeters : 0;
          progress.maxCombo = Number.isSafeInteger(data.maxCombo)
            ? Math.max(1, Math.min(MAX_COMBO, data.maxCombo))
            : 1;
          progress.worlds = uniqueAllowed(data.worlds, WORLD_IDS);
          progress.vehicles = uniqueAllowed(data.vehicles, VEHICLE_IDS);
          progress.personalBestSeen = isSafeCount(data.personalBestSeen) ? data.personalBestSeen : 0;
          progress.personalBestEarned = data.personalBestEarned === true;
          progress.processedRunIds = normalizeRunIds(data.processedRunIds);
          progress.recentUnlocks = uniqueAllowed(
            data.recentUnlocks,
            DEFINITIONS.map((item) => item.id)
          ).slice(0, 8);
        }
      }
      progress.personalBestSeen = Math.max(progress.personalBestSeen, readHudBest());
    } catch (_) {
      storageAvailable = false;
      storageMessage = "Browser storage is unavailable. Ornaments will last for this session.";
    }
  }

  function saveProgress() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
        version: 1,
        runCount: progress.runCount,
        totalCandies: progress.totalCandies,
        totalMeters: progress.totalMeters,
        maxCombo: progress.maxCombo,
        worlds: progress.worlds,
        vehicles: progress.vehicles,
        personalBestSeen: progress.personalBestSeen,
        personalBestEarned: progress.personalBestEarned,
        processedRunIds: progress.processedRunIds.slice(-MAX_RUN_IDS),
        recentUnlocks: progress.recentUnlocks.slice(0, 8),
      }));
      storageAvailable = true;
      storageMessage = "Progress is saved on this device.";
      return true;
    } catch (_) {
      storageAvailable = false;
      storageMessage = "Browser storage is unavailable. Ornaments will last for this session.";
      return false;
    }
  }

  function validRun(event) {
    const detail = event && event.detail;
    if (!detail || typeof detail !== "object" || detail.mode === "challenge-duel") return null;
    if (
      typeof detail.runId !== "string" ||
      detail.runId.length === 0 ||
      detail.runId.length > 128 ||
      !isSafeCount(detail.score) ||
      !isSafeCount(detail.distance) ||
      !isSafeCount(detail.candies) ||
      !Number.isSafeInteger(detail.bestCombo) ||
      detail.bestCombo < 1
    ) return null;

    return {
      runId: detail.runId,
      score: detail.score,
      distance: detail.distance,
      candies: detail.candies,
      bestCombo: Math.min(MAX_COMBO, detail.bestCombo),
      mode: detail.mode === "local-duel" ? "local-duel" : "arcade",
      gameMode: detail.gameMode === "time-attack" ? "time-attack" : "classic-rush",
      worldId: WORLD_IDS.includes(detail.worldId) ? detail.worldId : null,
      vehicleId: VEHICLE_IDS.includes(detail.vehicleId) ? detail.vehicleId : null,
    };
  }

  function increment(current, amount) {
    return Math.min(MAX_COUNTER, current + amount);
  }

  function unlockedIds() {
    const earned = [];
    if (progress.runCount >= 1) earned.push("first-christmas");
    if (progress.totalCandies >= 25) earned.push("peppermint-collector");
    if (progress.totalMeters >= 1000) earned.push("christmas-traveller");
    if (progress.maxCombo >= MAX_COMBO) earned.push("combo-master");
    if (progress.worlds.length >= WORLD_IDS.length) earned.push("winter-explorer");
    if (progress.vehicles.length >= VEHICLE_IDS.length) earned.push("garage-explorer");
    if (progress.personalBestEarned) earned.push("personal-best");
    if (earned.length === DEFINITIONS.length - 1) earned.push("christmas-legend");
    return earned;
  }

  function progressFor(id) {
    switch (id) {
      case "first-christmas": return { current: Math.min(progress.runCount, 1), target: 1 };
      case "peppermint-collector": return { current: progress.totalCandies, target: 25 };
      case "christmas-traveller": return { current: progress.totalMeters, target: 1000 };
      case "combo-master": return { current: progress.maxCombo, target: MAX_COMBO };
      case "winter-explorer": return { current: progress.worlds.length, target: WORLD_IDS.length };
      case "garage-explorer": return { current: progress.vehicles.length, target: VEHICLE_IDS.length };
      case "personal-best": return { current: progress.personalBestEarned ? 1 : 0, target: 1 };
      case "christmas-legend": return { current: Math.min(unlockedIds().length, DEFINITIONS.length - 1), target: DEFINITIONS.length - 1 };
      default: return { current: 0, target: 1 };
    }
  }

  function appendText(parent, tag, className, value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = String(value);
    parent.appendChild(node);
    return node;
  }

  function render() {
    const earned = unlockedIds();
    const count = byId("achievement-count");
    const list = byId("achievement-list");
    const ornaments = byId("achievement-ornaments");
    const storage = byId("achievement-storage-status");
    const recent = byId("achievement-recent");

    if (count) count.textContent = earned.length + " / " + DEFINITIONS.length;
    if (storage) storage.textContent = storageMessage;
    if (recent) {
      const names = progress.recentUnlocks.map((id) => {
        const item = DEFINITIONS.find((entry) => entry.id === id);
        return item ? item.title : "";
      }).filter(Boolean);
      recent.textContent = names.length
        ? "RECENTLY EARNED: " + names.join(", ")
        : "Your first ornament is waiting.";
    }

    if (ornaments) {
      const nodes = ornaments.querySelectorAll("[data-achievement]");
      nodes.forEach((node) => {
        const id = node.getAttribute("data-achievement");
        const unlocked = earned.includes(id);
        node.classList.toggle("is-unlocked", unlocked);
        node.setAttribute("aria-label", unlocked ? "Unlocked ornament" : "Locked ornament");
      });
    }

    if (!list) return;
    list.textContent = "";
    DEFINITIONS.forEach((definition) => {
      const unlocked = earned.includes(definition.id);
      const meter = progressFor(definition.id);
      const item = document.createElement("li");
      item.className = unlocked ? "achievement-card is-unlocked" : "achievement-card is-locked";
      appendText(item, "span", "achievement-card-ornament", unlocked ? definition.ornament : "•");
      const copy = document.createElement("div");
      copy.className = "achievement-card-copy";
      appendText(copy, "strong", "achievement-card-title", definition.title);
      appendText(copy, "span", "achievement-card-description", definition.description);
      item.appendChild(copy);
      const right = document.createElement("div");
      right.className = "achievement-card-progress";
      appendText(right, "span", "achievement-card-state", unlocked ? "UNLOCKED" : "LOCKED");
      appendText(right, "span", "achievement-card-count", Math.min(meter.current, meter.target) + " / " + meter.target);
      item.appendChild(right);
      list.appendChild(item);
    });
  }

  function showScreen(screenId) {
    const engine = window.NOEL_ENGINE;
    if (engine && typeof engine.showScreen === "function") {
      engine.showScreen(screenId);
    }
  }

  function announceUnlocks(newIds) {
    const names = newIds.map((id) => {
      const item = DEFINITIONS.find((entry) => entry.id === id);
      return item ? item.title : "";
    }).filter(Boolean);

    const summary = names.length
      ? "NEW ORNAMENT" + (names.length > 1 ? "S EARNED: " : " EARNED: ") + names.join(", ") + ". VISIT YOUR CHRISTMAS TREE!"
      : "Run recorded. Keep playing to earn your next ornament.";

    const feedback = byId("achievement-feedback");
    const recent = byId("achievement-recent");
    if (feedback) feedback.textContent = summary;
    if (recent) recent.textContent = names.length
      ? "RECENTLY EARNED: " + names.join(", ")
      : summary;
  }

  function handleCompletedRun(event) {
    const run = validRun(event);
    if (!run || progress.processedRunIds.includes(run.runId)) return;

    const previous = unlockedIds();
    progress.processedRunIds.push(run.runId);
    progress.processedRunIds = progress.processedRunIds.slice(-MAX_RUN_IDS);

    progress.runCount = increment(progress.runCount, 1);
    progress.totalCandies = increment(progress.totalCandies, run.candies);
    progress.totalMeters = increment(progress.totalMeters, run.distance);
    progress.maxCombo = Math.max(progress.maxCombo, run.bestCombo);

    if (run.worldId && !progress.worlds.includes(run.worldId)) {
      progress.worlds.push(run.worldId);
    }
    if (run.vehicleId && !progress.vehicles.includes(run.vehicleId)) {
      progress.vehicles.push(run.vehicleId);
    }

    // Only a Classic Rush result can improve the Classic Rush personal-best milestone.
    if (run.mode !== "local-duel" && run.gameMode !== "time-attack") {
      if (progress.personalBestSeen > 0 && run.score > progress.personalBestSeen) {
        progress.personalBestEarned = true;
      }
      progress.personalBestSeen = Math.max(progress.personalBestSeen, run.score);
    }

    const current = unlockedIds();
    const justEarned = current.filter((id) => !previous.includes(id));
    progress.recentUnlocks = justEarned.slice(0, 8);
    saveProgress();
    render();
    announceUnlocks(justEarned);
  }

  function init() {
    loadProgress();
    render();

    const openButton = byId("achievement-button");
    const backButton = byId("achievement-back-button");
    if (openButton) {
      openButton.addEventListener("click", () => {
        render();
        showScreen("achievement-screen");
      });
    }
    if (backButton) {
      backButton.addEventListener("click", () => showScreen("home-screen"));
    }

    document.addEventListener("noel:gameover", handleCompletedRun);
    window.addEventListener("storage", (event) => {
      if (event.key !== STORAGE_KEY) return;
      loadProgress();
      render();
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();



/*
 * A12 — NOËL Local Duel controller.
 * Runs two separate ordinary engine sessions on one device; it does not seed or
 * synchronize obstacle courses. The engine remains the only simulation/RAF owner.
 */
(() => {
  "use strict";

  const WORLD_NAMES = Object.freeze({
    "silent-village": "SILENT VILLAGE",
    "midnight-sky": "MIDNIGHT SKY",
    "aurora-peaks": "AURORA PEAKS",
  });
  const VEHICLE_NAMES = Object.freeze({
    "santas-sleigh": "SANTA'S SLEIGH",
    "reindeer": "REINDEER",
    "noel-express": "NOËL EXPRESS",
  });

  const state = {
    active: false,
    stage: "idle",
    player: 0,
    runId: null,
    worldId: null,
    vehicleId: null,
    scores: { player1: null, player2: null },
    startedRunIds: [],
    completedRunIds: [],
  };

  const byId = (id) => document.getElementById(id);
  const engine = () => window.NOEL_ENGINE;
  const safeScore = (value) =>
    Number.isSafeInteger(value) && value >= 0 ? value : null;

  function selectedValue(name, fallback) {
    const selected = document.querySelector('input[name="' + name + '"]:checked');
    return selected && typeof selected.value === "string" ? selected.value : fallback;
  }

  function applySelection(name, value) {
    const choices = document.querySelectorAll('input[name="' + name + '"]');
    choices.forEach((choice) => {
      choice.checked = choice.value === value;
    });
  }

  function setText(id, value) {
    const node = byId(id);
    if (node) node.textContent = String(value);
  }

  function showScreen(id) {
    const api = engine();
    if (api && typeof api.showScreen === "function") api.showScreen(id);
  }

  function clearResultPresentation() {
    const screen = byId("game-over-screen");
    if (screen) screen.classList.remove("is-duel-result");
    const result = byId("duel-run-result");
    if (result) result.hidden = true;
    const scoreEntry = byId("arcade-score-entry");
    if (scoreEntry) scoreEntry.hidden = false;
    const restart = byId("restart-button");
    if (restart) restart.hidden = false;
    setText("game-over-eyebrow", "RUN COMPLETE");
    setText("game-over-title", "GAME OVER");
    setText("game-over-copy", "Your Christmas run is in the books.");
    setText("final-score-label", "FINAL SCORE");
  }

  function clearComparisonPresentation() {
    setText("duel-player-one-score", "—");
    setText("duel-player-two-score", "—");
    setText("duel-winner-message", "The duel is complete.");
  }

  function resetDuelState() {
    state.active = false;
    state.stage = "idle";
    state.player = 0;
    state.runId = null;
    state.worldId = null;
    state.vehicleId = null;
    state.scores = { player1: null, player2: null };
    state.startedRunIds = [];
    state.completedRunIds = [];
    clearComparisonPresentation();
    if (document.documentElement && document.documentElement.dataset) {
      document.documentElement.dataset.noelRunMode = "arcade";
    }
    clearResultPresentation();
  }

  function renderLobby() {
    setText("duel-world-setting", WORLD_NAMES[state.worldId] || "SILENT VILLAGE");
    setText("duel-vehicle-setting", VEHICLE_NAMES[state.vehicleId] || "SANTA'S SLEIGH");
    setText("duel-lobby-status",
      "Both players will use " + (WORLD_NAMES[state.worldId] || "SILENT VILLAGE") +
      " and " + (VEHICLE_NAMES[state.vehicleId] || "SANTA'S SLEIGH") +
      ". Courses are generated independently.");
  }

  function openLobby() {
    resetDuelState();
    state.active = true;
    state.stage = "lobby";
    state.worldId = selectedValue("selected-world", "silent-village");
    state.vehicleId = selectedValue("selected-vehicle", "santas-sleigh");
    renderLobby();
    showScreen("local-duel-lobby");
  }

  function startPlayer(player) {
    if (!state.active || ![1, 2].includes(player)) return;
    if (player === 1 && state.scores.player1 !== null) return;
    if (player === 2 && (state.scores.player1 === null || state.scores.player2 !== null)) return;

    state.player = player;
    state.stage = player === 1 ? "player-one-playing" : "player-two-playing";
    state.runId = null;

    // Keep the initial lobby selection fixed for both engine resets.
    applySelection("selected-world", state.worldId);
    applySelection("selected-vehicle", state.vehicleId);
    if (document.documentElement && document.documentElement.dataset) {
      document.documentElement.dataset.noelRunMode = "local-duel";
    }

    const api = engine();
    if (!api || typeof api.startGame !== "function") {
      resetDuelState();
      showScreen("home-screen");
      return;
    }
    api.startGame();
  }

  function handleRunStart(event) {
    if (!state.active || !["player-one-playing", "player-two-playing"].includes(state.stage)) return;
    const detail = event && event.detail;
    if (
      !detail ||
      detail.mode !== "local-duel" ||
      typeof detail.runId !== "string" ||
      detail.runId.length === 0 ||
      detail.runId.length > 128 ||
      detail.worldId !== state.worldId ||
      detail.vehicleId !== state.vehicleId ||
      state.startedRunIds.includes(detail.runId)
    ) return;

    state.runId = detail.runId;
    state.startedRunIds.push(detail.runId);
    state.startedRunIds = state.startedRunIds.slice(-8);
  }

  function renderPlayerResult(player, score) {
    const screen = byId("game-over-screen");
    const result = byId("duel-run-result");
    const scoreEntry = byId("arcade-score-entry");
    const restart = byId("restart-button");
    if (screen) screen.classList.add("is-duel-result");
    if (result) result.hidden = false;
    if (scoreEntry) scoreEntry.hidden = true;
    if (restart) restart.hidden = true;

    setText("game-over-eyebrow", "LOCAL DUEL · INDEPENDENT RUN");
    setText("game-over-title", player === 1 ? "PLAYER 1 RESULT" : "PLAYER 2 RESULT");
    setText("game-over-copy",
      player === 1
        ? "Player 1's score is locked. Pass the device to Player 2."
        : "Both independent runs are complete. Compare the final scores.");
    setText("final-score-label", "PLAYER " + player + " SCORE");
    setText("duel-run-instructions",
      player === 1
        ? "PLAYER 1 FINISHED · PLAYER 2, TAKE YOUR TURN WHEN READY."
        : "PLAYER 2 FINISHED · VIEW THE FINAL DUEL SCOREBOARD.");
    const next = byId("duel-next-button");
    if (next) {
      next.hidden = false;
      next.textContent = player === 1 ? "PLAYER 2 READY" : "VIEW FINAL COMPARISON";
    }
    setText("final-score-value", String(score).padStart(6, "0"));
  }

  function handleGameOver(event) {
    const detail = event && event.detail;
    if (
      !state.active ||
      !["player-one-playing", "player-two-playing"].includes(state.stage) ||
      !detail ||
      detail.mode !== "local-duel" ||
      typeof detail.runId !== "string" ||
      detail.runId !== state.runId ||
      state.completedRunIds.includes(detail.runId)
    ) return;

    const score = safeScore(detail.score);
    if (score === null) return;

    const player = state.player;
    if (player === 1 && state.stage === "player-one-playing" && state.scores.player1 === null) {
      state.scores.player1 = score;
      state.stage = "player-one-result";
    } else if (player === 2 && state.stage === "player-two-playing" &&
      state.scores.player1 !== null && state.scores.player2 === null) {
      state.scores.player2 = score;
      state.stage = "player-two-result";
    } else {
      return;
    }

    state.completedRunIds.push(detail.runId);
    state.runId = null;
    renderPlayerResult(player, score);
  }

  function showComparison() {
    if (!state.active || state.stage !== "player-two-result" ||
      state.scores.player1 === null || state.scores.player2 === null) return;

    const one = state.scores.player1;
    const two = state.scores.player2;
    setText("duel-player-one-score", String(one).padStart(6, "0"));
    setText("duel-player-two-score", String(two).padStart(6, "0"));

    if (one > two) {
      setText("duel-winner-message", "PLAYER 1 WINS!");
    } else if (two > one) {
      setText("duel-winner-message", "PLAYER 2 WINS!");
    } else {
      setText("duel-winner-message", "IT'S A TIE!");
    }
    state.stage = "complete";
    showScreen("duel-results-screen");
  }

  function prepareRematch() {
    if (!state.active || state.stage !== "complete") return;
    state.scores = { player1: null, player2: null };
    state.startedRunIds = [];
    state.completedRunIds = [];
    state.player = 0;
    state.runId = null;
    state.stage = "lobby";
    clearComparisonPresentation();
    if (document.documentElement && document.documentElement.dataset) {
      document.documentElement.dataset.noelRunMode = "arcade";
    }
    clearResultPresentation();
    renderLobby();
    setText("duel-lobby-status", "Rematch ready. Player 1 takes the first turn.");
    showScreen("local-duel-lobby");
  }

  function leaveDuel() {
    resetDuelState();
  }

  function handleRunAbandon(event) {
    const detail = event && event.detail;
    if (
      !state.active ||
      !detail ||
      detail.mode !== "local-duel" ||
      !state.runId ||
      detail.runId !== state.runId
    ) return;

    // An abandoned turn cancels the whole duel; it never becomes a score result.
    leaveDuel();
    setText("duel-lobby-status", "Duel cancelled. An abandoned run was not counted.");
  }

  function init() {
    const openButton = byId("local-duel-button");
    const startButton = byId("duel-start-button");
    const lobbyBack = byId("duel-lobby-back-button");
    const nextButton = byId("duel-next-button");
    const rematchButton = byId("duel-rematch-button");
    const duelHome = byId("duel-home-button");
    const arcadeHome = byId("home-button");

    if (openButton) openButton.addEventListener("click", openLobby);
    if (startButton) startButton.addEventListener("click", () => startPlayer(1));
    if (lobbyBack) lobbyBack.addEventListener("click", () => {
      leaveDuel();
      showScreen("home-screen");
    });
    if (nextButton) nextButton.addEventListener("click", () => {
      if (state.stage === "player-one-result") startPlayer(2);
      else if (state.stage === "player-two-result") showComparison();
    });
    if (rematchButton) rematchButton.addEventListener("click", prepareRematch);
    if (duelHome) duelHome.addEventListener("click", () => {
      leaveDuel();
      showScreen("home-screen");
    });
    if (arcadeHome) arcadeHome.addEventListener("click", leaveDuel);

    const brand = document.querySelector(".brand-mark");
    if (brand) brand.addEventListener("click", leaveDuel);

    document.addEventListener("noel:runstart", handleRunStart);
    document.addEventListener("noel:gameover", handleGameOver);
    document.addEventListener("noel:runabandon", handleRunAbandon);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();


/*
 * A14 — Offline NOËL score postcard.
 * Personal-best ghost replay is intentionally not enabled: the legacy PR #19
 * ghost sampled rendered-time lane positions and lacks fixed-step input events,
 * game/rule versioning and deterministic course compatibility.
 */
(() => {
  "use strict";

  const STORAGE_KEY = "noel.leaderboard.v1";
  const WORLD_NAMES = Object.freeze({
    "silent-village": "SILENT VILLAGE",
    "midnight-sky": "MIDNIGHT SKY",
    "aurora-peaks": "AURORA PEAKS",
  });
  const VEHICLE_NAMES = Object.freeze({
    "santas-sleigh": "SANTA'S SLEIGH",
    "reindeer": "REINDEER",
    "noel-express": "NOËL EXPRESS",
  });
  const MODE_NAMES = Object.freeze({
    "classic-rush": "CLASSIC RUSH",
    "time-attack": "TIME ATTACK",
  });

  let activeRun = null;
  let renderedRunId = null;
  let postcardText = "";

  const byId = (id) => document.getElementById(id);

  function safeScore(value) {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }

  function readPreviousBest(gameMode) {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return 0;
      const data = JSON.parse(raw);
      if (!data || typeof data !== "object" || Array.isArray(data)) return 0;
      const key = gameMode === "time-attack" ? "timeAttackBest" : "best";
      const value = data[key];
      return safeScore(value) === null ? 0 : value;
    } catch (_) {
      return null;
    }
  }

  function setStatus(message) {
    const node = byId("postcard-status");
    if (node) node.textContent = message;
  }

  function drawTree(ctx, x, y, scale) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.fillStyle = "#684322";
    ctx.fillRect(-8, 24, 16, 28);
    ctx.fillStyle = "#164b35";
    ctx.beginPath();
    ctx.moveTo(0, -76);
    ctx.lineTo(-43, -5);
    ctx.lineTo(43, -5);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0, -43);
    ctx.lineTo(-54, 28);
    ctx.lineTo(54, 28);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#d9b675";
    ctx.beginPath();
    ctx.moveTo(0, -91);
    ctx.lineTo(7, -77);
    ctx.lineTo(22, -75);
    ctx.lineTo(11, -65);
    ctx.lineTo(14, -50);
    ctx.lineTo(0, -58);
    ctx.lineTo(-14, -50);
    ctx.lineTo(-11, -65);
    ctx.lineTo(-22, -75);
    ctx.lineTo(-7, -77);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#a52235";
    ctx.fillRect(-27, -12, 8, 8);
    ctx.fillRect(18, 6, 8, 8);
    ctx.fillStyle = "#f5edd9";
    ctx.fillRect(-4, -34, 8, 8);
    ctx.restore();
  }

  function drawPostcard(run, recordLabel) {
    const canvas = byId("postcard-canvas");
    if (!canvas || typeof canvas.getContext !== "function") return false;
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;

    const width = canvas.width;
    const height = canvas.height;
    const world = WORLD_NAMES[run.worldId] || "SILENT VILLAGE";
    const vehicle = VEHICLE_NAMES[run.vehicleId] || "SANTA'S SLEIGH";
    const mode = MODE_NAMES[run.gameMode] || "CLASSIC RUSH";
    const score = Number.isFinite(Number(run.score)) ? Math.max(0, Math.floor(Number(run.score))) : 0;
    const distance = Number.isFinite(Number(run.distance)) ? Math.max(0, Math.floor(Number(run.distance))) : 0;
    const candies = Number.isFinite(Number(run.candies)) ? Math.max(0, Math.floor(Number(run.candies))) : 0;
    const bestCombo = Number.isFinite(Number(run.bestCombo)) ? Math.max(1, Math.floor(Number(run.bestCombo))) : 1;

    // 1. Rich midnight-to-evergreen backdrop with warm right-side tree aura
    const gradient = ctx.createLinearGradient(0, 0, width, height);
    gradient.addColorStop(0, "#091826");
    gradient.addColorStop(0.52, "#102b25");
    gradient.addColorStop(1, "#071610");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);

    const treeAura = ctx.createRadialGradient(755, 310, 20, 755, 310, 240);
    treeAura.addColorStop(0, "rgba(255, 228, 162, 0.16)");
    treeAura.addColorStop(0.55, "rgba(63, 150, 106, 0.12)");
    treeAura.addColorStop(1, "rgba(7, 22, 16, 0)");
    ctx.fillStyle = treeAura;
    ctx.fillRect(0, 0, width, height);

    // 2. Subtle etched crystal snowflake watermark behind the title & score
    ctx.save();
    ctx.translate(220, 260);
    ctx.strokeStyle = "rgba(185, 220, 225, 0.08)";
    ctx.lineWidth = 2.5;
    for (let i = 0; i < 6; i += 1) {
      ctx.save();
      ctx.rotate((i * Math.PI) / 3);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -170);
      ctx.moveTo(0, -108);
      ctx.lineTo(-34, -142);
      ctx.moveTo(0, -108);
      ctx.lineTo(34, -142);
      ctx.moveTo(0, -64);
      ctx.lineTo(-22, -88);
      ctx.moveTo(0, -64);
      ctx.lineTo(22, -88);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();

    // 3. Double gold border + air-mail candy-stripe corners
    ctx.strokeStyle = "#d9b675";
    ctx.lineWidth = 6;
    ctx.strokeRect(20, 20, width - 40, height - 40);
    ctx.strokeStyle = "rgba(245, 237, 217, 0.36)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(32, 32, width - 64, height - 64);

    // Festive cranberry/ivory airmail stripe ticks along top & bottom edge
    for (let x = 44; x < width - 56; x += 26) {
      ctx.fillStyle = (Math.floor(x / 26) % 2 === 0) ? "rgba(165, 34, 53, 0.72)" : "rgba(245, 237, 217, 0.36)";
      ctx.fillRect(x, 26, 14, 3);
      ctx.fillRect(x, height - 29, 14, 3);
    }

    // Scattered delicate stars
    for (let i = 0; i < 32; i += 1) {
      const sx = 52 + ((i * 151) % 856);
      const sy = 50 + ((i * 89) % 490);
      const ss = i % 5 === 0 ? 3 : 2;
      ctx.fillStyle = i % 3 === 0 ? "#ffe4a2" : "#b9dce1";
      ctx.globalAlpha = 0.25 + (i % 4) * 0.14;
      ctx.fillRect(sx, sy, ss, ss);
    }
    ctx.globalAlpha = 1;

    // 4. Coded ASCII Fairy Christmas Tree on the right side
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "700 12px ui-monospace, 'SF Mono', Menlo, monospace";
    const tCols = 29;
    const tRows = 25;
    const tMid = (tCols - 1) / 2;
    const tX0 = 758;
    const tY0 = 152;
    const tGlyphs = "#%@*+~oO";
    const tCanopy = ["#246b4f", "#32845e", "#46a073", "#64b88a"];
    const tLights = ["#ffe4a2", "#f5edd9", "#e8636c", "#b9dce1"];
    for (let r = 0; r < tRows; r += 1) {
      let halfW = 0;
      let kind = "canopy";
      if (r <= 2) { halfW = r === 0 ? 0 : r === 1 ? 1.2 : 0.6; kind = "star"; }
      else if (r <= 20) {
        const t = (r - 3) / 17;
        halfW = 1.2 + t * 11.4 + ((r - 3) % 5) * 0.65;
      } else if (r <= 22) { halfW = 1.6; kind = "trunk"; }
      else { halfW = r === 23 ? 8.5 : 5.5; kind = "floor"; }

      for (let c = 0; c < tCols; c += 1) {
        const dx = Math.abs(c - tMid);
        if (dx > halfW + 0.2) continue;
        const h = Math.abs(Math.sin(c * 127.1 + r * 311.7) * 43758.5453) % 1;
        const px = tX0 + (c - tMid) * 9.5;
        const py = tY0 + r * 13.5;
        if (kind === "star") {
          ctx.fillStyle = "#ffe4a2";
          ctx.fillText(r === 1 ? "@" : "*", px, py);
        } else if (kind === "trunk") {
          ctx.fillStyle = h > 0.5 ? "#8c5634" : "#b77e4c";
          ctx.fillText("#", px, py);
        } else if (kind === "floor") {
          if (h < 0.38) continue;
          ctx.fillStyle = "rgba(255, 228, 162, 0.45)";
          ctx.fillText(h > 0.72 ? "*" : "·", px, py);
        } else {
          const isGarland = Math.abs(((c - tMid) * 0.4 + r) % 5.6 - 2.8) < 0.58 && h > 0.3;
          ctx.fillStyle = isGarland ? tLights[Math.floor(h * 100) % 4] : tCanopy[Math.floor(h * 4)];
          ctx.fillText(isGarland ? "O" : tGlyphs[Math.floor(h * tGlyphs.length)], px, py);
        }
      }
    }
    ctx.restore();

    // 5. Circular vintage North Pole postmark stamp (top-right)
    ctx.save();
    ctx.translate(822, 108);
    ctx.rotate(-0.14);
    ctx.strokeStyle = "rgba(217, 182, 117, 0.55)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 44, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, 36, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "rgba(217, 182, 117, 0.82)";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "700 8px ui-monospace, Menlo, monospace";
    ctx.fillText("NORTH POLE", 0, -14);
    ctx.font = "700 10px ui-monospace, Menlo, monospace";
    ctx.fillText("25 DEC", 0, 0);
    ctx.font = "700 8px ui-monospace, Menlo, monospace";
    ctx.fillText("2026 · AIR", 0, 14);
    // Wavy cancellation lines
    ctx.strokeStyle = "rgba(217, 182, 117, 0.28)";
    ctx.lineWidth = 1.2;
    for (let w = -10; w <= 10; w += 10) {
      ctx.beginPath();
      ctx.moveTo(-76, w);
      ctx.bezierCurveTo(-64, w - 5, -56, w + 5, -45, w);
      ctx.stroke();
    }
    ctx.restore();

    // 6. Left-column frosted Didot header & hero score
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "rgba(217, 182, 117, 0.88)";
    ctx.font = "700 11px ui-monospace, 'SF Mono', Menlo, monospace";
    ctx.fillText("S Y N A R C H Y   ·   A I R   M A I L", 72, 86);

    const logoGrad = ctx.createLinearGradient(0, 96, 0, 162);
    logoGrad.addColorStop(0, "#f5edd9");
    logoGrad.addColorStop(1, "#b9dce1");
    ctx.fillStyle = logoGrad;
    ctx.font = "900 58px Didot, 'Palatino Linotype', Georgia, serif";
    ctx.fillText("NOËL", 70, 148);

    ctx.fillStyle = "#ffe4a2";
    ctx.font = "700 14px 'Avenir Next', system-ui, sans-serif";
    ctx.fillText("CHRISTMAS RUSH  ·  " + mode, 74, 174);

    // Subtle divider line
    ctx.strokeStyle = "rgba(217, 182, 117, 0.42)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(72, 194);
    ctx.lineTo(548, 194);
    ctx.stroke();

    ctx.fillStyle = "#9fd0d9";
    ctx.font = "700 11px ui-monospace, 'SF Mono', Menlo, monospace";
    ctx.fillText("FINAL SCORE  ·  " + world, 72, 224);

    ctx.fillStyle = "#ffe4a2";
    ctx.font = "900 76px Didot, 'Palatino Linotype', Georgia, serif";
    ctx.fillText(String(score).padStart(6, "0"), 68, 298);

    ctx.fillStyle = "#c2d0c2";
    ctx.font = "600 15px ui-monospace, 'SF Mono', Menlo, monospace";
    ctx.fillText(vehicle + "  ·  " + recordLabel, 72, 330);

    // 7. Full 4-stat run strip
    const stats = [
      { label: "DISTANCE", value: distance + " m" },
      { label: "CANDIES", value: String(candies) },
      { label: "MAX COMBO", value: "×" + bestCombo },
      { label: "EDITION", value: "2026" }
    ];
    for (let i = 0; i < stats.length; i += 1) {
      const bx = 72 + i * 122;
      const by = 362;
      ctx.fillStyle = "rgba(7, 22, 16, 0.72)";
      ctx.fillRect(bx, by, 112, 62);
      ctx.strokeStyle = "rgba(185, 220, 225, 0.36)";
      ctx.lineWidth = 1;
      ctx.strokeRect(bx, by, 112, 62);
      ctx.fillStyle = "#9fd0d9";
      ctx.font = "700 9px ui-monospace, Menlo, monospace";
      ctx.fillText(stats[i].label, bx + 12, by + 22);
      ctx.fillStyle = "#f5edd9";
      ctx.font = "700 20px ui-monospace, 'SF Mono', Menlo, monospace";
      ctx.fillText(stats[i].value, bx + 12, by + 48);
    }

    // 8. Handwritten Bradley Hand signature + properly padded footer (safe above y=566!)
    ctx.textAlign = "left";
    ctx.fillStyle = "#d9b675";
    ctx.font = "600 20px 'Bradley Hand', 'Segoe Print', Georgia, cursive";
    ctx.fillText("Made with ♥ in the North Pole", 72, 534);

    ctx.textAlign = "right";
    ctx.fillStyle = "rgba(194, 208, 194, 0.85)";
    ctx.font = "700 11px ui-monospace, Menlo, monospace";
    ctx.fillText("AN OFFLINE CHRISTMAS CHALLENGE", width - 56, 520);
    ctx.fillStyle = "#ffe4a2";
    ctx.fillText("TEAM SYNARCHY · NOËL ARCADE", width - 56, 540);
    return true;
  }

  function revealManualFallback(message) {
    const field = byId("postcard-fallback");
    const label = document.querySelector(".postcard-fallback-label");
    if (field) {
      field.value = postcardText;
      field.hidden = false;
      field.focus();
      field.select();
    }
    if (label) label.hidden = false;
    setStatus(message + " Select the text below and copy it manually.");
  }

  function onRunStart(event) {
    const detail = event && event.detail;
    const panel = byId("postcard-panel");
    if (panel) panel.hidden = true;
    const field = byId("postcard-fallback");
    const label = document.querySelector(".postcard-fallback-label");
    if (field) field.hidden = true;
    if (label) label.hidden = true;
    if (!detail || typeof detail.runId !== "string" || !detail.runId ||
        detail.mode !== "arcade") {
      activeRun = null;
      return;
    }
    const gameMode = MODE_NAMES[detail.gameMode] ? detail.gameMode : "classic-rush";
    activeRun = {
      runId: detail.runId,
      gameMode,
      previousBest: readPreviousBest(gameMode),
    };
    renderedRunId = null;
  }

  function onGameOver(event) {
    const detail = event && event.detail;
    if (!detail || !activeRun || detail.runId !== activeRun.runId ||
        renderedRunId === detail.runId || detail.mode !== "arcade") return;

    const score = safeScore(detail.score);
    if (score === null ||
        !Object.prototype.hasOwnProperty.call(WORLD_NAMES, detail.worldId) ||
        !Object.prototype.hasOwnProperty.call(VEHICLE_NAMES, detail.vehicleId)) {
      activeRun = null;
      return;
    }

    const run = {
      score,
      distance: Number.isFinite(Number(detail.distance)) ? Math.max(0, Math.floor(Number(detail.distance))) : 0,
      candies: Number.isFinite(Number(detail.candies)) ? Math.max(0, Math.floor(Number(detail.candies))) : 0,
      bestCombo: Number.isFinite(Number(detail.bestCombo)) ? Math.max(1, Math.floor(Number(detail.bestCombo))) : 1,
      worldId: detail.worldId,
      vehicleId: detail.vehicleId,
      gameMode: activeRun.gameMode,
    };
    const recordLabel = activeRun.previousBest === null
      ? "PERSONAL RECORD STATUS UNAVAILABLE"
      : score > activeRun.previousBest
        ? "NEW PERSONAL BEST!"
        : "PERSONAL BEST CHALLENGE CONTINUES";
    postcardText = [
      "NOËL — CHRISTMAS RUSH",
      "FINAL SCORE: " + String(score).padStart(6, "0"),
      "WORLD: " + WORLD_NAMES[run.worldId],
      "VEHICLE: " + VEHICLE_NAMES[run.vehicleId],
      "MODE: " + MODE_NAMES[run.gameMode],
      recordLabel,
    ].join("\n");

    const panel = byId("postcard-panel");
    if (panel) panel.hidden = false;
    const caption = byId("postcard-caption");
    if (caption) caption.textContent = "A real result from your " + MODE_NAMES[run.gameMode] + " run.";
    if (activeRun.previousBest === null) {
      setStatus("Run saved to this postcard. Personal-record storage could not be read.");
    } else {
      setStatus(recordLabel);
    }
    if (!drawPostcard(run, recordLabel)) {
      setStatus("Postcard preview is unavailable in this browser. Use the text fallback below.");
      revealManualFallback("Postcard image generation is unavailable.");
    } else {
      const field = byId("postcard-fallback");
      if (field) field.value = postcardText;
    }
    renderedRunId = detail.runId;
    activeRun = null;
  }

  function savePostcard() {
    const canvas = byId("postcard-canvas");
    if (!canvas || typeof canvas.toBlob !== "function") {
      revealManualFallback("PNG saving is unavailable in this browser.");
      return;
    }
    try {
      canvas.toBlob((blob) => {
        if (!blob) {
          revealManualFallback("The browser could not create the postcard PNG.");
          return;
        }
        try {
          const url = URL.createObjectURL(blob);
          const link = document.createElement("a");
          link.href = url;
          link.download = "noel-christmas-postcard.png";
          document.body.appendChild(link);
          link.click();
          link.remove();
          window.setTimeout(() => URL.revokeObjectURL(url), 1500);
          setStatus("POSTCARD PNG READY — CHECK YOUR DOWNLOADS.");
        } catch (_) {
          revealManualFallback("The browser blocked the postcard download.");
        }
      }, "image/png");
    } catch (_) {
      revealManualFallback("Postcard PNG saving failed.");
    }
  }

  async function copyText() {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(postcardText);
        setStatus("POSTCARD TEXT COPIED.");
        return;
      } catch (_) {
        // Continue to the visible manual-copy fallback.
      }
    }
    revealManualFallback("Clipboard access is unavailable.");
  }

  async function copyPostcard() {
    const canvas = byId("postcard-canvas");
    if (canvas && typeof canvas.toBlob === "function" &&
        navigator.clipboard && typeof navigator.clipboard.write === "function" &&
        typeof ClipboardItem !== "undefined") {
      try {
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
        if (!blob) throw new Error("PNG encoding failed");
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        setStatus("POSTCARD IMAGE COPIED.");
        return;
      } catch (_) {
        await copyText();
        return;
      }
    }
    await copyText();
  }

  function init() {
    const saveButton = byId("postcard-save-button");
    const copyButton = byId("postcard-copy-button");
    if (saveButton) saveButton.addEventListener("click", savePostcard);
    if (copyButton) copyButton.addEventListener("click", copyPostcard);
    document.addEventListener("noel:challengeclear", () => {
      const panel = byId("challenge-results-panel");
      const resultsButton = byId("challenge-results-button");
      if (panel) panel.hidden = true;
      if (resultsButton) resultsButton.hidden = true;
      currentEntry = null;
    });
    document.addEventListener("noel:runstart", onRunStart);
    document.addEventListener("noel:gameover", onGameOver);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();


/*
 * C05 — Offline Challenge Duel lobby and shareable challenge-code controller.
 * The engine remains the only owner of gameplay, seeded RNG and animation.
 */
(() => {
  "use strict";

  const RULESET_VERSION = 1;
  const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const WORLD_CODES = Object.freeze({
    "silent-village": "SV",
    "midnight-sky": "MS",
    "aurora-peaks": "AP",
  });
  const CODE_WORLDS = Object.freeze({
    SV: "silent-village",
    MS: "midnight-sky",
    AP: "aurora-peaks",
  });

  const byId = (id) => document.getElementById(id);

  function setStatus(message) {
    const status = byId("challenge-status");
    if (status) status.textContent = message;
  }

  function randomSeedCode() {
    const bytes = new Uint8Array(8);
    if (window.crypto && typeof window.crypto.getRandomValues === "function") {
      window.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i += 1) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    return Array.from(bytes, (byte) => ALPHABET[byte % ALPHABET.length]).join("");
  }

  function formatCode(worldId, seedCode) {
    const worldCode = WORLD_CODES[worldId];
    if (!worldCode || typeof seedCode !== "string" || seedCode.length !== 8) return "";
    return "NL-" + String(RULESET_VERSION).padStart(2, "0") + "-" + worldCode + "-" + seedCode;
  }

  function parseCode(raw) {
    const code = typeof raw === "string" ? raw.trim().toUpperCase() : "";
    const match = code.match(/^NL-(\d{2})-(SV|MS|AP)-([A-HJ-NP-Z2-9]{8})$/);
    if (!match) {
      return { ok: false, message: "INVALID CODE. EXPECT NL-01-SV-7KX92ABC." };
    }
    const version = Number(match[1]);
    if (version !== RULESET_VERSION) {
      return { ok: false, message: "UNSUPPORTED RULESET VERSION. THIS GAME SUPPORTS NL-01." };
    }
    const worldId = CODE_WORLDS[match[2]];
    if (!worldId) return { ok: false, message: "UNKNOWN CHALLENGE WORLD." };
    return {
      ok: true,
      code: formatCode(worldId, match[3]),
      rulesetVersion: version,
      worldId,
      seedCode: match[3],
    };
  }

  function configureAndStart(parsed) {
    const engine = window.NOEL_ENGINE;
    if (!parsed || !parsed.ok || !engine || typeof engine.startGame !== "function") {
      setStatus("CHALLENGE COULD NOT START. RETURN TO THE MENU AND TRY AGAIN.");
      return;
    }

    document.dispatchEvent(new CustomEvent("noel:challengeclear"));
    document.dispatchEvent(new CustomEvent("noel:challengeconfigure", {
      detail: Object.freeze({
        rulesetVersion: parsed.rulesetVersion,
        worldId: parsed.worldId,
        seedCode: parsed.seedCode,
      }),
    }));
    if (document.documentElement && document.documentElement.dataset) {
      document.documentElement.dataset.noelRunMode = "arcade";
    }
    engine.startGame();
  }

  function openLobby() {
    document.dispatchEvent(new CustomEvent("noel:challengeclear"));
    const world = byId("challenge-world-select");
    const selected = document.querySelector('input[name="selected-world"]:checked');
    if (world && selected && WORLD_CODES[selected.value]) world.value = selected.value;
    const generated = byId("challenge-generated-code");
    const entry = byId("challenge-entry-code");
    if (generated) generated.value = "NL-01-SV-XXXXXXXX";
    if (entry) entry.value = "";
    setStatus("Generate a code or enter one shared by another player.");
    const engine = window.NOEL_ENGINE;
    if (engine && typeof engine.showScreen === "function") engine.showScreen("challenge-lobby-screen");
  }

  function generateCode() {
    const world = byId("challenge-world-select");
    const worldId = world && WORLD_CODES[world.value] ? world.value : "silent-village";
    const code = formatCode(worldId, randomSeedCode());
    const generated = byId("challenge-generated-code");
    const entry = byId("challenge-entry-code");
    if (generated) generated.value = code;
    if (entry) entry.value = code;
    setStatus("CODE GENERATED. SHARE IT WITH PLAYER 2. BOTH PLAYERS MUST USE THIS EXACT CODE.");
  }

  async function copyCode() {
    const generated = byId("challenge-generated-code");
    const code = generated ? generated.value : "";
    if (!parseCode(code).ok || code.endsWith("XXXXXXXX")) {
      setStatus("GENERATE A CHALLENGE CODE FIRST.");
      return;
    }
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.writeText !== "function") {
        throw new Error("Clipboard unavailable");
      }
      await navigator.clipboard.writeText(code);
      setStatus("CHALLENGE CODE COPIED. SEND IT TO PLAYER 2.");
    } catch (_) {
      if (generated) {
        generated.focus();
        generated.select();
      }
      setStatus("AUTO-COPY UNAVAILABLE. THE CODE IS SELECTED — COPY IT MANUALLY.");
    }
  }

  function startEnteredChallenge() {
    const input = byId("challenge-entry-code");
    const parsed = parseCode(input ? input.value : "");
    if (!parsed.ok) {
      setStatus(parsed.message);
      if (input) {
        input.setCustomValidity(parsed.message);
        input.reportValidity();
        input.focus();
      }
      return;
    }
    if (input) input.setCustomValidity("");
    configureAndStart(parsed);
  }

  function clearChallenge() {
    document.dispatchEvent(new CustomEvent("noel:challengeclear"));
  }

  function init() {
    const openButton = byId("challenge-duel-button");
    const generateButton = byId("challenge-generate-button");
    const copyButton = byId("challenge-copy-button");
    const startButton = byId("challenge-start-button");
    const backButton = byId("challenge-lobby-back-button");
    const entry = byId("challenge-entry-code");
    const homeButton = byId("home-button");
    const brand = document.querySelector(".brand-mark");

    if (openButton) openButton.addEventListener("click", openLobby);
    if (generateButton) generateButton.addEventListener("click", generateCode);
    if (copyButton) copyButton.addEventListener("click", copyCode);
    if (startButton) startButton.addEventListener("click", startEnteredChallenge);
    if (entry) entry.addEventListener("input", () => entry.setCustomValidity(""));
    if (backButton) backButton.addEventListener("click", () => {
      clearChallenge();
      const engine = window.NOEL_ENGINE;
      if (engine && typeof engine.showScreen === "function") engine.showScreen("home-screen");
    });
    if (homeButton) homeButton.addEventListener("click", clearChallenge);
    if (brand) brand.addEventListener("click", clearChallenge);

    document.addEventListener("noel:runabandon", (event) => {
      if (event && event.detail && event.detail.mode === "challenge-duel") clearChallenge();
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();


/*
 * C06 — Offline Challenge Duel result codes, local attempt history and comparison.
 * Imported result codes are player-shared data, never proof of a genuine run.
 */
(() => {
  "use strict";

  const STORAGE_KEY = "noel.challenge-results.v1";
  const RESULT_RULESET_VERSION = 1;
  const STORAGE_SCHEMA_VERSION = 1;
  const MAX_ENTRIES = 30;
  const MAX_HISTORY = 5;
  const MAX_METRIC = 0xFFFFFFFF;
  const WORLD_CODES = Object.freeze({
    "silent-village": "SV",
    "midnight-sky": "MS",
    "aurora-peaks": "AP",
  });
  const CODE_WORLDS = Object.freeze({
    SV: "silent-village",
    MS: "midnight-sky",
    AP: "aurora-peaks",
  });

  let activeRun = null;
  let activeChallengeKey = null;
  let currentEntry = null;

  const byId = (id) => document.getElementById(id);

  function safeMetric(value) {
    return Number.isSafeInteger(value) && value >= 0 && value <= MAX_METRIC
      ? value
      : null;
  }

  function safeSeed(value) {
    return typeof value === "string" && /^[A-HJ-NP-Z2-9]{8}$/.test(value)
      ? value
      : null;
  }

  function challengeKey(version, worldId, seedCode) {
    const worldCode = WORLD_CODES[worldId];
    return worldCode ? String(version).padStart(2, "0") + ":" + worldCode + ":" + seedCode : "";
  }

  function normalizeResult(result) {
    if (!result || typeof result !== "object") return null;
    const ticks = safeMetric(result.ticks);
    const distance = safeMetric(result.distance);
    const score = safeMetric(result.score);
    if (ticks === null || distance === null || score === null) return null;
    return { ticks, distance, score };
  }

  function compareResults(a, b) {
    if (a.ticks !== b.ticks) return a.ticks > b.ticks ? 1 : -1;
    if (a.distance !== b.distance) return a.distance > b.distance ? 1 : -1;
    if (a.score !== b.score) return a.score > b.score ? 1 : -1;
    return 0;
  }

  function checksum(value) {
    let hash = 0x811C9DC5;
    for (let i = 0; i < value.length; i += 1) {
      hash ^= value.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).toUpperCase().slice(-4).padStart(4, "0");
  }

  function toHex(value) {
    const safe = safeMetric(value);
    return safe === null ? "" : safe.toString(16).toUpperCase().padStart(8, "0");
  }

  function formatResultCode(worldId, seedCode, result) {
    const worldCode = WORLD_CODES[worldId];
    const seed = safeSeed(seedCode);
    const normalized = normalizeResult(result);
    if (!worldCode || !seed || !normalized) return "";
    const payload = [
      "NR",
      "01",
      worldCode,
      seed,
      toHex(normalized.ticks),
      toHex(normalized.distance),
      toHex(normalized.score),
    ].join("-");
    return payload + "-" + checksum(payload);
  }

  function parseResultCode(raw) {
    const code = typeof raw === "string" ? raw.trim().toUpperCase() : "";
    const match = code.match(/^NR-(\d{2})-(SV|MS|AP)-([A-HJ-NP-Z2-9]{8})-([0-9A-F]{8})-([0-9A-F]{8})-([0-9A-F]{8})-([0-9A-F]{4})$/);
    if (!match) return { ok: false, message: "INVALID RESULT CODE FORMAT." };
    if (Number(match[1]) !== RESULT_RULESET_VERSION) {
      return { ok: false, message: "UNSUPPORTED RESULT RULESET. THIS GAME SUPPORTS NR-01." };
    }
    const payload = code.slice(0, code.lastIndexOf("-"));
    if (checksum(payload) !== match[7]) {
      return { ok: false, message: "RESULT CODE CHECKSUM FAILED. CHECK FOR TYPOS." };
    }
    const result = normalizeResult({
      ticks: parseInt(match[4], 16),
      distance: parseInt(match[5], 16),
      score: parseInt(match[6], 16),
    });
    if (!result) return { ok: false, message: "RESULT METRICS ARE INVALID." };
    return {
      ok: true,
      code,
      rulesetVersion: Number(match[1]),
      worldId: CODE_WORLDS[match[2]],
      worldCode: match[2],
      seedCode: match[3],
      result,
    };
  }

  function sanitizeEntry(entry) {
    if (!entry || typeof entry !== "object") return null;
    const version = entry.rulesetVersion;
    const worldId = entry.worldId;
    const seedCode = safeSeed(entry.seedCode);
    if (version !== RESULT_RULESET_VERSION || !WORLD_CODES[worldId] || !seedCode) return null;
    const best = normalizeResult(entry.best);
    if (!best) return null;
    const attempts = Array.isArray(entry.attempts)
      ? entry.attempts.map(normalizeResult).filter(Boolean).slice(-MAX_HISTORY)
      : [];
    const opponentBest = entry.opponentBest === null
      ? null
      : normalizeResult(entry.opponentBest);
    return {
      key: challengeKey(version, worldId, seedCode),
      rulesetVersion: version,
      worldId,
      seedCode,
      best,
      attempts,
      attemptCount: Number.isSafeInteger(entry.attemptCount) && entry.attemptCount > 0
        ? Math.min(entry.attemptCount, 999999)
        : attempts.length,
      opponentBest,
      updatedAt: Number.isSafeInteger(entry.updatedAt) && entry.updatedAt > 0
        ? entry.updatedAt
        : 0,
    };
  }

  function readStore() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return { version: STORAGE_SCHEMA_VERSION, entries: [] };
      const data = JSON.parse(raw);
      if (!data || data.version !== STORAGE_SCHEMA_VERSION || !Array.isArray(data.entries)) {
        return { version: STORAGE_SCHEMA_VERSION, entries: [] };
      }
      const entries = data.entries.map(sanitizeEntry).filter(Boolean);
      return { version: STORAGE_SCHEMA_VERSION, entries: entries.slice(0, MAX_ENTRIES) };
    } catch (_) {
      return { version: STORAGE_SCHEMA_VERSION, entries: [] };
    }
  }

  function writeStore(store) {
    try {
      const entries = store.entries
        .map(sanitizeEntry)
        .filter(Boolean)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, MAX_ENTRIES);
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
        version: STORAGE_SCHEMA_VERSION,
        entries,
      }));
      return true;
    } catch (_) {
      return false;
    }
  }

  function findEntry(store, key) {
    return store.entries.find((entry) => entry.key === key) || null;
  }

  function parseChallengeCode(raw) {
    const code = typeof raw === "string" ? raw.trim().toUpperCase() : "";
    const match = code.match(/^NL-(\d{2})-(SV|MS|AP)-([A-HJ-NP-Z2-9]{8})$/);
    if (!match || Number(match[1]) !== RESULT_RULESET_VERSION) return null;
    return {
      rulesetVersion: Number(match[1]),
      worldId: CODE_WORLDS[match[2]],
      seedCode: match[3],
    };
  }

  function loadSavedResults() {
    const input = byId("challenge-entry-code");
    const challenge = parseChallengeCode(input ? input.value : "");
    const status = byId("challenge-status");
    const panel = byId("challenge-results-panel");
    if (!challenge) {
      currentEntry = null;
      if (panel) panel.hidden = true;
      if (status) status.textContent = "ENTER A VALID NL-01 CHALLENGE CODE BEFORE LOADING RESULTS.";
      return;
    }
    const key = challengeKey(challenge.rulesetVersion, challenge.worldId, challenge.seedCode);
    const entry = findEntry(readStore(), key);
    if (!entry) {
      currentEntry = null;
      if (panel) panel.hidden = true;
      if (status) status.textContent = "NO SAVED RESULT FOUND FOR THIS CHALLENGE ON THIS DEVICE.";
      return;
    }
    renderEntry(entry, true);
    if (status) status.textContent = "SAVED RESULT LOADED. YOU CAN COPY IT OR COMPARE THE OTHER PLAYER'S CODE.";
  }

  function viewChallengeResults() {
    const engine = window.NOEL_ENGINE;
    if (engine && typeof engine.showScreen === "function") {
      engine.showScreen("challenge-lobby-screen");
    }
  }

  function saveAttempt(challenge, result) {
    const store = readStore();
    const key = challengeKey(challenge.rulesetVersion, challenge.worldId, challenge.seedCode);
    let entry = findEntry(store, key);
    const attempt = normalizeResult(result);
    if (!key || !attempt) return { entry: null, saved: false, isBest: false };
    const isFirstAttempt = !entry;

    if (!entry) {
      entry = {
        key,
        rulesetVersion: challenge.rulesetVersion,
        worldId: challenge.worldId,
        seedCode: challenge.seedCode,
        best: attempt,
        attempts: [],
        attemptCount: 0,
        opponentBest: null,
        updatedAt: Date.now(),
      };
      store.entries.unshift(entry);
    }

    const isBest = isFirstAttempt || compareResults(attempt, entry.best) > 0;
    if (isBest) entry.best = attempt;
    entry.attempts.push(attempt);
    entry.attempts = entry.attempts.slice(-MAX_HISTORY);
    entry.attemptCount = Math.min(999999, entry.attemptCount + 1);
    entry.updatedAt = Date.now();
    return { entry, saved: writeStore(store), isBest };
  }

  function saveOpponentResult(entry, parsed) {
    const store = readStore();
    let target = findEntry(store, entry.key);
    if (!target) {
      target = {
        key: entry.key,
        rulesetVersion: entry.rulesetVersion,
        worldId: entry.worldId,
        seedCode: entry.seedCode,
        best: entry.best,
        attempts: entry.attempts.slice(-MAX_HISTORY),
        attemptCount: entry.attemptCount,
        opponentBest: parsed.result,
        updatedAt: Date.now(),
      };
      store.entries.unshift(target);
    } else {
      target.opponentBest = parsed.result;
      target.updatedAt = Date.now();
    }
    return writeStore(store);
  }

  function formatTime(ticks) {
    return (ticks / 60).toFixed(2) + "s";
  }

  function renderEntry(entry, storageSaved) {
    currentEntry = entry;
    const panel = byId("challenge-results-panel");
    if (panel) panel.hidden = false;
    const code = byId("challenge-result-code");
    if (code) code.value = formatResultCode(entry.worldId, entry.seedCode, entry.best);
    const time = byId("challenge-best-time");
    if (time) time.textContent = formatTime(entry.best.ticks);
    const distance = byId("challenge-best-distance");
    if (distance) distance.textContent = String(entry.best.distance) + "m";
    const score = byId("challenge-best-score");
    if (score) score.textContent = String(entry.best.score);
    const count = byId("challenge-attempt-count");
    if (count) count.textContent = String(entry.attemptCount);
    const summary = byId("challenge-result-summary");
    if (summary) summary.textContent = storageSaved
      ? "Your best attempt for this exact ruleset, world and seed is saved on this device."
      : "This attempt is shown, but local storage is unavailable; it may not persist after closing the game.";
    const status = byId("challenge-result-status");
    if (status) status.textContent = storageSaved
      ? "Share the result code below with your opponent."
      : "Copy this result code now if you want to keep it.";

    const list = byId("challenge-attempt-history");
    if (list) {
      list.textContent = "";
      const history = entry.attempts.slice().reverse();
      history.forEach((attempt, index) => {
        const item = document.createElement("li");
        const marker = compareResults(attempt, entry.best) === 0 ? " · BEST" : "";
        item.textContent = "Attempt " + (entry.attemptCount - index) + " — " +
          formatTime(attempt.ticks) + " · " + attempt.distance + "m · " +
          attempt.score + " points" + marker;
        list.appendChild(item);
      });
      if (history.length === 0) {
        const item = document.createElement("li");
        item.textContent = "No saved attempt history yet.";
        list.appendChild(item);
      }
    }

    if (entry.opponentBest) {
      const comparison = compareResults(entry.best, entry.opponentBest);
      const winner = comparison > 0
        ? "YOU WIN — YOUR BEST RESULT IS HIGHER."
        : comparison < 0
          ? "OPPONENT WINS — THEIR SHARED RESULT IS HIGHER."
          : "IT'S A TIE — BOTH RESULTS MATCH.";
      showComparison(
        "LAST SAVED COMPARISON\n" + winner + "\n" +
        "YOU: " + formatTime(entry.best.ticks) + " · " +
        entry.best.distance + "m · " + entry.best.score + " points\n" +
        "OPPONENT: " + formatTime(entry.opponentBest.ticks) + " · " +
        entry.opponentBest.distance + "m · " + entry.opponentBest.score + " points\n" +
        "Shared result codes are not independently verified."
      );
    } else {
      showComparison("Enter the other player's result code to compare.");
    }
  }

  function showComparison(message) {
    const node = byId("challenge-comparison");
    if (node) node.textContent = message;
  }

  function compareWithOpponent() {
    if (!currentEntry) {
      showComparison("Complete a challenge run before comparing results.");
      return;
    }
    const input = byId("challenge-opponent-code");
    const parsed = parseResultCode(input ? input.value : "");
    if (!parsed.ok) {
      showComparison(parsed.message);
      return;
    }
    if (parsed.rulesetVersion !== currentEntry.rulesetVersion ||
        parsed.worldId !== currentEntry.worldId ||
        parsed.seedCode !== currentEntry.seedCode) {
      showComparison("THIS RESULT BELONGS TO A DIFFERENT CHALLENGE. BOTH CODES MUST MATCH THE SAME RULESET, WORLD AND SEED.");
      return;
    }
    const saved = saveOpponentResult(currentEntry, parsed);
    currentEntry.opponentBest = parsed.result;
    const comparison = compareResults(currentEntry.best, parsed.result);
    let winner = comparison > 0
      ? "YOU WIN — YOUR BEST RESULT IS HIGHER."
      : comparison < 0
        ? "OPPONENT WINS — THEIR SHARED RESULT IS HIGHER."
        : "IT'S A TIE — BOTH RESULTS MATCH.";
    showComparison(
      winner + "\n" +
      "YOU: " + formatTime(currentEntry.best.ticks) + " · " +
      currentEntry.best.distance + "m · " + currentEntry.best.score + " points\n" +
      "OPPONENT: " + formatTime(parsed.result.ticks) + " · " +
      parsed.result.distance + "m · " + parsed.result.score + " points\n" +
      (saved ? "Opponent result saved locally." : "Could not save opponent result on this device.") +
      "\nShared result codes are not independently verified."
    );
    if (input) input.setCustomValidity("");
  }

  async function copyBestCode() {
    const field = byId("challenge-result-code");
    const code = field ? field.value : "";
    if (!currentEntry || !parseResultCode(code).ok) return;
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.writeText !== "function") {
        throw new Error("Clipboard unavailable");
      }
      await navigator.clipboard.writeText(code);
      const status = byId("challenge-result-status");
      if (status) status.textContent = "BEST RESULT CODE COPIED. SEND IT TO YOUR OPPONENT.";
    } catch (_) {
      if (field) {
        field.focus();
        field.select();
      }
      const status = byId("challenge-result-status");
      if (status) status.textContent = "AUTO-COPY UNAVAILABLE. THE RESULT CODE IS SELECTED — COPY IT MANUALLY.";
    }
  }

  function onRunStart(event) {
    const detail = event && event.detail;
    const panel = byId("challenge-results-panel");
    if (panel) panel.hidden = true;
    const resultsButton = byId("challenge-results-button");
    if (resultsButton) resultsButton.hidden = true;
    const scoreEntry = byId("arcade-score-entry");
    if (scoreEntry) scoreEntry.hidden = Boolean(detail && detail.mode === "challenge-duel");
    currentEntry = null;
    activeRun = null;
    activeChallengeKey = null;

    if (!detail || detail.mode !== "challenge-duel" ||
        typeof detail.runId !== "string" || !detail.runId ||
        !detail.challenge || detail.challenge.rulesetVersion !== RESULT_RULESET_VERSION ||
        !WORLD_CODES[detail.challenge.worldId] ||
        !safeSeed(detail.challenge.seedCode) ||
        detail.worldId !== detail.challenge.worldId) return;

    const challenge = {
      rulesetVersion: detail.challenge.rulesetVersion,
      worldId: detail.challenge.worldId,
      seedCode: detail.challenge.seedCode,
    };
    activeChallengeKey = challengeKey(challenge.rulesetVersion, challenge.worldId, challenge.seedCode);
    activeRun = {
      runId: detail.runId,
      challenge,
    };
  }

  function onGameOver(event) {
    const detail = event && event.detail;
    if (!activeRun || !detail || detail.mode !== "challenge-duel" ||
        detail.runId !== activeRun.runId || !detail.challenge ||
        detail.worldId !== activeRun.challenge.worldId ||
        challengeKey(detail.challenge.rulesetVersion, detail.challenge.worldId, detail.challenge.seedCode) !== activeChallengeKey) return;

    const result = normalizeResult({
      ticks: detail.survivalTicks,
      distance: detail.distance,
      score: detail.score,
    });
    if (!result) {
      const panel = byId("challenge-results-panel");
      if (panel) panel.hidden = false;
      const resultsButton = byId("challenge-results-button");
      if (resultsButton) resultsButton.hidden = false;
      const summary = byId("challenge-result-summary");
      if (summary) summary.textContent = "This result exceeded the supported result-code range and could not be recorded.";
      activeRun = null;
      return;
    }

    const saved = saveAttempt(activeRun.challenge, result);
    const entry = saved.entry || {
      key: activeChallengeKey,
      rulesetVersion: activeRun.challenge.rulesetVersion,
      worldId: activeRun.challenge.worldId,
      seedCode: activeRun.challenge.seedCode,
      best: result,
      attempts: [result],
      attemptCount: 1,
      opponentBest: null,
      updatedAt: Date.now(),
    };
    renderEntry(entry, saved.saved);
    const resultsButton = byId("challenge-results-button");
    if (resultsButton) resultsButton.hidden = false;
    if (saved.isBest) {
      const summary = byId("challenge-result-summary");
      if (summary) summary.textContent = saved.saved
        ? "NEW PERSONAL BEST! Your best attempt is saved on this device."
        : "NEW PERSONAL BEST! Local storage is unavailable, so keep the result code.";
    }
    activeRun = null;
  }

  function onRunAbandon(event) {
    const detail = event && event.detail;
    if (activeRun && detail && detail.mode === "challenge-duel" &&
        detail.runId === activeRun.runId) {
      activeRun = null;
    }
  }

  function init() {
    const copyButton = byId("challenge-result-copy-button");
    const compareButton = byId("challenge-compare-button");
    const loadButton = byId("challenge-load-results-button");
    const viewButton = byId("challenge-results-button");
    const opponentInput = byId("challenge-opponent-code");
    if (copyButton) copyButton.addEventListener("click", copyBestCode);
    if (compareButton) compareButton.addEventListener("click", compareWithOpponent);
    if (loadButton) loadButton.addEventListener("click", loadSavedResults);
    if (viewButton) viewButton.addEventListener("click", viewChallengeResults);
    if (opponentInput) opponentInput.addEventListener("input", () => {
      opponentInput.setCustomValidity("");
    });
    document.addEventListener("noel:challengeclear", () => {
      const panel = byId("challenge-results-panel");
      const resultsButton = byId("challenge-results-button");
      if (panel) panel.hidden = true;
      if (resultsButton) resultsButton.hidden = true;
      currentEntry = null;
    });
    document.addEventListener("noel:runstart", onRunStart);
    document.addEventListener("noel:gameover", onGameOver);
    document.addEventListener("noel:runabandon", onRunAbandon);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();

// Home cabinet artwork and practice are independent of the scored engine.
(function () {
  "use strict";
  const byId = (id) => document.getElementById(id);

  const HOME_WORLD_PALETTES = {
    "silent-village": {
      skyTop: "#0d2435", skyMid: "#193d45", starAlt: "#a8d2cb",
      mtnBack: "#335c60", mtnSnow: "#bfd7d3", hill: "#a9c6bf", ground: "#e3e9d8",
      houseA: "#9d3947", houseB: "#254e43", roof: "#172f34", aurora: null
    },
    "midnight-sky": {
      skyTop: "#071329", skyMid: "#152a50", starAlt: "#c5d9f5",
      mtnBack: "#1b3356", mtnSnow: "#9eb8d6", hill: "#7b9bb8", ground: "#cddde6",
      houseA: "#7b2d47", houseB: "#1e3a5c", roof: "#0e1d36", aurora: null
    },
    "aurora-peaks": {
      skyTop: "#071a26", skyMid: "#103b43", starAlt: "#98f0cf",
      mtnBack: "#1f4d50", mtnSnow: "#cdebe3", hill: "#9bc4bd", ground: "#e1f0eb",
      houseA: "#9e3b43", houseB: "#1c544b", roof: "#122e30", aurora: ["#4be3a8", "#7cf0d2"]
    }
  };

  function createHomeDioramaController() {
    const canvas = byId("home-art");
    const homeScreen = byId("home-screen");
    if (!canvas || !homeScreen) return null;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    const motionQuery = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
    const finePointer = window.matchMedia ? window.matchMedia("(hover: hover) and (pointer: fine)") : null;
    const stars = Array.from({ length: 38 }, (_, i) => ({
      x: (i * 47 + 7) % 160,
      y: (i * 19 + 3) % 36,
      phase: i * 1.37,
      gold: i % 3 === 0
    }));
    const snow = Array.from({ length: 28 }, (_, i) => ({
      x: (i * 37 + 11) % 160,
      y: (i * 23 + 5) % 75,
      vx: i % 3 === 0 ? -9 : -5,
      vy: i % 3 === 0 ? 15 : 8,
      size: i % 5 === 0 ? 2 : 1,
      bright: i % 3 === 0
    }));
    const trail = Array.from({ length: 16 }, (_, i) => ({
      x: 50 - i * 2.5,
      y: 41 + Math.sin(i * 0.7) * 2,
      life: (i % 8) / 8
    }));
    const smoke = Array.from({ length: 6 }, (_, i) => ({
      x: 0, y: 0, age: i / 6
    }));

    let rafId = 0;
    let lastTime = 0;
    let elapsed = 0;
    let pointerX = 0;
    let pointerY = 0;

    const getPalette = () => {
      const checked = document.querySelector('input[name="selected-world"]:checked');
      return HOME_WORLD_PALETTES[checked ? checked.value : "silent-village"] || HOME_WORLD_PALETTES["silent-village"];
    };

    const rect = (x, y, w, h, color) => {
      ctx.fillStyle = color;
      ctx.fillRect(Math.round(x), Math.round(y), w, h);
    };

    const poly = (points, color) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
      ctx.closePath();
      ctx.fill();
    };

    function drawMountainLayer(offset, pal) {
      for (let tile = 0; tile < 2; tile++) {
        const ox = tile * 160 - (offset % 160);
        poly([[ox,49],[ox+27,19],[ox+51,41],[ox+80,15],[ox+110,45],[ox+143,21],[ox+160,43],[ox+160,75],[ox,75]], pal.mtnBack);
        poly([[ox+16,31],[ox+27,19],[ox+39,30],[ox+29,27],[ox+24,31],[ox+24,27]], pal.mtnSnow);
        poly([[ox+64,30],[ox+80,15],[ox+94,29],[ox+82,25],[ox+77,29],[ox+75,25]], pal.mtnSnow);
        poly([[ox+132,32],[ox+143,21],[ox+155,34],[ox+143,29]], pal.mtnSnow);
      }
    }

    function drawHillLayer(offset, pal) {
      for (let tile = 0; tile < 2; tile++) {
        const ox = tile * 160 - (offset % 160);
        poly([[ox,52],[ox+24,46],[ox+57,52],[ox+104,44],[ox+160,52],[ox+160,75],[ox,75]], pal.hill);
      }
    }

    function drawHouse(x, y, color, pal, time, idx) {
      rect(x, y, 17, 13, color);
      rect(x + 12, y - 8, 3, 7, pal.roof);
      poly([[x-2,y],[x+8,y-10],[x+19,y]], pal.roof);
      poly([[x-2,y-1],[x+8,y-11],[x+19,y-1],[x+15,y-1],[x+8,y-8],[x+2,y-1]], pal.ground);
      const glow = (Math.sin(time * 3.1 + idx * 2.2) > -0.65) ? "#ffe4a2" : "#e3ae59";
      rect(x + 3, y + 3, 4, 5, glow);
      rect(x + 11, y + 3, 3, 5, glow);
      rect(x + 8, y + 7, 3, 6, "#193a34");
      if (idx === 0) {
        smoke.forEach((p, sIdx) => {
          const sx = x + 12 - p.age * 14 + Math.sin(time * 1.8 + sIdx) * 1.2;
          const sy = y - 10 - p.age * 11;
          if (sx > -4 && sx < 162) {
            ctx.globalAlpha = Math.max(0, 0.55 * (1 - p.age));
            rect(sx, sy, p.age > 0.5 ? 2 : 1, p.age > 0.5 ? 2 : 1, pal.ground);
            ctx.globalAlpha = 1;
          }
        });
      }
    }

    function drawTree(x, y, pal, time, idx) {
      rect(x - 1, y - 4, 3, 5, "#65473c");
      poly([[x,y-27],[x+10,y-8],[x+6,y-8],[x+12,y-1],[x-12,y-1],[x-6,y-8],[x-10,y-8]], "#143b35");
      rect(x - 4, y - 12, 4, 1, pal.ground);
      rect(x + 2, y - 7, 4, 1, pal.ground);
      rect(x - 3, y - 6, 1, 1, Math.sin(time * 4 + idx) > 0 ? "#ffe4a2" : "#d9474f");
      rect(x + 3, y - 15, 1, 1, Math.sin(time * 3.5 + idx + 1) > 0 ? "#d9474f" : "#ffe4a2");
    }

    function drawSleigh(time, bobY, pitch) {
      ctx.save();
      ctx.translate(78 + pointerX * 3.5, 31 + bobY + pointerY * 1.8);
      ctx.rotate(pitch);
      ctx.translate(-78, -31);
      // Runner shadow & gold frame
      rect(56, 45, 51, 3, "#0e292b");
      rect(52, 42, 54, 3, "#d9b675");
      rect(51, 39, 3, 5, "#d9b675");
      rect(67, 39, 3, 4, "#d9b675");
      rect(95, 39, 3, 4, "#d9b675");
      // Sleigh body
      poly([[54,28],[69,28],[72,34],[100,34],[105,25],[109,25],[106,39],[58,39]], "#a52235");
      rect(57, 35, 47, 2, "#d9b675");
      // Gift boxes
      rect(58, 23, 13, 10, "#2d705a");
      rect(63, 23, 2, 10, "#f5edd9");
      rect(58, 27, 13, 2, "#f5edd9");
      rect(73, 27, 10, 7, "#f5edd9");
      rect(77, 27, 2, 7, "#a52235");
      // Santa & fluttering hat pom-pom
      rect(85, 22, 11, 12, "#a52235");
      rect(86, 17, 9, 6, "#f5cfa8");
      rect(85, 15, 11, 3, "#a52235");
      rect(84, 13, 6, 2, "#a52235");
      const pomLift = Math.round(Math.sin(time * 8) * 1);
      rect(81, 13 + pomLift, 3, 3, "#f5edd9");
      rect(86, 21, 10, 3, "#f5edd9");
      rect(86, 30, 10, 2, "#f5edd9");
      rect(94, 19, 1, 1, "#0d2435");
      ctx.restore();
    }

    function drawFrame(time, dt) {
      const pal = getPalette();
      const reduce = Boolean(motionQuery && motionQuery.matches);
      ctx.save();
      ctx.scale(4, 4);

      // Sky gradient bands
      rect(0, 0, 160, 75, pal.skyTop);
      rect(0, 27, 160, 25, pal.skyMid);

      // Aurora ribbon for Aurora Peaks
      if (pal.aurora) {
        for (let ax = 0; ax < 160; ax += 4) {
          const wave = Math.sin(ax * 0.08 + time * 1.4) * 3;
          ctx.globalAlpha = 0.28 + 0.14 * Math.sin(ax * 0.05 - time);
          rect(ax, 10 + wave, 4, 8, pal.aurora[0]);
          ctx.globalAlpha = 0.18;
          rect(ax, 16 + wave, 4, 5, pal.aurora[1]);
        }
        ctx.globalAlpha = 1;
      }

      // Twinkling stars
      stars.forEach((s) => {
        const alpha = reduce ? 0.85 : 0.35 + 0.65 * Math.abs(Math.sin(time * 1.6 + s.phase));
        ctx.globalAlpha = alpha;
        rect(s.x - pointerX * 0.8, s.y - pointerY * 0.5, 1, 1, s.gold ? "#ffe4a2" : pal.starAlt);
      });
      ctx.globalAlpha = 1;

      // Breathing full moon
      const halo = reduce ? 0 : Math.round(Math.sin(time * 1.2) * 1);
      const mx = 115 - pointerX * 1.2;
      const my = 11 - pointerY * 0.8;
      rect(mx - 6 - halo, my - 2 - halo, 27 + halo * 2, 27 + halo * 2, "#254951");
      rect(mx - 3, my - 5, 21, 33, "#254951");
      rect(mx, my, 15, 23, "#f5edd9");
      rect(mx - 4, my + 4, 23, 15, "#f5edd9");
      rect(mx - 3, my + 2, 3, 17, "#d9b675");

      // Parallax background layers
      const mtnOff = reduce ? 0 : time * 4;
      const hillOff = reduce ? 0 : time * 11;
      const fgOff = reduce ? 0 : time * 24;
      drawMountainLayer(mtnOff + pointerX * 2, pal);
      drawHillLayer(hillOff + pointerX * 3.5, pal);
      rect(0, 65, 160, 10, pal.ground);

      // Update chimney smoke & trail particles
      const bobY = reduce ? 0 : Math.sin(time * 2.3) * 2.2;
      const pitch = reduce ? 0 : Math.cos(time * 2.3) * 0.045;
      if (!reduce && dt > 0) {
        smoke.forEach((p) => {
          p.age = (p.age + dt * 0.45) % 1;
        });
        trail.forEach((p) => {
          p.life -= dt * 1.45;
          p.x -= dt * 36;
          if (p.life <= 0 || p.x < 10) {
            p.x = 51 + Math.random() * 8;
            p.y = 40 + bobY + (Math.random() - 0.5) * 4;
            p.life = 0.7 + Math.random() * 0.3;
          }
        });
      }

      // Scrolling village houses & trees
      const props = [
        { type: "tree", base: 6 },
        { type: "house", base: 18, color: pal.houseA, idx: 0 },
        { type: "tree", base: 54 },
        { type: "tree", base: 92 },
        { type: "house", base: 118, color: pal.houseB, idx: 1 },
        { type: "tree", base: 151 }
      ];
      props.forEach((prop) => {
        const px = ((prop.base - fgOff) % 176 + 176) % 176 - 12;
        if (prop.type === "house") {
          drawHouse(px, 54, prop.color, pal, time, prop.idx);
        } else {
          drawTree(px, 68, pal, time, prop.base);
        }
      });

      // Golden stardust trail behind sleigh runners
      if (reduce) {
        rect(43, 40, 15, 1, "#d9b675");
        rect(36, 43, 14, 1, "#d9b675");
        rect(64, 38, 8, 1, "#f5edd9");
      } else {
        trail.forEach((p, i) => {
          ctx.globalAlpha = Math.max(0, Math.min(1, p.life));
          rect(p.x, p.y, p.life > 0.55 ? 2 : 1, 1, i % 3 === 0 ? "#f5edd9" : "#d9b675");
        });
        ctx.globalAlpha = 1;
      }

      // Santa & sleigh hero
      drawSleigh(time, bobY, pitch);

      // Falling foreground snow
      snow.forEach((f) => {
        if (!reduce && dt > 0) {
          f.x = (f.x + f.vx * dt + 160) % 160;
          f.y = (f.y + f.vy * dt + 75) % 75;
        }
        ctx.globalAlpha = f.bright ? 0.9 : 0.45;
        rect(f.x, f.y, f.size, f.size, f.bright ? "#f5edd9" : pal.starAlt);
      });
      ctx.globalAlpha = 1;
      ctx.restore();
    }

    function stop() {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      lastTime = 0;
    }

    function canAnimate() {
      return !homeScreen.hidden && !document.hidden && !(motionQuery && motionQuery.matches);
    }

    function tick(now) {
      rafId = 0;
      if (!canAnimate()) return;
      const dt = lastTime ? Math.min(0.05, (now - lastTime) / 1000) : 0.016;
      lastTime = now;
      elapsed += dt;
      drawFrame(elapsed, dt);
      rafId = window.requestAnimationFrame(tick);
    }

    function sync() {
      drawFrame(elapsed, 0);
      if (canAnimate()) {
        if (!rafId) rafId = window.requestAnimationFrame(tick);
      } else {
        stop();
      }
    }

    // Subtle 3D CSS tilt for desktop fine pointers only
    if (finePointer && finePointer.matches) {
      homeScreen.addEventListener("pointermove", (e) => {
        if (motionQuery && motionQuery.matches) return;
        const r = homeScreen.getBoundingClientRect();
        if (!r.width || !r.height) return;
        const nx = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1));
        const ny = Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height) * 2 - 1));
        pointerX = nx;
        pointerY = ny;
        homeScreen.style.setProperty("--tilt-x", (nx * 3.2).toFixed(2) + "deg");
        homeScreen.style.setProperty("--tilt-y", (-ny * 2.4).toFixed(2) + "deg");
      });
      homeScreen.addEventListener("pointerleave", () => {
        pointerX = 0;
        pointerY = 0;
        homeScreen.style.setProperty("--tilt-x", "0deg");
        homeScreen.style.setProperty("--tilt-y", "0deg");
      });
    }

    const observer = typeof MutationObserver === "function" ? new MutationObserver(sync) : null;
    if (observer) observer.observe(homeScreen, { attributes: true, attributeFilter: ["hidden"] });
    document.addEventListener("visibilitychange", sync);
    if (motionQuery && motionQuery.addEventListener) motionQuery.addEventListener("change", sync);
    return { sync };
  }

  function createAmbientSnowController() {
    if (!document.body || typeof document.createElement !== "function") return null;
    const motionQuery = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
    const canvas = document.createElement("canvas");
    canvas.id = "ambient-snow-canvas";
    canvas.setAttribute("aria-hidden", "true");
    document.body.insertBefore(canvas, document.body.firstChild);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    // Pre-render 5 unique crystalline snowflake / winter bokeh sprites once.
    function makeSprite(size, color, blurPx, drawFn) {
      const pad = Math.ceil(blurPx * 2.5) + 4;
      const full = size + pad * 2;
      const off = document.createElement("canvas");
      off.width = full;
      off.height = full;
      const c = off.getContext("2d");
      if (!c) return off;
      c.save();
      c.translate(full / 2, full / 2);
      if (blurPx > 0 && "filter" in c) c.filter = "blur(" + blurPx + "px)";
      c.strokeStyle = color;
      c.fillStyle = color;
      c.lineCap = "round";
      c.lineJoin = "round";
      drawFn(c, size / 2);
      c.restore();
      return off;
    }

    function drawDendrite(c, r, branches, lw) {
      c.lineWidth = lw;
      for (let i = 0; i < 6; i++) {
        c.save();
        c.rotate((i * Math.PI) / 3);
        c.beginPath();
        c.moveTo(0, 0);
        c.lineTo(0, -r);
        branches.forEach(([pos, len, ang]) => {
          const y = -r * pos;
          c.moveTo(0, y);
          c.lineTo(-Math.sin(ang) * r * len, y - Math.cos(ang) * r * len);
          c.moveTo(0, y);
          c.lineTo(Math.sin(ang) * r * len, y - Math.cos(ang) * r * len);
        });
        c.stroke();
        c.restore();
      }
    }

    function drawHexPlate(c, r) {
      c.lineWidth = Math.max(1.2, r * 0.08);
      c.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3 - Math.PI / 2;
        const px = Math.cos(a) * r * 0.45;
        const py = Math.sin(a) * r * 0.45;
        if (i === 0) c.moveTo(px, py); else c.lineTo(px, py);
      }
      c.closePath();
      c.stroke();
      drawDendrite(c, r, [[0.52, 0.24, 0.95], [0.78, 0.2, 0.95]], Math.max(1.1, r * 0.07));
    }

    function drawBokehOrb(c, r, coreColor) {
      const grad = c.createRadialGradient(0, 0, 0, 0, 0, r);
      grad.addColorStop(0, coreColor);
      grad.addColorStop(0.55, coreColor);
      grad.addColorStop(1, "rgba(255,255,255,0)");
      c.fillStyle = grad;
      c.beginPath();
      c.arc(0, 0, r, 0, Math.PI * 2);
      c.fill();
    }

    const sprites = {
      sharpIce: makeSprite(36, "rgba(185,220,225,0.92)", 0, (c, r) => drawDendrite(c, r, [[0.45, 0.3, 0.9], [0.72, 0.24, 0.9]], 1.4)),
      sharpIvory: makeSprite(42, "rgba(245,237,217,0.95)", 0, (c, r) => drawDendrite(c, r, [[0.35, 0.26, 0.92], [0.6, 0.32, 0.88], [0.84, 0.16, 0.9]], 1.5)),
      plateIce: makeSprite(38, "rgba(210,236,240,0.88)", 0, (c, r) => drawHexPlate(c, r)),
      farSoft: makeSprite(22, "rgba(185,220,225,0.7)", 2.2, (c, r) => drawDendrite(c, r, [[0.55, 0.28, 0.9]], 1.4)),
      bokehCrystal: makeSprite(78, "rgba(205,234,240,0.78)", 4.6, (c, r) => drawDendrite(c, r, [[0.48, 0.3, 0.92], [0.76, 0.22, 0.9]], 3.6)),
      bokehGold: makeSprite(68, "rgba(217,182,117,0.45)", 7, (c, r) => drawBokehOrb(c, r, "rgba(255,228,162,0.52)")),
      bokehIce: makeSprite(86, "rgba(185,220,225,0.42)", 8, (c, r) => drawBokehOrb(c, r, "rgba(185,220,225,0.42)"))
    };

    const farKeys = [sprites.farSoft];
    const midKeys = [sprites.sharpIce, sprites.sharpIvory, sprites.plateIce];
    const nearKeys = [sprites.bokehCrystal, sprites.bokehGold, sprites.bokehIce];

    let vw = Math.max(320, window.innerWidth || 1280);
    let vh = Math.max(320, window.innerHeight || 800);
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    function resize() {
      vw = Math.max(320, window.innerWidth || 1280);
      vh = Math.max(320, window.innerHeight || 800);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(vw * dpr);
      canvas.height = Math.round(vh * dpr);
      canvas.style.width = vw + "px";
      canvas.style.height = vh + "px";
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function createFlake(layer, index) {
      const isNear = layer === 2;
      const isMid = layer === 1;
      // Place foreground bokeh crystals softly around the outer margins.
      let x = Math.random() * vw;
      if (isNear) {
        const leftSide = index % 2 === 0;
        x = leftSide ? Math.random() * vw * 0.22 : vw - Math.random() * vw * 0.22;
      }
      const list = isNear ? nearKeys : isMid ? midKeys : farKeys;
      return {
        layer,
        sprite: list[index % list.length],
        x,
        y: Math.random() * vh,
        vx: 0,
        vy: isNear ? 12 + Math.random() * 10 : isMid ? 20 + Math.random() * 16 : 9 + Math.random() * 9,
        scale: isNear ? 0.85 + Math.random() * 0.55 : isMid ? 0.42 + Math.random() * 0.4 : 0.45 + Math.random() * 0.35,
        angle: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * (isMid ? 0.65 : 0.22),
        swayAmp: isNear ? 10 + Math.random() * 12 : isMid ? 16 + Math.random() * 16 : 6 + Math.random() * 8,
        swayPhase: Math.random() * Math.PI * 2,
        alpha: isNear ? 0.32 + Math.random() * 0.2 : isMid ? 0.42 + Math.random() * 0.28 : 0.22 + Math.random() * 0.16
      };
    }

    const flakes = [
      ...Array.from({ length: 14 }, (_, i) => createFlake(0, i)),
      ...Array.from({ length: 13 }, (_, i) => createFlake(1, i)),
      ...Array.from({ length: 7 }, (_, i) => createFlake(2, i))
    ];
    const sparks = Array.from({ length: 24 }, () => ({ active: false, x: 0, y: 0, vx: 0, vy: 0, life: 0, maxLife: 1, gold: false }));
    let sparkCursor = 0;

    let pointer = { x: -9999, y: -9999, nx: 0, ny: 0 };
    let rafId = 0;
    let lastTime = 0;
    let elapsed = 0;

    function spawnBurst(x, y) {
      if (motionQuery && motionQuery.matches) return;
      for (let i = 0; i < 8; i++) {
        const s = sparks[sparkCursor % sparks.length];
        sparkCursor++;
        const ang = (Math.PI * 2 * i) / 8 + (Math.random() - 0.5) * 0.45;
        const speed = 28 + Math.random() * 52;
        s.active = true;
        s.x = x;
        s.y = y;
        s.vx = Math.cos(ang) * speed;
        s.vy = Math.sin(ang) * speed - 12;
        s.maxLife = 0.55 + Math.random() * 0.45;
        s.life = s.maxLife;
        s.gold = i % 3 === 0;
      }
    }

    function canAnimate() {
      return !document.body.classList.contains("is-arcade") && !document.hidden && !(motionQuery && motionQuery.matches);
    }

    function drawFrame(dt) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, vw, vh);
      const reduce = Boolean(motionQuery && motionQuery.matches);

      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        if (!reduce && dt > 0) {
          // Gentle wind repulsion near pointer
          const dx = f.x - pointer.x;
          const dy = f.y - pointer.y;
          const radius = f.layer === 2 ? 150 : 115;
          const distSq = dx * dx + dy * dy;
          if (distSq > 1 && distSq < radius * radius) {
            const dist = Math.sqrt(distSq);
            const force = ((radius - dist) / radius) * (f.layer === 2 ? 95 : 140) * dt;
            f.vx += (dx / dist) * force;
            f.vy += (dy / dist) * force * 0.35;
          }
          // Damp horizontal velocity back to gentle breeze
          f.vx *= Math.pow(0.2, dt);
          const sway = Math.sin(elapsed * 0.8 + f.swayPhase) * f.swayAmp * dt;
          f.x += f.vx * dt + sway + (f.layer === 1 ? -4 : -2) * dt;
          f.y += (f.vy + Math.max(-18, Math.min(24, f.vy * 0.05))) * dt;
          f.angle += f.spin * dt;
          if (f.y > vh + 64) {
            f.y = -60;
            f.x = f.layer === 2
              ? (i % 2 === 0 ? Math.random() * vw * 0.22 : vw - Math.random() * vw * 0.22)
              : Math.random() * vw;
          }
          if (f.x < -64) f.x = vw + 56;
          if (f.x > vw + 64) f.x = -56;
        }
        const parX = pointer.nx * (f.layer === 2 ? 24 : f.layer === 1 ? 12 : 6);
        const parY = pointer.ny * (f.layer === 2 ? 16 : f.layer === 1 ? 8 : 4);
        const drawW = f.sprite.width * f.scale;
        const drawH = f.sprite.height * f.scale;
        ctx.save();
        ctx.globalAlpha = f.alpha;
        ctx.translate(f.x + parX, f.y + parY);
        ctx.rotate(f.angle);
        ctx.drawImage(f.sprite, -drawW / 2, -drawH / 2, drawW, drawH);
        ctx.restore();
      }

      // Click shimmer sparks
      for (let i = 0; i < sparks.length; i++) {
        const s = sparks[i];
        if (!s.active) continue;
        s.life -= dt;
        if (s.life <= 0) { s.active = false; continue; }
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.vy += 24 * dt;
        s.vx *= Math.pow(0.28, dt);
        const a = Math.max(0, s.life / s.maxLife);
        ctx.globalAlpha = a * 0.9;
        ctx.fillStyle = s.gold ? "#ffe4a2" : "#f5edd9";
        ctx.beginPath();
        ctx.arc(s.x, s.y, 1.5 + a * 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    function stop() {
      if (rafId) { window.cancelAnimationFrame(rafId); rafId = 0; }
      lastTime = 0;
    }

    function tick(now) {
      rafId = 0;
      if (!canAnimate()) { ctx.clearRect(0, 0, vw, vh); return; }
      const dt = lastTime ? Math.min(0.05, (now - lastTime) / 1000) : 0.016;
      lastTime = now;
      elapsed += dt;
      drawFrame(dt);
      rafId = window.requestAnimationFrame(tick);
    }

    function sync() {
      resize();
      if (canAnimate()) {
        if (!rafId) rafId = window.requestAnimationFrame(tick);
      } else {
        stop();
        if (document.body.classList.contains("is-arcade")) {
          ctx.clearRect(0, 0, vw, vh);
        } else {
          drawFrame(0);
        }
      }
    }

    window.addEventListener("resize", () => { resize(); if (!canAnimate()) drawFrame(0); });
    window.addEventListener("pointermove", (e) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.nx = Math.max(-1, Math.min(1, (e.clientX / vw) * 2 - 1));
      pointer.ny = Math.max(-1, Math.min(1, (e.clientY / vh) * 2 - 1));
    }, { passive: true });
    window.addEventListener("pointerleave", () => {
      pointer.x = -9999;
      pointer.y = -9999;
      pointer.nx = 0;
      pointer.ny = 0;
    });
    window.addEventListener("pointerdown", (e) => {
      if (canAnimate()) spawnBurst(e.clientX, e.clientY);
    }, { passive: true });

    const bodyObserver = typeof MutationObserver === "function" ? new MutationObserver(sync) : null;
    if (bodyObserver) bodyObserver.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    document.addEventListener("visibilitychange", sync);
    if (motionQuery && motionQuery.addEventListener) motionQuery.addEventListener("change", sync);
    return { sync };
  }

  function initFrostFooterReveal() {
    const horizon = document.querySelector(".frost-footer-horizon");
    if (!horizon) return;
    const motionQuery = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
    if ((motionQuery && motionQuery.matches) || typeof IntersectionObserver !== "function") {
      horizon.classList.add("is-visible");
      return;
    }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          horizon.classList.add("is-visible");
        } else if (entry.boundingClientRect.top > window.innerHeight) {
          // Reset cleanly when scrolled back above so it blooms again on return.
          horizon.classList.remove("is-visible");
        }
      });
    }, { threshold: 0.08 });
    io.observe(horizon);
  }

  function createCodedTreeController() {
    const screen = byId("achievement-screen");
    const host = document.querySelector(".achievement-tree");
    if (!screen || !host) return null;
    const motionQuery = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
    const canvas = document.createElement("canvas");
    canvas.id = "coded-tree-canvas";
    canvas.setAttribute("aria-hidden", "true");
    host.insertBefore(canvas, host.firstChild);
    host.classList.add("has-coded-tree");
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    // Build deterministic character grid resembling a shimmering Fairy ASCII Christmas tree.
    const COLS = 39;
    const ROWS = 31;
    const glyphs = "#%@*+~oO.";
    const cells = [];
    const hash = (x, y) => {
      const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
      return n - Math.floor(n);
    };

    for (let r = 0; r < ROWS; r++) {
      let halfW = 0;
      let kind = "canopy";
      if (r <= 3) {
        // Golden star crown
        halfW = r === 0 ? 0 : r === 1 ? 1 : r === 2 ? 2 : 1;
        kind = "star";
      } else if (r <= 25) {
        // Tiered evergreen flares
        const t = (r - 4) / 21;
        const tierWave = ((r - 4) % 6) * 0.95;
        halfW = Math.round(1.6 + t * 14.5 + tierWave * 0.85);
      } else if (r <= 28) {
        halfW = 2;
        kind = "trunk";
      } else {
        // Subtle dotted reflection pool beneath the tree
        halfW = r === 29 ? 11 : 7;
        kind = "floor";
      }
      const mid = (COLS - 1) / 2;
      for (let c = 0; c < COLS; c++) {
        const dx = Math.abs(c - mid);
        if (dx > halfW + 0.25) continue;
        const h = hash(c, r);
        if (kind === "floor") {
          if (h < 0.42) continue;
          cells.push({ c, r, ch: h > 0.78 ? "*" : "·", kind: "floor", phase: h * 6.28 });
          continue;
        }
        if (kind === "trunk") {
          cells.push({ c, r, ch: h > 0.5 ? "#" : "%", kind: "trunk", phase: h * 6.28 });
          continue;
        }
        if (kind === "star") {
          cells.push({ c, r, ch: r === 2 && dx < 1.2 ? "@" : (h > 0.45 ? "#" : "*"), kind: "star", phase: h * 6.28 });
          continue;
        }
        // Subtle natural silhouette jitter at branch tips
        if (dx > halfW - 0.7 && h < 0.22) continue;
        const garlandBand = Math.abs(((c - mid) * 0.38 + r) % 6.2 - 3.1) < 0.62;
        const isLight = garlandBand && h > 0.28;
        const ch = isLight ? (h > 0.68 ? "O" : "@") : glyphs[Math.floor(h * glyphs.length)];
        cells.push({
          c,
          r,
          ch,
          kind: isLight ? "light" : "canopy",
          phase: h * 6.28,
          shade: Math.min(3, Math.floor(h * 4)),
          colorIdx: Math.floor(h * 100) % 4
        });
      }
    }

    const snow = Array.from({ length: 18 }, (_, i) => ({
      x: hash(i, 7) * 280,
      y: hash(i, 13) * 340,
      vy: 14 + (i % 4) * 5,
      ch: i % 3 === 0 ? "*" : "·",
      phase: i * 1.1
    }));

    const TREE_THEMES = {
      fairy: {
        name: "Fairy",
        dot: "#ffe4a2",
        aura: "rgba(255, 228, 162, 0.16)",
        canopy: ["#1e5e46", "#2c7a56", "#3f966a", "#5cb382"],
        lights: ["#ffe4a2", "#f5edd9", "#e8c47a", "#fff3cc"],
        star: ["#fff5d6", "#ffe4a2"]
      },
      classic: {
        name: "Classic",
        dot: "#d9474f",
        aura: "rgba(165, 34, 53, 0.18)",
        canopy: ["#184e39", "#246b4c", "#31845d", "#4ca074"],
        lights: ["#e85d66", "#ffe4a2", "#f5edd9", "#d9474f"],
        star: ["#ffe4a2", "#f5edd9"]
      },
      snowy: {
        name: "Snowy",
        dot: "#b9dce1",
        aura: "rgba(185, 220, 225, 0.20)",
        canopy: ["#264e5e", "#386b7d", "#5b92a3", "#8ec3d1"],
        lights: ["#f5edd9", "#b9dce1", "#d9f0f5", "#e8f8fc"],
        star: ["#ffffff", "#b9dce1"]
      },
      aurora: {
        name: "Aurora",
        dot: "#7be0b8",
        aura: "rgba(123, 224, 184, 0.20)",
        canopy: ["#124d4c", "#1d6e66", "#319484", "#5ac4a8"],
        lights: ["#7be0b8", "#b9dce1", "#ffe4a2", "#9cf5d0"],
        star: ["#d9fff0", "#7be0b8"]
      }
    };
    let activeThemeKey = "fairy";

    // Live theme-switcher dots below the coded tree (matches xmasqr style)
    const themeBar = document.createElement("div");
    themeBar.className = "tree-theme-dots";
    themeBar.setAttribute("role", "group");
    themeBar.setAttribute("aria-label", "Christmas tree light theme");
    Object.keys(TREE_THEMES).forEach((key) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "tree-theme-dot" + (key === activeThemeKey ? " is-active" : "");
      btn.dataset.theme = key;
      btn.title = TREE_THEMES[key].name;
      btn.setAttribute("aria-label", TREE_THEMES[key].name + " tree lights");
      btn.style.setProperty("--dot-color", TREE_THEMES[key].dot);
      btn.addEventListener("click", () => {
        activeThemeKey = key;
        themeBar.querySelectorAll(".tree-theme-dot").forEach((b) => b.classList.toggle("is-active", b.dataset.theme === key));
        drawFrame(0);
      });
      themeBar.appendChild(btn);
    });
    host.appendChild(themeBar);

    let rafId = 0;
    let lastTime = 0;
    let elapsed = 0;

    function syncAchievementCopyAndBars() {
      const list = host.querySelectorAll(".tree-ornaments li");
      const total = list.length || 8;
      const unlocked = host.querySelectorAll(".tree-ornaments li.is-unlocked").length;
      const recentEl = byId("achievement-recent");
      if (recentEl && /your first ornament is waiting/i.test(recentEl.textContent || "")) {
        if (unlocked >= total) {
          recentEl.textContent = "Tree complete — Christmas Legend!";
        } else if (unlocked > 0) {
          const left = total - unlocked;
          recentEl.textContent = left + " more " + (left === 1 ? "ornament" : "ornaments") + " to light the full tree!";
        }
      }
      // Compute crisp visual progress bar percentage on every achievement card
      const cards = screen.querySelectorAll(".achievement-card");
      cards.forEach((card) => {
        if (card.classList.contains("is-unlocked")) {
          card.style.setProperty("--progress", "100%");
          return;
        }
        const countEl = card.querySelector(".achievement-card-count");
        const m = (countEl ? countEl.textContent : "").match(/(\d+)\s*\/\s*(\d+)/);
        if (m) {
          const cur = Number(m[1]);
          const max = Math.max(1, Number(m[2]));
          card.style.setProperty("--progress", Math.min(100, Math.round((cur / max) * 100)) + "%");
        }
      });
    }

    function getUnlockedRatio() {
      const list = host.querySelectorAll(".tree-ornaments li");
      if (!list.length) return 0.6;
      const unlocked = host.querySelectorAll(".tree-ornaments li.is-unlocked").length;
      return unlocked / list.length;
    }

    function drawFrame(dt) {
      const theme = TREE_THEMES[activeThemeKey] || TREE_THEMES.fairy;
      const rect = host.getBoundingClientRect();
      const w = Math.max(200, Math.round(rect.width || 280));
      const h = Math.max(240, Math.round(rect.height || 340));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // Soft ambient radial aura behind the floating coded tree
      const glow = ctx.createRadialGradient(w * 0.5, h * 0.52, 10, w * 0.5, h * 0.52, w * 0.58);
      glow.addColorStop(0, theme.aura);
      glow.addColorStop(0.58, "rgba(63, 150, 106, 0.08)");
      glow.addColorStop(1, "rgba(7, 22, 16, 0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);

      const reduce = Boolean(motionQuery && motionQuery.matches);
      const ratio = getUnlockedRatio();
      const cellW = w / (COLS + 2);
      const cellH = (h - 46) / (ROWS + 1);
      const startX = cellW * 1.5;
      const startY = 16;
      ctx.font = "700 " + Math.max(8, Math.round(cellH * 0.98)) + "px ui-monospace, 'SF Mono', Menlo, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      for (let i = 0; i < cells.length; i++) {
        const cell = cells[i];
        const px = startX + cell.c * cellW;
        const py = startY + cell.r * cellH;
        const pulse = reduce ? 0.9 : 0.45 + 0.55 * Math.abs(Math.sin(elapsed * 2.2 + cell.phase));
        if (cell.kind === "star") {
          ctx.globalAlpha = 0.78 + pulse * 0.22;
          ctx.fillStyle = pulse > 0.72 ? theme.star[0] : theme.star[1];
        } else if (cell.kind === "trunk") {
          ctx.globalAlpha = 0.88;
          ctx.fillStyle = cell.ch === "#" ? "#8c5634" : "#b77e4c";
        } else if (cell.kind === "floor") {
          ctx.globalAlpha = (0.16 + 0.28 * ratio) * pulse;
          ctx.fillStyle = theme.star[1];
        } else if (cell.kind === "light") {
          const lit = (cell.c + cell.r) % 10 <= Math.max(2, Math.round(ratio * 10));
          ctx.globalAlpha = lit ? 0.65 + pulse * 0.35 : 0.28 + pulse * 0.15;
          ctx.fillStyle = lit ? theme.lights[cell.colorIdx] : "#2b6b50";
        } else {
          ctx.globalAlpha = 0.56 + pulse * 0.34;
          ctx.fillStyle = theme.canopy[cell.shade];
        }
        ctx.fillText(cell.ch, px, py);
      }

      // Falling delicate coded snow specks
      ctx.fillStyle = "#f5edd9";
      for (let i = 0; i < snow.length; i++) {
        const s = snow[i];
        if (!reduce && dt > 0) {
          s.y = (s.y + s.vy * dt) % h;
          s.x = (s.x + Math.sin(elapsed + s.phase) * 8 * dt + w) % w;
        }
        ctx.globalAlpha = reduce ? 0.35 : 0.22 + 0.32 * Math.abs(Math.sin(elapsed * 1.4 + s.phase));
        ctx.fillText(s.ch, (s.x / 280) * w, (s.y / 340) * h);
      }
      ctx.globalAlpha = 1;
    }

    function stop() {
      if (rafId) { window.cancelAnimationFrame(rafId); rafId = 0; }
      lastTime = 0;
    }

    function canAnimate() {
      return !screen.hidden && !document.hidden && !(motionQuery && motionQuery.matches);
    }

    function tick(now) {
      rafId = 0;
      if (!canAnimate()) return;
      const dt = lastTime ? Math.min(0.05, (now - lastTime) / 1000) : 0.016;
      lastTime = now;
      elapsed += dt;
      drawFrame(dt);
      rafId = window.requestAnimationFrame(tick);
    }

    function sync() {
      syncAchievementCopyAndBars();
      if (screen.hidden) { stop(); return; }
      window.setTimeout(syncAchievementCopyAndBars, 80);
      drawFrame(0);
      if (canAnimate()) {
        if (!rafId) rafId = window.requestAnimationFrame(tick);
      } else {
        stop();
      }
    }

    const observer = typeof MutationObserver === "function" ? new MutationObserver(sync) : null;
    if (observer) observer.observe(screen, { attributes: true, attributeFilter: ["hidden"] });
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("resize", sync);
    if (motionQuery && motionQuery.addEventListener) motionQuery.addEventListener("change", sync);
    return { sync };
  }

  function init() {
    const diorama = createHomeDioramaController();
    if (diorama) diorama.sync();
    const ambientSnow = createAmbientSnowController();
    if (ambientSnow) ambientSnow.sync();
    const codedTree = createCodedTreeController();
    if (codedTree) codedTree.sync();
    initFrostFooterReveal();
    const settings = document.querySelector(".run-settings");
    const summary = byId("selection-summary");
    const names = {
      "classic-rush":"Classic Rush", "time-attack":"Time Attack",
      "silent-village":"Silent Village", "midnight-sky":"Midnight Sky", "aurora-peaks":"Aurora Peaks",
      "santas-sleigh":"Sleigh", reindeer:"Reindeer", "noel-express":"NOËL Express"
    };
    function updateSelection() {
      const selected = ["selected-mode", "selected-world", "selected-vehicle"].map((name) => {
        const radio = document.querySelector('input[name="' + name + '"]:checked');
        return radio ? names[radio.value] : "";
      });
      if (summary) summary.textContent = selected.filter(Boolean).join(" · ");
      if (diorama) diorama.sync();
    }
    if (settings) settings.addEventListener("change", updateSelection);
    updateSelection();

    const lanes = Array.from(document.querySelectorAll(".practice-lane"));
    const message = byId("practice-message");
    const count = byId("practice-count");
    const left = byId("practice-left");
    const right = byId("practice-right");
    const play = byId("practice-play");
    if (lanes.length !== 3 || !message || !count || !left || !right || !play) return;
    const lessons = [
      { item: 2, type: "candy", target: 2, text: "Move right to collect a peppermint." },
      { item: 2, type: "hazard", target: 1, text: "Move left to dodge the gift obstacle." },
      { item: 0, type: "candy", target: 0, text: "Move left again. Collect candy to build your combo." }
    ];
    let step = 0;
    let lane = 1;
    function renderPractice() {
      lanes.forEach((element, i) => {
        element.toggleAttribute("data-player", i === lane);
        element.removeAttribute("data-item");
      });
      const lesson = lessons[step];
      if (lesson) lanes[lesson.item].dataset.item = lesson.type;
      message.textContent = lesson ? lesson.text : "Ready! Now beat your best in the real run.";
      count.textContent = lesson ? (step + 1) + " OF 3" : "READY";
      left.disabled = !lesson || lane === 0;
      right.disabled = !lesson || lane === 2;
      play.hidden = Boolean(lesson);
    }
    function move(direction) {
      if (step === lessons.length) return;
      lane = Math.max(0, Math.min(2, lane + direction));
      if (lane === lessons[step].target) step++;
      renderPractice();
    }
    function reset() {
      step = 0;
      lane = 1;
      renderPractice();
    }
    left.addEventListener("click", () => move(-1));
    right.addEventListener("click", () => move(1));
    byId("practice-reset").addEventListener("click", reset);
    byId("instructions-button").addEventListener("click", reset);
    play.addEventListener("click", () => byId("play-button").click());
    document.addEventListener("keydown", (event) => {
      if (byId("instructions-screen").hidden || event.repeat) return;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        move(event.key === "ArrowLeft" ? -1 : 1);
      }
    });
    reset();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
