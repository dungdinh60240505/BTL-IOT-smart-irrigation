const test = require('node:test');
const assert = require('node:assert/strict');
const { computeRecommendation, bucketize, dryingSegment, constants } = require('../src/services/aiRecommendation');
const { createAiRecommendationController } = require('../src/controllers/aiRecommendationController');

const NOW = Date.parse('2026-12-08T06:12:00+07:00');
const MIN = 60000;

// Sinh số đo 30 giây/lần trong `minutes` phút gần nhất; soil = start + slopePerMin * phút_trôi_qua.
function samples({ start, slopePerMin, minutes = 60, stepSec = 30, jumpAtMinAgo = null, jump = 0 }) {
  const out = [];
  for (let sec = minutes * 60; sec >= 0; sec -= stepSec) {
    const elapsedMin = minutes - sec / 60;
    let soil = start + slopePerMin * elapsedMin + Math.sin(sec / 40) * 0.2;
    if (jumpAtMinAgo !== null && sec / 60 <= jumpAtMinAgo) soil += jump;
    out.push({ timestamp: new Date(NOW - sec * 1000), soil_humidity: soil });
  }
  return out;
}

function hourly(entries) {
  // entries: [{ fromMin, probability, mm }] mỗi phần tử là một khung 60 phút bắt đầu sau fromMin phút
  return entries.map(({ fromMin, probability, mm }) => ({
    time: Math.floor((NOW + (fromMin + 60) * MIN) / 1000),
    precipitationProbability: probability,
    precipitation: mm,
    precipitationIntervalStart: Math.floor((NOW + fromMin * MIN) / 1000),
    precipitationIntervalEnd: Math.floor((NOW + (fromMin + 60) * MIN) / 1000),
  }));
}

const dryClear = { status: 'AVAILABLE', hourly: hourly([{ fromMin: 0, probability: 5, mm: 0 }, { fromMin: 60, probability: 5, mm: 0 }]) };
const base = (over = {}) => ({
  nowMs: NOW,
  online: true,
  pumpOn: false,
  autoMode: false,
  latest: { timestamp: new Date(NOW - 20000), temperature: 32, humidity: 60, soil_humidity: 35, water_level: 64 },
  samples: samples({ start: 42.5, slopePerMin: -0.125 }),
  weather: dryClear,
  thresholds: { soilMin: 30, soilMax: 73, waterMin: 20, criticalSoil: 15, rainProbThreshold: 70, rainAmountThreshold: 2, maxWateringSeconds: 600 },
  ...over,
});

test('đất khô dần, không mưa -> khuyên tưới kèm giờ và thời lượng', () => {
  const r = computeRecommendation(base());
  assert.equal(r.kind, 'water');
  assert.ok(r.suggestion.durationMinutes >= 1);
  assert.ok(r.suggestion.startInMinutes >= 0 && r.suggestion.startInMinutes <= 60);
  assert.ok(r.soil.slopePerHour < -5 && r.soil.slopePerHour > -10);
  assert.ok(r.soil.etaMinutes > 30 && r.soil.etaMinutes < 50);
  assert.ok(r.confidence > 0 && r.confidence <= 95);
  assert.ok(r.series.withWatering.length > 2);
  assert.match(r.reason, /Không có mưa đáng kể/);
});

test('thời lượng bị giới hạn bởi max_watering_seconds', () => {
  const r = computeRecommendation(base({ thresholds: { ...base().thresholds, maxWateringSeconds: 120 } }));
  assert.equal(r.kind, 'water');
  assert.equal(r.suggestion.durationMinutes, 2);
  assert.equal(r.suggestion.limitedByMaxWatering, true);
});

test('sắp có mưa lớn và đất chưa xuống dưới ngưỡng nguy hiểm -> chờ mưa', () => {
  const weather = { status: 'AVAILABLE', hourly: hourly([{ fromMin: 0, probability: 20, mm: 0.2 }, { fromMin: 60, probability: 90, mm: 4 }]) };
  const r = computeRecommendation(base({ weather }));
  assert.equal(r.kind, 'wait');
  assert.equal(r.suggestion, null);
  assert.ok(r.weather.rainAmount2h >= 2);
});

test('mưa nhỏ dưới ngưỡng lượng mưa thì vẫn khuyên tưới', () => {
  const weather = { status: 'AVAILABLE', hourly: hourly([{ fromMin: 60, probability: 90, mm: 0.5 }]) };
  assert.equal(computeRecommendation(base({ weather })).kind, 'water');
});

test('đất đã thấp hơn ngưỡng nhiều thì không chờ mưa, tưới ngay', () => {
  const weather = { status: 'AVAILABLE', hourly: hourly([{ fromMin: 0, probability: 90, mm: 5 }]) };
  const r = computeRecommendation(base({
    weather,
    samples: samples({ start: 33, slopePerMin: -0.15 }),
    latest: { timestamp: new Date(NOW - 10000), soil_humidity: 24, water_level: 60 },
  }));
  assert.equal(r.kind, 'water');
  assert.equal(r.suggestion.startInMinutes, 0);
});

test('đất sát ngưỡng và mưa bắt đầu ngay thì chờ mưa', () => {
  const weather = { status: 'AVAILABLE', hourly: hourly([{ fromMin: 0, probability: 90, mm: 5 }]) };
  const r = computeRecommendation(base({
    weather,
    samples: samples({ start: 36, slopePerMin: -0.12 }),
    latest: { timestamp: new Date(NOW - 10000), soil_humidity: 28.8, water_level: 60 },
  }));
  assert.equal(r.kind, 'wait');
});

test('cần tưới nhưng bồn nước thấp -> châm nước', () => {
  const r = computeRecommendation(base({ latest: { ...base().latest, water_level: 12 } }));
  assert.equal(r.kind, 'refill');
  assert.equal(r.suggestion, null);
});

test('đất ẩm hơn ngưỡng tối đa -> chưa cần tưới', () => {
  const r = computeRecommendation(base({ samples: samples({ start: 78, slopePerMin: -0.03 }), latest: { ...base().latest, soil_humidity: 76 } }));
  assert.equal(r.kind, 'idle');
  assert.match(r.reason, /ngưỡng an toàn 73%/);
});

test('đất ổn định, khô rất chậm -> chưa cần tưới và có giờ dự kiến', () => {
  const r = computeRecommendation(base({ samples: samples({ start: 58, slopePerMin: -0.06 }), latest: { ...base().latest, soil_humidity: 54 } }));
  assert.equal(r.kind, 'idle');
  assert.match(r.reason, /Dự kiến cần tưới khoảng \d\d:\d\d/);
});

test('đất không khô đi -> chưa thấy xu hướng', () => {
  const r = computeRecommendation(base({ samples: samples({ start: 55, slopePerMin: 0 }), latest: { ...base().latest, soil_humidity: 55 } }));
  assert.equal(r.kind, 'idle');
  assert.equal(r.soil.etaMinutes, null);
  assert.match(r.reason, /Chưa thấy xu hướng/);
});

test('thiếu dữ liệu, offline, số đo cũ, bơm đang chạy', () => {
  const few = computeRecommendation(base({ samples: samples({ start: 40, slopePerMin: -0.1, minutes: 8 }) }));
  assert.equal(few.kind, 'nodata');
  assert.match(few.reason, /cần ít nhất 10/);

  const offline = computeRecommendation(base({ online: false }));
  assert.equal(offline.kind, 'nodata');
  assert.match(offline.reason, /offline/);

  const stale = computeRecommendation(base({ latest: { ...base().latest, timestamp: new Date(NOW - 15 * MIN) } }));
  assert.equal(stale.kind, 'nodata');
  assert.match(stale.reason, /cũ hơn 10 phút/);

  const running = computeRecommendation(base({ pumpOn: true }));
  assert.equal(running.kind, 'running');
});

test('vừa tưới xong (độ ẩm nhảy lên) thì chỉ dùng đoạn sau lần nhảy', () => {
  const data = samples({ start: 30, slopePerMin: -0.1, jumpAtMinAgo: 6, jump: 15 });
  const buckets = bucketize(data, NOW);
  const segment = dryingSegment(buckets);
  assert.ok(segment.length < buckets.length);
  const r = computeRecommendation(base({ samples: data }));
  assert.equal(r.kind, 'nodata');
  assert.match(r.reason, /Vừa có đợt tưới hoặc mưa/);
});

test('không có dự báo thời tiết vẫn khuyến nghị nhưng nói rõ', () => {
  const r = computeRecommendation(base({ weather: { status: 'UNAVAILABLE', hourly: [] } }));
  assert.equal(r.kind, 'water');
  assert.equal(r.weather.status, 'UNAVAILABLE');
  assert.match(r.reason, /chỉ dựa trên cảm biến/);
});

test('autoMode được trả về để giao diện ẩn nút chấp nhận', () => {
  assert.equal(computeRecommendation(base({ autoMode: true })).autoMode, true);
});

// ---- controller ----
function fakeRes() {
  return { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
}
const device = (over = {}) => ({ _id: 'dev1', online: true, pumpState: 'OFF', ...over });

test('GET ai-recommendation trả khuyến nghị từ dữ liệu cảm biến và thời tiết', async () => {
  const samplesData = samples({ start: 42.5, slopePerMin: -0.125 });
  const controller = createAiRecommendationController({
    findDevice: async () => device(),
    findAttributes: async () => ({ safe_min_soil_humidity: 30, safe_max_soil_humidity: 73, safe_min_water_level: 20, critical_soil_threshold: 15, rain_probability_threshold: 70, rain_amount_threshold: 2, max_watering_seconds: 600, weather_irrigation_enabled: false }),
    latestTelemetry: async () => ({ timestamp: new Date(NOW - 10000), temperature: 31, humidity: 60, soil_humidity: 35, water_level: 64 }),
    recentSamples: async () => samplesData,
    getForecast: async () => ({ hourly: dryClear.hourly }),
    now: () => NOW,
  });
  const res = fakeRes();
  await controller.getRecommendation({ params: { id: 'dev1' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.deviceId, 'dev1');
  assert.equal(res.body.kind, 'water');
  assert.equal(res.body.weather.status, 'AVAILABLE');
});

test('GET ai-recommendation khi thời tiết lỗi vẫn trả 200', async () => {
  const controller = createAiRecommendationController({
    findDevice: async () => device(),
    findAttributes: async () => null,
    latestTelemetry: async () => ({ timestamp: new Date(NOW - 10000), soil_humidity: 35, water_level: 64 }),
    recentSamples: async () => samples({ start: 42.5, slopePerMin: -0.125 }),
    getForecast: async () => { const e = new Error('down'); e.code = 'WEATHER_HTTP_ERROR'; throw e; },
    now: () => NOW,
  });
  const res = fakeRes();
  await controller.getRecommendation({ params: { id: 'dev1' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.weather.status, 'UNAVAILABLE');
});

test('GET ai-recommendation 404 khi không có thiết bị', async () => {
  const controller = createAiRecommendationController({ findDevice: async () => null });
  const res = fakeRes();
  await controller.getRecommendation({ params: { id: 'x' } }, res);
  assert.equal(res.statusCode, 404);
});

test('schedule-stop kiểm tra số phút, trạng thái online và gọi hẹn giờ', async () => {
  const calls = [];
  const controller = createAiRecommendationController({
    findDevice: async (id) => (id === 'off' ? device({ online: false }) : device()),
    scheduleStop: (id, minutes) => { calls.push([id, minutes]); return new Date(NOW + minutes * MIN); },
  });
  for (const bad of [0, 31, 2.5, '5', undefined]) {
    const res = fakeRes();
    await controller.scheduleStop({ params: { id: 'dev1' }, body: { minutes: bad } }, res);
    assert.equal(res.statusCode, 400, `minutes=${bad}`);
  }
  const offline = fakeRes();
  await controller.scheduleStop({ params: { id: 'off' }, body: { minutes: 5 } }, offline);
  assert.equal(offline.statusCode, 409);
  const ok = fakeRes();
  await controller.scheduleStop({ params: { id: 'dev1' }, body: { minutes: 5 } }, ok);
  assert.equal(ok.statusCode, 202);
  assert.deepEqual(calls, [['dev1', 5]]);
});

test('hằng số mặc định hợp lệ', () => {
  assert.ok(constants.DEFAULT_RISE_PER_MIN > 0);
});
