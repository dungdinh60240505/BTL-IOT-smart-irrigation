const Device = require('../models/Device');
const Attribute = require('../models/Attribute');
const Telemetry = require('../models/Telemetry');
const Notification = require('../models/Notification');
const IrrigationDecision = require('../models/IrrigationDecision');
const { sendWaterCommand } = require('./mqttPublisher');
const { get24HourForecast } = require('./weatherService');
const { decideSmartIrrigation } = require('./smartIrrigationService');
const { IRRIGATION_MODES, modeFromEnabled } = require('./attributeConfig');
const { broadcast, broadcastAll } = require('../ws');

const COMMAND_ACK_TIMEOUT_MS = 15000;
const MAX_COMMAND_RETRIES = 3;

const ORIGINAL_NOTIFICATION_FIND_ONE_AND_UPDATE = Notification.findOneAndUpdate;
const ORIGINAL_NOTIFICATION_UPDATE_MANY = Notification.updateMany;
const ORIGINAL_ATTRIBUTE_FIND_ONE_AND_UPDATE = Attribute.findOneAndUpdate;

function canRunModelMethod(Model, methodName, originalMethod) {
  return Model.db?.readyState === 1 || Model[methodName] !== originalMethod;
}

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
    notifyFault: defaultNotifyFault,
    resolveFaultNotification: defaultResolveFaultNotification,
    scheduleTimeout: scheduleUnrefTimeout,
    ...overrides,
  };

  async function evaluate(deviceId) {
    let context = await deps.getContext(deviceId);
    if (!context?.device || !context?.attributes || !context?.telemetry) return { skipped: 'MISSING_CONTEXT' };
    const now = deps.now();

    const pendingResult = await handlePendingCommandExpiry(context.device, now, deps);
    if (pendingResult) {
      if (pendingResult.fault && pendingResult.expiredState === 'ON' && context.device.online) {
        await sendCompensatingOff(deviceId, now, deps);
      }
      return pendingResult;
    }
    if (context.device.weatherPendingCommandState) return { skipped: 'COMMAND_PENDING' };
    if (context.device.weatherSafetyOffRequired && context.device.online) {
      await sendCompensatingOff(deviceId, now, deps);
      return { skipped: 'SAFETY_OFF_REQUIRED' };
    }
    if (context.device.weatherIrrigationState === 'FAULT' || context.device.weatherIrrigationState === 'ERROR') {
      return { skipped: 'STATE_FAULT' };
    }

    const mode = modeFromEnabled(context.attributes.weather_irrigation_enabled);
    let forecast = null;
    let contextRefreshed = false;
    if (mode === IRRIGATION_MODES.AUTO_WEATHER && context.device.weatherIrrigationState !== 'WATERING') {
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
      if (modeFromEnabled(context.attributes.weather_irrigation_enabled) !== IRRIGATION_MODES.AUTO_WEATHER) {
        return { skipped: 'MODE_CHANGED_TO_MANUAL' };
      }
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

    const output = decideSmartIrrigation({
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

    // Nếu mất kết nối giữa phiên tự động, thiết bị đang offline nên lệnh MQTT không thể tới.
    // Chuyển sang FAULT, phát cảnh báo khẩn cấp và ghi weatherSafetyOffRequired để gửi OFF bù ngay khi online lại.
    if (output.reasonCode === 'DEVICE_OFFLINE' && context.device.weatherIrrigationState === 'WATERING') {
      const decision = changed ? await deps.createDecision(decisionValues(deviceId, context, output, now)) : lastDecision;
      await deps.updateDevice({ _id: deviceId }, { $set: {
        weatherIrrigationState: 'FAULT',
        weatherSafetyOffRequired: true,
        weatherStateUpdatedAt: now,
        ...(decision?._id && { weatherLastDecisionId: decision._id }),
      } });
      await deps.notifyFault(context.device, {
        commandState: 'OFF',
        retryCount: 0,
        errorCode: 'DEVICE_OFFLINE_DURING_WATERING',
        now,
      });
      return { output, decision, commandSent: false, skipped: 'DEVICE_OFFLINE' };
    }

    if (commandState && !context.device.online) {
      const decision = changed ? await deps.createDecision(decisionValues(deviceId, context, output, now)) : lastDecision;
      await deps.updateDevice({ _id: deviceId }, { $set: {
        weatherIrrigationState: 'FAULT',
        weatherSafetyOffRequired: commandState === 'OFF',
        weatherStateUpdatedAt: now,
        ...(decision?._id && { weatherLastDecisionId: decision._id }),
      } });
      if (commandState === 'OFF') {
        await deps.notifyFault(context.device, {
          commandState: 'OFF',
          retryCount: 0,
          errorCode: 'DEVICE_OFFLINE_BEFORE_STOP',
          now,
        });
      }
      return { output, decision, commandSent: false, skipped: 'DEVICE_OFFLINE' };
    }

    // Các nhánh không phát lệnh (SKIP, DELAY/DEFER, CONTINUE) lưu trực tiếp, KHÔNG đi qua bước chờ ACK.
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
        lastSeenAt: context.device.lastSeenAt,
      },
      { $set: {
        weatherPendingCommandState: commandState,
        weatherPendingCommandSource: 'AUTO_WEATHER',
        weatherPendingRetryCount: 0,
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
      scheduleCoordinatorExpiry(deps, deviceId, decision._id, commandState, 0, expiresAt);
      return { output, decision, commandSent: true, acknowledged: false };
    } catch (error) {
      await deps.updateDecision(decision._id, { $set: { commandStatus: 'FAILED', commandError: error.message } });
      await clearPending(deps, deviceId, decision._id, {
        weatherIrrigationState: 'FAULT',
        weatherSafetyOffRequired: commandState === 'OFF',
      });
      await deps.notifyFault(context.device, {
        commandState,
        retryCount: 0,
        errorCode: 'MQTT_PUBLISH_FAILED',
        now,
      });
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
      const expiryResult = await handlePendingCommandExpiry(device, now, deps);
      if (expiryResult?.fault && state === 'ON' && device.online) {
        await sendCompensatingOff(deviceId, now, deps);
      }
      return { acknowledged: false, expired: true, retried: Boolean(expiryResult?.retriedState) };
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
      // Chỉ lệnh ON thuộc phiên tự động mới tạo mốc tưới tự động.
      weatherWateringStartedAt: state === 'ON' && targetState === 'WATERING' ? now : null,
      weatherDeferStartedAt: null,
      weatherCooldownUntil: targetState === 'COOLDOWN' ? device.weatherPendingCooldownUntil : null,
      weatherSafetyOffRequired: state === 'OFF' ? false : device.weatherSafetyOffRequired,
      weatherStateUpdatedAt: now,
      ...pendingFields(null),
    } });
    if (state === 'OFF' && targetState !== 'FAULT' && targetState !== 'ERROR') {
      await deps.resolveFaultNotification(deviceId, now);
    }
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
      weatherPendingCommandSource: 'SAFETY',
      weatherPendingRetryCount: 0,
      weatherPendingDecisionId: null,
      weatherPendingCommandSentAt: now,
      weatherPendingCommandExpiresAt: expiresAt,
      weatherPendingSessionState: 'FAULT',
      weatherPendingCooldownUntil: null,
      weatherIrrigationState: 'FAULT',
      weatherSafetyOffRequired: true,
      weatherStateUpdatedAt: now,
    } }
  );
  if (!reserved) return false;
  try {
    await deps.publishWaterCommand(deviceId, 'OFF');
    scheduleCoordinatorExpiry(deps, deviceId, null, 'OFF', 0, expiresAt);
    return true;
  } catch (error) {
    await clearPending(deps, deviceId, null, { weatherIrrigationState: 'FAULT' });
    return false;
  }
}

function scheduleCoordinatorExpiry(deps, deviceId, decisionId, expectedState, expectedRetry, expiresAt) {
  const delay = Math.max(0, expiresAt.getTime() - deps.now().getTime());
  deps.scheduleTimeout(async () => {
    try {
      const context = await deps.getContext(deviceId);
      const device = context?.device;
      if (!device || device.weatherPendingCommandState !== expectedState) return;
      if (String(device.weatherPendingDecisionId || '') !== String(decisionId || '')) return;
      if ((device.weatherPendingRetryCount || 0) !== expectedRetry) return;
      const now = deps.now();
      const expiryResult = await handlePendingCommandExpiry(device, now, deps);
      if (expiryResult?.fault && expiryResult.expiredState === 'ON' && device.online) {
        await sendCompensatingOff(deviceId, now, deps);
      }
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

async function handlePendingCommandExpiry(device, now, deps) {
  if (!device.weatherPendingCommandState) return null;
  const expiredState = device.weatherPendingCommandState;
  const expiresAt = device.weatherPendingCommandExpiresAt && new Date(device.weatherPendingCommandExpiresAt);
  if (expiresAt && expiresAt.getTime() > now.getTime()) return null;

  const retryCount = Number.isInteger(device.weatherPendingRetryCount) ? device.weatherPendingRetryCount : 0;
  const decisionId = device.weatherPendingDecisionId || null;

  // Retry tối đa MAX_COMMAND_RETRIES lần nếu thiết bị vẫn đang online.
  if (device.online && retryCount < MAX_COMMAND_RETRIES) {
    const nextRetry = retryCount + 1;
    const nextExpiresAt = new Date(now.getTime() + COMMAND_ACK_TIMEOUT_MS);
    const updated = await deps.updateDevice(
      {
        _id: device._id,
        weatherPendingCommandState: expiredState,
        weatherPendingDecisionId: decisionId,
        weatherPendingRetryCount: retryCount,
      },
      { $set: {
        weatherPendingRetryCount: nextRetry,
        weatherPendingCommandSentAt: now,
        weatherPendingCommandExpiresAt: nextExpiresAt,
        weatherStateUpdatedAt: now,
      } }
    );
    if (!updated) return { skipped: 'COMMAND_PENDING' };

    try {
      await deps.publishWaterCommand(device._id, expiredState);
      if (decisionId) {
        await deps.updateDecision(
          decisionId,
          { $set: {
            commandStatus: 'SENT',
            commandSentAt: now,
            commandError: `RETRY_${nextRetry}_OF_${MAX_COMMAND_RETRIES}`,
          } },
          { commandStatus: { $in: ['PENDING', 'SENT'] } }
        );
      }
      scheduleCoordinatorExpiry(deps, device._id, decisionId, expiredState, nextRetry, nextExpiresAt);
      return { skipped: 'COMMAND_RETRIED', retriedState: expiredState, retryCount: nextRetry, fault: false };
    } catch (publishError) {
      return markPendingCommandFault(device, now, deps, {
        expiredState,
        decisionId,
        retryCount: nextRetry,
        errorCode: 'RETRY_PUBLISH_FAILED',
        keepSafetyOff: true,
      });
    }
  }

  // Hết số lần retry hoặc thiết bị đã offline -> chuyển sang FAULT và cảnh báo khẩn cấp.
  const errorCode = !device.online
    ? 'DEVICE_OFFLINE_DURING_ACK'
    : 'DEVICE_ACK_TIMEOUT';
  // Nếu thiết bị offline, giữ weatherSafetyOffRequired = true để gửi OFF bù khi online lại.
  // Nếu thiết bị đang online mà lệnh OFF đã retry hết MAX_COMMAND_RETRIES vẫn thất bại, chốt FAULT (dừng gửi lặp vô hạn).
  const keepSafetyOff = !device.online || expiredState === 'ON';
  return markPendingCommandFault(device, now, deps, {
    expiredState,
    decisionId,
    retryCount,
    errorCode,
    keepSafetyOff,
  });
}

async function markPendingCommandFault(device, now, deps, {
  expiredState,
  decisionId,
  retryCount,
  errorCode,
  keepSafetyOff,
}) {
  if (decisionId) {
    await deps.updateDecision(decisionId, { $set: {
      commandStatus: 'FAILED',
      commandError: errorCode,
    } });
  }
  await clearPending(deps, device._id, decisionId, {
    weatherIrrigationState: 'FAULT',
    weatherSafetyOffRequired: Boolean(keepSafetyOff),
  });
  await deps.notifyFault(device, {
    commandState: expiredState,
    retryCount,
    errorCode,
    now,
  });
  return { skipped: 'COMMAND_ACK_TIMEOUT', expiredState, retryCount, fault: true };
}

async function clearPending(deps, deviceId, decisionId, extra = {}) {
  return deps.updateDevice({ _id: deviceId, weatherPendingDecisionId: decisionId }, { $set: {
    ...extra, ...pendingFields(null), weatherStateUpdatedAt: deps.now(),
  } });
}

function pendingFields(value) {
  return {
    weatherPendingCommandState: value,
    weatherPendingCommandSource: value,
    weatherPendingRetryCount: value === null ? 0 : value,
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
    commandStatus: 'NOT_REQUIRED',
  };
}

async function persistSession(deps, deviceId, output, decisionId, now) {
  return deps.updateDevice({ _id: deviceId }, { $set: {
    weatherIrrigationState: output.sessionState,
    weatherDeferStartedAt: output.deferStartedAt,
    weatherWateringStartedAt: output.wateringStartedAt,
    weatherCooldownUntil: output.cooldownUntil,
    weatherAutomationPaused: false,
    weatherStateUpdatedAt: now,
    ...(decisionId && { weatherLastDecisionId: decisionId }),
  } });
}

async function defaultNotifyFault(device, { commandState, retryCount = 0, errorCode, now = new Date() }) {
  const deviceId = String(device?._id || device);
  const actionLabel = commandState === 'OFF' ? 'TẮT' : 'BẬT';
  const message = errorCode === 'DEVICE_OFFLINE_DURING_WATERING'
    ? `Thiết bị ${deviceId} mất kết nối khi máy bơm đang chạy tự động (trạng thái FAULT). Hệ thống sẽ gửi lệnh tắt bù ngay khi thiết bị kết nối lại.`
    : `Thiết bị ${deviceId} không xác nhận (ACK) lệnh ${actionLabel} máy bơm sau ${retryCount} lần thử lại (${errorCode}). Đã chuyển sang trạng thái FAULT, vui lòng kiểm tra máy bơm ngay!`;

  if (canRunModelMethod(Notification, 'findOneAndUpdate', ORIGINAL_NOTIFICATION_FIND_ONE_AND_UPDATE)) {
    try {
      await Notification.findOneAndUpdate(
        { deviceId, type: 'PUMP_COMMAND_FAULT', active: true },
        {
          $set: {
            severity: 'critical',
            message,
            lastTriggeredAt: now,
          },
          $setOnInsert: {
            deviceId,
            assetId: device?.assetId || null,
            type: 'PUMP_COMMAND_FAULT',
            active: true,
            read: false,
            source: 'smart-irrigation',
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
    } catch (error) {
      if (error.code !== 11000) {
        console.error(`[smart-irrigation] khong luu duoc canh bao FAULT cho ${deviceId}:`, error.message);
      }
    }
  }

  broadcast(deviceId, 'WEATHER_IRRIGATION_FAULT', {
    state: 'FAULT',
    commandState,
    retryCount,
    errorCode,
    message,
    timestamp: now,
  });
  broadcastAll('NOTIFICATION_UPDATED', { deviceId, type: 'PUMP_COMMAND_FAULT', severity: 'critical' });
}

async function defaultResolveFaultNotification(deviceId, now = new Date()) {
  const id = String(deviceId);
  if (!canRunModelMethod(Notification, 'updateMany', ORIGINAL_NOTIFICATION_UPDATE_MANY)) return;
  try {
    const res = await Notification.updateMany(
      { deviceId: id, type: 'PUMP_COMMAND_FAULT', active: true },
      { $set: { active: false, resolvedAt: now } }
    );
    if (res?.modifiedCount > 0) {
      broadcastAll('NOTIFICATION_UPDATED', { deviceId: id, type: 'PUMP_COMMAND_FAULT', resolved: true });
    }
  } catch (error) {
    console.error(`[smart-irrigation] khong dong duoc canh bao FAULT cho ${id}:`, error.message);
  }
}

function broadcastIrrigationMode(deviceId, mode, weatherIrrigationState = 'IDLE') {
  const id = String(deviceId);
  broadcast(id, 'WEATHER_MODE_CHANGED', {
    mode,
    weather_irrigation_enabled: mode === IRRIGATION_MODES.AUTO_WEATHER,
    weatherIrrigationState,
    timestamp: new Date(),
  });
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

// Chuyển dứt điểm sang mode = MANUAL khi người dùng dừng thủ công (không dùng cờ pause ngầm).
async function pauseSmartIrrigationForManualStop(deviceId) {
  const device = await Device.findById(deviceId);
  if (device?.weatherPendingDecisionId) {
    await IrrigationDecision.updateOne({ _id: device.weatherPendingDecisionId }, { $set: {
      commandStatus: 'FAILED', commandError: 'CANCELLED_BY_MANUAL_STOP',
    } });
  }
  if (canRunModelMethod(Attribute, 'findOneAndUpdate', ORIGINAL_ATTRIBUTE_FIND_ONE_AND_UPDATE)) {
    await Attribute.findOneAndUpdate(
      { deviceId: String(deviceId) },
      { $set: { weather_irrigation_enabled: false } },
      { upsert: true }
    );
  }
  await Device.updateOne({ _id: deviceId }, { $set: {
    weatherAutomationPaused: false,
    weatherIrrigationState: 'IDLE',
    weatherDeferStartedAt: null,
    weatherWateringStartedAt: null,
    weatherCooldownUntil: null,
    weatherSafetyOffRequired: true,
    weatherStateUpdatedAt: new Date(),
    ...pendingFields(null),
  } });
  broadcastIrrigationMode(deviceId, IRRIGATION_MODES.MANUAL, 'IDLE');
}

async function resumeSmartIrrigation(deviceId) {
  const now = new Date();
  await Device.updateOne({ _id: deviceId }, { $set: {
    weatherAutomationPaused: false,
    weatherIrrigationState: 'IDLE',
    weatherSafetyOffRequired: false,
    weatherStateUpdatedAt: now,
  } });
  await defaultResolveFaultNotification(deviceId, now);
  broadcastIrrigationMode(deviceId, IRRIGATION_MODES.AUTO_WEATHER, 'IDLE');
}

async function registerManualWaterCommand(deviceId, state) {
  // Phương án A: Điều khiển thủ công chuyển thẳng thiết bị về mode = MANUAL (tắt chế độ tự động thời tiết).
  if (canRunModelMethod(Attribute, 'findOneAndUpdate', ORIGINAL_ATTRIBUTE_FIND_ONE_AND_UPDATE)) {
    await Attribute.findOneAndUpdate(
      { deviceId: String(deviceId) },
      { $set: { weather_irrigation_enabled: false } },
      { upsert: true }
    );
  }
  const result = await registerWaterCommandPending(deviceId, state, 'MANUAL');
  broadcastIrrigationMode(deviceId, IRRIGATION_MODES.MANUAL, 'IDLE');
  return result;
}

async function registerSafetyWaterCommand(deviceId, state) {
  // Lệnh ngắt an toàn của cơ chế bảo vệ cảm biến giữ nguyên mode hiện tại của người dùng.
  return registerWaterCommandPending(deviceId, state, 'SAFETY');
}

async function registerWaterCommandPending(deviceId, state, source = 'MANUAL') {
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
    weatherAutomationPaused: false,
    weatherIrrigationState: 'IDLE',
    weatherDeferStartedAt: null,
    weatherWateringStartedAt: null,
    weatherCooldownUntil: null,
    weatherPendingCommandState: state,
    weatherPendingCommandSource: source,
    weatherPendingRetryCount: 0,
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
  schedulePersistedPendingExpiry(deviceId, state, null, 0, expiresAt);
  return { expiresAt };
}

async function failRegisteredWaterCommand(deviceId, state) {
  const now = new Date();
  const res = await Device.updateOne({
    _id: deviceId,
    weatherPendingCommandState: state,
    weatherPendingDecisionId: null,
  }, { $set: {
    weatherIrrigationState: 'FAULT',
    weatherSafetyOffRequired: state === 'OFF',
    weatherStateUpdatedAt: now,
    ...pendingFields(null),
  } });
  if (state === 'OFF') {
    await defaultNotifyFault({ _id: deviceId }, {
      commandState: state,
      retryCount: 0,
      errorCode: 'MQTT_PUBLISH_FAILED',
      now,
    });
  }
  return res;
}

function schedulePersistedPendingExpiry(deviceId, state, decisionId, expectedRetry, expiresAt) {
  scheduleUnrefTimeout(async () => {
    try {
      const device = await Device.findById(deviceId);
      if (!device || device.weatherPendingCommandState !== state ||
          String(device.weatherPendingDecisionId || '') !== String(decisionId || '') ||
          (device.weatherPendingRetryCount || 0) !== expectedRetry) return;
      const storedExpiry = device.weatherPendingCommandExpiresAt && new Date(device.weatherPendingCommandExpiresAt);
      if (storedExpiry && storedExpiry.getTime() > Date.now()) return;
      await expirePersistedPendingCommand(device, new Date());
    } catch (error) {
      console.error(`[smart-irrigation] loi timeout persisted ${deviceId}:`, error.message);
    }
  }, Math.max(0, expiresAt.getTime() - Date.now()));
}

async function expirePersistedPendingCommand(device, now, options = {}) {
  const allowRetry = options.allowRetry !== false;
  const publishFn = options.publishWaterCommand || sendWaterCommand;
  const expiredState = device.weatherPendingCommandState;
  const retryCount = Number.isInteger(device.weatherPendingRetryCount) ? device.weatherPendingRetryCount : 0;

  if (allowRetry && device.online && retryCount < MAX_COMMAND_RETRIES) {
    const nextRetry = retryCount + 1;
    const nextExpiresAt = new Date(now.getTime() + COMMAND_ACK_TIMEOUT_MS);
    const updated = await Device.updateOne({
      _id: device._id,
      weatherPendingCommandState: expiredState,
      weatherPendingDecisionId: device.weatherPendingDecisionId || null,
      weatherPendingRetryCount: retryCount,
    }, { $set: {
      weatherPendingRetryCount: nextRetry,
      weatherPendingCommandSentAt: now,
      weatherPendingCommandExpiresAt: nextExpiresAt,
      weatherStateUpdatedAt: now,
    } });
    if (updated?.matchedCount !== 0) {
      try {
        await publishFn(device._id, expiredState);
        if (device.weatherPendingDecisionId) {
          await IrrigationDecision.updateOne(
            { _id: device.weatherPendingDecisionId, commandStatus: { $in: ['PENDING', 'SENT'] } },
            { $set: {
              commandStatus: 'SENT',
              commandSentAt: now,
              commandError: `RETRY_${nextRetry}_OF_${MAX_COMMAND_RETRIES}`,
            } }
          );
        }
        schedulePersistedPendingExpiry(device._id, expiredState, device.weatherPendingDecisionId || null, nextRetry, nextExpiresAt);
        return { retried: true, retryCount: nextRetry };
      } catch {
        // Rơi xuống nhánh đánh dấu FAULT bên dưới nếu gửi lại MQTT thất bại.
      }
    }
  }

  const errorCode = !device.online ? 'DEVICE_OFFLINE_DURING_ACK' : 'DEVICE_ACK_TIMEOUT';
  if (device.weatherPendingDecisionId) {
    await IrrigationDecision.updateOne(
      { _id: device.weatherPendingDecisionId, commandStatus: { $in: ['PENDING', 'SENT'] } },
      { $set: { commandStatus: 'FAILED', commandError: errorCode } }
    );
  }
  const keepSafetyOff = !device.online || expiredState === 'ON';
  await Device.updateOne({
    _id: device._id,
    weatherPendingCommandState: expiredState,
    weatherPendingDecisionId: device.weatherPendingDecisionId || null,
  }, { $set: {
    weatherIrrigationState: 'FAULT',
    weatherSafetyOffRequired: keepSafetyOff,
    ...pendingFields(null),
    weatherStateUpdatedAt: now,
  } });
  await defaultNotifyFault(device, {
    commandState: expiredState,
    retryCount,
    errorCode,
    now,
  });
  return { retried: false, fault: true };
}

async function reconcileExpiredPendingCommands(now = new Date()) {
  const devices = await Device.find({
    weatherPendingCommandState: { $ne: null },
    $or: [
      { weatherPendingCommandExpiresAt: { $lte: now } },
      { weatherPendingCommandExpiresAt: null },
    ],
  });
  // Lúc khởi động lại server, chốt các lệnh đã hết hạn sang FAULT và yêu cầu gửi OFF bù khi thiết bị kết nối.
  for (const device of devices) {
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
      weatherIrrigationState: 'FAULT',
      weatherSafetyOffRequired: true,
      ...pendingFields(null),
      weatherStateUpdatedAt: now,
    } });
    await defaultNotifyFault(device, {
      commandState: device.weatherPendingCommandState,
      retryCount: device.weatherPendingRetryCount || 0,
      errorCode: 'SERVER_RESTART_ACK_EXPIRED',
      now,
    });
  }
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
      weatherAutomationPaused: false,
      weatherIrrigationState: device.weatherIrrigationState === 'FAULT' ? 'FAULT' : 'IDLE',
      weatherDeferStartedAt: null,
      weatherWateringStartedAt: null,
      weatherCooldownUntil: null,
      weatherStateUpdatedAt: new Date(),
    } });
    broadcastIrrigationMode(
      deviceId,
      IRRIGATION_MODES.MANUAL,
      device.weatherIrrigationState === 'FAULT' ? 'FAULT' : 'IDLE'
    );
    return;
  }
  await Device.updateOne({ _id: deviceId }, { $set: {
    weatherAutomationPaused: false,
    weatherIrrigationState: 'IDLE',
    weatherDeferStartedAt: null,
    weatherWateringStartedAt: null,
    weatherCooldownUntil: null,
    weatherSafetyOffRequired: true,
    weatherStateUpdatedAt: new Date(),
    ...pendingFields(null),
  } });
  await registerWaterCommandPending(deviceId, 'OFF', 'SAFETY');
  broadcastIrrigationMode(deviceId, IRRIGATION_MODES.MANUAL, 'IDLE');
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
  expirePersistedPendingCommand,
  constants: Object.freeze({ COMMAND_ACK_TIMEOUT_MS, MAX_COMMAND_RETRIES }),
};
