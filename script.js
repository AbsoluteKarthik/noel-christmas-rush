"use strict";

/* ==========================================================================
   NOËL — Christmas Rush | Phase A02: Player Movement & Controls
   Author: Arnav Patel (Lead Gameplay Engineer)
   Scope:  A01 foundation + smooth frame-rate-independent lane switching,
           sleigh tilt, keyboard repeat guard, deduplicated touch/button
           controls, canvas swipe detection, and blur-safe pause handling.
   Note:   Leaderboard persistence belongs to Karthik (listens to noel:gameover).
           Obstacles, collisions, scoring, and full pixel art arrive in A03–A05.
   ========================================================================== */

// --------------------------------------------------------------------------
// 1. CONFIGURATION (Easy-to-tune constants for judges & teammates)
// --------------------------------------------------------------------------
const CONFIG = {
  // Logical canvas coordinates (matches 4:3 intrinsic size in index.html)
  CANVAS_WIDTH: 800,
  CANVAS_HEIGHT: 600,

  // Prevent physics jumps when the tab is suspended or lags
  MAX_DELTA_SECONDS: 0.05,

  // Core lane & run defaults (expanded in A03–A04)
  LANE_COUNT: 3,
  DEFAULT_LANE: 1, // Center lane (0 = left, 1 = center, 2 = right)
  LANE_SWITCH_SECONDS: 0.11, // Smooth visual slide duration
  TILT_MAX_RADIANS: 0.18, // Subtle lean during lane switch
  SWIPE_THRESHOLD_PX: 28, // Minimum horizontal drag for swipe
  MAX_LIVES: 3,
  SCORE_DIGITS: 6,

  // Minimal snow particle count for A01 stage preview
  SNOW_COUNT: 36,

  // Approved NOËL 1990s retro Christmas palette
  COLORS: {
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
    mountainFront: "#1C423A",
    moon: "#F5E8B9",
  },
};

// All screen IDs owned by index.html (must stay synchronized with contract)
const SCREEN_IDS = [
  "home-screen",
  "game-screen",
  "instructions-screen",
  "leaderboard-screen",
  "game-over-screen",
];

// --------------------------------------------------------------------------
// 2. CENTRAL GAME STATE (Single source of truth)
// --------------------------------------------------------------------------
const state = {
  screen: "home-screen",
  status: "idle", // "idle" | "playing" | "paused" | "gameover"

  // Animation loop guard — ensures only ONE loop ever runs
  rafId: null,
  lastTimestamp: 0,

  // Run telemetry (populated in A02–A04, exported via noel:gameover)
  runCounter: 0,
  activeRunId: null,
  gameOverDispatched: false,
  elapsedSeconds: 0,
  score: 0,
  bestScore: 0,
  combo: 1,
  bestCombo: 1,
  lives: CONFIG.MAX_LIVES,
  distance: 0,
  candies: 0,

  // Player lane state (logical discrete lane + smooth visual position)
  laneIndex: CONFIG.DEFAULT_LANE,
  visualLane: CONFIG.DEFAULT_LANE,
  tilt: 0,

  // Active pointer swipe tracking (prevents multi-touch double triggers)
  activePointerId: null,
  swipeStartX: 0,
  swipeStartY: 0,
  swipeTriggered: false,

  // Lightweight background particles (bounded array, reused each frame)
  snowflakes: [],

  // Guard against double-binding event listeners
  initialized: false,
};

// Cached DOM references (populated once on startup)
const dom = {};
let ctx = null;

// --------------------------------------------------------------------------
// 3. DOM CACHING & FORMATTING HELPERS
// --------------------------------------------------------------------------
function cacheDom() {
  const ids = [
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
    "lives-value",
    "time-value",
  ];

  for (let i = 0; i < ids.length; i += 1) {
    const id = ids[i];
    dom[id] = document.getElementById(id);
  }

  if (dom["game-canvas"] && typeof dom["game-canvas"].getContext === "function") {
    ctx = dom["game-canvas"].getContext("2d");
    // Enforce crisp pixel-art scaling
    ctx.imageSmoothingEnabled = false;
  }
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
  state.runCounter += 1;
  return "run-" + Date.now() + "-" + state.runCounter;
}

function updateHud() {
  if (dom["score-value"]) {
    dom["score-value"].textContent = formatScore(state.score);
  }
  if (dom["best-score-value"]) {
    dom["best-score-value"].textContent = formatScore(state.bestScore);
  }
  if (dom["combo-value"]) {
    dom["combo-value"].textContent = "×" + state.combo;
  }
  if (dom["lives-value"]) {
    dom["lives-value"].textContent = formatLives(state.lives);
  }
  if (dom["time-value"]) {
    dom["time-value"].textContent = String(Math.floor(state.elapsedSeconds)).padStart(2, "0");
  }
  if (dom["final-score-value"]) {
    dom["final-score-value"].textContent = formatScore(state.score);
  }
}

// --------------------------------------------------------------------------
// 4. SCREEN NAVIGATION (Public Contract)
// --------------------------------------------------------------------------
function showScreen(screenId) {
  if (!SCREEN_IDS.includes(screenId)) {
    return false;
  }

  for (let i = 0; i < SCREEN_IDS.length; i += 1) {
    const id = SCREEN_IDS[i];
    const el = dom[id];
    if (el) {
      el.hidden = id !== screenId;
    }
  }

  // Always hide pause overlay when leaving the active gameplay screen
  if (screenId !== "game-screen" && dom["pause-overlay"]) {
    dom["pause-overlay"].hidden = true;
  }

  state.screen = screenId;
  return true;
}

// --------------------------------------------------------------------------
// 5. SNOW PARTICLE INITIALIZATION (Bounded & Recycled)
// --------------------------------------------------------------------------
function initSnowflakes() {
  state.snowflakes = [];
  for (let i = 0; i < CONFIG.SNOW_COUNT; i += 1) {
    state.snowflakes.push({
      x: ((i * 73) % CONFIG.CANVAS_WIDTH),
      y: ((i * 97) % CONFIG.CANVAS_HEIGHT),
      size: i % 3 === 0 ? 4 : 2,
      speed: 32 + (i % 5) * 14,
      drift: ((i % 2 === 0 ? 1 : -1) * (6 + (i % 4) * 3)),
    });
  }
}

function updateSnow(dt) {
  for (let i = 0; i < state.snowflakes.length; i += 1) {
    const flake = state.snowflakes[i];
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

// --------------------------------------------------------------------------
// 6. MINIMAL RETRO STAGE RENDERER (Placeholder upgraded in A05)
// --------------------------------------------------------------------------
function render() {
  if (!ctx) return;

  const W = CONFIG.CANVAS_WIDTH;
  const H = CONFIG.CANVAS_HEIGHT;
  const horizonY = Math.floor(H * 0.42);
  const { COLORS } = CONFIG;

  // Sky background
  const skyGrad = ctx.createLinearGradient(0, 0, 0, horizonY);
  skyGrad.addColorStop(0, COLORS.skyTop);
  skyGrad.addColorStop(1, COLORS.skyBottom);
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, W, horizonY);

  // Pixel moon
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

  // Foreground snow plain
  ctx.fillStyle = COLORS.snowGround;
  ctx.fillRect(0, horizonY, W, H - horizonY);

  // Three-lane pseudo-3D sleigh track
  const topLeftX = 300;
  const topRightX = 500;
  const botLeftX = 90;
  const botRightX = W - 90;

  ctx.fillStyle = COLORS.snowTrack;
  ctx.beginPath();
  ctx.moveTo(topLeftX, horizonY);
  ctx.lineTo(topRightX, horizonY);
  ctx.lineTo(botRightX, H);
  ctx.lineTo(botLeftX, H);
  ctx.closePath();
  ctx.fill();

  // Track golden side borders
  ctx.strokeStyle = COLORS.trackEdge;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(topLeftX, horizonY);
  ctx.lineTo(botLeftX, H);
  ctx.moveTo(topRightX, horizonY);
  ctx.lineTo(botRightX, H);
  ctx.stroke();

  // Lane dividers (1/3 and 2/3 across track width)
  ctx.strokeStyle = COLORS.laneDash;
  ctx.lineWidth = 3;
  ctx.setLineDash([16, 14]);
  ctx.lineDashOffset = -(state.elapsedSeconds * 160) % 30;
  for (let laneEdge = 1; laneEdge < CONFIG.LANE_COUNT; laneEdge += 1) {
    const ratio = laneEdge / CONFIG.LANE_COUNT;
    const tx = topLeftX + (topRightX - topLeftX) * ratio;
    const bx = botLeftX + (botRightX - botLeftX) * ratio;
    ctx.beginPath();
    ctx.moveTo(tx, horizonY);
    ctx.lineTo(bx, H);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Minimal sleigh marker showing smoothly interpolated lane & tilt (full sprite art in A05)
  const playerY = H - 86;
  const laneRatio = (state.visualLane + 0.5) / CONFIG.LANE_COUNT;
  const sleighX = Math.round(botLeftX + (botRightX - botLeftX) * laneRatio);

  // Sleigh shadow (stays flat on snow)
  ctx.fillStyle = "rgba(13, 28, 43, 0.28)";
  ctx.fillRect(sleighX - 42, playerY + 26, 84, 12);

  // Sleigh body (cranberry + gold rails) with subtle lane-change tilt
  ctx.save();
  ctx.translate(sleighX, playerY + 4);
  ctx.rotate(state.tilt);
  ctx.fillStyle = COLORS.gold;
  ctx.fillRect(-40, 14, 80, 8);
  ctx.fillStyle = COLORS.cranberry;
  ctx.fillRect(-36, -16, 72, 30);
  ctx.fillStyle = COLORS.gold;
  ctx.fillRect(-36, -16, 72, 5);
  ctx.fillStyle = COLORS.ivory;
  ctx.fillRect(-18, -30, 36, 14);
  ctx.restore();

  // Pixel snowfall
  ctx.fillStyle = COLORS.ivory;
  for (let i = 0; i < state.snowflakes.length; i += 1) {
    const flake = state.snowflakes[i];
    ctx.fillRect(Math.round(flake.x), Math.round(flake.y), flake.size, flake.size);
  }
}

// --------------------------------------------------------------------------
// 7. FRAME-RATE-INDEPENDENT GAME LOOP (Single Loop Guarantee)
// --------------------------------------------------------------------------
function updatePlayerMotion(dt) {
  // Frame-rate-independent exponential smoothing toward target lane
  const timeConstant = CONFIG.LANE_SWITCH_SECONDS * 0.35;
  const alpha = 1 - Math.exp(-dt / Math.max(timeConstant, 0.01));
  const diff = state.laneIndex - state.visualLane;

  if (Math.abs(diff) < 0.002) {
    state.visualLane = state.laneIndex;
    state.tilt = 0;
  } else {
    state.visualLane += diff * alpha;
    const clampedDiff = Math.max(-1, Math.min(1, diff));
    state.tilt = clampedDiff * CONFIG.TILT_MAX_RADIANS;
  }
}

function update(dt) {
  state.elapsedSeconds += dt;
  updatePlayerMotion(dt);
  updateSnow(dt);
  updateHud();
}

function tick(timestamp) {
  // Defensive guard: abort immediately if not actively playing
  if (state.status !== "playing") {
    state.rafId = null;
    return;
  }

  if (state.lastTimestamp === 0) {
    state.lastTimestamp = timestamp;
  }

  const rawDelta = (timestamp - state.lastTimestamp) / 1000;
  state.lastTimestamp = timestamp;

  // Clamp excessive delta (e.g., tab switch or OS sleep)
  const dt = Math.min(Math.max(rawDelta, 0), CONFIG.MAX_DELTA_SECONDS);

  update(dt);
  render();

  state.rafId = window.requestAnimationFrame(tick);
}

function startLoop() {
  if (state.rafId !== null) {
    return; // Already running — never spawn a duplicate animation loop
  }
  state.lastTimestamp = 0;
  state.rafId = window.requestAnimationFrame(tick);
}

function stopLoop() {
  if (state.rafId !== null) {
    window.cancelAnimationFrame(state.rafId);
    state.rafId = null;
  }
  state.lastTimestamp = 0;
}

// --------------------------------------------------------------------------
// 8. PUBLIC GAME ENGINE LIFECYCLE CONTRACT
// --------------------------------------------------------------------------
function clearActiveSwipe() {
  state.activePointerId = null;
  state.swipeStartX = 0;
  state.swipeStartY = 0;
  state.swipeTriggered = false;
}

function startGame() {
  stopLoop();
  clearActiveSwipe();

  state.activeRunId = generateRunId();
  state.gameOverDispatched = false;
  state.status = "playing";
  state.elapsedSeconds = 0;
  state.score = 0;
  state.combo = 1;
  state.bestCombo = 1;
  state.lives = CONFIG.MAX_LIVES;
  state.distance = 0;
  state.candies = 0;
  state.laneIndex = CONFIG.DEFAULT_LANE;
  state.visualLane = CONFIG.DEFAULT_LANE;
  state.tilt = 0;

  if (dom["pause-overlay"]) {
    dom["pause-overlay"].hidden = true;
  }

  showScreen("game-screen");
  updateHud();
  render();
  startLoop();
}

function pauseGame() {
  if (state.status !== "playing") {
    return;
  }

  stopLoop();
  clearActiveSwipe();
  state.status = "paused";

  if (dom["pause-overlay"]) {
    dom["pause-overlay"].hidden = false;
  }
}

function resumeGame() {
  if (state.status !== "paused") {
    return;
  }

  if (dom["pause-overlay"]) {
    dom["pause-overlay"].hidden = true;
  }

  state.status = "playing";
  startLoop();
}

function restartGame() {
  startGame();
}

function moveLeft() {
  if (state.status !== "playing") {
    return;
  }
  state.laneIndex = Math.max(0, state.laneIndex - 1);
  render();
}

function moveRight() {
  if (state.status !== "playing") {
    return;
  }
  state.laneIndex = Math.min(CONFIG.LANE_COUNT - 1, state.laneIndex + 1);
  render();
}

function endGame() {
  if (state.status === "gameover" && state.gameOverDispatched) {
    return;
  }

  stopLoop();
  clearActiveSwipe();
  state.status = "gameover";

  if (state.score > state.bestScore) {
    state.bestScore = state.score;
  }

  updateHud();

  // Dispatch exactly ONE bubbling noel:gameover event per completed run
  // (bubbles: true delivers to both document and window listeners)
  if (!state.gameOverDispatched && state.activeRunId) {
    state.gameOverDispatched = true;
    const detail = {
      runId: state.activeRunId,
      score: Math.floor(state.score),
      distance: Math.floor(state.distance),
      candies: Math.floor(state.candies),
      bestCombo: state.bestCombo,
    };
    document.dispatchEvent(new CustomEvent("noel:gameover", { bubbles: true, detail }));
  }

  showScreen("game-over-screen");
}

function returnToHome() {
  stopLoop();
  clearActiveSwipe();
  state.status = "idle";
  showScreen("home-screen");
}

// --------------------------------------------------------------------------
// 9. INPUT & EVENT BINDING (A02: Deduplicated keyboard, buttons & swipe)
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

  // One key press = one lane switch or toggle (ignore OS key auto-repeat)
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
    moveLeft();
  } else if (key === "ArrowRight" || key === "d" || key === "D") {
    event.preventDefault();
    moveRight();
  } else if (key === " " || key === "p" || key === "P" || key === "Escape") {
    event.preventDefault();
    if (state.status === "playing") {
      pauseGame();
    } else if (state.status === "paused") {
      resumeGame();
    }
  }
}

function handleCanvasPointerDown(event) {
  if (state.status !== "playing") return;
  if (state.activePointerId !== null) return; // Ignore secondary touches

  state.activePointerId = event.pointerId;
  state.swipeStartX = event.clientX;
  state.swipeStartY = event.clientY;
  state.swipeTriggered = false;
}

function handleCanvasPointerMove(event) {
  if (state.status !== "playing") return;
  if (event.pointerId !== state.activePointerId || state.swipeTriggered) return;

  const dx = event.clientX - state.swipeStartX;
  const dy = event.clientY - state.swipeStartY;

  // Require deliberate horizontal swipe (ignore mostly vertical gestures)
  if (Math.abs(dx) >= CONFIG.SWIPE_THRESHOLD_PX && Math.abs(dx) > Math.abs(dy) * 1.2) {
    state.swipeTriggered = true;
    if (dx < 0) {
      moveLeft();
    } else {
      moveRight();
    }
  }
}

function handleCanvasPointerEnd(event) {
  if (event.pointerId === state.activePointerId) {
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
  if (document.hidden && state.status === "playing") {
    pauseGame();
  }
}

function handleWindowBlur() {
  if (state.status === "playing") {
    pauseGame();
  }
}

function bindEvents() {
  if (state.initialized) return;
  state.initialized = true;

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
      state.status = "idle";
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
      state.status = "idle";
      showScreen("leaderboard-screen");
    });
  }
  if (dom["leaderboard-back-button"]) {
    dom["leaderboard-back-button"].addEventListener("click", returnToHome);
  }

  document.addEventListener("keydown", handleKeyDown);
  document.addEventListener("visibilitychange", handleVisibilityChange);
  window.addEventListener("blur", handleWindowBlur);
}

// --------------------------------------------------------------------------
// 10. INITIALIZATION & PUBLIC NAMESPACE
// --------------------------------------------------------------------------
function init() {
  cacheDom();
  initSnowflakes();
  bindEvents();
  updateHud();
  render();
  showScreen("home-screen");
}

// Expose stable contract handle for inspection and Karthik's integration tests
window.NOEL_ENGINE = {
  startGame,
  pauseGame,
  resumeGame,
  restartGame,
  moveLeft,
  moveRight,
  endGame,
  showScreen,
};

document.addEventListener("DOMContentLoaded", init);
