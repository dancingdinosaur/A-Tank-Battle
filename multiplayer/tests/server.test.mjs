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
assert.deepEqual(cleanInput({x:100,y:-100,angle:NaN,fire:'yes'}),{x:1,y:-1,angle:0,fire:false});
// Simulation damage, ammo, cover, buffs, stale controls, and disconnects.
let s=newDuel([],'standard',now);s.players[1]=makeDuelTank('heavy',230,400);s.phase='active';s.startAt=now;s.lastSeen=[now,now];s.inputs[0]={fire:true,angle:0};s.inputs[1]={};
for(let i=0;i<22;i++){now+=20;s.lastSeen=[now,now];advanceDuel(s,now);}
assert(s.players[1].hp<180,'Player bullets damage opponent');assert(s.players[0].ammo<10);
s.pickups=[{x:s.players[0].x,y:s.players[0].y,type:'shield',life:20}];now+=20;s.lastSeen=[now,now];advanceDuel(s,now);assert.equal(s.players[0].shield,45);
s.players[0].infiniteAmmo=8;s.players[0].ammo=0;s.players[0].cooldown=0;now+=20;s.lastSeen=[now,now];advanceDuel(s,now);assert(s.bullets.some(b=>b.owner===0),'Infinite ammo shoots from zero');assert.equal(s.players[0].ammo,0);
s.inputs[0]={x:1,angle:0};const pos=s.players[0].x;now+=1000;advanceDuel(s,now);assert.equal(s.players[0].x,pos,'Stale controls stop movement');
now+=15001;advanceDuel(s,now);assert.equal(s.phase,'ended');assert.equal(s.reason,'disconnected');
// Bullets hit walls before an opponent behind them.
s=newDuel([{x:300,y:320,w:80,h:160}],'standard',now);s.players[1]=makeDuelTank('standard',500,400);s.phase='active';s.startAt=now;s.inputs[0]={fire:true,angle:0};
for(let i=0;i<70;i++){now+=20;s.lastSeen=[now,now];advanceDuel(s,now);}assert.equal(s.players[1].hp,100);
// Both players must explicitly request a rematch.
const row=sqlite.prepare('SELECT * FROM rooms WHERE code=?').get(host.code);s=JSON.parse(row.state);s.phase='ended';s.reason='destroyed';s.winner=0;s.lastSeen=[now,now];sqlite.prepare('UPDATE rooms SET state=? WHERE code=?').run(JSON.stringify(s),host.code);
let rematch=await call('/rematch',{code:host.code},host.token);assert.equal(rematch.phase,'ended');rematch=await call('/rematch',{code:host.code},guest.token);assert.equal(rematch.phase,'active');assert.equal(rematch.players[0].hp,100);assert.equal(rematch.countdown,3);
now+=3600001;assert.equal((await call('/sync',{code:host.code},host.token)).status,404);
Date.now=originalNow;sqlite.close();console.log('PASS: create/join, concurrent room capacity, authentication, countdown, input limits/sequences, private tokens, leave, map validation, shooting, shield/infinite ammo, cover, stale controls, disconnects, rematch, room expiry.');
