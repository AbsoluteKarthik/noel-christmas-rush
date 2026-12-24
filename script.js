(() => {
  "use strict";

  /* ==========================================================================
     NOËL — Christmas Rush | Phase A07: Complete Game Lifecycle & Handoff
     Author: Arnav Patel (Lead Gameplay Engineer)
     Scope:  Complete P0 gameplay engine ready for Karthik's K-02 leaderboard
             handoff: strict 8-function public contract on window.NOEL_ENGINE,
             unique collision-proof run IDs, immutable bubbling document
             noel:gameover snapshot emitted strictly once per completed run,
             abandoned-run protection, and zero localStorage persistence.
     Handoff note for Karthik:
             Listen to document.addEventListener("noel:gameover", (e) => ...).
             e.detail = Object.freeze({ runId, score, distance, candies, bestCombo }).
             Use #player-name / #save-score-button / #leaderboard-list /
             #leaderboard-empty for persistence under noel.leaderboard.v1.
     ========================================================================== */

  // --------------------------------------------------------------------------
  // 1. CENTRAL CONFIGURATION (Tunable constants for judges & teammates)
  // --------------------------------------------------------------------------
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

  // Shared logical obstacle entity definitions
  const OBSTACLE_TYPES = Object.freeze([
    "ice-barrier",
    "wooden-crate",
    "gift-hazard",
  ]);

  const SCREEN_IDS = Object.freeze([
    "home-screen",
    "game-screen",
    "instructions-screen",
    "leaderboard-screen",
    "game-over-screen",
  ]);

  // Required contract element IDs (verified against origin/main index.html)
  const REQUIRED_DOM_IDS = Object.freeze([
    ...SCREEN_IDS,
    "game-canvas",
    "pause-overlay",
    "play-button",
    "pause-button",
    "resume-button",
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
  ]);

  // --------------------------------------------------------------------------
  // 2. EXPLICIT CENTRAL GAME STATE (Single source of truth)
  // --------------------------------------------------------------------------
  const state = {
    initialized: false,
    status: GAME_STATES.HOME,
    screen: "home-screen",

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
      activeRunId: null,
      gameOverDispatched: false,
      score: 0,
      bestScore: 0,
      combo: 1,
      bestCombo: 1,
      comboTimer: 0,
      comboResetCount: 0,
      lives: CONFIG.MAX_LIVES,
      distance: 0,
      candies: 0,
    },
  };

  // Cached DOM references, Canvas 2D context & in-memory static backdrop surface
  const dom = Object.create(null);
  let ctx = null;
  let backdropCache = null;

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

  function syncExternalBestScore() {
    // Respect higher personal best written into #best-score-value by Karthik's persistence module
    const el = dom["best-score-value"];
    if (!el) return;
    const rawText = String(el.textContent || "").replace(/[^\d]/g, "");
    const domBest = parseInt(rawText, 10);
    if (Number.isFinite(domBest) && domBest > state.run.bestScore) {
      state.run.bestScore = domBest;
    }
  }

  function handleBestScoreSync(event) {
    const incoming = Number(event && event.detail && event.detail.bestScore);
    if (Number.isFinite(incoming) && incoming > state.run.bestScore) {
      state.run.bestScore = Math.floor(incoming);
      updateHud();
    }
  }

  function updateHud() {
    syncExternalBestScore();
    if (dom["score-value"]) dom["score-value"].textContent = formatScore(state.run.score);
    if (dom["best-score-value"]) dom["best-score-value"].textContent = formatScore(state.run.bestScore);
    if (dom["combo-value"]) dom["combo-value"].textContent = "×" + state.run.combo;
    if (dom["lives-value"]) dom["lives-value"].textContent = formatLives(state.run.lives);
    if (dom["time-value"]) dom["time-value"].textContent = String(Math.floor(state.timing.elapsedSeconds)).padStart(2, "0");
    if (dom["final-score-value"]) dom["final-score-value"].textContent = formatScore(state.run.score);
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

    const reachableCandidates = allLanes.filter((lane) =>
      prevSafePool.some((prev) => Math.abs(lane - prev) <= maxShiftSteps)
    );
    const safePool = reachableCandidates.length > 0 ? reachableCandidates : prevSafePool;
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
    const survivors = [];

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
        survivors.push(item);
      }
    }

    state.entities.collectibles = survivors;
  }

  function updatePopups(stepDt) {
    const list = state.entities.particles;
    const survivors = [];
    for (let i = 0; i < list.length; i += 1) {
      const p = list[i];
      p.age += stepDt;
      if (p.age < p.maxAge) {
        survivors.push(p);
      }
    }
    state.entities.particles = survivors;
  }

  function spawnObstacleWave() {
    if (state.entities.obstacles.length >= CONFIG.MAX_OBSTACLES) {
      return false;
    }

    const wave = buildFairWave(
      state.timing.elapsedSeconds,
      state.spawner.speed,
      state.spawner.lastSafeLanes,
      Math.random
    );

    const availableSlots = CONFIG.MAX_OBSTACLES - state.entities.obstacles.length;
    const toSpawn = wave.blockedLanes.slice(0, availableSlots);

    for (let i = 0; i < toSpawn.length; i += 1) {
      const lane = toSpawn[i];
      const type = pickObstacleType(state.spawner.waveCount + i);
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
    const survivors = [];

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
        survivors.push(obs);
      }
    }

    state.entities.obstacles = survivors;
    return false;
  }

  function drawPixelPine(targetCtx, cx, baseY, scale, decorated) {
    const { COLORS } = CONFIG;
    const trunkW = Math.max(3, Math.round(10 * scale));
    const trunkH = Math.max(4, Math.round(16 * scale));
    targetCtx.fillStyle = COLORS.woodDark;
    targetCtx.fillRect(Math.round(cx - trunkW / 2), Math.round(baseY - trunkH), trunkW, trunkH);

    // Three stepped pixel foliage tiers
    const tiers = [
      { w: 54, h: 24, y: 12 },
      { w: 42, h: 22, y: 30 },
      { w: 28, h: 20, y: 46 },
    ];
    for (let t = 0; t < tiers.length; t += 1) {
      const tier = tiers[t];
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

  function paintStaticBackdrop(targetCtx, padX) {
    const offset = Math.max(0, padX || 0);
    const W = CONFIG.CANVAS_WIDTH;
    const totalW = W + offset * 2;
    const H = CONFIG.CANVAS_HEIGHT;
    const horizonY = CONFIG.HORIZON_Y;
    const { COLORS } = CONFIG;

    // 1. Stepped night sky gradient (covers full parallax-oversized width)
    const skyGrad = targetCtx.createLinearGradient(0, 0, 0, horizonY);
    skyGrad.addColorStop(0, COLORS.skyTop);
    skyGrad.addColorStop(0.55, COLORS.skyMid);
    skyGrad.addColorStop(1, COLORS.skyBottom);
    targetCtx.fillStyle = skyGrad;
    targetCtx.fillRect(0, 0, totalW, horizonY);

    targetCtx.save();
    if (offset > 0) targetCtx.translate(offset, 0);

    // 2. Deterministic crisp pixel stars
    const stars = [
      [48, 32, 2], [96, 74, 3], [148, 22, 2], [192, 92, 2], [244, 44, 3],
      [304, 18, 2], [358, 66, 2], [412, 34, 3], [468, 78, 2], [520, 26, 2],
      [564, 58, 3], [612, 24, 2], [748, 38, 2], [772, 96, 2], [74, 128, 2],
      [278, 108, 2], [492, 114, 2], [596, 120, 2],
    ];
    for (let i = 0; i < stars.length; i += 1) {
      const [sx, sy, ss] = stars[i];
      targetCtx.fillStyle = i % 3 === 0 ? COLORS.gold : COLORS.ivory;
      targetCtx.fillRect(sx, sy, ss, ss);
    }

    // 3. Full pixel moon with soft halo and subtle craters
    const mx = W - 126;
    const my = 76;
    targetCtx.fillStyle = COLORS.moonHalo;
    targetCtx.fillRect(mx - 58, my - 46, 116, 92);
    targetCtx.fillRect(mx - 46, my - 58, 92, 116);
    targetCtx.fillStyle = COLORS.moon;
    targetCtx.fillRect(mx - 30, my - 30, 60, 60);
    targetCtx.fillRect(mx - 38, my - 22, 76, 44);
    targetCtx.fillRect(mx - 22, my - 38, 44, 76);
    targetCtx.fillStyle = "#E6D49A";
    targetCtx.fillRect(mx - 16, my - 10, 10, 8);
    targetCtx.fillRect(mx + 8, my + 8, 12, 8);
    targetCtx.fillRect(mx + 6, my - 18, 6, 6);

    // 4. Layered distant mountains with crisp snow caps
    targetCtx.fillStyle = COLORS.mountainBack;
    targetCtx.beginPath();
    targetCtx.moveTo(0, horizonY);
    targetCtx.lineTo(118, horizonY - 104);
    targetCtx.lineTo(256, horizonY - 30);
    targetCtx.lineTo(400, horizonY - 128);
    targetCtx.lineTo(548, horizonY - 40);
    targetCtx.lineTo(688, horizonY - 102);
    targetCtx.lineTo(W, horizonY - 22);
    targetCtx.lineTo(W, horizonY);
    targetCtx.closePath();
    targetCtx.fill();

    // Mid-ground snow-tipped ridge
    targetCtx.fillStyle = COLORS.mountainFront;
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

    // Crisp pixel snow caps aligned directly on mountain peaks
    targetCtx.fillStyle = COLORS.ivory;
    targetCtx.beginPath();
    targetCtx.moveTo(118, horizonY - 104);
    targetCtx.lineTo(138, horizonY - 86);
    targetCtx.lineTo(98, horizonY - 86);
    targetCtx.closePath();
    targetCtx.fill();

    targetCtx.beginPath();
    targetCtx.moveTo(400, horizonY - 128);
    targetCtx.lineTo(426, horizonY - 106);
    targetCtx.lineTo(374, horizonY - 106);
    targetCtx.closePath();
    targetCtx.fill();

    targetCtx.beginPath();
    targetCtx.moveTo(688, horizonY - 102);
    targetCtx.lineTo(710, horizonY - 84);
    targetCtx.lineTo(666, horizonY - 84);
    targetCtx.closePath();
    targetCtx.fill();

    // 5. Horizon Silent Village cottages & distant pine forest
    drawVillageCottage(targetCtx, 92, horizonY + 2, 52, 26, true);
    drawVillageCottage(targetCtx, 170, horizonY + 2, 42, 22, false);
    drawVillageCottage(targetCtx, 636, horizonY + 2, 54, 28, true);
    drawVillageCottage(targetCtx, 718, horizonY + 2, 44, 22, false);

    const horizonTrees = [24, 52, 134, 220, 262, 538, 578, 676, 764];
    for (let i = 0; i < horizonTrees.length; i += 1) {
      drawPixelPine(targetCtx, horizonTrees[i], horizonY + 2, 0.36 + (i % 3) * 0.08, i % 2 === 0);
    }

    // 5b. Festive string-light garlands draped between village cottages
    drawStringLights(targetCtx, 92, horizonY - 22, 170, horizonY - 18, 6);
    drawStringLights(targetCtx, 636, horizonY - 24, 718, horizonY - 18, 6);

    // 6. Snow plain with subtle contour drift bands (extended for parallax)
    targetCtx.fillStyle = COLORS.snowGround;
    targetCtx.fillRect(-offset, horizonY, totalW, H - horizonY);
    targetCtx.fillStyle = COLORS.snowShade;
    targetCtx.fillRect(-offset, horizonY + 46, totalW, 16);
    targetCtx.fillRect(-offset, horizonY + 138, totalW, 22);
    targetCtx.fillRect(-offset, horizonY + 250, totalW, 30);

    targetCtx.restore();
  }

  const PARALLAX_PAD_PX = 24;

  function buildStaticBackdropCache() {
    backdropCache = null;
    if (typeof document.createElement !== "function") return false;
    const offscreen = document.createElement("canvas");
    if (!offscreen || typeof offscreen.getContext !== "function") return false;
    offscreen.width = CONFIG.CANVAS_WIDTH + PARALLAX_PAD_PX * 2;
    offscreen.height = CONFIG.CANVAS_HEIGHT;
    const offCtx = offscreen.getContext("2d");
    if (!offCtx) return false;
    offCtx.imageSmoothingEnabled = false;
    paintStaticBackdrop(offCtx, PARALLAX_PAD_PX);
    backdropCache = offscreen;
    return true;
  }

  function drawRoadsideProps() {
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
      if (p.index % 3 === 0) {
        // Festive candy-cane bollard with warm lantern glow
        const h = Math.max(8, Math.round(48 * proj.scale));
        const w = Math.max(4, Math.round(10 * proj.scale));
        const bx = Math.round(proj.x);
        const by = Math.round(proj.y);
        ctx.fillStyle = CONFIG.COLORS.ivory;
        ctx.fillRect(bx - Math.round(w / 2), by - h, w, h);
        ctx.fillStyle = CONFIG.COLORS.cranberry;
        ctx.fillRect(bx - Math.round(w / 2), by - Math.round(h * 0.72), w, Math.max(2, Math.round(h * 0.18)));
        ctx.fillRect(bx - Math.round(w / 2), by - Math.round(h * 0.34), w, Math.max(2, Math.round(h * 0.18)));
        ctx.fillStyle = CONFIG.COLORS.windowGlow;
        const bulb = Math.max(4, Math.round(12 * proj.scale));
        ctx.fillRect(bx - Math.round(bulb / 2), by - h - bulb + 2, bulb, bulb);
      } else {
        drawPixelPine(ctx, proj.x, proj.y, Math.max(0.28, proj.scale * 1.15), p.index % 2 === 1);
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
    // Defensively lock DPR transform each frame so browser resize/sleep never shrinks canvas
    if (typeof ctx.setTransform === "function") {
      ctx.setTransform(state.display.dpr, 0, 0, state.display.dpr, 0, 0);
    }
    ctx.imageSmoothingEnabled = false;
    // Clear backing frame unconditionally before painting layers
    ctx.fillStyle = COLORS.skyTop;
    ctx.fillRect(0, 0, W, H);
    if (shakeX !== 0 || shakeY !== 0) ctx.translate(shakeX, shakeY);

    // 1. Cached static Silent Village backdrop with controlled lane parallax
    const parallaxX = state.reducedMotion
      ? 0
      : Math.max(
          -PARALLAX_PAD_PX + 2,
          Math.min(PARALLAX_PAD_PX - 2, Math.round(-(state.player.visualLane - 1) * 14))
        );
    if (backdropCache && typeof ctx.drawImage === "function") {
      ctx.drawImage(backdropCache, -PARALLAX_PAD_PX + parallaxX, 0);
    } else {
      paintStaticBackdrop(ctx, 0);
    }

    // 2. Subtle twinkle sparkles & pulsing string-light accent (respects reduced motion)
    if (!state.reducedMotion && Math.floor(state.timing.elapsedSeconds * 3) % 2 === 0) {
      ctx.fillStyle = COLORS.gold;
      ctx.fillRect(190 + parallaxX, 90, 4, 4);
      ctx.fillRect(562 + parallaxX, 56, 4, 4);
      ctx.fillStyle = COLORS.windowGlow;
      ctx.fillRect(131 + parallaxX, horizonY - 11, 4, 4);
      ctx.fillRect(677 + parallaxX, horizonY - 12, 4, 4);
    }

    // 3. Three-lane snowy trail
    const topLeftX = W / 2 - CONFIG.TRACK_TOP_HALF_W;
    const topRightX = W / 2 + CONFIG.TRACK_TOP_HALF_W;
    const botLeftX = W / 2 - CONFIG.TRACK_BOTTOM_HALF_W;
    const botRightX = W / 2 + CONFIG.TRACK_BOTTOM_HALF_W;

    ctx.fillStyle = COLORS.snowTrack;
    ctx.beginPath();
    ctx.moveTo(topLeftX, horizonY);
    ctx.lineTo(topRightX, horizonY);
    ctx.lineTo(botRightX, H);
    ctx.lineTo(botLeftX, H);
    ctx.closePath();
    ctx.fill();

    // Subtle brighter center lane strip for immediate lane readability
    ctx.fillStyle = COLORS.trackCenter;
    ctx.beginPath();
    ctx.moveTo(topLeftX + (topRightX - topLeftX) / 3, horizonY);
    ctx.lineTo(topLeftX + ((topRightX - topLeftX) * 2) / 3, horizonY);
    ctx.lineTo(botLeftX + ((botRightX - botLeftX) * 2) / 3, H);
    ctx.lineTo(botLeftX + (botRightX - botLeftX) / 3, H);
    ctx.closePath();
    ctx.fill();

    // Golden track rails + scrolling peppermint candy-striped lane markers
    ctx.strokeStyle = COLORS.trackEdge;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(topLeftX, horizonY);
    ctx.lineTo(botLeftX, H);
    ctx.moveTo(topRightX, horizonY);
    ctx.lineTo(botRightX, H);
    ctx.stroke();

    // Alternating cranberry & ivory peppermint markers along outer track borders
    const stripeCount = 10;
    const stripeScroll = (state.run.distance / CONFIG.METERS_PER_Z_UNIT) * 0.65;
    for (let i = 0; i < stripeCount; i += 1) {
      const z = ((i / stripeCount) + stripeScroll) % 1;
      if (z < 0.05 || z > 1.02) continue;
      const pL = project(-0.56, z);
      const pR = project(2.56, z);
      const mw = Math.max(4, Math.round(12 * pL.scale));
      const mh = Math.max(4, Math.round(16 * pL.scale));
      ctx.fillStyle = i % 2 === 0 ? COLORS.cranberry : COLORS.ivory;
      ctx.fillRect(Math.round(pL.x - mw / 2), Math.round(pL.y - mh), mw, mh);
      ctx.fillRect(Math.round(pR.x - mw / 2), Math.round(pR.y - mh), mw, mh);
    }

    // Animated lane dividers matching distance scroll
    ctx.strokeStyle = COLORS.laneDash;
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
    const drawItems = [];
    for (let i = 0; i < state.entities.obstacles.length; i += 1) {
      const obs = state.entities.obstacles[i];
      if (obs.status !== "hit") drawItems.push({ kind: "obs", z: obs.z, ref: obs });
    }
    for (let i = 0; i < state.entities.collectibles.length; i += 1) {
      const c = state.entities.collectibles[i];
      if (!c.collected) drawItems.push({ kind: "candy", z: c.z, ref: c });
    }
    drawItems.sort((a, b) => a.z - b.z);
    for (let i = 0; i < drawItems.length; i += 1) {
      if (drawItems[i].kind === "obs") drawObstacle(drawItems[i].ref);
      else drawCollectible(drawItems[i].ref);
    }

    // 6. Hero Santa's Sleigh sprite (blinks gently during immunity)
    const playerPos = project(state.player.visualLane, CONFIG.PLAYER_Z);
    const sleighX = Math.round(playerPos.x);
    const sleighY = Math.round(playerPos.y);
    const isBlinkHidden =
      !state.reducedMotion &&
      state.player.invulnTimer > 0 &&
      Math.floor(state.player.invulnTimer * 16) % 2 === 0;
    if (!isBlinkHidden) {
      drawSantasSleigh(sleighX, sleighY);
    }

    // 7. Burst sparks, pixel snowfall & floating combo popups
    drawBursts();
    ctx.fillStyle = COLORS.ivory;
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

    state.input.leftHeld = false;
    state.input.rightHeld = false;
    clearActiveSwipe();
  }

  function startGame() {
    stopLoop();
    resetRunState();
    transitionTo(GAME_STATES.PLAYING);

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
    state.player.laneIndex = Math.max(0, state.player.laneIndex - 1);
  }

  function moveRight() {
    if (state.status !== GAME_STATES.PLAYING) {
      return;
    }
    state.player.laneIndex = Math.min(CONFIG.LANE_COUNT - 1, state.player.laneIndex + 1);
  }

  function abandonActiveRun() {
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

    if (state.run.score > state.run.bestScore) {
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
    });
    document.dispatchEvent(new CustomEvent("noel:gameover", { bubbles: true, detail }));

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
      event.preventDefault();
      startGame();
      return;
    }

    if (state.screen === "game-over-screen" && key === "Enter") {
      event.preventDefault();
      restartGame();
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
    if (dom["restart-button"]) dom["restart-button"].addEventListener("click", restartGame);
    if (dom["home-button"]) dom["home-button"].addEventListener("click", returnToHome);
    bindDirectionalButton(dom["left-button"], moveLeft);
    bindDirectionalButton(dom["right-button"], moveRight);

    if (dom["game-canvas"]) {
      dom["game-canvas"].addEventListener("pointerdown", handleCanvasPointerDown);
      dom["game-canvas"].addEventListener("pointermove", handleCanvasPointerMove);
      dom["game-canvas"].addEventListener("pointerup", handleCanvasPointerEnd);
      dom["game-canvas"].addEventListener("pointercancel", handleCanvasPointerEnd);
    }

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

    document.addEventListener("noel:bestscore", handleBestScoreSync);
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


// A11: local leaderboard. Separate from the engine; consumes completed-run events.
(() => {
  "use strict";
  const KEY = "noel.leaderboard.v1";
  const LIMIT = 10;
  let entries = [];
  let pending = null;
  let saved = false;
  let best = 0;
  let storageAvailable = true;
  const byId = (id) => document.getElementById(id);
  const integer = (n, min = 0) => Number.isSafeInteger(n) && n >= min;
  const nameOf = (value) => typeof value === "string"
    ? value.trim().replace(/[^a-zA-Z0-9 ]/g, "").slice(0, 12).trim().toUpperCase() || "PLAYER 1"
    : "PLAYER 1";

  function validRun(r) {
    return r && typeof r.runId === "string" && r.runId.length > 0 && r.runId.length <= 128 &&
      integer(r.score) && integer(r.distance) && integer(r.candies) && integer(r.bestCombo, 1);
  }
  function ranked(rows) {
    const seen = new Set();
    return rows.filter((r) => {
      if (!validRun(r) || seen.has(r.runId)) return false;
      seen.add(r.runId);
      return true;
    }).sort((a, b) => b.score - a.score).slice(0, LIMIT);
  }
  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (!data || !Array.isArray(data.entries)) return;
      entries = ranked(data.entries).map((r) => ({ ...r, name: nameOf(r.name) }));
      best = Math.max(integer(data.best) ? data.best : 0, ...entries.map((r) => r.score));
    } catch (_) {
      storageAvailable = false;
    }
  }
  function persist() {
    try {
      localStorage.setItem(KEY, JSON.stringify({ entries, best }));
      storageAvailable = true;
    } catch (_) {
      storageAvailable = false;
    }
  }
  function syncBest() {
    document.dispatchEvent(new CustomEvent("noel:bestscore", { detail: { bestScore: best } }));
  }
  function render() {
    const list = byId("leaderboard-list");
    const empty = byId("leaderboard-empty");
    if (list) {
      list.textContent = "";
      entries.forEach((r, i) => {
        const item = document.createElement("li");
        item.textContent = (i + 1) + ". " + nameOf(r.name) + " — " + r.score;
        list.appendChild(item);
      });
    }
    if (empty) empty.hidden = entries.length > 0;
  }
  function onComplete(event) {
    const r = event.detail;
    if (!validRun(r)) return;
    pending = Object.freeze({ runId: r.runId, score: r.score, distance: r.distance,
      candies: r.candies, bestCombo: r.bestCombo });
    saved = entries.some((entry) => entry.runId === pending.runId);
    best = Math.max(best, pending.score);
    persist();
    syncBest();
    const button = byId("save-score-button");
    if (button) button.disabled = saved;
    const input = byId("player-name");
    if (input) input.value = "";
    render();
  }
  function saveScore() {
    if (!pending || saved) return;
    const input = byId("player-name");
    entries = ranked([...entries, { ...pending, name: nameOf(input && input.value) }]);
    saved = true;
    persist();
    render();
    const button = byId("save-score-button");
    if (button) {
      button.disabled = true;
      button.textContent = storageAvailable ? "SCORE SAVED" : "SAVED FOR SESSION";
    }
  }
  function initLeaderboard() {
    load();
    syncBest();
    render();
    const button = byId("save-score-button");
    if (button) button.addEventListener("click", saveScore);
    document.addEventListener("noel:gameover", (event) => {
      if (button) button.textContent = "SAVE SCORE";
      onComplete(event);
    });
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initLeaderboard, { once: true });
  } else {
    initLeaderboard();
  }
})();
