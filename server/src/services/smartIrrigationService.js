const ACTIONS = Object.freeze({ WATER: 'WATER', DELAY: 'DELAY', SKIP: 'SKIP', CONTINUE: 'CONTINUE', STOP: 'STOP' });
const SESSION_STATES = Object.freeze({
  IDLE: 'IDLE', DEFERRED: 'DEFERRED', WATERING: 'WATERING', COOLDOWN: 'COOLDOWN', ERROR: 'ERROR', FAULT: 'FAULT'
});
const PERSISTED_DECISIONS = Object.freeze({
  WATER: 'WATER', DELAY: 'DEFER', SKIP: 'SKIP', CONTINUE: 'WATER', STOP: 'STOP'
});
const TELEMETRY_MAX_AGE_MS = 120000;
const TELEMETRY_FUTURE_TOLERANCE_MS = 300000;
const DEFER_RECHECK_MS = 1800000;
const RESTART_COOLDOWN_MS = 900000;

// Pure function: không đọc DB, gọi Weather API hay gửi MQTT.
function decideSmartIrrigation(input = {}) {
  const now = toDate(input.now) || new Date();
  const nowMs = now.getTime();
  const normalized = normalizeConfig(input.config);
  const session = normalizeSession(input);
  const pumpState = input.pumpState === 'ON' ? 'ON' : 'OFF';
  const autoWatering = session.state === SESSION_STATES.WATERING;

  if (!normalized.valid) return result(ACTIONS.SKIP, 'INVALID_CONFIG', normalized.reason, { sessionState: session.state });
  const config = normalized.value;
  if (input.userStopRequested === true && autoWatering) {
    return result(ACTIONS.STOP, 'USER_STOP_REQUESTED', 'Người dùng yêu cầu dừng phiên tưới tự động.');
  }
  if (!config.weatherEnabled) {
    return result(ACTIONS.SKIP, 'WEATHER_IRRIGATION_DISABLED', 'Chế độ tưới theo thời tiết đang tắt; không can thiệp máy bơm.', {
      sessionState: session.state
    });
  }

  if (session.state === SESSION_STATES.COOLDOWN && !session.cooldownUntil) {
    return result(ACTIONS.SKIP, 'COOLDOWN_TIME_MISSING', 'Trạng thái cooldown thiếu thời điểm kết thúc.', {
      sessionState: SESSION_STATES.ERROR
    });
  }
  if (session.state === SESSION_STATES.COOLDOWN) {
    if (nowMs < session.cooldownUntil.getTime()) {
      return result(ACTIONS.SKIP, 'RESTART_COOLDOWN_ACTIVE', 'Đang trong thời gian chờ sau phiên tưới tối đa.', {
        sessionState: SESSION_STATES.COOLDOWN, reevaluateAt: session.cooldownUntil, cooldownUntil: session.cooldownUntil
      });
    }
    session.state = SESSION_STATES.IDLE;
    session.cooldownUntil = null;
  }

  if (input.online !== true) return unsafe(autoWatering, pumpState, 'DEVICE_OFFLINE', 'Thiết bị đang offline.');
  const telemetryError = validateTelemetry(input, nowMs);
  if (telemetryError) return unsafe(autoWatering, pumpState, telemetryError.code, telemetryError.reason);

  const soil = input.soil_humidity;
  const water = input.water_level;
  if (water < config.waterMin) {
    return result(autoWatering && pumpState === 'ON' ? ACTIONS.STOP : ACTIONS.SKIP,
      'WATER_LEVEL_LOW', `Mực nước ${water}% thấp hơn ngưỡng ${config.waterMin}%.`);
  }

  if (autoWatering) {
    if (pumpState !== 'ON') return result(ACTIONS.STOP, 'PUMP_NOT_RUNNING', 'Phiên tưới tự động đang mở nhưng máy bơm đã tắt.');
    if (soil >= config.soilMax) return result(ACTIONS.STOP, 'SOIL_TARGET_REACHED', `Độ ẩm đất đã đạt ngưỡng dừng ${config.soilMax}%.`);
    if (!session.wateringStartedAt) return result(ACTIONS.STOP, 'WATERING_START_MISSING', 'Thiếu thời điểm bắt đầu phiên tưới tự động.');
    if (nowMs - session.wateringStartedAt.getTime() >= config.maxWateringMs) {
      const cooldownUntil = new Date(session.wateringStartedAt.getTime() + config.maxWateringMs + RESTART_COOLDOWN_MS);
      return result(ACTIONS.STOP, 'MAX_WATERING_TIME_REACHED', 'Đã đạt thời gian tưới tự động tối đa.', {
        sessionState: SESSION_STATES.COOLDOWN, reevaluateAt: cooldownUntil, cooldownUntil
      });
    }
    return result(ACTIONS.CONTINUE, 'AUTO_WATERING_IN_PROGRESS', 'Phiên tưới vẫn nằm trong giới hạn an toàn.', {
      sessionState: SESSION_STATES.WATERING, wateringStartedAt: session.wateringStartedAt
    });
  }

  if (pumpState === 'ON') return result(ACTIONS.SKIP, 'MANUAL_PUMP_ACTIVE', 'Máy bơm đang bật ngoài phiên tưới tự động.', { sessionState: session.state });
  if (soil >= config.soilMin) return result(ACTIONS.SKIP, 'SOIL_MOISTURE_SUFFICIENT', `Độ ẩm đất đã đạt ngưỡng tối thiểu ${config.soilMin}%.`);
  if (soil < config.criticalSoil) return startWatering('CRITICAL_SOIL_DRY', `Độ ẩm đất ${soil}% dưới ngưỡng cực khô ${config.criticalSoil}%.`, now);

  if (session.state === SESSION_STATES.DEFERRED && !session.deferStartedAt) {
    return result(ACTIONS.SKIP, 'DEFER_START_MISSING', 'Trạng thái hoãn thiếu thời điểm bắt đầu.', {
      sessionState: SESSION_STATES.ERROR
    });
  }
  if (session.state === SESSION_STATES.DEFERRED && session.deferStartedAt &&
      nowMs - session.deferStartedAt.getTime() >= config.maxDeferMs) {
    return startWatering('MAX_DEFER_TIME_REACHED', 'Đã đạt thời gian hoãn tối đa trong khi đất vẫn khô.', now);
  }

  const forecast = selectForecast(input.forecast, nowMs, config.forecastHours);
  if (!forecast.valid) {
    return startWatering('WEATHER_UNAVAILABLE_FALLBACK', 'Không có dự báo hợp lệ; tưới dự phòng theo độ ẩm đất.', now, forecast.summary);
  }
  const matchingHour = forecast.hours.find((hour) =>
    hour.precipitationProbability >= config.rainProbabilityThreshold && hour.precipitation >= config.rainAmountThreshold);
  if (matchingHour) {
    const deferStartedAt = session.state === SESSION_STATES.DEFERRED && session.deferStartedAt ? session.deferStartedAt : now;
    return result(ACTIONS.DELAY, 'RAIN_EXPECTED', 'Cùng một khung giờ đạt cả ngưỡng xác suất và lượng mưa.', {
      forecastUsed: { ...forecast.summary, matchingHour }, sessionState: SESSION_STATES.DEFERRED,
      deferStartedAt, reevaluateAt: nextDeferCheck(deferStartedAt, nowMs)
    });
  }
  return startWatering(session.state === SESSION_STATES.DEFERRED ? 'RAIN_NO_LONGER_EXPECTED' : 'NO_SIGNIFICANT_RAIN_EXPECTED',
    'Không có khung giờ đạt đồng thời các ngưỡng mưa; bắt đầu tưới.', now, forecast.summary);
}

function startWatering(reasonCode, reason, now, forecastUsed = null) {
  return result(ACTIONS.WATER, reasonCode, reason, {
    forecastUsed, sessionState: SESSION_STATES.WATERING, wateringStartedAt: now
  });
}

function normalizeConfig(config) {
  if (!config || typeof config !== 'object') return { valid: false, reason: 'Thiếu cấu hình thiết bị.' };
  const value = {
    weatherEnabled: config.weather_irrigation_enabled === true,
    soilMin: config.safe_min_soil_humidity, soilMax: config.safe_max_soil_humidity,
    waterMin: config.safe_min_water_level, criticalSoil: config.critical_soil_threshold,
    rainProbabilityThreshold: config.rain_probability_threshold, rainAmountThreshold: config.rain_amount_threshold,
    forecastHours: config.forecast_hours, maxDeferMs: config.max_defer_minutes * 60000,
    maxWateringMs: config.max_watering_seconds * 1000
  };
  const numbers = [value.soilMin, value.soilMax, value.waterMin, value.criticalSoil,
    value.rainProbabilityThreshold, value.rainAmountThreshold, value.maxDeferMs, value.maxWateringMs];
  if (!numbers.every(Number.isFinite) || !Number.isInteger(value.forecastHours) || value.forecastHours < 1 || value.forecastHours > 24) {
    return { valid: false, reason: 'Cấu hình ngưỡng hoặc thời lượng không hợp lệ.' };
  }
  if (![value.criticalSoil, value.soilMin, value.soilMax, value.waterMin].every(isPercentage) ||
      value.criticalSoil > value.soilMin || value.soilMin > value.soilMax ||
      !isPercentage(value.rainProbabilityThreshold) || value.rainAmountThreshold < 0 || value.maxDeferMs <= 0 || value.maxWateringMs <= 0) {
    return { valid: false, reason: 'Quan hệ ngưỡng hoặc thời lượng không hợp lệ.' };
  }
  return { valid: true, value };
}

function validateTelemetry(input, nowMs) {
  if (!isPercentage(input.soil_humidity) || !isPercentage(input.water_level)) {
    return { code: 'TELEMETRY_INVALID', reason: 'Thiếu hoặc sai dữ liệu độ ẩm đất/mực nước.' };
  }
  const telemetryAt = toDate(input.telemetryAt);
  if (!telemetryAt) return { code: 'TELEMETRY_TIME_MISSING', reason: 'Thiếu thời điểm telemetry.' };
  const age = nowMs - telemetryAt.getTime();
  if (age > TELEMETRY_MAX_AGE_MS) return { code: 'TELEMETRY_STALE', reason: 'Telemetry đã quá cũ.' };
  if (age < -TELEMETRY_FUTURE_TOLERANCE_MS) return { code: 'TELEMETRY_TIME_INVALID', reason: 'Telemetry nằm quá xa trong tương lai.' };
  return null;
}

function normalizeSession(input) {
  const raw = input.session && typeof input.session === 'object' ? input.session : {};
  const state = raw.state || raw.weatherIrrigationState || input.sessionState;
  return {
    state: Object.values(SESSION_STATES).includes(state) ? state : SESSION_STATES.IDLE,
    deferStartedAt: toDate(raw.deferStartedAt || raw.weatherDeferStartedAt || input.deferStartedAt),
    wateringStartedAt: toDate(raw.wateringStartedAt || raw.weatherWateringStartedAt || input.wateringStartedAt),
    cooldownUntil: toDate(raw.cooldownUntil || raw.weatherCooldownUntil || input.cooldownUntil)
  };
}

function selectForecast(forecast, nowMs, forecastHours) {
  const rawHours = Array.isArray(forecast) ? forecast : forecast?.hourly;
  const errorCode = forecast?.error?.code || forecast?.errorCode;
  if (!Array.isArray(rawHours)) return unavailableForecast(errorCode || 'FORECAST_MISSING');
  const nowSeconds = Math.floor(nowMs / 1000);
  const horizon = nowSeconds + forecastHours * 3600;
  const hours = rawHours.flatMap((hour) => {
    const precipitation = forecastPrecipitation(hour || {});
    if (!Number.isInteger(hour?.time) || hour.time <= nowSeconds || hour.time > horizon ||
        !isPercentage(hour.precipitationProbability) || precipitation === null) return [];
    return [{ time: hour.time, precipitationProbability: hour.precipitationProbability, precipitation }];
  }).sort((a, b) => a.time - b.time);
  if (!hours.length) return unavailableForecast(errorCode || 'FORECAST_INVALID_OR_STALE');
  return { valid: true, hours, summary: { status: 'VALID', hours } };
}

function forecastPrecipitation(hour) {
  if (isNonNegative(hour.precipitation)) return hour.precipitation;
  const rain = isNonNegative(hour.rain) ? hour.rain : null;
  const showers = isNonNegative(hour.showers) ? hour.showers : null;
  return rain === null && showers === null ? null : (rain || 0) + (showers || 0);
}
function unavailableForecast(errorCode) {
  return { valid: false, hours: [], summary: { status: 'UNAVAILABLE', errorCode, hours: [] } };
}
function nextDeferCheck(start, nowMs) {
  const intervals = Math.floor(Math.max(0, nowMs - start.getTime()) / DEFER_RECHECK_MS);
  return new Date(start.getTime() + (intervals + 1) * DEFER_RECHECK_MS);
}
function unsafe(autoWatering, pumpState, reasonCode, reason) {
  return result(autoWatering && pumpState === 'ON' ? ACTIONS.STOP : ACTIONS.SKIP, reasonCode, reason);
}
function result(action, reasonCode, reason, extras = {}) {
  return {
    action, decision: mapActionToDecision(action), reasonCode, reason,
    forecastUsed: extras.forecastUsed || null, reevaluateAt: extras.reevaluateAt || null,
    sessionState: extras.sessionState || SESSION_STATES.IDLE, deferStartedAt: extras.deferStartedAt || null,
    wateringStartedAt: extras.wateringStartedAt || null, cooldownUntil: extras.cooldownUntil || null
  };
}
function toDate(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : new Date(value);
  if (typeof value === 'number' && Number.isFinite(value)) value = value < 1e12 ? value * 1000 : value;
  if ((typeof value === 'number' && Number.isFinite(value)) || (typeof value === 'string' && value.trim())) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}
function isPercentage(value) { return Number.isFinite(value) && value >= 0 && value <= 100; }
function isNonNegative(value) { return Number.isFinite(value) && value >= 0; }
function mapActionToDecision(action) {
  const decision = PERSISTED_DECISIONS[action];
  if (!decision) throw new TypeError(`Unsupported smart irrigation action: ${action}`);
  return decision;
}

module.exports = {
  decideSmartIrrigation, evaluateSmartIrrigation: decideSmartIrrigation,
  mapActionToDecision, ACTIONS, SESSION_STATES, PERSISTED_DECISIONS,
  constants: Object.freeze({ TELEMETRY_MAX_AGE_MS, DEFER_RECHECK_MS, RESTART_COOLDOWN_MS })
};
