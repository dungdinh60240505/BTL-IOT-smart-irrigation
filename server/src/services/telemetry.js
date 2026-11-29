const Device = require('../models/Device');
const Attribute = require('../models/Attribute');
const Telemetry = require('../models/Telemetry');
const { broadcast } = require('../ws');
const { onPumpState } = require('./watering');
const { evaluateTelemetry } = require('./automation');
const { markDeviceSeen } = require('./presence');
const {
  queueSmartIrrigationEvaluation,
  acknowledgeSmartPumpState,
} = require('./smartIrrigationCoordinator');

const RANGES = {
  temperature: [-10, 60],
  humidity: [0, 100],
  soil_humidity: [0, 100],
};

const OPTIONAL_RANGES = {
  water_level: [0, 100],
};
const pumpStateQueues = new Map();

function normalizeTelemetryPayload(payload) {
  if (!payload || typeof payload !== 'object') return null;

  const normalized = { ...payload };
  if (normalized.soil !== undefined && normalized.soil_humidity === undefined) {
    normalized.soil_humidity = normalized.soil;
  }
  if (normalized.water !== undefined && normalized.water_level === undefined) {
    normalized.water_level = normalized.water;
  }

  return normalized;
}

// Tra ve object da loc, hoac null neu co truong khong hop le.
function validateTelemetry(payload) {
  const normalized = normalizeTelemetryPayload(payload);
  if (!normalized) return null;

  const out = {};
  for (const [field, [min, max]] of Object.entries(RANGES)) {
    const v = normalized[field];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) return null;
    out[field] = v;
  }
  for (const [field, [min, max]] of Object.entries(OPTIONAL_RANGES)) {
    const v = normalized[field];
    if (v === undefined || v === null) continue;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) return null;
    out[field] = v;
  }
  return out;
}

// Thiet bi la gui du lieu lan dau se duoc tu dang ky (chua gan Asset).
async function touchDevice(deviceId, now) {
  const device = await Device.findByIdAndUpdate(
    deviceId,
    { $set: { lastSeenAt: now }, $setOnInsert: { name: deviceId } },
    { upsert: true, new: true }
  );
  markDeviceSeen(deviceId, now);
  return device;
}

async function handleTelemetry(deviceId, payload) {
  console.log(`[telemetry] nhan telemetry tu ${deviceId}:`, payload);

  const values = validateTelemetry(payload);
  if (!values) {
    console.warn(`[telemetry] bo qua du lieu khong hop le tu ${deviceId}:`, JSON.stringify(payload));
    return;
  }

  const now = new Date();
  const device = await touchDevice(deviceId, now);
  const doc = await Telemetry.create({ deviceId, timestamp: now, ...values });
  console.log(`[telemetry] da luu vao MongoDB cho ${deviceId}:`, { deviceId, timestamp: doc.timestamp, ...values });

  try {
    await evaluateTelemetry(device._id, values);
  } catch (error) {
    console.error(`[automation] loi danh gia nguong cho ${deviceId}:`, error.message);
  }

  broadcast(deviceId, 'TELEMETRY', { timestamp: doc.timestamp, ...values });
  // Không await: lưu/hiển thị telemetry không bị chặn bởi Open-Meteo hoặc quyết định tưới.
  queueSmartIrrigationEvaluation(deviceId);
}

const ATTRIBUTE_FIELDS = [
  'firmware_version',
  'safe_min_temperature',
  'safe_max_temperature',
  'safe_min_humidity',
  'safe_max_humidity',
  'safe_min_soil_humidity',
  'safe_max_soil_humidity',
  'safe_min_water_level',
  'safe_max_water_level',
  'flow_rate_lpm',
];

async function handleAttributes(deviceId, payload) {
  if (!payload || typeof payload !== 'object') return;
  await touchDevice(deviceId, new Date());

  const set = {};
  for (const f of ATTRIBUTE_FIELDS) if (payload[f] !== undefined) set[f] = payload[f];
  if (Object.keys(set).length) {
    await Attribute.findOneAndUpdate({ deviceId }, { $set: set }, { upsert: true, runValidators: true });
  }

  // Thiet bi bao trang thai bom thuc te sau khi thuc thi lenh.
  if (payload.pump_state === 'ON' || payload.pump_state === 'OFF') {
    await enqueuePumpState(deviceId, payload.pump_state);
  }
  if (payload.led_state === 'ON' || payload.led_state === 'OFF') {
    broadcast(deviceId, 'LED_STATE', { state: payload.led_state });
  }
}

function enqueuePumpState(deviceId, state) {
  const key = String(deviceId);
  const previous = pumpStateQueues.get(key) || Promise.resolve();
  const current = previous
    .catch(() => {})
    .then(async () => {
      await onPumpState(key, state);
      return acknowledgeSmartPumpState(key, state);
    })
    .finally(() => {
      if (pumpStateQueues.get(key) === current) pumpStateQueues.delete(key);
    });
  pumpStateQueues.set(key, current);
  return current;
}

module.exports = { handleTelemetry, handleAttributes, validateTelemetry, enqueuePumpState };
