// Sao chép file này thành config.sim.h và điền thông tin MQTT của môi trường local.
// Không commit config.sim.h vì file đó chứa mật khẩu thiết bị.
#pragma once

#define WIFI_SSID "Wokwi-GUEST"
#define WIFI_PASSWORD ""
#define WIFI_CHANNEL 6

// Wokwi for VS Code dùng hostname này để truy cập dịch vụ trên máy Windows.
#define MQTT_HOST "host.wokwi.internal"
#define MQTT_PORT 1883

// MQTT_USER phải bằng DEVICE_ID và MQTT_DEVICE_USER trong .env.
#define DEVICE_ID "esp32_01"
#define MQTT_USER DEVICE_ID

// Điền cùng giá trị với MQTT_DEVICE_PASSWORD trong .env local.
#define MQTT_PASSWORD "REPLACE_WITH_LOCAL_MQTT_DEVICE_PASSWORD"

#define FIRMWARE_VERSION "0.1.0-sim"
