const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createWeatherService,
  WeatherServiceError,
} = require('../src/services/weatherService');

const HOUR_SECONDS = 3600;
const BASE_NOW_MS = 1_700_000_123_000;

function forecastPayload(nowMs = BASE_NOW_MS, overrides = {}) {
  const nowSeconds = Math.floor(nowMs / 1000);
  const start = Math.floor(nowSeconds / HOUR_SECONDS) * HOUR_SECONDS;
  const time = Array.from({ length: 25 }, (_, index) => start + index * HOUR_SECONDS);
  const values = (value) => time.map((_, index) => (
    typeof value === 'function' ? value(index) : value
  ));

  return {
    timezone: 'Asia/Bangkok',
    hourly: {
      time,
      temperature_2m: values((index) => 25 + index / 10),
      precipitation_probability: values(40),
      rain: values(0.2),
      showers: values(0.3),
      ...overrides,
    },
  };
}

function jsonResponse(payload, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    json: async () => payload,
  };
}

test('goi dung Open-Meteo va chuan hoa 24 khoang gio tuong lai', async () => {
  let requestedUrl;
  const fetchMock = async (url) => {
    requestedUrl = new URL(url);
    return jsonResponse(forecastPayload());
  };
  const service = createWeatherService({ fetchImpl: fetchMock, now: () => BASE_NOW_MS });

  const result = await service.get24HourForecast({ latitude: 10.7769, longitude: 106.7009 });

  assert.equal(requestedUrl.origin + requestedUrl.pathname, 'https://api.open-meteo.com/v1/forecast');
  assert.equal(requestedUrl.searchParams.get('hourly'), 'temperature_2m,precipitation_probability,rain,showers');
  assert.equal(requestedUrl.searchParams.get('timeformat'), 'unixtime');
  assert.equal(requestedUrl.searchParams.get('timezone'), 'Asia/Bangkok');
  assert.equal(requestedUrl.searchParams.get('forecast_hours'), '25');
  assert.equal(result.hourly.length, 24);
  assert.equal(result.hourly[0].precipitation, 0.5);
  assert.equal(
    result.hourly[0].precipitationIntervalEnd - result.hourly[0].precipitationIntervalStart,
    HOUR_SECONDS
  );
  assert.equal(result.hourly[0].precipitationIntervalEnd, result.hourly[0].time);
  assert.ok(result.hourly[0].time > Math.floor(BASE_NOW_MS / 1000));
});

test('xu ly null va chi cong cac thanh phan mua hop le', async () => {
  const payload = forecastPayload(BASE_NOW_MS, {
    temperature_2m: Array(25).fill(null),
    precipitation_probability: Array(25).fill(null),
    rain: Array(25).fill(null),
    showers: Array(25).fill(0.4),
  });
  const service = createWeatherService({
    fetchImpl: async () => jsonResponse(payload),
    now: () => BASE_NOW_MS,
  });

  const result = await service.get24HourForecast({ latitude: '10.7769', longitude: '106.7009' });

  assert.equal(result.hourly[0].temperature, null);
  assert.equal(result.hourly[0].precipitationProbability, null);
  assert.equal(result.hourly[0].rain, null);
  assert.equal(result.hourly[0].showers, 0.4);
  assert.equal(result.hourly[0].precipitation, 0.4);
});

test('cache theo toa do trong 30 phut va het han dung luc', async () => {
  let currentTime = BASE_NOW_MS;
  let calls = 0;
  const service = createWeatherService({
    fetchImpl: async () => {
      calls += 1;
      return jsonResponse(forecastPayload(currentTime));
    },
    now: () => currentTime,
  });

  await service.get24HourForecast({ latitude: 10, longitude: 106 });
  currentTime += 29 * 60 * 1000;
  await service.get24HourForecast({ latitude: 10, longitude: 106 });
  assert.equal(calls, 1);

  // Đổi tọa độ dùng cache key khác dù cache cũ chưa hết hạn.
  await service.get24HourForecast({ latitude: 11, longitude: 106 });
  assert.equal(calls, 2);

  currentTime += 61 * 1000;
  await service.get24HourForecast({ latitude: 10, longitude: 106 });
  assert.equal(calls, 3);
});

test('dung chung mot request khi nhieu loi goi cung toa do dang cho', async () => {
  let calls = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const service = createWeatherService({
    fetchImpl: async () => {
      calls += 1;
      await gate;
      return jsonResponse(forecastPayload());
    },
    now: () => BASE_NOW_MS,
  });

  const first = service.get24HourForecast({ latitude: 10, longitude: 106 });
  const second = service.get24HourForecast({ latitude: 10.0000001, longitude: 106 });
  release();
  const [left, right] = await Promise.all([first, second]);

  assert.equal(calls, 1);
  assert.strictEqual(left, right);
});

test('abort request khi qua timeout', async () => {
  const fetchMock = (_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => {
      const error = new Error('aborted');
      error.name = 'AbortError';
      reject(error);
    });
  });
  const service = createWeatherService({
    fetchImpl: fetchMock,
    now: () => BASE_NOW_MS,
    timeoutMs: 10,
  });

  await assert.rejects(
    service.get24HourForecast({ latitude: 10, longitude: 106 }),
    (error) => error instanceof WeatherServiceError && error.code === 'WEATHER_TIMEOUT'
  );
});

test('timeout bao phu ca thoi gian doc response body', async () => {
  const fetchMock = async (_url, { signal }) => ({
    ok: true,
    status: 200,
    json: () => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => {
        const error = new Error('body aborted');
        error.name = 'AbortError';
        reject(error);
      });
    }),
  });
  const service = createWeatherService({
    fetchImpl: fetchMock,
    now: () => BASE_NOW_MS,
    timeoutMs: 10,
  });

  await assert.rejects(
    service.get24HourForecast({ latitude: 10, longitude: 106 }),
    (error) => error.code === 'WEATHER_TIMEOUT'
  );
});

test('phan biet HTTP error va loi ket noi', async (t) => {
  await t.test('HTTP error', async () => {
    const service = createWeatherService({
      fetchImpl: async () => jsonResponse({}, { ok: false, status: 503 }),
      now: () => BASE_NOW_MS,
    });
    await assert.rejects(
      service.get24HourForecast({ latitude: 10, longitude: 106 }),
      (error) => error.code === 'WEATHER_HTTP_ERROR' && error.status === 503
    );
  });

  await t.test('network error', async () => {
    const service = createWeatherService({
      fetchImpl: async () => { throw new TypeError('offline'); },
      now: () => BASE_NOW_MS,
    });
    await assert.rejects(
      service.get24HourForecast({ latitude: 10, longitude: 106 }),
      (error) => error.code === 'WEATHER_NETWORK_ERROR'
    );
  });
});

test('tu choi response thieu mang, lech do dai hoac du lieu qua cu', async (t) => {
  await t.test('thieu hourly', async () => {
    const service = createWeatherService({
      fetchImpl: async () => jsonResponse({}),
      now: () => BASE_NOW_MS,
    });
    await assert.rejects(
      service.get24HourForecast({ latitude: 10, longitude: 106 }),
      (error) => error.code === 'WEATHER_INVALID_RESPONSE'
    );
  });

  await t.test('mang lech do dai', async () => {
    const payload = forecastPayload();
    payload.hourly.rain.pop();
    const service = createWeatherService({
      fetchImpl: async () => jsonResponse(payload),
      now: () => BASE_NOW_MS,
    });
    await assert.rejects(
      service.get24HourForecast({ latitude: 10, longitude: 106 }),
      (error) => error.code === 'WEATHER_INVALID_RESPONSE'
    );
  });

  await t.test('du lieu qua cu', async () => {
    const payload = forecastPayload();
    payload.hourly.time = payload.hourly.time.map((time) => time - 48 * HOUR_SECONDS);
    const service = createWeatherService({
      fetchImpl: async () => jsonResponse(payload),
      now: () => BASE_NOW_MS,
    });
    await assert.rejects(
      service.get24HourForecast({ latitude: 10, longitude: 106 }),
      (error) => error.code === 'WEATHER_STALE_DATA'
    );
  });
});

test('tu choi toa do thieu hoac vuot pham vi truoc khi goi fetch', async () => {
  let calls = 0;
  const service = createWeatherService({
    fetchImpl: async () => {
      calls += 1;
      return jsonResponse(forecastPayload());
    },
  });

  await assert.rejects(
    service.get24HourForecast({ latitude: 91, longitude: 106 }),
    (error) => error.code === 'WEATHER_INVALID_COORDINATES'
  );
  await assert.rejects(
    service.get24HourForecast({ longitude: 106 }),
    (error) => error.code === 'WEATHER_INVALID_COORDINATES'
  );
  assert.equal(calls, 0);
});
