(() => {
  'use strict';

  // =========================================================================
  // CONSTANTS & WORLD GEOMETRY
  // =========================================================================
  const WORLD_SIZE = 4000; // meters (4km x 4km)
  const SPEED_OF_SOUND = 343; // m/s
  const SAMPLE_RATE = 20; // Hz for seismic/acoustic ring buffer
  const BUFFER_SECONDS = 60;
  const BUFFER_LEN = SAMPLE_RATE * BUFFER_SECONDS;
  const RF_BINS = 50; // 20..120 MHz => 2 MHz per bin
  const RF_SAMPLE_RATE = 5; // Hz
  const RF_BUFFER_LEN = RF_SAMPLE_RATE * BUFFER_SECONDS;
  const SCOPE_WINDOW_SEC = 20; // visible time window on oscilloscope

  const BUNKER_POS = { x: 3450, y: 2000 };
  const NORTH_BRIDGE = { x: 1920, y: 980 };
  const SOUTH_BRIDGE = { x: 1920, y: 3020 };

  const ROADS = [
    // North Road: West -> North Bridge -> East -> Bunker
    [
      { x: 120, y: 820 }, { x: 950, y: 900 }, NORTH_BRIDGE,
      { x: 2680, y: 1180 }, { x: 3150, y: 1650 }, BUNKER_POS
    ],
    // South Road: West -> South Bridge -> East -> Bunker
    [
      { x: 120, y: 3180 }, { x: 980, y: 3100 }, SOUTH_BRIDGE,
      { x: 2680, y: 2820 }, { x: 3150, y: 2350 }, BUNKER_POS
    ],
    // Central Connector East of River
    [
      { x: 2680, y: 1180 }, { x: 2650, y: 2000 }, { x: 2680, y: 2820 }
    ]
  ];

  const RIVER_POINTS = [
    { x: 1850, y: 0 }, { x: 1950, y: 550 }, NORTH_BRIDGE,
    { x: 1830, y: 1550 }, { x: 1980, y: 2150 }, { x: 1860, y: 2650 },
    SOUTH_BRIDGE, { x: 1990, y: 3550 }, { x: 1920, y: 4000 }
  ];

  const HILLS = [
    { x: 820, y: 1750, rx: 380, ry: 260 },
    { x: 1100, y: 2450, rx: 320, ry: 220 },
    { x: 2400, y: 1980, rx: 280, ry: 340 },
    { x: 3050, y: 780, rx: 360, ry: 210 },
    { x: 3120, y: 3220, rx: 340, ry: 220 },
  ];

  // =========================================================================
  // SYNTHESIZED ANALOG AUDIO (Web Audio API)
  // =========================================================================
  class AnalogAudio {
    constructor() {
      this.enabled = true;
      this.ctx = null;
    }
    ensure() {
      if (!this.enabled) return null;
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) this.ctx = new AC();
      }
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
      return this.ctx;
    }
    click(freq = 680, dur = 0.025) {
      const ctx = this.ensure();
      if (!ctx) return;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'square';
      o.frequency.setValueAtTime(freq, ctx.currentTime);
      g.gain.setValueAtTime(0.04, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
      o.connect(g).connect(ctx.destination);
      o.start();
      o.stop(ctx.currentTime + dur);
    }
    chirp(level = 'info') {
      const ctx = this.ensure();
      if (!ctx) return;
      const f = level === 'crit' ? 280 : level === 'warn' ? 520 : 880;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = level === 'crit' ? 'sawtooth' : 'sine';
      o.frequency.setValueAtTime(f, ctx.currentTime);
      if (level === 'crit') o.frequency.linearRampToValueAtTime(190, ctx.currentTime + 0.16);
      g.gain.setValueAtTime(0.05, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.16);
      o.connect(g).connect(ctx.destination);
      o.start();
      o.stop(ctx.currentTime + 0.17);
    }
    boom(intensity = 0.7) {
      const ctx = this.ensure();
      if (!ctx) return;
      const t = ctx.currentTime;
      const dur = 0.45 + intensity * 0.45;
      // Sub-bass thump
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(85, t);
      o.frequency.exponentialRampToValueAtTime(24, t + dur);
      g.gain.setValueAtTime(Math.min(0.35, 0.08 + intensity * 0.25), t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + dur);
      // Filtered rumble noise
      const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.22));
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 260 + intensity * 240;
      const ng = ctx.createGain();
      ng.gain.value = 0.14 * intensity;
      src.connect(lp).connect(ng).connect(ctx.destination);
      src.start(t);
    }
    staticBurst(dur = 0.18) {
      const ctx = this.ensure();
      if (!ctx) return;
      const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * 0.25;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1400;
      const g = ctx.createGain();
      g.gain.value = 0.06;
      src.connect(bp).connect(g).connect(ctx.destination);
      src.start();
    }
  }
  const sfx = new AnalogAudio();

  // =========================================================================
  // HELPERS
  // =========================================================================
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const fmtTime = (sec) => {
    const s = Math.max(0, sec);
    const m = Math.floor(s / 60);
    const r = s - m * 60;
    return `${String(m).padStart(2, '0')}:${r < 10 ? '0' : ''}${r.toFixed(1)}`;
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
  const state = {
    scenarioId: 0,
    simTime: 0,
    running: true,
    ended: false,
    victory: false,
    endReason: '',
    showTruth: false,

    bunkerHp: 100,
    shells: 12,
    useRelay: true,
    relayPos: { x: 2900, y: 1500 },
    relayAlive: true,
    rfExposure: 0, // 0..100 (enemy DF lock on bunker)
    rfLockWarned: false,

    powerPct: 60,
    overloadTimer: 0,
    breakerTripped: false,
    breakerAutoTimer: 0,

    jammer: {
      x: 2450, y: 2000,
      on: false,
      freq: 65, // MHz
      powerLevel: 2, // 1=LOW, 2=MED, 3=HIGH
      radius: 1700,
      bandwidth: 7
    },

    friendlies: [],
    enemies: [],
    sensors: [],
    acousticEvents: [], // {x, y, t0, strength, label}
    explosions: [],     // {x, y, t0, radius, friendly}
    pendingShells: [],  // {tx, ty, launchTime, impactTime, friendly, radius, damage}
    scheduledLogs: [],

    // UI & Manual Tools
    activeTool: 'cmd', // cmd | pin | arrow | circle | ruler | tdoa | erase
    pendingOrder: null, // null | 'move' | 'probe' | 'arty'
    selectedUnitId: null,

    marks: [], // {type:'pin'|'arrow'|'circle'|'tdoa', ...}
    dragStart: null,
    dragCurrent: null,
    mouseWorld: { x: 2000, y: 2000 },

    // Scope & Tape
    channels: ['S-1', 'S-2', 'R-1'],
    tapeOffset: 0, // -55..0 seconds
    caliperT1: null, // absolute simTime
    caliperT2: null,
    sampleAccum: 0,
    rfSampleAccum: 0,

    // TDOA preview state
    tdoaA: 'A-1',
    tdoaB: 'A-2',
    tdoaDt: 0,

    // Scenario-specific counters
    nextEnemySalvoTime: 9999,
    enemySalvoCount: 0,
    nextSensorId: 5,
    logEntries: []
  };

  // =========================================================================
  // SENSOR CREATION & BUFFER
  // =========================================================================
  function makeSensor(id, type, x, y, range) {
    const s = {
      id, type, x, y, range,
      alive: true,
      jammedLevel: 0,
      buf: new Float32Array(BUFFER_LEN),
      bufHead: 0,
      rfHistory: type === 'RF' ? Array.from({ length: RF_BUFFER_LEN }, () => new Float32Array(RF_BINS)) : null,
      rfHead: 0
    };
    return s;
  }

  // =========================================================================
  // SCENARIO BUILDER
  // =========================================================================
  function loadScenario(id) {
    state.scenarioId = id;
    state.simTime = 0;
    state.running = true;
    state.ended = false;
    state.victory = false;
    state.endReason = '';
    state.showTruth = false;

    state.bunkerHp = 100;
    state.shells = 12;
    state.useRelay = true;
    state.relayAlive = true;
    state.rfExposure = 0;
    state.rfLockWarned = false;
    state.overloadTimer = 0;
    state.breakerTripped = false;
    state.breakerAutoTimer = 0;

    state.jammer.on = false;
    state.jammer.freq = 65;
    state.jammer.powerLevel = 2;

    state.acousticEvents = [];
    state.explosions = [];
    state.pendingShells = [];
    state.marks = [];
    state.dragStart = null;
    state.dragCurrent = null;
    state.pendingOrder = null;
    state.caliperT1 = null;
    state.caliperT2 = null;
    state.tapeOffset = 0;
    state.sampleAccum = 0;
    state.rfSampleAccum = 0;
    state.nextSensorId = 5;
    state.logEntries = [];

    // Standard friendly roster
    state.friendlies = [
      {
        id: 'ALPHA', name: 'ALPHA (RECON)', type: 'RECON',
        x: 2550, y: 1950, reportedX: 2550, reportedY: 1950,
        hp: 70, maxHp: 70, speed: 42, range: 260, dps: 6,
        order: 'HOLD', target: null, probeOrigin: null,
        sensorsLeft: 3, alive: true, checkInTimer: 12, inCombat: false,
        noiseScale: 0.25, pathHistory: [{ x: 2550, y: 1950 }]
      },
      {
        id: 'BRAVO', name: 'BRAVO (ANTI-TANK)', type: 'AT',
        x: 2820, y: 2020, reportedX: 2820, reportedY: 2020,
        hp: 150, maxHp: 150, speed: 20, range: 340, dps: 26,
        order: 'HOLD', target: null, probeOrigin: null,
        sensorsLeft: 0, alive: true, checkInTimer: 16, inCombat: false,
        noiseScale: 0.75, pathHistory: [{ x: 2820, y: 2020 }]
      },
      {
        id: 'CHARLIE', name: 'CHARLIE (INFANTRY)', type: 'INF',
        x: 2740, y: 1400, reportedX: 2740, reportedY: 1400,
        hp: 120, maxHp: 120, speed: 22, range: 300, dps: 16,
        order: 'HOLD', target: null, probeOrigin: null,
        sensorsLeft: 0, alive: true, checkInTimer: 19, inCombat: false,
        noiseScale: 0.4, pathHistory: [{ x: 2740, y: 1400 }]
      }
    ];
    state.selectedUnitId = 'BRAVO';

    // Standard starter sensors
    state.sensors = [
      makeSensor('S-1', 'SEIS', 1120, 910, 1050),
      makeSensor('S-2', 'SEIS', 2100, 1020, 1050),
      makeSensor('S-3', 'SEIS', 1120, 3090, 1050),
      makeSensor('S-4', 'SEIS', 2100, 2980, 1050),
      makeSensor('BKR', 'SEIS', BUNKER_POS.x, BUNKER_POS.y, 950),
      makeSensor('A-1', 'ACOU', 1650, 560, 3800),
      makeSensor('A-2', 'ACOU', 2480, 2000, 3800),
      makeSensor('A-3', 'ACOU', 1680, 3480, 3800),
      makeSensor('R-1', 'RF', 1750, 1150, 2200),
      makeSensor('R-2', 'RF', 1750, 2850, 2200)
    ];

    state.enemies = [];
    const logFeed = document.getElementById('log-feed');
    logFeed.innerHTML = '';

    // Build scripted scenario
    if (id === 0) {
      // OP-01: THE CROSSING (Feint & Intercept)
      const realIsNorth = Math.random() < 0.5;
      const realRoad = realIsNorth ? ROADS[0] : ROADS[1];
      const decoyRoad = realIsNorth ? ROADS[1] : ROADS[0];

      state.enemies.push(
        makeEnemy('E-ARM-1', 'ARMOR', realRoad[0].x, realRoad[0].y, 18, 120, realRoad.slice(1), {
          rfFreq: null, rfActive: false, objective: true
        }),
        makeEnemy('E-ARM-2', 'ARMOR', realRoad[0].x - 160, realRoad[0].y + 30, 18, 120, realRoad.slice(1), {
          rfFreq: null, rfActive: false, objective: true
        }),
        makeEnemy('E-DEC-1', 'TRUCK', decoyRoad[0].x, decoyRoad[0].y, 34, 45, [
          decoyRoad[1], decoyRoad[2], decoyRoad[1], decoyRoad[2], decoyRoad[1]
        ], {
          rfFreq: 56 + Math.floor(Math.random() * 20), rfActive: true, rfPower: 1.0, objective: false, loop: true
        })
      );
      state.channels = ['S-1', 'S-3', 'R-1'];
      state.nextEnemySalvoTime = 9999;
      document.getElementById('mission-brief-tag').textContent = 'OP-01: THE CROSSING';
      addLog('sys', '=== OP-01: THE CROSSING ===');
      addLog('info', 'INTEL: ENEMY ARMORED COLUMN ADVANCING FROM WEST. ONE ROAD HOLDS A RADIO DECOY.');
      addLog('warn', 'TASK: COMPARE SEISMIC (S-1..S-4) vs RF (R-1/R-2) TO SPOT THE REAL PUSH. STOP ARMOR BEFORE BUNKER.');
    } else if (id === 1) {
      // OP-02: RANGING SHOTS (Acoustic Triangulation)
      const ridges = [
        { x: 640, y: 1250 },
        { x: 780, y: 2580 },
        { x: 960, y: 1620 },
        { x: 620, y: 2980 }
      ];
      const bPos = ridges[Math.floor(Math.random() * ridges.length)];
      state.enemies.push(
        makeEnemy('E-BAT-1', 'ARTY', bPos.x, bPos.y, 0, 80, [], {
          rfFreq: 42 + Math.floor(Math.random() * 14), rfActive: false, objective: true, isBattery: true
        }),
        makeEnemy('E-INF-1', 'INF', 520, 1980, 15, 75, [
          { x: 1600, y: 1020 }, NORTH_BRIDGE, { x: 2700, y: 1300 }, BUNKER_POS
        ], {
          rfFreq: null, rfActive: false, objective: false, delayStart: 45
        })
      );
      state.channels = ['A-1', 'A-2', 'A-3'];
      state.nextEnemySalvoTime = 8; // First ranging shot quickly!
      state.enemySalvoCount = 0;
      document.getElementById('mission-brief-tag').textContent = 'OP-02: RANGING SHOTS';
      addLog('sys', '=== OP-02: RANGING SHOTS ===');
      addLog('warn', 'WARNING: HIDDEN ENEMY ARTILLERY BATTERY DETECTED WEST OF RIVER. WALKING FIRE TOWARD BUNKER.');
      addLog('info', 'TASK: MEASURE Δt ACROSS A-1/A-2/A-3 ON SCOPE, PLOT TDOA CURVES ON MAP, SILENCE BATTERY WITH ARTY.');
    } else {
      // OP-03: WHITE NOISE (EW & Combined Assault)
      const pushNorth = Math.random() < 0.5;
      const road = pushNorth ? ROADS[0] : ROADS[1];
      const jamPos = pushNorth ? { x: 1450, y: 1220 } : { x: 1450, y: 2780 };
      const batPos = pushNorth ? { x: 720, y: 2750 } : { x: 720, y: 1180 };
      const assaultFreq = 46 + Math.floor(Math.random() * 44);

      state.enemies.push(
        makeEnemy('E-JAM-1', 'JAMMER', jamPos.x, jamPos.y, 0, 60, [], {
          rfFreq: 80, rfActive: true, isJammer: true, jamRadius: 820, objective: false
        }),
        makeEnemy('E-BAT-1', 'ARTY', batPos.x, batPos.y, 0, 80, [], {
          rfFreq: null, rfActive: false, objective: true, isBattery: true
        }),
        makeEnemy('E-ARM-1', 'ARMOR', road[0].x, road[0].y, 17, 115, road.slice(1), {
          rfFreq: assaultFreq, rfActive: true, rfPower: 0.9, objective: true, coordinated: true
        }),
        makeEnemy('E-INF-1', 'INF', road[0].x - 140, road[0].y + 80, 16, 85, road.slice(1), {
          rfFreq: assaultFreq, rfActive: true, rfPower: 0.75, objective: true, coordinated: true
        })
      );
      state.channels = [pushNorth ? 'S-1' : 'S-3', 'A-1', pushNorth ? 'R-1' : 'R-2'];
      state.nextEnemySalvoTime = 22;
      state.enemySalvoCount = 0;
      document.getElementById('mission-brief-tag').textContent = 'OP-03: WHITE NOISE';
      addLog('sys', '=== OP-03: WHITE NOISE ===');
      addLog('warn', 'ALERT: HOSTILE JAMMER BLINDING SECTOR. COORDINATED ASSAULT + HIDDEN ARTILLERY DETECTED.');
      addLog('info', 'TASK: CHECK RF GRAPH & TUNE YOUR JAMMER TO SLOW THEIR PUSH. NEUTRALIZE ASSAULT + BATTERY.');
    }

    syncUIControls();
    updateEndBanner();
    updateBreakerUI();
  }

  function makeEnemy(id, type, x, y, speed, hp, waypoints, extra = {}) {
    return {
      id, type, x, y, speed, hp, maxHp: hp,
      waypoints: waypoints.map(p => ({ ...p })),
      wpIdx: 0,
      alive: true,
      moving: speed > 0,
      jammed: false,
      delayStart: extra.delayStart || 0,
      loop: !!extra.loop,
      rfFreq: extra.rfFreq ?? null,
      rfActive: !!extra.rfActive,
      rfPower: extra.rfPower || 0.8,
      isJammer: !!extra.isJammer,
      jamRadius: extra.jamRadius || 0,
      isBattery: !!extra.isBattery,
      coordinated: !!extra.coordinated,
      objective: !!extra.objective,
      dps: type === 'ARMOR' ? 24 : type === 'INF' ? 14 : 4,
      range: type === 'ARMOR' ? 320 : type === 'INF' ? 260 : 120,
      pathHistory: [{ x, y }],
      historyTimer: 0
    };
  }

  // =========================================================================
  // TELETYPE LOG
  // =========================================================================
  function addLog(level, msg) {
    const line = `[${fmtTime(state.simTime)}] ${msg}`;
    state.logEntries.push({ level, line });
    const feed = document.getElementById('log-feed');
    const div = document.createElement('div');
    div.className = `log-line ${level}`;
    div.textContent = line;
    feed.appendChild(div);
    feed.scrollTop = feed.scrollHeight;
    sfx.chirp(level);
  }

  // =========================================================================
  // SIMULATION STEP
  // =========================================================================
  function stepSim(dt) {
    if (state.ended) return;
    state.simTime += dt;

    // 1. Power Bus & Breaker
    const jammerPwrDraw = state.jammer.on ? [0, 18, 32, 48][state.jammer.powerLevel] : 0;
    const sensorDraw = state.sensors.filter(s => s.alive).length * 2.5;
    state.powerPct = Math.round(36 + sensorDraw + jammerPwrDraw);

    if (state.breakerTripped) {
      state.breakerAutoTimer -= dt;
      if (state.breakerAutoTimer <= 0) {
        state.breakerTripped = false;
        updateBreakerUI();
        addLog('sys', 'MAIN BUS BREAKER AUTO-RESTORED.');
      }
    } else if (state.powerPct > 100) {
      state.overloadTimer += dt;
      if (state.overloadTimer > 5.5) {
        tripBreaker('POWER BUS OVERLOAD! LOWER JAMMER PWR.');
        state.jammer.on = false;
        syncJammerBtn();
      }
    } else {
      state.overloadTimer = Math.max(0, state.overloadTimer - dt * 1.5);
    }

    // 2. RF exposure decay / DF strike trigger
    state.rfExposure = Math.max(0, state.rfExposure - dt * 1.1);
    if (state.rfExposure >= 85 && !state.rfLockWarned) {
      state.rfLockWarned = true;
      addLog('crit', 'ALERT: HOSTILE DF LOCKED ON BUNKER RF! INCOMING STRIKE IMMINENT!');
      fireEnemyShellAt(BUNKER_POS.x + (Math.random() - 0.5) * 140, BUNKER_POS.y + (Math.random() - 0.5) * 140, 260, 40);
      state.rfExposure = 35;
      setTimeout(() => { state.rfLockWarned = false; }, 14000);
    }

    // 3. Enemy Ranging Artillery (Scenarios 02 & 03)
    const activeBat = state.enemies.find(e => e.alive && e.isBattery);
    if (activeBat && state.simTime >= state.nextEnemySalvoTime) {
      state.enemySalvoCount++;
      const interval = state.scenarioId === 1 ? 26 : 36;
      state.nextEnemySalvoTime = state.simTime + interval;

      // Walk ranging shots closer each salvo
      const walkOffsets = [1350, 900, 520, 230, 85, 30];
      const scatter = walkOffsets[Math.min(state.enemySalvoCount - 1, walkOffsets.length - 1)];
      const angle = (Math.random() - 0.5) * 1.2 + Math.PI; // mostly West of bunker
      const tx = clamp(BUNKER_POS.x + Math.cos(angle) * scatter, 200, 3850);
      const ty = clamp(BUNKER_POS.y + Math.sin(angle) * scatter, 200, 3850);

      // Launch acoustic impulse from hidden battery!
      emitAcoustic(activeBat.x, activeBat.y, 1.35, 'ENEMY ARTY LAUNCH');
      fireEnemyShellAt(tx, ty, 240, 38);
      addLog('warn', `SEIS/ACOU ALERT: DISTANT ARTILLERY LAUNCH DETECTED (SALVO #${state.enemySalvoCount}).`);
    }

    // 4. Move & Engage Friendlies
    for (const u of state.friendlies) {
      if (!u.alive) continue;
      u.inCombat = false;

      // Check nearby enemies for engagement
      let nearestEnemy = null;
      let nearestD = Infinity;
      for (const e of state.enemies) {
        if (!e.alive) continue;
        const d = dist(u, e);
        if (d < Math.max(u.range, e.range) && d < nearestD) {
          nearestD = d;
          nearestEnemy = e;
        }
      }

      if (nearestEnemy && nearestD <= u.range) {
        u.inCombat = true;
        // Occasional gunfire acoustic impulse
        if (Math.random() < dt * 1.2) {
          emitAcoustic(u.x, u.y, 0.72, 'GUNFIRE');
        }
        // Damage enemy (AT destroys Armor fast; Inf struggles vs Armor)
        let mult = 1.0;
        if (u.type === 'AT' && nearestEnemy.type === 'ARMOR') mult = 1.45;
        if (u.type === 'INF' && nearestEnemy.type === 'ARMOR') mult = 0.4;
        if (u.order === 'HOLD') mult *= 1.25;
        nearestEnemy.hp -= u.dps * mult * dt;

        // PROBE behavior: report & pull back immediately!
        if (u.order === 'PROBE') {
          u.reportedX = u.x;
          u.reportedY = u.y;
          addLog('warn', `${u.id} PROBE CONTACT AT ${worldToGrid(u.x, u.y)}: ${nearestEnemy.type} CONFIRMED! FALLING BACK.`);
          u.order = 'MOVE';
          u.target = u.probeOrigin ? { ...u.probeOrigin } : { x: BUNKER_POS.x - 400, y: BUNKER_POS.y };
        }

        if (nearestEnemy.hp <= 0) {
          nearestEnemy.alive = false;
          emitAcoustic(nearestEnemy.x, nearestEnemy.y, 1.0, 'KILL');
          addLog('sys', `${u.id}: HOSTILE ${nearestEnemy.type} DESTROYED NEAR ${worldToGrid(u.x, u.y)}!`);
        }
      }

      // Movement
      if ((u.order === 'MOVE' || u.order === 'PROBE') && u.target) {
        const d = dist(u, u.target);
        if (d < 18) {
          u.target = null;
          u.order = 'HOLD';
          u.reportedX = u.x;
          u.reportedY = u.y;
          addLog('info', `${u.id} REACHED ${worldToGrid(u.x, u.y)}. ENTRENCHING.`);
        } else {
          const spd = u.inCombat && u.order !== 'PROBE' ? u.speed * 0.35 : u.speed;
          u.x += ((u.target.x - u.x) / d) * spd * dt;
          u.y += ((u.target.y - u.y) / d) * spd * dt;
        }
      }

      // Periodic check-in (updates last-known map position!)
      u.checkInTimer -= dt;
      if (u.checkInTimer <= 0) {
        u.checkInTimer = u.inCombat ? 7 : 15;
        // Check if jammed by hostile jammer
        const jammed = isPointJammedByEnemy(u.x, u.y);
        if (jammed) {
          addLog('warn', `${u.id}: MISSED CHECK-IN — HEAVY INTERFERENCE IN SECTOR.`);
        } else {
          u.reportedX = u.x;
          u.reportedY = u.y;
          if (u.inCombat && nearestEnemy) {
            const hpPct = Math.max(0, Math.round((u.hp / u.maxHp) * 100));
            addLog('warn', `${u.id} (${worldToGrid(u.x, u.y)}): ENGAGING ${nearestEnemy.type} — STRENGTH ${hpPct}%`);
          }
        }
      }
    }

    // 5. Move & Engage Enemies
    const jamEffRadius = [0, 1200, 1750, 2400][state.jammer.powerLevel];
    state.jammer.radius = jamEffRadius;

    for (const e of state.enemies) {
      if (!e.alive) continue;
      if (state.simTime < e.delayStart) {
        e.moving = false;
        continue;
      }

      // Check if jammed by player's EW Jammer
      e.jammed = false;
      if (state.jammer.on && !state.breakerTripped && e.rfFreq !== null) {
        const dJam = dist(e, state.jammer);
        if (dJam <= state.jammer.radius && Math.abs(e.rfFreq - state.jammer.freq) <= state.jammer.bandwidth) {
          e.jammed = true;
        }
      }

      // Engage nearby friendlies
      let engaged = false;
      for (const u of state.friendlies) {
        if (!u.alive) continue;
        const d = dist(e, u);
        if (d <= e.range) {
          engaged = true;
          const defMult = u.order === 'HOLD' ? 0.65 : 1.0;
          const jamMult = e.jammed ? 0.55 : 1.0;
          u.hp -= e.dps * defMult * jamMult * dt;
          if (u.hp <= 0) {
            u.alive = false;
            addLog('crit', `--- SIGNAL LOST: ${u.id} OVERRUN NEAR ${worldToGrid(u.x, u.y)} ---`);
          }
          break;
        }
      }

      // Waypoint movement
      if (e.speed > 0 && e.waypoints.length > 0 && e.wpIdx < e.waypoints.length) {
        const wp = e.waypoints[e.wpIdx];
        const d = dist(e, wp);
        if (d < 30) {
          e.wpIdx++;
          if (e.wpIdx >= e.waypoints.length && e.loop) e.wpIdx = 0;
        } else {
          let spd = e.speed;
          if (engaged) spd *= 0.22;
          if (e.jammed && e.coordinated) spd *= 0.32;
          e.x += ((wp.x - e.x) / d) * spd * dt;
          e.y += ((wp.y - e.y) / d) * spd * dt;
          e.moving = spd > 1;
        }
      } else {
        e.moving = false;
      }

      // Record path for Ground Truth replay
      e.historyTimer += dt;
      if (e.historyTimer >= 2.5) {
        e.historyTimer = 0;
        e.pathHistory.push({ x: e.x, y: e.y });
      }

      // Check Bunker Overrun!
      if (e.type !== 'TRUCK' && dist(e, BUNKER_POS) < 185) {
        triggerEnd(false, `BUNKER OVERRUN BY HOSTILE ${e.type} (${e.id})`);
        return;
      }
    }

    // 6. Pending Artillery Shells
    for (let i = state.pendingShells.length - 1; i >= 0; i--) {
      const sh = state.pendingShells[i];
      if (state.simTime >= sh.impactTime) {
        state.pendingShells.splice(i, 1);
        resolveExplosion(sh);
      }
    }

    // 7. Sample Sensors into Ring Buffers
    state.sampleAccum += dt;
    const step = 1 / SAMPLE_RATE;
    while (state.sampleAccum >= step) {
      state.sampleAccum -= step;
      sampleSensors();
    }

    state.rfSampleAccum += dt;
    const rfStep = 1 / RF_SAMPLE_RATE;
    while (state.rfSampleAccum >= rfStep) {
      state.rfSampleAccum -= rfStep;
      sampleRFSensors();
    }

    // 8. Check Victory Condition
    const remainingObjectives = state.enemies.filter(e => e.alive && e.objective);
    if (remainingObjectives.length === 0 && !state.ended) {
      triggerEnd(true, 'ALL PRIORITY HOSTILE FORCES NEUTRALIZED. BUNKER SECURE.');
    }
  }

  function isPointJammedByEnemy(x, y) {
    for (const e of state.enemies) {
      if (e.alive && e.isJammer && dist({ x, y }, e) <= e.jamRadius) return true;
    }
    return false;
  }

  function emitAcoustic(x, y, strength, label) {
    state.acousticEvents.push({ x, y, t0: state.simTime, strength, label });
    if (state.acousticEvents.length > 80) state.acousticEvents.shift();
  }

  function fireEnemyShellAt(tx, ty, radius, damage) {
    state.pendingShells.push({
      tx, ty, launchTime: state.simTime, impactTime: state.simTime + 11,
      friendly: false, radius, damage
    });
  }

  function resolveExplosion(sh) {
    state.explosions.push({ x: sh.tx, y: sh.ty, t0: state.simTime, radius: sh.radius, friendly: sh.friendly });
    if (state.explosions.length > 24) state.explosions.shift();
    emitAcoustic(sh.tx, sh.ty, 1.45, sh.friendly ? 'FRIENDLY IMPACT' : 'ENEMY IMPACT');

    const dBunker = dist({ x: sh.tx, y: sh.ty }, BUNKER_POS);
    const boomIntensity = clamp(1.1 - dBunker / 2800, 0.25, 1.0);
    sfx.boom(boomIntensity);

    // Damage enemies in blast
    let hitAnyEnemy = false;
    for (const e of state.enemies) {
      if (!e.alive) continue;
      const d = dist(e, { x: sh.tx, y: sh.ty });
      if (d <= sh.radius) {
        const falloff = 1 - (d / sh.radius) * 0.55;
        e.hp -= sh.damage * falloff;
        hitAnyEnemy = true;
        if (e.hp <= 0) {
          e.alive = false;
          emitAcoustic(e.x, e.y, 1.2, 'SECONDARY BLAST');
        }
      }
    }

    // Friendly fire / damage to friendlies
    for (const u of state.friendlies) {
      if (!u.alive) continue;
      const d = dist(u, { x: sh.tx, y: sh.ty });
      if (d <= sh.radius * 0.85) {
        u.hp -= sh.damage * 0.6;
        addLog('crit', `${u.id}: CAUGHT IN ARTILLERY BLAST AT ${worldToGrid(u.x, u.y)}!`);
        if (u.hp <= 0) {
          u.alive = false;
          addLog('crit', `--- SIGNAL LOST: ${u.id} KIA ---`);
        }
      }
    }

    // Spotter correction from nearby friendly company!
    if (sh.friendly) {
      addLog('info', `ARTY IMPACT AT ${worldToGrid(sh.tx, sh.ty)} (${Math.round(sh.tx)}m, ${Math.round(sh.ty)}m).`);
      let spotterReported = false;
      for (const u of state.friendlies) {
        if (!u.alive || spotterReported) continue;
        if (dist(u, { x: sh.tx, y: sh.ty }) <= 780) {
          let closestE = null, minD = 680;
          for (const e of state.enemies) {
            if (!e.alive) continue;
            const de = dist(e, { x: sh.tx, y: sh.ty });
            if (de < minD) { minD = de; closestE = e; }
          }
          if (hitAnyEnemy && (!closestE || minD < sh.radius * 0.7)) {
            addLog('sys', `${u.id} SPOTTER: GOOD EFFECT ON TARGET! SECONDARY EXPLOSIONS OBSERVED!`);
            spotterReported = true;
          } else if (closestE) {
            const dx = sh.tx - closestE.x;
            const dy = sh.ty - closestE.y;
            addLog('warn', `${u.id} SPOTTER: SHELLS LANDED ~${Math.round(minD)}M ${dirLabel(dx, dy)} OF HOSTILE!`);
            spotterReported = true;
          }
        }
      }
    }

    // Bunker blast / near-miss effects!
    if (dBunker < 460) {
      triggerCRTShake();
      if (dBunker < 240) {
        const dmg = Math.round(sh.damage * (1 - dBunker / 320));
        state.bunkerHp = Math.max(0, state.bunkerHp - Math.max(22, dmg));
        addLog('crit', `DIRECT IMPACT ON BUNKER SECTOR! INTEGRITY ${state.bunkerHp}%`);
        tripBreaker('BLAST SHOCK TRIPPED MAIN BREAKER!');
        if (state.bunkerHp <= 0) {
          triggerEnd(false, 'BUNKER DESTROYED BY ARTILLERY STRIKE');
        }
      } else {
        state.bunkerHp = Math.max(10, state.bunkerHp - 10);
        addLog('crit', `NEAR-MISS SHELL IMPACT ${Math.round(dBunker)}M FROM BUNKER! INTEGRITY ${state.bunkerHp}%`);
      }
    }
  }

  function triggerCRTShake() {
    const shell = document.getElementById('crt-shell');
    shell.classList.remove('shake');
    void shell.offsetWidth;
    shell.classList.add('shake');
  }

  function tripBreaker(msg) {
    state.breakerTripped = true;
    state.breakerAutoTimer = 6.0;
    sfx.staticBurst(0.28);
    addLog('crit', msg);
    updateBreakerUI();
  }

  function triggerEnd(victory, reason) {
    state.ended = true;
    state.victory = victory;
    state.endReason = reason;
    state.showTruth = true;
    if (victory) {
      addLog('sys', `>>> MISSION ACCOMPLISHED: ${reason} <<<`);
    } else {
      sfx.boom(1.0);
      triggerCRTShake();
      addLog('crit', `>>> CONNECTION TERMINATED: ${reason} <<<`);
    }
    updateEndBanner();
  }

  // =========================================================================
  // SENSOR SAMPLING (SEISMIC, ACOUSTIC, RF SPECTRUM)
  // =========================================================================
  function sampleSensors() {
    const t = state.simTime;
    const allMovers = [
      ...state.enemies.filter(e => e.alive),
      ...state.friendlies.filter(u => u.alive)
    ];

    for (const s of state.sensors) {
      if (!s.alive || s.type === 'RF') continue;
      const jammed = isPointJammedByEnemy(s.x, s.y);
      s.jammedLevel = jammed ? 1 : 0;

      let val = (Math.random() * 2 - 1) * 0.03; // baseline noise

      if (jammed) {
        val = (Math.random() * 2 - 1) * 0.92;
      } else if (s.type === 'SEIS') {
        for (const m of allMovers) {
          const isFriendly = m.id === 'ALPHA' || m.id === 'BRAVO' || m.id === 'CHARLIE';
          const isMoving = isFriendly ? (m.target !== null) : m.moving;
          if (!isMoving) continue;

          const d = dist(s, m);
          if (d > s.range) continue;
          const atten = Math.pow(1 - d / s.range, 1.45);
          const scale = isFriendly ? m.noiseScale : 1.0;

          if (m.type === 'ARMOR' || m.type === 'AT') {
            // Heavy low-frequency rumble
            val += atten * scale * 0.95 * (
              0.65 * Math.sin(t * 11.5 + d * 0.01) +
              0.35 * Math.sin(t * 23.0) +
              (Math.random() * 2 - 1) * 0.3
            );
          } else if (m.type === 'TRUCK') {
            // Smooth medium rhythmic pulse
            val += atten * scale * 0.52 * (
              0.8 * Math.sin(t * 36.0) +
              (Math.random() * 2 - 1) * 0.14
            );
          } else {
            // Infantry / Recon: light jittery high-freq chatter
            val += atten * scale * 0.34 * (
              (Math.random() > 0.55 ? 1 : -1) * Math.random() * 1.15
            );
          }
        }
        // Explosions shake seismic sensors hard
        for (const ex of state.explosions) {
          const dtEx = t - ex.t0;
          if (dtEx < 0 || dtEx > 3.0) continue;
          const d = dist(s, ex);
          if (d > 2200) continue;
          const atten = clamp(1 - d / 2200, 0.1, 1);
          val += atten * 1.4 * Math.exp(-dtEx * 2.4) * Math.sin(dtEx * 28);
        }
      } else if (s.type === 'ACOU') {
        // Acoustic spikes propagating at SPEED_OF_SOUND (343 m/s)
        for (const ev of state.acousticEvents) {
          const d = dist(s, ev);
          if (d > s.range) continue;
          const tArrive = ev.t0 + d / SPEED_OF_SOUND;
          const age = t - tArrive;
          if (age >= 0 && age < 0.45) {
            const atten = clamp(1.05 - d / (s.range * 1.15), 0.25, 1.0);
            const env = Math.exp(-age * 11.5);
            val += ev.strength * atten * env * (Math.cos(age * 95) * 0.65 + 0.35);
          }
        }
      }

      s.buf[s.bufHead] = clamp(val, -1.0, 1.0);
      s.bufHead = (s.bufHead + 1) % BUFFER_LEN;
    }
  }

  function sampleRFSensors() {
    for (const s of state.sensors) {
      if (!s.alive || s.type !== 'RF') continue;
      const frame = s.rfHistory[s.rfHead];
      const jammed = isPointJammedByEnemy(s.x, s.y);

      for (let i = 0; i < RF_BINS; i++) {
        frame[i] = 0.04 + Math.random() * 0.05;
      }

      // Enemy RF emitters (decoys, coordinated assaults, jammers)
      for (const e of state.enemies) {
        if (!e.alive || !e.rfActive) continue;
        const d = dist(s, e);
        if (d > s.range) continue;
        const atten = Math.pow(1 - d / s.range, 1.15);

        if (e.isJammer) {
          // Wide broadband noise hump
          for (let i = 0; i < RF_BINS; i++) {
            const freq = 20 + i * 2;
            const g = Math.exp(-Math.pow((freq - e.rfFreq) / 34, 2));
            frame[i] += atten * (0.55 + Math.random() * 0.4) * (0.45 + 0.55 * g);
          }
        } else if (e.rfFreq !== null) {
          // Periodic bursts + steady carrier
          const burst = 0.55 + 0.45 * Math.sin(state.simTime * (e.type === 'TRUCK' ? 3.5 : 1.8));
          for (let i = 0; i < RF_BINS; i++) {
            const freq = 20 + i * 2;
            const g = Math.exp(-Math.pow((freq - e.rfFreq) / 3.8, 2));
            frame[i] += atten * e.rfPower * burst * g * (0.85 + Math.random() * 0.25);
          }
        }
      }

      // Player's own Jammer shows on RF graph!
      if (state.jammer.on && !state.breakerTripped) {
        const dJ = dist(s, state.jammer);
        if (dJ <= state.jammer.radius + 700) {
          const jStrength = [0, 0.45, 0.72, 0.95][state.jammer.powerLevel];
          for (let i = 0; i < RF_BINS; i++) {
            const freq = 20 + i * 2;
            const g = Math.exp(-Math.pow((freq - state.jammer.freq) / (state.jammer.bandwidth * 0.9), 2));
            frame[i] += jStrength * g * (0.7 + Math.random() * 0.45);
          }
        }
      }

      if (jammed) {
        for (let i = 0; i < RF_BINS; i++) frame[i] = Math.min(1, frame[i] + 0.25 + Math.random() * 0.2);
      }
      for (let i = 0; i < RF_BINS; i++) frame[i] = clamp(frame[i], 0, 1);

      s.rfHead = (s.rfHead + 1) % RF_BUFFER_LEN;
    }
  }

  // =========================================================================
  // MAP CANVAS RENDERING
  // =========================================================================
  const mapCanvas = document.getElementById('map-canvas');
  const mctx = mapCanvas.getContext('2d');
  let mapTransform = { ox: 0, oy: 0, size: 600, scale: 600 / WORLD_SIZE };

  function resizeCanvases() {
    const mc = document.getElementById('map-container');
    mapCanvas.width = mc.clientWidth;
    mapCanvas.height = mc.clientHeight;
    const pad = 22;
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
    const W = mapCanvas.width, H = mapCanvas.height;
    mctx.fillStyle = '#060a07';
    mctx.fillRect(0, 0, W, H);

    const { ox, oy, size, scale } = mapTransform;

    // Map border
    mctx.strokeStyle = '#244a30';
    mctx.lineWidth = 1.5;
    mctx.strokeRect(ox, oy, size, size);

    // Grid (8x8 = 500m cells)
    mctx.font = '10px Courier New';
    mctx.fillStyle = '#3b6e4d';
    for (let i = 0; i <= 8; i++) {
      const p = ox + (size / 8) * i;
      const q = oy + (size / 8) * i;
      mctx.strokeStyle = 'rgba(46, 92, 60, 0.35)';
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

    // Topographic Hill Contours
    mctx.strokeStyle = 'rgba(46, 108, 68, 0.32)';
    mctx.lineWidth = 1;
    for (const h of HILLS) {
      const c = w2s(h.x, h.y);
      for (const mult of [1, 0.65, 0.35]) {
        mctx.beginPath();
        mctx.ellipse(c.x, c.y, h.rx * scale * mult, h.ry * scale * mult, 0.2, 0, Math.PI * 2);
        mctx.stroke();
      }
    }

    // River
    mctx.strokeStyle = 'rgba(42, 130, 145, 0.55)';
    mctx.lineWidth = Math.max(4, 90 * scale);
    mctx.lineCap = 'round';
    mctx.lineJoin = 'round';
    mctx.beginPath();
    RIVER_POINTS.forEach((pt, idx) => {
      const s = w2s(pt.x, pt.y);
      idx === 0 ? mctx.moveTo(s.x, s.y) : mctx.lineTo(s.x, s.y);
    });
    mctx.stroke();

    // Roads
    mctx.strokeStyle = 'rgba(130, 168, 120, 0.45)';
    mctx.lineWidth = 2;
    mctx.setLineDash([5, 3]);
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
    for (const [b, label] of [[NORTH_BRIDGE, 'N-BRIDGE'], [SOUTH_BRIDGE, 'S-BRIDGE']]) {
      const s = w2s(b.x, b.y);
      mctx.fillStyle = '#0a140d';
      mctx.strokeStyle = '#9fd9ab';
      mctx.lineWidth = 1.5;
      mctx.fillRect(s.x - 10, s.y - 5, 20, 10);
      mctx.strokeRect(s.x - 10, s.y - 5, 20, 10);
      mctx.fillStyle = '#73a884';
      mctx.font = '9px Courier New';
      mctx.fillText(label, s.x - 22, s.y - 9);
    }

    // Jammer radius (if ON)
    const js = w2s(state.jammer.x, state.jammer.y);
    if (state.jammer.on && !state.breakerTripped) {
      mctx.strokeStyle = 'rgba(242, 180, 65, 0.45)';
      mctx.fillStyle = 'rgba(242, 180, 65, 0.05)';
      mctx.setLineDash([6, 4]);
      mctx.beginPath();
      mctx.arc(js.x, js.y, state.jammer.radius * scale, 0, Math.PI * 2);
      mctx.fill();
      mctx.stroke();
      mctx.setLineDash([]);
    }
    // Jammer icon
    mctx.strokeStyle = state.jammer.on ? '#f2b441' : '#5e7a65';
    mctx.lineWidth = 1.5;
    mctx.beginPath();
    mctx.moveTo(js.x, js.y - 6);
    mctx.lineTo(js.x - 5, js.y + 5);
    mctx.lineTo(js.x + 5, js.y + 5);
    mctx.closePath();
    mctx.stroke();
    mctx.fillStyle = state.jammer.on ? '#f2b441' : '#5e7a65';
    mctx.font = '9px Courier New';
    mctx.fillText('JAM', js.x + 7, js.y + 3);

    // Relay Station
    const rs = w2s(state.relayPos.x, state.relayPos.y);
    mctx.strokeStyle = state.useRelay ? '#57e0e6' : '#3a5948';
    mctx.beginPath();
    mctx.arc(rs.x, rs.y, 4, 0, Math.PI * 2);
    mctx.stroke();
    mctx.fillStyle = state.useRelay ? '#57e0e6' : '#4a6b58';
    mctx.fillText('RLY', rs.x + 6, rs.y + 3);

    // Sensors
    for (const sens of state.sensors) {
      if (!sens.alive) continue;
      const p = w2s(sens.x, sens.y);
      const patchedIdx = state.channels.indexOf(sens.id);
      const chColors = ['#4ef28a', '#f2b441', '#57e0e6'];
      const col = patchedIdx >= 0 ? chColors[patchedIdx] : '#3c7a52';

      // Faint coverage ring when patched
      if (patchedIdx >= 0 && sens.type !== 'ACOU') {
        mctx.strokeStyle = col;
        mctx.globalAlpha = 0.16;
        mctx.setLineDash([3, 4]);
        mctx.beginPath();
        mctx.arc(p.x, p.y, sens.range * scale, 0, Math.PI * 2);
        mctx.stroke();
        mctx.setLineDash([]);
        mctx.globalAlpha = 1;
      }

      mctx.strokeStyle = col;
      mctx.fillStyle = '#070f0a';
      mctx.lineWidth = patchedIdx >= 0 ? 2 : 1.2;
      mctx.beginPath();
      if (sens.type === 'SEIS') {
        mctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
      } else if (sens.type === 'ACOU') {
        mctx.rect(p.x - 4.5, p.y - 4.5, 9, 9);
      } else {
        mctx.moveTo(p.x, p.y - 6);
        mctx.lineTo(p.x + 6, p.y);
        mctx.lineTo(p.x, p.y + 6);
        mctx.lineTo(p.x - 6, p.y);
        mctx.closePath();
      }
      mctx.fill();
      mctx.stroke();

      mctx.fillStyle = col;
      mctx.font = 'bold 9px Courier New';
      mctx.fillText(sens.id, p.x + 7, p.y - 2);
      if (patchedIdx >= 0) {
        mctx.font = '8px Courier New';
        mctx.fillText(`CH${patchedIdx + 1}`, p.x + 7, p.y + 7);
      }
    }

    // Bunker HQ
    const bs = w2s(BUNKER_POS.x, BUNKER_POS.y);
    mctx.fillStyle = state.bunkerHp > 40 ? 'rgba(78, 242, 138, 0.22)' : 'rgba(242, 84, 73, 0.35)';
    mctx.strokeStyle = state.bunkerHp > 40 ? '#4ef28a' : '#f25449';
    mctx.lineWidth = 2;
    mctx.fillRect(bs.x - 9, bs.y - 9, 18, 18);
    mctx.strokeRect(bs.x - 9, bs.y - 9, 18, 18);
    mctx.fillStyle = '#b7f2c9';
    mctx.font = 'bold 10px Courier New';
    mctx.fillText('HQ BUNKER', bs.x - 28, bs.y - 13);

    // Friendly Companies (rendered at their LAST REPORTED position!)
    for (const u of state.friendlies) {
      if (!u.alive) continue;
      const p = w2s(u.reportedX, u.reportedY);
      const selected = u.id === state.selectedUnitId;

      if (u.target) {
        const tp = w2s(u.target.x, u.target.y);
        mctx.strokeStyle = 'rgba(78, 242, 138, 0.45)';
        mctx.setLineDash([4, 4]);
        mctx.beginPath();
        mctx.moveTo(p.x, p.y);
        mctx.lineTo(tp.x, tp.y);
        mctx.stroke();
        mctx.setLineDash([]);
      }

      mctx.fillStyle = selected ? '#4ef28a' : '#133620';
      mctx.strokeStyle = selected ? '#ffffff' : '#4ef28a';
      mctx.lineWidth = selected ? 2 : 1.5;
      mctx.fillRect(p.x - 7, p.y - 5, 14, 10);
      mctx.strokeRect(p.x - 7, p.y - 5, 14, 10);

      mctx.fillStyle = selected ? '#ffffff' : '#9cf5b9';
      mctx.font = 'bold 9px Courier New';
      mctx.fillText(u.id, p.x - 14, p.y - 8);
    }

    // Pending Friendly Artillery Targets (show target crosshair + countdown!)
    for (const sh of state.pendingShells) {
      if (!sh.friendly) continue;
      const sp = w2s(sh.tx, sh.ty);
      const rem = Math.max(0, sh.impactTime - state.simTime);
      mctx.strokeStyle = '#f2b441';
      mctx.lineWidth = 1.2;
      mctx.beginPath();
      mctx.arc(sp.x, sp.y, sh.radius * scale, 0, Math.PI * 2);
      mctx.stroke();
      mctx.beginPath();
      mctx.moveTo(sp.x - 7, sp.y); mctx.lineTo(sp.x + 7, sp.y);
      mctx.moveTo(sp.x, sp.y - 7); mctx.lineTo(sp.x, sp.y + 7);
      mctx.stroke();
      mctx.fillStyle = '#f2b441';
      mctx.font = 'bold 9px Courier New';
      mctx.fillText(`T-${rem.toFixed(1)}s`, sp.x + 8, sp.y - 6);
    }

    // Brief visual blast flash for friendly impacts (and near bunker)
    for (const ex of state.explosions) {
      const age = state.simTime - ex.t0;
      if (age > 2.2) continue;
      if (!ex.friendly && !state.showTruth && dist(ex, BUNKER_POS) > 700) continue;
      const sp = w2s(ex.x, ex.y);
      mctx.strokeStyle = ex.friendly ? `rgba(242, 180, 65, ${1 - age / 2.2})` : `rgba(242, 84, 73, ${1 - age / 2.2})`;
      mctx.lineWidth = 2;
      mctx.beginPath();
      mctx.arc(sp.x, sp.y, ex.radius * scale * (0.4 + age * 0.35), 0, Math.PI * 2);
      mctx.stroke();
    }

    // MANUAL USER MARKINGS (Grease-pencil / phosphor overlay)
    for (const mk of state.marks) drawMark(mk, false);

    // Live TDOA Curve Preview when TDOA tool is open
    if (state.activeTool === 'tdoa') {
      drawTDOACurve(state.tdoaA, state.tdoaB, state.tdoaDt, true);
    }

    // Active drag preview (arrow, circle, ruler)
    if (state.dragStart && state.dragCurrent) {
      const a = state.dragStart, b = state.dragCurrent;
      if (state.activeTool === 'arrow') {
        drawMark({ type: 'arrow', x1: a.x, y1: a.y, x2: b.x, y2: b.y }, true);
      } else if (state.activeTool === 'circle') {
        drawMark({ type: 'circle', x: a.x, y: a.y, r: dist(a, b) }, true);
      } else if (state.activeTool === 'ruler') {
        const sa = w2s(a.x, a.y), sb = w2s(b.x, b.y);
        const dMeters = dist(a, b);
        mctx.strokeStyle = '#57e0e6';
        mctx.lineWidth = 1.5;
        mctx.setLineDash([4, 3]);
        mctx.beginPath();
        mctx.moveTo(sa.x, sa.y); mctx.lineTo(sb.x, sb.y);
        mctx.stroke();
        mctx.setLineDash([]);
        const mx = (sa.x + sb.x) / 2, my = (sa.y + sb.y) / 2;
        const tArmor = (dMeters / 18).toFixed(0);
        const tTruck = (dMeters / 34).toFixed(0);
        mctx.fillStyle = 'rgba(5, 10, 8, 0.88)';
        mctx.fillRect(mx - 62, my - 24, 126, 26);
        mctx.strokeStyle = '#57e0e6';
        mctx.strokeRect(mx - 62, my - 24, 126, 26);
        mctx.fillStyle = '#57e0e6';
        mctx.font = 'bold 10px Courier New';
        mctx.fillText(`${Math.round(dMeters)}m`, mx - 56, my - 13);
        mctx.font = '9px Courier New';
        mctx.fillText(`ARM:${tArmor}s TRK:${tTruck}s`, mx - 56, my - 3);
      }
    }

    // GROUND TRUTH REPLAY OVERLAY (Post-match / Reveal only!)
    if (state.showTruth) {
      for (const e of state.enemies) {
        // Real path history
        if (e.pathHistory.length > 1) {
          mctx.strokeStyle = 'rgba(242, 84, 73, 0.55)';
          mctx.lineWidth = 1.5;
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
        mctx.fillStyle = e.alive ? '#f25449' : '#633330';
        mctx.strokeStyle = '#ffffff';
        mctx.lineWidth = 1.5;
        mctx.beginPath();
        mctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
        mctx.fill();
        mctx.stroke();
        mctx.fillStyle = '#ffaba6';
        mctx.font = 'bold 9px Courier New';
        const tag = `${e.type}${e.alive ? '' : ' [KIA]'}${e.rfFreq ? ` ${e.rfFreq}MHz` : ''}`;
        mctx.fillText(tag, p.x + 9, p.y + 3);
      }
    }

    mctx.restore();
  }

  function drawMark(mk, preview) {
    const { scale } = mapTransform;
    mctx.save();
    mctx.globalAlpha = preview ? 0.7 : 0.92;
    if (mk.type === 'pin') {
      const p = w2s(mk.x, mk.y);
      mctx.strokeStyle = '#f2b441';
      mctx.fillStyle = 'rgba(242, 180, 65, 0.16)';
      mctx.lineWidth = 1.5;
      mctx.beginPath();
      mctx.moveTo(p.x, p.y - 7);
      mctx.lineTo(p.x + 7, p.y);
      mctx.lineTo(p.x, p.y + 7);
      mctx.lineTo(p.x - 7, p.y);
      mctx.closePath();
      mctx.fill();
      mctx.stroke();
      mctx.fillStyle = '#f2b441';
      mctx.font = 'bold 10px Courier New';
      mctx.fillText(mk.label, p.x + 9, p.y - 2);
      mctx.font = '8px Courier New';
      mctx.fillText(`@${mk.stamp}`, p.x + 9, p.y + 7);
    } else if (mk.type === 'arrow') {
      const a = w2s(mk.x1, mk.y1), b = w2s(mk.x2, mk.y2);
      mctx.strokeStyle = '#f2b441';
      mctx.lineWidth = 1.8;
      mctx.beginPath();
      mctx.moveTo(a.x, a.y);
      mctx.lineTo(b.x, b.y);
      mctx.stroke();
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      mctx.beginPath();
      mctx.moveTo(b.x, b.y);
      mctx.lineTo(b.x - 9 * Math.cos(ang - 0.4), b.y - 9 * Math.sin(ang - 0.4));
      mctx.moveTo(b.x, b.y);
      mctx.lineTo(b.x - 9 * Math.cos(ang + 0.4), b.y - 9 * Math.sin(ang + 0.4));
      mctx.stroke();
    } else if (mk.type === 'circle') {
      const c = w2s(mk.x, mk.y);
      mctx.strokeStyle = '#f2b441';
      mctx.lineWidth = 1.4;
      mctx.setLineDash([5, 4]);
      mctx.beginPath();
      mctx.arc(c.x, c.y, mk.r * scale, 0, Math.PI * 2);
      mctx.stroke();
      mctx.setLineDash([]);
    } else if (mk.type === 'tdoa') {
      drawTDOACurve(mk.sA, mk.sB, mk.dt, false);
    }
    mctx.restore();
  }

  function drawTDOACurve(idA, idB, dtSec, isPreview) {
    const sA = state.sensors.find(s => s.id === idA);
    const sB = state.sensors.find(s => s.id === idB);
    if (!sA || !sB || sA === sB) return;

    const dAB = dist(sA, sB);
    const c = dAB / 2;
    const deltaD = dtSec * SPEED_OF_SOUND; // d(P,B) - d(P,A)
    const a = deltaD / 2;
    if (Math.abs(a) >= c * 0.995) return; // physically unreachable Δt

    const b = Math.sqrt(Math.max(1, c * c - a * a));
    const mx = (sA.x + sB.x) / 2;
    const my = (sA.y + sB.y) / 2;
    const ux = (sB.x - sA.x) / dAB;
    const uy = (sB.y - sA.y) / dAB;
    const vx = -uy;
    const vy = ux;

    mctx.save();
    mctx.strokeStyle = isPreview ? 'rgba(87, 224, 230, 0.85)' : 'rgba(78, 242, 138, 0.82)';
    mctx.lineWidth = isPreview ? 1.8 : 1.6;
    if (isPreview) mctx.setLineDash([5, 4]);
    mctx.beginPath();
    let started = false;
    for (let s = -3.0; s <= 3.0; s += 0.05) {
      const xl = -a * Math.cosh(s);
      const yl = b * Math.sinh(s);
      const wx = mx + xl * ux + yl * vx;
      const wy = my + xl * uy + yl * vy;
      const sp = w2s(wx, wy);
      if (!started) { mctx.moveTo(sp.x, sp.y); started = true; }
      else mctx.lineTo(sp.x, sp.y);
    }
    mctx.stroke();
    mctx.setLineDash([]);
    mctx.restore();
  }

  // =========================================================================
  // OSCILLOSCOPE CANVAS RENDERING
  // =========================================================================
  const scopeCanvas = document.getElementById('scope-canvas');
  const sctx = scopeCanvas.getContext('2d');

  function renderScope() {
    const W = scopeCanvas.width, H = scopeCanvas.height;
    sctx.fillStyle = '#050906';
    sctx.fillRect(0, 0, W, H);

    if (state.breakerTripped) {
      sctx.fillStyle = 'rgba(242, 84, 73, 0.25)';
      sctx.font = 'bold 13px Courier New';
      sctx.fillText('NO BUS POWER — SCOPE OFFLINE', W * 0.2, H * 0.5);
      return;
    }

    const rowH = H / 3;
    const colors = ['#4ef28a', '#f2b441', '#57e0e6'];
    const viewEndTime = state.simTime + state.tapeOffset;
    const viewStartTime = viewEndTime - SCOPE_WINDOW_SEC;

    // Shared vertical time grid lines (every 2 seconds)
    sctx.strokeStyle = 'rgba(46, 92, 60, 0.25)';
    sctx.lineWidth = 1;
    for (let i = 1; i < 10; i++) {
      const x = (W / 10) * i;
      sctx.beginPath();
      sctx.moveTo(x, 0); sctx.lineTo(x, H);
      sctx.stroke();
    }

    for (let ch = 0; ch < 3; ch++) {
      const y0 = ch * rowH;
      const midY = y0 + rowH / 2;
      const sensor = state.sensors.find(s => s.id === state.channels[ch]);
      const col = colors[ch];

      // Row divider & center zero line
      sctx.strokeStyle = '#1d3826';
      sctx.lineWidth = 1;
      sctx.beginPath();
      sctx.moveTo(0, y0); sctx.lineTo(W, y0);
      sctx.stroke();

      if (!sensor) continue;

      if (sensor.type === 'RF') {
        // RF SPECTRUM ANALYZER (20..120 MHz)
        const lagFrames = Math.round(Math.abs(state.tapeOffset) * RF_SAMPLE_RATE);
        const idx = (sensor.rfHead - 1 - lagFrames + RF_BUFFER_LEN * 4) % RF_BUFFER_LEN;
        const bins = sensor.rfHistory[idx];

        // Player Jammer band highlight
        if (state.jammer.on) {
          const xLo = ((state.jammer.freq - state.jammer.bandwidth - 20) / 100) * W;
          const xHi = ((state.jammer.freq + state.jammer.bandwidth - 20) / 100) * W;
          sctx.fillStyle = 'rgba(242, 180, 65, 0.16)';
          sctx.fillRect(xLo, y0 + 2, xHi - xLo, rowH - 4);
        }

        sctx.strokeStyle = col;
        sctx.fillStyle = 'rgba(78, 242, 138, 0.12)';
        sctx.lineWidth = 1.4;
        sctx.beginPath();
        sctx.moveTo(0, y0 + rowH - 4);
        for (let i = 0; i < RF_BINS; i++) {
          const x = (i / (RF_BINS - 1)) * W;
          const y = y0 + rowH - 4 - bins[i] * (rowH - 18);
          sctx.lineTo(x, y);
        }
        sctx.lineTo(W, y0 + rowH - 4);
        sctx.fill();
        sctx.stroke();

        // Frequency axis labels
        sctx.fillStyle = 'rgba(183, 242, 201, 0.5)';
        sctx.font = '8px Courier New';
        for (const f of [30, 50, 70, 90, 110]) {
          const fx = ((f - 20) / 100) * W;
          sctx.fillText(`${f}M`, fx - 8, y0 + rowH - 2);
        }
      } else {
        // TIME-DOMAIN WAVEFORM (SEIS or ACOU)
        sctx.strokeStyle = 'rgba(78, 242, 138, 0.16)';
        sctx.beginPath();
        sctx.moveTo(0, midY); sctx.lineTo(W, midY);
        sctx.stroke();

        const visibleSamples = SCOPE_WINDOW_SEC * SAMPLE_RATE;
        const lagSamples = Math.round(Math.abs(state.tapeOffset) * SAMPLE_RATE);

        sctx.strokeStyle = sensor.jammedLevel > 0 ? '#f25449' : col;
        sctx.lineWidth = 1.4;
        sctx.beginPath();
        for (let i = 0; i < visibleSamples; i++) {
          const back = lagSamples + (visibleSamples - 1 - i);
          const bufIdx = (sensor.bufHead - 1 - back + BUFFER_LEN * 4) % BUFFER_LEN;
          const v = sensor.buf[bufIdx];
          const x = (i / (visibleSamples - 1)) * W;
          const y = midY - v * (rowH * 0.42);
          i === 0 ? sctx.moveTo(x, y) : sctx.lineTo(x, y);
        }
        sctx.stroke();
      }

      // Channel Tag Overlay
      sctx.fillStyle = 'rgba(5, 9, 6, 0.78)';
      sctx.fillRect(4, y0 + 3, 128, 13);
      sctx.fillStyle = col;
      sctx.font = 'bold 10px Courier New';
      const jamTag = sensor.jammedLevel > 0 ? ' [JAM!]' : '';
      sctx.fillText(`CH${ch + 1}: ${sensor.id} (${sensor.type})${jamTag}`, 7, y0 + 13);
    }

    // Draw Time Calipers (t1 & t2) across time-domain channels
    const drawCaliper = (tVal, color, label) => {
      if (tVal === null) return;
      const frac = (tVal - viewStartTime) / SCOPE_WINDOW_SEC;
      if (frac < 0 || frac > 1) return;
      const x = frac * W;
      sctx.strokeStyle = color;
      sctx.lineWidth = 1.4;
      sctx.setLineDash([4, 3]);
      sctx.beginPath();
      sctx.moveTo(x, 0); sctx.lineTo(x, H);
      sctx.stroke();
      sctx.setLineDash([]);
      sctx.fillStyle = color;
      sctx.font = 'bold 9px Courier New';
      sctx.fillText(`${label} ${tVal.toFixed(2)}s`, Math.min(W - 58, x + 3), 12);
    };
    drawCaliper(state.caliperT1, '#4ef28a', 't1');
    drawCaliper(state.caliperT2, '#f2b441', 't2');
  }

  // =========================================================================
  // TELEMETRY & UI SYNC
  // =========================================================================
  function updateTelemetry() {
    document.getElementById('clock-val').textContent = fmtTime(state.simTime);

    const bhp = document.getElementById('bunker-hp');
    bhp.textContent = `${state.bunkerHp}%`;
    bhp.className = 'val ' + (state.bunkerHp <= 35 ? 'crit' : state.bunkerHp <= 70 ? 'warn' : '');

    document.getElementById('shells-val').textContent = String(state.shells);

    const rfr = document.getElementById('rf-risk-val');
    if (state.rfExposure > 60) { rfr.textContent = 'HIGH!'; rfr.className = 'val crit'; }
    else if (state.rfExposure > 25) { rfr.textContent = 'MED'; rfr.className = 'val warn'; }
    else { rfr.textContent = 'LOW'; rfr.className = 'val'; }

    const pwr = document.getElementById('pwr-val');
    pwr.textContent = `${state.powerPct}%`;
    pwr.className = 'val ' + (state.powerPct > 100 ? 'crit' : state.powerPct > 85 ? 'warn' : '');

    const led = document.getElementById('sys-led');
    led.className = 'led ' + (state.breakerTripped || state.bunkerHp <= 35 ? 'led-red' : state.powerPct > 90 ? 'led-amber' : 'led-green');

    // Caliper Δt readout
    const calEl = document.getElementById('caliper-readout');
    if (state.caliperT1 !== null && state.caliperT2 !== null) {
      const dt = state.caliperT2 - state.caliperT1;
      calEl.textContent = `Δt: ${dt >= 0 ? '+' : ''}${dt.toFixed(2)}s`;
    } else {
      calEl.textContent = 'Δt: --.--s';
    }

    // Selected unit display
    const u = state.friendlies.find(f => f.id === state.selectedUnitId);
    const lbl = document.getElementById('selected-unit-label');
    if (u && u.alive) {
      const extra = u.type === 'RECON' ? ` [${u.sensorsLeft} SENS]` : '';
      lbl.textContent = `${u.id} (${u.order})${extra}`;
    } else {
      lbl.textContent = 'NONE';
    }
  }

  function populateSensorSelects() {
    const chIds = ['ch1-select', 'ch2-select', 'ch3-select'];
    chIds.forEach((domId, idx) => {
      const sel = document.getElementById(domId);
      sel.innerHTML = '';
      for (const s of state.sensors) {
        const opt = document.createElement('option');
        opt.value = s.id;
        opt.textContent = `${s.id} [${s.type}]`;
        sel.appendChild(opt);
      }
      sel.value = state.channels[idx] || state.sensors[0].id;
    });

    const acouSensors = state.sensors.filter(s => s.type === 'ACOU');
    for (const [domId, curVal] of [['tdoa-a', state.tdoaA], ['tdoa-b', state.tdoaB]]) {
      const sel = document.getElementById(domId);
      sel.innerHTML = '';
      for (const s of acouSensors) {
        const opt = document.createElement('option');
        opt.value = s.id;
        opt.textContent = s.id;
        sel.appendChild(opt);
      }
      if (acouSensors.some(s => s.id === curVal)) sel.value = curVal;
    }
  }

  function syncJammerBtn() {
    const btn = document.getElementById('btn-jammer-toggle');
    btn.textContent = state.jammer.on ? 'JAMMER: ON' : 'JAMMER: OFF';
    btn.classList.toggle('active', state.jammer.on);
  }

  function syncUIControls() {
    populateSensorSelects();
    syncJammerBtn();
    document.getElementById('jammer-freq').value = state.jammer.freq;
    document.getElementById('jammer-freq-val').textContent = `${state.jammer.freq} MHz`;
    document.getElementById('jammer-pwr').value = state.jammer.powerLevel;
    document.getElementById('jammer-pwr-val').textContent = ['', 'LOW', 'MED', 'HIGH'][state.jammer.powerLevel];
    document.getElementById('tape-slider').value = 0;
    document.getElementById('tape-offset-label').textContent = 'LIVE';
    const rbtn = document.getElementById('btn-relay-mode');
    rbtn.textContent = state.useRelay ? 'COMMS: RELAY' : 'COMMS: DIRECT';
    rbtn.classList.toggle('danger-btn', !state.useRelay);
  }

  function updateBreakerUI() {
    document.getElementById('breaker-overlay').classList.toggle('hidden', !state.breakerTripped);
  }

  function updateEndBanner() {
    const banner = document.getElementById('end-banner');
    banner.classList.toggle('hidden', !state.ended);
    banner.classList.toggle('defeat', !state.victory);
    document.getElementById('end-title').textContent = state.victory ? 'OPERATION SUCCESS' : 'SIGNAL TERMINATED';
    document.getElementById('end-reason').textContent = state.endReason;
    document.getElementById('btn-toggle-truth').textContent = `GROUND TRUTH: ${state.showTruth ? 'ON' : 'OFF'}`;
  }

  // =========================================================================
  // ORDERS & PLAYER INTERACTION
  // =========================================================================
  function recordRadioTransmission(weight = 14) {
    if (!state.useRelay || !state.relayAlive) {
      state.rfExposure = Math.min(100, state.rfExposure + weight);
    }
  }

  function issueArtillery(wx, wy) {
    if (state.breakerTripped) return;
    if (state.shells <= 0) {
      addLog('warn', 'ARTY BATTERY: OUT OF AMMUNITION!');
      return;
    }
    state.shells--;
    recordRadioTransmission(18);
    const flight = 12;
    state.pendingShells.push({
      tx: wx, ty: wy,
      launchTime: state.simTime,
      impactTime: state.simTime + flight,
      friendly: true,
      radius: 250,
      damage: 145
    });
    emitAcoustic(BUNKER_POS.x - 120, BUNKER_POS.y, 1.15, 'FRIENDLY ARTY LAUNCH');
    sfx.boom(0.45);
    addLog('sys', `FIRE MISSION QUEUED -> ${worldToGrid(wx, wy)} (${Math.round(wx)}m,${Math.round(wy)}m). SPLASH IN ${flight}s.`);
  }

  function setTool(tool) {
    state.activeTool = tool;
    state.pendingOrder = null;
    state.dragStart = null;
    state.dragCurrent = null;
    document.querySelectorAll('.tool-btn').forEach(b => b.classList.toggle('active', b.dataset.tool === tool));
    document.querySelectorAll('.ord-btn').forEach(b => b.classList.remove('active'));
    document.getElementById('tdoa-bar').classList.toggle('hidden', tool !== 'tdoa');
    sfx.click(720);
  }

  // Map mouse events
  mapCanvas.addEventListener('mousemove', (e) => {
    const rect = mapCanvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const w = s2w(sx, sy);
    state.mouseWorld = w;
    document.getElementById('coord-readout').textContent =
      `GRID ${worldToGrid(w.x, w.y)} | ${Math.round(w.x)}m, ${Math.round(w.y)}m`;
    if (state.dragStart) state.dragCurrent = w;
  });

  mapCanvas.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || state.breakerTripped) return;
    sfx.ensure();
    const rect = mapCanvas.getBoundingClientRect();
    const w = s2w(e.clientX - rect.left, e.clientY - rect.top);

    // Pending order click (MOVE / PROBE / ARTY)
    if (state.pendingOrder) {
      if (state.pendingOrder === 'arty') {
        issueArtillery(w.x, w.y);
      } else {
        const u = state.friendlies.find(f => f.id === state.selectedUnitId && f.alive);
        if (u) {
          recordRadioTransmission(12);
          u.order = state.pendingOrder === 'probe' ? 'PROBE' : 'MOVE';
          u.target = { x: w.x, y: w.y };
          if (u.order === 'PROBE') u.probeOrigin = { x: u.x, y: u.y };
          addLog('info', `ORDER -> ${u.id}: ${u.order} TO ${worldToGrid(w.x, w.y)}.`);
        }
      }
      state.pendingOrder = null;
      document.querySelectorAll('.ord-btn').forEach(b => b.classList.remove('active'));
      sfx.click(860);
      return;
    }

    if (state.activeTool === 'cmd') {
      // Check click on friendly unit
      for (const u of state.friendlies) {
        if (u.alive && dist(w, { x: u.reportedX, y: u.reportedY }) < 130) {
          state.selectedUnitId = u.id;
          sfx.click(820);
          return;
        }
      }
      // Check click on sensor -> patch into CH-1 (shift=CH-2, alt=CH-3)
      for (const s of state.sensors) {
        if (s.alive && dist(w, s) < 115) {
          const ch = e.shiftKey ? 1 : e.altKey ? 2 : 0;
          state.channels[ch] = s.id;
          populateSensorSelects();
          addLog('sys', `PATCHED ${s.id} (${s.type}) -> CH-${ch + 1}`);
          sfx.click(960);
          return;
        }
      }
    } else if (state.activeTool === 'pin') {
      const lbl = document.getElementById('pin-type').value;
      state.marks.push({ type: 'pin', x: w.x, y: w.y, label: lbl, stamp: fmtTime(state.simTime) });
      sfx.click(640);
    } else if (state.activeTool === 'arrow' || state.activeTool === 'circle' || state.activeTool === 'ruler') {
      state.dragStart = w;
      state.dragCurrent = w;
    } else if (state.activeTool === 'erase') {
      // Remove closest mark
      let bestIdx = -1, bestD = 240;
      state.marks.forEach((mk, idx) => {
        let d = Infinity;
        if (mk.type === 'pin' || mk.type === 'circle') d = dist(w, mk);
        else if (mk.type === 'arrow') d = Math.min(dist(w, { x: mk.x1, y: mk.y1 }), dist(w, { x: mk.x2, y: mk.y2 }));
        else if (mk.type === 'tdoa') d = 160; // allow clicking anywhere to pop last TDOA if no closer mark
        if (d < bestD) { bestD = d; bestIdx = idx; }
      });
      if (bestIdx >= 0) {
        state.marks.splice(bestIdx, 1);
        sfx.click(400);
      }
    }
  });

  window.addEventListener('mouseup', () => {
    if (!state.dragStart || !state.dragCurrent) return;
    const a = state.dragStart, b = state.dragCurrent;
    if (dist(a, b) > 50) {
      if (state.activeTool === 'arrow') {
        state.marks.push({ type: 'arrow', x1: a.x, y1: a.y, x2: b.x, y2: b.y });
        sfx.click(640);
      } else if (state.activeTool === 'circle') {
        state.marks.push({ type: 'circle', x: a.x, y: a.y, r: dist(a, b) });
        sfx.click(640);
      }
    }
    state.dragStart = null;
    state.dragCurrent = null;
  });

  // Oscilloscope Caliper clicks (L-click = t1, R-click or Shift+Click = t2)
  scopeCanvas.addEventListener('contextmenu', e => e.preventDefault());
  scopeCanvas.addEventListener('mousedown', (e) => {
    const rect = scopeCanvas.getBoundingClientRect();
    const frac = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    const viewEndTime = state.simTime + state.tapeOffset;
    const clickedTime = viewEndTime - SCOPE_WINDOW_SEC + frac * SCOPE_WINDOW_SEC;
    if (e.button === 2 || e.shiftKey) {
      state.caliperT2 = clickedTime;
    } else {
      state.caliperT1 = clickedTime;
    }
    sfx.click(920, 0.02);
  });

  // Toolbar & Order Buttons
  document.querySelectorAll('.tool-btn').forEach(btn => {
    btn.addEventListener('click', () => setTool(btn.dataset.tool));
  });
  document.getElementById('btn-clear-marks').addEventListener('click', () => {
    state.marks = [];
    sfx.click(420);
  });

  document.querySelectorAll('.ord-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (state.breakerTripped) return;
      const ord = btn.dataset.order;
      const u = state.friendlies.find(f => f.id === state.selectedUnitId && f.alive);

      if (ord === 'arty') {
        setTool('cmd');
        state.pendingOrder = 'arty';
        btn.classList.add('active');
        addLog('sys', 'ARTY READY — CLICK TARGET COORDINATE ON MAP.');
        return;
      }
      if (!u) {
        addLog('warn', 'SELECT A FRIENDLY COMPANY ON THE MAP FIRST.');
        return;
      }
      if (ord === 'hold') {
        recordRadioTransmission(10);
        u.order = 'HOLD';
        u.target = null;
        addLog('info', `ORDER -> ${u.id}: HOLD & ENTRENCH AT ${worldToGrid(u.x, u.y)}.`);
        sfx.click(780);
      } else if (ord === 'deploy-seis' || ord === 'deploy-acou') {
        if (u.type !== 'RECON' || u.sensorsLeft <= 0) {
          addLog('warn', `${u.id} HAS NO DEPLOYABLE SENSORS (USE ALPHA RECON).`);
          return;
        }
        u.sensorsLeft--;
        const sType = ord === 'deploy-seis' ? 'SEIS' : 'ACOU';
        const id = `${sType === 'SEIS' ? 'S' : 'A'}-${state.nextSensorId++}`;
        state.sensors.push(makeSensor(id, sType, u.x, u.y, sType === 'SEIS' ? 1050 : 3800));
        populateSensorSelects();
        addLog('sys', `${u.id} DEPLOYED ${sType} SENSOR ${id} AT ${worldToGrid(u.x, u.y)}.`);
        sfx.click(980);
      } else {
        setTool('cmd');
        state.pendingOrder = ord;
        btn.classList.add('active');
        addLog('sys', `${u.id}: CLICK DESTINATION ON MAP (${ord.toUpperCase()}).`);
      }
    });
  });

  // Channel Selects
  ['ch1-select', 'ch2-select', 'ch3-select'].forEach((domId, idx) => {
    document.getElementById(domId).addEventListener('change', (e) => {
      state.channels[idx] = e.target.value;
      sfx.click(760);
    });
  });

  // Tape Rewind Controls
  const tapeSlider = document.getElementById('tape-slider');
  tapeSlider.addEventListener('input', () => {
    state.tapeOffset = parseFloat(tapeSlider.value);
    document.getElementById('tape-offset-label').textContent =
      state.tapeOffset === 0 ? 'LIVE' : `${state.tapeOffset.toFixed(1)}s`;
  });
  document.getElementById('btn-tape-live').addEventListener('click', () => {
    state.tapeOffset = 0;
    tapeSlider.value = 0;
    document.getElementById('tape-offset-label').textContent = 'LIVE';
    sfx.click(820);
  });
  document.getElementById('btn-clear-caliper').addEventListener('click', () => {
    state.caliperT1 = null;
    state.caliperT2 = null;
    sfx.click(520);
  });

  // TDOA Controls
  const tdoaSlider = document.getElementById('tdoa-dt-slider');
  const tdoaNum = document.getElementById('tdoa-dt-num');
  const syncTdoaDt = (val) => {
    const v = clamp(parseFloat(val) || 0, -12, 12);
    state.tdoaDt = v;
    tdoaSlider.value = clamp(v, -10, 10);
    tdoaNum.value = v.toFixed(2);
  };
  document.getElementById('tdoa-a').addEventListener('change', e => { state.tdoaA = e.target.value; });
  document.getElementById('tdoa-b').addEventListener('change', e => { state.tdoaB = e.target.value; });
  tdoaSlider.addEventListener('input', () => syncTdoaDt(tdoaSlider.value));
  tdoaNum.addEventListener('input', () => syncTdoaDt(tdoaNum.value));
  document.getElementById('btn-tdoa-from-caliper').addEventListener('click', () => {
    if (state.caliperT1 !== null && state.caliperT2 !== null) {
      syncTdoaDt(state.caliperT2 - state.caliperT1);
      sfx.click(900);
    } else {
      addLog('warn', 'SET t1 (L-CLICK) AND t2 (R-CLICK) ON SCOPE FIRST.');
    }
  });
  document.getElementById('btn-tdoa-commit').addEventListener('click', () => {
    state.marks.push({ type: 'tdoa', sA: state.tdoaA, sB: state.tdoaB, dt: state.tdoaDt });
    addLog('sys', `PLOTTED TDOA CURVE: ${state.tdoaA}→${state.tdoaB} (Δt=${state.tdoaDt.toFixed(2)}s)`);
    sfx.click(980);
  });

  // EW Jammer & Relay Controls
  document.getElementById('btn-jammer-toggle').addEventListener('click', () => {
    if (state.breakerTripped) return;
    state.jammer.on = !state.jammer.on;
    syncJammerBtn();
    sfx.staticBurst(0.12);
    addLog('sys', `EW JAMMER ${state.jammer.on ? `ENGAGED @ ${state.jammer.freq} MHz` : 'OFFLINE'}.`);
  });
  document.getElementById('jammer-freq').addEventListener('input', (e) => {
    state.jammer.freq = parseInt(e.target.value, 10);
    document.getElementById('jammer-freq-val').textContent = `${state.jammer.freq} MHz`;
  });
  document.getElementById('jammer-pwr').addEventListener('input', (e) => {
    state.jammer.powerLevel = parseInt(e.target.value, 10);
    document.getElementById('jammer-pwr-val').textContent = ['', 'LOW', 'MED', 'HIGH'][state.jammer.powerLevel];
  });
  document.getElementById('btn-relay-mode').addEventListener('click', () => {
    state.useRelay = !state.useRelay;
    const btn = document.getElementById('btn-relay-mode');
    btn.textContent = state.useRelay ? 'COMMS: RELAY' : 'COMMS: DIRECT';
    btn.classList.toggle('danger-btn', !state.useRelay);
    sfx.click(700);
  });

  // Top bar, Breaker, End Banner, Manual
  document.getElementById('scenario-select').addEventListener('change', (e) => {
    loadScenario(parseInt(e.target.value, 10));
    sfx.click(780);
  });
  document.getElementById('btn-restart').addEventListener('click', () => loadScenario(state.scenarioId));
  document.getElementById('btn-end-restart').addEventListener('click', () => loadScenario(state.scenarioId));
  document.getElementById('btn-reset-breaker').addEventListener('click', () => {
    state.breakerTripped = false;
    state.overloadTimer = 0;
    updateBreakerUI();
    sfx.click(540, 0.08);
    addLog('sys', 'MAIN BREAKER MANUALLY RE-ENGAGED.');
  });
  document.getElementById('btn-reveal').addEventListener('click', () => {
    if (!state.ended) triggerEnd(false, 'OPERATION ABORTED BY COMMANDER — GROUND TRUTH UNLOCKED');
  });
  document.getElementById('btn-toggle-truth').addEventListener('click', () => {
    state.showTruth = !state.showTruth;
    document.getElementById('btn-toggle-truth').textContent = `GROUND TRUTH: ${state.showTruth ? 'ON' : 'OFF'}`;
    sfx.click(720);
  });
  document.getElementById('btn-audio').addEventListener('click', (e) => {
    sfx.enabled = !sfx.enabled;
    e.target.textContent = `SFX: ${sfx.enabled ? 'ON' : 'OFF'}`;
  });

  const modal = document.getElementById('manual-modal');
  document.getElementById('btn-manual').addEventListener('click', () => modal.classList.remove('hidden'));
  document.getElementById('btn-close-manual').addEventListener('click', () => modal.classList.add('hidden'));
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      modal.classList.add('hidden');
      state.pendingOrder = null;
      document.querySelectorAll('.ord-btn').forEach(b => b.classList.remove('active'));
    }
  });

  // =========================================================================
  // MAIN LOOP
  // =========================================================================
  let lastFrame = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;
    stepSim(dt);
    renderMap();
    renderScope();
    updateTelemetry();
    requestAnimationFrame(loop);
  }

  window.addEventListener('resize', resizeCanvases);
  resizeCanvases();
  loadScenario(0);
  requestAnimationFrame(loop);
})();
