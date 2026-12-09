'use client'

import { useCallback, useEffect, useState } from 'react'
import { Bot, RefreshCw } from 'lucide-react'
import { apiRequest } from '@/lib/api'

export type AiKind = 'water' | 'wait' | 'refill' | 'idle' | 'nodata' | 'running'
interface Point {
  m: number
  soil: number
}
export interface AiRecommendation {
  deviceId: string
  generatedAt: string
  autoMode: boolean
  pumpOn: boolean
  kind: AiKind
  headline: string
  reason: string
  confidence: number
  thresholds: { soilMin: number; soilMax: number; waterMin: number }
  inputs: {
    temperature: number | null
    humidity: number | null
    soilHumidity: number | null
    waterLevel: number | null
    measuredAt: string | null
  }
  weather: {
    status: 'AVAILABLE' | 'UNAVAILABLE'
    rainProbability2h: number | null
    rainAmount2h: number | null
    slots: { fromMin: number; toMin: number; probability: number; amountMm: number }[]
  }
  soil: { current: number | null; predicted60: number | null; slopePerHour: number | null; etaMinutes: number | null } | null
  suggestion: {
    startInMinutes: number
    startAt: string
    durationMinutes: number
    targetSoil: number
    limitedByMaxWatering: boolean
  } | null
  series: { history: Point[]; predicted: Point[]; withWatering: Point[] }
  risePerMinute: number
}

export interface AiLogItem {
  id: number
  time: string
  text: string
}

const clock = (ms: number) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms))

const KIND: Record<AiKind, { label: string; badge: string }> = {
  water: { label: 'Nên tưới', badge: 'bg-amber-100 text-amber-800' },
  wait: { label: 'Chờ mưa', badge: 'bg-sky-100 text-sky-800' },
  refill: { label: 'Châm nước', badge: 'bg-red-100 text-red-700' },
  idle: { label: 'Ổn định', badge: 'bg-emerald-100 text-emerald-700' },
  nodata: { label: 'Thiếu dữ liệu', badge: 'bg-slate-100 text-slate-600' },
  running: { label: 'Đang tưới', badge: 'bg-blue-100 text-blue-700' },
}

/** Lấy khuyến nghị từ backend, tự làm mới mỗi 60 giây khi tab đang hiển thị. */
export function useAiRecommendation(deviceId: string | null, enabled: boolean) {
  const [data, setData] = useState<AiRecommendation | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const reload = useCallback(async () => {
    if (!deviceId || !enabled) return
    setLoading(true)
    try {
      setData(await apiRequest<AiRecommendation>(`/api/devices/${deviceId}/ai-recommendation`))
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được khuyến nghị')
    } finally {
      setLoading(false)
    }
  }, [deviceId, enabled])

  useEffect(() => {
    if (!deviceId || !enabled) {
      setData(null)
      return
    }
    void reload()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void reload()
    }, 60_000)
    return () => window.clearInterval(timer)
  }, [deviceId, enabled, reload])

  return { data, error, loading, reload }
}

/** Dữ liệu mẫu cho chế độ mô phỏng (không gọi server). */
export function buildDemoRecommendation(nowMs: number): AiRecommendation {
  const k = -0.125
  const cur = 35
  const startIn = 26
  const duration = 3
  const rise = 2.2
  const history: Point[] = Array.from({ length: 30 }, (_, i) => ({
    m: -58 + i * 2,
    soil: Math.round((42.5 + k * (i * 2 + 2) + Math.sin(i * 1.7) * 0.3) * 10) / 10,
  }))
  const predicted: Point[] = []
  for (let t = 0; t <= 120; t += 6) predicted.push({ m: t, soil: Math.round((cur + k * t) * 10) / 10 })
  const v0 = cur + k * startIn
  const vEnd = v0 + rise * duration
  const times = new Set<number>([startIn, startIn + duration])
  for (let t = startIn; t <= 120; t += 6) times.add(t)
  const withWatering = [...times].sort((a, b) => a - b).map((t) => {
    const e = t - startIn
    const v = e <= duration ? v0 + rise * e : vEnd + k * (e - duration)
    return { m: t, soil: Math.round(v * 10) / 10 }
  })
  return {
    deviceId: 'demo',
    generatedAt: new Date(nowMs).toISOString(),
    autoMode: false,
    pumpOn: false,
    kind: 'water',
    headline: `Nên tưới lúc ${clock(nowMs + startIn * 60_000)}, khoảng ${duration} phút`,
    reason: 'Đất đang khô dần 7.5%/giờ và dự kiến chạm ngưỡng 30% sau ~40 phút. Không có mưa đáng kể trong 2 giờ tới. (Dữ liệu mô phỏng)',
    confidence: 92,
    thresholds: { soilMin: 30, soilMax: 70, waterMin: 20 },
    inputs: { temperature: 33.1, humidity: 58, soilHumidity: cur, waterLevel: 64, measuredAt: new Date(nowMs).toISOString() },
    weather: {
      status: 'AVAILABLE',
      rainProbability2h: 5,
      rainAmount2h: 0,
      slots: [
        { fromMin: 0, toMin: 60, probability: 5, amountMm: 0 },
        { fromMin: 60, toMin: 120, probability: 5, amountMm: 0 },
      ],
    },
    soil: { current: cur, predicted60: Math.round((cur + k * 60) * 10) / 10, slopePerHour: k * 60, etaMinutes: 40 },
    suggestion: { startInMinutes: startIn, startAt: new Date(nowMs + startIn * 60_000).toISOString(), durationMinutes: duration, targetSoil: 52, limitedByMaxWatering: false },
    series: { history, predicted, withWatering },
    risePerMinute: rise,
  }
}

function AiChart({ rec }: { rec: AiRecommendation }) {
  const W = 640
  const H = 250
  const L = 44
  const B = 34
  const X = (t: number) => L + ((t + 60) * (W - L - 12)) / 180
  const Y = (v: number) => H - B - ((Math.max(10, Math.min(90, v)) - 10) / 80) * (H - B - 14)
  const base = new Date(rec.generatedAt).getTime()
  const pts = (list: Point[]) => list.map((p) => `${X(p.m).toFixed(1)},${Y(p.soil).toFixed(1)}`).join(' ')
  const { series, thresholds, suggestion } = rec

  if (series.history.length === 0) {
    return <p className="grid h-[220px] place-items-center text-sm text-slate-400">Chưa đủ dữ liệu để vẽ dự đoán</p>
  }
  const last = series.history[series.history.length - 1]
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label="Biểu đồ độ ẩm đất và dự đoán">
      {[20, 40, 60, 80].map((v) => (
        <g key={v}>
          <line x1={L} x2={W - 12} y1={Y(v)} y2={Y(v)} stroke="#e2e8f0" />
          <text x={6} y={Y(v) + 4} fontSize={11} fill="#94a3b8">{v}%</text>
        </g>
      ))}
      {[
        { v: thresholds.soilMin, text: `Ngưỡng ${thresholds.soilMin}%`, color: '#b45309' },
        { v: thresholds.soilMax, text: `Ngưỡng ${thresholds.soilMax}%`, color: '#dc2626' },
      ].map((th) => (
        <g key={th.text}>
          <line x1={L} x2={W - 12} y1={Y(th.v)} y2={Y(th.v)} stroke={th.color} strokeDasharray="5 4" opacity={0.8} />
          <text x={L + 6} y={Y(th.v) - 4} fontSize={11} fill={th.color}>{th.text}</text>
        </g>
      ))}
      {rec.weather.slots.map((s, i) => {
        const h = (s.probability / 100) * 46
        return (
          <g key={i}>
            <rect x={X(s.fromMin) + 2} y={H - B - h} width={Math.max(0, X(s.toMin) - X(s.fromMin) - 4)} height={h} fill="#0284c7" opacity={0.25} />
            <text x={(X(s.fromMin) + X(s.toMin)) / 2} y={H - B - h - 4} fontSize={11} textAnchor="middle" fill="#0369a1">{s.probability}%</text>
          </g>
        )
      })}
      {[-60, -30, 0, 30, 60, 90, 120].map((t) => (
        <text key={t} x={X(t)} y={H - 12} fontSize={11} textAnchor="middle" fill="#94a3b8">{clock(base + t * 60_000)}</text>
      ))}
      <polyline points={pts(series.history)} fill="none" stroke="#0d9488" strokeWidth={2.5} />
      {series.predicted.length > 0 && <polyline points={pts(series.predicted)} fill="none" stroke="#64748b" strokeWidth={2} strokeDasharray="6 5" />}
      {series.withWatering.length > 0 && <polyline points={pts(series.withWatering)} fill="none" stroke="#059669" strokeWidth={2.5} strokeDasharray="3 4" />}
      {suggestion && (
        <g>
          <line x1={X(suggestion.startInMinutes)} x2={X(suggestion.startInMinutes)} y1={10} y2={H - B} stroke="#d97706" strokeWidth={1.5} />
          <text x={X(suggestion.startInMinutes) + 5} y={22} fontSize={12} fontWeight={700} fill="#b45309">AI đề xuất {clock(new Date(suggestion.startAt).getTime())}</text>
        </g>
      )}
      <line x1={X(0)} x2={X(0)} y1={10} y2={H - B} stroke="#0f172a" strokeOpacity={0.45} />
      <circle cx={X(0)} cy={Y(last.soil)} r={4.5} fill="#0d9488" />
      <text x={X(0) - 5} y={22} fontSize={12} textAnchor="end" fill="#0f172a">Bây giờ</text>
    </svg>
  )
}

interface SectionProps {
  rec: AiRecommendation | null
  loading: boolean
  error: string | null
  onReload: () => void
  canAccept: boolean
  acceptHint?: string
  snoozeUntil: number | null
  accepted: { until: number } | null
  now: number
  log: AiLogItem[]
  demo: boolean
  onAccept: () => void
  onIgnore: () => void
}

export function AiRecommendationSection(p: SectionProps) {
  const { rec } = p
  const snoozed = p.snoozeUntil !== null && p.snoozeUntil > p.now
  const pending = rec?.kind === 'water' && !rec.autoMode && !snoozed && !p.accepted
  const remain = p.accepted ? Math.max(0, Math.ceil((p.accepted.until - p.now) / 1000)) : 0
  const countdown = `${String(Math.floor(remain / 60)).padStart(2, '0')}:${String(remain % 60).padStart(2, '0')}`
  const k = rec ? KIND[rec.kind] : null

  return (
    <div className="grid gap-4 xl:grid-cols-[380px_minmax(0,1fr)]">
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" aria-live="polite">
        <div className="flex items-start justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Bot className="size-4 text-emerald-600" /> AI khuyến nghị
          </h2>
          <div className="flex items-center gap-2">
            {k && <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${k.badge}`}>{k.label}</span>}
            {!p.demo && (
              <button onClick={p.onReload} disabled={p.loading} aria-label="Làm mới khuyến nghị" className="rounded-full p-1 text-slate-400 hover:bg-slate-100 disabled:opacity-40">
                <RefreshCw className={`size-4 ${p.loading ? 'animate-spin' : ''}`} />
              </button>
            )}
          </div>
        </div>

        {!rec && (
          <p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm text-slate-500">
            {p.error ? `Không tải được khuyến nghị: ${p.error}` : p.loading ? 'AI đang phân tích dữ liệu...' : 'Chưa có thiết bị để AI phân tích.'}
          </p>
        )}

        {rec && (
          <>
            <p className="mt-3 text-lg font-bold leading-snug text-slate-900">{rec.headline}</p>
            <p className="mt-1 text-sm text-slate-500">{rec.reason}</p>

            {rec.soil && rec.soil.predicted60 !== null && (
              <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                <Stat label="Độ ẩm đất hiện tại" value={`${rec.soil.current ?? '--'}%`} />
                <Stat label="Dự đoán sau 60 phút" value={`${rec.soil.predicted60}%`} />
                <Stat label="Chạm ngưỡng sau" value={rec.soil.etaMinutes !== null ? `${rec.soil.etaMinutes} phút` : '—'} />
                <Stat label="Tốc độ thay đổi" value={`${rec.soil.slopePerHour ?? '--'}%/giờ`} />
              </dl>
            )}

            <p className="mt-3 text-xs text-slate-400">Dữ liệu AI đã dùng</p>
            <div className="mt-1 flex flex-wrap gap-1.5 text-xs">
              {rec.inputs.temperature !== null && <Chip>🌡 {rec.inputs.temperature.toFixed(1)}°C trong nhà kính</Chip>}
              {rec.inputs.soilHumidity !== null && <Chip>💧 Đất {Math.round(rec.inputs.soilHumidity)}%</Chip>}
              {rec.inputs.humidity !== null && <Chip>💨 Ẩm KK {Math.round(rec.inputs.humidity)}%</Chip>}
              {rec.inputs.waterLevel !== null && <Chip>🪣 Bồn {Math.round(rec.inputs.waterLevel)}%</Chip>}
              <Chip>
                {rec.weather.status === 'AVAILABLE'
                  ? `☔ Mưa 2h tới: ${rec.weather.rainProbability2h ?? 0}% · ${rec.weather.rainAmount2h ?? 0} mm`
                  : '☔ Chưa có dự báo thời tiết'}
              </Chip>
            </div>

            {rec.confidence > 0 && (
              <>
                <p className="mt-3 text-xs text-slate-400">Độ tin cậy {rec.confidence}%</p>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100">
                  <div className="h-full rounded-full bg-emerald-500" style={{ width: `${rec.confidence}%` }} />
                </div>
              </>
            )}

            {rec.autoMode && (
              <p className="mt-4 rounded-xl bg-sky-50 p-3 text-xs text-sky-800">
                Đang bật &quot;Tự động theo thời tiết&quot; nên hệ thống tự điều khiển máy bơm. Khuyến nghị này chỉ để tham khảo.
              </p>
            )}
            {p.accepted && (
              <p className="mt-4 rounded-xl bg-emerald-50 p-3 text-xs text-emerald-800">
                Bạn đã chấp nhận. Máy bơm sẽ tự tắt sau <b>{countdown}</b>.
              </p>
            )}
            {snoozed && !p.accepted && (
              <p className="mt-4 rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
                Bạn đã bỏ qua. AI sẽ gợi ý lại sau {clock(p.snoozeUntil as number)}.
              </p>
            )}

            {!rec.autoMode && rec.kind === 'water' && (
              <div className="mt-4 flex gap-2">
                <button
                  disabled={!pending || !p.canAccept}
                  title={p.acceptHint}
                  onClick={p.onAccept}
                  className="flex-1 whitespace-nowrap rounded-xl bg-emerald-600 px-2 py-2 text-[13px] font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  ✔ Chấp nhận, bật bơm
                </button>
                <button
                  disabled={!pending}
                  onClick={p.onIgnore}
                  className="flex-1 whitespace-nowrap rounded-xl border border-slate-200 px-2 py-2 text-[13px] font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Bỏ qua
                </button>
              </div>
            )}
            {!p.canAccept && p.acceptHint && rec.kind === 'water' && <p className="mt-2 text-xs text-amber-700">{p.acceptHint}</p>}
            {rec.suggestion?.limitedByMaxWatering && (
              <p className="mt-2 text-[11px] text-slate-400">Thời lượng bị giới hạn theo cấu hình tưới tối đa của thiết bị.</p>
            )}
            <p className="mt-3 text-[11px] text-slate-400">Cập nhật lúc {new Date(rec.generatedAt).toLocaleTimeString('vi-VN')}</p>
          </>
        )}
      </section>

      <div className="grid content-start gap-4">
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          {rec ? <AiChart rec={rec} /> : <p className="grid h-[220px] place-items-center text-sm text-slate-400">Chưa có dữ liệu</p>}
          {rec && (
            <p className="mt-1 text-xs text-slate-400">
              Đường liền: độ ẩm đất đo được · nét đứt xám: dự đoán nếu không tưới
              {rec.series.withWatering.length > 0 && ' · nét đứt xanh: nếu tưới theo gợi ý'} · cột xanh: xác suất mưa theo giờ
            </p>
          )}
        </section>
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="mb-2 text-sm font-semibold text-slate-900">Nhật ký quyết định</h2>
          {p.log.length === 0 ? (
            <p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-500">Chưa có quyết định nào. Khi bạn chấp nhận hoặc bỏ qua gợi ý, nó sẽ được ghi lại ở đây.</p>
          ) : (
            <ul className="space-y-1.5">
              {p.log.slice(0, 6).map((l) => (
                <li key={l.id} className="flex gap-3 rounded-lg bg-slate-50 px-3 py-1.5 text-xs">
                  <time className="text-slate-400">{l.time}</time>
                  <span className="text-slate-700">{l.text}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-slate-50 px-3 py-2">
      <dt className="text-slate-400">{label}</dt>
      <dd className="text-base font-semibold tabular-nums text-slate-900">{value}</dd>
    </div>
  )
}

function Chip({ children }: { children: React.ReactNode }) {
  return <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-slate-600">{children}</span>
}
