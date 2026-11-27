(function () {
  'use strict';

  const JS = window.JS;
  const h = JS.h;
  const store = JS.store;

  const EVENT_INFO = {
    PUMP_START_AUTO: ['info', 'Tank reached 25% so auto mode started the pump.', 'No action needed.'],
    PUMP_START_USER: ['info', 'Pump was started manually.', 'Monitor level or switch back to Auto.'],
    PUMP_START_OVERRIDE: ['info', 'One-cycle manual override started in Auto mode.', 'Will return to Auto after stopping.'],
    STOP_FULL: ['info', 'Tank reached 90% and the pump stopped.', 'No action needed; overflow prevented.'],
    STOP_USER: ['info', 'Pump was stopped manually.', 'No action needed.'],
    STOP_FILL_FAIL: ['crit', 'Possible Filling Failure: no credible inflow response.', 'Check sump, pump, and plumbing, then clear fault.'],
    STOP_NO_FLOW: ['crit', 'Possible Filling Failure (legacy no-flow event).', 'Check sump, pump, and plumbing, then clear fault.'],
    STOP_TIMEOUT: ['crit', 'Pump exceeded maximum continuous run time.', 'Inspect plumbing and level sensor, then clear fault.'],
    STOP_SENSOR: ['crit', 'Pump stopped due to a level sensor fault.', 'Check JSN-SR04T wiring and clear path (>= 21 cm).'],
    FAULT_CLEARED: ['info', 'Active pump fault was cleared.', 'Verify pump operation on next cycle.'],
    MODE_AUTO: ['info', 'Controller switched to Auto mode.', 'Pump will start at 25% and stop at 90%.'],
    MODE_MANUAL: ['info', 'Controller switched to Manual mode.', 'Start and stop the pump manually when needed.'],
    NIGHT_START: ['info', 'Leak investigation Phase 1 started (solenoid closed).', 'Avoid drawing water; pump is paused.'],
    LEAK_P2_START: ['info', 'Leak investigation Phase 2 started (solenoid reopened).', 'Stop all intentional tap use for 3 min.'],
    LEAK_ABORT: ['warn', 'Leak investigation was aborted and solenoid reopened.', 'Retry when conditions are stable.'],
    NIGHT_RESULT: ['warn', 'Leak investigation completed.', 'Review finding; single outlet sensor cannot distinguish pipe leak from tap use.'],
    VALVE_OPEN: ['info', 'Solenoid valve opened.', 'Water supply to distribution line is open.'],
    VALVE_CLOSE: ['warn', 'Solenoid valve closed.', 'Distribution line is isolated.'],
    ALARM_MUTED: ['info', 'Buzzer alarm muted by user.', 'Fault detection and Red LED remain active.'],
    ALARM_UNMUTED: ['info', 'Buzzer alarm unmuted.', 'Audible alerts restored.'],
    WIFI_CONNECTED: ['info', 'Connected to router Wi-Fi.', 'Access via station IP or jalsaathi.local.'],
    WIFI_DISCONNECTED: ['warn', 'Router Wi-Fi disconnected.', 'AP fallback (192.168.4.1) remains active.'],
    WIFI_SAVED: ['info', 'Router Wi-Fi credentials updated.', 'Controller is attempting connection.'],
    WIFI_CLEARED: ['info', 'Stored router Wi-Fi credentials cleared.', 'Controller remains available on AP.'],
    NTP_SYNCED: ['info', 'IST time (UTC+05:30) synchronized via NTP.', 'Calendar-day accounting active.'],
    CONFIG_SAVED: ['info', 'Controller settings were updated.', 'No action needed.'],
    DAY_RESET: ['info', 'Daily counters were reset.', 'No action needed.'],
    SENSOR_FAULT: ['crit', 'Ultrasonic level sensor returned invalid or stale readings.', 'Check sensor cable and mounting height (>= 21 cm).'],
    SENSOR_OK: ['info', 'Ultrasonic level sensor recovered.', 'Confirm tank percentage looks accurate.'],
    ABNORMAL_CROSSED: ['warn', 'Metered outlet withdrawal crossed the expected daily baseline.', 'Review usage or run a leak investigation.']
  };

  function evMeta(code) {
    const e = EVENT_INFO[code];
    return e ? { sev: e[0], mean: e[1], todo: e[2] } : { sev: 'info', mean: 'Controller event recorded.', todo: 'Check overview if unexpected.' };
  }

  JS.renderChart = function (el, opts) {
    if (!el) return;
    if (opts.sig != null) { if (el._sig === opts.sig) return; el._sig = opts.sig; }
    const pts = opts.data || [];
    if (!pts.length) { el.innerHTML = '<div class="empty-state">No samples yet.</div>'; return; }
    const W = 520, H = opts.height || 150, pad = { t: 14, r: 14, b: 26, l: 42 };
    const cw = W - pad.l - pad.r, ch = H - pad.t - pad.b;
    const maxRaw = Math.max.apply(null, pts.concat(opts.baseline != null ? [opts.baseline] : [0]));
    const yMax = Math.max(1, maxRaw * 1.15);
    const xAt = function (i) { return pad.l + (pts.length === 1 ? cw / 2 : (i / (pts.length - 1)) * cw); };
    const yAt = function (v) { return pad.t + ch - (Math.max(0, v) / yMax) * ch; };

    let grid = '';
    for (let g = 0; g <= 3; g++) {
      const val = (yMax * g) / 3;
      const y = yAt(val).toFixed(1);
      grid += '<line x1="' + pad.l + '" y1="' + y + '" x2="' + (W - pad.r) + '" y2="' + y + '" stroke="var(--border)" stroke-dasharray="2 3"/>';
      grid += '<text x="' + (pad.l - 6) + '" y="' + (+y + 4) + '" text-anchor="end" font-size="10" fill="var(--muted)">' + Math.round(val) + '</text>';
    }

    let shape = '';
    const color = opts.color || 'var(--primary)';
    if (opts.type === 'bar') {
      const bw = Math.max(4, Math.min(28, cw / Math.max(pts.length, 1) * 0.65));
      shape = pts.map(function (v, i) {
        const x = (xAt(i) - bw / 2).toFixed(1), y = yAt(v).toFixed(1), bh = Math.max(1, pad.t + ch - y).toFixed(1);
        return '<rect class="c-pt" data-i="' + i + '" x="' + x + '" y="' + y + '" width="' + bw.toFixed(1) + '" height="' + bh + '" rx="3" fill="' + color + '"/>';
      }).join('');
    } else {
      let pen = false;
      const d = pts.map(function (v, i) {
        if (v < 0) { pen = false; return ''; }
        const cmd = (pen ? 'L' : 'M') + xAt(i).toFixed(1) + ' ' + yAt(v).toFixed(1);
        pen = true;
        return cmd;
      }).join(' ');
      shape = '<path d="' + d + '" fill="none" stroke="' + color + '" stroke-width="2.2" stroke-linecap="round"/>';
      shape += pts.map(function (v, i) {
        return v < 0 ? '' : '<circle class="c-pt" data-i="' + i + '" cx="' + xAt(i).toFixed(1) + '" cy="' + yAt(v).toFixed(1) + '" r="4" fill="transparent"/>';
      }).join('');
    }

    let baseLine = '';
    if (opts.baseline != null && opts.baseline > 0) {
      const by = yAt(opts.baseline).toFixed(1);
      baseLine = '<line x1="' + pad.l + '" y1="' + by + '" x2="' + (W - pad.r) + '" y2="' + by + '" stroke="var(--warn)" stroke-width="1.5" stroke-dasharray="5 4"/>';
    }

    const xLabels = (opts.labels || []).map(function (lb) {
      return '<text x="' + xAt(lb.i).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="middle" font-size="10" fill="var(--muted)">' + h.esc(lb.text) + '</text>';
    }).join('');

    el.innerHTML = '<div class="chart-box">' +
      '<svg class="chart-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + h.esc(opts.title || 'Chart') + '">' +
        '<text x="' + pad.l + '" y="10" font-size="10" fill="var(--muted)">' + h.esc(opts.unit || '') + '</text>' +
        grid + baseLine + shape + xLabels +
      '</svg>' +
      '<div class="chart-tip" hidden></div>' +
    '</div>';

    const tip = el.querySelector('.chart-tip');
    el.querySelectorAll('.c-pt').forEach(function (pt) {
      function show() {
        const i = Number(pt.dataset.i);
        const lb = opts.tipLabel ? opts.tipLabel(i, pts[i]) : (Math.round(pts[i] * 10) / 10 + ' ' + (opts.unit || ''));
        tip.textContent = lb;
        tip.hidden = false;
        const r = pt.getBoundingClientRect(), br = el.getBoundingClientRect();
        tip.style.left = (r.left - br.left + r.width / 2) + 'px';
        tip.style.top = (r.top - br.top) + 'px';
      }
      pt.addEventListener('mouseenter', show);
      pt.addEventListener('touchstart', show, { passive: true });
      pt.addEventListener('mouseleave', function () { tip.hidden = true; });
    });
  };

  JS.renderLevelFlowChart = function (el, hist) {
    if (!hist || !hist.n) { el.innerHTML = '<div class="empty-state">Collecting history samples...</div>'; return; }
    const iv = hist.interval_s || 30, n = hist.n;
    const labels = [{ i: 0, text: Math.round(((n - 1) * iv) / 60) + 'm ago' }, { i: Math.floor((n - 1) / 2), text: Math.round((((n - 1) / 2) * iv) / 60) + 'm ago' }, { i: n - 1, text: 'now' }];
    const tipFn = function (unit) { return function (i, v) { return Math.round(((n - 1 - i) * iv) / 60) + 'm ago: ' + h.num(v, 1) + ' ' + unit; }; };
    el.innerHTML = '<div id="c-lvl"></div><div id="c-flw"></div>';
    JS.renderChart(el.querySelector('#c-lvl'), { title: 'Tank level', unit: '%', data: hist.lvl || [], labels: labels, height: 115, tipLabel: tipFn('%') });
    JS.renderChart(el.querySelector('#c-flw'), { title: 'Pump flow', unit: 'L/min', data: hist.flow || [], labels: labels, height: 115, color: 'var(--ok)', tipLabel: tipFn('L/min') });
  };

  function getAcks() {
    try { return JSON.parse(localStorage.getItem('js_acks') || '{}'); } catch (_) { return {}; }
  }

  JS.pages.alerts = {
    render: function (root) {
      root.innerHTML = '<div class="page">' +
        '<div class="page-head"><h1>Alerts</h1><span class="muted">Controller event history</span></div>' +
        '<div class="card filter-row">' +
          '<select id="al-sev" aria-label="Filter by severity"><option value="all">All severities</option><option value="crit">Critical</option><option value="warn">Warning</option><option value="info">Info</option></select>' +
          '<input id="al-q" class="input" type="search" placeholder="Search events..." style="flex:1">' +
        '</div>' +
        '<div id="al-list" class="alert-list"></div>' +
      '</div>';
      root.querySelector('#al-sev').onchange = this.update;
      root.querySelector('#al-q').oninput = this.update;
      root.querySelector('#al-list').addEventListener('click', function (e) {
        const btn = e.target.closest('[data-ack]');
        if (!btn) return;
        const acks = getAcks();
        acks[btn.dataset.ack] = 1;
        try { localStorage.setItem('js_acks', JSON.stringify(acks)); } catch (_) {}
        JS.pages.alerts.update();
      });
      this.update();
    },
    update: function () {
      const list = document.getElementById('al-list');
      if (!list) return;
      if (store.events404) { list.innerHTML = '<div class="card empty-state">Event log is not available on this firmware.</div>'; return; }
      const evs = (store.events || []).slice().reverse();
      const sevF = document.getElementById('al-sev').value;
      const q = document.getElementById('al-q').value.trim().toLowerCase();
      const up = store.state ? store.state.up : 0;
      const acks = getAcks();
      const sig = sevF + '|' + q + '|' + Math.floor(up / 10) + '|' + JSON.stringify(acks);
      if (list._ev === store.events && list._sig === sig) return;
      list._ev = store.events;
      list._sig = sig;

      const filtered = evs.filter(function (ev) {
        const meta = evMeta(ev.code);
        if (sevF !== 'all' && meta.sev !== sevF) return false;
        if (!q) return true;
        return (ev.code + ' ' + ev.text + ' ' + meta.mean).toLowerCase().indexOf(q) !== -1;
      });

      if (!filtered.length) {
        list.innerHTML = '<div class="card empty-state">No matching alerts or events.</div>';
        return;
      }

      list.innerHTML = filtered.map(function (ev) {
        const meta = evMeta(ev.code);
        const key = ev.t + '_' + ev.code;
        const acked = !!acks[key];
        return '<div class="alert-item' + (acked ? ' acked' : '') + '">' +
          '<div class="alert-main"><span class="sev-dot ' + meta.sev + '"></span><div>' +
            '<strong>' + h.esc(ev.text || ev.code) + '</strong> <span class="muted">(' + h.esc(h.ago(ev.t, up)) + ')</span>' +
            '<div class="muted">' + h.esc(meta.mean) + ' <strong>What to do:</strong> ' + h.esc(meta.todo) + '</div>' +
          '</div></div>' +
          '<button type="button" class="btn btn-sm" data-ack="' + h.esc(key) + '"' + (acked ? ' disabled' : '') + '>' + (acked ? 'Acknowledged' : 'Acknowledge') + '</button>' +
        '</div>';
      }).join('');
    }
  };

  JS.pages.reports = {
    render: function (root) {
      root.innerHTML = '<div class="page">' +
        '<div class="page-head"><div><h1>Reports</h1><div class="muted" data-bind="rep-win">Daily accounting window</div></div>' +
          '<div class="ctrl-row no-print"><button type="button" class="btn" id="rep-csv">Export CSV</button><button type="button" class="btn btn-primary" id="rep-print">Print</button></div></div>' +
        '<section class="tiles-grid">' +
          '<div class="card"><div class="muted">Pump run time</div><div class="kpi-val num" data-bind="run">—</div></div>' +
          '<div class="card"><div class="muted">Pump cycles</div><div class="kpi-val num" data-bind="cyc">—</div></div>' +
          '<div class="card"><div class="muted">Metered outlet</div><div class="kpi-val num" data-bind="outlet">—</div></div>' +
          '<div class="card"><div class="muted">Overflows prevented</div><div class="kpi-val num" data-bind="ovf">—</div></div>' +
        '</section>' +
        '<section class="two-col">' +
          '<div class="card"><div class="card-head"><h2>Consumption vs baseline</h2></div><div id="rep-cons-chart"></div></div>' +
          '<div class="card" id="rep-pump-card"><div class="card-head"><h2>Litres pumped per interval</h2></div><div id="rep-pump-chart"></div></div>' +
        '</section>' +
        '<section class="card"><div class="card-head"><h2>Cost Summary</h2><span class="muted">Downstream leakage is already included in metered outlet withdrawal.</span></div>' +
          '<div class="hero-stats">' +
            '<div><span class="muted">Estimated Water Cost: </span><strong class="num" data-bind="cc">—</strong></div>' +
            '<div><span class="muted">Estimated Excess Cost: </span><strong class="num" data-bind="ce">—</strong></div>' +
            '<div><span class="muted">Tariff: </span><strong class="num" data-bind="tar">—</strong></div>' +
          '</div>' +
        '</section>' +
        '<details class="card"><summary style="cursor:pointer;font-weight:600">How these numbers are calculated</summary><ul class="limits-list">' +
          '<li><strong>Metered outlet withdrawal:</strong> valid YF-S201 flow pulses divided by calibrated pulses per litre (counted whether pump is ON or OFF).</li>' +
          '<li><strong>Expected daily baseline:</strong> residents x litres per person per day (LPCD).</li>' +
          '<li><strong>Abnormal withdrawal:</strong> metered outlet withdrawal above the expected daily baseline.</li>' +
          '<li><strong>Two-phase leak investigation:</strong> Phase 1 closes solenoid to observe tank-side pre-valve level drop; Phase 2 reopens solenoid to observe downstream flow. Results are reported as suspected leakage only.</li>' +
          '<li><strong>Measurement limitation:</strong> a single outlet flow sensor cannot distinguish normal tap use from downstream pipe leakage, and tank-side leaks before the meter are not counted by the flow sensor.</li>' +
        '</ul></details>' +
      '</div>';
      root.querySelector('#rep-print').onclick = function () { window.print(); };
      root.querySelector('#rep-csv').onclick = exportCsv;
      this.update();
    },
    update: function () {
      const root = document.getElementById('app');
      const s = store.state;
      if (!root || !s) return;
      const b = function (k) { return root.querySelector('[data-bind="' + k + '"]'); };
      if (b('rep-win')) b('rep-win').textContent = s.ntp && s.time ? ('IST calendar day (' + s.time + ')') : '24-hour uptime fallback (NTP not synced)';
      if (b('run')) b('run').textContent = h.dur(s.run);
      if (b('cyc')) b('cyc').textContent = Math.round(s.cyc);
      if (b('outlet')) b('outlet').textContent = Math.round(s.outlet != null ? s.outlet : s.cons) + ' L';
      if (b('ovf')) b('ovf').textContent = Math.round(s.ovf);
      if (b('cc')) b('cc').textContent = h.inr(s.cc);
      if (b('ce')) b('ce').textContent = h.inr(s.ce);
      if (b('tar')) b('tar').textContent = '₹' + Math.round(s.tar) + '/KL';

      JS.renderChart(root.querySelector('#rep-cons-chart'), {
        title: 'Consumption vs baseline',
        sig: [s.base, s.cons, s.exc].map(Math.round).join(','),
        type: 'bar',
        unit: 'Litres',
        data: [s.base || 0, s.cons || 0, s.exc || 0],
        baseline: s.base || 0,
        labels: [{ i: 0, text: 'Baseline' }, { i: 1, text: 'Consumption' }, { i: 2, text: 'Abnormal' }],
        tipLabel: function (i, v) { return ['Baseline', 'Consumption', 'Abnormal'][i] + ': ' + Math.round(v) + ' L'; }
      });

      const pCard = root.querySelector('#rep-pump-card');
      if (pCard) pCard.hidden = store.history404;
      if (!store.history404 && store.history && store.history.n) {
        const hist = store.history;
        const iv = hist.interval_s || 30;
        const pData = (hist.outlet || hist.pumped || []).map(function (v) { return Math.max(0, Number(v) || 0); });
        JS.renderChart(root.querySelector('#rep-pump-chart'), {
          title: 'Outlet withdrawal per interval',
          sig: JSON.stringify(pData),
          type: 'bar',
          unit: 'L / interval',
          color: 'var(--ok)',
          data: pData,
          labels: [{ i: 0, text: Math.round(((hist.n - 1) * iv) / 60) + 'm ago' }, { i: hist.n - 1, text: 'now' }],
          tipLabel: function (i, v) { return Math.round(((hist.n - 1 - i) * iv) / 60) + 'm ago: ' + h.num(v, 1) + ' L'; }
        });
      }
    }
  };

  function exportCsv() {
    const s = store.state;
    if (!s) return;
    const rows = [
      ['Window', s.ntp && s.time ? ('IST ' + s.time) : '24h uptime fallback', s.ntp ? 'NTP synced' : 'No NTP'],
      ['Metered outlet withdrawal (L)', Math.round(s.cons), 'YF-S201 pulses / calibration'],
      ['Expected daily baseline (L)', Math.round(s.base), s.res + ' residents x ' + s.lpcd + ' LPCD'],
      ['Abnormal withdrawal (L)', Math.round(s.exc), 'Above expected baseline'],
      ['Estimated Water Cost (Rs)', Math.round(s.cc), 'Tariff ' + s.tar + ' Rs/KL'],
      ['Estimated Excess Cost (Rs)', Math.round(s.ce), 'Already included in metered outlet total'],
      ['Overflows prevented', Math.round(s.ovf), 'Count only'],
      ['Leak investigation result', s.nres || 'None', 'Suspected leakage only'],
      [], ['Sample', 'Level (%)', 'Outlet Flow (L/min)', 'Outlet Withdrawal (L)']
    ];
    const hist = store.history;
    if (hist && hist.n) {
      const hOut = hist.outlet || hist.pumped || [];
      for (let i = 0; i < hist.n; i++) rows.push([i + 1, hist.lvl[i], hist.flow[i], hOut[i]]);
    }
    const csv = rows.map(function (r) {
      return r.map(function (c) { return '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"'; }).join(',');
    }).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'jalsaathi-report.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  }

  let calStartPls = null;
  let setLoaded = false;

  function connectionWizardHtml() {
    return '<div class="connection-methods">' +
      '<section class="card connection-method"><div class="card-head"><h2>Connect using JalSaathi Wi-Fi</h2><span class="method-number">1</span></div>' +
        '<ol class="steps"><li>Power ON the ESP32.</li><li>Open Wi-Fi settings on your laptop or phone.</li><li>Connect to Wi-Fi named <strong>JalSaathi</strong>.</li><li>Password: <strong>12345678</strong>.</li><li>Return to this browser.</li><li>Open the live hardware dashboard below.</li></ol>' +
        '<p class="muted">Your laptop must be connected to the JalSaathi Wi-Fi network before opening this address.</p>' +
        '<p class="device-url"><a href="http://192.168.4.1">http://192.168.4.1</a></p>' +
        '<a class="btn btn-primary" href="http://192.168.4.1">OPEN LIVE ESP32 DASHBOARD</a>' +
      '</section>' +
      '<section class="card connection-method"><div class="card-head"><h2>Connect using Mobile Hotspot</h2><span class="method-number">2</span></div>' +
        '<ol class="steps"><li>Turn ON your mobile hotspot using a 2.4 GHz network.</li><li>Initially connect your laptop to JalSaathi Wi-Fi.</li><li>Open the JalSaathi dashboard at <a href="http://192.168.4.1">http://192.168.4.1</a>.</li><li>Open Settings → Router Wi-Fi Setup.</li><li>Enter the mobile hotspot SSID and password.</li><li>Click <strong>Save Wi-Fi</strong>.</li><li>Wait for the ESP32 to connect.</li><li>Check Arduino Serial Monitor at <strong>115200 baud</strong>.</li><li>Copy the actual ESP32 station IP printed there.</li><li>Connect your laptop back to the same mobile hotspot.</li><li>Enter the copied IP below and click Open Live Dashboard.</li></ol>' +
        '<div class="field"><label for="station-ip">ESP32 Station IP Address</label><input id="station-ip" class="input" inputmode="decimal" autocomplete="off" placeholder="192.168.43.123" aria-describedby="station-ip-help station-ip-error"><div class="muted" id="station-ip-help">Example only. The actual ESP32 IP is printed in Arduino Serial Monitor, not the Render website address.</div><div class="field-err" id="station-ip-error" role="status" aria-live="polite"></div></div>' +
        '<p class="muted">Your laptop and ESP32 must be connected to the same mobile hotspot or router.</p>' +
        '<button type="button" class="btn btn-primary" id="open-station-dashboard">OPEN LIVE ESP32 DASHBOARD</button>' +
      '</section>' +
    '</div>';
  }

  JS.isPrivateIPv4 = function (value) {
    const parts = String(value || '').trim().split('.');
    if (parts.length !== 4 || !parts.every(function (part) { return /^\d{1,3}$/.test(part); })) return false;
    const octets = parts.map(Number);
    if (!octets.every(function (n) { return n >= 0 && n <= 255; })) return false;
    if (octets[3] === 0 || octets[3] === 255) return false;
    return octets[0] === 10 ||
      (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
      (octets[0] === 192 && octets[1] === 168);
  };

  function bindConnectionWizard(root) {
    const input = root.querySelector('#station-ip');
    const error = root.querySelector('#station-ip-error');
    const open = root.querySelector('#open-station-dashboard');
    if (!input || !error || !open) return;
    open.onclick = function () {
      if (!input.value.trim()) error.textContent = 'Enter the ESP32 station IP shown in Serial Monitor.';
      else if (!JS.isPrivateIPv4(input.value)) error.textContent = 'Enter a valid private IPv4 address (10.x.x.x, 172.16–31.x.x, or 192.168.x.x).';
      else {
        error.textContent = '';
        window.location.assign('http://' + input.value.trim().split('.').map(Number).join('.'));
      }
    };
    input.addEventListener('input', function () { error.textContent = ''; });
  }

  JS.pages.settings = {
    render: function (root) {
      const s = store.state || {};
      const hostedHtml = JS.mode === 'HOSTED' ? '<section class="card connection-selector"><div class="card-head"><h2>Connection Mode</h2><span class="mode-badge ' + (JS.isDemo() ? 'demo' : 'live') + '">' + (JS.isDemo() ? 'DEMO MODE' : 'LIVE SETUP') + '</span></div>' +
        '<div class="connection-choices">' +
          '<button type="button" class="connection-choice' + (JS.isDemo() ? ' selected' : '') + '" id="mode-demo" aria-pressed="' + JS.isDemo() + '"><strong>Demo Mode</strong><span>Try JalSaathi using simulated readings without connecting any hardware.</span></button>' +
          '<button type="button" class="connection-choice' + (JS.isHostedWizard() ? ' selected' : '') + '" id="mode-live" aria-pressed="' + JS.isHostedWizard() + '"><strong>Live Hardware Mode</strong><span>Connect to your ESP32 and operate the actual JalSaathi hardware.</span></button>' +
        '</div>' +
        (JS.isDemo() ? '<p class="muted mode-explanation">The simulator is active. It is not connected to a device.</p>' : '') +
      '</section>' + (JS.isHostedWizard() ? connectionWizardHtml() : '') : '';

      const themeHtml = '<section class="card theme-setting"><div><h2>Theme</h2><div class="muted">Choose a comfortable display appearance.</div></div><button type="button" class="btn" id="s-theme">Toggle Light / Dark</button></section>';

      const hostedSettingsInfo = JS.mode === 'HOSTED' ?
        '<section class="card"><div class="card-head"><h2>Router Wi-Fi Setup (AP+STA)</h2></div><p class="muted">Router credentials can only be saved to the ESP32 Preferences from the actual ESP32-served dashboard. Connect to JalSaathi Wi-Fi and open <a href="http://192.168.4.1">http://192.168.4.1</a>. This hosted page cannot save Wi-Fi settings or report device connection status.</p></section>' +
        '<section class="card"><div class="card-head"><h2>Controller Parameters</h2></div><p class="muted">Tank capacity, residents, daily baseline, tariff, sensor calibration, flow pulses per litre, filling interval, valve type and polarity, buzzer type, and scheduled leak check are editable on the ESP32-served dashboard. Render cannot read or change the controller configuration.</p></section>' +
        '<section class="two-col"><div class="card wizard-box"><h2>Tank Distance Wizard</h2><p class="muted">Live distance and calibration preview require a valid ultrasonic reading from the ESP32. Capture EMPTY and FULL on the local dashboard.</p></div>' +
        '<div class="card wizard-box"><h2>Flow Calibration (5 L test)</h2><p class="muted">Live pulse count and pulses-per-litre calibration require actual YF-S201 readings. Run the 5 L calibration on the ESP32-served dashboard.</p></div></section>' : '';

      const wifiHtml = JS.mode === 'DEVICE' ? '<section class="card"><div class="card-head"><h2>Connection methods</h2></div>' +
        '<p><strong>1. JalSaathi Hotspot</strong> — connect to JalSaathi and open http://192.168.4.1.</p>' +
        '<p><strong>2. Mobile Hotspot / Router</strong> — connect the laptop and ESP32 to the same 2.4 GHz network, then open the STA IP printed in Serial Monitor.</p></section>' +
        '<form id="wifi-form" class="card">' +
        '<div class="card-head"><h2>Router Wi-Fi Setup</h2><div class="ctrl-row"><button type="submit" class="btn btn-primary" id="w-save">Save Wi-Fi</button><button type="button" class="btn btn-ghost" id="w-clear">Clear Wi-Fi</button></div></div>' +
        '<div class="form-grid">' +
          '<div class="field"><label for="w-ssid">2.4 GHz Router SSID</label><input id="w-ssid" class="input" placeholder="HomeWiFi" value="' + h.esc(s.wssid || '') + '"></div>' +
          '<div class="field"><label for="w-pass">Wi-Fi Password</label><input id="w-pass" class="input" type="password" placeholder="' + (s.wpassSet ? '(saved on device; enter to change)' : 'Enter password') + '"></div>' +
        '</div>' +
        '<div class="muted" data-bind="wifi-st">' + (s.staOk === 1 && s.staIp ? ('Connected · ESP32 station IP: ' + h.esc(s.staIp)) : s.wssid ? ('Saved network: ' + h.esc(s.wssid) + ' · Station not connected · JalSaathi recovery hotspot remains active.') : 'No router credentials saved · JalSaathi hotspot remains active.') + '</div>' +
      '</form>' : '';

      const unavailableHtml = JS.mode === 'UNVERIFIED_DEVICE' ? '<section class="card banner warn"><div><strong>ESP32 dashboard unavailable.</strong><div class="muted">This page did not receive a valid same-origin /api/state response. No simulated readings are shown. Reconnect to the JalSaathi network or the same router as the ESP32, then reload this page.</div></div></section>' : '';
      const deviceControlsHtml = JS.mode === 'DEVICE' ? '<form id="set-form" class="card" novalidate>' +
          '<div class="card-head"><h2>Controller Parameters</h2><button type="submit" class="btn btn-primary" id="s-save">Save to Controller</button></div>' +
          '<div class="form-grid">' +
            '<div class="field"><label for="s-cap">Tank capacity (L)</label><input id="s-cap" class="input" type="number" min="1" step="1" value="' + h.esc(s.cap || 500) + '"><div class="field-err" data-err="cap"></div></div>' +
            '<div class="field"><label for="s-res">Residents</label><input id="s-res" class="input" type="number" min="1" step="1" value="' + h.esc(s.res || 4) + '"><div class="field-err" data-err="res"></div></div>' +
            '<div class="field"><label for="s-lpcd">Baseline litres / person / day</label><input id="s-lpcd" class="input" type="number" min="1" step="1" value="' + h.esc(s.lpcd || 135) + '"><div class="muted">Typical Indian planning norm (135 LPCD), verify locally.</div><div class="field-err" data-err="lpcd"></div></div>' +
            '<div class="field"><label for="s-tar">Tariff (Rs per KL)</label><input id="s-tar" class="input" type="number" min="0" step="1" value="' + h.esc(s.tar != null ? s.tar : 25) + '"><div class="field-err" data-err="tar"></div></div>' +
            '<div class="field"><label for="s-emp">Sensor distance at EMPTY (cm)</label><input id="s-emp" class="input" type="number" min="26" step="1" value="' + h.esc(s.emp || 120) + '"><div class="field-err" data-err="emp"></div></div>' +
            '<div class="field"><label for="s-ful">Sensor distance at FULL (cm)</label><input id="s-ful" class="input" type="number" min="21" step="1" value="' + h.esc(s.ful || 25) + '"><div class="muted">Must be >= 21 cm (JSN-SR04T blind zone).</div><div class="field-err" data-err="ful"></div></div>' +
            '<div class="field"><label for="s-ppl">Flow pulses per litre</label><input id="s-ppl" class="input" type="number" min="50" step="1" value="' + h.esc(s.ppl || 450) + '"><div class="field-err" data-err="ppl"></div></div>' +
            '<div class="field"><label for="s-fgr">Filling-response interval (s)</label><input id="s-fgr" class="input" type="number" min="10" step="1" value="' + h.esc(s.fgr || 30) + '"><div class="field-err" data-err="fgr"></div></div>' +
            '<div class="field"><label for="s-vtype">Solenoid Valve Type</label><select id="s-vtype" class="input"><option value="1">Normally Closed (NC)</option><option value="0">Normally Open (NO)</option></select></div>' +
            '<div class="field"><label for="s-spol">Solenoid Relay Polarity</label><select id="s-spol" class="input"><option value="1">Active LOW</option><option value="0">Active HIGH</option></select></div>' +
            '<div class="field"><label for="s-pbz">Buzzer Type</label><select id="s-pbz" class="input"><option value="0">Active Buzzer</option><option value="1">Passive Buzzer (tone)</option></select></div>' +
            '<div class="field"><label for="s-sched">Scheduled 02:00 IST Leak Check</label><select id="s-sched" class="input"><option value="0">Disabled (Default)</option><option value="1">Enabled (requires NTP)</option></select></div>' +
          '</div>' +
        '</form>' +
        '<section class="two-col">' +
          '<div class="card wizard-box"><h2>Tank Distance Wizard</h2><div class="muted">Live distance: <strong class="num" data-bind="live-dist">—</strong> | Preview: <strong class="num" data-bind="live-prev">—</strong></div><div class="ctrl-row"><button type="button" class="btn" id="wiz-emp">Capture EMPTY</button><button type="button" class="btn" id="wiz-ful">Capture FULL</button></div></div>' +
          '<div class="card wizard-box"><h2>Flow Calibration (5 L test)</h2><div class="muted">Live pulses: <strong class="num" data-bind="live-pls">—</strong> <span data-bind="cal-res"></span></div><div class="ctrl-row"><button type="button" class="btn" id="cal-start">Start</button><button type="button" class="btn" id="cal-stop" disabled>Stop (poured 5 L)</button><button type="button" class="btn btn-primary" id="cal-use" hidden>Use this value</button></div></div>' +
        '</section>' : '';

      setLoaded = !!store.state;
      root.innerHTML = '<div class="page">' +
        '<div class="page-head"><h1>Settings</h1><span class="muted">Tank geometry, baseline &amp; calibration</span></div>' +
        hostedHtml +
        unavailableHtml +
        wifiHtml +
        hostedSettingsInfo +
        deviceControlsHtml +
        themeHtml +
      '</div>';

      root.querySelector('#s-theme').onclick = function () { document.querySelector('[data-toggle-theme]').click(); };
      if (JS.mode === 'HOSTED') {
        root.querySelector('#mode-demo').onclick = function () { JS.selectHostedMode('demo'); location.hash = '#overview'; };
        root.querySelector('#mode-live').onclick = function () { JS.selectHostedMode('live'); };
      }

      const wifiForm = root.querySelector('#wifi-form');
      if (wifiForm) {
        wifiForm.onsubmit = async function (e) {
          e.preventDefault();
          const wssid = root.querySelector('#w-ssid').value.trim();
          const wpass = root.querySelector('#w-pass').value;
          if (!wssid) { h.toast('Enter a 2.4 GHz Wi-Fi SSID'); return; }
          try {
            const p = { wssid: wssid };
            if (wpass) p.wpass = wpass;
            h.toast(await JS.api.set(p));
            root.querySelector('#w-pass').value = '';
            await JS.pollNow(true);
          } catch (err) { h.toast(err.message || 'Wi-Fi save failed'); }
        };
        root.querySelector('#w-clear').onclick = async function () {
          try {
            h.toast(await JS.api.set({ wclear: 1 }));
            await JS.pollNow(true);
          } catch (err) { h.toast(err.message || 'Clear failed'); }
        };
      }

      if (JS.mode !== 'DEVICE') {
        if (JS.isHostedWizard()) bindConnectionWizard(root);
        return;
      }

      root.querySelector('#wiz-emp').onclick = function () {
        if (store.state && store.state.dist >= 21) root.querySelector('#s-emp').value = Math.round(store.state.dist); else h.toast('No valid distance reading');
        JS.pages.settings.update();
      };
      root.querySelector('#wiz-ful').onclick = function () {
        if (store.state && store.state.dist >= 21) root.querySelector('#s-ful').value = Math.round(store.state.dist); else h.toast('No valid distance reading');
        JS.pages.settings.update();
      };

      let computedPpl = 0;
      root.querySelector('#cal-start').onclick = function () {
        if (!store.state) return;
        calStartPls = store.state.pls;
        root.querySelector('#cal-stop').disabled = false;
        root.querySelector('#cal-use').hidden = true;
        h.toast('Pour exactly 5 L, then press Stop.');
      };
      root.querySelector('#cal-stop').onclick = function () {
        if (!store.state || calStartPls == null) return;
        const delta = Math.max(0, store.state.pls - calStartPls);
        computedPpl = Math.round(delta / 5);
        root.querySelector('[data-bind="cal-res"]').textContent = '| Measured: ' + computedPpl + ' pulses/L';
        root.querySelector('#cal-use').hidden = computedPpl < 50;
      };
      root.querySelector('#cal-use').onclick = function () {
        if (computedPpl >= 50) root.querySelector('#s-ppl').value = computedPpl;
      };

      root.querySelector('#set-form').onsubmit = async function (e) {
        e.preventDefault();
        if (!store.state) { h.toast('Waiting for controller data'); return; }
      const vals = {
        cap: Number(root.querySelector('#s-cap').value), res: Number(root.querySelector('#s-res').value),
        lpcd: Number(root.querySelector('#s-lpcd').value), tar: Number(root.querySelector('#s-tar').value),
        emp: Number(root.querySelector('#s-emp').value), ful: Number(root.querySelector('#s-ful').value),
        ppl: Number(root.querySelector('#s-ppl').value), fgr: Number(root.querySelector('#s-fgr').value),
        vtype: Number(root.querySelector('#s-vtype').value), spol: Number(root.querySelector('#s-spol').value),
        pbz: Number(root.querySelector('#s-pbz').value), schedLeak: Number(root.querySelector('#s-sched').value)
      };
      const errs = {};
      if (!(vals.cap >= 1)) errs.cap = 'Must be >= 1 L';
      if (!(vals.res >= 1)) errs.res = 'Must be >= 1';
      if (!(vals.lpcd >= 1)) errs.lpcd = 'Must be >= 1 LPCD';
      if (!(vals.tar >= 0)) errs.tar = 'Must be >= 0';
      if (!(vals.ful >= 21)) errs.ful = 'Must be >= 21 cm (blind zone)';
      if (!(vals.emp >= vals.ful + 5)) errs.emp = 'Must be >= FULL + 5 cm';
      if (!(vals.ppl >= 50)) errs.ppl = 'Must be >= 50 pulses/L';
      if (!(vals.fgr >= 10)) errs.fgr = 'Must be >= 10 s';
      root.querySelectorAll('[data-err]').forEach(function (el) { el.textContent = errs[el.dataset.err] || ''; });
      if (Object.keys(errs).length) return;
      try {
        h.toast(await JS.api.set(vals));
        await JS.pollNow(true);
      } catch (err) { h.toast(err.message || 'Save failed'); }
      };

      this.update();
    },
    update: function () {
      const root = document.getElementById('app');
      const s = store.state;
      if (!root || !s || JS.mode !== 'DEVICE') return;
      const distEl = root.querySelector('[data-bind="live-dist"]');
      const prevEl = root.querySelector('[data-bind="live-prev"]');
      const plsEl = root.querySelector('[data-bind="live-pls"]');
      const wifiStatusEl = root.querySelector('[data-bind="wifi-st"]');
      if (!setLoaded) {
        setLoaded = true;
        [['cap', 's-cap'], ['res', 's-res'], ['lpcd', 's-lpcd'], ['tar', 's-tar'], ['emp', 's-emp'], ['ful', 's-ful'], ['ppl', 's-ppl'], ['fgr', 's-fgr'], ['vtype', 's-vtype'], ['spol', 's-spol'], ['pbz', 's-pbz'], ['schedLeak', 's-sched']].forEach(function (p) {
          const el = root.querySelector('#' + p[1]);
          if (el && s[p[0]] != null) el.value = s[p[0]];
        });
      }
      const sensorValid = s.sf !== 1 && Number.isFinite(Number(s.dist)) && Number(s.dist) >= 21;
      if (distEl) distEl.textContent = sensorValid ? h.num(s.dist, 1) + ' cm' : 'Unavailable (sensor fault)';
      if (plsEl) plsEl.textContent = Math.round(s.pls);
      if (prevEl) {
        const empEl = root.querySelector('#s-emp'), fulEl = root.querySelector('#s-ful');
        if (!sensorValid || !empEl || !fulEl) prevEl.textContent = 'Unavailable';
        else {
          const emp = Number(empEl.value), ful = Number(fulEl.value);
          prevEl.textContent = emp > ful ? Math.round(Math.max(0, Math.min(100, ((emp - s.dist) / (emp - ful)) * 100))) + '%' : 'Check calibration';
        }
      }
      if (wifiStatusEl) {
        if (s.staOk === 1 && s.staIp) wifiStatusEl.textContent = 'Connected · ESP32 station IP: ' + s.staIp + ' · JalSaathi recovery hotspot remains active.';
        else if (s.wssid) wifiStatusEl.textContent = 'Saved network: ' + s.wssid + ' · Station not connected · JalSaathi recovery hotspot remains active.';
        else wifiStatusEl.textContent = 'No router credentials saved · JalSaathi hotspot remains active.';
      }
      const saveBtn = root.querySelector('#s-save');
      if (saveBtn) saveBtn.disabled = store.conn === 'crit';
    }
  };
})();
