const Device = require('../models/Device');
const Attribute = require('../models/Attribute');
const IrrigationDecision = require('../models/IrrigationDecision');
const { get24HourForecast, WeatherServiceError } = require('../services/weatherService');
const {
  IRRIGATION_MODES,
  modeFromEnabled,
  enabledFromMode,
  validateAttributeCandidate,
} = require('../services/attributeConfig');
const { applyAttributeUpdates } = require('../services/attributeUpdateService');

const WEATHER_CONFIG_FIELDS = Object.freeze([
  'weather_irrigation_enabled',
  'latitude',
  'longitude',
  'rain_probability_threshold',
  'rain_amount_threshold',
  'forecast_hours',
  'critical_soil_threshold',
  'max_defer_minutes',
  'max_watering_seconds',
  'safe_min_soil_humidity',
  'safe_max_soil_humidity',
  'safe_min_water_level',
]);

const ALLOWED_REQUEST_FIELDS = new Set([...WEATHER_CONFIG_FIELDS, 'mode']);
const BOOLEAN_FIELDS = new Set(['weather_irrigation_enabled']);
const INTEGER_FIELDS = new Set(['forecast_hours', 'max_defer_minutes', 'max_watering_seconds']);

function createWeatherIrrigationController(overrides = {}) {
  const deps = {
    findDevice: (id) => Device.findById(id),
    findAttributes: (deviceId) => Attribute.findOne({ deviceId }),
    applyConfigUpdate: applyAttributeUpdates,
    getForecast: get24HourForecast,
    countDecisions: (deviceId) => IrrigationDecision.countDocuments({ deviceId }),
    listDecisions: (deviceId, skip, limit) => IrrigationDecision.find({ deviceId })
      .sort({ decidedAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    ...overrides,
  };

  async function getWeather(req, res) {
    const context = await getDeviceConfig(req.params.id, deps);
    if (!context) return res.status(404).json({ error: 'Khong tim thay thiet bi' });
    try {
      const forecast = await deps.getForecast(context.attributes);
      return res.json({
        deviceId: String(context.device._id),
        source: 'open-meteo',
        status: 'AVAILABLE',
        updatedAt: new Date(forecast.fetchedAt * 1000),
        timezone: forecast.timezone,
        coordinates: { latitude: forecast.latitude, longitude: forecast.longitude },
        units: forecast.units,
        forecastHours: context.attributes.forecast_hours,
        forecast: forecast.hourly.slice(0, context.attributes.forecast_hours),
      });
    } catch (error) {
      const status = weatherErrorStatus(error);
      return res.status(status).json({
        deviceId: String(context.device._id),
        source: 'open-meteo',
        status: 'UNAVAILABLE',
        updatedAt: null,
        timezone: 'Asia/Bangkok',
        coordinates: {
          latitude: context.attributes.latitude,
          longitude: context.attributes.longitude,
        },
        forecast: [],
        code: error.code || 'WEATHER_ERROR',
        error: error.message,
      });
    }
  }

  async function getWeatherConfig(req, res) {
    const context = await getDeviceConfig(req.params.id, deps);
    if (!context) return res.status(404).json({ error: 'Khong tim thay thiet bi' });
    return res.json(buildConfigResponse(context.device, context.attributes));
  }

  async function updateWeatherConfig(req, res) {
    const device = await deps.findDevice(req.params.id);
    if (!device) return res.status(404).json({ error: 'Khong tim thay thiet bi' });
    const validation = validateWeatherConfigRequest(req.body);
    if (validation.error) return res.status(400).json({ error: validation.error });

    const existing = await deps.findAttributes(device._id);
    const modelError = validateAttributeCandidate(existing, String(device._id), validation.updates);
    if (modelError) return res.status(400).json({ error: modelError });
    const attributes = await deps.applyConfigUpdate(device._id, validation.updates);
    const refreshedDevice = (await deps.findDevice(req.params.id)) || device;
    return res.json(buildConfigResponse(refreshedDevice, attributes));
  }

  async function getIrrigationDecisions(req, res) {
    const device = await deps.findDevice(req.params.id);
    if (!device) return res.status(404).json({ error: 'Khong tim thay thiet bi' });
    const pagination = parsePagination(req.query);
    if (pagination.error) return res.status(400).json({ error: pagination.error });
    const { page, limit } = pagination;
    const skip = (page - 1) * limit;
    const [total, items] = await Promise.all([
      deps.countDecisions(String(device._id)),
      deps.listDecisions(String(device._id), skip, limit),
    ]);
    return res.json({
      deviceId: String(device._id),
      timezone: 'Asia/Bangkok',
      items: items.map(toDecisionResponse),
      pagination: {
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    });
  }

  return { getWeather, getWeatherConfig, updateWeatherConfig, getIrrigationDecisions };
}

function buildConfigResponse(device, attributes) {
  const config = pickWeatherConfig(attributes);
  const mode = modeFromEnabled(config.weather_irrigation_enabled);
  return {
    deviceId: String(device._id),
    mode,
    sessionState: device.weatherIrrigationState || 'IDLE',
    safetyOffRequired: Boolean(device.weatherSafetyOffRequired),
    pendingCommand: device.weatherPendingCommandState
      ? {
          state: device.weatherPendingCommandState,
          source: device.weatherPendingCommandSource || null,
          retryCount: device.weatherPendingRetryCount || 0,
        }
      : null,
    config: {
      mode,
      ...config,
    },
  };
}

async function getDeviceConfig(deviceId, deps) {
  const device = await deps.findDevice(deviceId);
  if (!device) return null;
  const existing = await deps.findAttributes(device._id);
  return {
    device,
    // GET không upsert; dùng default trong bộ nhớ nếu thiết bị chưa có Attribute.
    attributes: existing || new Attribute({ deviceId: String(device._id) }),
  };
}

function validateWeatherConfigRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Body phai la JSON object' };
  }
  const keys = Object.keys(body);
  if (!keys.length) return { error: 'Khong co truong cau hinh can cap nhat' };
  const unknown = keys.filter((field) => !ALLOWED_REQUEST_FIELDS.has(field));
  if (unknown.length) return { error: `Truong khong duoc phep: ${unknown.join(', ')}` };

  const updates = {};
  let mappedModeEnabled;
  if (Object.prototype.hasOwnProperty.call(body, 'mode')) {
    mappedModeEnabled = enabledFromMode(body.mode);
    if (mappedModeEnabled === undefined) {
      return { error: `mode phai la ${IRRIGATION_MODES.MANUAL} hoac ${IRRIGATION_MODES.AUTO_WEATHER}` };
    }
  }

  for (const field of keys) {
    if (field === 'mode') continue;
    const value = body[field];
    if (BOOLEAN_FIELDS.has(field)) {
      if (typeof value !== 'boolean') return { error: `${field} phai la Boolean` };
    } else {
      if (typeof value !== 'number' || !Number.isFinite(value)) return { error: `${field} phai la so hop le` };
      if (INTEGER_FIELDS.has(field) && !Number.isInteger(value)) return { error: `${field} phai la so nguyen` };
    }
    updates[field] = value;
  }

  if (mappedModeEnabled !== undefined) {
    if (updates.weather_irrigation_enabled !== undefined && updates.weather_irrigation_enabled !== mappedModeEnabled) {
      return { error: 'mode va weather_irrigation_enabled mau thuan nhau' };
    }
    updates.weather_irrigation_enabled = mappedModeEnabled;
  }

  return { updates };
}

function pickWeatherConfig(attributes) {
  const output = {};
  for (const field of WEATHER_CONFIG_FIELDS) output[field] = attributes[field];
  return output;
}

function parsePagination(query = {}) {
  const page = parsePositiveInteger(query.page, 1);
  const limit = parsePositiveInteger(query.limit, 20);
  if (page === null) return { error: 'page phai la so nguyen duong' };
  if (limit === null || limit > 100) return { error: 'limit phai la so nguyen trong khoang 1..100' };
  return { page, limit };
}

function parsePositiveInteger(value, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function weatherErrorStatus(error) {
  if (!(error instanceof WeatherServiceError)) return 503;
  if (error.code === 'WEATHER_INVALID_COORDINATES') return 400;
  if (error.code === 'WEATHER_HTTP_ERROR') return 502;
  return 503;
}

function toDecisionResponse(item) {
  const action = item.action || inferLegacyAction(item);
  return {
    id: item._id ? String(item._id) : undefined,
    deviceId: item.deviceId,
    action,
    decision: item.decision,
    reasonCode: item.reasonCode,
    reasonMessage: item.reasonMessage,
    source: item.source,
    soilHumidity: item.soilHumidity ?? null,
    waterLevel: item.waterLevel ?? null,
    rainProbability: item.rainProbability ?? null,
    forecastRainMm: item.forecastRainMm ?? null,
    forecastAt: item.forecastAt ?? null,
    decidedAt: item.decidedAt,
    reevaluateAt: item.reevaluateAt ?? null,
    commandStatus: item.commandStatus,
    commandState: item.commandState ?? null,
    commandSentAt: item.commandSentAt ?? null,
    commandAcknowledgedAt: item.commandAcknowledgedAt ?? null,
    commandError: item.commandError ?? null,
  };
}

function inferLegacyAction(item) {
  if (item.decision === 'DEFER') return 'DELAY';
  if (item.decision === 'STOP') return 'STOP';
  if (item.decision === 'SKIP') return 'SKIP';
  return item.reasonCode === 'AUTO_WATERING_IN_PROGRESS' ? 'CONTINUE' : 'WATER';
}

const controller = createWeatherIrrigationController();

module.exports = {
  ...controller,
  createWeatherIrrigationController,
  WEATHER_CONFIG_FIELDS,
  validateWeatherConfigRequest,
  parsePagination,
  toDecisionResponse,
};
