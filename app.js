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
      'Left-click anywhere on the map to place a yellow X suspect marker. Right-click a marker to erase it.'
    ],
    measure: [
      'MEASURE',
      'Click and drag between two points on the map to measure distance (meters) and tank travel time (seconds).'
    ],
    arty: [
      'FIRE ARTILLERY',
      'Shells take 10 seconds to land! Click AHEAD of moving enemies (or on crossed sound curves) to fire.'
    ]
  };

  // =========================================================================
  // SIMPLE SYNTH AUDIO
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
  }
  const sfx = new AnalogAudio();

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
  const state = {
    missionId: 0,
    simTime: 0,
    ended: false,
    victory: false,
    endReason: '',
    showTruth: false,

    bunkerHp: 100,
    shells: 10,

    friendlies: [],
    enemies: [],
    sensors: [],
    acousticEvents: [],
    explosions: [],
    pendingShells: [],

    activeTool: 'move', // move | mark | measure | arty
    selectedUnitId: 'BRAVO',
    hoveredSensorId: null,

    marks: [], // {type:'pin', x, y, stamp} | {type:'tdoa', sA, sB, dt}
    dragStart: null,
    dragCurrent: null,

    tapeOffset: 0,
    caliperT1: null,
    caliperT2: null,
    sampleAccum: 0,

    tdoaA: 'MIC-1',
    tdoaB: 'MIC-2',
    tdoaDt: 0,

    nextEnemySalvoTime: 9999,
    enemySalvoCount: 0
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
    state.shells = 10;
    state.acousticEvents = [];
    state.explosions = [];
    state.pendingShells = [];
    state.marks = [];
    state.dragStart = null;
    state.dragCurrent = null;
    state.tapeOffset = 0;
    state.caliperT1 = null;
    state.caliperT2 = null;
    state.sampleAccum = 0;

    document.getElementById('log-feed').innerHTML = '';
    document.getElementById('tape-slider').value = 0;
    document.getElementById('tape-offset-label').textContent = 'LIVE';
    document.querySelectorAll('.mission-btn').forEach(b => {
      b.classList.toggle('active', parseInt(b.dataset.mission, 10) === id);
    });

    // Two clear friendly squads
    state.friendlies = [
      {
        id: 'BRAVO', role: 'ANTI-TANK',
        x: 2820, y: 2000, hp: 160, maxHp: 160,
        speed: 24, range: 350, dps: 28,
        target: null, alive: true, inCombat: false,
        reportTimer: 0, noiseScale: 0.35
      },
      {
        id: 'ALPHA', role: 'SCOUT',
        x: 2480, y: 1580, hp: 90, maxHp: 90,
        speed: 44, range: 300, dps: 10,
        target: null, alive: true, inCombat: false,
        reportTimer: 0, noiseScale: 0.15
      }
    ];
    state.selectedUnitId = 'BRAVO';

    state.enemies = [];

    if (id === 0) {
      // MISSION 1: THE CONVOY (Super clear 4 road sensors)
      state.sensors = [
        makeSensor('N-1', 'NORTH-1 (WEST)', 'SEIS', 1050, 920, 1050, '#4ef28a'),
        makeSensor('N-2', 'NORTH-2 (BRIDGE)', 'SEIS', 2020, 1010, 1050, '#4ef28a'),
        makeSensor('S-1', 'SOUTH-1 (WEST)', 'SEIS', 1050, 3080, 1050, '#f2b441'),
        makeSensor('S-2', 'SOUTH-2 (BRIDGE)', 'SEIS', 2020, 2990, 1050, '#f2b441')
      ];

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
        'Heavy enemy TANKS are driving down either the North or South road (radio-silent). A DECOY truck is blasting radio on the other road. Destroy the TANKS before they reach HQ BUNKER!';
      document.getElementById('scope-title').textContent = 'ROAD MOVEMENT SENSORS (4 LIVE FEEDS)';
      document.getElementById('wave-legend').innerHTML =
        '<b>BIG SLOW WAVES + NO RADIO</b> = REAL TANKS &nbsp;|&nbsp; <b>SMALL FAST RIPPLES + [RADIO!]</b> = DECOY TRUCK';

      addLog('sys', 'MISSION 1 STARTED: Watch NORTH-1..2 and SOUTH-1..2 graphs on the right.');
      addLog('info', 'TIP: Move BRAVO (Anti-Tank) onto the real road, or use [4. FIRE ARTILLERY] ahead of the tanks!');
    } else {
      // MISSION 2: HIDDEN ARTILLERY (3 sound microphones + easy curve locator)
      state.sensors = [
        makeSensor('MIC-1', 'MIC-1 (NORTH)', 'ACOU', 1650, 580, 4200, '#4ef28a'),
        makeSensor('MIC-2', 'MIC-2 (CENTER)', 'ACOU', 2480, 2000, 4200, '#f2b441'),
        makeSensor('MIC-3', 'MIC-3 (SOUTH)', 'ACOU', 1650, 3420, 4200, '#57e0e6')
      ];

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

      state.nextEnemySalvoTime = 5; // Fires quickly so you see spikes right away!
      state.enemySalvoCount = 0;

      document.getElementById('tdoa-bar').classList.remove('hidden');
      populateTdoaSelects();
      document.getElementById('objective-text').textContent =
        'A hidden ENEMY GUN west of the river is walking artillery toward your Bunker! Measure the time gap (Δt) between MIC spikes, draw 2 curves to cross them, and shell the X!';
      document.getElementById('scope-title').textContent = 'SOUND MICROPHONES (SPEED OF SOUND = 343 m/s)';
      document.getElementById('wave-legend').innerHTML =
        '<b>STEP 1:</b> Left-click spike A (t1), Right-click spike B (t2) on graphs &nbsp;|&nbsp; <b>STEP 2:</b> Click <b>DRAW CURVE ON MAP</b>. Cross 2 curves to find the gun!';

      addLog('sys', 'MISSION 2 STARTED: First enemy cannon shot incoming in 5 seconds...');
      addLog('warn', 'Watch MIC-1, MIC-2, MIC-3 for sharp sound spikes arriving at slightly different times!');
    }

    setTool('move');
    updateRevealBtn();
    updateEndBanner();
  }

  function populateTdoaSelects() {
    for (const [domId, defVal] of [['tdoa-a', 'MIC-1'], ['tdoa-b', 'MIC-2']]) {
      const sel = document.getElementById(domId);
      sel.innerHTML = '';
      for (const s of state.sensors) {
        const opt = document.createElement('option');
        opt.value = s.id;
        opt.textContent = s.id;
        sel.appendChild(opt);
      }
      sel.value = defVal;
    }
    state.tdoaA = 'MIC-1';
    state.tdoaB = 'MIC-2';
    state.tdoaDt = 0;
    document.getElementById('tdoa-dt-num').value = '0.00';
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
    if (state.ended) return;
    state.simTime += dt;

    // 1. Enemy Artillery Salvo (Mission 2)
    const bat = state.enemies.find(e => e.alive && e.isBattery);
    if (bat && state.simTime >= state.nextEnemySalvoTime) {
      state.enemySalvoCount++;
      state.nextEnemySalvoTime = state.simTime + 24;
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
      addLog('warn', `ENEMY GUN FIRED SALVO #${state.enemySalvoCount}! Check MIC-1 / MIC-2 / MIC-3 spikes!`);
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
        const mult = (u.id === 'BRAVO' && enemyInRange.type === 'TANKS') ? 1.5 : 1.0;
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

      if (u.target) {
        const d = dist(u, u.target);
        if (d < 16) {
          addLog('info', `${u.id} arrived at ${worldToGrid(u.x, u.y)} and holding.`);
          u.target = null;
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
    if (!victory) { sfx.boom(1.0); triggerCRTShake(); }
    addLog(victory ? 'sys' : 'crit', reason);
    updateEndBanner();
    updateRevealBtn();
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

    // Friendly Squads
    for (const u of state.friendlies) {
      if (!u.alive) continue;
      const p = w2s(u.x, u.y);
      const selected = u.id === state.selectedUnitId;

      if (u.target) {
        const tp = w2s(u.target.x, u.target.y);
        mctx.strokeStyle = 'rgba(78, 242, 138, 0.55)';
        mctx.setLineDash([4, 4]);
        mctx.lineWidth = 1.5;
        mctx.beginPath();
        mctx.moveTo(p.x, p.y); mctx.lineTo(tp.x, tp.y);
        mctx.stroke();
        mctx.setLineDash([]);
      }

      mctx.fillStyle = selected ? '#4ef28a' : '#143822';
      mctx.strokeStyle = selected ? '#ffffff' : '#4ef28a';
      mctx.lineWidth = selected ? 2.2 : 1.5;
      mctx.fillRect(p.x - 8, p.y - 6, 16, 12);
      mctx.strokeRect(p.x - 8, p.y - 6, 16, 12);

      mctx.fillStyle = selected ? '#ffffff' : '#9ff5bc';
      mctx.font = 'bold 10px Courier New';
      mctx.fillText(`${u.id} [${u.role}]`, p.x - 24, p.y - 10);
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

    // User Markings (Pins + TDOA Curves)
    for (const mk of state.marks) {
      if (mk.type === 'pin') {
        const p = w2s(mk.x, mk.y);
        mctx.strokeStyle = '#f2b441';
        mctx.lineWidth = 2;
        mctx.beginPath();
        mctx.moveTo(p.x - 6, p.y - 6); mctx.lineTo(p.x + 6, p.y + 6);
        mctx.moveTo(p.x + 6, p.y - 6); mctx.lineTo(p.x - 6, p.y + 6);
        mctx.stroke();
        mctx.fillStyle = '#f2b441';
        mctx.font = 'bold 9px Courier New';
        mctx.fillText(`@${mk.stamp}`, p.x + 8, p.y + 3);
      } else if (mk.type === 'tdoa') {
        drawTDOACurve(mk.sA, mk.sB, mk.dt, false);
      }
    }

    // Mission 2 live TDOA preview curve when Δt is measured!
    if (state.missionId === 1 && (state.caliperT1 !== null && state.caliperT2 !== null || state.tdoaDt !== 0)) {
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
    const a = (dtSec * SPEED_OF_SOUND) / 2;
    if (Math.abs(a) >= c * 0.995) return;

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
  // OSCILLOSCOPE RENDERING (ALL SENSORS VISIBLE AT ONCE)
  // =========================================================================
  function renderScope() {
    const W = scopeCanvas.width, H = scopeCanvas.height;
    sctx.fillStyle = '#050906';
    sctx.fillRect(0, 0, W, H);

    const n = state.sensors.length;
    if (n === 0) return;
    const rowH = H / n;
    const viewEndTime = state.simTime + state.tapeOffset;
    const viewStartTime = viewEndTime - SCOPE_WINDOW_SEC;

    // Vertical time grid
    sctx.strokeStyle = 'rgba(46, 92, 60, 0.24)';
    sctx.lineWidth = 1;
    for (let i = 1; i < 9; i++) {
      const x = (W / 9) * i;
      sctx.beginPath();
      sctx.moveTo(x, 0); sctx.lineTo(x, H);
      sctx.stroke();
    }

    const visibleSamples = SCOPE_WINDOW_SEC * SAMPLE_RATE;
    const lagSamples = Math.round(Math.abs(state.tapeOffset) * SAMPLE_RATE);

    state.sensors.forEach((sens, idx) => {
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

      // Waveform
      sctx.strokeStyle = isHover ? '#ffffff' : sens.color;
      sctx.lineWidth = 1.6;
      sctx.beginPath();
      for (let i = 0; i < visibleSamples; i++) {
        const back = lagSamples + (visibleSamples - 1 - i);
        const bufIdx = (sens.bufHead - 1 - back + BUFFER_LEN * 4) % BUFFER_LEN;
        const v = sens.buf[bufIdx];
        const x = (i / (visibleSamples - 1)) * W;
        const y = midY - v * (rowH * 0.4);
        i === 0 ? sctx.moveTo(x, y) : sctx.lineTo(x, y);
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

    // Caliper lines (t1 / t2)
    const drawCal = (tVal, color, lbl) => {
      if (tVal === null) return;
      const frac = (tVal - viewStartTime) / SCOPE_WINDOW_SEC;
      if (frac < 0 || frac > 1) return;
      const x = frac * W;
      sctx.strokeStyle = color;
      sctx.lineWidth = 1.6;
      sctx.setLineDash([4, 3]);
      sctx.beginPath();
      sctx.moveTo(x, 0); sctx.lineTo(x, H);
      sctx.stroke();
      sctx.setLineDash([]);
      sctx.fillStyle = color;
      sctx.font = 'bold 10px Courier New';
      sctx.fillText(`${lbl}`, x + 3, 14);
    };
    drawCal(state.caliperT1, '#4ef28a', 't1');
    drawCal(state.caliperT2, '#f2b441', 't2');
  }

  // =========================================================================
  // UI UPDATES & INPUT
  // =========================================================================
  function setTool(tool) {
    state.activeTool = tool;
    state.dragStart = null;
    state.dragCurrent = null;
    document.querySelectorAll('.tool-btn').forEach(b => b.classList.toggle('active', b.dataset.tool === tool));
    const [tag, text] = TOOL_HINTS[tool];
    const tagEl = document.getElementById('hint-mode');
    tagEl.textContent = tag;
    tagEl.classList.toggle('arty', tool === 'arty');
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
    document.getElementById('clock-val').textContent = fmtClock(state.simTime);
    const bhp = document.getElementById('bunker-hp');
    bhp.textContent = `${state.bunkerHp}%`;
    bhp.className = 'val ' + (state.bunkerHp <= 35 ? 'crit' : state.bunkerHp <= 70 ? 'warn' : '');
    document.getElementById('shells-val').textContent = String(state.shells);
    document.getElementById('sys-led').className = 'led ' + (state.bunkerHp <= 35 ? 'led-red' : 'led-green');

    const u = state.friendlies.find(f => f.id === state.selectedUnitId && f.alive);
    document.getElementById('selected-unit-label').textContent = u ? `SELECTED: ${u.id} (${u.role})` : 'NO SQUAD SELECTED';

    const cal = document.getElementById('caliper-readout');
    if (state.caliperT1 !== null && state.caliperT2 !== null) {
      const dt = state.caliperT2 - state.caliperT1;
      cal.textContent = `Δt = ${dt >= 0 ? '+' : ''}${dt.toFixed(2)}s`;
    } else {
      cal.textContent = state.missionId === 1 ? 'L-CLICK=t1 | R-CLICK=t2' : 'HOVER GRAPH TO HIGHLIGHT SENSOR';
    }
  }

  // Map mouse interactions
  mapCanvas.addEventListener('contextmenu', e => e.preventDefault());
  mapCanvas.addEventListener('mousemove', (e) => {
    const rect = mapCanvas.getBoundingClientRect();
    const w = s2w(e.clientX - rect.left, e.clientY - rect.top);
    document.getElementById('coord-readout').textContent = `GRID ${worldToGrid(w.x, w.y)}`;
    if (state.dragStart) state.dragCurrent = w;

    // Hover sensor highlight
    let hovered = null;
    for (const s of state.sensors) {
      if (dist(w, s) < 130) { hovered = s.id; break; }
    }
    state.hoveredSensorId = hovered;
  });

  mapCanvas.addEventListener('mouseleave', () => { state.hoveredSensorId = null; });

  mapCanvas.addEventListener('mousedown', (e) => {
    sfx.ensure();
    const rect = mapCanvas.getBoundingClientRect();
    const w = s2w(e.clientX - rect.left, e.clientY - rect.top);

    // Right-click erases nearest mark
    if (e.button === 2) {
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
          addLog('info', `Selected ${u.id} (${u.role}). Click anywhere on the map to move them.`);
          sfx.click(860);
          return;
        }
      }
      // Otherwise move selected squad!
      const u = state.friendlies.find(f => f.id === state.selectedUnitId && f.alive);
      if (u) {
        u.target = { x: w.x, y: w.y };
        addLog('info', `${u.id} moving to ${worldToGrid(w.x, w.y)}.`);
        sfx.click(780);
      }
    } else if (state.activeTool === 'mark') {
      state.marks.push({ type: 'pin', x: w.x, y: w.y, stamp: fmtClock(state.simTime) });
      sfx.click(640);
    } else if (state.activeTool === 'measure') {
      state.dragStart = w;
      state.dragCurrent = w;
    } else if (state.activeTool === 'arty') {
      if (state.shells <= 0) {
        addLog('warn', 'Out of artillery shells!');
        return;
      }
      state.shells--;
      state.pendingShells.push({
        tx: w.x, ty: w.y, launchTime: state.simTime, impactTime: state.simTime + 10,
        friendly: true, radius: 270, damage: 165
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
    const rect = scopeCanvas.getBoundingClientRect();
    const row = Math.floor(((e.clientY - rect.top) / rect.height) * state.sensors.length);
    state.hoveredSensorId = state.sensors[row] ? state.sensors[row].id : null;
  });
  scopeCanvas.addEventListener('mouseleave', () => { state.hoveredSensorId = null; });

  scopeCanvas.addEventListener('mousedown', (e) => {
    const rect = scopeCanvas.getBoundingClientRect();
    const frac = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    const viewEndTime = state.simTime + state.tapeOffset;
    const clickedTime = viewEndTime - SCOPE_WINDOW_SEC + frac * SCOPE_WINDOW_SEC;
    const row = clamp(Math.floor(((e.clientY - rect.top) / rect.height) * state.sensors.length), 0, state.sensors.length - 1);

    if (e.button === 2 || e.shiftKey) {
      state.caliperT2 = clickedTime;
      if (state.missionId === 1) {
        state.tdoaB = state.sensors[row].id;
        document.getElementById('tdoa-b').value = state.tdoaB;
      }
    } else {
      state.caliperT1 = clickedTime;
      if (state.missionId === 1) {
        state.tdoaA = state.sensors[row].id;
        document.getElementById('tdoa-a').value = state.tdoaA;
      }
    }

    // Automatically sync Δt to Mission 2 Sound Locator!
    if (state.missionId === 1 && state.caliperT1 !== null && state.caliperT2 !== null) {
      const dt = clamp(state.caliperT2 - state.caliperT1, -12, 12);
      state.tdoaDt = dt;
      document.getElementById('tdoa-dt-num').value = dt.toFixed(2);
    }
    sfx.click(900);
  });

  // Buttons & Controls
  document.querySelectorAll('.tool-btn').forEach(b => b.addEventListener('click', () => setTool(b.dataset.tool)));
  document.querySelectorAll('.mission-btn').forEach(b => b.addEventListener('click', () => {
    loadMission(parseInt(b.dataset.mission, 10));
    sfx.click(780);
  }));
  document.getElementById('btn-clear-marks').addEventListener('click', () => { state.marks = []; sfx.click(440); });
  document.getElementById('btn-restart').addEventListener('click', () => loadMission(state.missionId));
  document.getElementById('btn-end-restart').addEventListener('click', () => loadMission(state.missionId));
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

  // Tape Rewind
  const tapeSlider = document.getElementById('tape-slider');
  tapeSlider.addEventListener('input', () => {
    state.tapeOffset = parseFloat(tapeSlider.value);
    document.getElementById('tape-offset-label').textContent = state.tapeOffset === 0 ? 'LIVE' : `${state.tapeOffset.toFixed(1)}s`;
  });
  document.getElementById('btn-tape-live').addEventListener('click', () => {
    state.tapeOffset = 0;
    tapeSlider.value = 0;
    document.getElementById('tape-offset-label').textContent = 'LIVE';
    sfx.click(820);
  });

  // Mission 2 Sound Locator
  document.getElementById('tdoa-a').addEventListener('change', e => { state.tdoaA = e.target.value; });
  document.getElementById('tdoa-b').addEventListener('change', e => { state.tdoaB = e.target.value; });
  document.getElementById('tdoa-dt-num').addEventListener('input', e => {
    state.tdoaDt = clamp(parseFloat(e.target.value) || 0, -12, 12);
  });
  document.getElementById('btn-tdoa-commit').addEventListener('click', () => {
    state.marks.push({ type: 'tdoa', sA: state.tdoaA, sB: state.tdoaB, dt: state.tdoaDt });
    addLog('sys', `Drew curve for ${state.tdoaA} → ${state.tdoaB} (Δt = ${state.tdoaDt.toFixed(2)}s).`);
    sfx.click(960);
  });

  // Number hotkeys 1-4 for tools
  window.addEventListener('keydown', (e) => {
    if (e.key === '1') setTool('move');
    if (e.key === '2') setTool('mark');
    if (e.key === '3') setTool('measure');
    if (e.key === '4') setTool('arty');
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
  loadMission(0);
  requestAnimationFrame(loop);
})();
