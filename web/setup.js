'use strict';
const el = id => document.getElementById(id);
const rows = [...el('multiplayer-setup').querySelectorAll('fieldset')].map(fieldset =>
  Object.fromEntries(['mouse', 'mouse-name', 'port', 'attach', 'test', 'board-status']
                         .map(name => [name, fieldset.querySelector('.' + name)])));
const boards = [{}, {}], boardChanges = [0, 0], busy = [false, false], boardErrors = ['', ''];
let mouseState = {status: '', deviceCount: 0, players: [null, null]};
let ports = [], inputError = '', bridgeError = '', assignment = null, starting = false;
const dialog = el('assign-mouse');

function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

function renderSetup() {
  const ready = mouseState.status === 'ready';
  const paired = mouseState.players.every(Boolean);
  setText(el('input-status'), inputError || bridgeError || (ready ?
      (paired ? 'Both mice assigned.' : mouseState.deviceCount + ' mice detected.') : mouseState.status));
  el('start-input').hidden = ready;
  el('start-input').disabled = starting || mouseState.status.startsWith('Starting ');

  for (const [i, row] of rows.entries()) {
    const state = boards[i], selected = row.port.value;
    row.mouse.disabled = !ready || !mouseState.deviceCount;
    setText(row.mouse, mouseState.players[i] ? 'Reassign mouse' : 'Assign mouse');
    setText(row['mouse-name'], mouseState.players[i] || 'Mouse unassigned');
    const choices = state.device ? [state.device] : ports.filter(port => port !== boards[1 - i].device);
    const signature = JSON.stringify(choices);
    if (row.port.dataset.ports !== signature) {
      row.port.dataset.ports = signature;
      row.port.replaceChildren(new Option('Select a USB port', ''), ...choices.map(port => new Option(port)));
    }
    row.port.value = state.device || (choices.includes(selected) ? selected : '');
    row.port.disabled = busy[i] || !!state.device;
    row.attach.disabled = busy[i] || state.status === 'Disconnecting' || (!state.device && !row.port.value);
    setText(row.attach, state.device ? 'Disconnect' : 'Connect');
    row.test.disabled = busy[i] || !state.ready;
    const status = state.ready && (!state.buzz || !state.freeze) ?
        'Connected · update firmware for full maze feedback' : state.status;
    setText(row['board-status'], boardErrors[i] || status || 'ESP32 unassigned');
  }
}

async function assignMouse(player) {
  const attempt = {};
  assignment = attempt;
  el('assign-prompt').textContent = 'Preparing mouse assignment…';
  dialog.showModal();
  const waiting = () => assignment === attempt && dialog.open;
  const prompt = 'Left-click with the mouse for Player ' + (player + 1) + '.';
  try {
    await post('/players/input/arm');
    if (!waiting()) return;
    el('assign-prompt').textContent = prompt;
    while (waiting()) {
      await new Promise(resolve => setTimeout(resolve, 35));
      if (!waiting() || !document.hasFocus()) continue;
      const state = await post('/players/input/click');
      if (!waiting()) return;
      if (state.status !== 'ready') throw Error(state.status);
      if (!state.click) continue;
      try {
        mouseState = await post(playerPath('mouse/' + encodeURIComponent(state.click), player));
        inputError = '';
        if (waiting()) dialog.close();
        renderSetup();
        return;
      } catch (error) {
        if (waiting()) el('assign-prompt').textContent = error.message + ' ' + prompt;
      }
    }
  } catch (error) {
    if (!waiting()) return;
    dialog.close();
    inputError = error.message;
    renderSetup();
  }
}

async function refreshPorts() {
  try {
    ports = await post('/ports');
    inputError = '';
  } catch (error) {
    inputError = error.message;
  }
  renderSetup();
}

async function boardAction(i, action) {
  boardChanges[i]++;
  busy[i] = true;
  boardErrors[i] = '';
  renderSetup();
  try {
    boards[i] = await post(playerPath(action, i));
    if (action === 'disconnect') await refreshPorts();
  } catch (error) {
    boardErrors[i] = error.message;
  } finally {
    busy[i] = false;
    renderSetup();
  }
}

async function pollSetup() {
  if (!document.hidden) {
    const pending = [0, 1].filter(i => !busy[i]).map(async i => {
      const change = boardChanges[i];
      const state = await post(playerPath('status', i));
      if (change === boardChanges[i]) boards[i] = state;
    });
    if (!starting && !dialog.open) pending.push((async () => {
      const state = await post('/players/input/setup');
      if (!starting && !dialog.open) mouseState = state;
    })());
    const results = await Promise.allSettled(pending);
    const failed = results.find(result => result.status === 'rejected');
    bridgeError = failed ? failed.reason.message : '';
    renderSetup();
  }
  setTimeout(pollSetup, 350);
}

el('start-input').onclick = async () => {
  starting = true;
  inputError = '';
  renderSetup();
  try {
    mouseState = await post('/players/input/start');
  } catch (error) {
    inputError = error.message;
  } finally {
    starting = false;
    renderSetup();
  }
};
el('refresh-ports').onclick = refreshPorts;
el('cancel-assign').onpointerdown = () => { if (dialog.open) dialog.close(); };
el('cancel-assign').onclick = () => { if (dialog.open) dialog.close(); };
dialog.addEventListener('close', () => {
  if (!dialog.open) assignment = null;
});
for (const [i, row] of rows.entries()) {
  row.mouse.onclick = () => assignMouse(i);
  row.port.onchange = renderSetup;
  row.attach.onclick = () => boardAction(i, boards[i].device ?
      'disconnect' : 'connect/' + encodeURIComponent(row.port.value));
  row.test.onclick = () => boardAction(i, 'click');
}
renderSetup();
refreshPorts();
pollSetup();

const setupDetails = el('setup-details');
function openLinkedSetup() {
  if (location.hash === '#multiplayer-setup') setupDetails.open = true;
}
window.addEventListener('hashchange', openLinkedSetup);
openLinkedSetup();

let lastTick = -Infinity, tickPending = false;
function previewDemo() {
  if (document.hidden || !document.hasFocus() || dialog.open) return;
  const player = boards.findIndex((board, i) => board.ready && !busy[i]);
  if (player < 0 || tickPending || performance.now() - lastTick < 240) return;
  lastTick = performance.now();
  tickPending = true;
  post(playerPath('terrain/click', player)).catch(() => {}).finally(() => { tickPending = false; });
}
for (const card of document.querySelectorAll('.demo-card')) {
  card.onpointerenter = event => { if (event.pointerType === 'mouse') previewDemo(); };
  card.onfocus = () => { if (card.matches(':focus-visible')) previewDemo(); };
}
