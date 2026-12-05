const { Schema, model } = require('mongoose');
const { offlineAfterSec } = require('../config');

// _id chinh la device_id dung trong MQTT topic (vd: "esp32_01").
const deviceSchema = new Schema(
  {
    _id: { type: String },
    name: { type: String, required: true },
    type: { type: String, default: 'esp32' },
    // Relation "Asset contains Device"
    assetId: { type: Schema.Types.ObjectId, ref: 'Asset', default: null, index: true },
    lastSeenAt: { type: Date, default: null },
    pumpState: { type: String, enum: ['ON', 'OFF'], default: 'OFF' },
    pumpStartedAt: { type: Date, default: null },
    lastAutoOffAt: { type: Date, default: null },
    // Trạng thái được lưu trong MongoDB để có thể khôi phục sau khi Backend restart.
    weatherIrrigationState: {
      type: String,
      enum: ['IDLE', 'DEFERRED', 'WATERING', 'COOLDOWN', 'ERROR', 'FAULT'],
      default: 'IDLE',
      index: true,
    },
    weatherDeferStartedAt: { type: Date, default: null },
    weatherWateringStartedAt: { type: Date, default: null },
    weatherCooldownUntil: { type: Date, default: null },
    weatherAutomationPaused: { type: Boolean, default: false },
    weatherPendingCommandState: { type: String, enum: ['ON', 'OFF'], default: null },
    weatherPendingCommandSource: {
      type: String,
      enum: ['AUTO_WEATHER', 'MANUAL', 'SAFETY'],
      default: null,
    },
    weatherPendingRetryCount: { type: Number, default: 0, min: 0 },
    weatherPendingDecisionId: { type: Schema.Types.ObjectId, ref: 'IrrigationDecision', default: null },
    weatherPendingCommandSentAt: { type: Date, default: null },
    weatherPendingCommandExpiresAt: { type: Date, default: null },
    weatherPendingSessionState: {
      type: String,
      enum: ['IDLE', 'DEFERRED', 'WATERING', 'COOLDOWN', 'ERROR', 'FAULT'],
      default: null,
    },
    weatherPendingCooldownUntil: { type: Date, default: null },
    weatherSafetyOffRequired: { type: Boolean, default: false },
    weatherStateUpdatedAt: { type: Date, default: null },
    weatherLastDecisionId: {
      type: Schema.Types.ObjectId,
      ref: 'IrrigationDecision',
      default: null,
    },
  },
  { timestamps: true, toJSON: { virtuals: true } }
);

deviceSchema.virtual('online').get(function () {
  return !!this.lastSeenAt && Date.now() - this.lastSeenAt.getTime() < offlineAfterSec * 1000;
});

module.exports = model('Device', deviceSchema);
