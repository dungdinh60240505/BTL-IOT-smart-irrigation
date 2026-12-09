const OPEN_METEO_URL = 'https://api.open-meteo.com/v1/forecast';
const TIMEZONE = 'Asia/Bangkok';
const FORECAST_HOURS = 24;
const REQUEST_HOURS = FORECAST_HOURS + 1;
const HOUR_SECONDS = 60 * 60;
const CACHE_TTL_MS = 30 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 5 * 1000;
const HOURLY_FIELDS = [
  'temperature_2m',
  'precipitation_probability',
  'rain',
  'showers',
];

class WeatherServiceError extends Error {
  constructor(code, message, options = {}) {
    super(message, options);
    this.name = 'WeatherServiceError';
    this.code = code;
    if (options.status !== undefined) this.status = options.status;
  }
}

function createWeatherService({
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  timeoutMs = REQUEST_TIMEOUT_MS,
  cacheTtlMs = CACHE_TTL_MS,
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new TypeError('fetch khong kha dung trong moi truong hien tai');
  }

  const cache = new Map();
  const inFlight = new Map();

  //validate toạ độ, trả về kqua từ cache (nếu còn hạn), 
  //gộp các request trùng toạ độ, 
  // fetchAndNormalize() trả về dữ liệu forecast
  function get24HourForecast(deviceConfig) {
    let coordinates;
    try {
      coordinates = normalizeCoordinates(deviceConfig);
    } catch (error) {
      return Promise.reject(error);
    }
    const { latitude, longitude, cacheKey } = coordinates;
    const currentTime = now();
    const cached = cache.get(cacheKey);

    if (cached && cached.expiresAt > currentTime) {
      return Promise.resolve(cached.value);
    }
    if (cached) cache.delete(cacheKey);

    const pending = inFlight.get(cacheKey);
    if (pending) return pending;

    const request = fetchAndNormalize(latitude, longitude)
      .then((forecast) => {
        cache.set(cacheKey, {
          value: forecast,
          expiresAt: now() + cacheTtlMs,
        });
        return forecast;
      })
      .finally(() => {
        if (inFlight.get(cacheKey) === request) inFlight.delete(cacheKey);
      });

    inFlight.set(cacheKey, request);
    return request;
  }

  // requestPayload(), giới hạn timeout (5s), chuẩn hoá lỗi, chuẩn hoá dữ liệu normalizeForecast()
  async function fetchAndNormalize(latitude, longitude) {
    const controller = new AbortController();
    let timeout;
    const timeoutPromise = new Promise((_, reject) => {
      timeout = setTimeout(() => {
        controller.abort();
        reject(new WeatherServiceError(
          'WEATHER_TIMEOUT',
          `Open-Meteo khong phan hoi trong ${timeoutMs}ms`
        ));
      }, timeoutMs);
    });

    const requestPromise = requestPayload(latitude, longitude, controller.signal);
    let payload;
    try {
      payload = await Promise.race([requestPromise, timeoutPromise]);
    } catch (error) {
      if (error instanceof WeatherServiceError) throw error;
      if (controller.signal.aborted || error?.name === 'AbortError') {
        throw new WeatherServiceError(
          'WEATHER_TIMEOUT',
          `Open-Meteo khong phan hoi trong ${timeoutMs}ms`,
          { cause: error }
        );
      }
      throw new WeatherServiceError(
        'WEATHER_NETWORK_ERROR',
        'Khong the ket noi Open-Meteo',
        { cause: error }
      );
    } finally {
      clearTimeout(timeout);
    }

    return normalizeForecast(payload, {
      latitude,
      longitude,
      nowMs: now(),
    });
  }

  // GET Open-Meteo API
  async function requestPayload(latitude, longitude, signal) {
    const response = await fetchImpl(buildForecastUrl(latitude, longitude), {
      signal,
      headers: { Accept: 'application/json' },
    });

    if (!response || typeof response.ok !== 'boolean') {
      throw new WeatherServiceError(
        'WEATHER_INVALID_RESPONSE',
        'Open-Meteo tra ve response khong hop le'
      );
    }
    if (!response.ok) {
      throw new WeatherServiceError(
        'WEATHER_HTTP_ERROR',
        `Open-Meteo tra ve HTTP ${response.status}`,
        { status: response.status }
      );
    }

    try {
      return await response.json();
    } catch (error) {
      if (signal.aborted || error?.name === 'AbortError') throw error;
      throw new WeatherServiceError(
        'WEATHER_INVALID_RESPONSE',
        'Open-Meteo tra ve JSON khong hop le',
        { cause: error }
      );
    }
  }

  function clearCache() {
    cache.clear();
    inFlight.clear();
  }

  return {
    get24HourForecast,
    clearCache,
  };
}

//tạo URL get API Open-Meteo từ timezone, timeformat, hourly, forecast_hours
function buildForecastUrl(latitude, longitude) {
  const url = new URL(OPEN_METEO_URL);
  url.searchParams.set('latitude', String(latitude));
  url.searchParams.set('longitude', String(longitude));
  url.searchParams.set('hourly', HOURLY_FIELDS.join(','));
  url.searchParams.set('timeformat', 'unixtime');
  url.searchParams.set('timezone', TIMEZONE);
  // Mốc mưa tại T là tổng/xác suất của [T-1h, T), nên cần thêm một mốc
  // để bỏ khoảng đã kết thúc và vẫn giữ đủ 24 khoảng giờ tương lai.
  url.searchParams.set('forecast_hours', String(REQUEST_HOURS));
  return url.toString();
}
//làm tròn latitude/longtitude 6 chữ số thập phân, tạo cacheKey
function normalizeCoordinates(deviceConfig) {
  if (!deviceConfig || typeof deviceConfig !== 'object') {
    throw new WeatherServiceError(
      'WEATHER_INVALID_COORDINATES',
      'Can cau hinh thiet bi gom latitude va longitude'
    );
  }

  const latitude = parseCoordinate(deviceConfig.latitude, 'latitude', -90, 90);
  const longitude = parseCoordinate(deviceConfig.longitude, 'longitude', -180, 180);
  const normalizedLatitude = Number(latitude.toFixed(6));
  const normalizedLongitude = Number(longitude.toFixed(6));

  return {
    latitude: normalizedLatitude,
    longitude: normalizedLongitude,
    cacheKey: `${normalizedLatitude},${normalizedLongitude}`,
  };
}

// ép kiểu, kiểm tra toạ độ trong khoảng vĩ độ (-90 90), kinh độ (-180 180)
function parseCoordinate(value, field, min, max) {
  if (value === '' || value === null || value === undefined) {
    throw new WeatherServiceError(
      'WEATHER_INVALID_COORDINATES',
      `${field} khong hop le`
    );
  }
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) {
    throw new WeatherServiceError(
      'WEATHER_INVALID_COORDINATES',
      `${field} phai nam trong khoang ${min}..${max}`
    );
  }
  return number;
}

//tính lượng mưa, xác suất mưa trong các giờ tới và gắn vào mảng, đóng băng kết quả
function normalizeForecast(payload, { latitude, longitude, nowMs }) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw invalidData('Open-Meteo thieu payload du bao');
  }

  const hourly = payload.hourly;
  if (!hourly || typeof hourly !== 'object') {
    throw invalidData('Open-Meteo thieu hourly');
  }

  const arrays = {
    time: hourly.time,
    temperature: hourly.temperature_2m,
    probability: hourly.precipitation_probability,
    rain: hourly.rain,
    showers: hourly.showers,
  };
  const length = Array.isArray(arrays.time) ? arrays.time.length : 0;

  if (!length || Object.values(arrays).some((values) => !Array.isArray(values))) {
    throw invalidData('Open-Meteo thieu mang hourly bat buoc');
  }
  if (Object.values(arrays).some((values) => values.length !== length)) {
    throw invalidData('Cac mang hourly cua Open-Meteo khong cung do dai');
  }

  const nowSeconds = Math.floor(nowMs / 1000);
  const horizonSeconds = nowSeconds + FORECAST_HOURS * HOUR_SECONDS;
  const points = [];

  for (let index = 0; index < length; index += 1) {
    const time = arrays.time[index];
    if (!Number.isInteger(time) || time <= nowSeconds || time > horizonSeconds) continue;

    const rain = nonNegativeNumberOrNull(arrays.rain[index]);
    const showers = nonNegativeNumberOrNull(arrays.showers[index]);
    const precipitation = rain === null && showers === null
      ? null
      : (rain ?? 0) + (showers ?? 0);

    points.push({
      time,
      temperature: finiteNumberOrNull(arrays.temperature[index]),
      precipitationProbability: percentageOrNull(arrays.probability[index]),
      rain,
      showers,
      precipitation,
      // rain/showers/probability tai T mo ta tong/xac suat cua [T-1h, T).
      precipitationIntervalStart: time - HOUR_SECONDS,
      precipitationIntervalEnd: time,
    });
  }

  points.sort((left, right) => left.time - right.time);
  if (points.length < FORECAST_HOURS) {
    throw new WeatherServiceError(
      'WEATHER_STALE_DATA',
      `Du bao khong du ${FORECAST_HOURS} khoang gio tuong lai`
    );
  }

  return deepFreeze({
    latitude,
    longitude,
    timezone: TIMEZONE,
    fetchedAt: Math.floor(nowMs / 1000),
    units: {
      temperature: '°C',
      precipitationProbability: '%',
      rain: 'mm',
      showers: 'mm',
      precipitation: 'mm',
      time: 'unixtime',
    },
    hourly: points.slice(0, FORECAST_HOURS),
  });
}

//các hàm chuẩn hoá khác
function finiteNumberOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function nonNegativeNumberOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

function percentageOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100
    ? value
    : null;
}

function invalidData(message) {
  return new WeatherServiceError('WEATHER_INVALID_RESPONSE', message);
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child);
  return value;
}

const defaultService = createWeatherService();

module.exports = {
  get24HourForecast: defaultService.get24HourForecast,
  clearWeatherCache: defaultService.clearCache,
  createWeatherService,
  WeatherServiceError,
  constants: Object.freeze({
    OPEN_METEO_URL,
    TIMEZONE,
    FORECAST_HOURS,
    CACHE_TTL_MS,
    REQUEST_TIMEOUT_MS,
  }),
};
