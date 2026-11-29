const Device = require('../models/Device');
const Attribute = require('../models/Attribute');
const Telemetry = require('../models/Telemetry');
const IrrigationDecision = require('../models/IrrigationDecision');
const { sendWaterCommand } = require('./mqttPublisher');
const { get24HourForecast } = require('./weatherService');
const { decideSmartIrrigation } = require('./smartIrrigationService');

const COMMAND_ACK_TIMEOUT_MS = 15000;

function createSmartIrrigationCoordinator(overrides = {}) {
  const deps = {
    now: () => new Date(),
    getForecast: get24HourForecast,
    publishWaterCommand: sendWaterCommand,
    getContext: defaultGetContext,
    getLastDecision: (deviceId) => IrrigationDecision.findOne({ deviceId }).sort({ decidedAt: -1 }),
    createDecision: (values) => IrrigationDecision.create(values),
    updateDecision: (id, update, filter = {}) => IrrigationDecision.updateOne({ _id: id, ...filter }, update),
    updateDevice: (filter, update) => Device.findOneAndUpdate(filter, update, { new: true }),
    scheduleTimeout: scheduleUnrefTimeout,
    ...overrides,
  };

  async function evaluate(deviceId) {
    let context = await deps.getContext(deviceId);
    if (!context?.device || !context?.attributes || !context?.telemetry) return { skipped: 'MISSING_CONTEXT' };
    const now = deps.now();

    const pendingResult = await expirePendingCommand(context.device, now, deps);
    if (pendingResult) {
      if (pendingResult.expiredState === 'ON' && context.device.online) {
        await sendCompensatingOff(deviceId, now, deps);
      }
      return pendingResult;
    }
    if (context.device.weatherPendingCommandState) return { skipped: 'COMMAND_PENDING' };
    if (context.device.weatherSafetyOffRequired && context.device.online) {
      await sendCompensatingOff(deviceId, now, deps);
      return { skipped: 'SAFETY_OFF_REQUIRED' };
    }
    if (context.device.weatherIrrigationState === 'ERROR') return { skipped: 'STATE_ERROR' };

    let forecast = null;
    let contextRefreshed = false;
    if (context.attributes.weather_irrigation_enabled === true && !context.device.weatherAutomationPaused &&
        context.device.weatherIrrigationState !== 'WATERING') {
      try {
        forecast = await deps.getForecast(context.attributes);
      } catch (error) {
        forecast = { error: { code: error.code || 'WEATHER_ERROR', message: error.message } };
      }
      // Weather API có thể mất vài giây: luôn đọc lại trạng thái và telemetry mới nhất trước khi ra lệnh.
      context = await deps.getContext(deviceId);
      contextRefreshed = true;
      if (!context?.device || !context?.attributes || !context?.telemetry) return { skipped: 'MISSING_CONTEXT' };
      if (context.device.weatherPendingCommandState) return { skipped: 'COMMAND_PENDING' };
      if (forecast?.latitude !== undefined && (
        forecast.latitude !== normalizedCoordinate(context.attributes.latitude) ||
        forecast.longitude !== normalizedCoordinate(context.attributes.longitude)
      )) return { skipped: 'CONFIG_CHANGED_DURING_FORECAST' };
    }
    if (!contextRefreshed) {
      context = await deps.getContext(deviceId);
      if (!context?.device || !context?.attributes || !context?.telemetry) return { skipped: 'MISSING_CONTEXT' };
      if (context.device.weatherPendingCommandState) return { skipped: 'COMMAND_PENDING' };
    }

    const output = context.device.weatherAutomationPaused
      ? pausedDecision(context.device)
      : decideSmartIrrigation({
        config: context.attributes,
        soil_humidity: context.telemetry.soil_humidity,
        water_level: context.telemetry.water_level,
        forecast,
        pumpState: context.device.pumpState,
        online: Boolean(context.device.online),
        telemetryAt: context.telemetry.timestamp,
        session: {
          state: context.device.weatherIrrigationState,
          deferStartedAt: context.device.weatherDeferStartedAt,
          wateringStartedAt: context.device.weatherWateringStartedAt,
          cooldownUntil: context.device.weatherCooldownUntil,
        },
        now,
      });

    const commandState = requiredCommandState(output.action, context.device.pumpState);
    const lastDecision = await deps.getLastDecision(deviceId);
    const changed = !lastDecision || lastDecision.decision !== output.decision || lastDecision.reasonCode !== output.reasonCode;

    // Nếu mất kết nối giữa phiên tự động, pumpState trong DB chỉ là trạng thái
    // cuối cùng đã biết. Luôn ghi safety-off để khi thiết bị online lại phải OFF
    // trước khi coordinator được phép đánh giá tiếp.
    if (output.reasonCode === 'DEVICE_OFFLINE' && context.device.weatherIrrigationState === 'WATERING') {
      const decision = changed ? await deps.createDecision(decisionValues(deviceId, context, output, now)) : lastDecision;
      await deps.updateDevice({ _id: deviceId }, { $set: {
        weatherIrrigationState: 'ERROR',
        weatherSafetyOffRequired: true,
        weatherStateUpdatedAt: now,
        ...(decision?._id && { weatherLastDecisionId: decision._id }),
      } });
      return { output, decision, commandSent: false, skipped: 'DEVICE_OFFLINE' };
    }

    if (commandState && !context.device.online) {
      const decision = changed ? await deps.createDecision(decisionValues(deviceId, context, output, now)) : lastDecision;
      await deps.updateDevice({ _id: deviceId }, { $set: {
        weatherIrrigationState: 'ERROR',
        weatherStateUpdatedAt: now,
        ...(decision?._id && { weatherLastDecisionId: decision._id }),
      } });
      return { output, decision, commandSent: false, skipped: 'DEVICE_OFFLINE' };
    }

    if (!commandState) {
      const decision = changed ? await deps.createDecision(decisionValues(deviceId, context, output, now)) : lastDecision;
      await persistSession(deps, deviceId, output, decision?._id, now);
      return { output, decision, commandSent: false };
    }

    // Chỉ reserve lệnh nếu trạng thái thực tế vẫn như lúc đánh giá và chưa có lệnh khác chờ ACK.
    const decision = await deps.createDecision({
      ...decisionValues(deviceId, context, output, now),
      commandStatus: 'PENDING',
      commandState,
    });
    const expiresAt = new Date(now.getTime() + COMMAND_ACK_TIMEOUT_MS);
    const reserved = await deps.updateDevice(
      {
        _id: deviceId,
        pumpState: context.device.pumpState,
        weatherPendingCommandState: null,
        weatherAutomationPaused: false,
        lastSeenAt: context.device.lastSeenAt,
      },
      { $set: {
        weatherPendingCommandState: commandState,
        weatherPendingDecisionId: decision._id,
        weatherPendingCommandSentAt: now,
        weatherPendingCommandExpiresAt: expiresAt,
        weatherPendingSessionState: output.sessionState,
        weatherPendingCooldownUntil: output.cooldownUntil,
        weatherStateUpdatedAt: now,
        weatherLastDecisionId: decision._id,
      } }
    );
    if (!reserved) {
      await deps.updateDecision(decision._id, { $set: { commandStatus: 'FAILED', commandError: 'STATE_CHANGED_BEFORE_PUBLISH' } });
      return { output, decision, commandSent: false, skipped: 'STATE_CHANGED' };
    }

    try {
      await deps.publishWaterCommand(deviceId, commandState);
      await deps.updateDecision(
        decision._id,
        { $set: { commandStatus: 'SENT', commandSentAt: deps.now() } },
        { commandStatus: 'PENDING' }
      );
      scheduleCoordinatorExpiry(deps, deviceId, decision._id, expiresAt);
      return { output, decision, commandSent: true, acknowledged: false };
    } catch (error) {
      await deps.updateDecision(decision._id, { $set: { commandStatus: 'FAILED', commandError: error.message } });
      await clearPending(deps, deviceId, decision._id, { weatherIrrigationState: 'ERROR' });
      return { output, decision, commandSent: false, error };
    }
  }

  async function acknowledgePumpState(deviceId, state) {
    const context = await deps.getContext(deviceId);
    const device = context?.device;
    if (!device?.weatherPendingCommandState || device.weatherPendingCommandState !== state) return { acknowledged: false };
    const now = deps.now();
    const expiresAt = device.weatherPendingCommandExpiresAt && new Date(device.weatherPendingCommandExpiresAt);
    if (!expiresAt || expiresAt.getTime() <= now.getTime()) {
      await expirePendingCommand(device, now, deps);
      if (state === 'ON') await sendCompensatingOff(deviceId, now, deps);
      return { acknowledged: false, expired: true };
    }
    const decisionId = device.weatherPendingDecisionId;
    if (decisionId) {
      await deps.updateDecision(
        decisionId,
        { $set: { commandStatus: 'ACKNOWLEDGED', commandAcknowledgedAt: now, commandError: null } },
        { commandStatus: { $in: ['PENDING', 'SENT'] } }
      );
    }
    const targetState = device.weatherPendingSessionState || 'IDLE';
    await deps.updateDevice({ _id: deviceId, weatherPendingDecisionId: decisionId }, { $set: {
      weatherIrrigationState: targetState,
      // Chỉ lệnh ON thuộc phiên tự động mới tạo mốc tưới tự động. Manual ON
      // vẫn được WateringEvent ghi nhận qua onPumpState nhưng không chiếm session weather.
      weatherWateringStartedAt: state === 'ON' && targetState === 'WATERING' ? now : null,
      weatherDeferStartedAt: null,
      weatherCooldownUntil: targetState === 'COOLDOWN' ? device.weatherPendingCooldownUntil : null,
      weatherSafetyOffRequired: state === 'OFF' ? false : device.weatherSafetyOffRequired,
      weatherStateUpdatedAt: now,
      ...pendingFields(null),
    } });
    return { acknowledged: true, decisionId };
  }

  return { evaluate, acknowledgePumpState };
}

async function sendCompensatingOff(deviceId, now, deps) {
  const expiresAt = new Date(now.getTime() + COMMAND_ACK_TIMEOUT_MS);
  const reserved = await deps.updateDevice(
    { _id: deviceId, weatherPendingCommandState: null },
    { $set: {
      weatherPendingCommandState: 'OFF',
      weatherPendingDecisionId: null,
      weatherPendingCommandSentAt: now,
      weatherPendingCommandExpiresAt: expiresAt,
      weatherPendingSessionState: 'ERROR',
      weatherPendingCooldownUntil: null,
      weatherIrrigationState: 'ERROR',
      weatherSafetyOffRequired: true,
      weatherStateUpdatedAt: now,
    } }
  );
  if (!reserved) return false;
  try {
    await deps.publishWaterCommand(deviceId, 'OFF');
    scheduleCoordinatorExpiry(deps, deviceId, null, expiresAt);
    return true;
  } catch (error) {
    await clearPending(deps, deviceId, null, { weatherIrrigationState: 'ERROR' });
    return false;
  }
}

function scheduleCoordinatorExpiry(deps, deviceId, decisionId, expiresAt) {
  const delay = Math.max(0, expiresAt.getTime() - deps.now().getTime());
  deps.scheduleTimeout(async () => {
    try {
      const context = await deps.getContext(deviceId);
      const device = context?.device;
      if (String(device?.weatherPendingDecisionId || '') !== String(decisionId || '')) return;
      await expirePendingCommand(device, deps.now(), deps);
    } catch (error) {
      console.error(`[smart-irrigation] loi xu ly timeout ${deviceId}:`, error.message);
    }
  }, delay);
}

function scheduleUnrefTimeout(callback, delay) {
  const timer = setTimeout(callback, delay);
  timer.unref?.();
  return timer;
}

async function defaultGetContext(deviceId) {
  const [device, attributes, telemetry] = await Promise.all([
    Device.findById(deviceId),
    Attribute.findOne({ deviceId }),
    Telemetry.findOne({ deviceId }).sort({ timestamp: -1 }),
  ]);
  return { device, attributes, telemetry };
}

async function expirePendingCommand(device, now, deps) {
  if (!device.weatherPendingCommandState) return null;
  const expiredState = device.weatherPendingCommandState;
  const expiresAt = device.weatherPendingCommandExpiresAt && new Date(device.weatherPendingCommandExpiresAt);
  if (expiresAt && expiresAt.getTime() > now.getTime()) return null;
  if (device.weatherPendingDecisionId) {
    await deps.updateDecision(device.weatherPendingDecisionId, { $set: {
      commandStatus: 'FAILED', commandError: 'DEVICE_ACK_TIMEOUT',
    } });
  }
  await clearPending(deps, device._id, device.weatherPendingDecisionId, {
    weatherIrrigationState: 'ERROR',
    weatherSafetyOffRequired: true,
  });
  return { skipped: 'COMMAND_ACK_TIMEOUT', expiredState };
}

async function clearPending(deps, deviceId, decisionId, extra = {}) {
  return deps.updateDevice({ _id: deviceId, weatherPendingDecisionId: decisionId }, { $set: {
    ...extra, ...pendingFields(null), weatherStateUpdatedAt: deps.now(),
  } });
}

function pendingFields(value) {
  return {
    weatherPendingCommandState: value,
    weatherPendingDecisionId: value,
    weatherPendingCommandSentAt: value,
    weatherPendingCommandExpiresAt: value,
    weatherPendingSessionState: value,
    weatherPendingCooldownUntil: value,
  };
}

function requiredCommandState(action, pumpState) {
  if (action === 'WATER' && pumpState === 'OFF') return 'ON';
  if (action === 'STOP' && pumpState === 'ON') return 'OFF';
  return null;
}

function normalizedCoordinate(value) {
  return Number.isFinite(value) ? Number(value.toFixed(6)) : value;
}

function pausedDecision(device) {
  return {
    action: 'SKIP', decision: 'SKIP', reasonCode: 'MANUAL_OVERRIDE_PAUSED',
    reason: 'Tưới tự động đang tạm dừng sau yêu cầu thủ công.', forecastUsed: null,
    reevaluateAt: null, sessionState: device.weatherIrrigationState || 'IDLE',
    deferStartedAt: device.weatherDeferStartedAt || null,
    wateringStartedAt: device.weatherWateringStartedAt || null,
    cooldownUntil: device.weatherCooldownUntil || null,
  };
}

function decisionValues(deviceId, context, output, now) {
  const used = output.forecastUsed?.matchingHour || output.forecastUsed?.hours?.[0] || null;
  return {
    deviceId: String(deviceId),
    soilHumidity: context.telemetry.soil_humidity ?? null,
    waterLevel: context.telemetry.water_level ?? null,
    rainProbability: used?.precipitationProbability ?? null,
    forecastRainMm: used?.precipitation ?? null,
    forecastAt: used?.time ? new Date(used.time * 1000) : null,
    source: output.forecastUsed?.status === 'VALID' ? 'open-meteo' : 'sensor-fallback',
    action: output.action,
    decision: output.decision,
    reasonCode: output.reasonCode,
    reasonMessage: output.reason,
    decidedAt: now,
    reevaluateAt: output.reevaluateAt,
  };
}

async function persistSession(deps, deviceId, output, decisionId, now) {
  return deps.updateDevice({ _id: deviceId }, { $set: {
    weatherIrrigationState: output.sessionState,
    weatherDeferStartedAt: output.deferStartedAt,
    weatherWateringStartedAt: output.wateringStartedAt,
    weatherCooldownUntil: output.cooldownUntil,
    weatherStateUpdatedAt: now,
    ...(decisionId && { weatherLastDecisionId: decisionId }),
  } });
}

const defaultCoordinator = createSmartIrrigationCoordinator();
const enqueueDefaultEvaluation = createCoalescingEvaluationQueue((deviceId) => defaultCoordinator.evaluate(deviceId));

function queueSmartIrrigationEvaluation(deviceId) {
  return enqueueDefaultEvaluation(String(deviceId));
}

function createCoalescingEvaluationQueue(evaluate) {
  const entries = new Map();
  return function enqueue(deviceId) {
    const key = String(deviceId);
    const current = entries.get(key);
    if (current) {
      current.rerun = true;
      return current.promise;
    }
    const entry = { rerun: false, promise: null };
    entry.promise = Promise.resolve().then(async () => {
      let result;
      do {
        entry.rerun = false;
        try {
          result = await evaluate(key);
        } catch (error) {
          console.error(`[smart-irrigation] loi danh gia ${key}:`, error.message);
        }
      } while (entry.rerun);
      return result;
    }).finally(() => entries.delete(key));
    entries.set(key, entry);
    return entry.promise;
  };
}

async function pauseSmartIrrigationForManualStop(deviceId) {
  const device = await Device.findById(deviceId);
  if (device?.weatherPendingDecisionId) {
    await IrrigationDecision.updateOne({ _id: device.weatherPendingDecisionId }, { $set: {
      commandStatus: 'FAILED', commandError: 'CANCELLED_BY_MANUAL_STOP',
    } });
  }
  await Device.updateOne({ _id: deviceId }, { $set: {
    weatherAutomationPaused: true,
    weatherIrrigationState: 'IDLE',
    weatherDeferStartedAt: null,
    weatherWateringStartedAt: null,
    weatherCooldownUntil: null,
    weatherSafetyOffRequired: true,
    weatherStateUpdatedAt: new Date(),
    ...pendingFields(null),
  } });
}

async function resumeSmartIrrigation(deviceId) {
  await Device.updateOne({ _id: deviceId }, { $set: {
    weatherAutomationPaused: false,
    weatherIrrigationState: 'IDLE',
    weatherStateUpdatedAt: new Date(),
  } });
}

async function registerManualWaterCommand(deviceId, state) {
  // ON/OFF tại API đều là phiên thủ công; chỉ cấu hình bật lại mới resume weather automation.
  return registerWaterCommandPending(deviceId, state, true);
}

async function registerSafetyWaterCommand(deviceId, state) {
  // Lệnh an toàn của cơ chế cũ không được tự ý bỏ manual pause hiện tại.
  return registerWaterCommandPending(deviceId, state, null);
}

async function registerWaterCommandPending(deviceId, state, paused) {
  const now = new Date();
  const current = await Device.findById(deviceId);
  if (current?.weatherPendingCommandState && !current.weatherPendingDecisionId) {
    const error = new Error('Dang co lenh dieu khien may bom cho ACK');
    error.code = 'COMMAND_PENDING';
    throw error;
  }
  if (current?.weatherPendingDecisionId) {
    await IrrigationDecision.updateOne({ _id: current.weatherPendingDecisionId }, { $set: {
      commandStatus: 'FAILED', commandError: 'SUPERSEDED_BY_HIGHER_PRIORITY_COMMAND',
    } });
  }
  const expiresAt = new Date(now.getTime() + COMMAND_ACK_TIMEOUT_MS);
  const reserved = await Device.updateOne({
    _id: deviceId,
    weatherPendingCommandState: current?.weatherPendingCommandState || null,
    weatherPendingDecisionId: current?.weatherPendingDecisionId || null,
  }, { $set: {
    weatherAutomationPaused: paused === null
      ? Boolean(current?.weatherAutomationPaused)
      : paused,
    weatherIrrigationState: 'IDLE',
    weatherDeferStartedAt: null,
    weatherWateringStartedAt: null,
    weatherCooldownUntil: null,
    weatherPendingCommandState: state,
    weatherPendingDecisionId: null,
    weatherPendingCommandSentAt: now,
    weatherPendingCommandExpiresAt: expiresAt,
    weatherPendingSessionState: 'IDLE',
    weatherPendingCooldownUntil: null,
    weatherSafetyOffRequired: state === 'OFF' ? true : current?.weatherSafetyOffRequired || false,
    weatherStateUpdatedAt: now,
  } });
  if (reserved?.matchedCount === 0) {
    const error = new Error('Dang co lenh dieu khien may bom cho ACK');
    error.code = 'COMMAND_PENDING';
    throw error;
  }
  schedulePersistedPendingExpiry(deviceId, state, null, expiresAt);
  return { expiresAt };
}

async function failRegisteredWaterCommand(deviceId, state) {
  return Device.updateOne({
    _id: deviceId,
    weatherPendingCommandState: state,
    weatherPendingDecisionId: null,
  }, { $set: {
    weatherIrrigationState: 'ERROR',
    weatherSafetyOffRequired: true,
    weatherStateUpdatedAt: new Date(),
    ...pendingFields(null),
  } });
}

function schedulePersistedPendingExpiry(deviceId, state, decisionId, expiresAt) {
  scheduleUnrefTimeout(async () => {
    try {
      const device = await Device.findById(deviceId);
      if (!device || device.weatherPendingCommandState !== state ||
          String(device.weatherPendingDecisionId || '') !== String(decisionId || '')) return;
      const storedExpiry = device.weatherPendingCommandExpiresAt && new Date(device.weatherPendingCommandExpiresAt);
      if (storedExpiry && storedExpiry.getTime() > Date.now()) return;
      await expirePersistedPendingCommand(device, new Date());
    } catch (error) {
      console.error(`[smart-irrigation] loi timeout persisted ${deviceId}:`, error.message);
    }
  }, Math.max(0, expiresAt.getTime() - Date.now()));
}

async function expirePersistedPendingCommand(device, now) {
  if (device.weatherPendingDecisionId) {
    await IrrigationDecision.updateOne(
      { _id: device.weatherPendingDecisionId, commandStatus: { $in: ['PENDING', 'SENT'] } },
      { $set: { commandStatus: 'FAILED', commandError: 'DEVICE_ACK_TIMEOUT' } }
    );
  }
  await Device.updateOne({
    _id: device._id,
    weatherPendingCommandState: device.weatherPendingCommandState,
    weatherPendingDecisionId: device.weatherPendingDecisionId || null,
  }, { $set: {
    weatherIrrigationState: 'ERROR',
    weatherSafetyOffRequired: true,
    ...pendingFields(null),
    weatherStateUpdatedAt: now,
  } });
}

async function reconcileExpiredPendingCommands(now = new Date()) {
  const devices = await Device.find({
    weatherPendingCommandState: { $ne: null },
    $or: [
      { weatherPendingCommandExpiresAt: { $lte: now } },
      { weatherPendingCommandExpiresAt: null },
    ],
  });
  for (const device of devices) await expirePersistedPendingCommand(device, now);
  return devices.length;
}

async function disableSmartIrrigation(deviceId) {
  const device = await Device.findById(deviceId);
  if (!device) return;
  const autoOwned = Boolean(device.weatherPendingDecisionId) || device.weatherIrrigationState === 'WATERING';
  if (device.weatherPendingDecisionId) {
    await IrrigationDecision.updateOne({ _id: device.weatherPendingDecisionId }, { $set: {
      commandStatus: 'FAILED', commandError: 'WEATHER_IRRIGATION_DISABLED',
    } });
  }
  if (!autoOwned) {
    await Device.updateOne({ _id: deviceId }, { $set: {
      weatherAutomationPaused: true,
      weatherIrrigationState: 'IDLE',
      weatherDeferStartedAt: null,
      weatherWateringStartedAt: null,
      weatherCooldownUntil: null,
      weatherStateUpdatedAt: new Date(),
    } });
    return;
  }
  await Device.updateOne({ _id: deviceId }, { $set: {
    weatherAutomationPaused: true,
    weatherIrrigationState: 'IDLE',
    weatherDeferStartedAt: null,
    weatherWateringStartedAt: null,
    weatherCooldownUntil: null,
    weatherSafetyOffRequired: true,
    weatherStateUpdatedAt: new Date(),
    ...pendingFields(null),
  } });
  await registerWaterCommandPending(deviceId, 'OFF', true);
  try {
    await sendWaterCommand(deviceId, 'OFF');
  } catch (error) {
    await failRegisteredWaterCommand(deviceId, 'OFF');
    throw error;
  }
}

module.exports = {
  createSmartIrrigationCoordinator,
  createCoalescingEvaluationQueue,
  queueSmartIrrigationEvaluation,
  acknowledgeSmartPumpState: defaultCoordinator.acknowledgePumpState,
  pauseSmartIrrigationForManualStop,
  resumeSmartIrrigation,
  registerManualWaterCommand,
  registerSafetyWaterCommand,
  failRegisteredWaterCommand,
  disableSmartIrrigation,
  reconcileExpiredPendingCommands,
  constants: Object.freeze({ COMMAND_ACK_TIMEOUT_MS }),
};
