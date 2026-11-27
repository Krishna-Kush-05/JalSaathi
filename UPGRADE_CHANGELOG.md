# JalSaathi Upgrade Changelog

**Last Successful Checkpoint:** `FINAL-P5-SETTINGS-RESTORED` (on branch `upgrade/jalsaathi-controlled`; software checks passed, hardware acceptance remains pending)

---

## Phase 0 — Backup and Baseline

| Field | Details |
|---|---|
| **Phase** | Phase 0 — Backup and Baseline |
| **Status** | PASS |
| **Date** | 2026-11-26 |
| **Files changed** | `UPGRADE_CHANGELOG.md` (added) |
| **Changes** | Inspected repository, verified no exposed production credentials, created isolated branch `upgrade/jalsaathi-controlled`, tagged baseline `BASELINE-PRE-UPGRADE`, recorded file structure and available tools (`python 3.11.9`, `node v24.14.1`). |
| **Reason** | Establish a recoverable baseline before making any firmware or frontend changes. |
| **Verification** | `git status`, `git branch -a`, `git tag -l`, `git grep` credential check, `python --version`, `node --version`. |
| **Limitations** | `arduino-cli` / `pio` not installed in PATH; firmware compilation will be verified via syntax/structure checks unless an ESP32 toolchain is available. No physical ESP32 hardware connected. |
| **Git checkpoint** | Branch `upgrade/jalsaathi-controlled`, tag `BASELINE-PRE-UPGRADE` |
| **Rollback** | `git checkout main` (or `git reset --hard BASELINE-PRE-UPGRADE` on upgrade branch if needed before further commits) |

---

## Phase 1 — Sensor and Water Accounting Correction

| Field | Details |
|---|---|
| **Phase** | Phase 1 — Sensor and Water Accounting Correction |
| **Status** | PASS |
| **Date** | 2026-11-26 |
| **Files changed** | `backend/JalSaathi_ESP32/JalSaathi_ESP32.ino`, `frontend/js/pages.js`, `backend/JalSaathi_ESP32/index_html.h`, `UPGRADE_CHANGELOG.md` |
| **Changes** | Updated `flowTask()` to count YF-S201 pulses continuously regardless of `pumpOn` into `dayOutletL` / `dayPulses`; replaced `dayPumped - deltaV` formula with direct `dayOutletL` metered outlet withdrawal; added `outlet` and `dpls` fields to `/api/state` and `outlet` to `/api/history`; updated `persistDay()` to skip redundant NVS flash writes; added 5 s stale-reading timeout and zero-span guard in `sensorTask()`/`updateLevel()`; preserved `dayOutletL` when `ppl` calibration changes; updated `pages.js` and regenerated `index_html.h`. |
| **Reason** | Flow sensor is located at tank outlet (`Tank -> YF-S201 -> Solenoid -> Distribution`), not pump outlet. |
| **Verification** | `python tools/build_ui_header.py`, `node --check` on frontend JS files, Python unit verification of pulse accumulation (pump ON/OFF), calibration preservation, cost formula, and ultrasonic level calculation. |
| **Limitations** | Firmware not compiled with ESP32 toolchain (`arduino-cli` not in PATH); physical YF-S201 and JSN-SR04T hardware not tested. |
| **Git checkpoint** | Tag `PHASE-1-FLOW-ACCOUNTING` |
| **Rollback** | `git revert --no-edit HEAD` |

---

## Phase 2 — Pump Control and Safety

| Field | Details |
|---|---|
| **Phase** | Phase 2 — Pump Control and Safety |
| **Status** | PASS |
| **Date** | 2026-11-26 |
| **Files changed** | `backend/JalSaathi_ESP32/JalSaathi_ESP32.ino`, `frontend/js/app.js`, `frontend/js/pages.js`, `backend/JalSaathi_ESP32/index_html.h`, `UPGRADE_CHANGELOG.md` |
| **Changes** | Added one-cycle manual override (`autoOverride`) in Auto mode; enabled STOP whenever pump is running; replaced flow-pulse dry-run (`F_DRY`) with conservative filling-response monitoring (`F_FILL_FAIL` / `Possible Filling Failure` using `deltaVol + deltaOutlet` over adjustable `fillGrace` seconds); added `ovr`, `rest`, `fgr` to `/api/state` and `fgr` to `/api/set`; updated `app.js` and `pages.js` and regenerated `index_html.h`. |
| **Reason** | Flow sensor is on tank outlet, not pump outlet; Auto-mode Start override and always-available STOP were required. |
| **Verification** | `python tools/build_ui_header.py`, `node --check` on JS files, Python verification of `Estimated Inflow = deltaVol + deltaOutlet` under concurrent withdrawal, filling failure, and normal filling cases. |
| **Limitations** | Hardware relay and ultrasonic/flow response not tested on physical ESP32. |
| **Git checkpoint** | Tag `PHASE-2-PUMP-SAFETY` |
| **Rollback** | `git revert --no-edit HEAD` |

---

## Phase 3 — Solenoid and Leak Investigation

| Field | Details |
|---|---|
| **Phase** | Phase 3 — Solenoid and Leak Investigation |
| **Status** | PASS |
| **Date** | 2026-11-26 |
| **Files changed** | `backend/JalSaathi_ESP32/JalSaathi_ESP32.ino`, `UPGRADE_CHANGELOG.md` |
| **Changes** | Implemented configurable solenoid valve control (`valveSet`, `valveNC`, `solActiveLow`) on GPIO 26 with `valve_open`, `valve_close`, `valve` commands; implemented non-blocking two-phase leak investigation (`LEAK_P1_CLOSED` 3 min -> `LEAK_P2_OPEN` 3 min) with preconditions (pump OFF, valid sensor, level >= 30%, no fault), automatic valve reopening on completion or abort (`leak_abort`), pump auto-start blocking during investigation, and `schedLeak` disabled by default; exposed `valve`, `vtype`, `spol`, `lphase`, `lsus`, `schedLeak` in `/api/state`. |
| **Reason** | Replace single-phase level-drop check with controlled valve-isolation + downstream-observation test. |
| **Verification** | Python verification of NC/NO valve polarity + active-LOW/HIGH relay truth table and state machine transitions. |
| **Limitations** | Physical solenoid valve and 3-minute timed run not tested on ESP32 hardware. |
| **Git checkpoint** | Tag `PHASE-3-VALVE-LEAK-LOGIC` |
| **Rollback** | `git revert --no-edit HEAD` |

---

## Phase 4 — LED, Buzzer and LCD

| Field | Details |
|---|---|
| **Phase** | Phase 4 — LED, Buzzer and LCD |
| **Status** | PASS |
| **Date** | 2026-11-26 |
| **Files changed** | `backend/JalSaathi_ESP32/JalSaathi_ESP32.ino`, `UPGRADE_CHANGELOG.md` |
| **Changes** | Added 3-LED priority control (`GREEN_LED_PIN` 15, `AMBER_LED_PIN` 2, `RED_LED_PIN` 4) with `ledTask()`; added non-blocking `buzzerTask()` supporting active and configurable passive buzzer (`pbz`) for power-up (1 short), valve change (1 short), full tank (2 short), abnormal baseline crossed once/day (1 long), leak investigation result (3 long), and blocking fault (repeating); added `mute` command (`ALARM_MUTED`/`ALARM_UNMUTED`) that silences buzzer without disabling fault detection; updated `localTask()` to cycle 3 LCD pages every 3 s (level/pump/mode, outlet L/flow L/min, status/valve/network); exposed `mute`, `pbz`, `led` in `/api/state`. |
| **Reason** | Provide clear local hardware status, non-blocking audio alerts with mute, and dynamic 3-page LCD water accounting. |
| **Verification** | Python truth-table verification of LED priority hierarchy (Red > Amber > Green blink > Green, and normal outlet flow while pump OFF stays Green). |
| **Limitations** | Physical LEDs, buzzer (active/passive), and 16x2 I2C LCD not tested on ESP32 hardware. |
| **Git checkpoint** | Tag `PHASE-4-LOCAL-INDICATORS` |
| **Rollback** | `git revert --no-edit HEAD` |

---

## Phase 5 — Wi-Fi and NTP

| Field | Details |
|---|---|
| **Phase** | Phase 5 — Wi-Fi and NTP |
| **Status** | PASS |
| **Date** | 2026-11-26 |
| **Files changed** | `backend/JalSaathi_ESP32/JalSaathi_ESP32.ino`, `UPGRADE_CHANGELOG.md` |
| **Changes** | Switched Wi-Fi from `WIFI_AP` to `WIFI_AP_STA` keeping `JalSaathi` hotspot fallback (`192.168.4.1`); added Preferences-persisted router SSID/password (`wssid`, `wpass`, `wclear`), non-blocking `networkTask()` auto-reconnect (15 s interval), mDNS (`jalsaathi.local`), and IST NTP (`configTime(19800, 0, ...)` UTC+05:30); added `ntpSynced` guard (`epoch >= 1700000000`) so calendar-day reset, IST `time` string, event `ts` timestamps, and optional 02:00 AM scheduled leak check only activate after valid NTP sync (falling back to uptime-based 24 h window offline); updated LCD Page 3 to show STA IP when connected; exposed `staOk`, `staIp`, `wssid`, `wpassSet`, `mdns`, `ntp`, `time` in `/api/state` without ever disclosing `wifiPass`. |
| **Reason** | Allow local access over home router with internet access while keeping AP fallback and accurate IST daily boundaries. |
| **Verification** | Python source verification of `WIFI_AP_STA`, mDNS, IST NTP offset (19800 s), and absence of `wifiPass` in `handleState()`. |
| **Limitations** | Router association, mDNS resolution, and live NTP sync require physical ESP32 + 2.4 GHz Wi-Fi network. |
| **Git checkpoint** | Tag `PHASE-5-NETWORK-TIME` |
| **Rollback** | `git revert --no-edit HEAD` |

---

## Phase 6 — Hosted Dashboard Connection

| Field | Details |
|---|---|
| **Phase** | Phase 6 — Hosted Dashboard Connection |
| **Status** | PASS |
| **Date** | 2026-11-26 |
| **Files changed** | `backend/JalSaathi_ESP32/JalSaathi_ESP32.ino`, `frontend/js/app.js`, `frontend/js/pages.js`, `backend/JalSaathi_ESP32/index_html.h`, `UPGRADE_CHANGELOG.md` |
| **Changes** | Added hosted demo identification and preserved local same-origin device API integration. |
| **Reason** | Keep hosted pages clearly separate from live hardware access. |
| **Verification** | Historical checkpoint; current final cleanup is recorded below. |
| **Limitations** | Hosted dashboard remains simulation-only. |
| **Git checkpoint** | Existing Phase 6 checkpoint retained in Git |
| **Rollback** | `git revert --no-edit HEAD` |

---

## Phase 7 — Frontend, Demo and Final Integration

| Field | Details |
|---|---|
| **Phase** | Phase 7 — Frontend, Demo and Final Integration |
| **Status** | PASS |
| **Date** | 2026-11-27 |
| **Files changed** | `frontend/index.html`, `frontend/js/app.js`, `frontend/js/pages.js`, `frontend/js/demo.js`, `backend/JalSaathi_ESP32/index_html.h`, `UPGRADE_CHANGELOG.md` |
| **Changes** | Updated Overview with Demo/Live identification, solenoid state and controls, Leak Investigation and Abort, Mute Alarm, Network/NTP/LED status, and disabled-action reasons; updated Alerts & Reports with outlet-sensor and two-phase leak terminology; added filling-response grace, valve type/polarity, buzzer type, scheduled leak toggle, and AP+STA Wi-Fi setup; kept simulation scenarios separate from the device dashboard. |
| **Reason** | Align dashboard, reports, settings, and demo simulator with the upgraded firmware and hardware architecture. |
| **Verification** | Historical checkpoint; final regenerated artifact and syntax checks are recorded below. |
| **Limitations** | Firmware `.ino` not compiled with ESP32 toolchain (`arduino-cli` not in PATH); physical ESP32 hardware not connected. |
| **Git checkpoint** | Tag `PHASE-7-UI-INTEGRATION` |
| **Rollback** | `git revert --no-edit HEAD` |

---

## Final Simplification and Hardware Integration

| Field | Details |
|---|---|
| **Status** | PASS (software integration); hardware acceptance pending |
| **Changes** | Removed hosted telemetry transport, settings, API fields, firmware task and dependency hooks; removed Device Address setting; added AP and STA Serial Monitor diagnostics and ultrasonic validity diagnostics; made the LCD second line continuously display flow and outlet litres while the first line rotates status; clarified hosted Demo Mode and both local connection methods; regenerated the embedded page. |
| **Files changed** | `backend/JalSaathi_ESP32/JalSaathi_ESP32.ino`, `backend/JalSaathi_ESP32/index_html.h`, `frontend/js/app.js`, `frontend/js/pages.js`, `frontend/js/demo.js`, `README.md`, `UPGRADE_CHANGELOG.md` |
| **Verification** | `python tools/build_ui_header.py`; Node syntax checks for `app.js`, `pages.js`, and `demo.js`; gzip decompression and embedded `DEVICE` mode/API checks; repository search for removed telemetry references; `git diff --check`. No ESP32 compiler found. |
| **Hardware limitations** | No ESP32, sensors, router or LCD are attached to this software workspace. Both network modes, relay operation, sensor readings and LCD behavior require physical acceptance testing. |
| **Git checkpoint** | Tag `FINAL-P4-INTEGRATED` |
| **Rollback** | `git revert --no-edit <final-commit-hash>` |

---

## Hosted Connection Mode Selector and ESP32 Wizard

| Field | Details |
|---|---|
| **Status** | PASS (software checks); browser and physical-device checks pending |
| **Changes** | Added hosted Demo / Live Hardware selection, persistent mode choice, prominent Demo/Connect ESP32 entry point, direct hotspot link and same-network station-IP wizard. Private IPv4 validation only permits RFC1918 addresses, and navigation is top-level/user initiated. Render Live Hardware mode does not poll the simulator or claim connection. Added a short same-origin `/api/state` device probe; a matching device response activates live mode, while an unverified embedded page shows no simulated data. Device settings and operational dashboard remain available only after device detection. |
| **Files changed** | `frontend/index.html`, `frontend/css/style.css`, `frontend/js/app.js`, `frontend/js/pages.js`, `backend/JalSaathi_ESP32/index_html.h`, `README.md`, `UPGRADE_CHANGELOG.md` |
| **Verification** | Node syntax checks passed for all frontend JavaScript. Twelve private-IP validation cases passed. Embedded gzip HTML was regenerated and checked for DEVICE mode, wizard content, same-origin state API, top-level navigation, and exclusion of the simulator. Repository search found no broker references. `git diff --check` passed. Browser visual check could not be completed because browser window discovery changed during preview setup. |
| **Limitations** | Physical AP/STA connection, live state detection, real controls and sensor display require ESP32 hardware. |
| **Git checkpoint** | Tag `FINAL-UI-CONNECTION-WIZARD` |
| **Rollback** | `git revert --no-edit FINAL-UI-CONNECTION-WIZARD` |

---

## Phase 5 — Settings Restoration with Connection Wizard

| Field | Details |
|---|---|
| **Status** | PASS (software/API-handler checks); physical-device checks pending |
| **Changes** | Preserved the hosted Demo/Live selector and both ESP32 connection methods. Restored visibility of the Router Wi-Fi, Controller Parameters, Tank Distance Wizard, Flow Calibration, and Theme sections in the appropriate runtime. Hosted Settings explains that hardware configuration and calibration require the ESP32-served page and does not expose fake hardware forms. Added live station connection status updates and prevented invalid ultrasonic readings from producing a calibration preview. Existing field names and API handlers are retained. |
| **Files changed** | `frontend/js/pages.js`, `backend/JalSaathi_ESP32/index_html.h`, `UPGRADE_CHANGELOG.md` |
| **Verification** | Node syntax checks passed. Mock-DOM/API-handler checks passed for Wi-Fi save/clear, all controller setting keys, sensor capture and invalid-sensor handling, 5 L flow calibration, hosted mode selection, both wizard methods, private-IP validation/navigation, and theme toggle. Embedded HTML regenerated and checked for all settings sections and connection content. Repository search for the removed transport and `git diff --check` passed. |
| **Limitations** | ESP32 Preferences writes, router association, actual sensor pulses/readings, and physical dashboard navigation were not tested on hardware. |
| **Git checkpoint** | Tag `FINAL-P5-SETTINGS-RESTORED` |
| **Rollback** | `git revert --no-edit FINAL-P5-SETTINGS-RESTORED` |
