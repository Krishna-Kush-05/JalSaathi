# JalSaathi - Water Accounting Controller

Retrofit controller for one overhead water tank (row house, or one common society tank). An ESP32 reads the tank level
(JSN-SR04T) and the litres pumped (YF-S201 at the pump outlet), runs the pump automatically, and serves a dashboard that
shows how much water the building used, whether that is above its expected baseline, and what it costs.

**Terms (never mixed up in the UI)**
- *Water consumption* = litres pumped - change in stored tank volume.
- *Abnormal consumption* = consumption above baseline (residents x litres/person/day). Not a leak.
- *Water loss* is **not measured** (one flow sensor cannot prove it). The night check only reports a **suspected** leak.
- *Estimated Consumption Cost* = consumption/1000 x tariff. *Estimated Excess Consumption Cost* = excess/1000 x tariff.

## Folders
```
frontend/   dashboard (plain HTML/CSS/JS, no build): index.html, css/style.css, js/app.js, js/pages.js, js/demo.js
backend/    ESP32 firmware: JalSaathi_ESP32/JalSaathi_ESP32.ino + generated index_html.h (the dashboard, gzipped)
tools/      build_ui_header.py  (frontend -> backend/.../index_html.h)
render.yaml, .github/workflows/pages.yml   optional static hosting of the demo
```

## Run
- **Demo, no hardware:** open `frontend/index.html` in a browser (or deploy it). Six scenario buttons simulate the device.
- **Real device:** Arduino IDE -> board *ESP32 Dev Module*, install library *LiquidCrystal I2C*, open
  `backend/JalSaathi_ESP32/JalSaathi_ESP32.ino`, upload. Join Wi-Fi **JalSaathi** (password `12345678`), open **http://192.168.4.1**.
- **After editing the frontend:** `python tools/build_ui_header.py`, then upload the sketch again.

## Wiring
| Part | ESP32 pin |
|---|---|
| JSN-SR04T TRIG / ECHO | 5 / 18 (ECHO through a 5 V -> 3.3 V divider) |
| YF-S201 signal | 34 (needs a 10 k pull-up to 3.3 V; divider if the sensor runs at 5 V) |
| Pump relay | 27 (active-LOW; set `RELAY_ACTIVE_LOW` in the sketch if yours is not) |
| Buzzer | 21 |
| LCD I2C 0x27 | SDA 23, SCL 22 |
Power the 5 V pump from its own supply with a common GND. Keep the water surface at least 21 cm from the ultrasonic sensor.
GPIO 26 (old solenoid relay) is held OFF; solenoid, LEDs and switch are not part of this design.

## First-time setup (Settings page)
1. Enter tank capacity (L), residents, baseline L/person/day (135 is a typical planning norm; verify locally), tariff (Rs/KL).
2. With the tank empty press **Capture EMPTY**, with it full press **Capture FULL**, then **Save**.
3. Flow calibration: Start, pour exactly 5 L through the sensor, Stop, **Use this value**, Save.

## Controller rules
Auto: pump starts at <=25 % and stops at >=90 % (counts an overflow prevented), 30 s rest between runs. Faults that stop the pump:
no flow for 8 s (dry-run), run longer than 10 min, invalid level sensor. Dry-run and timeout stay latched until **Clear fault**.
Manual mode: Start/Stop button; a stop is always allowed, safety stops still apply. Night check pauses auto-fill and reports
"Suspected leak" if the level falls more than 5 % while idle (demo length 3 min; a real install needs an RTC/NTP schedule).

## HTTP API (served by the ESP32, all GET)
`/api/state` live values | `/api/cmd?a=auto|manual|pump|clear|night|resetday` | `/api/set?cap=&emp=&ful=&res=&lpcd=&tar=&ppl=` |
`/api/events` last 50 events | `/api/history` last 120 samples (30 s apart; `pumped` = litres per interval, `lvl` = -1 when unknown).

## Presentation demo (real hardware, two buckets)
1. Tank below 25 % -> pump starts, tank fills, pump stops at 90 %. 2. Pull the sump dry -> no-flow fault + buzzer.
3. Cover the sensor -> sensor fault, pump off. 4. Run night check, loosen a fitting -> "Suspected leak".
5. Set baseline to ~2 L/person -> Abnormal consumption and Estimated Excess Consumption Cost appear.

## Hosting the demo
GitHub Pages: push to `main` (workflow included). Render: static site, publish directory `frontend` (`render.yaml`).
A hosted HTTPS page cannot call the `http://` device (browser mixed-content rule), so hosted = demo only; live hardware uses the
page the ESP32 serves.

## Honest limits
YF-S201 is about +/-10 %. The 5 V pump stands in for an AC pump (needs a rated contactor). No real-time clock: "today" is a
24 h window since boot/reset (totals survive a reboot). Ultrasonic resolution is about 1 cm, so leak detection is coarse on a
small bucket. No login on the Wi-Fi hotspot or API.
