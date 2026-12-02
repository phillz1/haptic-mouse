'use strict';
const el = id => document.getElementById(id);
const board = el('board'), view = new BoardView(board);
const served = location.origin === 'http://127.0.0.1:57937';
let maze, roomIndex = 0, phase = 'ready', precision = false, fallback = false;
let ready = false, supportsFreeze = false, epoch = 0, transport = Promise.resolve();
let lastFrame = performance.now(), heldPointer = null, lastPosition = null;
let generation = 0;
// Preserve unlocked replays. Times from the shorter course aren't comparable.
const oldRecords = readSaved('maze-records-v1', {});
const records = readSaved(
    'maze-records-v2',
    Object.fromEntries(Object.entries(oldRecords)
                           .filter(([, record]) => record?.clear)
                           .map(([id]) => [id, {clear: true}])));
el('strength').value = readSaved('maze-freeze-duty', 45);
el('strengthValue').value = el('strength').value + '%';
el('strength').oninput = () => {
  el('strengthValue').value = el('strength').value + '%';
  save('maze-freeze-duty', Number(el('strength').value));
};
if (location.protocol === 'file:') el('home').hidden = true;

function readSaved(key, defaultValue) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? defaultValue;
  } catch {
    return defaultValue;
  }
}
function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}
function message(text) {
  el('message').textContent = text;
}
function seconds(time) {
  return time.toFixed(2) + ' s';
}
function setHardware(state) {
  ready = !!state.ready;
  supportsFreeze = !!state.freeze;
  el('hardware').textContent = ready ? 'Mouse connected' : 'Hardware feedback offline';
  el('connect').hidden = !served || ready;
  if (!ready) el('support').textContent = 'Visual feedback preview';
  else if (state.buzz && supportsFreeze) el('support').textContent = 'Frost hold and electric field buzz enabled';
  else el('support').textContent = 'Update firmware for full maze feedback';
}
// Sequence outgoing HTTP controls; invalidating a generation discards unsent
// effects when a player swaps or the room closes. STOP follows in-flight work.
function send(path) {
  if (!served) return Promise.resolve();
  const ticket = epoch, queued = performance.now();
  transport = transport
                  .then(async () => {
                    if (path !== '/maze/stop' && (ticket !== epoch || performance.now() - queued > 140))
                      return;
                    const response = await fetch(path, {method: 'POST', keepalive: true});
                    if (!response.ok) throw Error('Bridge unavailable');
                    setHardware(await response.json());
                  })
                  .catch(() => setHardware({}));
  return transport;
}
function stopOutput() {
  demoSound.stop();
  epoch++;
  if (ready) send('/maze/stop');
}
async function poll() {
  if (!document.hidden && document.hasFocus()) {
    const driving = phase === 'playing' && maze.time >= maze.puck.frozenUntil;
    await send(driving ? '/maze/drive/' + maze.drag + '/' + maze.buzz : '/maze/status');
  }
  setTimeout(poll, phase === 'playing' ? 40 : 300);
}

function recordText() {
  const data = records[roomIndex];
  if (!data?.clear) return 'Clear this room to unlock its precision replay.';
  if (data.best == null) return 'Room cleared · precision replay unlocked.';
  return 'Best time ' + seconds(data.best) + ' · Fewest contacts ' + data.contacts;
}
function menu() {
  const coop = roomIndex >= 5;
  el('coop').setAttribute('aria-pressed', String(coop));
  el('solo').setAttribute('aria-pressed', String(!coop));
  el('rooms').replaceChildren();
  rooms.forEach((room, i) => {
    if ((i >= 5) !== coop) return;
    const b = document.createElement('button');
    b.textContent = (records[i]?.clear ? '✓ ' : '') + room.name;
    b.setAttribute('aria-current', String(i === roomIndex));
    b.onclick = () => loadRoom(i);
    el('rooms').append(b);
  });
  el('precision').hidden = !records[roomIndex]?.clear || phase === 'playing';
  el('next').hidden = phase !== 'complete' || [4, 7].includes(roomIndex);
  el('record').textContent = recordText();
}
function leaveCapture() {
  if (document.pointerLockElement === board) document.exitPointerLock();
  if (heldPointer !== null && board.hasPointerCapture(heldPointer))
    board.releasePointerCapture(heldPointer);
  heldPointer = null;
  lastPosition = null;
}
function loadRoom(index, timed = false) {
  generation++;
  phase = 'ready';
  leaveCapture();
  stopOutput();
  roomIndex = index;
  precision = timed && !!records[index]?.clear;
  maze = new Maze(rooms[index], cue);
  fallback = false;
  el('play').textContent = 'Start room';
  el('play').hidden = false;
  el('controls').textContent =
      'Click the board to steer. Esc pauses.' + (index >= 5 ? ' Tab swaps travelers.' : '');
  el('keys').textContent = index >= 5 ? 'Tab · swap   Esc · pause' : 'Esc · pause';
  message('');
  menu();
  refresh();
}
function cue(kind) {
  if (phase === 'playing') demoSound.cue(kind);
  if (kind === 'stop') {
    stopOutput();
    message(TRAVELERS[maze.active] + ' selected');
    return;
  }
  if (kind === 'countdown') {
    message('Shutter open');
    return;
  }
  if (kind === 'shutterCleared') {
    message('Shutter secured');
    return;
  }
  if (kind === 'timeout') {
    message('Shutter closed · return to the clock');
    return;
  }
  if (kind === 'finish') {
    phase = 'complete';
    leaveCapture();
    stopOutput();
    const result = records[roomIndex] || {};
    result.clear = true;
    if (precision) {
      result.best = Math.min(result.best ?? Infinity, maze.time);
      result.contacts = Math.min(result.contacts ?? Infinity, maze.contacts);
    }
    records[roomIndex] = result;
    save('maze-records-v2', records);
    message(
        precision ? 'Finished in ' + seconds(maze.time) + ' · ' + maze.contacts + ' contacts' :
                    'Room cleared');
    el('play').hidden = true;
    menu();
    refresh();
    return;
  }
  if (kind === 'wall') {
    if (ready) send('/click');
    return;
  }
  if (kind === 'zap') {
    message('Zap · back to checkpoint');
    if (ready) send('/maze/zap');
  }
  if (kind === 'freeze') {
    message('Frozen');
    if (ready && supportsFreeze) send('/maze/freeze/' + el('strength').value);
  }
}
function pause() {
  if (phase !== 'playing') return;
  phase = 'paused';
  generation++;
  maze.stopMotion();
  leaveCapture();
  stopOutput();
  el('play').textContent = 'Resume';
  message('Paused');
  menu();
  refresh();
}
function dragControls() {
  fallback = true;
  el('controls').textContent = 'Drag on the board to steer. Release to reposition.' +
      (roomIndex >= 5 ? ' Tab swaps travelers.' : '') + ' Esc pauses.';
}
function start() {
  if (phase === 'playing') {
    pause();
    return;
  }
  if (phase === 'complete') return;
  phase = 'playing';
  lastFrame = performance.now();
  message('');
  el('play').textContent = 'Pause';
  el('precision').hidden = true;
  board.focus({preventScroll: true});
  const ticket = ++generation;
  if (!board.requestPointerLock) {
    dragControls();
    return;
  }
  try {
    const lock = board.requestPointerLock();
    lock?.catch(() => {
      if (ticket === generation) dragControls();
    });
  } catch {
    dragControls();
  }
}
document.addEventListener('pointerlockerror', () => {
  if (phase === 'playing') dragControls();
});
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement === board) {
    if (phase !== 'playing') {
      document.exitPointerLock();
      return;
    }
    fallback = false;
    lastPosition = null;
  } else if (!fallback)
    pause();
});
board.onpointerdown = e => {
  if (e.button !== 0 || !e.isPrimary) return;
  if (phase === 'ready' || phase === 'paused') start();
  if (phase === 'playing' && !document.pointerLockElement) {
    heldPointer = e.pointerId;
    lastPosition = [e.clientX, e.clientY];
    board.setPointerCapture(e.pointerId);
  }
};
function steer(dx, dy) {
  const scale = 1 / view.scale;
  maze.move(dx * scale, dy * scale);
}
document.addEventListener('mousemove', e => {
  if (phase === 'playing' && document.pointerLockElement === board) steer(e.movementX, e.movementY);
});
board.onpointermove = e => {
  if (phase !== 'playing' || document.pointerLockElement || e.pointerId !== heldPointer) return;
  if (lastPosition) steer(e.clientX - lastPosition[0], e.clientY - lastPosition[1]);
  lastPosition = [e.clientX, e.clientY];
};
board.onlostpointercapture = () => {
  heldPointer = null;
  lastPosition = null;
};
document.addEventListener('keydown', e => {
  if (phase !== 'playing') return;
  if (e.key === 'Escape') {
    e.preventDefault();
    pause();
  }
  if (e.key === 'Tab' && maze.pucks.length === 2) {
    e.preventDefault();
    if (!e.repeat) {
      maze.swap();
      lastPosition = null;
    }
  }
});
window.addEventListener('blur', pause);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause();
});
window.addEventListener('pagehide', pause);
el('play').onclick = start;
el('restart').onclick = () => loadRoom(roomIndex, precision);
el('next').onclick = () => loadRoom(roomIndex + 1);
el('precision').onclick = () => loadRoom(roomIndex, true);
el('solo').onclick = () => loadRoom(0);
el('coop').onclick = () => loadRoom(5);

function refresh() {
  const p = maze.puck, age = maze.time - p.frozenUntil;
  const terrain = maze.terrain(p.x, p.y);
  const label = age < 0 ? 'Frozen' :
      age < THAW_SECONDS         ? 'Thawing' :
                          ({dry: 'Dry floor', mud: 'Mud', ice: 'Slick ice', frost: 'Frost tile'})[terrain];
  el('surface').textContent = label;
  el('drive').textContent =
      (phase === 'playing' && age < 0 ? el('strength').value : maze.drag) + '% requested';
  const fieldBuzz = phase === 'playing' ? maze.buzz : 0;
  demoSound.motion('Field', fieldBuzz / 60, true);
  el('warning').textContent = fieldBuzz ? 'Field buzz ' + fieldBuzz + '%' : '';
  el('active').textContent = TRAVELERS[maze.active];
  el('active').classList.toggle('ember', maze.active === 1);
  el('countdown').hidden = !maze.race;
  if (maze.race) {
    const remaining = Math.max(0, maze.race.deadline - maze.time);
    el('countdown').value = '◷ ' + remaining.toFixed(1) + ' s';
    el('countdown').classList.toggle('urgent', remaining < 2);
  }
  el('stats').textContent = precision ? 'Precision · ' + seconds(maze.time) + ' · ' + maze.contacts + ' contacts' : '';
  if (el('message').textContent === 'Frozen' && age >= 0) message('');
  view.paint(maze);
  updateFinishTip();
}
function updateFinishTip() {
  const tip = el('finishTip');
  tip.hidden = roomIndex !== 0 || precision || phase !== 'playing' || maze.time >= 5;
  if (tip.hidden) return;
  const [x, y] = maze.room.exits[0];
  const anchor = (x - view.bounds[0]) * view.scale;
  const left = clamp(anchor - tip.offsetWidth / 2, 8, board.clientWidth - tip.offsetWidth - 8);
  tip.style.left = left + 'px';
  tip.style.top = clamp((y + 1) * view.scale - view.bounds[1] * view.scale + 6,
                        8, board.clientHeight - tip.offsetHeight - 8) + 'px';
  tip.style.setProperty('--tip-pointer', clamp(anchor - left - 4, 8, tip.offsetWidth - 14) + 'px');
  tip.classList.toggle('offscreen', anchor >= board.clientWidth);
}
function animate(now) {
  if (phase === 'playing') {
    maze.tick(Math.max(0, (now - lastFrame) / 1000));
    refresh();
  }
  lastFrame = now;
  requestAnimationFrame(animate);
}
window.addEventListener('resize', refresh);
loadRoom(0);
setHardware({});
if (served) poll();
requestAnimationFrame(animate);
