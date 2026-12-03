// The windings, arcs and contact test share the coil's local coordinate system.
const electricFieldIndex = 6;
function coilGeometry(width,height) {
  const radius=Math.min(width*.46,height*.40);
  return {x:width*(width>650?.59:.5), y:height*.46, radius, buzzRadius:radius*1.2};
}
function fieldStrength(distance,radius) {
  const inward=clamp(1-distance/radius,0,1);
  return inward*inward*(3-2*inward);
}
function circle(c,x,y,r) {
  c.beginPath(); c.arc(x,y,r,0,Math.PI*2);
}
function glow(c,x,y,r,center,edge) {
  const light=c.createRadialGradient(x,y,0,x,y,r);
  light.addColorStop(0,center); light.addColorStop(1,edge);
  c.fillStyle=light; c.fillRect(x-r,y-r,r*2,r*2);
}

function makeCoilPlate(width,height,coil) {
  const tile=document.createElement('canvas');
  tile.width=width; tile.height=height;
  const c=tile.getContext('2d'), r=coil.radius;
  c.fillStyle='#070e1c'; c.fillRect(0,0,width,height);
  c.translate(coil.x,coil.y);
  glow(c,0,0,r*1.65,'#243953','#070e1c00');
  c.fillStyle='#7195af35';
  for(let x=-Math.ceil(width/22)*22;x<width;x+=22)
    for(let y=-Math.ceil(height/22)*22;y<height;y+=22) c.fillRect(x,y,1,1);
  for(const scale of [.32,.54,.76,1]) {
    circle(c,0,0,r*scale); c.strokeStyle='#88adcd33'; c.lineWidth=1; c.stroke();
  }
  for(let i=0;i<120;i++) {
    const angle=i*Math.PI/60, length=i%10===0?9:3;
    c.beginPath(); c.moveTo(r*Math.cos(angle),r*Math.sin(angle));
    c.lineTo((r+length)*Math.cos(angle),(r+length)*Math.sin(angle));
    c.strokeStyle=i%10===0?'#a7c9d185':'#709db34a'; c.stroke();
  }
  const metal=c.createLinearGradient(-r*.22,-r*.18,r*.22,r*.18);
  for(const [at,color] of [[0,'#442b36'],[.21,'#c78c65'],[.36,'#ffe2ac'],[.52,'#98584a'],[.68,'#552f35'],[.88,'#e3a779'],[1,'#714346']])
    metal.addColorStop(at,color);
  circle(c,0,0,.237*r); c.fillStyle='#061020'; c.fill();
  // One continuous copper winding seen from above.
  c.beginPath();
  for(let i=0;i<=1024;i++){
    const turns=i/1024, angle=turns*Math.PI*16, radius=r*(.092+.135*turns);
    c.lineTo(radius*Math.cos(angle),radius*Math.sin(angle));
  }
  c.lineWidth=Math.max(1,r*.011); c.strokeStyle=metal; c.stroke();
  const cap=c.createRadialGradient(-.031*r,-.045*r,0,0,0,.096*r);
  for(const [at,color] of [[0,'#fff'],[.17,'#d6f6ff'],[.4,'#9ac1df'],[.64,'#42456b'],[.85,'#141e39'],[1,'#899bbd']])
    cap.addColorStop(at,color);
  circle(c,0,0,.096*r); c.fillStyle=cap; c.fill();
  return tile;
}

function discharge(c,x,y,ex,ey,time,seed,power) {
  const dx=ex-x, dy=ey-y, length=Math.hypot(dx,dy);
  if(length<2) return;
  const nx=-dy/length, ny=dx/length;
  const path=new Path2D();
  path.moveTo(x,y);
  for(let i=1;i<=24;i++){
    const u=i/24;
    const bend=Math.sin(Math.PI*u)*length*
      (.24*(noise(u*5+seed,time*6)-.5)+.12*(noise(i+seed,time*11)-.5));
    const px=x+u*dx+nx*bend, py=y+u*dy+ny*bend;
    path.lineTo(px,py);
    if(i===9 || i===16){
      const side=i===9?1:-1;
      path.lineTo(px+dx*.05+nx*length*.045*side,py+dy*.05+ny*length*.045*side);
      path.lineTo(px+dx*.10+nx*length*.065*side,py+dy*.10+ny*length*.065*side);
      path.moveTo(px,py);
    }
  }
  c.globalAlpha=power;
  for(const [width,color] of [[8,'#635aff30'],[3,'#8b8dffbb'],[1,'#e6faff']]){
    c.lineWidth=width; c.strokeStyle=color; c.stroke(path);
  }
  c.globalAlpha=1;
}

function drawElectricity(c,coil,contacts,seconds) {
  const r=coil.radius, strength=Math.max(0,...contacts.map(contact=>contact.strength));
  c.save(); c.translate(coil.x,coil.y); c.globalCompositeOperation='lighter';
  glow(c,0,0,r*(.32+.18*strength),'#685cba5c','#35206300');
  for(let i=0;i<5;i++){
    const angle=i*2.4+seconds*.12+.45*Math.sin(seconds*.71+i);
    const reach=r*(.26+.13*noise(i,seconds*1.6)+strength*.12);
    const ax=Math.cos(angle), ay=Math.sin(angle);
    discharge(c,ax*r*.09,ay*r*.09,ax*reach,ay*reach,seconds,i*91,.44+.18*Math.sin(seconds*2+i));
  }
  for(const contact of contacts){
    const {strength,flash,largeDischarge}=contact;
    const x=contact.x-coil.x,y=contact.y-coil.y;
    const angle=Math.atan2(y,x), halo=9+strength*18;
    if(flash>0){
      const spread=largeDischarge ? 1.7 : 1.2;
      const brightness=largeDischarge ? .26 : .18;
      glow(c,x*.45,y*.45,r*spread,'rgba(120,150,245,'+flash*brightness+')','#384eb600');
      discharge(c,r*.12*Math.cos(angle+.6),r*.12*Math.sin(angle+.6),x,y,seconds,82,flash);
    }
    discharge(c,r*.09*Math.cos(angle),r*.09*Math.sin(angle),x,y,seconds,47,strength);
    glow(c,x,y,halo*1.8,'rgba(105,135,255,'+strength*.65+')','#605aff00');
    c.strokeStyle='rgba(179,219,255,'+strength*.85+')'; c.lineWidth=1.3;
    for(let i=0;i<3;i++){
      const a=seconds*2+i*2.095;
      c.beginPath(); c.arc(x,y,halo+2*Math.sin(seconds*4),a,a+1.27); c.stroke();
    }
  }
  c.restore();
}
