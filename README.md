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

## Chạy bằng Docker

```bash
docker compose up --build
```

Tài khoản demo: admin
Mật khẩu demo: 90ebee3e6ddf35d6bbef42c42abcc653dc9df830452dd963

Địa chỉ public: http://180.93.125.225:4001/
Tài khoản: admin
Mật khẩu: 12345678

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
