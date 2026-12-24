(() => {
  "use strict";

  /* ==========================================================================
     NOËL — Christmas Rush | Phase A01: Game Engine Foundation
     Author: Arnav Patel (Lead Gameplay Engineer)
     Scope:  Central config, explicit HOME/PLAYING/PAUSED/GAME_OVER lifecycle,
             logical (lane, z) coordinate system, bounded fixed-step RAF loop,
             empty entity collections, input-state foundation, DOM validation,
             minimal rendering foundation, and single bubbling noel:gameover.
     Excluded (by A01 rules):
             No obstacles, collision checks, candy scoring, final artwork,
             or leaderboard persistence.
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
    MAX_LIVES: 3,
    SCORE_DIGITS: 6,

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
    }),
  });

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
    },

    // Active entity collections (obstacles/collectibles/particles empty in A01)
    entities: {
      obstacles: [],
      collectibles: [],
      particles: [],
      snowflakes: [],
    },

    // Timing & single-loop guard
    timing: {
      rafId: null,
      lastTimestamp: 0,
      accumulator: 0,
      elapsedSeconds: 0,
      stepCount: 0,
    },

    // Input-state foundation (expanded in A02)
    input: {
      leftHeld: false,
      rightHeld: false,
      activePointerId: null,
      swipeStartX: 0,
      swipeStartY: 0,
      swipeTriggered: false,
    },

    // Run metadata (scoring & difficulty formulas arrive in A04)
    run: {
      counter: 0,
      activeRunId: null,
      gameOverDispatched: false,
      score: 0,
      bestScore: 0,
      combo: 1,
      bestCombo: 1,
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

    // Placeholder sleigh marker at projected logical player position
    const playerPos = project(state.player.visualLane, CONFIG.PLAYER_Z);
    const sleighX = Math.round(playerPos.x);
    const sleighY = Math.round(playerPos.y);

    ctx.fillStyle = "rgba(13, 28, 43, 0.28)";
    ctx.fillRect(sleighX - 42, sleighY + 26, 84, 12);

    ctx.fillStyle = COLORS.gold;
    ctx.fillRect(sleighX - 40, sleighY + 18, 80, 8);
    ctx.fillStyle = COLORS.cranberry;
    ctx.fillRect(sleighX - 36, sleighY - 12, 72, 30);
    ctx.fillStyle = COLORS.gold;
    ctx.fillRect(sleighX - 36, sleighY - 12, 72, 5);
    ctx.fillStyle = COLORS.ivory;
    ctx.fillRect(sleighX - 18, sleighY - 26, 36, 14);

    // Pixel snow particles
    ctx.fillStyle = COLORS.ivory;
    const flakes = state.entities.snowflakes;
    for (let i = 0; i < flakes.length; i += 1) {
      const flake = flakes[i];
      ctx.fillRect(Math.round(flake.x), Math.round(flake.y), flake.size, flake.size);
    }
  }

  // --------------------------------------------------------------------------
  // 7. BOUNDED FIXED-STEP ANIMATION LOOP (Single RAF Guarantee)
  // --------------------------------------------------------------------------
  function updateFixed(stepDt) {
    state.timing.elapsedSeconds += stepDt;
    state.timing.stepCount += 1;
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
  function resetRunState() {
    state.run.activeRunId = generateRunId();
    state.run.gameOverDispatched = false;
    state.run.score = 0;
    state.run.combo = 1;
    state.run.bestCombo = 1;
    state.run.lives = CONFIG.MAX_LIVES;
    state.run.distance = 0;
    state.run.candies = 0;

    state.player.laneIndex = CONFIG.DEFAULT_LANE;
    state.player.visualLane = CONFIG.DEFAULT_LANE;
    state.player.tilt = 0;

    state.entities.obstacles = [];
    state.entities.collectibles = [];
    state.entities.particles = [];

    state.timing.elapsedSeconds = 0;
    state.timing.stepCount = 0;
    state.timing.accumulator = 0;

    state.input.leftHeld = false;
    state.input.rightHeld = false;
    state.input.activePointerId = null;
    state.input.swipeTriggered = false;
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
    state.player.visualLane = state.player.laneIndex;
    render();
  }

  function moveRight() {
    if (state.status !== GAME_STATES.PLAYING) {
      return;
    }
    state.player.laneIndex = Math.min(CONFIG.LANE_COUNT - 1, state.player.laneIndex + 1);
    state.player.visualLane = state.player.laneIndex;
    render();
  }

  function endGame() {
    if (state.status === GAME_STATES.GAME_OVER && state.run.gameOverDispatched) {
      return;
    }

    stopLoop();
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
    transitionTo(GAME_STATES.HOME);
    showScreen("home-screen");
  }

  // --------------------------------------------------------------------------
  // 9. EVENT INITIALIZATION (Bound exactly once)
  // --------------------------------------------------------------------------
  function handleKeyDown(event) {
    if (state.screen === "home-screen" && event.key === "Enter") {
      event.preventDefault();
      startGame();
      return;
    }

    if (state.screen !== "game-screen") {
      return;
    }

    if (event.key === "ArrowLeft" || event.key === "a" || event.key === "A") {
      event.preventDefault();
      moveLeft();
    } else if (event.key === "ArrowRight" || event.key === "d" || event.key === "D") {
      event.preventDefault();
      moveRight();
    } else if (event.key === " " || event.key === "p" || event.key === "P" || event.key === "Escape") {
      event.preventDefault();
      if (state.status === GAME_STATES.PLAYING) {
        pauseGame();
      } else if (state.status === GAME_STATES.PAUSED) {
        resumeGame();
      }
    }
  }

  function handleVisibilityChange() {
    if (document.hidden && state.status === GAME_STATES.PLAYING) {
      pauseGame();
    }
  }

  function bindEvents() {
    if (dom["play-button"]) dom["play-button"].addEventListener("click", startGame);
    if (dom["pause-button"]) dom["pause-button"].addEventListener("click", pauseGame);
    if (dom["resume-button"]) dom["resume-button"].addEventListener("click", resumeGame);
    if (dom["restart-button"]) dom["restart-button"].addEventListener("click", restartGame);
    if (dom["home-button"]) dom["home-button"].addEventListener("click", returnToHome);
    if (dom["left-button"]) dom["left-button"].addEventListener("click", moveLeft);
    if (dom["right-button"]) dom["right-button"].addEventListener("click", moveRight);

    if (dom["instructions-button"]) {
      dom["instructions-button"].addEventListener("click", () => {
        stopLoop();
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
        transitionTo(GAME_STATES.HOME);
        showScreen("leaderboard-screen");
      });
    }
    if (dom["leaderboard-back-button"]) {
      dom["leaderboard-back-button"].addEventListener("click", returnToHome);
    }

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("visibilitychange", handleVisibilityChange);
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

  // Expose minimal public engine contract on window (zero stray global helpers)
  window.NOEL_ENGINE = Object.freeze({
    GAME_STATES,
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
