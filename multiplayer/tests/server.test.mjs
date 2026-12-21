import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from '../worker/index.mjs';
import { makeDuelTank, newDuel, advanceDuel, cleanInput, checkDuelMap } from '../worker/simulation.mjs';
const sqlite=new DatabaseSync(':memory:');sqlite.exec(readFileSync(new URL('../drizzle/0000_rooms.sql',import.meta.url),'utf8'));
const env={DB:{prepare(sql){return {bind(...values){return {async first(){return sqlite.prepare(sql).get(...values);},async run(){const r=sqlite.prepare(sql).run(...values);return {meta:{changes:Number(r.changes)}};}};},async first(){return sqlite.prepare(sql).get();}};}}};
let now=1000000;const originalNow=Date.now;Date.now=()=>now;
async function call(path,body,token){const req=new Request('https://duel.test'+path,{method:'POST',headers:{'Content-Type':'application/json',...(token?{'X-Room-Token':token}:{})},body:JSON.stringify(body)});const response=await worker.fetch(req,env);return {status:response.status,...await response.json()};}
const host=await call('/rooms',{walls:[],type:'standard'});assert.equal(host.status,201);assert.match(host.code,/^[A-Z2-9]{6}$/);assert.equal(host.phase,'waiting');
assert.equal((await call('/sync',{code:host.code,seq:0,input:{x:1}},'wrong')).status,403);
const guests=await Promise.all([call('/join',{code:host.code,type:'scout'}),call('/join',{code:host.code,type:'heavy'})]);
assert.equal(guests.filter(g=>g.status===200).length,1);assert.equal(guests.filter(g=>g.status===409).length,1);
const guest=guests.find(g=>g.status===200);assert.equal(guest.phase,'active');assert.equal(guest.self,1);assert.equal(guest.players[0].maxHp,100);
const initial=host.players[0].x;
await call('/sync',{code:host.code,seq:1,input:{x:999,y:0,angle:0,fire:true}},host.token);
now+=1000;let state=await call('/sync',{code:host.code,seq:2,input:{}},host.token);assert.equal(state.players[0].x,initial,'Countdown prevents movement');
now+=2200;state=await call('/sync',{code:host.code,seq:3,input:{x:1,fire:true}},host.token);
assert(state.players[0].x>=initial);assert(state.players[0].x-initial<=225*0.25+1,'Clamped input/server delta prevents teleport');
state=await call('/sync',{code:host.code,seq:2,input:{x:-1}},host.token);
const stored=JSON.parse(sqlite.prepare('SELECT state FROM rooms WHERE code=?').get(host.code).state);assert.equal(stored.inputs[0].x,1,'Old input sequence ignored');
assert(!('host_token' in state)&&!('guest_token' in state)&&!('token' in state),'Snapshots do not leak other player credentials');
await call('/leave',{code:host.code},guest.token);state=await call('/sync',{code:host.code,seq:4,input:{}},host.token);assert.equal(state.phase,'ended');assert.equal(state.winner,0);assert.equal(state.reason,'left');
assert.equal((await call('/join',{code:host.code,type:'heavy'})).status,409);
assert.equal((await call('/rooms',{walls:[{x:-1,y:0,w:80,h:80}],type:'standard'})).status,400);
assert.equal((await call('/rooms',{walls:[],type:'turret'})).status,400);
assert.deepEqual(cleanInput({x:100,y:-100,angle:NaN,fire:'yes'}),{abilityPress:0,x:1,y:-1,angle:0,fire:false});
// Simulation damage, ammo, cover, buffs, stale controls, and disconnects.
let s=newDuel([],'standard',now);s.players[1]=makeDuelTank('heavy',230,400);s.phase='active';s.startAt=now;s.lastSeen=[now,now];s.inputs[0]={fire:true,angle:0};s.inputs[1]={};
for(let i=0;i<22;i++){now+=20;s.lastSeen=[now,now];advanceDuel(s,now);}
assert(s.players[1].hp<180,'Player bullets damage opponent');assert(s.impacts.length>0);assert.equal(s.impacts[0].target,1);assert.equal(s.impacts[0].hpDamage,15);assert.equal(s.impacts[0].bulletId,'1:0:1');assert(s.players[0].ammo<10);
s.pickups=[{x:s.players[0].x,y:s.players[0].y,type:'shield',life:20}];now+=20;s.lastSeen=[now,now];advanceDuel(s,now);assert.equal(s.players[0].shield,45);
s.players[0].infiniteAmmo=8;s.players[0].ammo=0;s.players[0].cooldown=0;now+=20;s.lastSeen=[now,now];advanceDuel(s,now);assert(s.bullets.some(b=>b.owner===0),'Infinite ammo shoots from zero');assert.equal(s.players[0].ammo,0);
s.inputs[0]={x:1,angle:0};const pos=s.players[0].x;now+=1000;advanceDuel(s,now);assert(s.players[0].x-pos<=225*0.6+1,'Movement only catches up until controls expire');const stopped=s.players[0].x;now+=200;advanceDuel(s,now);assert.equal(s.players[0].x,stopped,'Expired controls stop movement');
now+=15001;advanceDuel(s,now);assert.equal(s.phase,'ended');assert.equal(s.reason,'disconnected');
// Bullets hit walls before an opponent behind them.
s=newDuel([{x:300,y:320,w:80,h:160}],'standard',now);s.players[1]=makeDuelTank('standard',500,400);s.phase='active';s.startAt=now;s.inputs[0]={fire:true,angle:0};
for(let i=0;i<70;i++){now+=20;s.lastSeen=[now,now];advanceDuel(s,now);}assert.equal(s.players[1].hp,100);
// A normal 500ms network interval must not be capped to 250ms of movement.
let delayed=newDuel([],'standard',now);delayed.players[1]=makeDuelTank('standard',1000,400);delayed.phase='active';delayed.startAt=now;delayed.lastSeen=[now,now];delayed.inputs[0]={x:1};
now+=500;advanceDuel(delayed,now);assert(Math.abs(delayed.players[0].x-(135+225*.5))<.01,'No slow motion on high-latency polls');
const options=await worker.fetch(new Request('https://duel.test/sync',{method:'OPTIONS'}),env);assert.equal(options.headers.get('Access-Control-Max-Age'),'86400','Browser can cache preflight');
const compact=await call('/sync',{code:host.code,seq:5,input:{},compact:true},host.token);assert(!('walls' in compact),'Static map omitted from compact updates');assert(Array.isArray(compact.motion));assert.equal(compact.ack,5);
// A short click released before simulation still produces exactly one server shot.
const tapHost=await call('/rooms',{walls:[],type:'standard'}),tapGuest=await call('/join',{code:tapHost.code,type:'standard'});
now+=3100;await call('/sync',{code:tapHost.code,seq:1,input:{fire:false},firePress:1},tapHost.token);
now+=50;const tap=await call('/sync',{code:tapHost.code,seq:2,input:{fire:false},firePress:1},tapHost.token);assert.equal(tap.players[0].shots,1,'Latched click fires');
now+=50;const sameTap=await call('/sync',{code:tapHost.code,seq:3,input:{fire:false},firePress:1},tapHost.token);assert.equal(sameTap.players[0].shots,1,'Retry does not duplicate click');
assert(tap.bullets.every(b=>typeof b.id==='string'&&Number.isInteger(b.shot)),'Stable shot identifiers');
// Hit feedback is delivered until acknowledged, without repeating it afterward.
const eventRow=sqlite.prepare('SELECT * FROM rooms WHERE code=?').get(host.code),eventState=JSON.parse(eventRow.state);
eventState.impacts=[{seq:1,id:'1:hit:1',bulletId:'1:0:1',target:1,owner:0,shot:1,hpDamage:15,shieldDamage:0}];eventState.impactSeq=1;
sqlite.prepare('UPDATE rooms SET state=? WHERE code=?').run(JSON.stringify(eventState),host.code);
let feedback=await call('/sync',{code:host.code,seq:6,input:{},compact:true,round:1,impactAck:0},host.token);assert.equal(feedback.impacts.length,1);
feedback=await call('/sync',{code:host.code,seq:7,input:{},compact:true,round:1,impactAck:1},host.token);assert.equal(feedback.impacts.length,0,'Acknowledged hits omitted');
// Neither player regenerates health passively. Only a health pickup can heal.
let noRegen=newDuel([],'standard',now);noRegen.players[1]=makeDuelTank('standard',1000,400);noRegen.phase='active';noRegen.startAt=now;noRegen.players[0].hp=40;noRegen.players[1].hp=35;noRegen.pickupTimer=999;
for(let i=0;i<150;i++){now+=20;noRegen.lastSeen=[now,now];advanceDuel(noRegen,now);}
assert.equal(noRegen.players[0].hp,40,'Host has no passive health regeneration');assert.equal(noRegen.players[1].hp,35,'Guest has no passive health regeneration');
noRegen.pickups=[{x:noRegen.players[0].x,y:noRegen.players[0].y,type:'health',life:20}];now+=20;noRegen.lastSeen=[now,now];advanceDuel(noRegen,now);assert.equal(noRegen.players[0].hp,70,'Health pickup still restores 30 HP');assert.equal(noRegen.collections.length,1);assert.equal(noRegen.collections[0].player,0);assert.equal(noRegen.collections[0].type,'health');
const collectionRow=JSON.parse(sqlite.prepare('SELECT state FROM rooms WHERE code=?').get(host.code).state);collectionRow.collections=[{seq:1,id:'1:collection:1',player:0,type:'shield',pickupId:'test'}];
sqlite.prepare('UPDATE rooms SET state=? WHERE code=?').run(JSON.stringify(collectionRow),host.code);
let collection=await call('/sync',{code:host.code,seq:8,input:{},compact:true,round:1,collectionAck:0},host.token);assert.equal(collection.collections.length,1);
collection=await call('/sync',{code:host.code,seq:9,input:{},compact:true,round:1,collectionAck:1},host.token);assert.equal(collection.collections.length,0,'Acknowledged pickup events omitted');
// Both players must explicitly request a rematch.
const row=sqlite.prepare('SELECT * FROM rooms WHERE code=?').get(host.code);s=JSON.parse(row.state);s.phase='ended';s.reason='destroyed';s.winner=0;s.lastSeen=[now,now];sqlite.prepare('UPDATE rooms SET state=? WHERE code=?').run(JSON.stringify(s),host.code);
let rematch=await call('/rematch',{code:host.code},host.token);assert.equal(rematch.phase,'ended');rematch=await call('/rematch',{code:host.code},guest.token);assert.equal(rematch.phase,'active');assert.equal(rematch.players[0].hp,100);assert.equal(rematch.countdown,3);
// Bomb warnings and damaged walls reach both clients; unchanged walls stay compact.
const mapWall={x:600,y:320,w:80,h:160};
const bombHost=await call('/rooms',{walls:[mapWall],type:'standard'});
const bombGuest=await call('/join',{code:bombHost.code,type:'heavy'});
let bombState=JSON.parse(sqlite.prepare('SELECT state FROM rooms WHERE code=?').get(bombHost.code).state);
bombState.walls[0].bombHits=2;bombState.wallRevision=2;
bombState.bombardment={timer:28,warning:1,tiles:[{x:600,y:320,w:80,h:80}],lastTiles:[],blast:0,seq:0};
sqlite.prepare('UPDATE rooms SET state=? WHERE code=?').run(JSON.stringify(bombState),bombHost.code);
const hostWarning=await call('/sync',{code:bombHost.code,seq:1,input:{},compact:true,wallRevision:0},bombHost.token);
const guestWarning=await call('/sync',{code:bombHost.code,seq:1,input:{},compact:true,wallRevision:0},bombGuest.token);
assert.deepEqual(hostWarning.bombardment,guestWarning.bombardment);assert.deepEqual(hostWarning.walls,guestWarning.walls);assert.equal(hostWarning.walls[0].bombHits,2);
const compactWalls=await call('/sync',{code:bombHost.code,seq:2,input:{},compact:true,wallRevision:2},bombHost.token);
assert.equal(compactWalls.walls,undefined,'Acknowledged map revisions stay compact');
bombState.phase='ended';bombState.reason='destroyed';bombState.winner=0;bombState.walls=[];bombState.wallRevision=3;
sqlite.prepare('UPDATE rooms SET state=? WHERE code=?').run(JSON.stringify(bombState),bombHost.code);
await call('/rematch',{code:bombHost.code},bombHost.token);
const restoredMap=await call('/rematch',{code:bombHost.code},bombGuest.token);
assert.deepEqual(restoredMap.walls,[mapWall]);assert.equal(restoredMap.wallRevision,0);assert.equal(restoredMap.bombardment.timer,27);assert.equal(restoredMap.bombardment.tiles.length,0);
console.log('PASS: synchronized bomb warnings, wall revision delivery, compact acknowledgements, and rematch restores original walls.');
now+=3600001;assert.equal((await call('/sync',{code:host.code},host.token)).status,404);
Date.now=originalNow;sqlite.close();console.log('PASS: create/join, concurrent room capacity, authentication, countdown, input limits/sequences, private tokens, leave, map validation, shooting, shield/infinite ammo, cover, stale controls, disconnects, rematch, room expiry.');

// Cloak duration and recharge are authoritative, even across repeated syncs.
const cloak=newDuel([], 'standard', 1000);
cloak.players[1]=makeDuelTank('heavy',1000,400);cloak.phase='active';cloak.startAt=1000;
let clock=1000;
function tickCloak(seconds){for(let n=0;n<Math.round(seconds*60);n++){clock+=1000/60;cloak.lastSeen=[clock,clock];advanceDuel(cloak,clock);}}
cloak.inputs[0]=cleanInput({abilityPress:1});tickCloak(0.1);
assert.ok(cloak.players[0].invisible>9.8);assert.ok(cloak.players[0].abilityCooldown>74.8);
tickCloak(10);assert.equal(cloak.players[0].invisible,0);
cloak.inputs[0]=cleanInput({abilityPress:2});tickCloak(0.1);assert.equal(cloak.players[0].invisible,0,'Cannot bypass recharge with another press');
tickCloak(65);assert.equal(cloak.players[0].abilityCooldown,0);assert.equal(cloak.players[0].invisible,0,'Holding a press does not auto-activate');
cloak.inputs[0]=cleanInput({abilityPress:3});tickCloak(0.1);assert.ok(cloak.players[0].invisible>9.8);
console.log('PASS: invisibility lasts 10 seconds, recharges in 75 seconds, rejects early activation, and requires a new press.');
