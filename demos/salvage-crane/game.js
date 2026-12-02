'use strict';

const byId = id => document.getElementById(id);
const yard = byId('yard');
const docks = [...document.querySelectorAll('.dock')];
const manifest = [0, 1, 1, 0, 1, 0, 0, 1, 0, 1];
const peakDuty = 15;
const pods = new Set();
let mode = 'ready';
let spawned, sorted, resolved, score, overshoots, elapsed, lastFrame;
let held = null;
let duty = 0;
let connected = false;
const bridge = location.origin === 'http://127.0.0.1:57937';

async function post(path) {
  const response = await fetch(path, {method: 'POST'});
  if (!response.ok) throw Error('Bridge unavailable');
  return response.json();
}

async function poll() {
  if (!document.hidden && document.hasFocus()) {
    try {
      const state = await post('/drive/' + duty);
      connected = state.ready;
      byId('linkState').textContent = connected ? 'Mouse connected' : 'Hardware feedback offline';
      byId('connect').hidden = connected;
    } catch {
      connected = false;
      byId('linkState').textContent = 'Hardware feedback offline';
    }
  }
  setTimeout(poll, 40);
}
if (bridge) poll();
if (location.protocol === 'file:') byId('home').hidden = true;

function clearField() {
  duty = 0;
  byId('drive').textContent = '0%';
  docks.forEach(dock => dock.classList.remove('lit'));
}

function place(pod, x, y) {
  pod.x = x;
  pod.y = y;
  pod.el.style.left = x * 100 + '%';
  pod.el.style.top = y * 100 + '%';
}

function spawn() {
  const kind = manifest[spawned++];
  const el = document.createElement('div');
  el.className = 'pod ' + (kind ? 'cyan' : 'amber');
  el.textContent = kind ? '◆' : '▲';
  const pod = {kind, el, x: 0, y: 0};
  el.onpointerdown = event => grab(event, pod);
  byId('cargo').append(el);
  pods.add(pod);
  place(pod, 0.035, 0.775);
}

function tick(now) {
  if (mode !== 'playing') return;
  const dt = Math.min((now - lastFrame) / 1000, 0.1);
  lastFrame = now;
  elapsed += dt;
  if (spawned < manifest.length && elapsed >= spawned * 1.8) spawn();
  for (const pod of pods) {
    if (held?.pod === pod) continue;
    place(pod, pod.x + dt * 0.105, pod.y);
    if (pod.x > 1.04) {
      pulse();
      finishPod(pod, 0, 'Pod missed');
    }
  }
  if (mode === 'playing') frame = requestAnimationFrame(tick);
}

function grab(event, pod) {
  if (mode !== 'playing' || held || event.button !== 0) return;
  const rect = pod.el.getBoundingClientRect();
  held = {pod, pointer: event.pointerId, beltX: pod.x, inside: false,
    dx: rect.left + rect.width / 2 - event.clientX,
    dy: rect.top + rect.height / 2 - event.clientY};
  yard.setPointerCapture(event.pointerId);
  pod.el.classList.add('held');
  byId('cue').textContent = pod.kind ? 'Carry to Dock B' : 'Carry to Dock A';
  demoSound.cue('grab');
  move(event);
}

function move(event) {
  if (!held || event.pointerId !== held.pointer) return;
  const rect = yard.getBoundingClientRect();
  const x = event.clientX + held.dx;
  const y = event.clientY + held.dy;
  const {pod} = held;
  const travel = Math.hypot(x-rect.left-yard.clientLeft-pod.x*yard.clientWidth,
    y-rect.top-yard.clientTop-pod.y*yard.clientHeight);
  if (travel > .3) demoSound.motion('Hoist',travel/22);
  place(pod, (x - rect.left - yard.clientLeft) / yard.clientWidth,
    (y - rect.top - yard.clientTop) / yard.clientHeight);
  const dock = docks[pod.kind];
  const target = dock.getBoundingClientRect();
  const radius = target.width / 2;
  const distance = Math.hypot(x - target.left - radius, y - target.top - radius) / radius;
  const inside = distance <= 1;
  if (held.inside && !inside) overshoots++;
  if (!held.inside && inside) demoSound.cue('align');
  held.inside = inside;
  held.precise = distance <= 0.25;
  const profile = byId('profile').value;
  const depth = Math.min(1, Math.max(0, (1 - distance) / 0.75));
  duty = inside && profile !== 'off' ? Math.round(peakDuty * (profile === 'fixed' ? 1 : depth)) : 0;
  dock.classList.toggle('lit', inside);
  dock.style.setProperty('--glow', 4 + duty + 'px');
  byId('drive').textContent = duty + '%';
}
yard.onpointermove = move;

function release() {
  if (!held) return;
  const {pointer, pod} = held;
  held = null;
  demoSound.stop();
  pod.el.classList.remove('held');
  if (yard.hasPointerCapture(pointer)) yard.releasePointerCapture(pointer);
  clearField();
}

yard.onpointerup = event => {
  if (!held || event.pointerId !== held.pointer) return;
  move(event);
  const {inside, precise, pod} = held;
  release();
  const points = inside ? (precise ? 200 : 100) : 0;
  if (inside) pulse();
  finishPod(pod, points, inside ? (precise ? 'Bullseye +200' : 'Docked +100') : 'Dropped outside dock');
};

function pulse() {
  if (connected && byId('profile').value !== 'off') post('/click').catch(() => {});
}

function finishPod(pod, points, message) {
  demoSound.cue(points === 200 ? 'bullseye' : points ? 'dock' : 'miss');
  pods.delete(pod);
  pod.el.remove();
  resolved++;
  if (points) sorted++;
  score += points;
  byId('score').textContent = score;
  byId('progress').textContent = sorted + ' / 10 sorted';
  byId('cue').textContent = message;
  if (resolved === manifest.length) {
    mode = 'done';
    overlay('Shift complete', sorted + ' sorted · ' + Math.round(elapsed) + ' seconds · ' + overshoots + ' dock overshoots', 'Play again');
  }
}

function overlay(title, summary, action) {
  byId('heading').textContent = title;
  byId('summary').textContent = summary;
  byId('start').textContent = action;
  byId('gate').hidden = false;
  byId('profile').disabled = mode === 'paused';
  byId('restart').hidden = mode !== 'paused';
}

let frame;
function run(fresh) {
  cancelAnimationFrame(frame);
  if (fresh) {
    release();
    byId('cargo').replaceChildren();
    pods.clear();
    spawned = sorted = resolved = score = overshoots = elapsed = 0;
    byId('score').textContent = '0';
    byId('progress').textContent = '0 / 10 sorted';
  }
  mode = 'playing';
  byId('cue').textContent = 'Pick up a pod';
  byId('gate').hidden = true;
  byId('profile').disabled = true;
  byId('restart').hidden = false;
  lastFrame = performance.now();
  frame = requestAnimationFrame(tick);
}

function pause() {
  if (mode !== 'playing') return;
  if (held) place(held.pod, held.beltX, 0.775);
  release();
  mode = 'paused';
  cancelAnimationFrame(frame);
  overlay('Shift paused', 'Your cargo is waiting.', 'Resume shift');
}
yard.onpointercancel = yard.onlostpointercapture = event => {
  if (held?.pointer === event.pointerId) pause();
};
window.addEventListener('blur', pause);
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
window.addEventListener('pagehide', pause);
byId('start').onclick = () => run(mode !== 'paused');
byId('restart').onclick = () => run(true);
