"use strict";

// Only this small server is needed for online play. Offline modes never contact it.
const DUEL_SERVER = "https://tank-battle-arena-duel.browncondor1.chatgpt.site";
let duelSession = null, duelAttempt = 0, duelRole = "host", duelJoinCode = "";

async function duelRequest(path, data, token, keepalive = false) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    const response = await fetch(DUEL_SERVER + path, {
      method: "POST", headers: { "Content-Type": "application/json", ...(token ? { "X-Room-Token": token } : {}) },
      body: JSON.stringify(data), signal: controller.signal, keepalive
    });
    const result = await response.json();
    if (!response.ok) {
      const error = new Error(result.error || "The room server is unavailable.");
      error.status = response.status; throw error;
    }
    return result;
  } catch (error) {
    if (error.name === "AbortError" || error instanceof TypeError) throw new Error("Could not reach the room server. Check your internet connection and try again.");
    throw error;
  } finally { clearTimeout(timeout); }
}

function renderRoomPanel() {
  const waiting = !!duelSession;
  document.getElementById("room-options").hidden = waiting;
  document.getElementById("room-waiting").hidden = !waiting;
  if (waiting) document.getElementById("room-code-display").textContent = duelSession.code;
}

function hostDuel() {
  duelRole = "host";
  document.getElementById("mode-caption").textContent = "ONLINE 1V1 / HOST";
  navigateTo("maps");
}

function joinDuel() {
  const code = document.getElementById("join-code").value.trim().toUpperCase();
  const message = document.getElementById("room-message");
  if (!/^[A-Z2-9]{6}$/.test(code)) { message.textContent = "Enter the six-character code your friend shared."; return; }
  duelRole = "guest"; duelJoinCode = code;
  message.textContent = ""; navigateTo("tanks");
}

async function connectDuel() {
  const button = document.getElementById("start-game"), message = document.getElementById("connection-message");
  if (button.disabled) return;
  const attempt = ++duelAttempt;
  button.disabled = true; message.textContent = duelRole === "host" ? "Creating room…" : "Joining room…";
  try {
    const state = await duelRequest(duelRole === "host" ? "/rooms" : "/join", duelRole === "host" ? { walls, type: playerType } : { code: duelJoinCode, type: playerType });
    if (attempt !== duelAttempt || currentScreen !== "tanks") {
      duelRequest("/leave", { code: state.code }, state.token).catch(() => {}); return;
    }
    duelSession = { code: state.code, token: state.token, self: state.self, seq: 0, state, timer: null, lastReceived: performance.now(), failures: 0, previous: null, version: -1, rematchRequested: false };
    particles = []; score = 0; pickups = []; bullets = []; enemies = []; ended = false;
    ui["game-over"].hidden = true;
    navigateTo("rooms"); applyDuelState(state); pollDuel(duelSession);
    message.textContent = "";
  } catch (error) { if (attempt === duelAttempt) message.textContent = error.message; }
  finally { if (attempt === duelAttempt) button.disabled = false; }
}

// Send controls and receive authoritative snapshots. Never send HP or positions.
async function pollDuel(session) {
  if (duelSession !== session) return;
  const started = performance.now();
  const input = currentScreen === "game" && !document.hidden ? {
    x: Number(keys.has("KeyD") || keys.has("ArrowRight")) - Number(keys.has("KeyA") || keys.has("ArrowLeft")),
    y: Number(keys.has("KeyS") || keys.has("ArrowDown")) - Number(keys.has("KeyW") || keys.has("ArrowUp")),
    angle: Math.atan2(mouse.y - player.y, mouse.x - player.x), fire: mouse.down || keys.has("Space")
  } : { x: 0, y: 0, angle: 0, fire: false };
  try {
    const state = await duelRequest("/sync", { code: session.code, seq: ++session.seq, input }, session.token);
    if (duelSession !== session) return;
    session.lastReceived = performance.now(); session.failures = 0;
    applyDuelState(state);
  } catch (error) {
    if (duelSession !== session) return;
    session.failures++;
    const terminal = [403,404,410].includes(error.status) || performance.now() - session.lastReceived > 15000;
    const status = terminal ? "Connection lost. Use Back to leave and create or join a new room." : "Connection interrupted. Reconnecting…";
    document.getElementById("lobby-status").textContent = status;
    ui["match-summary"].textContent = status;
    clearInput();
    if (terminal) {
      ended = true; ui.result.textContent = "CONNECTION LOST"; ui["result-detail"].textContent = status;
      ui["game-over"].hidden = false; document.getElementById("play-again").disabled = true; return;
    }
  }
  session.timer = setTimeout(() => pollDuel(session), session.failures ? 600 : Math.max(0, 80 - (performance.now() - started)));
}

function duelTankView(tank, index) {
  return { ...tank, color: index === duelSession.self ? PLAYER_TYPES[tank.type].color : ENEMY_TYPES[tank.type].color };
}

function applyDuelState(state) {
  const session = duelSession;
  if (!session) return;
  if (Number.isInteger(state.version) && state.version <= session.version) return;
  session.version = state.version;
  session.state = state;
  if (state.phase === "waiting") { document.getElementById("lobby-status").textContent = "Waiting for your friend to join…"; return; }
  if (currentScreen === "rooms") renderScreen("game");
  walls = state.walls;
  const mine = state.players[state.self], theirs = state.players[1-state.self];
  if (!mine || !theirs) return;
  // Keep rendered positions for interpolation; health and ammunition update immediately.
  const position = player && session.previous ? { x: player.x, y: player.y } : { x: mine.x, y: mine.y };
  const opponentPosition = enemies[0] && session.previous ? { x: enemies[0].x, y: enemies[0].y } : { x: theirs.x, y: theirs.y };
  player = { ...duelTankView(mine,state.self), ...position };
  enemies = [{ ...duelTankView(theirs,1-state.self), ...opponentPosition }];
  pickups = state.pickups;
  bullets = state.bullets.map(b => ({ ...b, owner: b.owner === state.self ? player : enemies[0] }));
  if (session.previous) {
    for (let i=0;i<2;i++) {
      const old = session.previous.players[i], tank = state.players[i];
      if (old && tank.hp < old.hp) { burst(tank.x,tank.y,i===state.self?player.color:enemies[0].color); playSound(tank.hp===0?"explosion":"hit"); }
      if (old && tank.ammo < old.ammo) playSound("shoot");
    }
  }
  session.previous = state;
  ended = state.phase === "ended";
  if (ended) {
    clearInput();
    ui.result.textContent = state.winner === null ? "DRAW" : state.winner === state.self ? "YOU WIN!" : "YOU LOST";
    ui["result-detail"].textContent = state.reason === "destroyed" ? "Round complete. Both players can choose Rematch, or use Back to leave." : "Your opponent left or disconnected. Use Back to choose another room.";
    ui["game-over"].hidden = false;
    const button = document.getElementById("play-again");
    button.textContent = session.rematchRequested ? "Waiting for opponent…" : "Rematch";
    button.disabled = session.rematchRequested || state.reason !== "destroyed";
  } else {
    ui["game-over"].hidden = true; session.rematchRequested = false;
    document.getElementById("play-again").disabled = false;
  }
  updateDuelHUD();
}

function updateDuel(dt) {
  const session = duelSession;
  if (!session || !session.state.players[1]) return;
  const state = session.state, alpha = 1-Math.exp(-18*dt);
  for (const [view, target] of [[player,state.players[state.self]],[enemies[0],state.players[1-state.self]]]) {
    view.x += (target.x-view.x)*alpha; view.y += (target.y-view.y)*alpha;
  }
  player.angle = Math.atan2(mouse.y-player.y,mouse.x-player.x);
  for(const p of particles){p.x+=p.vx*dt;p.y+=p.vy*dt;p.life-=dt;} particles=particles.filter(p=>p.life>0);
  if (performance.now()-session.lastReceived < 150) {
    for (const bullet of bullets) {
      const x = bullet.x+bullet.vx*dt, y = bullet.y+bullet.vy*dt;
      if (isOpen(x,y,4)) { bullet.x=x; bullet.y=y; }
    }
  }
  updateDuelHUD();
}

function updateDuelHUD() {
  const session = duelSession;
  if (!session || !player) return;
  const seconds = Math.max(0,session.state.countdown-(performance.now()-session.lastReceived)/1000);
  document.getElementById("wave-label").textContent = "MODE";
  document.getElementById("score-label").textContent = "ROOM";
  ui.wave.textContent = "1V1"; ui.score.textContent = session.code;
  ui["match-summary"].textContent = performance.now()-session.lastReceived>2000 ? "Reconnecting…" : seconds>0 ? `STARTING IN ${Math.ceil(seconds)}` : "DUEL";
  ui.ammo.textContent = player.infiniteAmmo>0 ? "AMMO ∞" : `AMMO ${player.ammo}`;
  ui.effects.textContent = `SHIELD ${player.shield}`;
  ui["player-hp"].textContent = `Player health: ${player.hp} HP`;
}

async function requestDuelRematch() {
  const session=duelSession;
  if (!session || !ended || session.rematchRequested || session.state.reason!=="destroyed") return;
  session.rematchRequested=true; document.getElementById("play-again").disabled=true; document.getElementById("play-again").textContent="Waiting for opponent…";
  try { const state=await duelRequest("/rematch",{code:session.code},session.token);if(duelSession===session)applyDuelState(state); }
  catch(error){if(duelSession===session){session.rematchRequested=false;document.getElementById("play-again").disabled=false;ui["result-detail"].textContent=error.message;}}
}

function leaveDuel() {
  ++duelAttempt;
  document.getElementById("start-game").disabled=false;
  document.getElementById("connection-message").textContent="";
  if (!duelSession) return;
  const session=duelSession;duelSession=null;clearTimeout(session.timer);clearInput();
  duelRequest("/leave",{code:session.code},session.token,true).catch(()=>{});
}

document.getElementById("host-room").addEventListener("click",hostDuel);
document.getElementById("join-room").addEventListener("click",joinDuel);
document.getElementById("join-code").addEventListener("keydown",event=>{if(event.key==="Enter")joinDuel();});
document.getElementById("copy-room-code").addEventListener("click",async()=>{
  if(!duelSession)return;
  try{await navigator.clipboard.writeText(duelSession.code);document.getElementById("lobby-status").textContent="Code copied. Send it to your friend.";}
  catch{document.getElementById("lobby-status").textContent="Select the code above and copy it to share.";}
});
window.addEventListener("pagehide",leaveDuel);
