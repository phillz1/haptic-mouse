'use strict';
const byId = id => document.getElementById(id);
const canvas = byId('surface');
const ctx = canvas.getContext('2d', {alpha:false});
const main = document.querySelector('main');
const header = document.querySelector('header');
const footer = document.querySelector('footer');
const dot = byId('terrain-dot');
const cursorMode = byId('cursor-mode');
const slowCursorGain = .3;
const cursorResponse = .023;
const sections = [...document.querySelectorAll('main section')];
const nav = document.querySelector('nav');
for (const [i, section] of sections.entries()) {
  const link = document.createElement('a');
  link.href = '#' + section.id;
  link.textContent = surfaceNames[i];
  link.style.setProperty('--swatch', swatches[i]);
  nav.append(link);
}

const bridge = location.origin === 'http://127.0.0.1:57937';
let duty = 0, ready = false, lastPulse = -Infinity;
let cueInFlight = false;
let hoverY = null;
let coil, fieldContact = null, buzz = 0;
let nextCrack = Infinity, secondCrack = Infinity, nextStrike = Infinity;
let lastDischarge = -Infinity, largeDischarge = false;

function resetDischarges() {
  nextCrack=secondCrack=nextStrike=Infinity;
  lastDischarge=-Infinity;
}
let cursorTarget = null, cursorPosition = null;
let previous = null, lastStroke = -Infinity, jellyArmed = false;
const panel = byId('panel');
byId('inspect').onclick = () => {
  panel.hidden = !panel.hidden;
  byId('inspect').setAttribute('aria-expanded', String(!panel.hidden));
};
if (location.protocol === 'file:') byId('home').hidden = true;

async function poll() {
  if (document.hasFocus() && !document.hidden) {
    try {
      const response = await fetch('/terrain/drive/' + duty + '/' + buzz, {method:'POST'});
      if (!response.ok) throw Error('Disconnected');
      ready = (await response.json()).ready;
    } catch { ready = false; }
    byId('connection').textContent = ready ? 'Mouse connected' : 'Hardware feedback offline';
    byId('connect').hidden = ready;
  }
  setTimeout(poll,40);
}
if (bridge) poll();

function setDuty(value) {
  duty = Math.round(value);
  byId('drag').value = duty + '%';
}
function pulse(label) {
  demoSound.cue(label);
  lastPulse = performance.now();
  byId('pulse').value = label;
  byId('pulse').classList.add('flash');
  if (ready && !cueInFlight && !document.hidden && document.hasFocus()) {
    cueInFlight = true;
    fetch('/terrain/click',{method:'POST'}).catch(() => {}).finally(() => { cueInFlight = false; });
  }
}

// Stones have page coordinates so they can be pushed over either gravel seam.
let w, h, textures, stones, centers, jelly;
const marks = [], particles = [], flexes = [];
let frame = 0, lastFrame = 0, scrollTop = window.scrollY;
function drawSoon() { if (!frame) frame = requestAnimationFrame(draw); }

function makeStones() {
  const result=[];
  const spacing=27;
  for(let row=0;row*spacing<h;row++) for(let col=0;col*spacing<w;col++) {
    const n=hash(col,row);
    const r=3+n*n*10;
    result.push({x:(col+hash(row,col+201))*spacing,
      y:h+Math.min(h-1,(row+hash(col,row+503))*spacing),
      vx:0,vy:0,r,angle:n*6,tone:Math.floor(24+n*40),seed:n,
      contact:false});
  }
  // A loose larger stone close to the metal edge invites a cross-seam stroke.
  result.push({x:w*.52,y:h+13,r:14,vx:0,vy:0,angle:.7,tone:60,seed:.32,contact:false});
  return result;
}

function makeJelly() {
  const step=32, cols=Math.ceil(w/step)+2, rows=Math.ceil(h/step)+2;
  const points=Array.from({length:rows*cols},()=>({dx:0,dy:0,vx:0,vy:0}));
  return {step,cols,rows,points,awake:false};
}

function resize() {
  const width=canvas.clientWidth, height=sections[0].getBoundingClientRect().height;
  const ratio=Math.min(devicePixelRatio||1,2);
  if(w===width && h===height && canvas.width===Math.round(width*ratio)) return;
  w=width; h=height; coil=coilGeometry(w,h);
  canvas.width=Math.round(w*ratio); canvas.height=Math.round(canvas.clientHeight*ratio);
  ctx.setTransform(ratio,0,0,ratio,0,0);
  textures=[]; stones=makeStones(); centers=knots(w,h); jelly=makeJelly();
  marks.length=particles.length=flexes.length=0;
  if(cursorTarget) {
    cursorPosition=null;
    setCursorTarget(cursorTarget.x,cursorTarget.y);
  }
  resetStroke(); drawSoon();
}
function resetStroke() {
  demoSound.stop();
  fieldContact=null; setBuzz(0);
  resetDischarges();
  previous=null; lastStroke=-Infinity; jellyArmed=false; setDuty(0);
  for(const stone of stones || []) stone.contact=false;
}
function terrainAt(y) { return clamp(Math.floor(y/h),0,sections.length-1); }
function scrollUpdate() {
  scrollTop=window.scrollY;
  resetStroke();
  if(hoverY!==null) byId('material').value=surfaceNames[terrainAt(scrollTop+hoverY)];
  drawSoon();
}
window.addEventListener('scroll',scrollUpdate,{passive:true});
window.addEventListener('resize',resize);
window.addEventListener('blur',clearCursor);
window.addEventListener('pagehide',clearCursor);
document.addEventListener('visibilitychange',clearCursor);
document.addEventListener('pointercancel',clearCursor);
document.addEventListener('pointerup',e=>{ if(e.pointerType==='touch' || e.pointerType==='pen') clearCursor(); });
document.documentElement.addEventListener('pointerleave',()=>{
  if(document.pointerLockElement!==main) clearCursor();
});

function mark(kind,x,y,dx,dy,now) {
  if(marks.length>=1800) marks.shift();
  marks.push({kind,x,y,dx,dy,born:now,life:kind===2?7000:650});
}
function scatter(x,y,dx,dy,color,life) {
  if(particles.length>=450) particles.shift();
  particles.push({x,y,vx:dx,vy:dy,color,life,total:life,size:.7+Math.random()*1.5});
}
function rubStones(x,y,dx,dy) {
  let contacts=0;
  for(const s of stones) {
    const ax=s.x-x, ay=s.y-y;
    if(Math.abs(ax)>s.r+9 || Math.abs(ay)>s.r+9) { s.contact=false; continue; }
    const dist=Math.hypot(ax,ay), overlap=s.r+9-dist;
    if(overlap<=0) {s.contact=false;continue;}
    const nx=dist>0?ax/dist:1, ny=dist>0?ay/dist:0;
    if(!s.contact && s.r>=10) pulse('Stone');
    s.contact=true; contacts++;
    s.x+=nx*overlap*.7; s.y+=ny*overlap*.7;
    s.vx=clamp(s.vx*.5+nx*overlap*6+dx*8,-240,240);
    s.vy=clamp(s.vy*.5+ny*overlap*6+dy*8,-240,240);
  }
  return contacts;
}

function grooveDepth(x,y,now) {
  // Sample the leading edge of the brush so a fresh stroke doesn't immediately
  // count the groove it is cutting as a pre-existing track.
  let depth=0;
  for(let i=marks.length-1;i>=0;i--) {
    const m=marks[i];
    if(m.kind!==2 || Math.abs(x-m.x)>14 || Math.abs(y-m.y)>14) continue;
    const overlap=1-Math.hypot(x-m.x,y-m.y)/14;
    depth=Math.max(depth,overlap*(1-(now-m.born)/m.life));
  }
  return depth;
}

function stretch(x,y,dx,dy) {
  const {step,cols,rows,points}=jelly;
  let peak=0;
  const col=Math.round(x/step), row=Math.round(y/step);
  for(let j=Math.max(0,row-2);j<=Math.min(row+2,rows-1);j++) {
    for(let i=Math.max(0,col-2);i<=Math.min(col+2,cols-1);i++) {
      const weight=Math.max(0,1-Math.hypot(i*step-x,j*step-y)/65);
      const p=points[j*cols+i];
      p.dx=clamp(p.dx+dx*weight*.8,-34,34);
      p.dy=clamp(p.dy+dy*weight*.8,-34,34);
      if(weight>.35) peak=Math.max(peak,Math.hypot(p.dx,p.dy));
    }
  }
  jelly.awake=true;
  return peak;
}
function stroke(x,y,dx,dy,now) {
  const kind=terrainAt(y), local=y-kind*h;
  const len=Math.hypot(dx,dy);
  const hits=rubStones(x,y,dx,dy);
  let drag=0;
  switch(kind) {
    case 0:
      mark(0,x,y,dx,dy,now);
      break;
    case 1: drag=clamp(4+hits*2,4,8); break;
    case 2: {
      const depth=grooveDepth(x+dx/len*14,y+dy/len*14,now);
      drag=depth>.27 ? 10-depth*3 : 14+4*noise(x/75,local/75);
      mark(2,x,y,dx,dy,now);
      break;
    }
    case 3: {
      const slope=grainY(x,local,centers)-grainY(x+1,local,centers);
      drag=3+5*Math.abs(dy-dx*slope)/(len*Math.hypot(1,slope));
      for(const [cx,cy] of centers) {
        const radius=(px,py)=>Math.hypot((px-cx)/46,(py-cy)/17);
        if(radius(x,local)<=1 && radius(x-dx,local-dy)>1) pulse('Knot');
      }
      scatter(x,y,dx*5+12,dy*.5+slope*dx*5,'#f3cd91',.65);
      break;
    }
    case 4: {
      const phase=ribCoordinate(x,local);
      drag=3+9*ribHeight(phase);
      if(Math.floor(phase)!==Math.floor(ribCoordinate(x-dx,local-dy))) {
        flexes.push({crest:Math.round(phase),y:local,born:now}); pulse('Rib');
      }
      break;
    }
    case 5: {
      const extension=stretch(x,local,dx,dy);
      if(jellyArmed && previous && dx*previous.dx+dy*previous.dy<0) {
        pulse('Rebound'); jellyArmed=false;
      }
      if(extension>16) jellyArmed=true;
      drag=4+10*Math.min(1,extension/28);
      break;
    }
  }
  if(kind!==5) jellyArmed=false;
  return drag;
}

function setBuzz(value) {
  if(buzz===value) return;
  buzz=value; byId('buzz').value=value+'%';
}

function samplePointer(x,screenY,now) {
  hoverY=screenY;
  const y=screenY+window.scrollY;
  const kind=terrainAt(y);
  byId('material').value=surfaceNames[kind];
  if(kind===electricFieldIndex) {
    const localY=y-kind*h;
    const distance=Math.hypot(x-coil.x,localY-coil.y);
    fieldContact={x,y:localY,strength:fieldStrength(distance,coil.buzzRadius)};
  } else fieldContact=null;
  const strength=fieldContact?.strength || 0;
  if(strength>0) {
    if(nextCrack===Infinity) {
      nextCrack=now+2500+Math.random()*3000;
      nextStrike=now+10000+Math.random()*10000;
    }
  } else resetDischarges();
  setBuzz(strength>0 ? Math.round(25+65*strength) : 0);
  // The electric field holds by position, even after the pointer stops.
  if(fieldContact) demoSound.motion('Field',strength,true);
  if(fieldContact) setDuty(strength>0 ? 15+25*strength**1.6 : 0);
  if(!previous || previous.scroll!==window.scrollY) {
    previous={x,y,dx:0,dy:0,scroll:window.scrollY}; return;
  }
  const dx=x-previous.x,dy=y-previous.y,len=Math.hypot(dx,dy);
  if(len<.2) return;
  const steps=Math.ceil(len/8);
  let drag=0;
  for(let i=1;i<=steps;i++) {
    drag=stroke(previous.x+dx*i/steps,previous.y+dy*i/steps,dx/steps,dy/steps,now);
  }
  previous={x,y,dx,dy,scroll:window.scrollY};
  if(!fieldContact) {
    setDuty(drag);
    const speed=len/Math.max(8,Math.min(50,now-lastStroke));
    demoSound.motion(surfaceNames[kind],Math.min(1,speed*.65)*(.65+Math.min(1,drag/15)*.35));
  }
  lastStroke=now;
}

function clearCursor() {
  if(hoverY===null && !cursorTarget) return;
  hoverY=null;
  cursorTarget=cursorPosition=null;
  dot.hidden=true;
  main.classList.remove('dot-active');
  resetStroke(); drawSoon();
}

function setCursorTarget(x,y) {
  const top=header.offsetHeight;
  const bottom=Math.max(top,canvas.clientHeight-footer.offsetHeight-1);
  cursorTarget={x:clamp(x,0,w-1),y:clamp(y,top,bottom)};
  cursorPosition ||= {...cursorTarget};
  main.classList.add('dot-active');
  drawSoon();
}

function moveDot(now,dt) {
  if(!cursorTarget) return false;
  const dx=cursorTarget.x-cursorPosition.x, dy=cursorTarget.y-cursorPosition.y;
  const moving=Math.hypot(dx,dy)>.3;
  const ease=moving ? 1-Math.exp(-dt/cursorResponse) : 1;
  cursorPosition.x+=dx*ease;
  cursorPosition.y+=dy*ease;
  dot.style.transform=`translate3d(${cursorPosition.x}px,${cursorPosition.y}px,0)`;
  dot.hidden=false;
  samplePointer(cursorPosition.x,cursorPosition.y,now);
  return moving;
}

function pointerMove(e) {
  if(!e.isPrimary || document.hidden) return;
  if(document.pointerLockElement===main) {
    if(e.pointerType!=='mouse') return;
    const target=cursorTarget || {x:w/2,y:canvas.clientHeight/2};
    setCursorTarget(target.x+e.movementX*slowCursorGain,target.y+e.movementY*slowCursorGain);
  } else if(!main.contains(e.target)) {
    clearCursor();
  } else {
    if(cursorTarget) clearCursor();
    samplePointer(e.clientX,e.clientY,performance.now()); drawSoon();
  }
}
document.addEventListener('pointermove',pointerMove);

if(main.requestPointerLock && matchMedia('(any-pointer: fine)').matches) {
  cursorMode.hidden=false;
  let lockStart = null;
  function lockCursor(start = null) {
    lockStart=start;
    main.requestPointerLock()?.catch(()=>{ lockStart=null; });
  }
  cursorMode.onclick=()=>{
    if(document.pointerLockElement===main) document.exitPointerLock();
    else lockCursor();
  };
  main.addEventListener('pointerdown',e=>{
    if(e.pointerType==='mouse' && e.button===0 && !document.pointerLockElement) {
      lockCursor({x:e.clientX,y:e.clientY});
    }
  });
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape' && document.pointerLockElement===main) document.exitPointerLock();
  });
  document.addEventListener('pointerlockchange',()=>{
    const locked=document.pointerLockElement===main;
    cursorMode.textContent=locked ? 'Esc to release' : 'Slow cursor';
    if(locked) {
      const start=lockStart || {x:w/2,y:canvas.clientHeight/2};
      setCursorTarget(start.x,start.y);
      resetStroke();
    } else clearCursor();
    lockStart=null;
  });
}

function line(x,y,ex,ey,color,width) {
  ctx.strokeStyle=color; ctx.lineWidth=width;
  ctx.beginPath(); ctx.moveTo(x,y); ctx.lineTo(ex,ey); ctx.stroke();
}
function drawMarks(now) {
  ctx.lineCap='round';
  for(let i=marks.length-1;i>=0;i--) {
    if(now-marks[i].born>=marks[i].life) marks.splice(i,1);
  }
  for(const m of marks) {
    if(m.y<scrollTop-20 || m.y>scrollTop+h+20) continue;
    const left=1-(now-m.born)/m.life;
    ctx.globalAlpha=left;
    const ax=m.x-m.dx, ay=m.y-m.dy;
    if(m.kind===0) {
      line(ax,ay,m.x,m.y,'#c8d0da',2.6);
      line(ax,ay,m.x,m.y,'#f4f7fa',1);
    } else {
      const len=Math.hypot(m.dx,m.dy);
      const nx=-m.dy/len*6*left,ny=m.dx/len*6*left;
      line(ax,ay,m.x,m.y,'#56392d',13*left+1);
      line(ax+nx,ay+ny,m.x+nx,m.y+ny,'#bd8966',3*left+.3);
      line(ax-nx,ay-ny,m.x-nx,m.y-ny,'#76503e',3*left+.3);
      line(ax,ay,m.x,m.y,'#402c27',5*left+.3);
    }
  }
  ctx.globalAlpha=1;
}
function tickParticles(dt) {
  for(let i=particles.length-1;i>=0;i--) {
    const p=particles[i];
    p.life-=dt;
    if(p.life<=0) {particles.splice(i,1);continue;}
    p.x+=p.vx*dt; p.y+=p.vy*dt;
    p.vx*=Math.exp(-dt*4); p.vy*=Math.exp(-dt*4);
    ctx.globalAlpha=p.life/p.total;
    ctx.fillStyle=p.color; ctx.fillRect(p.x,p.y,p.size,p.size);
  }
  ctx.globalAlpha=1;
}

function settleStones(dt) {
  const moving=stones.filter(s=>Math.abs(s.vx)+Math.abs(s.vy)>2);
  if(!moving.length) return false;
  // Only stones in motion have to resolve collisions with their neighbors.
  for(const s of moving) {
    s.x=clamp(s.x+s.vx*dt,s.r,w-s.r); s.y+=s.vy*dt;
    s.angle+=s.vx*dt/s.r*.45;
    const damping=Math.exp(-dt*7);
    s.vx*=damping; s.vy*=damping;
    for(const b of stones) {
      if(s===b || Math.abs(s.x-b.x)>s.r+b.r || Math.abs(s.y-b.y)>s.r+b.r) continue;
      const dx=b.x-s.x,dy=b.y-s.y,dist=Math.max(.01,Math.hypot(dx,dy));
      const overlap=(s.r+b.r-dist)*.45;
      if(overlap<=0) continue;
      const nx=dx/dist,ny=dy/dist;
      s.x-=nx*overlap; s.y-=ny*overlap;
      b.x=clamp(b.x+nx*overlap,b.r,w-b.r); b.y+=ny*overlap;
      const speed=(s.vx-b.vx)*nx+(s.vy-b.vy)*ny;
      if(speed>0) {
        b.vx+=nx*speed*.35; b.vy+=ny*speed*.35;
        s.vx-=nx*speed*.35; s.vy-=ny*speed*.35;
      }
    }
  }
  return true;
}
function drawStones() {
  for(const s of stones) {
    if(s.y+s.r<scrollTop || s.y-s.r>scrollTop+h) continue;
    ctx.save(); ctx.translate(s.x,s.y); ctx.rotate(s.angle);
    ctx.fillStyle='#302a2890'; ctx.beginPath();
    ctx.ellipse(1.6,2.2,s.r*1.08,s.r*.8,0,0,Math.PI*2); ctx.fill();
    ctx.fillStyle='hsl('+Math.round(20+s.seed*24)+' 12% '+s.tone+'%)';
    ctx.beginPath();
    ctx.moveTo(-s.r,-s.r*.19); ctx.lineTo(-s.r*.57,-s.r*.73);
    ctx.lineTo(s.r*.31,-s.r*.8); ctx.lineTo(s.r*.95,-s.r*.22);
    ctx.lineTo(s.r*.8,s.r*.51); ctx.lineTo(-s.r*.13,s.r*.78);
    ctx.lineTo(-s.r*.82,s.r*.49); ctx.closePath(); ctx.fill();
    ctx.fillStyle='#fff3d43e'; ctx.beginPath(); ctx.moveTo(-s.r,-s.r*.19);
    ctx.lineTo(-s.r*.57,-s.r*.73); ctx.lineTo(s.r*.31,-s.r*.8);
    ctx.lineTo(s.r*.07,-s.r*.25); ctx.closePath(); ctx.fill();
    ctx.restore();
  }
}

// A damped spring at each vertex, coupled to its four neighbors.
function tickJelly(dt) {
  if(!jelly.awake) return;
  const {cols,rows,points}=jelly;
  let active=false;
  const steps=Math.ceil(dt/.01);
  for(let k=0;k<steps;k++) {
    const t=dt/steps;
    for(let row=1;row<rows-1;row++) for(let col=1;col<cols-1;col++) {
      const i=row*cols+col,p=points[i];
      const a=points[i-1],b=points[i+1],c=points[i-cols],d=points[i+cols];
      p.vx+=t*(-100*p.dx-7*p.vx+66*(a.dx+b.dx+c.dx+d.dx-4*p.dx));
      p.vy+=t*(-100*p.dy-7*p.vy+66*(a.dy+b.dy+c.dy+d.dy-4*p.dy));
    }
    for(let i=0;i<points.length;i++) {
      const p=points[i];
      if(i<cols || i>=points.length-cols || i%cols===0 || i%cols===cols-1) {
        p.dx*=Math.exp(-t*12); p.dy*=Math.exp(-t*12);
      } else {
        p.dx+=p.vx*t; p.dy+=p.vy*t;
      }
      if(Math.abs(p.dx)+Math.abs(p.dy)+.08*(Math.abs(p.vx)+Math.abs(p.vy))>.08) active=true;
    }
  }
  jelly.awake=active;
}

function drawJelly() {
  const {cols,rows,points,step}=jelly;
  ctx.save(); ctx.translate(0,h*5);
  ctx.beginPath(); ctx.rect(0,0,w,h); ctx.clip();
  for(let j=0;j<rows-1;j++) for(let i=0;i<cols-1;i++) {
    const n=j*cols+i, a=points[n], b=points[n+1], c=points[n+cols], d=points[n+cols+1];
    const strength=Math.max(Math.abs(a.dx)+Math.abs(a.dy),Math.abs(b.dx)+Math.abs(b.dy),
      Math.abs(c.dx)+Math.abs(c.dy),Math.abs(d.dx)+Math.abs(d.dy));
    if(strength<.18) continue;
    const x=i*step,y=j*step;
    // Two affine triangles carry the original surface highlights with the mesh.
    function triangle(origin,horiz,vert,sign) {
      const ox=sign===1?x:x+step, oy=sign===1?y:y+step, span=step*sign;
      const ax=1+(horiz.dx-origin.dx)/span, ay=(horiz.dy-origin.dy)/span;
      const bx=(vert.dx-origin.dx)/span, by=1+(vert.dy-origin.dy)/span;
      ctx.save();
      ctx.transform(ax,ay,bx,by,ox+origin.dx-ax*ox-bx*oy,oy+origin.dy-ay*ox-by*oy);
      ctx.beginPath(); ctx.moveTo(ox,oy); ctx.lineTo(ox+span,oy); ctx.lineTo(ox,oy+span);
      ctx.closePath(); ctx.clip();
      const tile=textures[5];
      ctx.drawImage(tile,x/w*tile.width,y/h*tile.height,step/w*tile.width,step/h*tile.height,x,y,step,step);
      const slope=(ax+by-2);
      ctx.fillStyle=slope>0?'rgba(255,197,222,'+Math.min(.32,slope*.5)+')':'rgba(81,5,59,'+Math.min(.38,-slope*.5)+')';
      ctx.fillRect(x,y,step,step); ctx.restore();
    }
    triangle(a,b,c,1); triangle(d,c,b,-1);
  }
  ctx.restore();
}
function drawFlexes(now) {
  for(let i=flexes.length-1;i>=0;i--) {
    const f=flexes[i],age=(now-f.born)/1000;
    if(age>.7) { flexes.splice(i,1);continue; }
    const bend=Math.sin(age*26+.3)*Math.exp(-age*7);
    // Shift a strip of the rib texture itself and taper its spring motion
    // into the stationary channel on either side.
    const tile=textures[4];
    if(!tile) continue;
    for(let offset=-60;offset<60;offset+=3) {
      const y=f.y+offset;
      if(y<0 || y+3>h) continue;
      const center=f.crest*46-.17*y-6*Math.sin(y/95);
      const delta=8*bend*Math.exp(-offset*offset/650);
      for(let side=-1;side<=1;side+=2) {
        const source=center+(side<0 ? -20 : 0);
        const target=source+(side>0 ? delta : 0);
        ctx.drawImage(tile,source*tile.width/w,y*tile.height/h,20*tile.width/w,3*tile.height/h,
          target,h*4+y,20-side*delta,3);
      }
    }
    ctx.beginPath();
    for(let offset=-60;offset<=60;offset+=4) {
      const y=f.y+offset;
      const x=f.crest*46-.17*y-6*Math.sin(y/95)+8*bend*Math.exp(-offset*offset/650);
      if(offset===-60) ctx.moveTo(x,4*h+y); else ctx.lineTo(x,4*h+y);
    }
    ctx.strokeStyle='rgba(216,239,193,'+Math.max(0,(1-age/.7)*.65)+')';
    ctx.lineWidth=3; ctx.stroke();
  }
}

function updateDischarges(now) {
  if(document.hidden || !document.hasFocus()) return;
  if(now>=nextStrike) {
    demoSound.cue('LightningStrike');
    lastDischarge=now;
    largeDischarge=true;
    nextStrike=now+10000+Math.random()*10000;
    nextCrack=Math.max(nextCrack,now+500);
    secondCrack=Infinity;
  } else if(now>=nextCrack || now>=secondCrack) {
    demoSound.cue('Lightning');
    lastDischarge=now;
    largeDischarge=false;
    if(now>=secondCrack) secondCrack=Infinity;
    if(now>=nextCrack) {
      nextCrack=now+2500+Math.random()*3000;
      if(Math.random()<.22) secondCrack=now+85;
    }
  }
}

function draw(now) {
  frame=0;
  const dt=clamp((now-lastFrame)/1000,.001,.04);
  lastFrame=now;
  const dotMoving=moveDot(now,dt);
  if(now-lastStroke>110 && (jellyArmed || (duty && !fieldContact))) {
    if(jellyArmed) pulse('Rebound');
    jellyArmed=false; setDuty(0);
  }
  if(now-lastPulse>150) byId('pulse').classList.remove('flash');
  const first=terrainAt(scrollTop), last=terrainAt(scrollTop+canvas.clientHeight-.1);
  const current=terrainAt(scrollTop+h*.5);
  [...nav.children].forEach((a,i)=>a.setAttribute('aria-current',String(i===current)));
  if(hoverY===null) byId('material').value=surfaceNames[current];
  ctx.save(); ctx.translate(0,-scrollTop);
  for(let k=first;k<=last;k++) {
    textures[k] ||= k===electricFieldIndex ? makeCoilPlate(w,h,coil) : makeTexture(k,w,h);
    ctx.drawImage(textures[k],0,k*h,w,h+.5);
  }
  const rolling=settleStones(dt);
  drawMarks(now); drawStones(); tickParticles(dt); drawFlexes(now);
  tickJelly(dt);
  if(first<=5 && last>=5 && jelly.awake) drawJelly();
  if(last===electricFieldIndex) {
    updateDischarges(now);
    ctx.translate(0,h*electricFieldIndex);
    const fade=largeDischarge ? 300 : 180;
    const flash=Math.max(0,1-(now-lastDischarge)/fade)**2;
    drawElectricity(ctx,coil,fieldContact,now/1000,flash,largeDischarge);
  }
  ctx.restore();
  if(last===electricFieldIndex || dotMoving || rolling || marks.length || particles.length || flexes.length || jelly.awake ||
      duty || now-lastPulse<180) drawSoon();
}
resize();
