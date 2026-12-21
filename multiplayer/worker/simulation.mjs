// Shared, server-owned duel rules. Clients send controls, never positions or damage.
export const DUEL_TYPES = {
  standard: { hp: 100, speed: 225, delay: 0.28 },
  scout: { hp: 60, speed: 315, delay: 0.28 },
  heavy: { hp: 180, speed: 146.25, delay: 0.35 }
};
export function openAt(x, y, walls, radius = 23) {
  return x >= radius && y >= radius && x <= 1200 - radius && y <= 800 - radius && !walls.some(w => {
    const nx = Math.max(w.x, Math.min(x, w.x + w.w)), ny = Math.max(w.y, Math.min(y, w.y + w.h));
    return (x - nx) ** 2 + (y - ny) ** 2 < radius ** 2;
  });
}
export function checkDuelMap(walls) {
  if (!Array.isArray(walls) || walls.length > 150 || walls.some(w => !w ||
    ![w.x,w.y,w.w,w.h].every(Number.isFinite) || w.w <= 0 || w.h <= 0 || w.x < 0 || w.y < 0 || w.x+w.w > 1200 || w.y+w.h > 800)) return false;
  return openAt(135,400,walls,26) && reachableSpots(walls).length >= 480;
}
function reachableSpots(walls) {
  const start = {x:130,y:410}, queue=[start], seen=new Set(['130,410']);
  if(!openAt(start.x,start.y,walls,26))return [];
  for(let i=0;i<queue.length;i++)for(const [dx,dy] of [[20,0],[-20,0],[0,20],[0,-20]]){
    const x=queue[i].x+dx,y=queue[i].y+dy,key=`${x},${y}`;
    if(!seen.has(key)&&openAt(x,y,walls,26)){seen.add(key);queue.push({x,y});}
  }
  return queue;
}
export function makeDuelTank(type, x, y) {
  const stats=DUEL_TYPES[type];
  return {type,x,y,hp:stats.hp,maxHp:stats.hp,shield:0,infiniteAmmo:0,invisible:0,abilityCooldown:0,lastAbilityPress:0,angle:0,bodyAngle:0,ammo:10,ammoTimer:0,cooldown:0,shots:0};
}
export function newDuel(walls, type, now) {
  const spots=reachableSpots(walls).filter(p=>Math.hypot(p.x-135,p.y-400)>=600);
  if(!spots.length)throw new Error('Map needs more space for two starting tanks.');
  const spawn=spots[Math.floor(Math.random()*spots.length)];
  return {phase:'waiting',round:1,impactSeq:0,impacts:[],collectionSeq:0,collections:[],pickupSeq:0,initialWalls:walls.map(({x,y,w,h})=>({x,y,w,h})),wallRevision:0,bombardment:{timer:27,warning:0,tiles:[],lastTiles:[],blast:0,seq:0},firePress:[0,0],queuedFire:[false,false],walls,players:[makeDuelTank(type,135,400),null],spawn,bullets:[],pickups:[],pickupTimer:18,lastTick:now,startAt:0,winner:null,reason:'',lastSeen:[now,0],inputs:[{},{}],seq:[-1,-1],expires:now+3600000};
}
// Split a struck rectangle on the 80px wall grid; each section owns its hit count.
function damageWallTiles(layout, tiles) {
  const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  let changed = false;
  const walls = layout.flatMap(wall => {
    if (!tiles.some(tile => overlaps(wall, tile))) return [wall];
    changed = true;
    const pieces = [];
    for (let y = Math.floor(wall.y / 80) * 80; y < wall.y + wall.h; y += 80) {
      for (let x = Math.floor(wall.x / 80) * 80; x < wall.x + wall.w; x += 80) {
        const left = Math.max(x, wall.x), top = Math.max(y, wall.y);
        const piece = {x: left, y: top, w: Math.min(x + 80, wall.x + wall.w) - left, h: Math.min(y + 80, wall.y + wall.h) - top};
        piece.bombHits = (wall.bombHits || 0) + Number(tiles.some(tile => overlaps(piece, tile)));
        if (piece.bombHits < 3) pieces.push(piece);
      }
    }
    return pieces;
  });
  return {walls, changed};
}
// Server alone chooses bomb tiles, applies damage, and destroys wall sections.
export function advanceBombardment(s,dt) {
  const b = s.bombardment ||= {timer:27,warning:0,tiles:[],lastTiles:[],blast:0,seq:0};
  b.blast=Math.max(0,b.blast-dt); b.timer-=dt;
  if(b.warning>0){
    b.warning=Math.max(0,b.warning-dt);
    if(b.warning>1e-8)return;
    b.warning=0;b.lastTiles=b.tiles;b.tiles=[];b.blast=0.5;b.seq++;
    for(const tank of s.players){
      if(tank.hp<=0 || !b.lastTiles.some(t=>tank.x>=t.x&&tank.x<t.x+80&&tank.y>=t.y&&tank.y<t.y+80))continue;
      const absorbed=Math.min(tank.shield,30);tank.shield-=absorbed;tank.hp=Math.max(0,tank.hp-(30-absorbed));
    }
    const damage = damageWallTiles(s.walls, b.lastTiles);
    s.walls = damage.walls;
    if(damage.changed)s.wallRevision=(s.wallRevision||0)+1;
  }else if(b.timer<=1e-8){
    const tiles=Array.from({length:150},(_,i)=>({x:i%15*80,y:Math.floor(i/15)*80,w:80,h:80}));
    for(let i=tiles.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[tiles[i],tiles[j]]=[tiles[j],tiles[i]];}
    b.tiles=tiles.slice(0,15);b.warning=3;b.timer+=30;
  }
}
function stepDuel(s,dt,now){
  for(let i=0;i<2;i++){
    const tank=s.players[i], other=s.players[1-i], input=now-s.lastSeen[i]<600?s.inputs[i]:{};
    tank.invisible=Math.max(0,(tank.invisible||0)-dt);
    tank.abilityCooldown=Math.max(0,(tank.abilityCooldown||0)-dt);
    // A monotonic press counter preserves short taps and prevents held-key reactivation.
    if((input.abilityPress||0)>(tank.lastAbilityPress||0)){
      tank.lastAbilityPress=input.abilityPress;
      if(tank.abilityCooldown<=0){tank.invisible=10;tank.abilityCooldown=75;}
    }
    tank.cooldown-=dt;tank.infiniteAmmo=Math.max(0,tank.infiniteAmmo-dt);tank.ammoTimer+=dt;
    while(tank.ammoTimer>=1){tank.ammo++;tank.ammoTimer-=1;}
    const x=input.x||0,y=input.y||0,len=Math.hypot(x,y)||1,speed=DUEL_TYPES[tank.type].speed;
    const can=(nx,ny)=>openAt(nx,ny,s.walls)&&Math.hypot(nx-other.x,ny-other.y)>=46;
    if(can(tank.x+x/len*speed*dt,tank.y))tank.x+=x/len*speed*dt;
    if(can(tank.x,tank.y+y/len*speed*dt))tank.y+=y/len*speed*dt;
    if(x||y)tank.bodyAngle=Math.atan2(y,x);
    if(Number.isFinite(input.angle))tank.angle=input.angle;
    const tapped=s.queuedFire?.[i]===true;
    if(s.queuedFire)s.queuedFire[i]=false;
    if((input.fire||tapped)&&tank.cooldown<=0&&(tank.ammo>0||tank.infiniteAmmo>0)){
      if(tank.infiniteAmmo<=0)tank.ammo--;
      tank.shots=(tank.shots||0)+1;
      s.bullets.push({id:`${s.round||1}:${i}:${tank.shots}`,shot:tank.shots,x:tank.x,y:tank.y,vx:Math.cos(tank.angle)*570,vy:Math.sin(tank.angle)*570,owner:i,life:3});
      tank.cooldown=DUEL_TYPES[tank.type].delay;
    }
  }
  advanceBombardment(s,dt);
  for(const b of s.bullets){
    b.life-=dt;const steps=Math.ceil(570*dt/4);
    for(let k=0;k<steps&&b.life>0;k++){
      b.x+=b.vx*dt/steps;b.y+=b.vy*dt/steps;
      if(!openAt(b.x,b.y,s.walls,4)){b.life=0;break;}
      const target=s.players[1-b.owner];
      if(Math.hypot(b.x-target.x,b.y-target.y)<27){
        const absorbed=Math.min(15,target.shield),damage=Math.min(target.hp,15-absorbed);
        target.shield-=absorbed;target.hp=Math.max(0,target.hp-damage);b.life=0;
        s.impactSeq=(s.impactSeq||0)+1;s.impacts ||= [];
        s.impacts.push({seq:s.impactSeq,id:`${s.round||1}:hit:${s.impactSeq}`,bulletId:b.id,shot:b.shot,owner:b.owner,target:1-b.owner,hpDamage:damage,shieldDamage:absorbed});
        if(s.impacts.length>64)s.impacts.shift();
      }
    }
  }
  s.bullets=s.bullets.filter(b=>b.life>0);
  for(let i=0;i<2;i++)if(s.players[i].hp===0){s.phase='ended';s.winner=s.players[1-i].hp===0?null:1-i;s.reason='destroyed';return;}
  s.pickupTimer-=dt;
  if(s.pickupTimer<=0){
    s.pickupTimer=18;
    if(s.pickups.length<3){
      const spots=reachableSpots(s.walls).filter(p=>s.players.every(t=>Math.hypot(t.x-p.x,t.y-p.y)>80)&&s.pickups.every(t=>Math.hypot(t.x-p.x,t.y-p.y)>80));
      if(spots.length){s.pickupSeq=(s.pickupSeq||0)+1;s.pickups.push({id:`${s.round||1}:pickup:${s.pickupSeq}`,...spots[Math.floor(Math.random()*spots.length)],type:['health','shield','infiniteAmmo'][Math.floor(Math.random()*3)],life:20});}
    }
  }
  for(const pickup of s.pickups){
    pickup.life-=dt;if(pickup.life<=0)continue;
    const tanks=s.players.map((tank,index)=>({tank,index,d:Math.hypot(tank.x-pickup.x,tank.y-pickup.y)})).filter(t=>t.d<41).sort((a,b)=>a.d-b.d);
    if(tanks.length){
      const tank=tanks[0].tank;
      if(pickup.type==='health')tank.hp=Math.min(tank.maxHp,tank.hp+30);
      if(pickup.type==='shield')tank.shield=45;
      if(pickup.type==='infiniteAmmo')tank.infiniteAmmo=8;
      s.collectionSeq=(s.collectionSeq||0)+1;s.collections ||= [];
      s.collections.push({seq:s.collectionSeq,id:`${s.round||1}:collection:${s.collectionSeq}`,pickupId:pickup.id||`${pickup.type}:${pickup.x}:${pickup.y}`,player:tanks[0].index,type:pickup.type});
      if(s.collections.length>32)s.collections.shift();
      pickup.life=0;
    }
  }
  s.pickups=s.pickups.filter(p=>p.life>0);
}
export function advanceDuel(s,now){
  if(s.phase!=='active'){s.lastTick=now;return;}
  for(let i=0;i<2;i++)if(now-s.lastSeen[i]>15000){s.phase='ended';s.winner=now-s.lastSeen[1-i]>15000?null:1-i;s.reason='disconnected';return;}
  // Catch up ordinary high-latency polls instead of silently losing simulation time.
  let remaining=Math.min(1,Math.max(0,(now-Math.max(s.lastTick,s.startAt))/1000));
  let simulatedAt=now-remaining*1000;
  while(remaining>0&&s.phase==='active'){
    const dt=Math.min(1/60,remaining);simulatedAt+=dt*1000;
    stepDuel(s,dt,simulatedAt);remaining-=dt;
  }
  s.lastTick=now;
}
export function cleanInput(input){
  return {abilityPress:Number.isSafeInteger(input?.abilityPress)&&input.abilityPress>=0?input.abilityPress:0,x:Number.isFinite(input?.x)?Math.max(-1,Math.min(1,input.x)):0,y:Number.isFinite(input?.y)?Math.max(-1,Math.min(1,input.y)):0,angle:Number.isFinite(input?.angle)?input.angle%(Math.PI*2):0,fire:input?.fire===true};
}
