const { Schema, model } = require('mongoose');

// Nhật ký giải thích quyết định tự động. WateringEvent vẫn là nguồn lịch sử
// cho phiên tưới thực tế sau khi máy bơm đã bật/tắt.
const irrigationDecisionSchema = new Schema(
  {
    deviceId: { type: String, ref: 'Device', required: true, index: true },
    soilHumidity: { type: Number, default: null, min: 0, max: 100 },
    waterLevel: { type: Number, default: null, min: 0, max: 100 },
    rainProbability: { type: Number, default: null, min: 0, max: 100 },
    forecastRainMm: { type: Number, default: null, min: 0 },
    forecastAt: { type: Date, default: null },
    source: { type: String, required: true, trim: true },
    // Giữ action chi tiết; decision vẫn giữ enum lịch sử để tương thích ngược.
    action: {
      type: String,
      enum: ['WATER', 'DELAY', 'SKIP', 'CONTINUE', 'STOP'],
      default: null,
      index: true,
    },
    decision: {
      type: String,
      required: true,
      // smartIrrigationService ánh xạ DELAY -> DEFER và CONTINUE -> WATER để giữ enum lịch sử.
      enum: ['WATER', 'DEFER', 'SKIP', 'STOP'],
      index: true,
    },
    reasonCode: { type: String, required: true, trim: true },
    reasonMessage: { type: String, required: true, trim: true },
    decidedAt: { type: Date, default: Date.now, required: true, index: true },
    reevaluateAt: { type: Date, default: null, index: true },

    //command
    commandStatus: {
      type: String,
      enum: ['NOT_REQUIRED', 'PENDING', 'SENT', 'ACKNOWLEDGED', 'FAILED'],
      default: 'NOT_REQUIRED',
      required: true,
    },
    commandState: { type: String, enum: ['ON', 'OFF'], default: null },
    commandSentAt: { type: Date, default: null },
    commandAcknowledgedAt: { type: Date, default: null },
    commandError: { type: String, default: null },
  },
  { timestamps: true }
);

irrigationDecisionSchema.index({ deviceId: 1, decidedAt: -1 });
irrigationDecisionSchema.index({ deviceId: 1, reevaluateAt: 1 });

module.exports = model('IrrigationDecision', irrigationDecisionSchema);
