'use strict';
const el = id => document.getElementById(id);
const board = el('board'), view = new BoardView(board);
const served = location.origin === 'http://127.0.0.1:57937';
let maze, roomIndex = 0, phase = 'ready', precision = false, fallback = false;
const hardware = [{}, {}], transport = [Promise.resolve(), Promise.resolve()];
let epoch = 0;
let lastFrame = performance.now(), heldPointer = null, lastPosition = null;
let generation = 0;
let twoMice = served && new URLSearchParams(location.search).get('players') === '2' ? true : null;
let mousePlayers = [null, null], inputReady = false, inputSession = 0;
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
function dualMode() {
  return served && roomIndex >= 5 && twoMice === true;
}
function setHardware(state, player = 0) {
  hardware[player] = state;
  if (dualMode()) {
    el('hardware').textContent = hardware.filter(board => board.ready).length + ' of 2 ESP32s connected';
    el('connect').hidden = true;
    el('support').textContent = '';
    return;
  }
  const {ready, buzz, freeze} = hardware[0];
  el('hardware').textContent = ready ? 'Mouse connected' : 'Hardware feedback offline';
  el('connect').hidden = !served || ready;
  el('support').textContent = !ready ? 'Visual feedback preview' : buzz && freeze ?
      'Frost hold and electric field buzz enabled' : 'Update firmware for full maze feedback';
}
// Each board gets its own ordered stream. A stop discards older queued cues
// and follows any command already sent to that board.
function send(action, player = 0) {
  if (!served) return Promise.resolve();
  const ticket = epoch, queued = performance.now();
  transport[player] = transport[player].then(async () => {
    if (action !== 'stop' && (ticket !== epoch || performance.now() - queued > 140)) return;
    setHardware(await post(playerPath(action, player)), player);
  }).catch(() => setHardware({}, player));
  return transport[player];
}
function stopOutput() {
  demoSound.stop();
  epoch++;
  send('stop');
  if (maze?.simultaneous) send('stop', 1);
}
async function poll() {
  if (!document.hidden && document.hasFocus()) {
    const players = dualMode() ? [0, 1] : [maze.active];
    await Promise.all(players.map(player => {
      const driving = phase === 'playing' && maze.time >= maze.pucks[player].frozenUntil;
      const action = driving ? 'drive/' + maze.dragFor(player) + '/' + maze.buzzFor(player) : 'status';
      return send(action, dualMode() ? player : 0);
    }));
  }
  setTimeout(poll, phase === 'playing' ? 40 : 300);
}

function choosingControls() {
  return served && roomIndex >= 5 && twoMice === null;
}

async function chooseControls() {
  const ticket = generation;
  const state = await post('/players/input').catch(() => null);
  if (ticket !== generation || !choosingControls()) return;
  setMouseMode(state?.status === 'ready' && state.players.every(Boolean));
}

async function pollMice() {
  const session = ++inputSession;
  inputReady = false;
  let lastPlay = -1;
  while (session === inputSession && dualMode()) {
    if (!document.hidden && document.hasFocus()) {
      const playTicket = phase === 'playing' ? generation : -1;
      const reset = playTicket !== -1 && playTicket !== lastPlay;
      try {
        const state = await post('/players/input' + (reset ? '/reset' : ''));
        if (session !== inputSession || !dualMode()) return;
        if (!document.hidden && document.hasFocus()) {
          const previous = mousePlayers;
          inputReady = state.status === 'ready';
          mousePlayers = state.players;
          if (phase === 'playing' && (!inputReady || previous.some((id, i) => id !== mousePlayers[i]))) {
            pause();
            message('Mouse input changed. Check Device setup before resuming.');
          }
          if (!reset && phase === 'playing' && playTicket === generation) {
            for (const [player, delta] of state.motion.entries()) {
              if (delta && phase === 'playing') steer(...delta, player);
            }
          }
          updateControls();
        }
        lastPlay = playTicket;
      } catch {
        if (session !== inputSession || !dualMode()) return;
        inputReady = false;
        if (phase === 'playing') {
          pause();
          message('Mouse input lost. Check Device setup before resuming.');
        }
        updateControls();
      }
    }
    await new Promise(resolve => setTimeout(resolve, phase === 'playing' ? 12 : 150));
  }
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
  board.classList.remove('dual-playing');
}
function loadRoom(index, timed = false) {
  const wasDual = maze?.simultaneous;
  generation++;
  phase = 'ready';
  view.confettiStart = null;
  leaveCapture();
  stopOutput();
  roomIndex = index;
  precision = timed && !!records[index]?.clear;
  maze = new Maze(rooms[index], cue);
  maze.simultaneous = dualMode();
  if (wasDual && !maze.simultaneous) inputSession++;
  if (!wasDual && maze.simultaneous) pollMice();
  if (choosingControls()) chooseControls();
  el('coopControls').hidden = !served || index < 5;
  setHardware(hardware[0]);
  fallback = false;
  el('play').textContent = 'Start room';
  el('play').hidden = false;
  updateControls();
  message('');
  menu();
  refresh();
}
function updateControls() {
  const dual = dualMode(), paired = inputReady && mousePlayers.every(Boolean);
  el('twoMice').setAttribute('aria-pressed', String(dual));
  el('play').disabled = choosingControls() || (dual && !paired && phase !== 'playing');
  el('controls').textContent = dual ? (paired ?
      'Each mouse steers its assigned traveler. Esc pauses.' : 'Assign both mice on the demo selector to start.') :
      'Click the board to steer. Esc pauses.' + (roomIndex >= 5 ? ' Tab swaps travelers.' : '');
  el('keys').textContent = dual && !paired ? 'Assign both mice in Device setup' :
      !dual && roomIndex >= 5 ? 'Tab · swap   Esc · pause' : 'Esc · pause';
}
function cue(kind, player = maze?.active ?? 0) {
  const target = dualMode() ? player : 0;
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
    view.confettiStart = performance.now();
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
    if (hardware[target].ready) send('click', target);
    return;
  }
  if (kind === 'zap') {
    message((dualMode() ? TRAVELERS[player] + ' · ' : '') + 'Zap · back to checkpoint');
    if (hardware[target].ready) send('zap', target);
  }
  if (kind === 'freeze') {
    message(dualMode() ? TRAVELERS[player] + ' frozen' : 'Frozen');
    if (hardware[target].freeze) send('freeze/' + el('strength').value, target);
  }
}
function pause() {
  if (phase !== 'playing') return;
  phase = 'paused';
  generation++;
  maze.pucks.forEach((_, player) => maze.stopMotion(player));
  leaveCapture();
  stopOutput();
  el('play').textContent = 'Resume';
  message('Paused');
  menu();
  refresh();
}
function dragControls() {
  fallback = true;
  if (dualMode()) return;
  el('controls').textContent = 'Drag on the board to steer. Release to reposition.' +
      (roomIndex >= 5 ? ' Tab swaps travelers.' : '') + ' Esc pauses.';
}
function start() {
  if (phase === 'playing') {
    pause();
    return;
  }
  if (phase === 'complete' || choosingControls() || (dualMode() && (!inputReady || !mousePlayers.every(Boolean)))) return;
  phase = 'playing';
  lastFrame = performance.now();
  message('');
  el('play').textContent = 'Pause';
  el('precision').hidden = true;
  el('settings').open = false;
  board.classList.toggle('dual-playing', dualMode());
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
  if (phase === 'playing' && !dualMode() && !document.pointerLockElement) {
    heldPointer = e.pointerId;
    lastPosition = [e.clientX, e.clientY];
    board.setPointerCapture(e.pointerId);
  }
};
function steer(dx, dy, player = maze.active) {
  const scale = 1 / view.scale;
  maze.movePlayer(player, dx * scale, dy * scale);
}
document.addEventListener('mousemove', e => {
  if (phase === 'playing' && !dualMode() && document.pointerLockElement === board) steer(e.movementX, e.movementY);
});
board.onpointermove = e => {
  if (phase !== 'playing' || dualMode() || document.pointerLockElement || e.pointerId !== heldPointer) return;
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
  if (e.key === 'Tab' && maze.pucks.length === 2 && !dualMode()) {
    e.preventDefault();
    if (!e.repeat) {
      maze.swap();
      lastPosition = null;
    }
  }
});
el('settings').addEventListener('toggle', () => { if (el('settings').open) pause(); });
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
el('twoMice').onclick = () => setMouseMode(!twoMice);
function setMouseMode(enabled) {
  pause();
  twoMice = enabled;
  maze.simultaneous = dualMode();
  if (maze.simultaneous) pollMice();
  else inputSession++;
  setHardware(hardware[0]);
  updateControls();
  refresh();
}

function refresh() {
  const dual = dualMode(), players = dual ? [0, 1] : [maze.active];
  const ages = players.map(i => maze.time - maze.pucks[i].frozenUntil);
  const surfaces = players.map((i, j) => {
    const p = maze.pucks[i], age = ages[j];
    if (age < 0) return 'Frozen';
    if (age < THAW_SECONDS) return 'Thawing';
    return {dry: 'Dry floor', mud: 'Mud', ice: 'Slick ice', frost: 'Frost tile'}[maze.terrain(p.x, p.y)];
  });
  const requests = players.map((i, j) =>
      (phase === 'playing' && ages[j] < 0 ? el('strength').value : maze.dragFor(i)) + '%');
  const fieldBuzz = players.map(i => phase === 'playing' ? maze.buzzFor(i) : 0);
  demoSound.motion('Field', Math.max(...fieldBuzz) / MAX_FIELD_BUZZ, true);
  const perPlayer = values => dual ?
      values.map((value, i) => TRAVELERS[i] + ' ' + value).join(' · ') : values[0];
  el('surface').textContent = perPlayer(surfaces);
  el('drive').textContent = perPlayer(requests) + ' requested';
  el('warning').textContent = fieldBuzz.some(Boolean) ? 'Field buzz ' + perPlayer(fieldBuzz.map(v => v + '%')) : '';
  el('active').hidden = dual;
  el('active').textContent = TRAVELERS[maze.active];
  el('active').classList.toggle('ember', maze.active === 1);
  el('countdown').hidden = !maze.race;
  if (maze.race) {
    const remaining = Math.max(0, maze.race.deadline - maze.time);
    el('countdown').value = '◷ ' + remaining.toFixed(1) + ' s';
    el('countdown').classList.toggle('urgent', remaining < 2);
  }
  el('stats').textContent = precision ? 'Precision · ' + seconds(maze.time) + ' · ' + maze.contacts + ' contacts' : '';
  const currentMessage = el('message').textContent;
  if (ages.every(age => age >= 0) && (currentMessage === 'Frozen' || currentMessage.endsWith(' frozen'))) message('');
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
  } else if (phase === 'complete' && view.confettiStart !== null) view.paint(maze);
  lastFrame = now;
  requestAnimationFrame(animate);
}
window.addEventListener('resize', refresh);
loadRoom(twoMice ? 5 : 0);
if (served) poll();
requestAnimationFrame(animate);
