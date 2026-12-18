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
host.run('goBack();');await settle();assert.equal(host.run('duelSession'),null);assert.equal(host.run('currentScreen'),'tanks');
await guest.run('pollDuel(duelSession)');assert.equal(guest.run('ended'),true);assert.equal(guest.run('duelSession.state.reason'),'left');assert.equal(guest.elements['play-again'].disabled,true);
guest.run('goBack();showHome();setMode("practice");selectMap("open");startGame();update(.02);draw();');assert.equal(guest.run('targets.length'),5);assert.equal(guest.elements['score-label'].textContent,'SCORE');assert.equal(guest.elements['play-again'].disabled,false);
await settle();Date.now=originalNow;db.close();console.log('PASS: two independent browser clients, offline isolation, host map/tank setup, code display, guest tank selection, countdown, full-room rejection, synchronized movement, snapshot ordering, leave/disconnect UI, offline return.');
