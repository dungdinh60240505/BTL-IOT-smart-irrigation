'use client'

import dynamic from 'next/dynamic'
import { useRouter } from 'next/navigation'
import { useState, useEffect, useMemo, useRef } from 'react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  PolarAngleAxis,
  RadialBar,
  RadialBarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  Activity,
  Bell,
  CheckCheck,
  Droplets,
  LayoutDashboard,
  Box,
  LogIn,
  LogOut,
  Menu,
  PanelLeft,
  Settings,
  Sprout,
  Thermometer,
  UserRound,
  Waves,
  Wind,
  X,
  RefreshCw,
  Plus,
  Cpu,
  ChevronLeft,
  ChevronRight,
  Radio,
  Sliders,
  Users,
  ShieldCheck,
  ShieldAlert,
  Search,
  CheckCircle2,
  AlertTriangle,
  Lock,
  CloudSun,
  MapPin,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { apiRequest } from '@/lib/api'
import {
  ASSET_TYPE_OPTIONS,
  assetTypeLabel,
  resolveAssetVariant,
} from '@/lib/asset-type'
import {
  normalizeTelemetry,
  type GreenhouseTelemetry,
  type RawTelemetry,
  type StationLayout,
} from '@/components/dashboard/greenhouse-3d-types'
import WeatherIrrigation from '@/components/dashboard/weather-irrigation'
import DigitalTwin from '@/components/digital-twin/digital-twin'

const Greenhouse3D = dynamic(
  () => import('@/components/dashboard/greenhouse-3d'),
  {
    ssr: false,
    loading: () => <Dashboard3DSkeleton />,
  },
)

export interface DeviceItem {
  _id: string
  name: string
  type?: string
  assetId?: string | { _id: string; name?: string } | null
  online?: boolean
  pumpState?: 'ON' | 'OFF'
  pumpStartedAt?: string | null
  lastSeenAt?: string
  weatherIrrigationState?: 'IDLE' | 'DEFERRED' | 'WATERING' | 'COOLDOWN' | 'ERROR' | 'FAULT'
  weatherPendingCommandState?: 'ON' | 'OFF' | null
  weatherPendingRetryCount?: number
  attributes?: {
    firmware_version?: string
    safe_min_temperature?: number
    safe_max_temperature?: number
    safe_min_humidity?: number
    safe_max_humidity?: number
    safe_min_soil_humidity?: number
    safe_max_soil_humidity?: number
    safe_min_water_level?: number
    safe_max_water_level?: number
    flow_rate_lpm?: number
    weather_irrigation_enabled?: boolean
    latitude?: number
    longitude?: number
    rain_probability_threshold?: number
    rain_amount_threshold?: number
    forecast_hours?: number
    critical_soil_threshold?: number
    max_defer_minutes?: number
    max_watering_seconds?: number
  } | null
}

export interface WateringEventItem {
  _id: string
  deviceId: string
  assetId?: string | null
  assetName?: string | null
  startedAt: string
  endedAt?: string | null
  durationSec?: number | null
  liters?: number | null
}

export interface TelemetryPoint {
  time: string
  temp?: number
  humidity?: number
  soil?: number
  water?: number
}

export interface AssetItem {
  _id: string
  name: string
  type?: string
  createdAt?: string
  updatedAt?: string
  layout?: StationLayout | null
}

export interface UserItem {
  _id: string
  username: string
  role?: string
  priority?: number
  turnOnPump?: boolean
  status_online?: boolean
  connected?: boolean
  createdAt?: string
  updatedAt?: string
}

export interface NotificationItem {
  _id: string
  deviceId: string
  assetId?: string | { _id: string; name?: string } | null
  type:
    | 'SOIL_LOW'
    | 'SOIL_HIGH'
    | 'WATER_LOW'
    | 'WATER_HIGH'
    | 'TEMP_LOW'
    | 'TEMP_HIGH'
    | 'HUMIDITY_LOW'
    | 'HUMIDITY_HIGH'
    | 'PUMP_COMMAND_FAULT'
  severity: 'warning' | 'critical'
  message: string
  value?: number | null
  threshold?: number | null
  active: boolean
  read: boolean
  createdAt: string
  resolvedAt?: string | null
}

const NOTIFICATION_LABELS: Record<NotificationItem['type'], string> = {
  SOIL_LOW: 'Độ ẩm đất thấp',
  SOIL_HIGH: 'Độ ẩm đất cao',
  WATER_LOW: 'Mực nước thấp',
  WATER_HIGH: 'Mực nước cao',
  TEMP_LOW: 'Nhiệt độ thấp',
  TEMP_HIGH: 'Nhiệt độ cao',
  HUMIDITY_LOW: 'Độ ẩm không khí thấp',
  HUMIDITY_HIGH: 'Độ ẩm không khí cao',
  PUMP_COMMAND_FAULT: 'Lỗi điều khiển máy bơm (FAULT)',
}

type View = 'dashboard' | 'twin' | 'assets' | 'sensors' | 'telemetry' | 'history' | 'users' | 'profile' | 'settings'

const nav = [
  { id: 'dashboard' as View, label: 'Dashboard', icon: LayoutDashboard },
  { id: 'twin' as View, label: 'Digital Twin', icon: Box },
  { id: 'assets' as View, label: 'Quản lý khu vườn', icon: Sprout },
  { id: 'sensors' as View, label: 'Quản lý thiết bị', icon: Cpu },
  { id: 'telemetry' as View, label: 'Lịch sử nhận dữ liệu', icon: Radio },
  { id: 'history' as View, label: 'Lịch sử tưới', icon: Droplets },
  { id: 'users' as View, label: 'Quản lý người dùng', icon: Users },
  { id: 'profile' as View, label: 'Thông tin tài khoản', icon: UserRound },
  { id: 'settings' as View, label: 'Cài đặt', icon: Settings },
]

function SectionHeading({ eyebrow, title }: { eyebrow: string; title: string }) {
  return (
    <div className="mb-4">
      <p className="mb-1 text-[10px] font-semibold uppercase tracking-[0.2em] text-emerald-700">
        {eyebrow}
      </p>
      <h2 className="text-lg font-semibold tracking-tight text-slate-900">{title}</h2>
    </div>
  )
}

function Dashboard3DSkeleton() {
  return (
    <Card className="mb-8 overflow-hidden border-emerald-100/90 bg-white/95 shadow-xs">
      <CardHeader className="border-b border-emerald-100/70 px-4 py-4 sm:px-5">
        <div className="space-y-2">
          <div className="h-2.5 w-36 rounded-full bg-emerald-100" />
          <div className="h-4 w-48 rounded-full bg-slate-200" />
        </div>
      </CardHeader>
      <CardContent className="p-3 sm:p-5">
        <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]">
          <div className="h-[320px] animate-pulse rounded-2xl bg-gradient-to-br from-emerald-50 via-white to-cyan-50 sm:h-[380px] xl:h-[460px]" />
          <div className="h-[320px] animate-pulse rounded-2xl bg-slate-100 xl:h-[460px]" />
        </div>
      </CardContent>
    </Card>
  )
}

function Metric({
  icon: Icon,
  label,
  value,
  unit,
  detail,
  isAlert = false,
  alertMessage,
  children,
}: {
  icon: typeof Thermometer
  label: string
  value: string
  unit: string
  detail: string
  isAlert?: boolean
  alertMessage?: string
  children?: React.ReactNode
}) {
  return (
    <Card
      className={`shadow-xs transition-colors duration-300 ${
        isAlert
          ? 'border-amber-400 bg-amber-50/90 text-amber-950 ring-1 ring-amber-300'
          : 'border-emerald-100/90 bg-white/95'
      }`}
    >
      <CardContent className="p-3">
        <div className="mb-1.5 flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-black">
            <Icon
              className={`size-4 ${
                isAlert ? 'text-amber-600 animate-pulse' : 'text-emerald-600'
              }`}
            />
            {label}
          </div>
          {isAlert && (
            <span className="inline-flex items-center gap-1 rounded bg-amber-200/80 px-1.5 py-0.5 text-[9px] font-bold text-amber-900 border border-amber-300">
              <AlertTriangle className="size-3 text-amber-700" />
              Cảnh báo
            </span>
          )}
        </div>
        <div className="flex items-end justify-between gap-2">
          <div>
            <span
              className={`text-2xl font-semibold ${
                isAlert ? 'text-amber-950' : 'text-slate-900'
              }`}
            >
              {value}
            </span>
            <span
              className={`ml-1 text-xs ${
                isAlert ? 'text-amber-800' : 'text-slate-500'
              }`}
            >
              {unit}
            </span>
            <p
              className={`mt-1 text-[10px] ${
                isAlert
                  ? 'font-medium text-amber-800'
                  : 'text-slate-500'
              }`}
            >
              {alertMessage ? `${detail} · ${alertMessage}` : detail}
            </p>
          </div>
          {children}
        </div>
      </CardContent>
    </Card>
  )
}

function ChartCard({
  title,
  action,
  children,
}: {
  title: string
  action?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <Card className="border-emerald-100/90 bg-white/95 shadow-xs">
      <CardHeader className="flex flex-row items-center justify-between gap-2 pb-1">
        <CardTitle className="text-sm text-slate-900">{title}</CardTitle>
        {action}
      </CardHeader>
      <CardContent>
        <div className="h-[220px] w-full">{children}</div>
      </CardContent>
    </Card>
  )
}

type ChartDomain = [number, number]

function ChartZoomAction({ onReset }: { onReset: () => void }) {
  return (
    <div className="flex shrink-0 items-center gap-1.5 text-[10px] text-slate-400">
      <span className="hidden xl:inline">Cuộn để zoom dọc</span>
      <button
        type="button"
        onClick={onReset}
        className="rounded px-1.5 py-0.5 font-medium text-emerald-700 hover:bg-emerald-50"
      >
        Reset
      </button>
    </div>
  )
}

function useChartWheelZoom(
  onZoom: (factor: number, anchorRatio: number) => void,
) {
  const containerRef = useRef<HTMLDivElement>(null)
  const onZoomRef = useRef(onZoom)

  useEffect(() => {
    onZoomRef.current = onZoom
  }, [onZoom])

  useEffect(() => {
    const element = containerRef.current
    if (!element) return

    const handleWheel = (event: WheelEvent) => {
      event.preventDefault()
      event.stopPropagation()
      const rect = element.getBoundingClientRect()
      const anchorRatio = Math.min(
        Math.max((event.clientY - rect.top) / rect.height, 0),
        1,
      )
      onZoomRef.current(event.deltaY > 0 ? 1.15 : 0.87, anchorRatio)
    }

    element.addEventListener('wheel', handleWheel, { passive: false })
    return () => element.removeEventListener('wheel', handleWheel)
  }, [])

  return containerRef
}

function zoomChartDomain(
  domain: ChartDomain,
  factor: number,
  anchorRatio: number,
  absoluteMin: number,
  absoluteMax: number,
  minSpan: number,
): ChartDomain {
  const [min, max] = domain
  const span = Math.max(max - min, 0.001)
  const nextSpan = Math.min(
    Math.max(span * factor, minSpan),
    absoluteMax - absoluteMin,
  )
  const anchor = max - anchorRatio * span
  let nextMin = anchor - (1 - anchorRatio) * nextSpan
  let nextMax = anchor + anchorRatio * nextSpan

  if (nextMin < absoluteMin) {
    nextMax += absoluteMin - nextMin
    nextMin = absoluteMin
  }
  if (nextMax > absoluteMax) {
    nextMin -= nextMax - absoluteMax
    nextMax = absoluteMax
  }

  return [
    Math.max(absoluteMin, nextMin),
    Math.min(absoluteMax, nextMax),
  ]
}

function TemperatureHumidityChart({ data }: { data: any[] }) {
  const [temperatureDomain, setTemperatureDomain] =
    useState<ChartDomain>([10, 45])
  const [humidityDomain, setHumidityDomain] =
    useState<ChartDomain>([20, 100])
  const reset = () => {
    setTemperatureDomain([10, 45])
    setHumidityDomain([20, 100])
  }
  const chartRef = useChartWheelZoom((factor, anchorRatio) => {
    setTemperatureDomain((current) =>
      zoomChartDomain(current, factor, anchorRatio, 0, 60, 2),
    )
    setHumidityDomain((current) =>
      zoomChartDomain(current, factor, anchorRatio, 0, 100, 5),
    )
  })

  return (
    <ChartCard
      title="Nhiệt độ & độ ẩm"
      action={<ChartZoomAction onReset={reset} />}
    >
      <div
        ref={chartRef}
        className="h-full w-full cursor-ns-resize"
        onDoubleClick={reset}
        title="Cuộn chuột để thu phóng trục Y"
      >
        <ResponsiveContainer width="100%" height="100%">
          <LineChart
            data={
              data.length
                ? data
                : [{ time: 'N/A', temp: 25, humidity: 60 }]
            }
          >
            <CartesianGrid stroke="#e2e8f0" vertical={false} />
            <XAxis dataKey="time" tick={{ fontSize: 10 }} />
            <YAxis
              yAxisId="temp"
              tick={{ fontSize: 10 }}
              domain={temperatureDomain}
            />
            <YAxis
              yAxisId="humidity"
              orientation="right"
              tick={{ fontSize: 10 }}
              domain={humidityDomain}
            />
            <Tooltip />
            <Line
              yAxisId="temp"
              type="monotone"
              dataKey="temp"
              stroke="#f59e0b"
              strokeWidth={2}
              dot={false}
              name="Nhiệt độ (°C)"
            />
            <Line
              yAxisId="humidity"
              type="monotone"
              dataKey="humidity"
              stroke="#0891b2"
              strokeWidth={2}
              dot={false}
              name="Độ ẩm không khí (%)"
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  )
}

function SoilHumidityChart({ data }: { data: any[] }) {
  const [soilDomain, setSoilDomain] = useState<ChartDomain>([0, 100])
  const reset = () => setSoilDomain([0, 100])
  const chartRef = useChartWheelZoom((factor, anchorRatio) => {
    setSoilDomain((current) =>
      zoomChartDomain(current, factor, anchorRatio, 0, 100, 5),
    )
  })

  return (
    <ChartCard
      title="Độ ẩm đất"
      action={<ChartZoomAction onReset={reset} />}
    >
      <div
        ref={chartRef}
        className="h-full w-full cursor-ns-resize"
        onDoubleClick={reset}
        title="Cuộn chuột để thu phóng trục Y"
      >
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart
            data={
              data.length ? data : [{ time: 'N/A', soil: 60 }]
            }
          >
            <CartesianGrid stroke="#e2e8f0" vertical={false} />
            <XAxis dataKey="time" tick={{ fontSize: 10 }} />
            <YAxis domain={soilDomain} tick={{ fontSize: 10 }} />
            <Tooltip />
            <Area
              type="monotone"
              dataKey="soil"
              stroke="#0891b2"
              fill="#cffafe"
              name="Độ ẩm đất (%)"
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  )
}

function DualRangeSlider({
  min = 0,
  max = 100,
  step = 1,
  minValue,
  maxValue,
  onChange,
  unit = '%',
  trackColor = 'bg-emerald-500',
  disabled = false,
}: {
  min?: number
  max?: number
  step?: number
  minValue: number
  maxValue: number
  onChange: (minVal: number, maxVal: number) => void
  unit?: string
  trackColor?: string
  disabled?: boolean
}) {
  const containerRef = useRef<HTMLDivElement>(null)

  const clampedMinVal = Math.max(min, Math.min(max, minValue))
  const clampedMaxVal = Math.max(clampedMinVal, Math.min(max, maxValue))

  const span = Math.max(1, max - min)
  const minPercent = Math.max(0, Math.min(100, ((clampedMinVal - min) / span) * 100))
  const maxPercent = Math.max(0, Math.min(100, ((clampedMaxVal - min) / span) * 100))

  const handlePointerDown = (type: 'min' | 'max') => (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return
    e.preventDefault()
    e.stopPropagation()
    const target = e.currentTarget
    target.setPointerCapture(e.pointerId)

    const onPointerMove = (moveEv: PointerEvent) => {
      if (!containerRef.current) return
      const rect = containerRef.current.getBoundingClientRect()
      const percent = Math.max(0, Math.min(1, (moveEv.clientX - rect.left) / rect.width))
      const rawVal = Math.round((min + percent * (max - min)) / step) * step
      const boundedVal = Math.max(min, Math.min(max, rawVal))

      if (type === 'min') {
        const nextMin = Math.min(boundedVal, clampedMaxVal)
        onChange(Math.max(min, nextMin), clampedMaxVal)
      } else {
        const nextMax = Math.max(boundedVal, clampedMinVal)
        onChange(clampedMinVal, Math.min(max, nextMax))
      }
    }

    const onPointerUp = (upEv: PointerEvent) => {
      target.removeEventListener('pointermove', onPointerMove)
      target.removeEventListener('pointerup', onPointerUp)
      target.removeEventListener('pointercancel', onPointerUp)
      try {
        target.releasePointerCapture(upEv.pointerId)
      } catch { }
    }

    target.addEventListener('pointermove', onPointerMove)
    target.addEventListener('pointerup', onPointerUp)
    target.addEventListener('pointercancel', onPointerUp)
  }

  const handleTrackClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (disabled || !containerRef.current) return
    const rect = containerRef.current.getBoundingClientRect()
    const percent = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    const rawVal = Math.round((min + percent * (max - min)) / step) * step
    const clickVal = Math.max(min, Math.min(max, rawVal))
    if (Math.abs(clickVal - clampedMinVal) <= Math.abs(clickVal - clampedMaxVal)) {
      const nextMin = Math.min(clickVal, clampedMaxVal)
      onChange(Math.max(min, nextMin), clampedMaxVal)
    } else {
      const nextMax = Math.max(clickVal, clampedMinVal)
      onChange(clampedMinVal, Math.min(max, nextMax))
    }
  }

  const ticks = [
    min,
    Math.round(min + (max - min) * 0.25),
    Math.round(min + (max - min) * 0.5),
    Math.round(min + (max - min) * 0.75),
    max,
  ]

  return (
    <div className={`flex flex-col gap-2.5 w-full select-none py-1 ${disabled ? 'opacity-65' : ''}`}>
      <div className="flex items-center justify-between text-xs font-semibold">
        <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white border border-slate-300 text-slate-800 shadow-2xs">
          <span className="text-[10px] text-slate-500 font-normal">Tối thiểu:</span> {clampedMinVal}{unit}
        </span>
        <span className="text-[11px] text-slate-500 font-medium">
          Giới hạn cho phép: {min}{unit} – {max}{unit} · Khoảng: {clampedMaxVal - clampedMinVal}{unit}
        </span>
        <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white border border-slate-300 text-slate-800 shadow-2xs">
          <span className="text-[10px] text-slate-500 font-normal">Tối đa:</span> {clampedMaxVal}{unit}
        </span>
      </div>

      <div
        ref={containerRef}
        onClick={handleTrackClick}
        className={`relative h-7 flex items-center touch-none ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}`}
      >
        <div className="w-full h-2.5 rounded-full bg-slate-200" />

        <div
          className={`absolute h-2.5 rounded-full ${trackColor}`}
          style={{
            left: `${minPercent}%`,
            width: `${Math.max(0, maxPercent - minPercent)}%`,
          }}
        />

        {/* Min Thumb (hình tròn kéo 1) */}
        <div
          role="slider"
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={clampedMinVal}
          aria-disabled={disabled}
          aria-label="Hình tròn chọn ngưỡng tối thiểu"
          onPointerDown={handlePointerDown('min')}
          className={`absolute size-6 -translate-x-1/2 rounded-full bg-white border-2 border-emerald-600 shadow-md transition-transform flex items-center justify-center z-10 ${
            disabled
              ? 'cursor-not-allowed'
              : 'cursor-grab active:cursor-grabbing hover:scale-125'
          }`}
          style={{ left: `${minPercent}%` }}
        >
          <div className="size-2 rounded-full bg-emerald-600" />
        </div>

        {/* Max Thumb (hình tròn kéo 2) */}
        <div
          role="slider"
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={clampedMaxVal}
          aria-disabled={disabled}
          aria-label="Hình tròn chọn ngưỡng tối đa"
          onPointerDown={handlePointerDown('max')}
          className={`absolute size-6 -translate-x-1/2 rounded-full bg-white border-2 border-emerald-600 shadow-md transition-transform flex items-center justify-center z-20 ${
            disabled
              ? 'cursor-not-allowed'
              : 'cursor-grab active:cursor-grabbing hover:scale-125'
          }`}
          style={{ left: `${maxPercent}%` }}
        >
          <div className="size-2 rounded-full bg-emerald-600" />
        </div>
      </div>

      <div className="flex justify-between text-[10px] text-slate-400 font-medium px-0.5">
        {ticks.map((tick, idx) => (
          <span key={idx}>
            {tick}
            {unit}
          </span>
        ))}
      </div>
    </div>
  )
}

function DataTable({
  kind,
  devices,
  wateringEvents,
  assets,
  loading,
  onAdd,
  onRowClick,
}: {
  kind: 'sensors' | 'history' | 'assets'
  devices: DeviceItem[]
  wateringEvents: WateringEventItem[]
  assets: AssetItem[]
  loading?: boolean
  onAdd?: (kind: 'sensors' | 'assets') => void
  onRowClick?: (data: any, title: string) => void
}) {
  const [currentPage, setCurrentPage] = useState<number>(1)
  const PAGE_SIZE = 5

  const getTitle = () => {
    if (kind === 'sensors') return 'Danh sách thiết bị & Cảm biến'
    if (kind === 'history') return 'Nhật ký tưới nước (Watering history)'
    return 'Danh mục Cây & Khu vườn (Assets)'
  }

  // Reset về trang 1 khi thay đổi kind hoặc số lượng bản ghi
  useEffect(() => {
    setCurrentPage(1)
  }, [kind, wateringEvents.length, devices.length, assets.length])

  const totalItems =
    kind === 'assets'
      ? assets.length
      : kind === 'sensors'
        ? devices.length
        : wateringEvents.length

  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE))
  const safePage = Math.min(Math.max(1, currentPage), totalPages)
  const startIndex = (safePage - 1) * PAGE_SIZE
  const endIndex = startIndex + PAGE_SIZE

  const displayedAssets = assets.slice(startIndex, endIndex)
  const displayedDevices = devices.slice(startIndex, endIndex)
  const displayedWateringEvents = wateringEvents.slice(startIndex, endIndex)

  return (
    <Card className="overflow-hidden border-emerald-100/90 bg-white/95 shadow-xs flex flex-col gap-0 py-0 h-full">
      <CardHeader className="border-b border-emerald-100/70 px-4 py-3 flex flex-row items-center justify-between space-y-0 gap-2">
        <CardTitle className="text-sm text-slate-900 font-semibold">{getTitle()}</CardTitle>
        {onAdd && (kind === 'assets' || kind === 'sensors') && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => onAdd(kind)}
            className="h-8 gap-1 border-slate-300 bg-slate-100 hover:bg-slate-200 text-black text-xs font-semibold px-2.5 shadow-none"
          >
            <Plus className="size-3.5 text-black" />
            Thêm
          </Button>
        )}
      </CardHeader>
      <CardContent className="p-0 flex-1 flex flex-col justify-between">
        <div className="flex-1 w-full overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                {kind === 'assets' ? (
                  <>
                    <TableHead>Tên cây / Khu vực</TableHead>
                    <TableHead>Loại</TableHead>
                    <TableHead>Số cảm biến</TableHead>
                    <TableHead className="text-right">Ngày tạo</TableHead>
                  </>
                ) : kind === 'sensors' ? (
                  <>
                    <TableHead>Tên thiết bị</TableHead>
                    <TableHead>Loại thiết bị</TableHead>
                    <TableHead>Trạng thái kết nối</TableHead>
                    <TableHead className="text-right">Lần cuối hoạt động</TableHead>
                  </>
                ) : (
                  <>
                    <TableHead>Thời gian bắt đầu</TableHead>
                    <TableHead>Thời lượng tưới</TableHead>
                    <TableHead className="text-right">Cây được tưới</TableHead>
                  </>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={kind === 'history' ? 3 : 4} className="text-center py-6 text-sm text-slate-500">
                    Đang tải dữ liệu...
                  </TableCell>
                </TableRow>
              ) : kind === 'assets' ? (
                assets.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="text-center py-6 text-sm text-slate-500">
                      Chưa có cây / khu vườn nào
                    </TableCell>
                  </TableRow>
                ) : (
                  displayedAssets.map((a) => {
                    const sensorCount = devices.filter((d) => String(d.assetId) === String(a._id)).length
                    return (
                      <TableRow
                        key={a._id}
                        onClick={() => onRowClick?.(a, `Chi tiết Cây / Khu vườn: ${a.name}`)}
                      >
                        <TableCell className="font-semibold text-xs text-black">
                          {a.name}
                        </TableCell>
                        <TableCell className="text-xs text-black">
                          <Badge variant="outline" className="border-emerald-300 text-emerald-800 bg-emerald-50 font-normal">
                            {assetTypeLabel(a.type)}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs text-black font-medium">
                          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs text-slate-800 border border-slate-200">
                            {sensorCount} thiết bị
                          </span>
                        </TableCell>
                        <TableCell className="text-right text-xs text-black">
                          {a.createdAt ? new Date(a.createdAt).toLocaleDateString() : 'Hôm nay'}
                        </TableCell>
                      </TableRow>
                    )
                  })
                )
              ) : kind === 'sensors' ? (
                devices.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="text-center py-6 text-sm text-slate-400">
                      Chưa có thiết bị nào
                    </TableCell>
                  </TableRow>
                ) : (
                  displayedDevices.map((s) => (
                    <TableRow
                      key={s._id}
                      onClick={() => onRowClick?.(s, `Chi tiết Thiết bị: ${s.name || 'Thiết bị chưa đặt tên'}`)}
                    >
                      <TableCell className="font-mono text-xs font-medium text-black">
                        {s.name || 'Thiết bị chưa đặt tên'}
                      </TableCell>
                      <TableCell className="text-xs text-black">{s.type || 'Sensor Node'}</TableCell>
                      <TableCell>
                        <Badge
                          variant="default"
                          className={
                            s.online
                              ? 'bg-emerald-600 hover:bg-emerald-700 text-white font-medium'
                              : 'bg-red-500 hover:bg-red-600 text-white font-medium'
                          }
                        >
                          {s.online ? 'Online' : 'Offline'}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right text-xs text-black">
                        {s.lastSeenAt ? new Date(s.lastSeenAt).toLocaleTimeString() : 'N/A'}
                      </TableCell>
                    </TableRow>
                  ))
                )
              ) : (
                wateringEvents.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={3} className="text-center py-6 text-sm text-slate-500">
                      Chưa có lịch sử tưới nào
                    </TableCell>
                  </TableRow>
                ) : (
                  displayedWateringEvents.map((w) => {
                    const resolvedAssetName =
                      w.assetName ||
                      (typeof w.assetId === 'object' && w.assetId !== null ? (w.assetId as any).name : null) ||
                      assets.find((a) => a._id === (w.assetId || devices.find((d) => d._id === w.deviceId)?.assetId))?.name ||
                      'Cây số 1'

                    return (
                      <TableRow
                        key={w._id}
                        onClick={() => onRowClick?.(w, `Chi tiết Lần tưới: ${new Date(w.startedAt).toLocaleString()}`)}
                      >
                        <TableCell className="text-xs text-black">
                          {new Date(w.startedAt).toLocaleString()}
                        </TableCell>
                        <TableCell className="font-mono text-xs text-black">
                          {w.durationSec !== null && w.durationSec !== undefined ? `${w.durationSec}s` : 'Đang tưới'}
                        </TableCell>
                        <TableCell className="text-right text-xs">
                          <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                            <Sprout className="size-3.5 text-emerald-600" />
                            {resolvedAssetName}
                          </span>
                        </TableCell>
                      </TableRow>
                    )
                  })
                )
              )}
            </TableBody>
          </Table>
        </div>

        {/* Thanh phân trang Pagination (limit = 5) */}
        <div className="border-t border-slate-200 bg-slate-50/80 px-3 py-2 flex items-center justify-between text-xs text-slate-700 mt-auto select-none">
          <span className="font-medium text-[11px] sm:text-xs">
            Trang {safePage} / {totalPages} <span className="text-slate-400 font-normal">({totalItems} {kind === 'assets' ? 'mục' : kind === 'sensors' ? 'thiết bị' : 'lần tưới'})</span>
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs text-black border-slate-300 hover:bg-slate-200 gap-0.5"
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={safePage <= 1}
            >
              <ChevronLeft className="size-3.5" />
              <span>Trước</span>
            </Button>
            <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-xs font-semibold text-slate-800 min-w-6 text-center">
              {safePage}
            </span>
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs text-black border-slate-300 hover:bg-slate-200 gap-0.5"
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={safePage >= totalPages}
            >
              <span>Sau</span>
              <ChevronRight className="size-3.5" />
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

function TelemetryTable({
  data,
  devices,
  loading,
  selectedDevId,
  onSelectDev,
  onRefresh,
  onRowClick,
}: {
  data: any[]
  devices: DeviceItem[]
  loading?: boolean
  selectedDevId: string
  onSelectDev: (id: string) => void
  onRefresh: () => void
  onRowClick: (data: any, title: string) => void
}) {
  const [currentPage, setCurrentPage] = useState<number>(1)
  const PAGE_SIZE = 50

  useEffect(() => {
    setCurrentPage(1)
  }, [selectedDevId, data.length])

  const totalItems = data.length
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE))
  const safePage = Math.min(Math.max(1, currentPage), totalPages)
  const startIndex = (safePage - 1) * PAGE_SIZE
  const endIndex = startIndex + PAGE_SIZE
  const displayed = data.slice(startIndex, endIndex)

  return (
    <Card className="overflow-hidden border-emerald-100/90 bg-white/95 shadow-xs flex flex-col gap-0 py-0 h-full">
      <CardHeader className="border-b border-emerald-100/70 px-4 py-3 flex flex-row items-center justify-between space-y-0 gap-2">
        <div className="flex items-center gap-2">
          <CardTitle className="text-sm text-slate-900 font-semibold flex items-center gap-2">
            <Radio className="size-4 text-emerald-600" />
            Lịch sử nhận dữ liệu cảm biến (Telemetry)
          </CardTitle>
          <Badge variant="outline" className="border-emerald-300 text-emerald-800 bg-emerald-50 font-normal text-xs">
            {totalItems} bản ghi
          </Badge>
        </div>
        <div className="flex items-center gap-2">
          {devices.length > 0 && (
            <select
              value={selectedDevId}
              onChange={(e) => onSelectDev(e.target.value)}
              className="h-8 rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-medium text-black outline-none transition-colors hover:bg-slate-100 focus:border-cyan-600 focus:ring-1 focus:ring-cyan-600"
            >
              <option value="all">-- Tất cả thiết bị --</option>
              {devices.map((d) => (
                <option key={d._id} value={d._id}>
                  {d.name || 'Thiết bị chưa đặt tên'} ({d.type || 'Thiết bị'})
                </option>
              ))}
            </select>
          )}
          <Button
            size="sm"
            variant="outline"
            onClick={onRefresh}
            disabled={loading}
            className="h-8 gap-1 border-slate-300 bg-slate-100 hover:bg-slate-200 text-black text-xs font-semibold px-2.5 shadow-none"
          >
            <RefreshCw className={`size-3.5 text-black ${loading ? 'animate-spin' : ''}`} />
            Tải lại
          </Button>
        </div>
      </CardHeader>
      <CardContent className="p-0 flex-1 flex flex-col justify-between">
        <div className="flex-1 w-full overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Thời gian nhận</TableHead>
                <TableHead>Mã thiết bị</TableHead>
                <TableHead>Nhiệt độ</TableHead>
                <TableHead>Độ ẩm không khí</TableHead>
                <TableHead>Độ ẩm đất</TableHead>
                <TableHead className="text-right">Mực nước bể</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center py-8 text-sm text-slate-500">
                    Đang tải dữ liệu telemetry...
                  </TableCell>
                </TableRow>
              ) : displayed.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center py-8 text-sm text-slate-500">
                    Chưa có bản ghi telemetry nào
                  </TableCell>
                </TableRow>
              ) : (
                displayed.map((item, idx) => (
                  <TableRow
                    key={item._id || `${item.deviceId}-${item.timestamp}-${idx}`}
                    onClick={() =>
                      onRowClick?.(
                        item,
                        `Chi tiết Bản ghi Telemetry: ${item.deviceId} (${item.timestamp ? new Date(item.timestamp).toLocaleString() : 'N/A'})`
                      )
                    }
                  >
                    <TableCell className="font-mono text-xs text-black whitespace-nowrap">
                      {item.timestamp ? new Date(item.timestamp).toLocaleString() : 'N/A'}
                    </TableCell>
                    <TableCell className="font-mono text-xs font-semibold text-black">
                      {item.deviceId}
                    </TableCell>
                    <TableCell className="text-xs text-black">
                      <Badge variant="outline" className="border-amber-300 text-amber-800 bg-amber-50 font-normal">
                        {item.temperature !== undefined && item.temperature !== null ? `${item.temperature} °C` : 'N/A'}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-black">
                      <Badge variant="outline" className="border-cyan-300 text-cyan-800 bg-cyan-50 font-normal">
                        {item.humidity !== undefined && item.humidity !== null ? `${item.humidity} %` : 'N/A'}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-black">
                      <Badge variant="outline" className="border-emerald-300 text-emerald-800 bg-emerald-50 font-normal">
                        {item.soil_humidity !== undefined && item.soil_humidity !== null ? `${item.soil_humidity} %` : 'N/A'}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right text-xs text-black">
                      <Badge variant="outline" className="border-blue-300 text-blue-800 bg-blue-50 font-normal">
                        {item.water_level !== undefined && item.water_level !== null ? `${item.water_level} %` : 'N/A'}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>

        {/* Thanh phân trang limit = 50 */}
        <div className="border-t border-slate-200 bg-slate-50/80 px-3 py-2 flex items-center justify-between text-xs text-slate-700 mt-auto select-none">
          <span className="font-medium text-[11px] sm:text-xs">
            Trang {safePage} / {totalPages} <span className="text-slate-400 font-normal">({totalItems} bản ghi · 50 bản ghi/trang)</span>
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs text-black border-slate-300 hover:bg-slate-200 gap-0.5"
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={safePage <= 1}
            >
              <ChevronLeft className="size-3.5" />
              <span>Trước</span>
            </Button>
            <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-xs font-semibold text-slate-800 min-w-6 text-center">
              {safePage}
            </span>
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs text-black border-slate-300 hover:bg-slate-200 gap-0.5"
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={safePage >= totalPages}
            >
              <span>Sau</span>
              <ChevronRight className="size-3.5" />
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

function UsersTable({
  users,
  loading,
  currentUserId,
  isAdmin = false,
  onRefresh,
  onTogglePumpPermission,
  patchingUserId,
}: {
  users?: UserItem[]
  loading?: boolean
  currentUserId?: string
  isAdmin?: boolean
  onRefresh: () => void
  onTogglePumpPermission: (user: UserItem, nextState: boolean) => void
  patchingUserId?: string | null
}) {
  const [searchTerm, setSearchTerm] = useState('')
  const [permissionFilter, setPermissionFilter] = useState<'all' | 'granted' | 'revoked'>('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'online' | 'offline'>('all')
  const [currentPage, setCurrentPage] = useState(1)
  const PAGE_SIZE = 8

  const safeUsers = useMemo(() => (Array.isArray(users) ? users : []), [users])

  const filteredUsers = useMemo(() => {
    return safeUsers.filter((u) => {
      if (!u) return false
      if (searchTerm.trim()) {
        const term = searchTerm.toLowerCase().trim()
        const matchName = (u.username || '').toLowerCase().includes(term)
        const matchId = (u._id || '').toLowerCase().includes(term)
        if (!matchName && !matchId) return false
      }
      if (permissionFilter === 'granted' && !u.turnOnPump) return false
      if (permissionFilter === 'revoked' && u.turnOnPump) return false
      if (statusFilter === 'online' && !u.connected) return false
      if (statusFilter === 'offline' && u.connected) return false
      return true
    })
  }, [safeUsers, searchTerm, permissionFilter, statusFilter])

  useEffect(() => {
    setCurrentPage(1)
  }, [searchTerm, permissionFilter, statusFilter, safeUsers.length])

  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / PAGE_SIZE))
  const safePage = Math.min(Math.max(1, currentPage), totalPages)
  const startIndex = (safePage - 1) * PAGE_SIZE
  const displayedUsers = filteredUsers.slice(startIndex, startIndex + PAGE_SIZE)

  const countGranted = safeUsers.filter((u) => Boolean(u?.turnOnPump)).length
  const countOnline = safeUsers.filter((u) => Boolean(u?.connected)).length

  return (
    <div className="space-y-4">
      {/* Thẻ thống kê nhanh */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Card className="border-emerald-100/90 bg-white/95 p-3.5 shadow-xs">
          <p className="text-[11px] font-medium text-slate-500">Tổng số tài khoản</p>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-slate-900">{safeUsers.length}</span>
            <span className="text-xs text-slate-500">người dùng</span>
          </div>
        </Card>
        <Card className="border-emerald-100/90 bg-white/95 p-3.5 shadow-xs">
          <p className="text-[11px] font-medium text-slate-500">Đang trực tuyến</p>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-emerald-600">{countOnline}</span>
            <span className="text-xs text-slate-500">online</span>
          </div>
        </Card>
        <Card className="border-emerald-100/90 bg-white/95 p-3.5 shadow-xs">
          <p className="text-[11px] font-medium text-slate-500">Đã cấp quyền bật bơm</p>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-cyan-700">{countGranted}</span>
            <span className="text-xs text-slate-500">được phép</span>
          </div>
        </Card>
        <Card className="border-emerald-100/90 bg-white/95 p-3.5 shadow-xs">
          <p className="text-[11px] font-medium text-slate-500">Chưa cấp quyền</p>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-slate-600">{safeUsers.length - countGranted}</span>
            <span className="text-xs text-slate-500">chưa cấp</span>
          </div>
        </Card>
      </div>

      {/* Banner quyền phân quyền Admin / User */}
      {isAdmin ? (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/90 px-4 py-2.5 text-xs text-emerald-900 shadow-2xs">
          <div className="flex items-center gap-2">
            <ShieldCheck className="size-4 text-emerald-600 shrink-0" />
            <span>
              Bạn đang thao tác với quyền <strong>Quản trị viên (Admin)</strong> — Có toàn quyền phân quyền điều khiển máy bơm cho các tài khoản.
            </span>
          </div>
          <Badge className="w-fit bg-emerald-700 hover:bg-emerald-700 text-white text-[11px] px-2 py-0.5 font-semibold">
            Admin Mode
          </Badge>
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/90 px-4 py-2.5 text-xs text-amber-900 shadow-2xs">
          <div className="flex items-center gap-2">
            <ShieldAlert className="size-4 text-amber-600 shrink-0" />
            <span>
              <strong>Chế độ chỉ xem:</strong> Bạn đang đăng nhập với tài khoản thường. <strong>Chỉ Quản trị viên (Admin) mới có quyền phân quyền cấp / thu hồi quyền bật máy bơm.</strong>
            </span>
          </div>
          <Badge variant="outline" className="w-fit border-amber-300 bg-amber-100 text-amber-900 text-[11px] px-2 py-0.5 font-medium">
            Chỉ xem
          </Badge>
        </div>
      )}

      {/* Bảng dữ liệu người dùng */}
      <Card className="overflow-hidden border-emerald-100/90 bg-white/95 shadow-xs">
        <CardHeader className="border-b border-emerald-100/70 p-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <Users className="size-5 text-emerald-600" />
                Danh sách Người dùng Hệ thống
              </CardTitle>
              <p className="text-xs text-slate-500 mt-0.5">
                Quản lý cấp và thu hồi quyền điều khiển máy bơm tưới (turnOnPump) cùng trạng thái tài khoản
              </p>
            </div>

            {/* Thanh công cụ tìm kiếm và lọc */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[170px]">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Tìm username..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="h-8 w-full rounded-md border border-slate-300 bg-slate-50 pl-8 pr-3 text-xs text-black outline-none focus:border-cyan-600 focus:ring-1 focus:ring-cyan-600"
                />
              </div>

              <select
                value={permissionFilter}
                onChange={(e) => setPermissionFilter(e.target.value as any)}
                className="h-8 rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-medium text-black outline-none hover:bg-slate-100 focus:border-cyan-600"
              >
                <option value="all">Quyền bơm: Tất cả</option>
                <option value="granted">Đã cấp quyền</option>
                <option value="revoked">Chưa cấp quyền</option>
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="h-8 rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-medium text-black outline-none hover:bg-slate-100 focus:border-cyan-600"
              >
                <option value="all">Trạng thái: Tất cả</option>
                <option value="online">Trực tuyến</option>
                <option value="offline">Ngoại tuyến</option>
              </select>

              <Button
                size="sm"
                variant="outline"
                onClick={onRefresh}
                disabled={loading}
                className="h-8 gap-1 border-slate-300 bg-slate-100 hover:bg-slate-200 text-black text-xs font-semibold px-2.5 shadow-none"
              >
                <RefreshCw className={`size-3.5 text-black ${loading ? 'animate-spin' : ''}`} />
                Làm mới
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          <div className="w-full overflow-x-auto">
            <Table>
              <TableHeader className="bg-slate-50/75">
                <TableRow>
                  <TableHead className="font-semibold text-slate-800">Tài khoản / Người dùng</TableHead>
                  <TableHead className="font-semibold text-slate-800">Trạng thái kết nối</TableHead>
                  <TableHead className="font-semibold text-slate-800">Quyền bật máy bơm</TableHead>
                  <TableHead className="font-semibold text-slate-800">Ngày đăng ký</TableHead>
                  <TableHead className="text-right font-semibold text-slate-800">Cấp / Thu hồi quyền</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading && safeUsers.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center py-8 text-sm text-slate-500">
                      <div className="flex flex-col items-center justify-center gap-2">
                        <RefreshCw className="size-5 animate-spin text-emerald-600" />
                        <span>Đang tải danh sách người dùng...</span>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : displayedUsers.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center py-10 text-sm text-slate-500">
                      {safeUsers.length === 0 ? (
                        <div className="flex flex-col items-center justify-center gap-2">
                          <Users className="size-8 text-slate-300" />
                          <p className="font-semibold text-slate-700">Chưa có người dùng nào hoặc chưa nạp được dữ liệu</p>
                          <p className="text-xs text-slate-400 max-w-md">
                            Nếu bạn vừa thêm tính năng, hãy chắc chắn server backend đã được khởi động lại để nhận route mới (/api/users).
                          </p>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={onRefresh}
                            className="mt-2 h-8 gap-1.5 border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold px-3"
                          >
                            <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
                            Tải lại dữ liệu
                          </Button>
                        </div>
                      ) : (
                        'Không có người dùng phù hợp với bộ lọc'
                      )}
                    </TableCell>
                  </TableRow>
                ) : (
                  displayedUsers.map((u) => {
                    const isSelf = currentUserId && (String(currentUserId) === String(u?._id))
                    const isPatching = patchingUserId === u?._id
                    const isTargetAdmin = u?.role === 'admin'

                    return (
                      <TableRow key={u?._id || Math.random()} className="hover:bg-emerald-50/40 transition-colors">
                        {/* Cột 1: Tên đăng nhập & Avatar */}
                        <TableCell>
                          <div className="flex items-center gap-2.5">
                            <div className="grid size-8 place-items-center rounded-lg bg-emerald-100/90 text-emerald-800 font-bold text-xs uppercase">
                              {(u?.username || 'U').slice(0, 2).toUpperCase()}
                            </div>
                            <div>
                              <div className="flex items-center gap-1.5">
                                <span className="font-semibold text-xs text-slate-900">{u?.username || 'Chưa đặt tên'}</span>
                                {isTargetAdmin && (
                                  <Badge className="bg-amber-100 hover:bg-amber-100 text-amber-800 border-amber-300 text-[10px] px-1.5 py-0 h-4 font-semibold">
                                    Admin
                                  </Badge>
                                )}
                                {isSelf && (
                                  <Badge className="bg-emerald-600 text-white hover:bg-emerald-600 text-[10px] px-1.5 py-0 h-4">
                                    Bạn
                                  </Badge>
                                )}
                              </div>
                            </div>
                          </div>
                        </TableCell>

                        {/* Cột 2: Trạng thái Online */}
                        <TableCell>
                          {u.connected ? (
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                              <span className="size-2 rounded-full bg-emerald-500 animate-pulse" />
                              Trực tuyến
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-full">
                              <span className="size-2 rounded-full bg-slate-400" />
                              Ngoại tuyến
                            </span>
                          )}
                        </TableCell>

                        {/* Cột 3: Trạng thái quyền turnOnPump */}
                        <TableCell>
                          {u.turnOnPump ? (
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-300 px-2.5 py-1 rounded-md shadow-2xs">
                              <ShieldCheck className="size-4 text-emerald-600 shrink-0" />
                              Có quyền
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 px-2.5 py-1 rounded-md">
                              <ShieldAlert className="size-4 text-rose-500 shrink-0" />
                              Không có quyền
                            </span>
                          )}
                        </TableCell>

                        {/* Cột 4: Ngày tạo */}
                        <TableCell className="text-xs text-slate-600">
                          {u.createdAt ? new Date(u.createdAt).toLocaleDateString('vi-VN', {
                            year: 'numeric',
                            month: '2-digit',
                            day: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                          }) : '—'}
                        </TableCell>

                        {/* Cột 5: Thao tác Cấp / Thu hồi quyền */}
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end">
                            {isTargetAdmin ? (
                              <span
                                className="inline-flex items-center justify-center text-xs text-slate-400 font-mono px-3 select-none"
                                title="Tài khoản Quản trị viên (Admin) không tự cấp/thu hồi quyền của chính mình"
                              >
                                —
                              </span>
                            ) : !isAdmin ? (
                              <div
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 bg-slate-100 border border-slate-200 px-2.5 py-1.5 rounded-md cursor-not-allowed select-none"
                                title="Chỉ tài khoản Quản trị viên (Admin) mới có quyền phân quyền cấp / thu hồi quyền điều khiển máy bơm"
                              >
                                <Lock className="size-3 text-slate-400" />
                                <span>Chỉ Admin</span>
                              </div>
                            ) : u.turnOnPump ? (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={isPatching}
                                onClick={() => onTogglePumpPermission(u, false)}
                                className="h-8 gap-1.5 border-rose-200 bg-rose-50/80 hover:bg-rose-100 text-rose-700 hover:text-rose-800 text-xs font-medium px-3 transition-colors shadow-2xs"
                                title="Bấm để thu hồi quyền bật máy bơm (quyền sẽ tự động chuyển về cho Admin)"
                              >
                                {isPatching ? (
                                  <RefreshCw className="size-3.5 animate-spin text-rose-600" />
                                ) : (
                                  <ShieldAlert className="size-3.5 text-rose-600" />
                                )}
                                Thu hồi quyền
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={isPatching}
                                onClick={() => onTogglePumpPermission(u, true)}
                                className="h-8 gap-1.5 border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold px-3 transition-colors shadow-2xs"
                                title="Bấm để cấp quyền bật máy bơm (các tài khoản khác sẽ tự động bị thu hồi)"
                              >
                                {isPatching ? (
                                  <RefreshCw className="size-3.5 animate-spin text-emerald-600" />
                                ) : (
                                  <ShieldCheck className="size-3.5 text-emerald-600" />
                                )}
                                Cấp quyền
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    )
                  })
                )}
              </TableBody>
            </Table>
          </div>

          {/* Phân trang */}
          {totalPages > 1 && (
            <div className="border-t border-slate-200/80 px-4 py-3 flex items-center justify-between text-xs text-slate-500 bg-slate-50/50">
              <span>
                Hiển thị {startIndex + 1} - {Math.min(startIndex + PAGE_SIZE, filteredUsers.length)} trên tổng {filteredUsers.length} tài khoản
              </span>
              <div className="flex items-center gap-1">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={safePage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="h-7 w-7 p-0 border-slate-300"
                >
                  <ChevronLeft className="size-3.5" />
                </Button>
                <span className="px-2 font-medium text-slate-700">
                  {safePage} / {totalPages}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={safePage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className="h-7 w-7 p-0 border-slate-300"
                >
                  <ChevronRight className="size-3.5" />
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

function AssetTypeSelect({
  id,
  value,
  onChange,
}: {
  id: string
  value: string
  onChange: (value: string) => void
}) {
  return (
    <select
      id={id}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="mt-1 flex h-9 w-full rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm text-black outline-none"
    >
      {ASSET_TYPE_OPTIONS.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  )
}

function AddModal({
  kind,
  assets,
  onClose,
  onSuccess,
}: {
  kind: 'assets' | 'sensors'
  assets: AssetItem[]
  onClose: () => void
  onSuccess: () => void
}) {
  const [name, setName] = useState('')
  const [type, setType] = useState(
    kind === 'assets' ? 'potted' : 'sensor',
  )
  const [deviceId, setDeviceId] = useState('')
  const [selectedAssetId, setSelectedAssetId] = useState(assets[0]?._id || '')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      if (kind === 'assets') {
        if (!name.trim()) throw new Error('Vui lòng nhập tên cây / khu vườn')
        await apiRequest('/api/assets', {
          method: 'POST',
          body: JSON.stringify({ name: name.trim(), type }),
        })
      } else {
        if (!deviceId.trim()) throw new Error('Vui lòng nhập ID thiết bị (dùng trong MQTT topic)')
        await apiRequest('/api/devices', {
          method: 'POST',
          body: JSON.stringify({
            id: deviceId.trim(),
            name: name.trim() || deviceId.trim(),
            type,
            assetId: selectedAssetId || null,
          }),
        })
      }
      onSuccess()
      onClose()
    } catch (err: any) {
      setError(err.message || 'Lỗi khi lưu dữ liệu')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
      <Card className="w-full max-w-md border-slate-200 bg-white shadow-2xl">
        <CardHeader className="border-b border-slate-100 pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="text-base text-slate-900 font-semibold">
              {kind === 'assets' ? 'Thêm Cây / Khu vườn mới' : 'Thêm Thiết bị / Cảm biến mới'}
            </CardTitle>
            <Button variant="ghost" size="icon" onClick={onClose} aria-label="Đóng" className="size-8">
              <X className="size-4" />
            </Button>
          </div>
        </CardHeader>
        <CardContent className="pt-4">
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            {error && (
              <div className="p-2.5 text-xs text-red-600 bg-red-50 rounded border border-red-200">
                {error}
              </div>
            )}

            {kind === 'assets' ? (
              <>
                <div>
                  <Label htmlFor="asset-name">Tên cây / Khu vực</Label>
                  <Input
                    id="asset-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="vd: Cây hoa hồng / Luống rau số 1"
                    className="text-black mt-1"
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="asset-type">Loại cây / Mục đích</Label>
                  <AssetTypeSelect
                    id="asset-type"
                    value={type}
                    onChange={setType}
                  />
                  <p className="mt-1 text-[10px] text-slate-500">
                    Dùng để chọn mô hình 3D có chậu hoặc trồng trực tiếp.
                  </p>
                </div>
              </>
            ) : (
              <>
                <div>
                  <Label htmlFor="device-id">Mã thiết bị (MQTT Device ID)</Label>
                  <Input
                    id="device-id"
                    value={deviceId}
                    onChange={(e) => setDeviceId(e.target.value)}
                    placeholder="vd: esp32_01, esp32_sim..."
                    className="text-black mt-1"
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="device-name">Tên thiết bị hiển thị</Label>
                  <Input
                    id="device-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="vd: Trạm cảm biến khu vườn A"
                    className="text-black mt-1"
                  />
                </div>
                <div>
                  <Label htmlFor="device-type">Phân loại thiết bị</Label>
                  <Input
                    id="device-type"
                    value={type}
                    onChange={(e) => setType(e.target.value)}
                    placeholder="vd: esp32, wokwi-sim, sensor..."
                    className="text-black mt-1"
                  />
                </div>
                {assets.length > 0 && (
                  <div>
                    <Label htmlFor="device-asset">Cây trồng / Khu vườn gắn kết</Label>
                    <select
                      id="device-asset"
                      value={selectedAssetId}
                      onChange={(e) => setSelectedAssetId(e.target.value)}
                      className="mt-1 flex h-9 w-full rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm text-black outline-none"
                    >
                      <option value="">-- Chưa gán cây / khu vườn --</option>
                      {assets.map((a) => (
                        <option key={a._id} value={a._id}>
                          {a.name} ({assetTypeLabel(a.type)})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={onClose}
                disabled={submitting}
                className="border-slate-300 text-black hover:bg-slate-100"
              >
                Hủy
              </Button>
              <Button
                type="submit"
                disabled={submitting}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-medium"
              >
                {submitting ? 'Đang lưu...' : 'Lưu vào DB'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}

const DEFAULT_DEVICE_WEATHER_ATTRS = {
  weather_irrigation_enabled: false,
  latitude: 21.0278,
  longitude: 105.8342,
  rain_probability_threshold: 70,
  rain_amount_threshold: 2,
  forecast_hours: 3,
  critical_soil_threshold: 15,
  max_defer_minutes: 180,
  max_watering_seconds: 60,
}

const WEATHER_SESSION_STATE_LABELS: Record<string, string> = {
  IDLE: 'Sẵn sàng (IDLE)',
  DEFERRED: 'Đang hoãn chờ mưa (DEFERRED)',
  WATERING: 'Đang tưới tự động (WATERING)',
  COOLDOWN: 'Đang nghỉ sau tưới (COOLDOWN)',
  ERROR: 'Lỗi điều khiển (FAULT)',
  FAULT: 'Lỗi phản hồi thiết bị (FAULT)',
}

const FIELD_LABELS: Record<string, string> = {
  _id: 'Mã định danh (ID)',
  name: 'Tên hiển thị',
  type: 'Phân loại',
  deviceId: 'Mã thiết bị (MQTT ID)',
  assetId: 'Cây trồng / Khu vườn gắn kết',
  assetName: 'Tên cây trồng / Khu vườn',
  online: 'Trạng thái kết nối',
  pumpState: 'Trạng thái máy bơm',
  pumpStartedAt: 'Thời điểm bật bơm gần nhất',
  lastSeenAt: 'Hoạt động lần cuối',
  startedAt: 'Thời điểm bắt đầu tưới',
  endedAt: 'Thời điểm kết thúc tưới',
  durationSec: 'Thời lượng tưới',
  liters: 'Lượng nước tiêu thụ',
  createdAt: 'Ngày khởi tạo',
  flow_rate_lpm: 'Lưu lượng bơm (Lít/phút)',
  safe_min_temperature: 'Ngưỡng nhiệt độ tối thiểu (°C)',
  safe_max_temperature: 'Ngưỡng nhiệt độ tối đa (°C)',
  safe_min_humidity: 'Ngưỡng ẩm không khí tối thiểu (%)',
  safe_max_humidity: 'Ngưỡng ẩm không khí tối đa (%)',
  safe_min_soil_humidity: 'Ngưỡng độ ẩm đất cần tưới (%)',
  safe_max_soil_humidity: 'Ngưỡng độ ẩm đất dừng tưới (%)',
  safe_min_water_level: 'Mực nước bể tối thiểu an toàn (%)',
  safe_max_water_level: 'Mực nước bể tối đa (%)',
  firmware_version: 'Phiên bản Firmware',
  timestamp: 'Thời điểm nhận dữ liệu',
  temperature: 'Nhiệt độ môi trường',
  humidity: 'Độ ẩm không khí',
  soil_humidity: 'Độ ẩm đất',
  water_level: 'Mực nước bể chứa',
  weatherIrrigationState: 'Trạng thái phiên tưới thời tiết',
  weatherPendingCommandState: 'Lệnh đang chờ thiết bị xác nhận (ACK)',
  weatherDeferStartedAt: 'Thời điểm bắt đầu hoãn tưới',
  weatherWateringStartedAt: 'Thời điểm bắt đầu tưới tự động',
  weatherCooldownUntil: 'Thời điểm kết thúc nghỉ (Cooldown)',
  weatherSafetyOffRequired: 'Yêu cầu gửi lệnh tắt bù an toàn',
  weather_irrigation_enabled: 'Chế độ tưới theo thời tiết',
  latitude: 'Vĩ độ khu vực (Latitude)',
  longitude: 'Kinh độ khu vực (Longitude)',
  forecast_hours: 'Khung giờ xét dự báo',
  rain_probability_threshold: 'Ngưỡng xác suất mưa hoãn tưới',
  rain_amount_threshold: 'Ngưỡng lượng mưa hoãn tưới',
  critical_soil_threshold: 'Ngưỡng đất cực khô khẩn cấp',
  max_defer_minutes: 'Thời gian hoãn tưới tối đa',
  max_watering_seconds: 'Thời gian tưới tối đa mỗi phiên',
}

const IGNORED_FIELDS = new Set(['_id', '__v', 'id', 'updatedAt'])
const IGNORED_DEVICE_INTERNAL_FIELDS = new Set([
  'createdAt',
  'lastSeenAt',
  'online',
  'lastAutoOffAt',
  'attributes',
  'weatherAutomationPaused',
  'weatherPendingDecisionId',
  'weatherLastDecisionId',
  'weatherPendingCommandSource',
  'weatherPendingRetryCount',
  'weatherPendingCommandSentAt',
  'weatherPendingCommandExpiresAt',
  'weatherPendingSessionState',
  'weatherPendingCooldownUntil',
  'weatherStateUpdatedAt',
])

function DetailModal({
  title,
  data,
  kind,
  assets,
  isAdmin = false,
  onClose,
  onUpdated,
}: {
  title: string
  data: Record<string, any>
  kind?: 'sensors' | 'assets' | 'history' | 'telemetry'
  assets: AssetItem[]
  isAdmin?: boolean
  onClose: () => void
  onUpdated?: () => void
}) {
  const isDevice = kind
    ? kind === 'sensors'
    : Boolean(data._id && ('pumpState' in data || 'online' in data))
  const isAsset = kind
    ? kind === 'assets'
    : Boolean(data._id && 'name' in data && !('deviceId' in data) && !('pumpState' in data))
  const canEdit = isDevice || isAsset

  const resolveInitialAssetId = (rawAsset: any) =>
    typeof rawAsset === 'object' && rawAsset !== null ? rawAsset._id || '' : rawAsset || ''

  const resolveInitialWeatherDraft = (attrs: any) => ({
    weather_irrigation_enabled: Boolean(
      attrs?.weather_irrigation_enabled ?? DEFAULT_DEVICE_WEATHER_ATTRS.weather_irrigation_enabled,
    ),
    latitude: String(attrs?.latitude ?? DEFAULT_DEVICE_WEATHER_ATTRS.latitude),
    longitude: String(attrs?.longitude ?? DEFAULT_DEVICE_WEATHER_ATTRS.longitude),
    forecast_hours: String(attrs?.forecast_hours ?? DEFAULT_DEVICE_WEATHER_ATTRS.forecast_hours),
    rain_probability_threshold: String(
      attrs?.rain_probability_threshold ?? DEFAULT_DEVICE_WEATHER_ATTRS.rain_probability_threshold,
    ),
    rain_amount_threshold: String(
      attrs?.rain_amount_threshold ?? DEFAULT_DEVICE_WEATHER_ATTRS.rain_amount_threshold,
    ),
    critical_soil_threshold: String(
      attrs?.critical_soil_threshold ?? DEFAULT_DEVICE_WEATHER_ATTRS.critical_soil_threshold,
    ),
    max_defer_minutes: String(
      attrs?.max_defer_minutes ?? DEFAULT_DEVICE_WEATHER_ATTRS.max_defer_minutes,
    ),
    max_watering_seconds: String(
      attrs?.max_watering_seconds ?? DEFAULT_DEVICE_WEATHER_ATTRS.max_watering_seconds,
    ),
  })

  const [isEditing, setIsEditing] = useState(false)
  const [name, setName] = useState(data.name || '')
  const [type, setType] = useState(
    isAsset ? resolveAssetVariant(data.type) : data.type || '',
  )
  const [assetId, setAssetId] = useState(resolveInitialAssetId(data.assetId))
  const [weatherDraft, setWeatherDraft] = useState(() => resolveInitialWeatherDraft(data.attributes))
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    setName(data.name || '')
    setType(isAsset ? resolveAssetVariant(data.type) : data.type || '')
    setAssetId(resolveInitialAssetId(data.assetId))
    setWeatherDraft(resolveInitialWeatherDraft(data.attributes))
  }, [data._id, isAsset])

  const formatValue = (key: string, val: any): string => {
    if (val === null || val === undefined) return 'Chưa có'
    if (key === 'online') return val ? 'Trực tuyến (Online)' : 'Ngoại tuyến (Offline)'
    if (key === 'pumpState') return val === 'ON' ? 'Đang bật (ON)' : 'Đang tắt (OFF)'
    if (key === 'weatherIrrigationState') return WEATHER_SESSION_STATE_LABELS[String(val)] || String(val)
    if (key === 'weatherPendingCommandState') {
      const retries = Number(data.weatherPendingRetryCount || 0)
      return retries > 0 ? `Lệnh ${val} (thử lại ${retries}/3)` : `Lệnh ${val}`
    }
    if (key === 'type' && isAsset) return assetTypeLabel(val)
    if (key === 'assetId') {
      const idVal = resolveInitialAssetId(val)
      if (!idVal) return 'Chưa gán cây / khu vườn'
      const ast = assets.find((a) => String(a._id) === String(idVal))
      return ast ? ast.name : 'Không xác định'
    }
    if (typeof val === 'boolean') return val ? 'Đang bật' : 'Đang tắt'
    if (key === 'temperature' && typeof val === 'number') return `${val} °C`
    if (key === 'humidity' && typeof val === 'number') return `${val} %`
    if (key === 'soil_humidity' && typeof val === 'number') return `${val} %`
    if (key === 'water_level' && typeof val === 'number') return `${val} %`
    if (key === 'timestamp' && val) {
      try {
        const d = new Date(val)
        if (!isNaN(d.getTime())) return d.toLocaleString('vi-VN')
      } catch { }
    }
    if ((key.includes('At') || key.endsWith('Until')) && typeof val === 'string') {
      try {
        const d = new Date(val)
        if (!isNaN(d.getTime())) return d.toLocaleString('vi-VN')
      } catch { }
    }
    if (key === 'durationSec') return `${val} giây`
    if (key === 'liters') return `${val} Lít`
    if (typeof val === 'object') {
      if (Array.isArray(val)) return val.length ? val.join(', ') : 'Trống'
      return JSON.stringify(val, null, 2)
    }
    return String(val)
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      if (isDevice) {
        const payload: Record<string, any> = {
          name: name.trim(),
          type: type.trim(),
          assetId: assetId || null,
        }
        if (isAdmin) {
          const parsedWeather = {
            weather_irrigation_enabled: weatherDraft.weather_irrigation_enabled,
            latitude: Number(weatherDraft.latitude),
            longitude: Number(weatherDraft.longitude),
            forecast_hours: Number(weatherDraft.forecast_hours),
            rain_probability_threshold: Number(weatherDraft.rain_probability_threshold),
            rain_amount_threshold: Number(weatherDraft.rain_amount_threshold),
            critical_soil_threshold: Number(weatherDraft.critical_soil_threshold),
            max_defer_minutes: Number(weatherDraft.max_defer_minutes),
            max_watering_seconds: Number(weatherDraft.max_watering_seconds),
          }
          const numericKeys = [
            'latitude',
            'longitude',
            'forecast_hours',
            'rain_probability_threshold',
            'rain_amount_threshold',
            'critical_soil_threshold',
            'max_defer_minutes',
            'max_watering_seconds',
          ] as const
          if (numericKeys.some((k) => !Number.isFinite(parsedWeather[k]) || weatherDraft[k].trim() === '')) {
            throw new Error('Vui lòng nhập số hợp lệ cho toàn bộ các thông số thời tiết.')
          }
          if (!Number.isInteger(parsedWeather.forecast_hours) || parsedWeather.forecast_hours < 1 || parsedWeather.forecast_hours > 24) {
            throw new Error('Khung giờ xét dự báo phải là số nguyên từ 1 đến 24 giờ.')
          }
          if (!Number.isInteger(parsedWeather.max_defer_minutes) || parsedWeather.max_defer_minutes < 1) {
            throw new Error('Thời gian hoãn tưới tối đa phải là số nguyên dương (phút).')
          }
          if (!Number.isInteger(parsedWeather.max_watering_seconds) || parsedWeather.max_watering_seconds < 1 || parsedWeather.max_watering_seconds > 3600) {
            throw new Error('Thời gian tưới tối đa mỗi phiên phải là số nguyên từ 1 đến 3600 giây.')
          }
          Object.assign(payload, parsedWeather)
        }
        await apiRequest(`/api/devices/${encodeURIComponent(data._id)}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        })
      } else if (isAsset) {
        await apiRequest(`/api/assets/${encodeURIComponent(data._id)}`, {
          method: 'PUT',
          body: JSON.stringify({
            name: name.trim(),
            type: type.trim(),
          }),
        })
      }
      if (onUpdated) onUpdated()
      setIsEditing(false)
      onClose()
    } catch (err: any) {
      setError(err.message || 'Lỗi khi cập nhật dữ liệu')
    } finally {
      setSubmitting(false)
    }
  }

  // Ẩn các trường kỹ thuật nội bộ hoặc null không cần thiết khi xem Thiết bị
  const ignoredForList = new Set([
    ...IGNORED_FIELDS,
    ...(isDevice ? Array.from(IGNORED_DEVICE_INTERNAL_FIELDS) : []),
    ...(isAsset ? ['layout'] : []),
    ...(kind === 'history' ? ['liters'] : []),
  ])
  const entries = Object.entries(data).filter(([key, val]) => {
    if (ignoredForList.has(key)) return false
    if (isDevice && (val === null || val === undefined || val === false) &&
        ['pumpStartedAt', 'weatherPendingCommandState', 'weatherDeferStartedAt', 'weatherWateringStartedAt', 'weatherCooldownUntil', 'weatherSafetyOffRequired'].includes(key)) {
      return false
    }
    return true
  })

  const viewLabel = (key: string): string => {
    if (key === 'name') return isDevice ? 'Tên thiết bị hiển thị' : 'Tên cây / Khu vực'
    if (key === 'type') return isDevice ? 'Phân loại thiết bị' : 'Loại cây / Mục đích'
    if (key === 'assetId') return 'Cây trồng / Khu vườn gắn kết'
    return FIELD_LABELS[key] || key
  }

  const effectiveAttrs = {
    ...DEFAULT_DEVICE_WEATHER_ATTRS,
    ...(data.attributes || {}),
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
      <Card className={`relative w-full ${isDevice ? 'max-w-2xl' : 'max-w-lg'} border-slate-200 bg-white shadow-2xl flex flex-col max-h-[90vh]`}>
        <Button
          variant="ghost"
          size="icon"
          onClick={onClose}
          aria-label="Đóng"
          className="absolute right-2.5 top-2.5 z-10 size-8 text-slate-500 hover:text-slate-900"
        >
          <X className="size-4" />
        </Button>
        <CardHeader className="border-b border-slate-100 pb-3 pr-12 flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base text-slate-900 font-semibold">
                {isDevice ? `Thiết bị: ${data.name || data._id}` : title}
              </CardTitle>
              {isDevice && (
                <p className="mt-0.5 text-xs font-mono text-slate-500">
                  MQTT ID: {data._id}
                </p>
              )}
            </div>
            {canEdit && (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-2.5 py-1">
                <span className="text-xs font-semibold text-emerald-900">
                  {isEditing ? 'Đang chỉnh sửa' : 'Chế độ chỉnh sửa'}
                </span>
                <Switch
                  checked={isEditing}
                  onCheckedChange={setIsEditing}
                  aria-label="Chế độ chỉnh sửa"
                />
              </div>
            )}
          </div>

          {/* Huy hiệu tóm tắt trạng thái trên Header Modal Thiết bị */}
          {isDevice && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              <Badge
                variant="default"
                className={
                  data.online
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white font-medium text-[11px]'
                    : 'bg-rose-500 hover:bg-rose-600 text-white font-medium text-[11px]'
                }
              >
                {data.online ? '● Trực tuyến' : '○ Ngoại tuyến'}
              </Badge>
              <Badge
                variant="outline"
                className={
                  effectiveAttrs.weather_irrigation_enabled
                    ? 'border-cyan-300 bg-cyan-50 text-cyan-800 text-[11px] font-medium'
                    : 'border-slate-300 bg-slate-50 text-slate-700 text-[11px] font-medium'
                }
              >
                {effectiveAttrs.weather_irrigation_enabled ? 'Tự động thời tiết (AUTO_WEATHER)' : 'Điều khiển thủ công (MANUAL)'}
              </Badge>
              {data.lastSeenAt && (
                <Badge variant="outline" className="border-slate-200 text-slate-600 text-[11px] font-normal bg-slate-50">
                  Hoạt động cuối: {new Date(data.lastSeenAt).toLocaleString('vi-VN')}
                </Badge>
              )}
            </div>
          )}
        </CardHeader>

        <CardContent className="overflow-y-auto p-4 sm:p-5 flex-1">
          {error && (
            <div className="mb-4 flex items-center gap-2 p-2.5 text-xs text-rose-700 bg-rose-50 rounded-lg border border-rose-200">
              <AlertTriangle className="size-4 shrink-0 text-rose-600" />
              <span>{error}</span>
            </div>
          )}

          {isEditing ? (
            <form onSubmit={handleSave} id="edit-form" className="space-y-5">
              {/* Khối 1: Thông tin định danh & Liên kết */}
              <div className="space-y-3">
                {isDevice && (
                  <div className="flex items-center gap-1.5 border-b border-slate-100 pb-1.5">
                    <Cpu className="size-4 text-emerald-600" />
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                      Thông tin chung của thiết bị
                    </h3>
                  </div>
                )}

                <div className={isDevice ? 'grid gap-3 sm:grid-cols-2' : 'space-y-3'}>
                  <div>
                    <Label htmlFor="edit-name" className="text-xs font-medium text-slate-700">
                      {isDevice ? 'Tên thiết bị hiển thị' : 'Tên cây / Khu vực'}
                    </Label>
                    <Input
                      id="edit-name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="text-slate-900 mt-1 bg-white"
                      required
                    />
                  </div>

                  <div>
                    <Label htmlFor="edit-type" className="text-xs font-medium text-slate-700">
                      {isDevice ? 'Phân loại thiết bị' : 'Loại cây / Mục đích'}
                    </Label>
                    {isDevice ? (
                      <Input
                        id="edit-type"
                        value={type}
                        onChange={(e) => setType(e.target.value)}
                        placeholder="vd: esp32, wokwi-sim..."
                        className="text-slate-900 mt-1 bg-white"
                      />
                    ) : (
                      <AssetTypeSelect
                        id="edit-type"
                        value={type}
                        onChange={setType}
                      />
                    )}
                  </div>

                  {isDevice && (
                    <div className="sm:col-span-2">
                      <Label htmlFor="edit-asset" className="text-xs font-medium text-slate-700">
                        Cây trồng / Khu vườn gắn kết
                      </Label>
                      <select
                        id="edit-asset"
                        value={assetId}
                        onChange={(e) => setAssetId(e.target.value)}
                        className="mt-1 flex h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-sm text-slate-900 outline-none focus:border-emerald-500"
                      >
                        <option value="">-- Chưa gán cây / khu vườn --</option>
                        {assets.map((a) => (
                          <option key={a._id} value={a._id}>
                            {a.name} ({assetTypeLabel(a.type)})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              </div>

              {/* Khối 2: Cấu hình tưới tự động theo dự báo thời tiết (chỉ dành cho Modal Device) */}
              {isDevice && (
                <div className="space-y-3 rounded-xl border border-cyan-100 bg-cyan-50/30 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cyan-100 pb-2">
                    <div className="flex items-center gap-1.5">
                      <CloudSun className="size-4 text-cyan-700" />
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-cyan-900">
                        Cấu hình tưới theo dự báo thời tiết
                      </h3>
                    </div>
                    {!isAdmin && (
                      <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                        <Lock className="size-3" /> Chỉ Admin mới được sửa thông số này
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                    <div>
                      <p className="text-xs font-semibold text-slate-900">
                        Kích hoạt tưới tự động theo thời tiết (AUTO_WEATHER)
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Khi tắt, thiết bị hoạt động ở chế độ điều khiển thủ công (MANUAL)
                      </p>
                    </div>
                    <Switch
                      checked={weatherDraft.weather_irrigation_enabled}
                      disabled={!isAdmin || submitting}
                      onCheckedChange={(checked) =>
                        setWeatherDraft((prev) => ({ ...prev, weather_irrigation_enabled: checked }))
                      }
                      aria-label="Bật tắt tưới tự động theo thời tiết"
                    />
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="edit-lat" className="text-xs font-medium text-slate-700">
                        Vĩ độ khu vực (Latitude: -90 đến 90)
                      </Label>
                      <Input
                        id="edit-lat"
                        type="number"
                        step="0.000001"
                        min={-90}
                        max={90}
                        disabled={!isAdmin || submitting}
                        value={weatherDraft.latitude}
                        onChange={(e) => setWeatherDraft((prev) => ({ ...prev, latitude: e.target.value }))}
                        className="mt-1 bg-white text-slate-900"
                      />
                    </div>

                    <div>
                      <Label htmlFor="edit-lon" className="text-xs font-medium text-slate-700">
                        Kinh độ khu vực (Longitude: -180 đến 180)
                      </Label>
                      <Input
                        id="edit-lon"
                        type="number"
                        step="0.000001"
                        min={-180}
                        max={180}
                        disabled={!isAdmin || submitting}
                        value={weatherDraft.longitude}
                        onChange={(e) => setWeatherDraft((prev) => ({ ...prev, longitude: e.target.value }))}
                        className="mt-1 bg-white text-slate-900"
                      />
                    </div>

                    <div>
                      <Label htmlFor="edit-forecast-hours" className="text-xs font-medium text-slate-700">
                        Khung giờ xét dự báo (1 – 24 giờ)
                      </Label>
                      <Input
                        id="edit-forecast-hours"
                        type="number"
                        step="1"
                        min={1}
                        max={24}
                        disabled={!isAdmin || submitting}
                        value={weatherDraft.forecast_hours}
                        onChange={(e) => setWeatherDraft((prev) => ({ ...prev, forecast_hours: e.target.value }))}
                        className="mt-1 bg-white text-slate-900"
                      />
                    </div>

                    <div>
                      <Label htmlFor="edit-rain-prob" className="text-xs font-medium text-slate-700">
                        Ngưỡng xác suất mưa hoãn tưới (0 – 100%)
                      </Label>
                      <Input
                        id="edit-rain-prob"
                        type="number"
                        step="1"
                        min={0}
                        max={100}
                        disabled={!isAdmin || submitting}
                        value={weatherDraft.rain_probability_threshold}
                        onChange={(e) =>
                          setWeatherDraft((prev) => ({ ...prev, rain_probability_threshold: e.target.value }))
                        }
                        className="mt-1 bg-white text-slate-900"
                      />
                    </div>

                    <div>
                      <Label htmlFor="edit-rain-amount" className="text-xs font-medium text-slate-700">
                        Ngưỡng lượng mưa hoãn tưới (mm)
                      </Label>
                      <Input
                        id="edit-rain-amount"
                        type="number"
                        step="0.1"
                        min={0}
                        max={500}
                        disabled={!isAdmin || submitting}
                        value={weatherDraft.rain_amount_threshold}
                        onChange={(e) =>
                          setWeatherDraft((prev) => ({ ...prev, rain_amount_threshold: e.target.value }))
                        }
                        className="mt-1 bg-white text-slate-900"
                      />
                    </div>

                    <div>
                      <Label htmlFor="edit-critical-soil" className="text-xs font-medium text-slate-700">
                        Ngưỡng đất cực khô khẩn cấp (%)
                      </Label>
                      <Input
                        id="edit-critical-soil"
                        type="number"
                        step="1"
                        min={0}
                        max={100}
                        disabled={!isAdmin || submitting}
                        value={weatherDraft.critical_soil_threshold}
                        onChange={(e) =>
                          setWeatherDraft((prev) => ({ ...prev, critical_soil_threshold: e.target.value }))
                        }
                        className="mt-1 bg-white text-slate-900"
                      />
                    </div>

                    <div>
                      <Label htmlFor="edit-max-defer" className="text-xs font-medium text-slate-700">
                        Thời gian hoãn tưới tối đa (phút)
                      </Label>
                      <Input
                        id="edit-max-defer"
                        type="number"
                        step="1"
                        min={1}
                        max={10080}
                        disabled={!isAdmin || submitting}
                        value={weatherDraft.max_defer_minutes}
                        onChange={(e) =>
                          setWeatherDraft((prev) => ({ ...prev, max_defer_minutes: e.target.value }))
                        }
                        className="mt-1 bg-white text-slate-900"
                      />
                    </div>

                    <div>
                      <Label htmlFor="edit-max-watering" className="text-xs font-medium text-slate-700">
                        Thời gian tưới tối đa mỗi phiên (giây)
                      </Label>
                      <Input
                        id="edit-max-watering"
                        type="number"
                        step="1"
                        min={1}
                        max={3600}
                        disabled={!isAdmin || submitting}
                        value={weatherDraft.max_watering_seconds}
                        onChange={(e) =>
                          setWeatherDraft((prev) => ({ ...prev, max_watering_seconds: e.target.value }))
                        }
                        className="mt-1 bg-white text-slate-900"
                      />
                    </div>
                  </div>
                </div>
              )}
            </form>
          ) : isDevice ? (
            <div className="space-y-4">
              {/* Khối xem 1: Thông tin vận hành thiết bị */}
              <div className="space-y-2.5">
                <div className="flex items-center gap-1.5 border-b border-slate-100 pb-1.5">
                  <Cpu className="size-4 text-emerald-600" />
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                    Thông tin thiết bị & Vận hành
                  </h3>
                </div>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {entries.map(([key, val]) => (
                    <div key={key} className="rounded-lg border border-slate-200/80 bg-slate-50/70 px-3 py-2">
                      <p className="text-[11px] font-medium text-slate-500">{viewLabel(key)}</p>
                      <p className="mt-0.5 text-xs font-semibold text-slate-900 break-words">
                        {formatValue(key, val)}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Khối xem 2: Thông số cấu hình tưới theo thời tiết */}
              <div className="space-y-2.5 rounded-xl border border-cyan-100 bg-cyan-50/25 p-3.5">
                <div className="flex items-center justify-between gap-2 border-b border-cyan-100 pb-1.5">
                  <div className="flex items-center gap-1.5">
                    <CloudSun className="size-4 text-cyan-700" />
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-cyan-900">
                      Thông số tưới theo dự báo thời tiết
                    </h3>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                    <MapPin className="size-3 text-cyan-600" />
                    {effectiveAttrs.latitude}, {effectiveAttrs.longitude}
                  </span>
                </div>
                <div className="grid gap-2 sm:grid-cols-2 text-xs">
                  <div className="rounded-lg border border-white bg-white px-3 py-2 shadow-2xs">
                    <p className="text-[11px] text-slate-500">{FIELD_LABELS.weather_irrigation_enabled}</p>
                    <p className="mt-0.5 font-semibold text-slate-900">
                      {effectiveAttrs.weather_irrigation_enabled ? 'Bật (AUTO_WEATHER)' : 'Tắt (MANUAL)'}
                    </p>
                  </div>
                  <div className="rounded-lg border border-white bg-white px-3 py-2 shadow-2xs">
                    <p className="text-[11px] text-slate-500">{FIELD_LABELS.forecast_hours}</p>
                    <p className="mt-0.5 font-semibold text-slate-900">{effectiveAttrs.forecast_hours} giờ tới</p>
                  </div>
                  <div className="rounded-lg border border-white bg-white px-3 py-2 shadow-2xs">
                    <p className="text-[11px] text-slate-500">{FIELD_LABELS.rain_probability_threshold}</p>
                    <p className="mt-0.5 font-semibold text-slate-900">{effectiveAttrs.rain_probability_threshold}%</p>
                  </div>
                  <div className="rounded-lg border border-white bg-white px-3 py-2 shadow-2xs">
                    <p className="text-[11px] text-slate-500">{FIELD_LABELS.rain_amount_threshold}</p>
                    <p className="mt-0.5 font-semibold text-slate-900">{effectiveAttrs.rain_amount_threshold} mm</p>
                  </div>
                  <div className="rounded-lg border border-white bg-white px-3 py-2 shadow-2xs">
                    <p className="text-[11px] text-slate-500">{FIELD_LABELS.critical_soil_threshold}</p>
                    <p className="mt-0.5 font-semibold text-slate-900">{effectiveAttrs.critical_soil_threshold}%</p>
                  </div>
                  <div className="rounded-lg border border-white bg-white px-3 py-2 shadow-2xs">
                    <p className="text-[11px] text-slate-500">{FIELD_LABELS.max_defer_minutes}</p>
                    <p className="mt-0.5 font-semibold text-slate-900">{effectiveAttrs.max_defer_minutes} phút</p>
                  </div>
                  <div className="rounded-lg border border-white bg-white px-3 py-2 shadow-2xs sm:col-span-2">
                    <p className="text-[11px] text-slate-500">{FIELD_LABELS.max_watering_seconds}</p>
                    <p className="mt-0.5 font-semibold text-slate-900">
                      {effectiveAttrs.max_watering_seconds} giây ({effectiveAttrs.max_watering_seconds * 1000} ms)
                    </p>
                  </div>
                </div>
              </div>
            </div>
          ) : canEdit ? (
            <div className="flex flex-col gap-3.5">
              {entries.map(([key, val]) => (
                <div key={key}>
                  <Label htmlFor={`view-${key}`}>{viewLabel(key)}</Label>
                  <Input
                    id={`view-${key}`}
                    readOnly
                    value={formatValue(key, val)}
                    className="text-black mt-1 bg-slate-50 cursor-default focus-visible:ring-0"
                  />
                </div>
              ))}
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {entries.map(([key, val]) => (
                <div
                  key={key}
                  className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 border-b border-slate-100 pb-2.5 text-xs"
                >
                  <div className="flex flex-col">
                    <span className="font-semibold text-slate-900">
                      {FIELD_LABELS[key] || key}
                    </span>
                  </div>
                  <span className="font-medium text-black break-all text-left sm:text-right bg-slate-50 px-2.5 py-1 rounded border border-slate-200/80 max-w-full">
                    {formatValue(key, val)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>

        <div className="border-t border-slate-100 p-3 flex justify-end gap-2 bg-slate-50 rounded-b-xl">
          {isEditing ? (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setName(data.name || '')
                  setType(isAsset ? resolveAssetVariant(data.type) : data.type || '')
                  setAssetId(resolveInitialAssetId(data.assetId))
                  setWeatherDraft(resolveInitialWeatherDraft(data.attributes))
                  setIsEditing(false)
                  setError('')
                }}
                disabled={submitting}
                className="border-slate-300 bg-white text-black hover:bg-slate-100 text-xs font-semibold px-4"
              >
                Hủy
              </Button>
              <Button
                type="submit"
                form="edit-form"
                disabled={submitting}
                className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold px-4"
              >
                {submitting ? 'Đang lưu...' : 'Lưu thay đổi'}
              </Button>
            </>
          ) : (
            <Button
              variant="default"
              onClick={onClose}
              className="border border-slate-300 bg-slate-200 hover:bg-slate-300 text-black text-xs font-semibold px-5"
            >
              Đóng
            </Button>
          )}
        </div>
      </Card>
    </div>
  )
}

export default function Page() {
  const router = useRouter()
  const [view, setView] = useState<View>('dashboard')
  const [open, setOpen] = useState(true)
  const [pumpOn, setPumpOn] = useState(false)
  const [authChecked, setAuthChecked] = useState(false)
  const [addModalKind, setAddModalKind] = useState<'assets' | 'sensors' | null>(null)
  const [detailModalData, setDetailModalData] = useState<{
    data: any
    title: string
    kind?: 'sensors' | 'assets' | 'history' | 'telemetry'
  } | null>(null)
  const [user, setUser] = useState<any>(null)

  // Quản lý người dùng & phân quyền
  const [usersList, setUsersList] = useState<UserItem[]>([])
  const [usersLoading, setUsersLoading] = useState<boolean>(false)
  const [patchingUserId, setPatchingUserId] = useState<string | null>(null)
  const [userActionMsg, setUserActionMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [notifications, setNotifications] = useState<NotificationItem[]>([])
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const [notificationsLoading, setNotificationsLoading] = useState(false)
  const notificationsRef = useRef<HTMLDivElement>(null)

  // Data states
  const [devices, setDevices] = useState<DeviceItem[]>([])
  const [telemetryByDevice, setTelemetryByDevice] = useState<
    Record<string, GreenhouseTelemetry>
  >({})
  const [pumpStatesByDevice, setPumpStatesByDevice] = useState<
    Record<string, boolean>
  >({})
  const [pendingPumpCommands, setPendingPumpCommands] = useState<
    Record<string, 'ON' | 'OFF'>
  >({})
  const pendingPumpCommandsRef = useRef<Record<string, 'ON' | 'OFF'>>({})
  const [weatherRefreshSignal, setWeatherRefreshSignal] = useState(0)
  const [wateringEvents, setWateringEvents] = useState<WateringEventItem[]>([])
  const [assets, setAssets] = useState<AssetItem[]>([])
  const [telemetryLogs, setTelemetryLogs] = useState<any[]>([])
  const [telemetryLogsLoading, setTelemetryLogsLoading] = useState<boolean>(false)
  const [selectedTelemetryDevId, setSelectedTelemetryDevId] = useState<string>('all')
  const [selectedDashboardAssetId, setSelectedDashboardAssetId] = useState<string>('')
  const selectedDashboardAssetIdRef = useRef<string>(selectedDashboardAssetId)
  const devicesRef = useRef<DeviceItem[]>(devices)
  const [pumpStartedAtByDevice, setPumpStartedAtByDevice] = useState<
    Record<string, string | null>
  >({})

  // Settings view states (cấu hình Attribute ngưỡng cảnh báo & an toàn)
  // Nhiệt độ: 10°C – 40°C
  const [settingTempMin, setSettingTempMin] = useState<number>(18)
  const [settingTempMax, setSettingTempMax] = useState<number>(35)
  // Độ ẩm không khí: 25% – 85%
  const [settingHumidityMin, setSettingHumidityMin] = useState<number>(40)
  const [settingHumidityMax, setSettingHumidityMax] = useState<number>(75)
  // Độ ẩm đất: 25% – 85%
  const [settingSoilMin, setSettingSoilMin] = useState<number>(30)
  const [settingSoilMax, setSettingSoilMax] = useState<number>(70)
  // Mực nước bể chứa: 10% – 100%
  const [settingWaterMin, setSettingWaterMin] = useState<number>(20)
  const [settingWaterMax, setSettingWaterMax] = useState<number>(95)
  const [savingSettings, setSavingSettings] = useState<boolean>(false)
  const [settingsSaveMsg, setSettingsSaveMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  const clampPair = (
    rawMin: number | undefined,
    rawMax: number | undefined,
    defaultMin: number,
    defaultMax: number,
    minLimit: number,
    maxLimit: number,
  ): [number, number] => {
    const validMin = Number.isFinite(rawMin) ? Number(rawMin) : defaultMin
    const validMax = Number.isFinite(rawMax) ? Number(rawMax) : defaultMax
    const boundedMin = Math.max(minLimit, Math.min(maxLimit, validMin))
    const boundedMax = Math.max(boundedMin, Math.min(maxLimit, validMax))
    return [boundedMin, boundedMax]
  }

  useEffect(() => {
    selectedDashboardAssetIdRef.current = selectedDashboardAssetId
  }, [selectedDashboardAssetId])

  useEffect(() => {
    devicesRef.current = devices
  }, [devices])

  // Nạp dữ liệu Attribute ban đầu từ bất kỳ thiết bị nào có cấu hình
  // (chỉ chạy lại khi giá trị attribute thay đổi, không chạy khi trạng thái online cập nhật real-time)
  const attributeSourceKey = useMemo(() => {
    const devWithAttr = devices.find(
      (d) =>
        d.attributes &&
        (typeof d.attributes.safe_min_soil_humidity === 'number' ||
          typeof d.attributes.safe_min_water_level === 'number' ||
          typeof d.attributes.safe_min_temperature === 'number' ||
          typeof d.attributes.safe_min_humidity === 'number')
    )
    const attr = devWithAttr?.attributes
    return attr
      ? [
          attr.safe_min_temperature,
          attr.safe_max_temperature,
          attr.safe_min_humidity,
          attr.safe_max_humidity,
          attr.safe_min_soil_humidity,
          attr.safe_max_soil_humidity,
          attr.safe_min_water_level,
          attr.safe_max_water_level,
        ].join('|')
      : ''
  }, [devices])

  useEffect(() => {
    if (!attributeSourceKey) return
    const [tempMin, tempMax, humMin, humMax, soilMin, soilMax, waterMin, waterMax] = attributeSourceKey
      .split('|')
      .map((v) => (v === '' ? NaN : Number(v)))

    const [cTempMin, cTempMax] = clampPair(tempMin, tempMax, 18, 35, 10, 40)
    const [cHumMin, cHumMax] = clampPair(humMin, humMax, 40, 75, 25, 85)
    const [cSoilMin, cSoilMax] = clampPair(soilMin, soilMax, 30, 70, 25, 85)
    const [cWaterMin, cWaterMax] = clampPair(waterMin, waterMax, 20, 95, 10, 100)

    setSettingTempMin(cTempMin)
    setSettingTempMax(cTempMax)
    setSettingHumidityMin(cHumMin)
    setSettingHumidityMax(cHumMax)
    setSettingSoilMin(cSoilMin)
    setSettingSoilMax(cSoilMax)
    setSettingWaterMin(cWaterMin)
    setSettingWaterMax(cWaterMax)
  }, [attributeSourceKey])

  // Lưu cấu hình Attribute cho toàn bộ attribute/device vào DB (Chỉ Admin)
  const handleSaveAttributes = async () => {
    if (!user || user.role !== 'admin') {
      setSettingsSaveMsg({
        type: 'error',
        text: 'Chỉ Quản trị viên (Admin) mới được phép cấu hình các ngưỡng an toàn và cảnh báo!',
      })
      return
    }

    setSavingSettings(true)
    setSettingsSaveMsg(null)
    try {
      const [cTempMin, cTempMax] = clampPair(settingTempMin, settingTempMax, 18, 35, 10, 40)
      const [cHumMin, cHumMax] = clampPair(settingHumidityMin, settingHumidityMax, 40, 75, 25, 85)
      const [cSoilMin, cSoilMax] = clampPair(settingSoilMin, settingSoilMax, 30, 70, 25, 85)
      const [cWaterMin, cWaterMax] = clampPair(settingWaterMin, settingWaterMax, 20, 95, 10, 100)

      setSettingTempMin(cTempMin)
      setSettingTempMax(cTempMax)
      setSettingHumidityMin(cHumMin)
      setSettingHumidityMax(cHumMax)
      setSettingSoilMin(cSoilMin)
      setSettingSoilMax(cSoilMax)
      setSettingWaterMin(cWaterMin)
      setSettingWaterMax(cWaterMax)

      const payload = {
        safe_min_temperature: cTempMin,
        safe_max_temperature: cTempMax,
        safe_min_humidity: cHumMin,
        safe_max_humidity: cHumMax,
        safe_min_soil_humidity: cSoilMin,
        safe_max_soil_humidity: cSoilMax,
        safe_min_water_level: cWaterMin,
        safe_max_water_level: cWaterMax,
      }

      // 1. Thử gửi tới API cập nhật toàn bộ: PUT /api/devices/attributes/all
      let bulkSaved = false
      try {
        await apiRequest('/api/devices/attributes/all', {
          method: 'PUT',
          body: JSON.stringify(payload),
        })
        bulkSaved = true
      } catch {
        bulkSaved = false
      }

      // 2. Nếu bulk chưa xong hoặc fallback: cập nhật cho từng thiết bị
      let savedDevices = bulkSaved ? devices.length : 0
      if (!bulkSaved && devices.length > 0) {
        const results = await Promise.all(
          devices.map((d) =>
            apiRequest(`/api/devices/${encodeURIComponent(d._id)}/attributes`, {
              method: 'PUT',
              body: JSON.stringify(payload),
            }).then(() => true).catch(async () => {
              return await apiRequest(`/api/devices/${encodeURIComponent(d._id)}`, {
                method: 'PUT',
                body: JSON.stringify(payload),
              }).then(() => true).catch(() => false)
            })
          )
        )
        savedDevices = results.filter(Boolean).length
      }

      if (!bulkSaved && savedDevices === 0) {
        throw new Error('Không lưu được cấu hình. Vui lòng kiểm tra đăng nhập/quyền admin và backend.')
      }
      if (!bulkSaved && savedDevices < devices.length) {
        throw new Error(`Chỉ lưu được ${savedDevices}/${devices.length} thiết bị. Vui lòng thử lại.`)
      }

      // 3. Cập nhật state devices để Dashboard nhận tức thì cho toàn bộ thiết bị
      setDevices((prev) =>
        prev.map((d) => ({
          ...d,
          attributes: { ...d.attributes, ...payload },
        }))
      )

      setSettingsSaveMsg({
        type: 'success',
        text: 'Đã lưu và áp dụng cấu hình ngưỡng an toàn cho toàn bộ thiết bị và cây trồng trong hệ thống!',
      })
      setTimeout(() => setSettingsSaveMsg(null), 4000)
    } catch (err: any) {
      console.error('Lỗi lưu Attribute:', err)
      setSettingsSaveMsg({ type: 'error', text: err.message || 'Lỗi khi lưu cấu hình vào cơ sở dữ liệu' })
    } finally {
      setSavingSettings(false)
    }
  }

  const [telemetryHistory, setTelemetryHistory] = useState<any[]>([])
  const [telemetryRecordLimit, setTelemetryRecordLimit] = useState(100)
  const telemetryRecordLimitRef = useRef(100)
  const [loading, setLoading] = useState(false)
  const [latestTelemetry, setLatestTelemetry] = useState<{
    temperature: number | null
    humidity: number | null
    soil_humidity: number | null
    water_level: number | null
  }>({
    temperature: null,
    humidity: null,
    soil_humidity: null,
    water_level: null,
  })

  useEffect(() => {
    let cancelled = false

    const checkAuthentication = async () => {
      try {
        const response = await apiRequest<{ user?: any }>(
          '/api/auth/me',
        )
        if (cancelled) return

        if (!response?.user) {
          router.replace('/login')
          return
        }

        setUser(response.user)
        setAuthChecked(true)
      } catch {
        if (cancelled) return
        localStorage.removeItem('auth_token')
        router.replace('/login')
      }
    }

    void checkAuthentication()
    return () => {
      cancelled = true
    }
  }, [router])

  // Định dạng thời gian trôi qua (hh:mm:ss hoặc mm:ss)


  const [historyLoading, setHistoryLoading] = useState<boolean>(false)

  // Hàm tải lại toàn bộ lịch sử tưới nước từ Backend (không lọc theo cây)
  const refreshWateringHistory = async (targetAssets?: AssetItem[]) => {
    setHistoryLoading(true)
    try {
      const assetSource = targetAssets || assets
      let list = await apiRequest<WateringEventItem[]>('/api/assets/watering-history').catch(async () => {
        return await apiRequest<WateringEventItem[]>('/api/assets/all/watering-history').catch(() => [])
      })
      if (!Array.isArray(list) || list.length === 0) {
        const allHistories: WateringEventItem[] = []
        for (const ast of assetSource) {
          const sub = await apiRequest<WateringEventItem[]>(`/api/assets/${ast._id}/watering-history`).catch(() => [])
          if (Array.isArray(sub)) allHistories.push(...sub)
        }
        list = allHistories
      }
      if (Array.isArray(list)) {
        const formatted = list.map((item) => {
          const linkedDev = devices.find((d) => d._id === item.deviceId)
          const linkedAsset = assetSource.find((a) => a._id === (item.assetId || (typeof linkedDev?.assetId === 'object' ? (linkedDev?.assetId as any)?._id : linkedDev?.assetId)))
          return {
            ...item,
            assetName: item.assetName || (typeof item.assetId === 'object' && item.assetId !== null ? (item.assetId as any).name : null) || linkedAsset?.name || 'Cây số 1',
          }
        })
        formatted.sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime())
        setWateringEvents(formatted)
      }
    } catch (err) {
      console.error('Lỗi tải lại lịch sử tưới:', err)
    } finally {
      setHistoryLoading(false)
    }
  }

  // Hàm tải dữ liệu Telemetry cho view Lịch sử nhận dữ liệu
  const fetchTelemetryLogs = async (devId: string, currentDevs?: DeviceItem[]) => {
    setTelemetryLogsLoading(true)
    try {
      const devSource = currentDevs || devices
      if (devId && devId !== 'all') {
        const data = await apiRequest<any[]>(`/api/devices/${devId}/telemetry?limit=500`).catch(() => [])
        setTelemetryLogs(Array.isArray(data) ? data : [])
      } else {
        if (devSource.length > 0) {
          const all: any[] = []
          for (const d of devSource) {
            const list = await apiRequest<any[]>(`/api/devices/${d._id}/telemetry?limit=200`).catch(() => [])
            if (Array.isArray(list)) all.push(...list)
          }
          all.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
          setTelemetryLogs(all)
        } else {
          setTelemetryLogs([])
        }
      }
    } catch (err) {
      console.error('Lỗi nạp lịch sử telemetry:', err)
    } finally {
      setTelemetryLogsLoading(false)
    }
  }

  // Hàm cập nhật telemetry theo Asset (quan hệ device - asset là 1 - 1)
  const loadTelemetryForAsset = async (
    targetAssetId: string,
    currentDevices?: DeviceItem[],
    limit = telemetryRecordLimitRef.current,
  ) => {
    if (!targetAssetId) {
      setLatestTelemetry({
        temperature: null,
        humidity: null,
        soil_humidity: null,
        water_level: null,
      })
      setTelemetryHistory([])
      return
    }

    const devSource = currentDevices || devicesRef.current || devices
    // Quan hệ device - asset là 1 - 1: query device tương ứng với assetId
    const matchedDev = devSource.find((d) => {
      const dAssetId = typeof d.assetId === 'object' && d.assetId !== null ? (d.assetId as any)._id : d.assetId
      return String(dAssetId) === String(targetAssetId)
    })

    if (!matchedDev) {
      // Cây này chưa được gán thiết bị nào -> hiển thị placeholder "--"
      setLatestTelemetry({
        temperature: null,
        humidity: null,
        soil_humidity: null,
        water_level: null,
      })
      setTelemetryHistory([])
      setPumpOn(false)
      return
    }

    // Có thiết bị tương ứng (1 - 1) -> đồng bộ trạng thái bơm và thời điểm bắt đầu của cây này
    const isMatchedPumpOn =
      pumpStatesByDevice[matchedDev._id] !== undefined
        ? Boolean(pumpStatesByDevice[matchedDev._id])
        : matchedDev.pumpState === 'ON'
    setPumpOn(isMatchedPumpOn)
    if (matchedDev.pumpStartedAt && !pumpStartedAtByDevice[matchedDev._id]) {
      setPumpStartedAtByDevice((prev) => ({
        ...prev,
        [matchedDev._id]: matchedDev.pumpStartedAt ?? null,
      }))
    }

    try {
      const telem = await apiRequest<any[]>(
        `/api/devices/${matchedDev._id}/telemetry?limit=${limit}`,
      ).catch(() => [])
      if (telem && telem.length > 0) {
        const latest = telem[0]
        setLatestTelemetry({
          temperature: latest.temperature ?? null,
          humidity: latest.humidity ?? null,
          soil_humidity: latest.soil_humidity ?? null,
          water_level: latest.water_level ?? null,
        })
        const chartData = telem
          .slice()
          .reverse()
          .map((item) => ({
            time: new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
            temp: item.temperature,
            humidity: item.humidity,
            soil: item.soil_humidity,
            water: item.water_level,
          }))
        setTelemetryHistory(chartData)

      } else {
        // Thiết bị chưa có bản ghi telemetry nào -> placeholder "--"
        setLatestTelemetry({
          temperature: null,
          humidity: null,
          soil_humidity: null,
          water_level: null,
        })
        setTelemetryHistory([])
      }
    } catch (err) {
      console.error('Lỗi nạp telemetry cho cây:', err)
      setLatestTelemetry({
        temperature: null,
        humidity: null,
        soil_humidity: null,
        water_level: null,
      })
      setTelemetryHistory([])
    }
  }

  // Hàm tải danh sách người dùng cho tab Quản lý người dùng
  const fetchUsers = async () => {
    setUsersLoading(true)
    try {
      const data = await apiRequest<UserItem[]>('/api/users').catch(() => [])
      setUsersList(Array.isArray(data) ? data : [])
    } catch (err: any) {
      console.error('Lỗi tải danh sách người dùng:', err)
    } finally {
      setUsersLoading(false)
    }
  }

  // Hàm cấp / thu hồi quyền bật máy bơm (patch field turnOnPump trong User)
  const fetchNotifications = async () => {
    if (!user) {
      setNotifications([])
      return
    }
    setNotificationsLoading(true)
    try {
      const data = await apiRequest<NotificationItem[]>('/api/notifications?limit=50')
      setNotifications(Array.isArray(data) ? data : [])
    } catch (err) {
      console.error('Lỗi tải thông báo:', err)
    } finally {
      setNotificationsLoading(false)
    }
  }

  const markNotificationRead = async (id: string) => {
    try {
      await apiRequest(`/api/notifications/${encodeURIComponent(id)}/read`, { method: 'PATCH' })
      setNotifications((prev) => prev.map((item) => item._id === id ? { ...item, read: true } : item))
    } catch (err) {
      console.error('Lỗi đánh dấu thông báo đã đọc:', err)
    }
  }

  const markAllNotificationsRead = async () => {
    try {
      await apiRequest('/api/notifications/read-all', { method: 'PATCH' })
      setNotifications((prev) => prev.map((item) => ({ ...item, read: true })))
    } catch (err) {
      console.error('Lỗi đánh dấu tất cả thông báo:', err)
    }
  }

  const unreadNotificationCount = notifications.filter((item) => !item.read).length

  useEffect(() => {
    if (!user) {
      setNotifications([])
      return
    }
    fetchNotifications()
    const interval = window.setInterval(fetchNotifications, 15000)
    return () => window.clearInterval(interval)
  }, [user?.id])

  useEffect(() => {
    if (!notificationsOpen) return
    const handlePointerDown = (event: MouseEvent) => {
      if (notificationsRef.current && !notificationsRef.current.contains(event.target as Node)) {
        setNotificationsOpen(false)
      }
    }
    document.addEventListener('mousedown', handlePointerDown)
    return () => document.removeEventListener('mousedown', handlePointerDown)
  }, [notificationsOpen])

  const handleToggleUserPumpPermission = async (targetUser: UserItem, nextState: boolean) => {
    const isCurrentUserAdmin = Boolean(
      user && user.role === 'admin'
    )
    if (!isCurrentUserAdmin) {
      setUserActionMsg({
        type: 'error',
        text: 'Chỉ tài khoản Quản trị viên (Admin) mới có quyền phân quyền cấp / thu hồi máy bơm!',
      })
      setTimeout(() => setUserActionMsg(null), 4000)
      return
    }

    const isTargetAdmin = targetUser.role === 'admin'
    if (isTargetAdmin) {
      setUserActionMsg({
        type: 'error',
        text: 'Không thể cấp hoặc thu hồi quyền của chính tài khoản Quản trị viên (Admin)!',
      })
      setTimeout(() => setUserActionMsg(null), 3000)
      return
    }

    setPatchingUserId(targetUser._id)
    setUserActionMsg(null)

    // Optimistic UI update:
    // - Nếu cấp quyền (true): Chỉ user này có quyền, toàn bộ các user khác bị thu hồi
    // - Nếu thu hồi quyền (false): User này mất quyền, quyền chuyển về cho tài khoản Admin
    setUsersList((prev) =>
      prev.map((u) => {
        if (nextState) {
          return { ...u, turnOnPump: u._id === targetUser._id }
        } else {
          if (u._id === targetUser._id) return { ...u, turnOnPump: false }
          if (u.role === 'admin') return { ...u, turnOnPump: true }
          return u
        }
      })
    )

    try {
      const res = await apiRequest<{ message?: string; user?: UserItem }>(
        `/api/users/${targetUser._id}/turnOnPump`,
        {
          method: 'PATCH',
          body: JSON.stringify({ turnOnPump: nextState }),
        }
      )

      // Đồng bộ lại danh sách users thực tế từ backend
      await fetchUsers()

      // Đồng bộ lại tài khoản hiện tại
      const me = await apiRequest('/api/auth/me').catch(() => null)
      if (me?.user) setUser(me.user)

      const actionText = nextState ? 'Cấp quyền bật máy bơm' : 'Thu hồi quyền bật máy bơm'
      setUserActionMsg({
        type: 'success',
        text: res.message || `${actionText} cho tài khoản "${targetUser.username}" thành công!`,
      })
      setTimeout(() => setUserActionMsg(null), 4000)
    } catch (err: any) {
      console.error('Lỗi cập nhật quyền turnOnPump:', err)
      // Rollback bằng cách fetch lại dữ liệu thực tế từ backend
      await fetchUsers()
      const me = await apiRequest('/api/auth/me').catch(() => null)
      if (me?.user) setUser(me.user)

      setUserActionMsg({
        type: 'error',
        text: err.message || 'Không thể cập nhật quyền người dùng',
      })
      setTimeout(() => setUserActionMsg(null), 5000)
    } finally {
      setPatchingUserId(null)
    }
  }

  // Tải dữ liệu ban đầu
  const fetchData = async () => {
    setLoading(true)
    try {
      // 1. Lấy danh sách thiết bị
      const devList = await apiRequest<DeviceItem[]>('/api/devices').catch(() => [])
      setDevices(devList)
      setPumpStatesByDevice((prev) => ({
        ...prev,
        ...Object.fromEntries(
          devList.map((device) => [device._id, device.pumpState === 'ON']),
        ),
      }))
      setPumpStartedAtByDevice((prev) => ({
        ...prev,
        ...Object.fromEntries(
          devList.map((device) => [device._id, device.pumpStartedAt ?? null]),
        ),
      }))

      const telemetryEntries = await Promise.all(
        devList.map(async (device) => {
          const detail = await apiRequest<{
            latestTelemetry?: RawTelemetry | null
          }>(
            `/api/devices/${encodeURIComponent(device._id)}`,
          ).catch(() => null)
          const snapshot = normalizeTelemetry(detail?.latestTelemetry)
          return snapshot ? ([device._id, snapshot] as const) : null
        }),
      )
      setTelemetryByDevice((prev) => {
        const next = { ...prev }
        for (const entry of telemetryEntries) {
          if (entry) next[entry[0]] = entry[1]
        }
        return next
      })

      // 2. Lấy danh sách Assets (Cây / Khu vườn)
      const assetList = await apiRequest<AssetItem[]>('/api/assets').catch(() => [])
      setAssets(assetList)

      // Thiết lập cây được chọn mặc định nếu chưa có
      let currentAssetId = selectedDashboardAssetId
      if (!currentAssetId && assetList.length > 0) {
        currentAssetId = assetList[0]._id
        setSelectedDashboardAssetId(currentAssetId)
      }

      // Nạp telemetry cho cây được chọn (query device tương ứng)
      if (currentAssetId) {
        await loadTelemetryForAsset(currentAssetId, devList)
      }

      // 3. Lịch sử tưới
      await refreshWateringHistory(assetList)

      // 4. Lịch sử Telemetry
      await fetchTelemetryLogs('all', devList)

      // 5. Lấy thông tin user hiện tại nếu có token
      const me = await apiRequest('/api/auth/me').catch(() => null)
      if (me?.user) setUser(me.user)

      // 6. Nạp danh sách người dùng cho tab Quản lý người dùng (chỉ admin)
      if ((me?.user ?? user)?.role === 'admin') {
        await fetchUsers()
      }
    } catch (err) {
      console.error('Lỗi nạp dữ liệu:', err)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!authChecked) return
    fetchData()
  }, [authChecked])

  // Tự động tải danh sách người dùng mỗi khi người dùng chuyển sang tab Quản lý người dùng
  // Chỉ admin được vào tab này; tài khoản thường bị chuyển về Dashboard
  useEffect(() => {
    if (!authChecked || view !== 'users') return
    if (user?.role !== 'admin') {
      setView('dashboard')
      return
    }
    fetchUsers()
  }, [authChecked, view, user?.role])

  // Xử lý message WebSocket (được gán lại mỗi lần render để luôn dùng state mới nhất)
  const wsRef = useRef<WebSocket | null>(null)
  const wsMessageHandlerRef = useRef<(event: MessageEvent) => void>(() => { })
  wsMessageHandlerRef.current = (event: MessageEvent) => {
        try {
          const msg = JSON.parse(event.data)
          if (msg.type === 'DEVICE_STATUS' && msg.deviceId) {
            // Trạng thái online/offline của ESP32 cập nhật real-time
            const online = Boolean(msg.data?.online)
            const lastSeenAt = msg.data?.lastSeenAt ?? undefined
            const known = devicesRef.current.some((d) => d._id === msg.deviceId)
            if (known) {
              setDevices((prev) =>
                prev.map((d) =>
                  d._id === msg.deviceId
                    ? { ...d, online, lastSeenAt: lastSeenAt ?? d.lastSeenAt }
                    : d,
                ),
              )
            } else if (online) {
              // Thiết bị mới tự đăng ký -> nạp lại danh sách thiết bị
              apiRequest<DeviceItem[]>('/api/devices')
                .then((list) => Array.isArray(list) && setDevices(list))
                .catch(() => { })
            }
            return
          }
          if (msg.type === 'USER_STATUS' && msg.data?.userId) {
            // Trạng thái kết nối của người dùng (chỉ admin nhận được)
            const { userId, connected } = msg.data
            if (usersList.some((u) => String(u._id) === String(userId))) {
              setUsersList((prev) =>
                prev.map((u) =>
                  String(u._id) === String(userId) ? { ...u, connected: Boolean(connected) } : u,
                ),
              )
            } else if (user?.role === 'admin') {
              fetchUsers()
            }
            return
          }
          if (msg.type === 'TELEMETRY' && msg.data) {
            const snapshot = normalizeTelemetry({
              temperature: msg.data.temperature ?? null,
              humidity: msg.data.humidity ?? null,
              soil_humidity: msg.data.soil_humidity ?? null,
              water_level: msg.data.water_level ?? null,
              timestamp: msg.data.timestamp ?? new Date().toISOString(),
            })
            if (snapshot) {
              setTelemetryByDevice((prev) => ({
                ...prev,
                [msg.deviceId]: snapshot,
              }))
            }

            // Tìm deviceId tương ứng với Asset đang chọn trên Dashboard (quan hệ 1 - 1)
            const currentAssetId = selectedDashboardAssetIdRef.current
            const devList = devicesRef.current
            const matchedDev = devList.find((d) => {
              const dAssetId = typeof d.assetId === 'object' && d.assetId !== null ? (d.assetId as any)._id : d.assetId
              return String(dAssetId) === String(currentAssetId)
            })
            const targetDeviceId = matchedDev ? matchedDev._id : null

            // Check dữ liệu telemetry mqtt gửi, nếu deviceId trùng thì hiển thị các dữ liệu lên các card tương ứng
            if (targetDeviceId && msg.deviceId === targetDeviceId) {
              setLatestTelemetry({
                temperature: msg.data.temperature ?? null,
                humidity: msg.data.humidity ?? null,
                soil_humidity: msg.data.soil_humidity ?? null,
                water_level: msg.data.water_level ?? null,
              })

              // Thêm điểm dữ liệu mới vào biểu đồ (duy trì 100 bản ghi mới nhất)
              const newPoint = {
                time: new Date(msg.data.timestamp || Date.now()).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                }),
                temp: msg.data.temperature,
                humidity: msg.data.humidity,
                soil: msg.data.soil_humidity,
                water: msg.data.water_level,
              }
              setTelemetryHistory((prev) => [
                ...prev.slice(-(telemetryRecordLimitRef.current - 1)),
                newPoint,
              ])
            }

            // Đồng thời thêm bản tin mới vào bảng lịch sử nhận dữ liệu Telemetry
            const newLogDoc = {
              deviceId: msg.deviceId,
              timestamp: msg.data.timestamp || new Date().toISOString(),
              temperature: msg.data.temperature,
              humidity: msg.data.humidity,
              soil_humidity: msg.data.soil_humidity,
              water_level: msg.data.water_level,
            }
            setTelemetryLogs((prev) => [newLogDoc, ...prev.slice(0, 499)])
          } else if (msg.type === 'PUMP_STATE') {
            const pumpStateOn = msg.data?.state === 'ON'
            const startedAtIso = pumpStateOn
              ? (msg.data?.pumpStartedAt ?? new Date().toISOString())
              : null

            setPumpStatesByDevice((prev) => ({
              ...prev,
              [msg.deviceId]: pumpStateOn,
            }))
            setPumpStartedAtByDevice((prev) => ({
              ...prev,
              [msg.deviceId]: startedAtIso,
            }))
            setDevices((prev) =>
              prev.map((d) =>
                d._id === msg.deviceId
                  ? {
                      ...d,
                      pumpState: pumpStateOn ? 'ON' : 'OFF',
                      pumpStartedAt: startedAtIso,
                    }
                  : d,
              ),
            )
            if (pendingPumpCommandsRef.current[msg.deviceId]) {
              const next = { ...pendingPumpCommandsRef.current }
              delete next[msg.deviceId]
              pendingPumpCommandsRef.current = next
              setPendingPumpCommands(next)
            }

            const currentAssetId = selectedDashboardAssetIdRef.current
            const devList = devicesRef.current
            const matchedDev = devList.find((d) => {
              const dAssetId = typeof d.assetId === 'object' && d.assetId !== null ? (d.assetId as any)._id : d.assetId
              return String(dAssetId) === String(currentAssetId)
            })
            const targetDeviceId = matchedDev ? matchedDev._id : null

            if (targetDeviceId && msg.deviceId === targetDeviceId) {
              setPumpOn(pumpStateOn)
            }
            setWeatherRefreshSignal((v) => v + 1)
            void refreshWateringHistory()
          } else if (msg.type === 'WEATHER_MODE_CHANGED') {
            setWeatherRefreshSignal((v) => v + 1)
          } else if (msg.type === 'WEATHER_IRRIGATION_FAULT') {
            setWeatherRefreshSignal((v) => v + 1)
            void fetchNotifications()
          } else if (msg.type === 'NOTIFICATION_UPDATED') {
            void fetchNotifications()
          }
        } catch (e) {
          console.error('Lỗi phân tích WebSocket message:', e)
        }
  }

  // Kết nối WebSocket duy nhất (tự kết nối lại khi mất) để nhận dữ liệu thời gian thực
  useEffect(() => {
    if (!authChecked || typeof window === 'undefined') return
    const token = localStorage.getItem('auth_token')
    const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    const wsBase = process.env.NEXT_PUBLIC_WS_URL || `${wsProtocol}//${window.location.hostname}:3001/ws`
    const wsUrl = token
      ? `${wsBase}${wsBase.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`
      : wsBase
    let disposed = false
    let reconnectTimer: number | undefined

    const connect = () => {
      if (disposed) return
      let ws: WebSocket
      try {
        ws = new WebSocket(wsUrl)
      } catch (e) {
        console.warn('Không thể mở WebSocket connection:', e)
        reconnectTimer = window.setTimeout(connect, 3000)
        return
      }
      wsRef.current = ws
      ws.onopen = () => {
        // Đăng ký nhận dữ liệu từ tất cả các thiết bị đang có
        const ids = devicesRef.current.map((d) => d._id)
        if (ids.length > 0) ws.send(JSON.stringify({ type: 'subscribe', deviceIds: ids }))
      }
      ws.onmessage = (event) => wsMessageHandlerRef.current(event)
      ws.onclose = (event) => {
        if (wsRef.current === ws) wsRef.current = null
        // 4001: server đóng do đăng xuất; 1008: phiên không hợp lệ -> không kết nối lại
        if (disposed || event.code === 4001 || event.code === 1008) return
        reconnectTimer = window.setTimeout(connect, 3000)
      }
    }

    connect()

    return () => {
      disposed = true
      window.clearTimeout(reconnectTimer)
      wsRef.current?.close()
      wsRef.current = null
    }
  }, [authChecked, user?.id])

  // Đăng ký lại danh sách thiết bị khi có thiết bị thêm/xóa (không mở lại kết nối)
  const subscribedDeviceKey = devices.map((d) => d._id).join(',')
  useEffect(() => {
    const ws = wsRef.current
    if (!ws || ws.readyState !== WebSocket.OPEN || !subscribedDeviceKey) return
    ws.send(JSON.stringify({ type: 'subscribe', deviceIds: subscribedDeviceKey.split(',') }))
  }, [subscribedDeviceKey])

  // Điều khiển máy bơm (assetId: cây cần điều khiển, mặc định là cây đang chọn trên Dashboard)
  const handleTogglePump = async (checked: boolean, assetId?: string) => {
    // Kiểm tra quyền của tài khoản người dùng hiện tại
    if (checked && user && user.turnOnPump === false) {
      alert('Tài khoản của bạn chưa được cấp quyền bật máy bơm nước (turnOnPump: false). Vui lòng liên hệ quản trị viên để được cấp quyền.')
      return
    }

    const devList = devicesRef.current
    const findDeviceOfAsset = (targetAssetId: string) =>
      devList.find((d) => {
        const dAssetId = typeof d.assetId === 'object' && d.assetId !== null ? (d.assetId as any)._id : d.assetId
        return String(dAssetId) === String(targetAssetId)
      })

    // Bấm vòi nước của một cây trong mô hình 3D -> điều khiển thiết bị của cây đó
    if (assetId) {
      if (!findDeviceOfAsset(assetId)) {
        alert('Cây này chưa được gán thiết bị nào, không thể điều khiển máy bơm.')
        return
      }
      if (assetId !== selectedDashboardAssetIdRef.current) {
        // Chuyển Dashboard sang cây đó để đồng bộ trạng thái và thời điểm bắt đầu tưới
        setSelectedDashboardAssetId(assetId)
        selectedDashboardAssetIdRef.current = assetId
        void loadTelemetryForAsset(assetId, devList)
      }
    }

    const currentAssetId = selectedDashboardAssetIdRef.current
    const matchedDev = findDeviceOfAsset(currentAssetId)
    const targetDevId = matchedDev ? matchedDev._id : (devList.length > 0 ? devList[0]._id : '')
    if (targetDevId) {
      if (pendingPumpCommandsRef.current[targetDevId]) return
      const requestedState: 'ON' | 'OFF' = checked ? 'ON' : 'OFF'
      const nextPending = { ...pendingPumpCommandsRef.current, [targetDevId]: requestedState }
      pendingPumpCommandsRef.current = nextPending
      setPendingPumpCommands(nextPending)
      try {
        await apiRequest<{
          acknowledged?: boolean
          mode?: 'MANUAL' | 'AUTO_WEATHER'
          pumpState?: 'ON' | 'OFF'
          pumpStartedAt?: string | null
        }>(`/api/devices/${targetDevId}/command`, {
          method: 'POST',
          body: JSON.stringify({ action: 'WATER', state: requestedState }),
        })
        setWeatherRefreshSignal((v) => v + 1)
        // HTTP 202 chỉ xác nhận đã publish; trạng thái chỉ đổi khi thiết bị
        // phản hồi pump_state và WebSocket phát PUMP_STATE.
        window.setTimeout(() => {
          if (pendingPumpCommandsRef.current[targetDevId] !== requestedState) return
          const next = { ...pendingPumpCommandsRef.current }
          delete next[targetDevId]
          pendingPumpCommandsRef.current = next
          setPendingPumpCommands(next)
        }, 16_000)
      } catch (err: any) {
        console.error('Lỗi gửi lệnh bơm:', err)
        window.alert(err?.message || 'Không gửi được lệnh điều khiển máy bơm')
        const next = { ...pendingPumpCommandsRef.current }
        delete next[targetDevId]
        pendingPumpCommandsRef.current = next
        setPendingPumpCommands(next)
      }
    }
  }

  const handleLogout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' })
    } catch { }
    localStorage.removeItem('auth_token')
    setUser(null)
    setNotifications([])
    setNotificationsOpen(false)
    router.replace('/login')
  }

  const selectedDashboardAsset = assets.find(
    (asset) => String(asset._id) === String(selectedDashboardAssetId),
  )
  const selectedDashboardDevice = devices.find((device) => {
    const assetId = typeof device.assetId === 'object' && device.assetId !== null
      ? (device.assetId as any)._id
      : device.assetId
    return String(assetId) === String(selectedDashboardAssetId)
  })
  const selectedPumpStartedAt = selectedDashboardDevice
    ? pumpStartedAtByDevice[selectedDashboardDevice._id] ?? selectedDashboardDevice.pumpStartedAt ?? null
    : null

  if (!authChecked) {
    return (
      <div className="grid min-h-screen place-items-center bg-slate-50 p-6">
        <div className="flex items-center gap-2 text-sm font-medium text-slate-600">
          <RefreshCw className="size-4 animate-spin text-emerald-600" />
          Đang kiểm tra đăng nhập...
        </div>
      </div>
    )
  }

  return (
    <main className="min-h-screen bg-gradient-to-br from-[#ebf5ee] via-[#f2faf4] to-[#e7f3ea] text-black">
      {/* Sidebar Navigation */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-emerald-100 bg-white/95 p-4 shadow-xs backdrop-blur transition-transform ${open ? 'translate-x-0' : '-translate-x-full'
          }`}
      >
        <div className="mb-8 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="grid size-9 place-items-center rounded-xl bg-emerald-100/80">
              <Droplets className="size-5 text-emerald-700" />
            </div>
            <div>
              <p className="font-semibold text-emerald-950">AquaSense</p>
              <p className="text-[10px] text-emerald-700/80">Hệ thống tưới tự động</p>
            </div>
          </div>
          <Button variant="ghost" size="icon" onClick={() => setOpen(false)} aria-label="Close sidebar">
            <PanelLeft />
          </Button>
        </div>

        {/* Các nút điều hướng view */}
        <nav className="flex flex-col gap-1">
          {nav
            .filter((item) => item.id !== 'users' || user?.role === 'admin')
            .map((item) => (
            <Button
              key={item.id}
              variant={view === item.id ? 'secondary' : 'ghost'}
              className="justify-start gap-3"
              onClick={() => setView(item.id)}
            >
              <item.icon />
              {item.label}
            </Button>
          ))}
        </nav>

        <div className="mt-auto flex flex-col gap-2 border-t border-slate-100 pt-4">
          {user ? (
            <div className="flex flex-col gap-1">
              <p className="text-xs font-semibold px-2 text-slate-800">Xin chào, {user.username}</p>
              <Button variant="ghost" size="sm" className="justify-start gap-2 text-red-600" onClick={handleLogout}>
                <LogOut className="size-4" /> Đăng xuất
              </Button>
            </div>
          ) : (
            <Button
              variant="outline"
              className="justify-start gap-3"
              onClick={() => router.replace('/login')}
            >
              <LogIn />
              Đăng nhập / Đăng ký
            </Button>
          )}
          <p className="px-2 text-[10px] text-muted-foreground">Greenhouse 01 · North plot</p>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className={`min-h-screen transition-[padding] ${open ? 'lg:pl-64' : ''}`}>
        {/* Top Header */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-emerald-100 bg-white/85 px-5 backdrop-blur">
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setOpen(!open)}
              aria-label="Toggle sidebar"
            >
              {open ? <Menu /> : <PanelLeft />}
            </Button>
            <div>
              <p className="text-sm font-semibold">{nav.find((n) => n.id === view)?.label}</p>
              <p className="text-xs text-muted-foreground">Hệ thống điều khiển & Giám sát thông minh</p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="relative" ref={notificationsRef}>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Thông báo"
                aria-expanded={notificationsOpen}
                className="relative"
                onClick={() => {
                  if (!user) {
                    router.replace('/login')
                    return
                  }
                  setNotificationsOpen((current) => !current)
                  if (!notificationsOpen) fetchNotifications()
                }}
              >
                <Bell className="size-5" />
                {unreadNotificationCount > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 grid min-w-4 place-items-center rounded-full bg-rose-600 px-1 text-[9px] font-bold leading-4 text-white">
                    {unreadNotificationCount > 9 ? '9+' : unreadNotificationCount}
                  </span>
                )}
              </Button>

              {notificationsOpen && user && (
                <div className="absolute right-0 top-11 z-50 w-[min(84vw,320px)] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
                  <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">Thông báo</p>
                      <p className="text-[10px] text-slate-500">
                        {unreadNotificationCount > 0 ? `${unreadNotificationCount} chưa đọc` : 'Đã đọc tất cả'}
                      </p>
                    </div>
                    {unreadNotificationCount > 0 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1 px-2 text-[11px] text-emerald-700"
                        onClick={markAllNotificationsRead}
                      >
                        <CheckCheck className="size-3.5" />
                        Đọc tất cả
                      </Button>
                    )}
                  </div>

                  <div className="max-h-[min(60vh,420px)] overflow-y-auto">
                    {notificationsLoading && notifications.length === 0 ? (
                      <p className="px-4 py-8 text-center text-xs text-slate-500">Đang tải thông báo...</p>
                    ) : notifications.length === 0 ? (
                      <div className="px-4 py-8 text-center">
                        <Bell className="mx-auto mb-2 size-6 text-slate-300" />
                        <p className="text-xs font-medium text-slate-600">Chưa có thông báo</p>
                        <p className="mt-1 text-[10px] text-slate-400">
                          Hệ thống sẽ tạo thông báo khi độ ẩm đất hoặc mực nước vượt ngưỡng.
                        </p>
                      </div>
                    ) : (
                      notifications.map((item) => (
                        <button
                          key={item._id}
                          type="button"
                          onClick={() => markNotificationRead(item._id)}
                          className={`flex w-full items-start gap-2.5 border-b border-slate-100 px-4 py-3 text-left transition-colors hover:bg-slate-50 ${
                            item.read ? 'bg-white' : 'bg-amber-50/50'
                          }`}
                        >
                          <span
                            className={`mt-1 size-2 shrink-0 rounded-full ${
                              item.active ? 'bg-rose-500' : 'bg-slate-300'
                            }`}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-2">
                              <span className="text-[11px] font-semibold text-slate-900">
                                {NOTIFICATION_LABELS[item.type] || item.type}
                              </span>
                              {!item.read && (
                                <span className="rounded-full bg-rose-100 px-1.5 py-0.5 text-[9px] font-semibold text-rose-700">
                                  Mới
                                </span>
                              )}
                              {!item.active && (
                                <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[9px] text-slate-500">
                                  Đã hết
                                </span>
                              )}
                            </span>
                            <span className="mt-1 block text-[11px] leading-relaxed text-slate-700">
                              {item.message}
                            </span>
                            <span className="mt-1 block text-[10px] text-slate-400">
                              {item.deviceId} · {new Date(item.createdAt).toLocaleString('vi-VN')}
                            </span>
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                user ? setView('profile') : router.replace('/login')
              }
              className="text-black font-medium"
            >{user ? user.username : 'Tài khoản'}
            </Button>
          </div>
        </header>

        {/* View Details */}
        <div className="mx-auto max-w-[1500px] p-5 sm:p-8">
          {view === 'dashboard' && (
            <>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="mb-1 text-[10px] font-semibold uppercase tracking-[0.2em] text-cyan-700">
                    01 / Giám sát trực tiếp
                  </p>
                  <h2 className="text-lg font-semibold tracking-tight text-slate-900">
                    Thông số thời gian thực
                  </h2>
                </div>

                <div className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-1.5 shadow-xs">
                  <Sprout className="size-4 text-emerald-600 shrink-0" />
                  <Label htmlFor="dashboard-tree-select" className="text-xs font-semibold text-black whitespace-nowrap">
                    Theo dõi theo Cây:
                  </Label>
                  <select
                    id="dashboard-tree-select"
                    value={selectedDashboardAssetId}
                    onChange={(e) => {
                      const newAssetId = e.target.value
                      setSelectedDashboardAssetId(newAssetId)
                      selectedDashboardAssetIdRef.current = newAssetId
                      loadTelemetryForAsset(newAssetId, devices)
                    }}
                    className="h-8 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-black outline-none transition-colors hover:bg-slate-100 focus:border-cyan-600 focus:ring-1 focus:ring-cyan-600"
                  >
                    {assets.length === 0 ? (
                      <option value="">-- Chưa có cây/khu vườn nào --</option>
                    ) : (
                      assets.map((a) => {
                        const linkedDev = devices.find((d) => {
                          const dAssetId = typeof d.assetId === 'object' && d.assetId !== null ? (d.assetId as any)._id : d.assetId
                          return String(dAssetId) === String(a._id)
                        })
                        return (
                          <option key={a._id} value={a._id}>
                            {a.name} ({a.type}) {linkedDev ? `[${linkedDev.name || 'Thiết bị chưa đặt tên'}]` : '[Chưa có thiết bị]'}
                          </option>
                        )
                      })
                    )}
                  </select>
                </div>
              </div>

              {(() => {
                const matchedDev = devices.find((d) => {
                  const dAssetId = typeof d.assetId === 'object' && d.assetId !== null ? (d.assetId as any)._id : d.assetId
                  return String(dAssetId) === String(selectedDashboardAssetId)
                })
                const attr = matchedDev?.attributes
                const [minTemp, maxTemp] = clampPair(
                  attr?.safe_min_temperature,
                  attr?.safe_max_temperature,
                  18,
                  35,
                  10,
                  40,
                )
                const [minHum, maxHum] = clampPair(
                  attr?.safe_min_humidity,
                  attr?.safe_max_humidity,
                  40,
                  75,
                  25,
                  85,
                )
                const [minSoil, maxSoil] = clampPair(
                  attr?.safe_min_soil_humidity,
                  attr?.safe_max_soil_humidity,
                  30,
                  70,
                  25,
                  85,
                )
                const [minWater, maxWater] = clampPair(
                  attr?.safe_min_water_level,
                  attr?.safe_max_water_level,
                  20,
                  95,
                  10,
                  100,
                )

                const isTempAlert =
                  latestTelemetry.temperature !== null &&
                  latestTelemetry.temperature !== undefined &&
                  (latestTelemetry.temperature < minTemp || latestTelemetry.temperature > maxTemp)

                const isHumidityAlert =
                  latestTelemetry.humidity !== null &&
                  latestTelemetry.humidity !== undefined &&
                  (latestTelemetry.humidity < minHum || latestTelemetry.humidity > maxHum)

                const isSoilAlert =
                  latestTelemetry.soil_humidity !== null &&
                  latestTelemetry.soil_humidity !== undefined &&
                  (latestTelemetry.soil_humidity < minSoil || latestTelemetry.soil_humidity > maxSoil)

                const isWaterAlert =
                  latestTelemetry.water_level !== null &&
                  latestTelemetry.water_level !== undefined &&
                  (latestTelemetry.water_level < minWater || latestTelemetry.water_level > maxWater)

                return (
                  <div className="mb-8 grid grid-cols-4 gap-2">
                    <Metric
                      icon={Thermometer}
                      label="Nhiệt độ"
                      value={latestTelemetry.temperature !== null && latestTelemetry.temperature !== undefined ? `${latestTelemetry.temperature}` : '--'}
                      unit={latestTelemetry.temperature !== null && latestTelemetry.temperature !== undefined ? '°C' : ''}
                      isAlert={Boolean(isTempAlert)}
                      alertMessage={
                        isTempAlert
                          ? latestTelemetry.temperature! < minTemp
                            ? 'Nhiệt độ quá thấp'
                            : 'Nhiệt độ quá cao'
                          : undefined
                      }
                      detail={
                        matchedDev
                          ? `Ngưỡng cảnh báo: ${minTemp}°C – ${maxTemp}°C`
                          : 'Chưa có thiết bị liên kết'
                      }
                    />
                    <Metric
                      icon={Wind}
                      label="Độ ẩm không khí"
                      value={latestTelemetry.humidity !== null && latestTelemetry.humidity !== undefined ? `${latestTelemetry.humidity}` : '--'}
                      unit={latestTelemetry.humidity !== null && latestTelemetry.humidity !== undefined ? '%' : ''}
                      isAlert={Boolean(isHumidityAlert)}
                      alertMessage={
                        isHumidityAlert
                          ? latestTelemetry.humidity! < minHum
                            ? 'Độ ẩm quá thấp'
                            : 'Độ ẩm quá cao'
                          : undefined
                      }
                      detail={
                        matchedDev
                          ? `Ngưỡng cảnh báo: ${minHum}% – ${maxHum}%`
                          : 'Chưa có thiết bị liên kết'
                      }
                    />
                    <Metric
                      icon={Sprout}
                      label="Độ ẩm đất"
                      value={latestTelemetry.soil_humidity !== null && latestTelemetry.soil_humidity !== undefined ? `${latestTelemetry.soil_humidity}` : '--'}
                      unit={latestTelemetry.soil_humidity !== null && latestTelemetry.soil_humidity !== undefined ? '%' : ''}
                      isAlert={Boolean(isSoilAlert)}
                      alertMessage={
                        isSoilAlert
                          ? latestTelemetry.soil_humidity! < minSoil
                            ? 'Đất thiếu nước'
                            : 'Đất thừa nước'
                          : undefined
                      }
                      detail={
                        matchedDev
                          ? `Ngưỡng an toàn: ${minSoil}% – ${maxSoil}%`
                          : 'Chưa có thiết bị liên kết'
                      }
                    >
                      <div className="relative size-14">
                        {latestTelemetry.soil_humidity !== null && latestTelemetry.soil_humidity !== undefined ? (
                          <>
                            <ResponsiveContainer width="100%" height="100%">
                              <RadialBarChart
                                innerRadius="72%"
                                outerRadius="100%"
                                startAngle={90}
                                endAngle={-270}
                                data={[
                                  {
                                    value: latestTelemetry.soil_humidity,
                                    fill: isSoilAlert ? '#d97706' : '#0891b2',
                                  },
                                ]}
                              >
                                <PolarAngleAxis type="number" domain={[0, 100]} tick={false} />
                                <RadialBar background={{ fill: '#e2e8f0' }} dataKey="value" />
                              </RadialBarChart>
                            </ResponsiveContainer>
                            <span
                              className={`absolute inset-0 grid place-items-center text-[10px] font-semibold ${
                                isSoilAlert ? 'text-amber-900' : 'text-slate-900'
                              }`}
                            >
                              {latestTelemetry.soil_humidity}%
                            </span>
                          </>
                        ) : (
                          <div className="size-full rounded-full border-2 border-dashed border-slate-200 grid place-items-center text-xs font-semibold text-slate-400">
                            --
                          </div>
                        )}
                      </div>
                    </Metric>
                    <Metric
                      icon={Waves}
                      label="Mực nước bể chứa"
                      value={latestTelemetry.water_level !== null && latestTelemetry.water_level !== undefined ? `${latestTelemetry.water_level}` : '--'}
                      unit={latestTelemetry.water_level !== null && latestTelemetry.water_level !== undefined ? '%' : ''}
                      isAlert={Boolean(isWaterAlert)}
                      alertMessage={
                        isWaterAlert
                          ? latestTelemetry.water_level! < minWater
                            ? 'Bể cạn nước'
                            : 'Bể đầy nước'
                          : undefined
                      }
                      detail={
                        matchedDev
                          ? `Ngưỡng an toàn: ${minWater}% – ${maxWater}%`
                          : 'Chưa có thiết bị liên kết'
                      }
                    >
                      <div className="flex h-14 w-4 items-end overflow-hidden rounded-full bg-cyan-50">
                        <div
                          className={`w-full transition-all duration-300 ${
                            isWaterAlert ? 'bg-amber-500' : 'bg-cyan-500'
                          }`}
                          style={{
                            height: `${latestTelemetry.water_level !== null && latestTelemetry.water_level !== undefined ? latestTelemetry.water_level : 0}%`,
                          }}
                        />
                      </div>
                    </Metric>
                  </div>
                )
              })()}

              {/* Thanh điều khiển dưới 4 Cards */}
              <div className="mb-8 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-emerald-200/80 bg-emerald-100/40 p-4 shadow-xs">
                <Button
                  variant="default"
                  size="lg"
                  onClick={fetchData}
                  disabled={loading}
                  className="h-12 border border-emerald-300 bg-white hover:bg-emerald-50 text-emerald-950 text-sm font-semibold gap-2.5 px-6 shadow-xs"
                >
                  <RefreshCw className={`size-5 text-emerald-700 ${loading ? 'animate-spin' : ''}`} />
                  Làm mới dữ liệu
                </Button>

                <div className="flex items-center gap-4 rounded-lg border border-emerald-200/90 bg-white/95 px-5 py-2.5 shadow-xs">
                  <div className="flex flex-col">
                    <span className="text-sm font-semibold text-black">
                      Máy bơm nước:{' '}
                      {pumpOn ? (
                        <span className="text-emerald-700 font-bold">ĐÃ BẬT</span>
                      ) : (
                        <span className="text-slate-600">ĐANG TẮT</span>
                      )}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {pumpOn ? (
                        selectedPumpStartedAt ? (
                          <>
                            Bắt đầu bật{selectedDashboardAsset ? ` (${selectedDashboardAsset.name})` : ''}:{' '}
                            <strong className="text-emerald-800">
                              {new Date(selectedPumpStartedAt).toLocaleString('vi-VN')}
                            </strong>
                          </>
                        ) : (
                          'Đang ghi nhận thời điểm bắt đầu...'
                        )
                      ) : (
                        pendingPumpCommands[selectedDashboardDevice?._id ?? '']
                          ? `Đã gửi lệnh ${pendingPumpCommands[selectedDashboardDevice?._id ?? '']}, đang chờ thiết bị xác nhận...`
                          : 'Gửi lệnh điều khiển bật/tắt thiết bị'
                      )}
                      {user && user.turnOnPump === false && (
                        <span className="mt-1 block text-rose-600 font-medium">
                          <ShieldAlert className="mr-1 inline size-3" />
                          Chưa được cấp quyền bật máy bơm
                        </span>
                      )}
                    </span>
                  </div>
                  <Switch
                    checked={pumpOn}
                    disabled={Boolean(pendingPumpCommands[selectedDashboardDevice?._id ?? ''])}
                    onCheckedChange={(checked) => void handleTogglePump(checked)}
                    aria-label="Toggle water pump"
                    className="scale-125 data-[state=checked]:bg-emerald-600 ml-2"
                  />
                </div>
              </div>

              <WeatherIrrigation
                deviceId={selectedDashboardDevice?._id ?? null}
                deviceName={selectedDashboardDevice?.name ?? null}
                deviceType={selectedDashboardDevice?.type ?? null}
                deviceOnline={Boolean(selectedDashboardDevice?.online)}
                confirmedPumpState={pumpOn ? 'ON' : 'OFF'}
                pendingPumpCommand={pendingPumpCommands[selectedDashboardDevice?._id ?? ''] ?? null}
                externalRefreshSignal={weatherRefreshSignal}
                isAdmin={user?.role === 'admin'}
              />

              <Greenhouse3D
                assets={assets}
                devices={devices}
                telemetryByDevice={telemetryByDevice}
                pumpStatesByDevice={pumpStatesByDevice}
                onTogglePump={(assetId, next) => {
                  void handleTogglePump(next, assetId)
                }}
                onLayoutSaved={(assetId, layout) =>
                  setAssets((prev) =>
                    prev.map((asset) =>
                      asset._id === assetId ? { ...asset, layout } : asset,
                    ),
                  )
                }
              />

              <div className="flex flex-wrap items-end justify-between gap-3">
                <SectionHeading eyebrow="03 / Dữ liệu lịch sử đo đạc" title="Biểu đồ phân tích" />
                <div className="mb-4 flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-1.5 shadow-xs">
                  <Label
                    htmlFor="telemetry-record-limit"
                    className="text-xs font-semibold text-black whitespace-nowrap"
                  >
                    Số bản ghi gần nhất:
                  </Label>
                  <select
                    id="telemetry-record-limit"
                    value={telemetryRecordLimit}
                    onChange={(event) => {
                      const next = Number(event.target.value)
                      setTelemetryRecordLimit(next)
                      telemetryRecordLimitRef.current = next
                      if (selectedDashboardAssetId) {
                        void loadTelemetryForAsset(
                          selectedDashboardAssetId,
                          devicesRef.current,
                          next,
                        )
                      }
                    }}
                    className="h-8 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-black outline-none transition-colors hover:bg-slate-100 focus:border-cyan-600 focus:ring-1 focus:ring-cyan-600"
                  >
                    <option value={50}>50</option>
                    <option value={100}>100</option>
                    <option value={200}>200</option>
                  </select>
                </div>
              </div>
              <div className="grid gap-4 xl:grid-cols-3">
                <TemperatureHumidityChart data={telemetryHistory} />
                <SoilHumidityChart data={telemetryHistory} />

                <ChartCard title="Mực nước bể chứa">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={telemetryHistory.length ? telemetryHistory : [{ time: 'N/A', water: 70 }]}>
                      <CartesianGrid stroke="#e2e8f0" vertical={false} />
                      <XAxis dataKey="time" tick={{ fontSize: 10 }} />
                      <YAxis domain={[0, 100]} tick={{ fontSize: 10 }} />
                      <Tooltip />
                      <Area
                        type="monotone"
                        dataKey="water"
                        stroke="#0e7490"
                        fill="#bae6fd"
                        name="Mực nước (%)"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </ChartCard>
              </div>

              <div className="mt-8 grid gap-4 xl:grid-cols-3">
                <DataTable
                  kind="assets"
                  devices={devices}
                  wateringEvents={wateringEvents}
                  assets={assets}
                  loading={loading}
                  onAdd={setAddModalKind}
                  onRowClick={(data, title) => setDetailModalData({ data, title, kind: 'assets' })}
                />
                <DataTable
                  kind="sensors"
                  devices={devices}
                  wateringEvents={wateringEvents}
                  assets={assets}
                  loading={loading}
                  onAdd={setAddModalKind}
                  onRowClick={(data, title) => setDetailModalData({ data, title, kind: 'sensors' })}
                />
                <DataTable
                  kind="history"
                  devices={devices}
                  wateringEvents={wateringEvents}
                  assets={assets}
                  loading={loading || historyLoading}
                  onRowClick={(data, title) => setDetailModalData({ data, title, kind: 'history' })}
                />
              </div>
            </>
          )}

          {view === 'twin' && (
            <>
              <SectionHeading eyebrow="Giám sát thời gian thực" title="Digital Twin nhà kính" />
              <DigitalTwin
                assets={assets}
                devices={devices}
                telemetryByDevice={telemetryByDevice}
                pumpStatesByDevice={pumpStatesByDevice}
                onTogglePump={(assetId, next) => {
                  void handleTogglePump(next, assetId)
                }}
              />
            </>
          )}

          {view === 'assets' && (
            <>
              <SectionHeading eyebrow="Quản lý khu vườn" title="Danh mục Cây & Khu vườn (Assets)" />
              <DataTable
                kind="assets"
                devices={devices}
                wateringEvents={wateringEvents}
                assets={assets}
                loading={loading}
                onAdd={setAddModalKind}
                onRowClick={(data, title) => setDetailModalData({ data, title, kind: 'assets' })}
              />
            </>
          )}

          {view === 'sensors' && (
            <>
              <SectionHeading eyebrow="Quản lý thiết bị" title="Danh sách Cảm biến & Thiết bị" />
              <DataTable
                kind="sensors"
                devices={devices}
                wateringEvents={wateringEvents}
                assets={assets}
                loading={loading}
                onAdd={setAddModalKind}
                onRowClick={(data, title) => setDetailModalData({ data, title, kind: 'sensors' })}
              />
            </>
          )}

          {view === 'telemetry' && (
            <>
              <SectionHeading eyebrow="Dữ liệu quan trắc" title="Lịch sử nhận dữ liệu cảm biến (Telemetry)" />
              <TelemetryTable
                data={telemetryLogs}
                devices={devices}
                loading={telemetryLogsLoading}
                selectedDevId={selectedTelemetryDevId}
                onSelectDev={(devId) => {
                  setSelectedTelemetryDevId(devId)
                  fetchTelemetryLogs(devId, devices)
                }}
                onRefresh={() => fetchTelemetryLogs(selectedTelemetryDevId, devices)}
                onRowClick={(data, title) => setDetailModalData({ data, title, kind: 'telemetry' })}
              />
            </>
          )}

          {view === 'history' && (
            <>
              <SectionHeading eyebrow="Lịch sử vận hành" title="Nhật ký các lần tưới cây" />
              <DataTable
                kind="history"
                devices={devices}
                wateringEvents={wateringEvents}
                assets={assets}
                loading={loading || historyLoading}
                onRowClick={(data, title) => setDetailModalData({ data, title, kind: 'history' })}
              />
            </>
          )}

          {view === 'users' && user?.role === 'admin' && (
            <>
              <SectionHeading eyebrow="Hệ thống & Phân quyền" title="Quản lý Người dùng & Quyền bật máy bơm" />
              {userActionMsg && (
                <div
                  className={`mb-4 flex items-center justify-between rounded-lg p-3 text-xs font-medium border ${userActionMsg.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-800'
                    }`}
                >
                  <div className="flex items-center gap-2">
                    {userActionMsg.type === 'success' ? (
                      <CheckCircle2 className="size-4 text-emerald-600" />
                    ) : (
                      <AlertTriangle className="size-4 text-rose-600" />
                    )}
                    <span>{userActionMsg.text}</span>
                  </div>
                  <button
                    onClick={() => setUserActionMsg(null)}
                    className="text-slate-400 hover:text-slate-600 transition-colors"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              )}
              <UsersTable
                users={usersList}
                loading={usersLoading}
                currentUserId={user?.id || user?._id}
                isAdmin={Boolean(user && user.role === 'admin')}
                onRefresh={fetchUsers}
                onTogglePumpPermission={handleToggleUserPumpPermission}
                patchingUserId={patchingUserId}
              />
            </>
          )}

          {view === 'profile' && (
            <>
              <SectionHeading eyebrow="Tài khoản" title="Thông tin người dùng" />
              <Card className="max-w-2xl border-slate-200 bg-white">
                <CardContent className="grid gap-4 p-6 sm:grid-cols-2">
                  <div>
                    <Label>Tên đăng nhập</Label>
                    <Input readOnly value={user?.username || 'Khách (Chưa đăng nhập)'} className="text-black bg-slate-50 font-medium" />
                  </div>
                  <div>
                    <Label>Vai trò hệ thống</Label>
                    <div className="mt-1 flex items-center gap-2">
                      {user && user.role === 'admin' ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-300 px-2.5 py-1 rounded-md">
                          Quản trị viên (Admin)
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-200 px-2.5 py-1 rounded-md">
                          Người dùng (User)
                        </span>
                      )}
                    </div>
                  </div>
                  <div>
                    <Label>Trạng thái</Label>
                    <Input readOnly value={user?.status_online ? 'Trực tuyến' : 'Ngoại tuyến'} className="text-black bg-slate-50 font-medium" />
                  </div>
                  <div>
                    <Label>Quyền bật máy bơm (turnOnPump)</Label>
                    <div className="mt-1 flex items-center gap-2">
                      {user?.turnOnPump ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-300 px-2.5 py-1 rounded-md">
                          <ShieldCheck className="size-4 text-emerald-600" />
                          Đã cấp quyền bật máy bơm
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 px-2.5 py-1 rounded-md">
                          <ShieldAlert className="size-4 text-rose-500" />
                          Chưa được cấp quyền bật bơm
                        </span>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            </>
          )}

          {view === 'settings' && (
            <>
              <SectionHeading eyebrow="Cấu hình hệ thống" title="Cài đặt ngưỡng an toàn & cảnh báo cảm biến" />
              <div className="grid gap-6 max-w-4xl">
                {user?.role === 'admin' ? (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/90 px-4 py-2.5 text-xs text-emerald-900 shadow-2xs">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="size-4 text-emerald-600 shrink-0" />
                      <span>
                        Bạn đang thao tác với quyền <strong>Quản trị viên (Admin)</strong> — Có toàn quyền cấu hình min/max độ ẩm đất, mực nước bể chứa, nhiệt độ và độ ẩm không khí.
                      </span>
                    </div>
                    <Badge className="w-fit bg-emerald-700 hover:bg-emerald-700 text-white text-[11px] px-2 py-0.5 font-semibold">
                      Admin Mode
                    </Badge>
                  </div>
                ) : (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/90 px-4 py-2.5 text-xs text-amber-900 shadow-2xs">
                    <div className="flex items-center gap-2">
                      <ShieldAlert className="size-4 text-amber-600 shrink-0" />
                      <span>
                        <strong>Chế độ chỉ xem:</strong> Chỉ tài khoản <strong>Quản trị viên (Admin)</strong> mới được phép cấu hình ngưỡng min/max độ ẩm đất, mực nước bể chứa và ngưỡng cảnh báo.
                      </span>
                    </div>
                    <Badge variant="outline" className="w-fit border-amber-300 bg-amber-100 text-amber-900 text-[11px] px-2 py-0.5 font-medium">
                      Chỉ Admin cấu hình
                    </Badge>
                  </div>
                )}

                {/* Card Cấu hình Ngưỡng Thuộc tính (Attribute) cho Cây & Thiết bị */}
                <Card className="border-emerald-100/90 bg-white shadow-xs">
                  <CardHeader className="border-b border-emerald-100/70 pb-4">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div>
                        <CardTitle className="text-base text-slate-900 font-semibold flex items-center gap-2">
                          <Sliders className="size-5 text-emerald-600" />
                          Cài đặt ngưỡng cảnh báo & thuộc tính an toàn (Attribute)
                        </CardTitle>
                        <p className="text-xs text-slate-500 mt-1">
                          Cấu hình ngưỡng cảnh báo nhiệt độ, độ ẩm không khí, độ ẩm đất và mực nước bể chứa áp dụng đồng bộ cho toàn bộ cây trồng & thiết bị.
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="border-emerald-300 bg-emerald-50 text-emerald-800 text-xs font-semibold px-2.5 py-1">
                          Áp dụng toàn bộ ({devices.length} thiết bị)
                        </Badge>
                      </div>
                    </div>
                  </CardHeader>

                  <CardContent className="p-6 flex flex-col gap-6">
                    {/* Thanh bar 1: Ngưỡng cảnh báo Nhiệt độ (10°C – 40°C) */}
                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 flex flex-col gap-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Thermometer className="size-4 text-amber-600" />
                          <div>
                            <h4 className="text-sm font-semibold text-slate-900">
                              Ngưỡng cảnh báo Nhiệt độ (10°C – 40°C)
                            </h4>
                            <p className="text-[11px] text-slate-500">
                              Kéo 2 hình tròn để xác định safe_min_temperature và safe_max_temperature (chỉ trong khoảng 10°C – 40°C)
                            </p>
                          </div>
                        </div>
                        <span className="text-xs font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-md">
                          {settingTempMin}°C – {settingTempMax}°C
                        </span>
                      </div>

                      <DualRangeSlider
                        min={10}
                        max={40}
                        step={1}
                        minValue={settingTempMin}
                        maxValue={settingTempMax}
                        disabled={user?.role !== 'admin'}
                        onChange={(minVal, maxVal) => {
                          setSettingTempMin(Math.max(10, Math.min(40, minVal)))
                          setSettingTempMax(Math.max(10, Math.min(40, maxVal)))
                        }}
                        unit="°C"
                        trackColor="bg-amber-500"
                      />
                    </div>

                    {/* Thanh bar 2: Ngưỡng cảnh báo Độ ẩm không khí (25% – 85%) */}
                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 flex flex-col gap-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Wind className="size-4 text-sky-600" />
                          <div>
                            <h4 className="text-sm font-semibold text-slate-900">
                              Ngưỡng cảnh báo Độ ẩm không khí (25% – 85%)
                            </h4>
                            <p className="text-[11px] text-slate-500">
                              Kéo 2 hình tròn để xác định safe_min_humidity và safe_max_humidity (chỉ trong khoảng 25% – 85%)
                            </p>
                          </div>
                        </div>
                        <span className="text-xs font-bold text-sky-800 bg-sky-50 border border-sky-200 px-2.5 py-1 rounded-md">
                          {settingHumidityMin}% – {settingHumidityMax}%
                        </span>
                      </div>

                      <DualRangeSlider
                        min={25}
                        max={85}
                        step={1}
                        minValue={settingHumidityMin}
                        maxValue={settingHumidityMax}
                        disabled={user?.role !== 'admin'}
                        onChange={(minVal, maxVal) => {
                          setSettingHumidityMin(Math.max(25, Math.min(85, minVal)))
                          setSettingHumidityMax(Math.max(25, Math.min(85, maxVal)))
                        }}
                        unit="%"
                        trackColor="bg-sky-500"
                      />
                    </div>

                    {/* Thanh bar 3: Ngưỡng độ ẩm đất (25% – 85%) */}
                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 flex flex-col gap-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Sprout className="size-4 text-emerald-600" />
                          <div>
                            <h4 className="text-sm font-semibold text-slate-900">
                              Độ ẩm đất (25% – 85%)
                            </h4>
                            <p className="text-[11px] text-slate-500">
                              Kéo 2 hình tròn để xác định safe_min_soil_humidity và safe_max_soil_humidity (giới hạn từ 25% đến 85%)
                            </p>
                          </div>
                        </div>
                        <span className="text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-md">
                          {settingSoilMin}% – {settingSoilMax}%
                        </span>
                      </div>

                      <DualRangeSlider
                        min={25}
                        max={85}
                        step={1}
                        minValue={settingSoilMin}
                        maxValue={settingSoilMax}
                        disabled={user?.role !== 'admin'}
                        onChange={(minVal, maxVal) => {
                          setSettingSoilMin(Math.max(25, Math.min(85, minVal)))
                          setSettingSoilMax(Math.max(25, Math.min(85, maxVal)))
                        }}
                        unit="%"
                        trackColor="bg-emerald-500"
                      />
                    </div>

                    {/* Thanh bar 4: Ngưỡng mức nước bể chứa (10% – 100%) */}
                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 flex flex-col gap-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Waves className="size-4 text-cyan-600" />
                          <div>
                            <h4 className="text-sm font-semibold text-slate-900">
                              Mực nước bể chứa (10% – 100%)
                            </h4>
                            <p className="text-[11px] text-slate-500">
                              Kéo 2 hình tròn để xác định safe_min_water_level và safe_max_water_level (giới hạn từ 10% đến 100%)
                            </p>
                          </div>
                        </div>
                        <span className="text-xs font-bold text-cyan-700 bg-cyan-50 border border-cyan-200 px-2.5 py-1 rounded-md">
                          {settingWaterMin}% – {settingWaterMax}%
                        </span>
                      </div>

                      <DualRangeSlider
                        min={10}
                        max={100}
                        step={1}
                        minValue={settingWaterMin}
                        maxValue={settingWaterMax}
                        disabled={user?.role !== 'admin'}
                        onChange={(minVal, maxVal) => {
                          setSettingWaterMin(Math.max(10, Math.min(100, minVal)))
                          setSettingWaterMax(Math.max(10, Math.min(100, maxVal)))
                        }}
                        unit="%"
                        trackColor="bg-cyan-500"
                      />
                    </div>

                    {/* Thông báo kết quả lưu */}
                    {settingsSaveMsg && (
                      <div
                        className={`p-3 rounded-lg text-xs font-medium border flex items-center gap-2 ${settingsSaveMsg.type === 'success'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-red-50 border-red-200 text-red-800'
                          }`}
                      >
                        <span>{settingsSaveMsg.type === 'success' ? '✓' : '⚠️'}</span>
                        {settingsSaveMsg.text}
                      </div>
                    )}

                    {/* Nút Lưu dữ liệu Attribute (Chỉ Admin) */}
                    <div className="flex items-center justify-end gap-3 pt-2">
                      {user?.role === 'admin' ? (
                        <Button
                          onClick={handleSaveAttributes}
                          disabled={savingSettings}
                          className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs px-6 h-9 shadow-xs"
                        >
                          {savingSettings ? (
                            <>
                              <RefreshCw className="size-3.5 mr-2 animate-spin" />
                              Đang lưu DB...
                            </>
                          ) : (
                            'Lưu cấu hình cho toàn bộ hệ thống'
                          )}
                        </Button>
                      ) : (
                        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 bg-slate-100 border border-slate-200 px-4 py-2 rounded-md cursor-not-allowed select-none">
                          <Lock className="size-3.5 text-slate-400" />
                          <span>Chỉ Quản trị viên (Admin) mới được lưu cấu hình</span>
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>
              </div>
            </>
          )}
        </div>
      </div>

      {addModalKind && (
        <AddModal
          kind={addModalKind}
          assets={assets}
          onClose={() => setAddModalKind(null)}
          onSuccess={() => {
            fetchData()
          }}
        />
      )}

      {detailModalData && (
        <DetailModal
          title={detailModalData.title}
          data={
            detailModalData.kind === 'sensors'
              ? devices.find((d) => d._id === detailModalData.data?._id) ?? detailModalData.data
              : detailModalData.data
          }
          kind={detailModalData.kind}
          assets={assets}
          isAdmin={user?.role === 'admin'}
          onClose={() => setDetailModalData(null)}
          onUpdated={() => {
            fetchData()
            setWeatherRefreshSignal((v) => v + 1)
          }}
        />
      )}
    </main>
  )
}
