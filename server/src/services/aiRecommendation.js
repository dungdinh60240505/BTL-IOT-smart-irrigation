'use strict';

// AI khuyến nghị tưới: dự đoán độ ẩm đất từ cảm biến + dự báo thời tiết.
// Đây là dự đoán thống kê (hồi quy tuyến tính trên đoạn đất đang khô dần), KHÔNG tự bật bơm.
// Hàm computeRecommendation là hàm thuần để dễ kiểm thử; controller lo việc đọc DB / thời tiết.

const BUCKET_MIN = 2;          // gộp số đo theo khoảng 2 phút
const WINDOW_MIN = 60;         // chỉ nhìn 60 phút gần nhất
const MIN_BUCKETS = 10;        // cần >= 10 khoảng (~20 phút) mới ước lượng được xu hướng
const MAX_SAMPLE_AGE_MS = 10 * 60 * 1000;
const JUMP_PERCENT = 1.5;      // độ ẩm tăng đột ngột > 1.5% giữa 2 khoảng = vừa tưới/mưa
const WATER_WITHIN_MIN = 60;   // dự kiến chạm ngưỡng trong <= 60 phút thì khuyên tưới
const LEAD_MIN = 15;           // nên tưới sớm hơn thời điểm chạm ngưỡng ~15 phút
const HORIZON_MIN = 120;       // nhìn dự báo mưa 2 giờ tới
const RAIN_MARGIN = 3;         // cho phép đất xuống thấp hơn ngưỡng tối đa 3% khi chờ mưa
const DEFAULT_MAX_WATERING_MIN = 10;
const DEFAULT_RISE_PER_MIN = positiveEnv('AI_RISE_PER_MIN', 2.2); // %/phút khi bơm chạy (ước tính)

function positiveEnv(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const round1 = (v) => Math.round(v * 10) / 10;
const avg = (values) => values.reduce((a, b) => a + b, 0) / values.length;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function toMs(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  return Date.parse(value);
}

function formatClock(ms) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(ms));
}

function normalizeThresholds(raw = {}) {
  const pick = (v, fallback) => (finite(v) ? v : fallback);
  const soilMin = pick(raw.soilMin, 30);
  const soilMax = Math.max(soilMin + 1, pick(raw.soilMax, 70));
  return {
    soilMin,
    soilMax,
    waterMin: pick(raw.waterMin, 20),
    criticalSoil: pick(raw.criticalSoil, 15),
    rainProbThreshold: pick(raw.rainProbThreshold, 70),
    rainAmountThreshold: pick(raw.rainAmountThreshold, 2),
    maxWateringSeconds: pick(raw.maxWateringSeconds, 180),
    target: soilMin + 0.55 * (soilMax - soilMin),
  };
}

/** Gộp số đo thành các khoảng 2 phút (m = phút so với bây giờ, âm = quá khứ). Cũ nhất đứng trước. */
function bucketize(samples, nowMs) {
  const sums = new Map();
  for (const sample of samples) {
    const t = toMs(sample.timestamp);
    const soil = sample.soil_humidity;
    if (!Number.isFinite(t) || !finite(soil)) continue;
    const ageMin = Math.max(0, (nowMs - t) / 60000);
    if (ageMin >= WINDOW_MIN) continue;
    const idx = Math.floor(ageMin / BUCKET_MIN);
    const entry = sums.get(idx) || { sum: 0, n: 0 };
    entry.sum += soil;
    entry.n += 1;
    sums.set(idx, entry);
  }
  return [...sums.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([idx, e]) => ({ m: -(idx * BUCKET_MIN + BUCKET_MIN / 2), soil: e.sum / e.n }));
}

/** Chỉ giữ đoạn sau lần độ ẩm tăng đột ngột gần nhất (tưới/mưa), để không làm sai xu hướng khô. */
function dryingSegment(buckets) {
  let start = 0;
  for (let i = 1; i < buckets.length; i += 1) {
    if (buckets[i].soil - buckets[i - 1].soil > JUMP_PERCENT) start = i;
  }
  return buckets.slice(start);
}

function regress(points) {
  const mx = avg(points.map((p) => p.x));
  const my = avg(points.map((p) => p.y));
  let sxx = 0; let sxy = 0; let syy = 0;
  for (const p of points) {
    sxx += (p.x - mx) ** 2;
    sxy += (p.x - mx) * (p.y - my);
    syy += (p.y - my) ** 2;
  }
  const slope = sxx > 0 ? sxy / sxx : 0;
  let ssRes = 0;
  for (const p of points) ssRes += (p.y - (my + slope * (p.x - mx))) ** 2;
  const r2 = syy < 1e-9 ? 0.6 : clamp(1 - ssRes / syy, 0, 1);
  return { slope, r2 };
}

function rainOutlook(weather, nowMs, th) {
  const none = { status: 'UNAVAILABLE', slots: [], probability: null, amountMm: null, waitStartMin: null, expected: false };
  if (!weather || weather.status !== 'AVAILABLE' || !Array.isArray(weather.hourly)) return none;
  const endMs = nowMs + HORIZON_MIN * 60000;
  const slots = [];
  let amount = 0;
  let probability = 0;
  let first = null;
  for (const p of weather.hourly) {
    const endT = p.time * 1000;
    const startT = (finite(p.precipitationIntervalStart) ? p.precipitationIntervalStart : p.time - 3600) * 1000;
    if (!Number.isFinite(endT) || endT <= nowMs || startT >= endMs) continue;
    const prob = finite(p.precipitationProbability) ? p.precipitationProbability : 0;
    const mm = finite(p.precipitation) ? p.precipitation : 0;
    const slot = {
      fromMin: Math.max(0, Math.round((startT - nowMs) / 60000)),
      toMin: Math.min(HORIZON_MIN, Math.round((endT - nowMs) / 60000)),
      probability: prob,
      amountMm: round1(mm),
    };
    slots.push(slot);
    amount += mm;
    probability = Math.max(probability, prob);
    if (!first && prob >= th.rainProbThreshold) first = slot;
  }
  return {
    status: 'AVAILABLE',
    slots,
    probability: slots.length ? probability : null,
    amountMm: round1(amount),
    waitStartMin: first ? first.fromMin : null,
    expected: Boolean(first) && amount >= th.rainAmountThreshold,
  };
}

function computeRecommendation(input) {
  const nowMs = input.nowMs;
  const th = normalizeThresholds(input.thresholds);
  const latest = input.latest || null;
  const rise = finite(input.risePerMin) && input.risePerMin > 0 ? input.risePerMin : DEFAULT_RISE_PER_MIN;
  const outlook = rainOutlook(input.weather, nowMs, th);

  const common = {
    generatedAt: new Date(nowMs).toISOString(),
    autoMode: Boolean(input.autoMode),
    pumpOn: Boolean(input.pumpOn),
    thresholds: { soilMin: th.soilMin, soilMax: th.soilMax, waterMin: th.waterMin },
    inputs: {
      temperature: finite(latest?.temperature) ? latest.temperature : null,
      humidity: finite(latest?.humidity) ? latest.humidity : null,
      soilHumidity: finite(latest?.soil_humidity) ? latest.soil_humidity : null,
      waterLevel: finite(latest?.water_level) ? latest.water_level : null,
      measuredAt: latest?.timestamp ? new Date(toMs(latest.timestamp)).toISOString() : null,
    },
    weather: {
      status: outlook.status,
      rainProbability2h: outlook.probability,
      rainAmount2h: outlook.amountMm,
      slots: outlook.slots,
    },
    risePerMinute: rise,
  };
  const done = (kind, headline, reason, extra = {}) => ({
    ...common, kind, headline, reason, confidence: 0, soil: null, suggestion: null,
    series: { history: [], predicted: [], withWatering: [] }, ...extra,
  });

  if (!input.online) return done('nodata', 'Chưa thể khuyến nghị', 'Thiết bị đang offline nên AI không có số đo mới.');
  const measuredMs = latest ? toMs(latest.timestamp) : NaN;
  if (!Number.isFinite(measuredMs) || nowMs - measuredMs > MAX_SAMPLE_AGE_MS) {
    return done('nodata', 'Chưa thể khuyến nghị', 'Số đo cảm biến đã cũ hơn 10 phút nên AI chưa đánh giá được.');
  }
  if (input.pumpOn) {
    return done('running', 'Máy bơm đang chạy', 'AI sẽ đánh giá lại sau khi máy bơm tắt.', {
      soil: { current: finite(latest.soil_humidity) ? round1(latest.soil_humidity) : null, predicted60: null, slopePerHour: null, etaMinutes: null },
    });
  }

  const buckets = bucketize(input.samples || [], nowMs);
  const history = buckets.map((b) => ({ m: b.m, soil: round1(b.soil) }));
  const segment = dryingSegment(buckets);
  if (segment.length < MIN_BUCKETS) {
    const reason = buckets.length >= MIN_BUCKETS
      ? 'Vừa có đợt tưới hoặc mưa làm độ ẩm tăng, AI đang chờ thêm số đo để ước lượng xu hướng mới.'
      : `Mới có ${buckets.length} khoảng số đo trong 60 phút qua, AI cần ít nhất ${MIN_BUCKETS} (khoảng 20 phút) để ước lượng xu hướng.`;
    return done('nodata', 'Chưa thể khuyến nghị', reason, { series: { history, predicted: [], withWatering: [] } });
  }

  const { slope: k, r2 } = regress(segment.map((b) => ({ x: b.m, y: b.soil })));
  const cur = avg(segment.slice(-3).map((b) => b.soil));
  const confidence = Math.round(Math.min(95, (r2 * 0.7 + Math.min(1, segment.length / 30) * 0.3) * 100));
  const pred = (t) => Math.max(0, cur + k * t);
  const eta = cur <= th.soilMin ? 0 : k < -0.005 ? (cur - th.soilMin) / -k : Infinity;

  const soil = {
    current: round1(cur),
    predicted60: round1(pred(60)),
    slopePerHour: round1(k * 60),
    etaMinutes: Number.isFinite(eta) ? Math.round(eta) : null,
  };
  const predicted = [];
  for (let t = 0; t <= HORIZON_MIN; t += 6) predicted.push({ m: t, soil: round1(pred(t)) });
  const finish = (kind, headline, reason, extra = {}) => done(kind, headline, reason, {
    confidence, soil, series: { history, predicted, withWatering: [] }, ...extra,
  });

  const water = common.inputs.waterLevel;
  const waterLow = finite(water) && water < th.waterMin;
  const weatherNote = outlook.status === 'UNAVAILABLE'
    ? ' Không lấy được dự báo thời tiết nên khuyến nghị chỉ dựa trên cảm biến.' : '';

  if (cur > th.soilMax) {
    return finish('idle', 'Chưa cần tưới',
      `Đất đang ẩm ${Math.round(cur)}%, cao hơn ngưỡng an toàn ${th.soilMax}%. Tưới thêm có thể gây úng.${waterLow ? ` Lưu ý: mực nước bồn đang thấp (${Math.round(water)}%).` : ''}${weatherNote}`);
  }

  if (cur > th.criticalSoil && outlook.expected && pred(outlook.waitStartMin) >= th.soilMin - RAIN_MARGIN) {
    return finish('wait', 'Nên chờ mưa, chưa cần tưới',
      `Dự báo mưa khoảng ${outlook.amountMm} mm trong 2 giờ tới (xác suất đến ${outlook.probability}%), bắt đầu sau ~${outlook.waitStartMin} phút. Đất dự kiến còn ${Math.round(pred(outlook.waitStartMin))}%, chưa xuống dưới ngưỡng nguy hiểm.`);
  }

  if (eta <= WATER_WITHIN_MIN) {
    if (waterLow) {
      return finish('refill', 'Nên châm nước vào bồn trước',
        `Mực nước bồn chỉ còn ${Math.round(water)}%, dưới ngưỡng ${th.waterMin}%. Tưới lúc này có thể làm bơm chạy khô.${weatherNote}`);
    }
    const startIn = Math.max(0, Math.round(eta - LEAD_MIN));
    const v0 = pred(startIn);
    const maxMin = Math.max(1, Math.floor(th.maxWateringSeconds / 60) || DEFAULT_MAX_WATERING_MIN);
    const wanted = Math.max(1, Math.round((th.target - v0) / rise));
    const duration = Math.min(maxMin, wanted);
    const vEnd = Math.min(th.soilMax, v0 + rise * duration);
    const times = new Set([startIn, Math.min(HORIZON_MIN, startIn + duration)]);
    for (let t = startIn; t <= HORIZON_MIN; t += 6) times.add(t);
    const withWatering = [...times].filter((t) => t <= HORIZON_MIN).sort((a, b) => a - b).map((t) => {
      const e = t - startIn;
      const value = e <= duration ? Math.min(th.soilMax, v0 + rise * e) : Math.max(0, vEnd + k * (e - duration));
      return { m: t, soil: round1(value) };
    });
    const startAtMs = nowMs + startIn * 60000;
    const headline = startIn < 1
      ? `Nên tưới ngay, khoảng ${duration} phút`
      : `Nên tưới lúc ${formatClock(startAtMs)}, khoảng ${duration} phút`;
    const why = cur <= th.soilMin
      ? `Đất đã xuống ${Math.round(cur)}%, chạm ngưỡng ${th.soilMin}%.`
      : `Đất đang khô dần ${round1(-k * 60)}%/giờ và dự kiến chạm ngưỡng ${th.soilMin}% sau ~${Math.round(eta)} phút.`;
    const rainText = outlook.status === 'UNAVAILABLE' ? weatherNote.trim()
      : outlook.expected ? 'Có dự báo mưa nhưng đất sẽ xuống dưới ngưỡng an toàn trước khi mưa tới.'
        : 'Không có mưa đáng kể trong 2 giờ tới.';
    const limitText = wanted > duration ? ` Thời lượng bị giới hạn ${maxMin} phút theo cấu hình tưới tối đa.` : '';
    return finish('water', headline, `${why} ${rainText}${limitText}`, {
      suggestion: {
        startInMinutes: startIn,
        startAt: new Date(startAtMs).toISOString(),
        durationMinutes: duration,
        targetSoil: round1(th.target),
        limitedByMaxWatering: wanted > duration,
      },
      series: { history, predicted, withWatering },
    });
  }

  const nextText = Number.isFinite(eta)
    ? `Đất khô chậm ${round1(-k * 60)}%/giờ. Dự kiến cần tưới khoảng ${formatClock(nowMs + Math.max(0, eta - LEAD_MIN) * 60000)}.`
    : 'Chưa thấy xu hướng khô đi.';
  return finish('idle', 'Chưa cần tưới',
    `${nextText}${waterLow ? ` Lưu ý: mực nước bồn đang thấp (${Math.round(water)}%), nên châm thêm.` : ''}${weatherNote}`);
}

module.exports = {
  computeRecommendation,
  bucketize,
  dryingSegment,
  regress,
  rainOutlook,
  normalizeThresholds,
  constants: Object.freeze({ MIN_BUCKETS, MAX_SAMPLE_AGE_MS, WATER_WITHIN_MIN, LEAD_MIN, HORIZON_MIN, DEFAULT_RISE_PER_MIN }),
};
