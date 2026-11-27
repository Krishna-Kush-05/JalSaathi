(function () {
  'use strict';

  const JS = (window.JS = window.JS || {});
  const embeddedDevicePage = window.JS_MODE === 'DEVICE';
  JS.mode = embeddedDevicePage ? 'UNVERIFIED_DEVICE' : 'HOSTED';
  JS.pages = JS.pages || {};

  const store = (JS.store = {
    state: null,
    events: null,
    history: null,
    events404: false,
    history404: false,
    conn: 'connecting',
    lastOk: 0,
    fails: 0,
    cmdBusy: false,
    hostedMode: (function () {
      try { return localStorage.getItem('js_hosted_mode') === 'live' ? 'live' : 'demo'; } catch (_) { return 'demo'; }
    })(),
    route: 'overview'
  });

  JS.isDemo = function () {
    return JS.mode === 'HOSTED' && store.hostedMode === 'demo' && !!JS.demo;
  };

  JS.isHostedWizard = function () {
    return JS.mode === 'HOSTED' && store.hostedMode === 'live';
  };

  JS.selectHostedMode = function (mode) {
    if (JS.mode !== 'HOSTED') return;
    store.hostedMode = mode === 'live' ? 'live' : 'demo';
    try { localStorage.setItem('js_hosted_mode', store.hostedMode); } catch (_) {}
    clearTimeout(pollTimer);
    store.state = null;
    store.events = null;
    store.history = null;
    store.fails = 0;
    store.conn = store.hostedMode === 'live' ? 'crit' : 'connecting';
    route();
    updateHostedBanner();
    updateConnUI();
    if (JS.isDemo()) JS.pollNow(true);
  };

  const h = (JS.h = {
    esc: function (v) {
      return String(v == null ? '' : v)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    },
    num: function (v, d) {
      const n = Number(v);
      return Number.isFinite(n) ? n.toFixed(d || 0) : '—';
    },
    inr: function (v) {
      const n = Number(v);
      return Number.isFinite(n) ? '₹' + Math.round(n).toLocaleString('en-IN') : '—';
    },
    dur: function (sec) {
      const s = Math.max(0, Math.floor(Number(sec) || 0));
      const m = Math.floor(s / 60);
      return Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0');
    },
    ago: function (t, up) {
      const d = Math.max(0, Math.round((Number(up) || 0) - (Number(t) || 0)));
      if (d < 60) return d + ' s ago';
      if (d < 3600) return Math.floor(d / 60) + ' min ago';
      return Math.floor(d / 3600) + ' h ago';
    },
    toast: function (msg) {
      const el = document.getElementById('toast');
      if (!el || !msg) return;
      el.textContent = msg;
      el.classList.add('show');
      clearTimeout(h._tt);
      h._tt = setTimeout(function () { el.classList.remove('show'); }, 3200);
    },
    animNum: function (el, target, fmt) {
      if (!el) return;
      const n = Number(target);
      if (!Number.isFinite(n)) { el.textContent = '—'; return; }
      const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const prev = Number(el.dataset.val);
      if (reduce || !Number.isFinite(prev) || prev === n) {
        el.dataset.val = String(n);
        el.textContent = fmt(n);
        return;
      }
      const start = performance.now();
      const dur = 260;
      el.dataset.val = String(n);
      function step(now) {
        const p = Math.min(1, (now - start) / dur);
        el.textContent = fmt(prev + (n - prev) * p);
        if (p < 1) requestAnimationFrame(step);
      }
      requestAnimationFrame(step);
    }
  });

  JS.status = function (s) {
    if (!s) return { severity: 'info', title: 'Connecting', detail: 'Waiting for controller data.' };
    if (s.fault === 1) {
      return { severity: 'crit', title: 'Possible Filling Failure', detail: 'No credible tank inflow response was detected while the pump ran. Check sump, pump, or plumbing and clear the fault.' };
    }
    if (s.fault === 2) {
      return { severity: 'crit', title: 'Max run timeout fault', detail: 'Pump ran past the safety limit and stopped. Inspect tank/sensor and clear the fault.' };
    }
    if (s.lvl < 0 && s.sf !== 1) {
      return { severity: 'info', title: 'Reading level sensor', detail: 'Waiting for stable ultrasonic readings.' };
    }
    if (s.sf === 1) {
      return { severity: 'crit', title: 'Level sensor fault', detail: 'Ultrasonic readings are invalid. Check wiring and blind zone (>= 21 cm), then recheck.' };
    }
    if (s.lvl >= 90) {
      return { severity: 'ok', title: 'Tank full', detail: 'Overhead tank is at ' + Math.round(s.lvl) + '% capacity; auto-fill is paused.' };
    }
    if (s.lphase === 1) {
      return { severity: 'warn', title: 'Leak Investigation — Phase 1 (Valve Closed)', detail: 'Observing tank level with solenoid closed (' + Math.max(0, s.night) + ' s remaining).' };
    }
    if (s.lphase === 2) {
      return { severity: 'warn', title: 'Leak Investigation — Phase 2 (Valve Open)', detail: 'Stop all intentional tap use; observing outlet flow (' + Math.max(0, s.night) + ' s remaining).' };
    }
    if (s.valve === 0) {
      return { severity: 'warn', title: 'Solenoid valve closed', detail: 'Distribution line is isolated. Open solenoid to restore water supply.' };
    }
    if (s.lsus === 1) {
      return { severity: 'warn', title: 'Suspected leakage / abnormal withdrawal', detail: s.nres || 'Inspect plumbing and taps.' };
    }
    if (s.exc > 0) {
      return { severity: 'warn', title: 'Abnormal withdrawal', detail: Math.round(s.exc) + ' L above today\'s ' + Math.round(s.base) + ' L expected baseline.' };
    }
    return { severity: 'ok', title: 'System normal', detail: 'Tank level, flow, and consumption are within expected limits.' };
  };

  function apiBase() {
    return '';
  }

  async function detectDevicePage() {
    const ctrl = new AbortController();
    const tid = setTimeout(function () { ctrl.abort(); }, 900);
    try {
      const res = await fetch('/api/state', { signal: ctrl.signal, cache: 'no-store', credentials: 'same-origin' });
      if (!res.ok) return false;
      const s = await res.json();
      const valid = s && typeof s.lvl === 'number' && (s.lvl >= 0 || s.lvl === -1) &&
        typeof s.pump === 'number' && typeof s.flow === 'number' && typeof s.staOk === 'number' &&
        typeof s.staIp === 'string' && typeof s.wpassSet === 'number' && typeof s.dpls === 'number' &&
        typeof s.dist === 'number' && typeof s.cap === 'number';
      if (!valid) return false;
      JS.mode = 'DEVICE';
      store.state = s;
      store.lastOk = Date.now();
      store.conn = 'ok';
      return true;
    } catch (_) {
      return false;
    } finally {
      clearTimeout(tid);
    }
  }

  async function req(path, asJson) {
    if (JS.isDemo()) return JS.demo.handle(path, asJson);
    const ctrl = new AbortController();
    const tid = setTimeout(function () { ctrl.abort(); }, 3000);
    try {
      const res = await fetch(apiBase() + path, { signal: ctrl.signal, cache: 'no-store' });
      if (res.status === 404) {
        const err = new Error('Not found');
        err.status = 404;
        throw err;
      }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return asJson ? await res.json() : await res.text();
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('Request timed out');
      if (e.status === 404) throw e;
      throw new Error('Controller unreachable (check Wi-Fi or address)');
    } finally {
      clearTimeout(tid);
    }
  }

  JS.api = {
    state: function () { return req('/api/state', true); },
    events: function () { return req('/api/events', true); },
    history: function () { return req('/api/history', true); },
    cmd: function (a) { return req('/api/cmd?a=' + encodeURIComponent(a), false); },
    set: function (params) {
      const q = new URLSearchParams(params).toString();
      return req('/api/set?' + q, false);
    }
  };

  let pollTimer = null;
  let stateInFlight = false;
  let lastAux = 0;

  function updateConnUI() {
    const wizard = JS.isHostedWizard();
    const demo = JS.isDemo();
    const label = wizard ? 'No device on this page' : demo ? 'Demo only' : store.conn === 'ok' ? 'Connected' : store.conn === 'warn' ? 'Reconnecting' : store.conn === 'crit' ? 'Offline' : 'Connecting';
    const timeStr = store.lastOk ? new Date(store.lastOk).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';
    document.querySelectorAll('[data-conn-chip]').forEach(function (chip) {
      chip.className = 'conn-chip ' + (wizard || demo ? 'warn' : store.conn === 'connecting' ? '' : store.conn);
      const t = chip.querySelector('[data-conn-text]');
      const tm = chip.querySelector('[data-conn-time]');
      const st = chip.querySelector('[data-stale]');
      if (t) t.textContent = label;
      if (tm) tm.textContent = timeStr;
      if (st) st.hidden = store.conn !== 'crit';
    });
    const app = document.getElementById('app');
    if (app) app.classList.toggle('is-stale', store.conn === 'crit' && !!store.state);
  }

  function updateHostedBanner() {
    const banner = document.getElementById('hosted-banner');
    if (!banner || JS.mode !== 'HOSTED') return;
    banner.hidden = false;
    const label = banner.querySelector('#hosted-mode-label');
    const copy = banner.querySelector('#hosted-mode-copy');
    const button = banner.querySelector('#connect-esp32');
    if (JS.isHostedWizard()) {
      if (label) label.textContent = 'LIVE HARDWARE SETUP';
      if (copy) copy.textContent = 'This hosted page is not connected to ESP32. Follow the local setup steps below; actual readings and controls run on the device dashboard.';
      if (button) button.textContent = 'Connection Wizard';
    } else {
      if (label) label.textContent = 'DEMO MODE';
      if (copy) copy.textContent = 'Hosted simulation only. This page is not connected to ESP32 hardware.';
      if (button) button.textContent = 'Connect ESP32';
    }
  }

  async function fetchAux(force) {
    const now = Date.now();
    if (!force && now - lastAux < 30000) return;
    lastAux = now;
    if (!store.events404) {
      try { store.events = await JS.api.events(); } catch (e) { if (e.status === 404) store.events404 = true; }
    }
    if (!store.history404) {
      try { store.history = await JS.api.history(); } catch (e) { if (e.status === 404) store.history404 = true; }
    }
  }

  async function pollOnce(forceAux) {
    if (JS.isHostedWizard()) { updateConnUI(); return; }
    if (stateInFlight || document.hidden) return;
    stateInFlight = true;
    try {
      const s = await JS.api.state();
      store.state = s;
      store.fails = 0;
      store.lastOk = Date.now();
      store.conn = 'ok';
      await fetchAux(forceAux);
      const st = JS.status(s);
      document.title = 'JalSaathi — ' + st.title;
    } catch (_) {
      store.fails += 1;
      store.conn = store.fails >= 3 ? 'crit' : 'warn';
    } finally {
      stateInFlight = false;
      updateConnUI();
      const page = JS.pages[store.route];
      if (page && page.update) page.update();
      schedulePoll();
    }
  }

  function schedulePoll() {
    clearTimeout(pollTimer);
    if (document.hidden) return;
    const delay = store.fails === 0 ? 2000 : Math.min(10000, 2000 * Math.pow(2, store.fails - 1));
    pollTimer = setTimeout(function () { pollOnce(false); }, delay);
  }

  JS.pollNow = function (forceAux) {
    clearTimeout(pollTimer);
    return pollOnce(!!forceAux);
  };

  JS.cmd = async function (action) {
    if (JS.isHostedWizard() || JS.mode !== 'DEVICE' && !JS.isDemo()) return;
    if (store.cmdBusy || store.conn === 'crit') return;
    store.cmdBusy = true;
    const page = JS.pages[store.route];
    if (page && page.update) page.update();
    try {
      await JS.api.cmd(action);
      await JS.pollNow(true);
      if (store.state && store.state.msg) h.toast(store.state.msg);
    } catch (e) {
      h.toast(e.message || 'Command failed');
    } finally {
      store.cmdBusy = false;
      if (page && page.update) page.update();
    }
  };

  function tankSVG() {
    return '<svg class="tank-svg" viewBox="0 0 180 220" aria-hidden="true">' +
      '<defs><clipPath id="tank-clip"><rect x="24" y="22" width="132" height="176" rx="16"/></clipPath></defs>' +
      '<rect x="24" y="22" width="132" height="176" rx="16" fill="var(--bg)" stroke="var(--border)" stroke-width="2.5"/>' +
      '<g clip-path="url(#tank-clip)">' +
        '<g data-bind="tank-fill" style="transform:translateY(198px);transition:transform .5s ease">' +
          '<path class="tank-wave" d="M-20 8 Q 15 0 50 8 T 120 8 T 190 8 T 260 8 V 200 H -20 Z" fill="var(--primary)" data-bind="tank-color"/>' +
        '</g>' +
      '</g>' +
      '<line x1="20" y1="39.6" x2="36" y2="39.6" stroke="var(--ok)" stroke-width="2"/>' +
      '<text x="162" y="43" font-size="11" fill="var(--muted)">90%</text>' +
      '<line x1="20" y1="154" x2="36" y2="154" stroke="var(--warn)" stroke-width="2"/>' +
      '<text x="162" y="158" font-size="11" fill="var(--muted)">25%</text>' +
      '<text data-bind="tank-q" x="90" y="120" text-anchor="middle" font-size="44" font-weight="700" fill="var(--muted)" style="display:none">?</text>' +
    '</svg>';
  }

  JS.pages.overview = {
    render: function (root) {
      if (JS.isHostedWizard()) {
        root.innerHTML = '<div class="page"><div class="page-head"><h1>Live Hardware Setup</h1><span class="mode-badge live">LIVE SETUP</span></div>' +
          '<section class="card"><h2>No device is connected to this hosted page</h2><p class="muted">Render cannot read ESP32 sensors or send hardware commands. Open Settings to choose a local connection method. The live dashboard and readings are served by the ESP32.</p><div class="ctrl-row"><a class="btn btn-primary" href="#settings">Open ESP32 Connection Wizard</a><button type="button" class="btn" id="back-to-demo">Return to Demo Mode</button></div></section></div>';
        root.querySelector('#back-to-demo').onclick = function () { JS.selectHostedMode('demo'); };
        return;
      }
      if (JS.mode === 'UNVERIFIED_DEVICE') {
        root.innerHTML = '<div class="page"><div class="page-head"><h1>Live Hardware</h1><span class="mode-badge">NOT CONNECTED</span></div><section class="card"><h2>ESP32 state was not verified</h2><p class="muted">No simulated readings are shown. Check that this page is served by the JalSaathi ESP32 and that same-origin /api/state is responding, then reload.</p></section></div>';
        return;
      }
      let demoHtml = '';
      if (JS.isDemo()) {
        demoHtml = '<section class="card chips-bar">' +
          '<div class="chips" id="demo-chips">' + JS.demo.scenarios.map(function (sc) {
            const active = JS.demo.current() === sc.id ? ' active' : '';
            return '<button type="button" class="chip' + active + '" data-sc="' + h.esc(sc.id) + '">' + h.esc(sc.label) + '</button>';
          }).join('') + '</div>' +
          '<div class="muted" id="demo-caption">' + h.esc(JS.demo.caption()) + '</div>' +
        '</section>';
      }

      const modeBadge = JS.isDemo() ? 'DEMO MODE' : 'LIVE HARDWARE';
      root.innerHTML = '<div class="page">' +
        '<div class="page-head"><h1>Overview</h1><span class="mode-badge ' + (JS.isDemo() ? 'demo' : 'live') + '" data-bind="win-lbl">' + modeBadge + '</span></div>' +
        demoHtml +
        '<section class="card hero-grid">' +
          '<div class="tank-box">' + tankSVG() + '</div>' +
          '<div class="hero-meta">' +
            '<div class="hero-top">' +
              '<div><div class="muted">Tank level</div><div class="hero-pct num" data-bind="lvl">—</div></div>' +
              '<div class="pump-pill" data-bind="pump-pill"><span class="pump-dot"></span><span data-bind="pump-txt">Pump OFF</span></div>' +
            '</div>' +
            '<div class="hero-stats">' +
              '<div><span class="muted">Stored: </span><strong class="num" data-bind="stored">—</strong></div>' +
              '<div><span class="muted">Outlet flow: </span><strong class="num" data-bind="flow">—</strong></div>' +
              '<div><span class="muted">Mode: </span><strong data-bind="mode">—</strong></div>' +
              '<div><span class="muted">Solenoid: </span><strong data-bind="valve">—</strong></div>' +
              '<div><span class="muted">Network: </span><strong data-bind="net">—</strong></div>' +
              '<div><span class="muted">Status LED: </span><strong data-bind="led">—</strong></div>' +
            '</div>' +
            '<div class="banner" data-bind="status-banner">' +
              '<div><strong data-bind="st-title">Connecting</strong><div class="muted" data-bind="st-detail">Waiting for controller data.</div></div>' +
            '</div>' +
          '</div>' +
        '</section>' +
        '<section class="kpi-grid">' +
          '<div class="card kpi-card"><div class="muted">Metered outlet withdrawal</div><div class="kpi-val num" data-bind="cons">—</div><div class="progress-track"><div class="progress-fill" data-bind="cons-bar" style="width:0%"></div></div><div class="muted" data-bind="base-lbl">of — L expected baseline</div></div>' +
          '<div class="card kpi-card"><div class="muted">Abnormal withdrawal</div><div class="kpi-val num" data-bind="exc">—</div><div class="muted">Above expected baseline</div></div>' +
          '<div class="card kpi-card"><div class="muted">Estimated Water Cost</div><div class="kpi-val num" data-bind="cc">—</div><div class="muted" data-bind="tar-lbl">Based on tariff</div></div>' +
          '<div class="card kpi-card"><div class="muted">Estimated Excess Cost</div><div class="kpi-val num" data-bind="ce">—</div><div class="muted">Included in metered outlet total</div></div>' +
          '<div class="card kpi-card"><div class="muted">Overflows prevented</div><div class="kpi-val num" data-bind="ovf">—</div><div class="muted">Auto-stop at 90%</div></div>' +
        '</section>' +
        '<section class="two-col">' +
          '<div class="card ctrl-stack">' +
            '<div class="card-head"><h2>Pump, Valve &amp; Leak Controls</h2></div>' +
            '<div class="segmented" role="group" aria-label="Pump mode">' +
              '<button type="button" id="btn-auto">Auto</button>' +
              '<button type="button" id="btn-manual">Manual</button>' +
            '</div>' +
            '<div class="ctrl-row">' +
              '<button type="button" class="btn btn-primary" id="btn-pump">Start pump</button>' +
              '<button type="button" class="btn" id="btn-valve">Close solenoid</button>' +
              '<button type="button" class="btn" id="btn-night">Run leak investigation</button>' +
              '<button type="button" class="btn" id="btn-abort" hidden>Abort investigation</button>' +
              '<button type="button" class="btn" id="btn-mute">Mute alarm</button>' +
              '<button type="button" class="btn" id="btn-clear">Clear fault</button>' +
              '<button type="button" class="btn btn-ghost" id="btn-reset">Reset today\'s totals</button>' +
            '</div>' +
            '<div class="ctrl-hint" data-bind="ctrl-hint"></div>' +
            '<div class="muted" data-bind="night-info"></div>' +
          '</div>' +
          '<div class="card" id="ov-chart-card">' +
            '<div class="card-head"><h2>Level &amp; outlet flow (last hour)</h2><span class="muted">30 s samples</span></div>' +
            '<div id="ov-chart"></div>' +
          '</div>' +
        '</section>' +
        '<section class="card">' +
          '<div class="card-head"><h2>Why JalSaathi</h2></div>' +
          '<div class="why-grid">' +
            '<div class="why-item"><h3>Beyond a pump switch</h3><p class="muted">A plain pump controller only switches the pump on and off without tracking building water use.</p></div>' +
            '<div class="why-item"><h3>Metered outlet withdrawal</h3><p class="muted">YF-S201 at the tank outlet measures actual water leaving the tank whether the pump is ON or OFF.</p></div>' +
            '<div class="why-item"><h3>Controlled leak isolation</h3><p class="muted">A two-phase solenoid test separates pre-valve tank-side drops from downstream withdrawal.</p></div>' +
          '</div>' +
        '</section>' +
      '</div>';

      if (JS.isDemo()) {
        root.querySelector('#demo-chips').addEventListener('click', function (e) {
          const btn = e.target.closest('[data-sc]');
          if (!btn) return;
          JS.demo.setScenario(btn.dataset.sc);
          root.querySelectorAll('#demo-chips .chip').forEach(function (c) { c.classList.toggle('active', c === btn); });
          root.querySelector('#demo-caption').textContent = JS.demo.caption();
          JS.pollNow(true);
        });
      }
      root.querySelector('#btn-auto').onclick = function () { JS.cmd('auto'); };
      root.querySelector('#btn-manual').onclick = function () { JS.cmd('manual'); };
      root.querySelector('#btn-pump').onclick = function () { JS.cmd('pump'); };
      root.querySelector('#btn-valve').onclick = function () { JS.cmd('valve'); };
      root.querySelector('#btn-night').onclick = function () { JS.cmd('night'); };
      root.querySelector('#btn-abort').onclick = function () { JS.cmd('leak_abort'); };
      root.querySelector('#btn-mute').onclick = function () { JS.cmd('mute'); };
      root.querySelector('#btn-clear').onclick = function () { JS.cmd('clear'); };
      root.querySelector('#btn-reset').onclick = function () {
        document.getElementById('confirm-dialog').showModal();
      };
      this.update();
    },

    update: function () {
      const root = document.getElementById('app');
      const s = store.state;
      if (!root || !s) return;
      const b = function (k) { return root.querySelector('[data-bind="' + k + '"]'); };
      const st = JS.status(s);

      const unknown = s.sf === 1 || s.lvl < 0;
      const pct = unknown ? 0 : Math.max(0, Math.min(100, s.lvl));
      const fill = b('tank-fill');
      const wave = b('tank-color');
      const q = b('tank-q');
      if (fill) fill.style.transform = 'translateY(' + (176 * (1 - pct / 100) + 14) + 'px)';
      if (q) q.style.display = unknown ? '' : 'none';
      if (wave) {
        const col = unknown ? 'var(--muted)' : s.fault ? 'var(--crit)' : pct >= 90 ? 'var(--ok)' : pct <= 25 ? 'var(--warn)' : 'var(--primary)';
        wave.setAttribute('fill', col);
      }

      if (b('lvl')) b('lvl').textContent = unknown ? 'Unavailable' : Math.round(pct) + '%';
      if (b('stored')) b('stored').textContent = unknown ? 'Unavailable' : Math.round((pct / 100) * s.cap) + ' / ' + Math.round(s.cap) + ' L';
      if (b('flow')) b('flow').textContent = h.num(s.flow, 1) + ' L/min';
      if (b('mode')) b('mode').textContent = s.auto ? (s.ovr ? 'Auto (Override)' : 'Auto') : 'Manual';
      if (b('valve')) b('valve').textContent = s.valve === 0 ? 'CLOSED' : 'OPEN';
      if (b('net')) b('net').textContent = JS.isDemo() ? 'Demo simulation' : (s.staOk ? (s.staIp || 'Router OK') : 'AP 192.168.4.1') + (s.ntp ? ' (IST)' : ' (Uptime)');
      if (b('led')) b('led').textContent = s.led === 'red' ? 'Red (Fault)' : s.led === 'amber' ? 'Amber (Warning)' : s.led === 'green_blink' ? 'Green Blink' : 'Green';
      if (b('win-lbl')) {
        const prefix = JS.isDemo() ? 'DEMO MODE' : 'LIVE HARDWARE';
        b('win-lbl').textContent = prefix + ' · ' + (s.ntp && s.time ? 'IST ' + s.time : 'Uptime fallback (no NTP)');
      }

      const pill = b('pump-pill');
      const ptxt = b('pump-txt');
      if (pill && ptxt) {
        pill.className = 'pump-pill ' + (s.fault ? 'fault' : s.pump ? 'on' : '');
        ptxt.textContent = s.fault ? 'Pump FAULT' : s.pump ? 'Pump ON' : 'Pump OFF';
      }

      const ban = b('status-banner');
      if (ban) ban.className = 'banner ' + st.severity;
      if (b('st-title')) b('st-title').textContent = st.title;
      if (b('st-detail')) b('st-detail').textContent = st.detail;

      h.animNum(b('cons'), s.cons, function (v) { return Math.round(v) + ' L'; });
      h.animNum(b('exc'), s.exc, function (v) { return Math.round(v) + ' L'; });
      h.animNum(b('cc'), s.cc, h.inr);
      h.animNum(b('ce'), s.ce, h.inr);
      h.animNum(b('ovf'), s.ovf, function (v) { return String(Math.round(v)); });

      if (b('base-lbl')) b('base-lbl').textContent = 'of ' + Math.round(s.base) + ' L baseline';
      if (b('tar-lbl')) b('tar-lbl').textContent = 'At ₹' + Math.round(s.tar) + '/KL';
      const bar = b('cons-bar');
      if (bar) {
        const ratio = s.base > 0 ? Math.min(100, (s.cons / s.base) * 100) : 0;
        bar.style.width = ratio + '%';
        bar.classList.toggle('warn', s.exc > 0);
      }

      const off = store.conn === 'crit' || store.cmdBusy;
      const bAuto = root.querySelector('#btn-auto');
      const bMan = root.querySelector('#btn-manual');
      const bPump = root.querySelector('#btn-pump');
      const bClear = root.querySelector('#btn-clear');
      const bNight = root.querySelector('#btn-night');
      const bAbort = root.querySelector('#btn-abort');
      const bValve = root.querySelector('#btn-valve');
      const bMute = root.querySelector('#btn-mute');
      const bReset = root.querySelector('#btn-reset');
      if (bAuto && bMan) {
        bAuto.classList.toggle('active', !!s.auto);
        bMan.classList.toggle('active', !s.auto);
        bAuto.disabled = off;
        bMan.disabled = off;
      }
      const restActive = !s.pump && (s.rest > 0);
      const pumpBlocked = off || (!s.pump && (!!s.fault || unknown || s.lvl >= 90 || s.night >= 0 || restActive));
      const pumpWhy = store.conn === 'crit' ? 'Controller offline'
        : s.pump ? ''
        : s.fault ? 'Clear fault first'
        : unknown ? 'Sensor fault active'
        : s.lvl >= 90 ? 'Tank already full (>= 90%)'
        : s.night >= 0 ? 'Leak investigation running'
        : restActive ? 'Pump resting (' + s.rest + ' s remaining)'
        : '';
      if (bPump) {
        bPump.textContent = s.pump ? 'Stop pump' : (s.auto ? 'Start pump (1-cycle)' : 'Start pump');
        bPump.disabled = pumpBlocked;
        bPump.title = pumpWhy;
      }
      if (bValve) {
        const vBlocked = off || s.lphase > 0;
        bValve.textContent = s.valve === 0 ? 'Open solenoid' : 'Close solenoid';
        bValve.disabled = vBlocked;
        bValve.title = s.lphase > 0 ? 'Leak investigation controls solenoid' : '';
      }
      if (bMute) {
        bMute.textContent = s.mute ? 'Unmute alarm' : 'Mute alarm';
        bMute.disabled = off;
      }
      if (bClear) {
        bClear.disabled = off || !s.fault;
        bClear.title = s.fault ? '' : 'No active fault to clear';
      }
      if (bNight) {
        const lBlocked = off || s.lphase > 0 || !!s.pump || !!s.fault || unknown || s.lvl < 30;
        bNight.disabled = lBlocked;
        bNight.title = s.lphase > 0 ? 'Leak investigation already running' : s.pump ? 'Turn pump off first' : s.fault ? 'Clear fault first' : (unknown || s.lvl < 30) ? 'Needs a valid level of at least 30%' : '';
      }
      if (bAbort) {
        bAbort.hidden = !(s.lphase > 0);
        bAbort.disabled = off;
      }
      if (bReset) bReset.disabled = off;
      if (b('ctrl-hint')) b('ctrl-hint').textContent = pumpWhy || (s.pump ? 'Pump running; STOP is always available.' : s.auto ? 'Auto mode active (Start runs a one-cycle override).' : 'Manual pump control ready.');
      if (b('night-info')) {
        b('night-info').textContent = s.lphase > 0
          ? ('Leak investigation Phase ' + s.lphase + ' in progress: ' + Math.max(0, s.night) + ' s remaining.')
          : (s.nres ? 'Last leak investigation: ' + s.nres : '');
      }

      const chartCard = root.querySelector('#ov-chart-card');
      const chartBox = root.querySelector('#ov-chart');
      if (chartCard) chartCard.hidden = store.history404;
      if (chartBox && !store.history404 && JS.renderLevelFlowChart && chartBox._src !== store.history) {
        chartBox._src = store.history;
        JS.renderLevelFlowChart(chartBox, store.history);
      }
    }
  };

  function route() {
    const hash = (location.hash || '#overview').replace('#', '');
    const target = JS.pages[hash] ? hash : 'overview';
    store.route = target;
    document.querySelectorAll('[data-route]').forEach(function (el) {
      el.classList.toggle('active', el.dataset.route === target);
    });
    const app = document.getElementById('app');
    if (app && JS.pages[target]) JS.pages[target].render(app);
  }

  function initTheme() {
    const saved = (function () { try { return localStorage.getItem('js_theme'); } catch (_) { return ''; } })();
    if (saved === 'dark' || saved === 'light') document.documentElement.setAttribute('data-theme', saved);
    document.querySelectorAll('[data-toggle-theme]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const cur = document.documentElement.getAttribute('data-theme');
        const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
        const next = cur ? (cur === 'dark' ? 'light' : 'dark') : (prefersDark ? 'light' : 'dark');
        document.documentElement.setAttribute('data-theme', next);
        try { localStorage.setItem('js_theme', next); } catch (_) {}
      });
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    initTheme();
    const hb = document.getElementById('hosted-banner');
    document.getElementById('connect-esp32').onclick = function () {
      JS.selectHostedMode('live');
      location.hash = '#settings';
    };
    document.querySelectorAll('[data-open-about]').forEach(function (b) {
      b.onclick = function () { document.getElementById('about-dialog').showModal(); };
    });
    document.getElementById('about-close').onclick = function () { document.getElementById('about-dialog').close(); };
    document.getElementById('confirm-cancel').onclick = function () { document.getElementById('confirm-dialog').close(); };
    document.getElementById('confirm-ok').onclick = function () {
      document.getElementById('confirm-dialog').close();
      JS.cmd('resetday');
    };
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) clearTimeout(pollTimer);
      else JS.pollNow(false);
    });
    window.addEventListener('hashchange', route);
    detectDevicePage().then(function (isDevice) {
      if (!isDevice && embeddedDevicePage) JS.mode = 'UNVERIFIED_DEVICE';
      if (hb) hb.hidden = JS.mode !== 'HOSTED';
      updateHostedBanner();
      route();
      updateConnUI();
      if (isDevice) JS.pollNow(true);
      else if (JS.isDemo()) JS.pollNow(true);
    });
  });
})();
