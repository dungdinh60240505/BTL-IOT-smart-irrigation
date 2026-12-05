const test = require('node:test');
const assert = require('node:assert/strict');
const Attribute = require('../src/models/Attribute');
const { WeatherServiceError } = require('../src/services/weatherService');
const {
  createWeatherIrrigationController,
  WEATHER_CONFIG_FIELDS,
} = require('../src/controllers/weatherIrrigation');
const { createAttributeUpdateService } = require('../src/services/attributeUpdateService');

function response() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

function baseDependencies(overrides = {}) {
  const device = { _id: 'esp32_test' };
  const attributes = new Attribute({ deviceId: device._id });
  return {
    device,
    attributes,
    deps: {
      findDevice: async () => device,
      findAttributes: async () => attributes,
      applyConfigUpdate: async (_deviceId, updates) => Object.assign(attributes, updates),
      getForecast: async () => ({
        fetchedAt: 1795852800,
        timezone: 'Asia/Bangkok',
        latitude: 21.0278,
        longitude: 105.8342,
        units: { precipitation: 'mm' },
        hourly: [{ time: 1795856400, precipitationProbability: 70, precipitation: 2 }],
      }),
      countDecisions: async () => 0,
      listDecisions: async () => [],
      ...overrides,
    },
  };
}

test('GET weather trả nguồn, trạng thái, thời điểm và không kích hoạt điều khiển', async () => {
  let configWrites = 0;
  const harness = baseDependencies({
    applyConfigUpdate: async () => { configWrites += 1; },
  });
  const controller = createWeatherIrrigationController(harness.deps);
  const res = response();
  await controller.getWeather({ params: { id: 'esp32_test' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.source, 'open-meteo');
  assert.equal(res.body.status, 'AVAILABLE');
  assert.ok(res.body.updatedAt instanceof Date);
  assert.equal(res.body.forecast.length, 1);
  assert.equal(configWrites, 0);
});

test('GET weather ánh xạ lỗi upstream và thiết bị không tồn tại đúng HTTP status', async () => {
  const upstream = baseDependencies({
    getForecast: async () => { throw new WeatherServiceError('WEATHER_HTTP_ERROR', 'upstream', { status: 500 }); },
  });
  let res = response();
  await createWeatherIrrigationController(upstream.deps).getWeather({ params: { id: 'esp32_test' } }, res);
  assert.equal(res.statusCode, 502);
  assert.equal(res.body.status, 'UNAVAILABLE');
  assert.deepEqual(res.body.forecast, []);

  const missing = baseDependencies({ findDevice: async () => null });
  res = response();
  await createWeatherIrrigationController(missing.deps).getWeather({ params: { id: 'missing' } }, res);
  assert.equal(res.statusCode, 404);
});

test('GET weather-config trả default trong bộ nhớ và không tạo Attribute', async () => {
  let writes = 0;
  const harness = baseDependencies({
    findAttributes: async () => null,
    applyConfigUpdate: async () => { writes += 1; },
  });
  const res = response();
  await createWeatherIrrigationController(harness.deps)
    .getWeatherConfig({ params: { id: 'esp32_test' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.mode, 'MANUAL');
  assert.equal(res.body.config.mode, 'MANUAL');
  assert.equal(res.body.config.weather_irrigation_enabled, false);
  assert.equal(res.body.config.latitude, 21.0278);
  assert.equal(writes, 0);
});

test('PUT weather-config hỗ trợ mode = MANUAL | AUTO_WEATHER và từ chối khi mâu thuẫn', async () => {
  let captured;
  const harness = baseDependencies({
    applyConfigUpdate: async (_deviceId, updates) => {
      captured = updates;
      return Object.assign(harness.attributes, updates);
    },
  });
  const controller = createWeatherIrrigationController(harness.deps);
  let res = response();
  await controller.updateWeatherConfig({
    params: { id: 'esp32_test' },
    body: { mode: 'AUTO_WEATHER' },
  }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(captured, { weather_irrigation_enabled: true });
  assert.equal(res.body.mode, 'AUTO_WEATHER');
  assert.equal(res.body.config.mode, 'AUTO_WEATHER');

  res = response();
  await controller.updateWeatherConfig({
    params: { id: 'esp32_test' },
    body: { mode: 'AUTO_WEATHER', weather_irrigation_enabled: false },
  }, res);
  assert.equal(res.statusCode, 400);

  res = response();
  await controller.updateWeatherConfig({
    params: { id: 'esp32_test' },
    body: { mode: 'INVALID_MODE' },
  }, res);
  assert.equal(res.statusCode, 400);
});

test('PUT weather-config chỉ $set trường cho phép, validate quan hệ và resume rõ ràng', async () => {
  let captured;
  const harness = baseDependencies({
    applyConfigUpdate: async (_deviceId, updates) => {
      captured = updates;
      return Object.assign(harness.attributes, updates);
    },
  });
  const controller = createWeatherIrrigationController(harness.deps);
  let res = response();
  await controller.updateWeatherConfig({
    params: { id: 'esp32_test' },
    body: { weather_irrigation_enabled: true, forecast_hours: 6 },
  }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(captured, { weather_irrigation_enabled: true, forecast_hours: 6 });
  assert.equal(res.body.config.forecast_hours, 6);

  res = response();
  await controller.updateWeatherConfig({
    params: { id: 'esp32_test' },
    body: { critical_soil_threshold: 40, safe_min_soil_humidity: 30 },
  }, res);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /safe_min_soil_humidity/);
});

test('PUT weather-config từ chối body rỗng, kiểu sai, ngoài phạm vi và field lạ', async () => {
  const harness = baseDependencies();
  const controller = createWeatherIrrigationController(harness.deps);
  for (const body of [
    {},
    { weather_irrigation_enabled: 'true' },
    { forecast_hours: 3.5 },
    { latitude: 91 },
    { mqttPassword: 'khong-duoc-phep' },
  ]) {
    const res = response();
    await controller.updateWeatherConfig({ params: { id: 'esp32_test' }, body }, res);
    assert.equal(res.statusCode, 400, JSON.stringify(body));
  }
});

test('GET irrigation-decisions phân trang và truyền đúng sort contract mới nhất trước', async () => {
  let listArguments;
  const harness = baseDependencies({
    countDecisions: async () => 45,
    listDecisions: async (...args) => {
      listArguments = args;
      return [{
        deviceId: 'esp32_test', action: 'DELAY', decision: 'DEFER', reasonCode: 'RAIN_EXPECTED',
        reasonMessage: 'Co mua', source: 'open-meteo', soilHumidity: 20, waterLevel: 80,
        rainProbability: 70, forecastRainMm: 2, forecastAt: new Date('2026-11-28T09:00:00Z'),
        decidedAt: new Date('2026-11-28T08:00:00Z'), reevaluateAt: new Date('2026-11-28T08:30:00Z'),
        commandStatus: 'NOT_REQUIRED', commandState: null,
      }];
    },
  });
  const controller = createWeatherIrrigationController(harness.deps);
  let res = response();
  await controller.getIrrigationDecisions({
    params: { id: 'esp32_test' }, query: { page: '2', limit: '20' },
  }, res);
  assert.deepEqual(listArguments, ['esp32_test', 20, 20]);
  assert.deepEqual(res.body.pagination, { page: 2, limit: 20, total: 45, totalPages: 3 });
  assert.equal(res.body.items.length, 1);
  assert.equal(res.body.timezone, 'Asia/Bangkok');
  assert.equal(res.body.items[0].action, 'DELAY');
  assert.equal(res.body.items[0].soilHumidity, 20);
  assert.equal(res.body.items[0].forecastRainMm, 2);
  assert.equal(res.body.items[0].commandStatus, 'NOT_REQUIRED');

  for (const query of [{ page: '0' }, { page: '1.5' }, { limit: '101' }, { limit: '-1' }]) {
    res = response();
    await controller.getIrrigationDecisions({ params: { id: 'esp32_test' }, query }, res);
    assert.equal(res.statusCode, 400);
  }
});

test('lịch sử cũ không có action vẫn được ánh xạ tương thích', async () => {
  const harness = baseDependencies({
    countDecisions: async () => 2,
    listDecisions: async () => [
      { decision: 'DEFER', reasonCode: 'RAIN_EXPECTED', commandStatus: 'NOT_REQUIRED' },
      { decision: 'WATER', reasonCode: 'AUTO_WATERING_IN_PROGRESS', commandStatus: 'NOT_REQUIRED' },
    ],
  });
  const res = response();
  await createWeatherIrrigationController(harness.deps).getIrrigationDecisions({
    params: { id: 'esp32_test' }, query: {},
  }, res);
  assert.deepEqual(res.body.items.map((item) => item.action), ['DELAY', 'CONTINUE']);
});

test('forecast_hours thay đổi response nhưng vẫn tái sử dụng cùng dữ liệu forecast cache', async () => {
  let weatherCalls = 0;
  const harness = baseDependencies({
    getForecast: async () => {
      weatherCalls += 1;
      return {
        fetchedAt: 1795852800, timezone: 'Asia/Bangkok', latitude: 21, longitude: 105,
        units: {}, hourly: Array.from({ length: 10 }, (_, index) => ({ time: 1795856400 + index * 3600 })),
      };
    },
  });
  const controller = createWeatherIrrigationController(harness.deps);
  let res = response();
  await controller.getWeather({ params: { id: 'esp32_test' } }, res);
  assert.equal(res.body.forecast.length, 3);
  harness.attributes.forecast_hours = 6;
  res = response();
  await controller.getWeather({ params: { id: 'esp32_test' } }, res);
  assert.equal(res.body.forecast.length, 6);
  assert.equal(weatherCalls, 2); // Hai lời gọi service; service thật trả cache cùng tọa độ, không gọi mạng lần hai.
});

test('service cập nhật dùng chung chỉ transition khi enable có trong request', async () => {
  const transitions = [];
  const writes = [];
  const service = createAttributeUpdateService({
    updateAttributes: async (_deviceId, updates) => { writes.push(updates); return updates; },
    resumeAutomation: async () => transitions.push('RESUME'),
    disableAutomation: async () => transitions.push('DISABLE'),
  });
  await service.applyAttributeUpdates('esp32_test', { latitude: 20.5 });
  assert.deepEqual(transitions, []);
  await service.applyAttributeUpdates('esp32_test', { weather_irrigation_enabled: true });
  await service.applyAttributeUpdates('esp32_test', { weather_irrigation_enabled: false });
  assert.deepEqual(transitions, ['RESUME', 'DISABLE']);
  assert.deepEqual(writes, [
    { latitude: 20.5 },
    { weather_irrigation_enabled: true },
    { weather_irrigation_enabled: false },
  ]);
});

test('routes giữ authenticateToken và PUT weather-config dùng requireAdmin', () => {
  const router = require('../src/routes/devices');
  assert.equal(router.stack[0].name, 'authenticateToken');
  const routes = new Map(router.stack.filter((layer) => layer.route).map((layer) => [
    `${Object.keys(layer.route.methods)[0].toUpperCase()} ${layer.route.path}`,
    layer.route.stack.map((item) => item.name),
  ]));
  assert.ok(routes.has('GET /:id/weather'));
  assert.ok(routes.has('GET /:id/weather-config'));
  assert.ok(routes.has('GET /:id/irrigation-decisions'));
  assert.deepEqual(routes.get('PUT /:id/weather-config'), ['requireAdmin', 'updateWeatherConfig']);
  assert.equal(WEATHER_CONFIG_FIELDS.includes('mqttPassword'), false);
});
