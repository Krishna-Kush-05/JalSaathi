# JalSaathi Water Controller

The ESP32 serves the live dashboard and owns sensor readings, pump and valve safety, water accounting, alerts, and commands. The hosted Render page remains a clearly marked simulator.

## Connect

The hosted page opens in **Demo Mode**. In Settings, use **Connection Mode** to choose Demo Mode or Live Hardware Mode. Selecting Live Hardware opens the ESP32 connection wizard; it does not claim or attempt a cloud connection. Render cannot read the ESP32's HTTP API from its HTTPS origin. Use the local ESP32-served dashboard for real readings and controls.

**Direct JalSaathi hotspot:** power the ESP32, join Wi-Fi `JalSaathi` (password `12345678`), then open `http://192.168.4.1`. This works without internet or a router.

**Mobile hotspot / router:** first open the dashboard over the JalSaathi hotspot. In Settings, enter the 2.4 GHz hotspot SSID and password and choose **Save Wi-Fi**. Connect the laptop to the same hotspot. The ESP32 keeps its JalSaathi access point active and prints its actual station IP to Serial Monitor. Open that IP with `http://`.

On Render, **Connect ESP32** opens the two-method wizard. The direct method opens `http://192.168.4.1`; the mobile-hotspot method accepts only private IPv4 addresses and opens `http://<actual-ESP32-station-IP>` after user confirmation. Example addresses are placeholders; use the address printed by the ESP32.

**Serial Monitor:** set baud rate to **115200**. The monitor reports AP startup and IP, station connection attempts/results and IP, ultrasonic distance/validity, and pump/valve/fault events. Passwords are never printed. IP addresses are not shown on the LCD.

## Firmware and UI

Open `backend/JalSaathi_ESP32/JalSaathi_ESP32.ino` in Arduino IDE, select **ESP32 Dev Module**, install **LiquidCrystal I2C**, and upload. After frontend edits, run `python tools/build_ui_header.py` and upload again. The generated `backend/JalSaathi_ESP32/index_html.h` embeds the dashboard served by the ESP32.

The dashboard reads `/api/state`, `/api/events`, and `/api/history`; commands go to `/api/cmd`, and configuration goes to `/api/set`. Browser requests are same-origin when using the ESP32 dashboard. Hosted HTTPS is demo-only and does not connect to the device.

## Hardware pins

| Component | GPIO |
|---|---:|
| JSN-SR04T TRIG / ECHO | 5 / 18 |
| YF-S201 | 34 |
| Pump relay | 27 |
| Solenoid relay | 26 |
| Green / amber / red LEDs | 15 / 2 / 4 |
| Buzzer | 21 |
| LCD SDA / SCL | 23 / 22 |

Use a 5 V to 3.3 V divider on ultrasonic ECHO. GPIO 34 needs an external pull-up to 3.3 V; protect it if the flow sensor output is 5 V. Keep sensor distance within the calibrated range and JSN-SR04T blind zone (at least 21 cm). Use a properly rated relay/contactor and supply for the pump.

## LCD

The second line continuously shows outlet flow and cumulative outlet litres today. The first line rotates level/pump, mode/valve, and warning/fault status. Large totals switch to kilolitres to fit the 16-character display.

## Hardware acceptance checks

Verify both connection methods, live tank and flow readings, every pump/valve/alarm/leak/settings command, router reconnect/failure fallback, and the fixed LCD flow/usage line on the assembled hardware. Software inspection does not verify physical sensor wiring, relay polarity, or radio association.
