import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
let clock=0;
const noop=()=>{},rectangles=[],pen=new Proxy({},{get:(_,key)=>key==='fillRect'?(...args)=>rectangles.push(args):noop,set:()=>true}),elements={};
const html=readFileSync(new URL('../../index.html',import.meta.url),'utf8');
const document={hidden:false,activeElement:null,body:{classList:{toggle:noop}},addEventListener:noop,getElementById:id=>{assert(elements[id],'Missing ID '+id);return elements[id];}};
for(const match of html.matchAll(/id="([^"]+)"/g))elements[match[1]]={hidden:false,disabled:false,value:'',width:1200,height:800,textContent:'',focus:noop,setAttribute:noop,addEventListener:noop,getContext:()=>pen};
const context=vm.createContext({console,document,rectangles,window:{addEventListener:noop},navigator:{},localStorage:{getItem:()=>null,setItem:noop},performance:{now:()=>clock},requestAnimationFrame:noop,AbortController,setTimeout:noop,clearTimeout:noop,fetch:()=>{throw new Error('No network expected in prediction test');}});
for(const file of ['online.js','game.js'])vm.runInContext(readFileSync(new URL('../../'+file,import.meta.url),'utf8'),context);
const run=code=>vm.runInContext(code,context);
function initialize(){clock=0;run(`{
 finishTutorial();mode='duel';renderScreen('game');
 const mine={...makePlayer('standard'),x:500,y:400,ammo:10,shots:0,cooldown:0};
 const rival={...makeEnemy('standard',1000,400,1),ammo:10,shots:0};
 const initial={phase:'active',round:1,self:0,version:1,ack:1,countdown:0,players:[mine,rival],walls:[],motion:[{x:225,y:0},{x:0,y:0}],bullets:[],pickups:[]};
 duelSession={code:'TEST23',token:'test',self:0,seq:1,state:initial,version:-1,lastReceived:0,rtt:100,inFlight:true,inputInFlight:true,previous:null,predictedShots:0,shotCooldown:0,visualFireQueued:false};
 ended=false;particles=[];bullets=[];enemies=[];keys.clear();mouse.down=false;applyDuelState(initial);
}`);}
initialize();
// Held controls cannot move a tank beyond the confirmed snapshot.
run('keys.add("KeyD");');const before=run('player.x');for(let i=0;i<30;i++){clock+=16;run('updateDuel(1/60);');}assert.equal(run('player.x'),before,'No client-only position drift between server updates');
initialize();
// An expired authoritative shot must not be resurrected by a later snapshot.
run(`
 walls=[{x:600,y:320,w:80,h:160}];duelSession.state.walls=walls;
 const shot={id:'1:0:1',shot:1,owner:0,x:590,y:400,vx:570,vy:0,life:2};
 applyDuelState({...duelSession.state,version:2,players:duelSession.state.players.map((t,i)=>i===0?{...t,shots:1}:t),bullets:[shot]});
 updateDuel(.033);
`);
assert.equal(run('bullets.length'),0,'Wall consumes rendered bullet');
run('applyDuelState({...duelSession.state,version:3});');assert.equal(run('bullets.length'),0,'A late snapshot must not recreate an already consumed bullet');
// Predicted impacts must also stay retired when their server confirmation arrives.
initialize();run(`
 walls=[{x:600,y:320,w:80,h:160}];duelSession.state.walls=walls;
 bullets=[{shot:1,predicted:true,createdAt:0,owner:player,x:590,y:400,vx:570,vy:0,life:3}];
 duelSession.predictedShots=1;updateDuel(.033);
 applyDuelState({...duelSession.state,version:2,players:duelSession.state.players.map((t,i)=>i===0?{...t,shots:1}:t),bullets:[{id:'1:0:1',shot:1,owner:0,x:590,y:400,vx:570,vy:0,life:2}]});
`);assert.equal(run('bullets.length'),0,'Confirmed impact does not recreate predicted projectile');
run(`applyDuelState({...duelSession.state,version:3,bullets:[{id:'1:1:1',shot:1,owner:1,x:900,y:400,vx:-570,vy:0,life:2}]});`);
assert.equal(run('bullets.length'),1,'Opponent shot numbers are independent');
run(`applyDuelState({...duelSession.state,round:2,version:4,bullets:[{id:'2:0:1',shot:1,owner:0,x:500,y:400,vx:570,vy:0,life:2}]});`);
assert.equal(run('bullets.length'),1,'A new round clears retired shots');
// Opponent animation stays between actual received positions, never overshoots.
initialize();clock=300;run('applyDuelState({...duelSession.state,version:2,motion:[{x:0,y:0},{x:225,y:0}],players:duelSession.state.players.map((t,i)=>i===1?{...t,x:1050}:t)});');
clock=400;run('updateDuel(1/60);');assert(run('enemies[0].x')>=1000 && run('enemies[0].x')<=1050,'Opponent interpolates between received positions');
clock=800;run('updateDuel(1/60);');assert(Math.abs(run('enemies[0].x')-1050)<.0001,'Opponent does not guess beyond newest position');
// Both moving and idle tanks reach their exact confirmed endpoint after 40ms.
initialize();clock=100;run('applyDuelState({...duelSession.state,version:2,players:duelSession.state.players.map((t,i)=>i===0?{...t,x:400}:t)});');
clock=120;run('updateDuel(1/60);');assert.equal(run('player.x'),450,'Short blend is shared and linear');
clock=150;run('updateDuel(1/60);');assert.equal(run('player.x'),400,'Confirmed endpoint is reached exactly');
// Online projectiles must stop on a rendered tank instead of passing through it.
initialize();run(`
 enemies[0].x=600;enemies[0].y=400;duelSession.state.players[1].x=600;duelSession.state.players[1].y=400;
 duelSession.remoteFrom={x:600,y:400};duelSession.remoteTo={x:600,y:400};
 bullets=[{id:'1:0:1',shot:1,owner:player,x:570,y:400,vx:570,vy:0,life:2}];
 updateDuel(.033);
`);
assert.equal(run('bullets.length'),0,'A rendered tank consumes the bullet immediately');
assert.equal(run('enemies[0].hp'),100,'Health waits for confirmation instead of appearing to regenerate later');assert.equal(run('enemies[0].hp'),100,'Actual health remains server-owned');
assert(run('particles.length')>0,'Immediate damage particles');
const impactParticles=run('particles.length');
run(`applyDuelState({...duelSession.state,version:2,players:duelSession.state.players.map((t,i)=>i===1?{...t,hp:85}:i===0?{...t,shots:1}:t),bullets:[],impacts:[{seq:1,id:'1:hit:1',bulletId:'1:0:1',shot:1,owner:0,target:1,hpDamage:15,shieldDamage:0}]});`);
assert.equal(run('enemies[0].hp'),85,'Confirmed damage is not deducted twice');assert.equal(run('particles.length'),impactParticles,'Confirmed hit does not replay its particles');
// Shields absorb speculative feedback before health, including incoming shots.
initialize();run(`
 player.shield=45;
 bullets=[{id:'1:1:1',shot:1,owner:enemies[0],x:530,y:400,vx:-570,vy:0,life:2}];updateDuel(.033);
`);assert.equal(run('bullets.length'),0,'Incoming bullets collide with player');assert.equal(run('player.shield'),45,'Shield waits for confirmation');assert.equal(run('player.hp'),100);assert.equal(run('player.shield'),45,'Actual shield is server-owned');
const shieldParticles=run('particles.length');
run(`applyDuelState({...duelSession.state,version:2,players:duelSession.state.players.map((t,i)=>i===0?{...t,shield:30}:t),bullets:[],impacts:[{seq:1,id:'1:hit:1',bulletId:'1:1:1',shot:1,owner:1,target:0,hpDamage:0,shieldDamage:15}]});`);
assert.equal(run('player.shield'),30);assert.equal(run('particles.length'),shieldParticles,'No double shield hit');
run('applyDuelState({...duelSession.state,version:3});');assert.equal(run('particles.length'),shieldParticles,'Duplicate event ignored');assert.equal(run('duelSession.impactAck'),1,'Impact acknowledged');
// Prediction is rolled back if the authoritative projectile misses.
initialize();run(`
 enemies[0].x=600;enemies[0].y=400;duelSession.state.players[1].x=600;
 duelSession.remoteFrom={x:600,y:400};duelSession.remoteTo={x:600,y:400};
 bullets=[{shot:1,predicted:true,createdAt:0,owner:player,x:570,y:400,vx:570,vy:0,life:2}];updateDuel(.033);
`);assert.equal(run('enemies[0].hp'),100);
run(`applyDuelState({...duelSession.state,version:2,players:duelSession.state.players.map((t,i)=>i===0?{...t,shots:1}:t),bullets:[],impacts:[]});`);
assert.equal(run('enemies[0].hp'),100,'Server rejection leaves health unchanged');assert.equal(run('ended'),false,'Predicted damage never decides winner');
// Health-bar widths stay at the confirmed HP through feedback expiry.
initialize();run('enemies[0].hp=70;enemies[0].displayHp=20;rectangles.length=0;drawTankStatus(enemies[0]);');
assert(Math.abs(rectangles[2][2]-44*.7)<.0001,'Health bar ignores unconfirmed display values');
run('duelSession.pendingImpacts.set("unconfirmed",{owner:0,shot:1,target:1,expiresAt:1000});');clock=1500;
run('updateDuel(.033);rectangles.length=0;drawTankStatus(enemies[0]);');
assert.equal(run('enemies[0].hp'),70);assert(Math.abs(rectangles[2][2]-44*.7)<.0001,'Expiring feedback cannot refill health bar');
console.log('PASS: immediate visual impacts, confirmed-only health/shields, no apparent regeneration, no duplicate effects, stable projectiles, and authoritative outcomes.');
