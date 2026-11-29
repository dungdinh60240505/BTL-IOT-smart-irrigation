const test = require('node:test');
const assert = require('node:assert/strict');
const IrrigationDecision = require('../src/models/IrrigationDecision');
const {
  decideSmartIrrigation,
  mapActionToDecision,
} = require('../src/services/smartIrrigationService');

const NOW = new Date('2026-11-28T08:00:00.000Z');
const NOW_SEC = NOW.getTime() / 1000;
const config = {
  weather_irrigation_enabled: true,
  safe_min_soil_humidity: 30,
  safe_max_soil_humidity: 70,
  safe_min_water_level: 20,
  critical_soil_threshold: 15,
  rain_probability_threshold: 70,
  rain_amount_threshold: 2,
  forecast_hours: 3,
  max_defer_minutes: 180,
  max_watering_seconds: 60,
};

function forecast(probability = 10, rain = 0, time = NOW_SEC + 3600) {
  return { hourly: [{ time, precipitationProbability: probability, rain, showers: 0 }] };
}

function input(overrides = {}) {
  return {
    config,
    soil_humidity: 20,
    water_level: 80,
    forecast: forecast(),
    pumpState: 'OFF',
    online: true,
    telemetryAt: NOW,
    session: { state: 'IDLE' },
    now: NOW,
    ...overrides,
  };
}

test('chế độ tắt luôn SKIP và không can thiệp bơm của cơ chế cũ', () => {
  const disabled = { ...config, weather_irrigation_enabled: false };
  assert.equal(decideSmartIrrigation(input({ config: disabled })).action, 'SKIP');
  const active = decideSmartIrrigation(input({
    config: disabled,
    pumpState: 'ON',
    session: { state: 'WATERING', wateringStartedAt: new Date(NOW - 1000) },
  }));
  assert.equal(active.action, 'SKIP');
  assert.equal(active.reasonCode, 'WEATHER_IRRIGATION_DISABLED');
  assert.equal(active.sessionState, 'WATERING');
});

test('offline, telemetry thiếu/sai/quá cũ đều không bật bơm', () => {
  assert.equal(decideSmartIrrigation(input({ online: false })).reasonCode, 'DEVICE_OFFLINE');
  assert.equal(decideSmartIrrigation(input({ soil_humidity: null })).reasonCode, 'TELEMETRY_INVALID');
  assert.equal(decideSmartIrrigation(input({ telemetryAt: null })).reasonCode, 'TELEMETRY_TIME_MISSING');
  assert.equal(decideSmartIrrigation(input({ telemetryAt: new Date(NOW - 120001) })).reasonCode, 'TELEMETRY_STALE');
  assert.equal(decideSmartIrrigation(input({ telemetryAt: new Date(NOW - 120000) })).action, 'WATER');
});

test('mực nước dưới ngưỡng bị chặn, bằng ngưỡng vẫn hợp lệ', () => {
  assert.equal(decideSmartIrrigation(input({ water_level: 19 })).reasonCode, 'WATER_LEVEL_LOW');
  assert.equal(decideSmartIrrigation(input({ water_level: 20 })).action, 'WATER');
});

test('độ ẩm bằng ngưỡng tối thiểu thì không cần tưới', () => {
  const output = decideSmartIrrigation(input({ soil_humidity: 30 }));
  assert.equal(output.action, 'SKIP');
  assert.equal(output.reasonCode, 'SOIL_MOISTURE_SUFFICIENT');
});

test('dưới ngưỡng critical tưới ngay; bằng ngưỡng vẫn xét mưa', () => {
  const critical = decideSmartIrrigation(input({ soil_humidity: 14, forecast: forecast(100, 10) }));
  assert.equal(critical.action, 'WATER');
  assert.equal(critical.reasonCode, 'CRITICAL_SOIL_DRY');
  const boundary = decideSmartIrrigation(input({ soil_humidity: 15, forecast: forecast(70, 2) }));
  assert.equal(boundary.action, 'DELAY');
});

test('chỉ hoãn khi cùng giờ đạt cả hai ngưỡng, kể cả đúng ngưỡng', () => {
  const exact = decideSmartIrrigation(input({ forecast: forecast(70, 2) }));
  assert.equal(exact.action, 'DELAY');
  assert.equal(exact.reevaluateAt.toISOString(), '2026-11-28T08:30:00.000Z');
  assert.equal(exact.forecastUsed.matchingHour.precipitation, 2);

  const split = { hourly: [
    { time: NOW_SEC + 3600, precipitationProbability: 80, rain: 1, showers: 0 },
    { time: NOW_SEC + 7200, precipitationProbability: 60, rain: 3, showers: 0 },
  ] };
  assert.equal(decideSmartIrrigation(input({ forecast: split })).action, 'WATER');
});

test('cộng rain và showers, bỏ qua giờ ngoài forecast_hours', () => {
  assert.equal(decideSmartIrrigation(input({ forecast: {
    hourly: [{ time: NOW_SEC + 3600, precipitationProbability: 70, rain: 1.2, showers: 0.8 }],
  } })).action, 'DELAY');
  assert.equal(decideSmartIrrigation(input({ forecast: forecast(100, 10, NOW_SEC + 10801) })).reasonCode,
    'WEATHER_UNAVAILABLE_FALLBACK');
});

test('phiên hoãn đánh giá mỗi 30 phút, critical và hết hạn hoãn sẽ tưới', () => {
  const deferred = { state: 'DEFERRED', deferStartedAt: new Date(NOW - 30 * 60000) };
  const delayed = decideSmartIrrigation(input({ session: deferred, forecast: forecast(90, 5) }));
  assert.equal(delayed.action, 'DELAY');
  assert.equal(delayed.reevaluateAt.toISOString(), '2026-11-28T08:30:00.000Z');
  assert.equal(decideSmartIrrigation(input({ session: deferred, soil_humidity: 14 })).reasonCode, 'CRITICAL_SOIL_DRY');
  const maxDeferred = { state: 'DEFERRED', deferStartedAt: new Date(NOW - 180 * 60000) };
  assert.equal(decideSmartIrrigation(input({ session: maxDeferred, forecast: forecast(90, 5) })).reasonCode,
    'MAX_DEFER_TIME_REACHED');
});

test('Weather API lỗi, thiếu hoặc dữ liệu cũ dùng chế độ dự phòng', () => {
  for (const badForecast of [null, { error: { code: 'TIMEOUT' } }, forecast(80, 4, NOW_SEC - 3600)]) {
    const output = decideSmartIrrigation(input({ forecast: badForecast }));
    assert.equal(output.action, 'WATER');
    assert.equal(output.reasonCode, 'WEATHER_UNAVAILABLE_FALLBACK');
    assert.equal(output.forecastUsed.status, 'UNAVAILABLE');
  }
});

test('phiên tưới tiếp tục và dừng theo các điều kiện an toàn', () => {
  const active = { state: 'WATERING', wateringStartedAt: new Date(NOW - 59000) };
  assert.equal(decideSmartIrrigation(input({ pumpState: 'ON', session: active })).action, 'CONTINUE');
  assert.equal(decideSmartIrrigation(input({ pumpState: 'ON', session: active, soil_humidity: 70 })).reasonCode, 'SOIL_TARGET_REACHED');
  assert.equal(decideSmartIrrigation(input({ pumpState: 'ON', session: active, water_level: 19 })).reasonCode, 'WATER_LEVEL_LOW');
  assert.equal(decideSmartIrrigation(input({ pumpState: 'OFF', session: active })).reasonCode, 'PUMP_NOT_RUNNING');
  assert.equal(decideSmartIrrigation(input({ pumpState: 'ON', session: active, userStopRequested: true })).reasonCode, 'USER_STOP_REQUESTED');
  assert.equal(decideSmartIrrigation(input({ pumpState: 'ON', session: active, online: false })).action, 'STOP');
});

test('đúng thời gian tưới tối đa thì dừng và áp dụng cooldown', () => {
  const output = decideSmartIrrigation(input({
    pumpState: 'ON',
    session: { state: 'WATERING', wateringStartedAt: new Date(NOW - 60000) },
  }));
  assert.equal(output.action, 'STOP');
  assert.equal(output.reasonCode, 'MAX_WATERING_TIME_REACHED');
  assert.equal(output.sessionState, 'COOLDOWN');
  assert.equal(output.cooldownUntil.toISOString(), '2026-11-28T08:15:00.000Z');

  const cooling = decideSmartIrrigation(input({
    session: { state: 'COOLDOWN', cooldownUntil: new Date(NOW.getTime() + 1) },
  }));
  assert.equal(cooling.reasonCode, 'RESTART_COOLDOWN_ACTIVE');
  const expired = decideSmartIrrigation(input({ session: { state: 'COOLDOWN', cooldownUntil: NOW } }));
  assert.equal(expired.action, 'WATER');
});

test('mốc cooldown không bị reset khi đánh giá lại cùng một phiên quá hạn', () => {
  const session = { state: 'WATERING', wateringStartedAt: new Date(NOW - 120000) };
  const first = decideSmartIrrigation(input({ pumpState: 'ON', session }));
  const second = decideSmartIrrigation(input({ pumpState: 'ON', session, now: new Date(NOW.getTime() + 10000), telemetryAt: NOW }));
  assert.equal(first.cooldownUntil.toISOString(), '2026-11-28T08:14:00.000Z');
  assert.equal(second.cooldownUntil.toISOString(), first.cooldownUntil.toISOString());
});

test('DEFERRED và COOLDOWN thiếu mốc thời gian không được tự reset', () => {
  const deferred = decideSmartIrrigation(input({ session: { state: 'DEFERRED' }, forecast: forecast(90, 5) }));
  assert.equal(deferred.action, 'SKIP');
  assert.equal(deferred.reasonCode, 'DEFER_START_MISSING');
  assert.equal(deferred.sessionState, 'ERROR');

  const cooldown = decideSmartIrrigation(input({ session: { state: 'COOLDOWN' } }));
  assert.equal(cooldown.action, 'SKIP');
  assert.equal(cooldown.reasonCode, 'COOLDOWN_TIME_MISSING');
  assert.equal(cooldown.sessionState, 'ERROR');
});

test('thứ tự ưu tiên giữ điều kiện an toàn đứng trước thời tiết', () => {
  const active = { state: 'WATERING', wateringStartedAt: new Date(NOW - 60000) };
  const allUnsafe = input({
    pumpState: 'ON', session: active, userStopRequested: true, online: false,
    water_level: 0, soil_humidity: 1, forecast: forecast(100, 100),
  });
  assert.equal(decideSmartIrrigation(allUnsafe).reasonCode, 'USER_STOP_REQUESTED');
  assert.equal(decideSmartIrrigation(input({ online: false, telemetryAt: new Date(NOW - 999999) })).reasonCode, 'DEVICE_OFFLINE');
  assert.equal(decideSmartIrrigation(input({ water_level: 0, soil_humidity: 1, forecast: forecast(100, 100) })).reasonCode, 'WATER_LEVEL_LOW');
  assert.equal(decideSmartIrrigation(input({ pumpState: 'ON', session: active, forecast: forecast(100, 100) })).reasonCode,
    'MAX_WATERING_TIME_REACHED');
});

test('mọi action có ánh xạ tương thích enum IrrigationDecision', () => {
  const expected = {
    WATER: 'WATER', DELAY: 'DEFER', SKIP: 'SKIP', CONTINUE: 'WATER', STOP: 'STOP',
  };
  for (const [action, persisted] of Object.entries(expected)) {
    assert.equal(mapActionToDecision(action), persisted);
    const document = new IrrigationDecision({
      deviceId: 'esp32_test', source: 'smart-irrigation', decision: persisted,
      reasonCode: `TEST_${action}`, reasonMessage: action,
    });
    assert.equal(document.validateSync(), undefined);
  }
  assert.throws(() => mapActionToDecision('UNKNOWN'), /Unsupported/);

  assert.equal(decideSmartIrrigation(input()).decision, 'WATER');
  assert.equal(decideSmartIrrigation(input({ forecast: forecast(70, 2) })).decision, 'DEFER');
  assert.equal(decideSmartIrrigation(input({ soil_humidity: 30 })).decision, 'SKIP');
  assert.equal(decideSmartIrrigation(input({
    pumpState: 'ON', session: { state: 'WATERING', wateringStartedAt: new Date(NOW - 1000) },
  })).decision, 'WATER');
  assert.equal(decideSmartIrrigation(input({
    pumpState: 'ON', session: { state: 'WATERING', wateringStartedAt: new Date(NOW - 60000) },
  })).decision, 'STOP');
});

test('bơm bật thủ công không bị thuật toán chiếm quyền và config sai bị chặn', () => {
  assert.equal(decideSmartIrrigation(input({ pumpState: 'ON' })).reasonCode, 'MANUAL_PUMP_ACTIVE');
  assert.equal(decideSmartIrrigation(input({ config: { ...config, critical_soil_threshold: 31 } })).reasonCode,
    'INVALID_CONFIG');
});
