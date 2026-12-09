'use strict';

const byId = id => document.getElementById(id);
const target = byId('target');
const yard = byId('yard');
const warmupHits = 5;
const blockHits = 15;
const fixedDuty = 20;
let order, blocks, hits, lastHit, interruptedLink;
let phase = 'ready';
let anchoring = false;

function condition() {
  return hits < warmupHits ? 'practice' : order[Math.floor((hits - warmupHits) / blockHits)];
}

function updateProgress() {
  const key = condition();
  const practice = key === 'practice';
  const count = practice ? hits : blocks[key].times.length;
  byId('progress').textContent = practice ? count + ' / 5 practice hits' : count + ' / 15 hits';
  byId('cue').textContent = anchoring ? 'Click to resume timing' :
    practice ? 'Practice · friction off' : key === 'on' ? 'Fixed friction · ' + fixedDuty + '%' : 'Friction off';
}

function checkLink() {
  if (phase === 'running' && condition() === 'on' && !craneFeedback.connected) interruptedLink = true;
}
document.addEventListener('cranelink', checkLink);

function showGate(heading, summary, action) {
  craneFeedback.drive(0);
  target.hidden = true;
  byId('heading').textContent = heading;
  byId('summary').textContent = summary;
  byId('start').textContent = action;
  byId('gate').hidden = false;
}

function start() {
  if (phase === 'paused') {
    // Resume from the previous target so the next measurement spans the full distance.
    anchoring = hits > 0;
  } else {
    hits = 0;
    lastHit = null;
    anchoring = false;
    interruptedLink = false;
    order = Math.random() < 0.5 ? ['on', 'off'] : ['off', 'on'];
    blocks = {on: {times: [], misses: 0}, off: {times: [], misses: 0}};
    byId('results').hidden = true;
  }
  phase = 'running';
  target.classList.toggle('lower', (hits - Number(anchoring)) % 2 === 1);
  byId('gate').hidden = true;
  target.hidden = false;
  updateProgress();
  checkLink();
}

function finish() {
  phase = 'done';
  for (const [key, block] of Object.entries(blocks)) {
    const mean = block.times.reduce((sum, time) => sum + time, 0) / block.times.length;
    byId(key + 'Mean').textContent = Math.round(mean) + ' ms';
    byId(key + 'Hits').textContent = block.times.length;
    byId(key + 'Misses').textContent = block.misses;
  }
  byId('results').hidden = false;
  byId('progress').textContent = '30 / 30 measured hits';
  byId('cue').textContent = 'Complete';
  showGate('Comparison complete', interruptedLink ?
    'Hardware was offline for part or all of the fixed-friction block. These times compare the requested settings only.' :
    'Each mean includes the time spent correcting misses.', 'Run again');
}

function pause() {
  if (phase !== 'running') return;
  phase = 'paused';
  showGate('Comparison paused', 'Resume from the last target to continue timing.', 'Resume');
}

target.onpointerenter = event => {
  if (phase === 'running' && !anchoring && event.isPrimary && condition() === 'on') craneFeedback.drive(fixedDuty);
};
target.onpointerleave = () => craneFeedback.drive(0);
yard.onpointerdown = event => {
  if (phase !== 'running' || event.button !== 0 || !event.isPrimary) return;
  const key = condition();
  if (event.target !== target) {
    if (!anchoring && key !== 'practice') blocks[key].misses++;
    return;
  }
  if (anchoring) {
    anchoring = false;
  } else {
    if (key !== 'practice') blocks[key].times.push(event.timeStamp - lastHit);
    hits++;
  }
  lastHit = event.timeStamp;
  craneFeedback.drive(0);
  if (hits === warmupHits + 2 * blockHits) return finish();
  target.classList.toggle('lower', hits % 2 === 1);
  updateProgress();
  checkLink();
};
byId('start').onclick = start;
window.addEventListener('blur', pause);
window.addEventListener('pagehide', pause);
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
