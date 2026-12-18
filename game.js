"use strict";

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const WIDTH = canvas.width;
const HEIGHT = canvas.height;
const RADIUS = 23;
// Sample narrow passages finely enough to find tank-sized routes through 80px gaps.
const NAV_CELL = 20;
const DAMAGE = 15;
const STARTING_AMMO = 10;
const AMMO_REGEN_INTERVAL = 1;
// One drop every 18 seconds, even across wave changes, keeps supplies scarce.
const PICKUP_INTERVAL = 18;
const MAX_PICKUPS = 3;
const keys = new Set();
const mouse = { x: 1000, y: 400, down: false };
const DEFAULT_WALLS = [
  { x: 265, y: 140, w: 70, h: 220 },
  { x: 265, y: 490, w: 190, h: 55 },
  { x: 540, y: 280, w: 120, h: 70 },
  { x: 540, y: 480, w: 120, h: 70 },
  { x: 865, y: 440, w: 70, h: 220 },
  { x: 745, y: 255, w: 190, h: 55 }
];
let walls = DEFAULT_WALLS.map(wall => ({ ...wall }));
const MAP_STORAGE_KEY = "tank-battle-arena-map-v1";
const EDITOR_CELL = 80;
const SPAWN_AREA = { x: 80, y: 320, w: 160, h: 160 };
let editing = false, editorTool = "place", mapBeforeEdit = [], lastPaintedCell = "";
let player, enemies, bullets, particles, pickups, score, ended, lastTime;
let wave, waveTimer, pickupTimer;
let mode = "battle";
let onHomeScreen = true;
let playerType = "standard";
let targets = [], practiceTime = 60, shotsFired = 0, hits = 0;
let audioContext, masterGain, muted = false, activeSounds = 0;
// Enemy stats live in one table so balancing does not change the AI code.
const ENEMY_TYPES = {
  standard: { name: "Standard", color: "#f26966", maxHp: 100, speedScale: 1, fireScale: 1 },
  scout: { name: "Scout", color: "#ffab83", maxHp: 60, speedScale: 1.4, fireScale: 1.15 },
  heavy: { name: "Heavy", color: "#ce536c", maxHp: 180, speedScale: 0.65, fireScale: 1.25 },
  turret: { name: "Turret", color: "#e58a83", maxHp: 120, speedScale: 0, fireScale: 0.8 }
};
const PLAYER_TYPES = {
  standard: { name: "Regular", color: "#4dafff", detail: "100 HP · Balanced speed and firing" },
  scout: { name: "Scout", color: "#9bd8ff", detail: "60 HP · 40% faster movement · 15% slower firing" },
  heavy: { name: "Heavy", color: "#507ac7", detail: "180 HP · 35% slower movement · 25% slower firing" }
};

// Mirror the enemy light/dark role palettes in blue, with player movement balance.
function makePlayer(type) {
  const stats = ENEMY_TYPES[type];
  const tank = makeTank(135, 400, PLAYER_TYPES[type].color);
  tank.type = type;
  tank.hp = tank.maxHp = stats.maxHp;
  tank.speed = 225 * stats.speedScale;
  tank.fireDelay = 0.28 * stats.fireScale;
  return tank;
}

function choosePlayerTank(type) {
  if (editing || !Object.hasOwn(PLAYER_TYPES, type)) return;
  playerType = type;
  document.getElementById("player-tank").value = type;
  document.getElementById("tank-details").textContent = PLAYER_TYPES[type].detail;
  restart();
}

const PICKUP_TYPES = {
  health: { color: "#7defa2", symbol: "+", label: "+30 health" },
  shield: { color: "#80ddff", symbol: "S", label: "45 shield points" },
  infiniteAmmo: { color: "#ffe29b", symbol: "∞", label: "Infinite ammo for 8 seconds" }
};
const ui = Object.fromEntries(["player-hp", "match-summary", "wave", "wave-status", "effects", "score", "game-over", "result", "result-detail", "announcement", "ammo", "mission", "pickup-guide"].map(id => [id, document.getElementById(id)]));

function rectanglesOverlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

// Check routes with the same fine grid and clearance used by enemy navigation.
// Reject sealed rooms and maps too cramped to safely start later enemy waves.
function validateMap(layout) {
  if (!Array.isArray(layout) || layout.length > 150 || layout.some(wall =>
    !wall || ![wall.x, wall.y, wall.w, wall.h].every(Number.isFinite) ||
    wall.w <= 0 || wall.h <= 0 || wall.x < 0 || wall.y < 0 ||
    wall.x + wall.w > WIDTH || wall.y + wall.h > HEIGHT)) return "Invalid map data.";
  if (layout.some(wall => rectanglesOverlap(wall, SPAWN_AREA))) return "Keep the blue starting area clear.";
  const open = new Map();
  for (let y = NAV_CELL / 2; y < HEIGHT; y += NAV_CELL) {
    for (let x = NAV_CELL / 2; x < WIDTH; x += NAV_CELL) {
      if (isOpen(x, y, RADIUS + 3, layout)) open.set(`${x},${y}`, { x, y });
    }
  }
  if (open.size < 120 * (40 / NAV_CELL) ** 2) return "Leave more open space for tanks and targets.";
  const startKey = `${Math.floor(135 / NAV_CELL) * NAV_CELL + NAV_CELL / 2},${Math.floor(400 / NAV_CELL) * NAV_CELL + NAV_CELL / 2}`;
  const start = open.get(startKey);
  if (!start || !isOpen(135, 400, RADIUS + 3, layout)) return "Keep the blue starting area clear.";
  const queue = [start], seen = new Set([startKey]);
  for (let i = 0; i < queue.length; i++) {
    const point = queue[i];
    for (const [dx, dy] of [[NAV_CELL, 0], [-NAV_CELL, 0], [0, NAV_CELL], [0, -NAV_CELL]]) {
      const key = `${point.x + dx},${point.y + dy}`;
      if (open.has(key) && !seen.has(key)) { seen.add(key); queue.push(open.get(key)); }
    }
  }
  if (seen.size !== open.size) return "Connect all open areas. Leave corridors at least one large grid square wide.";
  for (const point of open.values()) {
    const spawns = [];
    for (const candidate of open.values()) {
      if (Math.hypot(candidate.x - point.x, candidate.y - point.y) >= 440 &&
          spawns.every(other => Math.hypot(candidate.x - other.x, candidate.y - other.y) > 80)) spawns.push(candidate);
      if (spawns.length === 4) break;
    }
    if (spawns.length < 4) return "Spread open space across the arena so enemies can spawn away from you.";
  }
  return "";
}

function loadSavedMap() {
  try {
    const saved = localStorage.getItem(MAP_STORAGE_KEY);
    if (saved) {
      const layout = JSON.parse(saved);
      if (!validateMap(layout)) {
        walls = layout.map(wall => ({ ...wall }));
        document.getElementById("map-summary").textContent = "Using your saved map · Build map to change it.";
      }
    }
  } catch { /* Private browsing or damaged data should not prevent play. */ }
}

function openMapEditor() {
  if (editing) return;
  editing = true; clearInput();
  document.getElementById("player-tank").disabled = true;
  mapBeforeEdit = walls.map(wall => ({ ...wall }));
  ui["game-over"].hidden = true;
  document.getElementById("map-editor").hidden = false;
  document.getElementById("map-message").textContent = "Game paused. Place or erase walls, then save to start a fresh run.";
  lastPaintedCell = "";
}

function closeMapEditor(save) {
  if (!editing) return;
  if (save) {
    const error = validateMap(walls);
    if (error) { document.getElementById("map-message").textContent = error; return; }
    try {
      localStorage.setItem(MAP_STORAGE_KEY, JSON.stringify(walls));
      ui.announcement.textContent = "Map saved for next time.";
      document.getElementById("map-summary").textContent = "Using your saved map · Build map to change it.";
    } catch {
      ui.announcement.textContent = "Map applied for this session. Browser storage is unavailable.";
      document.getElementById("map-summary").textContent = ui.announcement.textContent;
    }
  } else walls = mapBeforeEdit;
  editing = false; clearInput(); lastTime = undefined;
  document.getElementById("player-tank").disabled = false;
  document.getElementById("map-editor").hidden = true;
  if (save) {
    const message = ui.announcement.textContent;
    restart(); ui.announcement.textContent = message;
  } else ui["game-over"].hidden = !ended;
  canvas.focus({ preventScroll: true });
}

function setEditorTool(tool) {
  editorTool = tool; lastPaintedCell = "";
  document.getElementById("place-wall").setAttribute("aria-pressed", String(tool === "place"));
  document.getElementById("erase-wall").setAttribute("aria-pressed", String(tool === "erase"));
}

function paintMap() {
  const x = Math.floor(mouse.x / EDITOR_CELL) * EDITOR_CELL;
  const y = Math.floor(mouse.y / EDITOR_CELL) * EDITOR_CELL;
  const key = `${x},${y}`;
  if (key === lastPaintedCell || x < 0 || y < 0 || x >= WIDTH || y >= HEIGHT) return;
  lastPaintedCell = key;
  const tile = { x, y, w: EDITOR_CELL, h: EDITOR_CELL };
  if (editorTool === "erase") walls = walls.filter(wall => !rectanglesOverlap(tile, wall));
  else {
    if (rectanglesOverlap(tile, SPAWN_AREA)) {
      document.getElementById("map-message").textContent = "The blue starting area must stay clear."; return;
    }
    // Replace any overlapping original obstacle with the new grid tile.
    walls = walls.filter(wall => !rectanglesOverlap(tile, wall));
    walls.push(tile);
  }
}

function drawMapEditor() {
  ctx.fillStyle = "#4dafff22"; ctx.fillRect(SPAWN_AREA.x, SPAWN_AREA.y, SPAWN_AREA.w, SPAWN_AREA.h);
  ctx.strokeStyle = "#80b6d166"; ctx.lineWidth = 1; ctx.beginPath();
  for (let x = 0; x <= WIDTH; x += EDITOR_CELL) { ctx.moveTo(x, 0); ctx.lineTo(x, HEIGHT); }
  for (let y = 0; y <= HEIGHT; y += EDITOR_CELL) { ctx.moveTo(0, y); ctx.lineTo(WIDTH, y); }
  ctx.stroke();
  ctx.fillStyle = "#91ccff"; ctx.font = "bold 15px Courier New"; ctx.textAlign = "center";
  ctx.fillText("PLAYER START", 160, 404);
  ctx.strokeStyle = editorTool === "place" ? "#ffe29b" : "#ff7b79"; ctx.lineWidth = 3;
  ctx.strokeRect(Math.floor(mouse.x / EDITOR_CELL) * EDITOR_CELL + 2, Math.floor(mouse.y / EDITOR_CELL) * EDITOR_CELL + 2, EDITOR_CELL - 4, EDITOR_CELL - 4);
}

// Web Audio makes short arcade tones locally; no sound files or downloads needed.
// Browsers require a click or key press before audio can start.
function unlockAudio() {
  try {
    const AudioEngine = window.AudioContext || window.webkitAudioContext;
    if (!AudioEngine) return;
    if (!audioContext) {
      audioContext = new AudioEngine();
      masterGain = audioContext.createGain();
      masterGain.gain.value = muted ? 0 : 0.18;
      masterGain.connect(audioContext.destination);
    }
    if (audioContext.state === "suspended") audioContext.resume().catch(() => {});
  } catch { /* Audio is optional: keep playing if the browser cannot enable it. */ }
}

function playSound(kind) {
  if (muted || !audioContext || audioContext.state !== "running" || activeSounds >= 20) return;
  const tones = {
    shoot: [180, 55, 0.09, "square"], hit: [520, 120, 0.1, "triangle"],
    wall: [100, 45, 0.05, "triangle"], explosion: [100, 20, 0.35, "sawtooth"],
    pickup: [440, 880, 0.2, "sine"], wave: [330, 660, 0.3, "square"],
    end: [300, 60, 0.6, "triangle"]
  };
  const [start, end, duration, type] = tones[kind];
  const oscillator = audioContext.createOscillator(), gain = audioContext.createGain();
  const now = audioContext.currentTime;
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(start, now);
  oscillator.frequency.exponentialRampToValueAtTime(end, now + duration);
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(0.25, now + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
  oscillator.connect(gain); gain.connect(masterGain);
  activeSounds++;
  oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); activeSounds--; };
  oscillator.start(now); oscillator.stop(now + duration);
}

// Home is a separate screen: no gameplay or timers advance behind the menu.
function showHome() {
  if (editing) closeMapEditor(false);
  onHomeScreen = true;
  clearInput(); lastTime = undefined;
  document.getElementById("home-screen").hidden = false;
  document.getElementById("game-screen").hidden = true;
  document.getElementById("restart").hidden = true;
  document.getElementById("battle-mode").focus({ preventScroll: true });
}

function setMode(nextMode) {
  if (editing || !["battle", "practice"].includes(nextMode)) return;
  mode = nextMode;
  onHomeScreen = false;
  document.getElementById("home-screen").hidden = true;
  document.getElementById("game-screen").hidden = false;
  document.getElementById("restart").hidden = false;
  restart();
}

function makeTank(x, y, color) {
  return { x, y, color, hp: 100, maxHp: 100, shield: 0, infiniteAmmo: 0, angle: 0, bodyAngle: 0, cooldown: 0 };
}

// New types debut gradually; later waves always include all four roles.
function enemyTypesForWave(number) {
  if (number === 1) return ["standard"];
  if (number === 2) return ["scout"];
  if (number === 3) return ["heavy"];
  if (number === 4) return ["turret"];
  if (number === 5) return ["standard", "scout", "heavy"];
  if (number === 6) return ["turret", "scout", "heavy"];
  return ["standard", "scout", "heavy", "turret"];
}

function makeEnemy(type, x, y, number, index = 0) {
  const stats = ENEMY_TYPES[type];
  const enemy = makeTank(x, y, stats.color);
  enemy.type = type;
  enemy.hp = enemy.maxHp = stats.maxHp;
  enemy.speed = Math.min(205, 110 + number * 10) * stats.speedScale;
  enemy.fireDelay = Math.max(0.4, 1.05 - number * 0.055) * stats.fireScale;
  enemy.cooldown = 1 + index * 0.3;
  enemy.pathTimer = 0;
  enemy.direction = { x, y };
  return enemy;
}

// Reset state without starting another animation loop or adding duplicate listeners.
function restart() {
  if (editing || onHomeScreen) return;
  player = makePlayer(playerType);
  player.ammo = STARTING_AMMO;
  player.ammoTimer = 0;
  enemies = []; bullets = []; particles = []; pickups = [];
  score = 0; ended = false; wave = 0; waveTimer = 0; pickupTimer = PICKUP_INTERVAL;
  lastTime = undefined;
  targets = []; practiceTime = 60; shotsFired = 0; hits = 0;
  if (mode === "practice") {
    for (let i = 0; i < 5; i++) targets.push(makePracticeTarget());
  } else startWave();
  ui.mission.textContent = mode === "practice" ? "Hit moving targets. 60 seconds. No enemy fire." : "Survive the waves. Use cover.";
  ui["pickup-guide"].hidden = mode === "practice";
  keys.clear(); mouse.down = false;
  ui["game-over"].hidden = true;
  ui.announcement.textContent = mode === "practice" ? "Target practice started. Hit moving targets for 60 seconds." : "Battle started.";
  updateHUD();
  canvas.focus({ preventScroll: true });
}

// Circle-to-rectangle collision keeps tank corners from cutting through cover.
function circleHitsWall(x, y, radius, wall) {
  const nearX = Math.max(wall.x, Math.min(x, wall.x + wall.w));
  const nearY = Math.max(wall.y, Math.min(y, wall.y + wall.h));
  return (x - nearX) ** 2 + (y - nearY) ** 2 < radius ** 2;
}

function isOpen(x, y, radius = RADIUS, layout = walls) {
  return x >= radius && x <= WIDTH - radius && y >= radius && y <= HEIGHT - radius &&
    !layout.some(w => circleHitsWall(x, y, radius, w));
}

function canOccupy(x, y, tank) {
  return isOpen(x, y) && [player, ...enemies].every(other =>
    other === tank || other.hp <= 0 || Math.hypot(x - other.x, y - other.y) >= RADIUS * 2);
}

// Resolve axes separately so movement slides smoothly along walls.
function moveTank(tank, dx, dy) {
  if (canOccupy(tank.x + dx, tank.y, tank)) tank.x += dx;
  if (canOccupy(tank.x, tank.y + dy, tank)) tank.y += dy;
  if (dx || dy) tank.bodyAngle = Math.atan2(dy, dx);
}

// Scan safe grid positions instead of retrying random spawns indefinitely.
function spawnPosition(minDistance, radius, occupied) {
  const spots = [];
  for (let y = NAV_CELL / 2; y < HEIGHT; y += NAV_CELL) {
    for (let x = NAV_CELL / 2; x < WIDTH; x += NAV_CELL) {
      if (isOpen(x, y, Math.max(radius, RADIUS + 3)) &&
          Math.hypot(x - player.x, y - player.y) >= minDistance &&
          occupied.every(item => Math.hypot(x - item.x, y - item.y) > 80)) spots.push({ x, y });
    }
  }
  return spots.length ? spots[Math.floor(Math.random() * spots.length)] : null;
}

// Waves add enemies (up to four), then keep raising speed and firing rate to a cap.
function startWave() {
  wave++;
  waveTimer = 0;
  bullets = []; // Give the player a clean start without leftover enemy shots.
  enemies = [];
  const types = enemyTypesForWave(wave);
  for (let i = 0; i < types.length; i++) {
    const spot = spawnPosition(420, RADIUS, enemies);
    if (!spot) continue;
    enemies.push(makeEnemy(types[i], spot.x, spot.y, wave, i));
  }
  playSound("wave");
  ui.announcement.textContent = `Wave ${wave}: ${enemies.map(enemy => ENEMY_TYPES[enemy.type].name).join(", ")}.`;
}

function spawnPickup(type = Object.keys(PICKUP_TYPES)[Math.floor(Math.random() * 3)]) {
  if (pickups.length >= MAX_PICKUPS) return;
  const spot = spawnPosition(80, 18, [...pickups, ...enemies]);
  if (spot) pickups.push({ ...spot, type, life: 20 });
}

// Drive over a crate to collect it. Repeated buffs refill rather than stack forever.
function collectPickup(pickup, tank = player) {
  if (pickup.type === "health") tank.hp = Math.min(tank.maxHp, tank.hp + 30);
  if (pickup.type === "shield") tank.shield = 45;
  if (pickup.type === "infiniteAmmo") {
    tank.infiniteAmmo = 8;
  }
  playSound("pickup");
  burst(pickup.x, pickup.y, PICKUP_TYPES[pickup.type].color, 18);
  ui.announcement.textContent = `${tank === player ? "You collected" : "Enemy collected"}: ${PICKUP_TYPES[pickup.type].label}`;
}

function shoot(tank) {
  if (tank.cooldown > 0 || (tank === player && player.ammo === 0 && player.infiniteAmmo <= 0)) return;
  if (tank === player && player.infiniteAmmo <= 0) player.ammo--;
  playSound("shoot");
  if (mode === "practice" && tank === player) shotsFired++;
  // Start inside the tank's radius so the swept bullet path also checks nearby cover.
  bullets.push({ x: tank.x, y: tank.y, vx: Math.cos(tank.angle) * 570, vy: Math.sin(tank.angle) * 570, owner: tank, life: 3 });
  tank.cooldown = tank.fireDelay;
}

// Player and crates have equal priority: pursue whichever is nearest in pixels.
function chooseEnemyTarget(enemy) {
  let target = player;
  let nearest = Math.hypot(player.x - enemy.x, player.y - enemy.y);
  for (const pickup of pickups) {
    const distance = Math.hypot(pickup.x - enemy.x, pickup.y - enemy.y);
    if (pickup.life > 0 && distance < nearest) {
      target = pickup;
      nearest = distance;
    }
  }
  return target;
}

// A small breadth-first grid search routes the CPU to its current target.
function enemyDirection(enemy, target = player) {
  const cell = NAV_CELL, cols = WIDTH / cell, rows = HEIGHT / cell;
  const start = { x: Math.floor(enemy.x / cell), y: Math.floor(enemy.y / cell), parent: null };
  const goalX = Math.floor(target.x / cell), goalY = Math.floor(target.y / cell);
  const queue = [start], seen = new Set([start.y * cols + start.x]);
  for (let i = 0; i < queue.length; i++) {
    const node = queue[i];
    if (node.x === goalX && node.y === goalY) {
      let step = node;
      while (step.parent && step.parent !== start) step = step.parent;
      // In the target's cell, finish at the target itself rather than its grid center.
      if (node === start) return { x: target.x - enemy.x, y: target.y - enemy.y };
      return { x: step.x * cell + cell / 2 - enemy.x, y: step.y * cell + cell / 2 - enemy.y };
    }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = node.x + dx, y = node.y + dy, id = y * cols + x;
      const px = x * cell + cell / 2, py = y * cell + cell / 2;
      if (x < 0 || y < 0 || x >= cols || y >= rows || seen.has(id) ||
          px < RADIUS || px > WIDTH - RADIUS || py < RADIUS || py > HEIGHT - RADIUS ||
          walls.some(w => circleHitsWall(px, py, RADIUS + 3, w))) continue;
      seen.add(id); queue.push({ x, y, parent: node });
    }
  }
  return { x: target.x - enemy.x, y: target.y - enemy.y };
}

function burst(x, y, color, count = 12) {
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2, speed = 40 + Math.random() * 160;
    particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life: 0.3 + Math.random() * 0.4, color });
  }
}

// Add one round every second with no stockpile cap.
function regenerateAmmo(dt) {
  player.ammoTimer += dt;
  while (player.ammoTimer + 1e-9 >= AMMO_REGEN_INTERVAL) {
    player.ammo++;
    player.ammoTimer = Math.max(0, player.ammoTimer - AMMO_REGEN_INTERVAL);
  }
}

function updateHUD() {
  ui.ammo.textContent = `AMMO ${player.infiniteAmmo > 0 ? "∞ (stored " + player.ammo + ")" : player.ammo} · +1 / ${AMMO_REGEN_INTERVAL}s`;
  ui["player-hp"].textContent = `Player health: ${player.hp} HP`;
  if (mode === "practice") {
    ui["match-summary"].textContent = `${Math.ceil(practiceTime)}s LEFT`;
    ui.wave.textContent = "—";
    ui["wave-status"].textContent = `TARGET PRACTICE · ${hits} hits / ${shotsFired} shots`;
    ui.effects.textContent = `ACCURACY ${shotsFired ? Math.round(hits / shotsFired * 100) : 0}%`;
    ui.score.textContent = String(score).padStart(4, "0");
    return;
  }
  const alive = enemies.filter(enemy => enemy.hp > 0);
  ui["match-summary"].textContent = `${alive.length} ${alive.length === 1 ? "ENEMY" : "ENEMIES"} LEFT`;
  ui.wave.textContent = wave;
  ui["wave-status"].textContent = waveTimer > 0 ? `WAVE CLEAR · Next wave in ${Math.ceil(waveTimer)}s` : `WAVE ${wave} · ${alive.map(enemy => ENEMY_TYPES[enemy.type].name).join(" / ") || "Cleared"}`;
  ui.effects.textContent = `SHIELD ${player.shield} / INFINITE AMMO ${player.infiniteAmmo > 0 ? Math.ceil(player.infiniteAmmo) + "s" : "OFF"}`;
  ui.score.textContent = String(score).padStart(4, "0");
}

function finish() {
  ended = true; mouse.down = false; keys.clear();
  playSound("end");
  if (mode === "battle") burst(player.x, player.y, "#ffbd69", 60);
  ui.result.textContent = mode === "practice" ? "PRACTICE COMPLETE" : "GAME OVER";
  ui["result-detail"].textContent = mode === "practice"
    ? `${hits} hits / ${shotsFired} shots · ${shotsFired ? Math.round(hits / shotsFired * 100) : 0}% accuracy · Score: ${score}`
    : `Reached wave ${wave}. Final score: ${score}`;
  ui["game-over"].hidden = false;
  ui.announcement.textContent = ui.result.textContent + " " + ui["result-detail"].textContent;
  updateHUD();
}

// Both modes share movement, aiming, and firing controls.
function updatePlayerMovement(dt) {
  let dx = Number(keys.has("KeyD") || keys.has("ArrowRight")) - Number(keys.has("KeyA") || keys.has("ArrowLeft"));
  let dy = Number(keys.has("KeyS") || keys.has("ArrowDown")) - Number(keys.has("KeyW") || keys.has("ArrowUp"));
  const length = Math.hypot(dx, dy) || 1;
  moveTank(player, dx / length * player.speed * dt, dy / length * player.speed * dt);
  player.angle = Math.atan2(mouse.y - player.y, mouse.x - player.x);
  if (mouse.down || keys.has("Space")) shoot(player);
}

function makePracticeTarget() {
  const spot = spawnPosition(140, 20, targets) || { x: 1060, y: 100 };
  const angle = Math.random() * Math.PI * 2, speed = 100 + Math.random() * 90;
  return { ...spot, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed };
}

// Targets bounce off cover and arena edges. Every hit replaces one target.
function updatePractice(dt) {
  practiceTime = Math.max(0, practiceTime - dt);
  if (practiceTime === 0) { finish(); return; }
  updatePlayerMovement(dt);
  for (const target of targets) {
    if (isOpen(target.x + target.vx * dt, target.y, 20)) target.x += target.vx * dt;
    else target.vx *= -1;
    if (isOpen(target.x, target.y + target.vy * dt, 20)) target.y += target.vy * dt;
    else target.vy *= -1;
  }
  for (const bullet of bullets) {
    bullet.life -= dt;
    const steps = Math.max(1, Math.ceil(570 * dt / 4));
    for (let i = 0; i < steps && bullet.life > 0; i++) {
      bullet.x += bullet.vx * dt / steps; bullet.y += bullet.vy * dt / steps;
      if (!isOpen(bullet.x, bullet.y, 4)) {
        bullet.life = 0; burst(bullet.x, bullet.y, "#cbb98b", 6); playSound("wall"); break;
      }
      const index = targets.findIndex(target => Math.hypot(target.x - bullet.x, target.y - bullet.y) < 24);
      if (index !== -1) {
        bullet.life = 0; hits++; score += 100;
        burst(targets[index].x, targets[index].y, "#ffe29b", 20); playSound("hit");
        targets[index] = makePracticeTarget();
      }
    }
  }
  bullets = bullets.filter(bullet => bullet.life > 0);
  updateHUD();
}

// Delta time gives the same movement speed on fast and slow screens.
function update(dt) {
  if (onHomeScreen) return;
  if (editing) return;
  for (const p of particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt; }
  particles = particles.filter(p => p.life > 0);
  if (ended) return;
  regenerateAmmo(dt);
  player.cooldown -= dt;
  player.infiniteAmmo = Math.max(0, player.infiniteAmmo - dt);
  if (mode === "practice") { updatePractice(dt); return; }
  pickupTimer -= dt;
  if (pickupTimer <= 0) { spawnPickup(); pickupTimer = PICKUP_INTERVAL; }
  for (const pickup of pickups) {
    pickup.life -= dt;
    if (pickup.life <= 0) continue;
    // Award each crate once, to the nearest living tank touching it.
    const touching = [player, ...enemies].filter(tank => tank.hp > 0 &&
      Math.hypot(tank.x - pickup.x, tank.y - pickup.y) < RADIUS + 18);
    touching.sort((a, b) => Math.hypot(a.x - pickup.x, a.y - pickup.y) - Math.hypot(b.x - pickup.x, b.y - pickup.y));
    if (touching.length) {
      collectPickup(pickup, touching[0]); pickup.life = 0;
    }
  }
  pickups = pickups.filter(pickup => pickup.life > 0);
  if (waveTimer > 0) {
    waveTimer = Math.max(0, waveTimer - dt);
    if (waveTimer === 0) startWave();
  }
  updatePlayerMovement(dt);
  for (const enemy of enemies) {
    if (enemy.hp <= 0) continue;
    enemy.cooldown -= dt;
    enemy.infiniteAmmo = Math.max(0, enemy.infiniteAmmo - dt);
    enemy.angle = Math.atan2(player.y - enemy.y, player.x - enemy.x);
    enemy.pathTimer -= dt;
    const target = chooseEnemyTarget(enemy);
    // Keep combat distance from the player, but drive all the way to a crate.
    const stoppingDistance = target === player ? 180 : 0;
    if (enemy.speed > 0 && Math.hypot(target.x - enemy.x, target.y - enemy.y) > stoppingDistance) {
      // Reuse a waypoint briefly so several tanks do not search every frame.
      if (enemy.target !== target || enemy.pathTimer <= 0 || Math.hypot(enemy.direction.x - enemy.x, enemy.direction.y - enemy.y) < 8) {
        enemy.target = target;
        const direction = enemyDirection(enemy, target);
        enemy.direction = { x: enemy.x + direction.x, y: enemy.y + direction.y };
        enemy.pathTimer = 0.3;
      }
      const dx = enemy.direction.x - enemy.x, dy = enemy.direction.y - enemy.y;
      const distance = Math.hypot(dx, dy) || 1;
      moveTank(enemy, dx / distance * Math.min(distance, enemy.speed * dt), dy / distance * Math.min(distance, enemy.speed * dt));
    }
    shoot(enemy);
  }

  // Substeps prevent fast bullets from skipping through thin walls or tanks.
  for (const bullet of bullets) {
    const steps = Math.max(1, Math.ceil(Math.hypot(bullet.vx, bullet.vy) * dt / 4));
    bullet.life -= dt;
    for (let s = 0; s < steps && bullet.life > 0; s++) {
      bullet.x += bullet.vx * dt / steps; bullet.y += bullet.vy * dt / steps;
      if (bullet.x < 0 || bullet.x > WIDTH || bullet.y < 0 || bullet.y > HEIGHT || walls.some(w => circleHitsWall(bullet.x, bullet.y, 4, w))) {
        bullet.life = 0; burst(bullet.x, bullet.y, "#cbb98b", 6); playSound("wall"); break;
      }
      const targets = bullet.owner === player ? enemies : [player];
      const target = targets.find(tank => tank.hp > 0 && Math.hypot(bullet.x - tank.x, bullet.y - tank.y) < RADIUS + 4);
      if (target) {
        bullet.life = 0;
        const absorbed = Math.min(target.shield, DAMAGE);
        target.shield -= absorbed;
        target.hp = Math.max(0, target.hp - (DAMAGE - absorbed));
        burst(bullet.x, bullet.y, target.color);
        playSound("hit");
        if (bullet.owner === player) score += 100;
        updateHUD();
        if (target.hp === 0) {
          if (target === player) finish();
          else { burst(target.x, target.y, "#ffbd69", 40); playSound("explosion"); }
          break;
        }
      }
    }
    if (ended) break;
  }
  bullets = bullets.filter(b => b.life > 0);
  if (!ended && waveTimer === 0 && enemies.every(enemy => enemy.hp <= 0)) {
    score += 500;
    playSound("wave");
    waveTimer = 3;
    bullets = [];
    ui.announcement.textContent = `Wave ${wave} cleared! 500 bonus points. Next wave in 3 seconds.`;
  }
  updateHUD();
}

// Draw the hull and turret separately: driving and aiming are independent.
function drawTank(tank) {
  if (tank.hp <= 0) return;
  ctx.save(); ctx.translate(tank.x, tank.y); ctx.rotate(tank.bodyAngle);
  if (tank.type === "turret") {
    // Stationary turrets have a round bolted base instead of tracks.
    ctx.fillStyle = "#090f16"; ctx.beginPath(); ctx.arc(0, 0, 25, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = tank.color; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.arc(0, 0, 20, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = "#c6cdd1";
    for (const [x, y] of [[-16,-16],[16,-16],[-16,16],[16,16]]) ctx.fillRect(x - 2, y - 2, 4, 4);
  } else {
    ctx.fillStyle = "#060b10"; ctx.fillRect(-25, -25, 50, 13); ctx.fillRect(-25, 12, 50, 13);
    ctx.fillStyle = "#53616a";
    for (let i = -21; i <= 20; i += 9) { ctx.fillRect(i, -24, 4, 11); ctx.fillRect(i, 13, 4, 11); }
    ctx.fillStyle = tank.color; ctx.fillRect(-22, -15, 44, 30);
    ctx.fillStyle = "#ffffff33"; ctx.fillRect(-18, -12, 34, 4);
    if (tank.type === "heavy") {
      ctx.fillStyle = "#ffe0d1";
      ctx.fillRect(-19, -14, 7, 28); ctx.fillRect(12, -14, 7, 28);
    } else if (tank.type === "scout") {
      ctx.strokeStyle = "#fff1d9"; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(-14, -8); ctx.lineTo(-6, 0); ctx.lineTo(-14, 8); ctx.stroke();
    }
  }
  ctx.restore();
  ctx.save(); ctx.translate(tank.x, tank.y); ctx.rotate(tank.angle);
  ctx.fillStyle = "#090f16"; ctx.fillRect(0, -7, 38, 14);
  ctx.fillStyle = tank.color; ctx.fillRect(0, -4, 38, 8);
  ctx.fillStyle = tank.color; ctx.beginPath(); ctx.arc(0, 0, 13, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "#0a1625"; ctx.lineWidth = 3; ctx.stroke();
  ctx.fillStyle = "#ffffff40"; ctx.fillRect(-5, -6, 8, 5);
  ctx.restore();
  if (tank.shield > 0) {
    ctx.strokeStyle = "#80ddff"; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(tank.x, tank.y, 34, 0, Math.PI * 2); ctx.stroke();
  }
}

// Small bars follow each tank in arena coordinates and stay visible at the edges.
function drawTankStatus(tank) {
  if (tank.hp <= 0) return;
  const width = 44, height = 5;
  const shieldWidth = 32;
  // Reserve space for shield points and the ammo icon so nothing clips at the edge.
  const shieldSpace = tank.shield > 0 ? 60 : 0;
  const totalWidth = width + shieldSpace + (tank.infiniteAmmo > 0 ? 20 : 0);
  const x = Math.max(2, Math.min(WIDTH - totalWidth - 2, tank.x - width / 2));
  const y = Math.max(8, tank.y - 44);
  ctx.fillStyle = "#060b10"; ctx.fillRect(x - 1, y - 1, width + 2, height + 2);
  ctx.fillStyle = "#34414a"; ctx.fillRect(x, y, width, height);
  ctx.fillStyle = tank.color; ctx.fillRect(x, y, width * Math.max(0, Math.min(1, tank.hp / tank.maxHp)), height);
  if (tank.shield > 0) {
    const shieldX = x + width + 6;
    ctx.fillStyle = "#060b10"; ctx.fillRect(shieldX - 1, y - 1, shieldWidth + 2, height + 2);
    ctx.fillStyle = tank === player ? "#243b49" : "#492b30"; ctx.fillRect(shieldX, y, shieldWidth, height);
    ctx.fillStyle = tank === player ? "#80ddff" : "#ffabab";
    ctx.fillRect(shieldX, y, shieldWidth * Math.min(1, tank.shield / 45), height);
    ctx.font = "bold 11px Courier New"; ctx.textAlign = "left";
    ctx.fillText(String(tank.shield), shieldX + shieldWidth + 4, y + 7);
  }
  if (tank.infiniteAmmo > 0) {
    ctx.fillStyle = "#ffe29b"; ctx.font = "bold 14px Courier New"; ctx.textAlign = "center";
    ctx.fillText("∞", x + width + shieldSpace + 10, y + 7);
  }
}

function draw() {
  if (onHomeScreen) return;
  ctx.fillStyle = "#131f25"; ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.strokeStyle = "#1b2b32"; ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= WIDTH; x += 40) { ctx.moveTo(x, 0); ctx.lineTo(x, HEIGHT); }
  for (let y = 0; y <= HEIGHT; y += 40) { ctx.moveTo(0, y); ctx.lineTo(WIDTH, y); }
  ctx.stroke();
  ctx.strokeStyle = "#465242"; ctx.lineWidth = 3; ctx.setLineDash([16, 12]); ctx.strokeRect(12, 12, WIDTH - 24, HEIGHT - 24); ctx.setLineDash([]);
  for (const w of walls) {
    ctx.fillStyle = "#080f14"; ctx.fillRect(w.x + 7, w.y + 8, w.w, w.h);
    ctx.fillStyle = "#37464a"; ctx.fillRect(w.x, w.y, w.w, w.h);
    ctx.fillStyle = "#536064"; ctx.fillRect(w.x, w.y, w.w, 5);
    ctx.strokeStyle = "#263337"; ctx.lineWidth = 2; ctx.strokeRect(w.x + 8, w.y + 12, w.w - 16, w.h - 20);
  }
  if (editing) { drawMapEditor(); return; }
  for (const pickup of pickups) {
    const type = PICKUP_TYPES[pickup.type];
    ctx.globalAlpha = pickup.life < 4 ? 0.5 + Math.sin(pickup.life * 12) * 0.3 : 1;
    ctx.fillStyle = "#0a131b"; ctx.fillRect(pickup.x - 18, pickup.y - 18, 36, 36);
    ctx.strokeStyle = type.color; ctx.lineWidth = 2; ctx.strokeRect(pickup.x - 18, pickup.y - 18, 36, 36);
    ctx.fillStyle = type.color; ctx.font = "bold 26px Courier New"; ctx.textAlign = "center";
    ctx.fillText(type.symbol, pickup.x, pickup.y + 8);
    ctx.globalAlpha = 1;
  }
  for (const target of targets) {
    for (const [radius, color] of [[20, "#ffe29b"], [13, "#b44e43"], [6, "#ffe29b"]]) {
      ctx.fillStyle = color; ctx.beginPath(); ctx.arc(target.x, target.y, radius, 0, Math.PI * 2); ctx.fill();
    }
  }
  drawTank(player);
  for (const enemy of enemies) drawTank(enemy);
  for (const b of bullets) { ctx.fillStyle = b.owner === player ? "#a6dcff" : "#ffaf8e"; ctx.beginPath(); ctx.arc(b.x, b.y, 4, 0, Math.PI * 2); ctx.fill(); }
  for (const p of particles) { ctx.globalAlpha = Math.min(1, p.life * 3); ctx.fillStyle = p.color; ctx.fillRect(p.x - 3, p.y - 3, 6, 6); }
  ctx.globalAlpha = 1;
  drawTankStatus(player);
  for (const enemy of enemies) drawTankStatus(enemy);
  if (!ended) {
    ctx.strokeStyle = "#9cc5d7"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(mouse.x, mouse.y, 10, 0, Math.PI * 2);
    ctx.moveTo(mouse.x - 15, mouse.y); ctx.lineTo(mouse.x - 6, mouse.y);
    ctx.moveTo(mouse.x + 6, mouse.y); ctx.lineTo(mouse.x + 15, mouse.y);
    ctx.moveTo(mouse.x, mouse.y - 15); ctx.lineTo(mouse.x, mouse.y - 6);
    ctx.moveTo(mouse.x, mouse.y + 6); ctx.lineTo(mouse.x, mouse.y + 15); ctx.stroke();
  }
}

function frame(time) {
  const dt = Math.min((time - (lastTime ?? time)) / 1000, 0.033);
  lastTime = time;
  update(dt); draw(); requestAnimationFrame(frame);
}

// CSS can resize the canvas; convert mouse coordinates back to arena pixels.
function updateMouse(event) {
  const rect = canvas.getBoundingClientRect();
  mouse.x = (event.clientX - rect.left) * WIDTH / rect.width;
  mouse.y = (event.clientY - rect.top) * HEIGHT / rect.height;
}
canvas.addEventListener("mousemove", event => {
  updateMouse(event);
  if (editing && mouse.down) paintMap();
});
canvas.addEventListener("mousedown", event => {
  if (onHomeScreen) return;
  if (event.button !== 0) return;
  if (editing) {
    updateMouse(event); mouse.down = true; lastPaintedCell = ""; paintMap(); return;
  }
  if (ended) return;
  updateMouse(event); mouse.down = true; canvas.focus({ preventScroll: true });
});
window.addEventListener("mouseup", () => { mouse.down = false; });
canvas.addEventListener("mouseleave", () => { mouse.down = false; });
window.addEventListener("keydown", event => {
  if (editing || onHomeScreen) return;
  // Handle restart before the focus/game-over checks, and ignore held-key repeats.
  if (event.code === "KeyR" && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault();
    if (!event.repeat) restart();
    return;
  }
  if (document.activeElement !== canvas) return;
  if (["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowLeft", "ArrowDown", "ArrowRight", "Space"].includes(event.code)) {
    event.preventDefault(); if (!ended) keys.add(event.code);
  }
});
window.addEventListener("keyup", event => keys.delete(event.code));
function clearInput() { keys.clear(); mouse.down = false; }
window.addEventListener("blur", clearInput);
canvas.addEventListener("blur", clearInput);
document.addEventListener("visibilitychange", () => { if (document.hidden) { clearInput(); lastTime = undefined; } });
document.getElementById("home-button").addEventListener("click", showHome);
document.getElementById("restart").addEventListener("click", restart);
document.getElementById("play-again").addEventListener("click", restart);
document.getElementById("battle-mode").addEventListener("click", () => setMode("battle"));
document.getElementById("practice-mode").addEventListener("click", () => setMode("practice"));
document.getElementById("sound-toggle").addEventListener("click", () => {
  muted = !muted;
  if (masterGain) masterGain.gain.value = muted ? 0 : 0.18;
  const button = document.getElementById("sound-toggle");
  button.textContent = muted ? "Sound: Off" : "Sound: On";
  button.setAttribute("aria-pressed", String(muted));
});
document.getElementById("player-tank").addEventListener("change", event => choosePlayerTank(event.target.value));
document.getElementById("edit-map").addEventListener("click", openMapEditor);
document.getElementById("place-wall").addEventListener("click", () => setEditorTool("place"));
document.getElementById("erase-wall").addEventListener("click", () => setEditorTool("erase"));
document.getElementById("clear-map").addEventListener("click", () => { walls = []; lastPaintedCell = ""; });
document.getElementById("default-map").addEventListener("click", () => {
  walls = DEFAULT_WALLS.map(wall => ({ ...wall })); lastPaintedCell = "";
});
document.getElementById("save-map").addEventListener("click", () => closeMapEditor(true));
document.getElementById("cancel-map").addEventListener("click", () => closeMapEditor(false));
window.addEventListener("pointerdown", unlockAudio);
window.addEventListener("keydown", unlockAudio);
loadSavedMap();
showHome();
requestAnimationFrame(frame);
