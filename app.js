(() => {
  'use strict';

  // =========================================================================
  // CONSTANTS & TERRAIN
  // =========================================================================
  const WORLD_SIZE = 4000;     // 4km x 4km
  const SPEED_OF_SOUND = 343;  // m/s
  const SAMPLE_RATE = 20;      // Hz
  const BUFFER_SECONDS = 50;
  const BUFFER_LEN = SAMPLE_RATE * BUFFER_SECONDS;
  const SCOPE_WINDOW_SEC = 18; // visible scrolling seconds

  const BUNKER_POS = { x: 3480, y: 2000 };
  const NORTH_BRIDGE = { x: 1920, y: 980 };
  const SOUTH_BRIDGE = { x: 1920, y: 3020 };

  const ROADS = [
    // North Road
    [
      { x: 160, y: 860 }, { x: 1050, y: 920 }, NORTH_BRIDGE,
      { x: 2680, y: 1180 }, { x: 3180, y: 1680 }, BUNKER_POS
    ],
    // South Road
    [
      { x: 160, y: 3140 }, { x: 1050, y: 3080 }, SOUTH_BRIDGE,
      { x: 2680, y: 2820 }, { x: 3180, y: 2320 }, BUNKER_POS
    ],
    // East Connector
    [
      { x: 2680, y: 1180 }, { x: 2680, y: 2820 }
    ]
  ];

  const RIVER_POINTS = [
    { x: 1860, y: 0 }, { x: 1950, y: 550 }, NORTH_BRIDGE,
    { x: 1840, y: 1550 }, { x: 1970, y: 2150 }, { x: 1870, y: 2650 },
    SOUTH_BRIDGE, { x: 1980, y: 3550 }, { x: 1920, y: 4000 }
  ];

  const HILLS = [
    { x: 800, y: 1820, rx: 360, ry: 250 },
    { x: 1080, y: 2420, rx: 300, ry: 210 },
    { x: 2420, y: 2000, rx: 260, ry: 320 }
  ];

  const TOOL_HINTS = {
    move: [
      'MOVE SQUAD',
      'Click a green squad (BRAVO or ALPHA) to select it, then click anywhere on the map to move it there.'
    ],
    mark: [
      'MARK MAP',
      'Left-click anywhere to place a named & color-coded marker (click an existing X to rename it, right-click to erase).'
    ],
    measure: [
      'MEASURE',
      'Click and drag between two points on the map to measure distance (meters) and tank travel time (seconds).'
    ],
    arty: [
      'FIRE ARTILLERY',
      'Shells take 10 seconds to land! Click AHEAD of moving enemies (or on crossed sound curves) to fire.'
    ],
    deploy: [
      'DEPLOY SENSOR',
      'Click on the map to send ALPHA (Scout) to place a sensor there (queue up to 4!). Click ALPHA or press D to drop immediately. Right-click a queued point to cancel.'
    ]
  };

  const SENSOR_COLORS = ['#4ef28a', '#f2b441', '#57e0e6', '#d87ef2', '#ff8c69', '#a6f24e'];

  // =========================================================================
  // SHARED WEB AUDIO CONTEXT, SFX & ADAPTIVE STRESS MUSIC
  // =========================================================================
  let sharedAudioCtx = null;
  function getAudioContext() {
    if (!sharedAudioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) sharedAudioCtx = new AC();
    }
    if (sharedAudioCtx && sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  }

  class AnalogAudio {
    constructor() {
      this.enabled = true;
    }
    ensure() {
      if (!this.enabled) return null;
      return getAudioContext();
    }
    click(freq = 700) {
      const ctx = this.ensure();
      if (!ctx) return;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'square';
      o.frequency.setValueAtTime(freq, ctx.currentTime);
      g.gain.setValueAtTime(0.035, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.025);
      o.connect(g).connect(ctx.destination);
      o.start();
      o.stop(ctx.currentTime + 0.03);
    }
    chirp(level = 'info') {
      const ctx = this.ensure();
      if (!ctx) return;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = level === 'crit' ? 'sawtooth' : 'sine';
      o.frequency.setValueAtTime(level === 'crit' ? 260 : level === 'warn' ? 520 : 840, ctx.currentTime);
      g.gain.setValueAtTime(0.045, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.14);
      o.connect(g).connect(ctx.destination);
      o.start();
      o.stop(ctx.currentTime + 0.15);
    }
    boom(intensity = 0.65) {
      const ctx = this.ensure();
      if (!ctx) return;
      const t = ctx.currentTime;
      const dur = 0.4 + intensity * 0.4;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(82, t);
      o.frequency.exponentialRampToValueAtTime(24, t + dur);
      g.gain.setValueAtTime(0.08 + intensity * 0.22, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + dur);
    }
    staticBurst(dur = 0.68) {
      const ctx = this.ensure();
      if (!ctx) return;
      const t = ctx.currentTime;
      const len = Math.floor(ctx.sampleRate * dur);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        // Choppy analog static crackle + harsh dropout gates
        const gate = ((i >> 11) % 3 === 0) ? 0.45 : 1.0;
        ch[i] = (Math.random() * 2 - 1) * gate;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1650, t);
      bp.Q.setValueAtTime(0.9, t);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.18, t);
      g.gain.setValueAtTime(0.22, t + dur * 0.45);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

      src.connect(bp).connect(g).connect(ctx.destination);
      src.start(t);

      // Sharp CRT flyback power-off whine
      const whine = ctx.createOscillator();
      const wg = ctx.createGain();
      whine.type = 'sawtooth';
      whine.frequency.setValueAtTime(1850, t + dur * 0.55);
      whine.frequency.exponentialRampToValueAtTime(120, t + dur);
      wg.gain.setValueAtTime(0.0001, t);
      wg.gain.setValueAtTime(0.055, t + dur * 0.55);
      wg.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      whine.connect(wg).connect(ctx.destination);
      whine.start(t);
      whine.stop(t + dur + 0.02);
    }
  }

  class TensionMusic {
    constructor() {
      this.enabled = true;
      this.initialized = false;
      this.fadedIn = false;
      this.mode = 'playing'; // playing | victory | defeat
      this.stress = 0.18;
      this.targetStress = 0.18;

      this.ctx = null;
      this.masterGain = null;
      this.comp = null;
      this.fxSend = null;
      this.noiseBuf = null;

      this.droneFilter = null;
      this.droneGain = null;
      this.padFilter = null;
      this.padGain = null;
      this.padLfo = null;
      this.airGain = null;

      this.schedTimer = null;
      this.nextStepTime = 0;
      this.stepIndex = 0;

      // 32-step D-Phrygian / Locrian tension bass ostinato (Hz, 0 = rest)
      this.bassPattern = [
        73.42, 0, 73.42, 77.78, 73.42, 0, 73.42, 87.31,
        73.42, 0, 73.42, 77.78, 65.41, 0, 73.42, 0,
        73.42, 73.42, 77.78, 0, 73.42, 87.31, 77.78, 73.42,
        51.91, 0, 73.42, 77.78, 65.41, 0, 77.78, 73.42
      ];
      // Sparse eerie sonar / dread accents (Hz)
      this.pingNotes = [587.33, 622.25, 415.30, 554.37, 440.00];
    }

    initGraph(ctx) {
      if (this.initialized) return;
      this.ctx = ctx;
      const now = ctx.currentTime;

      // Master bus + gentle dynamics glue
      this.comp = ctx.createDynamicsCompressor();
      this.comp.threshold.setValueAtTime(-16, now);
      this.comp.knee.setValueAtTime(14, now);
      this.comp.ratio.setValueAtTime(4, now);
      this.comp.attack.setValueAtTime(0.01, now);
      this.comp.release.setValueAtTime(0.18, now);

      this.masterGain = ctx.createGain();
      this.masterGain.gain.setValueAtTime(0.0001, now);

      this.comp.connect(this.masterGain);
      this.masterGain.connect(ctx.destination);

      // Dark bunker feedback echo send
      this.fxSend = ctx.createGain();
      this.fxSend.gain.setValueAtTime(0.35, now);
      const delay = ctx.createDelay(1.0);
      delay.delayTime.setValueAtTime(0.27, now);
      const fbFilter = ctx.createBiquadFilter();
      fbFilter.type = 'lowpass';
      fbFilter.frequency.setValueAtTime(1250, now);
      const fbGain = ctx.createGain();
      fbGain.gain.setValueAtTime(0.32, now);

      this.fxSend.connect(delay);
      delay.connect(fbFilter);
      fbFilter.connect(fbGain);
      fbGain.connect(delay);
      fbFilter.connect(this.comp);

      // Reusable 2s white noise buffer for clock ticks & bunker air
      const len = ctx.sampleRate * 2;
      this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

      // LAYER 1: Deep Bunker Sub-Drone (detuned D1 saws + low breathing filter)
      this.droneFilter = ctx.createBiquadFilter();
      this.droneFilter.type = 'lowpass';
      this.droneFilter.frequency.setValueAtTime(95, now);
      this.droneFilter.Q.setValueAtTime(2.6, now);

      this.droneGain = ctx.createGain();
      this.droneGain.gain.setValueAtTime(0.26, now);

      const d1 = ctx.createOscillator();
      d1.type = 'sawtooth';
      d1.frequency.setValueAtTime(36.71, now); // D1
      const d2 = ctx.createOscillator();
      d2.type = 'triangle';
      d2.frequency.setValueAtTime(36.96, now); // Detuned D1 slow beating
      const d3 = ctx.createOscillator();
      d3.type = 'sine';
      d3.frequency.setValueAtTime(55.0, now); // A1 dark fifth undertone
      const d3g = ctx.createGain();
      d3g.gain.setValueAtTime(0.45, now);

      const droneLfo = ctx.createOscillator();
      droneLfo.type = 'sine';
      droneLfo.frequency.setValueAtTime(0.13, now);
      const droneLfoGain = ctx.createGain();
      droneLfoGain.gain.setValueAtTime(22, now);
      droneLfo.connect(droneLfoGain).connect(this.droneFilter.frequency);

      d1.connect(this.droneFilter);
      d2.connect(this.droneFilter);
      d3.connect(d3g).connect(this.droneFilter);
      this.droneFilter.connect(this.droneGain).connect(this.comp);

      d1.start(now);
      d2.start(now);
      d3.start(now);
      droneLfo.start(now);

      // LAYER 2: Claustrophobic Bunker Room Air (filtered noise)
      const airSrc = ctx.createBufferSource();
      airSrc.buffer = this.noiseBuf;
      airSrc.loop = true;
      const airFilter = ctx.createBiquadFilter();
      airFilter.type = 'bandpass';
      airFilter.frequency.setValueAtTime(260, now);
      airFilter.Q.setValueAtTime(1.5, now);
      this.airGain = ctx.createGain();
      this.airGain.gain.setValueAtTime(0.03, now);
      airSrc.connect(airFilter).connect(this.airGain).connect(this.comp);
      airSrc.start(now);

      // LAYER 3: Unsettling Dissonant Tension Pad (minor 2nd + tritone rub)
      this.padFilter = ctx.createBiquadFilter();
      this.padFilter.type = 'bandpass';
      this.padFilter.frequency.setValueAtTime(680, now);
      this.padFilter.Q.setValueAtTime(1.1, now);

      this.padGain = ctx.createGain();
      this.padGain.gain.setValueAtTime(0.015, now);

      const padTremGain = ctx.createGain();
      padTremGain.gain.setValueAtTime(0.75, now);
      this.padLfo = ctx.createOscillator();
      this.padLfo.type = 'sine';
      this.padLfo.frequency.setValueAtTime(0.28, now);
      const padLfoDepth = ctx.createGain();
      padLfoDepth.gain.setValueAtTime(0.24, now);
      this.padLfo.connect(padLfoDepth).connect(padTremGain.gain);
      this.padLfo.start(now);

      // A3 + Bb3 (minor 2nd friction) + Eb4 (tritone over A3)
      for (const [freq, type, lvl] of [
        [220.0, 'sawtooth', 0.34],
        [233.08, 'triangle', 0.34],
        [311.13, 'sawtooth', 0.22]
      ]) {
        const po = ctx.createOscillator();
        po.type = type;
        po.frequency.setValueAtTime(freq, now);
        const pg = ctx.createGain();
        pg.gain.setValueAtTime(lvl, now);
        po.connect(pg).connect(this.padFilter);
        po.start(now);
      }

      this.padFilter.connect(padTremGain).connect(this.padGain);
      this.padGain.connect(this.comp);
      this.padGain.connect(this.fxSend);

      this.initialized = true;
      this.nextStepTime = now + 0.08;
      this.schedTimer = window.setInterval(() => this.scheduler(), 35);
    }

    startIfEnabled() {
      if (!this.enabled) return;
      const ctx = getAudioContext();
      if (!ctx) return;
      if (!this.initialized) this.initGraph(ctx);
      if (ctx.state === 'running' && !this.fadedIn) {
        const now = ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setTargetAtTime(0.36, now, 0.35);
        this.fadedIn = true;
      }
    }

    setEnabled(flag) {
      this.enabled = flag;
      if (flag) {
        const ctx = getAudioContext();
        if (!ctx) return;
        if (!this.initialized) this.initGraph(ctx);
        const now = ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setTargetAtTime(0.36, now, 0.25);
        this.fadedIn = true;
      } else if (this.initialized && this.ctx) {
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setTargetAtTime(0.0001, now, 0.15);
        this.fadedIn = false;
      }
    }

    setMode(mode) {
      if (this.mode === mode) return;
      this.mode = mode;
      if (!this.initialized || !this.ctx || !this.enabled) return;
      const t = this.ctx.currentTime;

      if (mode === 'playing') {
        this.stepIndex = 0;
        this.nextStepTime = t + 0.08;
        this.droneGain.gain.setTargetAtTime(0.26, t, 0.35);
        this.airGain.gain.setTargetAtTime(0.03, t, 0.35);
      } else if (mode === 'victory') {
        this.padGain.gain.setTargetAtTime(0.0001, t, 0.45);
        this.droneGain.gain.setTargetAtTime(0.14, t, 0.8);
        this.playReliefChord(t);
      } else if (mode === 'defeat') {
        this.padGain.gain.setTargetAtTime(0.08, t, 0.3);
        this.droneGain.gain.setTargetAtTime(0.18, t, 1.2);
        this.playDefeatDrop(t);
      }
    }

    update(dt, targetStress) {
      this.targetStress = clamp(targetStress, 0.15, 1.0);
      // Rise faster than it falls, like human adrenaline
      const rate = this.targetStress > this.stress ? 0.9 : 0.32;
      this.stress += (this.targetStress - this.stress) * clamp(dt * rate, 0, 1);

      if (!this.initialized || !this.ctx || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;

      if (this.enabled && !this.fadedIn) {
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setTargetAtTime(0.36, now, 0.35);
        this.fadedIn = true;
      }

      if (this.mode !== 'playing') return;

      const s = this.stress;
      this.droneFilter.frequency.setTargetAtTime(88 + s * 175, now, 0.25);
      this.droneGain.gain.setTargetAtTime(0.24 + s * 0.14, now, 0.25);
      this.airGain.gain.setTargetAtTime(0.025 + s * 0.04, now, 0.25);

      // Dissonant strings swell & tremble faster as stress climbs
      const padLevel = Math.pow(clamp((s - 0.12) / 0.88, 0, 1), 1.35) * 0.155;
      this.padGain.gain.setTargetAtTime(padLevel, now, 0.3);
      this.padFilter.frequency.setTargetAtTime(560 + s * 1150, now, 0.3);
      this.padLfo.frequency.setTargetAtTime(0.25 + s * s * 4.2, now, 0.25);
    }

    scheduler() {
      if (!this.initialized || !this.enabled || this.mode !== 'playing') return;
      if (!this.ctx || this.ctx.state !== 'running') return;

      const now = this.ctx.currentTime;
      // Prevent burst after background tab resume
      if (this.nextStepTime < now - 0.2) this.nextStepTime = now + 0.05;

      const lookAhead = 0.12;
      while (this.nextStepTime < now + lookAhead) {
        this.scheduleStep(this.stepIndex, this.nextStepTime);
        const bpm = 68 + this.stress * 52; // 68 BPM -> 120 BPM
        const sixteenthSec = 60 / bpm / 4;
        this.nextStepTime += sixteenthSec;
        this.stepIndex = (this.stepIndex + 1) % 32;
      }
    }

    scheduleStep(step, t) {
      const s = this.stress;

      // 1. Dunkirk-style anxious stopwatch tick (8ths always, frantic 16th ghost ticks at high stress)
      if (step % 2 === 0) {
        const accent = (step % 4 === 0);
        this.playClockTick(t, accent, 0.065 + s * 0.085);
      } else if (s > 0.5 && (step % 4 === 3 || (s > 0.78 && step % 4 === 1))) {
        this.playClockTick(t, false, (s - 0.45) * 0.075);
      }

      // 2. Anxious heartbeat sub-thump ("lub-dub")
      if (step % 8 === 0) {
        this.playHeartbeat(t, true, 0.18 + s * 0.30);
      } else if (step % 8 === 2) {
        this.playHeartbeat(t, false, 0.12 + s * 0.24);
      }

      // 3. Dark Phrygian bass ostinato
      const note = this.bassPattern[step];
      if (note > 0) {
        const playIt = (s > 0.36) || (step % 2 === 0);
        if (playIt) {
          this.playBassPulse(t, note, s);
        }
      }

      // 4. Eerie metallic bunker ping / distant tension accent
      if (step === 0 && Math.random() < (0.35 + s * 0.5)) {
        const freq = this.pingNotes[Math.floor(Math.random() * this.pingNotes.length)];
        this.playTensionPing(t, freq, 0.025 + s * 0.045);
      } else if (s > 0.65 && step === 16 && Math.random() < 0.55) {
        const freq = this.pingNotes[Math.floor(Math.random() * this.pingNotes.length)];
        this.playTensionPing(t, freq * 1.5, 0.02 + s * 0.035);
      }
    }

    playClockTick(t, accent, vol) {
      const ctx = this.ctx;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.setValueAtTime(accent ? 2850 : 2150, t);
      hp.Q.setValueAtTime(4.2, t);

      const g = ctx.createGain();
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.018);

      src.connect(hp).connect(g);
      g.connect(this.comp);
      g.connect(this.fxSend);

      src.start(t, Math.random() * 1.2, 0.025);
    }

    playHeartbeat(t, primary, vol) {
      const ctx = this.ctx;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(primary ? 72 : 58, t);
      o.frequency.exponentialRampToValueAtTime(primary ? 32 : 28, t + (primary ? 0.16 : 0.13));

      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(vol, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + (primary ? 0.22 : 0.17));

      o.connect(g).connect(this.comp);
      o.start(t);
      o.stop(t + 0.24);
    }

    playBassPulse(t, freq, s) {
      const ctx = this.ctx;
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(freq, t);

      const sub = ctx.createOscillator();
      sub.type = 'triangle';
      sub.frequency.setValueAtTime(freq, t);

      const filt = ctx.createBiquadFilter();
      filt.type = 'lowpass';
      const peakCutoff = 240 + s * 780;
      filt.frequency.setValueAtTime(peakCutoff, t);
      filt.frequency.exponentialRampToValueAtTime(95 + s * 110, t + 0.19);
      filt.Q.setValueAtTime(2.2 + s * 2.5, t);

      const g = ctx.createGain();
      const vol = 0.08 + s * 0.12;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(vol, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);

      o.connect(filt);
      sub.connect(filt);
      filt.connect(g);
      g.connect(this.comp);
      if (s > 0.35) g.connect(this.fxSend);

      o.start(t);
      sub.start(t);
      o.stop(t + 0.24);
      sub.stop(t + 0.24);
    }

    playTensionPing(t, freq, vol) {
      const ctx = this.ctx;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(freq, t);
      // Slight uneasy downward pitch bend
      o.frequency.exponentialRampToValueAtTime(freq * 0.985, t + 1.1);

      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(vol, t + 0.025);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.25);

      o.connect(g);
      g.connect(this.comp);
      g.connect(this.fxSend);
      o.start(t);
      o.stop(t + 1.3);
    }

    playReliefChord(t) {
      const ctx = this.ctx;
      for (const freq of [146.83, 220.0, 293.66]) { // D3 - A3 - D4 open fifth
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'triangle';
        o.frequency.setValueAtTime(freq, t);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.06, t + 0.6);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 4.0);
        o.connect(g).connect(this.fxSend);
        g.connect(this.comp);
        o.start(t);
        o.stop(t + 4.1);
      }
    }

    playDefeatDrop(t) {
      const ctx = this.ctx;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(78, t);
      o.frequency.exponentialRampToValueAtTime(22, t + 2.4);

      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(280, t);
      f.frequency.exponentialRampToValueAtTime(55, t + 2.4);

      g.gain.setValueAtTime(0.28, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 2.6);

      o.connect(f).connect(g).connect(this.comp);
      o.start(t);
      o.stop(t + 2.7);
    }
  }

  const sfx = new AnalogAudio();
  const music = new TensionMusic();

  // =========================================================================
  // HELPERS
  // =========================================================================
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const fmtClock = (sec) => {
    const s = Math.max(0, Math.floor(sec));
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  };
  const worldToGrid = (x, y) => {
    const col = clamp(Math.floor(x / 500), 0, 7);
    const row = clamp(Math.floor(y / 500), 0, 7);
    return `${'ABCDEFGH'[col]}${row + 1}`;
  };
  const dirLabel = (dx, dy) => {
    const deg = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360;
    const dirs = ['EAST', 'SOUTH-EAST', 'SOUTH', 'SOUTH-WEST', 'WEST', 'NORTH-WEST', 'NORTH', 'NORTH-EAST'];
    return dirs[Math.round(deg / 45) % 8];
  };

  // =========================================================================
  // GAME STATE
  // =========================================================================
  function loadClearedMissions() {
    try {
      const raw = localStorage.getItem('signalZero_cleared');
      return new Set(raw ? JSON.parse(raw) : []);
    } catch { return new Set(); }
  }
  function saveClearedMissions() {
    try {
      localStorage.setItem('signalZero_cleared', JSON.stringify([...state.clearedMissions]));
    } catch {}
  }

  const state = {
    missionId: 0,
    simTime: 0,
    paused: false,
    menuOpen: false,
    hasStartedMission: false,
    deploySensorType: 'SEIS', // SEIS | ACOU (used in Mission 3 dual-sensor mode)
    clearedMissions: loadClearedMissions(),
    ended: false,
    victory: false,
    endReason: '',
    showTruth: false,

    tutLang: 'fi', // fi | en
    tutTab: 'm1',  // m1 | m2 | ctrl
    coachActive: false,
    coachStep: 0,
    tutFlags: { hoveredScope: false, movedBravo: false, usedMeasure: false, firedArty: false },

    bunkerHp: 100,
    shells: 3,
    sensorsAvailable: 4,
    nextSensorNum: 1,

    friendlies: [],
    enemies: [],
    sensors: [],
    deployQueue: [],
    acousticEvents: [],
    explosions: [],
    pendingShells: [],

    activeTool: 'deploy', // move | mark | measure | arty | deploy
    selectedUnitId: 'ALPHA',
    hoveredSensorId: null,
    mouseWorld: null,

    marks: [], // {type:'pin', x, y, stamp, name, color} | {type:'tdoa', sA, sB, dt}
    pendingMark: null,
    dragStart: null,
    dragCurrent: null,

    tapeOffset: 0,
    scopeFrozen: false,
    scopeFrozenBase: 0,
    scopeZoom: 1,
    scopeFilter: 'both', // both | acou | seis
    caliperT1: null,
    caliperT2: null,
    sampleAccum: 0,

    tdoaA: 'MIC-1',
    tdoaB: 'MIC-2',
    tdoaDt: 0,

    nextEnemySalvoTime: 9999,
    enemySalvoCount: 0,
    noSignalTimer: null
  };

  function makeSensor(id, label, type, x, y, range, color) {
    return {
      id, label, type, x, y, range, color,
      buf: new Float32Array(BUFFER_LEN),
      bufHead: 0,
      radioActive: false
    };
  }

  function makeEnemy(id, type, x, y, speed, hp, waypoints, extra = {}) {
    return {
      id, type, x, y, speed, hp, maxHp: hp,
      waypoints: waypoints.map(p => ({ ...p })),
      wpIdx: 0,
      alive: true,
      moving: speed > 0,
      loop: !!extra.loop,
      hasRadio: !!extra.hasRadio,
      isBattery: !!extra.isBattery,
      objective: !!extra.objective,
      dps: type === 'TANKS' ? 22 : 6,
      range: type === 'TANKS' ? 320 : 180,
      pathHistory: [{ x, y }],
      historyTimer: 0
    };
  }

  // =========================================================================
  // LOAD MISSION
  // =========================================================================
  function loadMission(id) {
    state.missionId = id;
    state.simTime = 0;
    state.ended = false;
    state.victory = false;
    state.endReason = '';
    state.showTruth = false;

    state.bunkerHp = 100;
    state.shells = 3;
    state.sensors = [];
    state.sensorsAvailable = 4;
    state.nextSensorNum = 1;
    state.deployQueue = [];
    state.enemySalvoCount = 0;
    state.acousticEvents = [];
    state.explosions = [];
    state.pendingShells = [];
    state.marks = [];
    state.pendingMark = null;
    closeMarkPopover();
    if (state.noSignalTimer) {
      clearTimeout(state.noSignalTimer);
      state.noSignalTimer = null;
    }
    const crtShellEl = document.getElementById('crt-shell');
    crtShellEl.classList.remove('glitching', 'shake');
    document.getElementById('no-signal-screen').classList.add('hidden');
    state.dragStart = null;
    state.dragCurrent = null;
    state.tapeOffset = 0;
    state.scopeFrozen = false;
    state.scopeFrozenBase = 0;
    state.scopeZoom = 1;
    state.scopeFilter = 'both';
    state.caliperT1 = null;
    state.caliperT2 = null;
    state.sampleAccum = 0;
    state.coachStep = 0;
    state.tutFlags = { hoveredScope: false, movedBravo: false, usedMeasure: false, firedArty: false };

    document.getElementById('log-feed').innerHTML = '';
    document.getElementById('tape-slider').value = 0;
    updateScopeControlsUI();
    const pillNames = ['CH.1 // M1: THE CONVOY', 'CH.1 // M2: HIDDEN GUN', 'CH.1 // M3: BORDER BREACH'];
    const pill = document.getElementById('active-mission-pill');
    if (pill) pill.textContent = pillNames[id] || `CH.1 // M${id + 1}`;
    document.getElementById('sensor-type-wrap').classList.toggle('hidden', id !== 2);
    setDeploySensorType(id === 1 ? 'ACOU' : 'SEIS');

    // Chapter 1 Squads: BRAVO (Anti-Tank) + specialized Scouts:
    //   ALPHA [SENS SCOUT] -> carries 2 seismic road sensors
    //   ECHO  [MIC SCOUT]  -> carries 3 acoustic microphones
    state.enemies = [];
    state.paused = !!(state.menuOpen || !document.getElementById('tutorial-modal').classList.contains('hidden'));
    const bravo = {
      id: 'BRAVO', role: 'ANTI-TANK', color: '#4ef28a',
      x: 2820, y: 2000, hp: 170, maxHp: 170,
      speed: 24, range: 350, dps: 30,
      isScout: false, antiTank: true, sensorType: null, sensorsLeft: 0, deployQueue: [],
      target: null, alive: true, inCombat: false,
      reportTimer: 0, noiseScale: 0.35
    };
    const alphaSens = {
      id: 'ALPHA', role: 'SENS SCOUT', color: '#7ef5b4',
      x: 2380, y: id === 2 ? 1760 : 2000, hp: 90, maxHp: 90,
      speed: 64, range: 300, dps: 10,
      isScout: true, antiTank: false, sensorType: 'SEIS', sensorsLeft: 2, deployQueue: [],
      target: null, alive: true, inCombat: false,
      reportTimer: 0, noiseScale: 0.15
    };
    const echoMic = {
      id: 'ECHO', role: 'MIC SCOUT', color: '#57e0e6',
      x: 2380, y: id === 2 ? 2240 : 2000, hp: 90, maxHp: 90,
      speed: 64, range: 300, dps: 10,
      isScout: true, antiTank: false, sensorType: 'ACOU', sensorsLeft: 3, deployQueue: [],
      target: null, alive: true, inCombat: false,
      reportTimer: 0, noiseScale: 0.15
    };

    if (id === 0) {
      state.friendlies = [bravo, alphaSens];
      state.selectedUnitId = 'ALPHA';
    } else if (id === 1) {
      state.friendlies = [bravo, echoMic];
      state.selectedUnitId = 'ECHO';
    } else {
      state.friendlies = [bravo, alphaSens, echoMic];
      state.selectedUnitId = 'ALPHA';
    }
    setDeploySensorType(id === 1 ? 'ACOU' : 'SEIS');

    if (id === 0) {
      // MISSION 1: THE CONVOY (Scout ALPHA must deploy road sensors!)
      const realIsNorth = Math.random() < 0.5;
      const realRoad = realIsNorth ? ROADS[0] : ROADS[1];
      const decoyRoad = realIsNorth ? ROADS[1] : ROADS[0];

      state.enemies.push(
        makeEnemy('TANKS', 'TANKS', realRoad[0].x, realRoad[0].y, 16, 150, realRoad.slice(1), {
          hasRadio: false, objective: true
        }),
        makeEnemy('DECOY', 'DECOY TRUCK', decoyRoad[0].x, decoyRoad[0].y, 34, 50, [
          decoyRoad[1], decoyRoad[2], decoyRoad[1], decoyRoad[2]
        ], {
          hasRadio: true, loop: true, objective: false
        })
      );

      state.nextEnemySalvoTime = 9999;

      document.getElementById('tdoa-bar').classList.add('hidden');
      document.getElementById('objective-text').textContent =
        'No sensors are placed yet! Use [5. DEPLOY SENSOR] to send ALPHA [SENS SCOUT: 2] to drop seismic sensors near the North & South roads, identify the radio-silent TANKS, and destroy them before they reach HQ BUNKER!';
      document.getElementById('scope-title').textContent = 'ROAD MOVEMENT SENSORS (0 DEPLOYED)';
      document.getElementById('wave-legend').innerHTML =
        '<b>BIG SLOW WAVES + NO RADIO</b> = REAL TANKS &nbsp;|&nbsp; <b>SMALL FAST RIPPLES + [RADIO!]</b> = DECOY TRUCK';

      addLog('sys', 'MISSION 1 STARTED: Grid is blind! Send ALPHA [SENS SCOUT] (2 sensors) to cover the North & South roads.');
      addLog('info', 'TIP: Click both roads/bridges to queue ALPHA\'s 2 sensor drops, or press [D] to drop immediately.');
    } else if (id === 1) {
      // MISSION 2: HIDDEN ARTILLERY (Scout ALPHA must deploy sound microphones!)
      const spots = [
        { x: 640, y: 1220 },
        { x: 780, y: 2620 },
        { x: 960, y: 1620 },
        { x: 620, y: 2940 }
      ];
      const spot = spots[Math.floor(Math.random() * spots.length)];

      state.enemies.push(
        makeEnemy('ENEMY-GUN', 'ARTILLERY', spot.x, spot.y, 0, 90, [], {
          isBattery: true, objective: true
        })
      );

      state.nextEnemySalvoTime = 14; // Gives ALPHA time to start placing microphones!
      state.enemySalvoCount = 0;

      document.getElementById('tdoa-bar').classList.remove('hidden');
      populateTdoaSelects(false);
      document.getElementById('objective-text').textContent =
        'No microphones placed yet! Send ECHO [MIC SCOUT: 3] with [5. DEPLOY SENSOR] to spread 3 MICs in a WIDE TRIANGLE (not a straight line!), measure Δt (t1 + t2), cross 2 curves, and shell the hidden ENEMY GUN!';
      document.getElementById('scope-title').textContent = 'SOUND MICROPHONES (0 DEPLOYED — 343 m/s)';
      document.getElementById('wave-legend').innerHTML =
        '<b>USE BOTH t1 + t2:</b> <b>Left-click</b> a firing spike on 1 MIC (<b>t1</b>) + <b>Right-click</b> the same shot on a <b>different</b> MIC (<b>t2</b>) — <i>order doesn\'t matter!</i> Then click <b>DRAW CURVE ON MAP</b>.';

      addLog('sys', 'MISSION 2 STARTED: Deploy ECHO\'s 3 MICs in a WIDE TRIANGLE (avoid a straight line!).');
      addLog('warn', 'First enemy artillery salvo detected incoming in ~14 seconds!');
    } else {
      // MISSION 3: BORDER BREACH (1 Real Tank + 1 Hidden Artillery + 1 Decoy Scout + Force Requisition!)
      const realIsNorth = Math.random() < 0.5;
      const realRoad = realIsNorth ? ROADS[0] : ROADS[1];
      const decoyRoad = realIsNorth ? ROADS[1] : ROADS[0];
      const spots = [
        { x: 640, y: 1220 },
        { x: 780, y: 2620 },
        { x: 960, y: 1620 },
        { x: 620, y: 2940 }
      ];
      const spot = spots[Math.floor(Math.random() * spots.length)];

      state.enemies.push(
        makeEnemy('TANK', 'TANKS', realRoad[0].x, realRoad[0].y, 14, 130, realRoad.slice(1), {
          hasRadio: false, objective: true
        }),
        makeEnemy('ENEMY-GUN', 'ARTILLERY', spot.x, spot.y, 0, 85, [], {
          isBattery: true, objective: true
        }),
        makeEnemy('SCOUT-CAR', 'DECOY SCOUT', decoyRoad[0].x, decoyRoad[0].y, 28, 45, [
          decoyRoad[1], decoyRoad[2], decoyRoad[1], decoyRoad[2]
        ], {
          hasRadio: true, loop: true, objective: false
        })
      );

      state.nextEnemySalvoTime = 20;
      state.enemySalvoCount = 0;
      state.shells = 3;

      document.getElementById('tdoa-bar').classList.remove('hidden');
      populateTdoaSelects(false);
      document.getElementById('objective-text').textContent =
        'BORDER BREACH: Destroy BOTH the enemy TANK and hidden ARTILLERY! Use ALPHA [SENS: 2] for road sensors, ECHO [MIC: 3] in a wide triangle for mics (toggle [T]), BRAVO for the tank, and 3 shells for the artillery!';
      document.getElementById('scope-title').textContent = 'LIVE SENSORS & MICS (0 DEPLOYED)';
      document.getElementById('wave-legend').innerHTML =
        '<b>SEIS:</b> Big slow wave + QUIET = TANK &nbsp;|&nbsp; <b>MIC:</b> L-click (<b>t1</b>) + R-click (<b>t2</b>) on firing spikes → <b>DRAW CURVE</b> to find ARTILLERY!';

      addLog('sys', 'MISSION 3 STARTED: 1 Real Tank + 1 Hidden Artillery + 1 Decoy Scout!');
      addLog('info', 'ALPHA [SENS: 2] drops road sensors & ECHO [MIC: 3] drops microphones — switch Scout with [T] or click them!');
    }

    setTool('deploy');
    updateRevealBtn();
    updateEndBanner();
    music.setMode('playing');
    if (state.coachActive && !state.menuOpen) {
      renderCoach();
    }
  }

  function missionHasTdoa() {
    return state.missionId === 1 || state.missionId === 2;
  }

  function getScoutByType(type) {
    return state.friendlies.find(u => u.isScout && u.alive && u.sensorType === type) || null;
  }

  function getActiveDeployType() {
    const sc = getScout();
    if (sc) return sc.sensorType;
    if (state.missionId === 1) return 'ACOU';
    return state.deploySensorType;
  }

  function setDeploySensorType(type) {
    state.deploySensorType = type === 'ACOU' ? 'ACOU' : 'SEIS';
    const match = getScoutByType(state.deploySensorType);
    if (match) state.selectedUnitId = match.id;
    syncScoutTypeButtons();
  }

  function syncScoutTypeButtons() {
    const bSeis = document.getElementById('btn-type-seis');
    const bMic = document.getElementById('btn-type-mic');
    const sensSc = getScoutByType('SEIS');
    const micSc = getScoutByType('ACOU');
    const activeType = getActiveDeployType();
    if (bSeis) {
      bSeis.textContent = sensSc ? `SENS (${sensSc.sensorsLeft})` : 'SENS (KIA)';
      bSeis.classList.toggle('active', activeType === 'SEIS');
    }
    if (bMic) {
      bMic.textContent = micSc ? `MIC (${micSc.sensorsLeft})` : 'MIC (KIA)';
      bMic.classList.toggle('active', activeType === 'ACOU');
    }
  }

  function getAliveScouts() {
    return state.friendlies.filter(u => u.isScout && u.alive);
  }

  function getScout() {
    const sel = state.friendlies.find(u => u.id === state.selectedUnitId && u.isScout && u.alive);
    if (sel) return sel;
    const byType = getScoutByType(state.deploySensorType);
    if (byType) return byType;
    return getAliveScouts()[0] || null;
  }

  function getBestScoutForDeploy() {
    const cur = getScout();
    if (cur && (cur.sensorsLeft - cur.deployQueue.length) > 0) return cur;
    // If current scout has none left, fall back to another alive scout that still has spare sensors/mics
    const other = getAliveScouts().find(u => (u.sensorsLeft - u.deployQueue.length) > 0);
    return other || cur || null;
  }

  function totalQueuedDeploys() {
    return getAliveScouts().reduce((sum, s) => sum + s.deployQueue.length, 0);
  }

  function updateScopeTitle() {
    const n = state.sensors.length;
    if (state.missionId === 0) {
      document.getElementById('scope-title').textContent = `ROAD MOVEMENT SENSORS (${n} LIVE)`;
    } else if (state.missionId === 1) {
      document.getElementById('scope-title').textContent = `SOUND MICROPHONES (${n} LIVE — 343 m/s)`;
    } else {
      document.getElementById('scope-title').textContent = `LIVE SENSORS & MICS (${n} LIVE)`;
    }
  }

  function deploySensorAt(scout, x, y) {
    if (!scout || !scout.alive || scout.sensorsLeft <= 0) return false;
    const num = state.nextSensorNum++;
    const color = SENSOR_COLORS[(num - 1) % SENSOR_COLORS.length];
    const grid = worldToGrid(x, y);
    const sType = scout.sensorType;
    let sens;
    if (sType === 'SEIS') {
      sens = makeSensor(`S-${num}`, `S-${num} (${grid})`, 'SEIS', x, y, 1050, color);
    } else {
      sens = makeSensor(`MIC-${num}`, `MIC-${num} (${grid})`, 'ACOU', x, y, 4200, color);
    }
    state.sensors.push(sens);
    scout.sensorsLeft--;
    updateScopeTitle();
    syncScoutTypeButtons();
    if (missionHasTdoa()) populateTdoaSelects(true);
    sfx.click(1020);
    addLog('sys', `${scout.id} deployed ${sens.id} at ${grid}! (${scout.sensorsLeft} left)`);
    return true;
  }

  function queueSensorDeploy(x, y) {
    if (state.ended || state.paused) return;
    const scout = getBestScoutForDeploy();
    if (!scout) {
      addLog('crit', 'No alive SCOUT squad — cannot deploy sensors!');
      return;
    }
    const spare = scout.sensorsLeft - scout.deployQueue.length;
    if (spare <= 0) {
      const kind = scout.sensorType === 'ACOU' ? 'MICs' : 'sensors';
      addLog('warn', scout.sensorsLeft <= 0 ? `${scout.id} has no ${kind} left!` : `All of ${scout.id}'s ${kind} are already queued!`);
      return;
    }
    state.selectedUnitId = scout.id;
    state.deploySensorType = scout.sensorType;
    syncScoutTypeButtons();
    // If clicking right on the Scout and its queue is empty, drop immediately!
    if (scout.deployQueue.length === 0 && dist(scout, { x, y }) < 95) {
      deploySensorAt(scout, scout.x, scout.y);
      return;
    }
    scout.deployQueue.push({ x, y, sensorType: scout.sensorType });
    if (scout.deployQueue.length === 1) {
      scout.target = scout.deployQueue[0];
    }
    sfx.click(880);
    addLog('info', `${scout.id} ordered to deploy ${scout.sensorType === 'ACOU' ? 'MIC' : 'SEIS'} at ${worldToGrid(x, y)} (queued: ${scout.deployQueue.length}/${scout.sensorsLeft}).`);
  }

  function dropSensorImmediatelyAtScout() {
    if (state.ended || state.paused) return;
    const scout = getScout();
    if (!scout) {
      addLog('crit', 'No alive SCOUT squad — cannot deploy sensors!');
      return;
    }
    if (scout.sensorsLeft <= 0) {
      addLog('warn', `${scout.id} has no ${scout.sensorType === 'ACOU' ? 'MICs' : 'sensors'} left!`);
      return;
    }
    deploySensorAt(scout, scout.x, scout.y);
    const hadQueue = scout.deployQueue.length > 0;
    while (scout.deployQueue.length > scout.sensorsLeft) {
      scout.deployQueue.pop();
    }
    if (hadQueue && scout.deployQueue.length === 0) {
      scout.target = null;
    }
  }

  function populateTdoaSelects(preserve = false) {
    const prevA = state.tdoaA;
    const prevB = state.tdoaB;
    const mics = state.sensors.filter(s => s.type === 'ACOU');
    const ids = mics.map(s => s.id);

    for (const domId of ['tdoa-a', 'tdoa-b']) {
      const sel = document.getElementById(domId);
      sel.innerHTML = '';
      if (ids.length === 0) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = '-- NONE --';
        sel.appendChild(opt);
      } else {
        for (const s of mics) {
          const opt = document.createElement('option');
          opt.value = s.id;
          opt.textContent = s.id;
          sel.appendChild(opt);
        }
      }
    }

    if (ids.length === 0) {
      state.tdoaA = '';
      state.tdoaB = '';
      state.tdoaDt = 0;
      document.getElementById('tdoa-dt-num').value = '0.00';
      return;
    }

    state.tdoaA = (preserve && ids.includes(prevA)) ? prevA : ids[0];
    if (preserve && ids.includes(prevB) && prevB !== state.tdoaA) {
      state.tdoaB = prevB;
    } else {
      state.tdoaB = ids.find(id => id !== state.tdoaA) || ids[0];
    }
    document.getElementById('tdoa-a').value = state.tdoaA;
    document.getElementById('tdoa-b').value = state.tdoaB;
    if (!preserve) {
      state.tdoaDt = 0;
      document.getElementById('tdoa-dt-num').value = '0.00';
    }
  }

  // =========================================================================
  // LOGGING
  // =========================================================================
  function addLog(level, msg) {
    const feed = document.getElementById('log-feed');
    const div = document.createElement('div');
    div.className = `log-line ${level}`;
    div.textContent = `[${fmtClock(state.simTime)}] ${msg}`;
    feed.appendChild(div);
    feed.scrollTop = feed.scrollHeight;
    sfx.chirp(level);
  }

  // =========================================================================
  // SIMULATION STEP
  // =========================================================================
  function stepSim(dt) {
    if (state.ended || state.paused) return;
    state.simTime += dt;

    // 1. Enemy Artillery Salvo (Missions 2 & 3)
    const bat = state.enemies.find(e => e.alive && e.isBattery);
    if (bat && state.simTime >= state.nextEnemySalvoTime) {
      state.enemySalvoCount++;
      state.nextEnemySalvoTime = state.simTime + (state.missionId === 2 ? 28 : 24);
      const offsets = [1350, 920, 520, 210, 75, 25];
      const spread = offsets[Math.min(state.enemySalvoCount - 1, offsets.length - 1)];
      const ang = Math.PI + (Math.random() - 0.5) * 1.1;
      const tx = clamp(BUNKER_POS.x + Math.cos(ang) * spread, 200, 3850);
      const ty = clamp(BUNKER_POS.y + Math.sin(ang) * spread, 200, 3850);

      emitAcoustic(bat.x, bat.y, 1.45);
      state.pendingShells.push({
        tx, ty, launchTime: state.simTime, impactTime: state.simTime + 10,
        friendly: false, radius: 240, damage: 42
      });
      const hasMics = state.sensors.some(s => s.type === 'ACOU');
      addLog('warn', hasMics
        ? `ENEMY GUN FIRED SALVO #${state.enemySalvoCount}! Check deployed MIC spikes!`
        : `ENEMY GUN FIRED SALVO #${state.enemySalvoCount} — NO MICS DEPLOYED TO CAPTURE SOUND!`);
    }

    // 2. Friendlies move & fight
    for (const u of state.friendlies) {
      if (!u.alive) continue;
      u.inCombat = false;

      let enemyInRange = null;
      let bestD = Infinity;
      for (const e of state.enemies) {
        if (!e.alive) continue;
        const d = dist(u, e);
        if (d <= u.range && d < bestD) { bestD = d; enemyInRange = e; }
      }

      if (enemyInRange) {
        u.inCombat = true;
        if (Math.random() < dt * 1.1) emitAcoustic(u.x, u.y, 0.7);
        const mult = (u.antiTank && enemyInRange.type === 'TANKS') ? 1.5 : 1.0;
        enemyInRange.hp -= u.dps * mult * dt;

        u.reportTimer -= dt;
        if (u.reportTimer <= 0) {
          u.reportTimer = 6.5;
          addLog('warn', `${u.id} (${worldToGrid(u.x, u.y)}): ENGAGING ${enemyInRange.type}!`);
        }

        if (enemyInRange.hp <= 0) {
          enemyInRange.alive = false;
          emitAcoustic(enemyInRange.x, enemyInRange.y, 1.1);
          addLog('sys', `${u.id}: DESTROYED ${enemyInRange.type} AT ${worldToGrid(enemyInRange.x, enemyInRange.y)}!`);
        }
      }

      if (u.isScout && u.deployQueue.length > 0) {
        u.target = u.deployQueue[0];
      }

      if (u.target) {
        const d = dist(u, u.target);
        if (d < 18) {
          if (u.isScout && u.deployQueue.length > 0) {
            u.deployQueue.shift();
            deploySensorAt(u, u.x, u.y);
            if (u.deployQueue.length > 0 && u.sensorsLeft > 0) {
              u.target = u.deployQueue[0];
            } else {
              u.deployQueue = [];
              u.target = null;
            }
          } else {
            addLog('info', `${u.id} arrived at ${worldToGrid(u.x, u.y)} and holding.`);
            u.target = null;
          }
        } else {
          const spd = u.inCombat ? u.speed * 0.25 : u.speed;
          u.x += ((u.target.x - u.x) / d) * spd * dt;
          u.y += ((u.target.y - u.y) / d) * spd * dt;
        }
      }
    }

    // 3. Enemies move & fight
    for (const e of state.enemies) {
      if (!e.alive) continue;

      let engaged = false;
      for (const u of state.friendlies) {
        if (!u.alive) continue;
        if (dist(e, u) <= e.range) {
          engaged = true;
          u.hp -= e.dps * dt;
          if (u.hp <= 0) {
            u.alive = false;
            if (u.isScout) { u.deployQueue = []; syncScoutTypeButtons(); }
            addLog('crit', `${u.id} WAS DESTROYED AT ${worldToGrid(u.x, u.y)}!`);
          }
          break;
        }
      }

      if (e.speed > 0 && e.waypoints.length > 0 && e.wpIdx < e.waypoints.length) {
        const wp = e.waypoints[e.wpIdx];
        const d = dist(e, wp);
        if (d < 28) {
          e.wpIdx++;
          if (e.wpIdx >= e.waypoints.length && e.loop) e.wpIdx = 0;
        } else {
          const spd = engaged ? e.speed * 0.2 : e.speed;
          e.x += ((wp.x - e.x) / d) * spd * dt;
          e.y += ((wp.y - e.y) / d) * spd * dt;
          e.moving = spd > 1;
        }
      } else {
        e.moving = false;
      }

      e.historyTimer += dt;
      if (e.historyTimer >= 2.2) {
        e.historyTimer = 0;
        e.pathHistory.push({ x: e.x, y: e.y });
      }

      if (e.objective && dist(e, BUNKER_POS) < 185) {
        triggerEnd(false, `HQ BUNKER OVERRUN BY ${e.type}!`);
        return;
      }
    }

    // 4. Pending Artillery Shells
    for (let i = state.pendingShells.length - 1; i >= 0; i--) {
      const sh = state.pendingShells[i];
      if (state.simTime >= sh.impactTime) {
        state.pendingShells.splice(i, 1);
        resolveExplosion(sh);
      }
    }

    // 5. Sample Sensors
    state.sampleAccum += dt;
    const step = 1 / SAMPLE_RATE;
    while (state.sampleAccum >= step) {
      state.sampleAccum -= step;
      sampleSensors();
    }

    // 6. Victory Check
    if (state.enemies.filter(e => e.alive && e.objective).length === 0 && !state.ended) {
      triggerEnd(true, 'ALL HOSTILE TARGETS DESTROYED. HQ BUNKER IS SAFE!');
    }
  }

  function emitAcoustic(x, y, strength) {
    state.acousticEvents.push({ x, y, t0: state.simTime, strength });
    if (state.acousticEvents.length > 60) state.acousticEvents.shift();
  }

  function resolveExplosion(sh) {
    state.explosions.push({ x: sh.tx, y: sh.ty, t0: state.simTime, radius: sh.radius, friendly: sh.friendly });
    if (state.explosions.length > 20) state.explosions.shift();
    emitAcoustic(sh.tx, sh.ty, 1.25);

    const dBunker = dist({ x: sh.tx, y: sh.ty }, BUNKER_POS);
    sfx.boom(clamp(1.05 - dBunker / 2800, 0.25, 1.0));

    let killedTarget = null;
    let damagedTarget = false;
    for (const e of state.enemies) {
      if (!e.alive) continue;
      const d = dist(e, { x: sh.tx, y: sh.ty });
      if (d <= sh.radius) {
        const falloff = 1 - (d / sh.radius) * 0.45;
        e.hp -= sh.damage * falloff;
        damagedTarget = true;
        if (e.hp <= 0) {
          e.alive = false;
          killedTarget = e;
        }
      }
    }

    if (sh.friendly) {
      if (killedTarget) {
        addLog('sys', `DIRECT HIT AT ${worldToGrid(sh.tx, sh.ty)}! ${killedTarget.type} DESTROYED!`);
      } else if (damagedTarget) {
        addLog('sys', `HIT CONFIRMED AT ${worldToGrid(sh.tx, sh.ty)}! Target damaged — fire again to finish!`);
      } else {
        // Give friendly spotter correction if a squad is nearby
        let spotted = false;
        for (const u of state.friendlies) {
          if (!u.alive || dist(u, { x: sh.tx, y: sh.ty }) > 900) continue;
          for (const e of state.enemies) {
            if (!e.alive) continue;
            const de = dist(e, { x: sh.tx, y: sh.ty });
            if (de < 750) {
              addLog('warn', `${u.id} SPOTTER: Shell missed ~${Math.round(de)}m ${dirLabel(sh.tx - e.x, sh.ty - e.y)} of ${e.type}!`);
              spotted = true;
              break;
            }
          }
          if (spotted) break;
        }
        if (!spotted) addLog('info', `Artillery landed at ${worldToGrid(sh.tx, sh.ty)}. Watch graphs for reaction.`);
      }
    }

    // Bunker damage
    if (dBunker < 460) {
      triggerCRTShake();
      if (dBunker < 240) {
        state.bunkerHp = Math.max(0, state.bunkerHp - 38);
        addLog('crit', `ENEMY SHELL HIT BUNKER! INTEGRITY: ${state.bunkerHp}%`);
        if (state.bunkerHp <= 0) triggerEnd(false, 'HQ BUNKER DESTROYED BY ENEMY ARTILLERY!');
      } else {
        state.bunkerHp = Math.max(10, state.bunkerHp - 12);
        addLog('crit', `NEAR-MISS ${Math.round(dBunker)}m FROM BUNKER! INTEGRITY: ${state.bunkerHp}%`);
      }
    }
  }

  function triggerCRTShake() {
    const shell = document.getElementById('crt-shell');
    shell.classList.remove('shake');
    void shell.offsetWidth;
    shell.classList.add('shake');
  }

  function triggerEnd(victory, reason) {
    state.ended = true;
    state.victory = victory;
    state.endReason = reason;
    state.showTruth = true;
    if (victory) {
      state.clearedMissions.add(state.missionId);
      saveClearedMissions();
    }
    closeMarkPopover();
    music.setMode(victory ? 'victory' : 'defeat');
    addLog(victory ? 'sys' : 'crit', reason);
    updateEndBanner();
    updateRevealBtn();
    renderCoach();
    resizeCanvases();

    if (!victory) {
      sfx.boom(1.0);
      sfx.staticBurst(0.68);
      const shell = document.getElementById('crt-shell');
      shell.classList.remove('shake', 'glitching');
      void shell.offsetWidth;
      shell.classList.add('glitching');

      if (state.noSignalTimer) clearTimeout(state.noSignalTimer);
      state.noSignalTimer = window.setTimeout(() => {
        state.noSignalTimer = null;
        shell.classList.remove('glitching');
        if (!state.ended || state.victory) return;
        document.getElementById('nosig-reason').textContent = reason;
        document.getElementById('no-signal-screen').classList.remove('hidden');
      }, 620);
    }
  }

  function computeStressLevel() {
    if (state.ended) return state.victory ? 0.15 : 0.85;
    let stress = 0.18; // Persistent cold-war bunker baseline tension

    // Mission 1: Closer objective enemies (tanks) push stress steadily upward
    for (const e of state.enemies) {
      if (!e.alive || !e.objective) continue;
      if (!e.isBattery) {
        const d = dist(e, BUNKER_POS);
        const prox = clamp(1 - (d - 220) / 3100, 0, 1);
        stress += Math.pow(prox, 1.15) * 0.55;
      }
    }

    // Missions 2 & 3: Escalating enemy artillery salvos & incoming shells
    if (missionHasTdoa() && state.enemySalvoCount > 0) {
      stress += clamp(state.enemySalvoCount * 0.10, 0, 0.36);
    }
    if (state.pendingShells.some(sh => !sh.friendly)) {
      stress += 0.26;
    } else if (state.pendingShells.some(sh => sh.friendly)) {
      stress += 0.08;
    }

    // Squads in active firefight or lost
    for (const u of state.friendlies) {
      if (!u.alive) stress += 0.14;
      else if (u.inCombat) stress += 0.22;
    }

    // Bunker hull damage permanently elevates anxiety
    stress += ((100 - state.bunkerHp) / 100) * 0.45;

    return clamp(stress, 0.18, 1.0);
  }

  // =========================================================================
  // SENSOR SAMPLING
  // =========================================================================
  function sampleSensors() {
    const t = state.simTime;

    for (const s of state.sensors) {
      let val = (Math.random() * 2 - 1) * 0.025;
      s.radioActive = false;

      if (s.type === 'SEIS') {
        for (const e of state.enemies) {
          if (!e.alive || !e.moving) continue;
          const d = dist(s, e);
          if (d > s.range) continue;
          const atten = Math.pow(1 - d / s.range, 1.35);

          if (e.hasRadio && d < s.range * 1.15) s.radioActive = true;

          if (e.type === 'TANKS') {
            // Very clear BIG SLOW HEAVY RUMBLE
            val += atten * 0.96 * (0.75 * Math.sin(t * 7.5) + 0.25 * Math.sin(t * 15.0));
          } else {
            // Very clear SMALL FAST RIPPLE
            val += atten * 0.34 * Math.sin(t * 42.0);
          }
        }
        // Friendly troops give a tiny footprint so you mostly read enemies cleanly
        for (const u of state.friendlies) {
          if (!u.alive || !u.target) continue;
          const d = dist(s, u);
          if (d > s.range * 0.65) continue;
          const atten = 1 - d / (s.range * 0.65);
          val += atten * u.noiseScale * 0.4 * Math.sin(t * 22);
        }
        for (const ex of state.explosions) {
          const dtEx = t - ex.t0;
          if (dtEx < 0 || dtEx > 2.5) continue;
          const d = dist(s, ex);
          if (d > 2000) continue;
          val += (1 - d / 2000) * 1.2 * Math.exp(-dtEx * 2.5) * Math.sin(dtEx * 26);
        }
      } else if (s.type === 'ACOU') {
        for (const ev of state.acousticEvents) {
          const d = dist(s, ev);
          if (d > s.range) continue;
          const tArrive = ev.t0 + d / SPEED_OF_SOUND;
          const age = t - tArrive;
          if (age >= 0 && age < 0.45) {
            const atten = clamp(1.05 - d / (s.range * 1.1), 0.35, 1.0);
            val += ev.strength * atten * Math.exp(-age * 11) * (Math.cos(age * 90) * 0.6 + 0.4);
          }
        }
      }

      s.buf[s.bufHead] = clamp(val, -1, 1);
      s.bufHead = (s.bufHead + 1) % BUFFER_LEN;
    }
  }

  // =========================================================================
  // MAP CANVAS RENDERING
  // =========================================================================
  const mapCanvas = document.getElementById('map-canvas');
  const mctx = mapCanvas.getContext('2d');
  const scopeCanvas = document.getElementById('scope-canvas');
  const sctx = scopeCanvas.getContext('2d');
  let mapTransform = { ox: 0, oy: 0, size: 600, scale: 600 / WORLD_SIZE };

  function resizeCanvases() {
    const mc = document.getElementById('map-container');
    mapCanvas.width = mc.clientWidth;
    mapCanvas.height = mc.clientHeight;
    const pad = 24;
    const size = Math.min(mapCanvas.width - pad * 2, mapCanvas.height - pad * 2);
    mapTransform = {
      ox: (mapCanvas.width - size) / 2,
      oy: (mapCanvas.height - size) / 2,
      size,
      scale: size / WORLD_SIZE
    };
    const sw = document.getElementById('scope-canvas-wrap');
    scopeCanvas.width = sw.clientWidth;
    scopeCanvas.height = sw.clientHeight;
  }

  const w2s = (wx, wy) => ({
    x: mapTransform.ox + wx * mapTransform.scale,
    y: mapTransform.oy + wy * mapTransform.scale
  });
  const s2w = (sx, sy) => ({
    x: clamp((sx - mapTransform.ox) / mapTransform.scale, 0, WORLD_SIZE),
    y: clamp((sy - mapTransform.oy) / mapTransform.scale, 0, WORLD_SIZE)
  });

  function renderMap() {
    mctx.fillStyle = '#060a07';
    mctx.fillRect(0, 0, mapCanvas.width, mapCanvas.height);

    const { ox, oy, size, scale } = mapTransform;
    mctx.strokeStyle = '#265234';
    mctx.lineWidth = 1.5;
    mctx.strokeRect(ox, oy, size, size);

    // 8x8 Grid
    mctx.font = '10px Courier New';
    mctx.fillStyle = '#407552';
    for (let i = 0; i <= 8; i++) {
      const p = ox + (size / 8) * i;
      const q = oy + (size / 8) * i;
      mctx.strokeStyle = 'rgba(46, 92, 60, 0.32)';
      mctx.lineWidth = 1;
      mctx.beginPath();
      mctx.moveTo(p, oy); mctx.lineTo(p, oy + size);
      mctx.moveTo(ox, q); mctx.lineTo(ox + size, q);
      mctx.stroke();
      if (i < 8) {
        mctx.fillText('ABCDEFGH'[i], ox + (size / 8) * (i + 0.45), oy - 6);
        mctx.fillText(String(i + 1), ox - 14, oy + (size / 8) * (i + 0.55));
      }
    }

    mctx.save();
    mctx.beginPath();
    mctx.rect(ox, oy, size, size);
    mctx.clip();

    // Hills
    mctx.strokeStyle = 'rgba(46, 108, 68, 0.28)';
    for (const h of HILLS) {
      const c = w2s(h.x, h.y);
      for (const m of [1, 0.6]) {
        mctx.beginPath();
        mctx.ellipse(c.x, c.y, h.rx * scale * m, h.ry * scale * m, 0.15, 0, Math.PI * 2);
        mctx.stroke();
      }
    }

    // River
    mctx.strokeStyle = 'rgba(46, 140, 155, 0.55)';
    mctx.lineWidth = Math.max(5, 90 * scale);
    mctx.lineCap = 'round';
    mctx.lineJoin = 'round';
    mctx.beginPath();
    RIVER_POINTS.forEach((pt, idx) => {
      const s = w2s(pt.x, pt.y);
      idx === 0 ? mctx.moveTo(s.x, s.y) : mctx.lineTo(s.x, s.y);
    });
    mctx.stroke();

    // Roads
    mctx.strokeStyle = 'rgba(155, 195, 145, 0.55)';
    mctx.lineWidth = 2.5;
    mctx.setLineDash([6, 4]);
    for (const road of ROADS) {
      mctx.beginPath();
      road.forEach((pt, idx) => {
        const s = w2s(pt.x, pt.y);
        idx === 0 ? mctx.moveTo(s.x, s.y) : mctx.lineTo(s.x, s.y);
      });
      mctx.stroke();
    }
    mctx.setLineDash([]);

    // Bridges
    for (const [b, name] of [[NORTH_BRIDGE, 'NORTH BRIDGE'], [SOUTH_BRIDGE, 'SOUTH BRIDGE']]) {
      const s = w2s(b.x, b.y);
      mctx.fillStyle = '#0a140d';
      mctx.strokeStyle = '#b4f0c2';
      mctx.lineWidth = 1.5;
      mctx.fillRect(s.x - 11, s.y - 5, 22, 10);
      mctx.strokeRect(s.x - 11, s.y - 5, 22, 10);
      mctx.fillStyle = '#89bf98';
      mctx.font = 'bold 9px Courier New';
      mctx.fillText(name, s.x - 32, s.y - 10);
    }

    // Sensors (highlight when hovered on map OR graph!)
    for (const sens of state.sensors) {
      const p = w2s(sens.x, sens.y);
      const isHover = state.hoveredSensorId === sens.id;

      // Range ring for road sensors
      if (sens.type === 'SEIS') {
        mctx.strokeStyle = sens.color;
        mctx.globalAlpha = isHover ? 0.45 : 0.14;
        mctx.setLineDash([4, 4]);
        mctx.lineWidth = isHover ? 2 : 1;
        mctx.beginPath();
        mctx.arc(p.x, p.y, sens.range * scale, 0, Math.PI * 2);
        mctx.stroke();
        mctx.setLineDash([]);
        mctx.globalAlpha = 1;
      }

      mctx.strokeStyle = isHover ? '#ffffff' : sens.color;
      mctx.fillStyle = isHover ? sens.color : '#07100a';
      mctx.lineWidth = isHover ? 2.5 : 1.8;
      mctx.beginPath();
      if (sens.type === 'SEIS') mctx.arc(p.x, p.y, 6, 0, Math.PI * 2);
      else mctx.rect(p.x - 5.5, p.y - 5.5, 11, 11);
      mctx.fill();
      mctx.stroke();

      mctx.fillStyle = isHover ? '#ffffff' : sens.color;
      mctx.font = 'bold 10px Courier New';
      mctx.fillText(sens.id, p.x + 9, p.y + 3);
    }

    // HQ Bunker
    const bs = w2s(BUNKER_POS.x, BUNKER_POS.y);
    mctx.fillStyle = state.bunkerHp > 40 ? 'rgba(78, 242, 138, 0.25)' : 'rgba(242, 84, 73, 0.35)';
    mctx.strokeStyle = state.bunkerHp > 40 ? '#4ef28a' : '#f25449';
    mctx.lineWidth = 2.2;
    mctx.fillRect(bs.x - 10, bs.y - 10, 20, 20);
    mctx.strokeRect(bs.x - 10, bs.y - 10, 20, 20);
    mctx.fillStyle = '#d7ffe3';
    mctx.font = 'bold 10px Courier New';
    mctx.fillText('HQ BUNKER', bs.x - 28, bs.y - 15);

    // Queued Sensor Deployments (All alive Scout routes + coverage preview)
    let qCounter = 0;
    for (const sc of getAliveScouts()) {
      if (sc.deployQueue.length === 0) continue;
      const prev = w2s(sc.x, sc.y);
      mctx.strokeStyle = 'rgba(87, 224, 230, 0.72)';
      mctx.lineWidth = 1.6;
      mctx.setLineDash([5, 4]);
      mctx.beginPath();
      mctx.moveTo(prev.x, prev.y);
      for (const q of sc.deployQueue) {
        const qp = w2s(q.x, q.y);
        mctx.lineTo(qp.x, qp.y);
      }
      mctx.stroke();
      mctx.setLineDash([]);

      sc.deployQueue.forEach((q) => {
        const qp = w2s(q.x, q.y);
        const qIsSeis = (q.sensorType || getActiveDeployType()) === 'SEIS';
        if (qIsSeis) {
          mctx.strokeStyle = 'rgba(87, 224, 230, 0.22)';
          mctx.setLineDash([4, 4]);
          mctx.lineWidth = 1;
          mctx.beginPath();
          mctx.arc(qp.x, qp.y, 1050 * scale, 0, Math.PI * 2);
          mctx.stroke();
          mctx.setLineDash([]);
        }
        mctx.strokeStyle = '#57e0e6';
        mctx.lineWidth = 1.6;
        mctx.beginPath();
        if (qIsSeis) mctx.arc(qp.x, qp.y, 6, 0, Math.PI * 2);
        else mctx.rect(qp.x - 5.5, qp.y - 5.5, 11, 11);
        mctx.stroke();
        mctx.fillStyle = '#57e0e6';
        mctx.font = 'bold 9px Courier New';
        const prefix = qIsSeis ? 'S-' : 'MIC-';
        mctx.fillText(`DEPLOY ${prefix}${state.nextSensorNum + qCounter}`, qp.x + 9, qp.y + 3);
        qCounter++;
      });
    }

    // Live cursor ghost preview when in DEPLOY SENSOR tool
    const scoutForDraw = getBestScoutForDeploy();
    const curIsSeis = scoutForDraw ? scoutForDraw.sensorType === 'SEIS' : getActiveDeployType() === 'SEIS';
    if (state.activeTool === 'deploy' && state.mouseWorld && scoutForDraw && (scoutForDraw.sensorsLeft - scoutForDraw.deployQueue.length) > 0) {
      const mp = w2s(state.mouseWorld.x, state.mouseWorld.y);
      if (curIsSeis) {
        mctx.strokeStyle = 'rgba(126, 245, 180, 0.34)';
        mctx.fillStyle = 'rgba(126, 245, 180, 0.05)';
        mctx.setLineDash([4, 4]);
        mctx.lineWidth = 1.2;
        mctx.beginPath();
        mctx.arc(mp.x, mp.y, 1050 * scale, 0, Math.PI * 2);
        mctx.fill();
        mctx.stroke();
        mctx.setLineDash([]);
      }
      mctx.strokeStyle = curIsSeis ? '#7ef5b4' : '#57e0e6';
      mctx.lineWidth = 1.5;
      mctx.beginPath();
      if (curIsSeis) mctx.arc(mp.x, mp.y, 6, 0, Math.PI * 2);
      else mctx.rect(mp.x - 5.5, mp.y - 5.5, 11, 11);
      mctx.stroke();
      mctx.fillStyle = curIsSeis ? '#7ef5b4' : '#57e0e6';
      mctx.font = 'bold 9px Courier New';
      const typeLbl = curIsSeis ? 'SENS' : 'MIC';
      const labelTxt = (scoutForDraw.deployQueue.length === 0 && dist(scoutForDraw, state.mouseWorld) < 95)
        ? `DROP ${typeLbl} NOW`
        : `DEPLOY ${typeLbl} (${scoutForDraw.id})`;
      mctx.fillText(labelTxt, mp.x + 9, mp.y - 6);
    }

    // Live precision blast radius preview when in FIRE ARTILLERY tool
    if (state.activeTool === 'arty' && state.mouseWorld && state.shells > 0) {
      const mp = w2s(state.mouseWorld.x, state.mouseWorld.y);
      mctx.strokeStyle = 'rgba(242, 180, 65, 0.72)';
      mctx.fillStyle = 'rgba(242, 180, 65, 0.08)';
      mctx.setLineDash([4, 3]);
      mctx.lineWidth = 1.4;
      mctx.beginPath();
      mctx.arc(mp.x, mp.y, 110 * scale, 0, Math.PI * 2);
      mctx.fill();
      mctx.stroke();
      mctx.setLineDash([]);
    }

    // Friendly Squads
    for (const u of state.friendlies) {
      if (!u.alive) continue;
      const p = w2s(u.x, u.y);
      const selected = u.id === state.selectedUnitId;
      const uCol = u.color || '#4ef28a';

      if (u.target && !(u.isScout && u.deployQueue.length > 0)) {
        const tp = w2s(u.target.x, u.target.y);
        mctx.strokeStyle = 'rgba(78, 242, 138, 0.55)';
        mctx.setLineDash([4, 4]);
        mctx.lineWidth = 1.5;
        mctx.beginPath();
        mctx.moveTo(p.x, p.y); mctx.lineTo(tp.x, tp.y);
        mctx.stroke();
        mctx.setLineDash([]);
      }

      mctx.fillStyle = selected ? uCol : '#143822';
      mctx.strokeStyle = selected ? '#ffffff' : uCol;
      mctx.lineWidth = selected ? 2.2 : 1.5;
      mctx.fillRect(p.x - 8, p.y - 6, 16, 12);
      mctx.strokeRect(p.x - 8, p.y - 6, 16, 12);

      mctx.fillStyle = selected ? '#ffffff' : uCol;
      mctx.font = 'bold 10px Courier New';
      const roleTag = u.isScout
        ? `${u.sensorType === 'ACOU' ? 'MIC' : 'SENS'}: ${u.sensorsLeft}`
        : u.role;
      mctx.fillText(`${u.id} [${roleTag}]`, p.x - 24, p.y - 10);
    }

    // Pending Friendly Artillery
    for (const sh of state.pendingShells) {
      if (!sh.friendly) continue;
      const sp = w2s(sh.tx, sh.ty);
      const rem = Math.max(0, sh.impactTime - state.simTime);
      mctx.strokeStyle = '#f2b441';
      mctx.fillStyle = 'rgba(242, 180, 65, 0.09)';
      mctx.lineWidth = 1.6;
      mctx.beginPath();
      mctx.arc(sp.x, sp.y, sh.radius * scale, 0, Math.PI * 2);
      mctx.fill();
      mctx.stroke();
      mctx.fillStyle = '#f2b441';
      mctx.font = 'bold 11px Courier New';
      mctx.fillText(`IMPACT ${rem.toFixed(1)}s`, sp.x + 8, sp.y - 6);
    }

    // Explosions
    for (const ex of state.explosions) {
      const age = state.simTime - ex.t0;
      if (age > 2.0) continue;
      if (!ex.friendly && !state.showTruth && dist(ex, BUNKER_POS) > 750) continue;
      const sp = w2s(ex.x, ex.y);
      mctx.strokeStyle = ex.friendly ? `rgba(242, 180, 65, ${1 - age / 2})` : `rgba(242, 84, 73, ${1 - age / 2})`;
      mctx.lineWidth = 2.4;
      mctx.beginPath();
      mctx.arc(sp.x, sp.y, ex.radius * scale * (0.4 + age * 0.35), 0, Math.PI * 2);
      mctx.stroke();
    }

    // User Markings (Named Pins + TDOA Curves)
    for (const mk of state.marks) {
      if (mk.type === 'pin') {
        const p = w2s(mk.x, mk.y);
        const col = mk.color || '#f2b441';
        mctx.strokeStyle = col;
        mctx.lineWidth = 2.2;
        mctx.beginPath();
        mctx.moveTo(p.x - 6, p.y - 6); mctx.lineTo(p.x + 6, p.y + 6);
        mctx.moveTo(p.x + 6, p.y - 6); mctx.lineTo(p.x - 6, p.y + 6);
        mctx.stroke();

        if (mk.name) {
          mctx.font = 'bold 10px Courier New';
          const nameW = mctx.measureText(mk.name).width;
          mctx.font = '9px Courier New';
          const stampTxt = `@${mk.stamp}`;
          const stampW = mctx.measureText(stampTxt).width;
          const boxW = nameW + stampW + 14;
          const bx = p.x + 9;
          const by = p.y - 9;

          mctx.fillStyle = 'rgba(5, 10, 8, 0.88)';
          mctx.fillRect(bx, by, boxW, 17);
          mctx.strokeStyle = col;
          mctx.lineWidth = 1;
          mctx.strokeRect(bx, by, boxW, 17);

          mctx.fillStyle = col;
          mctx.font = 'bold 10px Courier New';
          mctx.fillText(mk.name, bx + 4, by + 12);
          mctx.fillStyle = 'rgba(194, 245, 210, 0.65)';
          mctx.font = '9px Courier New';
          mctx.fillText(stampTxt, bx + 8 + nameW, by + 12);
        } else {
          mctx.fillStyle = col;
          mctx.font = 'bold 9px Courier New';
          mctx.fillText(`@${mk.stamp}`, p.x + 8, p.y + 3);
        }
      } else if (mk.type === 'tdoa') {
        drawTDOACurve(mk.sA, mk.sB, mk.dt, false);
      }
    }

    // Pending New Marker Preview X while naming
    if (state.pendingMark && !state.pendingMark.editMark) {
      const p = w2s(state.pendingMark.x, state.pendingMark.y);
      const col = state.pendingMark.color || '#f2b441';
      mctx.strokeStyle = col;
      mctx.lineWidth = 2;
      mctx.setLineDash([3, 2]);
      mctx.beginPath();
      mctx.moveTo(p.x - 8, p.y - 8); mctx.lineTo(p.x + 8, p.y + 8);
      mctx.moveTo(p.x + 8, p.y - 8); mctx.lineTo(p.x - 8, p.y + 8);
      mctx.stroke();
      mctx.setLineDash([]);
    }

    // Missions 2 & 3 live TDOA preview curve when Δt is measured!
    if (missionHasTdoa() && (state.caliperT1 !== null && state.caliperT2 !== null || state.tdoaDt !== 0)) {
      drawTDOACurve(state.tdoaA, state.tdoaB, state.tdoaDt, true);
    }

    // Measure Ruler Drag Preview
    if (state.activeTool === 'measure' && state.dragStart && state.dragCurrent) {
      const sa = w2s(state.dragStart.x, state.dragStart.y);
      const sb = w2s(state.dragCurrent.x, state.dragCurrent.y);
      const dMeters = dist(state.dragStart, state.dragCurrent);
      mctx.strokeStyle = '#57e0e6';
      mctx.lineWidth = 2;
      mctx.setLineDash([5, 4]);
      mctx.beginPath();
      mctx.moveTo(sa.x, sa.y); mctx.lineTo(sb.x, sb.y);
      mctx.stroke();
      mctx.setLineDash([]);

      const mx = (sa.x + sb.x) / 2, my = (sa.y + sb.y) / 2;
      mctx.fillStyle = 'rgba(5, 10, 8, 0.92)';
      mctx.fillRect(mx - 66, my - 28, 136, 30);
      mctx.strokeStyle = '#57e0e6';
      mctx.strokeRect(mx - 66, my - 28, 136, 30);
      mctx.fillStyle = '#57e0e6';
      mctx.font = 'bold 11px Courier New';
      mctx.fillText(`${Math.round(dMeters)} meters`, mx - 58, my - 15);
      mctx.font = '10px Courier New';
      mctx.fillText(`TANK TIME: ${Math.round(dMeters / 16)}s`, mx - 58, my - 3);
    }

    // Ground Truth Enemy Reveal (Toggleable or Post-Match)
    if (state.showTruth) {
      for (const e of state.enemies) {
        if (e.pathHistory.length > 1) {
          mctx.strokeStyle = 'rgba(242, 84, 73, 0.55)';
          mctx.lineWidth = 1.6;
          mctx.setLineDash([3, 3]);
          mctx.beginPath();
          e.pathHistory.forEach((pt, idx) => {
            const sp = w2s(pt.x, pt.y);
            idx === 0 ? mctx.moveTo(sp.x, sp.y) : mctx.lineTo(sp.x, sp.y);
          });
          const cur = w2s(e.x, e.y);
          mctx.lineTo(cur.x, cur.y);
          mctx.stroke();
          mctx.setLineDash([]);
        }
        const p = w2s(e.x, e.y);
        mctx.fillStyle = e.alive ? '#f25449' : '#5e2e2b';
        mctx.strokeStyle = '#ffffff';
        mctx.lineWidth = 1.8;
        mctx.beginPath();
        mctx.arc(p.x, p.y, 8, 0, Math.PI * 2);
        mctx.fill();
        mctx.stroke();
        mctx.fillStyle = '#ffb5b0';
        mctx.font = 'bold 10px Courier New';
        mctx.fillText(`${e.type}${e.alive ? '' : ' [DESTROYED]'}`, p.x + 11, p.y + 4);
      }
    }

    mctx.restore();
  }

  function drawTDOACurve(idA, idB, dtSec, isPreview) {
    const sA = state.sensors.find(s => s.id === idA);
    const sB = state.sensors.find(s => s.id === idB);
    if (!sA || !sB || sA === sB) return;

    const dAB = dist(sA, sB);
    const c = dAB / 2;
    let a = (dtSec * SPEED_OF_SOUND) / 2;
    if (Math.abs(a) > c * 1.12) return;
    if (Math.abs(a) >= c * 0.985) a = Math.sign(a) * c * 0.985;

    const b = Math.sqrt(Math.max(1, c * c - a * a));
    const mx = (sA.x + sB.x) / 2, my = (sA.y + sB.y) / 2;
    const ux = (sB.x - sA.x) / dAB, uy = (sB.y - sA.y) / dAB;
    const vx = -uy, vy = ux;

    mctx.save();
    mctx.strokeStyle = isPreview ? 'rgba(87, 224, 230, 0.85)' : 'rgba(78, 242, 138, 0.9)';
    mctx.lineWidth = 2;
    if (isPreview) mctx.setLineDash([6, 4]);
    mctx.beginPath();
    let started = false;
    for (let s = -3.0; s <= 3.0; s += 0.05) {
      const xl = -a * Math.cosh(s);
      const yl = b * Math.sinh(s);
      const sp = w2s(mx + xl * ux + yl * vx, my + xl * uy + yl * vy);
      if (!started) { mctx.moveTo(sp.x, sp.y); started = true; }
      else mctx.lineTo(sp.x, sp.y);
    }
    mctx.stroke();
    mctx.setLineDash([]);
    mctx.restore();
  }

  // =========================================================================
  // OSCILLOSCOPE RENDERING (ALL SENSORS VISIBLE AT ONCE + FREEZE & ZOOM)
  // =========================================================================
  const ZOOM_LEVELS = [1, 1.5, 2, 3, 4, 6, 8, 12];

  function getScopeView() {
    const viewWindowSec = SCOPE_WINDOW_SEC / state.scopeZoom;
    const newestSampleTime = Math.max(0, state.simTime - state.sampleAccum);
    const minEnd = Math.max(0, newestSampleTime - (BUFFER_SECONDS - viewWindowSec));
    const baseTime = state.scopeFrozen ? state.scopeFrozenBase : newestSampleTime;
    const viewEndTime = clamp(baseTime + state.tapeOffset, minEnd, newestSampleTime);
    const viewStartTime = viewEndTime - viewWindowSec;
    return { viewStartTime, viewEndTime, viewWindowSec, newestSampleTime };
  }

  function getVisibleScopeSensors() {
    if (state.scopeFilter === 'acou') return state.sensors.filter(s => s.type === 'ACOU');
    if (state.scopeFilter === 'seis') return state.sensors.filter(s => s.type === 'SEIS');
    return state.sensors;
  }

  function cycleScopeFilter() {
    const order = ['both', 'acou', 'seis'];
    const idx = order.indexOf(state.scopeFilter);
    state.scopeFilter = order[(idx + 1) % order.length];
    updateScopeControlsUI();
    sfx.click(780);
  }

  function updateScopeControlsUI() {
    const freezeBtn = document.getElementById('btn-scope-freeze');
    if (freezeBtn) {
      freezeBtn.textContent = state.scopeFrozen ? 'FROZEN [SPACE]' : 'FREEZE [SPACE]';
      freezeBtn.classList.toggle('active', state.scopeFrozen);
    }
    const filterBtn = document.getElementById('btn-scope-filter');
    if (filterBtn) {
      filterBtn.textContent = state.scopeFilter === 'acou'
        ? 'ONLY MICS'
        : state.scopeFilter === 'seis'
          ? 'ONLY SENSORS'
          : 'BOTH';
      filterBtn.classList.toggle('active', state.scopeFilter !== 'both');
    }
    const zoomLbl = document.getElementById('scope-zoom-label');
    if (zoomLbl) {
      const winSec = (SCOPE_WINDOW_SEC / state.scopeZoom).toFixed(1);
      zoomLbl.textContent = `${state.scopeZoom}× (${winSec}s)`;
    }
    const offLbl = document.getElementById('tape-offset-label');
    if (offLbl) {
      if (state.scopeFrozen) {
        offLbl.textContent = state.tapeOffset === 0 ? 'HOLD' : `${state.tapeOffset.toFixed(1)}s`;
      } else {
        offLbl.textContent = state.tapeOffset === 0 ? 'LIVE' : `${state.tapeOffset.toFixed(1)}s`;
      }
    }
  }

  function setScopeZoom(newZoom, anchorFrac = 1.0) {
    const { viewStartTime, viewWindowSec, newestSampleTime } = getScopeView();
    const clampedZoom = clamp(newZoom, ZOOM_LEVELS[0], ZOOM_LEVELS[ZOOM_LEVELS.length - 1]);
    if (clampedZoom === state.scopeZoom) return;

    const anchorTime = viewStartTime + anchorFrac * viewWindowSec;
    state.scopeZoom = clampedZoom;
    const newWindow = SCOPE_WINDOW_SEC / state.scopeZoom;
    const desiredEnd = anchorTime + (1 - anchorFrac) * newWindow;
    const baseTime = state.scopeFrozen ? state.scopeFrozenBase : newestSampleTime;
    const minOff = -(BUFFER_SECONDS - newWindow);
    state.tapeOffset = clamp(desiredEnd - baseTime, Math.max(-45, minOff), 0);
    document.getElementById('tape-slider').value = state.tapeOffset.toFixed(1);
    updateScopeControlsUI();
  }

  function toggleScopeFreeze() {
    if (state.scopeFrozen) {
      state.scopeFrozen = false;
    } else {
      const newestSampleTime = Math.max(0, state.simTime - state.sampleAccum);
      state.scopeFrozen = true;
      state.scopeFrozenBase = newestSampleTime;
    }
    updateScopeControlsUI();
    sfx.click(state.scopeFrozen ? 560 : 840);
  }

  function renderScope() {
    const W = scopeCanvas.width, H = scopeCanvas.height;
    sctx.fillStyle = state.scopeFrozen ? '#060c0e' : '#050906';
    sctx.fillRect(0, 0, W, H);

    // Vertical time grid
    sctx.strokeStyle = state.scopeFrozen ? 'rgba(87, 224, 230, 0.22)' : 'rgba(46, 92, 60, 0.24)';
    sctx.lineWidth = 1;
    for (let i = 1; i < 9; i++) {
      const x = (W / 9) * i;
      sctx.beginPath();
      sctx.moveTo(x, 0); sctx.lineTo(x, H);
      sctx.stroke();
    }

    if (state.sensors.length === 0) {
      sctx.fillStyle = 'rgba(87, 224, 230, 0.85)';
      sctx.font = 'bold 13px Courier New';
      sctx.textAlign = 'center';
      sctx.fillText('NO SENSORS DEPLOYED — GRID BLIND', W / 2, H / 2 - 14);
      sctx.fillStyle = '#9ff5bc';
      sctx.font = '11px Courier New';
      sctx.fillText('Use [5. DEPLOY SENSOR] to send SCOUT to place sensors', W / 2, H / 2 + 8);
      sctx.fillStyle = '#679c78';
      sctx.fillText('or press [D] to drop a sensor at your Scout\'s location.', W / 2, H / 2 + 26);
      sctx.textAlign = 'left';
      return;
    }

    const visibleSensors = getVisibleScopeSensors();
    const n = visibleSensors.length;
    if (n === 0) {
      sctx.fillStyle = '#f2b441';
      sctx.font = 'bold 13px Courier New';
      sctx.textAlign = 'center';
      const msg = state.scopeFilter === 'acou' ? 'NO MICS DEPLOYED (FILTER: ONLY MICS)' : 'NO SEISMIC SENSORS DEPLOYED (FILTER: ONLY SENSORS)';
      sctx.fillText(msg, W / 2, H / 2 - 8);
      sctx.fillStyle = '#9ff5bc';
      sctx.font = '11px Courier New';
      sctx.fillText('Click the filter button below to switch to BOTH.', W / 2, H / 2 + 14);
      sctx.textAlign = 'left';
      return;
    }
    const rowH = H / n;
    const { viewStartTime, viewEndTime, viewWindowSec, newestSampleTime } = getScopeView();
    const minBack = Math.max(0, Math.floor((newestSampleTime - viewEndTime) * SAMPLE_RATE) - 1);
    const maxBack = Math.min(BUFFER_LEN - 1, Math.ceil((newestSampleTime - viewStartTime) * SAMPLE_RATE) + 1);

    visibleSensors.forEach((sens, idx) => {
      const y0 = idx * rowH;
      const midY = y0 + rowH / 2;
      const isHover = state.hoveredSensorId === sens.id;

      if (isHover) {
        sctx.fillStyle = 'rgba(78, 242, 138, 0.06)';
        sctx.fillRect(0, y0, W, rowH);
      }

      // Row border & center zero line
      sctx.strokeStyle = '#1f3e2a';
      sctx.lineWidth = 1;
      sctx.beginPath();
      sctx.moveTo(0, y0); sctx.lineTo(W, y0);
      sctx.stroke();

      sctx.strokeStyle = 'rgba(78, 242, 138, 0.14)';
      sctx.beginPath();
      sctx.moveTo(0, midY); sctx.lineTo(W, midY);
      sctx.stroke();

      // Exact timestamp-mapped waveform (rock-solid when frozen & zoomed!)
      sctx.strokeStyle = isHover ? '#ffffff' : sens.color;
      sctx.lineWidth = state.scopeZoom >= 4 ? 2.0 : 1.6;
      sctx.beginPath();
      let started = false;
      for (let b = maxBack; b >= minBack; b--) {
        const tSample = newestSampleTime - b / SAMPLE_RATE;
        const x = ((tSample - viewStartTime) / viewWindowSec) * W;
        const bufIdx = (sens.bufHead - 1 - b + BUFFER_LEN * 4) % BUFFER_LEN;
        const v = sens.buf[bufIdx];
        const y = midY - v * (rowH * 0.4);
        if (!started) { sctx.moveTo(x, y); started = true; }
        else sctx.lineTo(x, y);
      }
      sctx.stroke();

      // Sensor Label Pill
      sctx.fillStyle = 'rgba(5, 9, 6, 0.85)';
      sctx.fillRect(6, y0 + 5, 146, 16);
      sctx.fillStyle = isHover ? '#ffffff' : sens.color;
      sctx.font = 'bold 11px Courier New';
      sctx.fillText(sens.label, 10, y0 + 17);

      // Clear Radio Chatter Badge (Mission 1!)
      if (sens.type === 'SEIS') {
        const badgeW = 94;
        sctx.fillStyle = sens.radioActive ? 'rgba(242, 180, 65, 0.25)' : 'rgba(15, 25, 18, 0.7)';
        sctx.strokeStyle = sens.radioActive ? '#f2b441' : '#264531';
        sctx.lineWidth = 1;
        sctx.fillRect(W - badgeW - 8, y0 + 5, badgeW, 16);
        sctx.strokeRect(W - badgeW - 8, y0 + 5, badgeW, 16);
        sctx.fillStyle = sens.radioActive ? '#f2b441' : '#52785f';
        sctx.font = 'bold 10px Courier New';
        sctx.fillText(sens.radioActive ? 'RADIO: LOUD!' : 'RADIO: QUIET', W - badgeW - 3, y0 + 16);
      }
    });

    // Caliper lines (t1 / t2) with exact row anchor dot & MIC label
    const drawCal = (tVal, color, lbl, micId) => {
      if (tVal === null) return;
      const frac = (tVal - viewStartTime) / viewWindowSec;
      if (frac < 0 || frac > 1) return;
      const x = frac * W;
      sctx.strokeStyle = color;
      sctx.lineWidth = 1.6;
      sctx.setLineDash([4, 3]);
      sctx.beginPath();
      sctx.moveTo(x, 0); sctx.lineTo(x, H);
      sctx.stroke();
      sctx.setLineDash([]);

      const rowIdx = missionHasTdoa() ? visibleSensors.findIndex(s => s.id === micId) : -1;
      const tag = rowIdx >= 0 ? `${lbl} (${micId})` : lbl;
      const tagY = rowIdx >= 0 ? (rowIdx * rowH + rowH / 2) : 14;

      if (rowIdx >= 0) {
        sctx.fillStyle = color;
        sctx.beginPath();
        sctx.arc(x, tagY, 4, 0, Math.PI * 2);
        sctx.fill();
      }

      sctx.font = 'bold 10px Courier New';
      const tw = sctx.measureText(tag).width + 8;
      const tx = x + tw + 6 > W ? x - tw - 4 : x + 4;
      const ty = rowIdx >= 0 ? Math.max(rowIdx * rowH + 22, tagY - 12) : 4;
      sctx.fillStyle = 'rgba(5, 9, 6, 0.9)';
      sctx.fillRect(tx, ty, tw, 15);
      sctx.strokeStyle = color;
      sctx.lineWidth = 1;
      sctx.strokeRect(tx, ty, tw, 15);
      sctx.fillStyle = color;
      sctx.fillText(tag, tx + 4, ty + 11);
    };
    drawCal(state.caliperT1, '#4ef28a', 't1', state.tdoaA);
    drawCal(state.caliperT2, '#f2b441', 't2', state.tdoaB);

    // Bottom time scale ticks
    sctx.font = '9px Courier New';
    sctx.fillStyle = 'rgba(130, 190, 150, 0.65)';
    for (let i = 1; i < 9; i += 2) {
      const x = (W / 9) * i;
      const secFromRight = -viewWindowSec * (1 - i / 9);
      sctx.fillText(`${secFromRight.toFixed(1)}s`, x + 3, H - 4);
    }

    // Frozen status indicator overlay
    if (state.scopeFrozen) {
      const txt = `⏸ FROZEN  (${state.scopeZoom}×)`;
      sctx.font = 'bold 10px Courier New';
      const bw = sctx.measureText(txt).width + 14;
      const bx = (W - bw) / 2;
      sctx.fillStyle = 'rgba(5, 16, 20, 0.9)';
      sctx.fillRect(bx, 4, bw, 17);
      sctx.strokeStyle = '#57e0e6';
      sctx.lineWidth = 1.2;
      sctx.strokeRect(bx, 4, bw, 17);
      sctx.fillStyle = '#57e0e6';
      sctx.fillText(txt, bx + 7, 16);
    }
  }

  // =========================================================================
  // UI UPDATES & INPUT
  // =========================================================================
  function setTool(tool) {
    state.activeTool = tool;
    state.dragStart = null;
    state.dragCurrent = null;
    if (tool !== 'mark') closeMarkPopover();
    document.querySelectorAll('.tool-btn').forEach(b => b.classList.toggle('active', b.dataset.tool === tool));
    const [tag, text] = TOOL_HINTS[tool];
    const tagEl = document.getElementById('hint-mode');
    tagEl.textContent = tag;
    tagEl.classList.toggle('arty', tool === 'arty');
    tagEl.classList.toggle('deploy', tool === 'deploy');
    document.getElementById('hint-text').textContent = text;
    sfx.click(740);
  }

  function updateRevealBtn() {
    const btn = document.getElementById('btn-reveal');
    btn.textContent = state.showTruth ? 'HIDE ENEMIES' : 'SHOW ENEMIES';
    document.getElementById('btn-toggle-truth').textContent = `ENEMIES: ${state.showTruth ? 'VISIBLE' : 'HIDDEN'}`;
  }

  function updateEndBanner() {
    const banner = document.getElementById('end-banner');
    banner.classList.toggle('hidden', !state.ended);
    banner.classList.toggle('defeat', !state.victory);
    document.getElementById('end-title').textContent = state.victory ? 'MISSION SUCCESS' : 'BUNKER LOST';
    document.getElementById('end-reason').textContent = state.endReason;
  }

  function updateTelemetry() {
    document.getElementById('clock-val').textContent = state.paused
      ? `${fmtClock(state.simTime)} [PAUSED]`
      : fmtClock(state.simTime);
    const bhp = document.getElementById('bunker-hp');
    bhp.textContent = `${state.bunkerHp}%`;
    bhp.className = 'val ' + (state.bunkerHp <= 35 ? 'crit' : state.bunkerHp <= 70 ? 'warn' : '');
    const sval = document.getElementById('sensors-val');
    const sensSc = getScoutByType('SEIS');
    const micSc = getScoutByType('ACOU');
    const hadSens = state.friendlies.some(u => u.isScout && u.sensorType === 'SEIS');
    const hadMic = state.friendlies.some(u => u.isScout && u.sensorType === 'ACOU');
    const totalLeft = (sensSc ? sensSc.sensorsLeft : 0) + (micSc ? micSc.sensorsLeft : 0);
    if (hadSens && hadMic) {
      sval.textContent = `S:${sensSc ? sensSc.sensorsLeft : 'X'} M:${micSc ? micSc.sensorsLeft : 'X'}`;
    } else if (hadMic) {
      sval.textContent = micSc ? String(micSc.sensorsLeft) : 'KIA';
    } else {
      sval.textContent = sensSc ? String(sensSc.sensorsLeft) : (hadSens ? 'KIA' : '0');
    }
    sval.className = 'val ' + (totalLeft === 0 ? 'crit' : totalLeft === 1 ? 'warn' : '');
    const shVal = document.getElementById('shells-val');
    shVal.textContent = String(state.shells);
    shVal.className = 'val ' + (state.shells === 0 ? 'crit' : state.shells === 1 ? 'warn' : '');
    document.getElementById('sys-led').className = 'led ' + (state.bunkerHp <= 35 ? 'led-red' : 'led-green');

    const u = state.friendlies.find(f => f.id === state.selectedUnitId && f.alive);
    document.getElementById('selected-unit-label').textContent = u ? `SELECTED: ${u.id} (${u.role})` : 'NO SQUAD SELECTED';

    const cal = document.getElementById('caliper-readout');
    if (missionHasTdoa()) {
      if (state.caliperT1 !== null && state.caliperT2 !== null) {
        if (!state.tdoaA || !state.tdoaB || state.tdoaA === state.tdoaB) {
          cal.textContent = '⚠ PICK 2 DIFFERENT MICS!';
        } else {
          const dt = state.caliperT2 - state.caliperT1;
          const sA = state.sensors.find(s => s.id === state.tdoaA);
          const sB = state.sensors.find(s => s.id === state.tdoaB);
          const maxDt = (sA && sB) ? (dist(sA, sB) / SPEED_OF_SOUND) : 99;
          if (Math.abs(dt) > maxDt * 1.12) {
            cal.textContent = `⚠ Δt=${dt.toFixed(2)}s TOO BIG FOR MIC SPACING!`;
          } else {
            cal.textContent = `✓ ${state.tdoaA}(t1) ↔ ${state.tdoaB}(t2) Δt=${dt >= 0 ? '+' : ''}${dt.toFixed(2)}s`;
          }
        }
      } else if (state.caliperT1 !== null) {
        cal.textContent = `t1=${state.tdoaA} → R-CLICK ANOTHER MIC (t2)`;
      } else if (state.caliperT2 !== null) {
        cal.textContent = `t2=${state.tdoaB} → L-CLICK ANOTHER MIC (t1)`;
      } else {
        cal.textContent = 'L-CLICK 1 MIC (t1) + R-CLICK 2ND MIC (t2)';
      }
    } else if (state.caliperT1 !== null && state.caliperT2 !== null) {
      const dt = state.caliperT2 - state.caliperT1;
      cal.textContent = `Δt = ${dt >= 0 ? '+' : ''}${dt.toFixed(2)}s`;
    } else {
      cal.textContent = 'HOVER GRAPH TO HIGHLIGHT SENSOR';
    }
  }

  // Map mouse interactions
  mapCanvas.addEventListener('contextmenu', e => e.preventDefault());
  mapCanvas.addEventListener('mousemove', (e) => {
    const rect = mapCanvas.getBoundingClientRect();
    const w = s2w(e.clientX - rect.left, e.clientY - rect.top);
    state.mouseWorld = w;
    document.getElementById('coord-readout').textContent = `GRID ${worldToGrid(w.x, w.y)}`;
    if (state.dragStart) state.dragCurrent = w;

    // Hover sensor highlight
    let hovered = null;
    for (const s of state.sensors) {
      if (dist(w, s) < 130) { hovered = s.id; break; }
    }
    state.hoveredSensorId = hovered;
  });

  mapCanvas.addEventListener('mouseleave', () => {
    state.hoveredSensorId = null;
    state.mouseWorld = null;
  });

  mapCanvas.addEventListener('mousedown', (e) => {
    sfx.ensure();
    const rect = mapCanvas.getBoundingClientRect();
    const w = s2w(e.clientX - rect.left, e.clientY - rect.top);

    // Right-click cancels nearest queued sensor drop, or erases nearest mark
    if (e.button === 2) {
      let bestScout = null, qIdx = -1, qDist = 220;
      for (const sc of getAliveScouts()) {
        sc.deployQueue.forEach((q, i) => {
          const d = dist(w, q);
          if (d < qDist) { qDist = d; qIdx = i; bestScout = sc; }
        });
      }
      if (bestScout && qIdx >= 0) {
        bestScout.deployQueue.splice(qIdx, 1);
        bestScout.target = bestScout.deployQueue.length > 0 ? bestScout.deployQueue[0] : null;
        addLog('info', `Cancelled queued sensor drop for ${bestScout.id}. (${bestScout.deployQueue.length} remaining)`);
        sfx.click(420);
        return;
      }

      let bestIdx = -1, bestD = 260;
      state.marks.forEach((mk, i) => {
        const d = mk.type === 'pin' ? dist(w, mk) : 200;
        if (d < bestD) { bestD = d; bestIdx = i; }
      });
      if (bestIdx >= 0) { state.marks.splice(bestIdx, 1); sfx.click(420); }
      return;
    }

    if (state.activeTool === 'move') {
      // Did user click a friendly squad?
      for (const u of state.friendlies) {
        if (u.alive && dist(w, u) < 160) {
          state.selectedUnitId = u.id;
          if (u.isScout) {
            state.deploySensorType = u.sensorType;
            syncScoutTypeButtons();
          }
          addLog('info', `Selected ${u.id} (${u.role}). Click anywhere on the map to move them.`);
          sfx.click(860);
          return;
        }
      }
      // Otherwise move selected squad!
      const u = state.friendlies.find(f => f.id === state.selectedUnitId && f.alive);
      if (u) {
        if (u.isScout) u.deployQueue = [];
        if (u.antiTank || !u.isScout) state.tutFlags.movedBravo = true;
        u.target = { x: w.x, y: w.y };
        addLog('info', `${u.id} moving to ${worldToGrid(w.x, w.y)}.`);
        sfx.click(780);
      }
    } else if (state.activeTool === 'deploy') {
      queueSensorDeploy(w.x, w.y);
    } else if (state.activeTool === 'mark') {
      // Check if clicking an existing pin to rename/edit it
      let hitPin = null, bestD = 150;
      for (const mk of state.marks) {
        if (mk.type !== 'pin') continue;
        const d = dist(w, mk);
        if (d < bestD) { bestD = d; hitPin = mk; }
      }
      if (hitPin) {
        openMarkPopover(hitPin.x, hitPin.y, hitPin);
      } else {
        openMarkPopover(w.x, w.y, null);
      }
      sfx.click(640);
    } else if (state.activeTool === 'measure') {
      state.dragStart = w;
      state.dragCurrent = w;
      state.tutFlags.usedMeasure = true;
    } else if (state.activeTool === 'arty') {
      if (state.shells <= 0) {
        addLog('warn', 'Out of artillery shells!');
        return;
      }
      state.shells--;
      state.tutFlags.firedArty = true;
      state.pendingShells.push({
        tx: w.x, ty: w.y, launchTime: state.simTime, impactTime: state.simTime + 10,
        friendly: true, radius: 110, damage: 165
      });
      sfx.boom(0.45);
      addLog('sys', `ARTILLERY FIRED at ${worldToGrid(w.x, w.y)} — impact in 10 seconds!`);
    }
  });

  window.addEventListener('mouseup', () => {
    state.dragStart = null;
    state.dragCurrent = null;
  });

  // Oscilloscope hover (highlights sensor on map!) & caliper clicks
  scopeCanvas.addEventListener('contextmenu', e => e.preventDefault());
  scopeCanvas.addEventListener('mousemove', (e) => {
    const visibleSensors = getVisibleScopeSensors();
    if (visibleSensors.length === 0) { state.hoveredSensorId = null; return; }
    state.tutFlags.hoveredScope = true;
    const rect = scopeCanvas.getBoundingClientRect();
    const row = Math.floor(((e.clientY - rect.top) / rect.height) * visibleSensors.length);
    state.hoveredSensorId = visibleSensors[row] ? visibleSensors[row].id : null;
  });
  scopeCanvas.addEventListener('mouseleave', () => { state.hoveredSensorId = null; });

  scopeCanvas.addEventListener('mousedown', (e) => {
    const visibleSensors = getVisibleScopeSensors();
    if (visibleSensors.length === 0) return;
    const rect = scopeCanvas.getBoundingClientRect();
    const frac = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    const { viewStartTime, viewWindowSec } = getScopeView();
    const clickedTime = viewStartTime + frac * viewWindowSec;
    const row = clamp(Math.floor(((e.clientY - rect.top) / rect.height) * visibleSensors.length), 0, visibleSensors.length - 1);

    const clickedSens = visibleSensors[row];
    if (e.button === 2 || e.shiftKey) {
      state.caliperT2 = clickedTime;
      if (missionHasTdoa() && clickedSens && clickedSens.type === 'ACOU') {
        state.tdoaB = clickedSens.id;
        document.getElementById('tdoa-b').value = state.tdoaB;
      }
    } else {
      state.caliperT1 = clickedTime;
      if (missionHasTdoa() && clickedSens && clickedSens.type === 'ACOU') {
        state.tdoaA = clickedSens.id;
        document.getElementById('tdoa-a').value = state.tdoaA;
      }
    }

    // Automatically sync Δt to Sound Locator!
    if (missionHasTdoa() && state.caliperT1 !== null && state.caliperT2 !== null) {
      const dt = clamp(state.caliperT2 - state.caliperT1, -12, 12);
      state.tdoaDt = dt;
      document.getElementById('tdoa-dt-num').value = dt.toFixed(2);
    }
    sfx.click(900);
  });

  // Buttons & Controls
  document.querySelectorAll('.tool-btn').forEach(b => b.addEventListener('click', () => setTool(b.dataset.tool)));
  document.getElementById('btn-missions').addEventListener('click', () => {
    openMissionMenu();
    sfx.click(780);
  });
  document.getElementById('btn-end-missions').addEventListener('click', () => {
    openMissionMenu();
    sfx.click(780);
  });
  document.getElementById('btn-nosig-missions').addEventListener('click', () => {
    openMissionMenu();
    sfx.click(780);
  });
  document.getElementById('btn-type-seis').addEventListener('click', () => {
    setDeploySensorType('SEIS');
    setTool('deploy');
  });
  document.getElementById('btn-type-mic').addEventListener('click', () => {
    setDeploySensorType('ACOU');
    setTool('deploy');
  });
  document.getElementById('btn-clear-marks').addEventListener('click', () => {
    state.marks = [];
    closeMarkPopover();
    sfx.click(440);
  });
  document.getElementById('btn-restart').addEventListener('click', () => loadMission(state.missionId));
  document.getElementById('btn-end-restart').addEventListener('click', () => loadMission(state.missionId));
  document.getElementById('btn-nosig-restart').addEventListener('click', () => {
    loadMission(state.missionId);
    sfx.click(820);
  });
  document.getElementById('btn-nosig-inspect').addEventListener('click', () => {
    document.getElementById('no-signal-screen').classList.add('hidden');
    sfx.click(640);
  });
  document.getElementById('btn-reveal').addEventListener('click', () => {
    state.showTruth = !state.showTruth;
    updateRevealBtn();
    sfx.click(680);
  });
  document.getElementById('btn-toggle-truth').addEventListener('click', () => {
    state.showTruth = !state.showTruth;
    updateRevealBtn();
    sfx.click(680);
  });
  document.getElementById('btn-audio').addEventListener('click', (e) => {
    sfx.enabled = !sfx.enabled;
    e.target.textContent = `SFX: ${sfx.enabled ? 'ON' : 'OFF'}`;
  });
  document.getElementById('btn-music').addEventListener('click', (e) => {
    music.setEnabled(!music.enabled);
    e.target.textContent = `MUSIC: ${music.enabled ? 'ON' : 'OFF'}`;
    sfx.click(music.enabled ? 780 : 480);
  });

  // Unlock Web Audio & start adaptive tension music on first user gesture
  const unlockAudio = () => {
    music.startIfEnabled();
  };
  window.addEventListener('pointerdown', unlockAudio);
  window.addEventListener('keydown', unlockAudio);

  // Oscilloscope Freeze, Zoom & Tape Rewind
  const tapeSlider = document.getElementById('tape-slider');
  tapeSlider.addEventListener('input', () => {
    state.tapeOffset = parseFloat(tapeSlider.value);
    updateScopeControlsUI();
  });
  document.getElementById('btn-tape-live').addEventListener('click', () => {
    state.scopeFrozen = false;
    state.tapeOffset = 0;
    tapeSlider.value = 0;
    updateScopeControlsUI();
    sfx.click(820);
  });
  document.getElementById('btn-scope-freeze').addEventListener('click', toggleScopeFreeze);
  document.getElementById('btn-scope-filter').addEventListener('click', cycleScopeFilter);
  document.getElementById('btn-zoom-in').addEventListener('click', () => {
    const next = ZOOM_LEVELS.find(z => z > state.scopeZoom) || ZOOM_LEVELS[ZOOM_LEVELS.length - 1];
    setScopeZoom(next, 0.5);
    sfx.click(860);
  });
  document.getElementById('btn-zoom-out').addEventListener('click', () => {
    const prev = [...ZOOM_LEVELS].reverse().find(z => z < state.scopeZoom) || ZOOM_LEVELS[0];
    setScopeZoom(prev, 0.5);
    sfx.click(660);
  });
  document.getElementById('btn-zoom-reset').addEventListener('click', () => {
    setScopeZoom(1, 1.0);
    sfx.click(740);
  });
  scopeCanvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rect = scopeCanvas.getBoundingClientRect();
    const frac = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    if (e.deltaY < 0) {
      const next = ZOOM_LEVELS.find(z => z > state.scopeZoom) || ZOOM_LEVELS[ZOOM_LEVELS.length - 1];
      setScopeZoom(next, frac);
    } else {
      const prev = [...ZOOM_LEVELS].reverse().find(z => z < state.scopeZoom) || ZOOM_LEVELS[0];
      setScopeZoom(prev, frac);
    }
  }, { passive: false });

  // Mission 2 Sound Locator
  document.getElementById('tdoa-a').addEventListener('change', e => { state.tdoaA = e.target.value; });
  document.getElementById('tdoa-b').addEventListener('change', e => { state.tdoaB = e.target.value; });
  document.getElementById('tdoa-dt-num').addEventListener('input', e => {
    state.tdoaDt = clamp(parseFloat(e.target.value) || 0, -12, 12);
  });
  document.getElementById('btn-tdoa-commit').addEventListener('click', () => {
    if (state.sensors.length < 2 || !state.tdoaA || !state.tdoaB || state.tdoaA === state.tdoaB) {
      addLog('warn', 'Deploy at least 2 microphones with ALPHA first and select two different MICs!');
      return;
    }
    state.marks.push({ type: 'tdoa', sA: state.tdoaA, sB: state.tdoaB, dt: state.tdoaDt });
    addLog('sys', `Drew curve for ${state.tdoaA} → ${state.tdoaB} (Δt = ${state.tdoaDt.toFixed(2)}s).`);
    sfx.click(960);
  });

  // Number hotkeys 1-5 for tools, D to drop sensor at ALPHA, H for tutorial
  window.addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;
    if (e.key === 'Escape') {
      if (!document.getElementById('mark-popover').classList.contains('hidden')) {
        closeMarkPopover();
        return;
      }
      if (!document.getElementById('tutorial-modal').classList.contains('hidden')) {
        closeTutorialModal(state.coachActive);
        return;
      }
    }
    if (e.key === 'h' || e.key === 'H') {
      if (document.getElementById('tutorial-modal').classList.contains('hidden')) {
        openTutorialModal(missionTabForId(state.missionId));
      } else {
        closeTutorialModal(state.coachActive);
      }
      return;
    }
    if (state.paused) return;
    if (e.key === '1') setTool('move');
    if (e.key === '2') setTool('mark');
    if (e.key === '3') setTool('measure');
    if (e.key === '4') setTool('arty');
    if (e.key === '5') setTool('deploy');
    if (e.key === 'd' || e.key === 'D') dropSensorImmediatelyAtScout();
    if ((e.key === 't' || e.key === 'T') && state.missionId === 2) {
      setDeploySensorType(state.deploySensorType === 'SEIS' ? 'ACOU' : 'SEIS');
      sfx.click(760);
    }
    if (e.code === 'Space') {
      e.preventDefault();
      toggleScopeFreeze();
    }
  });

  // =========================================================================
  // INTERACTIVE TUTORIAL & FIELD MANUAL SYSTEM (FI / EN)
  // =========================================================================
  const TUT_UI = {
    fi: {
      modalTitle: 'SIGNAL // ZERO — KENTTÄOPAS & TUTORIAALI',
      tabM1: 'TEHTÄVÄ 1: THE CONVOY',
      tabM2: 'TEHTÄVÄ 2: HIDDEN GUN',
      tabM3: 'TEHTÄVÄ 3: BORDER BREACH',
      tabCtrl: 'TYÖKALUT & YKSIKÖT',
      footerNote: 'Peli on tauolla oppaan ollessa auki. Avaa/sulje milloin tahansa [H]-näppäimellä.',
      btnPlain: 'PELAA ILMAN OPPAITA',
      btnStart: 'ALOITA OHJATTU TUTORIAALI',
      stepPrefix: 'VAIHE',
      nextBtn: 'SEURAAVA ▶',
      doneBtn: 'VALMIS ✓',
      manualBtn: 'OPAS',
      hideBtn: 'PIILOTA'
    },
    en: {
      modalTitle: 'SIGNAL // ZERO — FIELD MANUAL & TUTORIAL',
      tabM1: 'MISSION 1: THE CONVOY',
      tabM2: 'MISSION 2: HIDDEN GUN',
      tabM3: 'MISSION 3: BORDER BREACH',
      tabCtrl: 'TOOLS & UNITS',
      footerNote: 'Simulation is paused while this manual is open. Toggle anytime with [H].',
      btnPlain: 'PLAY WITHOUT GUIDE',
      btnStart: 'START GUIDED WALKTHROUGH',
      stepPrefix: 'STEP',
      nextBtn: 'NEXT ▶',
      doneBtn: 'DONE ✓',
      manualBtn: 'MANUAL',
      hideBtn: 'HIDE'
    }
  };

  function missionTabForId(id) {
    return id === 0 ? 'm1' : id === 1 ? 'm2' : 'm3';
  }

  function getManualHtml(lang, tab) {
    const isFi = lang === 'fi';

    if (tab === 'm1') {
      const diagram = `
        <div class="tut-diagram">
          <svg viewBox="0 0 760 212" xmlns="http://www.w3.org/2000/svg">
            <rect x="2" y="2" width="366" height="140" fill="#060c08" stroke="#2f5e3e"/>
            <text x="14" y="22" fill="#4ef28a" font-family="Courier New" font-size="12" font-weight="bold">${isFi ? 'OIKEAT TANKIT (TUHOA!) — RADIO: QUIET' : 'REAL TANKS (DESTROY!) — RADIO: QUIET'}</text>
            <line x1="14" y1="64" x2="354" y2="64" stroke="#1f3e2a" stroke-dasharray="3,3"/>
            <path d="M14,64 Q48,22 82,64 T150,64 T218,64 T286,64 T354,64" fill="none" stroke="#4ef28a" stroke-width="2.6"/>
            <text x="14" y="108" fill="#c2f5d2" font-family="Courier New" font-size="11">${isFi ? '• ISO, HIDAS aalto (raskas tärinä maassa)' : '• BIG, SLOW wave (heavy ground rumble)'}</text>
            <text x="14" y="126" fill="#4ef28a" font-family="Courier New" font-size="11">${isFi ? '• RADIO: QUIET (ajavat radiohiljaisuudessa)' : '• RADIO: QUIET (driving radio-silent)'}</text>

            <rect x="392" y="2" width="366" height="140" fill="#060c08" stroke="#6b521f"/>
            <text x="404" y="22" fill="#f2b441" font-family="Courier New" font-size="12" font-weight="bold">${isFi ? 'HARHAUTUSREKKA (OHITA!) — RADIO: LOUD!' : 'DECOY TRUCK (IGNORE!) — RADIO: LOUD!'}</text>
            <line x1="404" y1="64" x2="744" y2="64" stroke="#3a2f15" stroke-dasharray="3,3"/>
            <path d="M404,64 L414,53 L424,75 L434,53 L444,75 L454,53 L464,75 L474,53 L484,75 L494,53 L504,75 L514,53 L524,75 L534,53 L544,75 L554,53 L564,75 L574,53 L584,75 L594,53 L604,75 L614,53 L624,75 L634,53 L644,75 L654,53 L664,75 L674,53 L684,75 L694,53 L704,75 L714,53 L724,75 L734,53 L744,64" fill="none" stroke="#f2b441" stroke-width="1.8"/>
            <text x="404" y="108" fill="#f2d8a7" font-family="Courier New" font-size="11">${isFi ? '• PIENI, NOPEA värinä (kevyt ajoneuvo)' : '• SMALL, FAST ripple (light truck)'}</text>
            <text x="404" y="126" fill="#f2b441" font-family="Courier New" font-size="11">${isFi ? '• RADIO: LOUD! (lähettää harhautusliikennettä)' : '• RADIO: LOUD! (blasting decoy radio)'}</text>

            <rect x="2" y="152" width="756" height="58" fill="#07100a" stroke="#2f5e3e"/>
            <text x="14" y="172" fill="#57e0e6" font-family="Courier New" font-size="11" font-weight="bold">${isFi ? 'TYKISTÖENNAKKO (10 SEKUNNIN LENTOAIKA):' : 'ARTILLERY LEAD RULE (10-SECOND FLIGHT TIME):'}</text>
            <circle cx="95" cy="192" r="7" fill="#f25449"/>
            <text x="110" y="196" fill="#ffb5b0" font-family="Courier New" font-size="11" font-weight="bold">${isFi ? 'TANKIT NYT (16 m/s)' : 'TANKS NOW (16 m/s)'}</text>
            <line x1="255" y1="192" x2="455" y2="192" stroke="#57e0e6" stroke-width="2" stroke-dasharray="6,4"/>
            <polygon points="455,187 466,192 455,197" fill="#57e0e6"/>
            <text x="292" y="185" fill="#57e0e6" font-family="Courier New" font-size="10" font-weight="bold">~160m (10 sec)</text>
            <circle cx="485" cy="192" r="10" fill="rgba(242,180,65,0.18)" stroke="#f2b441" stroke-width="1.8"/>
            <text x="504" y="196" fill="#f2b441" font-family="Courier New" font-size="11" font-weight="bold">${isFi ? 'AMMU TÄHÄN (TANKKIEN ETEEN TIELLE!)' : 'FIRE HERE (AHEAD ON THE ROAD!)'}</text>
          </svg>
        </div>`;

      return isFi ? `
        <div class="tut-intro">
          <b>TAVOITE:</b> Viholliset ovat <b>näkymättömiä</b>! Raskaat <b>TANKIT</b> ajavat joko pohjoista tai eteläistä tietä kohti <b>HQ BUNKER</b>ia. Toisella tiellä ajaa harhautusrekka. Selvitä sensoreilla oikea tie ja tuhoa tankit!
        </div>
        ${diagram}
        <div class="tut-steps">
          <div class="tut-card">
            <div class="tut-card-head"><span class="tut-num">1</span>Pudota sensorit molemmille teille</div>
            <p>Valitse <span class="cyan">[5. DEPLOY SENSOR]</span> (näppäin <b>5</b>) ja klikkaa kartalta <b>NORTH BRIDGE</b>n ja <b>SOUTH BRIDGE</b>n lähelle (voit klikata kaikki 4 sensoria jonoon kerralla). <b>ALPHA</b> ajaa automaattisesti pudottamaan ne. Näppäin <b>D</b> pudottaa heti ALPHAn kohdalle.</p>
          </div>
          <div class="tut-card">
            <div class="tut-card-head"><span class="tut-num">2</span>Etsi oikeat tankit käyristä</div>
            <p>Kun sensorit (<span class="cyan">S-1..S-4</span>) ilmestyvät oikealle, vie hiiri käyrän päälle nähdäksesi missä sensori on kartalla. <b>ISO HIDAS AALTO + RADIO: QUIET</b> = oikeat tankit! Ohita tie, jossa näkyy <b>RADIO: LOUD!</b></p>
          </div>
          <div class="tut-card">
            <div class="tut-card-head"><span class="tut-num">3</span>Pysäytä BRAVOlla (helpoin!)</div>
            <p>Valitse <b>[1. MOVE SQUAD]</b>, klikkaa <b>BRAVO [ANTI-TANK]</b> ja klikkaa tankkien sillalle/tielle. BRAVO tekee <b>1.5× lisävahinkoa</b> tankkeihin ja raportoi radiossa kun taistelu alkaa!</p>
          </div>
          <div class="tut-card">
            <div class="tut-card-head"><span class="tut-num">4</span>Tai ammu tykistöllä eteen!</div>
            <p>Valitse <b>[4. FIRE ARTILLERY]</b> (näppäin <b>4</b>) ja klikkaa tielle <b>~160–200 m tankkien ETEEN</b> (kranaatti lentää 10s). Jos haluat tarkistaa etäisyyden, vedä viivaimella <span class="cyan">[3. MEASURE]</span>.</p>
          </div>
        </div>
      ` : `
        <div class="tut-intro">
          <b>GOAL:</b> Enemies are <b>invisible</b>! Heavy <b>TANKS</b> are driving down either the North or South road toward <b>HQ BUNKER</b>, while a fake Decoy Truck drives the other road. Use sensors to find the real tanks and destroy them!
        </div>
        ${diagram}
        <div class="tut-steps">
          <div class="tut-card">
            <div class="tut-card-head"><span class="tut-num">1</span>Cover Both Roads with ALPHA</div>
            <p>Select <span class="cyan">[5. DEPLOY SENSOR]</span> (key <b>5</b>) and click near <b>NORTH BRIDGE</b> and <b>SOUTH BRIDGE</b> (you can queue up to 4 spots at once!). <b>ALPHA</b> drives out and drops them automatically. Press <b>D</b> anytime to drop immediately at ALPHA.</p>
          </div>
          <div class="tut-card">
            <div class="tut-card-head"><span class="tut-num">2</span>Spot the Real Tanks on the Graphs</div>
            <p>Hover any graph row on the right to light up that sensor &amp; its detection circle on the map. <b>BIG SLOW WAVES + RADIO: QUIET</b> = Real Tanks! Ignore the road showing <b>RADIO: LOUD!</b></p>
          </div>
          <div class="tut-card">
            <div class="tut-card-head"><span class="tut-num">3</span>Ambush with BRAVO (Easiest!)</div>
            <p>Select <b>[1. MOVE SQUAD]</b>, click <b>BRAVO [ANTI-TANK]</b>, and click onto the tanks' road/bridge. BRAVO deals <b>1.5× bonus damage</b> to tanks and automatically reports contact in <b>RADIO REPORTS</b>!</p>
          </div>
          <div class="tut-card">
            <div class="tut-card-head"><span class="tut-num">4</span>Or Shell Ahead with Artillery!</div>
            <p>Select <b>[4. FIRE ARTILLERY]</b> (key <b>4</b>) and click <b>~160–200m AHEAD</b> of the tanks along their road (shells take 10s to land). Drag with <span class="cyan">[3. MEASURE]</span> to see exact meters &amp; tank travel time.</p>
          </div>
        </div>
      `;
    }

    if (tab === 'm2') {
      const diagram = `
        <div class="tut-diagram">
          <svg viewBox="0 0 760 210" xmlns="http://www.w3.org/2000/svg">
            <!-- LEFT: OSCILLOSCOPE CLICKING GUIDE -->
            <rect x="2" y="2" width="420" height="206" fill="#050a07" stroke="#2f5e3e"/>
            <text x="12" y="20" fill="#57e0e6" font-family="Courier New" font-size="11" font-weight="bold">${isFi ? 'OSKILLOSKOOPPI: KÄYTÄ MOLEMPIA (t1 + t2)!' : 'OSCILLOSCOPE: USE BOTH (t1 + t2)!'}</text>

            <!-- Row 1: MIC-1 -->
            <line x1="12" y1="54" x2="410" y2="54" stroke="#1f3e2a"/>
            <text x="14" y="42" fill="#4ef28a" font-family="Courier New" font-size="10" font-weight="bold">MIC-1</text>
            <path d="M12,54 L125,54 L132,30 L138,65 L144,48 L152,54 L310,54 L316,42 L322,60 L328,54 L410,54" fill="none" stroke="#4ef28a" stroke-width="1.8"/>

            <!-- Row 2: MIC-2 -->
            <line x1="12" y1="104" x2="410" y2="104" stroke="#1f3e2a"/>
            <text x="14" y="92" fill="#f2b441" font-family="Courier New" font-size="10" font-weight="bold">MIC-2</text>
            <path d="M12,104 L195,104 L202,78 L208,116 L214,98 L222,104 L320,104 L326,93 L332,110 L338,104 L410,104" fill="none" stroke="#f2b441" stroke-width="1.8"/>

            <!-- Row 3: MIC-3 -->
            <line x1="12" y1="154" x2="410" y2="154" stroke="#1f3e2a"/>
            <text x="14" y="142" fill="#57e0e6" font-family="Courier New" font-size="10" font-weight="bold">MIC-3</text>
            <path d="M12,154 L152,154 L159,130 L165,166 L171,148 L179,154 L315,154 L321,143 L327,160 L333,154 L410,154" fill="none" stroke="#57e0e6" stroke-width="1.8"/>

            <!-- t1 Green Caliper on MIC-1 -->
            <line x1="132" y1="26" x2="132" y2="174" stroke="#4ef28a" stroke-width="1.8" stroke-dasharray="4,3"/>
            <circle cx="132" cy="30" r="4" fill="#4ef28a"/>
            <rect x="66" y="25" width="60" height="15" fill="#07100a" stroke="#4ef28a"/>
            <text x="70" y="36" fill="#4ef28a" font-family="Courier New" font-size="9" font-weight="bold">${isFi ? 'VASEN=t1' : 'L-CLICK=t1'}</text>

            <!-- t2 Amber Caliper on MIC-2 -->
            <line x1="202" y1="26" x2="202" y2="174" stroke="#f2b441" stroke-width="1.8" stroke-dasharray="4,3"/>
            <circle cx="202" cy="78" r="4" fill="#f2b441"/>
            <rect x="208" y="69" width="66" height="15" fill="#07100a" stroke="#f2b441"/>
            <text x="212" y="80" fill="#f2b441" font-family="Courier New" font-size="9" font-weight="bold">${isFi ? 'OIKEA=t2' : 'R-CLICK=t2'}</text>

            <!-- Ignore shell impact callout -->
            <rect x="292" y="122" width="122" height="30" fill="rgba(242,84,73,0.14)" stroke="#f25449"/>
            <text x="298" y="135" fill="#ffb5b0" font-family="Courier New" font-size="9" font-weight="bold">${isFi ? '✗ ÄLÄ MITTAA TÄTÄ!' : '✗ IGNORE THIS!'}</text>
            <text x="298" y="147" fill="#ffb5b0" font-family="Courier New" font-size="8.5">${isFi ? 'Kranaatin osuma (+10s)' : 'Shell impact (+10s)'}</text>

            <!-- Bottom rule strip -->
            <rect x="10" y="179" width="404" height="22" fill="#0d1c14" stroke="#4ef28a"/>
            <text x="20" y="194" fill="#e2ffe9" font-family="Courier New" font-size="10" font-weight="bold">${isFi ? '✓ JÄRJESTYKSELLÄ EI OLE VÄLIÄ! (+Δt ja -Δt toimivat)' : '✓ ORDER DOESN\'T MATTER! (+Δt & -Δt BOTH WORK)'}</text>

            <!-- RIGHT: MAP INTERSECTION -->
            <rect x="434" y="2" width="324" height="206" fill="#050a07" stroke="#2f5e3e"/>
            <text x="444" y="20" fill="#4ef28a" font-family="Courier New" font-size="11" font-weight="bold">${isFi ? 'KARTTA: 2 KÄYRÄÄ RISTEÄVÄT = TYKKI!' : 'MAP: 2 CROSSING CURVES = GUN!'}</text>

            <path d="M462,36 Q526,108 640,180" fill="none" stroke="#4ef28a" stroke-width="2.2"/>
            <path d="M462,180 Q526,108 652,42" fill="none" stroke="#57e0e6" stroke-width="2.2" stroke-dasharray="6,4"/>
            <line x1="517" y1="99" x2="535" y2="117" stroke="#f25449" stroke-width="2.6"/>
            <line x1="535" y1="99" x2="517" y2="117" stroke="#f25449" stroke-width="2.6"/>
            <text x="542" y="112" fill="#ffb5b0" font-family="Courier New" font-size="11" font-weight="bold">${isFi ? 'AMMU TÄHÄN!' : 'FIRE HERE!'}</text>

            <rect x="692" y="38" width="10" height="10" fill="#07100a" stroke="#4ef28a" stroke-width="2"/>
            <text x="706" y="47" fill="#4ef28a" font-family="Courier New" font-size="10" font-weight="bold">MIC-1</text>
            <rect x="706" y="102" width="10" height="10" fill="#07100a" stroke="#f2b441" stroke-width="2"/>
            <text x="720" y="111" fill="#f2b441" font-family="Courier New" font-size="10" font-weight="bold">MIC-2</text>
            <rect x="692" y="166" width="10" height="10" fill="#07100a" stroke="#57e0e6" stroke-width="2"/>
            <text x="706" y="175" fill="#57e0e6" font-family="Courier New" font-size="10" font-weight="bold">MIC-3</text>

            <text x="446" y="198" fill="#c2f5d2" font-family="Courier New" font-size="9.5">${isFi ? 'Käyrä 1: MIC-1+MIC-2  |  Käyrä 2: MIC-2+MIC-3' : 'Curve 1: MIC-1+MIC-2  |  Curve 2: MIC-2+MIC-3'}</text>
          </svg>
        </div>`;

      return isFi ? `
        <div class="tut-intro">
          <b>MITEN t1 JA t2 TOIMIVAT?</b> Tarvitset <b>MOLEMMAT</b> (<b>t1</b> ja <b>t2</b>) jokaista käyrää varten, mutta <b>järjestyksellä ei ole mitään väliä!</b> Klikkaa <b>vasemmalla</b> yhden mikrofonin piikkiä (<b>t1</b>) ja <b>oikealla</b> saman laukauksen piikkiä <b>toiselta</b> mikrofonilta (<b>t2</b>) — peli laskee suunnan automaattisesti!
        </div>
        ${diagram}
        <div class="tut-steps">
          <div class="tut-card">
            <div class="tut-card-head"><span class="tut-num">1</span>Levitä 3 mikrofonia KOLMIOON (ei suoraan linjaan!)</div>
            <p>Valitse <span class="cyan">[5. DEPLOY SENSOR]</span> ja lähetä <b>ECHO [MIC SCOUT: 3]</b> pudottamaan 3 mikrofonia <b>leveään kolmioon</b> (pohjoinen, keski-itä, etelä). <span class="red">Älä laita mikkejä suoraan linjaan tykkiä kohti</span> — silloin käyrät eivät risteä tarkasti!</p>
          </div>
          <div class="tut-card">
            <div class="tut-card-head"><span class="tut-num">2</span>Kelaa laukauksen piikit esiin</div>
            <p>Kun radiossa lukee <b>ENEMY GUN FIRED</b>, jokaiseen mikrofoniin tulee terävä piikki. Vedä <b>REWIND</b>-säädintä vasemmalle pysäyttääksesi näkymän. <span class="red">Huom:</span> mittaa <b>ensimmäinen</b> pamaus (tykin laukaus), älä 10 s myöhemmin kuuluvaa kranaatin osumaa!</p>
          </div>
          <div class="tut-card">
            <div class="tut-card-head"><span class="tut-num">3</span>Piirrä 1. käyrä (esim. MIC-1 &amp; MIC-2)</div>
            <p>Klikkaa <b>vasemmalla</b> <b>MIC-1</b>:n piikkiä (vihreä <b>t1</b>) ja <b>oikealla</b> <b>MIC-2</b>:n piikkiä (keltainen <b>t2</b>). Kun sininen katkoviivakäyrä ilmestyy kartalle, paina <b>DRAW CURVE ON MAP</b>!</p>
          </div>
          <div class="tut-card">
            <div class="tut-card-head"><span class="tut-num">4</span>Piirrä 2. käyrä (MIC-2 &amp; MIC-3) &amp; ammu!</div>
            <p>Klikkaa nyt <b>vasemmalla</b> <b>MIC-2</b>:n piikkiä (<b>t1</b>) ja <b>oikealla</b> <b>MIC-3</b>:n piikkiä (<b>t2</b>), ja paina taas <b>DRAW CURVE ON MAP</b>. Kaksi vihreää käyrää risteävät <b>X</b>-kohdassa — valitse <b>[4. FIRE ARTILLERY]</b> ja ammu suoraan risteykseen!</p>
          </div>
        </div>
      ` : `
        <div class="tut-intro">
          <b>HOW DO t1 &amp; t2 WORK?</b> You always use <b>BOTH t1 and t2 together</b> for each curve — and <b>it does NOT matter which one you click first!</b> <b>Left-click</b> a spike on one MIC (<b>t1</b>) and <b>Right-click</b> the same shot on a <b>different</b> MIC (<b>t2</b>). The math automatically bends the curve toward whichever MIC heard the shot first!
        </div>
        ${diagram}
        <div class="tut-steps">
          <div class="tut-card">
            <div class="tut-card-head"><span class="tut-num">1</span>Spread 3 Mics in a WIDE TRIANGLE!</div>
            <p>Select <span class="cyan">[5. DEPLOY SENSOR]</span> and send <b>ECHO [MIC SCOUT: 3]</b> to drop 3 mics in a <b>wide triangle</b> (North, East-Center, South). <span class="red">Avoid a straight line pointing at the gun</span> — wide angles give sharp X crossings!</p>
          </div>
          <div class="tut-card">
            <div class="tut-card-head"><span class="tut-num">2</span>Catch the FIRING Boom (Use REWIND)</div>
            <p>When radio logs <b>ENEMY GUN FIRED</b>, sharp spikes appear on each MIC. Drag <b>REWIND</b> left so the spikes stop scrolling away. <span class="red">Important:</span> click the <b>gun firing</b> spikes — NOT the shell explosion 10 seconds later!</p>
          </div>
          <div class="tut-card">
            <div class="tut-card-head"><span class="tut-num">3</span>Draw Curve #1 (e.g. MIC-1 &amp; MIC-2)</div>
            <p><b>Left-click</b> the peak on <b>MIC-1</b> (sets green <b>t1</b>), then <b>Right-click</b> the matching peak on <b>MIC-2</b> (sets amber <b>t2</b>). You'll see a dashed blue curve on the map — click <b>DRAW CURVE ON MAP</b> to lock it in!</p>
          </div>
          <div class="tut-card">
            <div class="tut-card-head"><span class="tut-num">4</span>Draw Curve #2 (MIC-2 &amp; MIC-3) &amp; Fire!</div>
            <p>Now <b>Left-click</b> <b>MIC-2</b>'s peak (<b>t1</b>) and <b>Right-click</b> <b>MIC-3</b>'s peak (<b>t2</b>), then click <b>DRAW CURVE ON MAP</b> again. Where the two green curves cross (<b>X</b>) is the hidden gun — fire <b>[4. FIRE ARTILLERY]</b> right on the X!</p>
          </div>
        </div>
      `;
    }

    if (tab === 'm3') {
      const diagram = `
        <div class="tut-diagram">
          <svg viewBox="0 0 760 124" xmlns="http://www.w3.org/2000/svg">
            <rect x="2" y="2" width="756" height="120" fill="#060c08" stroke="#2f5e3e"/>
            <rect x="16" y="18" width="350" height="88" fill="#0c1610" stroke="#7ef5b4"/>
            <text x="28" y="40" fill="#7ef5b4" font-family="Courier New" font-size="12" font-weight="bold">${isFi ? 'ALPHA [SENS: 2] → 1 AITO TANKKI' : 'ALPHA [SENS: 2] → 1 REAL TANK'}</text>
            <text x="28" y="61" fill="#c2f5d2" font-family="Courier New" font-size="10.5">${isFi ? '• 2 tiesensoria → suodata ONLY SENSORS' : '• 2 road sensors → filter ONLY SENSORS'}</text>
            <text x="28" y="79" fill="#4ef28a" font-family="Courier New" font-size="10.5">${isFi ? '• Tuhoa tankki BRAVO [ANTI-TANK]illa!' : '• Destroy the Tank with BRAVO [ANTI-TANK]!'}</text>
            <text x="28" y="96" fill="#f2b441" font-family="Courier New" font-size="10">${isFi ? '• Säästä 3 tykistökranaattia tykille!' : '• Save your 3 shells for the hidden gun!'}</text>

            <rect x="394" y="18" width="350" height="88" fill="#0c1610" stroke="#57e0e6"/>
            <text x="406" y="40" fill="#57e0e6" font-family="Courier New" font-size="12" font-weight="bold">${isFi ? 'ECHO [MIC: 3] → PIILOTETTU TYKISTÖ' : 'ECHO [MIC: 3] → HIDDEN ARTILLERY'}</text>
            <text x="406" y="61" fill="#c2f5d2" font-family="Courier New" font-size="10.5">${isFi ? '• 3 mikkiä LEVEÄÄN KOLMIOON [T]' : '• Drop 3 MICs in a WIDE TRIANGLE [T]'}</text>
            <text x="406" y="79" fill="#57e0e6" font-family="Courier New" font-size="10.5">${isFi ? '• Suodata ONLY MICS + FREEZE + ZOOM' : '• Filter ONLY MICS + FREEZE + ZOOM'}</text>
            <text x="406" y="96" fill="#ffb5b0" font-family="Courier New" font-size="10">${isFi ? '• Risteä 2 käyrää (t1+t2) & ammu X:ään!' : '• Cross 2 curves (t1+t2) & shell the X!'}</text>
          </svg>
        </div>`;

      return isFi ? `
        <div class="tut-intro">
          <b>TEHTÄVÄ 3 — BORDER BREACH (CHAPTER 1 FINAALI):</b> Yhdistää Tehtävät 1 ja 2! Vastassasi on <b>1 aito tankki</b> + <b>1 piilotettu tykistö</b> + <b>1 harhautuspartio</b>. Käytössäsi on molemmat tiedustelijat: <b>ALPHA [SENS: 2]</b> ja <b>ECHO [MIC: 3]</b>!
        </div>
        ${diagram}
        <div class="tut-steps">
          <div class="tut-card">
            <div class="tut-card-head"><span class="tut-num">1</span>Lähetä molemmat tiedustelijat [T]</div>
            <p>Vaihda tiedustelijaa napilla <span class="cyan">SCOUT: [SENS (2) | MIC (3)]</span> (näppäin <b>T</b>). Lähetä <b>ALPHA</b> pudottamaan 2 tiesensoria silloille ja <b>ECHO</b> pudottamaan 3 mikkiä <b>leveään kolmioon</b> (ei suoraan linjaan)!</p>
          </div>
          <div class="tut-card">
            <div class="tut-card-head"><span class="tut-num">2</span>Suodata oskilloskooppi</div>
            <p>Klikkaa käyrien alla olevaa <b>BOTH / ONLY MICS / ONLY SENSORS</b> -nappia nähdäksesi selkeästi joko pelkät tiesensorit tai pelkät mikrofonit!</p>
          </div>
          <div class="tut-card">
            <div class="tut-card-head"><span class="tut-num">3</span>Tuhoa tankki BRAVOlla</div>
            <p>Siirrä <b>BRAVO [ANTI-TANK]</b> oikean tankin tielle (<b>iso hidas aalto + RADIO: QUIET</b>). Näin säästät kaikki <b>3 tykistökranaattia</b> piilotetun tykin tuhoamiseen!</p>
          </div>
          <div class="tut-card">
            <div class="tut-card-head"><span class="tut-num">4</span>Paikanna &amp; tuhoa piilotykki!</div>
            <p>Vaihda suodatin tilaan <b>ONLY MICS</b>, pysäytä aallot (<b>SPACE</b>), zoomaa rullalla, mittaa <b>t1 + t2</b> kahdella parilla ja ammu kahden vihreän käyrän risteykseen (<b>X</b>)!</p>
          </div>
        </div>
      ` : `
        <div class="tut-intro">
          <b>MISSION 3 — BORDER BREACH (CHAPTER 1 FINALE):</b> Combines Missions 1 &amp; 2! You face <b>1 real Tank</b> + <b>1 hidden Artillery gun</b> + <b>1 Decoy Scout</b>. You command both Scouts: <b>ALPHA [SENS: 2]</b> and <b>ECHO [MIC: 3]</b>!
        </div>
        ${diagram}
        <div class="tut-steps">
          <div class="tut-card">
            <div class="tut-card-head"><span class="tut-num">1</span>Deploy Both Scouts [T]</div>
            <p>Switch Scouts with <span class="cyan">SCOUT: [SENS (2) | MIC (3)]</span> (key <b>T</b>). Send <b>ALPHA</b> to drop 2 road sensors near the bridges and <b>ECHO</b> to drop 3 MICs in a <b>wide triangle</b> (never a straight line)!</p>
          </div>
          <div class="tut-card">
            <div class="tut-card-head"><span class="tut-num">2</span>Filter Your Graphs</div>
            <p>Click the <b>BOTH / ONLY MICS / ONLY SENSORS</b> button beneath the oscilloscope so you can view only road sensors or only microphones without clutter!</p>
          </div>
          <div class="tut-card">
            <div class="tut-card-head"><span class="tut-num">3</span>Stop the Tank with BRAVO</div>
            <p>Send <b>BRAVO [ANTI-TANK]</b> onto the real tank's road (<b>BIG SLOW WAVE + RADIO: QUIET</b>) to destroy it directly — saving all <b>3 precision shells</b> for the hidden Artillery!</p>
          </div>
          <div class="tut-card">
            <div class="tut-card-head"><span class="tut-num">4</span>Triangulate &amp; Shell the Gun!</div>
            <p>Switch the graph filter to <b>ONLY MICS</b>, freeze waves (<b>SPACE</b>), zoom in, measure <b>t1 + t2</b> on two pairs to cross 2 green curves, and fire artillery right on the <b>X</b>!</p>
          </div>
        </div>
      `;
    }

    // Tab: ctrl (Tools, Units, Hotkeys)
    return isFi ? `
      <div class="tut-intro">
        <b>OHJAUS, TYÖKALUT &amp; YKSIKÖT:</b> Kaikki komennot toimivat hiirellä sekä pikanäppäimillä <b>1–5</b>, <b>D</b>, <b>T</b>, <b>Space</b> ja <b>H</b>.
      </div>
      <table class="tut-table">
        <thead>
          <tr><th>Työkalu / Näppäin</th><th>Toiminto</th></tr>
        </thead>
        <tbody>
          <tr><td><b>1. MOVE SQUAD</b> [1]</td><td>Klikkaa omaa ryhmää (<b>ALPHA</b> tai <b>BRAVO</b>) valitaksesi sen, ja klikkaa karttaa siirtääksesi sen. ALPHAn käsin siirtäminen tyhjentää sen sensorijonon.</td></tr>
          <tr><td><b>2. MARK MAP</b> [2]</td><td>Laita kartalle <b>nimetty ja värikoodattu X-merkki</b> (esim. <i>TANKS</i>, <i>GUN?</i>). Klikkaa olemassa olevaa merkkiä muokataksesi sitä, tai <b>oikea klikki</b> poistaa sen.</td></tr>
          <tr><td><b>3. MEASURE</b> [3]</td><td>Vedä hiirellä kahden pisteen välille: näyttää tarkan matkan <b>metreinä</b> sekä kuinka kauan tankeilta menee matkaan sekunteina.</td></tr>
          <tr><td><b>4. FIRE ARTILLERY</b> [4]</td><td>Ampuu tarkan kranaatin (<b>10s lentoaika</b>, pieni osuma-alue, max <b>3 kranaattia</b>). Lähellä olevat omat ryhmät antavat radiossa tulenjohtokorjauksen.</td></tr>
          <tr><td><span class="cyan">5. DEPLOY SENSOR</span> [5]</td><td>Lähettää <b>ALPHA (SCOUT)</b> -ryhmän laskemaan sensorin tai mikin klikattuun kohtaan (voit jonottaa useita!). Tehtävässä 3 vaihda <b>SEIS / MIC</b> näppäimellä <b>[T]</b>.</td></tr>
          <tr><td><b>[D]</b>-näppäin</td><td>Pudottaa sensorin/mikin <b>välittömästi</b> ALPHAn nykyiseen sijaintiin (toimii myös kesken liikkeen!).</td></tr>
          <tr><td><span class="cyan">[SPACE] / FREEZE, ZOOM &amp; FILTER</span></td><td>Pysäyttää oskilloskoopin aallot (<b>FREEZE</b>), lähentää (<b>+ / −</b> tai <b>hiiren rulla</b> jopa <b>12×</b>) ja suodattaa näkymän (<b>BOTH / ONLY MICS / ONLY SENSORS</b>).</td></tr>
          <tr><td><b>[H]</b>-näppäin</td><td>Avaa/sulkee tämän kenttäoppaan (peli pysähtyy siksi aikaa).</td></tr>
        </tbody>
      </table>
      <table class="tut-table">
        <thead>
          <tr><th>Yksikkötyyppi</th><th>Rooli &amp; Ominaisuudet</th></tr>
        </thead>
        <tbody>
          <tr><td><span class="cyan">ALPHA [SENS SCOUT]</span></td><td>Nopea tiedustelija (nopeus 64, 90 HP). <b>Kantaa 2 seismistä tiesensoria (SEIS)</b> tankkien havaitsemiseen.</td></tr>
          <tr><td><span class="cyan">ECHO [MIC SCOUT]</span></td><td>Nopea tiedustelija (nopeus 64, 90 HP). <b>Kantaa 3 äänimikrofonia (MIC)</b> piilotetun tykistön kolmiomittaukseen.</td></tr>
          <tr><td><b>BRAVO [ANTI-TANK]</b></td><td>Raskas panssarintorjuntaryhmä (nopeus 24, 170 HP). <b>Tuhoaa tankit suoraan ilman tykistöä</b> (1.5× lisävahinko tankkeihin).</td></tr>
        </tbody>
      </table>
    ` : `
      <div class="tut-intro">
        <b>CONTROLS, TOOLS &amp; UNITS:</b> Every tool works by clicking or hotkeys <b>1–5</b>, <b>D</b>, <b>T</b>, <b>Space</b>, and <b>H</b>.
      </div>
      <table class="tut-table">
        <thead>
          <tr><th>Tool / Key</th><th>What It Does</th></tr>
        </thead>
        <tbody>
          <tr><td><b>1. MOVE SQUAD</b> [1]</td><td>Click a friendly squad (<b>ALPHA</b> or <b>BRAVO</b>) to select it, then click anywhere to move. Moving ALPHA manually clears any pending sensor deploy queue.</td></tr>
          <tr><td><b>2. MARK MAP</b> [2]</td><td>Place a <b>named &amp; color-coded X marker</b> (e.g. <i>TANKS</i>, <i>GUN?</i>) with quick tags. Click an existing marker to rename it, or <b>right-click</b> to erase it.</td></tr>
          <tr><td><b>3. MEASURE</b> [3]</td><td>Click and drag between two points to see exact distance in <b>meters</b> and tank travel time in seconds.</td></tr>
          <tr><td><b>4. FIRE ARTILLERY</b> [4]</td><td>Fires a precision shell (<b>10s flight time</b>, tight blast radius, max <b>3 shells</b>). Nearby friendly squads report miss direction/distance in <b>RADIO REPORTS</b>!</td></tr>
          <tr><td><span class="cyan">5. DEPLOY SENSOR</span> [5]</td><td>Orders <b>ALPHA (SCOUT)</b> to deploy a sensor or mic at the clicked spot (queue multiple drops!). In Mission 3, toggle <b>SEIS / MIC</b> with <b>[T]</b>.</td></tr>
          <tr><td><b>[D]</b> Key</td><td>Drops a sensor/mic <b>immediately</b> at ALPHA's current position (even while moving!).</td></tr>
          <tr><td><span class="cyan">[SPACE] / FREEZE, ZOOM &amp; FILTER</span></td><td>Freezes the oscilloscope waves (<b>FREEZE</b>), zooms in up to <b>12×</b> (<b>+ / −</b> or <b>Mouse Wheel</b>), and filters graphs (<b>BOTH / ONLY MICS / ONLY SENSORS</b>).</td></tr>
          <tr><td><b>[H]</b> Key</td><td>Opens/closes this Field Manual (pauses simulation while open).</td></tr>
        </tbody>
      </table>
      <table class="tut-table">
        <thead>
          <tr><th>Squad</th><th>Role &amp; Stats</th></tr>
        </thead>
        <tbody>
          <tr><td><span class="cyan">ALPHA [SENS SCOUT]</span></td><td>Fast Recon (speed 64, 90 HP). <b>Carries 2 seismic road sensors (SEIS)</b> for spotting moving tanks.</td></tr>
          <tr><td><span class="cyan">ECHO [MIC SCOUT]</span></td><td>Fast Recon (speed 64, 90 HP). <b>Carries 3 acoustic microphones (MIC)</b> for triangulating hidden artillery.</td></tr>
          <tr><td><b>BRAVO [ANTI-TANK]</b></td><td>Heavy Anti-Tank (speed 24, 170 HP). <b>Destroys enemy tanks directly without artillery</b> (1.5× bonus damage vs tanks).</td></tr>
        </tbody>
      </table>
    `;
  }

  function getCoachSteps(missionId, lang) {
    const isFi = lang === 'fi';
    if (missionId === 0) {
      return [
        {
          title: isFi ? 'Lähetä ALPHA asettamaan sensorit' : 'Send ALPHA to Deploy Sensors',
          body: isFi
            ? 'Valitse <span class="coach-key">5. DEPLOY SENSOR</span> ja klikkaa kartalta ainakin <b>2 paikkaa</b> (esim. pohjoisen ja eteläisen sillan lähelle). Voit klikata vaikka kaikki <b>4 sensoria</b> jonoon kerralla!'
            : 'Select <span class="coach-key">5. DEPLOY SENSOR</span> and click at least <b>2 spots</b> on the map (e.g. near North &amp; South bridges). You can queue all <b>4 sensors</b> at once!',
          highlights: ['[data-tool="deploy"]'],
          done: () => (state.sensors.length + totalQueuedDeploys()) >= 2
        },
        {
          title: isFi ? 'Odota että ALPHA pudottaa sensorit' : 'Wait for ALPHA to Drop Sensors',
          body: isFi
            ? 'Seuraa kartalla kun <b>ALPHA</b> ajaa pisteisiin ja laskee sensorit (<span class="coach-key">S-1</span>, <span class="coach-key">S-2</span>...). Vinkki: painamalla <span class="coach-key">D</span> pudotat sensorin heti ALPHAn kohdalle.'
            : 'Watch <b>ALPHA</b> drive to your waypoints and drop sensors (<span class="coach-key">S-1</span>, <span class="coach-key">S-2</span>...). Tip: press <span class="coach-key">D</span> to drop immediately at ALPHA.',
          highlights: ['#sensors-val'],
          done: () => state.sensors.length >= 2
        },
        {
          title: isFi ? 'Tunnista oikeat tankit käyristä!' : 'Identify the Real Tanks on the Graphs!',
          body: isFi
            ? 'Vie hiiri oikean reunan käyrien päälle nähdäksesi sensorit kartalla. <b>ISO HIDAS AALTO + RADIO: QUIET</b> = oikeat tankit! <b>PIENI NOPEA VÄRINÄ + RADIO: LOUD!</b> = harhautusrekka.'
            : 'Hover over the sensor graphs on the right to light them up on the map. <b>BIG SLOW WAVES + RADIO: QUIET</b> = real tanks! <b>SMALL FAST RIPPLES + RADIO: LOUD!</b> = decoy truck.',
          highlights: ['#scope-panel'],
          done: () => state.tutFlags.hoveredScope && state.sensors.length >= 2
        },
        {
          title: isFi ? 'Valmistele torjunta: BRAVO tai mittaus' : 'Prepare Intercept: BRAVO or Measure',
          body: isFi
            ? 'Voit joko siirtää <b>BRAVO [ANTI-TANK]</b> -ryhmän tankkien tielle (<span class="coach-key">1. MOVE SQUAD</span>) TAI mitata etäisyyden <span class="coach-key">3. MEASURE</span>-työkalulla (tankit liikkuvat <b>160 m / 10 s</b>).'
            : 'Either move <b>BRAVO [ANTI-TANK]</b> onto the tanks\' road (<span class="coach-key">1. MOVE SQUAD</span>) OR drag <span class="coach-key">3. MEASURE</span> to gauge lead distance (tanks move <b>160m per 10s</b>).',
          highlights: ['[data-tool="move"]', '[data-tool="measure"]'],
          done: () => state.tutFlags.movedBravo || state.tutFlags.usedMeasure || state.activeTool === 'arty'
        },
        {
          title: isFi ? 'Ammu tykistöllä tankkien ETEEN!' : 'Fire Artillery AHEAD of the Tanks!',
          body: isFi
            ? 'Valitse <span class="coach-key">4. FIRE ARTILLERY</span> (näppäin <b>4</b>) ja klikkaa tielle <b>~160–200 m tankkien ETEEN</b> (lento kestää 10s). Seuraa <b>RADIO REPORTS</b> -lokia osumien varalta!'
            : 'Select <span class="coach-key">4. FIRE ARTILLERY</span> (key <b>4</b>) and click <b>~160–200m AHEAD</b> of the tanks along their road (10s flight). Watch <b>RADIO REPORTS</b> for hit/spotter feedback!',
          highlights: ['[data-tool="arty"]'],
          done: () => state.tutFlags.firedArty || state.friendlies.some(u => u.inCombat)
        },
        {
          title: isFi ? 'Tuhoa tankit ennen HQ-bunkkeria!' : 'Destroy the Tanks Before HQ Bunker!',
          body: isFi
            ? 'Hienoa! Jatka tankkien seuraamista sensoreilla ja tuhoa ne tykistöllä tai BRAVOlla ennen kuin ne saavuttavat <b>HQ BUNKER</b>in. (Jos haluat tarkistaa tilanteen, <b>SHOW ENEMIES</b> paljastaa kartan.)'
            : 'Great work! Keep tracking the seismic waves and finish off the tanks with artillery or BRAVO before they reach <b>HQ BUNKER</b>. (Use <b>SHOW ENEMIES</b> anytime to inspect ground truth.)',
          highlights: [],
          done: () => state.ended
        }
      ];
    }

    // Mission 2: Hidden Gun
    return [
      {
        title: isFi ? 'Levitä vähintään 3 mikrofonia laajalle' : 'Spread at Least 3 Microphones Wide',
        body: isFi
          ? 'Valitse <span class="coach-key">5. DEPLOY SENSOR</span> ja klikkaa <b>3–4 pistettä leveälle alueelle</b> (esim. pohjoinen, keski, etelä) joen itäpuolelle. ALPHA laskee mikrofonit (<span class="coach-key">MIC-1..3</span>).'
          : 'Select <span class="coach-key">5. DEPLOY SENSOR</span> and click <b>3–4 widely spaced spots</b> (e.g. North, Center, South) east of the river so ALPHA deploys <span class="coach-key">MIC-1..3</span>.',
        highlights: ['[data-tool="deploy"]'],
        done: () => state.sensors.length >= 3
      },
      {
        title: isFi ? 'Nappaa vihollistykin laukaus (käytä REWINDiä)' : 'Capture an Enemy Shot (Use REWIND)',
        body: isFi
          ? 'Odota että vihollistykki ampuu (näkyy piikkeinä MIC-käyrillä). Vedä <b>REWIND</b>-säädintä vasemmalle kelataksesi nauhaa, niin näet piikit selvästi paikallaan!'
          : 'Wait for the enemy gun to fire (sharp spikes appear on each MIC). Drag the <b>REWIND</b> slider left to freeze/scroll back to the spikes cleanly!',
        highlights: ['#scope-panel', '#tape-slider'],
        done: () => state.enemySalvoCount >= 1 && state.sensors.length >= 3
      },
      {
        title: isFi ? 'Mittaa Δt käyttämällä MOLEMPIA: t1 + t2' : 'Measure Δt Using BOTH t1 + t2',
        body: isFi
          ? 'Klikkaa <b>vasemmalla</b> yhden mikrofonin laukauspiikkiä (<b>t1</b>) JA <b>oikealla</b> saman laukauksen piikkiä <b>toiselta</b> mikrofonilta (<b>t2</b>) — <b>järjestyksellä ei ole väliä!</b> (Älä klikkaa 10s myöhemmin tulevaa osumapiikkiä.)'
          : '<b>Left-click</b> a firing spike on one MIC (<b>t1</b>) AND <b>Right-click</b> the same shot on a <b>different</b> MIC (<b>t2</b>) — <b>order doesn\'t matter!</b> (Ignore the shell impact spike 10s later.)',
        highlights: ['#scope-canvas'],
        done: () => state.caliperT1 !== null && state.caliperT2 !== null && state.tdoaA && state.tdoaB && state.tdoaA !== state.tdoaB
      },
      {
        title: isFi ? 'Lukitse 1. äänikäyrä kartalle' : 'Lock Curve #1 onto the Map',
        body: isFi
          ? 'Kartalle ilmestyi sininen katkoviiva (mahdollinen tykin linja). Klikkaa ylhäältä <span class="coach-key">DRAW CURVE ON MAP</span> lukitaksesi 1. vihreän käyrän!'
          : 'A dashed blue preview line is now on the map. Click <span class="coach-key">DRAW CURVE ON MAP</span> above the map to lock in your 1st green curve!',
        highlights: ['#btn-tdoa-commit'],
        done: () => state.marks.filter(m => m.type === 'tdoa').length >= 1
      },
      {
        title: isFi ? 'Piirrä 2. käyrä ERI MIC-parilla!' : 'Draw Curve #2 with a DIFFERENT MIC Pair!',
        body: isFi
          ? 'Toista sama <b>toisella parilla</b> (esim. vasen klikki <b>MIC-2</b> + oikea klikki <b>MIC-3</b>) ja paina <span class="coach-key">DRAW CURVE ON MAP</span>. Kaksi vihreää käyrää risteävät suoraan tykin kohdalla!'
          : 'Repeat on a <b>different pair</b> (e.g. L-click <b>MIC-2</b> + R-click <b>MIC-3</b>) and click <span class="coach-key">DRAW CURVE ON MAP</span>. Where the two green curves cross (<b>X</b>) is the gun!',
        highlights: ['#scope-canvas', '#btn-tdoa-commit'],
        done: () => state.marks.filter(m => m.type === 'tdoa').length >= 2
      },
      {
        title: isFi ? 'Tuhoa piilotykki risteyksestä!' : 'Shell the Intersection (X)!',
        body: isFi
          ? 'Valitse <span class="coach-key">4. FIRE ARTILLERY</span> (näppäin <b>4</b>) ja ammu suoraan kahden vihreän käyrän <b>risteyskohtaan</b>! Tykki ei liiku — suora osuma tuhoaa sen.'
          : 'Select <span class="coach-key">4. FIRE ARTILLERY</span> (key <b>4</b>) and fire directly at the <b>intersection</b> of your two green curves! The gun is stationary — one direct hit destroys it.',
        highlights: ['[data-tool="arty"]'],
        done: () => state.ended
      }
    ];
  }

  // Separate Mission 3 Guided Coach Steps helper
  function getMission3CoachSteps(lang) {
    const isFi = lang === 'fi';
    return [
      {
        title: isFi ? 'Aseta SEIS-sensorit ja/tai MIC-mikrofonit!' : 'Deploy SEIS Sensors & MICs!',
        body: isFi
          ? 'Valitse <span class="coach-key">5. DEPLOY SENSOR</span> ja vaihda <b>DROP: [SEIS | MIC]</b> (näppäin <b>T</b>): laske <b>SEIS</b> teille tankkia varten ja <b>3 MIC</b>iä laajalle piilotykkiä varten!'
          : 'Use <span class="coach-key">5. DEPLOY SENSOR</span> and toggle <b>DROP: [SEIS | MIC]</b> (key <b>T</b>): drop <b>SEIS</b> on roads for the Tank and <b>3 MICs</b> wide apart for the hidden Artillery!',
        highlights: ['[data-tool="deploy"]', '#sensor-type-wrap'],
        done: () => state.sensors.length >= 2 || getAliveScouts().length === 0
      },
      {
        title: isFi ? 'Pysäytä tankki BRAVO [ANTI-TANK]illa!' : 'Stop the Tank with BRAVO [ANTI-TANK]!',
        body: isFi
          ? 'Katso <b>ONLY SENSORS</b> -suodattimella kumpi tie näyttää <b>ison hitaan aallon + RADIO: QUIET</b>. Siirrä <b>BRAVO [ANTI-TANK]</b> sille tielle (<span class="coach-key">1. MOVE SQUAD</span>) tuhoamaan tankki ilman tykistöä!'
          : 'Switch graph filter to <b>ONLY SENSORS</b> to find <b>BIG SLOW WAVES + RADIO: QUIET</b>. Move <b>BRAVO [ANTI-TANK]</b> onto that road (<span class="coach-key">1. MOVE SQUAD</span>) to destroy the Tank without artillery!',
        highlights: ['[data-tool="move"]', '#btn-scope-filter'],
        done: () => state.tutFlags.movedBravo || !state.enemies.some(e => e.alive && e.type === 'TANKS')
      },
      {
        title: isFi ? 'Paikanna piilotykki MIC-käyrillä (ONLY MICS)' : 'Triangulate the Hidden Artillery (ONLY MICS)',
        body: isFi
          ? 'Klikkaa suodatin tilaan <b>ONLY MICS</b>, pysäytä aallot (<span class="coach-key">SPACE</span>) ja zoomaa rullalla. Klikkaa <b>vasen (t1) + oikea (t2)</b> kahdella eri MIC-parilla → <b>DRAW CURVE ON MAP</b> kahdesti!'
          : 'Click the filter to <b>ONLY MICS</b>, freeze waves (<span class="coach-key">SPACE</span>) &amp; wheel-zoom. Click <b>L-click (t1) + R-click (t2)</b> on 2 MIC pairs → <b>DRAW CURVE ON MAP</b> twice!',
        highlights: ['#btn-scope-filter', '#btn-tdoa-commit'],
        done: () => state.marks.filter(m => m.type === 'tdoa').length >= 2 || !state.enemies.some(e => e.alive && e.isBattery)
      },
      {
        title: isFi ? 'Tuhoa sekä tankki että piilotykki!' : 'Destroy BOTH the Tank and Hidden Artillery!',
        body: isFi
          ? 'Ammu risteykseen <span class="coach-key">4. FIRE ARTILLERY</span>lla ja viimeistele tankki <b>ANTI-TANK</b>illa — molempien tuhoaminen voittaa Chapter 1:n!'
          : 'Fire <span class="coach-key">4. FIRE ARTILLERY</span> on the crossed curves and finish the Tank with <b>ANTI-TANK</b> — destroying both clears Chapter 1!',
        highlights: ['[data-tool="arty"]'],
        done: () => state.ended
      }
    ];
  }

  function clearTutHighlights() {
    document.querySelectorAll('.tut-highlight').forEach(el => el.classList.remove('tut-highlight'));
  }

  function renderTutorialModal() {
    const ui = TUT_UI[state.tutLang];
    document.getElementById('tut-modal-title').textContent = ui.modalTitle;
    document.getElementById('tab-m1').textContent = ui.tabM1;
    document.getElementById('tab-m2').textContent = ui.tabM2;
    document.getElementById('tab-m3').textContent = ui.tabM3;
    document.getElementById('tab-ctrl').textContent = ui.tabCtrl;
    document.getElementById('tut-footer-note').textContent = ui.footerNote;
    document.getElementById('btn-tut-play-plain').textContent = ui.btnPlain;
    document.getElementById('btn-tut-start-guide').textContent = ui.btnStart;
    document.getElementById('btn-lang-fi').classList.toggle('active', state.tutLang === 'fi');
    document.getElementById('btn-lang-en').classList.toggle('active', state.tutLang === 'en');
    document.querySelectorAll('.tut-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === state.tutTab));
    document.getElementById('tut-content').innerHTML = getManualHtml(state.tutLang, state.tutTab);
  }

  function openTutorialModal(tab) {
    if (tab) state.tutTab = tab;
    state.paused = true;
    clearTutHighlights();
    renderTutorialModal();
    document.getElementById('tutorial-modal').classList.remove('hidden');
  }

  function closeTutorialModal(enableCoach) {
    document.getElementById('tutorial-modal').classList.add('hidden');
    state.coachActive = !!enableCoach;
    state.paused = !!state.menuOpen;
    if (state.coachActive && !state.menuOpen) {
      renderCoach();
    } else {
      document.getElementById('tutorial-coach').classList.add('hidden');
      clearTutHighlights();
    }
    resizeCanvases();
    music.startIfEnabled();
  }

  function renderCoach() {
    const el = document.getElementById('tutorial-coach');
    if (!state.coachActive || state.ended || state.menuOpen) {
      el.classList.add('hidden');
      clearTutHighlights();
      return;
    }
    const steps = state.missionId === 2
      ? getMission3CoachSteps(state.tutLang)
      : getCoachSteps(state.missionId, state.tutLang);
    state.coachStep = clamp(state.coachStep, 0, steps.length - 1);
    const cur = steps[state.coachStep];
    const ui = TUT_UI[state.tutLang];

    const wasHidden = el.classList.contains('hidden');
    el.classList.remove('hidden');
    document.getElementById('coach-step-badge').textContent = `${ui.stepPrefix} ${state.coachStep + 1}/${steps.length}`;
    document.getElementById('coach-title').textContent = cur.title;
    document.getElementById('coach-body').innerHTML = cur.body;
    document.getElementById('btn-coach-prev').disabled = state.coachStep === 0;
    document.getElementById('btn-coach-next').textContent = state.coachStep === steps.length - 1 ? ui.doneBtn : ui.nextBtn;
    document.getElementById('btn-coach-manual').textContent = ui.manualBtn;
    document.getElementById('btn-coach-close').textContent = ui.hideBtn;

    clearTutHighlights();
    if (!state.paused && cur.highlights) {
      for (const sel of cur.highlights) {
        const target = document.querySelector(sel);
        if (target) target.classList.add('tut-highlight');
      }
    }
    if (wasHidden) resizeCanvases();
  }

  function checkCoachProgress() {
    if (!state.coachActive || state.paused || state.ended || state.menuOpen) return;
    const steps = state.missionId === 2
      ? getMission3CoachSteps(state.tutLang)
      : getCoachSteps(state.missionId, state.tutLang);
    const cur = steps[state.coachStep];
    if (cur && state.coachStep < steps.length - 1 && cur.done()) {
      state.coachStep++;
      sfx.click(1080);
      renderCoach();
    }
  }

  // Tutorial UI Event Listeners
  document.getElementById('btn-tutorial').addEventListener('click', () => {
    openTutorialModal(missionTabForId(state.missionId));
    sfx.click(780);
  });
  document.getElementById('btn-lang-fi').addEventListener('click', () => {
    state.tutLang = 'fi';
    renderTutorialModal();
    if (state.menuOpen) renderMissionMenu();
    if (state.coachActive) renderCoach();
    sfx.click(720);
  });
  document.getElementById('btn-lang-en').addEventListener('click', () => {
    state.tutLang = 'en';
    renderTutorialModal();
    if (state.menuOpen) renderMissionMenu();
    if (state.coachActive) renderCoach();
    sfx.click(720);
  });
  document.querySelectorAll('.tut-tab').forEach(b => b.addEventListener('click', () => {
    state.tutTab = b.dataset.tab;
    renderTutorialModal();
    sfx.click(740);
  }));
  document.getElementById('btn-tut-start-guide').addEventListener('click', () => {
    const tabMission = state.tutTab === 'm1' ? 0 : state.tutTab === 'm2' ? 1 : state.tutTab === 'm3' ? 2 : state.missionId;
    if (state.menuOpen) {
      // Launching straight from Tutorial while Mission Menu was open
      state.menuOpen = false;
      document.getElementById('mission-menu').classList.add('hidden');
      state.hasStartedMission = true;
      state.coachActive = true;
      loadMission(tabMission);
      closeTutorialModal(true);
    } else {
      const switching = tabMission !== state.missionId;
      if (switching) loadMission(tabMission);
      if (!switching && !state.coachActive) state.coachStep = 0;
      closeTutorialModal(true);
    }
    sfx.click(920);
  });
  document.getElementById('btn-tut-play-plain').addEventListener('click', () => {
    closeTutorialModal(false);
    sfx.click(680);
  });
  document.getElementById('btn-coach-lang').addEventListener('click', () => {
    state.tutLang = state.tutLang === 'fi' ? 'en' : 'fi';
    renderCoach();
    sfx.click(720);
  });
  document.getElementById('btn-coach-prev').addEventListener('click', () => {
    if (state.coachStep > 0) { state.coachStep--; renderCoach(); sfx.click(620); }
  });
  document.getElementById('btn-coach-next').addEventListener('click', () => {
    const steps = state.missionId === 2
      ? getMission3CoachSteps(state.tutLang)
      : getCoachSteps(state.missionId, state.tutLang);
    if (state.coachStep < steps.length - 1) {
      state.coachStep++;
      renderCoach();
      sfx.click(860);
    } else {
      state.coachActive = false;
      renderCoach();
      resizeCanvases();
      sfx.click(720);
    }
  });
  document.getElementById('btn-coach-manual').addEventListener('click', () => {
    openTutorialModal(missionTabForId(state.missionId));
    sfx.click(760);
  });
  document.getElementById('btn-coach-close').addEventListener('click', () => {
    state.coachActive = false;
    renderCoach();
    resizeCanvases();
    sfx.click(520);
  });

  // =========================================================================
  // NAMED MAP MARKINGS POPOVER
  // =========================================================================
  const markPopover = document.getElementById('mark-popover');
  const markLabelInput = document.getElementById('mark-label-input');

  function setMarkPopoverColor(col) {
    if (state.pendingMark) state.pendingMark.color = col;
    markPopover.style.borderColor = col;
    document.querySelectorAll('#mark-colors .color-dot').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.color === col);
    });
  }

  function openMarkPopover(wx, wy, existingMark) {
    const color = existingMark ? (existingMark.color || '#f2b441') : '#f2b441';
    state.pendingMark = { x: wx, y: wy, editMark: existingMark || null, color };

    const sp = w2s(wx, wy);
    const mc = document.getElementById('map-container');
    const popW = 240, popH = 148;
    const left = clamp(sp.x + 14, 10, Math.max(10, mc.clientWidth - popW - 10));
    const top = clamp(sp.y - 24, 10, Math.max(10, mc.clientHeight - popH - 10));

    markPopover.style.left = `${left}px`;
    markPopover.style.top = `${top}px`;
    document.getElementById('mark-pop-title').textContent = existingMark
      ? `RENAME MARKER @${worldToGrid(wx, wy)}`
      : `NAME MARKER @${worldToGrid(wx, wy)}`;
    document.getElementById('btn-mark-delete').classList.toggle('hidden', !existingMark);

    markLabelInput.value = existingMark ? (existingMark.name || '') : '';
    setMarkPopoverColor(color);
    markPopover.classList.remove('hidden');

    // Focus input on next tick so mousedown doesn't blur it
    requestAnimationFrame(() => {
      markLabelInput.focus();
      markLabelInput.select();
    });
  }

  function closeMarkPopover() {
    state.pendingMark = null;
    if (markPopover) markPopover.classList.add('hidden');
  }

  function commitMarkPopover() {
    if (!state.pendingMark) return;
    const name = markLabelInput.value.trim().slice(0, 24);
    const { x, y, editMark, color } = state.pendingMark;
    if (editMark) {
      editMark.name = name;
      editMark.color = color;
    } else {
      state.marks.push({
        type: 'pin',
        x, y,
        stamp: fmtClock(state.simTime),
        name,
        color
      });
    }
    sfx.click(820);
    closeMarkPopover();
  }

  document.querySelectorAll('#mark-colors .color-dot').forEach(btn => {
    btn.addEventListener('click', () => {
      setMarkPopoverColor(btn.dataset.color);
      markLabelInput.focus();
      sfx.click(700);
    });
  });

  const PRESET_COLORS = { 'TANKS': '#f25449', 'GUN?': '#f25449', 'DECOY': '#f2b441', 'AMBUSH': '#4ef28a' };
  document.querySelectorAll('#mark-popover .preset-tag').forEach(btn => {
    btn.addEventListener('click', () => {
      const lbl = btn.dataset.label;
      markLabelInput.value = lbl;
      if (state.pendingMark && !state.pendingMark.editMark && PRESET_COLORS[lbl]) {
        setMarkPopoverColor(PRESET_COLORS[lbl]);
      }
      commitMarkPopover();
    });
  });

  document.getElementById('btn-mark-save').addEventListener('click', commitMarkPopover);
  document.getElementById('btn-mark-cancel').addEventListener('click', () => {
    closeMarkPopover();
    sfx.click(480);
  });
  document.getElementById('btn-mark-delete').addEventListener('click', () => {
    if (state.pendingMark && state.pendingMark.editMark) {
      const idx = state.marks.indexOf(state.pendingMark.editMark);
      if (idx >= 0) state.marks.splice(idx, 1);
      sfx.click(420);
    }
    closeMarkPopover();
  });
  markLabelInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitMarkPopover();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeMarkPopover();
    }
  });

  // =========================================================================
  // CAMPAIGN / MISSION SELECT MENU (CHAPTER 1)
  // =========================================================================
  const CHAPTER_1_MISSIONS = [
    {
      id: 0,
      code: 'MISSION 01',
      titleFi: 'THE CONVOY', titleEn: 'THE CONVOY',
      badgeFi: 'SEISMISET SENSORIT', badgeEn: 'SEISMIC SENSORS',
      req: false,
      metaFi: 'ALPHA [SENS: 2] + BRAVO [ANTI-TANK]  |  Helppo',
      metaEn: 'ALPHA [SENS: 2] + BRAVO [ANTI-TANK]  |  Easy',
      descFi: 'Laske 2 tiesensoria ALPHAlla, erota radiohiljaiset tankit harhautusrekasta ja pysäytä ne ennen HQ-bunkkeria.',
      descEn: 'Deploy 2 road sensors with ALPHA, distinguish radio-silent tanks from the decoy truck, and stop them before HQ Bunker.'
    },
    {
      id: 1,
      code: 'MISSION 02',
      titleFi: 'HIDDEN GUN', titleEn: 'HIDDEN GUN',
      badgeFi: 'TDOA-ÄÄNIPAIKANNUS', badgeEn: 'TDOA SOUND LOCATOR',
      req: false,
      metaFi: 'ECHO [MIC: 3] + BRAVO [ANTI-TANK]  |  Keskitaso',
      metaEn: 'ECHO [MIC: 3] + BRAVO [ANTI-TANK]  |  Medium',
      descFi: 'Levitä 3 mikrofonia leveään kolmioon ECHOlla, mittaa t1 + t2, risteä 2 käyrää ja tuhoa piilotettu tykki.',
      descEn: 'Spread 3 mics in a wide triangle with ECHO, measure t1 + t2, cross 2 curves, and shell the hidden gun.'
    },
    {
      id: 2,
      code: 'MISSION 03',
      titleFi: 'BORDER BREACH', titleEn: 'BORDER BREACH',
      badgeFi: 'TANKKI + TYKISTÖ', badgeEn: 'TANK + ARTILLERY',
      req: true,
      metaFi: 'ALPHA [SENS: 2] + ECHO [MIC: 3] + BRAVO  |  Finaali',
      metaEn: 'ALPHA [SENS: 2] + ECHO [MIC: 3] + BRAVO  |  Finale',
      descFi: 'Chapter 1 finaali! Vastassa 1 aito tankki, piilotettu tykistö ja harhautuspartio — johda molempia tiedustelijoita!',
      descEn: 'Chapter 1 finale! Face 1 real Tank, 1 hidden Artillery gun, and 1 Decoy Scout — command both Scouts!'
    }
  ];

  function renderMissionMenu() {
    const isFi = state.tutLang === 'fi';
    document.getElementById('menu-title').textContent = isFi
      ? 'SIGNAL // ZERO — TEHTÄVÄVALIKKO'
      : 'SIGNAL // ZERO — OPERATIONS SELECT';
    document.getElementById('ch1-name').textContent = isFi
      ? 'BLIND HORIZON (TEHTÄVÄT 1–3)'
      : 'BLIND HORIZON (MISSIONS 1–3)';
    document.getElementById('ch2-name').textContent = isFi
      ? 'SALAINEN // TULOSSA PIAN'
      : 'CLASSIFIED // COMING SOON';

    const clearedCount = CHAPTER_1_MISSIONS.filter(m => state.clearedMissions.has(m.id)).length;
    document.getElementById('ch1-progress').textContent = isFi
      ? `${clearedCount} / ${CHAPTER_1_MISSIONS.length} LÄPÄISTY`
      : `${clearedCount} / ${CHAPTER_1_MISSIONS.length} CLEARED`;

    document.getElementById('menu-guide-lbl').textContent = isFi
      ? 'Käynnistä vaiheittainen ohjattu tutoriaali tehtävässä'
      : 'Enable step-by-step live guided tutorial during mission';
    document.getElementById('btn-menu-manual').textContent = isFi
      ? 'KENTTÄOPAS / TUTORIAL'
      : 'FIELD MANUAL / TUTORIAL';
    document.getElementById('btn-menu-resume').textContent = isFi
      ? 'JATKA NYKYISTÄ TEHTÄVÄÄ'
      : 'RESUME CURRENT MISSION';
    document.getElementById('btn-menu-resume').classList.toggle('hidden', !state.hasStartedMission || state.ended);
    document.getElementById('btn-menu-fi').classList.toggle('active', isFi);
    document.getElementById('btn-menu-en').classList.toggle('active', !isFi);

    const grid = document.getElementById('ch1-grid');
    grid.innerHTML = '';
    for (const m of CHAPTER_1_MISSIONS) {
      const cleared = state.clearedMissions.has(m.id);
      const isCur = state.hasStartedMission && state.missionId === m.id;
      const card = document.createElement('div');
      card.className = 'mission-card' + (isCur ? ' active-card' : '');
      card.innerHTML = `
        <div>
          <div class="mc-top">
            <span class="mc-code">${m.code}</span>
            <span class="mc-badge ${cleared ? 'cleared' : (m.req ? 'req' : '')}">
              ${cleared ? (isFi ? '✓ LÄPÄISTY' : '✓ CLEARED') : (isFi ? m.badgeFi : m.badgeEn)}
            </span>
          </div>
          <div class="mc-title">${isFi ? m.titleFi : m.titleEn}</div>
          <div class="mc-meta">${isFi ? m.metaFi : m.metaEn}</div>
          <div class="mc-desc">${isFi ? m.descFi : m.descEn}</div>
        </div>
        <div class="mc-foot">
          <button type="button" class="${m.req ? 'accent-btn' : 'active'}">${isFi ? 'ALOITA TEHTÄVÄ ▶' : 'LAUNCH MISSION ▶'}</button>
        </div>
      `;
      card.addEventListener('click', () => {
        state.coachActive = document.getElementById('chk-menu-guide').checked;
        state.menuOpen = false;
        state.hasStartedMission = true;
        document.getElementById('mission-menu').classList.add('hidden');
        loadMission(m.id);
        music.startIfEnabled();
        sfx.click(920);
      });
      grid.appendChild(card);
    }
  }

  function openMissionMenu() {
    state.menuOpen = true;
    state.paused = true;
    document.getElementById('no-signal-screen').classList.add('hidden');
    clearTutHighlights();
    document.getElementById('tutorial-coach').classList.add('hidden');
    renderMissionMenu();
    document.getElementById('mission-menu').classList.remove('hidden');
  }

  function closeMissionMenu() {
    state.menuOpen = false;
    document.getElementById('mission-menu').classList.add('hidden');
    state.paused = !document.getElementById('tutorial-modal').classList.contains('hidden');
    if (state.coachActive && !state.paused) renderCoach();
    resizeCanvases();
  }

  document.getElementById('btn-menu-fi').addEventListener('click', () => {
    state.tutLang = 'fi';
    renderMissionMenu();
    sfx.click(720);
  });
  document.getElementById('btn-menu-en').addEventListener('click', () => {
    state.tutLang = 'en';
    renderMissionMenu();
    sfx.click(720);
  });
  document.getElementById('btn-menu-manual').addEventListener('click', () => {
    openTutorialModal(missionTabForId(state.missionId));
    sfx.click(760);
  });
  document.getElementById('btn-menu-resume').addEventListener('click', () => {
    closeMissionMenu();
    music.startIfEnabled();
    sfx.click(820);
  });

  // =========================================================================
  // MAIN LOOP
  // =========================================================================
  let lastFrame = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;
    stepSim(dt);
    checkCoachProgress();
    music.update(dt, computeStressLevel());
    renderMap();
    renderScope();
    updateTelemetry();
    requestAnimationFrame(loop);
  }

  window.addEventListener('resize', resizeCanvases);
  resizeCanvases();
  state.menuOpen = true;
  loadMission(0);
  openMissionMenu();
  requestAnimationFrame(loop);
})();
