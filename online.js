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
    duelSession = { code: state.code, token: state.token, self: state.self, seq: 0, state, timer: null, lastReceived: performance.now(), failures: 0, previous: null, version: -1, rtt: 300, inFlight: false, lastSend: 0, lastSentInput: null, lastSentFirePress: -1, firePress: 0, visualFireQueued: false, predictedShots: 0, shotCooldown: 0, rematchRequested: false };
    particles = []; score = 0; pickups = []; bullets = []; enemies = []; ended = false;
    ui["game-over"].hidden = true;
    navigateTo("rooms"); applyDuelState(state); pollDuel(duelSession);
    message.textContent = "";
  } catch (error) { if (attempt === duelAttempt) message.textContent = error.message; }
  finally { if (attempt === duelAttempt) button.disabled = false; }
}

function duelControls() {
  return currentScreen === "game" && !document.hidden && player && !ended ? {
    x: Number(keys.has("KeyD") || keys.has("ArrowRight")) - Number(keys.has("KeyA") || keys.has("ArrowLeft")),
    y: Number(keys.has("KeyS") || keys.has("ArrowDown")) - Number(keys.has("KeyW") || keys.has("ArrowUp")),
    angle: Math.atan2(mouse.y-player.y,mouse.x-player.x), fire: mouse.down || keys.has("Space")
  } : { x: 0, y: 0, angle: 0, fire: false };
}

// Clicks shorter than one network round trip are latched, not lost between polls.
function noteDuelFire() {
  const session=duelSession;
  if (!session || currentScreen!=="game" || ended || duelCountdown()>0) return;
  session.firePress++;session.visualFireQueued=true;
}
function duelCountdown() {
  return duelSession ? Math.max(0,duelSession.state.countdown-(performance.now()-duelSession.lastReceived)/1000) : 0;
}

// One request at a time. Input changes wake the next poll immediately after a reply.
async function pollDuel(session) {
  if (duelSession !== session || session.inFlight) return;
  clearTimeout(session.timer);
  const started=performance.now(), input=duelControls();
  session.inFlight=true;session.lastSend=started;session.lastSentInput=input;session.lastSentFirePress=session.firePress;
  try {
    const state=await duelRequest("/sync",{code:session.code,seq:++session.seq,input,firePress:session.firePress,compact:true},session.token);
    if(duelSession!==session)return;
    const sample=performance.now()-started;
    session.rtt=session.rtt*0.75+sample*0.25;
    session.lastReceived=performance.now();session.failures=0;session.inFlight=false;
    applyDuelState(state);
  } catch(error) {
    if(duelSession!==session)return;
    session.inFlight=false;session.failures++;
    const terminal=[403,404,410].includes(error.status)||performance.now()-session.lastReceived>15000;
    const status=terminal?"Connection lost. Use Back to leave and create or join a new room.":"Connection interrupted. Reconnecting…";
    document.getElementById("lobby-status").textContent=status;ui["match-summary"].textContent=status;clearInput();
    if(terminal){ended=true;ui.result.textContent="CONNECTION LOST";ui["result-detail"].textContent=status;ui["game-over"].hidden=false;document.getElementById("play-again").disabled=true;return;}
  }
  const interval=session.state.phase==="waiting"?400:session.state.phase==="ended"?250:50;
  session.timer=setTimeout(()=>pollDuel(session),session.failures?600:Math.max(0,interval-(performance.now()-started)));
}

function duelTankView(tank, index) {
  return { ...tank, color: index === duelSession.self ? PLAYER_TYPES[tank.type].color : ENEMY_TYPES[tank.type].color };
}

function applyDuelState(state) {
  const session = duelSession;
  if (!session) return;
  if (Number.isInteger(state.version) && state.version <= session.version) return;
  state={...state,walls:state.walls || session.state.walls};
  session.version=state.version;session.state=state;
  if (state.phase === "waiting") { document.getElementById("lobby-status").textContent = "Waiting for your friend to join…"; return; }
  if (currentScreen === "rooms") renderScreen("game");
  walls = state.walls;
  const mine = state.players[state.self], theirs = state.players[1-state.self];
  if (!mine || !theirs) return;
  const freshRound=!session.previous || (session.previous.round||1)!==(state.round||1);
  if(freshRound){
    player=duelTankView(mine,state.self);enemies=[duelTankView(theirs,1-state.self)];
    bullets=[];session.predictedShots=mine.shots||0;session.shotCooldown=mine.cooldown||0;session.visualFireQueued=false;
  } else {
    const position={x:player.x,y:player.y,angle:player.angle,bodyAngle:player.bodyAngle};
    Object.assign(player,duelTankView(mine,state.self),position);
    const otherPosition={x:enemies[0].x,y:enemies[0].y};
    Object.assign(enemies[0],duelTankView(theirs,1-state.self),otherPosition);
  }
  pickups=state.pickups;
  const now=performance.now(), confirmedShots=mine.shots||0;
  const confirmed=state.bullets.map(b=>{
    const previousBullet=bullets.find(old=>b.id && old.id===b.id || b.owner===state.self && old.predicted && old.shot===b.shot);
    return {...b,x:previousBullet?.x??b.x,y:previousBullet?.y??b.y,owner:b.owner===state.self?player:enemies[0],predicted:false};
  });
  const pending=bullets.filter(b=>b.predicted && b.shot>confirmedShots && now-b.createdAt<Math.max(900,session.rtt*3));
  bullets=[...confirmed,...pending];
  if(!freshRound){
    for(let i=0;i<2;i++){
      const old=session.previous.players[i],tank=state.players[i];
      if(old && tank.hp<old.hp){burst(tank.x,tank.y,i===state.self?player.color:enemies[0].color);playSound(tank.hp===0?"explosion":"hit");}
      if(old && (tank.shots||0)>(old.shots||0) && (i!==state.self || (tank.shots||0)>session.predictedShots))playSound("shoot");
    }
  }
  session.predictedShots=Math.max(session.predictedShots,confirmedShots);
  session.previous=state;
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

// Swept movement keeps both prediction and corrections from jumping through cover.
function moveDuelView(tank,dx,dy,preserveFacing=false) {
  const angle=tank.bodyAngle,steps=Math.max(1,Math.ceil(Math.hypot(dx,dy)/4));
  for(let i=0;i<steps;i++)moveTank(tank,dx/steps,dy/steps);
  if(preserveFacing)tank.bodyAngle=angle;
}

function updateDuel(dt) {
  const session=duelSession;
  if(!session || !session.state.players[1])return;
  const state=session.state,now=performance.now(),input=duelControls(),age=(now-session.lastReceived)/1000;
  const responsive=state.phase==="active" && !ended && duelCountdown()===0 && age<1 && !document.hidden;
  const stats=ENEMY_TYPES[player.type],speed=225*stats.speedScale;
  session.shotCooldown=Math.max(0,session.shotCooldown-dt);
  if(responsive){
    // Predict our own movement at display rate instead of waiting for the server.
    const length=Math.hypot(input.x,input.y)||1;
    moveDuelView(player,input.x/length*speed*dt,input.y/length*speed*dt);
    const available=Math.max(0,state.players[state.self].ammo-Math.max(0,session.predictedShots-(state.players[state.self].shots||0)));
    if((input.fire||session.visualFireQueued)&&session.shotCooldown<=0&&(available>0||player.infiniteAmmo>0)){
      const shot=++session.predictedShots;
      bullets.push({x:player.x,y:player.y,vx:Math.cos(input.angle)*570,vy:Math.sin(input.angle)*570,owner:player,life:3,predicted:true,shot,createdAt:now});
      session.shotCooldown=0.28*stats.fireScale;playSound("shoot");
    }
    session.visualFireQueued=false;
  }
  player.angle=Math.atan2(mouse.y-player.y,mouse.x-player.x);
  const authoritative=state.players[state.self],error=Math.hypot(authoritative.x-player.x,authoritative.y-player.y);
  const allowance=Math.max(20,speed*Math.min(0.7,session.rtt/1000+0.12));
  const idleAcknowledged=!input.x&&!input.y&&!session.inFlight&&state.ack===session.seq;
  if(!responsive || error>allowance || idleAcknowledged){
    const correction=1-Math.exp(-9*dt);
    moveDuelView(player,(authoritative.x-player.x)*correction,(authoritative.y-player.y)*correction,true);
  }
  // Extrapolate only briefly between snapshots, then stop if the connection stalls.
  const other=state.players[1-state.self],motion=state.motion?.[1-state.self]||{x:0,y:0};
  const lead=responsive?Math.min(0.2,age+session.rtt/2000):0,alpha=1-Math.exp(-20*dt);
  moveDuelView(enemies[0],(other.x+motion.x*lead-enemies[0].x)*alpha,(other.y+motion.y*lead-enemies[0].y)*alpha,true);
  if(age<1 && !ended){
    for(const bullet of bullets){
      bullet.life-=dt;const steps=Math.max(1,Math.ceil(570*dt/4));
      for(let i=0;i<steps && bullet.life>0;i++){
        const x=bullet.x+bullet.vx*dt/steps,y=bullet.y+bullet.vy*dt/steps;
        if(!isOpen(x,y,4)){bullet.life=0;break;}
        bullet.x=x;bullet.y=y;
      }
    }
    bullets=bullets.filter(b=>b.life>0);
  }
  for(const p of particles){p.x+=p.vx*dt;p.y+=p.vy*dt;p.life-=dt;}particles=particles.filter(p=>p.life>0);
  // Changed controls should not wait for the next fixed polling interval.
  const sent=session.lastSentInput;
  if(!session.inFlight && now-session.lastSend>=16 && (!sent||session.firePress!==session.lastSentFirePress||input.x!==sent.x||input.y!==sent.y||input.fire!==sent.fire||Math.abs(input.angle-sent.angle)>0.02))pollDuel(session);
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
  const available=Math.max(0,player.ammo-Math.max(0,session.predictedShots-(session.state.players[session.self].shots||0)));
  ui.ammo.textContent=player.infiniteAmmo>0?"AMMO ∞":`AMMO ${available}`;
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
