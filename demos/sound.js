// Short synthesized contacts and one continuously modulated friction/field voice.
const demoSound = (() => {
  const button = document.getElementById('sound');
  const Audio = window.AudioContext || window.webkitAudioContext;
  let context, master, noise, thunderReverb, voice, releaseTimer, muted = false;
  let dockHum, rope;
  const countdown = document.getElementById('countdown-audio');
  function cancelCountdown() {
    countdown?.pause();
  }
  function speakCountdown(seconds) {
    if (!countdown || muted || document.hidden || !document.hasFocus()) return;
    const offset = 10-seconds;
    if (countdown.paused || Math.abs(countdown.currentTime-offset) > .25) {
      countdown.currentTime = offset;
      countdown.volume = .65;
      countdown.play().catch(() => {});
    }
  }
  window.addEventListener('blur',cancelCountdown);
  document.addEventListener('visibilitychange',()=>{ if (document.hidden) cancelCountdown(); });
  const lastCue = new Map();
  try { muted = localStorage.getItem('haptic-demo-muted') === '1'; } catch {}
  button.hidden = !Audio;

  function label() {
    button.textContent = muted ? 'Enable sound' : 'Mute sound';
  }
  function unlock() {
    if (!Audio || muted) return;
    if (!context) {
      context = new Audio();
      master = context.createGain();
      master.gain.value = .65;
      master.connect(context.destination);
      noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
      const samples = noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random()*2-1;
    }
    if (context.state !== 'running') context.resume().catch(() => {});
    label();
  }
  function gesture(event) {
    if (event.target !== button) unlock();
  }
  for (const type of ['pointerdown','pointerup','keydown','click'])
    document.addEventListener(type, gesture, true);
  button.onclick = () => {
    muted = !muted;
    try { localStorage.setItem('haptic-demo-muted', muted ? '1' : '0'); } catch {}
    if (muted) {
      cancelCountdown();
      stop();
      dockFriction(0);
      if (master) master.gain.setTargetAtTime(0,context.currentTime,.008);
    } else {
      unlock();
      if (master) master.gain.setTargetAtTime(.65,context.currentTime,.008);
    }
    label();
  };
  label();

  // Noise voices sweep a band-pass filter. Tonal voices sweep oscillator pitch.
  function createVoice(type, frequency, resonance, reverb) {
    const gain = context.createGain();
    gain.gain.value = 0;
    gain.connect(master);
    if (reverb) gain.connect(reverb);
    let source, pitch;
    if (type === 'noise') {
      source = context.createBufferSource();
      source.buffer = noise;
      source.loop = true;
      const filter = context.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = resonance;
      pitch = filter.frequency;
      source.connect(filter).connect(gain);
      source.onended = () => { source.disconnect(); filter.disconnect(); gain.disconnect(); };
    } else {
      source = context.createOscillator();
      source.type = type;
      pitch = source.frequency;
      source.connect(gain);
      source.onended = () => { source.disconnect(); gain.disconnect(); };
    }
    pitch.value = frequency;
    source.start();
    return {source, gain:gain.gain, pitch};
  }

  function createThunderReverb() {
    const impulse = context.createBuffer(2, Math.round(context.sampleRate*1.25), context.sampleRate);
    const preDelay = Math.round(context.sampleRate*.032);
    for (let channel = 0; channel < impulse.numberOfChannels; channel++) {
      const samples = impulse.getChannelData(channel);
      let reflection = 0;
      for (let i = preDelay; i < samples.length; i++) {
        reflection = .78*reflection + .22*(Math.random()*2-1);
        const progress = (i-preDelay)/(samples.length-preDelay);
        samples[i] = reflection*(1-progress)**3;
      }
    }
    const reverb = context.createConvolver();
    reverb.buffer = impulse;
    const wet = context.createGain();
    wet.gain.value = .62;
    reverb.connect(wet).connect(master);
    return reverb;
  }

  function dockFriction(strength) {
    if (!strength || muted || !context || document.hidden || !document.hasFocus()) {
      if (dockHum) {
        const now = context.currentTime;
        dockHum.gain.setTargetAtTime(0, now, .012);
        dockHum.source.stop(now + .07);
        dockHum = null;
      }
      return;
    }
    dockHum ||= createVoice('triangle', 108, 1);
    const now = context.currentTime;
    dockHum.pitch.setTargetAtTime(108 + 68 * strength, now, .035);
    dockHum.gain.setTargetAtTime(.085 * strength, now, .025);
  }

  function stop() {
    clearTimeout(releaseTimer);
    ropeTension(0);
    if (!voice) return;
    const now = context.currentTime;
    voice.gain.setTargetAtTime(0,now,.012);
    voice.source.stop(now+.07);
    voice = null;
  }
  function ropeTension(effort, tension = effort) {
    if (!context) return;
    const now = context.currentTime;
    if (effort < .025 || muted || document.hidden || !document.hasFocus()) {
      if (rope) {
        for (const strand of Object.values(rope)) {
          strand.gain.setTargetAtTime(0, now, .025);
          strand.source.stop(now + .14);
        }
        rope = null;
      }
      return;
    }
    rope ||= {
      fibers: createVoice('noise', 310, 2),
      creak: createVoice('triangle', 66, 1)
    };
    // Irregular rises and dips suggest strands catching and slipping under load.
    const strain = .72 + .17 * Math.sin(now*19) + .11 * Math.sin(now*37);
    rope.fibers.pitch.setTargetAtTime(290 + 680*tension + 95*strain, now, .045);
    rope.fibers.gain.setTargetAtTime(.42 * effort * strain, now, .04);
    rope.creak.pitch.setTargetAtTime(57 + 55*tension + 14*strain, now, .045);
    rope.creak.gain.setTargetAtTime(.16 * effort * strain, now, .04);
  }
  window.addEventListener('blur',stop);
  window.addEventListener('pagehide',stop);
  document.addEventListener('visibilitychange',() => { if (document.hidden) stop(); });

  // Waveform, resting pitch, pitch range, level, and filter resonance.
  const textures = {
    Metal:['noise',1650,2700,.24,2.8], Gravel:['noise',650,1600,.24,.85],
    Mud:['noise',105,280,.62,2], Wood:['noise',430,1000,.38,3.6],
    Jelly:['sine',105,165,.11,1], Field:['sawtooth',48,68,.075,1],
    Trolley:['noise',270,480,.04,.85]
  };
  function motion(name, amount, held=false) {
    if (!context || muted || document.hidden || !document.hasFocus()) return;
    const settings = textures[name];
    if (!settings || amount<=0) { stop(); return; }
    amount = Math.min(1,amount);
    const [type,base,span,level,q] = settings;
    if (voice?.name !== name) {
      stop();
      voice = createVoice(type,base,q);
      voice.name = name;
    }
    const now = context.currentTime;
    voice.pitch.setTargetAtTime(base+span*amount,now,.024);
    voice.gain.setTargetAtTime(level*(.15+.85*amount),now,.015);
    clearTimeout(releaseTimer);
    if (!held) releaseTimer = setTimeout(stop,65);
  }

  // Each layer specifies waveform, initial and final pitch, seconds, level, and optional delay.
  const impacts = {
    Stone:[['noise',2800,740,.07,.38],['triangle',300,125,.055,.15]],
    Knot:[['sine',320,150,.085,.24],['noise',950,520,.035,.15]],
    Rib:[['triangle',420,145,.045,.15],['noise',2400,900,.023,.12]],
    Rebound:[['sine',115,285,.14,.17],['sine',285,155,.11,.09,.12]],
    Lightning:[['noise',4700,900,.055,.43],['sawtooth',510,105,.075,.075],['noise',1900,330,.12,.23,.035]],
    LightningStrike:[['noise',7100,940,.07,.62],['noise',1500,210,.25,.42,.022],
      ['triangle',146,44,.45,.16,.037],['noise',390,80,.76,.52,.065],['noise',280,65,.52,.27,.18]],
    grab:[['noise',3200,900,.06,.26],['triangle',410,180,.085,.17]],
    railJoint:[['noise',1150,450,.025,.035],['triangle',185,115,.035,.017]],
    heavyGrab:[['noise',1250,260,.12,.31],['triangle',175,53,.22,.25],['noise',1700,640,.06,.12,.055]],
    shiftWhistle:[['noise',1350,2100,.65,.07,.12],['triangle',411,440,.88,.12,.14],
      ['sine',504,523,.92,.16,.15],['sine',642,659,.88,.11,.16]],
    align:[['sine',650,840,.085,.1]],
    dock:[['noise',950,220,.10,.26],['sine',370,550,.14,.13,.025]],
    bullseye:[['triangle',270,160,.075,.16],['sine',520,520,.12,.12],['sine',780,780,.18,.12,.085]],
    miss:[['noise',650,180,.17,.32],['triangle',145,65,.17,.13]],
    gateOpened:[['noise',460,1300,.13,.23],['triangle',180,330,.12,.08]],
    gateClosed:[['noise',740,220,.095,.26],['sine',140,70,.10,.12]],
    checkpoint:[['sine',680,830,.11,.14]],
    wall:[['noise',870,320,.055,.19],['sine',175,75,.085,.20]],
    zap:[['sawtooth',410,55,.17,.12],['noise',3300,450,.20,.31]],
    freeze:[['sine',1840,1630,.19,.09],['triangle',980,820,.24,.07,.03]],
    pinballDing0:[['sine',523,523,.19,.26],['triangle',1046,1046,.09,.10]],
    pinballDing1:[['sine',659,659,.19,.26],['triangle',1318,1318,.09,.10]],
    pinballDing2:[['sine',784,784,.19,.26],['triangle',1568,1568,.09,.10]],
    pinballDing3:[['sine',988,988,.19,.26],['triangle',1976,1976,.09,.10]],
    pinballPenalty:[['triangle',230,115,.18,.20],['noise',950,260,.09,.15]],
    pinballCrank:[['noise',1850,520,.045,.23],['triangle',330,120,.051,.12]],
    pinballLaunch:[['noise',2800,380,.10,.22],['triangle',170,370,.11,.15]],
    pinballDrain:[['triangle',370,105,.21,.20]],
    treasureFar:[['sine',440,440,.075,.19]],
    treasureWarm:[['sine',660,660,.075,.23]],
    treasureNear:[['triangle',990,990,.075,.27]],
    treasureExplosion:[['noise',4200,650,.07,.65],['sine',160,43,.85,.74,.008],
      ['triangle',205,68,.55,.29,.015],['noise',870,95,1.1,.53,.025]],
    countdown:[['triangle',420,760,.12,.13]],
    shutterCleared:[['noise',1300,360,.09,.22],['sine',600,810,.15,.12]],
    timeout:[['triangle',260,115,.17,.14]],
    finish:[['sine',490,490,.12,.14],['sine',620,620,.14,.13,.08],['sine',740,740,.23,.14,.16]],
    stop:[['sine',330,450,.07,.10]]
  };
  function cue(name) {
    if (!context || muted || document.hidden || !document.hasFocus() || !impacts[name]) return;
    const now = context.currentTime;
    if (now-(lastCue.get(name) ?? -1)<.034) return;
    lastCue.set(name,now);
    const reverb = (name === 'LightningStrike' || name === 'treasureExplosion') ? (thunderReverb ||= createThunderReverb()) : null;
    const onset = reverb ? context.currentTime : now;
    for (const [type,start,end,duration,level,delay=0] of impacts[name]) {
      const hit = createVoice(type,start,1,reverb);
      const at = onset+delay;
      hit.pitch.setValueAtTime(start,at);
      hit.pitch.exponentialRampToValueAtTime(end,at+duration);
      hit.gain.setValueAtTime(0,at);
      if (name === 'shiftWhistle') {
        hit.gain.linearRampToValueAtTime(level,at+.09);
        hit.gain.setValueAtTime(level*.85,at+duration*.75);
      } else if (name === 'treasureExplosion' && duration > .1) {
        hit.gain.linearRampToValueAtTime(level,at+.012);
        hit.gain.exponentialRampToValueAtTime(level*.38,at+duration*.4);
      } else {
        hit.gain.linearRampToValueAtTime(level,at+.004);
      }
      hit.gain.exponentialRampToValueAtTime(.0001,at+duration);
      hit.source.stop(at+duration+.005);
    }
  }
  return {cue,motion,stop,dockFriction,speakCountdown,ropeTension};
})();
