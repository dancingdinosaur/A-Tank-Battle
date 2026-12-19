import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
let clock=0;
const noop=()=>{},pen=new Proxy({},{get:()=>noop,set:()=>true}),elements={};
const html=readFileSync(new URL('../../index.html',import.meta.url),'utf8');
const document={hidden:false,activeElement:null,body:{classList:{toggle:noop}},addEventListener:noop,getElementById:id=>{assert(elements[id],'Missing ID '+id);return elements[id];}};
for(const match of html.matchAll(/id="([^"]+)"/g))elements[match[1]]={hidden:false,disabled:false,value:'',width:1200,height:800,textContent:'',focus:noop,setAttribute:noop,addEventListener:noop,getContext:()=>pen};
const context=vm.createContext({console,document,window:{addEventListener:noop},navigator:{},localStorage:{getItem:()=>null,setItem:noop},performance:{now:()=>clock},requestAnimationFrame:noop,AbortController,setTimeout:noop,clearTimeout:noop,fetch:()=>{throw new Error('No network expected in prediction test');}});
for(const file of ['online.js','game.js'])vm.runInContext(readFileSync(new URL('../../'+file,import.meta.url),'utf8'),context);
const run=code=>vm.runInContext(code,context);
function initialize(){clock=0;run(`{
 finishTutorial();mode='duel';renderScreen('game');
 const mine={...makePlayer('standard'),x:500,y:400,ammo:10,shots:0,cooldown:0};
 const rival={...makeEnemy('standard',1000,400,1),ammo:10,shots:0};
 const initial={phase:'active',round:1,self:0,version:1,ack:1,countdown:0,players:[mine,rival],walls:[],motion:[{x:225,y:0},{x:0,y:0}],bullets:[],pickups:[]};
 duelSession={code:'TEST23',token:'test',self:0,seq:1,state:initial,version:-1,lastReceived:0,rtt:100,inFlight:true,previous:null,predictedShots:0,shotCooldown:0,visualFireQueued:false};
 ended=false;particles=[];bullets=[];enemies=[];keys.clear();mouse.down=false;applyDuelState(initial);
}`);}
initialize();
// A delayed snapshot must not reverse movement while the player holds right.
run('duelSession.state.players[0].x=400;keys.add("KeyD");');const before=run('player.x');run('updateDuel(1/60);');assert(run('player.x')>=before,'Server corrections must not yank a moving tank backward');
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
// Large idle corrections are rate-limited, rather than jumping on one frame.
initialize();run('duelSession.state.players[0].x=400;duelSession.inFlight=false;duelSession.lastSend=performance.now();updateDuel(1/60);');
assert(Math.abs(run('player.x')-500)<=225*.6/60+.001,'Idle correction is smooth and bounded');
console.log('PASS: no backward input yanks, no resurrected confirmed/predicted bullets, independent opponent shots, round reset, bounded opponent interpolation, smooth idle corrections.');
