import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {advanceBombardment,advanceDuel,newDuel,makeDuelTank} from '../worker/simulation.mjs';
const s=newDuel([], 'standard', 0);
s.players[1]=makeDuelTank('heavy',1000,400);
const advance=seconds=>{for(let i=0;i<Math.round(seconds*60);i++)advanceBombardment(s,1/60);};
advance(26.9);assert.equal(s.bombardment.tiles.length,0);
advance(.1);assert.equal(s.bombardment.tiles.length,15);assert.equal(s.bombardment.warning,3);
assert.equal(new Set(s.bombardment.tiles.map(t=>`${t.x},${t.y}`)).size,15);
assert(s.bombardment.tiles.every(t=>t.x>=0&&t.x<1200&&t.y>=0&&t.y<800&&t.x%80===0&&t.y%80===0));
s.bombardment.tiles=[{x:80,y:320,w:80,h:80},{x:160,y:320,w:80,h:80}];
s.players[0].x=140;s.players[0].y=350;s.players[0].shield=15;s.players[0].invisible=10;
s.walls=[{x:80,y:320,w:160,h:80}];
advance(2.9);assert.equal(s.players[0].hp,100,'No damage before warning expires');assert.equal(s.walls[0].bombHits,undefined);
advance(.1);assert.equal(s.players[0].hp,85);assert.equal(s.players[0].shield,0);assert.equal(s.players[1].hp,180);
assert.equal(s.walls[0].bombHits,1,'Two marked tiles count as one hit on a large wall');assert.equal(s.wallRevision,1);
assert.equal(s.bombardment.seq,1);assert.equal(s.bombardment.tiles.length,0);
advance(.1);assert.equal(s.players[0].hp,85,'A blast does not repeat damage every frame');
advance(26.9);assert.equal(s.bombardment.warning,3,'Second warning starts at 57 seconds');
advance(3);assert.equal(s.bombardment.seq,2,'Second strike occurs at 60 seconds');
function forceStrike(){s.bombardment.tiles=[{x:80,y:320,w:80,h:80}];s.bombardment.warning=.01;advanceBombardment(s,.02);}
forceStrike();assert.equal(s.walls[0].bombHits,2);forceStrike();assert.equal(s.walls.length,0);
assert.deepEqual(s.initialWalls,[],'Round template is independent of damaged walls');
// Bombs can end an authoritative duel with a draw if both tanks are destroyed.
const draw=newDuel([], 'standard', 0);draw.players[1]=makeDuelTank('standard',1000,400);draw.players.forEach(t=>t.hp=15);
draw.phase='active';draw.startAt=0;draw.lastSeen=[20,20];draw.bombardment.warning=.001;
draw.bombardment.tiles=draw.players.map(t=>({x:Math.floor(t.x/80)*80,y:Math.floor(t.y/80)*80,w:80,h:80}));
advanceDuel(draw,20);assert.equal(draw.phase,'ended');assert.equal(draw.winner,null);
// Browser-side bombing uses the same rules and pauses in menus/practice.
const noop=()=>{},rects=[],texts=[],pen=new Proxy({}, {get:(_,key)=>key==='fillRect'?(...args)=>rects.push(args):key==='fillText'?(...args)=>texts.push(args):noop,set:()=>true});
const html=readFileSync(new URL('../../index.html',import.meta.url),'utf8'),elements={};
const document={hidden:false,activeElement:null,body:{classList:{toggle:noop}},addEventListener:noop,getElementById:id=>elements[id]};
for(const [,id]of html.matchAll(/id="([^"]+)"/g))elements[id]={hidden:false,disabled:false,width:1200,height:800,textContent:'',focus(){document.activeElement=this;},setAttribute:noop,addEventListener:noop,getContext:()=>pen};
const context=vm.createContext({console,document,window:{addEventListener:noop},navigator:{},localStorage:{getItem:()=>null,setItem:noop},performance:{now:()=>1000},requestAnimationFrame:noop,AbortController,setTimeout:noop,clearTimeout:noop});
for(const name of ['online.js','game.js'])vm.runInContext(readFileSync(new URL('../../'+name,import.meta.url),'utf8'),context);
const run=code=>vm.runInContext(code,context);
run('finishTutorial();setMode("battle");selectMap("open");startGame();bombardment.warning=1;bombardment.tiles=[{x:80,y:320,w:80,h:80}];draw();');
assert(texts.some(t=>t[0]==='!'));assert(rects.some(r=>r[0]===80&&r[1]===320&&r[2]===80&&r[3]===80));
run('player.x=135;player.y=400;updateBombardment(1);');assert.equal(run('player.hp'),100,'Leaving the marked tile avoids damage');
run('walls=[{x:80,y:320,w:80,h:80}];player.x=135;player.y=350;player.shield=15;player.invisible=10;');
for(let i=1;i<=3;i++){
 run('bombardment.tiles=[{x:80,y:320,w:80,h:80}];bombardment.warning=.01;updateBombardment(.02);');
 assert.equal(run('walls.length'),i===3?0:1);
 if(i===1)assert.equal(run('player.hp'),85);
}
run('restart();');assert.equal(run('bombardment.timer'),27);assert.equal(run('bombardment.seq'),0);
run('bombardment.timer=5;showHome();update(1);');assert.equal(run('bombardment.timer'),5,'Offline menus pause bombing');
run('setMode("practice");selectMap("open");startGame();update(.1);');assert.equal(run('bombardment.timer'),27,'No bombing in target practice');
console.log('PASS: 15 unique tiles, 3-second warning, 30-second spacing, damage/shields/cloak, escape, one hit per strike, three-hit walls, duel draw, warning rendering, reset and pauses.');
