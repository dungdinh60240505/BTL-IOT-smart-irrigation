import {
  getDeviceAssetId,
  getSoilHealth,
  getThresholds,
  isWaterLow,
  type GreenhouseAsset,
  type GreenhouseDevice,
  type GreenhouseTelemetry,
  type SoilHealth,
  type Thresholds,
} from '../dashboard/greenhouse-3d-types'

export type TwinStatus = 'ok' | 'warning' | 'critical' | 'offline'

export const STALE_AFTER_MS = 60_000

export const STATUS_COLOR: Record<TwinStatus, string> = {
  ok: '#10b981',
  warning: '#f59e0b',
  critical: '#ef4444',
  offline: '#94a3b8',
}

export const STATUS_LABEL: Record<TwinStatus, string> = {
  ok: 'Tốt',
  warning: 'Chú ý',
  critical: 'Nguy cấp',
  offline: 'Mất kết nối',
}

export interface TwinSection {
  id: string
  name: string
  deviceId: string | null
  deviceName: string
  deviceCount: number
  online: boolean
  pumpOn: boolean
  telemetry: GreenhouseTelemetry | null
  thresholds: Thresholds
  tempRange: [number | null, number | null]
  soilHealth: SoilHealth
  waterLow: boolean
  stale: boolean
  health: number | null
  status: TwinStatus
  alerts: string[]
}

/** Điểm sức khoẻ 0–100 dựa trên độ ẩm đất so với ngưỡng an toàn. */
export function computeHealth(soil: number | null, th: Thresholds): number | null {
  if (soil === null) return null
  const min = Math.min(th.soilMin, th.soilMax)
  const max = Math.max(th.soilMin, th.soilMax)
  if (soil >= min && soil <= max) {
    const half = (max - min) / 2 || 1
    const mid = (min + max) / 2
    return Math.round(70 + 30 * (1 - Math.abs(soil - mid) / half))
  }
  const dist = soil < min ? min - soil : soil - max
  return Math.max(0, Math.round(70 - dist * 2.5))
}

export function isStale(ts: string | null | undefined, now: number): boolean {
  if (!ts) return false
  const t = new Date(ts).getTime()
  return Number.isFinite(t) && now - t > STALE_AFTER_MS
}

export function buildSections(
  assets: GreenhouseAsset[],
  devices: GreenhouseDevice[],
  telemetryByDevice: Record<string, GreenhouseTelemetry>,
  pumpStatesByDevice: Record<string, boolean>,
  now: number,
): TwinSection[] {
  return assets.map((asset) => {
    const list = devices.filter((d) => getDeviceAssetId(d) === asset._id)
    const primary = list.find((d) => telemetryByDevice[d._id]) ?? list[0] ?? null
    const telemetry = primary ? telemetryByDevice[primary._id] ?? null : null
    const thresholds = getThresholds(primary)
    const attrs = primary?.attributes
    const tempRange: [number | null, number | null] = [
      attrs?.safe_min_temperature ?? null,
      attrs?.safe_max_temperature ?? null,
    ]
    const soilHealth = getSoilHealth(telemetry?.soil_humidity ?? null, thresholds)
    const waterLow = isWaterLow(telemetry?.water_level ?? null, thresholds)
    const online = list.some((d) => d.online)
    const pumpOn = list.some((d) => Boolean(pumpStatesByDevice[d._id]))
    const stale = online && isStale(telemetry?.timestamp, now)
    const health = computeHealth(telemetry?.soil_humidity ?? null, thresholds)

    const alerts: string[] = []
    if (!primary) alerts.push('Chưa gắn thiết bị')
    else if (!online) alerts.push('Thiết bị mất kết nối')
    if (stale) alerts.push('Dữ liệu cũ hơn 60 giây')
    if (soilHealth === 'dry') alerts.push('Đất khô, dưới ngưỡng an toàn')
    if (soilHealth === 'wet') alerts.push('Đất quá ẩm, vượt ngưỡng an toàn')
    if (waterLow) alerts.push('Mực nước trong bồn thấp')
    const temp = telemetry?.temperature ?? null
    if (temp !== null) {
      if (tempRange[1] !== null && temp > tempRange[1]) alerts.push('Nhiệt độ cao')
      if (tempRange[0] !== null && temp < tempRange[0]) alerts.push('Nhiệt độ thấp')
    }

    let status: TwinStatus = 'ok'
    if (!online) status = 'offline'
    else if (waterLow || (health !== null && health < 50)) status = 'critical'
    else if (alerts.length > 0 || (health !== null && health < 80)) status = 'warning'

    return {
      id: asset._id,
      name: asset.name,
      deviceId: primary?._id ?? null,
      deviceName: primary?.name ?? '—',
      deviceCount: list.length,
      online,
      pumpOn,
      telemetry,
      thresholds,
      tempRange,
      soilHealth,
      waterLow,
      stale,
      health,
      status,
      alerts,
    }
  })
}

export function overallHealth(sections: TwinSection[]): number | null {
  const values = sections
    .filter((s) => s.online && s.health !== null)
    .map((s) => s.health as number)
  if (values.length === 0) return null
  return Math.round(values.reduce((a, b) => a + b, 0) / values.length)
}

/** Mực nước bồn dùng chung: lấy mức thấp nhất trong các trạm đang online. */
export function tankLevel(sections: TwinSection[]): number | null {
  const values = sections
    .filter((s) => s.online && s.telemetry?.water_level != null)
    .map((s) => s.telemetry!.water_level as number)
  return values.length ? Math.min(...values) : null
}
