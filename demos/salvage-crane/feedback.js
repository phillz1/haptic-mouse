'use strict';

const craneFeedback = (() => {
  const bridge = location.origin === 'http://127.0.0.1:57937';
  const driveLabel = document.getElementById('drive');
  const connect = document.getElementById('connect');
  let duty = 0;
  let connected = false;
  let sending = false;
  let timer;

  async function send() {
    clearTimeout(timer);
    if (sending || !bridge) return;
    const requested = duty;
    sending = true;
    try {
      const response = await fetch('/drive/' + requested, {method: 'POST'});
      connected = response.ok && (await response.json()).ready;
    } catch {
      connected = false;
    }
    sending = false;
    document.getElementById('linkState').textContent = connected ? 'Mouse connected' : 'Hardware feedback offline';
    connect.hidden = connected;
    document.dispatchEvent(new Event('cranelink'));
    if (requested !== duty) send();
    else if (document.hasFocus() && !document.hidden) timer = setTimeout(send, 40);
  }

  function drive(value) {
    if (value === duty) return;
    duty = value;
    driveLabel.textContent = value + '%';
    send();
  }

  if (location.protocol === 'file:') document.getElementById('home').hidden = true;
  function refresh() {
    if (document.hasFocus() && !document.hidden) send();
    else {
      clearTimeout(timer);
      drive(0);
    }
  }
  window.addEventListener('focus', refresh);
  window.addEventListener('blur', refresh);
  document.addEventListener('visibilitychange', refresh);
  refresh();
  return {
    drive,
    get connected() { return connected; },
    pulse() {
      if (connected) fetch('/click', {method: 'POST'}).catch(() => {});
    }
  };
})();
