'use strict';

const byId = id => document.getElementById(id);
const yard = byId('yard');
const docks = [...document.querySelectorAll('.dock')];
const manifest = [0, 1, 1, 0, 1, 0, 0, 1, 0, 1];
const peakDuty = 15;
const pods = new Set();
let mode = 'ready';
let spawned, sorted, resolved, score, overshoots, elapsed, lastFrame, deliveryMs;
let held = null;

const crane = byId('crane');
const trolley = byId('trolley');
const cable = byId('cable');
const claw = byId('claw');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let hookX, hookY, trolleyX, bendX, bendSpeed;
let pressedPointer = null;
let gripUntil = 0;

function hideCrane() {
  crane.setAttribute('hidden', '');
  yard.classList.remove('crane-active');
  crane.classList.remove('gripping');
  pressedPointer = null;
  gripUntil = 0;
}

function trackCrane(event) {
  if (mode !== 'playing' || !event.isPrimary || (held && held.pointer !== event.pointerId)) return;
  const rect = yard.getBoundingClientRect();
  hookX = event.clientX - rect.left - yard.clientLeft + (held?.dx || 0);
  hookY = event.clientY - rect.top - yard.clientTop + (held?.dy || 0);
  if (crane.hasAttribute('hidden')) {
    crane.removeAttribute('hidden');
    yard.classList.add('crane-active');
    trolleyX = bendX = hookX;
    bendSpeed = 0;
    drawCrane(0);
  }
  claw.setAttribute('transform', 'translate(' + hookX + ' ' + hookY + ')');
}

function drawCrane(dt) {
  if (crane.hasAttribute('hidden')) return;
  const step = Math.min(dt, 1 / 30);
  if (reducedMotion.matches) {
    trolleyX = bendX = hookX;
    bendSpeed = 0;
  } else {
    trolleyX += (hookX - trolleyX) * (1 - Math.exp(-12 * step));
    const middle = (trolleyX + hookX) / 2;
    bendSpeed += ((middle - bendX) * 135 - bendSpeed * 17) * step;
    bendX += bendSpeed * step;
  }
  const railY = yard.clientHeight * .09 + 4.5;
  const top = railY + 9;
  const end = hookY - 28;
  const span = end - top;
  trolley.setAttribute('transform', 'translate(' + trolleyX + ' ' + railY + ')');
  cable.setAttribute('d', `M ${trolleyX} ${top} C ${trolleyX} ${top + span * .3}, ${bendX} ${top + span * .72}, ${hookX} ${end}`);
  crane.classList.toggle('gripping', pressedPointer !== null || performance.now() < gripUntil);
}

yard.addEventListener('pointermove', trackCrane);
yard.addEventListener('pointerenter', trackCrane);
yard.addEventListener('pointerdown', event => {
  if (mode !== 'playing' || event.button !== 0 || !event.isPrimary) return;
  trackCrane(event);
  pressedPointer = event.pointerId;
  gripUntil = performance.now() + 140;
  crane.classList.add('gripping');
});
yard.addEventListener('pointerleave', () => { if (!held) hideCrane(); });
window.addEventListener('pointerup', event => {
  if (pressedPointer !== event.pointerId) return;
  pressedPointer = null;
  if (event.pointerType === 'touch' || !yard.matches(':hover')) hideCrane();
});
window.addEventListener('pointercancel', hideCrane);

function clearField() {
  craneFeedback.drive(0);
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
  drawCrane(dt);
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
  held = {pod, pickedUpAt: event.timeStamp, pointer: event.pointerId, beltX: pod.x, inside: false,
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
  const duty = inside && profile !== 'off' ? Math.round(peakDuty * (profile === 'fixed' ? 1 : depth)) : 0;
  dock.classList.toggle('lit', inside);
  dock.style.setProperty('--glow', 4 + duty + 'px');
  craneFeedback.drive(duty);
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
  if (inside) deliveryMs += event.timeStamp - held.pickedUpAt;
  release();
  const points = inside ? (precise ? 200 : 100) : 0;
  if (inside) pulse();
  finishPod(pod, points, inside ? (precise ? 'Bullseye +200' : 'Docked +100') : 'Dropped outside dock');
};

function pulse() {
  if (byId('profile').value !== 'off') craneFeedback.pulse();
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
    const average = sorted ? Math.round(deliveryMs / sorted) + ' ms average pickup to dock' : 'No completed deliveries to time';
    overlay('Shift complete', average + ' · ' + sorted + ' sorted · ' + Math.round(elapsed) + ' seconds · ' + overshoots + ' dock overshoots', 'Play again');
  }
}

function overlay(title, summary, action) {
  hideCrane();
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
  hideCrane();
  if (fresh) {
    release();
    byId('cargo').replaceChildren();
    pods.clear();
    spawned = sorted = resolved = score = overshoots = elapsed = deliveryMs = 0;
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
