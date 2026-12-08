'use strict';
const $ = id => document.getElementById(id);
const arena = $('arena'), ctx = arena.getContext('2d');
const swords = {
  Rapier: {damage:18, reach:108, arc:.24, wind:.16, recovery:.28, cost:13, friction:6, push:8},
  Sabre: {damage:26, reach:96, arc:.92, wind:.32, recovery:.46, cost:20, friction:13, push:17},
  Greatsword: {damage:40, reach:118, arc:.68, wind:.58, recovery:.82, cost:31, friction:23, push:30}
};
// Pulse timing is in seconds. Duty and vibration are percentages on the maze drive endpoint.
const effects = {
  hit: {duty:0, buzz:46, duration:.12},
  wounded: {duty:23, buzz:60, duration:.60, double:true},
  block: {duty:10, buzz:28, duration:.18},
  parry: {duty:5, buzz:55, duration:.30, double:true},
  clash: {duty:17, buzz:42, duration:.16}
};
const colors=['#7bd7f5','#ffc576'], names=['Blue','Gold'];
for(const id of ['s0','s1']) for(const name of Object.keys(swords)) $(id).add(new Option(name,name));
$('s1').value='Greatsword';
const cx=425, cy=285, radius=258;
let players=[], wins=[0,0], phase='ready', clock=0, lastHit=0, centerHold=0, holder=-1;
let spark=null, lastFrame=0, lastPoll=0, epoch=0;
function fighter(i){
  return {i,x:cx+(i?85:-85),y:cy,a:i?Math.PI:0,w:swords[$('s'+i).value],hp:100,energy:100,
    state:'free',since:clock,until:0,immune:0,fx:null,guard:false,riposte:0};
}
function resetField(){players=[fighter(0),fighter(1)];lastHit=clock;centerHold=0;holder=-1;spark=null}
function state(p,key,duration=0){p.state=key;p.since=clock;p.until=clock+duration}
function fx(p,key){p.fx={...effects[key],at:clock}}
function angleDiff(a,b){return Math.atan2(Math.sin(a-b),Math.cos(a-b))}
function confine(p){
  const dx=p.x-cx,dy=p.y-cy,d=Math.hypot(dx,dy);
  if(d>radius-15){p.x=cx+dx*(radius-15)/d;p.y=cy+dy*(radius-15)/d}
}
function move(p,dx,dy){
  if(!dx&&!dy)return;
  if(!['free','wind','guard'].includes(p.state))return;
  p.a=Math.atan2(dy,dx);
  if(p.state==='wind')return;
  const gain=p.state==='guard'?.32:.72;
  p.x+=dx*gain;p.y+=dy*gain;confine(p);
}
function input(p,kind){
  if(kind==='click' && p.state==='free' && p.energy>=p.w.cost){
    state(p,'wind');
  }else if(kind==='release' && p.state==='wind'){
    if(clock-p.since<p.w.wind){state(p,'free');return}
    p.energy-=p.w.cost;state(p,'swing',.16);
  }else if(kind==='guard'){
    p.guard=true;
    if(p.state==='wind'){p.energy=Math.max(0,p.energy-8);$('call').textContent=names[p.i]+' feints.'}
    if(['free','wind'].includes(p.state))state(p,'guard');
  }else if(kind==='unguard'){
    p.guard=false;if(p.state==='guard')state(p,'free');
  }
}
function threatens(p,q){
  const d=Math.hypot(q.x-p.x,q.y-p.y);
  return d<=p.w.reach+14 && Math.abs(angleDiff(Math.atan2(q.y-p.y,q.x-p.x),p.a))<=p.w.arc+Math.atan2(14,d);
}
function contact(p,q){
  const guarding=q.state==='guard' && Math.abs(angleDiff(Math.atan2(p.y-q.y,p.x-q.x),q.a))<1.3;
  let message;
  if(guarding && clock-q.since<.19){
    state(p,'recover',.76);fx(p,'parry');fx(q,'parry');q.riposte=clock+1.4;message=names[q.i]+' parries';
  }else if(guarding && !(p.w===swords.Greatsword && q.energy<45)){
    q.energy=Math.max(0,q.energy-p.w.cost);q.x+=Math.cos(p.a)*p.w.push;q.y+=Math.sin(p.a)*p.w.push;confine(q);
    state(p,'recover',p.w.recovery);fx(q,'block');fx(p,'block');message=names[q.i]+' blocks';
  }else{
    q.hp=Math.max(0,q.hp-p.w.damage);state(q,'stun',.6);q.immune=clock+1.0;
    state(p,'recover',p.w.recovery);fx(p,'hit');fx(q,'wounded');lastHit=clock;
    message=names[p.i]+(guarding?' breaks guard':p.riposte>clock?' lands a riposte':' hits')+' · '+p.w.damage+' damage';
  }
  spark={x:(p.x+q.x)/2,y:(p.y+q.y)/2,at:clock};$('call').textContent=message;
  if(q.hp===0){
    wins[p.i]++;phase='finish';document.exitPointerLock();controls();
    $('call').textContent=message+' · '+names[p.i]+(wins[p.i]===3?' wins the match!':' wins the round!');
  }
}
function step(dt){
  const [a,b]=players;
  for(const p of players){
    if(['recover','stun'].includes(p.state)&&clock>=p.until)state(p,p.guard?'guard':'free');
    if(p.state==='free')p.energy=Math.min(100,p.energy+dt*5);
  }
  const dx=b.x-a.x,dy=b.y-a.y,d=Math.hypot(dx,dy);
  if(d<32){const angle=Math.atan2(dy,dx),push=(32-d)/2;
    for(const p of players){const n=p.i?push:-push;p.x+=Math.cos(angle)*n;p.y+=Math.sin(angle)*n;confine(p)}
  }
  const strikes=players.map((p,i)=>p.state==='swing' && threatens(p,players[1-i]));
  if(strikes.every(Boolean)){
    for(const p of players){const other=players[1-p.i];state(p,'recover',p.w.recovery);
      p.x-=Math.cos(p.a)*other.w.push;p.y-=Math.sin(p.a)*other.w.push;confine(p);fx(p,'clash')}
    spark={x:(a.x+b.x)/2,y:(a.y+b.y)/2,at:clock};$('call').textContent='Blade clash!';
  }else for(const p of players){
    const q=players[1-p.i];if(strikes[p.i]&&clock>=q.immune)contact(p,q);
  }
  for(const p of players)if(p.state==='swing'&&clock>=p.until)state(p,'recover',p.w.recovery);
  const inside=players.filter(p=>Math.hypot(p.x-cx,p.y-cy)<44);
  const next=clock-lastHit>=6 && inside.length===1?inside[0].i:-1;
  if(next!==holder||next<0)centerHold=0;
  holder=next;if(holder>=0 && (centerHold+=dt)>=1){
    players[holder].energy=Math.min(100,players[holder].energy+35);lastHit=clock;centerHold=0;
    $('call').textContent=names[holder]+' claims center · stamina restored';
  }
}
function circle(x,y,r,color,fill=false,end=Math.PI*2){
  ctx.beginPath();ctx.arc(x,y,r,-Math.PI/2,end-Math.PI/2);if(fill){ctx.fillStyle=color;ctx.fill()}else{ctx.strokeStyle=color;ctx.stroke()}
}
function paint(){
  ctx.clearRect(0,0,850,570);ctx.lineWidth=3;circle(cx,cy,radius,'#23353e',true);circle(cx,cy,radius,'#978769');
  ctx.lineWidth=1;for(const r of [90,165,238])circle(cx,cy,r,'#394b51');
  ctx.lineWidth=3;circle(cx,cy,44,clock-lastHit>=6?'#ffdb85':'#44565a');if(centerHold)circle(cx,cy,49,'#fff',false,Math.PI*2*centerHold);
  for(const p of players){
    const color=colors[p.i];ctx.save();ctx.translate(p.x,p.y);ctx.rotate(p.a);
    if(p.state==='wind'||p.state==='swing'){
      ctx.beginPath();ctx.moveTo(0,0);ctx.arc(0,0,p.w.reach,-p.w.arc,p.w.arc);ctx.closePath();
      ctx.fillStyle=color+(p.state==='swing'?'aa':clock-p.since>=p.w.wind?'55':'22');ctx.fill();
    }
    ctx.lineWidth=5;ctx.strokeStyle=color;ctx.beginPath();ctx.moveTo(10,0);ctx.lineTo(p.state==='swing'?p.w.reach:36,0);ctx.stroke();
    if(p.state==='guard'){ctx.beginPath();ctx.arc(0,0,25,-1.3,1.3);ctx.stroke()}
    ctx.restore();circle(p.x,p.y,14,color,true);
    if(p.state==='stun'){ctx.lineWidth=4;circle(p.x,p.y,22,'#ff9682',false,Math.PI*2*Math.max(0,p.until-clock)/.6)}
    ctx.fillStyle='#09161b';ctx.fillRect(p.x-23,p.y-35,46,8);
    ctx.fillStyle=color;ctx.fillRect(p.x-23,p.y-35,46*p.hp/100,4);
    ctx.fillStyle='#b6cdab';ctx.fillRect(p.x-23,p.y-30,46*p.energy/100,3);
    $(p.i?'gold':'blue').textContent=names[p.i]+' · '+wins[p.i]+' wins · '+p.hp+' HP';
  }
  if(spark&&clock-spark.at<.22){ctx.lineWidth=3;circle(spark.x,spark.y,6+100*(clock-spark.at),'#fff1bc')}
}
function drive(p){
  const effect=p.fx,age=effect?clock-effect.at:Infinity;
  if(effect&&age<effect.duration){
    const pulse=!effect.double||age<.09||(age>=.16&&age<.26);
    return [Math.round(effect.duty*(1-age/effect.duration)),pulse?effect.buzz:0];
  }
  return [p.state==='wind'?Math.round(p.w.friction*Math.min(1,(clock-p.since)/p.w.wind)):0,0];
}
function controls(){
  const playing=phase==='play'||phase==='finish', paused=phase==='paused';
  $('start').disabled=playing;$('start').textContent=playing?'Round in progress':paused?'Resume round':wins.includes(3)?'Rematch':phase==='result'?'Next round':'Start round';
  for(const id of ['s0','s1'])$(id).disabled=playing||paused;
}
function stopBoards(){for(const p of players)post(playerPath('stop',p.i)).catch(()=>{})}
function pause(){
  if(phase!=='play')return;
  phase='paused';epoch++;for(const p of players){if(['wind','guard','swing'].includes(p.state))state(p,'free');p.guard=false;p.fx=null}
  stopBoards();if(document.pointerLockElement===arena)document.exitPointerLock();
  controls();$('notice').textContent='Round paused.';
}
async function capture(){
  try{await arena.requestPointerLock()}catch{$('notice').textContent='Cursor capture failed. Click to try again.'}
}
$('start').onclick=capture;
document.addEventListener('pointerlockchange',async()=>{
  if(document.pointerLockElement!==arena){pause();return}
  const token=++epoch;
  try{
    const packet=await post('/players/input/reset');
    if(epoch!==token||document.pointerLockElement!==arena)return;
    if(!packet.players.every(Boolean))throw Error('Assign both mice in Multiplayer Setup first.');
    if(phase!=='paused'){if(wins.includes(3))wins=[0,0];resetField();$('call').textContent='Round '+(wins[0]+wins[1]+1)+' · Duel!'}
    phase='play';controls();$('notice').textContent='Esc to pause.';poll(token);
  }catch(e){document.exitPointerLock();$('notice').textContent=e.message}
});
async function poll(token){
  try{
    while(epoch===token && phase==='play'){
      const packet=await post('/players/input');
      if(epoch!==token||phase!=='play')break;
      if(!packet.fresh)throw Error('Mouse input interrupted. Resume to recapture both mice.');
      if(!packet.players.every(Boolean))throw Error('Mouse disconnected. Pair both mice to resume.');
      const delta=players.map(()=>[0,0]);
      function flush(i){move(players[i],...delta[i]);delta[i]=[0,0]}
      for(const [i,kind,value] of packet.events){
        if(kind==='x'||kind==='y')delta[i][kind==='x'?0:1]+=value;
        else{flush(i);input(players[i],kind)}
      }
      players.forEach(p=>flush(p.i));
      if(performance.now()-lastPoll>=45){
        lastPoll=performance.now();
        await Promise.all(players.map(p=>post(playerPath('drive/'+drive(p).join('/'),p.i))));
      }
      await new Promise(resolve=>setTimeout(resolve,12));
    }
  }catch(e){if(epoch===token){pause();$('notice').textContent=e.message}}
}
arena.oncontextmenu=e=>e.preventDefault();
window.addEventListener('blur',pause);window.addEventListener('pagehide',()=>{pause();stopBoards()});
async function finishRound(token){
  const until=performance.now()+effects.wounded.duration*1000;
  try{
    while(epoch===token && performance.now()<until && !document.hidden){
      await Promise.all(players.map(p=>post(playerPath('drive/'+drive(p).join('/'),p.i))));
      await new Promise(resolve=>setTimeout(resolve,45));
    }
  }catch{$('notice').textContent='Board feedback interrupted.'}
  finally{stopBoards();phase='result';controls()}
}
resetField();controls();
function frame(now){
  const dt=Math.min(.04,(now-lastFrame)/1000);lastFrame=now;
  if(phase==='play'){
    clock+=dt;step(dt);
    if(phase==='finish')finishRound(++epoch);
  }else if(phase==='finish')clock+=dt;
  paint();requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
