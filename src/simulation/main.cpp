#include <Arduino.h>
#include <ArduinoJson.h>
#include <DHT.h>
#include <PubSubClient.h>
#include <WiFi.h>

#if __has_include("config.sim.h")
#include "config.sim.h"
#else
#error "Thieu include/config.sim.h. Hay sao chep include/config.sim.example.h thanh include/config.sim.h va dien MQTT_PASSWORD local."
#endif

#define PIN_DHT 4
#define DHT_TYPE DHT22
#define PIN_SOIL 32
#define PIN_WATER 35
#define PIN_RELAY 5
#define PIN_PUMP_LED 2
#define RELAY_ON LOW
#define RELAY_OFF HIGH

constexpr unsigned long TELEMETRY_INTERVAL_MS = 5000;
constexpr unsigned long WIFI_RETRY_INTERVAL_MS = 5000;
constexpr unsigned long MQTT_RETRY_INTERVAL_MS = 2000;

DHT dht(PIN_DHT, DHT_TYPE);
WiFiClient wifiClient;
PubSubClient mqttClient(wifiClient);

unsigned long lastTelemetryAt = 0;
unsigned long lastWifiAttemptAt = 0;
unsigned long lastMqttAttemptAt = 0;

String telemetryTopic() { return "dt/telemetry/" + String(DEVICE_ID); }
String commandTopic() { return "dt/command/" + String(DEVICE_ID); }
String attributesTopic() { return "dt/attributes/" + String(DEVICE_ID); }

void setPumpState(const char *state) {
  const bool pumpOn = strcmp(state, "ON") == 0;
  digitalWrite(PIN_RELAY, pumpOn ? RELAY_ON : RELAY_OFF);
  digitalWrite(PIN_PUMP_LED, pumpOn ? HIGH : LOW);
  Serial.printf("Pump %s\n", state);
}

void publishPumpState(const char *state) {
  JsonDocument doc;
  doc["pump_state"] = state;
  String payload;
  serializeJson(doc, payload);
  const String topic = attributesTopic();
  mqttClient.publish(topic.c_str(), payload.c_str());
}

void mqttCallback(char *topic, byte *payload, unsigned int length) {
  JsonDocument doc;
  const DeserializationError error = deserializeJson(doc, payload, length);
  if (error) {
    Serial.printf("Loi doc MQTT command tren %s: %s\n", topic, error.c_str());
    return;
  }

  const char *action = doc["action"] | "";
  const char *state = doc["state"] | "";
  if (strcmp(action, "WATER") != 0 ||
      (strcmp(state, "ON") != 0 && strcmp(state, "OFF") != 0)) {
    Serial.println("MQTT command khong hop le");
    return;
  }

  setPumpState(state);
  publishPumpState(state);
}

void connectWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;
  const unsigned long now = millis();
  if (lastWifiAttemptAt != 0 && now - lastWifiAttemptAt < WIFI_RETRY_INTERVAL_MS) return;
  lastWifiAttemptAt = now;

  Serial.printf("Dang ket noi WiFi %s...\n", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD, WIFI_CHANNEL);
}

void connectMqtt() {
  if (WiFi.status() != WL_CONNECTED || mqttClient.connected()) return;
  const unsigned long now = millis();
  if (lastMqttAttemptAt != 0 && now - lastMqttAttemptAt < MQTT_RETRY_INTERVAL_MS) return;
  lastMqttAttemptAt = now;

  const String clientId = "esp32-" + String(DEVICE_ID);
  Serial.println("Dang ket noi MQTT local...");
  if (!mqttClient.connect(clientId.c_str(), MQTT_USER, MQTT_PASSWORD)) {
    Serial.printf("Ket noi MQTT that bai, rc=%d\n", mqttClient.state());
    return;
  }

  const String topic = commandTopic();
  if (mqttClient.subscribe(topic.c_str())) Serial.printf("Da subscribe %s\n", topic.c_str());
  else Serial.printf("Khong subscribe duoc %s\n", topic.c_str());
}

void publishTelemetry() {
  const float temperature = dht.readTemperature();
  const float humidity = dht.readHumidity();
  const int soilRaw = analogRead(PIN_SOIL);
  const int waterRaw = analogRead(PIN_WATER);

  // Giữ nguyên công thức quy đổi ADC của firmware phần cứng thật.
  const int soilPercent = constrain(map(soilRaw, 4095, 0, 0, 100), 0, 100);
  const int waterPercent = constrain(map(waterRaw, 0, 4095, 0, 100), 0, 100);

  if (isnan(temperature) || isnan(humidity)) {
    Serial.println("Loi doc DHT22");
    return;
  }

  JsonDocument doc;
  doc["temperature"] = temperature;
  doc["humidity"] = humidity;
  doc["soil"] = soilPercent;
  doc["water_level"] = waterPercent;
  String payload;
  serializeJson(doc, payload);

  const String topic = telemetryTopic();
  if (mqttClient.publish(topic.c_str(), payload.c_str())) {
    Serial.printf("Publish %s: %s (soilRaw=%d, waterRaw=%d)\n",
                  topic.c_str(), payload.c_str(), soilRaw, waterRaw);
  } else {
    Serial.println("Khong publish duoc telemetry");
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_SOIL, INPUT);
  pinMode(PIN_WATER, INPUT);
  pinMode(PIN_RELAY, OUTPUT);
  pinMode(PIN_PUMP_LED, OUTPUT);
  digitalWrite(PIN_RELAY, RELAY_OFF);
  digitalWrite(PIN_PUMP_LED, LOW);
  dht.begin();
  mqttClient.setServer(MQTT_HOST, MQTT_PORT);
  mqttClient.setCallback(mqttCallback);
  Serial.println("ESP32 Wokwi simulation ready");
  connectWiFi();
}

void loop() {
  connectWiFi();
  connectMqtt();
  if (mqttClient.connected()) {
    mqttClient.loop();
    const unsigned long now = millis();
    if (lastTelemetryAt == 0 || now - lastTelemetryAt >= TELEMETRY_INTERVAL_MS) {
      lastTelemetryAt = now;
      publishTelemetry();
    }
  }
  delay(10);
}
