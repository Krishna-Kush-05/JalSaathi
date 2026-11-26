(function () {
  'use strict';

  const JS = (window.JS = window.JS || {});
  JS.mode = window.JS_MODE === 'DEVICE' ? 'DEVICE' : 'HOSTED';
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
    addr: (function () {
      try { return localStorage.getItem('js_addr') || ''; } catch (_) { return ''; }
    })(),
    mqttUrl: (function () {
      try { return localStorage.getItem('js_mqtt_url') || ''; } catch (_) { return ''; }
    })(),
    mqttTopic: (function () {
      try { return localStorage.getItem('js_mqtt_topic') || 'jalsaathi/jalsaathi-01'; } catch (_) { return 'jalsaathi/jalsaathi-01'; }
    })(),
    mqttUser: (function () {
      try { return localStorage.getItem('js_mqtt_user') || ''; } catch (_) { return ''; }
    })(),
    mqttPass: (function () {
      try { return localStorage.getItem('js_mqtt_pass') || ''; } catch (_) { return ''; }
    })(),
    mqttOffline: false,
    route: 'overview'
  });

  JS.isMqtt = function () {
    return JS.mode === 'HOSTED' && !!store.mqttUrl && !store.addr;
  };

  JS.isRemoteViewOnly = function () {
    return JS.isMqtt();
  };

  JS.isDemo = function () {
    return JS.mode === 'HOSTED' && !!JS.demo && !store.addr && !store.mqttUrl;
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
    return JS.mode === 'DEVICE' ? '' : (store.addr || '').replace(/\/+$/, '');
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
  let mqttWs = null;
  let mqttPingTimer = null;
  let mqttStaleTimer = null;

  function mqttStr(str) {
    const b = new TextEncoder().encode(str || '');
    const out = new Uint8Array(2 + b.length);
    out[0] = (b.length >> 8) & 0xff;
    out[1] = b.length & 0xff;
    out.set(b, 2);
    return out;
  }

  function mqttRemLen(len) {
    const out = [];
    do {
      let d = len % 128;
      len = Math.floor(len / 128);
      if (len > 0) d |= 128;
      out.push(d);
    } while (len > 0);
    return new Uint8Array(out);
  }

  function mqttConcat(parts) {
    let total = 0;
    parts.forEach(function (p) { total += p.length; });
    const out = new Uint8Array(total);
    let off = 0;
    parts.forEach(function (p) { out.set(p, off); off += p.length; });
    return out;
  }

  function mqttConnectPkt(cid, user, pass) {
    let flags = 0x02;
    const payload = [mqttStr(cid)];
    if (user) { flags |= 0x80; payload.push(mqttStr(user)); }
    if (pass) { flags |= 0x40; payload.push(mqttStr(pass)); }
    const vh = new Uint8Array([0, 4, 77, 81, 84, 84, 4, flags, 0, 30]);
    const body = mqttConcat([vh].concat(payload));
    return mqttConcat([new Uint8Array([0x10]), mqttRemLen(body.length), body]);
  }

  function mqttSubPkt(topics) {
    const vh = new Uint8Array([0, 1]);
    const pl = [];
    topics.forEach(function (t) { pl.push(mqttStr(t)); pl.push(new Uint8Array([0])); });
    const body = mqttConcat([vh].concat(pl));
    return mqttConcat([new Uint8Array([0x82]), mqttRemLen(body.length), body]);
  }

  function handleMqttFrame(buf) {
    const u = new Uint8Array(buf);
    let idx = 0;
    while (idx < u.length) {
      const hdr = u[idx++];
      let mult = 1, rem = 0, b = 0;
      do {
        if (idx >= u.length) return;
        b = u[idx++];
        rem += (b & 127) * mult;
        mult *= 128;
      } while ((b & 128) !== 0);
      const end = idx + rem;
      if (end > u.length) return;
      const type = hdr >> 4;
      if (type === 2) {
        const prefix = store.mqttTopic.replace(/\/+$/, '');
        if (mqttWs && mqttWs.readyState === 1) {
          mqttWs.send(mqttSubPkt([prefix + '/state', prefix + '/status', prefix + '/events']));
        }
      } else if (type === 3) {
        const tlen = (u[idx] << 8) | u[idx + 1];
        const dec = new TextDecoder();
        const topic = dec.decode(u.slice(idx + 2, idx + 2 + tlen));
        let pStart = idx + 2 + tlen;
        if ((hdr & 0x06) > 0) pStart += 2;
        const msg = dec.decode(u.slice(pStart, end));
        if (topic.endsWith('/state')) {
          try {
            store.state = JSON.parse(msg);
            store.lastOk = Date.now();
            store.fails = 0;
            store.conn = store.mqttOffline ? 'crit' : 'ok';
            const st = JS.status(store.state);
            document.title = 'JalSaathi — ' + st.title;
          } catch (_) {}
        } else if (topic.endsWith('/status')) {
          store.mqttOffline = (msg.trim() === 'offline');
          if (store.mqttOffline) store.conn = 'crit';
        } else if (topic.endsWith('/events')) {
          try {
            const ev = JSON.parse(msg);
            store.events = (store.events || []).concat([ev]).slice(-50);
          } catch (_) {}
        }
        updateConnUI();
        const page = JS.pages[store.route];
        if (page && page.update) page.update();
      }
      idx = end;
    }
  }

  JS.connectMqtt = function () {
    if (mqttWs) { try { mqttWs.close(); } catch (_) {} mqttWs = null; }
    clearInterval(mqttPingTimer);
    clearInterval(mqttStaleTimer);
    if (!JS.isMqtt()) return;
    if (!/^wss:\/\//i.test(store.mqttUrl)) {
      store.conn = 'crit';
      updateConnUI();
      h.toast('Hosted MQTT requires a secure wss:// WebSocket URL');
      return;
    }
    store.conn = 'connecting';
    updateConnUI();
    try {
      mqttWs = new WebSocket(store.mqttUrl, 'mqtt');
      mqttWs.binaryType = 'arraybuffer';
      mqttWs.onopen = function () {
        const cid = 'js_web_' + Math.random().toString(16).slice(2, 8);
        mqttWs.send(mqttConnectPkt(cid, store.mqttUser, store.mqttPass));
        mqttPingTimer = setInterval(function () {
          if (mqttWs && mqttWs.readyState === 1) mqttWs.send(new Uint8Array([0xc0, 0x00]));
        }, 20000);
        mqttStaleTimer = setInterval(function () {
          if (store.lastOk && Date.now() - store.lastOk > 15000) {
            store.conn = 'crit';
            updateConnUI();
          }
        }, 5000);
      };
      mqttWs.onmessage = function (ev) { handleMqttFrame(ev.data); };
      mqttWs.onerror = function () { store.conn = 'crit'; updateConnUI(); };
      mqttWs.onclose = function () {
        clearInterval(mqttPingTimer);
        store.conn = 'crit';
        updateConnUI();
        if (JS.isMqtt()) setTimeout(JS.connectMqtt, 5000);
      };
    } catch (_) {
      store.conn = 'crit';
      updateConnUI();
    }
  };

  function updateConnUI() {
    const label = store.conn === 'ok' ? 'Connected' : store.conn === 'warn' ? 'Reconnecting' : store.conn === 'crit' ? 'Offline' : 'Connecting';
    const timeStr = store.lastOk ? new Date(store.lastOk).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';
    document.querySelectorAll('[data-conn-chip]').forEach(function (chip) {
      chip.className = 'conn-chip ' + (store.conn === 'connecting' ? '' : store.conn);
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
    if (JS.isMqtt()) return;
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
    if (JS.isRemoteViewOnly()) {
      h.toast('View-only in hosted MQTT mode; control pump and valve locally.');
      return;
    }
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

      const modeBadge = JS.isDemo() ? 'Demo Simulator' : JS.isMqtt() ? 'Hosted View-Only (MQTT)' : 'Live Device Mode';
      root.innerHTML = '<div class="page">' +
        '<div class="page-head"><h1>Overview</h1><span class="muted" data-bind="win-lbl">' + modeBadge + '</span></div>' +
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
      if (b('net')) b('net').textContent = (s.staOk ? (s.staIp || 'Router OK') : 'AP 192.168.4.1') + (s.ntp ? ' (IST)' : ' (Uptime)');
      if (b('led')) b('led').textContent = s.led === 'red' ? 'Red (Fault)' : s.led === 'amber' ? 'Amber (Warning)' : s.led === 'green_blink' ? 'Green Blink' : 'Green';
      if (b('win-lbl')) {
        const prefix = JS.isDemo() ? 'Demo Simulator' : JS.isMqtt() ? 'Hosted View-Only (MQTT)' : 'Live Device Mode';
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

      const off = store.conn === 'crit' || store.cmdBusy || JS.isRemoteViewOnly();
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
      const pumpWhy = JS.isRemoteViewOnly() ? 'View-only in hosted MQTT mode; control locally'
        : store.conn === 'crit' ? 'Controller offline'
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
        bValve.title = JS.isRemoteViewOnly() ? 'View-only in hosted MQTT mode' : s.lphase > 0 ? 'Leak investigation controls solenoid' : '';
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
    if (hb && JS.mode === 'HOSTED') {
      try { if (localStorage.getItem('js_hb_off') !== '1') hb.hidden = false; } catch (_) { hb.hidden = false; }
      document.getElementById('dismiss-hosted').onclick = function () {
        hb.hidden = true;
        try { localStorage.setItem('js_hb_off', '1'); } catch (_) {}
      };
    }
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
    route();
    if (JS.isMqtt()) JS.connectMqtt();
    else JS.pollNow(true);
  });
})();
