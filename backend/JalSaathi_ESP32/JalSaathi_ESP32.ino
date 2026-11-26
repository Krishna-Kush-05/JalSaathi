// JalSaathi - Water Accounting Controller (ESP32)
// Single file. Own Wi-Fi hotspot (no router needed): SSID JalSaathi / pass 12345678 -> http://192.168.4.1
// Library needed: "LiquidCrystal I2C". WebServer/WiFi/Preferences come with the ESP32 core.
// The dashboard (index_html.h) is generated from /frontend by tools/build_ui_header.py - do not edit it by hand.
#include <WiFi.h>
#include <ESPmDNS.h>
#include <WebServer.h>
#include <Wire.h>
#include <Preferences.h>
#include <LiquidCrystal_I2C.h>
#include <time.h>

// Optional secure MQTT telemetry (disabled by default so core firmware compiles without PubSubClient).
// To enable: install "PubSubClient", set ENABLE_MQTT to 1, and configure broker/TLS placeholders below.
#define ENABLE_MQTT 0
#if ENABLE_MQTT
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#endif

#include "index_html.h"

// ---------- Pins ----------
#define TRIG_PIN        5
#define ECHO_PIN        18   // via 5V->3.3V divider
#define FLOW_PIN        34   // input-only pin: needs external 10k pull-up to 3.3V (+ divider if sensor powered at 5V)
#define PUMP_RELAY_PIN  27
#define SOLENOID_RELAY_PIN 26
#define GREEN_LED_PIN   15   // boot-strapping pin: wire LED+resistor to GND (active HIGH)
#define AMBER_LED_PIN   2    // boot-strapping pin: wire LED+resistor to GND (active HIGH)
#define RED_LED_PIN     4
#define BUZZER_PIN      21
#define SDA_PIN         23
#define SCL_PIN         22
const bool RELAY_ACTIVE_LOW = true;      // set false if your relay turns ON with HIGH
const bool SOLENOID_ACTIVE_LOW = true;

// ---------- Control constants ----------
const float LOW_PCT = 25, HIGH_PCT = 90;                  // auto start / stop levels
const unsigned long MIN_REST_MS = 30000;                  // pump rest time between runs
const unsigned long MAX_RUN_MS = 10UL * 60000;            // longest allowed continuous run
const float MIN_VALID_CM = 21;                            // JSN-SR04T blind zone
const unsigned long LEAK_PHASE_MS = 180000;               // 3 min per phase (Phase 1 valve closed, Phase 2 valve open)
const float NIGHT_DROP_PCT = 5;                           // idle drop above this (% of tank) = suspected tank-side loss

// ---------- Settings (editable on the web page, stored in flash) ----------
struct Cfg {
  float cap=20, emptyCm=50, fullCm=25, lpcd=135, tariff=30, ppl=450;
  int res=4, fillGrace=30;
  bool valveNC=true, solActiveLow=true, schedLeak=false, passiveBuzzer=false;
} cfg;

Preferences prefs;

LiquidCrystal_I2C lcd(0x27, 16, 2);

WebServer server(80);

// ---------- State ----------
enum Fault {
  F_NONE, F_FILL_FAIL, F_TIMEOUT
};
Fault fault = F_NONE;

bool pumpOn = false, autoMode = true, autoOverride = false, sensorFault = false;
unsigned long pumpOnSince = 0, pumpOffSince = 0, lastFlowMs = 0;
unsigned long fillCheckStartMs = 0;
float fillCheckStartVol = 0, fillCheckStartOutlet = 0;
volatile uint32_t pulses = 0;
portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
uint32_t lastPulses = 0;

float flowLpm = 0;

float distBuf[5];
int distN = 0, distIdx = 0, badReads = 0;

float distCm = 0, levelPct = -1;

float lastVol = 0;   // last valid stored volume (litres), keeps accounting stable during a sensor fault

bool dayInit = false;
unsigned long dayStartMs = 0;

float dayOutletL = 0;
uint32_t dayPulses = 0;
int overflowStops = 0;
uint32_t runSecondsToday = 0, cyclesToday = 0;

bool abnormalRecorded = false;
unsigned long lastPersistMs = 0, lastHistoryMs = 0;
unsigned long lastValidSensorMs = 0;

float historyOutletBase = 0;
float lastPersistedOutletL = -1;
uint32_t lastPersistedRunSec = 0, lastPersistedCycles = 0;
int lastPersistedOvf = -1;
bool lastPersistedAbn = false;

struct EventRecord {
  uint32_t t;
  uint32_t epoch;
  char code[24];
  char text[112];
} eventRing[50];
uint8_t eventCount = 0, eventNext = 0;

bool ntpSynced = false;
uint32_t savedDayKey = 0, lastSchedDayKey = 0;
char wifiSsid[33] = "";
char wifiPass[65] = "";
bool mdnsStarted = false;
unsigned long lastWifiTryMs = 0;

// ---------- Optional MQTT Telemetry (TLS, disabled by default) ----------
bool mqttConnected = false;
#if ENABLE_MQTT
const char* MQTT_BROKER_HOST = "YOUR_MQTT_BROKER_HOST";
const uint16_t MQTT_BROKER_PORT = 8883;
const char* MQTT_DEVICE_ID = "jalsaathi-01";
const char* MQTT_USER = "YOUR_DEVICE_PUBLISHER_USER";
const char* MQTT_PASS = "YOUR_DEVICE_PUBLISHER_PASS";
// Supply your broker's Root CA PEM certificate here for TLS verification:
const char* MQTT_ROOT_CA = nullptr;
WiFiClientSecure mqttTlsClient;
PubSubClient mqttClient(mqttTlsClient);
unsigned long lastMqttTryMs = 0, lastMqttPubMs = 0;
#endif

struct HistoryRecord {
  float level, flow, outlet;
} historyRing[120];
uint8_t historyCount = 0, historyNext = 0;

enum LeakPhase {
  LEAK_IDLE = 0, LEAK_P1_CLOSED = 1, LEAK_P2_OPEN = 2
};
LeakPhase leakPhase = LEAK_IDLE;
bool valveOpen = true, manualValveClosed = false;
bool leakSuspected = false, p1TankLoss = false;
unsigned long leakStartMs = 0;
float leakStartPct = 0, leakStartVol = 0, leakStartOutlet = 0, p1LossL = 0;
char nightMsg[120] = "Not run yet";
char lastMsg[60] = "";

void IRAM_ATTR onPulse() {
  portENTER_CRITICAL_ISR(&mux);
  pulses++;
  portEXIT_CRITICAL_ISR(&mux);
}

bool alarmMuted = false;
uint8_t beepRem = 0;
bool beepState = false;
unsigned long beepOnMs = 120, beepOffMs = 100, beepStepMs = 0;

void triggerBeep(uint8_t count, unsigned long onMs, unsigned long offMs) {
  if (alarmMuted) return;
  beepRem = count;
  beepOnMs = onMs;
  beepOffMs = offMs;
  beepState = false;
  beepStepMs = 0;
}

void buzzerOut(bool on) {
  if (cfg.passiveBuzzer) {
    if (on) tone(BUZZER_PIN, 2400);
    else noTone(BUZZER_PIN);
  }
  else {
    digitalWrite(BUZZER_PIN, on ? HIGH : LOW);
  }
}
void say(const char* m) {
  strncpy(lastMsg, m, sizeof(lastMsg) - 1);
  lastMsg[sizeof(lastMsg) - 1] = 0;
}

uint32_t currentEpoch() {
  if (!ntpSynced) return 0;
  time_t now;
  time(&now);
  return now >= 1700000000L ? (uint32_t)now : 0;
}

uint32_t currentDayKey() {
  if (!ntpSynced) return 0;
  time_t now;
  time(&now);
  if (now < 1700000000L) return 0;
  struct tm tmNow;
  localtime_r(&now, &tmNow);
  return (uint32_t)(tmNow.tm_year + 1900) * 10000UL + (uint32_t)(tmNow.tm_mon + 1) * 100UL + (uint32_t)tmNow.tm_mday;
}

void formatIstTime(char* buf, size_t len) {
  if (!ntpSynced) { buf[0] = 0; return; }
  time_t now;
  time(&now);
  if (now < 1700000000L) { buf[0] = 0; return; }
  struct tm tmNow;
  localtime_r(&now, &tmNow);
  snprintf(buf, len, "%04d-%02d-%02d %02d:%02d:%02d",
    tmNow.tm_year + 1900, tmNow.tm_mon + 1, tmNow.tm_mday,
    tmNow.tm_hour, tmNow.tm_min, tmNow.tm_sec);
}

void buildStateJson(char* b, size_t len);

void mqttPublishEvent(const char* code, const char* text, uint32_t t, uint32_t epoch) {
#if ENABLE_MQTT
  if (!mqttClient.connected()) return;
  char topic[64], payload[200];
  snprintf(topic, sizeof(topic), "jalsaathi/%s/events", MQTT_DEVICE_ID);
  snprintf(payload, sizeof(payload), "{\"t\":%lu,\"ts\":%lu,\"code\":\"%s\",\"text\":\"%s\"}", (unsigned long)t, (unsigned long)epoch, code, text);
  mqttClient.publish(topic, payload, false);
#else
  (void)code; (void)text; (void)t; (void)epoch;
#endif
}

void addEvent(const char* code, const char* text) {
  EventRecord &e = eventRing[eventNext];
  e.t = millis() / 1000UL;
  e.epoch = currentEpoch();
  strncpy(e.code, code, sizeof(e.code) - 1);
  e.code[sizeof(e.code) - 1] = 0;
  strncpy(e.text, text, sizeof(e.text) - 1);
  e.text[sizeof(e.text) - 1] = 0;
  eventNext = (eventNext + 1) % 50;
  if (eventCount < 50) eventCount++;
  mqttPublishEvent(e.code, e.text, e.t, e.epoch);
}

void persistDay(bool force = false);

void relayWrite(int pin, bool on) {
  digitalWrite(pin, on ? (RELAY_ACTIVE_LOW ? LOW : HIGH) : (RELAY_ACTIVE_LOW ? HIGH : LOW));
}

void valveWritePin(bool open) {
  bool energize = cfg.valveNC ? open : !open;
  digitalWrite(SOLENOID_RELAY_PIN, energize ? (cfg.solActiveLow ? LOW : HIGH) : (cfg.solActiveLow ? HIGH : LOW));
}

void valveSet(bool open, const char* evCode = nullptr, const char* evText = nullptr) {
  bool changed = (valveOpen != open);
  valveOpen = open;
  valveWritePin(open);
  if (evCode && evText) addEvent(evCode, evText);
  if (changed && evCode) triggerBeep(1, 120, 0);
}

bool leakActive() {
  return leakPhase != LEAK_IDLE;
}

float volNow() {
  return lastVol;
}

void pumpSet(bool on) {
  if (on == pumpOn) return;
  pumpOn = on;
  relayWrite(PUMP_RELAY_PIN, on);
  if (on) {
    pumpOnSince = millis();
    lastFlowMs = millis();
    fillCheckStartMs = pumpOnSince;
    fillCheckStartVol = lastVol;
    fillCheckStartOutlet = dayOutletL;
    cyclesToday++;
  }
  else {
    autoOverride = false;
    runSecondsToday += (millis() - pumpOnSince) / 1000UL;
    pumpOffSince = millis();
    persistDay(false);
  }
}

void loadCfg() {
  prefs.begin("js", false);
  cfg.cap = prefs.getFloat("cap", cfg.cap);
  cfg.emptyCm = prefs.getFloat("emp", cfg.emptyCm);
  cfg.fullCm = prefs.getFloat("ful", cfg.fullCm);
  cfg.lpcd = prefs.getFloat("lpcd", cfg.lpcd);
  cfg.tariff = prefs.getFloat("tar", cfg.tariff);
  cfg.ppl = prefs.getFloat("ppl", cfg.ppl);
  cfg.res = prefs.getInt("res", cfg.res);
  cfg.fillGrace = prefs.getInt("fgr", cfg.fillGrace);
  cfg.valveNC = prefs.getBool("vnc", cfg.valveNC);
  cfg.solActiveLow = prefs.getBool("sal", cfg.solActiveLow);
  cfg.schedLeak = prefs.getBool("slk", cfg.schedLeak);
  cfg.passiveBuzzer = prefs.getBool("pbz", cfg.passiveBuzzer);
  prefs.getString("wssid", wifiSsid, sizeof(wifiSsid));
  prefs.getString("wpass", wifiPass, sizeof(wifiPass));
  savedDayKey = prefs.getUInt("dkey", 0);
  lastSchedDayKey = prefs.getUInt("lsdk", 0);
  dayOutletL = prefs.getFloat("dol", 0);
  dayPulses = prefs.getUInt("dpls", 0);
  overflowStops = prefs.getInt("ovf", 0);
  cyclesToday = prefs.getUInt("cyc", 0);
  runSecondsToday = prefs.getUInt("run", 0);
  uint32_t elapsed = prefs.getUInt("elapsed", 0);
  abnormalRecorded = prefs.getBool("abn", false);
  dayInit = prefs.getBool("init", false);
  dayStartMs = millis() - (unsigned long)elapsed * 1000UL;
  lastPersistedOutletL = dayOutletL;
  lastPersistedRunSec = runSecondsToday;
  lastPersistedCycles = cyclesToday;
  lastPersistedOvf = overflowStops;
  lastPersistedAbn = abnormalRecorded;
}

void saveCfg() {
  prefs.putFloat("cap", cfg.cap);
  prefs.putFloat("emp", cfg.emptyCm);
  prefs.putFloat("ful", cfg.fullCm);
  prefs.putFloat("lpcd", cfg.lpcd);
  prefs.putFloat("tar", cfg.tariff);
  prefs.putFloat("ppl", cfg.ppl);
  prefs.putInt("res", cfg.res);
  prefs.putInt("fgr", cfg.fillGrace);
  prefs.putBool("vnc", cfg.valveNC);
  prefs.putBool("sal", cfg.solActiveLow);
  prefs.putBool("slk", cfg.schedLeak);
  prefs.putBool("pbz", cfg.passiveBuzzer);
}

void persistDay(bool force = false) {
  if (!dayInit) return;
  bool changed = force ||
    fabsf(dayOutletL - lastPersistedOutletL) >= 0.05f ||
    runSecondsToday != lastPersistedRunSec ||
    cyclesToday != lastPersistedCycles ||
    overflowStops != lastPersistedOvf ||
    abnormalRecorded != lastPersistedAbn;
  if (!changed) {
    lastPersistMs = millis();
    return;
  }
  prefs.putFloat("dol", dayOutletL);
  prefs.putUInt("dpls", dayPulses);
  prefs.putInt("ovf", overflowStops);
  prefs.putUInt("cyc", cyclesToday);
  prefs.putUInt("run", runSecondsToday);
  prefs.putUInt("elapsed", (millis() - dayStartMs) / 1000UL);
  prefs.putBool("abn", abnormalRecorded);
  prefs.putBool("init", true);
  if (savedDayKey > 0) prefs.putUInt("dkey", savedDayKey);
  lastPersistedOutletL = dayOutletL;
  lastPersistedRunSec = runSecondsToday;
  lastPersistedCycles = cyclesToday;
  lastPersistedOvf = overflowStops;
  lastPersistedAbn = abnormalRecorded;
  lastPersistMs = millis();
}

// ---------- Sensors ----------
float readCm() {
  digitalWrite(TRIG_PIN, LOW);
  delayMicroseconds(3);
  digitalWrite(TRIG_PIN, HIGH);
  delayMicroseconds(15);
  digitalWrite(TRIG_PIN, LOW);
  unsigned long d = pulseIn(ECHO_PIN, HIGH, 30000);
// max 30 ms block, only every 300 ms
  return d == 0 ? -1 : d * 0.0343f / 2.0f;
}

float median5() {
  float t[5];
  int n = distN;
  for (int i = 0; i < n; i++) t[i] = distBuf[i];
  for (int i = 1; i < n; i++) {
    float k = t[i];
    int j = i - 1;
    while (j >= 0 && t[j] > k) {
      t[j + 1] = t[j];
      j--;
    }
    t[j + 1] = k;
  }
  return t[n / 2];
}

void updateLevel() {
  float span = cfg.emptyCm - cfg.fullCm;
  if (span <= 0) {
    levelPct = -1;
    return;
  }
  levelPct = constrain((cfg.emptyCm - distCm) / span * 100.0f, 0.0f, 100.0f);
  lastVol = levelPct / 100.0f * cfg.cap;
}

void sensorTask() {
  static unsigned long last = 0;
  unsigned long now = millis();
  if (now - last < 300) return;
  last = now;
  float c = readCm();
  if (c >= MIN_VALID_CM && c <= cfg.emptyCm + 10) {
    bool wasFault = sensorFault;
    badReads = 0;
    sensorFault = false;
    lastValidSensorMs = now;
    if (wasFault) addEvent("SENSOR_OK", "Level sensor readings are valid again.");
    distBuf[distIdx] = c;
    distIdx = (distIdx + 1) % 5;
    if (distN < 5) distN++;
  }
  else {
    badReads++;
    if (badReads >= 5 || (lastValidSensorMs > 0 && now - lastValidSensorMs > 5000UL)) {
      if (!sensorFault) addEvent("SENSOR_FAULT", "Level sensor reading is invalid or stale.");
      sensorFault = true;
      distN = 0;
      distIdx = 0;
      levelPct = -1;
      distCm = 0;
    }
  }
  if (!sensorFault && distN >= 3) {
    distCm = median5();
    updateLevel();
  }
}

void flowTask() {
  static unsigned long last = 0, last1s = 0;
  unsigned long now = millis();
  if (now - last < 100) return;
  last = now;
  portENTER_CRITICAL(&mux);
  uint32_t p = pulses;
  portEXIT_CRITICAL(&mux);
  uint32_t d = p - lastPulses;
  lastPulses = p;
  if (d > 0) {
    lastFlowMs = now;
    dayPulses += d;
    if (cfg.ppl > 0) dayOutletL += (float)d / cfg.ppl;
  }
  static uint32_t acc = 0;
  acc += d;
  if (now - last1s >= 1000) {
    unsigned long dt = now - last1s;
    flowLpm = (cfg.ppl > 0 && dt > 0) ? ((float)acc / cfg.ppl * 60.0f * 1000.0f / dt) : 0.0f;
    acc = 0;
    last1s = now;
  }
}

// ---------- Accounting ----------
void resetDayTotals() {
  dayInit = true;
  dayStartMs = millis();
  dayOutletL = 0;
  dayPulses = 0;
  historyOutletBase = 0;
  overflowStops = 0;
  cyclesToday = 0;
  runSecondsToday = 0;
  abnormalRecorded = false;
  uint32_t dk = currentDayKey();
  if (dk > 0) savedDayKey = dk;
  persistDay(true);
}

void dayTask() {
  uint32_t dk = currentDayKey();
  if (dk > 0) {
    if (!dayInit || (savedDayKey > 0 && savedDayKey != dk)) {
      resetDayTotals();
    }
    else if (savedDayKey == 0) {
      savedDayKey = dk;
      persistDay(true);
    }
    if (cfg.schedLeak && !leakActive() && !pumpOn && fault == F_NONE && !sensorFault && levelPct >= 30 && lastSchedDayKey != dk) {
      time_t now;
      time(&now);
      struct tm tmNow;
      localtime_r(&now, &tmNow);
      if (tmNow.tm_hour == 2 && tmNow.tm_min < 5) {
        lastSchedDayKey = dk;
        prefs.putUInt("lsdk", lastSchedDayKey);
        leakPhase = LEAK_P1_CLOSED;
        leakSuspected = false;
        p1TankLoss = false;
        leakStartMs = millis();
        leakStartPct = levelPct;
        leakStartVol = lastVol;
        leakStartOutlet = dayOutletL;
        valveSet(false, "VALVE_CLOSE", "Scheduled Phase 1: Solenoid closed.");
        addEvent("NIGHT_START", "Scheduled leak investigation started.");
      }
    }
    return;
  }
  if (!dayInit || millis() - dayStartMs > 86400000UL) resetDayTotals();
}

float consumption() {
  return dayOutletL;
}

float baseline() {
  return cfg.res * cfg.lpcd;
}

float excess() {
  float e = consumption() - baseline();
  return e < 0 ? 0 : e;
}

void accountingTask() {
  if (dayInit && !abnormalRecorded && consumption() > baseline()) {
    abnormalRecorded = true;
    addEvent("ABNORMAL_CROSSED", "Abnormal outlet withdrawal crossed the expected baseline.");
    triggerBeep(1, 600, 0);
  }
  if (dayInit && millis() - lastPersistMs >= 300000UL) persistDay(false);
}

void historyTask() {
  if (millis() - lastHistoryMs < 30000UL) return;
  lastHistoryMs = millis();
  HistoryRecord &h = historyRing[historyNext];
  h.level = levelPct;
  h.flow = flowLpm;
  h.outlet = max(0.0f, dayOutletL - historyOutletBase);
  historyOutletBase = dayOutletL;
  historyNext = (historyNext + 1) % 120;
  if (historyCount < 120) historyCount++;
}

// ---------- Two-phase controlled leak investigation ----------
void abortLeakInvestigation(const char* reason) {
  leakPhase = LEAK_IDLE;
  valveSet(true, "VALVE_OPEN", "Solenoid reopened after investigation abort.");
  manualValveClosed = false;
  snprintf(nightMsg, sizeof(nightMsg), "Inconclusive or aborted test (%s)", reason);
  addEvent("LEAK_ABORT", nightMsg);
  say("Leak investigation aborted");
}

void nightTask() {
  if (leakPhase == LEAK_IDLE) return;
  if (sensorFault || levelPct < 0 || pumpOn || fault != F_NONE) {
    abortLeakInvestigation(pumpOn ? "pump active" : "sensor or pump fault");
    return;
  }
  unsigned long elapsed = millis() - leakStartMs;
  if (leakPhase == LEAK_P1_CLOSED) {
    if (elapsed >= LEAK_PHASE_MS) {
      float p1VolDrop = leakStartVol - lastVol;
      float p1PctDrop = leakStartPct - levelPct;
      float p1Outlet = dayOutletL - leakStartOutlet;
      p1TankLoss = (p1PctDrop > NIGHT_DROP_PCT || p1VolDrop > max(1.0f, cfg.cap * 0.03f)) && p1Outlet < 0.3f;
      p1LossL = max(0.0f, p1VolDrop);
      leakPhase = LEAK_P2_OPEN;
      leakStartMs = millis();
      leakStartVol = lastVol;
      leakStartOutlet = dayOutletL;
      valveSet(true, "VALVE_OPEN", "Phase 2: Solenoid reopened for downstream observation.");
      addEvent("LEAK_P2_START", "Phase 2 started: stop intentional tap use for 3 min.");
      say("Leak check Phase 2: valve open");
    }
  }
  else if (leakPhase == LEAK_P2_OPEN) {
    if (elapsed >= LEAK_PHASE_MS) {
      float p2Outlet = dayOutletL - leakStartOutlet;
      bool p2Flow = (p2Outlet >= 0.3f || flowLpm > 0.15f);
      leakPhase = LEAK_IDLE;
      valveSet(true);
      manualValveClosed = false;
      if (p1TankLoss) {
        leakSuspected = true;
        snprintf(nightMsg, sizeof(nightMsg), "Suspected tank-side/pre-valve loss (~%.1f L while valve closed).", p1LossL);
      }
      else if (p2Flow) {
        leakSuspected = true;
        snprintf(nightMsg, sizeof(nightMsg), "Suspected downstream abnormal withdrawal (%.1f L; tap use not distinguishable).", p2Outlet);
      }
      else {
        leakSuspected = false;
        strcpy(nightMsg, "No suspected leakage detected");
      }
      addEvent("NIGHT_RESULT", nightMsg);
      triggerBeep(3, 500, 150);
      say("Leak investigation complete");
    }
  }
}

// ---------- Pump control ----------
void controlTask() {
  unsigned long now = millis();
  if (pumpOn) {
    if (sensorFault || levelPct < 0) {
      pumpSet(false);
      addEvent("STOP_SENSOR", "Pump stopped because the level sensor is unavailable.");
      say("Pump stopped: sensor fault");
    }
    else if (levelPct >= HIGH_PCT) {
      overflowStops++;
      pumpSet(false);
      addEvent("STOP_FULL", "Pump stopped at the high-level limit.");
      triggerBeep(2, 120, 100);
      persistDay(false);
      say("Pump stopped: tank full");
    }
    else if (now - pumpOnSince > MAX_RUN_MS) {
      pumpSet(false);
      fault = F_TIMEOUT;
      addEvent("STOP_TIMEOUT", "Pump stopped at maximum run time.");
      say("Pump stopped: max run time");
    }
    else {
      unsigned long graceMs = (unsigned long)max(10, cfg.fillGrace) * 1000UL;
      if (now - fillCheckStartMs >= graceMs) {
        float deltaVol = lastVol - fillCheckStartVol;
        float deltaOut = dayOutletL - fillCheckStartOutlet;
        float estInflow = deltaVol + deltaOut;
        float minCredible = max(0.2f, cfg.cap * 0.005f);
        if (estInflow < minCredible) {
          pumpSet(false);
          fault = F_FILL_FAIL;
          addEvent("STOP_FILL_FAIL", "Possible Filling Failure: no credible inflow response.");
          say("Pump stopped: possible filling failure");
        }
        else {
          fillCheckStartMs = now;
          fillCheckStartVol = lastVol;
          fillCheckStartOutlet = dayOutletL;
        }
      }
    }
    return;
  }
  if (autoMode && fault == F_NONE && !sensorFault && levelPct >= 0 && !leakActive() &&
  levelPct <= LOW_PCT && now - pumpOffSince >= MIN_REST_MS) {
    pumpSet(true);
    addEvent("PUMP_START_AUTO", "Automatic mode started the pump.");
    say("Auto: pump started");
  }
}

void startSta() {
  if (wifiSsid[0] == 0) return;
  WiFi.begin(wifiSsid, wifiPass);
  lastWifiTryMs = millis();
}

void networkTask() {
  static bool wasStaConnected = false;
  static unsigned long lastNtpCheckMs = 0;
  unsigned long now = millis();
  bool staConnected = (WiFi.status() == WL_CONNECTED);
  if (staConnected && !wasStaConnected) {
    wasStaConnected = true;
    addEvent("WIFI_CONNECTED", "Connected to router Wi-Fi.");
    if (!mdnsStarted) mdnsStarted = MDNS.begin("jalsaathi");
    configTime(19800, 0, "pool.ntp.org", "time.nist.gov");
  }
  else if (!staConnected && wasStaConnected) {
    wasStaConnected = false;
    addEvent("WIFI_DISCONNECTED", "Router Wi-Fi disconnected; AP fallback active.");
  }
  if (!staConnected && wifiSsid[0] != 0 && now - lastWifiTryMs >= 15000UL) {
    startSta();
  }
  if (staConnected && !ntpSynced && now - lastNtpCheckMs >= 2000UL) {
    lastNtpCheckMs = now;
    time_t tNow;
    time(&tNow);
    if (tNow >= 1700000000L) {
      ntpSynced = true;
      addEvent("NTP_SYNCED", "IST time synchronized via NTP.");
    }
  }
}

void mqttTask() {
#if ENABLE_MQTT
  if (WiFi.status() != WL_CONNECTED) {
    mqttConnected = false;
    return;
  }
  unsigned long now = millis();
  if (!mqttClient.connected()) {
    mqttConnected = false;
    if (now - lastMqttTryMs < 10000UL) return;
    lastMqttTryMs = now;
    if (MQTT_ROOT_CA) mqttTlsClient.setCACert(MQTT_ROOT_CA);
    mqttClient.setServer(MQTT_BROKER_HOST, MQTT_BROKER_PORT);
    mqttClient.setBufferSize(1300);
    char willTopic[64];
    snprintf(willTopic, sizeof(willTopic), "jalsaathi/%s/status", MQTT_DEVICE_ID);
    if (mqttClient.connect(MQTT_DEVICE_ID, MQTT_USER, MQTT_PASS, willTopic, 0, true, "offline")) {
      mqttConnected = true;
      mqttClient.publish(willTopic, "online", true);
    }
    return;
  }
  mqttConnected = true;
  mqttClient.loop();
  if (now - lastMqttPubMs >= 5000UL) {
    lastMqttPubMs = now;
    static char jb[1300];
    char topic[64];
    buildStateJson(jb, sizeof(jb));
    snprintf(topic, sizeof(topic), "jalsaathi/%s/state", MQTT_DEVICE_ID);
    mqttClient.publish(topic, jb, true);
  }
#endif
}

const char* alertText() {
  if (fault == F_FILL_FAIL) return "FAULT: Possible Filling Failure - check sump, pump or plumbing";
  if (fault == F_TIMEOUT) return "FAULT: Pump ran too long without filling";
  if (sensorFault) return "FAULT: Level sensor reading invalid";
  if (levelPct >= HIGH_PCT) return "Tank full";
  if (leakPhase == LEAK_P1_CLOSED) return "Leak check Phase 1 (valve closed) - pump paused";
  if (leakPhase == LEAK_P2_OPEN) return "Leak check Phase 2 (valve open, stop tap use) - pump paused";
  if (!valveOpen) return "Solenoid valve closed manually";
  if (leakSuspected) return nightMsg;
  if (consumption() > baseline()) return "Abnormal withdrawal: above expected baseline, investigate";
  return "System normal";
}

void ledTask() {
  bool blockingFault = (fault != F_NONE || sensorFault);
  bool warning = (leakActive() || manualValveClosed || !valveOpen || leakSuspected || excess() > 0);
  bool greenOn = false, amberOn = false, redOn = false;
  if (blockingFault) {
    redOn = true;
  }
  else if (warning) {
    amberOn = true;
  }
  else if (pumpOn) {
    greenOn = ((millis() / 500UL) % 2) == 0;
  }
  else {
    greenOn = true;
  }
  digitalWrite(RED_LED_PIN, redOn ? HIGH : LOW);
  digitalWrite(AMBER_LED_PIN, amberOn ? HIGH : LOW);
  digitalWrite(GREEN_LED_PIN, greenOn ? HIGH : LOW);
}

void buzzerTask() {
  if (alarmMuted) {
    beepRem = 0;
    beepState = false;
    buzzerOut(false);
    return;
  }
  unsigned long now = millis();
  if (beepRem > 0) {
    if (beepStepMs == 0) {
      beepState = true;
      beepStepMs = now;
      buzzerOut(true);
    }
    else if (beepState && now - beepStepMs >= beepOnMs) {
      beepState = false;
      beepStepMs = now;
      buzzerOut(false);
      beepRem--;
    }
    else if (!beepState && beepRem > 0 && now - beepStepMs >= beepOffMs) {
      beepState = true;
      beepStepMs = now;
      buzzerOut(true);
    }
    return;
  }
  bool blockingFault = (fault != F_NONE || sensorFault);
  buzzerOut(blockingFault && (now % 2000UL < 200UL));
}

void localTask() {
  static unsigned long last = 0, lastPage = 0;
  static uint8_t page = 0;
  unsigned long now = millis();
  if (now - lastPage >= 3000UL) {
    lastPage = now;
    page = (page + 1) % 3;
  }
  if (now - last < 500UL) return;
  last = now;
  char a[20], b[20];
  if (page == 0) {
    if (levelPct < 0) snprintf(a, 20, "Lvl --%%  P:%s", pumpOn ? "ON" : "OFF");
    else snprintf(a, 20, "Lvl %3.0f%% P:%s", levelPct, pumpOn ? "ON" : "OFF");
    if (fault == F_FILL_FAIL) snprintf(b, 20, "FILL FAIL FAULT");
    else if (fault == F_TIMEOUT) snprintf(b, 20, "RUN TIMEOUT");
    else if (sensorFault) snprintf(b, 20, "SENSOR FAULT");
    else snprintf(b, 20, "Mode:%s%s", autoMode ? "AUTO" : "MAN", autoOverride ? "*" : "");
  }
  else if (page == 1) {
    snprintf(a, 20, "Out:%5.0fL", dayOutletL);
    snprintf(b, 20, "Flow:%5.1f L/m", flowLpm);
  }
  else {
    const char* stStr = (fault != F_NONE || sensorFault) ? "FAULT" : leakActive() ? "LEAKCHK" : leakSuspected ? "SUSPECT" : (excess() > 0 ? "HIGHUSE" : "OK");
    snprintf(a, 20, "%-7s V:%s", stStr, valveOpen ? "OPEN" : "CLSD");
    if (WiFi.status() == WL_CONNECTED) snprintf(b, 20, "%s", WiFi.localIP().toString().c_str());
    else snprintf(b, 20, "AP 192.168.4.1");
  }
  lcd.setCursor(0, 0);
  lcd.printf("%-16s", a);
  lcd.setCursor(0, 1);
  lcd.printf("%-16s", b);
}

// ---------- Web ----------
void corsHeaders() {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.sendHeader("Cache-Control", "no-store");
}

void buildStateJson(char* b, size_t len) {
  uint32_t totalPulse;
  portENTER_CRITICAL(&mux);
  totalPulse = pulses;
  portEXIT_CRITICAL(&mux);
  float cons = consumption(), ex = excess();
  int nl = leakActive() ? (int)((LEAK_PHASE_MS - min(LEAK_PHASE_MS, millis() - leakStartMs)) / 1000UL) : -1;
  unsigned long restRem = (!pumpOn && millis() - pumpOffSince < MIN_REST_MS) ? ((MIN_REST_MS - (millis() - pumpOffSince) + 999) / 1000) : 0;
  const char* ledColor = (fault != F_NONE || sensorFault) ? "red" : (leakActive() || manualValveClosed || !valveOpen || leakSuspected || excess() > 0) ? "amber" : (pumpOn ? "green_blink" : "green");
  bool staOk = (WiFi.status() == WL_CONNECTED);
  char staIp[20] = "";
  if (staOk) strncpy(staIp, WiFi.localIP().toString().c_str(), sizeof(staIp) - 1);
  char istStr[24] = "";
  formatIstTime(istStr, sizeof(istStr));
  snprintf(b, len,
"{\"lvl\":%.1f,\"cap\":%.1f,\"pump\":%d,\"auto\":%d,\"ovr\":%d,\"rest\":%lu,\"fault\":%d,\"sf\":%d,\"valve\":%d,\"vtype\":%d,\"spol\":%d,\"lphase\":%d,\"lsus\":%d,\"schedLeak\":%d,\"mute\":%d,\"pbz\":%d,\"led\":\"%s\",\"staOk\":%d,\"staIp\":\"%s\",\"wssid\":\"%s\",\"wpassSet\":%d,\"mdns\":%d,\"ntp\":%d,\"time\":\"%s\",\"mqttEn\":%d,\"mqttOk\":%d,\"flow\":%.2f,\"cons\":%.1f,\"outlet\":%.1f,\"base\":%.1f,\"exc\":%.1f,"
"\"cc\":%.2f,\"ce\":%.2f,\"ovf\":%d,\"night\":%d,\"nres\":\"%s\",\"alert\":\"%s\",\"msg\":\"%s\","
"\"emp\":%.1f,\"ful\":%.1f,\"res\":%d,\"lpcd\":%.0f,\"tar\":%.2f,\"ppl\":%.1f,\"fgr\":%d,\"dist\":%.1f,\"fc\":%d,\"pls\":%lu,\"dpls\":%lu,\"run\":%lu,\"cyc\":%lu,\"up\":%lu}"  ,
  levelPct, cfg.cap, pumpOn, autoMode, autoOverride, restRem, (int)fault, sensorFault, valveOpen, cfg.valveNC, cfg.solActiveLow, (int)leakPhase, leakSuspected, cfg.schedLeak, alarmMuted, cfg.passiveBuzzer, ledColor, staOk, staIp, wifiSsid, wifiPass[0] != 0, mdnsStarted, ntpSynced, istStr, ENABLE_MQTT, mqttConnected, flowLpm, cons, dayOutletL, baseline(), ex,
  cons / 1000.0f * cfg.tariff, ex / 1000.0f * cfg.tariff, overflowStops, nl, nightMsg, alertText(), lastMsg,
  cfg.emptyCm, cfg.fullCm, cfg.res, cfg.lpcd, cfg.tariff, cfg.ppl, cfg.fillGrace, distCm, (int)fault,
  (unsigned long)totalPulse, (unsigned long)dayPulses, (unsigned long)(runSecondsToday + (pumpOn ? (millis() - pumpOnSince) / 1000UL : 0)),
  (unsigned long)cyclesToday, (unsigned long)(millis() / 1000UL));
}

void handleState() {
  static char b[1300];
  buildStateJson(b, sizeof(b));
  corsHeaders();
  server.send(200, "application/json", b);
}

void handleCmd() {
  String a = server.arg("a");
  if (a == "auto") {
    autoMode = true;
    addEvent("MODE_AUTO", "Automatic pump mode enabled.");
    say("Auto mode");
  }
  else if (a == "manual") {
    autoMode = false;
    addEvent("MODE_MANUAL", "Manual pump mode enabled.");
    say("Manual mode");
  }
  else if (a == "pump") {
    if (pumpOn) {
      pumpSet(false);
      addEvent("STOP_USER", "Pump stopped manually.");
      say("Pump stopped by user");
    }
    else if (fault != F_NONE) say("Clear the fault first");
    else if (sensorFault || levelPct < 0) say("Sensor invalid: cannot start");
    else if (levelPct >= HIGH_PCT) say("Tank already full");
    else if (leakActive()) say("Leak investigation running");
    else if (millis() - pumpOffSince < MIN_REST_MS) say("Pump resting, wait 30 s");
    else if (autoMode) {
      autoOverride = true;
      pumpSet(true);
      addEvent("PUMP_START_OVERRIDE", "One-cycle manual override started in Auto mode.");
      say("Auto: one-cycle override started");
    }
    else {
      pumpSet(true);
      addEvent("PUMP_START_USER", "Pump started manually.");
      say("Pump started by user");
    }
  }
  else if (a == "clear") {
    if (fault != F_NONE) {
      fault = F_NONE;
      alarmMuted = false;
      addEvent("FAULT_CLEARED", "Pump fault cleared.");
      say("Fault cleared");
    }
    else say("No fault to clear");
  }
  else if (a == "mute") {
    alarmMuted = !alarmMuted;
    addEvent(alarmMuted ? "ALARM_MUTED" : "ALARM_UNMUTED", alarmMuted ? "Buzzer alarm muted by user." : "Buzzer alarm unmuted by user.");
    say(alarmMuted ? "Alarm muted" : "Alarm unmuted");
  }
  else if (a == "resetday") {
    resetDayTotals();
    addEvent("DAY_RESET", "Daily accounting window reset.");
    say("Today's totals reset");
  }
  else if (a == "valve_open") {
    if (leakActive()) say("Abort leak investigation first");
    else {
      manualValveClosed = false;
      valveSet(true, "VALVE_OPEN", "Solenoid valve opened manually.");
      say("Solenoid opened");
    }
  }
  else if (a == "valve_close") {
    if (leakActive()) say("Leak investigation controlling valve");
    else {
      manualValveClosed = true;
      valveSet(false, "VALVE_CLOSE", "Solenoid valve closed manually.");
      say("Solenoid closed");
    }
  }
  else if (a == "valve") {
    if (leakActive()) say("Leak investigation controlling valve");
    else {
      bool nextOpen = !valveOpen;
      manualValveClosed = !nextOpen;
      valveSet(nextOpen, nextOpen ? "VALVE_OPEN" : "VALVE_CLOSE", nextOpen ? "Solenoid valve opened manually." : "Solenoid valve closed manually.");
      say(nextOpen ? "Solenoid opened" : "Solenoid closed");
    }
  }
  else if (a == "leak_abort") {
    if (leakActive()) abortLeakInvestigation("user aborted");
    else say("No leak investigation active");
  }
  else if (a == "night") {
    if (leakActive()) say("Leak investigation already running");
    else if (pumpOn || fault != F_NONE || sensorFault || levelPct < 30) say("Need idle pump, no fault, valid sensor, level >= 30%");
    else {
      leakPhase = LEAK_P1_CLOSED;
      leakSuspected = false;
      p1TankLoss = false;
      leakStartMs = millis();
      leakStartPct = levelPct;
      leakStartVol = lastVol;
      leakStartOutlet = dayOutletL;
      valveSet(false, "VALVE_CLOSE", "Phase 1: Solenoid closed for tank-side check.");
      addEvent("NIGHT_START", "Leak investigation Phase 1 started (valve closed, 3 min).");
      say("Leak check Phase 1 started");
    }
  }
  corsHeaders();
  server.send(200, "text/plain", "ok");
}

void handleSet() {
  if (server.hasArg("wclear") && server.arg("wclear") == "1") {
    wifiSsid[0] = 0;
    wifiPass[0] = 0;
    prefs.putString("wssid", "");
    prefs.putString("wpass", "");
    WiFi.disconnect(false);
    say("Wi-Fi credentials cleared");
    addEvent("WIFI_CLEARED", "Stored router Wi-Fi credentials cleared.");
    corsHeaders();
    server.send(200, "text/plain", "Saved");
    return;
  }
  if (server.hasArg("wssid")) {
    String s = server.arg("wssid");
    s.trim();
    if (s.length() > 0) {
      strncpy(wifiSsid, s.c_str(), sizeof(wifiSsid) - 1);
      wifiSsid[sizeof(wifiSsid) - 1] = 0;
      prefs.putString("wssid", wifiSsid);
      if (server.hasArg("wpass")) {
        String p = server.arg("wpass");
        if (p.length() > 0) {
          strncpy(wifiPass, p.c_str(), sizeof(wifiPass) - 1);
          wifiPass[sizeof(wifiPass) - 1] = 0;
          prefs.putString("wpass", wifiPass);
        }
      }
      startSta();
      addEvent("WIFI_SAVED", "Router Wi-Fi credentials updated.");
    }
  }
  Cfg n = cfg;
  if (server.hasArg("cap")) n.cap = server.arg("cap").toFloat();
  if (server.hasArg("emp")) n.emptyCm = server.arg("emp").toFloat();
  if (server.hasArg("ful")) n.fullCm = server.arg("ful").toFloat();
  if (server.hasArg("res")) n.res = server.arg("res").toInt();
  if (server.hasArg("lpcd")) n.lpcd = server.arg("lpcd").toFloat();
  if (server.hasArg("tar")) n.tariff = server.arg("tar").toFloat();
  if (server.hasArg("ppl")) n.ppl = server.arg("ppl").toFloat();
  if (server.hasArg("fgr")) n.fillGrace = server.arg("fgr").toInt();
  if (server.hasArg("vtype")) n.valveNC = server.arg("vtype").toInt() != 0;
  if (server.hasArg("spol")) n.solActiveLow = server.arg("spol").toInt() != 0;
  if (server.hasArg("schedLeak")) n.schedLeak = server.arg("schedLeak").toInt() != 0;
  if (server.hasArg("pbz")) n.passiveBuzzer = server.arg("pbz").toInt() != 0;
  if (n.cap <= 0 || n.ppl <= 0 || n.res < 1 || n.lpcd <= 0 || n.tariff < 0 || n.fillGrace < 10 || n.fullCm < MIN_VALID_CM || n.emptyCm < n.fullCm + 5) {
    corsHeaders();
    server.send(200, "text/plain", "Rejected: check values (FULL distance must be >= 21 cm and less than EMPTY)");
    return;
  }
  bool accountingCalibrationChanged = n.cap != cfg.cap || n.emptyCm != cfg.emptyCm || n.fullCm != cfg.fullCm;
  cfg = n;
  saveCfg();
  valveWritePin(valveOpen);
  if (accountingCalibrationChanged) {
    if (distN >= 3) updateLevel();   // re-scale level with the new calibration before re-basing the day
    resetDayTotals();
    say("Saved. Tank calibration changed; daily totals restarted.");
  }
  else say("Settings saved");
  addEvent("CONFIG_SAVED", "Controller settings saved.");
  corsHeaders();
  server.send(200, "text/plain", "Saved");
}

void handleEvents() {
  static char out[9000];
  size_t used = 0;
  out[used++] = '[';
  out[used] = 0;
  uint8_t first = (eventNext + 50 - eventCount) % 50;
  for (uint8_t i = 0; i < eventCount; i++) {
    EventRecord &e = eventRing[(first + i) % 50];
    int n = snprintf(out + used, sizeof(out) - used, "%s{\"t\":%lu,\"ts\":%lu,\"code\":\"%s\",\"text\":\"%s\"}", i ? "," : "", (unsigned long)e.t, (unsigned long)e.epoch, e.code, e.text);
    if (n < 0 || (size_t)n >= sizeof(out) - used) break;
    used += n;
  }
  out[used] = 0;
  strncat(out, "]", sizeof(out) - used - 1);
  corsHeaders();
  server.send(200, "application/json", out);
}

void handleHistory() {
  static char out[6000];
  size_t used = snprintf(out, sizeof(out), "{\"interval_s\":30,\"n\":%u,\"lvl\":[", historyCount);
  uint8_t first = (historyNext + 120 - historyCount) % 120;
  for (uint8_t i = 0; i < historyCount; i++) {
    int n = snprintf(out + used, sizeof(out) - used, "%s%.1f", i ? "," : "", historyRing[(first + i) % 120].level);
    if (n < 0 || (size_t)n >= sizeof(out) - used) break;
    used += n;
  }
  used += snprintf(out + used, sizeof(out) - used, "],\"flow\":[");
  for (uint8_t i = 0; i < historyCount; i++) {
    int n = snprintf(out + used, sizeof(out) - used, "%s%.2f", i ? "," : "", historyRing[(first + i) % 120].flow);
    if (n < 0 || (size_t)n >= sizeof(out) - used) break;
    used += n;
  }
  used += snprintf(out + used, sizeof(out) - used, "],\"outlet\":[");
  for (uint8_t i = 0; i < historyCount; i++) {
    int n = snprintf(out + used, sizeof(out) - used, "%s%.2f", i ? "," : "", historyRing[(first + i) % 120].outlet);
    if (n < 0 || (size_t)n >= sizeof(out) - used) break;
    used += n;
  }
  snprintf(out + used, sizeof(out) - used, "]}");
  corsHeaders();
  server.send(200, "application/json", out);
}

void handleOptions() {
  corsHeaders();
  server.sendHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  server.sendHeader("Access-Control-Allow-Headers", "Content-Type");
  server.send(204, "text/plain", "");
}

void setup() {
  relayWrite(PUMP_RELAY_PIN, false);
  pinMode(PUMP_RELAY_PIN, OUTPUT);
  relayWrite(PUMP_RELAY_PIN, false);
  digitalWrite(SOLENOID_RELAY_PIN, SOLENOID_ACTIVE_LOW ? HIGH : LOW);
  pinMode(SOLENOID_RELAY_PIN, OUTPUT);
  digitalWrite(SOLENOID_RELAY_PIN, SOLENOID_ACTIVE_LOW ? HIGH : LOW);
  pinMode(GREEN_LED_PIN, OUTPUT);
  pinMode(AMBER_LED_PIN, OUTPUT);
  pinMode(RED_LED_PIN, OUTPUT);
  digitalWrite(GREEN_LED_PIN, LOW);
  digitalWrite(AMBER_LED_PIN, LOW);
  digitalWrite(RED_LED_PIN, LOW);
  pinMode(BUZZER_PIN, OUTPUT);
  digitalWrite(BUZZER_PIN, LOW);
  pinMode(TRIG_PIN, OUTPUT);
  pinMode(ECHO_PIN, INPUT);
  pinMode(FLOW_PIN, INPUT);
  attachInterrupt(digitalPinToInterrupt(FLOW_PIN), onPulse, FALLING);
  loadCfg();
  valveSet(true);
  historyOutletBase = dayOutletL;
  Wire.begin(SDA_PIN, SCL_PIN);
  lcd.init();
  lcd.backlight();
  lcd.print("JalSaathi");
  WiFi.mode(WIFI_AP_STA);
  WiFi.softAP("JalSaathi", "12345678");
  WiFi.setSleep(false);
  mdnsStarted = MDNS.begin("jalsaathi");
  startSta();
  server.on("/", []() {
    corsHeaders(); server.sendHeader("Content-Encoding", "gzip"); server.send_P(200, "text/html", (PGM_P)JALSAATHI_UI_GZIP, JALSAATHI_UI_GZIP_SIZE);
  }
  );
  server.on("/api/state", HTTP_GET, handleState);
  server.on("/api/cmd", HTTP_GET, handleCmd);
  server.on("/api/set", HTTP_GET, handleSet);
  server.on("/api/events", HTTP_GET, handleEvents);
  server.on("/api/history", HTTP_GET, handleHistory);
  server.on("/api/state", HTTP_OPTIONS, handleOptions);
  server.on("/api/cmd", HTTP_OPTIONS, handleOptions);
  server.on("/api/set", HTTP_OPTIONS, handleOptions);
  server.on("/api/events", HTTP_OPTIONS, handleOptions);
  server.on("/api/history", HTTP_OPTIONS, handleOptions);
  server.onNotFound([]() {
    corsHeaders(); server.send(404, "text/plain", "Not found");
  }
  );
  server.begin();
  pumpOffSince = millis() - MIN_REST_MS;
  triggerBeep(1, 120, 0);
  lcd.setCursor(0, 1);
  lcd.print("192.168.4.1");
}

void loop() {
  server.handleClient();
  networkTask();
  mqttTask();
  sensorTask();
  flowTask();
  dayTask();
  nightTask();
  controlTask();
  accountingTask();
  historyTask();
  ledTask();
  buzzerTask();
  localTask();
}
