// Run with node tests/maze.cjs. Every route uses relative movement and swaps.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const dir = path.resolve(__dirname, '../demos/maze');
const source = ['rooms.js', 'engine.js'].map(f=>fs.readFileSync(path.join(dir,f),'utf8')).join('\n');
const {Maze,rooms}=vm.runInNewContext(source+'\n;({Maze,rooms})');

const routes=[
  [[40,20],[40,14],[12,14],[12,7],[32,7],[32,3],[44,3]],
  [[18,13],[18,17],[32,17],[32,13],[43,13],[43,4],[8,4],[8,8],[5,8],[5,20]],
  [[43,20],[43,11],[37,11],[33,12.3],[28,12.3],[25,9.6],[18.5,9.6],
    [16.8,12.3],[11.3,12.3],[8,11],[6,11],[6,4],[30,4],[30,6],[44,6]],
  [[16,20],[16,13],[8,13],[8,5],[24,5],[24,17],[35,17],[35,8],[45,8]],
  [[6,20.8],[8.7,20.8],[11,20],[11,16],[3.5,16],[3.5,11],[3.1,10.5],[3.5,16],[11,16],[12.7,15.2],[15.1,15.2],[17,16],[17,20],[19.5,20],[24,20.8],[26.4,20.8],[28.5,19.2],[30.9,19.2],[32.6,20.8],[35,20.8],[38,20],[38,14],[35,14],[35,9],[30,9],[30,5],[24,5],[24,11],[7,11],[7,4],[3,4]],
  [[7,4],'swap',[8,12],[19,12],[19,6],[29,6],[29,16],[40,16],[42,6],[43,18],'swap',
    [8,12],[19,12],[19,6],[29,6],[29,16],[40,16],[43,9]],
  [[6,6],'swap',[6,6],[21,6],[21,3.5],[31,3.5],[31,8],[43,8],[43,6],'swap',
    [6,17],[16,17],[16,20],[17.4,20.7],[19.7,20.7],[20.9,19.3],[23.2,19.3],
    [24.4,20.7],[26.7,20.7],[28,20],[28,15],[42,15],[42,20]],
  [[5,3],'swap',[5,21],[5,12],[16,12],[16,19],'swap',
    [5,12],[16,12],[16,6],[20.7,6],[22.7,6],[23.6,6],[23.6,9.5],[31,9.5],[31,5],[43,5],
    [44,12],[44,5],'swap',[18.5,19.55],[20.3,19.55],[20.9,18.45],[22.8,18.45],[24,19],[24,15],[33,15],[33,20],[44,20]]
];

function go(maze,x,y) {
  for(let i=0;i<800;i++) {
    const dx=x-maze.puck.x,dy=y-maze.puck.y,dist=Math.hypot(dx,dy);
    if(maze.done || dist<.04)return;
    const stride = maze.race ? .40 : .16;
    maze.move(dx*Math.min(1,stride/dist),dy*Math.min(1,stride/dist));maze.tick(.016);
  }
  assert.fail(maze.room.name+' stalled near '+[maze.puck.x,maze.puck.y]+' targeting '+[x,y]);
}
assert.equal(rooms[2].timer.seconds,3);
assert.equal(rooms[4].timer.seconds,1.3);
assert.equal(rooms[7].timer.seconds,6);
for(const [i,route] of routes.entries()){
  const maze=new Maze(rooms[i]);
  for(const step of route) if(step==='swap')maze.swap();else go(maze,...step);
  assert(maze.done,rooms[i].name);
  assert.equal(maze.zap,null,'The intended path must clear the electric rails');
}
// Brushing any of the three live walls in the lower mud lane zaps that traveler.
for(const [x,y,,height] of rooms[6].liveBarriers) {
  const maze=new Maze(rooms[6]);
  const p=maze.pucks[1];
  p.x=x-1; p.y=y+height/2;
  assert.equal(maze.terrain(p.x,p.y),'mud');
  assert(maze.buzzFor(1)>0);
  maze.movePlayer(1,2,0);
  assert(p.zap);
  assert.deepEqual([p.x,p.y],[...rooms[6].starts[1]]);
}
// Following the main corridor without taking the branch must stop at gate I.
const noKey=new Maze(rooms[4]);
for(const step of [[6,20.8],[8.7,20.8],[11,20],[11,16],[12.7,15.2],
    [15.1,15.2],[17,16],[17,20],[19.5,20]])go(noKey,...step);
noKey.move(4,0);
assert(!noKey.open.has('I') && noKey.puck.x<=20.5);
// Both late solo routes are viable, including the longer timed frost detour.
const outer=new Maze(rooms[4]);
for(const step of routes[4].slice(0,21))go(outer,...step);
for(const step of [[45,20],[45,17],[45.8,15],[45.8,11],[44.1,9.5],[44.1,5.5],
    [43,3.8],[40,3.8],[32.8,3.8],[30,4],[30,5],...routes[4].slice(26)])go(outer,...step);
assert(outer.done && outer.latched.has('T'));

// Approach each electrified finger from inside its lane.
for(const [x,y,w,h] of rooms[4].liveBarriers) {
  const m=new Maze(rooms[4]);
  m.puck.x=x-1.1; m.puck.y=y+h/2;
  assert(['ice','mud'].includes(m.terrain(m.puck.x,m.puck.y)));
  assert(m.buzz>0); m.move(1.2,0);
  assert(m.zap && m.contacts===1);
}

const wire=new Maze(rooms[3]);
go(wire,11,20);wire.move(42,-42);
assert.equal(wire.contacts,1);assert.deepEqual([wire.puck.x,wire.puck.y],[4,20]);
wire.move(0,-42);assert.equal(wire.contacts,1);
wire.tick(.36);
for(const step of routes[3].slice(0,7))go(wire,...step);
go(wire,35,11);wire.move(.2,0);
assert.equal(wire.contacts,2);assert.deepEqual([wire.puck.x,wire.puck.y],[35,17]);

const warning=new Maze(rooms[3]);
assert.equal(warning.buzz,0);
go(warning,11,20);const central=warning.buzz;
go(warning,11,19.2);const close=warning.buzz;
assert(close>central && central>=25 && close<100);
warning.tick(.2);assert.equal(warning.buzz,close);
go(warning,11,20);assert(warning.buzz<close);
warning.move(0,-3);assert.equal(warning.buzz,0);
const fieldEdge=new Maze(rooms[0]);
fieldEdge.liveEdges=[{ax:10,ay:10,bx:10,by:20}];
fieldEdge.puck.y=15;
fieldEdge.puck.x=12.31;assert.equal(fieldEdge.buzz,0);
fieldEdge.puck.x=12.29;assert.equal(fieldEdge.buzz,25);
fieldEdge.puck.x=10.5;assert.equal(fieldEdge.buzz,100);
fieldEdge.liveEdges.push({ax:11.3,ay:10,bx:11.3,by:20});
fieldEdge.puck.x=10.65;const centeredBuzz=fieldEdge.buzz;
fieldEdge.puck.x=10.55;const nearRailBuzz=fieldEdge.buzz;
assert(nearRailBuzz-centeredBuzz>=14);
fieldEdge.puck.x=10.75;assert.equal(fieldEdge.buzz,nearRailBuzz);

const mud=new Maze({...rooms[0],mud:[[0,0,50,24]]});
assert.equal(mud.drag,22);
mud.move(.1,0);assert.equal(mud.drag,22);
mud.grooves.set(mud.grooveKey(mud.puck.x+.55,mud.puck.y),{at:mud.time});
mud.move(.1,0);assert.equal(mud.drag,0);
mud.tick(.11);assert.equal(mud.drag,22);

const thaw=new Maze(rooms[2]);thaw.puck.frozenUntil=1.5;
thaw.tick(1.5);assert.equal(thaw.drag,9);
thaw.tick(1);assert.equal(thaw.drag,5);
thaw.tick(.99);assert.equal(thaw.drag,1);
thaw.tick(.02);assert.equal(thaw.drag,0);
const gates=new Maze(rooms[5]);
go(gates,7,4);gates.swap();go(gates,8,12);go(gates,14.4,12);
gates.swap();go(gates,4,8);assert(gates.open.has('I'),'Occupied gate stays open');

const vault=new Maze(rooms[7]);
for(const step of routes[7].slice(0,12)) if(step==='swap')vault.swap();else go(vault,...step);
assert(vault.race && vault.latched.has('I') && vault.open.has('II'));
go(vault,22.7,7.28);vault.move(0,.4);
const frozen=vault.puck;
assert(frozen.frozenUntil-vault.time>1.49);
const pos=[frozen.x,frozen.y];vault.move(20,0);vault.swap();vault.tick(1.1);
assert.deepEqual([frozen.x,frozen.y],pos);assert(vault.time<frozen.frozenUntil);
vault.tick(.45);assert(vault.time>frozen.frozenUntil);
const partner=[vault.puck.x,vault.puck.y];vault.tick(vault.race.deadline-vault.time);
assert.equal(vault.race,null);assert(!vault.open.has('T'));
assert(vault.latched.has('I') && vault.open.has('II'));
assert.deepEqual([frozen.x,frozen.y],pos);
assert.deepEqual([vault.puck.x,vault.puck.y],partner);
vault.tick(.31);vault.swap();go(vault,22.7,6);assert(vault.race,'Clock rearms after timeout');

const graze=new Maze(rooms[0]);
graze.move(0,50);graze.move(0,2);assert.equal(graze.contacts,1);
assert(Math.abs(graze.puck.y-22.5)<.001);graze.move(1,1);assert(graze.puck.x>4.9);
console.log('All eight routes, both finale routes, wire clearances, long frost, shutter expiry, retries and co-op handoffs passed.');

// Both mice can move in the same game tick, including when one puck is blocked.
const dualCues = [];
const dual = new Maze(rooms[5], (kind, player) => dualCues.push([kind, player]));
dual.simultaneous = true;
const [sprig, ember] = dual.pucks;
const start = dual.pucks.map(p => p.x);
sprig.frozenUntil = dual.time + 1.5;
dual.movePlayer(0, .3, 0);
dual.movePlayer(1, .3, 0);
assert.equal(sprig.x, start[0]);
assert(ember.x > start[1]);
dual.movePlayer(1, -50, 0);
assert.deepEqual(dualCues.at(-1), ['wall', 1]);
assert.equal(dual.dragFor(0), 0);
assert.equal(dual.dragFor(1), 15);
dual.tick(.11);
assert.equal(dual.dragFor(1), 0);
dual.swap();
assert.equal(dual.active, 0);

const dualVault = new Maze(rooms[7], (kind, player) => dualCues.push([kind, player]));
dualVault.simultaneous = true;
const frost = dualVault.pucks[1];
frost.x = 22.7;
frost.y = 7.28;
dualVault.movePlayer(1, 0, .4);
assert.deepEqual(dualCues.at(-1), ['freeze', 1]);
assert.equal(dualVault.pucks[0].frozenUntil, -2);
const icy = new Maze(rooms[5]);
icy.simultaneous = true;
icy.terrain = () => 'ice';
icy.movePlayer(0, .2, 0);
icy.movePlayer(1, .2, 0);
const beforeDrift = icy.pucks.map(p => p.x);
icy.tick(.016);
assert(icy.pucks.every((p, i) => p.x > beforeDrift[i]));
console.log('Simultaneous movement, independent wall drag and frost, and ice drift passed.');

// The arm can sweep over a parked partner between frames, even if both
// endpoint poses miss. Only the struck traveler returns to its checkpoint.
assert.equal(rooms[7].spinners.length,3);
assert(!rooms[7].checkpoints.some(([x,y])=>x===33 && y===20));
for (const arm of rooms[7].spinners) {
  const rotorCues=[];
  const rotor=new Maze(rooms[7],(kind,i)=>rotorCues.push([kind,i]));
  const lower=rotor.pucks[1], safe=[17.6,19];
  Object.assign(lower,{x:17.5,y:19});
  rotor.movePlayer(1,.1,0);
  assert.deepEqual([...lower.checkpoint],safe);
  const direction=arm.y<20 ? 1 : -1;
  if(direction<0) rotor.tick(arm.period/2);
  lower.x=arm.x;
  lower.y=arm.y+direction*1.4;
  assert(rotor.buzzFor(1)>0 && rotor.buzzFor(0)===0);
  rotor.tick(arm.period/2);
  assert.deepEqual([lower.x,lower.y],safe);
  assert.deepEqual(rotorCues.at(-1),['zap',1]);
  rotor.tick(arm.period/2);
  lower.x=arm.x+direction;
  lower.y=arm.y+direction*1.4;
  rotor.movePlayer(1,0,-direction*2);
  assert.deepEqual([lower.x,lower.y],safe);
  assert.equal(rotor.contacts,2);
}
