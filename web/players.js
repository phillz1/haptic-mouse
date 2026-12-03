'use strict';

async function post(path) {
  const response = await fetch(path, {
    method: 'POST', keepalive: true, signal: AbortSignal.timeout(1500)
  });
  if (response.status === 409) throw Error('That device is already assigned to the other player.');
  if (response.status === 400) throw Error('That device is no longer available.');
  if (!response.ok) throw Error('Local bridge request failed.');
  return response.json();
}

function playerPath(action, player) {
  return '/players/' + (player + 1) + '/' + action;
}
