(function () {
  'use strict';

  const JS = (window.JS = window.JS || {});
  const SCENARIOS = [
    { id: 'normal', label: 'Normal day', cap: 'Outlet flow occurs while pump is OFF; Auto starts pump at 25% and stops at 90%.' },
    { id: 'tankleak', label: 'Tank-side leak', cap: 'Two-phase test: Phase 1 (valve closed) detects tank level drop -> Suspected tank-side/pre-valve loss.' },
    { id: 'downleak', label: 'Downstream withdrawal', cap: 'Two-phase test: Phase 1 stable, Phase 2 (valve open) sees persistent outlet flow -> Suspected downstream abnormal withdrawal.' },
    { id: 'fillfail', label: 'Filling failure', cap: 'Pump ran without credible inflow response (deltaVol + deltaOutlet). Use Clear fault to recover.' },
    { id: 'sensor', label: 'Sensor fault', cap: 'Ultrasonic sensor fault: level shows Unavailable (never 0%), Red LED active, auto-fill paused.' },
    { id: 'abnormal', label: 'Abnormal withdrawal', cap: 'Metered outlet withdrawal exceeded 540 L baseline: Amber LED and Estimated Excess Cost active.' },
    { id: 'overflow', label: 'Overflow prevented', cap: 'Tank reached 90% and auto-stop prevented overflow; 2 short beeps.' }
  ];

  let leakStartLvl = 0, leakStartOut = 0, p1Loss = false, p1LossL = 0, histBase = 0, curId = 'normal', s = {}, evs = [], hist = { interval_s: 30, n: 0, lvl: [], flow: [], outlet: [] }, lastTick = Date.now();

  function computeLed() {
    if (s.fault !== 0 || s.sf) return 'red';
    if (s.lphase > 0 || !s.valve || s.lsus || s.exc > 0) return 'amber';
    if (s.pump) return 'green_blink';
    return 'green';
  }

  function recompute(dt) {
    const base = Math.round(s.res * s.lpcd);
    s.base = base;
    s.outlet = +s.cons.toFixed(1);
    s.exc = Math.max(0, Math.round(s.cons - base));
    s.cc = Math.round((s.cons / 1000) * s.tar);
    s.ce = Math.round((s.exc / 1000) * s.tar);
    if (s.sf) { s.lvl = -1; s.dist = 0; }
    else s.dist = +(s.emp - (s.lvl / 100) * (s.emp - s.ful)).toFixed(1);
    if (dt > 0) {
      s.up += dt;
      if (s.pump) s.run += dt;
      if (!s.pump && s.rest > 0) s.rest = Math.max(0, Math.round(s.rest - dt));
    }
    s.led = computeLed();
  }

  function addEv(code, text) {
    evs.push({ t: Math.round(s.up), ts: 0, code: code, text: text });
    if (evs.length > 50) evs.shift();
  }

  function resetScenario(id) {
    curId = id; lastTick = Date.now();
    p1Loss = false; p1LossL = 0;
    s = {
      lvl: 44, cap: 500, pump: 0, auto: 1, ovr: 0, rest: 0, fault: 0, fc: 0, sf: 0,
      valve: 1, vtype: 1, spol: 1, lphase: 0, lsus: 0, schedLeak: 0, mute: 0, pbz: 0, led: 'green',
      staOk: 1, staIp: '192.168.1.42 (Demo)', wssid: 'DemoRouter', wpassSet: 1, mdns: 1, ntp: 1,
      time: new Date().toISOString().slice(0, 19).replace('T', ' '), mqttEn: 0, mqttOk: 0,
      flow: 3.2, cons: 310, outlet: 310, base: 540, exc: 0, cc: 8, ce: 0, ovf: 1, night: -1,
      nres: 'No suspected leakage detected', alert: 'System normal', msg: 'ok',
      emp: 120, ful: 25, res: 4, lpcd: 135, tar: 25, ppl: 450, fgr: 30,
      dist: 78.2, pls: 139500, dpls: 139500, run: 1840, cyc: 3, up: 14400
    };
    evs = [
      { t: 3600, ts: 0, code: 'PUMP_START_AUTO', text: 'Automatic mode started the pump at 25%.' },
      { t: 4100, ts: 0, code: 'STOP_FULL', text: 'Tank reached 90%, overflow prevented.' }
    ];
    if (id === 'tankleak') {
      s.lvl = 64; s.valve = 0; s.lphase = 1; s.night = 10; s.flow = 0;
      leakStartLvl = s.lvl; leakStartOut = s.cons;
      s.nres = 'Phase 1 running (valve closed)';
      addEv('NIGHT_START', 'Leak investigation Phase 1 started (valve closed).');
    } else if (id === 'downleak') {
      s.lvl = 64; s.valve = 1; s.lphase = 2; s.night = 10; s.flow = 2.4;
      leakStartLvl = s.lvl; leakStartOut = s.cons;
      s.nres = 'Phase 2 running (valve open)';
      addEv('LEAK_P2_START', 'Phase 2 started: stop intentional tap use.');
    } else if (id === 'fillfail') {
      s.lvl = 22; s.fault = 1; s.fc = 1; s.flow = 0;
      addEv('STOP_FILL_FAIL', 'Possible Filling Failure: no credible inflow response.');
    } else if (id === 'sensor') {
      s.sf = 1; s.lvl = -1; s.flow = 0;
      addEv('SENSOR_FAULT', 'Level sensor reading is invalid.');
    } else if (id === 'abnormal') {
      s.lvl = 38; s.cons = 690; s.flow = 4.8;
      addEv('ABNORMAL_CROSSED', 'Abnormal outlet withdrawal crossed 540 L baseline.');
    } else if (id === 'overflow') {
      s.lvl = 91; s.ovf = 2; s.flow = 1.5;
      addEv('STOP_FULL', 'Pump stopped at the high-level limit.');
    }
    hist = { interval_s: 30, n: 12, lvl: [], flow: [], outlet: [] };
    for (let i = 0; i < 12; i++) {
      hist.lvl.push(s.sf ? -1 : Math.max(20, Math.min(92, Math.round((s.lvl < 0 ? 50 : s.lvl) + (11 - i) * 1.1))));
      hist.flow.push(s.valve ? 2.5 : 0);
      hist.outlet.push(s.valve ? 1.25 : 0);
    }
    histBase = s.cons;
    recompute(0);
  }

  function step() {
    const now = Date.now(), dt = Math.min(5, (now - lastTick) / 1000);
    if (dt < 0.8) return;
    lastTick = now;
    if (!s.sf) {
      let outLpm = 0;
      if (s.lphase === 1) {
        outLpm = 0;
        if (curId === 'tankleak') s.lvl = Math.max(0, s.lvl - 0.65 * dt);
      } else if (s.lphase === 2) {
        outLpm = curId === 'downleak' ? 2.8 : 0;
      } else if (s.valve) {
        outLpm = curId === 'abnormal' ? 5.4 : 3.0;
      }
      s.flow = +outLpm.toFixed(2);
      const outL = (outLpm / 60) * dt;
      if (outL > 0) {
        s.cons += outL;
        const dp = Math.round(outL * s.ppl);
        s.pls += dp; s.dpls += dp;
        s.lvl = Math.max(0, s.lvl - (outL / s.cap) * 100);
      }
      if (s.pump && !s.fault) {
        const addL = (1.6 / 100) * s.cap * dt;
        s.lvl = Math.min(100, s.lvl + (addL / s.cap) * 100);
        if (s.lvl >= 90) {
          s.pump = 0; s.ovr = 0; s.rest = 30; s.ovf += 1;
          addEv('STOP_FULL', 'Pump stopped at the high-level limit.');
        }
      } else if (s.auto && !s.fault && s.lphase === 0 && s.lvl <= 25 && s.rest === 0) {
        s.pump = 1; s.cyc += 1;
        addEv('PUMP_START_AUTO', 'Automatic mode started the pump.');
      }
    }
    if (s.lphase > 0 && s.night > 0) {
      s.night = Math.max(0, Math.round(s.night - dt));
      if (s.night === 0) {
        if (s.lphase === 1) {
          const dropPct = leakStartLvl - s.lvl;
          p1Loss = dropPct > 5;
          p1LossL = Math.max(0, (dropPct / 100) * s.cap);
          s.lphase = 2; s.valve = 1; s.night = 10;
          leakStartOut = s.cons;
          s.nres = 'Phase 2 running (valve open)';
          addEv('LEAK_P2_START', 'Phase 2 started: valve reopened, stop tap use.');
        } else {
          const p2Out = s.cons - leakStartOut;
          s.lphase = 0; s.night = -1; s.valve = 1;
          if (p1Loss) {
            s.lsus = 1;
            s.nres = 'Suspected tank-side/pre-valve loss (~' + p1LossL.toFixed(1) + ' L while valve closed).';
          } else if (p2Out >= 0.3) {
            s.lsus = 1;
            s.nres = 'Suspected downstream abnormal withdrawal (' + p2Out.toFixed(1) + ' L; tap use not distinguishable).';
          } else {
            s.lsus = 0;
            s.nres = 'No suspected leakage detected';
          }
          addEv('NIGHT_RESULT', s.nres);
        }
      }
    }
    recompute(dt);
    if (Math.random() < 0.35) {
      hist.lvl.push(s.sf ? -1 : Math.round(s.lvl));
      hist.flow.push(+s.flow.toFixed(1));
      hist.outlet.push(+(Math.max(0, s.cons - histBase)).toFixed(2));
      histBase = s.cons;
      if (hist.lvl.length > 120) { hist.lvl.shift(); hist.flow.shift(); hist.outlet.shift(); }
      hist.n = hist.lvl.length;
    }
  }

  resetScenario('normal');

  JS.demo = {
    scenarios: SCENARIOS,
    current: function () { return curId; },
    caption: function () { return (SCENARIOS.find(function (x) { return x.id === curId; }) || SCENARIOS[0]).cap; },
    setScenario: resetScenario,
    handle: async function (path) {
      step();
      if (path === '/api/state') return Object.assign({}, s);
      if (path === '/api/events') return evs.slice();
      if (path === '/api/history') return Object.assign({}, hist);
      if (path.indexOf('/api/cmd') === 0) {
        const a = new URLSearchParams(path.split('?')[1]).get('a');
        if (a === 'auto') { s.auto = 1; s.msg = 'Auto mode'; addEv('MODE_AUTO', 'Automatic pump mode enabled.'); }
        else if (a === 'manual') { s.auto = 0; s.msg = 'Manual mode'; addEv('MODE_MANUAL', 'Manual pump mode enabled.'); }
        else if (a === 'pump') {
          if (s.pump) { s.pump = 0; s.ovr = 0; s.rest = 30; s.msg = 'Pump stopped by user'; addEv('STOP_USER', 'Pump stopped manually.'); }
          else if (s.fault || s.sf) s.msg = 'Clear fault / check sensor first';
          else if (s.lvl >= 90) s.msg = 'Tank already full';
          else if (s.lphase > 0) s.msg = 'Leak investigation running';
          else if (s.rest > 0) s.msg = 'Pump resting, wait ' + s.rest + ' s';
          else if (s.auto) { s.pump = 1; s.ovr = 1; s.cyc += 1; s.msg = 'Auto: one-cycle override started'; addEv('PUMP_START_OVERRIDE', 'One-cycle manual override started.'); }
          else { s.pump = 1; s.cyc += 1; s.msg = 'Pump started by user'; addEv('PUMP_START_USER', 'Pump started manually.'); }
        } else if (a === 'valve' || a === 'valve_open' || a === 'valve_close') {
          if (s.lphase > 0) s.msg = 'Leak investigation controlling valve';
          else {
            s.valve = a === 'valve_open' ? 1 : a === 'valve_close' ? 0 : (s.valve ? 0 : 1);
            s.msg = s.valve ? 'Solenoid opened' : 'Solenoid closed';
            addEv(s.valve ? 'VALVE_OPEN' : 'VALVE_CLOSE', s.msg);
          }
        } else if (a === 'clear') {
          s.fault = 0; s.fc = 0; s.mute = 0; s.msg = 'Fault cleared'; addEv('FAULT_CLEARED', 'Pump fault cleared.');
        } else if (a === 'mute') {
          s.mute = s.mute ? 0 : 1; s.msg = s.mute ? 'Alarm muted' : 'Alarm unmuted';
          addEv(s.mute ? 'ALARM_MUTED' : 'ALARM_UNMUTED', s.msg);
        } else if (a === 'night') {
          if (s.pump || s.sf || s.fault || s.lvl < 30 || s.lphase > 0) s.msg = 'Need idle pump, no fault, valid sensor, level >= 30%';
          else {
            s.lphase = 1; s.valve = 0; s.night = 10; s.lsus = 0; p1Loss = false;
            leakStartLvl = s.lvl; leakStartOut = s.cons;
            s.msg = 'Leak check Phase 1 started';
            addEv('NIGHT_START', 'Leak investigation Phase 1 started (valve closed).');
          }
        } else if (a === 'leak_abort') {
          if (s.lphase > 0) {
            s.lphase = 0; s.night = -1; s.valve = 1; s.nres = 'Inconclusive or aborted test (user aborted)';
            s.msg = 'Leak investigation aborted'; addEv('LEAK_ABORT', s.nres);
          }
        } else if (a === 'resetday') {
          s.cons = 0; s.outlet = 0; s.dpls = 0; s.run = 0; s.cyc = 0; s.ovf = 0; histBase = 0;
          s.msg = 'Daily totals reset'; addEv('DAY_RESET', 'Daily accounting window reset.');
        }
        recompute(0);
        return 'ok';
      }
      if (path.indexOf('/api/set') === 0) {
        const q = new URLSearchParams(path.split('?')[1]);
        if (q.has('ful') && !(Number(q.get('ful')) >= 21)) return 'Rejected: FULL must be >= 21 cm';
        if (q.has('emp') && q.has('ful') && !(Number(q.get('emp')) >= Number(q.get('ful')) + 5)) return 'Rejected: EMPTY must be >= FULL + 5 cm';
        ['cap', 'res', 'lpcd', 'tar', 'emp', 'ful', 'ppl', 'fgr', 'vtype', 'spol', 'pbz', 'schedLeak'].forEach(function (k) {
          if (q.has(k)) s[k] = Number(q.get(k));
        });
        recompute(0);
        s.msg = 'Saved';
        addEv('CONFIG_SAVED', 'Configuration saved.');
        return 'Saved';
      }
      return '';
    }
  };
})();
