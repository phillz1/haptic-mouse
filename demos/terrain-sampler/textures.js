// Deterministic material detail in CSS-pixel coordinates. Contact tests use the
// same grain, knots and rib positions as the rasterized surfaces.
'use strict';
const surfaceNames = ['Metal', 'Gravel', 'Mud', 'Wood', 'Ridges', 'Jelly', 'Electric field'];
const swatches = ['#b6bec8', '#b8ab93', '#ab7655', '#dc9a5e', '#8aaf90', '#e783ad', '#a7a1ff'];
const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
function hash(x, y) {
  let n = Math.imul(x + 17, 1597334677) ^ Math.imul(y + 59, 3812015801);
  n = Math.imul(n ^ n >>> 16, 2246822519);
  return ((n ^ n >>> 13) >>> 0) / 4294967296;
}
function noise(x, y) {
  const i = Math.floor(x), j = Math.floor(y);
  let u = x-i, v = y-j;
  u *= u*(3-2*u);
  v *= v*(3-2*v);
  const a = hash(i,j), b = hash(i,j+1);
  return (a+(hash(i+1,j)-a)*u)*(1-v) + (b+(hash(i+1,j+1)-b)*u)*v;
}
function knots(w,h) {
  return [[w*.29,h*.36],[w*.74,h*.62],[w*.83,h*.19]];
}
function grainY(x,y,centers) {
  let bend = 10*Math.sin(x/146+y/120) + 4*Math.sin(x/73-y/60);
  for (const [cx,cy] of centers) {
    const dx = (x-cx)/90, dy = (y-cy)/34;
    bend -= 27*dy*Math.exp(-dx*dx-dy*dy);
  }
  return y+bend;
}
function ribCoordinate(x,y) { return (x + .17*y + 6*Math.sin(y/95))/46; }
function ribHeight(phase) { return ((1+Math.cos(phase*Math.PI*2))*.5)**3; }

function makeTexture(kind,w,h) {
  const tile=document.createElement('canvas');
  // Render once per visible material. Limit backing pixels on large displays.
  const step=Math.max(1.6,Math.sqrt(w*h/320000));
  tile.width=Math.ceil(w/step); tile.height=Math.ceil(h/step);
  const ctx=tile.getContext('2d');
  const pixels=ctx.createImageData(tile.width,tile.height);
  const centers=knots(w,h);
  const colors=[
    [[24,28,34],[196,203,211]], [[51,48,47],[164,146,120]],
    [[48,30,26],[171,116,81]], [[73,34,20],[219,154,90]],
    [[28,59,52],[152,184,151]], [[97,22,69],[251,152,192]]
  ];
  const [dark,light]=colors[kind];
  for(let row=0;row<tile.height;row++) for(let col=0;col<tile.width;col++) {
    const x=col*w/tile.width, y=row*h/tile.height;
    const cloud=noise(x/160,y/160), grit=hash(col,row);
    const detail=noise(x/29,y/29);
    let v;
    switch(kind) {
      case 0: {
        const grain=noise(x/135,y*.48);
        const reflection=(x/w+.35*y/h-.64)/.24;
        v=.22+.27*grain+.1*hash(row,17)+.29*Math.exp(-reflection*reflection);
        break;
      }
      case 1: v=.15+.32*cloud+.27*detail+.37*grit;break;
      case 2: {
        const flow=noise(x/105+cloud*3,y/46+detail*.16);
        v=.12+.32*cloud+.35*flow+.16*Math.cos(flow*30)+.05*grit;
        break;
      }
      case 3: {
        const g=grainY(x,y,centers);
        v=.44+.2*cloud+.24*noise(x/135,g/3)+.1*Math.sin(g*.6)-.19*Math.exp(-((Math.sin(g/8)*4)**2));
        for(const [cx,cy] of centers) {
          const r=Math.hypot((x-cx)/46,(y-cy)/17);
          if(r<1.5) v+=(1-r/1.5)*(.18*Math.sin(r*28)-.34);
        }
        break;
      }
      case 4: {
        const phase=ribCoordinate(x,y);
        v=.19+.42*ribHeight(phase)-.21*Math.sin(phase*2*Math.PI)+.12*detail+.075*grit;
        break;
      }
      default: {
        const folds=noise(x/160+cloud*2,y/96+cloud);
        v=.21+.48*folds+.17*cloud+.22*Math.exp(-((folds-.55)**2)*1600)+.04*grit;
      }
    }
    const offset=(row*tile.width+col)*4;
    for(let k=0;k<3;k++) pixels.data[offset+k]=dark[k]+(light[k]-dark[k])*v;
    pixels.data[offset+3]=255;
  }
  ctx.putImageData(pixels,0,0);
  if (kind===5) {
    // Trapped air gives the eye small landmarks to follow as jelly deforms.
    ctx.scale(tile.width/w,tile.height/h);
    const count=Math.ceil(w*h/3400);
    for(let i=0;i<count;i++) {
      const x=hash(i,38)*w, y=hash(i,58)*h;
      const r=8*hash(i,78)**3+.55;
      const glass=ctx.createRadialGradient(x-r*.22,y-r*.33,r*.12,x,y,r);
      glass.addColorStop(0,'#ffe8ee58');
      glass.addColorStop(.55,'#ffffff08');
      glass.addColorStop(.88,'#53143d50');
      glass.addColorStop(1,'#f7ffff38');
      ctx.fillStyle=glass; ctx.beginPath(); ctx.arc(x,y,r,0,Math.PI*2); ctx.fill();
    }
  }
  return tile;
}
