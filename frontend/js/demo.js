(function () {
  'use strict';

  const JS = (window.JS = window.JS || {});
  const SCENARIOS = [
    { id: 'normal', label: 'Normal day', cap: 'Watch usage draw the tank down (~1% every few seconds); auto mode starts the pump at 25% and stops at 90%.' },
    { id: 'night', label: 'Night leak', cap: 'Night check active with pump off: a slow tank drop produces a Suspected leak finding.' },
    { id: 'dryrun', label: 'Dry-run fault', cap: 'Pump ran with no flow: dry-run protection stopped it. Use Clear fault to recover.' },
    { id: 'sensor', label: 'Sensor fault', cap: 'Ultrasonic sensor fault: level shows Unavailable (never 0%) and auto-fill is paused.' },
    { id: 'abnormal', label: 'Abnormal consumption', cap: 'Usage exceeded the 540 L baseline: check the warning banner and Estimated Excess Consumption Cost.' },
    { id: 'overflow', label: 'Tank overflow prevented', cap: 'Tank reached 90% and auto-stop prevented overflow; see Overflows prevented and Events.' }
  ];

  let nightStartLvl = 0, histBase = 0, curId = 'normal', s = {}, evs = [], hist = { interval_s: 30, n: 0, lvl: [], flow: [], pumped: [] }, lastTick = Date.now();

  function recompute(dt) {
    const base = Math.round(s.res * s.lpcd);
    s.base = base;
    s.exc = Math.max(0, Math.round(s.cons - base));
    s.cc = Math.round((s.cons / 1000) * s.tar);
    s.ce = Math.round((s.exc / 1000) * s.tar);
    if (s.sf) { s.lvl = -1; s.dist = 0; }
    else s.dist = +(s.emp - (s.lvl / 100) * (s.emp - s.ful)).toFixed(1);
    if (dt > 0) {
      s.up += dt;
      if (s.pump) s.run += dt;
    }
  }

  function addEv(code, text) {
    evs.push({ t: Math.round(s.up), code: code, text: text });
    if (evs.length > 50) evs.shift();
  }

  function resetScenario(id) {
    curId = id; lastTick = Date.now();
    s = {
      lvl: 42, cap: 500, pump: 0, auto: 1, fault: 0, fc: 0, sf: 0, flow: 0,
      cons: 310, base: 540, exc: 0, cc: 8, ce: 0, ovf: 1, night: -1, nres: 'No drop detected',
      alert: 'System normal', msg: 'ok', emp: 120, ful: 25, res: 4, lpcd: 135, tar: 25, ppl: 450,
      dist: 80.1, pls: 12450, run: 1840, cyc: 3, up: 14400, pumped: 330
    };
    evs = [
      { t: 3600, code: 'PUMP_START_AUTO', text: 'Auto pump started at 25%' },
      { t: 4100, code: 'STOP_FULL', text: 'Tank reached 90%, overflow prevented' }
    ];
    if (id === 'night') { s.lvl = 64; s.night = 18; nightStartLvl = s.lvl; s.nres = 'Running'; addEv('NIGHT_START', 'Night check started'); }
    else if (id === 'dryrun') { s.lvl = 22; s.fault = 1; s.fc = 1; addEv('STOP_NO_FLOW', 'Dry-run / no-flow fault'); }
    else if (id === 'sensor') { s.sf = 1; s.lvl = -1; addEv('SENSOR_FAULT', 'Ultrasonic sensor fault'); }
    else if (id === 'abnormal') { s.lvl = 38; s.cons = 690; addEv('ABNORMAL_CROSSED', 'Consumption crossed 540 L baseline'); }
    else if (id === 'overflow') { s.lvl = 91; s.ovf = 2; addEv('STOP_FULL', 'Tank reached 90%, overflow prevented'); }
    hist = { interval_s: 30, n: 12, lvl: [], flow: [], pumped: [] };
    for (let i = 0; i < 12; i++) {
      hist.lvl.push(s.sf ? -1 : Math.max(20, Math.min(92, Math.round((s.lvl < 0 ? 50 : s.lvl) + (i - 11) * 1.4))));
      hist.flow.push(i > 7 && s.pump ? 14.2 : 0);
      hist.pumped.push(i > 7 && s.pump ? 6 : 0);
    }
    histBase = s.pumped;
    recompute(0);
  }

  function step() {
    const now = Date.now(), dt = Math.min(5, (now - lastTick) / 1000);
    if (dt < 0.8) return;
    lastTick = now;
    if (!s.sf) {
      const drawPct = s.night >= 0 ? (curId === 'night' ? 0.5 : 0.02) : 0.45;
      const drawL = (drawPct / 100) * s.cap * dt;
      s.lvl = Math.max(0, s.lvl - drawPct * dt);
      s.cons += drawL;
      if (s.pump && !s.fault) {
        s.flow = 14.4;
        const addPct = 1.6 * dt, addL = (addPct / 100) * s.cap;
        s.lvl = Math.min(100, s.lvl + addPct);
        s.pumped += addL;
        s.pls += Math.round(addL * s.ppl);
        if (s.lvl >= 90) {
          s.pump = 0; s.flow = 0; s.ovf += 1;
          addEv('STOP_FULL', 'Tank reached 90%, overflow prevented');
        }
      } else {
        s.flow = 0;
        if (s.auto && !s.fault && s.night < 0 && s.lvl <= 25) {
          s.pump = 1; s.cyc += 1; s.flow = 14.4;
          addEv('PUMP_START_AUTO', 'Auto pump started at 25%');
        }
      }
    }
    if (s.night > 0) {
      s.night = Math.max(0, Math.round(s.night - dt));
      if (s.night === 0) {
        s.night = -1;
        const dropPct = nightStartLvl - s.lvl;
        s.nres = dropPct > 5 ? 'Suspected leak: level fell ' + ((dropPct / 100) * s.cap).toFixed(1) + ' L while pump idle. Investigate.' : 'No unusual level drop while idle';
        addEv('NIGHT_RESULT', s.nres);
      }
    }
    recompute(dt);
    if (Math.random() < 0.35) {
      hist.lvl.push(s.sf ? -1 : Math.round(s.lvl));
      hist.flow.push(+s.flow.toFixed(1));
      hist.pumped.push(+(s.pumped - histBase).toFixed(1));
      histBase = s.pumped;
      if (hist.lvl.length > 120) { hist.lvl.shift(); hist.flow.shift(); hist.pumped.shift(); }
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
        if (a === 'auto') { s.auto = 1; s.msg = 'Switched to Auto mode'; addEv('MODE_AUTO', s.msg); }
        else if (a === 'manual') { s.auto = 0; s.msg = 'Switched to Manual mode'; addEv('MODE_MANUAL', s.msg); }
        else if (a === 'pump') {
          if (s.pump) { s.pump = 0; s.flow = 0; s.msg = 'Pump stopped manually'; addEv('STOP_USER', s.msg); }
          else if (s.auto) s.msg = 'Switch to Manual first';
          else if (s.fault || s.sf) s.msg = 'Clear the fault first';
          else if (s.lvl >= 90) s.msg = 'Tank already full';
          else { s.pump = 1; s.cyc += 1; s.msg = 'Pump started manually'; addEv('PUMP_START_USER', s.msg); }
        } else if (a === 'clear') {
          s.fault = 0; s.fc = 0; s.msg = 'Fault cleared'; addEv('FAULT_CLEARED', s.msg);
        } else if (a === 'night') {
          if (s.pump || s.sf || s.lvl < 30) s.msg = 'Need idle pump, valid sensor, level above 30%';
          else { s.night = 15; nightStartLvl = s.lvl; s.msg = 'Night check started'; addEv('NIGHT_START', s.msg); }
        } else if (a === 'resetday') {
          s.cons = 0; s.pumped = 0; s.run = 0; s.cyc = 0; s.ovf = 0;
          s.msg = 'Daily totals reset'; addEv('DAY_RESET', s.msg);
        }
        recompute(0);
        return 'ok';
      }
      if (path.indexOf('/api/set') === 0) {
        const q = new URLSearchParams(path.split('?')[1]);
        const ful = Number(q.get('ful')), emp = Number(q.get('emp'));
        if (!(ful >= 21)) return 'Rejected: FULL must be >= 21 cm';
        if (!(emp >= ful + 5)) return 'Rejected: EMPTY must be >= FULL + 5 cm';
        ['cap', 'res', 'lpcd', 'tar', 'emp', 'ful', 'ppl'].forEach(function (k) { s[k] = Number(q.get(k)); });
        recompute(0);
        s.msg = 'Saved';
        addEv('CONFIG_SAVED', 'Configuration saved');
        return 'Saved';
      }
      return '';
    }
  };
})();
