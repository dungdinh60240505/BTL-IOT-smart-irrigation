'use strict';

// Hẹn giờ tắt bơm sau khi người dùng chấp nhận gợi ý của AI (theo đúng số phút AI đề xuất).
// Timer nằm trong bộ nhớ tiến trình: nếu server khởi động lại thì timer mất, khi đó các cơ chế
// an toàn sẵn có (đất vượt ngưỡng tối đa, mực nước thấp) vẫn là lớp bảo vệ cuối.

const timers = new Map();

function cancelAiPumpStop(deviceId) {
  const key = String(deviceId);
  const entry = timers.get(key);
  if (entry) {
    clearTimeout(entry.timer);
    timers.delete(key);
  }
  return Boolean(entry);
}

function scheduleAiPumpStop(deviceId, minutes, stopPump) {
  const key = String(deviceId);
  cancelAiPumpStop(key);
  const delayMs = minutes * 60 * 1000;
  const timer = setTimeout(async () => {
    timers.delete(key);
    try {
      await stopPump(key);
    } catch (error) {
      console.error(`[ai] tu dong tat bom that bai (${key}):`, error?.message || error);
    }
  }, delayMs);
  if (typeof timer.unref === 'function') timer.unref();
  const stopAt = new Date(Date.now() + delayMs);
  timers.set(key, { timer, stopAt });
  return stopAt;
}

function pendingAiPumpStop(deviceId) {
  return timers.get(String(deviceId))?.stopAt ?? null;
}

module.exports = { scheduleAiPumpStop, cancelAiPumpStop, pendingAiPumpStop };
