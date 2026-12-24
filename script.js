(() => {
  "use strict";

  /* ==========================================================================
     NOËL — Christmas Rush | Phase A02: Player Movement & Controls
     Author: Arnav Patel (Lead Gameplay Engineer)
     Scope:  A01 foundation (IIFE encapsulation, HOME/PLAYING/PAUSED/GAME_OVER
             lifecycle, logical (lane, z) projection, bounded fixed-step RAF,
             DOM validation, bubbling document noel:gameover) + A02 movement
             and deduplicated controls (smooth lane interpolation, sleigh tilt,
             keyboard repeat & input-focus guards, deduplicated directional
             buttons, canvas swipe tracking, and blur-safe pause).
     Excluded (by A02 rules):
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
    LANE_SWITCH_SECONDS: 0.11, // Smooth visual slide duration
    TILT_MAX_RADIANS: 0.18, // Subtle lean during lane switch
    SWIPE_THRESHOLD_PX: 28, // Minimum horizontal drag for swipe
    MAX_LIVES: 3,
    SCORE_DIGITS: 6,
    HIGH_SCORE_KEY: "noel-high-scores-v1",
    PERSONAL_BEST_KEY: "noel-personal-best-v1",
    LEADERBOARD_LIMIT: 10,
    GHOST_KEY: "noel-ghost-best-v1",
    GHOST_SAMPLE_SECONDS: 0.1,
    SOUND_KEY: "noel-sound-enabled-v1",

    // Bounded snow particles for minimal stage backdrop
    SNOW_COUNT: 36,
    ENTITY_SPAWN_SECONDS: 1.05,
    ENTITY_SPEED: 0.34,
    TIME_ATTACK_SECONDS: 60,
    PLAYER_HIT_Z: 0.88,
    ENTITY_HIT_WINDOW: 0.075,
    DISTANCE_SCORE_PER_SECOND: 12,
    CANDY_SCORE: 100,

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
    "player-name",
    "save-score-button",
    "save-score-status",
    "leaderboard-list",
    "leaderboard-empty",
    "challenge-code", "apply-challenge-button", "challenge-status",
    "create-challenge-button", "challenge-share-code", "postcard-button",
    "social-share-status", "challenge-result", "postcard-preview", "sound-toggle",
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

    // Active entity collections (obstacles/collectibles/particles empty until A03–A04)
    entities: {
      obstacles: [],
      collectibles: [],
      particles: [],
      snowflakes: [],
      powerups: [],
    },

    // Timing & single-loop guard
    timing: {
      rafId: null,
      lastTimestamp: 0,
      accumulator: 0,
      elapsedSeconds: 0,
      stepCount: 0,
      spawnTimer: 0.55,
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

    // Run metadata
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
      mode: "solo_rush",
      scoreSaved: false,
      powerups: { shield: 0, magnet: 0, boost: 0 },
      ghostSamples: [],
      ghostSampleTimer: 0,
      challengeTarget: 0,
    },
    social: {
      challengeTarget: 0,
      challengeMode: "solo_rush",
      bestGhost: null,
    },
  };

  // Cached DOM references & Canvas 2D context (private to this module)
  const dom = Object.create(null);
  let ctx = null;
  let audioContext = null;
  let soundEnabled = true;

  function initializeSoundPreference() {
    try {
      const saved = window.localStorage.getItem(CONFIG.SOUND_KEY);
      soundEnabled = saved !== "false";
    } catch (error) { soundEnabled = true; }
    updateSoundButton();
  }

  function updateSoundButton() {
    const button = dom["sound-toggle"];
    if (!button) return;
    button.textContent = soundEnabled ? "♫ SOUND ON" : "♫ SOUND OFF";
    button.setAttribute("aria-pressed", soundEnabled ? "true" : "false");
  }

  function ensureAudioContext() {
    if (!soundEnabled) return null;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;
    try {
      if (!audioContext) audioContext = new AudioContextClass();
      if (audioContext.state === "suspended") audioContext.resume().catch(() => {});
      return audioContext;
    } catch (error) { return null; }
  }

  function playSound(effect) {
    if (!soundEnabled) return;
    const audio = ensureAudioContext();
    if (!audio) return;
    const notes = {
      start: [523.25, 659.25],
      collect: [880, 1174.66],
      powerup: [659.25, 880, 1046.5],
      hit: [220, 164.81],
      block: [392, 523.25],
      gameover: [392, 329.63, 261.63],
    }[effect];
    if (!notes) return;
    const now = audio.currentTime;
    notes.forEach((frequency, index) => {
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      const start = now + index * 0.075;
      oscillator.type = "square";
      oscillator.frequency.setValueAtTime(frequency, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.045, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.12);
      oscillator.connect(gain);
      gain.connect(audio.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.13);
    });
  }

  function toggleSound() {
    soundEnabled = !soundEnabled;
    try { window.localStorage.setItem(CONFIG.SOUND_KEY, soundEnabled ? "true" : "false"); } catch (error) { /* Preference remains available for this page session. */ }
    updateSoundButton();
    if (soundEnabled) playSound("collect");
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

  function readStoredScores() {
    try {
      const parsed = JSON.parse(window.localStorage.getItem(CONFIG.HIGH_SCORE_KEY) || "[]");
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((entry) =>
        entry &&
        typeof entry.name === "string" &&
        Number.isFinite(Number(entry.score)) &&
        Number(entry.score) >= 0 &&
        (entry.mode === "solo_rush" || entry.mode === "time_attack")
      ).map((entry) => ({
        name: entry.name.slice(0, 12),
        score: Math.floor(Number(entry.score)),
        mode: entry.mode,
        date: typeof entry.date === "string" ? entry.date : "",
      })).sort((a, b) => b.score - a.score).slice(0, CONFIG.LEADERBOARD_LIMIT);
    } catch (error) {
      return [];
    }
  }

  function readPersonalBest() {
    try {
      const value = Number(window.localStorage.getItem(CONFIG.PERSONAL_BEST_KEY) || 0);
      return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
    } catch (error) {
      return 0;
    }
  }

  function persistPersonalBest() {
    try {
      const storedBest = readPersonalBest();
      const nextBest = Math.max(storedBest, Math.floor(state.run.score));
      window.localStorage.setItem(CONFIG.PERSONAL_BEST_KEY, String(nextBest));
      state.run.bestScore = nextBest;
      return true;
    } catch (error) {
      return false;
    }
  }

  function renderLeaderboard() {
    const list = dom["leaderboard-list"];
    const empty = dom["leaderboard-empty"];
    if (!list) return;
    const scores = readStoredScores();
    list.textContent = "";
    if (empty) empty.hidden = scores.length > 0;

    scores.forEach((entry, index) => {
      const item = document.createElement("li");
      const rank = document.createElement("span");
      const player = document.createElement("span");
      const mode = document.createElement("small");
      const score = document.createElement("strong");
      rank.textContent = String(index + 1).padStart(2, "0");
      player.textContent = entry.name;
      mode.textContent = entry.mode === "time_attack" ? "TIME ATTACK" : "SOLO RUSH";
      score.textContent = formatScore(entry.score);
      item.append(rank, player, mode, score);
      list.appendChild(item);
    });
  }

  function saveCurrentScore() {
    if (state.run.scoreSaved || state.status !== GAME_STATES.GAME_OVER) return;
    const nameInput = dom["player-name"];
    const rawName = nameInput ? nameInput.value : "";
    const name = String(rawName || "").trim().replace(/[^a-z0-9 _-]/gi, "").slice(0, 12) || "PLAYER 1";
    const scores = readStoredScores();
    scores.push({
      name,
      score: Math.floor(state.run.score),
      mode: state.run.mode,
      date: new Date().toISOString(),
    });
    scores.sort((a, b) => b.score - a.score);
    const topScores = scores.slice(0, CONFIG.LEADERBOARD_LIMIT);

    try {
      window.localStorage.setItem(CONFIG.HIGH_SCORE_KEY, JSON.stringify(topScores));
      state.run.scoreSaved = true;
      if (nameInput) nameInput.value = name;
      if (dom["save-score-button"]) dom["save-score-button"].disabled = true;
      if (dom["save-score-status"]) {
        dom["save-score-status"].textContent = topScores.some((entry) =>
          entry.name === name && entry.score === Math.floor(state.run.score) && entry.mode === state.run.mode
        ) ? "SCORE SAVED TO THE HALL OF FAME!" : "SCORE SAVED — KEEP CHASING THE TOP 10!";
      }
      renderLeaderboard();
    } catch (error) {
      if (dom["save-score-status"]) {
        dom["save-score-status"].textContent = "SAVING IS UNAVAILABLE IN THIS BROWSER.";
      }
    }
  }

  function readBestGhost() {
    try {
      const saved = JSON.parse(window.localStorage.getItem(CONFIG.GHOST_KEY) || "null");
      if (!saved || !Array.isArray(saved.samples) || !Number.isFinite(Number(saved.score))) return null;
      return { score: Math.max(0, Math.floor(Number(saved.score))), mode: saved.mode === "time_attack" ? "time_attack" : "solo_rush", samples: saved.samples.slice(0, 1800).map((lane) => Math.max(0, Math.min(2, Math.floor(Number(lane) || 0)))) };
    } catch (error) { return null; }
  }

  function saveBestGhost() {
    if (!state.run.ghostSamples.length) return;
    const current = readBestGhost();
    if (current && current.score >= Math.floor(state.run.score)) return;
    try {
      const ghost = { score: Math.floor(state.run.score), mode: state.run.mode, samples: state.run.ghostSamples.slice(0, 1800) };
      window.localStorage.setItem(CONFIG.GHOST_KEY, JSON.stringify(ghost));
      state.social.bestGhost = ghost;
    } catch (error) { /* Ghost replay is an optional local enhancement. */ }
  }

  function recordGhostSample(stepDt) {
    state.run.ghostSampleTimer += stepDt;
    if (state.run.ghostSampleTimer >= CONFIG.GHOST_SAMPLE_SECONDS) {
      state.run.ghostSampleTimer %= CONFIG.GHOST_SAMPLE_SECONDS;
      if (state.run.ghostSamples.length < 1800) state.run.ghostSamples.push(state.player.laneIndex);
    }
  }

  function challengeChecksum(mode, score) {
    return ((Math.floor(score) + (mode === "time_attack" ? 19 : 7)) % 1296).toString(36).toUpperCase().padStart(2, "0");
  }

  function makeChallengeCode(score, mode) {
    const safeScore = Math.max(0, Math.floor(Number(score) || 0));
    const modeCode = mode === "time_attack" ? "T" : "S";
    return "NOEL-" + modeCode + "-" + safeScore.toString(36).toUpperCase() + "-" + challengeChecksum(mode, safeScore);
  }

  function parseChallengeCode(raw) {
    const code = String(raw || "").trim().toUpperCase();
    const match = /^NOEL-([ST])-([0-9A-Z]{1,8})-([0-9A-Z]{2})$/.exec(code);
    if (!match) return null;
    const score = parseInt(match[2], 36);
    const mode = match[1] === "T" ? "time_attack" : "solo_rush";
    if (!Number.isSafeInteger(score) || score < 1 || challengeChecksum(mode, score) !== match[3]) return null;
    return { score, mode };
  }

  async function copySocialText(value, statusElement) {
    if (!statusElement) return;
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.writeText !== "function") throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(value);
      statusElement.textContent = "COPIED — READY TO SHARE!";
    } catch (error) {
      statusElement.textContent = "CLIPBOARD UNAVAILABLE. SELECT AND COPY THE TEXT ABOVE.";
    }
  }

  function applyChallenge() {
    const parsed = parseChallengeCode(dom["challenge-code"] ? dom["challenge-code"].value : "");
    if (!parsed) {
      if (dom["challenge-status"]) dom["challenge-status"].textContent = "THAT CODE IS INVALID. CHECK IT AND TRY AGAIN.";
      state.social.challengeTarget = 0;
      return;
    }
    state.social.challengeTarget = parsed.score;
    state.social.challengeMode = parsed.mode;
    const modeInput = document.querySelector('input[name="game-mode"][value="' + parsed.mode + '"]');
    if (modeInput) modeInput.checked = true;
    if (dom["challenge-status"]) dom["challenge-status"].textContent = "CHALLENGE LOADED — BEAT " + formatScore(parsed.score) + " IN " + (parsed.mode === "time_attack" ? "TIME ATTACK" : "SOLO RUSH") + ".";
  }

  function createChallenge() {
    const code = makeChallengeCode(state.run.score, state.run.mode);
    if (dom["challenge-share-code"]) dom["challenge-share-code"].textContent = code;
    copySocialText(code, dom["social-share-status"]);
  }

  function copyScorePostcard() {
    const name = dom["player-name"] ? String(dom["player-name"].value || "PLAYER 1").trim().slice(0, 12) : "PLAYER 1";
    const mode = state.run.mode === "time_attack" ? "TIME ATTACK" : "SOLO RUSH";
    const postcard = "✦ NOËL — CHRISTMAS RUSH ✦\n" + name.toUpperCase() + " scored " + formatScore(state.run.score) + " in " + mode + ".\nCan you beat my run? " + makeChallengeCode(state.run.score, state.run.mode) + "\n#NoelChristmasRush #TeamSynarchy";
    if (dom["postcard-preview"]) dom["postcard-preview"].textContent = postcard;
    copySocialText(postcard, dom["social-share-status"]);
  }

  function generateRunId() {
    state.run.counter += 1;
    return "run-" + Date.now() + "-" + state.run.counter;
  }

  function getSelectedGameMode() {
    const selected = document.querySelector('input[name="game-mode"]:checked');
    return selected && selected.value === "time_attack" ? "time_attack" : "solo_rush";
  }

  function updateHud() {
    if (dom["score-value"]) dom["score-value"].textContent = formatScore(state.run.score);
    if (dom["best-score-value"]) dom["best-score-value"].textContent = formatScore(state.run.bestScore);
    if (dom["combo-value"]) dom["combo-value"].textContent = "×" + state.run.combo;
    if (dom["lives-value"]) dom["lives-value"].textContent = formatLives(state.run.lives);
    const timeValue = state.run.mode === "time_attack"
      ? Math.max(0, Math.ceil(CONFIG.TIME_ATTACK_SECONDS - state.timing.elapsedSeconds))
      : Math.floor(state.timing.elapsedSeconds);
    if (dom["time-value"]) dom["time-value"].textContent = String(timeValue).padStart(2, "0");
    if (dom["mode-label"]) {
      const baseLabel = state.run.mode === "time_attack" ? "TIME ATTACK · 60 SECONDS" : "SOLO RUSH · ENDLESS";
      dom["mode-label"].textContent = baseLabel + (state.run.challengeTarget > 0 ? " · TARGET " + formatScore(state.run.challengeTarget) : "");
    }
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

  // --------------------------------------------------------------------------
  // 6A. THREE ROTATING CHRISTMAS WORLDS (Canvas-only pixel scenery)
  // --------------------------------------------------------------------------
  const WORLD_SCENES = Object.freeze([
    { name: "SILENT VILLAGE", skyTop: "#081B25", skyBottom: "#143B3C", ridge: "#173B38", snow: "#DCE8DC", accent: "#F5E8B9" },
    { name: "MIDNIGHT SKY", skyTop: "#080F2B", skyBottom: "#263B68", ridge: "#18264B", snow: "#D7E4F2", accent: "#E9D9A6" },
    { name: "AURORA PEAKS", skyTop: "#071C2A", skyBottom: "#174C50", ridge: "#1C4849", snow: "#E2ECE8", accent: "#A8E6CF" },
  ]);

  function currentWorldIndex() {
    return Math.min(2, Math.floor(state.timing.elapsedSeconds / 15));
  }

  function drawPixelPine(x, y, scale, shade) {
    const unit = scale;
    ctx.fillStyle = "#49372D";
    ctx.fillRect(x - 3 * unit, y - 2 * unit, 6 * unit, 18 * unit);
    ctx.fillStyle = shade;
    ctx.fillRect(x - 13 * unit, y - 12 * unit, 26 * unit, 7 * unit);
    ctx.fillRect(x - 10 * unit, y - 20 * unit, 20 * unit, 7 * unit);
    ctx.fillRect(x - 6 * unit, y - 27 * unit, 12 * unit, 7 * unit);
    ctx.fillStyle = "#F5EDD9";
    ctx.fillRect(x - 10 * unit, y - 12 * unit, 20 * unit, 2 * unit);
    ctx.fillRect(x - 7 * unit, y - 20 * unit, 14 * unit, 2 * unit);
  }

  function drawWorldBackdrop(W, horizonY, world) {
    const scene = WORLD_SCENES[world];
    const sky = ctx.createLinearGradient(0, 0, 0, horizonY);
    sky.addColorStop(0, scene.skyTop);
    sky.addColorStop(1, scene.skyBottom);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, horizonY);

    // Pixel stars and the world moon.
    for (let i = 0; i < 22; i += 1) {
      const x = (i * 137 + 31) % W;
      const y = 22 + ((i * 53) % Math.max(1, horizonY - 70));
      ctx.fillStyle = i % 4 === 0 ? scene.accent : "#F5EDD9";
      ctx.fillRect(x, y, i % 5 === 0 ? 4 : 2, i % 5 === 0 ? 4 : 2);
    }
    ctx.fillStyle = scene.accent;
    ctx.fillRect(W - 154, 48, 56, 56);
    ctx.fillRect(W - 162, 56, 72, 40);
    ctx.fillRect(W - 146, 40, 40, 72);

    // Layered distant ridges.
    ctx.fillStyle = scene.ridge;
    ctx.beginPath();
    ctx.moveTo(0, horizonY);
    ctx.lineTo(105, horizonY - 76);
    ctx.lineTo(205, horizonY - 28);
    ctx.lineTo(345, horizonY - 118);
    ctx.lineTo(465, horizonY - 40);
    ctx.lineTo(610, horizonY - 105);
    ctx.lineTo(735, horizonY - 35);
    ctx.lineTo(W, horizonY - 72);
    ctx.lineTo(W, horizonY);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = scene.snow;
    ctx.globalAlpha = 0.28;
    ctx.beginPath();
    ctx.moveTo(0, horizonY);
    ctx.lineTo(155, horizonY - 40);
    ctx.lineTo(290, horizonY - 8);
    ctx.lineTo(430, horizonY - 65);
    ctx.lineTo(570, horizonY - 12);
    ctx.lineTo(700, horizonY - 48);
    ctx.lineTo(W, horizonY - 16);
    ctx.lineTo(W, horizonY);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;

    if (world === 0) {
      // Warm windows and snow-capped cottages at the edge of the village.
      for (const x of [54, 116, 665, 728]) {
        const y = horizonY - 17 - (x % 3) * 3;
        ctx.fillStyle = "#713D35";
        ctx.fillRect(x, y - 28, 42, 28);
        ctx.fillStyle = "#4B302B";
        ctx.fillRect(x - 5, y - 34, 52, 8);
        ctx.fillStyle = "#F5EDD9";
        ctx.fillRect(x - 5, y - 36, 52, 3);
        ctx.fillStyle = "#F6D78C";
        ctx.fillRect(x + 8, y - 18, 7, 8);
        ctx.fillRect(x + 27, y - 18, 7, 8);
      }
      drawPixelPine(28, horizonY + 2, 2, "#174B3A");
      drawPixelPine(770, horizonY + 4, 2, "#174B3A");
    } else if (world === 1) {
      // Floating cloud bands and a denser starfield over the midnight route.
      ctx.fillStyle = "#9CB5D8";
      ctx.globalAlpha = 0.35;
      for (const x of [90, 330, 590]) {
        ctx.fillRect(x, 150 + (x % 3) * 9, 74, 5);
        ctx.fillRect(x + 13, 143 + (x % 3) * 9, 48, 5);
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#D7E4F2";
      ctx.fillRect(40, horizonY - 10, 80, 3);
      ctx.fillRect(680, horizonY - 18, 90, 3);
    } else {
      // Aurora ribbons and sharper alpine silhouettes.
      ctx.save();
      const auroraDrift = Math.sin(state.timing.elapsedSeconds * 0.45) * 18;
      ctx.globalAlpha = 0.58;
      ctx.strokeStyle = "#75D7B4";
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.moveTo(30, 132 + auroraDrift * 0.25);
      ctx.bezierCurveTo(180, 25 + auroraDrift, 285, 190 - auroraDrift, 430, 92 + auroraDrift * 0.4);
      ctx.bezierCurveTo(560, 20 - auroraDrift * 0.5, 650, 110 + auroraDrift, 780, 48);
      ctx.stroke();
      ctx.strokeStyle = "#8AB8E8";
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(0, 174 - auroraDrift * 0.2);
      ctx.bezierCurveTo(190, 90 - auroraDrift, 300, 205 + auroraDrift, 490, 132);
      ctx.bezierCurveTo(620, 78 + auroraDrift * 0.4, 700, 160 - auroraDrift, 800, 112);
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = "#F5EDD9";
      ctx.beginPath();
      ctx.moveTo(295, horizonY - 43);
      ctx.lineTo(345, horizonY - 118);
      ctx.lineTo(395, horizonY - 43);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(565, horizonY - 28);
      ctx.lineTo(610, horizonY - 105);
      ctx.lineTo(655, horizonY - 28);
      ctx.closePath();
      ctx.fill();
    }
  }

  function render() {
    if (!ctx) return;

    const W = CONFIG.CANVAS_WIDTH;
    const H = CONFIG.CANVAS_HEIGHT;
    const horizonY = CONFIG.HORIZON_Y;
    const { COLORS } = CONFIG;

    // Rotate through three distinct worlds during a run.
    const worldIndex = currentWorldIndex();
    const world = WORLD_SCENES[worldIndex];
    const heading = document.querySelector(".game-heading h2");
    if (heading && heading.textContent !== world.name) heading.textContent = world.name;
    drawWorldBackdrop(W, horizonY, worldIndex);

    // Snow ground
    ctx.fillStyle = world.snow;
    ctx.fillRect(0, horizonY, W, H - horizonY);

    // Three-lane track from logical projection
    const topLeftX = W / 2 - CONFIG.TRACK_TOP_HALF_W;
    const topRightX = W / 2 + CONFIG.TRACK_TOP_HALF_W;
    const botLeftX = W / 2 - CONFIG.TRACK_BOTTOM_HALF_W;
    const botRightX = W / 2 + CONFIG.TRACK_BOTTOM_HALF_W;

    ctx.fillStyle = worldIndex === 1 ? "#E7EEF8" : "#EDF3EC";
    ctx.beginPath();
    ctx.moveTo(topLeftX, horizonY);
    ctx.lineTo(topRightX, horizonY);
    ctx.lineTo(botRightX, H);
    ctx.lineTo(botLeftX, H);
    ctx.closePath();
    ctx.fill();

    // Golden track rails
    ctx.strokeStyle = worldIndex === 2 ? "#A8E6CF" : COLORS.trackEdge;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(topLeftX, horizonY);
    ctx.lineTo(botLeftX, H);
    ctx.moveTo(topRightX, horizonY);
    ctx.lineTo(botRightX, H);
    ctx.stroke();

    // Lane dividers
    ctx.strokeStyle = worldIndex === 1 ? "#A9BBD6" : COLORS.laneDash;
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

    // Obstacles and peppermint collectibles are drawn in perspective order.
    const drawEntity = (entity, type) => {
      const pos = project(entity.lane, entity.z);
      const size = Math.max(9, Math.round(34 * pos.scale));
      const x = Math.round(pos.x);
      const y = Math.round(pos.y);
      if (type === "obstacle") {
        if (entity.variant === "snowbank") {
          // A broad icy drift has a different silhouette from the pine hazard.
          ctx.fillStyle = "#A9C7D0";
          ctx.fillRect(x - size * 0.48, y - size * 0.30, size * 0.96, size * 0.34);
          ctx.fillRect(x - size * 0.34, y - size * 0.48, size * 0.68, size * 0.20);
          ctx.fillStyle = "#F5EDD9";
          ctx.fillRect(x - size * 0.36, y - size * 0.48, size * 0.72, size * 0.07);
        } else {
          // Pixel pine-tree obstacle.
          ctx.fillStyle = "#5A3928";
          ctx.fillRect(x - Math.max(2, size * 0.09), y - size * 0.08, Math.max(4, size * 0.18), size * 0.58);
          ctx.fillStyle = "#174B3A";
          ctx.fillRect(x - size * 0.42, y - size * 0.62, size * 0.84, size * 0.28);
          ctx.fillRect(x - size * 0.32, y - size * 0.86, size * 0.64, size * 0.28);
          ctx.fillStyle = COLORS.gold;
          ctx.fillRect(x - 3, y - size * 0.88, 6, 6);
        }
      } else {
        // Peppermint candy token
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(x - size * 0.34, y - size * 0.34, size * 0.68, size * 0.68);
        ctx.fillStyle = COLORS.cranberry;
        ctx.fillRect(x - size * 0.25, y - size * 0.25, size * 0.18, size * 0.18);
        ctx.fillRect(x + size * 0.08, y + size * 0.08, size * 0.18, size * 0.18);
        ctx.fillRect(x + size * 0.08, y - size * 0.25, size * 0.18, size * 0.18);
        ctx.fillRect(x - size * 0.25, y + size * 0.08, size * 0.18, size * 0.18);
      }
    };

    state.entities.obstacles.forEach((entity) => drawEntity(entity, "obstacle"));
    state.entities.collectibles.forEach((entity) => drawEntity(entity, "candy"));
    state.entities.powerups.forEach((item) => {
      const pos = project(item.lane, item.z);
      const size = Math.max(12, Math.round(30 * pos.scale));
      const x = Math.round(pos.x);
      const y = Math.round(pos.y);
      ctx.fillStyle = item.kind === "shield" ? "#78C7E8" : item.kind === "magnet" ? "#E68AA2" : "#F0C96A";
      ctx.fillRect(x - size * 0.42, y - size * 0.42, size * 0.84, size * 0.84);
      ctx.fillStyle = "#102B25";
      ctx.font = "bold " + Math.max(8, Math.round(size * 0.42)) + "px monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(item.kind === "shield" ? "S" : item.kind === "magnet" ? "M" : "2X", x, y);
    });

    // Active power-up status strip.
    const activeEffects = Object.keys(state.run.powerups).filter((key) => state.run.powerups[key] > 0);
    if (activeEffects.length) {
      ctx.fillStyle = "rgba(7, 22, 16, 0.82)";
      ctx.fillRect(14, 14, 230, 28);
      ctx.font = "bold 13px monospace";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#F5EDD9";
      ctx.fillText(activeEffects.map((key) => key.toUpperCase() + " " + Math.ceil(state.run.powerups[key]) + "s").join("  "), 22, 28);
    }

    // Player marker at projected logical position with tilt
    const ghost = state.social.bestGhost;
    if (ghost && ghost.mode === state.run.mode && ghost.samples.length) {
      const ghostIndex = Math.floor(state.timing.elapsedSeconds / CONFIG.GHOST_SAMPLE_SECONDS);
      if (ghostIndex < ghost.samples.length) {
        const ghostPos = project(ghost.samples[ghostIndex], CONFIG.PLAYER_Z);
        ctx.save();
        ctx.globalAlpha = 0.34;
        ctx.fillStyle = "#5EC9D4";
        ctx.fillRect(Math.round(ghostPos.x) - 29, Math.round(ghostPos.y) - 12, 58, 25);
        ctx.fillStyle = "#F5EDD9";
        ctx.fillRect(Math.round(ghostPos.x) - 12, Math.round(ghostPos.y) - 25, 24, 13);
        ctx.restore();
      }
    }

    const playerPos = project(state.player.visualLane, CONFIG.PLAYER_Z);
    const sleighX = Math.round(playerPos.x);
    const sleighY = Math.round(playerPos.y);

    // Flat shadow on snow
    ctx.fillStyle = "rgba(13, 28, 43, 0.28)";
    ctx.fillRect(sleighX - 42, sleighY + 26, 84, 12);

    // Sleigh body with subtle roll tilt during lane transitions
    ctx.save();
    ctx.translate(sleighX, sleighY + 4);
    ctx.rotate(state.player.tilt);
    ctx.fillStyle = COLORS.gold;
    ctx.fillRect(-40, 14, 80, 8);
    ctx.fillStyle = COLORS.cranberry;
    ctx.fillRect(-36, -16, 72, 30);
    ctx.fillStyle = COLORS.gold;
    ctx.fillRect(-36, -16, 72, 5);
    ctx.fillStyle = COLORS.ivory;
    ctx.fillRect(-18, -30, 36, 14);
    ctx.restore();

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

  function spawnEntity() {
    // One entity per wave keeps every wave readable and leaves a route through.
    const lane = Math.floor(Math.random() * CONFIG.LANE_COUNT);
    const roll = Math.random();
    const modeSpeed = state.run.mode === "time_attack" ? 1.15 : 1;
    const speed = CONFIG.ENTITY_SPEED * modeSpeed + Math.min(state.timing.elapsedSeconds * 0.003, 0.12);
    if (roll < 0.10) {
      const kinds = ["shield", "magnet", "boost"];
      state.entities.powerups.push({ lane, z: 0.02, speed, hit: false, kind: kinds[Math.floor(Math.random() * kinds.length)] });
      return;
    }
    const type = roll < 0.70 ? "obstacle" : "candy";
    state.entities[type === "obstacle" ? "obstacles" : "collectibles"].push({
      lane,
      z: 0.02,
      speed,
      hit: false,
      variant: type === "obstacle" ? (Math.random() < 0.5 ? "pine" : "snowbank") : "peppermint",
    });
  }

  function updateEntityCollection(collection, stepDt, type) {
    for (let i = collection.length - 1; i >= 0; i -= 1) {
      const entity = collection[i];
      entity.z += entity.speed * stepDt;

      const inPlayerZone =
        entity.z >= CONFIG.PLAYER_HIT_Z &&
        entity.z <= CONFIG.PLAYER_HIT_Z + CONFIG.ENTITY_HIT_WINDOW;

      const magnetCollect = type === "candy" && state.run.powerups.magnet > 0;
      if (inPlayerZone && (entity.lane === state.player.laneIndex || magnetCollect) && !entity.hit) {
        entity.hit = true;

        if (type === "obstacle") {
          if (state.run.powerups.shield > 0) {
            state.run.powerups.shield = 0;
            playSound("block");
          } else {
            state.run.lives = Math.max(0, state.run.lives - 1);
            playSound("hit");
            state.run.combo = 1;
            if (state.run.lives === 0) {
              collection.splice(i, 1);
              endGame();
              return;
            }
          }
        } else {
          state.run.candies += 1;
          playSound("collect");
          const multiplier = state.run.powerups.boost > 0 ? 2 : 1;
          state.run.score += CONFIG.CANDY_SCORE * state.run.combo * multiplier;
          state.run.combo = Math.min(state.run.combo + 1, 9);
          state.run.bestCombo = Math.max(state.run.bestCombo, state.run.combo);
        }

        collection.splice(i, 1);
        continue;
      }

      if (entity.z > 1.12) {
        collection.splice(i, 1);
      }
    }
  }

  function updatePowerups(stepDt) {
    const effects = state.run.powerups;
    effects.shield = Math.max(0, effects.shield - stepDt);
    effects.magnet = Math.max(0, effects.magnet - stepDt);
    effects.boost = Math.max(0, effects.boost - stepDt);

    const collection = state.entities.powerups;
    for (let i = collection.length - 1; i >= 0; i -= 1) {
      const item = collection[i];
      item.z += item.speed * stepDt;
      const inPlayerZone = item.z >= CONFIG.PLAYER_HIT_Z && item.z <= CONFIG.PLAYER_HIT_Z + CONFIG.ENTITY_HIT_WINDOW;
      if (inPlayerZone && item.lane === state.player.laneIndex && !item.hit) {
        item.hit = true;
        effects[item.kind] = 7;
        playSound("powerup");
        collection.splice(i, 1);
      } else if (item.z > 1.12) {
        collection.splice(i, 1);
      }
    }
  }

  function updateGameplayEntities(stepDt) {
    if (state.run.mode === "time_attack" && state.timing.elapsedSeconds >= CONFIG.TIME_ATTACK_SECONDS) {
      endGame();
      return;
    }

    state.timing.spawnTimer -= stepDt;
    if (state.timing.spawnTimer <= 0) {
      spawnEntity();
      const baseSpawnSeconds = state.run.mode === "time_attack" ? 0.82 : CONFIG.ENTITY_SPAWN_SECONDS;
      state.timing.spawnTimer = Math.max(
        0.52,
        baseSpawnSeconds - Math.min(state.timing.elapsedSeconds * 0.008, 0.22)
      );
    }

    state.run.distance += CONFIG.ENTITY_SPEED * stepDt * 100;
    const scorePace = state.run.mode === "time_attack" ? 1.5 : 1;
    state.run.score += CONFIG.DISTANCE_SCORE_PER_SECOND * scorePace * stepDt;

    updateEntityCollection(state.entities.obstacles, stepDt, "obstacle");
    if (state.status !== GAME_STATES.PLAYING) return;
    updateEntityCollection(state.entities.collectibles, stepDt, "candy");
    updatePowerups(stepDt);
  }

  function updateFixed(stepDt) {
    state.timing.elapsedSeconds += stepDt;
    state.timing.stepCount += 1;
    recordGhostSample(stepDt);
    updatePlayerMotion(stepDt);
    updateSnow(stepDt);
    updateGameplayEntities(stepDt);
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

    // A collision can end the run during a fixed update; do not queue another frame.
    if (state.status === GAME_STATES.PLAYING) {
      state.timing.rafId = window.requestAnimationFrame(tick);
    } else {
      state.timing.rafId = null;
    }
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
    state.run.scoreSaved = false;
    state.run.ghostSamples = [];
    state.run.ghostSampleTimer = 0;
    state.run.challengeTarget = state.social.challengeTarget;
    if (dom["challenge-share-code"]) dom["challenge-share-code"].textContent = "";
    if (dom["social-share-status"]) dom["social-share-status"].textContent = "";
    if (dom["challenge-result"]) dom["challenge-result"].textContent = "";
    if (dom["save-score-button"]) dom["save-score-button"].disabled = false;
    if (dom["save-score-status"]) dom["save-score-status"].textContent = "";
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
    state.entities.powerups = [];
    state.run.powerups = { shield: 0, magnet: 0, boost: 0 };

    state.timing.elapsedSeconds = 0;
    state.timing.stepCount = 0;
    state.timing.accumulator = 0;
    state.timing.spawnTimer = 0.55;

    state.input.leftHeld = false;
    state.input.rightHeld = false;
    clearActiveSwipe();
  }

  function startGame() {
    ensureAudioContext();
    playSound("start");
    stopLoop();
    state.run.mode = getSelectedGameMode();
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

    persistPersonalBest();
    saveBestGhost();
    playSound("gameover");
    if (dom["challenge-result"]) {
      if (state.run.challengeTarget > 0) {
        dom["challenge-result"].textContent = state.run.score > state.run.challengeTarget ? "CHALLENGE WON! YOU BEAT THE TARGET." : "CHALLENGE COMPLETE — TARGET WAS " + formatScore(state.run.challengeTarget) + ".";
      } else {
        dom["challenge-result"].textContent = "LOAD A FRIEND'S CODE TO START A SCORE CHALLENGE.";
      }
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
    if (dom["sound-toggle"]) dom["sound-toggle"].addEventListener("click", toggleSound);
    if (dom["play-button"]) dom["play-button"].addEventListener("click", startGame);
    document.querySelectorAll('input[name="game-mode"]').forEach((input) => {
      input.addEventListener("change", () => {
        if (state.screen === "home-screen") updateHud();
      });
    });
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
        renderLeaderboard();
        showScreen("leaderboard-screen");
      });
    }
    if (dom["save-score-button"]) {
      dom["save-score-button"].addEventListener("click", saveCurrentScore);
    }
    if (dom["apply-challenge-button"]) dom["apply-challenge-button"].addEventListener("click", applyChallenge);
    if (dom["create-challenge-button"]) dom["create-challenge-button"].addEventListener("click", createChallenge);
    if (dom["postcard-button"]) dom["postcard-button"].addEventListener("click", copyScorePostcard);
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
    state.run.bestScore = readPersonalBest();
    state.social.bestGhost = readBestGhost();
    initializeSoundPreference();
    bindEvents();
    renderLeaderboard();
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
