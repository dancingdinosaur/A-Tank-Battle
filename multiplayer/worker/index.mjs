import { DUEL_TYPES, checkDuelMap, newDuel, makeDuelTank, advanceDuel, cleanInput } from './simulation.mjs';
const CORS={'Access-Control-Allow-Origin':'https://dancingdinosaur.github.io','Access-Control-Allow-Headers':'Content-Type, X-Room-Token','Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store','Access-Control-Max-Age':'86400'};
function reply(data,status=200){return Response.json(data,{status,headers:CORS});}
function snapshot(s,index,now,compact=false,impactAck=0,impactRound=0,collectionAck=0,wallRevision=0){
 const motion=s.players.map((tank,i)=>{
  if(!tank||s.phase!=='active'||now<s.startAt||now-s.lastSeen[i]>=600)return {x:0,y:0};
  const input=s.inputs[i],length=Math.hypot(input.x||0,input.y||0)||1,speed=DUEL_TYPES[tank.type].speed;
  return {x:(input.x||0)/length*speed,y:(input.y||0)/length*speed};
 });
 return {phase:s.phase,round:s.round||1,collections:(s.collections||[]).filter(event=>impactRound!==(s.round||1)||event.seq>collectionAck),impacts:(s.impacts||[]).filter(event=>impactRound!==(s.round||1)||event.seq>impactAck),players:s.players,bombardment:s.bombardment,wallRevision:s.wallRevision||0,...(compact&&(s.wallRevision||0)===wallRevision?{}:{walls:s.walls}),motion,ack:s.seq[index],bullets:s.bullets,pickups:s.pickups,winner:s.winner,reason:s.reason,self:index,countdown:Math.max(0,(s.startAt-now)/1000),serverTime:now};
}
export default {async fetch(request,env){
 if(request.method==='OPTIONS')return new Response(null,{headers:CORS});
 const path=new URL(request.url).pathname;
 if(request.method==='GET'&&path==='/')return reply({service:'Tank Battle Arena 1v1',status:'ready'});
 if(request.method!=='POST'||!['/rooms','/join','/sync','/leave','/rematch'].includes(path))return reply({error:'Not found.'},404);
 try{
  const raw=await request.text();if(raw.length>24000)return reply({error:'Request too large.'},413);
  const body=JSON.parse(raw),now=Date.now();
  if(path==='/rooms'){
   if(!Object.hasOwn(DUEL_TYPES,body.type)||!checkDuelMap(body.walls))return reply({error:'Choose a valid tank and playable map.'},400);
   await env.DB.prepare('DELETE FROM rooms WHERE expires < ?').bind(now).run();
   const count=await env.DB.prepare('SELECT COUNT(*) AS total FROM rooms').first();
   if(count.total>=200)return reply({error:'Server is busy. Please try again later.'},503);
   for(let attempt=0;attempt<5;attempt++){
    const code=Array.from(crypto.getRandomValues(new Uint8Array(6)),n=>'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[n%32]).join('');
    const token=crypto.randomUUID(),s=newDuel(body.walls,body.type,now);
    const result=await env.DB.prepare('INSERT OR IGNORE INTO rooms (code, state, host_token, guest_token, version, expires) VALUES (?, ?, ?, NULL, 0, ?)').bind(code,JSON.stringify(s),token,s.expires).run();
    if(result.meta.changes)return reply({code,token,version:0,...snapshot(s,0,now)},201);
   }
   return reply({error:'Could not create a room. Try again.'},503);
  }
  if(typeof body.code!=='string'||! /^[A-Z2-9]{6}$/.test(body.code))return reply({error:'Enter a six-character room code.'},400);
  const token=request.headers.get('X-Room-Token');
  for(let attempt=0;attempt<6;attempt++){
   const row=await env.DB.prepare('SELECT * FROM rooms WHERE code = ?').bind(body.code).first();
   if(!row||row.expires<now)return reply({error:'Room not found or expired. Ask your friend for a new code.'},404);
   const s=JSON.parse(row.state);let index=row.host_token===token?0:row.guest_token&&row.guest_token===token?1:-1,guestToken=row.guest_token;
   advanceDuel(s,now);
   if(path==='/join'){
    if(s.phase!=='waiting'||guestToken)return reply({error:'That room already has two players or has ended.'},409);
    if(now-s.lastSeen[0]>15000)return reply({error:'The host is no longer in this room.'},410);
    if(!Object.hasOwn(DUEL_TYPES,body.type))return reply({error:'Choose a valid tank.'},400);
    guestToken=crypto.randomUUID();index=1;s.players[1]=makeDuelTank(body.type,s.spawn.x,s.spawn.y);s.players[1].angle=Math.PI;
    s.phase='active';s.startAt=now+3000;s.lastTick=now;s.lastSeen[1]=now;
   }else{
    if(index<0)return reply({error:'This room session is not valid. Join again.'},403);
    if(path==='/leave'){
     s.phase='ended';s.winner=s.players[1-index]?1-index:null;s.reason='left';
    }else if(path==='/rematch'){
     if(s.phase!=='ended')return reply({error:'Finish this round first.'},409);
     s.rematch=s.rematch||[false,false];s.rematch[index]=true;
     if(s.rematch.every(Boolean)){
      const next=newDuel(s.initialWalls||s.walls,s.players[0].type,now);next.players[1]=makeDuelTank(s.players[1].type,next.spawn.x,next.spawn.y);
      next.phase='active';next.round=(s.round||1)+1;next.startAt=now+3000;next.lastSeen=[...s.lastSeen];next.rematch=[false,false];Object.assign(s,next);
     }
    }else{
     const seq=body.seq;
     if(Number.isSafeInteger(seq)&&seq>s.seq[index]){
      s.inputs[index]=cleanInput(body.input);s.seq[index]=seq;
      s.firePress ||= [0,0];s.queuedFire ||= [false,false];
      if(Number.isSafeInteger(body.firePress)&&body.firePress>s.firePress[index]){
       s.firePress[index]=body.firePress;
       if(now>=s.startAt)s.queuedFire[index]=true;
      }
     }
    }
    s.lastSeen[index]=now;
   }
   const result=await env.DB.prepare('UPDATE rooms SET state = ?, guest_token = ?, version = version + 1 WHERE code = ? AND version = ?').bind(JSON.stringify(s),guestToken,body.code,row.version).run();
   if(result.meta.changes)return reply({code:body.code,version:row.version+1,...(path==='/join'?{token:guestToken}:{}),...snapshot(s,index,now,path==='/sync'&&body.compact===true,Number.isSafeInteger(body.impactAck)?body.impactAck:0,body.round,Number.isSafeInteger(body.collectionAck)?body.collectionAck:0,Number.isSafeInteger(body.wallRevision)?body.wallRevision:0)});
  }
  return reply({error:'Room is busy. Retrying…'},503);
 }catch(error){console.error('Duel request failed:',error?.message);return reply({error:'The room server could not complete this request.'},500);}
}};
