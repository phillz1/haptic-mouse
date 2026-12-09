'use strict';
const RADIUS = .5;
const EPS = .00001;
const MUD_DRAG = 22;
const MIN_FIELD_BUZZ = 25, MAX_FIELD_BUZZ = 100;
const REST_DELAY = .1;
const within = (x, y, [left, top, width, height]) =>
    x >= left && y >= top && x < left + width && y < top + height;
const near = (p, [x, y], distance = .83) => Math.hypot(p.x - x, p.y - y) <= distance;
const clamp = (v, low, high) => Math.max(low, Math.min(high, v));
const overlap = (p, [x, y, w, h]) =>
    Math.hypot(p.x - clamp(p.x, x, x + w), p.y - clamp(p.y, y, y + h)) < RADIUS + EPS;

// Partition the complement of the walkable area into exact solid rectangles.
// Splitting at electric-zone edges gives drawing and collision identical rails.
function wallsFor(room) {
  const cuts = [...room.floor, ...(room.live || [])];
  const coordinates =
      (axis, limit) => [...new Set([0, limit, ...cuts.flatMap(r => [r[axis], r[axis] + r[axis + 2]])])]
                           .sort((a, b) => a - b);
  const xs = coordinates(0, BOARD_WIDTH), ys = coordinates(1, BOARD_HEIGHT), walls = [];
  for (let j = 1; j < ys.length; j++)
    for (let i = 1; i < xs.length; i++) {
      const x = xs[i - 1], y = ys[j - 1], w = xs[i] - x, h = ys[j] - y;
      const contains = r => within(x + w / 2, y + h / 2, r);
      if (!room.floor.some(contains)) walls.push([x, y, w, h, (room.live || []).some(contains)]);
    }
  for (const barrier of room.liveBarriers || []) walls.push([...barrier, true]);
  return walls;
}

// Sweep a circle against the four faces and rounded corners of a rectangle.
function sweep(p, dx, dy, rect) {
  const [x, y, w, h] = rect;
  let hit = null;
  function accept(t, nx, ny) {
    if (t >= -EPS && t <= 1 && dx * nx + dy * ny < -1e-9 && (!hit || t < hit.t))
      hit = {t: Math.max(0, t), nx, ny, live: rect[4] === true};
  }
  for (const sign of [-1, 1]) {
    if (dx * sign < 0) {
      const t = ((sign < 0 ? x : x + w) + sign * RADIUS - p.x) / dx, py = p.y + t * dy;
      if (py >= y && py <= y + h) accept(t, sign, 0);
    }
    if (dy * sign < 0) {
      const t = ((sign < 0 ? y : y + h) + sign * RADIUS - p.y) / dy, px = p.x + t * dx;
      if (px >= x && px <= x + w) accept(t, 0, sign);
    }
  }
  const a = dx * dx + dy * dy;
  if (a === 0) return hit;
  for (const sx of [-1, 1])
    for (const sy of [-1, 1]) {
      const ox = p.x - (sx < 0 ? x : x + w), oy = p.y - (sy < 0 ? y : y + h);
      const b = ox * dx + oy * dy, c = ox * ox + oy * oy - RADIUS * RADIUS, disc = b * b - a * c;
      if (b >= 0 || disc < 0) continue;
      const t = (-b - Math.sqrt(disc)) / a, nx = (ox + t * dx) / RADIUS, ny = (oy + t * dy) / RADIUS;
      if (nx * sx >= 0 && ny * sy >= 0) accept(t, nx, ny);
    }
  return hit;
}

function wallEdges(room, walls) {
  const edges = [];
  for (const [x, y, w, h, live] of walls) {
    for (const [ax, ay, bx, by, nx, ny] of [
             [x, y, x + w, y, 0, -1], [x, y + h, x + w, y + h, 0, 1], [x, y, x, y + h, -1, 0],
             [x + w, y, x + w, y + h, 1, 0]]) {
      const mx = (ax + bx) / 2 + nx * .001, my = (ay + by) / 2 + ny * .001;
      if (room.floor.some(r => within(mx, my, r)))
        edges.push({ax, ay, bx, by, nx, ny, live});
    }
  }
  return edges;
}

class Maze {
  constructor(room, onCue = () => {}) {
    this.room = room;
    this.cue = onCue;
    this.walls = wallsFor(room);
    this.edges = wallEdges(room,this.walls);
    this.liveEdges = this.edges.filter(edge => edge.live);
    this.pucks = room.starts.map(([x, y]) => ({
                                   x,
                                   y,
                                   facing: 1,
                                   vx: 0,
                                   vy: 0,
                                   checkpoint: [x, y],
                                   frozenUntil: -2,
                                   blockedUntil: 0,
                                   onFrost: false,
                                   onClock: false,
                                   contact: false,
                                   surfaceDrag: 0,
                                   lastPush: -1,
                                   zap: null,
                                   trail: []
                                 }));
    this.active = 0;
    this.time = 0;
    this.contacts = 0;
    this.done = false;
    this.open = new Set();
    this.latched = new Set();
    this.grooves = new Map();
    this.simultaneous = false;
    this.zap = null;
    this.race = null;
    this.updateGates();
  }
  get puck() {
    return this.pucks[this.active];
  }
  get drag() {
    return this.dragFor(this.active);
  }
  dragFor(player) {
    const p = this.pucks[player];
    const age = this.time - p.frozenUntil;
    const thaw = age >= 0 && age < THAW_SECONDS ? Math.ceil(9 * (1 - age / THAW_SECONDS)) : 0;
    const restingInMud = !this.done && (this.simultaneous || player === this.active) &&
        this.time >= Math.max(p.frozenUntil, p.blockedUntil) &&
        this.time - p.lastPush > REST_DELAY && this.terrain(p.x, p.y) === 'mud';
    return Math.min(24, (restingInMud ? MUD_DRAG : p.surfaceDrag) + thaw);
  }
  get buzz() {
    return this.buzzFor(this.active);
  }
  spinnerAngle(arm, time) {
    return time * 2 * Math.PI / arm.period;
  }
  // Minimum distance to the rounded arm over the elapsed rotation. If it
  // swept across the puck's bearing, the closest point lies on that radius.
  spinnerClearance(p, since = this.time) {
    let clearance = Infinity;
    for (const arm of this.room.spinners || [])
      clearance = Math.min(clearance, this.armClearance(arm, p, since));
    return clearance;
  }
  armClearance(arm, p, since) {
    const dx = p.x - arm.x, dy = p.y - arm.y, distance = Math.hypot(dx,dy);
    const reach = distance - arm.length;
    if (reach > RADIUS + arm.radius + 1.8) return reach - RADIUS - arm.radius;
    const start = this.spinnerAngle(arm, since), end = this.spinnerAngle(arm, this.time);
    const turn = 2 * Math.PI;
    const bearing = ((Math.atan2(dy,dx) - start) % turn + turn) % turn;
    const distanceAt = angle => {
      const x = Math.cos(angle), y = Math.sin(angle);
      const projection = clamp(dx*x + dy*y, 0, arm.length);
      return Math.hypot(dx - x*projection, dy - y*projection);
    };
    const nearest = bearing <= end-start ? Math.max(0,reach) :
        Math.min(distanceAt(start),distanceAt(end));
    return nearest - arm.radius - RADIUS;
  }
  buzzFor(player) {
    const p = this.pucks[player];
    if (this.done || this.time < Math.max(p.blockedUntil,p.frozenUntil)) return 0;
    // Clearance from the traveler's rim to the same live edge used for drawing.
    const range = 1.8;
    let clearance = Math.min(range, this.spinnerClearance(p));
    for (const {ax,ay,bx,by} of this.liveEdges) {
      const x = clamp(p.x, Math.min(ax,bx), Math.max(ax,bx));
      const y = clamp(p.y, Math.min(ay,by), Math.max(ay,by));
      clearance = Math.min(clearance, Math.hypot(p.x-x,p.y-y)-RADIUS);
    }
    if (clearance >= range) return 0;
    const proximity = 1 - Math.max(0,clearance) / range;
    // Leave more room for a noticeable rise as the puck drifts toward a rail.
    return Math.round(MIN_FIELD_BUZZ + (MAX_FIELD_BUZZ - MIN_FIELD_BUZZ) * proximity ** 4);
  }
  terrain(x, y) {
    for (const name of ['frost', 'ice', 'mud'])
      if (this.room[name]?.some(r => within(x, y, r))) return name;
    return 'dry';
  }
  stopMotion(player = this.active) {
    const p = this.pucks[player];
    p.surfaceDrag = 0;
    p.vx = p.vy = 0;
  }
  swap() {
    if (this.simultaneous || this.pucks.length < 2 || this.done) return;
    this.stopMotion();
    this.active = 1 - this.active;
    this.stopMotion();
    this.cue('stop');
  }
  updateRace(player = this.active) {
    const timer = this.room.timer;
    if (!timer || this.latched.has(timer.gate)) return;
    const p = this.pucks[player];
    const entered = near(p, timer.pad) && !p.onClock;
    p.onClock = near(p, timer.pad);
    if (this.race) {
      const runner = this.pucks[this.race.runner];
      if (this.time >= this.race.deadline) {
        this.race = null;
        this.cue('timeout');
      } else if (within(runner.x, runner.y, timer.finish)) {
        this.latched.add(timer.gate);
        this.race = null;
        this.cue('shutterCleared');
      }
    } else if (entered && this.time >= p.blockedUntil) {
      this.race = {runner: player, deadline: this.time + timer.seconds};
      this.cue('countdown');
    }
  }
  updateGates() {
    const room = this.room;
    for (const gate of room.gates || []) {
      const id = gate[4], plates = (room.plates || []).filter(p => p[2] === id);
      const pressed = plates.length > 0 && plates.every(s => this.pucks.some(p => near(p, s)));
      if ((pressed && room.latchTogether?.includes(id)) ||
          room.latches?.some(s => s[2] === id && this.pucks.some(p => near(p, s))))
        this.latched.add(id);
      const wasOpen = this.open.has(id);
      const timed = this.race && id === room.timer.gate;
      if (timed || pressed || this.latched.has(id))
        this.open.add(id);
      else if (!(room.gates.some(g => g[4] === id && this.pucks.some(p => overlap(p, g)))))
        this.open.delete(id);
      if (wasOpen !== this.open.has(id) && id !== room.timer?.gate)
        this.cue(wasOpen ? 'gateClosed' : 'gateOpened');
    }
  }
  zapPlayer(player) {
    const p = this.pucks[player];
    this.contacts++;
    this.zap = p.zap = {x: p.x, y: p.y, at: this.time};
    if (this.race?.runner === player) this.race = null;
    [p.x, p.y] = p.checkpoint;
    p.blockedUntil = this.time + .35;
    p.contact = false;
    p.trail = [];
    this.stopMotion(player);
    this.cue('zap', player);
    this.updateGates();
  }
  slide(player, dx, dy) {
    const p = this.pucks[player];
    let touching = false;
    const solids = this.walls.concat((this.room.gates || []).filter(g => !this.open.has(g[4])));
    for (let n = 0; n < 3 && Math.hypot(dx, dy) > EPS; n++) {
      let first = null;
      for (const rect of solids) {
        const [x, y, w, h] = rect;
        if (p.x + Math.max(dx, 0) + RADIUS < x || p.x + Math.min(dx, 0) - RADIUS > x + w ||
            p.y + Math.max(dy, 0) + RADIUS < y || p.y + Math.min(dy, 0) - RADIUS > y + h)
          continue;
        const hit = sweep(p, dx, dy, rect);
        if (hit && (!first || hit.t < first.t || (hit.live && hit.t === first.t))) first = hit;
      }
      if (!first) {
        p.x += dx;
        p.y += dy;
        break;
      }
      const {t, nx, ny, live} = first;
      p.x += dx * t;
      p.y += dy * t;
      if (live) {
        this.zapPlayer(player);
        return 'zap';
      }
      p.x += EPS * nx;
      p.y += EPS * ny;
      touching = true;
      const normal = dx * nx + dy * ny;
      dx = (1 - t) * (dx - normal * nx);
      dy = (1 - t) * (dy - normal * ny);
    }
    if (touching && !p.contact) {
      this.contacts++;
      this.cue('wall', player);
    }
    if (touching)
      p.contact = true;
    else if (p.contact)
      p.contact = solids.some(s => overlap(p, s));
    return touching ? 'wall' : 'clear';
  }
  grooveKey(x, y) {
    return Math.floor(x * 3) + ':' + Math.floor(y * 3);
  }
  move(dx, dy) {
    this.movePlayer(this.active, dx, dy);
  }
  movePlayer(player, dx, dy, inertia = false) {
    const p = this.pucks[player];
    if (this.done || this.time < Math.max(p.frozenUntil, p.blockedUntil)) return;
    const distance = Math.hypot(dx, dy);
    if (!distance) return;
    if (Math.abs(dx) > .02) p.facing = Math.sign(dx);
    // Short samples detect terrain, plates and exits along the entire sweep.
    const steps = Math.ceil(Math.min(distance, 64) / .16);
    dx = dx / distance * Math.min(distance, 64) / steps;
    dy = dy / distance * Math.min(distance, 64) / steps;
    for (let i = 0; i < steps; i++) {
      const terrain = this.terrain(p.x, p.y);
      let scale = 1, drag = 0;
      if (terrain === 'mud') {
        const lead = .55 / Math.hypot(dx, dy);
        const key = this.grooveKey(p.x + dx * lead, p.y + dy * lead);
        const fresh = this.time - (this.grooves.get(key)?.at ?? -20) < 8;
        scale = fresh ? 0.84 : 0.58;
        drag = fresh ? 0 : MUD_DRAG;
        this.grooves.set(this.grooveKey(p.x, p.y), {x: p.x, y: p.y, at: this.time});
      }
      scale *= clamp(.5 + (this.time - p.frozenUntil) / (2 * THAW_SECONDS), .5, 1);
      const result = this.slide(player, dx * scale, dy * scale);
      if (result === 'zap') return;
      if (this.spinnerClearance(p) <= 0) {
        this.zapPlayer(player);
        return;
      }
      p.surfaceDrag = result === 'wall' ? 15 : drag;
      p.lastPush = this.time;
      const next = this.terrain(p.x, p.y);
      if (next === 'ice') {
        if (!inertia) {
          const speed = Math.min(distance * 15, 8) / Math.hypot(dx, dy);
          p.vx = dx * speed;
          p.vy = dy * speed;
        }
        if (result === 'wall') p.vx = p.vy = 0;
        p.trail.push({x: p.x, y: p.y, at: this.time});
        if (p.trail.length > 90) p.trail.shift();
      } else
        p.vx = p.vy = 0;
      if (next === 'frost' && !p.onFrost) {
        p.onFrost = true;
        p.frozenUntil = this.time + FREEZE_SECONDS;
        this.stopMotion(player);
        this.cue('freeze', player);
        return;
      }
      p.onFrost = next === 'frost';
      for (const pad of this.room.checkpoints || [])
        if (near(p, pad) && p.checkpoint !== pad) {
          p.checkpoint = pad;
          this.cue('checkpoint');
        }
      this.updateRace(player);
      this.updateGates();
      if (this.room.exits.every(s => this.pucks.some(q => near(q, s)))) {
        this.done = true;
        this.pucks.forEach((_, i) => this.stopMotion(i));
        this.cue('finish');
        return;
      }
      if (inertia && next !== 'ice') return;
    }
  }
  tick(seconds) {
    if (this.done) return;
    const previousTime = this.time;
    this.time += seconds;
    if (this.room.spinners) this.pucks.forEach((p, player) => {
      if (this.time >= p.blockedUntil && this.spinnerClearance(p, Math.max(previousTime, p.blockedUntil)) <= 0)
        this.zapPlayer(player);
    });
    if (this.race) {
      this.updateRace();
      this.updateGates();
    }
    const players = this.simultaneous ? this.pucks.keys() : [this.active];
    const dt = Math.min(seconds, .05);
    for (const player of players) {
      const p = this.pucks[player];
      if (Math.hypot(p.vx, p.vy) > .08) {
        this.movePlayer(player, p.vx * dt, p.vy * dt, true);
        p.vx *= Math.exp(-dt * 5);
        p.vy *= Math.exp(-dt * 5);
      }
      if (this.time - p.lastPush > REST_DELAY) p.surfaceDrag = 0;
    }
  }
}
