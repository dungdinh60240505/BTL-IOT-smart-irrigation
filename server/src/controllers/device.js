const Device = require('../models/Device');
const Attribute = require('../models/Attribute');
const Telemetry = require('../models/Telemetry');
const {
	ATTRIBUTE_CONFIG_FIELDS,
	pickAttributeUpdates,
	validateAttributeCandidate,
} = require('../services/attributeConfig');
const { sendDeviceCommand } = require('../mqtt');
const { checkWaterLevelForPump } = require('../services/watering');
const { cancelAiPumpStop } = require('../services/aiPumpTimer');
const {
	pauseSmartIrrigationForManualStop,
	registerManualWaterCommand,
	failRegisteredWaterCommand,
} = require('../services/smartIrrigationCoordinator');
const {
	applyAttributeUpdates,
	applyAutomationConfigTransition,
} = require('../services/attributeUpdateService');

const THRESHOLD_LIMITS = [
	{
		minField: 'safe_min_temperature',
		maxField: 'safe_max_temperature',
		minLimit: 10,
		maxLimit: 40,
		label: 'Ngưỡng cảnh báo nhiệt độ',
		unit: '°C',
	},
	{
		minField: 'safe_min_humidity',
		maxField: 'safe_max_humidity',
		minLimit: 25,
		maxLimit: 85,
		label: 'Ngưỡng cảnh báo độ ẩm không khí',
		unit: '%',
	},
	{
		minField: 'safe_min_soil_humidity',
		maxField: 'safe_max_soil_humidity',
		minLimit: 25,
		maxLimit: 85,
		label: 'Ngưỡng độ ẩm đất',
		unit: '%',
	},
	{
		minField: 'safe_min_water_level',
		maxField: 'safe_max_water_level',
		minLimit: 10,
		maxLimit: 100,
		label: 'Ngưỡng mực nước bể chứa',
		unit: '%',
	},
];

function validateThresholdAttributes(values) {
	for (const { minField, maxField, minLimit, maxLimit, label, unit } of THRESHOLD_LIMITS) {
		const rawMin = values[minField];
		const rawMax = values[maxField];

		if (rawMin !== undefined && rawMin !== null && rawMin !== '') {
			const minVal = Number(rawMin);
			if (!Number.isFinite(minVal) || minVal < minLimit || minVal > maxLimit) {
				return `${label} phải nằm trong khoảng ${minLimit}${unit} – ${maxLimit}${unit}`;
			}
		}

		if (rawMax !== undefined && rawMax !== null && rawMax !== '') {
			const maxVal = Number(rawMax);
			if (!Number.isFinite(maxVal) || maxVal < minLimit || maxVal > maxLimit) {
				return `${label} phải nằm trong khoảng ${minLimit}${unit} – ${maxLimit}${unit}`;
			}
		}

		if (
			rawMin !== undefined && rawMin !== null && rawMin !== '' &&
			rawMax !== undefined && rawMax !== null && rawMax !== '' &&
			Number(rawMin) > Number(rawMax)
		) {
			return `${label}: giá trị tối thiểu không được lớn hơn giá trị tối đa`;
		}
	}
	return null;
}

async function listDevices(req, res) {
	const devices = await Device.find().sort('_id');
	const attributes = await Attribute.find({ deviceId: { $in: devices.map((device) => device._id) } });
	const attributesByDevice = new Map(attributes.map((item) => [String(item.deviceId), item]));
	res.json(devices.map((device) => ({ ...device.toJSON(), attributes: attributesByDevice.get(String(device._id)) || null })));
}

async function upsertDevice(req, res) {
	const { id, name, type, assetId, ...attributes } = req.body;
	if (!id) return res.status(400).json({ error: 'Thieu id (device_id dung trong MQTT topic)' });
	const hasAttributes = ATTRIBUTE_CONFIG_FIELDS.some((field) => attributes[field] !== undefined);
	if (hasAttributes && req.user?.role !== 'admin') {
		return res.status(403).json({ error: 'Chỉ Quản trị viên (Admin) mới được cấu hình ngưỡng thiết bị' });
	}
	const validationError = validateThresholdAttributes(attributes);
	if (validationError) return res.status(400).json({ error: validationError });
	const attributeValidation = await validateAttributeUpdate(id, attributes);
	if (attributeValidation.error) return res.status(400).json({ error: attributeValidation.error });

	if (name !== undefined && (typeof name !== 'string' || !name.trim())) return res.status(400).json({ error: 'name khong duoc de trong' });
	const device = await Device.findByIdAndUpdate(
		id,
		{ $set: { name: name?.trim() || id, ...(type !== undefined && { type }), ...(assetId !== undefined && { assetId: assetId || null }) } },
		{ upsert: true, new: true, runValidators: true }
	);
	await updateDeviceAttributes(device._id, attributeValidation.updates);
	res.status(201).json(device);
}

async function updateDeviceAttributes(deviceId, values) {
	return applyAttributeUpdates(deviceId, values);
}

async function validateAttributeUpdate(deviceId, values) {
	const updates = pickAttributeUpdates(values);
	if (!Object.keys(updates).length) return { updates, error: null };
	const existing = await Attribute.findOne({ deviceId });
	return {
		updates,
		error: validateAttributeCandidate(existing, deviceId, updates),
	};
}

async function updateDevice(req, res) {
	const { name, type, assetId, ...attributes } = req.body;
	const hasAttributes = ATTRIBUTE_CONFIG_FIELDS.some((field) => attributes[field] !== undefined);
	if (hasAttributes && req.user?.role !== 'admin') {
		return res.status(403).json({ error: 'Chỉ Quản trị viên (Admin) mới được cấu hình ngưỡng thiết bị' });
	}
	const validationError = validateThresholdAttributes(attributes);
	if (validationError) return res.status(400).json({ error: validationError });
	const attributeValidation = await validateAttributeUpdate(req.params.id, attributes);
	if (attributeValidation.error) return res.status(400).json({ error: attributeValidation.error });

	const updates = {};
	if (name !== undefined) {
		if (typeof name !== 'string' || !name.trim()) return res.status(400).json({ error: 'name khong duoc de trong' });
		updates.name = name.trim();
	}
	if (type !== undefined) updates.type = type;
	if (assetId !== undefined) updates.assetId = assetId || null;
	const device = await Device.findByIdAndUpdate(req.params.id, { $set: updates }, { new: true, runValidators: true });
	if (!device) return res.status(404).json({ error: 'Khong tim thay thiet bi' });
	await updateDeviceAttributes(device._id, attributeValidation.updates);
	res.json(device);
}

async function deleteDevice(req, res) {
	const device = await Device.findByIdAndDelete(req.params.id);
	if (!device) return res.status(404).json({ error: 'Khong tim thay thiet bi' });
	await Attribute.deleteMany({ deviceId: device._id });
	res.status(204).end();
}

async function getDevice(req, res) {
	const device = await Device.findById(req.params.id);
	if (!device) return res.status(404).json({ error: 'Khong tim thay thiet bi' });
	const attributes = await Attribute.findOne({ deviceId: device._id });
	const latest = await Telemetry.findOne({ deviceId: device._id }).sort({ timestamp: -1 });
	res.json({ ...device.toJSON(), attributes, latestTelemetry: latest });
}

// Query: ?from=ISO&to=ISO&limit=200 (moi nhat truoc)
async function getDeviceTelemetry(req, res) {
	const { from, to } = req.query;
	const limit = Math.min(Number(req.query.limit) || 200, 5000);
	const filter = { deviceId: req.params.id };
	if (from || to) {
		filter.timestamp = {};
		if (from) filter.timestamp.$gte = new Date(from);
		if (to) filter.timestamp.$lte = new Date(to);
	}
	res.json(await Telemetry.find(filter).sort({ timestamp: -1 }).limit(limit));
}

async function sendCommand(req, res) {
	const { state } = req.body;
	const action = req.body.action || 'WATER';
	if (state !== 'ON' && state !== 'OFF') return res.status(400).json({ error: 'state phai la ON hoac OFF' });
	if (action !== 'WATER' && action !== 'LAMP') return res.status(400).json({ error: 'action phai la WATER hoac LAMP' });
	const device = await Device.findById(req.params.id);
	if (!device) return res.status(404).json({ error: 'Khong tim thay thiet bi' });
	if (!device.online) return res.status(409).json({ error: 'Thiet bi dang offline, khong gui lenh' });
	if (action === 'WATER' && device.weatherPendingCommandState && !device.weatherPendingDecisionId) {
		return res.status(409).json({
			error: 'Dang co lenh dieu khien may bom cho ACK',
			code: 'COMMAND_PENDING',
		});
	}
	if (action === 'WATER') cancelAiPumpStop(device._id);
	if (action === 'WATER' && state === 'ON') {
		const check = await checkWaterLevelForPump(device._id);
		if (!check.allowed) {
			return res.status(409).json({
				error: `Mực nước bể chứa (${check.waterLevel}%) thấp hơn ngưỡng tối thiểu (${check.minWater}%). Không thể bật máy bơm!`,
				code: 'WATER_LOW',
				waterLevel: check.waterLevel,
				minWater: check.minWater,
			});
		}
	}
	if (action === 'WATER' && state === 'OFF') {
		await pauseSmartIrrigationForManualStop(device._id);
	}
	if (action === 'WATER') {
		try {
			await registerManualWaterCommand(device._id, state);
		} catch (error) {
			if (error.code === 'COMMAND_PENDING') {
				return res.status(409).json({ error: error.message, code: error.code });
			}
			throw error;
		}
	}
	try {
		await sendDeviceCommand(device._id, action, state);
	} catch (error) {
		if (action === 'WATER') {
			await failRegisteredWaterCommand(device._id, state);
		}
		throw error;
	}

	res.status(202).json({
		sent: true,
		acknowledged: false,
		deviceId: device._id,
		assetId: device.assetId,
		action,
		state,
		...(action === 'WATER' && { mode: 'MANUAL' }),
		pumpState: device.pumpState,
		pumpStartedAt: device.pumpStartedAt ?? null,
	});
}

async function updateAttributes(req, res) {
	if (req.user?.role !== 'admin') {
		return res.status(403).json({ error: 'Chỉ Quản trị viên (Admin) mới được cấu hình ngưỡng thiết bị' });
	}
	const validationError = validateThresholdAttributes(req.body);
	if (validationError) return res.status(400).json({ error: validationError });

	const deviceId = req.params.id;
	const attributeValidation = await validateAttributeUpdate(deviceId, req.body);
	if (attributeValidation.error) return res.status(400).json({ error: attributeValidation.error });
	await updateDeviceAttributes(deviceId, attributeValidation.updates);
	const attr = await Attribute.findOne({ deviceId });
	res.json(attr);
}

async function updateAllAttributes(req, res) {
	if (req.user?.role !== 'admin') {
		return res.status(403).json({ error: 'Chỉ Quản trị viên (Admin) mới được cấu hình ngưỡng thiết bị' });
	}
	const validationError = validateThresholdAttributes(req.body);
	if (validationError) return res.status(400).json({ error: validationError });

	const updates = pickAttributeUpdates(req.body);
	if (!Object.keys(updates).length) {
		return res.status(400).json({ error: 'Không có dữ liệu thuộc tính cần cập nhật' });
	}

	// Validate cấu hình hoàn chỉnh của từng thiết bị trước khi ghi hàng loạt.
	const [existingAttributes, devices] = await Promise.all([
		Attribute.find(),
		Device.find().select('_id'),
	]);
	const configuredDeviceIds = new Set();
	for (const existing of existingAttributes) {
		const deviceId = String(existing.deviceId);
		configuredDeviceIds.add(deviceId);
		const error = validateAttributeCandidate(existing, deviceId, updates);
		if (error) return res.status(400).json({ error: `${deviceId}: ${error}` });
	}
	for (const device of devices) {
		const deviceId = String(device._id);
		if (configuredDeviceIds.has(deviceId)) continue;
		const error = validateAttributeCandidate(null, deviceId, updates);
		if (error) return res.status(400).json({ error: `${deviceId}: ${error}` });
	}

	// 1. Chỉ $set các trường có trong request, không ghi đè cấu hình khác.
	await Attribute.updateMany({}, { $set: updates }, { runValidators: true });

	// 2. Đảm bảo tất cả các thiết bị đều có Attribute được upsert
	for (const dev of devices) {
		await Attribute.findOneAndUpdate(
			{ deviceId: dev._id },
			{ $set: updates },
			{ upsert: true, new: true, runValidators: true }
		);
		await applyAutomationConfigTransition(dev._id, updates);
	}

	const updatedAttributes = await Attribute.find();
	res.json({
		message: 'Đã cập nhật cấu hình ngưỡng an toàn cho toàn bộ thiết bị',
		updates,
		attributes: updatedAttributes,
	});
}

module.exports = {
	listDevices,
	upsertDevice,
	updateDevice,
	deleteDevice,
	getDevice,
	getDeviceTelemetry,
	sendCommand,
	updateAttributes,
	updateAllAttributes,
};
