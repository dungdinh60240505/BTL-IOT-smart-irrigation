const Device = require('../models/Device');
const Attribute = require('../models/Attribute');
const Telemetry = require('../models/Telemetry');
const { get24HourForecast } = require('../services/weatherService');
const { computeRecommendation, constants } = require('../services/aiRecommendation');
const { scheduleAiPumpStop } = require('../services/aiPumpTimer');
const { sendDeviceCommand } = require('../services/mqttPublisher');
const {
  pauseSmartIrrigationForManualStop,
  registerManualWaterCommand,
  failRegisteredWaterCommand,
} = require('../services/smartIrrigationCoordinator');

const SAMPLE_LOOKBACK_MS = 61 * 60 * 1000;
const MAX_SCHEDULE_MINUTES = 30;

async function stopPumpNow(deviceId) {
  const device = await Device.findById(deviceId);
  if (!device || device.pumpState !== 'ON') return;
  await pauseSmartIrrigationForManualStop(device._id);
  await registerManualWaterCommand(device._id, 'OFF');
  try {
    await sendDeviceCommand(device._id, 'WATER', 'OFF');
  } catch (error) {
    await failRegisteredWaterCommand(device._id, 'OFF');
    throw error;
  }
}

function createAiRecommendationController(overrides = {}) {
  const deps = {
    findDevice: (id) => Device.findById(id),
    findAttributes: (deviceId) => Attribute.findOne({ deviceId: String(deviceId) }),
    latestTelemetry: (deviceId) => Telemetry.findOne({ deviceId: String(deviceId) }).sort({ timestamp: -1 }).lean(),
    recentSamples: (deviceId, since) => Telemetry.find({ deviceId: String(deviceId), timestamp: { $gte: since } })
      .sort({ timestamp: 1 }).limit(5000).select('timestamp soil_humidity').lean(),
    getForecast: get24HourForecast,
    scheduleStop: (deviceId, minutes) => scheduleAiPumpStop(deviceId, minutes, stopPumpNow),
    now: () => Date.now(),
    ...overrides,
  };

  async function getRecommendation(req, res) {
    const device = await deps.findDevice(req.params.id);
    if (!device) return res.status(404).json({ error: 'Khong tim thay thiet bi' });

    const nowMs = deps.now();
    const stored = await deps.findAttributes(device._id);
    const attributes = stored || new Attribute({ deviceId: String(device._id) });

    let weather = { status: 'UNAVAILABLE', hourly: [] };
    try {
      const forecast = await deps.getForecast(attributes);
      weather = { status: 'AVAILABLE', hourly: forecast.hourly };
    } catch (error) {
      weather = { status: 'UNAVAILABLE', hourly: [], code: error.code || 'WEATHER_ERROR' };
    }

    const [latest, samples] = await Promise.all([
      deps.latestTelemetry(device._id),
      deps.recentSamples(device._id, new Date(nowMs - SAMPLE_LOOKBACK_MS)),
    ]);

    const recommendation = computeRecommendation({
      nowMs,
      online: Boolean(device.online),
      pumpOn: device.pumpState === 'ON',
      autoMode: attributes.weather_irrigation_enabled === true,
      latest,
      samples,
      weather,
      thresholds: {
        soilMin: attributes.safe_min_soil_humidity,
        soilMax: attributes.safe_max_soil_humidity,
        waterMin: attributes.safe_min_water_level,
        criticalSoil: attributes.critical_soil_threshold,
        rainProbThreshold: attributes.rain_probability_threshold,
        rainAmountThreshold: attributes.rain_amount_threshold,
        maxWateringSeconds: attributes.max_watering_seconds,
      },
    });
    return res.json({ deviceId: String(device._id), ...recommendation });
  }

  async function scheduleStop(req, res) {
    const device = await deps.findDevice(req.params.id);
    if (!device) return res.status(404).json({ error: 'Khong tim thay thiet bi' });
    const minutes = req.body?.minutes;
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_SCHEDULE_MINUTES) {
      return res.status(400).json({ error: `minutes phai la so nguyen trong khoang 1..${MAX_SCHEDULE_MINUTES}` });
    }
    if (!device.online) return res.status(409).json({ error: 'Thiet bi dang offline, khong hen gio tat bom' });
    const stopAt = deps.scheduleStop(device._id, minutes);
    return res.status(202).json({ scheduled: true, deviceId: String(device._id), minutes, stopAt });
  }

  return { getRecommendation, scheduleStop };
}

module.exports = { createAiRecommendationController, ...createAiRecommendationController(), constants };
