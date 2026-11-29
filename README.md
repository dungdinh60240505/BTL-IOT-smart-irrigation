# BTL IoT - Hệ thống tưới cây tự động

## Thành phần

- `src/main.cpp`: firmware ESP32 (DHT11, độ ẩm đất, relay, MQTT).
- `src/simulation/main.cpp`: firmware riêng cho Wokwi (DHT22, hai biến trở ADC,
  relay và MQTT local).
- `server/`: Express API, WebSocket, MQTT consumer và MongoDB.
- `reactUI/`: giao diện Next.js.
- `mosquitto/`: cấu hình broker MQTT có xác thực/ACL.
- `docker-compose.yml`: MongoDB + Mosquitto + backend + frontend.

Tài liệu đầy đủ cho tính năng tưới theo dự báo thời tiết, bao gồm hướng dẫn cho
máy không có phần cứng và máy sử dụng ESP32 thật, nằm tại
[`docs/weather-irrigation.md`](docs/weather-irrigation.md).

## Tưới theo dự báo thời tiết

Tính năng này mặc định **tắt** để không thay đổi cơ chế tưới giữa kỳ. Thuật toán
chạy tại Backend, sử dụng dự báo Open-Meteo và chỉ tự động bật bơm khi admin đã
bật `weather_irrigation_enabled` cho thiết bị. ESP32 không xử lý thuật toán thời
tiết và giao thức MQTT cũ được giữ nguyên.

### Phần 1: Máy không có phần cứng

Quy trình rút gọn:

1. Clone repository và checkout nhánh phát triển.
2. Copy `.env.example` thành `.env`, thay toàn bộ mật khẩu và secret mẫu.
3. Chạy `docker compose up -d --build`.
4. Copy `include/config.sim.example.h` thành `include/config.sim.h`, điền tài
   khoản MQTT local và giữ `MQTT_HOST` là `host.wokwi.internal`.
5. Build `pio run -e esp32sim` và chạy **Wokwi: Start Simulator** trong VS Code.
6. Xoay `soilPot`/`waterPot` để thay đổi độ ẩm đất và mực nước.
7. Đăng nhập Frontend, chọn thiết bị, cấu hình tọa độ/ngưỡng rồi chủ động bật
   tưới theo thời tiết.
8. Chạy các test Weather Mock trong `server/test`; hệ thống đang chạy không có
   chế độ mock Open-Meteo qua `.env`.

Xem câu lệnh và kịch bản chi tiết trong
[`docs/weather-irrigation.md`](docs/weather-irrigation.md#phần-1-chạy-trên-máy-không-có-phần-cứng).

### Phần 2: Máy có phần cứng thật

Sau khi pull nhánh phát triển, giữ nguyên `.env` và `include/config.h` hiện có.
Tính năng thời tiết không yêu cầu API key hoặc biến môi trường mới. Build lại
Docker bằng `docker compose up -d --build`; tiếp tục dùng firmware đã nạp nếu
firmware đó vẫn gửi telemetry và phản hồi `pump_state` theo giao thức hiện tại,
hoặc build lại bằng `pio run -e esp32dev`. Không cần chạy Wokwi.

Trước khi bật tự động với máy bơm thật, cần kiểm tra relay, mực nước, chiều quy
đổi cảm biến, giới hạn thời gian tưới và khả năng tắt bơm thủ công. Chi tiết tại
[`docs/weather-irrigation.md`](docs/weather-irrigation.md#phần-2-chạy-trên-máy-có-phần-cứng-thật).

## Cấu hình bảo mật

1. Copy `.env.example` thành `.env` và đổi toàn bộ mật khẩu/secret.
2. Copy `server/.env.example` thành `server/.env` nếu chạy backend trực tiếp.
3. Copy `include/config.example.h` thành `include/config.h`, sau đó điền WiFi,
   `MQTT_HOST`, `MQTT_USER` và `MQTT_PASSWORD`. `MQTT_USER` phải trùng
   `MQTT_DEVICE_USER` trong `.env` (mặc định `esp32_01`).
   Nếu có cảm biến mực nước, đặt `PIN_WATER_LEVEL` và hiệu chỉnh
   `WATER_ADC_EMPTY`/`WATER_ADC_FULL`; mặc định `-1` là không dùng.
4. `JWT_SECRET` phải dài ít nhất 32 ký tự. `ADMIN_PASSWORD` dùng để tạo admin
   lần đầu; không có mật khẩu mặc định trong mã nguồn.

`server/.env` và `include/config.h` chứa secret nên đã được đưa vào
`.gitignore`, không commit lên Git.

`include/config.sim.h` cũng chứa thông tin đăng nhập MQTT của mô phỏng và đã
được đưa vào `.gitignore`.

## Chạy bằng Docker

```bash
docker compose up --build
```

- Frontend: http://localhost:4001
- Backend: http://localhost:3001
- MQTT: `localhost:1883` (bắt buộc username/password; ESP32 kết nối qua IP LAN của máy host)
- MongoDB chỉ mở trên `127.0.0.1:27019` (tránh service Mongo local ở 27017) và
  yêu cầu tài khoản root trong `.env`.

`NEXT_PUBLIC_WS_URL` có thể để trống khi chạy local; đặt `wss://domain/ws` nếu
frontend chạy sau reverse proxy HTTPS.

Nếu volume MongoDB cũ đã được tạo trước khi bật auth, cần migrate hoặc tạo user
phù hợp trong volume hiện tại; không xóa volume khi còn cần dữ liệu.

## Chạy backend trực tiếp

```bash
cd server
npm install
npm start
```

## Chạy firmware phần cứng thật

Môi trường mặc định vẫn là `esp32dev` và chỉ biên dịch `src/main.cpp`:

```bash
pio run -e esp32dev
```

Firmware phần cứng thật và cấu hình kết nối hiện có không được Wokwi sử dụng.

## Chạy Wokwi với Docker local

1. Khởi động Backend, Frontend, MongoDB và Mosquitto local:

   ```bash
   docker compose up -d --build
   ```

2. Tạo cấu hình mô phỏng, không commit file vừa tạo:

   ```powershell
   Copy-Item include/config.sim.example.h include/config.sim.h
   ```

3. Trong `include/config.sim.h`, giữ `MQTT_HOST` là
   `host.wokwi.internal`, đặt `DEVICE_ID`/`MQTT_USER` trùng
   `MQTT_DEVICE_USER` trong `.env` và điền `MQTT_PASSWORD` trùng
   `MQTT_DEVICE_PASSWORD` của môi trường Docker local. Không dùng thông tin
   đăng nhập của broker hoặc ESP32 thật.

4. Build riêng firmware mô phỏng:

   ```bash
   pio run -e esp32sim
   ```

5. Cài/mở Wokwi for VS Code rồi chạy lệnh **Wokwi: Start Simulator**.
   `wokwi.toml` nạp `.pio/build/esp32sim/firmware.bin`; ESP32 mô phỏng dùng
   WiFi `Wokwi-GUEST` và truy cập Mosquitto trên Windows qua
   `host.wokwi.internal:1883`.

Hai biến trở trong sơ đồ điều khiển dữ liệu mô phỏng:

- `soilPot` nối GPIO32. Xoay về ADC thấp làm phần trăm độ ẩm đất tăng.
- `waterPot` nối GPIO35. Xoay về ADC cao làm phần trăm mực nước tăng.

Relay GPIO5 kích mức LOW. LED đỏ `Pump` dùng GPIO2 riêng làm đèn báo trạng thái:
firmware đặt GPIO2 HIGH sau lệnh `WATER ON` và LOW sau lệnh `WATER OFF`. LED
không dùng chung chân với relay và không phụ thuộc trạng thái tiếp điểm mô phỏng. Firmware phản hồi
trạng thái qua `dt/attributes/{deviceId}` với payload `pump_state` như firmware
phần cứng thật.

Nếu Wokwi không truy cập được `host.wokwi.internal`, kiểm tra Docker Desktop,
container `iot_mosquitto`, cổng `1883` và IoT Gateway của Wokwi for VS Code.
Không đổi `MQTT_HOST` sang broker thật để kiểm thử.

## ESP32 kết nối Mosquitto trên VPS

Trong `include/config.h`:

- `MQTT_HOST`: IP public hoặc domain của VPS (không dùng `localhost`).
- `MQTT_PORT`: `1883` nếu dùng TCP thường, `8883` nếu bật TLS.
- `MQTT_USER` / `MQTT_PASSWORD`: trùng user thiết bị trong Mosquitto.
- `DEVICE_ID`: phải trùng `MQTT_DEVICE_USER` (ví dụ `esp32_01`) để ACL cho phép
  đúng topic `dt/telemetry/esp32_01`, `dt/attributes/esp32_01`,
  `dt/command/esp32_01`.
- Nếu dùng TLS, đặt `MQTT_USE_TLS 1`, `MQTT_PORT 8883` và điền
  `MQTT_CA_CERT`; không nên chạy MQTT không TLS trên Internet.

VPS cần mở firewall đúng cổng MQTT (`1883` hoặc `8883`). Nếu chạy Mosquitto
bằng Docker, dùng `docker compose up -d mosquitto` và cấu hình
`MQTT_DEVICE_USER`/`MQTT_DEVICE_PASSWORD` trong `.env`.

Nếu chạy Mosquitto trực tiếp trên VPS, tham khảo `mosquitto/mosquitto.vps.conf`.
Copy ACL vào `/etc/mosquitto/acl`, tạo user bằng `mosquitto_passwd`, rồi trỏ
`Mosquitto` tới file cấu hình đó. Không dùng `mosquitto.conf` của Docker cho
chế độ chạy native vì đường dẫn `/mosquitto/data/...` khác nhau.

## Logic cảnh báo và tự động tắt bơm

Khi telemetry được ghi nhận:

- Độ ẩm đất thấp hơn `safe_min_soil_humidity` → tạo thông báo `SOIL_LOW`.
- Độ ẩm đất cao hơn `safe_max_soil_humidity` → tạo thông báo `SOIL_HIGH` và
  gửi lệnh `WATER OFF` để tắt relay (có cooldown).
- Mực nước thấp/cao hơn ngưỡng tương ứng → tạo thông báo `WATER_LOW`/`WATER_HIGH`.

Thông báo được xem qua API `/api/notifications` và icon chuông trên giao diện.
