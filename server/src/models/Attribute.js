const { Schema, model } = require('mongoose');

const HANOI_COORDINATES = Object.freeze({
  latitude: 21.0278,
  longitude: 105.8342,
});

const integerInRange = (min, max) => ({
  validator: (value) => Number.isInteger(value) && value >= min && value <= max,
  message: (props) => `${props.path} phải là số nguyên trong khoảng ${min}..${max}`,
});

// Thuoc tinh tinh / it thay doi cua thiet bi.
const attributeSchema = new Schema(
  {
    deviceId: { type: String, ref: 'Device' },
    firmware_version: String,
    // setting temperature warning threshold (10 - 40 °C)
    safe_min_temperature: { type: Number, default: 18, min: 10, max: 40 },
    safe_max_temperature: { type: Number, default: 35, min: 10, max: 40 },
    // setting air humidity warning threshold (25 - 85 %)
    safe_min_humidity: { type: Number, default: 40, min: 25, max: 85 },
    safe_max_humidity: { type: Number, default: 75, min: 25, max: 85 },
    // setting soil moisture (25 - 85 %)
    safe_min_soil_humidity: { type: Number, default: 30, min: 25, max: 85 },
    safe_max_soil_humidity: { type: Number, default: 70, min: 25, max: 85 },
    // setting water level (10 - 100 %)
    safe_min_water_level: { type: Number, default: 20, min: 10, max: 100 },
    safe_max_water_level: { type: Number, default: 95, min: 10, max: 100 },

    flow_rate_lpm: Number,

    // Cấu hình tưới theo dự báo thời tiết. Mặc định tắt để giữ hành vi cũ.
    weather_irrigation_enabled: { type: Boolean, default: false, required: true },
    latitude: {
      type: Number,
      default: HANOI_COORDINATES.latitude,
      required: true,
      min: -90,
      max: 90,
    },
    longitude: {
      type: Number,
      default: HANOI_COORDINATES.longitude,
      required: true,
      min: -180,
      max: 180,
    },
    rain_probability_threshold: { type: Number, default: 70, required: true, min: 0, max: 100 },
    rain_amount_threshold: { type: Number, default: 2, required: true, min: 0, max: 500 },
    forecast_hours: {
      type: Number,
      default: 3,
      required: true,
      validate: integerInRange(1, 24),
    },
    critical_soil_threshold: { type: Number, default: 15, required: true, min: 0, max: 100 },
    max_defer_minutes: {
      type: Number,
      default: 180,
      required: true,
      validate: integerInRange(1, 7 * 24 * 60),
    },
    max_watering_seconds: {
      type: Number,
      default: 60,
      required: true,
      validate: integerInRange(1, 60 * 60),
    },
  },
  { timestamps: true }
);

attributeSchema.path('safe_min_soil_humidity').validate({
  validator(value) {
    return value == null || this.safe_max_soil_humidity == null || value <= this.safe_max_soil_humidity;
  },
  message: 'safe_min_soil_humidity không được lớn hơn safe_max_soil_humidity',
});

attributeSchema.path('safe_max_soil_humidity').validate({
  validator(value) {
    return value == null || this.safe_min_soil_humidity == null || value >= this.safe_min_soil_humidity;
  },
  message: 'safe_max_soil_humidity không được nhỏ hơn safe_min_soil_humidity',
});

attributeSchema.path('critical_soil_threshold').validate({
  validator(value) {
    return value == null || this.safe_min_soil_humidity == null || value <= this.safe_min_soil_humidity;
  },
  message: 'critical_soil_threshold không được lớn hơn safe_min_soil_humidity',
});

const Attribute = model('Attribute', attributeSchema);
Attribute.HANOI_COORDINATES = HANOI_COORDINATES;

module.exports = Attribute;
