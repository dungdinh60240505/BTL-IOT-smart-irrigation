const test = require('node:test');
const assert = require('node:assert/strict');
const Attribute = require('../src/models/Attribute');
const Device = require('../src/models/Device');
const IrrigationDecision = require('../src/models/IrrigationDecision');
const {
  ATTRIBUTE_CONFIG_FIELDS,
  pickAttributeUpdates,
  buildAttributeCandidate,
  validateAttributeCandidate,
} = require('../src/services/attributeConfig');

test('Attribute co mac dinh an toan cho thu nghiem tai Ha Noi', () => {
  const attribute = new Attribute({ deviceId: 'esp32_test' });

  assert.equal(attribute.weather_irrigation_enabled, false);
  assert.equal(attribute.latitude, 21.0278);
  assert.equal(attribute.longitude, 105.8342);
  assert.equal(attribute.rain_probability_threshold, 70);
  assert.equal(attribute.rain_amount_threshold, 2);
  assert.equal(attribute.forecast_hours, 3);
  assert.equal(attribute.critical_soil_threshold, 15);
  assert.equal(attribute.max_defer_minutes, 180);
  assert.equal(attribute.max_watering_seconds, 60);
  assert.equal(attribute.validateSync(), undefined);
});

test('Attribute validate pham vi va so nguyen cua cau hinh thoi tiet', () => {
  const invalid = new Attribute({
    deviceId: 'esp32_test',
    latitude: 91,
    longitude: -181,
    rain_probability_threshold: 101,
    rain_amount_threshold: -1,
    forecast_hours: 3.5,
    max_defer_minutes: 0,
    max_watering_seconds: 0,
  });

  const error = invalid.validateSync();
  assert.ok(error.errors.latitude);
  assert.ok(error.errors.longitude);
  assert.ok(error.errors.rain_probability_threshold);
  assert.ok(error.errors.rain_amount_threshold);
  assert.ok(error.errors.forecast_hours);
  assert.ok(error.errors.max_defer_minutes);
  assert.ok(error.errors.max_watering_seconds);
});

test('Attribute bat buoc critical <= safe_min_soil <= safe_max_soil', () => {
  const criticalTooHigh = new Attribute({
    deviceId: 'esp32_test',
    critical_soil_threshold: 35,
    safe_min_soil_humidity: 30,
    safe_max_soil_humidity: 70,
  });
  assert.match(
    criticalTooHigh.validateSync().errors.critical_soil_threshold.message,
    /safe_min_soil_humidity/
  );

  const minAboveMax = new Attribute({
    deviceId: 'esp32_test',
    critical_soil_threshold: 15,
    safe_min_soil_humidity: 80,
    safe_max_soil_humidity: 70,
  });
  const error = minAboveMax.validateSync();
  assert.ok(error.errors.safe_min_soil_humidity || error.errors.safe_max_soil_humidity);
});

test('API helper chi $set field duoc gui va giu nguyen cau hinh dang co', () => {
  const existing = new Attribute({
    deviceId: 'esp32_test',
    weather_irrigation_enabled: true,
    latitude: 20.5,
    longitude: 105.5,
    rain_probability_threshold: 80,
    rain_amount_threshold: 4,
    forecast_hours: 6,
    critical_soil_threshold: 12,
    max_defer_minutes: 240,
    max_watering_seconds: 45,
  });
  const updates = pickAttributeUpdates({
    rain_amount_threshold: 3,
    unknown_field: 'ignored',
  });
  const candidate = buildAttributeCandidate(existing, existing.deviceId, updates);

  assert.deepEqual(updates, { rain_amount_threshold: 3 });
  assert.equal(candidate.weather_irrigation_enabled, true);
  assert.equal(candidate.latitude, 20.5);
  assert.equal(candidate.longitude, 105.5);
  assert.equal(candidate.rain_probability_threshold, 80);
  assert.equal(candidate.rain_amount_threshold, 3);
  assert.equal(candidate.forecast_hours, 6);
  assert.equal(candidate.max_defer_minutes, 240);
  assert.equal(candidate.max_watering_seconds, 45);
  assert.equal(candidate.validateSync(), undefined);
});

test('API helper kiem tra quan he voi gia tri Attribute da luu', () => {
  const existing = new Attribute({
    deviceId: 'esp32_test',
    safe_min_soil_humidity: 30,
    safe_max_soil_humidity: 70,
    critical_soil_threshold: 15,
  });

  const error = validateAttributeCandidate(
    existing,
    existing.deviceId,
    pickAttributeUpdates({ critical_soil_threshold: 40 })
  );
  assert.match(error, /safe_min_soil_humidity/);
  assert.ok(ATTRIBUTE_CONFIG_FIELDS.includes('weather_irrigation_enabled'));
  assert.ok(ATTRIBUTE_CONFIG_FIELDS.includes('max_watering_seconds'));
});

test('IrrigationDecision luu snapshot, ly do va trang thai command', () => {
  const decidedAt = new Date('2026-11-28T08:00:00.000Z');
  const decision = new IrrigationDecision({
    deviceId: 'esp32_test',
    soilHumidity: 22,
    waterLevel: 80,
    rainProbability: 75,
    forecastRainMm: 2.5,
    forecastAt: new Date('2026-11-28T09:00:00.000Z'),
    source: 'open-meteo',
    action: 'DELAY',
    decision: 'DEFER',
    reasonCode: 'RAIN_EXPECTED',
    reasonMessage: 'Dự báo có mưa trong cửa sổ đánh giá',
    decidedAt,
    reevaluateAt: new Date('2026-11-28T08:30:00.000Z'),
  });

  assert.equal(decision.commandStatus, 'NOT_REQUIRED');
  assert.equal(decision.action, 'DELAY');
  assert.equal(decision.commandState, null);
  assert.equal(decision.validateSync(), undefined);

  decision.rainProbability = 120;
  assert.ok(decision.validateSync().errors.rainProbability);
});

test('Device luu trang thai tuoi thoi tiet de khoi phuc sau restart', () => {
  const deferStartedAt = new Date('2026-11-28T08:00:00.000Z');
  const device = new Device({
    _id: 'esp32_test',
    name: 'ESP32 test',
    weatherIrrigationState: 'DEFERRED',
    weatherDeferStartedAt: deferStartedAt,
    weatherStateUpdatedAt: deferStartedAt,
  });

  assert.equal(device.weatherIrrigationState, 'DEFERRED');
  assert.equal(device.weatherDeferStartedAt.getTime(), deferStartedAt.getTime());
  assert.equal(device.weatherWateringStartedAt, null);
  assert.equal(device.validateSync(), undefined);

  const defaultDevice = new Device({ _id: 'esp32_default', name: 'Default' });
  assert.equal(defaultDevice.weatherIrrigationState, 'IDLE');
  assert.equal(defaultDevice.weatherAutomationPaused, false);
  assert.equal(defaultDevice.weatherPendingCommandState, null);
  assert.equal(defaultDevice.weatherPendingDecisionId, null);
  assert.equal(defaultDevice.weatherSafetyOffRequired, false);

  const cooldownUntil = new Date('2026-11-28T08:15:00.000Z');
  const coolingDevice = new Device({
    _id: 'esp32_cooldown',
    name: 'Cooldown',
    weatherIrrigationState: 'COOLDOWN',
    weatherCooldownUntil: cooldownUntil,
  });
  assert.equal(coolingDevice.weatherIrrigationState, 'COOLDOWN');
  assert.equal(coolingDevice.weatherCooldownUntil.getTime(), cooldownUntil.getTime());
  assert.equal(coolingDevice.validateSync(), undefined);

  const faultDevice = new Device({
    _id: 'esp32_fault',
    name: 'Fault Device',
    weatherIrrigationState: 'FAULT',
    weatherPendingRetryCount: 3,
    weatherPendingCommandSource: 'AUTO_WEATHER',
  });
  assert.equal(faultDevice.weatherIrrigationState, 'FAULT');
  assert.equal(faultDevice.weatherPendingRetryCount, 3);
  assert.equal(faultDevice.validateSync(), undefined);

  const Notification = require('../src/models/Notification');
  const faultAlert = new Notification({
    deviceId: 'esp32_fault',
    type: 'PUMP_COMMAND_FAULT',
    severity: 'critical',
    message: 'Khong nhan duoc ACK',
    source: 'smart-irrigation',
  });
  assert.equal(faultAlert.validateSync(), undefined);
});
