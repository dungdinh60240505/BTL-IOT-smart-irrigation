'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  CloudRain,
  CloudSun,
  Clock3,
  Droplets,
  FlaskConical,
  History,
  LoaderCircle,
  MapPin,
  OctagonAlert,
  Power,
  RefreshCw,
  Save,
  ShieldCheck,
  Thermometer,
  WifiOff,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { apiRequest } from '@/lib/api'

type WeatherPoint = {
  time: number
  temperature: number | null
  precipitationProbability: number | null
  rain: number | null
  showers: number | null
  precipitation: number | null
}

type WeatherResponse = {
  deviceId: string
  source: string
  status: 'AVAILABLE' | 'UNAVAILABLE'
  updatedAt: string
  timezone: string
  coordinates: { latitude: number; longitude: number }
  forecastHours: number
  forecast: WeatherPoint[]
}

type IrrigationMode = 'MANUAL' | 'AUTO_WEATHER'
type SessionState = 'IDLE' | 'DEFERRED' | 'WATERING' | 'COOLDOWN' | 'ERROR' | 'FAULT'

type WeatherConfig = {
  mode?: IrrigationMode
  weather_irrigation_enabled: boolean
  latitude: number
  longitude: number
  rain_probability_threshold: number
  rain_amount_threshold: number
  forecast_hours: number
  critical_soil_threshold: number
  max_defer_minutes: number
  max_watering_seconds: number
}

type ConfigResponse = {
  deviceId: string
  mode?: IrrigationMode
  sessionState?: SessionState
  safetyOffRequired?: boolean
  pendingCommand?: {
    state: 'ON' | 'OFF'
    source: string | null
    retryCount: number
  } | null
  config: WeatherConfig
}

type DecisionItem = {
  id: string
  action: 'WATER' | 'DELAY' | 'SKIP' | 'CONTINUE' | 'STOP'
  decision: 'WATER' | 'DEFER' | 'SKIP' | 'STOP'
  reasonCode: string
  reasonMessage: string
  source: string
  soilHumidity: number | null
  waterLevel: number | null
  rainProbability: number | null
  forecastRainMm: number | null
  forecastAt: string | null
  decidedAt: string
  reevaluateAt: string | null
  commandStatus: 'NOT_REQUIRED' | 'PENDING' | 'SENT' | 'ACKNOWLEDGED' | 'FAILED'
  commandState: string | null
  commandError?: string | null
}

type DecisionsResponse = {
  deviceId: string
  timezone: string
  items: DecisionItem[]
  pagination: { page: number; limit: number; total: number; totalPages: number }
}

type DraftConfig = Record<
  | 'latitude'
  | 'longitude'
  | 'rain_probability_threshold'
  | 'rain_amount_threshold'
  | 'forecast_hours'
  | 'critical_soil_threshold'
  | 'max_defer_minutes'
  | 'max_watering_seconds',
  string
>

const EMPTY_DRAFT: DraftConfig = {
  latitude: '',
  longitude: '',
  rain_probability_threshold: '',
  rain_amount_threshold: '',
  forecast_hours: '',
  critical_soil_threshold: '',
  max_defer_minutes: '',
  max_watering_seconds: '',
}

const actionLabels: Record<DecisionItem['action'], string> = {
  WATER: 'Bắt đầu tưới', DELAY: 'Hoãn tưới', SKIP: 'Không tưới', CONTINUE: 'Tiếp tục tưới', STOP: 'Dừng tưới',
}

const commandLabels: Record<DecisionItem['commandStatus'], string> = {
  NOT_REQUIRED: 'Không cần gửi lệnh', PENDING: 'Đang chờ gửi', SENT: 'Đã gửi, chờ thiết bị',
  ACKNOWLEDGED: 'Thiết bị đã xác nhận', FAILED: 'Lệnh thất bại',
}

const sessionLabels: Record<SessionState, string> = {
  IDLE: 'Sẵn sàng (IDLE)',
  DEFERRED: 'Đang hoãn chờ mưa (DEFERRED)',
  WATERING: 'Đang tưới tự động (WATERING)',
  COOLDOWN: 'Đang nghỉ sau tưới (COOLDOWN)',
  ERROR: 'Lỗi điều khiển (FAULT)',
  FAULT: 'LỖI THIẾT BỊ (FAULT)',
}

function formatDate(value: string | number | null | undefined, timezone = 'Asia/Bangkok') {
  if (!value) return '--'
  const date = typeof value === 'number' ? new Date(value * 1000) : new Date(value)
  if (Number.isNaN(date.getTime())) return '--'
  return date.toLocaleString('vi-VN', { timeZone: timezone, hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })
}

function numberText(value: number | null | undefined, suffix: string) {
  return Number.isFinite(value) ? `${value}${suffix}` : '--'
}

function decisionClass(action: DecisionItem['action']) {
  if (action === 'WATER' || action === 'CONTINUE') return 'border-emerald-200 bg-emerald-50 text-emerald-800'
  if (action === 'DELAY') return 'border-amber-200 bg-amber-50 text-amber-800'
  if (action === 'STOP') return 'border-rose-200 bg-rose-50 text-rose-800'
  return 'border-slate-200 bg-slate-50 text-slate-700'
}

export default function WeatherIrrigation({
  deviceId,
  deviceName,
  deviceType,
  deviceOnline,
  confirmedPumpState,
  pendingPumpCommand,
  externalRefreshSignal = 0,
  isAdmin,
}: {
  deviceId: string | null
  deviceName?: string | null
  deviceType?: string | null
  deviceOnline: boolean
  confirmedPumpState: 'ON' | 'OFF'
  pendingPumpCommand?: 'ON' | 'OFF' | null
  externalRefreshSignal?: number
  isAdmin: boolean
}) {
  const [weather, setWeather] = useState<WeatherResponse | null>(null)
  const [config, setConfig] = useState<WeatherConfig | null>(null)
  const [sessionState, setSessionState] = useState<SessionState>('IDLE')
  const [serverPendingCommand, setServerPendingCommand] = useState<ConfigResponse['pendingCommand']>(null)
  const [decisions, setDecisions] = useState<DecisionsResponse | null>(null)
  const [draft, setDraft] = useState<DraftConfig>(EMPTY_DRAFT)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => {
    if (!deviceId) {
      setWeather(null); setConfig(null); setDecisions(null); setError(null)
      setSessionState('IDLE'); setServerPendingCommand(null)
      return
    }
    const controller = new AbortController()
    let active = true
    setLoading(true)
    setError(null)
    const id = encodeURIComponent(deviceId)
    Promise.allSettled([
      apiRequest<WeatherResponse>(`/api/devices/${id}/weather`, { signal: controller.signal }),
      apiRequest<ConfigResponse>(`/api/devices/${id}/weather-config`, { signal: controller.signal }),
      apiRequest<DecisionsResponse>(`/api/devices/${id}/irrigation-decisions?page=1&limit=10`, { signal: controller.signal }),
    ]).then(([weatherResult, configResult, decisionsResult]) => {
      if (!active) return
      if (weatherResult.status === 'fulfilled') setWeather(weatherResult.value)
      else setWeather(null)
      if (configResult.status === 'fulfilled') {
        const next = configResult.value.config
        setConfig(next)
        setSessionState(configResult.value.sessionState ?? 'IDLE')
        setServerPendingCommand(configResult.value.pendingCommand ?? null)
        setDraft({
          latitude: String(next.latitude), longitude: String(next.longitude),
          rain_probability_threshold: String(next.rain_probability_threshold), rain_amount_threshold: String(next.rain_amount_threshold),
          forecast_hours: String(next.forecast_hours),
          critical_soil_threshold: String(next.critical_soil_threshold),
          max_defer_minutes: String(next.max_defer_minutes),
          max_watering_seconds: String(next.max_watering_seconds),
        })
      } else {
        setConfig(null)
        setSessionState('IDLE')
        setServerPendingCommand(null)
      }
      if (decisionsResult.status === 'fulfilled') setDecisions(decisionsResult.value)
      else setDecisions(null)
      const failed = [weatherResult, configResult, decisionsResult].filter((item) => item.status === 'rejected').length
      if (failed === 3) setError('Không thể tải dữ liệu tưới theo thời tiết. Vui lòng thử lại.')
      else if (failed > 0) setError('Một phần dữ liệu hiện không khả dụng.')
    }).finally(() => active && setLoading(false))
    return () => { active = false; controller.abort() }
  }, [deviceId, refreshKey, externalRefreshSignal])

  useEffect(() => {
    if (!deviceId) return
    const timer = window.setInterval(() => setRefreshKey((value) => value + 1), 60_000)
    return () => window.clearInterval(timer)
  }, [deviceId])

  const currentDecision = decisions?.items[0] ?? null
  const currentMode: IrrigationMode = config?.mode ?? (config?.weather_irrigation_enabled ? 'AUTO_WEATHER' : 'MANUAL')
  const isFault = sessionState === 'FAULT' || sessionState === 'ERROR'
  const isSimulated = /wokwi|sim/i.test(deviceType ?? '')
  const weatherAge = weather ? Date.now() - new Date(weather.updatedAt).getTime() : Number.POSITIVE_INFINITY
  const weatherStale = weatherAge > 30 * 60_000
  const timezone = weather?.timezone ?? decisions?.timezone ?? 'Asia/Bangkok'
  const nextHours = useMemo(() => weather?.forecast ?? [], [weather])

  const activePendingState = pendingPumpCommand ?? serverPendingCommand?.state ?? null
  const activeRetryCount = serverPendingCommand?.retryCount ?? 0

  async function updateConfig(payload: Partial<WeatherConfig> & { mode?: IrrigationMode }) {
    if (!deviceId || !isAdmin) return
    setSaving(true); setError(null)
    try {
      const response = await apiRequest<ConfigResponse>(`/api/devices/${encodeURIComponent(deviceId)}/weather-config`, {
        method: 'PUT', body: JSON.stringify(payload),
      })
      setConfig(response.config)
      setSessionState(response.sessionState ?? 'IDLE')
      setServerPendingCommand(response.pendingCommand ?? null)
      setRefreshKey((value) => value + 1)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Không thể lưu cấu hình.')
    } finally { setSaving(false) }
  }

  async function saveThresholds() {
    const payload = Object.fromEntries(Object.entries(draft).map(([key, value]) => [key, Number(value)])) as Partial<WeatherConfig>
    if (Object.values(payload).some((value) => !Number.isFinite(value))) {
      setError('Các trường cấu hình phải là số hợp lệ.')
      return
    }
    await updateConfig(payload)
  }

  if (!deviceId) {
    return <Card className="mb-8 border-dashed bg-white text-slate-900"><CardContent className="flex min-h-32 items-center justify-center text-sm text-slate-500">Chọn cây có liên kết thiết bị để xem tưới theo dự báo thời tiết.</CardContent></Card>
  }

  return (
    <section className="mb-8 space-y-4" aria-labelledby="weather-irrigation-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-cyan-700">02 / Tưới thông minh</p>
          <h2 id="weather-irrigation-title" className="text-lg font-semibold text-slate-900">Tưới theo dự báo thời tiết</h2>
          <p className="text-xs text-slate-500">{deviceName ?? deviceId}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className={currentMode === 'AUTO_WEATHER' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-slate-300 bg-slate-100 text-slate-700'}>
            <Power className="size-3" /> {currentMode === 'AUTO_WEATHER' ? 'Chế độ: AUTO_WEATHER' : 'Chế độ: MANUAL'}
          </Badge>
          <Badge variant="outline" className={isSimulated ? 'border-violet-200 bg-violet-50 text-violet-700' : 'border-cyan-200 bg-cyan-50 text-cyan-700'}>
            {isSimulated ? <FlaskConical /> : <ShieldCheck />}{isSimulated ? 'Dữ liệu giả lập' : 'Thiết bị thực'}
          </Badge>
          <Badge variant="outline" className={deviceOnline ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-rose-200 bg-rose-50 text-rose-700'}>
            {deviceOnline ? <ShieldCheck /> : <WifiOff />}{deviceOnline ? 'Trực tuyến' : 'Ngoại tuyến / dữ liệu cũ'}
          </Badge>
          <Button variant="outline" size="sm" onClick={() => setRefreshKey((value) => value + 1)} disabled={loading}>
            <RefreshCw className={loading ? 'animate-spin' : ''} /> Làm mới
          </Button>
        </div>
      </div>

      {isFault && (
        <div className="flex items-start gap-2.5 rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-3 text-xs text-rose-900">
          <OctagonAlert className="mt-0.5 size-4 shrink-0 text-rose-600" />
          <div>
            <p className="font-semibold">Cảnh báo an toàn: Thiết bị đang ở trạng thái FAULT</p>
            <p className="mt-0.5 text-rose-800">
              Thiết bị không phản hồi xác nhận (ACK) lệnh điều khiển sau 3 lần thử lại hoặc bị mất kết nối giữa phiên tưới tự động.
              Hệ thống đã khóa tưới tự động — vui lòng kiểm tra máy bơm, relay và kết nối trước khi bật lại chế độ AUTO_WEATHER.
            </p>
          </div>
        </div>
      )}

      {error && <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800"><AlertTriangle className="size-4 shrink-0" />{error}</div>}

      <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <Card className="overflow-hidden bg-white text-slate-900">
          <CardHeader className="border-b bg-gradient-to-r from-cyan-50 to-white">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div><CardTitle className="flex items-center gap-2"><CloudSun className="size-5 text-cyan-700" />Dự báo Open-Meteo</CardTitle>
                <p className="mt-1 flex items-center gap-1 text-xs text-slate-500"><MapPin className="size-3" />{weather ? `${weather.coordinates.latitude}, ${weather.coordinates.longitude}` : 'Chưa có dữ liệu vị trí'}</p>
              </div>
              <Badge variant="outline" className={!weather ? 'border-rose-200 bg-rose-50 text-rose-700' : weatherStale ? 'border-amber-200 bg-amber-50 text-amber-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700'}>
                {!weather ? 'Không khả dụng' : weatherStale ? 'Dữ liệu cũ' : 'Dự báo thực tế'}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 pt-4">
            {weather ? <>
              <div className="grid grid-cols-3 gap-2">
                <WeatherMetric icon={Thermometer} label="Nhiệt độ" value={numberText(nextHours[0]?.temperature, '°C')} />
                <WeatherMetric icon={CloudRain} label="Xác suất mưa" value={numberText(nextHours[0]?.precipitationProbability, '%')} />
                <WeatherMetric icon={Droplets} label="Lượng mưa" value={numberText(nextHours[0]?.precipitation, ' mm')} />
              </div>
              <div className="flex gap-2 overflow-x-auto pb-2">
                {nextHours.map((point) => <div key={point.time} className="min-w-32 rounded-lg border bg-slate-50 p-3 text-xs">
                  <p className="font-semibold text-slate-800">{formatDate(point.time, timezone)}</p>
                  <p className="mt-2 flex items-center gap-1"><Thermometer className="size-3 text-rose-500" />{numberText(point.temperature, '°C')}</p>
                  <p className="mt-1 flex items-center gap-1"><CloudRain className="size-3 text-cyan-600" />{numberText(point.precipitationProbability, '%')}</p>
                  <p className="mt-1 text-slate-500">Mưa: {numberText(point.precipitation, ' mm')}</p>
                </div>)}
              </div>
              <p className="text-[11px] text-slate-500">Cập nhật: {formatDate(weather.updatedAt, timezone)} · Mưa = rain + showers hợp lệ</p>
            </> : <EmptyState loading={loading} text="Không lấy được dự báo thời tiết." />}
          </CardContent>
        </Card>

        <Card className="bg-white text-slate-900">
          <CardHeader><CardTitle className="flex items-center gap-2"><Power className="size-5 text-emerald-700" />Chế độ & Trạng thái</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between rounded-lg border bg-slate-50 p-3">
              <div>
                <p className="text-sm font-semibold">Tự động theo thời tiết ({currentMode})</p>
                <p className="text-xs text-slate-500">Điều khiển bơm thủ công sẽ tự chuyển về MANUAL</p>
              </div>
              <Switch
                checked={currentMode === 'AUTO_WEATHER'}
                disabled={!isAdmin || saving || !config}
                onCheckedChange={(checked) => void updateConfig({ mode: checked ? 'AUTO_WEATHER' : 'MANUAL' })}
                aria-label="Chuyển đổi chế độ AUTO_WEATHER và MANUAL"
              />
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <StatusBox label="Trạng thái phiên" value={sessionLabels[sessionState] ?? sessionState} className={isFault ? 'border-rose-300 bg-rose-50 text-rose-800' : sessionState === 'WATERING' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : ''} />
              <StatusBox label="Quyết định gần nhất" value={currentDecision ? actionLabels[currentDecision.action] : 'Chưa có'} className={currentDecision ? decisionClass(currentDecision.action) : ''} />
              <StatusBox
                label="Trạng thái lệnh"
                value={
                  activePendingState
                    ? activeRetryCount > 0
                      ? `Thử lại ${activePendingState} (${activeRetryCount}/3), chờ ACK`
                      : `Đã gửi ${activePendingState}, chờ thiết bị ACK`
                    : currentDecision
                      ? commandLabels[currentDecision.commandStatus]
                      : 'Chưa có lệnh'
                }
                className={activeRetryCount > 0 ? 'border-amber-300 bg-amber-50 text-amber-900' : ''}
              />
              <StatusBox label="Bơm đã xác nhận" value={confirmedPumpState === 'ON' ? 'ĐANG BẬT' : 'ĐANG TẮT'} className={confirmedPumpState === 'ON' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : ''} />
            </div>
            {currentDecision && <div className="rounded-lg border border-slate-200 p-3 text-xs">
              <p className="font-semibold text-slate-800">{currentDecision.reasonCode}</p><p className="mt-1 text-slate-600">{currentDecision.reasonMessage}</p>
              {currentDecision.reevaluateAt && <p className="mt-2 flex items-center gap-1 font-medium text-amber-700"><Clock3 className="size-3" />Đánh giá lại: {formatDate(currentDecision.reevaluateAt, timezone)}</p>}
            </div>}
          </CardContent>
        </Card>
      </div>

      <Card className="bg-white text-slate-900">
        <CardHeader><CardTitle className="flex items-center gap-2"><MapPin className="size-5 text-cyan-700" />Cấu hình dự báo {isAdmin ? '' : '(chỉ đọc)'}</CardTitle></CardHeader>
        <CardContent>
          {config ? <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <ConfigField label="Vĩ độ khu vực" field="latitude" draft={draft} setDraft={setDraft} disabled={!isAdmin || saving} step="0.000001" />
            <ConfigField label="Kinh độ khu vực" field="longitude" draft={draft} setDraft={setDraft} disabled={!isAdmin || saving} step="0.000001" />
            <ConfigField label="Khung giờ xét dự báo (giờ)" field="forecast_hours" draft={draft} setDraft={setDraft} disabled={!isAdmin || saving} />
            <ConfigField label="Ngưỡng xác suất mưa (%)" field="rain_probability_threshold" draft={draft} setDraft={setDraft} disabled={!isAdmin || saving} />
            <ConfigField label="Ngưỡng lượng mưa (mm)" field="rain_amount_threshold" draft={draft} setDraft={setDraft} disabled={!isAdmin || saving} step="0.1" />
            <ConfigField label="Ngưỡng đất cực khô (%)" field="critical_soil_threshold" draft={draft} setDraft={setDraft} disabled={!isAdmin || saving} />
            <ConfigField label="Thời gian hoãn tối đa (phút)" field="max_defer_minutes" draft={draft} setDraft={setDraft} disabled={!isAdmin || saving} />
            <ConfigField label="Thời gian tưới tối đa (giây)" field="max_watering_seconds" draft={draft} setDraft={setDraft} disabled={!isAdmin || saving} />
            {isAdmin && <div className="sm:col-span-2 lg:col-span-4"><Button onClick={() => void saveThresholds()} disabled={saving}>{saving ? <LoaderCircle className="animate-spin" /> : <Save />}Lưu cấu hình</Button></div>}
          </div> : <EmptyState loading={loading} text="Không tải được cấu hình thiết bị." />}
        </CardContent>
      </Card>

      <Card className="bg-white text-slate-900">
        <CardHeader><CardTitle className="flex items-center gap-2"><History className="size-5 text-slate-700" />Lịch sử quyết định</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          {decisions?.items.length ? <Table>
            <TableHeader><TableRow><TableHead>Thời điểm</TableHead><TableHead>Quyết định</TableHead><TableHead>Lý do</TableHead><TableHead>Cảm biến</TableHead><TableHead>Dự báo</TableHead><TableHead>Lệnh</TableHead></TableRow></TableHeader>
            <TableBody>{decisions.items.map((item) => <TableRow key={item.id}>
              <TableCell className="whitespace-nowrap text-xs">{formatDate(item.decidedAt, timezone)}</TableCell>
              <TableCell><Badge variant="outline" className={decisionClass(item.action)}>{actionLabels[item.action]}</Badge></TableCell>
              <TableCell className="min-w-52"><p className="text-xs font-semibold">{item.reasonCode}</p><p className="text-xs text-slate-500">{item.reasonMessage}</p></TableCell>
              <TableCell className="whitespace-nowrap text-xs">Đất {numberText(item.soilHumidity, '%')}<br />Nước {numberText(item.waterLevel, '%')}</TableCell>
              <TableCell className="whitespace-nowrap text-xs">Mưa {numberText(item.rainProbability, '%')}<br />{numberText(item.forecastRainMm, ' mm')}</TableCell>
              <TableCell className="min-w-36 text-xs">{commandLabels[item.commandStatus]}{item.commandState ? ` (${item.commandState})` : ''}</TableCell>
            </TableRow>)}</TableBody>
          </Table> : <EmptyState loading={loading} text="Chưa có quyết định tưới nào." />}
          {decisions && <p className="mt-3 text-[11px] text-slate-500">Hiển thị {decisions.items.length}/{decisions.pagination.total} quyết định mới nhất.</p>}
        </CardContent>
      </Card>
    </section>
  )
}

function WeatherMetric({ icon: Icon, label, value }: { icon: typeof Thermometer; label: string; value: string }) {
  return <div className="rounded-lg border bg-white p-3"><Icon className="mb-2 size-4 text-cyan-700" /><p className="text-[10px] uppercase text-slate-500">{label}</p><p className="mt-1 text-base font-bold text-slate-900">{value}</p></div>
}

function StatusBox({ label, value, className = '' }: { label: string; value: string; className?: string }) {
  return <div className={`rounded-lg border bg-white p-3 text-slate-800 ${className}`}><p className="text-[10px] uppercase opacity-70">{label}</p><p className="mt-1 font-semibold">{value}</p></div>
}

function EmptyState({ loading, text }: { loading: boolean; text: string }) {
  return <div className="flex min-h-24 items-center justify-center gap-2 text-sm text-slate-500">{loading && <LoaderCircle className="size-4 animate-spin" />}{text}</div>
}

function ConfigField({ label, field, draft, setDraft, disabled, step = '1' }: {
  label: string; field: keyof DraftConfig; draft: DraftConfig; setDraft: (value: DraftConfig) => void; disabled: boolean; step?: string
}) {
  return <div className="space-y-1.5"><Label htmlFor={`weather-${field}`} className="text-xs text-slate-700">{label}</Label><Input id={`weather-${field}`} type="number" step={step} value={draft[field]} disabled={disabled} className="bg-white text-slate-900 dark:bg-white" onChange={(event) => setDraft({ ...draft, [field]: event.target.value })} /></div>
}
