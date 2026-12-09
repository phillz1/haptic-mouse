'use strict';
const byId = id => document.getElementById(id);
const canvas = byId('surface');
const ctx = canvas.getContext('2d', {alpha:false});
const main = document.querySelector('main');
const header = document.querySelector('header');
const footer = document.querySelector('footer');
const cursorMode = byId('cursor-mode');
const twoMiceButton = byId('twoMice');
const hoverCursorGain = .55;
const slowCursorGain = .2;
const dualCursorGain = .45;
const cursorDiameter = 20;
const pushTransfer = .35;
const maxPushPerFrame = 100;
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
let twoMice = false, micePaired = false, preferTwoMice = true;
let inputEpoch = 0, mouseIDs = [null, null], lastInput = -Infinity, fieldSound = false;
const brushes = ['terrain-dot', 'terrain-dot-2'].map((id, i) => {
  const row = byId('feedback-row').content.firstElementChild.cloneNode(true);
  byId('feedback-rows').append(row);
  const labels = Object.fromEntries(['player-label', 'connection', 'material', 'drag', 'buzz', 'pulse']
                                     .map(name => [name, row.querySelector('.' + name)]));
  labels['player-label'].textContent = 'Player ' + (i+1);
  return {
    i, row, labels, dot: byId(id), ready:false, duty:0, buzz:0, lastPulse:-Infinity,
    output:Promise.resolve(), outputEpoch:0, cueInFlight:false, hoverY:null,
    cursorTarget:null, cursorPosition:null, engaged:false, previous:null, mudStart:null, cuttingMud:false, lastStroke:-Infinity, jellyArmed:false,
    stoneContacts:new Set(), fieldContact:null, nextCrack:Infinity, secondCrack:Infinity,
    nextStrike:Infinity, lastDischarge:-Infinity, largeDischarge:false,
  };
});
const primary = brushes[0];
const strokeIdleMs = 110, mudDuty = 22;
let coil, hoverPointer = null, touchingCursors = false, lastBump = -Infinity;
const canLockCursor=typeof main.requestPointerLock==='function';
let lockPending=false, lockStart=null, lockFailed=false, captureActive=false;

function cursorLocked() { return document.pointerLockElement===main; }

function visible() { return document.hasFocus() && !document.hidden; }
function activeBrushes() { return twoMice ? brushes : [primary]; }
function resetDischarges(brush) {
  brush.nextCrack=brush.secondCrack=brush.nextStrike=Infinity;
  brush.lastDischarge=-Infinity;
}

const panel = byId('panel');
byId('inspect').onclick = () => {
  panel.hidden = !panel.hidden;
  byId('inspect').setAttribute('aria-expanded', String(!panel.hidden));
};
byId('home').hidden = location.protocol === 'file:';
byId('device-setup').hidden = !bridge;
twoMiceButton.hidden = !bridge;
twoMiceButton.onclick = () => {
  if(!micePaired) return;
  preferTwoMice=!twoMice;
  setInputMode(preferTwoMice);
};

function showMode() {
  document.body.classList.toggle('two-mice',twoMice);
  twoMiceButton.setAttribute('aria-pressed',String(twoMice));
  updateModeButton();
  primary.dot.textContent=twoMice ? '1' : '';
  byId('scroll-hint').textContent=twoMice ?
      (cursorLocked() ? 'Shared scroll' : 'Click the surface to use both mice') :
      'Scroll to explore';
  brushes[1].row.hidden=!twoMice;
  for(const brush of brushes) brush.labels['player-label'].hidden=!twoMice;
  byId('connect').hidden=!bridge || twoMice || primary.ready;
  cursorMode.hidden=!canLockCursor || (!twoMice && !matchMedia('(any-pointer: fine)').matches);
  cursorMode.textContent=cursorLocked() ? 'Esc to release' : twoMice ? 'Capture mice' : 'Slow cursor';
  byId('scroll-hint').hidden=lockFailed;
  byId('capture-error').hidden=!lockFailed;
}

function updateModeButton() {
  twoMiceButton.disabled=!micePaired || !canLockCursor;
  twoMiceButton.title=!canLockCursor ? 'Cursor capture is unavailable in this browser' :
      micePaired ? '' : 'Assign two mice in Multiplayer Setup';
}

function sendTerrain(brush, action) {
  if(!bridge) return Promise.resolve();
  const epoch=brush.outputEpoch, queued=performance.now();
  const path=playerPath('terrain/' + action,brush.i);
  brush.output=brush.output.then(async()=>{
    if(action!=='stop' && (brush.outputEpoch!==epoch || !visible() || performance.now()-queued>100)) return;
    brush.ready=(await post(path)).ready;
  }).catch(()=>{ brush.ready=false; });
  return brush.output;
}

async function poll() {
  if(visible()) {
    const inputFresh=!twoMice || (cursorLocked() && performance.now()-lastInput<150);
    await Promise.all(activeBrushes().map(brush=>sendTerrain(brush,inputFresh ?
      'drive/' + brush.duty + '/' + brush.buzz : 'drive/0/0')));
    for(const brush of activeBrushes())
      brush.labels.connection.textContent=brush.ready ? 'ESP32 connected' : 'Hardware feedback offline';
    byId('connect').hidden=twoMice || primary.ready;
  }
  setTimeout(poll,40);
}

function setDuty(brush,value) {
  brush.duty=Math.round(value);
  brush.labels.drag.value=brush.duty+'%';
}
function pulse(brush,label) {
  demoSound.cue(label);
  brush.lastPulse=performance.now();
  brush.labels.pulse.value=label;
  brush.labels.pulse.classList.add('flash');
  if(brush.ready && !brush.cueInFlight && visible()) {
    brush.cueInFlight=true;
    sendTerrain(brush,'click').finally(()=>{ brush.cueInFlight=false; });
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
      vx:0,vy:0,r,angle:n*6,tone:Math.floor(24+n*40),seed:n});
  }
  // A loose larger stone close to the metal edge invites a cross-seam stroke.
  result.push({x:w*.52,y:h+13,r:14,vx:0,vy:0,angle:.7,tone:60,seed:.32});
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
  resetStrokes();
  if(twoMice && cursorLocked()) {
    placePair();
  } else if(primary.cursorTarget) {
    const {x,y}=primary.cursorTarget;
    primary.cursorPosition=null;
    setCursorTarget(primary,x,y);
  }
  drawSoon();
}
function resetStroke(brush) {
  brush.fieldContact=null; setBuzz(brush,0);
  resetDischarges(brush);
  brush.previous=null; brush.mudStart=null; brush.lastStroke=-Infinity; brush.cuttingMud=false;
  brush.jellyArmed=false; setDuty(brush,0);
  brush.stoneContacts.clear();
}
function resetStrokes() {
  demoSound.stop();
  fieldSound=false;
  for(const brush of brushes) resetStroke(brush);
}
function terrainAt(y) { return clamp(Math.floor(y/h),0,sections.length-1); }
function scrollUpdate() {
  scrollTop=window.scrollY;
  resetStrokes();
  if(!cursorLocked()) primary.engaged=false;
  for(const brush of activeBrushes()) {
    if(brush.hoverY!==null) brush.labels.material.value=surfaceNames[terrainAt(scrollTop+brush.hoverY)];
  }
  drawSoon();
}
window.addEventListener('scroll',scrollUpdate,{passive:true});
window.addEventListener('resize',resize);
window.addEventListener('blur',releasePointer);
window.addEventListener('pagehide',releasePointer);
document.addEventListener('visibilitychange',()=>{ if(document.hidden) releasePointer(); });
document.addEventListener('pointercancel',()=>{ if(!twoMice) clearCursor(); });
document.addEventListener('pointerup',e=>{
  if(!twoMice && (e.pointerType==='touch' || e.pointerType==='pen')) clearCursor();
});
document.documentElement.addEventListener('pointerleave',()=>{
  if(!twoMice && !cursorLocked()) clearCursor();
});

function mark(kind,x,y,dx,dy,now) {
  if(marks.length>=1800) marks.shift();
  marks.push({kind,x,y,dx,dy,born:now,life:kind===2?7000:650});
}
function scatter(x,y,dx,dy,color,life) {
  if(particles.length>=450) particles.shift();
  particles.push({x,y,vx:dx,vy:dy,color,life,total:life,size:.7+Math.random()*1.5});
}
function rubStones(brush,x,y,dx,dy) {
  let contacts=0;
  for(const s of stones) {
    const ax=s.x-x, ay=s.y-y;
    if(Math.abs(ax)>s.r+9 || Math.abs(ay)>s.r+9) { brush.stoneContacts.delete(s); continue; }
    const dist=Math.hypot(ax,ay), overlap=s.r+9-dist;
    if(overlap<=0) {brush.stoneContacts.delete(s);continue;}
    const nx=dist>0?ax/dist:1, ny=dist>0?ay/dist:0;
    if(!brush.stoneContacts.has(s) && s.r>=10) pulse(brush,'Stone');
    brush.stoneContacts.add(s); contacts++;
    s.x+=nx*overlap*.7; s.y+=ny*overlap*.7;
    s.vx=clamp(s.vx*.5+nx*overlap*6+dx*8,-240,240);
    s.vy=clamp(s.vy*.5+ny*overlap*6+dy*8,-240,240);
  }
  return contacts;
}

function furrowWidth(left) { return 13*left+1; }

function inFurrow(x,y,now) {
  for(let i=marks.length-1;i>=0;i--) {
    const m=marks[i];
    if(m.kind!==2 || now-m.born>=m.life) continue;
    const left=1-(now-m.born)/m.life;
    // Include the raised edges drawn on either side of the central groove.
    const radius=Math.max(furrowWidth(left)*.5,6*left+(3*left+.3)*.5);
    const offsetX=x-m.x, offsetY=y-m.y;
    if(Math.abs(offsetX)>Math.abs(m.dx)+radius || Math.abs(offsetY)>Math.abs(m.dy)+radius) continue;
    const along=(offsetX*m.dx+offsetY*m.dy)/(m.dx*m.dx+m.dy*m.dy);
    const segmentOffset=clamp(along,-1,0);
    const gapX=offsetX-segmentOffset*m.dx, gapY=offsetY-segmentOffset*m.dy;
    if(gapX*gapX+gapY*gapY<=radius*radius) return true;
  }
  return false;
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
function stroke(brush,x,y,dx,dy,now) {
  const kind=terrainAt(y), local=y-kind*h;
  const len=Math.hypot(dx,dy);
  const hits=rubStones(brush,x,y,dx,dy);
  let drag=0;
  switch(kind) {
    case 0:
      mark(0,x,y,dx,dy,now);
      break;
    case 1: drag=clamp(4+hits*2,4,8); break;
    case 2: {
      let following=inFurrow(x,y,now);
      // While cutting continuously, look past the cap of the fresh cut.
      if(following && (brush.cuttingMud || brush.mudStart)) {
        following=inFurrow(x+8*dx/len,y+8*dy/len,now);
      }
      brush.cuttingMud=!following;
      // Keep the resting load until the pointer has cleared the rounded
      // footprint where it stopped. Then a confirmed retrace can release it.
      if(brush.mudStart && Math.hypot(x-brush.mudStart.x,y-brush.mudStart.y)>=8)
        brush.mudStart=null;
      drag=following && !brush.mudStart ? 0 : mudDuty;
      if(!following) mark(2,x,y,dx,dy,now);
      break;
    }
    case 3: {
      const slope=grainY(x,local,centers)-grainY(x+1,local,centers);
      drag=3+5*Math.abs(dy-dx*slope)/(len*Math.hypot(1,slope));
      for(const [cx,cy] of centers) {
        const radius=(px,py)=>Math.hypot((px-cx)/46,(py-cy)/17);
        if(radius(x,local)<=1 && radius(x-dx,local-dy)>1) pulse(brush,'Knot');
      }
      scatter(x,y,dx*5+12,dy*.5+slope*dx*5,'#f3cd91',.65);
      break;
    }
    case 4: {
      const phase=ribCoordinate(x,local);
      drag=3+27*ribHeight(phase);
      if(Math.floor(phase)!==Math.floor(ribCoordinate(x-dx,local-dy))) {
        flexes.push({crest:Math.round(phase),y:local,born:now}); pulse(brush,'Rib');
      }
      break;
    }
    case 5: {
      const extension=stretch(x,local,dx,dy);
      if(brush.jellyArmed && brush.previous && dx*brush.previous.dx+dy*brush.previous.dy<0) {
        pulse(brush,'Rebound'); brush.jellyArmed=false;
      }
      if(extension>16) brush.jellyArmed=true;
      drag=4+10*Math.min(1,extension/28);
      break;
    }
  }
  if(kind!==2) { brush.cuttingMud=false; brush.mudStart=null; }
  if(kind!==5) brush.jellyArmed=false;
  return drag;
}

function setBuzz(brush,value) {
  if(brush.buzz===value) return;
  brush.buzz=value; brush.labels.buzz.value=value+'%';
}

function samplePointer(brush,x,screenY,now) {
  brush.hoverY=screenY;
  const y=screenY+window.scrollY;
  const kind=terrainAt(y);
  brush.labels.material.value=surfaceNames[kind];
  if(kind===electricFieldIndex) {
    const localY=y-kind*h;
    const distance=Math.hypot(x-coil.x,localY-coil.y);
    brush.fieldContact={x,y:localY,strength:fieldStrength(distance,coil.buzzRadius)};
  } else brush.fieldContact=null;
  const strength=brush.fieldContact?.strength || 0;
  if(strength>0) {
    if(brush.nextCrack===Infinity) {
      brush.nextCrack=now+2500+Math.random()*3000;
      brush.nextStrike=now+10000+Math.random()*10000;
    }
  } else resetDischarges(brush);
  setBuzz(brush,strength>0 ? Math.round(25+65*strength) : 0);
  // The electric field holds by position, even after the pointer stops.
  if(brush.fieldContact) setDuty(brush,strength>0 ? 15+25*strength**1.6 : 0);
  if(!brush.previous || brush.previous.scroll!==window.scrollY) {
    brush.previous={x,y,dx:0,dy:0,scroll:window.scrollY}; return;
  }
  const dx=x-brush.previous.x,dy=y-brush.previous.y,len=Math.hypot(dx,dy);
  if(len<.2) return;
  if(now-brush.lastStroke>strokeIdleMs)
    brush.mudStart=terrainAt(brush.previous.y)===2 ? brush.previous : null;
  const steps=Math.ceil(len/8);
  let drag=0;
  for(let i=1;i<=steps;i++) {
    drag=stroke(brush,brush.previous.x+dx*i/steps,brush.previous.y+dy*i/steps,dx/steps,dy/steps,now);
  }
  brush.previous={x,y,dx,dy,scroll:window.scrollY};
  if(!brush.fieldContact) {
    const wasReleased=brush.duty===0;
    setDuty(brush,drag);
    if(kind===2 && brush.ready && wasReleased!==(brush.duty===0))
      sendTerrain(brush,'drive/'+brush.duty+'/'+brush.buzz);
    const speed=len/Math.max(8,Math.min(50,now-brush.lastStroke));
    if(!fieldSound) demoSound.motion(surfaceNames[kind],Math.min(1,speed*.65)*(.65+Math.min(1,drag/15)*.35));
  }
  brush.lastStroke=now;
}

function clearBrush(brush) {
  brush.hoverY=null;
  brush.engaged=false;
  brush.cursorTarget=brush.cursorPosition=null;
  brush.dot.hidden=true;
  resetStroke(brush);
}

function clearCursor() {
  hoverPointer=null;
  if(primary.hoverY===null && !primary.cursorTarget) return;
  clearBrush(primary);
  demoSound.stop();
  fieldSound=false;
  main.classList.remove('dot-active');
  drawSoon();
}

function releaseCursors() {
  inputEpoch++;
  hoverPointer=null;
  touchingCursors=false;
  lastBump=lastInput=-Infinity;
  for(const brush of activeBrushes()) {
    clearBrush(brush);
    brush.outputEpoch++;
    sendTerrain(brush,'stop');
  }
  demoSound.stop();
  fieldSound=false;
  main.classList.remove('dot-active');
  drawSoon();
}

function releasePointer() {
  lockPending=false;
  lockStart=null;
  captureActive=false;
  if(cursorLocked()) document.exitPointerLock();
  releaseCursors();
}

function boundCursor(x,y) {
  const inset=twoMice ? cursorDiameter/2 : 0;
  const side=Math.min(inset,(w-1)/2);
  const top=Math.min(header.offsetHeight+inset,canvas.clientHeight/2);
  const bottom=Math.max(top,canvas.clientHeight-footer.offsetHeight-inset-1);
  return {x:clamp(x,side,w-1-side),y:clamp(y,top,bottom)};
}

function setCursorTarget(brush,x,y) {
  brush.cursorTarget=boundCursor(x,y);
  brush.cursorPosition ||= {...brush.cursorTarget};
  main.classList.add('dot-active');
  drawSoon();
}

function placePair() {
  touchingCursors=false;
  const offset=Math.max(w*.12,cursorDiameter/2+1);
  for(const brush of brushes) {
    clearBrush(brush);
    setCursorTarget(brush,w/2+(brush.i===0 ? -offset : offset),canvas.clientHeight/2);
  }
}

// Sweep the circles in relative coordinates so a fast stroke can't skip contact.
function collisionTime(a,b,nextA,nextB) {
  const x=b.x-a.x, y=b.y-a.y;
  const dx=nextB.x-b.x-(nextA.x-a.x), dy=nextB.y-b.y-(nextA.y-a.y);
  const approaching=-(x*dx+y*dy);
  if(approaching<=0) return null;
  const gap=Math.max(0,x*x+y*y-cursorDiameter**2);
  const discriminant=approaching**2-(dx*dx+dy*dy)*gap;
  if(discriminant<0) return null;
  const time=gap/(approaching+Math.sqrt(discriminant));
  return time<=1 ? time : null;
}

// Move the pair together so reaching a viewport edge never squeezes the dots.
function shiftPair(points,dx,dy) {
  let scale=1;
  for(const p of points) {
    const bounded=boundCursor(p.x+dx,p.y+dy);
    if(dx) scale=Math.min(scale,(bounded.x-p.x)/dx);
    if(dy) scale=Math.min(scale,(bounded.y-p.y)/dy);
  }
  scale=Math.max(0,scale);
  return points.map(p=>({x:p.x+dx*scale,y:p.y+dy*scale}));
}

function resolveContact(positions,now) {
  const [first,second]=brushes;
  const a=first.cursorPosition, b=second.cursorPosition;
  if(!a || !b) return;
  const time=collisionTime(a,b,...positions);
  if(time!==null) {
    const contacts=[a,b].map((p,i)=>({
      x:p.x+(positions[i].x-p.x)*time,
      y:p.y+(positions[i].y-p.y)*time,
    }));
    const nx=(contacts[1].x-contacts[0].x)/cursorDiameter;
    const ny=(contacts[1].y-contacts[0].y)/cursorDiameter;
    // Use the full remaining stroke for the push before rebasing the targets.
    let push=0;
    const slides=contacts.map((p,i)=>{
      const dx=positions[i].x-p.x, dy=positions[i].y-p.y;
      const normal=dx*nx+dy*ny;
      const inward=i===0 ? Math.max(0,normal) : Math.min(0,normal);
      const target=brushes[i].cursorTarget;
      const remaining=(target.x-p.x)*nx+(target.y-p.y)*ny;
      push+=i===0 ? Math.max(0,remaining) : Math.min(0,remaining);
      return boundCursor(p.x+dx-inward*nx,p.y+dy-inward*ny);
    });
    // At a viewport edge, clamping the slide can force the dots back together.
    const projectedGap=(slides[1].x-slides[0].x)*nx+(slides[1].y-slides[0].y)*ny;
    const allowed=projectedGap>=cursorDiameter-1e-6 ? slides : contacts;
    const nudge=clamp(push*pushTransfer,-maxPushPerFrame,maxPushPerFrame);
    const pushed=nudge ? shiftPair(allowed,nudge*nx,nudge*ny) : allowed;
    for(const brush of brushes) positions[brush.i]=brush.cursorTarget=pushed[brush.i];
    if(!touchingCursors && now-lastBump>=180) {
      lastBump=now;
      for(const brush of brushes) pulse(brush,'Bump');
    }
    touchingCursors=true;
  } else if(Math.hypot(positions[1].x-positions[0].x,positions[1].y-positions[0].y)>cursorDiameter+2) {
    touchingCursors=false;
  }
}

function stepCursors(active,now,dt) {
  if(twoMice && !cursorLocked()) return false;
  const positions=active.map(brush=>{
    if(!brush.cursorTarget) return null;
    const {x,y}=brush.cursorPosition;
    const dx=brush.cursorTarget.x-x, dy=brush.cursorTarget.y-y;
    const ease=Math.hypot(dx,dy)>.3 ? 1-Math.exp(-dt/cursorResponse) : 1;
    return {x:x+dx*ease,y:y+dy*ease};
  });
  if(twoMice && positions.every(Boolean)) resolveContact(positions,now);
  let moving=false;
  for(const brush of active) {
    const position=positions[brush.i];
    if(!position) continue;
    const {x,y}=position;
    brush.cursorPosition=position;
    brush.dot.style.transform=`translate3d(${x}px,${y}px,0)`;
    brush.dot.hidden=false;
    if(brush.engaged) samplePointer(brush,x,y,now);
    moving ||= x!==brush.cursorTarget.x || y!==brush.cursorTarget.y;
  }
  return moving;
}

function pointerMove(e) {
  if(twoMice || !e.isPrimary || !visible()) return;
  if(cursorLocked()) {
    if(e.pointerType!=='mouse') return;
    const target=primary.cursorTarget || {x:w/2,y:canvas.clientHeight/2};
    setCursorTarget(primary,target.x+e.movementX*slowCursorGain,target.y+e.movementY*slowCursorGain);
  } else if(!main.contains(e.target)) {
    clearCursor();
  } else if(e.pointerType==='mouse') {
    const target=primary.cursorTarget;
    const x=e.clientX, y=e.clientY;
    primary.engaged=true;
    if(hoverPointer && target) {
      setCursorTarget(primary,target.x+(x-hoverPointer.x)*hoverCursorGain,
                             target.y+(y-hoverPointer.y)*hoverCursorGain);
    } else setCursorTarget(primary,x,y);
    hoverPointer={x,y};
  } else {
    if(primary.cursorTarget) clearCursor();
    samplePointer(primary,e.clientX,e.clientY,performance.now()); drawSoon();
  }
}
document.addEventListener('pointermove',pointerMove);

function lockError() {
  if(!lockPending) return;
  lockPending=false;
  lockStart=null;
  lockFailed=true;
  showMode();
}
function lockCursor(start = null) {
  if(!canLockCursor || lockPending || document.pointerLockElement) return;
  lockStart=start;
  lockPending=true;
  lockFailed=false;
  showMode();
  try {
    main.requestPointerLock()?.catch(lockError);
  } catch {
    lockError();
  }
}

cursorMode.onclick=()=>{
  if(cursorLocked()) releasePointer();
  else lockCursor();
};
main.addEventListener('click',e=>{
  if((!e.pointerType || e.pointerType==='mouse') && e.button===0) lockCursor({x:e.clientX,y:e.clientY});
});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape' && cursorLocked()) releasePointer();
});
document.addEventListener('pointerlockerror',lockError);
document.addEventListener('pointerlockchange',()=>{
  if(cursorLocked()) {
    if(!lockPending || !visible()) {
      releasePointer();
      return;
    }
    lockPending=false;
    captureActive=true;
    releaseCursors();
    if(twoMice) {
      placePair();
    } else {
      const start=lockStart || {x:w/2,y:canvas.clientHeight/2};
      primary.engaged=true;
      setCursorTarget(primary,start.x,start.y);
    }
    lockStart=null;
  } else if(captureActive) {
    captureActive=false;
    releaseCursors();
  }
  showMode();
});

function setInputMode(enabled) {
  releasePointer();
  twoMice=enabled;
  lockFailed=false;
  showMode();
}

async function pollMice() {
  let seenEpoch=-1;
  while(true) {
    if(visible()) {
      const ticket=inputEpoch, reset=ticket!==seenEpoch;
      try {
        const state=await post('/players/input' + (reset ? '/reset' : ''));
        if(visible() && ticket===inputEpoch) {
          const paired=state.status==='ready' && state.players.every(Boolean);
          const reassigned=state.players.some((id,i)=>id!==mouseIDs[i]);
          mouseIDs=state.players;
          if(paired!==micePaired) {
            micePaired=paired;
            updateModeButton();
          }
          const enabled=preferTwoMice && micePaired && canLockCursor;
          if(enabled!==twoMice || (enabled && reassigned)) setInputMode(enabled);
          else if(twoMice && cursorLocked()) {
            lastInput=performance.now();
            for(const brush of brushes) {
              const delta=reset ? null : state.motion[brush.i];
              if(!delta) continue;
              brush.engaged=true;
              const target=brush.cursorTarget;
              setCursorTarget(brush,target.x+delta[0]*dualCursorGain,target.y+delta[1]*dualCursorGain);
            }
          }
          seenEpoch=ticket;
        }
      } catch {
        if(ticket===inputEpoch) {
          micePaired=false;
          if(twoMice) setInputMode(false);
          else updateModeButton();
        }
      }
    }
    await new Promise(resolve=>setTimeout(resolve,twoMice && cursorLocked() ? 12 : 160));
  }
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
      line(ax,ay,m.x,m.y,'#56392d',furrowWidth(left));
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

function updateDischarges(brush,now) {
  if(document.hidden || !document.hasFocus()) return;
  if(now>=brush.nextStrike) {
    demoSound.cue('LightningStrike');
    brush.lastDischarge=now;
    brush.largeDischarge=true;
    brush.nextStrike=now+10000+Math.random()*10000;
    brush.nextCrack=Math.max(brush.nextCrack,now+500);
    brush.secondCrack=Infinity;
  } else if(now>=brush.nextCrack || now>=brush.secondCrack) {
    demoSound.cue('Lightning');
    brush.lastDischarge=now;
    brush.largeDischarge=false;
    if(now>=brush.secondCrack) brush.secondCrack=Infinity;
    if(now>=brush.nextCrack) {
      brush.nextCrack=now+2500+Math.random()*3000;
      if(Math.random()<.22) brush.secondCrack=now+85;
    }
  }
}

function draw(now) {
  frame=0;
  const dt=clamp((now-lastFrame)/1000,.001,.04);
  lastFrame=now;
  const active=activeBrushes();
  const dotMoving=stepCursors(active,now,dt);
  const first=terrainAt(scrollTop), last=terrainAt(scrollTop+canvas.clientHeight-.1);
  const current=terrainAt(scrollTop+h*.5);
  [...nav.children].forEach((a,i)=>a.setAttribute('aria-current',String(i===current)));
  for(const brush of active) {
    if(now-brush.lastStroke>strokeIdleMs) {
      if(brush.jellyArmed) pulse(brush,'Rebound');
      brush.jellyArmed=false;
      brush.cuttingMud=false;
      if(!brush.fieldContact) {
        const restingOnMud=brush.hoverY!==null && terrainAt(scrollTop+brush.hoverY)===2;
        const idleDuty=restingOnMud ? mudDuty : 0;
        if(brush.duty!==idleDuty) {
          setDuty(brush,idleDuty);
          if(restingOnMud && brush.ready) sendTerrain(brush,'drive/'+idleDuty+'/0');
        }
      }
    }
    if(now-brush.lastPulse>150) brush.labels.pulse.classList.remove('flash');
    if(brush.hoverY===null) brush.labels.material.value=surfaceNames[current];
  }
  const strongestField=Math.max(...active.map(brush=>brush.fieldContact?.strength || 0));
  if(strongestField) demoSound.motion('Field',strongestField,true);
  else if(fieldSound) demoSound.stop();
  fieldSound=strongestField>0;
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
    ctx.translate(0,h*electricFieldIndex);
    const contacts=active.filter(brush=>brush.fieldContact?.strength>0).map(brush=>{
      updateDischarges(brush,now);
      const fade=brush.largeDischarge ? 300 : 180;
      return {...brush.fieldContact,flash:Math.max(0,1-(now-brush.lastDischarge)/fade)**2,
              largeDischarge:brush.largeDischarge};
    });
    drawElectricity(ctx,coil,contacts,now/1000);
  }
  ctx.restore();
  if(last===electricFieldIndex || dotMoving || rolling || marks.length || particles.length || flexes.length || jelly.awake ||
      active.some(brush=>now-brush.lastStroke<=strokeIdleMs || now-brush.lastPulse<180)) drawSoon();
}
resize();
showMode();
if(bridge) {
  poll();
  pollMice();
}
