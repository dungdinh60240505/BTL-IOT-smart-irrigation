'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  Cpu,
  Droplets,
  FlaskConical,
  Layers,
  Power,
  Thermometer,
  Waves,
  Wind,
  X,
} from 'lucide-react'
import {
  getDeviceAssetId,
  formatDateTime,
  formatMetric,
  type GreenhouseAsset,
  type GreenhouseDevice,
  type GreenhouseTelemetry,
} from '../dashboard/greenhouse-3d-types'
import TwinView, { TANK_ID, type TwinFocus, type TwinMode } from './digital-twin-view'
import { apiRequest } from '@/lib/api'
import { AiRecommendationSection, buildDemoRecommendation, useAiRecommendation, type AiLogItem } from './ai-recommendation'
import {
  STATUS_COLOR,
  STATUS_LABEL,
  buildSections,
  overallHealth,
  tankLevel,
  type TwinSection,
} from './digital-twin-utils'

interface Props {
  assets: GreenhouseAsset[]
  devices: GreenhouseDevice[]
  telemetryByDevice: Record<string, GreenhouseTelemetry>
  pumpStatesByDevice: Record<string, boolean>
  onTogglePump: (assetId: string, next: boolean) => void
}

type Tab = 'sections' | 'devices' | 'alerts' | 'activity'
interface TwinEvent {
  id: number
  time: string
  text: string
  tone: 'info' | 'warn' | 'bad'
}

/* ---------- Dữ liệu mô phỏng để kiểm thử khi chưa có phần cứng ---------- */
const DEMO_NAMES = ['Khu vườn chính']
function useDemo(enabled: boolean) {
  const [soil, setSoil] = useState<number[]>([38])
  const [pump, setPump] = useState<Record<string, boolean>>({})
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!enabled) return
    const timer = window.setInterval(() => {
      setTick((t) => t + 1)
      setSoil((prev) =>
        prev.map((v, i) => {
          const on = pump[`demo-dev-${i}`] ?? v < 32
          const next = v + (on ? 2.6 : -0.45) + (Math.random() - 0.5) * 0.4
          return Math.min(92, Math.max(8, next))
        }),
      )
    }, 1000)
    return () => window.clearInterval(timer)
  }, [enabled, pump])

  return useMemo(() => {
    const assets: GreenhouseAsset[] = DEMO_NAMES.map((name, i) => ({ _id: `demo-asset-${i}`, name }))
    const devices: GreenhouseDevice[] = DEMO_NAMES.map((name, i) => ({
      _id: `demo-dev-${i}`,
      name: `ESP32-0${i + 1}`,
      assetId: `demo-asset-${i}`,
      online: true,
      pumpState: 'OFF',
      attributes: { safe_min_temperature: 18, safe_max_temperature: 33 },
    }))
    const now = new Date().toISOString()
    const water = 55 + 45 * Math.sin(tick / 40)
    const telemetry: Record<string, GreenhouseTelemetry> = {}
    const pumps: Record<string, boolean> = {}
    soil.forEach((v, i) => {
      telemetry[`demo-dev-${i}`] = {
        temperature: 29 + 5 * Math.sin(tick / 30 + i),
        humidity: 66 + 6 * Math.sin(tick / 25 + i),
        soil_humidity: v,
        water_level: Math.max(5, water),
        timestamp: now,
      }
      pumps[`demo-dev-${i}`] = pump[`demo-dev-${i}`] ?? v < 32
    })
    return { assets, devices, telemetry, pumps, setPump }
  }, [soil, pump, tick])
}

export default function DigitalTwin({ assets, devices, telemetryByDevice, pumpStatesByDevice, onTogglePump }: Props) {
  const [demoOn, setDemoOn] = useState(false)
  const demo = useDemo(demoOn)
  const [tab, setTab] = useState<Tab>('sections')
  const [mode, setMode] = useState<TwinMode>('analytic')
  const [focus, setFocus] = useState<TwinFocus>('overview')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [events, setEvents] = useState<TwinEvent[]>([])
  const [aiLog, setAiLog] = useState<AiLogItem[]>([])
  const [snoozeUntil, setSnoozeUntil] = useState<number | null>(null)
  const [accepted, setAccepted] = useState<{ until: number } | null>(null)

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [])

  // Chỉ có 1 ESP32: gộp toàn bộ thành 1 khu duy nhất, lấy dữ liệu từ thiết bị chính.
  const real = useMemo(() => {
    const primary =
      devices.find((d) => telemetryByDevice[d._id]) ?? devices.find((d) => d.online) ?? devices[0] ?? null
    if (!primary) return { assets: [] as GreenhouseAsset[], devices: [] as GreenhouseDevice[] }
    const realAsset = assets.find((a) => a._id === getDeviceAssetId(primary))
    const asset: GreenhouseAsset = realAsset ?? { _id: `unit-${primary._id}`, name: primary.name || 'Khu vườn' }
    return { assets: [asset], devices: [{ ...primary, assetId: asset._id }] }
  }, [assets, devices, telemetryByDevice])

  const src = demoOn
    ? { assets: demo.assets, devices: demo.devices, telemetry: demo.telemetry, pumps: demo.pumps }
    : { assets: real.assets, devices: real.devices, telemetry: telemetryByDevice, pumps: pumpStatesByDevice }

  const sections = useMemo(
    () => buildSections(src.assets, src.devices, src.telemetry, src.pumps, now),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [src.assets, src.devices, src.telemetry, src.pumps, Math.floor(now / 5000)],
  )
  const health = overallHealth(sections)
  const level = tankLevel(sections)
  const selected = sections.find((s) => s.id === selectedId) ?? null
  const tankSelected = selectedId === TANK_ID
  const alerts = sections.flatMap((s) => s.alerts.map((a) => ({ s, a })))
  const lastTs = Math.max(0, ...sections.map((s) => (s.telemetry?.timestamp ? new Date(s.telemetry.timestamp).getTime() : 0)))
  const ageSec = lastTs ? Math.max(0, Math.round((now - lastTs) / 1000)) : null
  const live = ageSec !== null && ageSec <= 60

  // Nhật ký đồng bộ: ghi lại mỗi lần trạng thái bơm / kết nối / mức cảnh báo thay đổi
  const prev = useRef<Record<string, { pumpOn: boolean; online: boolean; status: string }>>({})
  const seq = useRef(0)
  useEffect(() => {
    const out: TwinEvent[] = []
    const time = new Date().toLocaleTimeString('vi-VN')
    const push = (text: string, tone: TwinEvent['tone']) => out.push({ id: seq.current++, time, text, tone })
    sections.forEach((s) => {
      const p = prev.current[s.id]
      if (p) {
        if (p.pumpOn !== s.pumpOn) push(`${s.name}: máy bơm ${s.pumpOn ? 'BẬT' : 'TẮT'}`, 'info')
        if (p.online !== s.online) push(`${s.name}: thiết bị ${s.online ? 'đã kết nối lại' : 'mất kết nối'}`, s.online ? 'info' : 'bad')
        if (p.status !== s.status && (s.status === 'warning' || s.status === 'critical'))
          push(`${s.name}: ${STATUS_LABEL[s.status]} — ${s.alerts[0] ?? ''}`, s.status === 'critical' ? 'bad' : 'warn')
      }
      prev.current[s.id] = { pumpOn: s.pumpOn, online: s.online, status: s.status }
    })
    if (out.length) setEvents((e) => [...out.reverse(), ...e].slice(0, 40))
  }, [sections])

  // ---------- AI khuyến nghị ----------
  const unit = sections[0] ?? null
  const unitRef = useRef(unit)
  unitRef.current = unit
  const aiDeviceId = demoOn ? null : real.devices[0]?._id ?? null
  const ai = useAiRecommendation(aiDeviceId, !demoOn)
  const demoRec = useMemo(() => (demoOn ? buildDemoRecommendation(Date.now()) : null), [demoOn])
  const aiRec = demoOn ? demoRec : ai.data
  const snoozeKey = `dt-ai-snooze-${aiDeviceId ?? 'demo'}`
  const snoozed = snoozeUntil !== null && snoozeUntil > now
  const aiHint = aiRec?.kind === 'water' && !aiRec.autoMode && !snoozed && !accepted
  const unassigned = !demoOn && Boolean(unit?.id.startsWith('unit-'))
  const canAccept = Boolean(unit && unit.online && !unassigned)

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(snoozeKey)
      setSnoozeUntil(raw ? Number(raw) : null)
      const saved = window.localStorage.getItem('dt-ai-log')
      if (saved) setAiLog(JSON.parse(saved))
    } catch {
      /* localStorage có thể bị chặn, bỏ qua */
    }
  }, [snoozeKey])

  useEffect(() => {
    if (accepted && now > accepted.until + 5000) setAccepted(null)
  }, [now, accepted])

  const pushAiLog = (text: string) => {
    setAiLog((current) => {
      const next = [{ id: Date.now(), time: new Date().toLocaleTimeString('vi-VN'), text }, ...current].slice(0, 20)
      try {
        window.localStorage.setItem('dt-ai-log', JSON.stringify(next))
      } catch {
        /* bỏ qua */
      }
      return next
    })
  }

  const acceptAi = async () => {
    if (!aiRec?.suggestion || !unit) return
    const minutes = aiRec.suggestion.durationMinutes
    setAccepted({ until: Date.now() + minutes * 60_000 })
    pushAiLog(`Bạn chấp nhận gợi ý AI: bật bơm ${minutes} phút`)
    if (demoOn) {
      const id = unit.deviceId
      if (id) {
        demo.setPump((current) => ({ ...current, [id]: true }))
        window.setTimeout(() => demo.setPump((current) => ({ ...current, [id]: false })), minutes * 60_000)
      }
      return
    }
    onTogglePump(unit.id, true)
    try {
      await apiRequest(`/api/devices/${aiDeviceId}/ai-recommendation/schedule-stop`, {
        method: 'POST',
        body: JSON.stringify({ minutes }),
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'lỗi không rõ'
      pushAiLog(`Không đặt được hẹn giờ tắt bơm (${msg})`)
      window.alert(`Đã gửi lệnh bật bơm nhưng không đặt được hẹn giờ tự tắt: ${msg}. Hãy nhớ tắt bơm thủ công.`)
    }
    window.setTimeout(() => {
      if (!unitRef.current?.pumpOn) {
        setAccepted(null)
        pushAiLog('Máy bơm chưa bật được sau 20 giây, hãy kiểm tra thông báo lỗi')
      }
      void ai.reload()
    }, 20_000)
  }

  const ignoreAi = () => {
    const until = Date.now() + 30 * 60_000
    setSnoozeUntil(until)
    try {
      window.localStorage.setItem(snoozeKey, String(until))
    } catch {
      /* bỏ qua */
    }
    pushAiLog('Bạn bỏ qua gợi ý tưới, AI sẽ đánh giá lại sau 30 phút')
  }

  const toggle = (s: TwinSection) => {
    if (demoOn) {
      if (s.deviceId) demo.setPump((p) => ({ ...p, [s.deviceId!]: !s.pumpOn }))
      return
    }
    onTogglePump(s.id, !s.pumpOn)
  }
  
  return (
    <div className="space-y-4">
    <div className="grid gap-4 xl:grid-cols-[380px_minmax(0,1fr)]">
      {/* ---------------- Panel trái ---------------- */}
      <section className="flex max-h-[720px] flex-col rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex gap-4 border-b border-slate-100 text-sm">
          {([['sections', 'Khu vực'], ['devices', 'Thiết bị'], ['alerts', 'Cảnh báo'], ['activity', 'Hoạt động']] as [Tab, string][]).map(
            ([id, label]) => (
              <button
                key={id}
                onClick={() => setTab(id)}
                className={`relative pb-2 font-medium ${tab === id ? 'border-b-2 border-slate-900 text-slate-900' : 'text-slate-400'}`}
              >
                {label}
                {id === 'alerts' && alerts.length > 0 && (
                  <span className="absolute -right-3 -top-1 grid size-4 place-items-center rounded-full bg-red-500 text-[9px] text-white">
                    {alerts.length}
                  </span>
                )}
              </button>
            ),
          )}
        </div>

        <div className="mt-4">
          <p className="text-xs text-slate-500">Sức khoẻ tổng thể:</p>
          <div className="flex items-end gap-3">
            <p className="text-5xl font-light text-slate-900">
              {health ?? '--'}
              <span className="text-2xl text-slate-400">%</span>
            </p>
            <p className="pb-1.5 text-xs text-slate-500">
              {sections.filter((s) => s.online).length}/{sections.length} thiết bị đang online
              {level !== null && <> · Bồn nước {Math.round(level)}%</>}
            </p>
          </div>
        </div>

        <div className="mt-3 flex-1 space-y-2 overflow-y-auto pr-1">
          {sections.length === 0 && (
            <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">
              Chưa có thiết bị nào. Hãy thêm thiết bị ở mục &quot;Quản lý thiết bị&quot; hoặc bật dữ liệu mô phỏng.
            </p>
          )}

          {tab === 'sections' &&
            sections.map((s) => (
              <button
                key={s.id}
                onClick={() => setSelectedId(s.id)}
                className={`flex w-full items-center justify-between rounded-xl border p-3 text-left transition hover:bg-slate-50 ${
                  s.id === selectedId ? 'border-emerald-600 bg-emerald-50/50' : 'border-slate-100 bg-slate-50/60'
                }`}
              >
                <span className="flex items-center gap-2">
                  <span className="h-8 w-1 rounded-full" style={{ background: STATUS_COLOR[s.status] }} />
                  <span>
                    <span className="block text-sm font-semibold text-slate-900">{s.name}</span>
                    <span className="text-xs text-slate-400">
                      {s.deviceName}
                      {s.pumpOn && <span className="ml-1.5 text-sky-600">· đang tưới</span>}
                    </span>
                  </span>
                </span>
                <span
                  className="rounded-md px-2 py-0.5 text-xs font-semibold"
                  style={{ background: STATUS_COLOR[s.status] + '22', color: STATUS_COLOR[s.status] }}
                >
                  {s.status === 'offline' ? 'Offline' : s.health !== null ? `${s.health}%` : '--'}
                </span>
              </button>
            ))}

          {tab === 'devices' &&
            sections.map((s) => (
              <div key={s.id} className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50/60 p-3">
                <div className="flex items-center gap-2">
                  <Cpu className="size-4 text-slate-400" />
                  <div>
                    <p className="text-sm font-semibold text-slate-900">{s.deviceName}</p>
                    <p className="text-xs text-slate-400">
                      {s.name} · {formatDateTime(s.telemetry?.timestamp)}
                    </p>
                  </div>
                </div>
                <div className="text-right text-xs">
                  <p className={s.online ? 'font-semibold text-emerald-600' : 'font-semibold text-red-500'}>
                    {s.online ? 'Online' : 'Offline'}
                  </p>
                  <p className={s.pumpOn ? 'text-sky-600' : 'text-slate-400'}>Bơm {s.pumpOn ? 'ON' : 'OFF'}</p>
                </div>
              </div>
            ))}

          {tab === 'alerts' &&
            (alerts.length === 0 ? (
              <p className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-700">Không có cảnh báo nào.</p>
            ) : (
              alerts.map(({ s, a }, i) => (
                <button
                  key={i}
                  onClick={() => setSelectedId(s.id)}
                  className="flex w-full items-start gap-2 rounded-xl border p-3 text-left text-sm"
                  style={{ borderColor: STATUS_COLOR[s.status] + '66', background: STATUS_COLOR[s.status] + '12' }}
                >
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" style={{ color: STATUS_COLOR[s.status] }} />
                  <span>
                    <b className="text-slate-900">{s.name}</b>
                    <span className="block text-slate-600">{a}</span>
                  </span>
                </button>
              ))
            ))}

          {tab === 'activity' &&
            (events.length === 0 ? (
              <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">
                Chưa có thay đổi nào kể từ khi mở trang. Bật/tắt bơm hoặc chờ dữ liệu mới để xem nhật ký đồng bộ.
              </p>
            ) : (
              events.map((e) => (
                <div key={e.id} className="flex gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs">
                  <span className="text-slate-400">{e.time}</span>
                  <span className={e.tone === 'bad' ? 'text-red-600' : e.tone === 'warn' ? 'text-amber-600' : 'text-slate-700'}>
                    {e.text}
                  </span>
                </div>
              ))
            ))}
        </div>

        <button
          onClick={() => {
            setDemoOn((v) => !v)
            setSelectedId(null)
            setEvents([])
            prev.current = {}
          }}
          className={`mt-3 flex items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold ${
            demoOn ? 'border-violet-300 bg-violet-50 text-violet-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50'
          }`}
        >
          <FlaskConical className="size-4" />
          {demoOn ? 'Đang dùng dữ liệu mô phỏng — bấm để quay lại dữ liệu thật' : 'Bật dữ liệu mô phỏng để kiểm thử'}
        </button>
      </section>

      {/* ---------------- Khung 3D ---------------- */}
      <section className="relative h-[720px] overflow-hidden rounded-2xl border border-slate-200 bg-[#e8f2ec] shadow-sm">
        <TwinView
          sections={sections}
          selectedId={selectedId}
          mode={mode}
          focus={focus}
          level={level}
          onSelect={setSelectedId}
          aiHint={aiHint}
        />

        <div className="absolute left-4 top-4 flex rounded-xl bg-slate-800/90 p-1 text-sm text-white shadow-lg backdrop-blur">
          {([['analytic', 'Phân tích'], ['pipes', 'Đường ống']] as [TwinMode, string][]).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setMode(id)}
              className={`rounded-lg px-4 py-1.5 ${mode === id ? 'bg-slate-600' : 'text-slate-300 hover:text-white'}`}
            >
              {label}
            </button>
          ))}
        </div>

        <div
          className={`absolute left-4 top-16 flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold shadow ${
            demoOn ? 'bg-violet-600 text-white' : live ? 'bg-white/95 text-emerald-700' : 'bg-amber-100 text-amber-800'
          }`}
        >
          <span className={`size-2 rounded-full ${demoOn ? 'bg-white' : live ? 'animate-pulse bg-emerald-500' : 'bg-amber-500'}`} />
          {demoOn ? 'MÔ PHỎNG' : live ? 'LIVE' : 'CHƯA ĐỒNG BỘ'}
          {ageSec !== null && !demoOn && <span className="font-normal opacity-70">· cập nhật {ageSec}s trước</span>}
        </div>

        {tankSelected && (
          <aside className="absolute right-4 top-4 w-[280px] rounded-2xl border border-slate-200 bg-white/95 p-4 text-sm shadow-xl backdrop-blur">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-base font-semibold text-slate-900">Bồn nước trung tâm</p>
                <p className="text-xs text-slate-400">Cấp nước cho {sections.length} khu vực</p>
              </div>
              <button onClick={() => setSelectedId(null)} className="rounded-full p-1 hover:bg-slate-100" aria-label="Đóng">
                <X className="size-4" />
              </button>
            </div>
            <p className="mt-3 text-4xl font-light text-slate-900">{level === null ? '--' : Math.round(level)}<span className="text-xl text-slate-400">%</span></p>
            <p className="text-[11px] text-slate-400">Lấy theo mực nước thấp nhất trong các trạm online</p>
            <ul className="mt-3 space-y-1.5 border-t border-slate-100 pt-3 text-xs">
              {sections.map((s) => (
                <li key={s.id} className="flex justify-between">
                  <button onClick={() => setSelectedId(s.id)} className="text-slate-600 hover:underline">{s.name}</button>
                  <span className={s.waterLow ? 'font-semibold text-red-600' : 'text-slate-900'}>{formatMetric(s.telemetry?.water_level ?? null, '%')}{s.waterLow ? ' ⚠' : ''}</span>
                </li>
              ))}
            </ul>
          </aside>
        )}

        {selected && (
          <aside className="absolute right-4 top-4 w-[280px] rounded-2xl border border-slate-200 bg-white/95 p-4 text-sm shadow-xl backdrop-blur">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-base font-semibold text-slate-900">{selected.name}</p>
                <p className="text-xs text-slate-400">{selected.deviceName}</p>
              </div>
              <button onClick={() => setSelectedId(null)} className="rounded-full p-1 hover:bg-slate-100" aria-label="Đóng">
                <X className="size-4" />
              </button>
            </div>
            <div className="mt-2 flex items-center gap-2">
              <span
                className="rounded-md px-2 py-0.5 text-xs font-semibold"
                style={{ background: STATUS_COLOR[selected.status] + '22', color: STATUS_COLOR[selected.status] }}
              >
                {STATUS_LABEL[selected.status]}
              </span>
              <span className="text-xs text-slate-500">Sức khoẻ {selected.health ?? '--'}%</span>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2.5 border-t border-slate-100 pt-3 text-xs">
              <Metric icon={Droplets} label="Độ ẩm đất" value={formatMetric(selected.telemetry?.soil_humidity ?? null, '%')} hint={`${selected.thresholds.soilMin}–${selected.thresholds.soilMax}%`} />
              <Metric icon={Wind} label="Độ ẩm KK" value={formatMetric(selected.telemetry?.humidity ?? null, '%')} />
              <Metric icon={Thermometer} label="Nhiệt độ" value={formatMetric(selected.telemetry?.temperature ?? null, '°C', 1)} />
              <Metric icon={Waves} label="Mực nước" value={formatMetric(selected.telemetry?.water_level ?? null, '%')} hint={`≥ ${selected.thresholds.waterMin}%`} warn={selected.waterLow} />
            </dl>
            {selected.alerts.length > 0 && (
              <ul className="mt-3 space-y-1 rounded-lg bg-amber-50 p-2 text-xs text-amber-800">
                {selected.alerts.map((a) => (
                  <li key={a}>⚠ {a}</li>
                ))}
              </ul>
            )}
            <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3">
              <div className="text-xs">
                <p className="text-slate-400">Máy bơm</p>
                <p className={`font-semibold ${selected.pumpOn ? 'text-sky-600' : 'text-slate-600'}`}>{selected.pumpOn ? 'Đang chạy' : 'Đang tắt'}</p>
              </div>
              <button
                disabled={!selected.online || (!demoOn && selected.id.startsWith('unit-'))}
                title={!demoOn && selected.id.startsWith('unit-') ? 'Hãy gắn thiết bị vào một khu vườn ở mục Quản lý thiết bị để điều khiển bơm' : undefined}
                onClick={() => toggle(selected)}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40 ${
                  selected.pumpOn ? 'bg-red-500 hover:bg-red-600' : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                <Power className="size-3.5" />
                {selected.pumpOn ? 'Tắt bơm' : 'Bật bơm'}
              </button>
            </div>
            <p className="mt-2 text-[10px] text-slate-400">Cập nhật: {formatDateTime(selected.telemetry?.timestamp)}</p>
          </aside>
        )}

        <div className="absolute bottom-4 left-4 flex gap-2">
          {([['overview', 'Tổng quan', Layers], ['pipes', 'Đường ống', Activity], ['tank', 'Bồn nước', Waves]] as [TwinFocus, string, typeof Layers][]).map(
            ([id, label, Icon]) => (
              <button
                key={id}
                onClick={() => setFocus(id)}
                className="flex items-center gap-1.5 rounded-xl bg-white/95 px-3 py-2 text-xs font-semibold text-slate-700 shadow hover:bg-white"
              >
                <Icon className="size-4" />
                {label}
              </button>
            ),
          )}
        </div>

        <div className="absolute bottom-4 right-4 space-y-1 rounded-xl bg-white/90 p-2.5 text-[11px] shadow">
          {(['ok', 'warning', 'critical', 'offline'] as const).map((k) => (
            <p key={k} className="flex items-center gap-2 text-slate-600">
              <span className="size-2.5 rounded-full" style={{ background: STATUS_COLOR[k] }} />
              {STATUS_LABEL[k]}
            </p>
          ))}
        </div>
      </section>
    </div>

    <AiRecommendationSection
      rec={aiRec}
      loading={ai.loading}
      error={demoOn ? null : ai.error}
      onReload={() => void ai.reload()}
      canAccept={canAccept}
      acceptHint={unassigned ? 'Hãy gắn thiết bị vào một khu vườn ở mục Quản lý thiết bị để điều khiển bơm' : undefined}
      snoozeUntil={snoozeUntil}
      accepted={accepted}
      now={now}
      log={aiLog}
      demo={demoOn}
      onAccept={() => void acceptAi()}
      onIgnore={ignoreAi}
    />
    </div>
  )
}

function Metric({
  icon: Icon,
  label,
  value,
  hint,
  warn,
}: {
  icon: typeof Droplets
  label: string
  value: string
  hint?: string
  warn?: boolean
}) {
  return (
    <div>
      <dt className="flex items-center gap-1 text-slate-400">
        <Icon className="size-3" />
        {label}
      </dt>
      <dd className={`text-sm font-semibold ${warn ? 'text-red-600' : 'text-slate-900'}`}>{value}</dd>
      {hint && <dd className="text-[10px] text-slate-400">{hint}</dd>}
    </div>
  )
}
