(() => {
  "use strict";

  /* ==========================================================================
     NOËL — Christmas Rush | Phase A04: Collectibles, Scoring & Difficulty
     Author: Arnav Patel (Lead Gameplay Engineer)
     Scope:  A01 foundation + A02 controls + A03 obstacles/swept collision +
             A04 peppermint collectibles, distance + candy scoring model,
             bounded combo multiplier (×1..×8) with single-reset decay,
             and capped gradual difficulty progression.
     Excluded (by A04 rules):
             No persistent leaderboard storage (Karthik's scope) and no
             final village scenery artwork (A05).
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

    // Bounded snow particles for minimal stage backdrop
    SNOW_COUNT: 36,

    // Approved NOËL 1990s retro Christmas palette
    COLORS: Object.freeze({
      midnight: "#0D1C2B",
      evergreen: "#102B25",
      cranberry: "#A52235",
      ivory: "#F5EDD9",
      gold: "#D9B675",
      skyTop: "#081B25",
      skyBottom: "#143B3C",
      snowGround: "#DCE8DC",
      snowTrack: "#EDF3EC",
      trackEdge: "#8E754B",
      laneDash: "#B7C9BD",
      mountainBack: "#132F2D",
      moon: "#F5E8B9",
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
    },

    // Active entity collections (bounded & cleaned each step)
    entities: {
      nextObstacleId: 1,
      nextCollectibleId: 1,
      obstacles: [],
      collectibles: [],
      particles: [],
      snowflakes: [],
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

  // Cached DOM references & Canvas 2D context (private to this module)
  const dom = Object.create(null);
  let ctx = null;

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

  function initCanvas() {
    const canvas = dom["game-canvas"];
    if (!canvas || typeof canvas.getContext !== "function") {
      ctx = null;
      return false;
    }

    // Enforce logical intrinsic resolution so coordinates stay consistent
    canvas.width = CONFIG.CANVAS_WIDTH;
    canvas.height = CONFIG.CANVAS_HEIGHT;

    ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.imageSmoothingEnabled = false;
    }
    return Boolean(ctx);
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
    return "run-" + Date.now() + "-" + state.run.counter;
  }

  function updateHud() {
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

    spawnScorePopup(item.lane, CONFIG.PLAYER_Z - 0.04, "+" + points);
    return points;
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

  function drawObstacle(obs) {
    const pos = project(obs.lane, obs.z);
    const x = Math.round(pos.x);
    const y = Math.round(pos.y);
    const w = Math.max(12, Math.round(86 * pos.scale));
    const h = Math.max(10, Math.round(62 * pos.scale));
    const { COLORS } = CONFIG;

    // Ground shadow
    ctx.fillStyle = "rgba(13, 28, 43, 0.25)";
    ctx.fillRect(x - Math.round(w * 0.54), y - 2, Math.round(w * 1.08), Math.max(4, Math.round(h * 0.2)));

    if (obs.type === "ice-barrier") {
      // Faceted crystalline ice block
      ctx.fillStyle = COLORS.iceEdge;
      ctx.fillRect(x - Math.round(w / 2), y - h, w, h);
      ctx.fillStyle = COLORS.iceMain;
      ctx.fillRect(x - Math.round(w / 2) + 3, y - h + 3, Math.max(4, w - 6), Math.max(4, h - 6));
      ctx.fillStyle = COLORS.iceHighlight;
      ctx.fillRect(x - Math.round(w / 2) + 5, y - h + 5, Math.max(3, Math.round(w * 0.28)), Math.max(3, Math.round(h * 0.55)));
    } else if (obs.type === "wooden-crate") {
      // Wooden crate with dark cross-brace and snow cap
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
      // Wrapped gift hazard (cranberry box + gold ribbon + bow)
      ctx.fillStyle = COLORS.giftShadow;
      ctx.fillRect(x - Math.round(w / 2), y - h, w, h);
      ctx.fillStyle = COLORS.giftMain;
      ctx.fillRect(x - Math.round(w / 2) + 2, y - h + 2, Math.max(4, w - 4), Math.max(4, h - 4));
      ctx.fillStyle = COLORS.giftRibbon;
      const rw = Math.max(4, Math.round(w * 0.2));
      const rh = Math.max(4, Math.round(h * 0.2));
      ctx.fillRect(x - Math.round(rw / 2), y - h, rw, h);
      ctx.fillRect(x - Math.round(w / 2), y - Math.round(h * 0.56), w, rh);
      ctx.fillRect(x - rw, y - h - Math.max(3, Math.round(h * 0.16)), rw * 2, Math.max(3, Math.round(h * 0.16)));
    }
  }

  function drawCollectible(item) {
    const pos = project(item.lane, item.z);
    const x = Math.round(pos.x);
    const bob = Math.sin(state.timing.elapsedSeconds * 7 + item.id) * 4 * pos.scale;
    const y = Math.round(pos.y - 26 * pos.scale + bob);
    const r = Math.max(5, Math.round(20 * pos.scale));
    const { COLORS } = CONFIG;

    // Ground shadow
    ctx.fillStyle = "rgba(13, 28, 43, 0.2)";
    ctx.fillRect(x - Math.round(r * 0.7), Math.round(pos.y) - 2, Math.round(r * 1.4), Math.max(3, Math.round(6 * pos.scale)));

    // Peppermint disc (cranberry outer + ivory cross-swirl + gold glint)
    ctx.fillStyle = COLORS.cranberry;
    ctx.fillRect(x - r, y - Math.round(r * 0.7), r * 2, Math.round(r * 1.4));
    ctx.fillRect(x - Math.round(r * 0.7), y - r, Math.round(r * 1.4), r * 2);

    ctx.fillStyle = COLORS.ivory;
    const inner = Math.max(2, Math.round(r * 0.42));
    ctx.fillRect(x - inner, y - Math.round(r * 0.85), inner * 2, Math.round(r * 1.7));
    ctx.fillRect(x - Math.round(r * 0.85), y - inner, Math.round(r * 1.7), inner * 2);

    ctx.fillStyle = COLORS.gold;
    ctx.fillRect(x - Math.round(r * 0.28), y - Math.round(r * 0.28), Math.max(2, Math.round(r * 0.56)), Math.max(2, Math.round(r * 0.56)));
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

    // Sky
    const skyGrad = ctx.createLinearGradient(0, 0, 0, horizonY);
    skyGrad.addColorStop(0, COLORS.skyTop);
    skyGrad.addColorStop(1, COLORS.skyBottom);
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, W, horizonY);

    // Pixel full moon
    ctx.fillStyle = COLORS.moon;
    ctx.fillRect(W - 154, 48, 56, 56);
    ctx.fillRect(W - 162, 56, 72, 40);
    ctx.fillRect(W - 146, 40, 40, 72);

    // Distant mountain silhouette
    ctx.fillStyle = COLORS.mountainBack;
    ctx.beginPath();
    ctx.moveTo(0, horizonY);
    ctx.lineTo(140, horizonY - 96);
    ctx.lineTo(290, horizonY - 26);
    ctx.lineTo(440, horizonY - 122);
    ctx.lineTo(610, horizonY - 34);
    ctx.lineTo(740, horizonY - 88);
    ctx.lineTo(W, horizonY - 16);
    ctx.lineTo(W, horizonY);
    ctx.closePath();
    ctx.fill();

    // Snow ground
    ctx.fillStyle = COLORS.snowGround;
    ctx.fillRect(0, horizonY, W, H - horizonY);

    // Three-lane track from logical projection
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

    // Golden track rails
    ctx.strokeStyle = COLORS.trackEdge;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(topLeftX, horizonY);
    ctx.lineTo(botLeftX, H);
    ctx.moveTo(topRightX, horizonY);
    ctx.lineTo(botRightX, H);
    ctx.stroke();

    // Lane dividers
    ctx.strokeStyle = COLORS.laneDash;
    ctx.lineWidth = 3;
    ctx.setLineDash([16, 14]);
    ctx.lineDashOffset = -(state.timing.elapsedSeconds * 160) % 30;
    for (let edge = 1; edge < CONFIG.LANE_COUNT; edge += 1) {
      const ratio = edge / CONFIG.LANE_COUNT;
      ctx.beginPath();
      ctx.moveTo(topLeftX + (topRightX - topLeftX) * ratio, horizonY);
      ctx.lineTo(botLeftX + (botRightX - botLeftX) * ratio, H);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Draw active obstacles and peppermint collectibles back-to-front (far z -> near z)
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

    // Placeholder sleigh marker at projected logical player position with tilt
    const playerPos = project(state.player.visualLane, CONFIG.PLAYER_Z);
    const sleighX = Math.round(playerPos.x);
    const sleighY = Math.round(playerPos.y);

    // Subtle blink while damage immunity is active
    const isBlinkHidden =
      state.player.invulnTimer > 0 && Math.floor(state.player.invulnTimer * 16) % 2 === 0;

    if (!isBlinkHidden) {
      // Flat shadow on snow
      ctx.fillStyle = "rgba(13, 28, 43, 0.28)";
      ctx.fillRect(sleighX - 42, sleighY + 26, 84, 12);

      // Sleigh body with subtle roll tilt during lane transitions
      ctx.save();
      ctx.translate(sleighX, sleighY + 4);
      ctx.rotate(state.player.tilt);
      ctx.fillStyle = COLORS.gold;
      ctx.fillRect(-40, 14, 80, 8);
      ctx.fillStyle = state.player.hitFlashTimer > 0 ? COLORS.ivory : COLORS.cranberry;
      ctx.fillRect(-36, -16, 72, 30);
      ctx.fillStyle = COLORS.gold;
      ctx.fillRect(-36, -16, 72, 5);
      ctx.fillStyle = COLORS.ivory;
      ctx.fillRect(-18, -30, 36, 14);
      ctx.restore();
    }

    // Pixel snow particles
    ctx.fillStyle = COLORS.ivory;
    const flakes = state.entities.snowflakes;
    for (let i = 0; i < flakes.length; i += 1) {
      const flake = flakes[i];
      ctx.fillRect(Math.round(flake.x), Math.round(flake.y), flake.size, flake.size);
    }

    // Floating candy score popups
    drawPopups();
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

    updatePlayerMotion(stepDt);
    updateCollectibles(stepDt);
    const gameEnded = updateObstacles(stepDt);
    if (gameEnded) {
      return; // Stop all remaining simulation work after final-life game over
    }

    updatePopups(stepDt);
    updateSnow(stepDt);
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

    state.entities.nextObstacleId = 1;
    state.entities.nextCollectibleId = 1;
    state.entities.obstacles = [];
    state.entities.collectibles = [];
    state.entities.particles = [];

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

  function endGame() {
    if (state.status === GAME_STATES.GAME_OVER && state.run.gameOverDispatched) {
      return;
    }

    stopLoop();
    clearActiveSwipe();
    transitionTo(GAME_STATES.GAME_OVER);

    if (state.run.score > state.run.bestScore) {
      state.run.bestScore = state.run.score;
    }

    updateHud();

    // Emit exactly once per completed run on document with bubbles: true
    // so both document and window listeners receive it.
    if (!state.run.gameOverDispatched && state.run.activeRunId) {
      state.run.gameOverDispatched = true;
      const detail = {
        runId: state.run.activeRunId,
        score: Math.floor(state.run.score),
        distance: Math.floor(state.run.distance),
        candies: Math.floor(state.run.candies),
        bestCombo: state.run.bestCombo,
      };
      document.dispatchEvent(new CustomEvent("noel:gameover", { bubbles: true, detail }));
    }

    showScreen("game-over-screen");
  }

  function returnToHome() {
    stopLoop();
    clearActiveSwipe();
    transitionTo(GAME_STATES.HOME);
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

    const dx = event.clientX - state.input.swipeStartX;
    const dy = event.clientY - state.input.swipeStartY;

    // Require deliberate horizontal swipe (ignore mostly vertical gestures)
    if (Math.abs(dx) >= CONFIG.SWIPE_THRESHOLD_PX && Math.abs(dx) > Math.abs(dy) * 1.2) {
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
    if (document.hidden && state.status === GAME_STATES.PLAYING) {
      pauseGame();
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
        stopLoop();
        clearActiveSwipe();
        transitionTo(GAME_STATES.HOME);
        showScreen("instructions-screen");
      });
    }
    if (dom["instructions-back-button"]) {
      dom["instructions-back-button"].addEventListener("click", returnToHome);
    }
    if (dom["leaderboard-button"]) {
      dom["leaderboard-button"].addEventListener("click", () => {
        stopLoop();
        clearActiveSwipe();
        transitionTo(GAME_STATES.HOME);
        showScreen("leaderboard-screen");
      });
    }
    if (dom["leaderboard-back-button"]) {
      dom["leaderboard-back-button"].addEventListener("click", returnToHome);
    }

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("keyup", handleKeyUp);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("blur", handleWindowBlur);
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
    initCanvas();
    initSnowflakes();
    bindEvents();
    updateHud();
    render();
    showScreen("home-screen");
    return true;
  }

  // Read-only safe snapshot helper for diagnostics & tests (no mutation leak)
  function getSnapshot() {
    return {
      status: state.status,
      screen: state.screen,
      laneIndex: state.player.laneIndex,
      visualLane: state.player.visualLane,
      invulnTimer: state.player.invulnTimer,
      speed: state.spawner.speed,
      score: Math.floor(state.run.score),
      distance: Math.floor(state.run.distance),
      candies: state.run.candies,
      combo: state.run.combo,
      bestCombo: state.run.bestCombo,
      comboTimer: state.run.comboTimer,
      comboResetCount: state.run.comboResetCount,
      lives: state.run.lives,
      elapsedSeconds: state.timing.elapsedSeconds,
      obstacleCount: state.entities.obstacles.length,
      collectibleCount: state.entities.collectibles.length,
      obstacles: state.entities.obstacles.map((o) => ({
        id: o.id,
        type: o.type,
        lane: o.lane,
        z: o.z,
        prevZ: o.prevZ,
        collided: o.collided,
        status: o.status,
      })),
      collectibles: state.entities.collectibles.map((c) => ({
        id: c.id,
        lane: c.lane,
        z: c.z,
        prevZ: c.prevZ,
        collected: c.collected,
        status: c.status,
      })),
    };
  }

  // Expose minimal public engine contract on window (zero stray global helpers)
  window.NOEL_ENGINE = Object.freeze({
    GAME_STATES,
    OBSTACLE_TYPES,
    buildFairWave,
    computeSpeedForElapsed,
    computeMinWaveInterval,
    isObstacleColliding,
    isCollectiblePicked,
    applyCandyPickup,
    getSnapshot,
    startGame,
    pauseGame,
    resumeGame,
    restartGame,
    moveLeft,
    moveRight,
    endGame,
    showScreen,
    init,
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
