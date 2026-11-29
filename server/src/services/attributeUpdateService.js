const Attribute = require('../models/Attribute');
const { pickAttributeUpdates } = require('./attributeConfig');
const {
  resumeSmartIrrigation,
  disableSmartIrrigation,
} = require('./smartIrrigationCoordinator');

function createAttributeUpdateService(overrides = {}) {
  const deps = {
    updateAttributes: (deviceId, updates) => Attribute.findOneAndUpdate(
      { deviceId },
      { $set: updates },
      { upsert: true, new: true, runValidators: true }
    ),
    resumeAutomation: resumeSmartIrrigation,
    disableAutomation: disableSmartIrrigation,
    ...overrides,
  };

  async function applyAutomationConfigTransition(deviceId, updates) {
    if (!Object.prototype.hasOwnProperty.call(updates, 'weather_irrigation_enabled')) return;
    if (updates.weather_irrigation_enabled === true) await deps.resumeAutomation(deviceId);
    else if (updates.weather_irrigation_enabled === false) await deps.disableAutomation(deviceId);
  }

  async function applyAttributeUpdates(deviceId, values) {
    const updates = pickAttributeUpdates(values);
    if (!Object.keys(updates).length) return null;
    const attributes = await deps.updateAttributes(deviceId, updates);
    await applyAutomationConfigTransition(deviceId, updates);
    return attributes;
  }

  return { applyAttributeUpdates, applyAutomationConfigTransition };
}

const service = createAttributeUpdateService();

module.exports = { ...service, createAttributeUpdateService };
