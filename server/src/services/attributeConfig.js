const Attribute = require('../models/Attribute');

const ATTRIBUTE_CONFIG_FIELDS = Object.freeze([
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
  'weather_irrigation_enabled',
  'latitude',
  'longitude',
  'rain_probability_threshold',
  'rain_amount_threshold',
  'forecast_hours',
  'critical_soil_threshold',
  'max_defer_minutes',
  'max_watering_seconds',
]);

function pickAttributeUpdates(values = {}) {
  const updates = {};
  for (const field of ATTRIBUTE_CONFIG_FIELDS) {
    if (values[field] !== undefined) {
      updates[field] = values[field] === '' ? null : values[field];
    }
  }
  return updates;
}

function buildAttributeCandidate(existing, deviceId, updates) {
  const current = existing?.toObject
    ? existing.toObject({ depopulate: true })
    : { ...(existing || {}) };

  return new Attribute({
    ...current,
    deviceId,
    ...updates,
  });
}

function validateAttributeCandidate(existing, deviceId, updates) {
  const candidate = buildAttributeCandidate(existing, deviceId, updates);
  const error = candidate.validateSync();
  if (!error) return null;
  return Object.values(error.errors)[0]?.message || error.message;
}

module.exports = {
  ATTRIBUTE_CONFIG_FIELDS,
  pickAttributeUpdates,
  buildAttributeCandidate,
  validateAttributeCandidate,
};
