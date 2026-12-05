const Attribute = require('../models/Attribute');

const IRRIGATION_MODES = Object.freeze({
  MANUAL: 'MANUAL',
  AUTO_WEATHER: 'AUTO_WEATHER',
});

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

function modeFromEnabled(enabled) {
  return enabled === true ? IRRIGATION_MODES.AUTO_WEATHER : IRRIGATION_MODES.MANUAL;
}

function enabledFromMode(mode) {
  if (mode === IRRIGATION_MODES.AUTO_WEATHER) return true;
  if (mode === IRRIGATION_MODES.MANUAL) return false;
  return undefined;
}

function pickAttributeUpdates(values = {}) {
  const updates = {};
  for (const field of ATTRIBUTE_CONFIG_FIELDS) {
    if (values[field] !== undefined) {
      updates[field] = values[field] === '' ? null : values[field];
    }
  }
  const mappedEnabled = enabledFromMode(values.mode ?? values.irrigation_mode);
  if (mappedEnabled !== undefined && updates.weather_irrigation_enabled === undefined) {
    updates.weather_irrigation_enabled = mappedEnabled;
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
  IRRIGATION_MODES,
  ATTRIBUTE_CONFIG_FIELDS,
  modeFromEnabled,
  enabledFromMode,
  pickAttributeUpdates,
  buildAttributeCandidate,
  validateAttributeCandidate,
};
