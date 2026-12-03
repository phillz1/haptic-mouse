const gateColors = {I: '#7dd9ff', II: '#eeb1f4', III: '#9de59b', T: '#ffd16b'};

// Draw in board units so the same rail edges drive both rendering and collisions.
class BoardView {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.patterns = {};
    this.traces = [];
    this.confettiStart = null;
  }
  fit(maze) {
    const ratio = Math.min(devicePixelRatio, 2);
    const width = this.canvas.clientWidth, height = this.canvas.clientHeight;
    const pixels = Math.round(width * ratio), rows = Math.round(height * ratio);
    if (this.canvas.width !== pixels || this.canvas.height !== rows) {
      this.canvas.width = pixels;
      this.canvas.height = rows;
    }
    // Preserve the physical width of a corridor in every direction. Pan a
    // landscape board on portrait displays rather than squashing the turns.
    const sx = width / BOARD_WIDTH, sy = height / BOARD_HEIGHT;
    const similarAspect = Math.max(sx, sy) <= 1.35 * Math.min(sx, sy);
    this.scale = maze.simultaneous || similarAspect ? Math.min(sx, sy) : Math.max(sx, sy);
    const camera = (position, space, visible) =>
        visible >= space ? (space - visible) / 2 : clamp(position - visible / 2, 0, space - visible);
    const left = camera(maze.puck.x, BOARD_WIDTH, width / this.scale);
    const top = camera(maze.puck.y, BOARD_HEIGHT, height / this.scale);
    this.bounds = [left, top, width / this.scale, height / this.scale];
    const zoom = ratio * this.scale;
    this.ctx.setTransform(zoom, 0, 0, zoom, -left * zoom, -top * zoom);
  }
  pattern(name, base, ink, draw) {
    if (!this.patterns[name]) {
      const tile = document.createElement('canvas');
      tile.width = tile.height = 48;
      const c = tile.getContext('2d');
      c.fillStyle = base;
      c.fillRect(0, 0, 48, 48);
      c.strokeStyle = ink;
      c.fillStyle = ink;
      draw(c);
      const pattern = this.ctx.createPattern(tile, 'repeat');
      pattern.setTransform(new DOMMatrix().scale(1 / 32));
      this.patterns[name] = pattern;
    }
    return this.patterns[name];
  }
  gateIcon(x, y, kind, color) {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    c.fillStyle = color;
    c.strokeStyle = color;
    c.lineWidth = .1;
    c.lineCap = c.lineJoin = 'round';
    c.beginPath();
    if (kind === 'clock') {
      c.arc(0, 0, .34, 0, 2 * Math.PI);
      c.moveTo(0, -.21);
      c.lineTo(0, 0);
      c.lineTo(.16, .09);
    } else if (kind === 'key') {
      c.rotate(Math.PI / 4);
      c.arc(-.22, 0, .16, 0, 2 * Math.PI);
      c.moveTo(-.06, 0);
      c.lineTo(.36, 0);
      c.lineTo(.36, -.16);
      c.moveTo(.19, 0);
      c.lineTo(.19, -.12);
    } else {
      c.moveTo(-.17, -.02);
      c.arc(0, -.14, .17, Math.PI, 2 * Math.PI);
      c.lineTo(.17, kind === 'unlocked' ? -.14 : -.02);
      c.fillRect(-.26, -.045, .52, .35);
    }
    c.stroke();
    c.restore();
  }
  line(x, y, ex, ey, color, width) {
    const c = this.ctx;
    c.strokeStyle = color;
    c.lineWidth = width;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(ex, ey);
    c.stroke();
  }
  rails(time) {
    for (const {ax, ay, bx, by, nx, ny, live} of this.traces) {
      const width = live ? 0.22 : 0.14;
      const x = ax - nx * width / 2, y = ay - ny * width / 2;
      this.line(x, y, bx - nx * width / 2, by - ny * width / 2, live ? '#daa054' : '#677b79', width);
      if (!live) continue;
      const length = Math.hypot(bx - ax, by - ay), tx = (bx - ax) / length, ty = (by - ay) / length;
      for (let s = .1; s < length - .22; s += .47) {
        this.line(
            ax + tx * s - nx * .18, ay + ty * s - ny * .18, ax + tx * (s + .21) - nx * .06,
            ay + ty * (s + .21) - ny * .06, '#483138', .075);
      }
      // The arc runs along the wall side of the collision edge.
      const c = this.ctx;
      c.beginPath();
      c.moveTo(x, y);
      for (let s = .16; s < length; s += .16) {
        const offset = .04 * Math.sin(time * 18 + s * 26);
        c.lineTo(x + tx * s + nx * offset, y + ty * s + ny * offset);
      }
      c.strokeStyle = '#fff0a5';
      c.lineWidth = .046;
      c.stroke();
    }
  }
  paint(maze) {
    this.fit(maze);
    this.traces = maze.edges;
    const c = this.ctx, room = maze.room;
    c.fillStyle = this.pattern('wall', '#263339', '#36454a', p => {
      p.fillRect(0, 0, 48, 1);
      p.fillRect(0, 0, 1, 48);
      p.fillRect(5, 5, 2, 2);
    });
    c.fillRect(...this.bounds);
    c.fillStyle = this.pattern('floor', '#101e23', '#2f4243', p => {
      p.fillRect(23, 23, 2, 2);
    });
    for (const r of room.floor) c.fillRect(...r);
    const fills = {
      mud: this.pattern(
          'mud', '#674c3e', '#926956',
          p => {
            for (let i = 0; i < 3; i++) {
              p.beginPath();
              p.moveTo(-4, i * 16);
              p.bezierCurveTo(12, i * 16 + 14, 32, i * 16 - 13, 51, i * 16 + 2);
              p.stroke();
            }
          }),
      ice: this.pattern(
          'ice', '#507e90', '#7ca6b4',
          p => {
            p.beginPath();
            p.moveTo(0, 13);
            p.lineTo(20, 21);
            p.lineTo(37, 0);
            p.moveTo(20, 21);
            p.lineTo(35, 48);
            p.stroke();
          }),
      frost: this.pattern(
          'frost', '#48678b', '#c8e5ff',
          p => {
            p.lineWidth = 2;
            for (let i = 0; i < 6; i++) {
              p.save();
              p.translate(24, 24);
              p.rotate(Math.PI * i / 3);
              p.beginPath();
              p.moveTo(0, 0);
              p.lineTo(0, 13);
              p.moveTo(0, 9);
              p.lineTo(4, 6);
              p.stroke();
              p.restore();
            }
          })
    };
    for (const [kind, fill] of Object.entries(fills)) {
      c.fillStyle = fill;
      for (const r of room[kind] || []) c.fillRect(...r);
    }
    for (const [key, m] of maze.grooves) {
      const age = maze.time - m.at;
      if (age >= 8) {
        maze.grooves.delete(key);
        continue;
      }
      c.fillStyle = 'rgba(34,24,22,' + (.55 * (1 - age / 8)) + ')';
      c.beginPath();
      c.ellipse(m.x, m.y, .33, .23, 0, 0, Math.PI * 2);
      c.fill();
    }
    c.fillStyle = '#483138';
    for (const barrier of room.liveBarriers || []) c.fillRect(...barrier);
    this.rails(maze.time);
    for (const arm of room.spinners || []) {
      c.save();
      c.translate(arm.x, arm.y);
      c.rotate(maze.spinnerAngle(arm, maze.time));
      c.lineCap = 'round';
      this.line(0,0,arm.length,0,'#cb773a',2*arm.radius);
      c.setLineDash([.22,.14]);
      this.line(0,0,arm.length,0,'#fff0a6',.13);
      c.setLineDash([]);
      c.fillStyle = '#ffe088';
      c.beginPath(); c.arc(0,0,arm.radius,0,2*Math.PI); c.fill();
      c.restore();
    }
    for (const exit of room.exits) {
      this.finishArch(...exit, maze.pucks.some(p => near(p, exit)));
    }
    for (const [x, y] of room.checkpoints || []) {
      const charged = maze.pucks.some(p => near({x: p.checkpoint[0], y: p.checkpoint[1]}, [x, y], .05));
      c.fillStyle = charged ? '#4a5242' : '#263c41';
      c.strokeStyle = charged ? '#ffdc79' : '#cedde0';
      c.lineWidth = .09;
      c.beginPath();
      c.ellipse(x, y, .94, .69, 0, 0, Math.PI * 2);
      c.fill();
      c.stroke();
    }
    if (room.timer) {
      const [x, y] = room.timer.pad;
      const color = gateColors[room.timer.gate];
      c.fillStyle = maze.open.has(room.timer.gate) ? '#665333' : '#382e24';
      c.strokeStyle = color;
      c.lineWidth = .09;
      c.beginPath();
      c.arc(x, y, .72, 0, Math.PI * 2);
      c.fill();
      c.stroke();
      this.gateIcon(x, y, 'clock', color);
    }
    for (const [x, y, width, height, id] of room.gates || []) {
      const open = maze.open.has(id);
      const color = gateColors[id];
      c.fillStyle = color + (open ? '22' : '99');
      c.fillRect(x, y, width, height);
      c.strokeStyle = color;
      c.lineWidth = .075;
      if (open) c.setLineDash([.2, .16]);
      c.strokeRect(x, y, width, height);
      c.setLineDash([]);
      const cx = x + width / 2, cy = y + height / 2;
      c.fillStyle = '#17252a';
      c.beginPath();
      c.arc(cx, cy, .47, 0, 2 * Math.PI);
      c.fill();
      this.gateIcon(cx, cy, id === room.timer?.gate ? 'clock' : open ? 'unlocked' : 'lock', color);
    }
    for (const kind of ['plates', 'latches'])
      for (const [x, y, id] of room[kind] || []) {
        // Exit and plate can coincide. Keep the overhead exit sign visible.
        c.save();
        c.translate(x, y);
        if (kind === 'latches') c.rotate(Math.PI / 4);
        const color = gateColors[id];
        c.fillStyle = maze.open.has(id) ? color + '48' : '#243339';
        c.strokeStyle = color;
        c.lineWidth = .09;
        c.beginPath();
        if (kind === 'plates')
          c.arc(0, 0, .65, 0, Math.PI * 2);
        else
          c.rect(-.52, -.52, 1.04, 1.04);
        c.fill();
        c.stroke();
        c.restore();
        this.gateIcon(x, y, 'key', color);
      }
    maze.pucks.forEach((p, i) => this.puck(maze, p, i));
    // Fly the pennant above and beside the traveler, even while standing on spawn.
    for (const [x, y] of room.checkpoints || []) {
      const pole = x - .79;
      this.line(pole, y + .1, pole, y - 1.72, '#101a20', .22);
      this.line(pole, y + .1, pole, y - 1.72, '#fff5cc', .095);
      c.fillStyle = '#ffd261';
      c.strokeStyle = '#382c1b';
      c.lineWidth = .08;
      c.beginPath();
      c.moveTo(pole, y - 1.68);
      c.lineTo(pole + 1.25, y - 1.52);
      c.lineTo(pole + .92, y - 1.19);
      c.lineTo(pole + 1.18, y - .94);
      c.lineTo(pole, y - 1.07);
      c.closePath();
      c.fill();
      c.stroke();
      this.line(pole + .17, y - 1.52, pole + .17, y - 1.18, '#fff5cb', .1);
    }
    for (const {zap} of maze.pucks) {
      if (!zap || maze.time - zap.at >= .34) continue;
      const {x, y, at} = zap, t = (maze.time - at) * 8;
      c.strokeStyle = '#ffe688';
      c.lineWidth = .1;
      c.beginPath();
      for (let i = 0; i <= 16; i++) {
        const a = i * Math.PI / 8, r = .7 + t * .24 + (i % 2) * .28;
        if (!i)
          c.moveTo(x + Math.cos(a) * r, y);
        else
          c.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
      }
      c.stroke();
    }
    if (this.confettiStart !== null) this.goalConfetti(room.exits);
  }
  goalConfetti(exits) {
    const t = (performance.now() - this.confettiStart) / 1000;
    if (t >= 1.1) {
      this.confettiStart = null;
      return;
    }
    const c = this.ctx, colors = ['#a8efce', '#ffd261', '#ffa86f', '#a4dcff'];
    for (const [x, y] of exits) {
      for (let i = 0; i < 24; i++) {
        const angle = (i + .5) * Math.PI / 24;
        const speed = 3 + (i * 7 % 11) * .27;
        c.save();
        c.translate(x + Math.cos(angle) * speed * t,
                    y - 1 - Math.sin(angle) * speed * t + 3.6 * t * t);
        c.rotate(angle + t * (i % 2 ? 5 : -5));
        c.globalAlpha = Math.min(1, (1.1 - t) * 3);
        c.fillStyle = colors[i % colors.length];
        c.fillRect(-.12, -.065, .24, .13);
        c.restore();
      }
    }
  }
  finishArch(x, y, occupied) {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    // Keep the center clear for the traveler and any shared pressure plate.
    c.fillStyle = occupied ? '#406e51' : '#21463e';
    c.fillRect(-.82, -.8, 1.64, 1.6);
    c.strokeStyle = occupied ? '#d6ff91' : '#79efcb';
    c.lineWidth = .08;
    c.strokeRect(-.82, -.8, 1.64, 1.6);
    for (const side of [-1, 1]) {
      this.line(side * .92, .8, side * .92, -1.64, '#101b20', .27);
      this.line(side * .92, .8, side * .92, -1.64, '#a8efce', .12);
    }
    // A fabric finish banner sags between its posts. Adjacent checkers share
    // the same corners so the pattern follows the silhouette without gaps.
    const hem = col => -1.65 + .16 * Math.sin(Math.PI * col / 8);
    for (let col = 0; col < 8; col++) {
      const left = -.96 + col * .24;
      for (let row = 0; row < 3; row++) {
        const y = hem(col) + row * .24, nextY = hem(col + 1) + row * .24;
        c.fillStyle = (col + row) % 2 ? '#152522' : '#fff8db';
        c.beginPath();
        c.moveTo(left, y);
        c.lineTo(left + .24, nextY);
        c.lineTo(left + .24, nextY + .24);
        c.lineTo(left, y + .24);
        c.closePath();
        c.fill();
      }
      this.line(left, hem(col), left + .24, hem(col + 1), '#a8efce', .055);
    }
    c.restore();
  }
  puck(maze, p, i) {
    const c = this.ctx, color = i ? '#ffa86f' : '#b7efa4';
    for (const dot of p.trail) {
      const opacity = .22 * (1 - (maze.time - dot.at) / .45);
      if (opacity <= 0) continue;
      c.fillStyle = 'rgba(208,243,255,' + opacity + ')';
      c.beginPath();
      c.arc(dot.x, dot.y, .2, 0, Math.PI * 2);
      c.fill();
    }
    c.save();
    c.translate(p.x, p.y);
    if (maze.simultaneous || i === maze.active) {
      c.strokeStyle = color;
      c.lineWidth = .065;
      c.beginPath();
      c.arc(0, 0, .66, 0, Math.PI * 2);
      c.stroke();
    }
    c.save();
    c.scale(p.facing, 1);
    const oval = (x, y, rx, ry, tilt, fill) => {
      c.fillStyle = fill;
      c.beginPath();
      c.ellipse(x, y, rx, ry, tilt, 0, Math.PI * 2);
      c.fill();
    };
    const face = '#293427';
    if (i === 0) {
      // Sprig is a round seed with two leaves and a small pair of boots.
      oval(-.23, .35, .18, .12, -.15, '#738b5a');
      oval(.21, .35, .16, .12, .1, '#738b5a');
      oval(0, .05, .46, .38, 0, '#a8d98c');
      oval(.03, .13, .37, .25, 0, '#f0efbd');
      oval(-.14, -.34, .25, .11, .50, '#70b879');
      oval(.10, -.39, .26, .12, -.65, '#c4ee83');
    } else {
      // Ember's pointed ears, cream muzzle and white-tipped tail read at cursor scale.
      oval(-.36, .18, .17, .31, -.7, '#df814e');
      oval(-.48, -.02, .1, .13, -.7, '#fff1ce');
      c.fillStyle = '#ef995d';
      c.beginPath();
      c.moveTo(-.38, -.03);
      c.lineTo(-.34, -.49);
      c.lineTo(-.07, -.25);
      c.lineTo(.12, -.24);
      c.lineTo(.40, -.45);
      c.lineTo(.43, .04);
      c.closePath();
      c.fill();
      oval(.05, .07, .39, .32, 0, '#f2a46c');
      oval(.13, .17, .26, .16, -.05, '#fff0ce');
      oval(.21, .13, .07, .048, 0, face);
    }
    const blink = Math.cos(maze.time * 1.8 + i * 2) < -.986;
    oval(-.1, -.02, .045, blink ? .018 : .071, 0, face);
    oval(.22, -.02, .045, blink ? .018 : .071, 0, face);
    if (i === 0) this.line(.045, .115, .10, .12, face, .033);
    c.restore();
    const age = maze.time - p.frozenUntil;
    if (age < THAW_SECONDS) {
      c.globalAlpha = age < 0 ? 1 : 1 - age / THAW_SECONDS;
      c.strokeStyle = '#def8ff';
      c.lineWidth = .11;
      const r = .8 + Math.max(0, age) * .5;
      c.beginPath();
      for (let n = 0; n < 6; n++) {
        const a = n * Math.PI / 3;
        if (!n)
          c.moveTo(r, 0);
        else
          c.lineTo(r * Math.cos(a), r * Math.sin(a));
      }
      c.closePath();
      c.stroke();
      this.line(-r, 0, -.25, -.15, '#b6e9ff', .06);
      this.line(-.25, -.15, 0, .14, '#b6e9ff', .07);
    }
    c.restore();
  }
}
