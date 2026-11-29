const test = require('node:test');
const assert = require('node:assert/strict');
const Device = require('../src/models/Device');
const IrrigationDecision = require('../src/models/IrrigationDecision');
const {
  createSmartIrrigationCoordinator,
  createCoalescingEvaluationQueue,
  pauseSmartIrrigationForManualStop,
  registerManualWaterCommand,
  registerSafetyWaterCommand,
  disableSmartIrrigation,
  resumeSmartIrrigation,
  reconcileExpiredPendingCommands,
} = require('../src/services/smartIrrigationCoordinator');

const BASE_TIME = new Date('2026-11-28T08:00:00.000Z');

function createHarness(overrides = {}) {
  let now = new Date(BASE_TIME);
  let sequence = 0;
  const decisions = [];
  const published = [];
  const device = {
    _id: 'esp32_test', online: true, lastSeenAt: new Date(BASE_TIME), pumpState: 'OFF',
    weatherIrrigationState: 'IDLE', weatherAutomationPaused: false,
    weatherDeferStartedAt: null, weatherWateringStartedAt: null, weatherCooldownUntil: null,
    weatherPendingCommandState: null, weatherPendingDecisionId: null,
    weatherPendingCommandSentAt: null, weatherPendingCommandExpiresAt: null,
    weatherPendingSessionState: null, weatherPendingCooldownUntil: null,
  };
  const attributes = {
    weather_irrigation_enabled: true, latitude: 21.0278, longitude: 105.8342,
    safe_min_soil_humidity: 30, safe_max_soil_humidity: 70,
    safe_min_water_level: 20, critical_soil_threshold: 15,
    rain_probability_threshold: 70, rain_amount_threshold: 2,
    forecast_hours: 3, max_defer_minutes: 180, max_watering_seconds: 60,
  };
  const telemetry = {
    timestamp: new Date(BASE_TIME), soil_humidity: 20, water_level: 80,
  };
  const forecast = {
    hourly: [{
      time: BASE_TIME.getTime() / 1000 + 3600,
      precipitationProbability: 10, rain: 0, showers: 0, precipitation: 0,
    }],
  };

  function matches(filter) {
    return Object.entries(filter).every(([key, expected]) => {
      const actual = device[key];
      if (expected instanceof Date && actual instanceof Date) return expected.getTime() === actual.getTime();
      return actual === expected || (expected === null && actual == null);
    });
  }
  const deps = {
    now: () => new Date(now),
    getForecast: async () => forecast,
    publishWaterCommand: async (deviceId, state) => published.push({ deviceId, state }),
    getContext: async () => ({ device, attributes, telemetry }),
    getLastDecision: async () => decisions.at(-1) || null,
    createDecision: async (values) => {
      const decision = { ...values, _id: `decision_${++sequence}` };
      decisions.push(decision);
      return decision;
    },
    updateDecision: async (id, update, filter = {}) => {
      const item = decisions.find((entry) => entry._id === id);
      const expected = filter.commandStatus;
      if (expected?.$in && !expected.$in.includes(item.commandStatus)) return { modifiedCount: 0 };
      if (typeof expected === 'string' && item.commandStatus !== expected) return { modifiedCount: 0 };
      Object.assign(item, update.$set);
      return { modifiedCount: 1 };
    },
    updateDevice: async (filter, update) => {
      if (!matches(filter)) return null;
      Object.assign(device, update.$set);
      return device;
    },
    scheduleTimeout: () => null,
    ...overrides,
  };
  return {
    coordinator: createSmartIrrigationCoordinator(deps),
    device, attributes, telemetry, forecast, decisions, published,
    setNow(value) { now = new Date(value); },
  };
}

test('publish ON chỉ tạo trạng thái SENT; pumpState và lịch sử thực tế chờ ACK', async () => {
  const harness = createHarness();
  const first = await harness.coordinator.evaluate('esp32_test');

  assert.deepEqual(harness.published, [{ deviceId: 'esp32_test', state: 'ON' }]);
  assert.equal(first.commandSent, true);
  assert.equal(first.acknowledged, false);
  assert.equal(harness.device.pumpState, 'OFF');
  assert.equal(harness.device.weatherIrrigationState, 'IDLE');
  assert.equal(harness.device.weatherPendingCommandState, 'ON');
  assert.equal(harness.decisions[0].commandStatus, 'SENT');
  assert.equal(harness.decisions[0].action, 'WATER');

  const duplicate = await harness.coordinator.evaluate('esp32_test');
  assert.equal(duplicate.skipped, 'COMMAND_PENDING');
  assert.equal(harness.published.length, 1);

  harness.device.pumpState = 'ON'; // onPumpState cập nhật từ attributes trước khi coordinator ACK.
  const ack = await harness.coordinator.acknowledgePumpState('esp32_test', 'ON');
  assert.equal(ack.acknowledged, true);
  assert.equal(harness.decisions[0].commandStatus, 'ACKNOWLEDGED');
  assert.equal(harness.device.weatherPendingCommandState, null);
  assert.equal(harness.device.weatherIrrigationState, 'WATERING');
  assert.ok(harness.device.weatherWateringStartedAt instanceof Date);
});

test('pending command sống qua restart; timeout ON chuyển FAILED và gửi một OFF bù', async () => {
  const harness = createHarness();
  await harness.coordinator.evaluate('esp32_test');
  const restartedCoordinator = createSmartIrrigationCoordinator({
    now: () => new Date('2026-11-28T08:00:10.000Z'),
    getContext: async () => ({ device: harness.device, attributes: harness.attributes, telemetry: harness.telemetry }),
    getForecast: async () => harness.forecast,
    publishWaterCommand: async () => harness.published.push({ state: 'UNEXPECTED' }),
    getLastDecision: async () => harness.decisions.at(-1),
    createDecision: async (value) => value,
    updateDecision: async (id, update) => Object.assign(harness.decisions.find((item) => item._id === id), update.$set),
    updateDevice: async (_filter, update) => Object.assign(harness.device, update.$set),
  });
  assert.equal((await restartedCoordinator.evaluate('esp32_test')).skipped, 'COMMAND_PENDING');

  harness.setNow('2026-11-28T08:00:16.000Z');
  const timedOut = await harness.coordinator.evaluate('esp32_test');
  assert.equal(timedOut.skipped, 'COMMAND_ACK_TIMEOUT');
  assert.equal(harness.decisions[0].commandStatus, 'FAILED');
  assert.equal(harness.decisions[0].commandError, 'DEVICE_ACK_TIMEOUT');
  assert.equal(harness.device.weatherIrrigationState, 'ERROR');
  assert.deepEqual(harness.published.map((item) => item.state), ['ON', 'OFF']);
  assert.equal((await harness.coordinator.evaluate('esp32_test')).skipped, 'COMMAND_PENDING');
});

test('weather disabled và manual pause không gọi API hoặc publisher', async () => {
  let weatherCalls = 0;
  const harness = createHarness({ getForecast: async () => { weatherCalls += 1; return {}; } });
  harness.attributes.weather_irrigation_enabled = false;
  const disabled = await harness.coordinator.evaluate('esp32_test');
  assert.equal(disabled.output.reasonCode, 'WEATHER_IRRIGATION_DISABLED');
  assert.equal(weatherCalls, 0);
  assert.equal(harness.published.length, 0);

  harness.attributes.weather_irrigation_enabled = true;
  harness.device.weatherAutomationPaused = true;
  const paused = await harness.coordinator.evaluate('esp32_test');
  assert.equal(paused.output.reasonCode, 'MANUAL_OVERRIDE_PAUSED');
  assert.equal(weatherCalls, 0);
  assert.equal(harness.published.length, 0);
});

test('DELAY được lưu một lần khi quyết định không đổi và giữ nguyên deferStartedAt', async () => {
  const harness = createHarness();
  harness.forecast.hourly[0].precipitationProbability = 70;
  harness.forecast.hourly[0].rain = 2;
  harness.forecast.hourly[0].precipitation = 2;
  const first = await harness.coordinator.evaluate('esp32_test');
  const deferStartedAt = harness.device.weatherDeferStartedAt;
  assert.equal(first.output.action, 'DELAY');
  assert.equal(harness.decisions.length, 1);

  const second = await harness.coordinator.evaluate('esp32_test');
  assert.equal(second.output.action, 'DELAY');
  assert.equal(harness.decisions.length, 1);
  assert.equal(harness.device.weatherDeferStartedAt.getTime(), deferStartedAt.getTime());
  assert.equal(harness.published.length, 0);
});

test('STOP tự động publish OFF nhưng chỉ chuyển phiên sau ACK', async () => {
  const harness = createHarness();
  harness.device.pumpState = 'ON';
  harness.device.weatherIrrigationState = 'WATERING';
  harness.device.weatherWateringStartedAt = new Date(BASE_TIME.getTime() - 60000);
  const output = await harness.coordinator.evaluate('esp32_test');
  assert.equal(output.output.action, 'STOP');
  assert.deepEqual(harness.published, [{ deviceId: 'esp32_test', state: 'OFF' }]);
  assert.equal(harness.device.weatherIrrigationState, 'WATERING');

  harness.device.pumpState = 'OFF';
  await harness.coordinator.acknowledgePumpState('esp32_test', 'OFF');
  assert.equal(harness.device.weatherIrrigationState, 'COOLDOWN');
  assert.equal(harness.decisions[0].commandStatus, 'ACKNOWLEDGED');
});

test('Weather API lỗi dùng fallback nhưng vẫn kiểm tra telemetry mới nhất trước publish', async () => {
  const harness = createHarness({ getForecast: async () => {
    harness.telemetry.water_level = 10;
    throw Object.assign(new Error('timeout'), { code: 'WEATHER_TIMEOUT' });
  } });
  const output = await harness.coordinator.evaluate('esp32_test');
  assert.equal(output.output.reasonCode, 'WATER_LEVEL_LOW');
  assert.equal(harness.published.length, 0);
});

test('thiết bị mất kết nối không nhận lệnh và phiên được đánh dấu ERROR để đối soát', async () => {
  const harness = createHarness();
  harness.device.pumpState = 'ON';
  harness.device.weatherIrrigationState = 'WATERING';
  harness.device.weatherWateringStartedAt = new Date(BASE_TIME.getTime() - 1000);
  harness.device.online = false;
  const output = await harness.coordinator.evaluate('esp32_test');
  assert.equal(output.output.reasonCode, 'DEVICE_OFFLINE');
  assert.equal(output.commandSent, false);
  assert.equal(output.skipped, 'DEVICE_OFFLINE');
  assert.equal(harness.published.length, 0);
  assert.equal(harness.device.weatherIrrigationState, 'ERROR');
  assert.equal(harness.device.weatherSafetyOffRequired, true);

  harness.device.online = true;
  const reconnected = await harness.coordinator.evaluate('esp32_test');
  assert.equal(reconnected.skipped, 'SAFETY_OFF_REQUIRED');
  assert.deepEqual(harness.published, [{ deviceId: 'esp32_test', state: 'OFF' }]);
});

test('manual OFF/ON đều giữ pause tự động và ghi pending chờ ACK', async () => {
  const originalFindById = Device.findById;
  const originalUpdateOne = Device.updateOne;
  const originalDecisionUpdate = IrrigationDecision.updateOne;
  const stored = {
    _id: 'esp32_test', weatherPendingDecisionId: 'decision_old',
    weatherAutomationPaused: false, weatherIrrigationState: 'WATERING',
  };
  const decisionUpdates = [];
  Device.findById = async () => stored;
  Device.updateOne = async (_filter, update) => Object.assign(stored, update.$set);
  IrrigationDecision.updateOne = async (_filter, update) => decisionUpdates.push(update.$set);
  try {
    await pauseSmartIrrigationForManualStop('esp32_test');
    assert.equal(stored.weatherAutomationPaused, true);
    assert.equal(stored.weatherIrrigationState, 'IDLE');
    assert.equal(stored.weatherPendingCommandState, null);
    assert.equal(decisionUpdates[0].commandError, 'CANCELLED_BY_MANUAL_STOP');

    await registerManualWaterCommand('esp32_test', 'ON');
    assert.equal(stored.weatherAutomationPaused, true);
    assert.equal(stored.weatherPendingCommandState, 'ON');
    assert.equal(stored.weatherPendingDecisionId, null);
    assert.ok(stored.weatherPendingCommandExpiresAt instanceof Date);
  } finally {
    Device.findById = originalFindById;
    Device.updateOne = originalUpdateOne;
    IrrigationDecision.updateOne = originalDecisionUpdate;
  }
});

test('safety OFF giữ nguyên manual pause và manual ACK không tạo mốc phiên tự động', async () => {
  const originalFindById = Device.findById;
  const originalUpdateOne = Device.updateOne;
  const stored = {
    _id: 'esp32_test', weatherAutomationPaused: true, weatherIrrigationState: 'IDLE',
    weatherPendingCommandState: null, weatherPendingDecisionId: null,
  };
  Device.findById = async () => stored;
  Device.updateOne = async (_filter, update) => Object.assign(stored, update.$set);
  try {
    await registerSafetyWaterCommand('esp32_test', 'OFF');
    assert.equal(stored.weatherAutomationPaused, true);

    const harness = createHarness();
    harness.device.weatherAutomationPaused = true;
    harness.device.weatherPendingCommandState = 'ON';
    harness.device.weatherPendingDecisionId = null;
    harness.device.weatherPendingCommandExpiresAt = new Date(BASE_TIME.getTime() + 15000);
    harness.device.weatherPendingSessionState = 'IDLE';
    harness.device.pumpState = 'ON';
    const ack = await harness.coordinator.acknowledgePumpState('esp32_test', 'ON');
    assert.equal(ack.acknowledged, true);
    assert.equal(harness.device.weatherIrrigationState, 'IDLE');
    assert.equal(harness.device.weatherWateringStartedAt, null);
  } finally {
    Device.findById = originalFindById;
    Device.updateOne = originalUpdateOne;
  }
});

test('API manual reserve pending trước khi publish để không bỏ lỡ ACK nhanh', async () => {
  const mqtt = require('../src/mqtt');
  const controllerPath = require.resolve('../src/controllers/device');
  const originalSend = mqtt.sendDeviceCommand;
  const originalFindById = Device.findById;
  const originalUpdateOne = Device.updateOne;
  const stored = {
    _id: 'esp32_test', online: true, assetId: null, pumpState: 'ON', pumpStartedAt: BASE_TIME,
    weatherAutomationPaused: false, weatherIrrigationState: 'WATERING',
    weatherPendingCommandState: null, weatherPendingDecisionId: null,
  };
  Device.findById = async () => stored;
  Device.updateOne = async (_filter, update) => Object.assign(stored, update.$set);
  let publishCalls = 0;
  mqtt.sendDeviceCommand = async () => {
    publishCalls += 1;
    assert.equal(stored.weatherPendingCommandState, 'OFF');
    assert.equal(stored.weatherAutomationPaused, true);
  };
  delete require.cache[controllerPath];
  try {
    const { sendCommand } = require('../src/controllers/device');
    const res = {
      statusCode: 200, body: null,
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; },
    };
    await sendCommand({
      params: { id: 'esp32_test' }, body: { action: 'WATER', state: 'OFF' },
    }, res);
    assert.equal(res.statusCode, 202);
    assert.equal(res.body.acknowledged, false);
    const duplicateRes = {
      statusCode: 200, body: null,
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; },
    };
    await sendCommand({
      params: { id: 'esp32_test' }, body: { action: 'WATER', state: 'OFF' },
    }, duplicateRes);
    assert.equal(duplicateRes.statusCode, 409);
    assert.equal(duplicateRes.body.code, 'COMMAND_PENDING');
    assert.equal(publishCalls, 1);
  } finally {
    mqtt.sendDeviceCommand = originalSend;
    Device.findById = originalFindById;
    Device.updateOne = originalUpdateOne;
    delete require.cache[controllerPath];
  }
});

test('handleTelemetry không chờ Weather API/coordinator trước khi hoàn tất lưu và hiển thị', async () => {
  const Telemetry = require('../src/models/Telemetry');
  const automation = require('../src/services/automation');
  const coordinatorModule = require('../src/services/smartIrrigationCoordinator');
  const telemetryPath = require.resolve('../src/services/telemetry');
  const originalFindByIdAndUpdate = Device.findByIdAndUpdate;
  const originalCreate = Telemetry.create;
  const originalEvaluate = automation.evaluateTelemetry;
  const originalQueue = coordinatorModule.queueSmartIrrigationEvaluation;
  let queued = false;
  Device.findByIdAndUpdate = async () => ({ _id: 'esp32_test' });
  Telemetry.create = async (values) => values;
  automation.evaluateTelemetry = async () => ({ notifications: [] });
  coordinatorModule.queueSmartIrrigationEvaluation = () => {
    queued = true;
    return new Promise(() => {});
  };
  delete require.cache[telemetryPath];
  try {
    const { handleTelemetry } = require('../src/services/telemetry');
    await Promise.race([
      handleTelemetry('esp32_test', {
        temperature: 25, humidity: 60, soil: 20, water_level: 80,
      }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('handleTelemetry bị chặn')), 100)),
    ]);
    assert.equal(queued, true);
  } finally {
    Device.findByIdAndUpdate = originalFindByIdAndUpdate;
    Telemetry.create = originalCreate;
    automation.evaluateTelemetry = originalEvaluate;
    coordinatorModule.queueSmartIrrigationEvaluation = originalQueue;
    delete require.cache[telemetryPath];
  }
});

test('ACK muộn bị FAILED; ACK sai trạng thái và ACK trùng không xác nhận nhầm', async () => {
  const late = createHarness();
  await late.coordinator.evaluate('esp32_test');
  late.setNow('2026-11-28T08:00:16.000Z');
  late.device.pumpState = 'ON';
  const lateAck = await late.coordinator.acknowledgePumpState('esp32_test', 'ON');
  assert.equal(lateAck.acknowledged, false);
  assert.equal(lateAck.expired, true);
  assert.equal(late.decisions[0].commandStatus, 'FAILED');
  assert.equal(late.device.weatherIrrigationState, 'ERROR');
  assert.deepEqual(late.published.map((item) => item.state), ['ON', 'OFF']);
  assert.equal(late.device.weatherPendingCommandState, 'OFF');

  const mismatch = createHarness();
  await mismatch.coordinator.evaluate('esp32_test');
  assert.equal((await mismatch.coordinator.acknowledgePumpState('esp32_test', 'OFF')).acknowledged, false);
  assert.equal(mismatch.device.weatherPendingCommandState, 'ON');
  mismatch.device.pumpState = 'ON';
  assert.equal((await mismatch.coordinator.acknowledgePumpState('esp32_test', 'ON')).acknowledged, true);
  assert.equal((await mismatch.coordinator.acknowledgePumpState('esp32_test', 'ON')).acknowledged, false);
  assert.equal(mismatch.decisions[0].commandStatus, 'ACKNOWLEDGED');
});

test('nhiều telemetry được coalesce, không chạy song song và luôn rerun một lần với dữ liệu mới', async () => {
  let running = 0;
  let maxRunning = 0;
  let calls = 0;
  let releaseFirst;
  const firstGate = new Promise((resolve) => { releaseFirst = resolve; });
  const enqueue = createCoalescingEvaluationQueue(async () => {
    calls += 1;
    running += 1;
    maxRunning = Math.max(maxRunning, running);
    if (calls === 1) await firstGate;
    running -= 1;
  });
  const first = enqueue('esp32_test');
  await Promise.resolve();
  const second = enqueue('esp32_test');
  const third = enqueue('esp32_test');
  assert.equal(first, second);
  assert.equal(second, third);
  releaseFirst();
  await first;
  assert.equal(calls, 2);
  assert.equal(maxRunning, 1);
});

test('manual command trong lúc chờ Weather API chặn coordinator publish', async () => {
  let resolveWeather;
  const weatherGate = new Promise((resolve) => { resolveWeather = resolve; });
  const harness = createHarness({ getForecast: () => weatherGate });
  const evaluation = harness.coordinator.evaluate('esp32_test');
  await Promise.resolve();
  harness.device.weatherAutomationPaused = true;
  harness.device.weatherPendingCommandState = 'OFF';
  resolveWeather(harness.forecast);
  const output = await evaluation;
  assert.equal(output.skipped, 'COMMAND_PENDING');
  assert.equal(harness.published.length, 0);
});

test('đổi tọa độ trong lúc Weather API đang chạy làm bỏ kết quả cũ', async () => {
  let resolveWeather;
  const gate = new Promise((resolve) => { resolveWeather = resolve; });
  const harness = createHarness({ getForecast: () => gate });
  harness.attributes.latitude = 21;
  harness.attributes.longitude = 105;
  const evaluation = harness.coordinator.evaluate('esp32_test');
  await Promise.resolve();
  harness.attributes.latitude = 22;
  resolveWeather({ ...harness.forecast, latitude: 21, longitude: 105 });
  const output = await evaluation;
  assert.equal(output.skipped, 'CONFIG_CHANGED_DURING_FORECAST');
  assert.equal(harness.published.length, 0);
});

test('tắt weather irrigation hủy auto pending và publish OFF bằng publisher cũ', async () => {
  const { setMqttClient } = require('../src/services/mqttPublisher');
  const originalFindById = Device.findById;
  const originalUpdateOne = Device.updateOne;
  const originalDecisionUpdate = IrrigationDecision.updateOne;
  const published = [];
  const stored = {
    _id: 'esp32_test', pumpState: 'OFF', weatherIrrigationState: 'IDLE',
    weatherPendingCommandState: 'ON', weatherPendingDecisionId: 'decision_auto',
  };
  Device.findById = async () => stored;
  Device.updateOne = async (_filter, update) => Object.assign(stored, update.$set);
  IrrigationDecision.updateOne = async (_filter, update) => Object.assign(stored, { decisionUpdate: update.$set });
  setMqttClient({
    connected: true,
    publish(topic, payload, options, callback) {
      published.push({ topic, payload: JSON.parse(payload), options });
      callback(null);
    },
  });
  try {
    await disableSmartIrrigation('esp32_test');
    assert.equal(stored.decisionUpdate.commandError, 'WEATHER_IRRIGATION_DISABLED');
    assert.equal(stored.weatherPendingCommandState, 'OFF');
    assert.equal(stored.weatherPendingDecisionId, null);
    assert.deepEqual(published.map((item) => item.payload), [{ action: 'WATER', state: 'OFF' }]);
  } finally {
    Device.findById = originalFindById;
    Device.updateOne = originalUpdateOne;
    IrrigationDecision.updateOne = originalDecisionUpdate;
    setMqttClient(null);
  }
});

test('tắt weather irrigation không hủy pending thủ công nhưng khóa race auto reserve', async () => {
  const originalFindById = Device.findById;
  const originalUpdateOne = Device.updateOne;
  const stored = {
    _id: 'esp32_manual', weatherIrrigationState: 'IDLE', weatherAutomationPaused: true,
    weatherPendingCommandState: 'ON', weatherPendingDecisionId: null,
  };
  Device.findById = async () => stored;
  Device.updateOne = async (_filter, update) => Object.assign(stored, update.$set);
  try {
    await disableSmartIrrigation('esp32_manual');
    assert.equal(stored.weatherAutomationPaused, true);
    assert.equal(stored.weatherPendingCommandState, 'ON');
    assert.equal(stored.weatherPendingDecisionId, null);
  } finally {
    Device.findById = originalFindById;
    Device.updateOne = originalUpdateOne;
  }
});

test('bật lại weather automation xóa manual pause theo chủ ý admin', async () => {
  const originalUpdateOne = Device.updateOne;
  const stored = { _id: 'esp32_paused', weatherAutomationPaused: true, weatherIrrigationState: 'ERROR' };
  Device.updateOne = async (_filter, update) => Object.assign(stored, update.$set);
  try {
    await resumeSmartIrrigation('esp32_paused');
    assert.equal(stored.weatherAutomationPaused, false);
    assert.equal(stored.weatherIrrigationState, 'IDLE');
  } finally {
    Device.updateOne = originalUpdateOne;
  }
});

test('pump_state trùng được xử lý tuần tự và chỉ tạo một WateringEvent', async () => {
  const WateringEvent = require('../src/models/WateringEvent');
  const coordinatorModule = require('../src/services/smartIrrigationCoordinator');
  const telemetryPath = require.resolve('../src/services/telemetry');
  const originalFindById = Device.findById;
  const originalCreate = WateringEvent.create;
  const originalFindOne = WateringEvent.findOne;
  const originalAck = coordinatorModule.acknowledgeSmartPumpState;
  const device = {
    _id: 'esp32_test', assetId: null, pumpState: 'OFF', pumpStartedAt: null,
    async save() {},
  };
  let created = 0;
  Device.findById = async () => device;
  WateringEvent.create = async () => { created += 1; return {}; };
  WateringEvent.findOne = () => ({ sort: async () => null });
  coordinatorModule.acknowledgeSmartPumpState = async () => ({ acknowledged: false });
  delete require.cache[telemetryPath];
  try {
    const { enqueuePumpState } = require('../src/services/telemetry');
    await Promise.all([
      enqueuePumpState('esp32_test', 'ON'),
      enqueuePumpState('esp32_test', 'ON'),
    ]);
    assert.equal(device.pumpState, 'ON');
    assert.equal(created, 1);
  } finally {
    Device.findById = originalFindById;
    WateringEvent.create = originalCreate;
    WateringEvent.findOne = originalFindOne;
    coordinatorModule.acknowledgeSmartPumpState = originalAck;
    delete require.cache[telemetryPath];
  }
});

test('Backend startup reconcile pending đã hết hạn mà không cần telemetry', async () => {
  const originalFind = Device.find;
  const originalUpdateOne = Device.updateOne;
  const originalDecisionUpdate = IrrigationDecision.updateOne;
  const expired = {
    _id: 'esp32_restart', weatherPendingCommandState: 'ON',
    weatherPendingDecisionId: 'decision_restart',
  };
  let decisionStatus;
  Device.find = async () => [expired];
  Device.updateOne = async (_filter, update) => Object.assign(expired, update.$set);
  IrrigationDecision.updateOne = async (_filter, update) => { decisionStatus = update.$set; };
  try {
    assert.equal(await reconcileExpiredPendingCommands(BASE_TIME), 1);
    assert.equal(decisionStatus.commandStatus, 'FAILED');
    assert.equal(decisionStatus.commandError, 'DEVICE_ACK_TIMEOUT');
    assert.equal(expired.weatherPendingCommandState, null);
    assert.equal(expired.weatherIrrigationState, 'ERROR');
    assert.equal(expired.weatherSafetyOffRequired, true);
  } finally {
    Device.find = originalFind;
    Device.updateOne = originalUpdateOne;
    IrrigationDecision.updateOne = originalDecisionUpdate;
  }
});

test('safety/manual override không bị callback publish cũ ghi đè FAILED thành SENT', async () => {
  let releasePublish;
  const publishGate = new Promise((resolve) => { releasePublish = resolve; });
  const harness = createHarness({ publishWaterCommand: () => publishGate });
  const evaluation = harness.coordinator.evaluate('esp32_test');
  while (!harness.device.weatherPendingDecisionId) await Promise.resolve();
  const decision = harness.decisions[0];
  decision.commandStatus = 'FAILED';
  decision.commandError = 'SUPERSEDED_BY_HIGHER_PRIORITY_COMMAND';
  harness.device.weatherPendingCommandState = 'OFF';
  harness.device.weatherPendingDecisionId = null;
  releasePublish();
  await evaluation;
  assert.equal(decision.commandStatus, 'FAILED');
  assert.equal(decision.commandError, 'SUPERSEDED_BY_HIGHER_PRIORITY_COMMAND');
});

test('thiết bị trở lại sau restart ưu tiên OFF bù trước khi xử lý automation', async () => {
  const harness = createHarness();
  harness.device.weatherIrrigationState = 'ERROR';
  harness.device.weatherSafetyOffRequired = true;
  const output = await harness.coordinator.evaluate('esp32_test');
  assert.equal(output.skipped, 'SAFETY_OFF_REQUIRED');
  assert.deepEqual(harness.published, [{ deviceId: 'esp32_test', state: 'OFF' }]);
  assert.equal(harness.device.weatherPendingCommandState, 'OFF');
  harness.device.pumpState = 'OFF';
  await harness.coordinator.acknowledgePumpState('esp32_test', 'OFF');
  assert.equal(harness.device.weatherSafetyOffRequired, false);
  assert.equal(harness.device.weatherIrrigationState, 'ERROR');
});
