# Tưới cây tự động theo dự báo thời tiết

Tài liệu này mô tả đúng phần mã nguồn hiện có trên nhánh
`feature/weather-irrigation`. Tính năng mặc định tắt, không thay thế cơ chế cảnh
báo, tự động tắt bơm, điều khiển thủ công, lịch sử tưới hoặc Digital Twin 3D của
hệ thống giữa kỳ.

## Kiến trúc và nguyên tắc tương thích

- ESP32 tiếp tục gửi dữ liệu và nhận lệnh qua MQTT như trước.
- Backend Express lưu telemetry trước, broadcast cho Frontend, sau đó mới xếp
  hàng đánh giá tưới thông minh. Open-Meteo không chặn quá trình lưu/hiển thị
  telemetry.
- Thuật toán thời tiết chỉ chạy ở Backend; firmware không gọi Weather API.
- MongoDB lưu cấu hình, quyết định và trạng thái phiên để đối chiếu sau khi
  Backend khởi động lại.
- Frontend chỉ hiển thị bơm ON/OFF sau `pump_state` do thiết bị phản hồi. HTTP
  `202` chỉ xác nhận lệnh đã được publish, chưa xác nhận relay đã đổi trạng thái.
- MQTT giữ nguyên các topic:

  ```text
  dt/telemetry/{deviceId}
  dt/command/{deviceId}
  dt/attributes/{deviceId}
  ```

- Payload tương thích firmware cũ:

  ```json
  { "action": "WATER", "state": "ON" }
  ```

  ```json
  { "pump_state": "ON" }
  ```

## Phần 1: Chạy trên máy không có phần cứng

### 1. Clone repository

```powershell
git clone <repository-url>
Set-Location BTL-IOT-smart-irrigation
git checkout feature/weather-irrigation
```

Không dùng thông tin WiFi, MQTT hoặc broker của ESP32 thật cho mô phỏng.

### 2. Cấu hình `.env`

```powershell
Copy-Item .env.example .env
```

Đổi toàn bộ giá trị mẫu trong `.env`:

- `MQTT_BACKEND_PASSWORD`: mật khẩu Backend kết nối Mosquitto.
- `MQTT_DEVICE_USER`: đồng thời là `DEVICE_ID` của ESP32 mô phỏng.
- `MQTT_DEVICE_PASSWORD`: mật khẩu MQTT của thiết bị mô phỏng.
- `MONGO_ROOT_USERNAME`, `MONGO_ROOT_PASSWORD`: tài khoản MongoDB local.
- `JWT_SECRET`: chuỗi ngẫu nhiên dài ít nhất 32 ký tự.
- `ADMIN_USERNAME`, `ADMIN_PASSWORD`: tài khoản admin ban đầu.
- `CORS_ORIGIN`: có thể giữ giá trị local trong file mẫu.
- `NEXT_PUBLIC_WS_URL`: có thể để trống khi chạy local.

Open-Meteo không cần API key. Không có biến môi trường mới dành riêng cho tính
năng thời tiết.

Không commit `.env`, `server/.env`, `include/config.h` hoặc
`include/config.sim.h`.

### 3. Khởi chạy Docker local

```powershell
docker compose up -d --build
docker compose ps
```

Các địa chỉ local:

- Frontend: <http://localhost:4001>
- Backend: <http://localhost:3001>
- Health check: <http://localhost:3001/health>
- Mosquitto: `localhost:1883`
- MongoDB: `127.0.0.1:27019`

Không xóa Docker volume; thao tác đó có thể làm mất dữ liệu MongoDB và dữ liệu
Mosquitto hiện có.

### 4. Cấu hình firmware mô phỏng

```powershell
Copy-Item include/config.sim.example.h include/config.sim.h
```

Trong `include/config.sim.h`:

- Giữ `WIFI_SSID` là `Wokwi-GUEST` và mật khẩu rỗng.
- Giữ `MQTT_HOST` là `host.wokwi.internal` và `MQTT_PORT` là `1883`.
- `DEVICE_ID` và `MQTT_USER` phải trùng `MQTT_DEVICE_USER` trong `.env`.
- `MQTT_PASSWORD` phải trùng `MQTT_DEVICE_PASSWORD` trong `.env` local.

Không dùng tài khoản MQTT của phần cứng thật và không commit file này.

### 5. Build `esp32sim`

Mở terminal tại thư mục gốc:

```powershell
pio run -e esp32sim
```

Môi trường này chỉ biên dịch `src/simulation/main.cpp`. `wokwi.toml` nạp:

```text
.pio/build/esp32sim/firmware.bin
.pio/build/esp32sim/firmware.elf
```

### 6. Chạy Wokwi

1. Cài Wokwi for VS Code và cấu hình license/IoT Gateway theo hướng dẫn của
   extension.
2. Chạy lệnh **Wokwi: Start Simulator**.
3. Quan sát Serial Monitor:
   - kết nối `Wokwi-GUEST`;
   - kết nối MQTT local;
   - subscribe `dt/command/{deviceId}`;
   - publish telemetry khoảng 5 giây một lần.

Nếu không kết nối được broker, kiểm tra Docker Desktop, container
`iot_mosquitto`, cổng 1883 và Wokwi IoT Gateway. Không đổi sang broker của phần
cứng thật để thử.

### 7. Mạch mô phỏng và MQTT local

Firmware mô phỏng sử dụng:

| Thành phần | Chân | Hành vi |
| --- | ---: | --- |
| DHT22 | GPIO4 | Nhiệt độ và độ ẩm không khí |
| `soilPot` | GPIO32 | ADC thấp làm phần trăm độ ẩm đất tăng |
| `waterPot` | GPIO35 | ADC cao làm phần trăm mực nước tăng |
| Relay | GPIO5 | Kích mức LOW |
| LED đỏ `Pump` | GPIO2 | Sáng khi nhận `WATER ON`, tắt khi nhận `WATER OFF` |

Telemetry giữ payload hiện tại gồm `temperature`, `humidity`, `soil` và
`water_level`. Backend chuẩn hóa `soil` thành `soil_humidity` trước khi lưu.

### 8. Thay đổi các biến trở

- Xoay `soilPot` để tạo các trường hợp đất đủ ẩm, đất khô và đất cực khô.
- Xoay `waterPot` để tạo trường hợp đủ nước hoặc dưới
  `safe_min_water_level`.
- Theo dõi Frontend để xác nhận telemetry thay đổi đúng thiết bị đang chọn.
- Khi nhận lệnh, LED đỏ chỉ đại diện trạng thái bơm mô phỏng; trạng thái Backend
  chỉ được xác nhận sau payload `pump_state`.

### 9. Kiểm thử tính năng thời tiết

1. Mở Frontend và đăng nhập bằng tài khoản admin.
2. Chọn cây đã liên kết với thiết bị mô phỏng.
3. Trong **Tưới theo dự báo thời tiết**, nhập tọa độ và các ngưỡng.
4. Ban đầu giữ công tắc tắt để kiểm tra telemetry và điều khiển thủ công.
5. Bật chế độ thời tiết bằng admin.
6. Quan sát riêng ba trạng thái:
   - quyết định `WATER`, `DELAY`, `SKIP`, `CONTINUE` hoặc `STOP`;
   - trạng thái command `PENDING`, `SENT`, `ACKNOWLEDGED` hoặc `FAILED`;
   - trạng thái bơm ON/OFF đã được thiết bị xác nhận.
7. Với đất khô nhưng chưa cực khô, dự báo đạt đồng thời ngưỡng xác suất và
   lượng mưa trong cùng một giờ sẽ tạo quyết định hoãn.
8. Với đất dưới `critical_soil_threshold` và đủ nước, thuật toán ưu tiên tưới.
9. Với mực nước thấp, thiết bị offline hoặc telemetry không hợp lệ/quá cũ,
   thuật toán không tự động bật bơm.

### 10. Các kịch bản Weather Mock

Mã nguồn không có chế độ Weather Mock khi chạy Docker và không có biến `.env`
để thay Open-Meteo bằng dữ liệu giả. Weather Mock hiện chỉ được sử dụng trong
test tự động bằng mock `fetch`, mock MQTT publisher và repository in-memory.
Các test này không gọi Open-Meteo, MongoDB, broker hay thiết bị thật.

```powershell
Set-Location server
node --test test/weatherService.test.js
node --test test/smartIrrigationService.test.js
node --test test/smartIrrigationIntegration.test.js
node --test test/weatherIrrigationApi.test.js
```

Các kịch bản hiện có bao gồm:

- Open-Meteo trả dự báo hợp lệ và chuẩn hóa 24 khoảng giờ tương lai.
- Cache theo tọa độ, hết hạn sau 30 phút và gom request đồng thời.
- Timeout 5 giây, HTTP error, mất kết nối, JSON/mảng thiếu hoặc lệch độ dài.
- Dữ liệu dự báo quá cũ hoặc không đủ khoảng giờ.
- `rain` và `showers` chứa `null` hoặc giá trị không hợp lệ.
- Cùng một giờ đạt/không đạt hai ngưỡng mưa.
- Weather API lỗi và thuật toán chuyển sang tưới dự phòng theo cảm biến.
- ACK đúng, sai, trùng, đến muộn và timeout.
- Nhiều telemetry liên tiếp, manual override và Backend restart.

Muốn thêm kịch bản mock phải bổ sung test tương ứng; không sửa service production
để hard-code dự báo.

## Phần 2: Chạy trên máy có phần cứng thật

### 1. Pull nhánh phát triển

Chỉ pull sau khi thay đổi đã được commit/push lên nhánh dùng chung:

```powershell
git switch feature/weather-irrigation
git pull
```

Nên kiểm tra `git status` và lưu các thay đổi local trước khi pull.

### 2. Giữ nguyên cấu hình local hiện tại

- Giữ `.env` đang dùng cho Docker/Mosquitto.
- Giữ `include/config.h` đang dùng cho ESP32 thật.
- Không copy `config.sim.h` sang `config.h`.
- Không đổi `DEVICE_ID`, MQTT user/password, topic hoặc broker của thiết bị thật
  chỉ để chạy tính năng thời tiết.

### 3. Biến môi trường mới

Không có biến môi trường mới bắt buộc cho Open-Meteo. API không cần key. Các
biến hiện tại vẫn là MongoDB, MQTT, JWT/admin, CORS và WebSocket như
`.env.example`.

Nếu chạy Backend trực tiếp thay vì Docker, giữ `server/.env` phù hợp với broker
và MongoDB đang dùng.

### 4. Build lại Docker

```powershell
docker compose up -d --build
docker compose ps
```

Không chạy `docker compose down -v` vì lệnh đó xóa volume dữ liệu. Các trường
MongoDB mới có default và được bổ sung theo schema; không cần xóa database cũ.

### 5. Firmware phần cứng

`src/main.cpp` không bị thay đổi so với `main`. `esp32dev` vẫn là môi trường
mặc định và chỉ biên dịch firmware thật:

```powershell
pio run -e esp32dev
```

Có thể giữ firmware đã nạp nếu firmware đó vẫn:

- publish telemetry lên `dt/telemetry/{deviceId}`;
- nhận `{ "action": "WATER", "state": "ON|OFF" }` từ
  `dt/command/{deviceId}`;
- phản hồi `{ "pump_state": "ON|OFF" }` lên
  `dt/attributes/{deviceId}` sau khi thực thi lệnh.

Không cần Wokwi, `diagram.json`, `wokwi.toml` hoặc môi trường `esp32sim` trên máy
phần cứng thật.

### 6. Sử dụng Open-Meteo thật

Backend gọi `https://api.open-meteo.com/v1/forecast` với:

- tọa độ lưu trong Attribute của thiết bị;
- hourly `temperature_2m`, `precipitation_probability`, `rain`, `showers`;
- `timeformat=unixtime`;
- `timezone=Asia/Bangkok`.

Request timeout sau 5 giây. Kết quả được cache theo tọa độ trong 30 phút và các
lời gọi đồng thời dùng chung một request. Vì vậy telemetry gửi liên tục không
tạo một HTTP request Open-Meteo cho từng bản tin.

### 7. Kiểm thử với phần cứng

1. Giữ `weather_irrigation_enabled=false` sau lần deploy đầu.
2. Kiểm tra telemetry, trạng thái online và điều khiển thủ công như hệ thống cũ.
3. Gửi ON/OFF thủ công và xác nhận giao diện chỉ đổi trạng thái sau ACK
   `pump_state`.
4. Cấu hình đúng tọa độ khu vực trồng cây.
5. Kiểm tra ngưỡng độ ẩm đất, mực nước và thời gian tưới tối đa.
6. Chỉ sau khi các bước trên đạt mới bật tưới theo thời tiết bằng tài khoản
   admin.
7. Theo dõi lịch sử quyết định và `WateringEvent` để phân biệt quyết định với
   phiên tưới thực tế.
8. Tắt chế độ thời tiết hoặc OFF thủ công nếu cần dừng; OFF thủ công sẽ pause
   automation cho đến khi admin chủ động bật lại.

### 8. Lưu ý khi vận hành máy bơm thật

- Luôn kiểm tra mực nước và khả năng chạy khô của bơm.
- Kiểm tra relay đúng loại kích mức LOW, nguồn bơm và cách ly điện phù hợp.
- Đặt `max_watering_seconds` nhỏ khi thử nghiệm ban đầu.
- Không coi trạng thái `SENT` là bơm đã chạy; phải chờ `ACKNOWLEDGED` và
  `pump_state`.
- Không bật lại liên tục sau khi đạt thời gian tối đa; Backend áp dụng cooldown.
- Firmware hiện tại không có watchdog độc lập tự tắt bơm khi mất MQTT/backend
  hoặc khi vượt thời gian tưới. Nếu mất kết nối sau khi bơm đã ON, Backend chỉ
  có thể gửi OFF bù khi thiết bị online lại. Với hệ thống thật cần giám sát trực
  tiếp và có biện pháp an toàn điện/cơ khí độc lập.
- Không thử thuật toán bằng broker hoặc thiết bị của thành viên khác nếu chưa
  thống nhất.

## Thuật toán quyết định

Input gồm cấu hình Attribute, telemetry mới nhất, dự báo, trạng thái online,
trạng thái bơm đã xác nhận và session đã lưu.

Thứ tự xử lý chính:

1. Nếu tính năng tắt, không can thiệp cơ chế tưới cũ.
2. Chặn bật tự động khi offline, telemetry thiếu/sai/quá cũ hoặc mực nước thấp.
3. Trong phiên tự động, dừng khi thiếu nước, đạt ngưỡng ẩm tối đa, hết thời gian
   tưới hoặc có yêu cầu dừng thủ công.
4. Khi bơm đang tắt và đất đạt `safe_min_soil_humidity`, không cần tưới.
5. Khi đất dưới `critical_soil_threshold` và đủ nước, tưới ngay.
6. Với đất khô chưa cực khô, hoãn nếu trong `forecast_hours` có cùng một khung
   giờ đạt cả `rain_probability_threshold` và `rain_amount_threshold`.
7. Hoãn được đánh giá lại theo mốc 30 phút và không reset
   `weatherDeferStartedAt`; đạt `max_defer_minutes` thì tưới nếu đất vẫn khô.
8. Weather API lỗi/không hợp lệ thì dùng fallback theo cảm biến và lưu lý do.
9. Khi đạt `max_watering_seconds`, dừng và vào cooldown 15 phút để tránh tự bật
   lại liên tục.

Các action runtime là `WATER`, `DELAY`, `SKIP`, `CONTINUE`, `STOP`. Trường
`decision` lưu tương thích dùng `WATER`, `DEFER`, `SKIP`, `STOP`; `CONTINUE`
được ánh xạ thành `WATER`, `DELAY` thành `DEFER`.

## REST API

Tất cả endpoint yêu cầu `authenticateToken`. Endpoint PUT yêu cầu admin.

| Method | Endpoint | Mục đích |
| --- | --- | --- |
| GET | `/api/devices/:id/weather` | Dự báo, nguồn, thời điểm cập nhật và trạng thái dữ liệu |
| GET | `/api/devices/:id/weather-config` | Cấu hình hiện tại |
| PUT | `/api/devices/:id/weather-config` | Cập nhật các trường cho phép; chỉ admin |
| GET | `/api/devices/:id/irrigation-decisions?page=1&limit=20` | Lịch sử mới nhất trước, tối đa 100 bản ghi/trang |

GET không gửi lệnh MQTT và không bật/tắt automation. PUT chỉ `$set` các trường
có trong request và validate toàn bộ cấu hình kết hợp với dữ liệu hiện có.

## Dữ liệu MongoDB

### Attribute

Các trường mới:

- `weather_irrigation_enabled`, mặc định `false`.
- `latitude`, `longitude`, mặc định tọa độ thử nghiệm Hà Nội.
- `rain_probability_threshold`, mặc định `70`.
- `rain_amount_threshold`, mặc định `2` mm.
- `forecast_hours`, mặc định `3` giờ.
- `critical_soil_threshold`, mặc định `15`%.
- `max_defer_minutes`, mặc định `180` phút.
- `max_watering_seconds`, mặc định `60` giây.

Thuật toán tái sử dụng `safe_min_soil_humidity`, `safe_max_soil_humidity` và
`safe_min_water_level`.

### Device

Lưu `weatherIrrigationState`, các mốc defer/watering/cooldown, manual pause,
pending command, hạn ACK, session đích và cờ safety-off. Các trường có default
để tương thích document cũ.

### IrrigationDecision và WateringEvent

`IrrigationDecision` lưu snapshot cảm biến/dự báo, action, decision tương thích,
lý do, thời điểm đánh giá lại và trạng thái command. `WateringEvent` vẫn là lịch
sử phiên tưới thực tế và chỉ được cập nhật khi nhận trạng thái bơm từ thiết bị.

## Các file chính đã thêm hoặc thay đổi

- Firmware mô phỏng: `src/simulation/main.cpp`, `diagram.json`, `wokwi.toml`,
  `platformio.ini`, `include/config.sim.example.h`.
- Weather và thuật toán: `server/src/services/weatherService.js`,
  `smartIrrigationService.js`, `smartIrrigationCoordinator.js`.
- Model/cấu hình: `Attribute.js`, `Device.js`, `IrrigationDecision.js`,
  `attributeConfig.js`, `attributeUpdateService.js`.
- Tích hợp dữ liệu/MQTT: `telemetry.js`, `automation.js`,
  `controllers/device.js`, `index.js`.
- REST API: `controllers/weatherIrrigation.js`, `routes/devices.js`.
- Frontend: `reactUI/components/dashboard/weather-irrigation.tsx`,
  `reactUI/app/page.tsx`.
- Kiểm thử: các file trong `server/test/`.

## Kết quả kiểm thử đã thực hiện

Tại lần review gần nhất trong môi trường phát triển:

- Backend unit/integration: 71 test đạt, 0 thất bại.
- `node --check` cho toàn bộ `server/src` và `server/test`: đạt.
- TypeScript `pnpm exec tsc --noEmit`: đạt.
- Next.js production build: đạt.
- `diagram.json` parse hợp lệ và `git diff --check` đạt.
- `src/main.cpp` khớp với nhánh `main`.
- Chưa build PlatformIO vì máy kiểm thử không có `pio`/PlatformIO.

Đây là kết quả test tự động/môi trường build, không phải số liệu thực nghiệm từ
máy bơm hoặc cảm biến thật.

## Hạn chế hiện tại

- Chưa có kiểm thử end-to-end với MongoDB, Mosquitto, Open-Meteo và ESP32 thật
  trong cùng một phiên chạy.
- Không có Weather Mock runtime; mock chỉ nằm trong test.
- Chưa xác minh production build bằng PlatformIO trong môi trường review gần
  nhất.
- Firmware thật và firmware mô phỏng chưa có watchdog độc lập cho thời gian bơm
  hoặc mất kết nối.
- Cache Open-Meteo nằm trong bộ nhớ từng process Backend và mất khi restart.
- Frontend phân loại mô phỏng dựa trên `device.type` có chứa `sim`/`wokwi`; nếu
  thiết bị mô phỏng vẫn có type `esp32`, giao diện không thể tự xác định chắc
  chắn nguồn mô phỏng.
