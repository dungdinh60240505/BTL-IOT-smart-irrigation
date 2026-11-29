const test = require('node:test');
const assert = require('node:assert/strict');
const Attribute = require('../src/models/Attribute');
const deviceController = require('../src/controllers/device');

function createResponse() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

test('API updateAttributes chi $set field duoc gui, khong ghi de cau hinh moi', async () => {
  const existing = new Attribute({
    deviceId: 'esp32_test',
    weather_irrigation_enabled: true,
    latitude: 20.5,
    longitude: 105.5,
    rain_probability_threshold: 80,
    rain_amount_threshold: 4,
    forecast_hours: 6,
    critical_soil_threshold: 12,
    max_defer_minutes: 240,
    max_watering_seconds: 45,
  });
  const originalFindOne = Attribute.findOne;
  const originalFindOneAndUpdate = Attribute.findOneAndUpdate;
  let capturedUpdate;

  Attribute.findOne = async () => existing;
  Attribute.findOneAndUpdate = async (_filter, update) => {
    capturedUpdate = update;
    return existing;
  };

  try {
    const req = {
      user: { role: 'admin' },
      params: { id: 'esp32_test' },
      body: { safe_min_temperature: 20 },
    };
    const res = createResponse();

    await deviceController.updateAttributes(req, res);

    assert.equal(res.statusCode, 200);
    assert.deepEqual(capturedUpdate, { $set: { safe_min_temperature: 20 } });
    assert.equal(existing.weather_irrigation_enabled, true);
    assert.equal(existing.latitude, 20.5);
    assert.equal(existing.max_watering_seconds, 45);
  } finally {
    Attribute.findOne = originalFindOne;
    Attribute.findOneAndUpdate = originalFindOneAndUpdate;
  }
});

test('API updateAttributes validate nguong moi voi Attribute da luu', async () => {
  const existing = new Attribute({
    deviceId: 'esp32_test',
    safe_min_soil_humidity: 30,
    safe_max_soil_humidity: 70,
    critical_soil_threshold: 15,
  });
  const originalFindOne = Attribute.findOne;
  const originalFindOneAndUpdate = Attribute.findOneAndUpdate;
  let updateCalled = false;

  Attribute.findOne = async () => existing;
  Attribute.findOneAndUpdate = async () => {
    updateCalled = true;
  };

  try {
    const req = {
      user: { role: 'admin' },
      params: { id: 'esp32_test' },
      body: { critical_soil_threshold: 40 },
    };
    const res = createResponse();

    await deviceController.updateAttributes(req, res);

    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /safe_min_soil_humidity/);
    assert.equal(updateCalled, false);
  } finally {
    Attribute.findOne = originalFindOne;
    Attribute.findOneAndUpdate = originalFindOneAndUpdate;
  }
});
