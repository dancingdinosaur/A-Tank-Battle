import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../worker/index.mjs';
const db=new DatabaseSync(':memory:');db.exec(readFileSync(new URL('../drizzle/0000_rooms.sql',import.meta.url),'utf8'));
const env={DB:{prepare(sql){return {bind(...values){return {async first(){return db.prepare(sql).get(...values);},async run(){const result=db.prepare(sql).run(...values);return {meta:{changes:Number(result.changes)}};}};},async first(){return db.prepare(sql).get();}};}}};
let now=1000000,requests=0;const originalNow=Date.now;Date.now=()=>now;
const html=readFileSync(new URL('../../index.html',import.meta.url),'utf8'),ids=[...html.matchAll(/id="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length);
function browser(){
 const noop=()=>{},pen=new Proxy({},{get:()=>noop,set:()=>true}),elements={},storage={},timers=new Map();let timerId=0;
 const document={hidden:false,activeElement:null,body:{classList:{toggle:noop}},addEventListener:noop,getElementById(id){if(!elements[id])throw new Error('Missing element '+id);return elements[id];}};
 for(const id of ids)elements[id]={hidden:false,disabled:false,value:'',width:1200,height:800,textContent:'',listeners:{},focus(){document.activeElement=this;},setAttribute:noop,addEventListener(name,fn){(this.listeners[name] ||= []).push(fn);},getContext:()=>pen};
 const context=vm.createContext({console,document,window:{addEventListener:noop},navigator:{clipboard:{writeText:async()=>{}}},localStorage:{getItem:key=>storage[key]??null,setItem:(key,value)=>storage[key]=value},performance:{now:()=>now},requestAnimationFrame:noop,AbortController,fetch:async(url,options)=>{requests++;return worker.fetch(new Request(url,options),env);},setTimeout:(fn,delay)=>{const id=++timerId;timers.set(id,{fn,delay});return id;},clearTimeout:id=>timers.delete(id)});
 vm.runInContext(readFileSync(new URL('../../online.js',import.meta.url),'utf8'),context);
 vm.runInContext(readFileSync(new URL('../../game.js',import.meta.url),'utf8'),context);
 return {context,elements,run:code=>vm.runInContext(code,context)};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));
const host=browser(),guest=browser();
assert.equal(host.run('currentScreen'),'tutorial');host.run('finishTutorial();setMode("battle");selectMap("open");startGame();update(.02);draw();');assert.equal(requests,0,'Offline modes never call server');
host.run('showHome();setMode("duel");hostDuel();selectMap("open");choosePlayerTank("heavy");');await host.run('connectDuel()');await settle();
assert.equal(host.run('currentScreen'),'rooms');const code=host.run('duelSession.code');assert.match(code,/^[A-Z2-9]{6}$/);assert.equal(host.elements['room-code-display'].textContent,code);
guest.run('finishTutorial();setMode("duel");');guest.elements['join-code'].value=code;guest.run('joinDuel();choosePlayerTank("scout");');await guest.run('connectDuel()');await settle();
assert.equal(guest.run('currentScreen'),'game');assert.equal(guest.run('player.type'),'scout');assert.equal(guest.run('enemies[0].type'),'heavy');
await host.run('pollDuel(duelSession)');assert.equal(host.run('currentScreen'),'game');assert.equal(host.run('player.type'),'heavy');assert.equal(host.run('walls.length'),0);
assert.equal(host.elements['score-label'].textContent,'ROOM');
// Third player cannot join the same room.
const extra=browser();extra.run('finishTutorial();setMode("duel");');extra.elements['join-code'].value=code;extra.run('joinDuel();');await extra.run('connectDuel()');assert.match(extra.elements['connection-message'].textContent,/already/);assert.equal(extra.run('duelSession'),null);
// Inputs from one client move the server tank and appear in the other client's snapshot.
now+=3100;host.run('keys.add("KeyD");');await host.run('pollDuel(duelSession)');now+=100;await guest.run('pollDuel(duelSession)');await host.run('pollDuel(duelSession)');host.run('update(.02);draw();');
assert(host.run('duelSession.state.players[duelSession.self].x')>135,'Server applies movement');
assert(guest.run('duelSession.state.players[1-duelSession.self].x')>135,'Opponent sees movement');
// Ignore late snapshots rather than roll a client back to an earlier revision.
const version=host.run('duelSession.version');host.run('applyDuelState({...duelSession.state,version:0,phase:"ended"})');assert.equal(host.run('duelSession.version'),version);assert.equal(host.run('ended'),false);
// A changed control must bypass a blocked regular poll, with only one priority request.
host.run('duelSession.inFlight=true;duelSession.inputInFlight=false;duelSession.lastInputSend=performance.now()-100;keys.clear();keys.add("KeyW");');
const beforePriority=requests;host.run('updateDuel(1/60);');assert.equal(requests,beforePriority+1,'Input starts without waiting for older poll');
host.run('for(let i=0;i<10;i++)updateDuel(1/60);');assert.equal(requests,beforePriority+1,'Priority lane stays bounded');
await settle();assert.equal(host.run('duelSession.inFlight'),true,'Priority response does not clear another request flag');assert.equal(host.run('duelSession.inputInFlight'),false);
const latest=JSON.parse(db.prepare('SELECT state FROM rooms WHERE code=?').get(code).state);assert.equal(latest.inputs[0].y,-1,'Priority movement reaches server');
assert(host.run('duelSession.remoteDuration')<=80,'Remote animation no longer adds a full round-trip delay');
// Touching a pickup requests confirmation immediately, without speculating its effects.
host.run('keys.clear();duelSession.lastSentInput=duelControls();duelSession.lastSentFirePress=duelSession.firePress;duelSession.lastInputSend=performance.now()-100;duelSession.lastPickupWake=performance.now()-1000;pickups=[{id:"touch-test",x:player.x,y:player.y,type:"shield",life:20}];');
const beforePickup=requests;host.run('updateDuel(1/60);');assert.equal(requests,beforePickup+1,'Pickup contact bypasses pending regular poll');assert.equal(host.run('pickups[0].pendingCollection'),true);assert.equal(host.run('player.shield'),0,'No unconfirmed shield is granted');await settle();
// A real server pickup updates effects and notification once, and is acknowledged.
let roomState=JSON.parse(db.prepare('SELECT state FROM rooms WHERE code=?').get(code).state);
roomState.inputs=[{},{}];roomState.pickups=[{id:'pickup-test',x:roomState.players[0].x,y:roomState.players[0].y,type:'shield',life:20}];
db.prepare('UPDATE rooms SET state=? WHERE code=?').run(JSON.stringify(roomState),code);
now+=20;host.run('duelSession.inFlight=false;');await host.run('pollDuel(duelSession)');assert.equal(host.run('player.shield'),45,'Confirmed shield applies');assert(host.elements['match-summary'].textContent.includes('YOU COLLECTED SHIELD'));
const pickupParticles=host.run('particles.length');await host.run('pollDuel(duelSession)');assert.equal(host.run('particles.length'),pickupParticles,'Pickup effect not duplicated');assert.equal(host.run('duelSession.state.collections.length'),0,'Acknowledged pickups omitted');
// The same authoritative world must render identically from either player role.
const left=browser(),right=browser(),world=JSON.stringify(host.run('duelSession.state'));
for(const [view,self] of [[left,0],[right,1]]){
 view.run(`finishTutorial();mode='duel';renderScreen('game');const snapshot={...${world},self:${self},version:1,countdown:0};duelSession={self:${self},seq:1,state:snapshot,version:-1,lastReceived:performance.now(),rtt:400,inFlight:true,inputInFlight:true,previous:null,predictedShots:0,shotCooldown:0};ended=false;particles=[];bullets=[];enemies=[];applyDuelState(snapshot);`);
}
left.run('keys.add("KeyD");updateDuel(1/60);');right.run('keys.add("KeyA");updateDuel(1/60);');
assert(Math.abs(left.run('player.x')-right.run('enemies[0].x'))<.001,'Host tank matches across both screens');
assert(Math.abs(left.run('enemies[0].x')-right.run('player.x'))<.001,'Guest tank matches across both screens');
// Matching snapshots remain identical through the whole blend, not only at spawn.
const common=JSON.parse(world);common.version=2;common.countdown=0;common.players[0].x+=30;common.players[1].y-=20;
for(const [view,self] of [[left,0],[right,1]])view.run(`applyDuelState({...${JSON.stringify(common)},self:${self}});`);
now+=20;left.run('updateDuel(1/60);');right.run('updateDuel(1/60);');
assert(Math.abs(left.run('player.x')-right.run('enemies[0].x'))<.001,'Both views share the same midway position');
assert(Math.abs(left.run('enemies[0].y')-right.run('player.y'))<.001,'Both roles interpolate consistently');
now+=30;left.run('updateDuel(1/60);');right.run('updateDuel(1/60);');
assert.equal(left.run('player.x'),common.players[0].x);assert.equal(right.run('enemies[0].x'),common.players[0].x);assert.equal(left.run('enemies[0].y'),common.players[1].y);assert.equal(right.run('player.y'),common.players[1].y);
// With a delayed reply, controls cannot invent a different world position locally.
host.run(`
  duelSession.inFlight=true;duelSession.inputInFlight=true;duelSession.rtt=400;duelSession.lastReceived=performance.now();
  duelSession.state.countdown=0;duelSession.state.phase='active';ended=false;
  player.x=500;player.y=400;enemies[0].x=1000;enemies[0].y=400;
  duelSession.state.players[duelSession.self].x=500;duelSession.state.players[duelSession.self].y=400;
  duelSession.state.players[duelSession.self].ammo=10;
  duelSession.state.players[duelSession.self].shots=0;duelSession.predictedShots=0;duelSession.shotCooldown=0;
  walls=[];duelSession.localFrom={x:500,y:400};duelSession.localTo={x:500,y:400};duelSession.remoteFrom={x:1000,y:400};duelSession.remoteTo={x:1000,y:400};keys.clear();keys.add('KeyD');updateDuel(1/60);
`);
assert.equal(host.run('player.x'),500,'No unconfirmed movement while waiting for server reply');
assert.equal(host.run('duelSession.state.players[duelSession.self].x'),500,'Prediction never changes authoritative snapshot');
host.run('keys.clear();noteDuelFire();updateDuel(1/60);');
assert(host.run('bullets.some(b=>b.predicted)'), 'Short tap creates immediate shot visual');
assert.equal(host.run('duelSession.predictedShots'),1);assert(host.elements.ammo.textContent.includes('9'),'Pending shot reserves ammo visually');
host.run('updateDuel(1/60);');assert.equal(host.run('duelSession.predictedShots'),1,'Cooldown prevents duplicate prediction');
// Prediction cannot move through walls or start during the countdown.
host.run('bullets=[];player.x=270;player.y=400;duelSession.localFrom={x:270,y:400};duelSession.localTo={x:270,y:400};walls=[{x:300,y:320,w:80,h:160}];keys.add("KeyD");for(let i=0;i<40;i++)updateDuel(1/60);');
assert(host.run('player.x')<=277.001,'Predicted tank respects cover');
host.run('player.x=200;duelSession.localFrom={x:200,y:400};duelSession.localTo={x:200,y:400};walls=[];duelSession.state.countdown=3;duelSession.state.players[duelSession.self].x=200;updateDuel(1/60);');assert.equal(host.run('player.x'),200,'No movement before countdown');
// Extrapolation stops after a prolonged network stall.
host.run('duelSession.state.countdown=0;player.x=200;');now+=1500;host.run('updateDuel(1/60);');assert.equal(host.run('player.x'),200,'No continued prediction while disconnected');
host.run('goBack();');await settle();assert.equal(host.run('duelSession'),null);assert.equal(host.run('currentScreen'),'tanks');
await guest.run('pollDuel(duelSession)');assert.equal(guest.run('ended'),true);assert.equal(guest.run('duelSession.state.reason'),'left');assert.equal(guest.elements['play-again'].disabled,true);
guest.run('goBack();showHome();setMode("practice");selectMap("open");startGame();update(.02);draw();');assert.equal(guest.run('targets.length'),5);assert.equal(guest.elements['score-label'].textContent,'SCORE');assert.equal(guest.elements['play-again'].disabled,false);
await settle();Date.now=originalNow;db.close();console.log('PASS: two independent browser clients, offline isolation, host map/tank setup, code display, guest tank selection, countdown, full-room rejection, synchronized movement, snapshot ordering, leave/disconnect UI, offline return.');

const abilityClient=browser();abilityClient.run('finishTutorial();');
abilityClient.elements['dont-click'].listeners.click[0]();
assert.equal(abilityClient.run('currentScreen'),'warning');assert.equal(abilityClient.elements['warning-screen'].hidden,false);
abilityClient.run('goBack();');assert.equal(abilityClient.run('currentScreen'),'home');
abilityClient.run('setMode("battle");selectMap("open");startGame();activateInvisibility();');
assert.equal(abilityClient.run('player.invisible'),10);assert.equal(abilityClient.run('player.abilityCooldown'),75);
assert.equal(abilityClient.run('chooseEnemyTarget(enemies[0]) === enemies[0]'),true,'CPU cannot track cloaked player');
abilityClient.run('update(0.25);activateInvisibility();draw();');assert.equal(abilityClient.run('player.invisible'),9.75,'Early press does not refresh cloak');
abilityClient.run('restart();');assert.equal(abilityClient.run('player.abilityCooldown'),0,'Fresh game starts ready');
console.log('PASS: warning button navigation/back, offline cloak, CPU targeting, cooldown, restart, and rendering.');
