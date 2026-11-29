# Mục tiêu dự án

Phát triển tính năng tưới cây tự động theo dự báo thời tiết trên nền tảng hệ thống IoT giữa kỳ.

# Nguyên tắc phát triển

- Giữ nguyên kiến trúc ESP32, MQTT Mosquitto, Express.js, MongoDB và Next.js.
- Giữ nguyên các chức năng hiện có, bao gồm Digital Twin 3D.
- Chỉ phát triển tính năng liên quan đến tưới theo dự báo thời tiết.
- Sử dụng Wokwi for VS Code để phát triển và kiểm thử khi không có phần cứng.
- Tách firmware mô phỏng khỏi firmware phần cứng thật.
- Không sửa src/main.cpp và môi trường esp32dev nếu không thực sự cần thiết.
- Giữ nguyên MQTT topic, payload, deviceId và cơ chế xác thực thiết bị.
- Xử lý dữ liệu thời tiết tại Backend, không đưa thuật toán thời tiết vào ESP32.
- Tích hợp Open-Meteo API.
- Mặc định tắt chế độ tưới theo thời tiết.
- Không hard-code thông tin xác thực mới.
- Không commit .env, config.h, config.sim.h hoặc file chứa mật khẩu.
- Không xóa Docker volume và dữ liệu MongoDB.
- Không tự động push code hoặc deploy lên server.
- Không gửi lệnh tới phần cứng thật trong quá trình phát triển.
- Sau mỗi giai đoạn, phải kiểm thử và báo cáo các file đã tạo hoặc chỉnh sửa.
- Không bịa kết quả kiểm thử hoặc số liệu thực nghiệm.
- Giải thích bằng tiếng Việt.
