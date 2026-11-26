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
    NIGHT_START: ['info', 'Night check started with pump off.', 'Avoid drawing water until the check finishes.'],
    NIGHT_RESULT: ['warn', 'Night check completed with a finding.', 'If it says Suspected leak, inspect taps and flush valves.'],
    CONFIG_SAVED: ['info', 'Controller settings were updated.', 'No action needed.'],
    DAY_RESET: ['info', 'Daily counters were reset for a new 24-hour window.', 'No action needed.'],
    SENSOR_FAULT: ['crit', 'Ultrasonic level sensor returned invalid readings.', 'Check sensor cable and mounting height.'],
    SENSOR_OK: ['info', 'Ultrasonic level sensor recovered.', 'Confirm tank percentage looks accurate.'],
    ABNORMAL_CROSSED: ['warn', 'Consumption crossed the expected daily baseline.', 'Review usage or run a night check for suspected leak.']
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
        '<div class="page-head"><div><h1>Reports</h1><div class="muted">24-hour window since boot or reset (no real-time clock)</div></div>' +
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
        '<section class="card"><div class="card-head"><h2>Cost Summary</h2><span class="muted">Water loss is not measured.</span></div>' +
          '<div class="hero-stats">' +
            '<div><span class="muted">Estimated Consumption Cost: </span><strong class="num" data-bind="cc">—</strong></div>' +
            '<div><span class="muted">Estimated Excess Consumption Cost: </span><strong class="num" data-bind="ce">—</strong></div>' +
            '<div><span class="muted">Tariff: </span><strong class="num" data-bind="tar">—</strong></div>' +
          '</div>' +
        '</section>' +
        '<details class="card"><summary style="cursor:pointer;font-weight:600">How these numbers are calculated</summary><ul class="limits-list">' +
          '<li><strong>Water consumption:</strong> litres pumped minus change in stored tank volume.</li>' +
          '<li><strong>Abnormal consumption:</strong> consumption above the expected baseline (residents x litres per person per day).</li>' +
          '<li><strong>Night check:</strong> monitors tank level drop with the pump off; any finding is reported as a suspected leak.</li>' +
          '<li><strong>Water loss is not measured:</strong> only one flow sensor is installed at the pump outlet, not on building distribution pipes.</li>' +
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
      ['Metric', 'Value', 'Note'], ['Window', '24h since boot/reset', 'No RTC'],
      ['Water consumption (L)', Math.round(s.cons), 'Pumped minus tank delta'],
      ['Expected baseline (L)', Math.round(s.base), s.res + ' residents x ' + s.lpcd + ' LPCD'],
      ['Abnormal consumption (L)', Math.round(s.exc), 'Above expected baseline'],
      ['Estimated Consumption Cost (Rs)', Math.round(s.cc), 'Tariff ' + s.tar + ' Rs/KL'],
      ['Estimated Excess Consumption Cost (Rs)', Math.round(s.ce), 'Water loss is not measured.'],
      ['Overflows prevented', Math.round(s.ovf), 'Count only'],
      ['Night check result', s.nres || 'None', 'Suspected leak check'],
      [], ['Sample', 'Level (%)', 'Flow (L/min)', 'Pumped (L)']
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

  JS.pages.settings = {
    render: function (root) {
      const s = store.state || {};
      const hostedHtml = JS.mode === 'HOSTED' ? '<section class="card form-grid">' +
        '<div class="field"><label for="s-addr">Device address (optional)</label><input id="s-addr" class="input" placeholder="http://192.168.4.1" value="' + h.esc(store.addr) + '"><div class="muted">Leave blank to use Demo mode.</div></div>' +
        '<div class="field"><label>Theme</label><button type="button" class="btn" id="s-theme">Toggle Light / Dark</button></div>' +
      '</section>' : '';

      setLoaded = !!store.state;
      root.innerHTML = '<div class="page">' +
        '<div class="page-head"><h1>Settings</h1><span class="muted">Tank geometry, baseline &amp; calibration</span></div>' +
        hostedHtml +
        '<form id="set-form" class="card" novalidate>' +
          '<div class="card-head"><h2>Controller Parameters</h2><button type="submit" class="btn btn-primary" id="s-save">Save to Controller</button></div>' +
          '<div class="form-grid">' +
            '<div class="field"><label for="s-cap">Tank capacity (L)</label><input id="s-cap" class="input" type="number" min="1" step="1" value="' + h.esc(s.cap || 500) + '"><div class="field-err" data-err="cap"></div></div>' +
            '<div class="field"><label for="s-res">Residents</label><input id="s-res" class="input" type="number" min="1" step="1" value="' + h.esc(s.res || 4) + '"><div class="field-err" data-err="res"></div></div>' +
            '<div class="field"><label for="s-lpcd">Baseline litres / person / day</label><input id="s-lpcd" class="input" type="number" min="1" step="1" value="' + h.esc(s.lpcd || 135) + '"><div class="muted">Typical Indian planning norm (135 LPCD), verify locally.</div><div class="field-err" data-err="lpcd"></div></div>' +
            '<div class="field"><label for="s-tar">Tariff (Rs per KL)</label><input id="s-tar" class="input" type="number" min="0" step="1" value="' + h.esc(s.tar != null ? s.tar : 25) + '"><div class="field-err" data-err="tar"></div></div>' +
            '<div class="field"><label for="s-emp">Sensor distance at EMPTY (cm)</label><input id="s-emp" class="input" type="number" min="26" step="1" value="' + h.esc(s.emp || 120) + '"><div class="field-err" data-err="emp"></div></div>' +
            '<div class="field"><label for="s-ful">Sensor distance at FULL (cm)</label><input id="s-ful" class="input" type="number" min="21" step="1" value="' + h.esc(s.ful || 25) + '"><div class="muted">Must be >= 21 cm (JSN-SR04T blind zone).</div><div class="field-err" data-err="ful"></div></div>' +
            '<div class="field"><label for="s-ppl">Flow pulses per litre</label><input id="s-ppl" class="input" type="number" min="50" step="1" value="' + h.esc(s.ppl || 450) + '"><div class="field-err" data-err="ppl"></div></div>' +
          '</div>' +
        '</form>' +
        '<section class="two-col">' +
          '<div class="card wizard-box"><h2>Tank Distance Wizard</h2>' +
            '<div class="muted">Live distance: <strong class="num" data-bind="live-dist">—</strong> | Preview: <strong class="num" data-bind="live-prev">—</strong></div>' +
            '<div class="ctrl-row"><button type="button" class="btn" id="wiz-emp">Capture EMPTY</button><button type="button" class="btn" id="wiz-ful">Capture FULL</button></div>' +
          '</div>' +
          '<div class="card wizard-box"><h2>Flow Calibration (5 L test)</h2>' +
            '<div class="muted">Live pulses: <strong class="num" data-bind="live-pls">—</strong> <span data-bind="cal-res"></span></div>' +
            '<div class="ctrl-row"><button type="button" class="btn" id="cal-start">Start</button><button type="button" class="btn" id="cal-stop" disabled>Stop (poured 5 L)</button><button type="button" class="btn btn-primary" id="cal-use" hidden>Use this value</button></div>' +
          '</div>' +
        '</section>' +
      '</div>';

      if (JS.mode === 'HOSTED') {
        root.querySelector('#s-addr').onchange = function (e) {
          store.addr = e.target.value.trim();
          if (store.addr && !/^https?:\/\//i.test(store.addr)) { store.addr = 'http://' + store.addr; e.target.value = store.addr; }
          try { localStorage.setItem('js_addr', store.addr); } catch (_) {}
          JS.pollNow(true);
        };
        root.querySelector('#s-theme').onclick = function () { document.querySelector('[data-toggle-theme]').click(); };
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
        ppl: Number(root.querySelector('#s-ppl').value)
      };
      const errs = {};
      if (!(vals.cap >= 1)) errs.cap = 'Must be >= 1 L';
      if (!(vals.res >= 1)) errs.res = 'Must be >= 1';
      if (!(vals.lpcd >= 1)) errs.lpcd = 'Must be >= 1 LPCD';
      if (!(vals.tar >= 0)) errs.tar = 'Must be >= 0';
      if (!(vals.ful >= 21)) errs.ful = 'Must be >= 21 cm (blind zone)';
      if (!(vals.emp >= vals.ful + 5)) errs.emp = 'Must be >= FULL + 5 cm';
      if (!(vals.ppl >= 50)) errs.ppl = 'Must be >= 50 pulses/L';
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
      if (!root || !s) return;
      const distEl = root.querySelector('[data-bind="live-dist"]');
      const prevEl = root.querySelector('[data-bind="live-prev"]');
      const plsEl = root.querySelector('[data-bind="live-pls"]');
      if (!setLoaded) {
        setLoaded = true;
        [['cap', 's-cap'], ['res', 's-res'], ['lpcd', 's-lpcd'], ['tar', 's-tar'], ['emp', 's-emp'], ['ful', 's-ful'], ['ppl', 's-ppl']].forEach(function (p) {
          const el = root.querySelector('#' + p[1]);
          if (el && s[p[0]] != null) el.value = s[p[0]];
        });
      }
      if (distEl) distEl.textContent = h.num(s.dist, 1) + ' cm';
      if (plsEl) plsEl.textContent = Math.round(s.pls);
      if (prevEl) {
        const emp = Number(root.querySelector('#s-emp').value), ful = Number(root.querySelector('#s-ful').value);
        prevEl.textContent = Math.round(emp > ful ? Math.max(0, Math.min(100, ((emp - s.dist) / (emp - ful)) * 100)) : 0) + '%';
      }
      const saveBtn = root.querySelector('#s-save');
      if (saveBtn) saveBtn.disabled = store.conn === 'crit' || JS.isRemoteViewOnly();
    }
  };
})();
